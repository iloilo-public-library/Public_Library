import { test, expect } from "@playwright/test";
import {
  cleanupByPrefix,
  getBaselineCounts,
  getSupabaseAdmin,
  seedBook,
  seedPatron,
} from "./fixtures/helpers";

const PREFIX = "smoke-0-";

test.describe("Smoke E2E Gate", () => {
  test.afterEach(async () => {
    await cleanupByPrefix(PREFIX);
  });

  test("seeds book, borrows copy, processes return, and restores baseline counts", async () => {
    const supabase = getSupabaseAdmin();
    const baseline = await getBaselineCounts();

    // 1. Seed a patron and a prefixed library card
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

    // 2. Seed a book via create_book_with_copies and verify copy created
    const seeded = await seedBook(PREFIX, { volumes: 2, available_copies: 2 });
    expect(seeded.bookId).toBeGreaterThan(0);
    expect(seeded.copies.length).toBe(2);
    const targetCopy = seeded.copies[0];
    expect(targetCopy.circulation_status).toBe("Available");

    // 3. Borrow the copy via borrow_book_copy_atomic and verify loan created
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
    expect(Array.isArray(borrowRows)).toBe(true);
    expect(borrowRows.length).toBe(1);
    const cardBookId = borrowRows[0].card_book_id;
    expect(cardBookId).toBeGreaterThan(0);

    const { data: borrowedCopy } = await supabase
      .from("book_copies")
      .select("circulation_status")
      .eq("id", targetCopy.id)
      .single();
    expect(borrowedCopy?.circulation_status).toBe("Borrowed");

    // 4. Process return via process_book_return_atomic and verify return + inventory restored
    const { data: returnResult, error: returnErr } = await supabase.rpc(
      "process_book_return_atomic",
      {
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
      }
    );

    expect(returnErr).toBeNull();
    expect((returnResult as { ok?: boolean })?.ok).toBe(true);

    const { data: restoredCopy } = await supabase
      .from("book_copies")
      .select("circulation_status")
      .eq("id", targetCopy.id)
      .single();
    expect(restoredCopy?.circulation_status).toBe("Available");

    const { data: inv } = await supabase
      .from("book_inventory")
      .select("volumes, available_copies, borrowed_copies")
      .eq("book_id", seeded.bookId)
      .single();
    expect(inv?.volumes).toBe(2);
    expect(inv?.available_copies).toBe(2);
    expect(inv?.borrowed_copies).toBe(0);

    // 5. Cleanup and assert final counts equal baseline
    await cleanupByPrefix(PREFIX);
    const afterCleanup = await getBaselineCounts();
    console.log("BASELINE_COUNTS", JSON.stringify(baseline));
    console.log("AFTER_CLEANUP_COUNTS", JSON.stringify(afterCleanup));
    expect(afterCleanup).toEqual(baseline);
  });
});
