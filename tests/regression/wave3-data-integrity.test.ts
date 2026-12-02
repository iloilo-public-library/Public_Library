import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { SessionPayload } from "@/lib/auth/session";
import { AdminMutationError } from "@/repositories/shared";
import {
  claimCopyAtomically,
  borrowSnapshotsAtomically,
  mutateLibraryCards,
  queryLibraryCards,
  renewLibraryCardAtomically,
} from "@/repositories/library-cards";
import {
  mutateInventory,
  queryInventory,
  recomputeBookInventoryCounts,
  syncBookCopiesInDb,
} from "@/repositories/inventory";
import { BookConflictError, mutateBooks, queryBooks } from "@/repositories/books";
import {
  DATA_CLASSIFICATION_REGISTRY,
  recordAuditEvent,
  scrubSensitiveDetails,
} from "@/lib/audit/audit-logger";
import {
  clearAllErrorLogs,
  listErrorLogs,
  nextMonotonicUtcIso,
  recordErrorLog,
} from "@/lib/audit/error-logger";

type Row = Record<string, unknown>;

function createStatefulSupabase(seed: Partial<Record<string, Row[]>> = {}) {
  const db: Record<string, Row[]> = {
    users: [
      { id: 1, role: "admin", is_active: true, is_approved: true, firstname: "Admin", lastname: "One" },
      { id: 2, role: "librarian", is_active: true, is_approved: true, firstname: "Lib", lastname: "One" },
      { id: 10, role: "user", is_active: true, is_approved: true, firstname: "Active", lastname: "Patron" },
      { id: 11, role: "user", is_active: false, is_approved: true, firstname: "Inactive", lastname: "Patron" },
      { id: 12, role: "user", is_active: true, is_approved: false, firstname: "Pending", lastname: "Patron" },
    ],
    login_sessions: [
      { id: 1, user_id: 1, session_token: "admin-tok", logout_at: null },
      { id: 2, user_id: 2, session_token: "lib-tok", logout_at: null },
    ],
    books: [],
    book_inventory: [],
    book_copies: [],
    library_cards: [],
    library_card_books: [],
    book_returns: [],
    book_return_items: [],
    fine_payments: [],
    library_holidays: [],
    error_logs: [],
    backup_logs: [],
  };

  for (const [k, v] of Object.entries(seed)) {
    if (v) db[k] = v.map((r) => ({ ...r }));
  }

  let seq = 5000;
  const orderCalls: Array<{ table: string; col: string; ascending: boolean }> = [];

  function applyFilters(rows: Row[], filters: Array<{ op: string; col: string; val: unknown }>) {
    return rows.filter((row) => {
      for (const f of filters) {
        if (f.op === "eq" && row[f.col] !== f.val) return false;
        if (f.op === "neq" && row[f.col] === f.val) return false;
        if (f.op === "in" && !(f.val as unknown[]).includes(row[f.col])) return false;
        if (f.op === "is" && f.val === null && row[f.col] !== null && row[f.col] !== undefined) {
          return false;
        }
        if (f.op === "not_is_null" && (row[f.col] === null || row[f.col] === undefined)) {
          return false;
        }
        if (f.op === "or" && f.val === "is_locked.eq.true,failed_attempts.gt.0") {
          if (!row.is_locked && !(Number(row.failed_attempts ?? 0) > 0)) {
            return false;
          }
        }
      }
      return true;
    });
  }

  function from(table: string) {
    const state: {
      op: "select" | "insert" | "update" | "upsert" | "delete";
      payload: unknown;
      filters: Array<{ op: string; col: string; val: unknown }>;
      orders: Array<{ col: string; ascending: boolean }>;
      limitN: number | null;
      mode: "many" | "single" | "maybeSingle";
      onConflict?: string;
    } = {
      op: "select",
      payload: null,
      filters: [],
      orders: [],
      limitN: null,
      mode: "many",
    };

    const exec = async (): Promise<{ data: unknown; error: null | { code?: string; message: string } }> => {
      const rows = db[table] ?? [];

      if (state.op === "insert") {
        const items = Array.isArray(state.payload) ? state.payload : [state.payload];
        const inserted = items.map((it) => {
          const rec = {
            id: (it as Row).id ?? seq++,
            created_at: (it as Row).created_at ?? new Date().toISOString(),
            ...(it as Row),
          };
          rows.push(rec);
          return rec;
        });
        db[table] = rows;
        if (state.mode === "single" || state.mode === "maybeSingle") {
          return { data: inserted[0] ?? null, error: null };
        }
        return { data: inserted, error: null };
      }

      if (state.op === "upsert") {
        const items = Array.isArray(state.payload) ? state.payload : [state.payload];
        const out: Row[] = [];
        for (const item of items as Row[]) {
          const existing =
            table === "book_copies"
              ? rows.find(
                  (r) =>
                    Number(r.book_id) === Number(item.book_id) &&
                    Number(r.copy_number) === Number(item.copy_number)
                )
              : undefined;
          if (existing) {
            Object.assign(existing, item);
            out.push(existing);
          } else {
            const rec = { id: seq++, ...item };
            rows.push(rec);
            out.push(rec);
          }
        }
        db[table] = rows;
        return { data: out, error: null };
      }

      if (state.op === "update") {
        const matched = applyFilters(rows, state.filters);
        const patch = state.payload as Row;
        for (const r of matched) {
          Object.assign(r, patch);
        }
        if (state.mode === "single" || state.mode === "maybeSingle") {
          return { data: matched[0] ?? null, error: null };
        }
        return { data: matched, error: null };
      }

      if (state.op === "delete") {
        const matched = applyFilters(rows, state.filters);
        const delSet = new Set(matched);
        db[table] = rows.filter((r) => !delSet.has(r));
        if (state.mode === "single" || state.mode === "maybeSingle") {
          return { data: matched[0] ?? null, error: null };
        }
        return { data: matched, error: null };
      }

      let result = [...applyFilters(rows, state.filters)];
      if (state.orders.length > 0) {
        result.sort((a, b) => {
          for (const o of state.orders) {
            const va = a[o.col];
            const vb = b[o.col];
            if (va === vb) continue;
            if (va === undefined || va === null) return o.ascending ? -1 : 1;
            if (vb === undefined || vb === null) return o.ascending ? 1 : -1;
            const cmp =
              typeof va === "number" && typeof vb === "number"
                ? va - vb
                : String(va).localeCompare(String(vb));
            if (cmp !== 0) return o.ascending ? cmp : -cmp;
          }
          return 0;
        });
      }
      if (state.limitN !== null) {
        result = result.slice(0, state.limitN);
      }
      if (state.mode === "single" || state.mode === "maybeSingle") {
        return { data: result[0] ?? null, error: null };
      }
      return { data: result, error: null };
    };

    const builder: Record<string, unknown> = {
      select: vi.fn(() => builder),
      insert: vi.fn((payload: unknown) => {
        state.op = "insert";
        state.payload = payload;
        return builder;
      }),
      upsert: vi.fn((payload: unknown, opts?: { onConflict?: string }) => {
        state.op = "upsert";
        state.payload = payload;
        state.onConflict = opts?.onConflict;
        return builder;
      }),
      update: vi.fn((payload: unknown) => {
        state.op = "update";
        state.payload = payload;
        return builder;
      }),
      delete: vi.fn(() => {
        state.op = "delete";
        return builder;
      }),
      eq: vi.fn((col: string, val: unknown) => {
        state.filters.push({ op: "eq", col, val });
        return builder;
      }),
      neq: vi.fn((col: string, val: unknown) => {
        state.filters.push({ op: "neq", col, val });
        return builder;
      }),
      in: vi.fn((col: string, val: unknown[]) => {
        state.filters.push({ op: "in", col, val });
        return builder;
      }),
      is: vi.fn((col: string, val: unknown) => {
        state.filters.push({ op: "is", col, val });
        return builder;
      }),
      not: vi.fn((col: string, op: string, val: unknown) => {
        if (op === "is" && val === null) {
          state.filters.push({ op: "not_is_null", col, val: null });
        }
        return builder;
      }),
      or: vi.fn((expr: string) => {
        state.filters.push({ op: "or", col: "", val: expr });
        return builder;
      }),
      order: vi.fn((col: string, opts?: { ascending?: boolean }) => {
        const asc = opts?.ascending !== false;
        state.orders.push({ col, ascending: asc });
        orderCalls.push({ table, col, ascending: asc });
        return builder;
      }),
      limit: vi.fn((n: number) => {
        state.limitN = n;
        return builder;
      }),
      single: vi.fn(() => {
        state.mode = "single";
        return exec();
      }),
      maybeSingle: vi.fn(() => {
        state.mode = "maybeSingle";
        return exec();
      }),
      then: (resolve: (v: unknown) => void, reject?: (e: unknown) => void) =>
        exec().then(resolve, reject),
    };
    return builder;
  }

  // Transactional RPC simulator mirroring migrations 014, 017, 019
  const rpc = vi.fn(async (fnName: string, args: Record<string, unknown>) => {
    if (fnName === "borrow_book_copy_atomic") {
      const copy = db.book_copies.find(
        (c) =>
          Number(c.id) === Number(args.p_copy_id) &&
          Number(c.book_id) === Number(args.p_book_id) &&
          c.circulation_status === "Available" &&
          (c.condition === "Good" || c.condition === "Fair")
      );
      if (!copy) {
        return { data: null, error: { code: "P0001", message: "COPY_NOT_AVAILABLE" } };
      }
      copy.circulation_status = "Borrowed";
      const lcbId = seq++;
      db.library_card_books.push({
        id: lcbId,
        card_id: args.p_card_id,
        book_id: args.p_book_id,
        copy_id: copy.id,
        quantity: 1,
        loan_status: "borrowed",
      });
      return { data: [{ card_book_id: lcbId, claimed_copy_id: copy.id }], error: null };
    }

    if (fnName === "borrow_card_books_atomic") {
      const userId = args.p_user_id ? Number(args.p_user_id) : null;
      const cardId = Number(args.p_card_id);
      const maxActive = Number(args.p_max_active ?? 2);
      const items = (args.p_items ?? []) as Array<Record<string, unknown>>;
      const requestedQty = items.reduce((s, it) => s + Math.max(1, Number(it.qty ?? 1)), 0);

      if (userId) {
        const userCardIds = new Set(
          db.library_cards
            .filter((lc) => Number(lc.user_id) === userId && Number(lc.id) !== cardId)
            .map((lc) => Number(lc.id))
        );
        const activeCount = db.library_card_books
          .filter(
            (lcb) =>
              userCardIds.has(Number(lcb.card_id)) &&
              (lcb.loan_status === "borrowed" || lcb.loan_status === "overdue")
          )
          .reduce((s, lcb) => s + Math.max(1, Number(lcb.quantity ?? 1)), 0);
        if (activeCount + requestedQty > maxActive) {
          return { data: null, error: { code: "P0001", message: "BORROW_LIMIT_EXCEEDED" } };
        }
      } else if (requestedQty > maxActive) {
        return { data: null, error: { code: "P0001", message: "BORROW_LIMIT_EXCEEDED" } };
      }

      // Snapshot state for full transaction rollback on any item failure
      const copyBackup = db.book_copies.map((c) => ({ ...c }));
      const lcbBackup = db.library_card_books.map((l) => ({ ...l }));
      const returnedRows: Array<{ card_book_id: number; claimed_copy_id: number | null; book_id: number }> = [];

      for (const item of items) {
        const bookId = Number(item.book_id);
        const copyId = item.copy_id ? Number(item.copy_id) : null;
        const qty = Math.max(1, Number(item.qty ?? 1));
        const book = db.books.find((b) => Number(b.id) === bookId);
        if (book && book.is_borrowable === false) {
          db.book_copies = copyBackup;
          db.library_card_books = lcbBackup;
          return { data: null, error: { code: "P0001", message: "REFERENCE_ONLY" } };
        }

        if (copyId) {
          const cp = db.book_copies.find(
            (c) =>
              Number(c.id) === copyId &&
              Number(c.book_id) === bookId &&
              c.circulation_status === "Available" &&
              (c.condition === "Good" || c.condition === "Fair")
          );
          if (!cp) {
            db.book_copies = copyBackup;
            db.library_card_books = lcbBackup;
            return { data: null, error: { code: "P0001", message: "COPY_NOT_AVAILABLE" } };
          }
          cp.circulation_status = "Borrowed";
          const lcbId = seq++;
          db.library_card_books.push({
            id: lcbId,
            card_id: cardId,
            book_id: bookId,
            copy_id: cp.id,
            quantity: 1,
            loan_status: "borrowed",
          });
          returnedRows.push({ card_book_id: lcbId, claimed_copy_id: Number(cp.id), book_id: bookId });
        } else {
          for (let i = 0; i < qty; i++) {
            const availCopies = db.book_copies
              .filter(
                (c) =>
                  Number(c.book_id) === bookId &&
                  c.circulation_status === "Available" &&
                  (c.condition === "Good" || c.condition === "Fair")
              )
              .sort((a, b) => Number(a.copy_number) - Number(b.copy_number) || Number(a.id) - Number(b.id));
            const cp = availCopies[0];
            if (!cp) {
              db.book_copies = copyBackup;
              db.library_card_books = lcbBackup;
              return { data: null, error: { code: "P0001", message: "COPY_NOT_AVAILABLE" } };
            }
            cp.circulation_status = "Borrowed";
            const lcbId = seq++;
            db.library_card_books.push({
              id: lcbId,
              card_id: cardId,
              book_id: bookId,
              copy_id: cp.id,
              quantity: 1,
              loan_status: "borrowed",
            });
            returnedRows.push({ card_book_id: lcbId, claimed_copy_id: Number(cp.id), book_id: bookId });
          }
        }
      }

      return { data: returnedRows, error: null };
    }

    if (fnName === "process_book_return_atomic") {
      const cardId = Number(args.p_card_id);
      const items = (args.p_items ?? []) as Array<Record<string, unknown>>;
      for (const item of items) {
        const lcb = db.library_card_books.find(
          (l) => Number(l.id) === Number(item.card_book_id) && Number(l.card_id) === cardId
        );
        if (!lcb) {
          return { data: null, error: { code: "P0001", message: "LOAN_NOT_FOUND" } };
        }
        if (["returned", "replaced", "paid_equivalent", "waived"].includes(String(lcb.loan_status))) {
          return { data: null, error: { code: "23505", message: "DUPLICATE_RETURN: ALREADY_RETURNED" } };
        }
        lcb.loan_status = item.return_condition === "Lost" ? "lost" : "returned";
      }
      const retId = seq++;
      db.book_returns.push({ id: retId, card_id: cardId, return_date: args.p_return_date });
      return {
        data: {
          ok: true,
          return_id: retId,
          overdue_days: 0,
          fine_amount: 0,
          audit_details: `action=return_books card_id=${cardId} return_id=${retId}`,
        },
        error: null,
      };
    }

    return { data: null, error: null };
  });

  return {
    db,
    orderCalls,
    client: {
      from: vi.fn((table: string) => from(table)),
      rpc,
    },
  };
}

