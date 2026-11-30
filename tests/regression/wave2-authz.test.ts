import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import type { SessionPayload } from "@/lib/auth/session";
import { ForbiddenError, UnauthorizedError } from "@/lib/errors";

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

function createAuthzMockSupabase(options: {
  sessionRows?: Array<{ id: number; logout_at: string | null }>;
  userRow?: {
    id: number;
    role: string;
    is_active: boolean;
    is_approved: boolean;
    is_locked?: boolean;
    lock_until?: string | null;
  } | null;
} = {}) {
  const chainFor = (table: string): Record<string, unknown> => {
    if (table === "login_sessions") {
      const rows = options.sessionRows ?? [{ id: 1, logout_at: null }];
      const c: Record<string, unknown> = {
        select: vi.fn(() => c),
        update: vi.fn(() => c),
        eq: vi.fn(() => c),
        is: vi.fn(() => c),
        limit: vi.fn(() => Promise.resolve({ data: rows, error: null })),
      };
      return c;
    }
    if (table === "users") {
      const c: Record<string, unknown> = {
        select: vi.fn(() => c),
        update: vi.fn(() => c),
        eq: vi.fn(() => c),
        in: vi.fn(() => c),
        order: vi.fn(() => c),
        limit: vi.fn(() =>
          Promise.resolve({
            data: options.userRow ? [options.userRow] : [],
            error: null,
          })
        ),
        maybeSingle: vi.fn(() =>
          Promise.resolve({ data: options.userRow ?? null, error: null })
        ),
        single: vi.fn(() =>
          Promise.resolve({ data: options.userRow ?? null, error: null })
        ),
      };
      return c;
    }
    const c: Record<string, unknown> = {
      select: vi.fn(() => c),
      insert: vi.fn(() => c),
      update: vi.fn(() => c),
      delete: vi.fn(() => c),
      eq: vi.fn(() => c),
      in: vi.fn(() => c),
      is: vi.fn(() => c),
      order: vi.fn(() => c),
      limit: vi.fn(() => Promise.resolve({ data: [], error: null })),
      maybeSingle: vi.fn(() => Promise.resolve({ data: null, error: null })),
      single: vi.fn(() => Promise.resolve({ data: null, error: null })),
    };
    return c;
  };

  return {
    from: vi.fn((table: string) => chainFor(table)),
  };
}

function makeSession(role: "admin" | "librarian" | "user", userId = 100): SessionPayload {
  return {
    userId,
    role,
    email: `${role}@example.test`,
    sessionToken: `${role}-session-token-123456`,
    exp: Math.floor(Date.now() / 1000) + 3600,
  };
}

