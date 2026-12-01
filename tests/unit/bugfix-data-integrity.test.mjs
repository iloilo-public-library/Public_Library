import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { mutateBooks } from "../../src/repositories/books.ts";
import { mutateLibraryCards } from "../../src/repositories/library-cards.ts";
import { mutateAccountRequests } from "../../src/repositories/account-requests.ts";
import { mutateInventory } from "../../src/repositories/inventory.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");

const ADMIN_SESSION = {
  userId: 1,
  email: "admin@library.local",
  role: "admin",
  name: "Admin",
};

function createMockSupabase(initial = {}, options = {}) {
  const db = {
    users: structuredClone(
      initial.users ?? [{ id: 1, role: "admin", is_active: true, is_approved: true, firstname: "Admin", lastname: "User" }]
    ),
    books: structuredClone(initial.books ?? []),
    book_inventory: structuredClone(initial.book_inventory ?? []),
    book_copies: structuredClone(initial.book_copies ?? []),
    library_cards: structuredClone(initial.library_cards ?? []),
    library_card_books: structuredClone(initial.library_card_books ?? []),
    book_returns: structuredClone(initial.book_returns ?? []),
    book_return_items: structuredClone(initial.book_return_items ?? []),
    account_requests: structuredClone(initial.account_requests ?? []),
    announcements: structuredClone(initial.announcements ?? []),
    library_holidays: structuredClone(initial.library_holidays ?? []),
  };

  let nextId = 1000;
  const rpcCalls = [];
  const queryLog = [];

  function from(table) {
    const state = {
      op: "select",
      filters: [],
      orderBy: null,
      limitVal: null,
      payload: null,
      singleMode: null,
      returningSelect: false,
    };

    const applyFilters = (rows) =>
      rows.filter((row) =>
        state.filters.every((f) => {
          const val = row[f.col];
          if (f.type === "eq") return val === f.val;
          if (f.type === "neq") return val !== f.val;
          if (f.type === "in") return Array.isArray(f.val) && f.val.includes(val);
          if (f.type === "not_null") return val !== null && val !== undefined;
          return true;
        })
      );

    const exec = () => {
      queryLog.push({
        table,
        op: state.op,
        filters: structuredClone(state.filters),
        payload: structuredClone(state.payload),
      });

      if (options.onBeforeQuery) {
        options.onBeforeQuery({ table, state, db });
      }

      if (options.failTable === table && (!options.failOp || options.failOp === state.op)) {
        return {
          data: null,
          error: { message: `Simulated DB error on ${table} ${state.op}`, code: "23514" },
        };
      }

      const list = db[table] ?? [];
      if (state.op === "select") {
        let out = applyFilters(list);
        if (state.orderBy) {
          const { col, ascending } = state.orderBy;
          out = [...out].sort((a, b) => {
            const av = a[col] ?? 0;
            const bv = b[col] ?? 0;
            return ascending ? (av > bv ? 1 : av < bv ? -1 : 0) : av < bv ? 1 : av > bv ? -1 : 0;
          });
        }
        if (state.limitVal !== null) out = out.slice(0, state.limitVal);
        if (state.singleMode) return { data: out[0] ?? null, error: null };
        return { data: out, error: null };
      }
      if (state.op === "insert" || state.op === "upsert") {
        const rowsToAdd = Array.isArray(state.payload) ? state.payload : [state.payload];
        const inserted = rowsToAdd.map((r) => {
          const row = { id: ++nextId, ...r };
          list.push(row);
          return row;
        });
        return { data: state.singleMode ? inserted[0] : inserted, error: null };
      }
      if (state.op === "update") {
        const targets = applyFilters(list);
        for (const t of targets) Object.assign(t, state.payload);
        return { data: state.singleMode ? (targets[0] ?? null) : targets, error: null };
      }
      if (state.op === "delete") {
        const keep = [];
        const removed = [];
        for (const row of list) {
          if (applyFilters([row]).length > 0) removed.push(row);
          else keep.push(row);
        }
        db[table] = keep;
        return { data: removed, error: null };
      }
      return { data: null, error: null };
    };

    const builder = {
      select() {
        if (state.op !== "select") state.returningSelect = true;
        return builder;
      },
      insert(p) { state.op = "insert"; state.payload = p; return builder; },
      upsert(p) { state.op = "upsert"; state.payload = p; return builder; },
      update(p) { state.op = "update"; state.payload = p; return builder; },
      delete() { state.op = "delete"; return builder; },
      eq(col, val) { state.filters.push({ type: "eq", col, val }); return builder; },
      neq(col, val) { state.filters.push({ type: "neq", col, val }); return builder; },
      in(col, val) { state.filters.push({ type: "in", col, val }); return builder; },
      not(col, op, val) {
        if (op === "is" && val === null) state.filters.push({ type: "not_null", col });
        return builder;
      },
      order(col, opts = {}) { state.orderBy = { col, ascending: opts.ascending !== false }; return builder; },
      limit(n) { state.limitVal = n; return builder; },
      single() { state.singleMode = "single"; return Promise.resolve(exec()); },
      maybeSingle() { state.singleMode = "maybeSingle"; return Promise.resolve(exec()); },
      then(resolve, reject) { return Promise.resolve(exec()).then(resolve, reject); },
    };
    return builder;
  }

  const client = { from, db, rpcCalls, queryLog };
  if (options.includeRpc !== false) {
    client.rpc = async (fnName, params) => {
      rpcCalls.push({ fnName, params });
      if (options.rpcHandler) {
        return options.rpcHandler(fnName, params, db);
      }
      return { data: { ok: true }, error: null };
    };
  }
  return client;
}

