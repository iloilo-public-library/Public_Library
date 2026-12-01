import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import bcrypt from "bcryptjs";
import type { SessionPayload } from "@/lib/auth/session";
import { signVerifiedCaptchaToken } from "@/lib/auth/captcha";

const { mockGetServerSession, mockCreateSupabaseServerClient } = vi.hoisted(() => ({
  mockGetServerSession: vi.fn(),
  mockCreateSupabaseServerClient: vi.fn(),
}));

vi.mock("@/lib/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/session")>();
  return {
    ...actual,
    getServerSession: mockGetServerSession,
  };
});

vi.mock("@/lib/supabase/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase/server")>();
  return {
    ...actual,
    createSupabaseServerClient: mockCreateSupabaseServerClient,
  };
});

type TableRow = Record<string, unknown>;

function createAuditMockSupabase(initial: Partial<Record<string, TableRow[]>> = {}) {
  const db: Record<string, TableRow[]> = {
    users: [
      {
        id: 1,
        username: "admin@library.test",
        email_display: "admin@library.test",
        firstname: "Admin",
        lastname: "User",
        password: "",
        role: "admin",
        is_active: true,
        is_approved: true,
        is_locked: false,
        failed_attempts: 0,
        lock_until: null,
        otp_enabled: false,
        pin_enabled: false,
      },
      {
        id: 50,
        username: "patron@library.test",
        email_display: "patron@library.test",
        firstname: "Juan",
        lastname: "Dela Cruz",
        password: "",
        role: "user",
        is_active: true,
        is_approved: false,
        is_locked: false,
        failed_attempts: 0,
        lock_until: null,
        otp_enabled: false,
        pin_enabled: false,
      },
    ],
    login_sessions: [
      { id: 1, user_id: 1, session_token: "admin-token-123456", logout_at: null },
    ],
    library_cards: [
      {
        id: 101,
        card_type_category: "member",
        user_id: 50,
        firstname: "Juan",
        lastname: "Dela Cruz",
        date_issued: "2026-11-01",
        date_return: "2026-11-08",
        valid_until: "2027-11-01",
      },
    ],
    library_card_books: [
      {
        id: 201,
        card_id: 101,
        book_id: 10,
        copy_id: 301,
        book_title: "Noli Me Tangere",
        book_author: "Jose Rizal",
        book_isbn: "9780143039693",
        quantity: 1,
        loan_status: "borrowed",
        fine_amount: 25,
        fine_paid: false,
        fine_waived: false,
      },
      {
        id: 202,
        card_id: 101,
        book_id: 10,
        copy_id: 302,
        book_title: "El Filibusterismo",
        book_author: "Jose Rizal",
        book_isbn: "9780143039694",
        quantity: 1,
        loan_status: "replacement_pending",
        fine_amount: 0,
        fine_paid: false,
        fine_waived: false,
      },
    ],
    book_copies: [
      { id: 301, book_id: 10, copy_number: 1, accession_number: "BK-0010-C001", condition: "Good", circulation_status: "Borrowed" },
      { id: 302, book_id: 10, copy_number: 2, accession_number: "BK-0010-C002", condition: "Lost", circulation_status: "Unusable" },
      { id: 303, book_id: 10, copy_number: 3, accession_number: "BK-0010-C003", condition: "Good", circulation_status: "Available" },
    ],
    books: [
      {
        id: 10,
        title: "Noli Me Tangere",
        author: "Jose Rizal",
        isbn: "9780143039693",
        is_borrowable: true,
        category: "Fiction",
        class: "Fiction",
      },
    ],
    book_inventory: [
      { id: 1, book_id: 10, volumes: 3, available_copies: 1, damaged_copies: 0, lost_copies: 1 },
    ],
    book_returns: [
      {
        id: 401,
        card_id: 101,
        return_date: "2026-11-10",
        processed_by: 1,
        overdue_days: 2,
        fine_amount: 10,
        fine_paid: false,
        fine_waived: false,
      },
    ],
    book_return_items: [
      {
        id: 501,
        return_id: 401,
        card_book_id: 200,
        book_title: "Noli Me Tangere",
        book_author: "Jose Rizal",
        book_isbn: "9780143039693",
        qty_returned: 1,
        return_condition: "Good",
      },
    ],
    account_requests: [
      {
        id: 601,
        user_id: 50,
        username: "patron@library.test",
        request_type: "register",
        status: "approved",
      },
    ],
    fine_payments: [],
    library_holidays: [],
    system_settings: [{ id: 1, maintenance_enabled: false, lockdown_enabled: false }],
    auth_rate_limits: [],
    user_favorites: [],
    user_search_history: [],
    user_appearance: [],
    user_preferences: [],
    notification_reads: [],
    error_logs: [],
  };

  for (const [key, rows] of Object.entries(initial)) {
    if (rows) db[key] = rows;
  }

  let nextId = 9000;

  function applyFilters(
    rows: TableRow[],
    filters: Array<{ type: string; col?: string; val?: unknown }>
  ): TableRow[] {
    return rows.filter((row) => {
      for (const f of filters) {
        if (f.type === "eq" && row[f.col!] !== f.val) return false;
        if (f.type === "neq" && row[f.col!] === f.val) return false;
        if (f.type === "in" && !(f.val as unknown[]).includes(row[f.col!])) return false;
        if (f.type === "is") {
          if (f.val === null && row[f.col!] !== null && row[f.col!] !== undefined) return false;
        }
        if (f.type === "not_is_null" && (row[f.col!] === null || row[f.col!] === undefined)) {
          return false;
        }
        if (f.type === "or" && typeof f.val === "string") {
          const expr = f.val;
          if (expr.includes("username.in.")) {
            const match = expr.match(/"([^"]+)"/g)?.map((s) => s.replace(/"/g, "")) ?? [];
            const matched = match.some(
              (m) => row.username === m || row.email_display === m
            );
            if (!matched) return false;
          }
        }
      }
      return true;
    });
  }

  function makeQueryBuilder(table: string) {
    const state: {
      op: "select" | "insert" | "update" | "delete";
      payload: unknown;
      filters: Array<{ type: string; col?: string; val?: unknown }>;
      limitCount: number | null;
      singleMode: "many" | "single" | "maybeSingle";
    } = {
      op: "select",
      payload: null,
      filters: [],
      limitCount: null,
      singleMode: "many",
    };

    const exec = async (): Promise<{ data: unknown; error: null; count?: number }> => {
      const tableRows = db[table] ?? [];

      if (state.op === "insert") {
        const items = Array.isArray(state.payload) ? state.payload : [state.payload];
        const inserted = items.map((item) => {
          const rec = {
            id: (item as TableRow).id ?? nextId++,
            created_at: (item as TableRow).created_at ?? new Date().toISOString(),
            ...(item as TableRow),
          };
          tableRows.push(rec);
          return rec;
        });
        db[table] = tableRows;
        if (state.singleMode === "single" || state.singleMode === "maybeSingle") {
          return { data: inserted[0] ?? null, error: null };
        }
        return { data: inserted, error: null };
      }

      if (state.op === "update") {
        const matched = applyFilters(tableRows, state.filters);
        const patch = state.payload as TableRow;
        for (const r of matched) {
          Object.assign(r, patch);
        }
        if (state.singleMode === "single" || state.singleMode === "maybeSingle") {
          return { data: matched[0] ?? null, error: null };
        }
        return { data: matched, error: null };
      }

      if (state.op === "delete") {
        const matched = applyFilters(tableRows, state.filters);
        const toDelete = new Set(matched);
        db[table] = tableRows.filter((r) => !toDelete.has(r));
        if (state.singleMode === "single" || state.singleMode === "maybeSingle") {
          return { data: matched[0] ?? null, error: null };
        }
        return { data: matched, error: null };
      }

      let matched = applyFilters(tableRows, state.filters);
      if (state.limitCount !== null) {
        matched = matched.slice(0, state.limitCount);
      }
      if (state.singleMode === "single") {
        return { data: matched[0] ?? null, error: null };
      }
      if (state.singleMode === "maybeSingle") {
        return { data: matched[0] ?? null, error: null };
      }
      return { data: matched, error: null, count: matched.length };
    };

    const builder: Record<string, unknown> = {
      select: vi.fn(() => builder),
      insert: vi.fn((payload: unknown) => {
        state.op = "insert";
        state.payload = payload;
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
        state.filters.push({ type: "eq", col, val });
        return builder;
      }),
      neq: vi.fn((col: string, val: unknown) => {
        state.filters.push({ type: "neq", col, val });
        return builder;
      }),
      in: vi.fn((col: string, val: unknown[]) => {
        state.filters.push({ type: "in", col, val });
        return builder;
      }),
      is: vi.fn((col: string, val: unknown) => {
        state.filters.push({ type: "is", col, val });
        return builder;
      }),
      not: vi.fn((col: string, op: string, val: unknown) => {
        if (op === "is" && val === null) {
          state.filters.push({ type: "not_is_null", col });
        }
        return builder;
      }),
      or: vi.fn((val: string) => {
        state.filters.push({ type: "or", val });
        return builder;
      }),
      lt: vi.fn(() => builder),
      gt: vi.fn(() => builder),
      gte: vi.fn(() => builder),
      lte: vi.fn(() => builder),
      order: vi.fn(() => builder),
      limit: vi.fn((n: number) => {
        state.limitCount = n;
        return builder;
      }),
      single: vi.fn(() => {
        state.singleMode = "single";
        return exec();
      }),
      maybeSingle: vi.fn(() => {
        state.singleMode = "maybeSingle";
        return exec();
      }),
      then: (resolve: (v: unknown) => void, reject?: (e: unknown) => void) =>
        exec().then(resolve, reject),
    };

    return builder;
  }

  const rpc = vi.fn(async (fnName: string, args: Record<string, unknown>) => {
    if (fnName === "borrow_card_books_atomic") {
      return {
        data: [{ claimed_copy_id: 303, card_book_id: nextId++ }],
        error: null,
      };
    }
    if (fnName === "process_book_return_atomic") {
      return {
        data: {
          return_id: nextId++,
          overdue_days: 0,
          fine_amount: 0,
          audit_details: `action=return_books card_id=${args.p_card_id}`,
        },
        error: null,
      };
    }
    return { data: null, error: null };
  });

  return {
    db,
    client: {
      from: vi.fn((table: string) => makeQueryBuilder(table)),
      rpc,
    },
  };
}

