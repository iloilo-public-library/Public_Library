import {
  computeOverdueDays,
  computeOverdueFine,
  isReferenceSectionBook,
} from "../../src/lib/circulation/rules.ts";

const BORROWABLE_COPY_CONDITIONS = new Set(["Good", "Fair"]);
const ACTIVE_STATUSES = new Set(["borrowed", "overdue"]);

function ensureTable(db, name) {
  if (!Array.isArray(db[name])) {
    db[name] = [];
  }
  return db[name];
}

/**
 * Creates a faithful in-memory Postgres RPC simulator for migrations 017-019
 * (create_book_with_copies, borrow_book_copy_atomic, borrow_card_books_atomic,
 * process_book_return_atomic) used by unit tests under tests/unit/.
 */
export function createAtomicRpcMock(db, getNextId, options = {}) {
  return async function rpc(name, args = {}) {
    if (name === "create_book_with_copies") {
      const books = ensureTable(db, "books");
      const inventory = ensureTable(db, "book_inventory");
      const copies = ensureTable(db, "book_copies");

      const volumes = Math.max(0, Number(args.p_volumes ?? 1) || 0);
      const available = Math.max(0, Number(args.p_available_copies ?? volumes) || 0);
      const damaged = Math.max(0, Number(args.p_damaged_copies ?? 0) || 0);
      const destroyed = Math.max(0, Number(args.p_destroyed_copies ?? 0) || 0);
      const lost = Math.max(0, Number(args.p_lost_copies ?? 0) || 0);

      if (available + damaged + destroyed + lost > volumes) {
        return {
          data: null,
          error: { code: "23514", message: "INVENTORY_CONSTRAINT_VIOLATION" },
        };
      }

      const bookId = getNextId();
      const bookRow = {
        id: bookId,
        title: args.p_title ?? "",
        author: args.p_author ?? "",
        isbn: args.p_isbn ?? null,
        call_number: args.p_call_number ?? null,
        catalog_code: args.p_catalog_code ?? null,
        class: args.p_class ?? null,
        category: args.p_category ?? null,
        publisher: args.p_publisher ?? null,
        published_date: args.p_published_date ?? null,
        subtitle: args.p_subtitle ?? null,
        description: args.p_description ?? null,
        language: args.p_language ?? "en",
        thumbnail_url: args.p_thumbnail_url ?? null,
        api_source: args.p_api_source ?? "Manual",
        source_of_fund: args.p_source_of_fund ?? null,
        copy_right: args.p_copy_right ?? null,
        cost_price: args.p_cost_price ?? null,
        page_count: args.p_page_count ?? null,
        date_received: args.p_date_received ?? null,
        edition: args.p_edition ?? null,
        is_borrowable: args.p_is_borrowable !== false,
      };
      books.push(bookRow);

      const explicitCopies = Array.isArray(args.p_copies_json) ? args.p_copies_json : null;
      const prefix = String(args.p_accession_prefix || `ICPL-${String(bookId).padStart(4, "0")}`);
      const createdCopies = [];

      if (explicitCopies && explicitCopies.length > 0) {
        explicitCopies.forEach((cp, idx) => {
          const copyRow = {
            id: getNextId(),
            book_id: bookId,
            copy_number: idx + 1,
            accession_number: `${prefix}-C${String(idx + 1).padStart(3, "0")}`,
            condition: cp.condition ?? "Good",
            circulation_status: cp.circulation_status ?? "Available",
            condition_notes: cp.condition_notes ?? "",
            shelf_location: args.p_shelf_location ?? "",
          };
          copies.push(copyRow);
          createdCopies.push(copyRow);
        });
      } else {
        for (let i = 1; i <= volumes; i++) {
          const copyRow = {
            id: getNextId(),
            book_id: bookId,
            copy_number: i,
            accession_number: `${prefix}-C${String(i).padStart(3, "0")}`,
            condition: "Good",
            circulation_status: "Available",
            condition_notes: "",
            shelf_location: args.p_shelf_location ?? "",
          };
          copies.push(copyRow);
          createdCopies.push(copyRow);
        }
      }

      const finalVolumes = createdCopies.length || volumes;
      const finalAvail = createdCopies.filter((c) => c.circulation_status === "Available").length;
      const finalBorrowed = createdCopies.filter((c) => c.circulation_status === "Borrowed").length;
      const finalDamaged = createdCopies.filter((c) => c.condition === "Damaged").length;
      const finalDestroyed = createdCopies.filter((c) => c.condition === "Destroyed").length;
      const finalLost = createdCopies.filter((c) => c.condition === "Lost").length;
      const status = finalAvail > 0 ? "Available" : "Unavailable";
      const conditionStatus = finalDamaged > 0 || finalLost > 0 ? "Needs Attention" : "Good";

      inventory.push({
        id: getNextId(),
        book_id: bookId,
        volumes: finalVolumes,
        available_copies: finalAvail,
        borrowed_copies: finalBorrowed,
        damaged_copies: finalDamaged,
        destroyed_copies: finalDestroyed,
        lost_copies: finalLost,
        shelf_location: args.p_shelf_location ?? "",
        status,
        condition_status: conditionStatus,
      });

      return {
        data: {
          id: bookId,
          book_id: bookId,
          volumes: finalVolumes,
          available_copies: finalAvail,
          borrowed_copies: finalBorrowed,
          damaged_copies: finalDamaged,
          destroyed_copies: finalDestroyed,
          lost_copies: finalLost,
          condition_status: conditionStatus,
          status,
          audit_details: `created_book_id=${bookId} volumes=${finalVolumes}`,
        },
        error: null,
      };
    }

    if (name === "borrow_book_copy_atomic") {
      const books = ensureTable(db, "books");
      const copies = ensureTable(db, "book_copies");
      const cardBooks = ensureTable(db, "library_card_books");

      const book = books.find((b) => Number(b.id) === Number(args.p_book_id));
      if (book && isReferenceSectionBook(book)) {
        return { data: null, error: { code: "P0001", message: "REFERENCE_ONLY" } };
      }

      const copy = copies.find(
        (c) =>
          Number(c.id) === Number(args.p_copy_id) &&
          Number(c.book_id) === Number(args.p_book_id)
      );
      if (
        !copy ||
        copy.circulation_status !== "Available" ||
        !BORROWABLE_COPY_CONDITIONS.has(String(copy.condition ?? "Good"))
      ) {
        return { data: null, error: { code: "P0001", message: "COPY_NOT_AVAILABLE" } };
      }

      copy.circulation_status = "Borrowed";
      const cardBookId = getNextId();
      cardBooks.push({
        id: cardBookId,
        card_id: Number(args.p_card_id),
        book_id: Number(args.p_book_id),
        copy_id: Number(copy.id),
        book_title: args.p_book_title ?? "",
        book_author: args.p_book_author ?? "",
        book_isbn: args.p_book_isbn ?? "",
        quantity: 1,
        loan_status: "borrowed",
        fine_amount: 0,
        fine_paid: false,
        fine_waived: false,
      });

      return {
        data: [{ claimed_copy_id: copy.id, card_book_id: cardBookId }],
        error: null,
      };
    }

    if (name === "borrow_card_books_atomic") {
      const books = ensureTable(db, "books");
      const inventory = ensureTable(db, "book_inventory");
      const copies = ensureTable(db, "book_copies");
      const cards = ensureTable(db, "library_cards");
      const cardBooks = ensureTable(db, "library_card_books");

      const items = Array.isArray(args.p_items) ? args.p_items : [];
      if (items.length === 0) {
        return { data: null, error: { code: "P0001", message: "INVALID_BORROW_ITEMS" } };
      }

      const userId = args.p_user_id ? Number(args.p_user_id) : null;
      const maxActive = Number(args.p_max_active ?? 5) || 5;

      if (userId) {
        const userCardIds = new Set(
          cards.filter((c) => Number(c.user_id) === userId).map((c) => Number(c.id))
        );
        const userLoans = cardBooks.filter((cb) => userCardIds.has(Number(cb.card_id)));
        if (userLoans.some((cb) => cb.loan_status === "replacement_pending")) {
          return { data: null, error: { code: "P0001", message: "REPLACEMENT_PENDING" } };
        }
        const activeCount = userLoans
          .filter((cb) => ACTIVE_STATUSES.has(String(cb.loan_status ?? "borrowed")))
          .reduce((sum, cb) => sum + (Number(cb.quantity ?? 1) || 1), 0);
        const requestedTotal = items.reduce((sum, it) => sum + Math.max(1, Number(it.qty ?? 1) || 1), 0);
        if (activeCount + requestedTotal > maxActive) {
          return { data: null, error: { code: "P0001", message: "BORROW_LIMIT_EXCEEDED" } };
        }
      }

      // Phase 1: Validate all items before any mutation (transactional rollback guarantee)
      const planned = [];
      const reservedCopyIds = new Set();
      const invDeltaByBook = new Map();

      for (const item of items) {
        const bookId = Number(item.book_id);
        const qty = Math.max(1, Number(item.qty ?? 1) || 1);
        const book = books.find((b) => Number(b.id) === bookId);
        const inv = inventory.find((r) => Number(r.book_id) === bookId);

        if (
          book &&
          isReferenceSectionBook({
            ...book,
            shelf_location: inv?.shelf_location ?? book.shelf_location,
          })
        ) {
          return { data: null, error: { code: "P0001", message: "REFERENCE_ONLY" } };
        }

        const bookCopies = copies.filter((c) => Number(c.book_id) === bookId);
        if (bookCopies.length > 0) {
          const pickedCopies = [];
          if (item.copy_id) {
            const explicit = bookCopies.find((c) => Number(c.id) === Number(item.copy_id));
            if (
              !explicit ||
              reservedCopyIds.has(explicit.id) ||
              explicit.circulation_status !== "Available" ||
              !BORROWABLE_COPY_CONDITIONS.has(String(explicit.condition ?? "Good"))
            ) {
              return { data: null, error: { code: "P0001", message: "COPY_NOT_AVAILABLE" } };
            }
            if (isReferenceSectionBook({ shelf_location: explicit.shelf_location })) {
              return { data: null, error: { code: "P0001", message: "REFERENCE_ONLY" } };
            }
            reservedCopyIds.add(explicit.id);
            pickedCopies.push(explicit);
          } else {
            for (let k = 0; k < qty; k++) {
              const candidate = bookCopies.find(
                (c) =>
                  !reservedCopyIds.has(c.id) &&
                  c.circulation_status === "Available" &&
                  BORROWABLE_COPY_CONDITIONS.has(String(c.condition ?? "Good")) &&
                  !isReferenceSectionBook({ shelf_location: c.shelf_location })
              );
              if (!candidate) {
                return { data: null, error: { code: "P0001", message: "COPY_NOT_AVAILABLE" } };
              }
              reservedCopyIds.add(candidate.id);
              pickedCopies.push(candidate);
            }
          }
          planned.push({ item, mode: "copies", pickedCopies });
        } else {
          const prevUsed = invDeltaByBook.get(bookId) ?? 0;
          const avail = Number(inv?.available_copies ?? 0);
          if (!inv || avail - prevUsed < qty) {
            return { data: null, error: { code: "P0001", message: "COPY_NOT_AVAILABLE" } };
          }
          invDeltaByBook.set(bookId, prevUsed + qty);
          planned.push({ item, mode: "legacy_inventory", inv, qty });
        }
      }

      // Phase 2: Commit all mutations atomically
      const resultRows = [];
      for (const entry of planned) {
        if (entry.mode === "copies") {
          for (const cp of entry.pickedCopies) {
            cp.circulation_status = "Borrowed";
            const cardBookId = getNextId();
            cardBooks.push({
              id: cardBookId,
              card_id: Number(args.p_card_id),
              book_id: Number(entry.item.book_id),
              copy_id: Number(cp.id),
              book_title: entry.item.title ?? "",
              book_author: entry.item.author ?? "",
              book_isbn: entry.item.isbn ?? "",
              quantity: 1,
              loan_status: "borrowed",
              fine_amount: 0,
              fine_paid: false,
              fine_waived: false,
            });
            resultRows.push({ claimed_copy_id: cp.id, card_book_id: cardBookId });
          }
        } else {
          entry.inv.available_copies = Math.max(0, Number(entry.inv.available_copies ?? 0) - entry.qty);
          entry.inv.borrowed_copies = Number(entry.inv.borrowed_copies ?? 0) + entry.qty;
          const cardBookId = getNextId();
          cardBooks.push({
            id: cardBookId,
            card_id: Number(args.p_card_id),
            book_id: Number(entry.item.book_id),
            copy_id: null,
            book_title: entry.item.title ?? "",
            book_author: entry.item.author ?? "",
            book_isbn: entry.item.isbn ?? "",
            quantity: entry.qty,
            loan_status: "borrowed",
            fine_amount: 0,
            fine_paid: false,
            fine_waived: false,
          });
          resultRows.push({ claimed_copy_id: null, card_book_id: cardBookId });
        }
      }

      return { data: resultRows, error: null };
    }

    if (name === "process_book_return_atomic") {
      if (options.failUpdateTable === "library_card_books") {
        return {
          data: null,
          error: options.failUpdateError ?? { code: "23514", message: "Check constraint violation" },
        };
      }

      const cards = ensureTable(db, "library_cards");
      const cardBooks = ensureTable(db, "library_card_books");
      const copies = ensureTable(db, "book_copies");
      const inventory = ensureTable(db, "book_inventory");
      const returns = ensureTable(db, "book_returns");
      const returnItems = ensureTable(db, "book_return_items");
      const holidays = ensureTable(db, "library_holidays").map((h) => String(h.holiday_date));

      const cardId = Number(args.p_card_id);
      const returnDate = String(args.p_return_date ?? "");
      const items = Array.isArray(args.p_items) ? args.p_items : [];
      const card = cards.find((c) => Number(c.id) === cardId);

      // Validate all items first
      const resolved = [];
      for (const it of items) {
        const lcb = cardBooks.find(
          (cb) => Number(cb.id) === Number(it.card_book_id) && Number(cb.card_id) === cardId
        );
        if (!lcb) {
          return { data: null, error: { code: "P0001", message: "LOAN_NOT_FOUND" } };
        }
        if (!ACTIVE_STATUSES.has(String(lcb.loan_status ?? "borrowed"))) {
          return { data: null, error: { code: "23505", message: "ALREADY_RETURNED" } };
        }
        const alreadyReturned = returnItems
          .filter((ri) => Number(ri.card_book_id) === Number(lcb.id))
          .reduce((s, ri) => s + (Number(ri.qty_returned ?? 0) || 0), 0);
        const remaining = Math.max(0, (Number(lcb.quantity ?? 1) || 1) - alreadyReturned);
        const qtyReturned = Math.max(1, Number(it.qty_returned ?? 1) || 1);
        if (qtyReturned > remaining) {
          return { data: null, error: { code: "23514", message: "INVENTORY_CONSTRAINT_VIOLATION" } };
        }
        resolved.push({ it, lcb, qtyReturned, remainingAfter: remaining - qtyReturned });
      }

      const dueDate = card?.date_return ? String(card.date_return) : "";
      const overdueDays = dueDate ? computeOverdueDays(dueDate, returnDate, holidays) : 0;
      let totalFine = 0;

      const returnId = getNextId();
      returns.push({
        id: returnId,
        card_id: cardId,
        return_date: returnDate,
        processed_by: args.p_processed_by ?? null,
        overdue_days: overdueDays,
        fine_amount: 0,
        created_at: args.p_now ?? new Date().toISOString(),
      });

      for (const { it, lcb, qtyReturned, remainingAfter } of resolved) {
        const cond = String(it.return_condition ?? "Good");
        const isIncident = cond === "Damaged" || cond === "Lost";
        const itemFine = computeOverdueFine(overdueDays, qtyReturned);
        totalFine += itemFine;

        returnItems.push({
          id: getNextId(),
          return_id: returnId,
          card_book_id: lcb.id,
          book_id: lcb.book_id,
          copy_id: lcb.copy_id ?? null,
          qty_returned: qtyReturned,
          return_condition: cond,
          condition_notes: it.condition_notes ?? "",
          affidavit_reference: it.affidavit_reference ?? null,
          fine_amount: itemFine,
        });

        if (isIncident) {
          lcb.loan_status = "replacement_pending";
          lcb.fine_amount = 0;
          if (it.affidavit_reference) {
            lcb.affidavit_reference = it.affidavit_reference;
          }
        } else if (remainingAfter === 0) {
          lcb.loan_status = "returned";
          lcb.fine_amount = itemFine;
        } else {
          lcb.fine_amount = Number(lcb.fine_amount ?? 0) + itemFine;
        }

        if (lcb.copy_id) {
          const cp = copies.find((c) => Number(c.id) === Number(lcb.copy_id));
          if (cp) {
            cp.condition = cond;
            cp.circulation_status = isIncident ? "Unusable" : "Available";
          }
          const bookCopies = copies.filter((c) => Number(c.book_id) === Number(lcb.book_id));
          const inv = inventory.find((r) => Number(r.book_id) === Number(lcb.book_id));
          if (inv && bookCopies.length > 0) {
            inv.volumes = bookCopies.length;
            inv.available_copies = bookCopies.filter((c) => c.circulation_status === "Available").length;
            inv.borrowed_copies = bookCopies.filter((c) => c.circulation_status === "Borrowed").length;
            inv.damaged_copies = bookCopies.filter((c) => c.condition === "Damaged").length;
            inv.lost_copies = bookCopies.filter((c) => c.condition === "Lost").length;
          }
        } else {
          const inv = inventory.find((r) => Number(r.book_id) === Number(lcb.book_id));
          if (inv) {
            inv.borrowed_copies = Math.max(0, Number(inv.borrowed_copies ?? 0) - qtyReturned);
            if (cond === "Damaged") {
              inv.damaged_copies = Number(inv.damaged_copies ?? 0) + qtyReturned;
            } else if (cond === "Lost") {
              inv.lost_copies = Number(inv.lost_copies ?? 0) + qtyReturned;
            } else {
              inv.available_copies = Number(inv.available_copies ?? 0) + qtyReturned;
            }
          }
        }
      }

      const retRow = returns.find((r) => r.id === returnId);
      if (retRow) retRow.fine_amount = totalFine;

      return {
        data: {
          return_id: returnId,
          overdue_days: overdueDays,
          fine_amount: totalFine,
          audit_details: `return_id=${returnId} items=${resolved.length} fine=${totalFine}`,
        },
        error: null,
      };
    }

    return {
      data: null,
      error: { code: "42883", message: `function ${name} does not exist` },
    };
  };
}
