import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import nextConfig, { buildCspHeader } from "../../next.config";
import {
  CIRCULATION_POLICY,
  CIRCULATION_RULES,
  computeOverdueFine,
  computeOverdueFineCentavos,
  getMaxOverdueFineCapPhp,
} from "@/lib/circulation/rules";
import { signupSchema } from "@/validators/auth";
import { registerUserAccountService } from "@/services/auth.service";
import { clearSystemModeCacheEdge, middleware } from "@/middleware";
import { clearRateLimitMemory, enforceRateLimit } from "@/lib/auth/rate-limit";
import { RateLimitError } from "@/lib/errors";
import { logger } from "@/lib/logger";

const { mockCreateSupabaseServerClient } = vi.hoisted(() => ({
  mockCreateSupabaseServerClient: vi.fn(),
}));

vi.mock("@/lib/supabase/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase/server")>();
  return {
    ...actual,
    createSupabaseServerClient: mockCreateSupabaseServerClient,
  };
});

function createSignupMockDb(options: { missingConsentColumn?: boolean } = {}) {
  const insertedUsers: Array<Record<string, unknown>> = [];
  const accountRequests: Array<Record<string, unknown>> = [];
  let nextId = 100;
  let missingConsentTriggered = false;

  const client = {
    from(table: string) {
      const state: {
        op: "select" | "insert" | "upsert" | "update";
        payload: Record<string, unknown> | null;
      } = {
        op: "select",
        payload: null,
      };

      const chain: Record<string, unknown> = {
        select: vi.fn(() => chain),
        insert: vi.fn((payload: Record<string, unknown>) => {
          state.op = "insert";
          state.payload = payload;
          return chain;
        }),
        upsert: vi.fn(() => Promise.resolve({ data: [], error: null })),
        update: vi.fn(() => chain),
        eq: vi.fn(() => chain),
        in: vi.fn(() => chain),
        not: vi.fn(() => chain),
        lt: vi.fn(() => Promise.resolve({ data: [], error: null })),
        limit: vi.fn(() => Promise.resolve({ data: [], error: null })),
        maybeSingle: vi.fn(() => Promise.resolve({ data: null, error: null })),
        single: vi.fn(async () => {
          if (table === "users" && state.op === "insert" && state.payload) {
            if (
              options.missingConsentColumn &&
              "consent_granted_at" in state.payload &&
              !missingConsentTriggered
            ) {
              missingConsentTriggered = true;
              return {
                data: null,
                error: {
                  code: "42703",
                  message: 'column "consent_granted_at" of relation "users" does not exist',
                },
              };
            }
            const row = { id: ++nextId, ...state.payload };
            insertedUsers.push(row);
            return { data: { id: row.id }, error: null };
          }
          return { data: null, error: null };
        }),
        then(
          onFulfilled: (val: { data: unknown; error: null }) => unknown,
          onRejected?: (reason: unknown) => unknown
        ) {
          if (table === "account_requests" && state.op === "insert" && state.payload) {
            accountRequests.push({ ...state.payload });
          }
          return Promise.resolve({ data: [], error: null }).then(onFulfilled, onRejected);
        },
      };
      return chain;
    },
  };

  return { client, insertedUsers, accountRequests };
}

