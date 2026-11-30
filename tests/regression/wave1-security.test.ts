import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import nextConfig from "../../next.config";
import { verifyCsrfOrigin, middleware } from "@/middleware";
import { getClientIp } from "@/lib/auth/rate-limit";
import { isAuthorizedCronRequest } from "@/lib/auth/cron";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { UnauthorizedError } from "@/lib/errors";
import { PHRASES } from "@/lib/staff-i18n";

const { mockGetServerSession } = vi.hoisted(() => ({
  mockGetServerSession: vi.fn(),
}));

vi.mock("@/lib/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/session")>();
  return {
    ...actual,
    getServerSession: mockGetServerSession,
  };
});

function createSessionMockSupabase(options: {
  sessionRows?: Array<{ id: number; logout_at: string | null }>;
  sessionError?: { message: string } | null;
  userRow?: {
    id: number;
    role: string;
    is_active: boolean;
    is_approved: boolean;
    is_locked?: boolean;
    lock_until?: string | null;
  } | null;
  systemSettings?: Array<Record<string, unknown>>;
}) {
  return {
    from: vi.fn((table: string) => {
      if (table === "login_sessions") {
        const result = {
          data: options.sessionRows ?? [],
          error: options.sessionError ?? null,
        };
        const chain: Record<string, unknown> = {
          select: vi.fn(() => chain),
          update: vi.fn(() => chain),
          eq: vi.fn(() => chain),
          is: vi.fn(() => chain),
          limit: vi.fn(() => Promise.resolve(result)),
        };
        return chain;
      }
      if (table === "users") {
        const chain: Record<string, unknown> = {
          select: vi.fn(() => chain),
          update: vi.fn(() => chain),
          eq: vi.fn(() => chain),
          maybeSingle: vi.fn(() =>
            Promise.resolve({ data: options.userRow ?? null, error: null })
          ),
        };
        return chain;
      }
      if (table === "system_settings") {
        const chain: Record<string, unknown> = {
          select: vi.fn(() => chain),
          limit: vi.fn(() =>
            Promise.resolve({ data: options.systemSettings ?? [], error: null })
          ),
        };
        return chain;
      }
      const fallback: Record<string, unknown> = {
        select: vi.fn(() => fallback),
        update: vi.fn(() => fallback),
        eq: vi.fn(() => fallback),
        is: vi.fn(() => fallback),
        limit: vi.fn(() => Promise.resolve({ data: [], error: null })),
        maybeSingle: vi.fn(() => Promise.resolve({ data: null, error: null })),
      };
      return fallback;
    }),
  };
}