describe("Wave 2 App-Layer Authz (Tests 56 & 98)", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_dummy";
    process.env.SUPABASE_SECRET_KEY = "sb_secret_dummy_for_tests";
    process.env.SECRET_KEY = "test-secret-key-for-wave2-authz";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  describe("RBAC helper guards fail closed on anonymous, revoked, and downgraded roles", () => {
    it("requireStaff and requireAdmin reject anonymous, revoked, and downgraded member sessions", async () => {
      const { requireStaff, requireAdmin, requireRole } = await import("@/lib/auth/rbac");

      // Anonymous
      mockGetServerSession.mockResolvedValue(null);
      await expect(requireStaff()).rejects.toThrow(UnauthorizedError);
      await expect(requireAdmin()).rejects.toThrow(UnauthorizedError);
      await expect(requireRole(["user"])).rejects.toThrow(UnauthorizedError);

      // Revoked session
      mockGetServerSession.mockResolvedValue(makeSession("admin", 1));
      mockCreateSupabaseServerClient.mockReturnValue(
        createAuthzMockSupabase({
          sessionRows: [{ id: 1, logout_at: "2026-11-30T00:00:00.000Z" }],
        })
      );
      await expect(requireStaff()).rejects.toThrow(UnauthorizedError);
      await expect(requireAdmin()).rejects.toThrow(UnauthorizedError);

      // Downgraded member role
      mockGetServerSession.mockResolvedValue(makeSession("user", 50));
      mockCreateSupabaseServerClient.mockReturnValue(
        createAuthzMockSupabase({ sessionRows: [{ id: 2, logout_at: null }] })
      );
      await expect(requireStaff()).rejects.toThrow(ForbiddenError);
      await expect(requireAdmin()).rejects.toThrow(ForbiddenError);

      // Librarian rejected by requireAdmin
      mockGetServerSession.mockResolvedValue(makeSession("librarian", 20));
      await expect(requireAdmin()).rejects.toThrow(ForbiddenError);
      await expect(requireStaff()).resolves.toMatchObject({ role: "librarian" });
    });

    it("verifyRepositoryActor rejects downgraded member roles on staff/PII repositories", async () => {
      const { queryLibraryCards } = await import("@/repositories/library-cards");
      const { queryReturns } = await import("@/repositories/returns");
      const { queryAccountsByRole, queryAdminUsers } = await import("@/repositories/users");
      const { queryDashboardStats } = await import("@/repositories/dashboard.repository");

      const memberDb = createAuthzMockSupabase({
        sessionRows: [{ id: 5, logout_at: null }],
        userRow: {
          id: 50,
          role: "user",
          is_active: true,
          is_approved: true,
        },
      });
      const memberSession = makeSession("user", 50);

      await expect(
        queryLibraryCards(memberDb as never, {
          actorId: 50,
          sessionToken: memberSession.sessionToken,
        })
      ).rejects.toThrow(ForbiddenError);

      await expect(
        queryReturns(memberDb as never, {
          actorId: 50,
          sessionToken: memberSession.sessionToken,
        })
      ).rejects.toThrow(ForbiddenError);

      await expect(
        queryAccountsByRole(memberDb as never, "users", 50, memberSession.sessionToken)
      ).rejects.toThrow(ForbiddenError);

      await expect(
        queryAdminUsers(memberDb as never, memberSession, {
          q: "",
          role: "all",
          mode: "full",
          page: 1,
        })
      ).rejects.toThrow(ForbiddenError);

      await expect(
        queryDashboardStats(memberDb as never, 50, memberSession.sessionToken)
      ).rejects.toThrow(ForbiddenError);
    });
  });

  describe("Staff & Admin PII route handlers return 401/403 for anonymous, revoked, and downgraded sessions", () => {
    it("GET /api/admin/data rejects anonymous (401), revoked (401), and member (403) on PII resources", async () => {
      const { GET } = await import("@/app/api/admin/data/route");
      const piiResources = [
        "users",
        "library_cards",
        "returns",
        "account_requests",
        "admin_profile",
        "admins",
        "librarians",
        "error_logs",
        "backup_logs",
        "system_settings",
      ];

      // Anonymous
      mockGetServerSession.mockResolvedValue(null);
      for (const resource of piiResources) {
        const res = await GET(
          new Request(`https://library.test/api/admin/data?resource=${resource}`)
        );
        expect(res.status, `anon GET ${resource}`).toBe(401);
      }

      // Revoked staff session
      mockGetServerSession.mockResolvedValue(makeSession("admin", 1));
      mockCreateSupabaseServerClient.mockReturnValue(
        createAuthzMockSupabase({
          sessionRows: [{ id: 1, logout_at: "2026-11-30T00:00:00.000Z" }],
        })
      );
      for (const resource of piiResources) {
        const res = await GET(
          new Request(`https://library.test/api/admin/data?resource=${resource}`)
        );
        expect(res.status, `revoked GET ${resource}`).toBe(401);
      }

      // Downgraded member session
      mockGetServerSession.mockResolvedValue(makeSession("user", 50));
      mockCreateSupabaseServerClient.mockReturnValue(
        createAuthzMockSupabase({ sessionRows: [{ id: 2, logout_at: null }] })
      );
      for (const resource of piiResources) {
        const res = await GET(
          new Request(`https://library.test/api/admin/data?resource=${resource}`)
        );
        expect(res.status, `member GET ${resource}`).toBe(403);
      }

      // Librarian rejected from admin-only resources
      mockGetServerSession.mockResolvedValue(makeSession("librarian", 20));
      for (const resource of ["admins", "librarians", "error_logs", "backup_logs", "system_settings"]) {
        const res = await GET(
          new Request(`https://library.test/api/admin/data?resource=${resource}`)
        );
        expect(res.status, `librarian GET ${resource}`).toBe(403);
      }
    });

    it("POST/DELETE /api/admin/data rejects anonymous (401), member (403), and librarian on admin-only writes (403)", async () => {
      const { POST, DELETE } = await import("@/app/api/admin/data/route");

      // Anonymous
      mockGetServerSession.mockResolvedValue(null);
      const anonRes = await POST(
        new Request("https://library.test/api/admin/data", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            resource: "library_cards",
            action: "waive_fine",
            id: 1,
            payload: { reason: "waive" },
          }),
        })
      );
      expect(anonRes.status).toBe(401);

      // Member
      mockGetServerSession.mockResolvedValue(makeSession("user", 50));
      mockCreateSupabaseServerClient.mockReturnValue(
        createAuthzMockSupabase({ sessionRows: [{ id: 2, logout_at: null }] })
      );
      const memberRes = await POST(
        new Request("https://library.test/api/admin/data", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            resource: "library_cards",
            action: "create",
            id: null,
            payload: { firstname: "A", lastname: "B" },
          }),
        })
      );
      expect(memberRes.status).toBe(403);

      // Librarian on admin-only mutations
      mockGetServerSession.mockResolvedValue(makeSession("librarian", 20));
      const libWaive = await POST(
        new Request("https://library.test/api/admin/data", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            resource: "library_cards",
            action: "waive_fine",
            id: 1,
            payload: { reason: "Librarian attempt" },
          }),
        })
      );
      expect(libWaive.status).toBe(403);

      const libDelReturn = await DELETE(
        new Request("https://library.test/api/admin/data", {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            resource: "returns",
            action: "delete",
            id: 1,
            payload: {},
          }),
        })
      );
      expect(libDelReturn.status).toBe(403);
    });

    it("GET /api/admin/users, /api/dashboard/stats, /api/staff/appearance reject anonymous (401) and member (403)", async () => {
      const { GET: getAdminUsers } = await import("@/app/api/admin/users/route");
      const { GET: getStats } = await import("@/app/api/dashboard/stats/route");
      const { GET: getAppearance, PUT: putAppearance } = await import(
        "@/app/api/staff/appearance/route"
      );

      // Anonymous
      mockGetServerSession.mockResolvedValue(null);
      expect(
        (await getAdminUsers(new Request("https://library.test/api/admin/users"))).status
      ).toBe(401);
      expect((await getStats()).status).toBe(401);
      expect((await getAppearance()).status).toBe(401);
      expect(
        (
          await putAppearance(
            new Request("https://library.test/api/staff/appearance", {
              method: "PUT",
              body: JSON.stringify({ theme: "dark", language: "english" }),
            })
          )
        ).status
      ).toBe(401);

      // Member
      mockGetServerSession.mockResolvedValue(makeSession("user", 50));
      mockCreateSupabaseServerClient.mockReturnValue(
        createAuthzMockSupabase({ sessionRows: [{ id: 2, logout_at: null }] })
      );
      expect(
        (await getAdminUsers(new Request("https://library.test/api/admin/users"))).status
      ).toBe(403);
      expect((await getStats()).status).toBe(403);
      expect((await getAppearance()).status).toBe(403);
      expect(
        (
          await putAppearance(
            new Request("https://library.test/api/staff/appearance", {
              method: "PUT",
              body: JSON.stringify({ theme: "dark", language: "english" }),
            })
          )
        ).status
      ).toBe(403);
    });

    it("GET /api/admin/valid-id/[userId] enforces session and admin-or-owner IDOR guard", async () => {
      const { GET } = await import("@/app/api/admin/valid-id/[userId]/route");

      // Anonymous -> 401
      mockGetServerSession.mockResolvedValue(null);
      expect(
        (
          await GET(new Request("https://library.test/api/admin/valid-id/50"), {
            params: Promise.resolve({ userId: "50" }),
          })
        ).status
      ).toBe(401);

      // Member requesting another user's ID -> 403
      mockGetServerSession.mockResolvedValue(makeSession("user", 51));
      mockCreateSupabaseServerClient.mockReturnValue(
        createAuthzMockSupabase({ sessionRows: [{ id: 2, logout_at: null }] })
      );
      expect(
        (
          await GET(new Request("https://library.test/api/admin/valid-id/50"), {
            params: Promise.resolve({ userId: "50" }),
          })
        ).status
      ).toBe(403);

      // Librarian requesting a patron's Valid ID -> 403
      mockGetServerSession.mockResolvedValue(makeSession("librarian", 20));
      expect(
        (
          await GET(new Request("https://library.test/api/admin/valid-id/50"), {
            params: Promise.resolve({ userId: "50" }),
          })
        ).status
      ).toBe(403);
    });

    it("GET/POST/PUT /api/backup and POST /api/auth/signup (staff) reject anonymous (401), member (403), and librarian (403)", async () => {
      const { GET: getBackup, POST: postBackup, PUT: putBackup } = await import(
        "@/app/api/backup/route"
      );
      const { POST: postSignup } = await import("@/app/api/auth/signup/route");

      // Anonymous
      mockGetServerSession.mockResolvedValue(null);
      expect((await getBackup(new Request("https://library.test/api/backup"))).status).toBe(401);
      expect(
        (
          await postBackup(
            new Request("https://library.test/api/backup", {
              method: "POST",
              body: JSON.stringify({}),
            })
          )
        ).status
      ).toBe(401);
      expect(
        (
          await putBackup(
            new Request("https://library.test/api/backup", {
              method: "PUT",
              body: JSON.stringify({ backup_log_id: 1, confirm: "RESTORE" }),
            })
          )
        ).status
      ).toBe(401);
      expect(
        (
          await postSignup(
            new Request("https://library.test/api/auth/signup", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                firstname: "Staff",
                lastname: "User",
                email: "staff@example.test",
                password: "Password1!",
                confirm_password: "Password1!",
                role: "librarian",
                privacy_consent: true,
              }),
            })
          )
        ).status
      ).toBe(401);

      // Member & Librarian -> 403
      for (const role of ["user", "librarian"] as const) {
        mockGetServerSession.mockResolvedValue(makeSession(role, role === "user" ? 50 : 20));
        mockCreateSupabaseServerClient.mockReturnValue(
          createAuthzMockSupabase({ sessionRows: [{ id: 2, logout_at: null }] })
        );
        expect((await getBackup(new Request("https://library.test/api/backup"))).status).toBe(403);
        expect(
          (
            await postBackup(
              new Request("https://library.test/api/backup", {
                method: "POST",
                body: JSON.stringify({}),
              })
            )
          ).status
        ).toBe(403);
        expect(
          (
            await putBackup(
              new Request("https://library.test/api/backup", {
                method: "PUT",
                body: JSON.stringify({ backup_log_id: 1, confirm: "RESTORE" }),
              })
            )
          ).status
        ).toBe(403);
        expect(
          (
            await postSignup(
              new Request("https://library.test/api/auth/signup", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  firstname: "Staff",
                  lastname: "User",
                  email: "staff@example.test",
                  password: "Password1!",
                  confirm_password: "Password1!",
                  role: "librarian",
                  privacy_consent: true,
                }),
              })
            )
          ).status
        ).toBe(403);
      }
    });

    it("POST /api/storage/upload rejects anonymous (401) and member uploading staff folders (403)", async () => {
      const { POST } = await import("@/app/api/storage/upload/route");

      mockGetServerSession.mockResolvedValue(null);
      const anonForm = new FormData();
      anonForm.set("folder", "book-covers");
      expect(
        (
          await POST(
            new Request("https://library.test/api/storage/upload", {
              method: "POST",
              body: anonForm,
            })
          )
        ).status
      ).toBe(401);

      mockGetServerSession.mockResolvedValue(makeSession("user", 50));
      mockCreateSupabaseServerClient.mockReturnValue(
        createAuthzMockSupabase({ sessionRows: [{ id: 2, logout_at: null }] })
      );
      const memberForm = new FormData();
      memberForm.set("folder", "card-photos");
      expect(
        (
          await POST(
            new Request("https://library.test/api/storage/upload", {
              method: "POST",
              body: memberForm,
            })
          )
        ).status
      ).toBe(403);
    });

    it("POST /api/auth/qr confirm rejects anonymous (401) and revoked sessions (401)", async () => {
      const { POST } = await import("@/app/api/auth/qr/route");

      mockGetServerSession.mockResolvedValue(null);
      const anonRes = await POST(
        new NextRequest("https://library.test/api/auth/qr", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "confirm", token: "a".repeat(32) }),
        })
      );
      expect(anonRes.status).toBe(401);

      mockGetServerSession.mockResolvedValue(makeSession("user", 50));
      mockCreateSupabaseServerClient.mockReturnValue(
        createAuthzMockSupabase({
          sessionRows: [{ id: 2, logout_at: "2026-11-30T00:00:00.000Z" }],
        })
      );
      const revokedRes = await POST(
        new NextRequest("https://library.test/api/auth/qr", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "confirm", token: "a".repeat(32) }),
        })
      );
      expect(revokedRes.status).toBe(401);
    });
  });

  describe("Member PII route handlers (/api/user/*) fail closed on anonymous, revoked, and non-member roles", () => {
    it("all /api/user/* endpoints return 401 when anonymous or revoked, and 403 for staff roles", async () => {
      const borrowed = await import("@/app/api/user/borrowed-books/route");
      const favorites = await import("@/app/api/user/favorites/route");
      const notifications = await import("@/app/api/user/notifications/route");
      const renew = await import("@/app/api/user/renew/route");
      const returnHistory = await import("@/app/api/user/return-history/route");
      const searchHistory = await import("@/app/api/user/search-history/route");
      const settings = await import("@/app/api/user/settings/route");
      const validId = await import("@/app/api/user/valid-id/route");

      const calls: Array<{ name: string; run: () => Promise<Response> }> = [
        { name: "GET /api/user/borrowed-books", run: () => borrowed.GET() },
        { name: "GET /api/user/favorites", run: () => favorites.GET() },
        {
          name: "POST /api/user/favorites",
          run: () =>
            favorites.POST(
              new Request("https://library.test/api/user/favorites", {
                method: "POST",
                body: JSON.stringify({ book_id: 1 }),
              })
            ),
        },
        { name: "GET /api/user/notifications", run: () => notifications.GET() },
        {
          name: "PUT /api/user/notifications",
          run: () =>
            notifications.PUT(
              new Request("https://library.test/api/user/notifications", {
                method: "PUT",
                body: JSON.stringify({ action: "read_all" }),
              })
            ),
        },
        {
          name: "POST /api/user/renew",
          run: () =>
            renew.POST(
              new Request("https://library.test/api/user/renew", {
                method: "POST",
                body: JSON.stringify({ card_id: 1, reason: "Extend" }),
              })
            ),
        },
        { name: "GET /api/user/return-history", run: () => returnHistory.GET() },
        { name: "GET /api/user/search-history", run: () => searchHistory.GET() },
        {
          name: "POST /api/user/search-history",
          run: () =>
            searchHistory.POST(
              new Request("https://library.test/api/user/search-history", {
                method: "POST",
                body: JSON.stringify({ query: "rizal" }),
              })
            ),
        },
        { name: "DELETE /api/user/search-history", run: () => searchHistory.DELETE() },
        { name: "GET /api/user/settings", run: () => settings.GET() },
        {
          name: "PUT /api/user/settings",
          run: () =>
            settings.PUT(
              new Request("https://library.test/api/user/settings", {
                method: "PUT",
                body: JSON.stringify({ action: "clear_favorites" }),
              })
            ),
        },
        {
          name: "GET /api/user/valid-id",
          run: () => validId.GET(new Request("https://library.test/api/user/valid-id")),
        },
      ];

      // 1. Anonymous -> 401
      mockGetServerSession.mockResolvedValue(null);
      for (const c of calls) {
        const res = await c.run();
        expect(res.status, `anon ${c.name}`).toBe(401);
      }

      // 2. Revoked member session -> 401
      mockGetServerSession.mockResolvedValue(makeSession("user", 50));
      mockCreateSupabaseServerClient.mockReturnValue(
        createAuthzMockSupabase({
          sessionRows: [{ id: 1, logout_at: "2026-11-30T00:00:00.000Z" }],
        })
      );
      for (const c of calls) {
        const res = await c.run();
        expect(res.status, `revoked ${c.name}`).toBe(401);
      }

      // 3. Staff role (admin) accessing member-only routes -> 403
      mockGetServerSession.mockResolvedValue(makeSession("admin", 1));
      mockCreateSupabaseServerClient.mockReturnValue(
        createAuthzMockSupabase({ sessionRows: [{ id: 1, logout_at: null }] })
      );
      for (const c of calls) {
        const res = await c.run();
        expect(res.status, `admin ${c.name}`).toBe(403);
      }
    });
  });
});
