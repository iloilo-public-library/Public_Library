import { test, expect } from "@playwright/test";
import {
  cleanupByPrefix,
  getBaselineCounts,
  getSupabaseAdmin,
  seedBook,
  seedPatron,
} from "./fixtures/helpers";

test.describe("Research Agent — Data Integrity, Classification & Audit Ordering", () => {
  test("Test 49: Soft-delete and orphan integrity (PORTABILITY-RISK: RPC)", async () => {
    const PREFIX = "researchagent-49-";
    await cleanupByPrefix(PREFIX);
    const supabase = getSupabaseAdmin();
    const baseline = await getBaselineCounts();

    try {
      const { user } = await seedPatron(PREFIX);
      const today = new Date().toISOString().slice(0, 10);
      const dueDate = new Date(Date.now() + 7 * 86400000)
        .toISOString()
        .slice(0, 10);

      const { data: card, error: cardErr } = await supabase
        .from("library_cards")
        .insert({
          card_number: `${PREFIX}CARD-001`,
          card_type_category: "borrower",
          user_id: user.id,
          firstname: `${PREFIX}First`,
          lastname: `${PREFIX}Last`,
          date_issued: today,
          date_return: dueDate,
        })
        .select("*")
        .single();
      expect(cardErr).toBeNull();
      expect(card).toBeTruthy();

      const seeded = await seedBook(PREFIX, { volumes: 2, available_copies: 2 });
      const targetCopy = seeded.copies[0];

      const { data: borrowRows, error: borrowErr } = await supabase.rpc(
        "borrow_book_copy_atomic",
        {
          p_card_id: card.id,
          p_book_id: seeded.bookId,
          p_copy_id: targetCopy.id,
          p_book_title: `${PREFIX}Book`,
          p_book_author: `${PREFIX}Author`,
          p_book_isbn: null,
        }
      );
      expect(borrowErr).toBeNull();
      const cardBookId = borrowRows[0].card_book_id;

      // 1. Soft-deactivate user via is_active = false; verify card & loan remain linked
      const { error: deactErr } = await supabase
        .from("users")
        .update({ is_active: false })
        .eq("id", user.id);
      expect(deactErr).toBeNull();

      const { data: cardAfterSoft } = await supabase
        .from("library_cards")
        .select("id, user_id")
        .eq("id", card.id)
        .single();
      expect(cardAfterSoft?.user_id).toBe(user.id);

      // 2. Hard-delete user at DB layer: verify ON DELETE SET NULL creates orphan card
      const { error: delUserErr } = await supabase
        .from("users")
        .delete()
        .eq("id", user.id);
      expect(delUserErr).toBeNull();

      const { data: orphanCard } = await supabase
        .from("library_cards")
        .select("id, user_id")
        .eq("id", card.id)
        .single();
      expect(orphanCard).toBeTruthy();
      expect(orphanCard?.user_id).toBeNull();

      // 3. Hard-delete book at DB layer: verify ON DELETE SET NULL creates orphan active loan
      const { error: delBookErr } = await supabase
        .from("books")
        .delete()
        .eq("id", seeded.bookId);
      expect(delBookErr).toBeNull();

      const { data: orphanLoan } = await supabase
        .from("library_card_books")
        .select("id, book_id, copy_id, loan_status")
        .eq("id", cardBookId)
        .single();
      expect(orphanLoan).toBeTruthy();
      expect(orphanLoan?.book_id).toBeNull();
      expect(orphanLoan?.copy_id).toBeNull();
      expect(orphanLoan?.loan_status).toBe("borrowed");

      console.log(
        "TEST_49_EVIDENCE",
        JSON.stringify({
          softDeletePreservesFk: cardAfterSoft?.user_id === user.id,
          hardDeleteUserOrphanedCard: orphanCard?.user_id === null,
          hardDeleteBookOrphanedLoan:
            orphanLoan?.book_id === null &&
            orphanLoan?.copy_id === null &&
            orphanLoan?.loan_status === "borrowed",
        })
      );
    } finally {
      await cleanupByPrefix(PREFIX);
      const after = await getBaselineCounts();
      expect(after).toEqual(baseline);
    }
  });

  test("Test 76: Stale-state resurrection (PORTABILITY-RISK: RPC)", async () => {
    const PREFIX = "researchagent-76-";
    await cleanupByPrefix(PREFIX);
    const supabase = getSupabaseAdmin();
    const baseline = await getBaselineCounts();

    try {
      const { user } = await seedPatron(PREFIX);
      const today = new Date().toISOString().slice(0, 10);
      const dueDate = new Date(Date.now() + 7 * 86400000)
        .toISOString()
        .slice(0, 10);

      const { data: card, error: cardErr } = await supabase
        .from("library_cards")
        .insert({
          card_number: `${PREFIX}CARD-001`,
          card_type_category: "borrower",
          user_id: user.id,
          firstname: `${PREFIX}First`,
          lastname: `${PREFIX}Last`,
          date_issued: today,
          date_return: dueDate,
        })
        .select("*")
        .single();
      expect(cardErr).toBeNull();

      const seeded = await seedBook(PREFIX, { volumes: 1, available_copies: 1 });
      const targetCopy = seeded.copies[0];

      // 1. Retire copy (mark Destroyed / Unusable)
      const { error: retireErr } = await supabase
        .from("book_copies")
        .update({
          condition: "Destroyed",
          circulation_status: "Unusable",
          condition_notes: `${PREFIX}Retired`,
        })
        .eq("id", targetCopy.id);
      expect(retireErr).toBeNull();

      // 2. Attempt stale borrow via RPC against retired copy — must be rejected
      const { error: staleBorrowErr } = await supabase.rpc(
        "borrow_book_copy_atomic",
        {
          p_card_id: card.id,
          p_book_id: seeded.bookId,
          p_copy_id: targetCopy.id,
          p_book_title: `${PREFIX}Book`,
          p_book_author: `${PREFIX}Author`,
          p_book_isbn: null,
        }
      );
      expect(staleBorrowErr).not.toBeNull();

      // 3. Check if a stale direct update (no version/optimistic lock column) can resurrect the retired copy
      const { error: resurrectErr } = await supabase
        .from("book_copies")
        .update({
          condition: "Good",
          circulation_status: "Available",
        })
        .eq("id", targetCopy.id);
      expect(resurrectErr).toBeNull();

      const { data: resurrectedCopy } = await supabase
        .from("book_copies")
        .select("id, condition, circulation_status")
        .eq("id", targetCopy.id)
        .single();

      console.log(
        "TEST_76_EVIDENCE",
        JSON.stringify({
          staleBorrowRejected: Boolean(staleBorrowErr),
          staleBorrowError: staleBorrowErr?.message ?? null,
          resurrectedWithoutVersionGuard:
            resurrectedCopy?.circulation_status === "Available",
        })
      );

      expect(resurrectedCopy?.circulation_status).toBe("Available");
    } finally {
      await cleanupByPrefix(PREFIX);
      const after = await getBaselineCounts();
      expect(after).toEqual(baseline);
    }
  });

  test("Test 88: Data classification tagging", async () => {
    const PREFIX = "researchagent-88-";
    await cleanupByPrefix(PREFIX);
    const supabase = getSupabaseAdmin();
    const baseline = await getBaselineCounts();

    try {
      const { user } = await seedPatron(PREFIX, {
        firstname: `${PREFIX}Alice`,
        lastname: `${PREFIX}Tester`,
        phone_number: "09171234567",
      });

      // Inspect returned columns on users row for any classification/sensitivity tag
      const userColumns = Object.keys(user);
      const classificationCols = userColumns.filter((c) =>
        /classif|sensitiv|pii|data_tag|retention/i.test(c)
      );

      // Verify whether PII is stored plaintext when inserted directly without app-layer Fernet wrapper
      const isPhonePlaintext = user.phone_number === "09171234567";
      const isFirstnamePlaintext = user.firstname === `${PREFIX}Alice`;

      console.log(
        "TEST_88_EVIDENCE",
        JSON.stringify({
          userColumnCount: userColumns.length,
          classificationCols,
          isPhonePlaintext,
          isFirstnamePlaintext,
        })
      );

      // Assert empirical observation: no classification columns exist on users table
      expect(classificationCols.length).toBe(0);
      expect(isPhonePlaintext).toBe(true);
    } finally {
      await cleanupByPrefix(PREFIX);
      const after = await getBaselineCounts();
      expect(after).toEqual(baseline);
    }
  });

  test("Test 89: Audit timestamp ordering (PORTABILITY-RISK: RLS)", async () => {
    const PREFIX = "researchagent-89-";
    const supabase = getSupabaseAdmin();

    // Pre-cleanup any leftover audit entries with our prefix
    await supabase
      .from("error_logs")
      .delete()
      .ilike("message", `${PREFIX}%`);

    try {
      const insertedIds: number[] = [];
      for (let i = 1; i <= 3; i++) {
        const { data, error } = await supabase
          .from("error_logs")
          .insert({
            level: "info",
            source: "API",
            route: `/api/admin/data?resource=books`,
            method: "POST",
            status_code: 200,
            message: `${PREFIX}audit-event-${i}`,
            details: `actor_id=0 | target_id=${i} | seq=${i}`,
            user_email: "researchagent",
            resolved: false,
          })
          .select("id, created_at, message")
          .single();

        expect(error).toBeNull();
        expect(data).toBeTruthy();
        if (!data) throw new Error("Expected inserted error_logs row");
        insertedIds.push(data.id);
        // Small delay to ensure distinct timestamps
        await new Promise((r) => setTimeout(r, 25));
      }

      // Query using the same ordering as listErrorLogs (created_at DESC)
      const { data: logs, error: queryErr } = await supabase
        .from("error_logs")
        .select("id, created_at, message")
        .ilike("message", `${PREFIX}%`)
        .order("created_at", { ascending: false });

      expect(queryErr).toBeNull();
      expect(logs?.length).toBe(3);

      const orderedMessages = (logs ?? []).map((l) => l.message);
      const timestamps = (logs ?? []).map((l) => new Date(l.created_at).getTime());

      // Verify descending monotonic order (event-3, event-2, event-1)
      expect(orderedMessages).toEqual([
        `${PREFIX}audit-event-3`,
        `${PREFIX}audit-event-2`,
        `${PREFIX}audit-event-1`,
      ]);
      expect(timestamps[0]).toBeGreaterThanOrEqual(timestamps[1]);
      expect(timestamps[1]).toBeGreaterThanOrEqual(timestamps[2]);

      console.log(
        "TEST_89_EVIDENCE",
        JSON.stringify({
          insertedIds,
          orderedMessages,
          timestamps,
          monotonicDesc:
            timestamps[0] >= timestamps[1] && timestamps[1] >= timestamps[2],
        })
      );
    } finally {
      await supabase
        .from("error_logs")
        .delete()
        .ilike("message", `${PREFIX}%`);
    }
  });
});