// ============================================================================
// BUG-07: Return RPC breaks replacement workflow & drops affidavit_reference
// ============================================================================

test("BUG-07: mutateLibraryCards return forwards affidavit_reference in p_items to process_book_return_atomic", async () => {
  const supabase = createMockSupabase(
    {
      library_cards: [
        { id: 10, user_id: 2, card_type_category: "member", date_issued: "2026-03-01", date_return: "2026-03-08" },
      ],
      library_card_books: [
        { id: 101, card_id: 10, book_id: 50, copy_id: 501, quantity: 1, loan_status: "borrowed", book_title: "Clean Code" },
      ],
    },
    {
      rpcHandler: () => ({
        data: { ok: true, return_id: 900, overdue_days: 0, fine_amount: 0, audit_details: "ok" },
        error: null,
      }),
    }
  );

  await mutateLibraryCards(supabase, ADMIN_SESSION, "return_books", 10, {
    return_date: "2026-03-05",
    items: [
      {
        card_book_id: 101,
        qty_returned: 1,
        return_condition: "Lost",
        condition_notes: "Lost in transit",
        affidavit_reference: "AFF-2026-0099",
      },
    ],
  });

  assert.equal(supabase.rpcCalls.length, 1);
  assert.equal(supabase.rpcCalls[0].fnName, "process_book_return_atomic");
  const pItems = supabase.rpcCalls[0].params.p_items;
  assert.equal(pItems.length, 1);
  assert.equal(pItems[0].affidavit_reference, "AFF-2026-0099");
});

