import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { SessionPayload } from "@/lib/auth/session";
import { signVerifiedCaptchaToken } from "@/lib/auth/captcha";
import { clearRateLimitMemory } from "@/lib/auth/rate-limit";
import {
  SSRFBlockedError,
  downloadBookCover,
  fetchRemoteThumbnail,
  isPrivateOrReservedIp,
  safeFetchExternalUrl,
  validateSafeExternalUrl,
} from "@/lib/storage/thumbnail";
import {
  getSafeRedirectPath,
  isSafeRedirectPath,
} from "@/components/library-login/LoginPage";
import {
  PIN_RESET_TTL_MS,
  RESET_TOKEN_TTL_MS,
  isSafeRelativeRedirect,
  processPasswordResetService,
  processPinResetService,
  sanitizeRelativeRedirect,
} from "@/services/auth.service";

const { mockGetServerSession, mockGetPendingMfaSession, mockCreateSupabaseServerClient } =
  vi.hoisted(() => ({
    mockGetServerSession: vi.fn(),
    mockGetPendingMfaSession: vi.fn(),
    mockCreateSupabaseServerClient: vi.fn(),
  }));

vi.mock("@/lib/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/session")>();
  return {
    ...actual,
    getServerSession: mockGetServerSession,
    getPendingMfaSession: mockGetPendingMfaSession,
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

const ADMIN_PW = "AdminPass@1234";
const ADMIN_PW_HASH = bcrypt.hashSync(ADMIN_PW, 4);
const ADMIN_PIN = "654321";
const ADMIN_PIN_HASH = bcrypt.hashSync(ADMIN_PIN, 4);
const USER_PW = "PatronPass@1234";
const USER_PW_HASH = bcrypt.hashSync(USER_PW, 4);

function sha256Hex(raw: string): string {
  return crypto.createHash("sha256").update(raw, "utf-8").digest("hex");
}

function makeSession(
  role: "admin" | "librarian" | "user",
  userId: number,
  token = `${role}-session-token-wave3`
): SessionPayload {
  return {
    userId,
    role,
    email: `${role}${userId}@library.test`,
    sessionToken: token,
    exp: Math.floor(Date.now() / 1000) + 3600,
  };
}

function createWave3MockDb(initial: Partial<Record<string, TableRow[]>> = {}) {
  const db: Record<string, TableRow[]> = {
    users: [
      {
        id: 1,
        username: "admin@library.test",
        email_display: "admin@library.test",
        firstname: "Admin",
        lastname: "User",
        password: ADMIN_PW_HASH,
        role: "admin",
        is_active: true,
        is_approved: true,
        is_locked: false,
        failed_attempts: 0,
        lock_until: null,
        otp_enabled: false,
        otp_code: null,
        otp_expiry: null,
        pin_enabled: true,
        pin_code: ADMIN_PIN_HASH,
        pin_set_at: new Date().toISOString(),
        reset_token: null,
        reset_token_expiry: null,
        pin_reset_token: null,
        pin_reset_token_expiry: null,
      },
      {
        id: 50,
        username: "patron@library.test",
        email_display: "patron@library.test",
        firstname: "Juan",
        lastname: "Dela Cruz",
        password: USER_PW_HASH,
        role: "user",
        is_active: true,
        is_approved: true,
        is_locked: false,
        failed_attempts: 0,
        lock_until: null,
        otp_enabled: false,
        otp_code: null,
        otp_expiry: null,
        pin_enabled: false,
        pin_code: null,
        pin_set_at: null,
        reset_token: null,
        reset_token_expiry: null,
        pin_reset_token: null,
        pin_reset_token_expiry: null,
      },
    ],
    login_sessions: [
      { id: 1, user_id: 1, session_token: "admin-session-token-wave3", logout_at: null },
      { id: 2, user_id: 50, session_token: "user-session-token-wave3", logout_at: null },
    ],
    library_cards: [
      {
        id: 101,
        card_type_category: "borrower",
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
        fine_amount: 50,
        fine_paid: false,
        fine_waived: false,
      },
    ],
    book_returns: [],
    system_settings: [{ id: 1, maintenance_enabled: false, lockdown_enabled: false }],
    auth_rate_limits: [],
    error_logs: [],
  };

  for (const [k, rows] of Object.entries(initial)) {
    if (rows) db[k] = rows;
  }

  let nextId = 5000;

  function applyFilters(
    rows: TableRow[],
    filters: Array<{ type: string; col?: string; val?: unknown }>
  ): TableRow[] {
    return rows.filter((row) => {
      for (const f of filters) {
        if (f.type === "eq" && row[f.col!] !== f.val) return false;
        if (f.type === "in" && !(f.val as unknown[]).includes(row[f.col!])) return false;
        if (f.type === "is") {
          if (f.val === null && row[f.col!] !== null && row[f.col!] !== undefined) return false;
        }
        if (f.type === "not_is_null" && (row[f.col!] === null || row[f.col!] === undefined)) {
          return false;
        }
        if (f.type === "lt" && !(String(row[f.col!] ?? "") < String(f.val))) return false;
      }
      return true;
    });
  }

  const client = {
    from(tableName: string) {
      const state = {
        op: "select" as "select" | "insert" | "update" | "upsert" | "delete",
        filters: [] as Array<{ type: string; col?: string; val?: unknown }>,
        payload: null as unknown,
        limitN: null as number | null,
        singleMode: null as null | "single" | "maybeSingle",
        onConflict: null as string | null,
      };

      const execute = async () => {
        const table = db[tableName] ?? (db[tableName] = []);

        if (state.op === "insert") {
          const items = Array.isArray(state.payload) ? state.payload : [state.payload];
          const inserted = items.map((item) => {
            const row = { id: ++nextId, ...(item as TableRow) };
            table.push(row);
            return structuredClone(row);
          });
          return {
            data: state.singleMode ? (inserted[0] ?? null) : inserted,
            error: null,
          };
        }

        if (state.op === "upsert") {
          const items = Array.isArray(state.payload) ? state.payload : [state.payload];
          const conflictCol = state.onConflict || "id";
          const out: TableRow[] = [];
          for (const item of items) {
            const rec = item as TableRow;
            const existing = table.find((r) => r[conflictCol] === rec[conflictCol]);
            if (existing) {
              Object.assign(existing, structuredClone(rec));
              out.push(structuredClone(existing));
            } else {
              const row = { id: ++nextId, ...structuredClone(rec) };
              table.push(row);
              out.push(structuredClone(row));
            }
          }
          return { data: out, error: null };
        }

        if (state.op === "update") {
          const matched = applyFilters(table, state.filters);
          for (const row of matched) {
            Object.assign(row, structuredClone(state.payload as TableRow));
          }
          return { data: matched.map((r) => structuredClone(r)), error: null };
        }

        if (state.op === "delete") {
          const matched = applyFilters(table, state.filters);
          const matchedSet = new Set(matched);
          db[tableName] = table.filter((r) => !matchedSet.has(r));
          return { data: matched.map((r) => structuredClone(r)), error: null };
        }

        let rows = applyFilters(table, state.filters);
        if (state.limitN !== null) rows = rows.slice(0, state.limitN);
        if (state.singleMode === "maybeSingle") {
          return { data: rows[0] ? structuredClone(rows[0]) : null, error: null };
        }
        if (state.singleMode === "single") {
          if (!rows[0]) return { data: null, error: { code: "PGRST116", message: "Not found" } };
          return { data: structuredClone(rows[0]), error: null };
        }
        return { data: rows.map((r) => structuredClone(r)), error: null };
      };

      const builder: Record<string, unknown> = {
        select() {
          return builder;
        },
        insert(payload: unknown) {
          state.op = "insert";
          state.payload = payload;
          return builder;
        },
        update(payload: unknown) {
          state.op = "update";
          state.payload = payload;
          return builder;
        },
        upsert(payload: unknown, opts?: { onConflict?: string }) {
          state.op = "upsert";
          state.payload = payload;
          state.onConflict = opts?.onConflict ?? null;
          return builder;
        },
        delete() {
          state.op = "delete";
          return builder;
        },
        eq(col: string, val: unknown) {
          state.filters.push({ type: "eq", col, val });
          return builder;
        },
        in(col: string, val: unknown) {
          state.filters.push({ type: "in", col, val });
          return builder;
        },
        is(col: string, val: unknown) {
          state.filters.push({ type: "is", col, val });
          return builder;
        },
        not(col: string, op: string, val: unknown) {
          if (op === "is" && val === null) state.filters.push({ type: "not_is_null", col });
          return builder;
        },
        lt(col: string, val: unknown) {
          state.filters.push({ type: "lt", col, val });
          return builder;
        },
        order() {
          return builder;
        },
        limit(n: number) {
          state.limitN = n;
          return builder;
        },
        maybeSingle() {
          state.singleMode = "maybeSingle";
          return execute();
        },
        single() {
          state.singleMode = "single";
          return execute();
        },
        then(resolve: (val: unknown) => unknown, reject: (err: unknown) => unknown) {
          return execute().then(resolve, reject);
        },
      };
      return builder;
    },
  };

  return { db, client };
}

describe("Wave 3 Security Boundaries", () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    clearRateLimitMemory();
    process.env = { ...originalEnv };
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_dummy";
    process.env.SUPABASE_SECRET_KEY = "sb_secret_dummy_for_wave3_tests";
    process.env.SECRET_KEY = "wave3-security-test-secret-0123456789abcdef";
    delete process.env.RESEND_API_KEY;
    delete process.env.REQUIRE_ADMIN_STEP_UP;
  });

  afterEach(() => {
    clearRateLimitMemory();
    globalThis.fetch = originalFetch;
    process.env = { ...originalEnv };
  });

  describe("1. SSRF Protection (Test 52)", () => {
    it("blocks loopback, link-local metadata, RFC1918, IPv6 private/mapped, and disallowed protocols", () => {
      const blockedIps = [
        "127.0.0.1",
        "127.255.255.254",
        "::1",
        "::",
        "169.254.169.254",
        "169.254.0.1",
        "10.0.0.1",
        "172.16.0.1",
        "172.31.255.254",
        "192.168.1.1",
        "::ffff:127.0.0.1",
        "::ffff:169.254.169.254",
        "::ffff:10.0.0.5",
        "fc00::1",
        "fd12:3456::1",
        "fe80::1",
      ];
      for (const ip of blockedIps) {
        expect(isPrivateOrReservedIp(ip), `expected ${ip} blocked`).toBe(true);
      }
      expect(isPrivateOrReservedIp("8.8.8.8")).toBe(false);
      expect(isPrivateOrReservedIp("172.32.0.1")).toBe(false);

      const dangerousUrls = [
        "http://books.google.com/cover.jpg",
        "file:///etc/passwd",
        "ftp://example.com/book.png",
        "javascript:alert(1)",
        "data:text/html,<script>alert(1)</script>",
        "https://127.0.0.1/admin",
        "https://[::1]/admin",
        "https://localhost/secret",
        "https://sub.localhost/secret",
        "https://169.254.169.254/latest/meta-data/",
        "https://metadata.google.internal/computeMetadata/v1/",
        "https://10.0.0.8/internal",
        "https://172.16.10.2/internal",
        "https://192.168.0.10/router",
        "https://[::ffff:127.0.0.1]/loopback",
        "https://user:pass@books.google.com/cover.jpg",
        "https://2130706433/",
      ];
      for (const url of dangerousUrls) {
        expect(() => validateSafeExternalUrl(url), `expected ${url} blocked`).toThrow(
          SSRFBlockedError
        );
      }

      expect(
        validateSafeExternalUrl("https://books.google.com/books/content?id=1").hostname
      ).toBe("books.google.com");
    });

    it("blocks redirect SSRF via redirect: manual when upstream redirects to internal/http targets", async () => {
      const redirectTargets = [
        "http://books.google.com/downgrade",
        "https://127.0.0.1/internal",
        "https://169.254.169.254/latest/meta-data/",
        "https://10.1.2.3/secret",
        "https://192.168.1.50/secret",
        "https://localhost/secret",
      ];

      for (const location of redirectTargets) {
        const fetchMock = vi.fn().mockResolvedValue(
          new Response(null, {
            status: 302,
            headers: { location },
          })
        );
        globalThis.fetch = fetchMock as unknown as typeof fetch;

        await expect(
          safeFetchExternalUrl("https://covers.openlibrary.org/b/id/123-L.jpg")
        ).rejects.toThrow(SSRFBlockedError);

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ redirect: "manual" });
      }
    });

    it("fetchRemoteThumbnail validates PNG/JPEG magic bytes and lookupByIsbn strips unsafe thumbnail URLs", async () => {
      const pngBytes = new Uint8Array([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
        0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      ]);
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response(pngBytes, {
          status: 200,
          headers: { "content-type": "image/png" },
        })
      ) as unknown as typeof fetch;

      const asset = await fetchRemoteThumbnail("https://covers.openlibrary.org/b/id/123-L.jpg");
      expect(asset).not.toBeNull();
      expect(asset?.contentType).toBe("image/png");

      await expect(downloadBookCover("https://169.254.169.254/latest/meta-data")).resolves.toBeNull();

      // lookupByIsbn sanitizes poisoned thumbnail_url returned by upstream APIs
      const { client } = createWave3MockDb();
      mockCreateSupabaseServerClient.mockReturnValue(client);
      mockGetServerSession.mockResolvedValue(makeSession("admin", 1));

      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const u = String(input);
        if (u.includes("googleapis.com")) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  volumeInfo: {
                    title: "Clean Book",
                    authors: ["Author"],
                    imageLinks: { thumbnail: "http://169.254.169.254/latest/meta-data" },
                    industryIdentifiers: [{ identifier: "9780143039693" }],
                  },
                },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }
        return new Response("{}", { status: 200 });
      }) as unknown as typeof fetch;

      const { GET } = await import("@/app/api/admin/data/route");
      const res = await GET(
        new Request("https://library.test/api/admin/data?resource=isbn_lookup&isbn=9780143039693")
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { found: boolean; book?: { thumbnail_url: string } };
      expect(body.found).toBe(true);
      expect(body.book?.thumbnail_url).toBe("");
    });
  });

  describe("2. Mass Assignment Protection (Test 53)", () => {
    it("PUT /api/user/settings rejects restricted fields (role, fine_balance, fineBalance, is_active, is_approved, id, __proto__)", async () => {
      const { client, db } = createWave3MockDb();
      mockCreateSupabaseServerClient.mockReturnValue(client);
      mockGetServerSession.mockResolvedValue(makeSession("user", 50, "user-session-token-wave3"));

      const { PUT } = await import("@/app/api/user/settings/route");

      const payloads = [
        { action: "update_profile", firstname: "Juan", lastname: "Cruz", role: "admin" },
        { action: "update_profile", firstname: "Juan", lastname: "Cruz", fine_balance: 0 },
        { action: "update_profile", firstname: "Juan", lastname: "Cruz", fineBalance: 0 },
        { action: "update_profile", firstname: "Juan", lastname: "Cruz", is_active: true },
        { action: "update_profile", firstname: "Juan", lastname: "Cruz", is_approved: true },
        { action: "update_profile", firstname: "Juan", lastname: "Cruz", id: 1 },
      ];

      for (const body of payloads) {
        const res = await PUT(
          new Request("https://library.test/api/user/settings", {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          })
        );
        expect(res.status).toBe(400);
      }

      // Raw JSON containing __proto__
      const protoRes = await PUT(
        new Request("https://library.test/api/user/settings", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: '{"action":"update_profile","firstname":"Juan","lastname":"Cruz","__proto__":{"role":"admin"}}',
        })
      );
      expect(protoRes.status).toBe(400);

      // Patron user row must remain unmodified
      expect(db.users.find((u) => u.id === 50)?.role).toBe("user");
    });

    it("POST /api/auth/signup rejects unauthenticated/non-admin role elevation and restricted fields", async () => {
      const { client } = createWave3MockDb();
      mockCreateSupabaseServerClient.mockReturnValue(client);
      const { POST } = await import("@/app/api/auth/signup/route");

      mockGetServerSession.mockResolvedValue(null);
      const anonAdminRes = await POST(
        new Request("https://library.test/api/auth/signup", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            firstname: "Evil",
            lastname: "Actor",
            email: "evil@library.test",
            password: "Password1!",
            confirm_password: "Password1!",
            role: "admin",
            privacy_consent: true,
          }),
        })
      );
      expect(anonAdminRes.status).toBe(401);

      const extraFieldRes = await POST(
        new Request("https://library.test/api/auth/signup", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            firstname: "Juan",
            lastname: "Cruz",
            age: 22,
            gender: "Male",
            phone: "09171234567",
            email: "juan2@library.test",
            password: "Password1!",
            confirm_password: "Password1!",
            is_approved: true,
          }),
        })
      );
      expect(extraFieldRes.status).toBe(400);
    });
  });

  describe("3. Open Redirect Protection (Test 54)", () => {
    it("rejects external domains, protocol-relative URLs, encoded slashes, backslashes, and script schemes", () => {
      const dangerous = [
        "https://evil.com",
        "http://evil.com/login",
        "//evil.com",
        "///evil.com",
        "/\\evil.com",
        "\\/evil.com",
        "/%2fevil.com",
        "/%2f%2fevil.com",
        "javascript:alert(1)",
        "JAVASCRIPT:alert(1)",
        "data:text/html,<script>alert(1)</script>",
        "evil.com/dashboard",
        "/login",
        "/user/home\r\nSet-Cookie: a=b",
      ];

      for (const candidate of dangerous) {
        expect(isSafeRedirectPath(candidate), `UI validator should reject ${candidate}`).toBe(false);
        expect(getSafeRedirectPath(candidate)).toBeNull();
        expect(isSafeRelativeRedirect(candidate), `Auth validator should reject ${candidate}`).toBe(
          false
        );
        expect(sanitizeRelativeRedirect(candidate)).toBeNull();
      }

      const safe = ["/user/home", "/dashboard?tab=books", "/librarian/circulation#card-1"];
      for (const candidate of safe) {
        expect(isSafeRedirectPath(candidate)).toBe(true);
        expect(getSafeRedirectPath(candidate)).toBe(candidate);
        expect(isSafeRelativeRedirect(candidate)).toBe(true);
        expect(sanitizeRelativeRedirect(candidate)).toBe(candidate);
      }
    });

    it("rejects open redirect query parameters on /api/auth/login, verify-otp, and verify-pin", async () => {
      const { client } = createWave3MockDb();
      mockCreateSupabaseServerClient.mockReturnValue(client);
      const { POST: postLogin } = await import("@/app/api/auth/login/route");
      const { POST: postOtp } = await import("@/app/api/auth/verify-otp/route");
      const { POST: postPin } = await import("@/app/api/auth/verify-pin/route");

      const { captcha_token } = signVerifiedCaptchaToken();
      for (const param of ["next=https://evil.com", "callbackUrl=//evil.com", "redirect=javascript:alert(1)"]) {
        const loginRes = await postLogin(
          new Request(`https://library.test/api/auth/login?${param}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              email: "patron@library.test",
              password: USER_PW,
              captcha_token,
            }),
          })
        );
        expect(loginRes.status, `login ${param}`).toBe(400);

        const otpRes = await postOtp(
          new Request(`https://library.test/api/auth/verify-otp?${param}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ otp: "123456" }),
          })
        );
        expect(otpRes.status, `verify-otp ${param}`).toBe(400);

        const pinRes = await postPin(
          new Request(`https://library.test/api/auth/verify-pin?${param}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ pin: "123456" }),
          })
        );
        expect(pinRes.status, `verify-pin ${param}`).toBe(400);
      }
    });
  });

  describe("4. Password Reset TTL/Single-Use & Enumeration Prevention (Tests 78, 86, 87)", () => {
    it("enforces short TTL (<= 30m), clears expired tokens, and enforces atomic single-use on reset tokens", async () => {
      expect(RESET_TOKEN_TTL_MS).toBeLessThanOrEqual(30 * 60 * 1000);
      expect(PIN_RESET_TTL_MS).toBeLessThanOrEqual(30 * 60 * 1000);

      const expiredToken = crypto.randomBytes(32).toString("hex");
      const validToken = crypto.randomBytes(32).toString("hex");
      const { client, db } = createWave3MockDb();

      // 1. Expired password reset token is rejected and cleared
      db.users[1].reset_token = sha256Hex(expiredToken);
      db.users[1].reset_token_expiry = new Date(Date.now() - 60_000).toISOString();

      await expect(
        processPasswordResetService(
          client as never,
          {
            action: "confirm",
            token: expiredToken,
            new_password: "NewStrongPassword@999",
            confirm_password: "NewStrongPassword@999",
          },
          "https://library.test",
          "198.51.100.10"
        )
      ).rejects.toThrow(/expired/i);
      expect(db.users[1].reset_token).toBeNull();
      expect(db.users[1].reset_token_expiry).toBeNull();

      // 2. Single-use enforcement (including concurrent replay race)
      db.users[1].reset_token = sha256Hex(validToken);
      db.users[1].reset_token_expiry = new Date(Date.now() + 10 * 60_000).toISOString();

      const results = await Promise.allSettled([
        processPasswordResetService(
          client as never,
          {
            action: "confirm",
            token: validToken,
            new_password: "NewStrongPassword@999",
            confirm_password: "NewStrongPassword@999",
          },
          "https://library.test",
          "198.51.100.10"
        ),
        processPasswordResetService(
          client as never,
          {
            action: "confirm",
            token: validToken,
            new_password: "AnotherStrongPassword@888",
            confirm_password: "AnotherStrongPassword@888",
          },
          "https://library.test",
          "198.51.100.10"
        ),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(db.users[1].reset_token).toBeNull();
      expect(db.login_sessions.find((s) => s.user_id === 50)?.logout_at).not.toBeNull();

      // 3. Replay after consumption fails
      await expect(
        processPasswordResetService(
          client as never,
          {
            action: "confirm",
            token: validToken,
            new_password: "ThirdStrongPassword@777",
            confirm_password: "ThirdStrongPassword@777",
          },
          "https://library.test",
          "198.51.100.10"
        )
      ).rejects.toThrow(/invalid or expired/i);

      // 4. PIN reset token single-use
      const validPinToken = crypto.randomBytes(32).toString("hex");
      db.users[1].pin_reset_token = sha256Hex(validPinToken);
      db.users[1].pin_reset_token_expiry = new Date(Date.now() + 10 * 60_000).toISOString();

      const pinOk = await processPinResetService(
        client as never,
        { action: "confirm", token: validPinToken, pin: "246810", confirm_pin: "246810" },
        "https://library.test",
        "198.51.100.10"
      );
      expect(pinOk.ok).toBe(true);
      expect(db.users[1].pin_reset_token).toBeNull();

      await expect(
        processPinResetService(
          client as never,
          { action: "confirm", token: validPinToken, pin: "135790", confirm_pin: "135790" },
          "https://library.test",
          "198.51.100.10"
        )
      ).rejects.toThrow(/invalid or expired/i);
    });

    it("forgot-password returns uniform responses and rate-limits bulk email probing per IP", async () => {
      const { client } = createWave3MockDb();
      mockCreateSupabaseServerClient.mockReturnValue(client);
      const { POST } = await import("@/app/api/auth/reset-password/route");

      const registeredRes = await POST(
        new Request("https://library.test/api/auth/reset-password", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-real-ip": "203.0.113.55",
          },
          body: JSON.stringify({ action: "request", email: "patron@library.test" }),
        })
      );
      const unknownRes = await POST(
        new Request("https://library.test/api/auth/reset-password", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-real-ip": "203.0.113.55",
          },
          body: JSON.stringify({ action: "request", email: "nobody@library.test" }),
        })
      );

      expect(registeredRes.status).toBe(200);
      expect(unknownRes.status).toBe(200);
      expect(await registeredRes.json()).toEqual(await unknownRes.json());

      // Rotating distinct emails from the same IP eventually hits per-IP rate limit (429)
      let hit429 = false;
      for (let i = 0; i < 15; i++) {
        const res = await POST(
          new Request("https://library.test/api/auth/reset-password", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-real-ip": "203.0.113.55",
            },
            body: JSON.stringify({ action: "request", email: `probe${i}@library.test` }),
          })
        );
        if (res.status === 429) {
          hit429 = true;
          break;
        }
      }
      expect(hit429).toBe(true);
    });

    it("/api/check_email hides account existence from unauthenticated callers and enforces rate limit", async () => {
      const { client } = createWave3MockDb();
      mockCreateSupabaseServerClient.mockReturnValue(client);
      const { GET } = await import("@/app/api/check_email/route");

      // Unauthenticated: registered and unregistered emails yield identical non-enumerating response
      mockGetServerSession.mockResolvedValue(null);
      const regRes = await GET(
        new Request("https://library.test/api/check_email?email=admin@library.test", {
          headers: { "x-real-ip": "203.0.113.70" },
        })
      );
      const unregRes = await GET(
        new Request("https://library.test/api/check_email?email=fresh@library.test", {
          headers: { "x-real-ip": "203.0.113.70" },
        })
      );
      expect(regRes.status).toBe(200);
      expect(unregRes.status).toBe(200);
      const regJson = (await regRes.json()) as { taken: boolean; available: boolean };
      const unregJson = (await unregRes.json()) as { taken: boolean; available: boolean };
      expect(regJson).toEqual(unregJson);
      expect(regJson.taken).toBe(false);

      // Rate limited after 10 requests per IP
      let rateLimited = false;
      for (let i = 0; i < 12; i++) {
        const r = await GET(
          new Request(`https://library.test/api/check_email?email=bulk${i}@library.test`, {
            headers: { "x-real-ip": "203.0.113.70" },
          })
        );
        if (r.status === 429) {
          rateLimited = true;
          break;
        }
      }
      expect(rateLimited).toBe(true);

      // Verified active admin still gets real availability status
      clearRateLimitMemory();
      mockGetServerSession.mockResolvedValue(makeSession("admin", 1));
      const adminCheck = await GET(
        new Request("https://library.test/api/check_email?email=patron@library.test", {
          headers: { "x-real-ip": "203.0.113.71" },
        })
      );
      expect(adminCheck.status).toBe(200);
      expect(await adminCheck.json()).toMatchObject({ available: false, taken: true });
    });
  });

  describe("5. Step-Up Auth (Test 79) & Deep Boundaries (Tests 13-15, 24-27, 51, 55, 58, 60, 81)", () => {
    it("POST /api/auth/step-up verifies admin identity via password/PIN and rejects non-admins or bad secrets", async () => {
      const { client } = createWave3MockDb();
      mockCreateSupabaseServerClient.mockReturnValue(client);
      const { POST: postStepUp } = await import("@/app/api/auth/step-up/route");

      mockGetServerSession.mockResolvedValue(null);
      expect(
        (
          await postStepUp(
            new Request("https://library.test/api/auth/step-up", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ password: ADMIN_PW }),
            })
          )
        ).status
      ).toBe(401);

      mockGetServerSession.mockResolvedValue(makeSession("user", 50));
      expect(
        (
          await postStepUp(
            new Request("https://library.test/api/auth/step-up", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ password: USER_PW }),
            })
          )
        ).status
      ).toBe(403);

      mockGetServerSession.mockResolvedValue(makeSession("admin", 1));
      expect(
        (
          await postStepUp(
            new Request("https://library.test/api/auth/step-up", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ password: "WrongPassword@9" }),
            })
          )
        ).status
      ).toBe(403);

      const okRes = await postStepUp(
        new Request("https://library.test/api/auth/step-up", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ pin: ADMIN_PIN }),
        })
      );
      expect(okRes.status).toBe(200);
      const okJson = (await okRes.json()) as { ok: boolean; step_up_token: string };
      expect(okJson.ok).toBe(true);
      expect(typeof okJson.step_up_token).toBe("string");
    });

    it("/api/admin/data enforces step-up when provided or required, blocks direct role tampering, and validates DB actor", async () => {
      const { client, db } = createWave3MockDb();
      mockCreateSupabaseServerClient.mockReturnValue(client);
      const { POST: postStepUp } = await import("@/app/api/auth/step-up/route");
      const { POST: adminPost, PUT: adminPut } = await import("@/app/api/admin/data/route");

      mockGetServerSession.mockResolvedValue(makeSession("admin", 1));
      const tokenRes = await postStepUp(
        new Request("https://library.test/api/auth/step-up", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ password: ADMIN_PW }),
        })
      );
      const { step_up_token } = (await tokenRes.json()) as { step_up_token: string };

      // 1. Invalid step-up token or wrong password is always rejected (403)
      const badStepUp = await adminPut(
        new Request("https://library.test/api/admin/data", {
          method: "PUT",
          headers: {
            "content-type": "application/json",
            "x-step-up-token": "forged.token",
          },
          body: JSON.stringify({
            resource: "library_cards",
            action: "waive_fine",
            id: 101,
            payload: { reason: "Approved" },
          }),
        })
      );
      expect(badStepUp.status).toBe(403);

      // 2. When REQUIRE_ADMIN_STEP_UP=true, missing step-up returns 403; valid token succeeds (200)
      process.env.REQUIRE_ADMIN_STEP_UP = "true";
      const missingStepUp = await adminPut(
        new Request("https://library.test/api/admin/data", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            resource: "library_cards",
            action: "waive_fine",
            id: 101,
            payload: { reason: "Approved" },
          }),
        })
      );
      expect(missingStepUp.status).toBe(403);

      const validStepUp = await adminPut(
        new Request("https://library.test/api/admin/data", {
          method: "PUT",
          headers: {
            "content-type": "application/json",
            "x-step-up-token": step_up_token,
          },
          body: JSON.stringify({
            resource: "library_cards",
            action: "waive_fine",
            id: 101,
            payload: { reason: "Approved by City Librarian" },
          }),
        })
      );
      expect(validStepUp.status).toBe(200);
      delete process.env.REQUIRE_ADMIN_STEP_UP;

      // 3. Direct role modification on users non-create action is blocked (403)
      const roleTamper = await adminPost(
        new Request("https://library.test/api/admin/data", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            resource: "users",
            action: "approve",
            id: 50,
            payload: { role: "admin" },
          }),
        })
      );
      expect(roleTamper.status).toBe(403);

      // 4. DB-level role downgrade fails closed even when cookie still says admin
      db.users[0].role = "user";
      const downgraded = await adminPost(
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
      expect(downgraded.status).toBe(403);
    });

    it("enforces IDOR strict query rejection on /api/user/valid-id, cookie flags on login, and CAPTCHA rate limit", async () => {
      const { client } = createWave3MockDb();
      mockCreateSupabaseServerClient.mockReturnValue(client);

      // IDOR query param rejected on /api/user/valid-id
      mockGetServerSession.mockResolvedValue(makeSession("user", 50, "user-session-token-wave3"));
      const { GET: getValidId } = await import("@/app/api/user/valid-id/route");
      const idorRes = await getValidId(
        new Request("https://library.test/api/user/valid-id?userId=1")
      );
      expect(idorRes.status).toBe(400);

      // Session cookie flags on POST /api/auth/login
      const { POST: postLogin } = await import("@/app/api/auth/login/route");
      const { captcha_token } = signVerifiedCaptchaToken();
      const loginRes = await postLogin(
        new Request("https://library.test/api/auth/login", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            email: "patron@library.test",
            password: USER_PW,
            captcha_token,
          }),
        })
      );
      expect(loginRes.status).toBe(200);
      const setCookie = loginRes.headers.get("set-cookie") || "";
      expect(setCookie.toLowerCase()).toContain("httponly");
      expect(setCookie.toLowerCase()).toContain("samesite=lax");

      // CAPTCHA verify rate limit
      const { POST: postCaptcha } = await import("@/app/api/auth/verify-captcha/route");
      let captchaBlocked = false;
      for (let i = 0; i < 35; i++) {
        const r = await postCaptcha(
          new Request("https://library.test/api/auth/verify-captcha", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-real-ip": "203.0.113.99",
            },
            body: JSON.stringify({ token: "bad", answer: "1" }),
          })
        );
        if (r.status === 429) {
          captchaBlocked = true;
          break;
        }
      }
      expect(captchaBlocked).toBe(true);
    });
  });
});