describe("Wave 1 Security & i18n Regressions", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  describe("Test 16: requireSession & verifyRepositoryActor fail closed on revoked/missing sessions", () => {
    it("rejects session when login_sessions row has logout_at NOT NULL", async () => {
      const { requireSession } = await import("@/lib/auth/rbac");
      mockGetServerSession.mockResolvedValue({
        userId: 42,
        role: "librarian",
        email: "lib@example.test",
        sessionToken: "revoked-token-123",
        exp: Math.floor(Date.now() / 1000) + 3600,
      });

      const mockSupabase = createSessionMockSupabase({
        sessionRows: [{ id: 1, logout_at: "2026-11-29T10:00:00.000Z" }],
      });

      await expect(requireSession(mockSupabase as never)).rejects.toThrow(
        UnauthorizedError
      );
    });

    it("rejects session when login_sessions row is missing", async () => {
      const { requireSession } = await import("@/lib/auth/rbac");
      mockGetServerSession.mockResolvedValue({
        userId: 42,
        role: "user",
        email: "patron@example.test",
        sessionToken: "missing-token-123",
        exp: Math.floor(Date.now() / 1000) + 3600,
      });

      const mockSupabase = createSessionMockSupabase({ sessionRows: [] });

      await expect(requireSession(mockSupabase as never)).rejects.toThrow(
        UnauthorizedError
      );
    });

    it("fails closed when login_sessions query errors or secret key is missing", async () => {
      const { requireSession } = await import("@/lib/auth/rbac");
      mockGetServerSession.mockResolvedValue({
        userId: 42,
        role: "admin",
        email: "admin@example.test",
        sessionToken: "valid-token-123",
        exp: Math.floor(Date.now() / 1000) + 3600,
      });

      const errorSupabase = createSessionMockSupabase({
        sessionError: { message: "db unreachable" },
      });
      await expect(requireSession(errorSupabase as never)).rejects.toThrow(
        UnauthorizedError
      );

      delete process.env.SUPABASE_SECRET_KEY;
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      await expect(requireSession()).rejects.toThrow(UnauthorizedError);
    });

    it("accepts session when login_sessions row exists with logout_at IS NULL", async () => {
      const { requireSession } = await import("@/lib/auth/rbac");
      const payload = {
        userId: 42,
        role: "admin" as const,
        email: "admin@example.test",
        sessionToken: "active-token-123",
        exp: Math.floor(Date.now() / 1000) + 3600,
      };
      mockGetServerSession.mockResolvedValue(payload);

      const mockSupabase = createSessionMockSupabase({
        sessionRows: [{ id: 7, logout_at: null }],
      });

      const session = await requireSession(mockSupabase as never);
      expect(session.userId).toBe(42);
      expect(session.sessionToken).toBe("active-token-123");
    });

    it("verifyRepositoryActor rejects revoked and empty sessionToken values", async () => {
      const { verifyRepositoryActor } = await import("@/lib/auth/rbac");
      const mockSupabase = createSessionMockSupabase({
        userRow: {
          id: 42,
          role: "admin",
          is_active: true,
          is_approved: true,
        },
        sessionRows: [{ id: 1, logout_at: "2026-11-29T10:00:00.000Z" }],
      });

      await expect(
        verifyRepositoryActor(
          mockSupabase as never,
          42,
          ["admin"],
          "revoked-token"
        )
      ).rejects.toThrow(UnauthorizedError);

      await expect(
        verifyRepositoryActor(mockSupabase as never, 42, ["admin"], "")
      ).rejects.toThrow(UnauthorizedError);
    });
  });

  describe("Test 22: Middleware Origin/Referer CSRF validation on /api/* mutations", () => {
    it("allows same-origin POST/PUT/PATCH/DELETE on /api/*", async () => {
      for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
        const req = new NextRequest("https://library.test/api/user/settings", {
          method,
          headers: {
            host: "library.test",
            origin: "https://library.test",
          },
        });
        expect(verifyCsrfOrigin(req)).toBeNull();
      }

      // Same-origin /api/auth/* POST must also pass through middleware
      const authReq = new NextRequest("https://library.test/api/auth/login", {
        method: "POST",
        headers: {
          host: "library.test",
          origin: "https://library.test",
        },
      });
      const authRes = await middleware(authReq);
      expect(authRes.status).not.toBe(403);
    });

    it("falls back to Referer when Origin is absent", () => {
      const req = new NextRequest("https://library.test/api/admin/data", {
        method: "POST",
        headers: {
          host: "library.test",
          referer: "https://library.test/admin/books?page=2",
        },
      });
      expect(verifyCsrfOrigin(req)).toBeNull();
    });

    it("returns 403 JSON for cross-origin, Origin: null, mismatched Origin+valid Referer, or missing headers", async () => {
      const cases = [
        new NextRequest("https://library.test/api/user/settings", {
          method: "POST",
          headers: { host: "library.test", origin: "https://evil.test" },
        }),
        new NextRequest("https://library.test/api/auth/login", {
          method: "POST",
          headers: { host: "library.test", origin: "null" },
        }),
        new NextRequest("https://library.test/api/user/favorites", {
          method: "DELETE",
          headers: {
            host: "library.test",
            origin: "https://evil.test",
            referer: "https://library.test/user/home",
          },
        }),
        new NextRequest("https://library.test/api/backup", {
          method: "PUT",
          headers: {
            host: "library.test",
            referer: "https://evil.test/csrf.html",
          },
        }),
        new NextRequest("https://library.test/api/user/renew", {
          method: "PATCH",
          headers: { host: "library.test" },
        }),
      ];

      for (const req of cases) {
        const res = await middleware(req);
        expect(res.status).toBe(403);
        const body = await res.json();
        expect(body.ok).toBe(false);
      }
    });

    it("exempts Authorization: Bearer requests, cron routes, and GET requests", async () => {
      const bearerReq = new NextRequest("https://library.test/api/backup", {
        method: "POST",
        headers: {
          host: "library.test",
          authorization: "Bearer cron-secret-token",
        },
      });
      expect(verifyCsrfOrigin(bearerReq)).toBeNull();

      const cronReq = new NextRequest(
        "https://library.test/api/cron/event-reminders",
        {
          method: "POST",
          headers: { host: "library.test" },
        }
      );
      expect(verifyCsrfOrigin(cronReq)).toBeNull();

      const getReq = new NextRequest("https://library.test/api/user/settings", {
        method: "GET",
        headers: { host: "library.test" },
      });
      expect(verifyCsrfOrigin(getReq)).toBeNull();
    });
  });

  describe("Test 38: createSupabaseServerClient fails closed when useSecret=true and secret key is missing", () => {
    it("throws explicit error instead of falling back to publishable key", () => {
      process.env.SUPABASE_URL = "https://example.supabase.co";
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_dummy";
      delete process.env.SUPABASE_SECRET_KEY;
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;

      expect(() => createSupabaseServerClient(true)).toThrow(
        /SUPABASE_SECRET_KEY/i
      );

      process.env.SUPABASE_SECRET_KEY = "REPLACE_ME";
      expect(() => createSupabaseServerClient(true)).toThrow(
        /SUPABASE_SECRET_KEY/i
      );
    });

    it("allows useSecret=false with publishable key", () => {
      process.env.SUPABASE_URL = "https://example.supabase.co";
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_dummy";
      delete process.env.SUPABASE_SECRET_KEY;
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;

      expect(() => createSupabaseServerClient(false)).not.toThrow();
    });
  });

  describe("Test 77: getClientIp trusts x-real-ip, then rightmost XFF, then 'unknown'", () => {
    it("prefers x-real-ip over x-forwarded-for", () => {
      const req = new Request("https://library.test/api/auth/login", {
        headers: {
          "x-forwarded-for": "203.0.113.9, 198.51.100.1",
          "x-real-ip": "192.0.2.50",
        },
      });
      expect(getClientIp(req)).toBe("192.0.2.50");
    });

    it("uses rightmost non-empty x-forwarded-for entry and never leftmost", () => {
      const req = new Request("https://library.test/api/auth/login", {
        headers: {
          "x-forwarded-for": "1.2.3.4, 5.6.7.8, 198.51.100.77 , ",
        },
      });
      expect(getClientIp(req)).toBe("198.51.100.77");
    });

    it("returns 'unknown' when no proxy IP headers are present", () => {
      const req = new Request("https://library.test/api/auth/login");
      expect(getClientIp(req)).toBe("unknown");
    });
  });

  describe("Test 80: Constant-time CRON_SECRET verification", () => {
    it("accepts exact Bearer CRON_SECRET and rejects mismatches including length mismatch", () => {
      process.env.CRON_SECRET = "super-secret-cron-value";

      const validReq = new Request("https://library.test/api/cron/event-reminders", {
        headers: { authorization: "Bearer super-secret-cron-value" },
      });
      expect(isAuthorizedCronRequest(validReq)).toBe(true);

      const wrongSameLen = new Request("https://library.test/api/cron/event-reminders", {
        headers: { authorization: "Bearer super-secret-cron-valuX" },
      });
      expect(isAuthorizedCronRequest(wrongSameLen)).toBe(false);

      const shorter = new Request("https://library.test/api/cron/event-reminders", {
        headers: { authorization: "Bearer super-secret" },
      });
      expect(isAuthorizedCronRequest(shorter)).toBe(false);

      const longer = new Request("https://library.test/api/cron/event-reminders", {
        headers: { authorization: "Bearer super-secret-cron-value-extra" },
      });
      expect(isAuthorizedCronRequest(longer)).toBe(false);

      const missingHeader = new Request("https://library.test/api/cron/event-reminders");
      expect(isAuthorizedCronRequest(missingHeader)).toBe(false);
    });

    it("returns false when CRON_SECRET is unset", () => {
      delete process.env.CRON_SECRET;
      const req = new Request("https://library.test/api/backup", {
        headers: { authorization: "Bearer anything" },
      });
      expect(isAuthorizedCronRequest(req)).toBe(false);
    });
  });

  describe("Test 59: Cache-Control private no-store headers on authenticated routes", () => {
    it("sets private, no-store, no-cache, must-revalidate and Pragma: no-cache on all auth/private routes and keeps /api/public/* cacheable", async () => {
      const rules = await nextConfig.headers!();
      const expectedPrivateRoutes = [
        "/api/auth/:path*",
        "/api/user/:path*",
        "/api/admin/:path*",
        "/api/staff/:path*",
        "/api/dashboard/:path*",
        "/api/backup",
        "/api/error-logs",
        "/api/storage/:path*",
        "/logout",
      ];

      for (const route of expectedPrivateRoutes) {
        const rule = rules.find((r) => r.source === route);
        expect(rule, `missing headers rule for ${route}`).toBeDefined();
        const cc = rule!.headers.find((h) => h.key === "Cache-Control");
        const pragma = rule!.headers.find((h) => h.key === "Pragma");
        expect(cc?.value).toBe("private, no-store, no-cache, must-revalidate");
        expect(pragma?.value).toBe("no-cache");
      }

      const publicRule = rules.find((r) => r.source === "/api/public/:path*");
      expect(publicRule).toBeDefined();
      const publicCc = publicRule!.headers.find((h) => h.key === "Cache-Control");
      expect(publicCc?.value).toContain("public");
      expect(publicCc?.value).toContain("s-maxage=");
    });
  });

  describe("Test 64: Unique EN keys in staff-i18n PHRASES", () => {
    it("contains zero duplicate EN keys and preserves non-empty fil/hil translations", () => {
      const seen = new Set<string>();
      const duplicates: string[] = [];

      for (const [en, fil, hil] of PHRASES) {
        if (seen.has(en)) duplicates.push(en);
        seen.add(en);
        expect(fil.trim().length).toBeGreaterThan(0);
        expect(hil.trim().length).toBeGreaterThan(0);
      }

      expect(duplicates).toEqual([]);
    });
  });
});