describe("Wave 5 — Final Risk Remediation & Hardening", () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    clearRateLimitMemory();
    clearSystemModeCacheEdge();
    delete process.env.MAXIMUM_OVERDUE_FINE_CAP_PHP;
    delete process.env.RESEND_API_KEY;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
    clearRateLimitMemory();
    clearSystemModeCacheEdge();
    vi.restoreAllMocks();
  });

  describe("Test 62: Overdue Fine Cap (PHP 500 default + env override)", () => {
    it("caps computeOverdueFineCentavos and computeOverdueFine at PHP 500 by default", () => {
      expect(CIRCULATION_POLICY.MAXIMUM_OVERDUE_FINE_CAP_PHP).toBe(500);
      expect(CIRCULATION_RULES.MAXIMUM_OVERDUE_FINE_CAP_PHP).toBe(500);
      expect(getMaxOverdueFineCapPhp()).toBe(500);

      // Under cap remains exact
      expect(computeOverdueFineCentavos(10, 1)).toBe(10_000);
      expect(computeOverdueFine(10, 1)).toBe(100);

      // At and above cap clamps to 500 PHP (50,000 centavos)
      expect(computeOverdueFineCentavos(50, 1)).toBe(50_000);
      expect(computeOverdueFineCentavos(365, 1)).toBe(50_000);
      expect(computeOverdueFine(365, 1)).toBe(500);
      expect(computeOverdueFineCentavos(200, 3)).toBe(50_000);
      expect(computeOverdueFine(200, 3)).toBe(500);
    });

    it("supports positive finite MAXIMUM_OVERDUE_FINE_CAP_PHP env override and ignores invalid values", () => {
      process.env.MAXIMUM_OVERDUE_FINE_CAP_PHP = "250";
      expect(getMaxOverdueFineCapPhp()).toBe(250);
      expect(computeOverdueFineCentavos(365, 1)).toBe(25_000);
      expect(computeOverdueFine(365, 1)).toBe(250);
      expect(computeOverdueFine(10, 1)).toBe(100);

      for (const badVal of ["", "0", "-50", "NaN", "not-a-number"]) {
        process.env.MAXIMUM_OVERDUE_FINE_CAP_PHP = badVal;
        expect(getMaxOverdueFineCapPhp()).toBe(500);
      }
    });
  });

  describe("Test 32: RA 10173 Privacy Consent & consent_granted_at Persistence", () => {
    const basePatron = {
      firstname: "Maria",
      lastname: "Clara",
      age: 24,
      gender: "Female",
      phone: "09171234567",
      email: "maria.wave5@example.test",
      password: "StrongPassword@1",
      confirm_password: "StrongPassword@1",
    };

    it("rejects missing or false privacy_consent and accepts privacy_consent: true", () => {
      const missingRes = signupSchema.safeParse(basePatron);
      expect(missingRes.success).toBe(false);

      const falseRes = signupSchema.safeParse({
        ...basePatron,
        privacy_consent: false,
      });
      expect(falseRes.success).toBe(false);
      if (!falseRes.success) {
        expect(falseRes.error.issues.map((i) => i.message).join(" ")).toContain(
          "RA 10173"
        );
      }

      const validRes = signupSchema.safeParse({
        ...basePatron,
        privacy_consent: true,
      });
      expect(validRes.success).toBe(true);
    });

    it("persists consent_granted_at ISO timestamp on patron signup and falls back gracefully if column is missing", async () => {
      const { client, insertedUsers } = createSignupMockDb();
      const parsed = signupSchema.parse({ ...basePatron, privacy_consent: true });

      const result = await registerUserAccountService(
        client as never,
        parsed,
        null,
        "203.0.113.10",
        null
      );

      expect(result.ok).toBe(true);
      expect(insertedUsers).toHaveLength(1);
      expect(typeof insertedUsers[0].consent_granted_at).toBe("string");
      expect(Number.isNaN(Date.parse(String(insertedUsers[0].consent_granted_at)))).toBe(false);

      // Missing-column fallback (migration 020 not yet applied on DB)
      const fallbackDb = createSignupMockDb({ missingConsentColumn: true });
      const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => {});
      const fallbackRes = await registerUserAccountService(
        fallbackDb.client as never,
        parsed,
        null,
        "203.0.113.11",
        null
      );
      expect(fallbackRes.ok).toBe(true);
      expect(fallbackDb.insertedUsers).toHaveLength(1);
      expect("consent_granted_at" in fallbackDb.insertedUsers[0]).toBe(false);
      expect(warnSpy).toHaveBeenCalled();
    });

    it("POST /api/auth/signup accepts multipart FormData with privacy_consent='true' and rejects missing consent", async () => {
      process.env.SUPABASE_SECRET_KEY = "test-secret-key-for-wave5";
      const { client, insertedUsers } = createSignupMockDb();
      mockCreateSupabaseServerClient.mockReturnValue(client);
      const { POST } = await import("@/app/api/auth/signup/route");

      const makeForm = (includeConsent: boolean, consentVal = "true") => {
        const fd = new FormData();
        fd.append("firstname", "Juan");
        fd.append("lastname", "Dela Cruz");
        fd.append("age", "22");
        fd.append("gender", "Male");
        fd.append("phone", "09171234567");
        fd.append("email", "juan.wave5@example.test");
        fd.append("password", "StrongPassword@1");
        fd.append("confirm_password", "StrongPassword@1");
        if (includeConsent) fd.append("privacy_consent", consentVal);
        return fd;
      };

      const rejectedMissing = await POST(
        new Request("https://library.test/api/auth/signup", {
          method: "POST",
          body: makeForm(false),
        })
      );
      expect(rejectedMissing.status).toBe(400);

      const rejectedFalse = await POST(
        new Request("https://library.test/api/auth/signup", {
          method: "POST",
          body: makeForm(true, "false"),
        })
      );
      expect(rejectedFalse.status).toBe(400);

      const accepted = await POST(
        new Request("https://library.test/api/auth/signup", {
          method: "POST",
          body: makeForm(true, "true"),
        })
      );
      expect(accepted.status).toBe(200);
      expect(insertedUsers).toHaveLength(1);
      expect(typeof insertedUsers[0].consent_granted_at).toBe("string");
    });

    it("includes RA 10173 consent UI in SignupWizard.tsx and idempotent migration 020", () => {
      const wizardSrc = fs.readFileSync(
        path.resolve(process.cwd(), "src/components/auth/SignupWizard.tsx"),
        "utf8"
      );
      expect(wizardSrc).toContain("10173");
      expect(wizardSrc).toContain("privacy_consent");

      const migrationSrc = fs.readFileSync(
        path.resolve(
          process.cwd(),
          "supabase/migrations/020_add_consent_timestamp.sql"
        ),
        "utf8"
      );
      expect(migrationSrc).toContain(
        "ALTER TABLE public.users"
      );
      expect(migrationSrc).toContain(
        "ADD COLUMN IF NOT EXISTS consent_granted_at TIMESTAMPTZ"
      );
    });
  });

  describe("Test 54: Strict Production CSP (No unsafe-inline / unsafe-eval in script-src)", () => {
    it("omits 'unsafe-inline' and 'unsafe-eval' from script-src in production while retaining them in dev", async () => {
      const prodCsp = buildCspHeader(true);
      const prodScriptSrc = prodCsp
        .split(";")
        .map((d) => d.trim())
        .find((d) => d.startsWith("script-src"));

      expect(prodScriptSrc).toBeDefined();
      expect(prodScriptSrc).toContain("'self'");
      expect(prodScriptSrc).not.toContain("'unsafe-inline'");
      expect(prodScriptSrc).not.toContain("'unsafe-eval'");

      const devCsp = buildCspHeader(false);
      const devScriptSrc = devCsp
        .split(";")
        .map((d) => d.trim())
        .find((d) => d.startsWith("script-src"));
      expect(devScriptSrc).toContain("'unsafe-inline'");
      expect(devScriptSrc).toContain("'unsafe-eval'");

      // Verify nextConfig.headers() dynamically picks up production NODE_ENV
      (process.env as Record<string, string | undefined>).NODE_ENV = "production";
      const rules = await nextConfig.headers!();
      const globalRule = rules.find((r) => r.source === "/(.*)");
      const cspHeader = globalRule?.headers.find(
        (h) => h.key === "Content-Security-Policy"
      )?.value;
      const headerScriptSrc = cspHeader
        ?.split(";")
        .map((d) => d.trim())
        .find((d) => d.startsWith("script-src"));

      expect(headerScriptSrc).toBeDefined();
      expect(headerScriptSrc).not.toContain("'unsafe-inline'");
      expect(headerScriptSrc).not.toContain("'unsafe-eval'");
    });
  });

  describe("Fail-Closed Middleware & Conservative Rate-Limit Fallback", () => {
    it("middleware returns 503 HTML/JSON on non-exempt routes when Supabase config is missing or system_settings fetch fails", async () => {
      // 1. Missing env config -> 503 HTML for page, 503 JSON for /api/*
      delete process.env.SUPABASE_URL;
      delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      delete process.env.SUPABASE_SECRET_KEY;
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;

      const pageRes = await middleware(
        new NextRequest("https://library.test/dashboard", { method: "GET" })
      );
      expect(pageRes.status).toBe(503);
      expect(pageRes.headers.get("content-type")).toContain("text/html");

      const apiRes = await middleware(
        new NextRequest("https://library.test/api/user/settings", { method: "GET" })
      );
      expect(apiRes.status).toBe(503);
      const apiBody = (await apiRes.json()) as { ok: boolean };
      expect(apiBody.ok).toBe(false);

      // Exempt paths still pass through cleanly
      const loginRes = await middleware(
        new NextRequest("https://library.test/login", { method: "GET" })
      );
      expect(loginRes.status).not.toBe(503);

      // 2. Config present, but system_settings fetch throws -> 503 fail-closed
      process.env.SUPABASE_URL = "https://example.supabase.co";
      process.env.SUPABASE_SECRET_KEY = "sb_secret_wave5_test";
      globalThis.fetch = vi.fn().mockRejectedValue(new Error("network down"));

      const netFailRes = await middleware(
        new NextRequest("https://library.test/catalog", { method: "GET" })
      );
      expect(netFailRes.status).toBe(503);

      // 3. Config present, system_settings returns 500 -> 503 fail-closed
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response("internal error", { status: 500 })
      );
      const httpFailRes = await middleware(
        new NextRequest("https://library.test/catalog", { method: "GET" })
      );
      expect(httpFailRes.status).toBe(503);

      // 4. Config present and DB reachable -> proceeds normally (not 503)
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify([
            {
              maintenance_enabled: false,
              maintenance_message: "",
              bypass_role: "admin",
              lockdown_enabled: false,
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );
      const okRes = await middleware(
        new NextRequest("https://library.test/catalog", { method: "GET" })
      );
      expect(okRes.status).toBe(200);
    });

    it("coalesces concurrent system_settings fetches, serves bounded stale-on-timeout grace, and invalidates on admin mutation", async () => {
      process.env.SUPABASE_URL = "https://example.supabase.co";
      process.env.SUPABASE_SECRET_KEY = "sb_secret_wave5_test";
      clearSystemModeCacheEdge();

      // 1. Concurrent requests share one single in-flight Supabase fetch
      let resolveFetch!: (res: Response) => void;
      const fetchMock = vi.fn().mockImplementation(
        () =>
          new Promise<Response>((resolve) => {
            resolveFetch = resolve;
          })
      );
      globalThis.fetch = fetchMock;

      const burst = Promise.all(
        Array.from({ length: 5 }, (_, i) =>
          middleware(new NextRequest(`https://library.test/browse?i=${i}`, { method: "GET" }))
        )
      );
      await Promise.resolve();
      expect(fetchMock).toHaveBeenCalledTimes(1);

      resolveFetch(
        new Response(
          JSON.stringify([
            {
              maintenance_enabled: false,
              maintenance_message: "",
              bypass_role: "admin",
              lockdown_enabled: false,
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );

      const burstResponses = await burst;
      expect(burstResponses.every((r) => r.status === 200)).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // 2. Transient AbortError timeout within stale grace serves verified cached state instead of false 503
      vi.useFakeTimers();
      try {
        vi.advanceTimersByTime(11_000); // past 10s fresh TTL, within 30s stale grace
        const abortErr = Object.assign(new Error("aborted"), { name: "AbortError" });
        globalThis.fetch = vi.fn().mockRejectedValue(abortErr);

        const graceRes = await middleware(
          new NextRequest("https://library.test/browse", { method: "GET" })
        );
        expect(graceRes.status).toBe(200);

        // 3. Past 30s stale grace window, timeout MUST fail closed to 503
        vi.advanceTimersByTime(25_000);
        const expiredRes = await middleware(
          new NextRequest("https://library.test/browse", { method: "GET" })
        );
        expect(expiredRes.status).toBe(503);
      } finally {
        vi.useRealTimers();
      }

      // 4. PUT /api/admin/data invalidates the cached system_settings so updated state is read immediately
      clearSystemModeCacheEdge();
      const seqFetch = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify([{ maintenance_enabled: false, lockdown_enabled: false }]),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify([{ maintenance_enabled: true, maintenance_message: "Upgrading", lockdown_enabled: false }]),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      globalThis.fetch = seqFetch;

      const beforeRes = await middleware(
        new NextRequest("https://library.test/browse", { method: "GET" })
      );
      expect(beforeRes.status).toBe(200);
      expect(seqFetch).toHaveBeenCalledTimes(1);

      await middleware(
        new NextRequest("https://library.test/api/admin/data", {
          method: "PUT",
          headers: { origin: "https://library.test", host: "library.test" },
        })
      );
      expect(seqFetch).toHaveBeenCalledTimes(2);
    });

    it("enforceRateLimit logs warning and applies 50% conservative limit when DB client is missing or errors", async () => {
      const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => {});

      // Missing Supabase client: maxAttempts=6 -> conservative limit = 3
      for (let i = 0; i < 3; i++) {
        await enforceRateLimit({
          scope: "wave5:missing-db",
          identifier: "203.0.113.20",
          maxAttempts: 6,
          windowSeconds: 60,
          blockSeconds: 60,
        });
      }
      expect(warnSpy).toHaveBeenCalledTimes(3);

      await expect(
        enforceRateLimit({
          scope: "wave5:missing-db",
          identifier: "203.0.113.20",
          maxAttempts: 6,
          windowSeconds: 60,
          blockSeconds: 60,
        })
      ).rejects.toThrow(RateLimitError);

      warnSpy.mockClear();
      clearRateLimitMemory();

      // Failing Supabase client query: maxAttempts=4 -> conservative limit = 2
      const brokenSupabase = {
        from: vi.fn(() => ({
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: null,
            error: { message: "db timeout" },
          }),
        })),
      };

      await enforceRateLimit(
        {
          scope: "wave5:broken-db",
          identifier: "203.0.113.21",
          maxAttempts: 4,
          windowSeconds: 60,
          blockSeconds: 60,
        },
        brokenSupabase as never
      );
      await enforceRateLimit(
        {
          scope: "wave5:broken-db",
          identifier: "203.0.113.21",
          maxAttempts: 4,
          windowSeconds: 60,
          blockSeconds: 60,
        },
        brokenSupabase as never
      );

      expect(warnSpy).toHaveBeenCalledTimes(2);

      await expect(
        enforceRateLimit(
          {
            scope: "wave5:broken-db",
            identifier: "203.0.113.21",
            maxAttempts: 4,
            windowSeconds: 60,
            blockSeconds: 60,
          },
          brokenSupabase as never
        )
      ).rejects.toThrow(RateLimitError);
    });
  });
});
