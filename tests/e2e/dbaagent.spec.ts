import { test, expect } from "@playwright/test";
import {
  cleanupByPrefix,
  getBaselineCounts,
  getSupabaseAdmin,
  seedBook,
  seedPatron,
} from "./fixtures/helpers";

async function seedCard(prefix: string, userId: number, suffix: string) {
  const supabase = getSupabaseAdmin();
  const today = new Date().toISOString().slice(0, 10);
  const dueDate = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const { data, error } = await supabase
    .from("library_cards")
    .insert({
      card_number: `${prefix}CARD-${suffix}`,
      card_type_category: "borrower",
      user_id: userId,
      firstname: `${prefix}First`,
      lastname: `${prefix}Last`,
      date_issued: today,
      date_return: dueDate,
    })
    .select("*")
    .single();
  if (error) throw new Error(`seedCard failed: ${error.message}`);
  return { card: data, today, dueDate };
}

test.describe("DBA Agent Suite — Atomicity, TOCTOU, Inventory Parity & Migrations 013-019", () => {
  test("Test 45: create_book_with_copies rolls back completely on 23505 duplicate catalog_code", async () => {
    const prefix = "dbaagent-45-";
    await cleanupByPrefix(prefix);
    const supabase = getSupabaseAdmin();
    try {
      const dupCatalogCode = `${prefix}CAT-DUP`;
      const first = await seedBook(prefix, {
        title: `${prefix}Book-First`,
        catalog_code: dupCatalogCode,
        volumes: 2,
        available_copies: 2,
      });
      expect(first.bookId).toBeGreaterThan(0);
      expect(first.copies.length).toBe(2);

      // Second call with identical catalog_code must fail with 23505 and leave zero orphan rows
      const { data: secondData, error: secondErr } = await supabase.rpc(
        "create_book_with_copies",
        {
          p_title: `${prefix}Book-Second-ShouldRollback`,
          p_author: `${prefix}Author`,
          p_isbn: `${prefix}isbn-2`,
          p_call_number: `${prefix}CN-2`,
          p_catalog_code: dupCatalogCode,
          p_category: "General",
          p_volumes: 3,
          p_available_copies: 3,
          p_accession_prefix: `${prefix}ACC-2`,
          p_is_borrowable: true,
        }
      );

      expect(secondData).toBeNull();
      expect(secondErr).not.toBeNull();
      expect(secondErr?.code).toBe("23505");

      // Verify no orphan book row was committed for the second attempt
      const { data: secondBooks } = await supabase
        .from("books")
        .select("id")
        .eq("title", `${prefix}Book-Second-ShouldRollback`);
      expect(secondBooks?.length ?? 0).toBe(0);
    } finally {
      await cleanupByPrefix(prefix);
    }
  });

  test("Test 46: borrow_book_copy_atomic prevents TOCTOU double-borrow on last copy", async () => {
    const prefix = "dbaagent-46-";
    await cleanupByPrefix(prefix);
    const supabase = getSupabaseAdmin();
    try {
      const { user: u1 } = await seedPatron(prefix, { username: `${prefix}u1` });
      const { user: u2 } = await seedPatron(prefix, { username: `${prefix}u2` });
      const { card: c1 } = await seedCard(prefix, u1.id, "001");
      const { card: c2 } = await seedCard(prefix, u2.id, "002");
      const seeded = await seedBook(prefix, { volumes: 1, available_copies: 1 });
      const copy = seeded.copies[0];

      const [r1, r2] = await Promise.all([
        supabase.rpc("borrow_book_copy_atomic", {
          p_card_id: c1.id,
          p_book_id: seeded.bookId,
          p_copy_id: copy.id,
          p_book_title: `${prefix}Book`,
          p_book_author: `${prefix}Author`,
          p_book_isbn: null,
        }),
        supabase.rpc("borrow_book_copy_atomic", {
          p_card_id: c2.id,
          p_book_id: seeded.bookId,
          p_copy_id: copy.id,
          p_book_title: `${prefix}Book`,
          p_book_author: `${prefix}Author`,
          p_book_isbn: null,
        }),
      ]);

      const successes = [r1, r2].filter((r) => !r.error);
      const failures = [r1, r2].filter((r) => Boolean(r.error));

      expect(successes.length).toBe(1);
      expect(failures.length).toBe(1);
      expect(failures[0].error?.message).toContain("COPY_NOT_AVAILABLE");

      const { data: loans } = await supabase
        .from("library_card_books")
        .select("id")
        .eq("copy_id", copy.id);
      expect(loans?.length).toBe(1);

      const { data: copyRow } = await supabase
        .from("book_copies")
        .select("circulation_status")
        .eq("id", copy.id)
        .single();
      expect(copyRow?.circulation_status).toBe("Borrowed");
    } finally {
      await cleanupByPrefix(prefix);
    }
  });

  test("Test 50: borrow_card_books_atomic serializes concurrent member borrow-limit checks (FOR UPDATE)", async () => {
    const prefix = "dbaagent-50-";
    await cleanupByPrefix(prefix);
    const supabase = getSupabaseAdmin();
    try {
      const { user } = await seedPatron(prefix, { username: `${prefix}u1` });
      const { card: c1 } = await seedCard(prefix, user.id, "001");
      const { card: c2 } = await seedCard(prefix, user.id, "002");
      const seeded = await seedBook(prefix, { volumes: 4, available_copies: 4 });

      const items = [
        {
          book_id: seeded.bookId,
          qty: 2,
          title: `${prefix}Book`,
          author: `${prefix}Author`,
        },
      ];

      const [r1, r2] = await Promise.all([
        supabase.rpc("borrow_card_books_atomic", {
          p_card_id: c1.id,
          p_user_id: user.id,
          p_max_active: 2,
          p_items: items,
        }),
        supabase.rpc("borrow_card_books_atomic", {
          p_card_id: c2.id,
          p_user_id: user.id,
          p_max_active: 2,
          p_items: items,
        }),
      ]);

      const successes = [r1, r2].filter((r) => !r.error);
      const failures = [r1, r2].filter((r) => Boolean(r.error));

      expect(successes.length).toBe(1);
      expect(failures.length).toBe(1);
      expect(failures[0].error?.message).toContain("BORROW_LIMIT_EXCEEDED");

      const { data: activeLoans } = await supabase
        .from("library_card_books")
        .select("id")
        .in("card_id", [c1.id, c2.id])
        .eq("loan_status", "borrowed");
      expect(activeLoans?.length).toBe(2);
    } finally {
      await cleanupByPrefix(prefix);
    }
  });

  test("Test 68: borrow_card_books_atomic rolls back all items when a later item fails (REFERENCE_ONLY)", async () => {
    const prefix = "dbaagent-68-";
    await cleanupByPrefix(prefix);
    const supabase = getSupabaseAdmin();
    try {
      const { user } = await seedPatron(prefix, { username: `${prefix}u1` });
      const { card } = await seedCard(prefix, user.id, "001");
      const bookA = await seedBook(prefix, {
        title: `${prefix}Borrowable`,
        volumes: 1,
        available_copies: 1,
        is_borrowable: true,
      });
      const bookB = await seedBook(prefix, {
        title: `${prefix}ReferenceOnly`,
        volumes: 1,
        available_copies: 1,
        is_borrowable: false,
      });

      const { data, error } = await supabase.rpc("borrow_card_books_atomic", {
        p_card_id: card.id,
        p_user_id: user.id,
        p_max_active: 5,
        p_items: [
          {
            book_id: bookA.bookId,
            copy_id: bookA.copies[0].id,
            qty: 1,
            title: `${prefix}Borrowable`,
            author: `${prefix}Author`,
          },
          {
            book_id: bookB.bookId,
            copy_id: bookB.copies[0].id,
            qty: 1,
            title: `${prefix}ReferenceOnly`,
            author: `${prefix}Author`,
          },
        ],
      });

      expect(data).toBeNull();
      expect(error).not.toBeNull();
      expect(error?.message).toContain("REFERENCE_ONLY");

      // Book A must still be Available with 0 loans (full transaction rollback)
      const { data: copyA } = await supabase
        .from("book_copies")
        .select("circulation_status")
        .eq("id", bookA.copies[0].id)
        .single();
      expect(copyA?.circulation_status).toBe("Available");

      const { data: loans } = await supabase
        .from("library_card_books")
        .select("id")
        .eq("card_id", card.id);
      expect(loans?.length ?? 0).toBe(0);
    } finally {
      await cleanupByPrefix(prefix);
    }
  });

  test("Test 69: process_book_return_atomic enforces return idempotency on concurrent double-return", async () => {
    const prefix = "dbaagent-69-";
    await cleanupByPrefix(prefix);
    const supabase = getSupabaseAdmin();
    try {
      const { user } = await seedPatron(prefix, { username: `${prefix}u1` });
      const { card, today } = await seedCard(prefix, user.id, "001");
      const seeded = await seedBook(prefix, { volumes: 2, available_copies: 2 });
      const copy = seeded.copies[0];

      const { data: borrowRows, error: borrowErr } = await supabase.rpc(
        "borrow_book_copy_atomic",
        {
          p_card_id: card.id,
          p_book_id: seeded.bookId,
          p_copy_id: copy.id,
          p_book_title: `${prefix}Book`,
          p_book_author: `${prefix}Author`,
          p_book_isbn: null,
        }
      );
      expect(borrowErr).toBeNull();
      const cardBookId = borrowRows[0].card_book_id;

      const payload = {
        p_card_id: card.id,
        p_return_date: today,
        p_processed_by: user.id,
        p_items: [
          {
            card_book_id: cardBookId,
            qty_returned: 1,
            return_condition: "Good",
            condition_notes: "",
          },
        ],
      };

      const [ret1, ret2] = await Promise.all([
        supabase.rpc("process_book_return_atomic", payload),
        supabase.rpc("process_book_return_atomic", payload),
      ]);

      const successes = [ret1, ret2].filter((r) => !r.error);
      const failures = [ret1, ret2].filter((r) => Boolean(r.error));

      expect(successes.length).toBe(1);
      expect(failures.length).toBe(1);
      expect(failures[0].error?.code).toBe("23505");

      const { data: returns } = await supabase
        .from("book_returns")
        .select("id")
        .eq("card_id", card.id);
      expect(returns?.length).toBe(1);

      const { data: inv } = await supabase
        .from("book_inventory")
        .select("volumes, available_copies, borrowed_copies")
        .eq("book_id", seeded.bookId)
        .single();
      expect(inv).toEqual({ volumes: 2, available_copies: 2, borrowed_copies: 0 });
    } finally {
      await cleanupByPrefix(prefix);
    }
  });

  test("Test 74: inventory parity across create -> borrow -> return (Good + Damaged)", async () => {
    const prefix = "dbaagent-74-";
    await cleanupByPrefix(prefix);
    const supabase = getSupabaseAdmin();
    try {
      const { user } = await seedPatron(prefix, { username: `${prefix}u1` });
      const { card, today } = await seedCard(prefix, user.id, "001");
      const seeded = await seedBook(prefix, { volumes: 3, available_copies: 3 });

      const { data: borrowRows, error: borrowErr } = await supabase.rpc(
        "borrow_card_books_atomic",
        {
          p_card_id: card.id,
          p_user_id: user.id,
          p_max_active: 2,
          p_items: [
            {
              book_id: seeded.bookId,
              qty: 2,
              title: `${prefix}Book`,
              author: `${prefix}Author`,
            },
          ],
        }
      );
      expect(borrowErr).toBeNull();
      expect(borrowRows.length).toBe(2);

      // Check post-borrow inventory parity vs book_copies
      const { data: invAfterBorrow } = await supabase
        .from("book_inventory")
        .select("volumes, available_copies, borrowed_copies")
        .eq("book_id", seeded.bookId)
        .single();
      const { data: copiesAfterBorrow } = await supabase
        .from("book_copies")
        .select("circulation_status")
        .eq("book_id", seeded.bookId);
      const actualAvailAfterBorrow = (copiesAfterBorrow ?? []).filter(
        (c) => c.circulation_status === "Available"
      ).length;
      const actualBorrowedAfterBorrow = (copiesAfterBorrow ?? []).filter(
        (c) => c.circulation_status === "Borrowed"
      ).length;
      console.log(
        "TEST74_POST_BORROW_PARITY",
        JSON.stringify({
          invAfterBorrow,
          actualAvailAfterBorrow,
          actualBorrowedAfterBorrow,
        })
      );

      // Return 1 Good, 1 Damaged
      const { data: retData, error: retErr } = await supabase.rpc(
        "process_book_return_atomic",
        {
          p_card_id: card.id,
          p_return_date: today,
          p_processed_by: user.id,
          p_items: [
            {
              card_book_id: borrowRows[0].card_book_id,
              qty_returned: 1,
              return_condition: "Good",
              condition_notes: "",
            },
            {
              card_book_id: borrowRows[1].card_book_id,
              qty_returned: 1,
              return_condition: "Damaged",
              condition_notes: "Torn spine",
            },
          ],
        }
      );
      expect(retErr).toBeNull();
      expect((retData as { ok?: boolean })?.ok).toBe(true);

      const { data: invAfterReturn } = await supabase
        .from("book_inventory")
        .select("volumes, available_copies, borrowed_copies, damaged_copies, destroyed_copies, lost_copies, condition_status")
        .eq("book_id", seeded.bookId)
        .single();

      expect(invAfterReturn?.volumes).toBe(3);
      expect(invAfterReturn?.available_copies).toBe(2);
      expect(invAfterReturn?.borrowed_copies).toBe(0);
      expect(invAfterReturn?.damaged_copies).toBe(1);
      expect(invAfterReturn?.destroyed_copies).toBe(0);
      expect(invAfterReturn?.lost_copies).toBe(0);
      expect(invAfterReturn?.condition_status).toBe("Has Damaged Copies");

      // Also assert post-borrow parity (will surface drift if borrow_card_books_atomic skips book_inventory sync)
      expect(invAfterBorrow?.available_copies).toBe(actualAvailAfterBorrow);
      expect(invAfterBorrow?.borrowed_copies).toBe(actualBorrowedAfterBorrow);
    } finally {
      await cleanupByPrefix(prefix);
    }
  });

  test("Test 75: book_inventory CHECK constraints block negative counters and overflow sums (018)", async () => {
    const prefix = "dbaagent-75-";
    await cleanupByPrefix(prefix);
    const supabase = getSupabaseAdmin();
    try {
      const seeded = await seedBook(prefix, { volumes: 2, available_copies: 2 });

      const { error: negAvailErr } = await supabase
        .from("book_inventory")
        .update({ available_copies: -1 })
        .eq("book_id", seeded.bookId);
      expect(negAvailErr).not.toBeNull();
      expect(negAvailErr?.code).toBe("23514");

      const { error: negBorrowErr } = await supabase
        .from("book_inventory")
        .update({ borrowed_copies: -1 })
        .eq("book_id", seeded.bookId);
      expect(negBorrowErr).not.toBeNull();
      expect(negBorrowErr?.code).toBe("23514");

      // Exceeds volumes + 10 tolerance (2 + 10 = 12; setting 15 must violate chk_book_inventory_status_sum_le_volumes)
      const { error: sumOverflowErr } = await supabase
        .from("book_inventory")
        .update({ available_copies: 15 })
        .eq("book_id", seeded.bookId);
      expect(sumOverflowErr).not.toBeNull();
      expect(sumOverflowErr?.code).toBe("23514");
    } finally {
      await cleanupByPrefix(prefix);
    }
  });

  test("Test 96: migrations 013-019 schema & RPC dependencies (VARCHAR 255 username, replacement_pending block, library_holidays)", async () => {
    const prefix = "dbaagent-96-";
    await cleanupByPrefix(prefix);
    const supabase = getSupabaseAdmin();
    try {
      // 013: username > 60 chars (up to 255)
      const longUsername = `${prefix}${"a".repeat(100)}`;
      const { data: longUser, error: longUserErr } = await supabase
        .from("users")
        .insert({
          username: longUsername,
          password: "hashed-placeholder-value",
          firstname: `${prefix}First`,
          lastname: `${prefix}Last`,
          email_display: `${prefix}long@example.test`,
          role: "user",
          is_active: true,
          is_approved: true,
        })
        .select("id, username")
        .single();
      expect(longUserErr).toBeNull();
      expect(longUser?.username.length).toBeGreaterThan(100);

      // 016: library_holidays table exists
      const { error: holidaysErr } = await supabase
        .from("library_holidays")
        .select("id")
        .limit(1);
      expect(holidaysErr).toBeNull();

      // 017: replacement_pending blocks new borrows via borrow_card_books_atomic
      const { card: c1 } = await seedCard(prefix, longUser!.id, "001");
      const { card: c2 } = await seedCard(prefix, longUser!.id, "002");
      const seeded = await seedBook(prefix, { volumes: 2, available_copies: 2 });

      const { data: b1, error: b1Err } = await supabase.rpc(
        "borrow_book_copy_atomic",
        {
          p_card_id: c1.id,
          p_book_id: seeded.bookId,
          p_copy_id: seeded.copies[0].id,
          p_book_title: `${prefix}Book`,
          p_book_author: `${prefix}Author`,
          p_book_isbn: null,
        }
      );
      expect(b1Err).toBeNull();

      const { error: pendErr } = await supabase
        .from("library_card_books")
        .update({ loan_status: "replacement_pending" })
        .eq("id", b1[0].card_book_id);
      expect(pendErr).toBeNull();

      const { error: blockedErr } = await supabase.rpc(
        "borrow_card_books_atomic",
        {
          p_card_id: c2.id,
          p_user_id: longUser!.id,
          p_max_active: 5,
          p_items: [
            {
              book_id: seeded.bookId,
              copy_id: seeded.copies[1].id,
              qty: 1,
              title: `${prefix}Book`,
              author: `${prefix}Author`,
            },
          ],
        }
      );
      expect(blockedErr).not.toBeNull();
      expect(blockedErr?.message).toContain("REPLACEMENT_PENDING");
    } finally {
      await cleanupByPrefix(prefix);
    }
  });

  test("Baseline parity check after dbaagent suite", async () => {
    const counts = await getBaselineCounts();
    console.log("DBAAGENT_FINAL_COUNTS", JSON.stringify(counts));
    expect(counts.users).toBeGreaterThanOrEqual(4);
    expect(counts.books).toBeGreaterThanOrEqual(13);
    expect(counts.library_cards).toBeGreaterThanOrEqual(2);
  });
});