test("BUG-07 & BUG-08: migration 021 fixes process_book_return_atomic replacement workflow, partial returns, idempotency, and copy-less inventory", () => {
  const migPath = path.join(ROOT, "supabase", "migrations", "021_fix_return_and_book_rpcs.sql");
  assert.equal(fs.existsSync(migPath), true, "Migration 021 must exist");
  const sql = fs.readFileSync(migPath, "utf8");

  // Extract process_book_return_atomic body
  const fnMatch = sql.match(/CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.process_book_return_atomic[\s\S]*?\$\$;/i);
  assert.ok(fnMatch, "Migration 021 must replace public.process_book_return_atomic");
  const fnSql = fnMatch[0];

  // BUG-07: replacement_pending, incident_type, affidavit_reference
  assert.match(fnSql, /'replacement_pending'/i);
  assert.match(fnSql, /incident_type\s*=/i);
  assert.match(fnSql, /affidavit_reference/i);
  assert.match(fnSql, /IN\s*\(\s*'Damaged'\s*,\s*'Destroyed'\s*,\s*'Lost'\s*\)/i);

  // BUG-08: idempotency rejects returned, lost, replacement_pending
  assert.match(fnSql, /'lost'/i);
  assert.match(fnSql, /'replacement_pending'/i);
  assert.match(fnSql, /ALREADY_RETURNED/);

  // BUG-08: partial return tracks cumulative returned qty from book_return_items
  assert.match(fnSql, /FROM\s+public\.book_return_items/i);
  assert.match(fnSql, /lcb\.quantity/i);

  // BUG-08: mutually exclusive copy counts matching migration 018 CHECK constraint
  assert.match(
    fnSql,
    /circulation_status\s*=\s*'Available'\s+AND\s+condition\s+NOT\s+IN\s*\(\s*'Damaged'\s*,\s*'Under Repair'\s*,\s*'Destroyed'\s*,\s*'Lost'\s*\)/i
  );
  assert.match(
    fnSql,
    /circulation_status\s*<>\s*'Borrowed'\s+AND\s+condition\s+IN\s*\(\s*'Damaged'\s*,\s*'Under Repair'\s*\)/i
  );

  // BUG-08: copy-less inventory delta updates without zeroing volumes
  assert.match(fnSql, /GREATEST\s*\(\s*0\s*,.*borrowed_copies/i);
});

// ============================================================================
// BUG-09: Hardcoded ICPL-0000 prefix, missing 503 rpc guard, create_book_with_copies bugs
// ============================================================================

test("BUG-09: mutateBooks create passes null p_accession_prefix when call_number and accession_prefix are empty", async () => {
  const supabase = createMockSupabase(
    {},
    {
      rpcHandler: () => ({
        data: {
          ok: true,
          id: 42,
          book_id: 42,
          volumes: 2,
          available_copies: 2,
          borrowed_copies: 0,
          damaged_copies: 0,
          destroyed_copies: 0,
          lost_copies: 0,
          condition_status: "All Good",
          status: "Available",
          audit_details: "action=create_book book_id=42 volumes=2",
        },
        error: null,
      }),
    }
  );

  await mutateBooks(supabase, ADMIN_SESSION, "create", null, {
    title: "Test Book Without Call Number",
    author: "Test Author",
    volumes: 2,
  });

  assert.equal(supabase.rpcCalls.length, 1);
  assert.equal(supabase.rpcCalls[0].fnName, "create_book_with_copies");
  assert.equal(supabase.rpcCalls[0].params.p_accession_prefix, null);
});

test("BUG-09: mutateBooks create throws 503 AdminMutationError when supabase.rpc is unavailable", async () => {
  const supabase = createMockSupabase({}, { includeRpc: false });

  await assert.rejects(
    () =>
      mutateBooks(supabase, ADMIN_SESSION, "create", null, {
        title: "No RPC Book",
        author: "Author",
        volumes: 1,
      }),
    (err) => {
      assert.equal(err.status, 503);
      assert.match(err.message, /Atomic book creation RPC is required/i);
      return true;
    }
  );
});

test("BUG-09: migration 021 fixes create_book_with_copies copy-state counting and Manila acquired_at date", () => {
  const migPath = path.join(ROOT, "supabase", "migrations", "021_fix_return_and_book_rpcs.sql");
  assert.equal(fs.existsSync(migPath), true, "Migration 021 must exist");
  const sql = fs.readFileSync(migPath, "utf8");

  const fnMatch = sql.match(/CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.create_book_with_copies[\s\S]*?\$\$;/i);
  assert.ok(fnMatch, "Migration 021 must replace public.create_book_with_copies");
  const fnSql = fnMatch[0];

  // Must count Under Repair as damaged and only increment available_count when circulation_status = 'Available'
  assert.match(fnSql, /'Under Repair'/);
  assert.match(fnSql, /v_circ\s*=\s*'Available'/i);
  // Must use Manila timezone for acquired_at instead of UTC CURRENT_DATE
  assert.match(fnSql, /\(NOW\(\)\s+AT\s+TIME\s+ZONE\s+'Asia\/Manila'\)::DATE/i);
  assert.doesNotMatch(fnSql, /\bCURRENT_DATE\b/i);
});

// ============================================================================
// BUG-10: update deletes historical loans & copy-less inventory updates violate CHECK / swallow errors
// ============================================================================

test("BUG-10: mutateLibraryCards update with book_ids preserves historical returned and replacement_pending loans", async () => {
  const supabase = createMockSupabase(
    {
      users: [
        { id: 1, role: "admin", is_active: true, is_approved: true },
        { id: 2, role: "member", is_active: true, is_approved: true },
      ],
      books: [
        { id: 10, title: "Old Active Book", author: "A", isbn: "111", is_borrowable: true },
        { id: 11, title: "New Book", author: "B", isbn: "222", is_borrowable: true },
      ],
      book_inventory: [
        { id: 1, book_id: 10, volumes: 3, available_copies: 2, borrowed_copies: 1, damaged_copies: 0, destroyed_copies: 0, lost_copies: 0 },
        { id: 2, book_id: 11, volumes: 3, available_copies: 3, borrowed_copies: 0, damaged_copies: 0, destroyed_copies: 0, lost_copies: 0 },
      ],
      library_cards: [
        { id: 20, user_id: 2, card_type_category: "member", date_issued: "2026-03-01", date_return: "2026-03-08" },
      ],
      library_card_books: [
        { id: 201, card_id: 20, book_id: 10, copy_id: null, quantity: 1, loan_status: "borrowed" },
        { id: 202, card_id: 20, book_id: 99, copy_id: null, quantity: 1, loan_status: "returned" },
        { id: 203, card_id: 20, book_id: 98, copy_id: null, quantity: 1, loan_status: "replacement_pending" },
      ],
    },
    {
      rpcHandler: (fnName, _params, db) => {
        if (fnName === "borrow_card_books_atomic") {
          db.library_card_books.push({
            id: 204,
            card_id: 20,
            book_id: 11,
            copy_id: null,
            quantity: 1,
            loan_status: "borrowed",
          });
          return { data: [{ card_book_id: 204, claimed_copy_id: null, book_id: 11 }], error: null };
        }
        return { data: { ok: true }, error: null };
      },
    }
  );

  await mutateLibraryCards(supabase, ADMIN_SESSION, "update", 20, {
    book_ids: [11],
  });

  const remainingIds = supabase.db.library_card_books.map((r) => r.id);
  assert.equal(remainingIds.includes(201), false, "Old active borrowed loan should be removed");
  assert.equal(remainingIds.includes(202), true, "Historical returned loan MUST be preserved");
  assert.equal(remainingIds.includes(203), true, "Historical replacement_pending loan MUST be preserved");

  // Also check copy-less book 10 decremented borrowed_copies and incremented available_copies
  const inv10 = supabase.db.book_inventory.find((i) => i.book_id === 10);
  assert.equal(inv10.available_copies, 3);
  assert.equal(inv10.borrowed_copies, 0);
});

test("BUG-10: copy-less delete, mark_lost, and update decrement borrowed_copies and propagate DB errors", async () => {
  // 1) delete decrements borrowed_copies
  const delSb = createMockSupabase({
    book_inventory: [
      { id: 1, book_id: 10, volumes: 2, available_copies: 1, borrowed_copies: 1, damaged_copies: 0, destroyed_copies: 0, lost_copies: 0 },
    ],
    library_cards: [{ id: 30, user_id: 2, card_type_category: "member" }],
    library_card_books: [{ id: 301, card_id: 30, book_id: 10, copy_id: null, quantity: 1, loan_status: "borrowed" }],
  });

  await mutateLibraryCards(delSb, ADMIN_SESSION, "delete", 30, {});
  assert.equal(delSb.db.book_inventory[0].available_copies, 2);
  assert.equal(delSb.db.book_inventory[0].borrowed_copies, 0);

  // 2) delete propagates book_inventory error
  const delErrSb = createMockSupabase(
    {
      book_inventory: [
        { id: 1, book_id: 10, volumes: 2, available_copies: 1, borrowed_copies: 1, damaged_copies: 0, destroyed_copies: 0, lost_copies: 0 },
      ],
      library_cards: [{ id: 30, user_id: 2, card_type_category: "member" }],
      library_card_books: [{ id: 301, card_id: 30, book_id: 10, copy_id: null, quantity: 1, loan_status: "borrowed" }],
    },
    { failTable: "book_inventory", failOp: "update" }
  );
  await assert.rejects(() => mutateLibraryCards(delErrSb, ADMIN_SESSION, "delete", 30, {}));

  // 3) mark_lost decrements borrowed_copies and increments lost_copies
  const lostSb = createMockSupabase({
    book_inventory: [
      { id: 1, book_id: 10, volumes: 2, available_copies: 1, borrowed_copies: 1, damaged_copies: 0, destroyed_copies: 0, lost_copies: 0 },
    ],
    library_cards: [{ id: 31, user_id: 2, card_type_category: "member" }],
    library_card_books: [{ id: 311, card_id: 31, book_id: 10, copy_id: null, quantity: 1, loan_status: "borrowed" }],
  });
  await mutateLibraryCards(lostSb, ADMIN_SESSION, "mark_lost", 31, {
    card_book_id: 311,
    reason: "Lost in transit",
    affidavit_reference: "AFF-12345",
  });
  assert.equal(lostSb.db.book_inventory[0].lost_copies, 1);
  assert.equal(lostSb.db.book_inventory[0].borrowed_copies, 0);

  // 4) mark_lost propagates book_inventory error
  const lostErrSb = createMockSupabase(
    {
      book_inventory: [
        { id: 1, book_id: 10, volumes: 2, available_copies: 1, borrowed_copies: 1, damaged_copies: 0, destroyed_copies: 0, lost_copies: 0 },
      ],
      library_cards: [{ id: 31, user_id: 2, card_type_category: "member" }],
      library_card_books: [{ id: 311, card_id: 31, book_id: 10, copy_id: null, quantity: 1, loan_status: "borrowed" }],
    },
    { failTable: "book_inventory", failOp: "update" }
  );
  await assert.rejects(() =>
    mutateLibraryCards(lostErrSb, ADMIN_SESSION, "mark_lost", 31, {
      card_book_id: 311,
      reason: "Lost in transit",
      affidavit_reference: "AFF-12345",
    })
  );
});

// ============================================================================
// BUG-11: TOCTOU races in account-requests.ts and inventory.ts
// ============================================================================

test("BUG-11: mutateAccountRequests approve rejects 409 on concurrent status change without double-renewing", async () => {
  let renewCalls = 0;
  let selectSeen = false;

  const supabase = createMockSupabase(
    {
      users: [
        { id: 1, role: "admin", is_active: true, is_approved: true, firstname: "Admin", lastname: "One" },
        { id: 2, role: "member", is_active: true, is_approved: true, firstname: "Mem", lastname: "Ber" },
      ],
      account_requests: [
        { id: 77, user_id: 2, request_type: "renew", status: "pending", card_id: 55 },
      ],
    },
    {
      onBeforeQuery: ({ table, state, db }) => {
        if (table === "account_requests" && state.op === "select") {
          selectSeen = true;
        }
        // Simulate concurrent approval flipping status to 'approved' right before the UPDATE
        if (table === "account_requests" && state.op === "update" && selectSeen) {
          db.account_requests[0].status = "approved";
        }
      },
      rpcHandler: (fnName) => {
        if (fnName === "renew_library_card_atomic") renewCalls++;
        return { data: { ok: true }, error: null };
      },
    }
  );

  await assert.rejects(
    () => mutateAccountRequests(supabase, ADMIN_SESSION, "approve", 77, {}),
    (err) => {
      assert.equal(err.status, 409);
      return true;
    }
  );

  // Must not have executed the renewal side effect on the lost race
  assert.equal(renewCalls, 0);
});

test("BUG-11: mutateInventory delete_copy guards DELETE with neq Borrowed and throws 409 on concurrent borrow", async () => {
  let selectSeen = false;

  const supabase = createMockSupabase(
    {
      book_copies: [{ id: 88, book_id: 10, circulation_status: "Available", condition: "Good" }],
      book_inventory: [{ id: 1, book_id: 10, volumes: 1, available_copies: 1, borrowed_copies: 0 }],
    },
    {
      onBeforeQuery: ({ table, state, db }) => {
        if (table === "book_copies" && state.op === "select") {
          selectSeen = true;
        }
        // Simulate concurrent borrow between SELECT and DELETE
        if (table === "book_copies" && state.op === "delete" && selectSeen) {
          db.book_copies[0].circulation_status = "Borrowed";
        }
      },
    }
  );

  await assert.rejects(
    () => mutateInventory(supabase, ADMIN_SESSION, "delete_copy", 88, {}),
    (err) => {
      assert.equal(err.status, 409);
      return true;
    }
  );

  // Copy must still exist because it was borrowed concurrently
  assert.equal(supabase.db.book_copies.length, 1);
  assert.equal(supabase.db.book_copies[0].id, 88);
});

// ============================================================================
// BUG-12: migrate-local-files-to-dropbox.ts env precedence & manifest finally + verify-routes CSP
// ============================================================================

test("BUG-12: migrate-local-files-to-dropbox.ts loads .env.local before .env and writes manifest in finally", () => {
  const scriptPath = path.join(ROOT, "scripts", "migrate-local-files-to-dropbox.ts");
  const src = fs.readFileSync(scriptPath, "utf8");

  const envLocalIdx = src.indexOf('loadEnvFile(path.join(ROOT, ".env.local"))');
  const envIdx = src.indexOf('loadEnvFile(path.join(ROOT, ".env"))');
  assert.ok(envLocalIdx !== -1 && envIdx !== -1, "Both loadEnvFile calls must exist");
  assert.ok(envLocalIdx < envIdx, ".env.local must be loaded before .env so .env.local takes precedence");

  assert.match(src, /finally\s*\{[\s\S]*?MAPPING_FILE[\s\S]*?\}/);
  assert.match(src, /mappingEntries\.length\s*>\s*0/);
});

test("BUG-12: tests/integration/verify-routes.mjs checks enforcing content-security-policy header", () => {
  const verifyPath = path.join(ROOT, "tests", "integration", "verify-routes.mjs");
  const src = fs.readFileSync(verifyPath, "utf8");

  assert.doesNotMatch(src, /content-security-policy-report-only/i);
  assert.match(src, /"content-security-policy"/);
});