const ADMIN_SESSION: SessionPayload = {
  userId: 1,
  role: "admin",
  email: "admin@library.test",
  sessionToken: "admin-tok",
  exp: Math.floor(Date.now() / 1000) + 3600,
};

const LIBRARIAN_SESSION: SessionPayload = {
  userId: 2,
  role: "librarian",
  email: "lib@library.test",
  sessionToken: "lib-tok",
  exp: Math.floor(Date.now() / 1000) + 3600,
};

describe("Wave 3 — Data Integrity, Concurrency, Soft-Deletes & Audit Ordering", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("Test 74: borrowSnapshotsAtomically & claimCopyAtomically keep book_inventory 100% synced with book_copies", async () => {
    const { db, client } = createStatefulSupabase({
      books: [{ id: 100, title: "Clean Code", author: "Robert Martin", is_borrowable: true }],
      book_inventory: [
        { id: 1, book_id: 100, volumes: 3, available_copies: 3, borrowed_copies: 0, damaged_copies: 0, destroyed_copies: 0, lost_copies: 0 },
      ],
      book_copies: [
        { id: 1001, book_id: 100, copy_number: 1, accession_number: "CC-001", condition: "Good", circulation_status: "Available" },
        { id: 1002, book_id: 100, copy_number: 2, accession_number: "CC-002", condition: "Good", circulation_status: "Available" },
        { id: 1003, book_id: 100, copy_number: 3, accession_number: "CC-003", condition: "Good", circulation_status: "Reserved" },
      ],
      library_cards: [{ id: 200, user_id: 10, card_type_category: "member" }],
    });

    // Borrow 1 copy via borrowSnapshotsAtomically (RPC updates book_copies only; wrapper must recompute book_inventory)
    await borrowSnapshotsAtomically(
      client as any,
      200,
      [{ book_id: 100, copy_id: 1001, title: "Clean Code", author: "Robert Martin", isbn: "", cost_price: null, is_borrowable: true, qty: 1 }],
      { userId: 10 }
    );

    expect(db.book_inventory[0]).toMatchObject({
      volumes: 3,
      available_copies: 1,
      borrowed_copies: 1,
      damaged_copies: 0,
      destroyed_copies: 0,
      lost_copies: 0,
    });

    // Borrow second copy via claimCopyAtomically
    await claimCopyAtomically(client as any, {
      cardId: 200,
      bookId: 100,
      copyId: 1002,
      bookTitle: "Clean Code",
      bookAuthor: "Robert Martin",
      bookIsbn: "",
    });

    expect(db.book_inventory[0]).toMatchObject({
      volumes: 3,
      available_copies: 0,
      borrowed_copies: 2,
    });

    // queryInventory must report exact borrowed_copies = 2 even when a Reserved copy is present
    const inv = await queryInventory(client as any, { actorId: 2, sessionToken: "lib-tok" });
    expect(inv.rows[0].borrowed_copies).toBe(2);
    expect(inv.rows[0].available_copies).toBe(0);
  });

  it("Test 75: migration 018 tightens chk_book_inventory_status_sum_le_volumes to strict <= volumes without +10 drift", async () => {
    const sqlPath = path.resolve(
      process.cwd(),
      "supabase/migrations/018_book_inventory_constraints_and_rpc.sql"
    );
    const sql = fs.readFileSync(sqlPath, "utf8");

    expect(sql).toContain("chk_book_inventory_status_sum_le_volumes");
    expect(sql).not.toMatch(/volumes\s*\+\s*10/i);
    expect(sql).toContain("DROP CONSTRAINT chk_book_inventory_status_sum_le_volumes");
    expect(sql).toMatch(/COALESCE\(lost_copies,\s*0\)\s*<=\s*volumes\b/);
    expect(sql).toContain("chk_book_inventory_available_nonneg");
    expect(sql).toContain("chk_book_inventory_borrowed_nonneg");
    expect(sql).toContain("chk_book_inventory_volumes_nonneg");

    // Verify mutateBooks maps 23514 constraint violation to 400 and 23505 to BookConflictError (409)
    const { client } = createStatefulSupabase();
    client.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: "23514", message: "INVENTORY_CONSTRAINT_VIOLATION" },
    });
    await expect(
      mutateBooks(client as any, ADMIN_SESSION, "create", null, {
        title: "Overflow",
        author: "Tester",
        volumes: 2,
        available_copies: 5,
      })
    ).rejects.toMatchObject({ status: 400 });

    client.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: "23505", message: "DUPLICATE_CATALOG_CODE_OR_ACCESSION" },
    });
    await expect(
      mutateBooks(client as any, ADMIN_SESSION, "create", null, {
        title: "Duplicate",
        author: "Tester",
        call_number: "DUP-1",
      })
    ).rejects.toBeInstanceOf(BookConflictError);
  });

  it("Test 50: simultaneous checkouts (TOCTOU) allow one winner and reject the second with 409", async () => {
    const { db, client } = createStatefulSupabase({
      books: [{ id: 10, title: "Concurrency Book", author: "Author", is_borrowable: true }],
      book_inventory: [{ id: 1, book_id: 10, volumes: 1, available_copies: 1, borrowed_copies: 0, damaged_copies: 0, destroyed_copies: 0, lost_copies: 0 }],
      book_copies: [
        { id: 301, book_id: 10, copy_number: 1, accession_number: "CB-001", condition: "Good", circulation_status: "Available" },
      ],
      library_cards: [
        { id: 101, user_id: 10, card_type_category: "member" },
        { id: 102, user_id: 10, card_type_category: "member" },
      ],
    });

    const results = await Promise.allSettled([
      claimCopyAtomically(client as any, {
        cardId: 101,
        bookId: 10,
        copyId: 301,
        bookTitle: "Concurrency Book",
        bookAuthor: "Author",
        bookIsbn: "",
      }),
      claimCopyAtomically(client as any, {
        cardId: 102,
        bookId: 10,
        copyId: 301,
        bookTitle: "Concurrency Book",
        bookAuthor: "Author",
        bookIsbn: "",
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(AdminMutationError);
    expect((rejected[0].reason as AdminMutationError).status).toBe(409);
    expect(db.library_card_books).toHaveLength(1);
    expect(db.book_inventory[0].available_copies).toBe(0);
    expect(db.book_inventory[0].borrowed_copies).toBe(1);

    // Concurrent borrowSnapshotsAtomically race exceeding MAX_ACTIVE_BORROWS (5)
    const { db: db2, client: client2 } = createStatefulSupabase({
      books: [{ id: 20, title: "Limit Book", author: "Author", is_borrowable: true }],
      book_inventory: [{ id: 2, book_id: 20, volumes: 6, available_copies: 6, borrowed_copies: 0, damaged_copies: 0, destroyed_copies: 0, lost_copies: 0 }],
      book_copies: [
        { id: 401, book_id: 20, copy_number: 1, condition: "Good", circulation_status: "Available" },
        { id: 402, book_id: 20, copy_number: 2, condition: "Good", circulation_status: "Available" },
        { id: 403, book_id: 20, copy_number: 3, condition: "Good", circulation_status: "Available" },
        { id: 404, book_id: 20, copy_number: 4, condition: "Good", circulation_status: "Available" },
        { id: 405, book_id: 20, copy_number: 5, condition: "Good", circulation_status: "Available" },
        { id: 406, book_id: 20, copy_number: 6, condition: "Good", circulation_status: "Available" },
      ],
      library_cards: [
        { id: 201, user_id: 10, card_type_category: "member" },
        { id: 202, user_id: 10, card_type_category: "member" },
      ],
    });

    const snap = [
      { book_id: 20, copy_id: null, title: "Limit Book", author: "Author", isbn: "", cost_price: null, is_borrowable: true, qty: 3 },
    ];
    const limitRace = await Promise.allSettled([
      borrowSnapshotsAtomically(client2 as any, 201, snap, { userId: 10 }),
      borrowSnapshotsAtomically(client2 as any, 202, snap, { userId: 10 }),
    ]);

    expect(limitRace.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const limitFail = limitRace.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(limitFail).toHaveLength(1);
    expect((limitFail[0].reason as AdminMutationError).status).toBe(409);
    expect(db2.library_card_books).toHaveLength(3);
  });

  it("Test 68: multi-item atomic borrow rolls back completely on failure, bulk sync pre-validates atomically, and queries keep deterministic FIFO copy order", async () => {
    const { db, orderCalls, client } = createStatefulSupabase({
      books: [
        { id: 1, title: "Borrowable", author: "A", is_borrowable: true },
        { id: 2, title: "Reference Only", author: "B", is_borrowable: false },
      ],
      book_inventory: [
        { id: 1, book_id: 1, volumes: 1, available_copies: 1, borrowed_copies: 0, damaged_copies: 0, destroyed_copies: 0, lost_copies: 0 },
        { id: 2, book_id: 2, volumes: 1, available_copies: 1, borrowed_copies: 0, damaged_copies: 0, destroyed_copies: 0, lost_copies: 0 },
      ],
      book_copies: [
        { id: 11, book_id: 1, copy_number: 1, accession_number: "B1-C001", condition: "Good", circulation_status: "Available" },
        { id: 12, book_id: 2, copy_number: 1, accession_number: "B2-C001", condition: "Good", circulation_status: "Available" },
      ],
      library_cards: [{ id: 50, user_id: 10, card_type_category: "member" }],
    });

    await expect(
      borrowSnapshotsAtomically(
        client as any,
        50,
        [
          { book_id: 1, copy_id: 11, title: "Borrowable", author: "A", isbn: "", cost_price: null, is_borrowable: true, qty: 1 },
          { book_id: 2, copy_id: 12, title: "Reference Only", author: "B", isbn: "", cost_price: null, is_borrowable: false, qty: 1 },
        ],
        { userId: 10 }
      )
    ).rejects.toMatchObject({ status: 400 });

    // Book 1 copy must remain Available with zero library_card_books rows
    expect(db.book_copies.find((c) => c.id === 11)?.circulation_status).toBe("Available");
    expect(db.library_card_books).toHaveLength(0);

    // syncBookCopiesInDb must reject before mutating copy #1 if copy #2 violates state rules
    db.book_copies.push({
      id: 13,
      book_id: 1,
      copy_number: 2,
      accession_number: "B1-C002",
      condition: "Destroyed",
      circulation_status: "Unusable",
    });
    await expect(
      syncBookCopiesInDb(client as any, 1, [
        { id: 11, copy_number: 1, accession_number: "B1-C001", condition: "Fair", circulation_status: "Available" },
        { id: 13, copy_number: 2, accession_number: "B1-C002", condition: "Good", circulation_status: "Available" },
      ])
    ).rejects.toMatchObject({ status: 409 });
    // Copy #11 was NOT mutated to Fair because pre-flight rejected the batch first
    expect(db.book_copies.find((c) => c.id === 11)?.condition).toBe("Good");

    // Deterministic FIFO ordering checks on book_copies & book_returns
    await queryBooks(client as any, { actorId: 2, sessionToken: "lib-tok" });
    await queryLibraryCards(client as any, { actorId: 2, sessionToken: "lib-tok" });
    expect(
      orderCalls.some((o) => o.table === "book_copies" && o.col === "copy_number" && o.ascending)
    ).toBe(true);
    expect(
      orderCalls.some((o) => o.table === "book_copies" && o.col === "id" && o.ascending)
    ).toBe(true);
    expect(
      orderCalls.some((o) => o.table === "book_returns" && o.col === "id" && o.ascending)
    ).toBe(true);
  });

  it("Test 69: concurrent double-return enforces return idempotency with 409 conflict", async () => {
    const { db, client } = createStatefulSupabase({
      library_cards: [{ id: 70, user_id: 10, date_return: "2026-11-30" }],
      library_card_books: [
        { id: 701, card_id: 70, book_id: 10, copy_id: 301, loan_status: "borrowed", quantity: 1 },
      ],
    });

    const payload = {
      return_date: "2026-11-29",
      items: [{ card_book_id: 701, qty_returned: 1, return_condition: "Good" }],
    };

    const [r1, r2] = await Promise.allSettled([
      mutateLibraryCards(client as any, LIBRARIAN_SESSION, "return_books", 70, payload),
      mutateLibraryCards(client as any, LIBRARIAN_SESSION, "return_books", 70, payload),
    ]);

    const okCount = [r1, r2].filter((r) => r.status === "fulfilled").length;
    const failed = [r1, r2].filter((r): r is PromiseRejectedResult => r.status === "rejected");

    expect(okCount).toBe(1);
    expect(failed).toHaveLength(1);
    expect((failed[0].reason as AdminMutationError).status).toBe(409);
    expect(db.book_returns).toHaveLength(1);
  });

  it("Test 49: deactivated (is_active: false) and unapproved (is_approved: false) patrons cannot borrow, update loans, or renew", async () => {
    const { db, client } = createStatefulSupabase({
      books: [{ id: 10, title: "Test Book", author: "Author", is_borrowable: true }],
      book_copies: [
        { id: 301, book_id: 10, copy_number: 1, condition: "Good", circulation_status: "Available" },
      ],
      library_cards: [
        {
          id: 801,
          user_id: 11, // is_active: false
          card_type_category: "member",
          date_issued: "2099-01-01",
          date_return: "2099-01-10",
          valid_until: "2099-12-31",
          renewal1_checked: false,
          renewal2_checked: false,
        },
        {
          id: 802,
          user_id: 12, // is_approved: false
          card_type_category: "member",
          date_issued: "2099-01-01",
          date_return: "2099-01-10",
          valid_until: "2099-12-31",
          renewal1_checked: false,
          renewal2_checked: false,
        },
      ],
      library_card_books: [
        { id: 901, card_id: 801, book_id: 10, copy_id: 301, loan_status: "borrowed", quantity: 1 },
        { id: 902, card_id: 802, book_id: 10, copy_id: 301, loan_status: "borrowed", quantity: 1 },
      ],
    });

    // Borrow creation blocked for inactive & unapproved patrons
    await expect(
      mutateLibraryCards(client as any, LIBRARIAN_SESSION, "create", null, {
        card_type_category: "member",
        user_id: 11,
        firstname: "Inactive",
        lastname: "Patron",
        book_id: 10,
        copy_id: 301,
      })
    ).rejects.toMatchObject({ status: 403 });

    await expect(
      mutateLibraryCards(client as any, LIBRARIAN_SESSION, "create", null, {
        card_type_category: "member",
        user_id: 12,
        firstname: "Pending",
        lastname: "Patron",
        book_id: 10,
        copy_id: 301,
      })
    ).rejects.toMatchObject({ status: 403 });

    // Renewal blocked for inactive & unapproved patrons
    await expect(renewLibraryCardAtomically(client as any, 801, "2099-01-05")).rejects.toMatchObject({
      status: 403,
    });
    await expect(renewLibraryCardAtomically(client as any, 802, "2099-01-05")).rejects.toMatchObject({
      status: 403,
    });

    // Update book_ids blocked for inactive patron
    await expect(
      mutateLibraryCards(client as any, LIBRARIAN_SESSION, "update", 801, {
        book_ids: [{ id: 10, copy_id: 301 }],
      })
    ).rejects.toMatchObject({ status: 403 });

    // Original copy remains untouched
    expect(db.book_copies[0].circulation_status).toBe("Available");
  });

  it("Test 76: unusable/lost/destroyed copies cannot be borrowed, released to Available, or resurrected via stale updates", async () => {
    const { db, client } = createStatefulSupabase({
      books: [{ id: 10, title: "Test Book", author: "Author", is_borrowable: true }],
      book_inventory: [
        { id: 1, book_id: 10, volumes: 2, available_copies: 0, borrowed_copies: 0, damaged_copies: 0, destroyed_copies: 1, lost_copies: 1 },
      ],
      book_copies: [
        {
          id: 501,
          book_id: 10,
          copy_number: 1,
          accession_number: "T76-001",
          condition: "Destroyed",
          circulation_status: "Unusable",
          updated_at: "2026-11-29T00:00:00.000Z",
        },
        {
          id: 502,
          book_id: 10,
          copy_number: 2,
          accession_number: "T76-002",
          condition: "Lost",
          circulation_status: "Unusable",
          updated_at: "2026-11-29T00:00:00.000Z",
        },
      ],
      library_cards: [{ id: 950, user_id: 10, card_type_category: "member" }],
      library_card_books: [
        // Stale loan pointing at a copy that was since marked Destroyed/Unusable
        { id: 951, card_id: 950, book_id: 10, copy_id: 501, loan_status: "borrowed", quantity: 1 },
      ],
    });

    // 1. Borrowing a Destroyed/Unusable copy fails before creating any library_cards row
    const cardCountBefore = db.library_cards.length;
    await expect(
      mutateLibraryCards(client as any, LIBRARIAN_SESSION, "create", null, {
        card_type_category: "member",
        user_id: 10,
        firstname: "Active",
        lastname: "Patron",
        book_id: 10,
        copy_id: 501,
      })
    ).rejects.toMatchObject({ status: 409 });
    expect(db.library_cards.length).toBe(cardCountBefore);

    // 2. Deleting a card with a stale borrowed row pointing to a Destroyed/Unusable copy does NOT resurrect it
    await mutateLibraryCards(client as any, LIBRARIAN_SESSION, "delete", 950, {});
    expect(db.book_copies.find((c) => c.id === 501)?.circulation_status).toBe("Unusable");

    // 3. update_copy cannot resurrect a Destroyed or Lost copy back to Available/Good
    await expect(
      mutateInventory(client as any, LIBRARIAN_SESSION, "update_copy", 501, {
        condition: "Good",
        circulation_status: "Available",
      })
    ).rejects.toMatchObject({ status: 409 });

    await expect(
      mutateInventory(client as any, LIBRARIAN_SESSION, "update_copy", 502, {
        condition: "Good",
      })
    ).rejects.toMatchObject({ status: 409 });

    // 4. Re-retiring an already permanently retired copy is rejected with 409
    await expect(
      mutateInventory(client as any, LIBRARIAN_SESSION, "retire_copy", 501, {
        condition: "Destroyed",
        reason: "Duplicate retire",
      })
    ).rejects.toMatchObject({ status: 409 });
  });

  it("Test 88: DATA_CLASSIFICATION_REGISTRY classifies tiers and audit loggers scrub credentials and PII", async () => {
    expect(DATA_CLASSIFICATION_REGISTRY.books_catalog.tier).toBe("Public");
    expect(DATA_CLASSIFICATION_REGISTRY.circulation_inventory.tier).toBe("Internal");
    expect(DATA_CLASSIFICATION_REGISTRY.patron_circulation_records.tier).toBe("Confidential");
    expect(DATA_CLASSIFICATION_REGISTRY.patron_identity_pii.tier).toBe("Restricted/PII");
    expect(DATA_CLASSIFICATION_REGISTRY.patron_identity_pii.encryptedAtRest).toBe(true);

    const scrubbed = scrubSensitiveDetails(
      "action=update email=juan@example.com phone=09171234567 token=secret123 password=pw! actor=maria@test.ph"
    );
    expect(scrubbed).not.toContain("juan@example.com");
    expect(scrubbed).not.toContain("09171234567");
    expect(scrubbed).not.toContain("secret123");
    expect(scrubbed).not.toContain("pw!");
    expect(scrubbed).not.toContain("maria@test.ph");
    expect(scrubbed).toContain("[REDACTED]");

    const { db, client } = createStatefulSupabase();
    await recordAuditEvent(
      {
        action: "update",
        resource: "users",
        actorId: 1,
        targetId: 10,
        actorRole: "admin",
        actorEmail: "admin@secret.test",
        details: "phone=09171234567 email=patron@secret.test action=update_user",
      },
      client as any
    );
    expect(db.error_logs).toHaveLength(1);
    expect(String(db.error_logs[0].details)).not.toContain("09171234567");
    expect(String(db.error_logs[0].details)).not.toContain("patron@secret.test");
    expect(String(db.error_logs[0].details)).toContain("action=update_user");
  });

  it("Test 89: audit timestamps are server-generated UTC ISO and strictly monotonic with deterministic id tie-breaker", async () => {
    const { db, orderCalls, client } = createStatefulSupabase();
    await clearAllErrorLogs(client as any);

    // Generate 10 rapid timestamps inside the same millisecond
    const isoStamps = Array.from({ length: 10 }, () => nextMonotonicUtcIso());
    for (let i = 0; i < isoStamps.length; i++) {
      expect(isoStamps[i]).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
      if (i > 0) {
        expect(Date.parse(isoStamps[i])).toBeGreaterThan(Date.parse(isoStamps[i - 1]));
      }
    }

    // Insert 2 DB error_logs rows sharing the exact same created_at timestamp
    const sameTs = "2026-11-29T18:00:00.000Z";
    db.error_logs.push(
      { id: 101, level: "info", source: "API", route: "/a", method: "POST", status_code: 200, message: "first", details: "", user_email: "", resolved: false, created_at: sameTs },
      { id: 102, level: "info", source: "API", route: "/b", method: "POST", status_code: 200, message: "second", details: "", user_email: "", resolved: false, created_at: sameTs }
    );

    const listed = await listErrorLogs(client as any);
    expect(listed.map((l) => l.id)).toEqual(["db-102", "db-101"]);
    expect(
      orderCalls.some((o) => o.table === "error_logs" && o.col === "created_at" && !o.ascending)
    ).toBe(true);
    expect(
      orderCalls.some((o) => o.table === "error_logs" && o.col === "id" && !o.ascending)
    ).toBe(true);

    // recordErrorLog returns UTC ISO even when DB returns +00:00 offset
    const mockPlusZeroClient = {
      from: vi.fn(() => ({
        insert: vi.fn().mockReturnThis(),
        select: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({
          data: { id: 777, created_at: "2026-11-29T18:05:00+00:00" },
          error: null,
        }),
      })),
    };
    const logged = await recordErrorLog(
      { level: "info", message: "UTC normalization check" },
      mockPlusZeroClient as any
    );
    expect(logged.created_at).toBe("2026-11-29T18:05:00.000Z");
  });
});