const ADMIN_SESSION: SessionPayload = {
  userId: 1,
  role: "admin",
  email: "admin@library.test",
  sessionToken: "admin-token-123456",
  exp: Math.floor(Date.now() / 1000) + 3600,
};

describe("Wave 2 Audit Log Coverage (Test 92 — all 6 categories)", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_dummy";
    process.env.SUPABASE_SECRET_KEY = "sb_secret_dummy_for_tests";
    process.env.SECRET_KEY = "test-secret-key-for-wave2-audit";
    mockGetServerSession.mockResolvedValue(ADMIN_SESSION);
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("(a) writes audit logs on role/account privilege changes via /api/admin/data and /api/auth/signup", async () => {
    const { db, client } = createAuditMockSupabase();
    mockCreateSupabaseServerClient.mockReturnValue(client);

    const { POST: adminPost } = await import("@/app/api/admin/data/route");
    const { POST: signupPost } = await import("@/app/api/auth/signup/route");

    // Create librarian via admin/data
    const createLibRes = await adminPost(
      new Request("https://library.test/api/admin/data", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          resource: "librarians",
          action: "create",
          id: null,
          payload: {
            firstname: "Maria",
            lastname: "Santos",
            email: "maria.librarian@library.test",
            password: "Password1!",
            role: "librarian",
          },
        }),
      })
    );
    expect(createLibRes.status).toBe(200);

    // Approve patron account via admin/data
    const approveRes = await adminPost(
      new Request("https://library.test/api/admin/data", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          resource: "users",
          action: "approve",
          id: 50,
          payload: {},
        }),
      })
    );
    expect(approveRes.status).toBe(200);

    // Create admin via /api/auth/signup
    const signupStaffRes = await signupPost(
      new Request("https://library.test/api/auth/signup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          firstname: "Carlos",
          lastname: "Reyes",
          email: "carlos.admin@library.test",
          password: "Password1!",
          confirm_password: "Password1!",
          role: "admin",
          privacy_consent: true,
        }),
      })
    );
    expect(signupStaffRes.status).toBe(201);

    expect(db.error_logs.some((l) => String(l.message).includes("create librarians"))).toBe(true);
    expect(db.error_logs.some((l) => String(l.message).includes("approve users #50"))).toBe(true);
    expect(db.error_logs.some((l) => String(l.message).includes("create_admin users"))).toBe(true);
  });

  it("(b) writes audit log on fine waivers (waive_fine)", async () => {
    const { db, client } = createAuditMockSupabase();
    mockCreateSupabaseServerClient.mockReturnValue(client);

    const { POST } = await import("@/app/api/admin/data/route");
    const res = await POST(
      new Request("https://library.test/api/admin/data", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          resource: "library_cards",
          action: "waive_fine",
          id: 101,
          payload: { reason: "Approved by City Librarian" },
        }),
      })
    );
    expect(res.status).toBe(200);
    expect(
      db.error_logs.some(
        (l) =>
          String(l.message).includes("waive_fine library_cards #101") &&
          String(l.details).includes("action=waive_fine card_id=101")
      )
    ).toBe(true);
  });

  it("(c) writes audit logs on all circulation overrides (backdated checkout/return, mark_lost, mark_damaged, resolve_replacement)", async () => {
    const { db, client } = createAuditMockSupabase();
    mockCreateSupabaseServerClient.mockReturnValue(client);

    const { POST } = await import("@/app/api/admin/data/route");

    // 1. Backdated checkout
    const backdateCheckout = await POST(
      new Request("https://library.test/api/admin/data", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          resource: "library_cards",
          action: "create",
          id: null,
          payload: {
            card_type_category: "borrower",
            firstname: "Ana",
            lastname: "Cruz",
            date_issued: "2026-01-10",
            backdate_reason: "Offline logbook sync",
            book_id: 10,
            copy_id: 303,
          },
        }),
      })
    );
    expect(backdateCheckout.status).toBe(200);

    // 2. Backdated return
    const backdateReturn = await POST(
      new Request("https://library.test/api/admin/data", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          resource: "library_cards",
          action: "return_books",
          id: 101,
          payload: {
            return_date: "2026-01-12",
            backdate_reason: "Power outage catch-up",
            items: [{ card_book_id: 201, qty_returned: 1, return_condition: "Good" }],
          },
        }),
      })
    );
    expect(backdateReturn.status).toBe(200);

    // Add a fresh active loan for mark_lost and mark_damaged
    db.library_card_books.push(
      {
        id: 203,
        card_id: 101,
        book_id: 10,
        copy_id: 301,
        quantity: 1,
        loan_status: "borrowed",
      },
      {
        id: 204,
        card_id: 101,
        book_id: 10,
        copy_id: 303,
        quantity: 1,
        loan_status: "borrowed",
      }
    );

    // 3. mark_lost
    const markLostRes = await POST(
      new Request("https://library.test/api/admin/data", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          resource: "library_cards",
          action: "mark_lost",
          id: 101,
          payload: {
            card_book_id: 203,
            reason: "Lost in transit",
            affidavit_reference: "AFF-2026-001",
          },
        }),
      })
    );
    expect(markLostRes.status).toBe(200);

    // 4. mark_damaged
    const markDamagedRes = await POST(
      new Request("https://library.test/api/admin/data", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          resource: "library_cards",
          action: "mark_damaged",
          id: 101,
          payload: {
            card_book_id: 204,
            reason: "Water damaged cover",
          },
        }),
      })
    );
    expect(markDamagedRes.status).toBe(200);

    // 5. resolve_replacement
    const resolveRepRes = await POST(
      new Request("https://library.test/api/admin/data", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          resource: "library_cards",
          action: "resolve_replacement",
          id: 101,
          payload: {
            card_book_id: 202,
            resolution: "waived",
            reason: "Force majeure flood waiver",
          },
        }),
      })
    );
    expect(resolveRepRes.status).toBe(200);

    const detailsList = db.error_logs.map((l) => String(l.details));
    expect(detailsList.some((d) => d.includes("action=borrow") && d.includes("backdated=true"))).toBe(
      true
    );
    expect(
      detailsList.some((d) => d.includes("action=return_books") && d.includes("backdated=true"))
    ).toBe(true);
    expect(detailsList.some((d) => d.includes("action=mark_lost"))).toBe(true);
    expect(detailsList.some((d) => d.includes("action=mark_damaged"))).toBe(true);
    expect(detailsList.some((d) => d.includes("action=resolve_replacement"))).toBe(true);
  });

  it("(d) writes audit logs on record purges/deletes across users, library_cards, returns, account_requests, and error_logs", async () => {
    const { db, client } = createAuditMockSupabase();
    db.error_logs.push({ id: 701, level: "warning", message: "Test log" });
    mockCreateSupabaseServerClient.mockReturnValue(client);

    const { DELETE } = await import("@/app/api/admin/data/route");

    const delCases = [
      { resource: "users", id: 50, expected: "action=delete_account user_id=50" },
      { resource: "returns", id: 501, expected: "action=delete_return_item id=501" },
      { resource: "library_cards", id: 101, expected: "action=delete_library_card card_id=101" },
      { resource: "account_requests", id: 601, expected: "action=delete_account_request id=601" },
      { resource: "error_logs", id: "db-701", expected: "action=delete_error_log id=db-701" },
    ];

    for (const c of delCases) {
      const res = await DELETE(
        new Request("https://library.test/api/admin/data", {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            resource: c.resource,
            action: "delete",
            id: c.id,
            payload: {},
          }),
        })
      );
      expect(res.status, `DELETE ${c.resource}`).toBe(200);
      expect(
        db.error_logs.some((l) => String(l.details).includes(c.expected)),
        `audit log for DELETE ${c.resource}`
      ).toBe(true);
    }

    // Clear all error_logs must still leave behind an audit entry recording the clear action
    const clearRes = await DELETE(
      new Request("https://library.test/api/admin/data", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          resource: "error_logs",
          action: "clear",
          id: null,
          payload: {},
        }),
      })
    );
    expect(clearRes.status).toBe(200);
    expect(db.error_logs.some((l) => String(l.details).includes("action=clear_error_logs"))).toBe(
      true
    );
  });

  it("(e) writes audit logs on CSV exports (library_cards and returns)", async () => {
    const { db, client } = createAuditMockSupabase();
    mockCreateSupabaseServerClient.mockReturnValue(client);

    const { GET } = await import("@/app/api/admin/data/route");

    const cardsCsvRes = await GET(
      new Request("https://library.test/api/admin/data?resource=library_cards&format=csv")
    );
    expect(cardsCsvRes.status).toBe(200);
    expect(cardsCsvRes.headers.get("Content-Type")).toContain("text/csv");

    const returnsCsvRes = await GET(
      new Request("https://library.test/api/admin/data?resource=returns&format=csv")
    );
    expect(returnsCsvRes.status).toBe(200);
    expect(returnsCsvRes.headers.get("Content-Type")).toContain("text/csv");

    expect(
      db.error_logs.some(
        (l) =>
          String(l.message).includes("export_csv library_cards") &&
          String(l.details).includes("format=csv")
      )
    ).toBe(true);
    expect(
      db.error_logs.some(
        (l) =>
          String(l.message).includes("export_csv returns") &&
          String(l.details).includes("format=csv")
      )
    ).toBe(true);
  });

  it("(f) writes audit/security logs on failed logins (unknown email, wrong password, locked account, invalid CAPTCHA)", async () => {
    const passwordHash = await bcrypt.hash("CorrectPass1!", 4);
    const { db, client } = createAuditMockSupabase({
      users: [
        {
          id: 50,
          username: "patron@library.test",
          email_display: "patron@library.test",
          firstname: "Juan",
          lastname: "Dela Cruz",
          password: passwordHash,
          role: "user",
          is_active: true,
          is_approved: true,
          is_locked: false,
          failed_attempts: 0,
          lock_until: null,
          otp_enabled: false,
          pin_enabled: false,
        },
        {
          id: 51,
          username: "locked@library.test",
          email_display: "locked@library.test",
          firstname: "Locked",
          lastname: "User",
          password: passwordHash,
          role: "user",
          is_active: true,
          is_approved: true,
          is_locked: true,
          failed_attempts: 5,
          lock_until: new Date(Date.now() + 600_000).toISOString(),
          otp_enabled: false,
          pin_enabled: false,
        },
      ],
    });
    mockCreateSupabaseServerClient.mockReturnValue(client);

    const { POST } = await import("@/app/api/auth/login/route");

    // 1. Unknown email -> 401 + error_logs entry
    const c1 = signVerifiedCaptchaToken().captcha_token;
    const unknownRes = await POST(
      new Request("https://library.test/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "nobody@library.test",
          password: "WrongPassword1!",
          captcha_token: c1,
        }),
      })
    );
    expect(unknownRes.status).toBe(401);

    // 2. Wrong password -> 401 + error_logs entry
    const c2 = signVerifiedCaptchaToken().captcha_token;
    const badPwRes = await POST(
      new Request("https://library.test/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "patron@library.test",
          password: "WrongPassword1!",
          captcha_token: c2,
        }),
      })
    );
    expect(badPwRes.status).toBe(401);

    // 3. Locked account -> 423 + error_logs entry
    const c3 = signVerifiedCaptchaToken().captcha_token;
    const lockedRes = await POST(
      new Request("https://library.test/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "locked@library.test",
          password: "CorrectPass1!",
          captcha_token: c3,
        }),
      })
    );
    expect(lockedRes.status).toBe(423);

    // 4. Invalid CAPTCHA -> 400 + error_logs entry
    const badCaptchaRes = await POST(
      new Request("https://library.test/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "patron@library.test",
          password: "CorrectPass1!",
          captcha_token: "forged-invalid-captcha-token",
        }),
      })
    );
    expect(badCaptchaRes.status).toBe(400);

    const authLogs = db.error_logs.filter((l) => l.route === "/api/auth/login");
    expect(authLogs.length).toBeGreaterThanOrEqual(4);
    expect(authLogs.some((l) => String(l.message).includes("unknown account"))).toBe(true);
    expect(authLogs.some((l) => /Invalid (login|password) attempt/.test(String(l.message)))).toBe(true);
    expect(authLogs.some((l) => String(l.message).includes("locked account"))).toBe(true);
    expect(authLogs.some((l) => String(l.message).includes("Failed login validation"))).toBe(true);
  });
});
