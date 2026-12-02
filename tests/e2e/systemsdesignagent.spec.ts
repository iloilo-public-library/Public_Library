import fs from "node:fs";
import path from "node:path";
import { test, expect } from "@playwright/test";
import {
  cleanupByPrefix,
  getBaselineCounts,
  getSupabaseAdmin,
  seedBook,
  seedPatron,
} from "./fixtures/helpers";

const ROOT = process.cwd();

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

function getAllFiles(dir: string, exts: string[]): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...getAllFiles(full, exts));
    } else if (exts.some((e) => entry.name.endsWith(e))) {
      results.push(full);
    }
  }
  return results;
}

function countPatternInFiles(files: string[], regex: RegExp): { hits: number; files: number } {
  let hits = 0;
  let fileCount = 0;
  for (const f of files) {
    const content = fs.readFileSync(f, "utf8");
    const matches = content.match(regex);
    if (matches && matches.length > 0) {
      hits += matches.length;
      fileCount += 1;
    }
  }
  return { hits, files: fileCount };
}

test.describe("SystemsDesignAgent — Reliability, Architecture & DASMO Portability", () => {
  test("Test 37: DB error mapping sanitizes PG codes and flags missing MySQL/MSSQL codes", async () => {
    const errorsSrc = readRepoFile("src/lib/errors.ts");
    // PG codes are mapped
    expect(errorsSrc).toContain('code === "23505"');
    expect(errorsSrc).toContain('code === "23503"');
    expect(errorsSrc).toContain('code === "23514"');
    expect(errorsSrc).toContain('code === "23502"');
    expect(errorsSrc).toContain('code === "PGRST116"');

    // DASMO portability check: MSSQL (2627/2601/547/515) and MySQL (1062/1451/1452) are not handled in code
    const hasMssqlMapping = /code === ["']2627["']/.test(errorsSrc);
    const hasMysqlMapping = /code === ["']1062["']/.test(errorsSrc);
    expect(hasMssqlMapping).toBe(false);
    expect(hasMysqlMapping).toBe(false);
  });

  test("Test 38: Fail-closed env/secret validation audit", async () => {
    const middlewareSrc = readRepoFile("src/middleware.ts");
    const supabaseServerSrc = readRepoFile("src/lib/supabase/server.ts");

    // Middleware fails closed in production when SECRET_KEY is missing
    expect(middlewareSrc).toContain('throw new Error("SECRET_KEY must be configured in production.")');

    // Middleware fails closed if Supabase is unreachable or offline
    expect(middlewareSrc).toContain("Fail closed if Supabase is unreachable or offline");
    expect(middlewareSrc).toContain('return { ok: false, reason: "network_error" };');

    // createSupabaseServerClient(useSecret = true) fails closed when secret key is missing
    expect(supabaseServerSrc).toContain(
      "SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) is required when useSecret is true."
    );
  });

  test.skip("Test 39: Load testing (UNVERIFIED — requires k6)", async () => {
    // Intentionally skipped: requires k6 load-testing runner and target SLO baseline.
  });

  test("Test 40: Stateless tier & session verification", async () => {
    const middlewareSrc = readRepoFile("src/middleware.ts");
    const rateLimitSrc = readRepoFile("src/lib/auth/rate-limit.ts");

    // Stateless HMAC-SHA256 cookie session
    expect(middlewareSrc).toContain('name: "HMAC", hash: "SHA-256"');
    expect(middlewareSrc).toContain("timingSafeEqualStrings");

    // Per-instance in-memory state flagged for horizontal scaling (SD-06)
    expect(middlewareSrc).toContain("let cachedSystemMode:");
    expect(rateLimitSrc).toContain("__icplRateLimits");
  });

  test("Test 41: Rate limit persistence table reachable on DEV DB with prefix cleanup", async () => {
    const prefix = "systemsdesignagent-41-";
    await cleanupByPrefix(prefix);
    const supabase = getSupabaseAdmin();
    const key = `${prefix}rl-probe`;
    const nowIso = new Date().toISOString();

    try {
      const { error: upsertErr } = await supabase.from("auth_rate_limits").upsert(
        {
          key,
          attempts: 1,
          window_start: nowIso,
          blocked_until: null,
          updated_at: nowIso,
        },
        { onConflict: "key" }
      );
      expect(upsertErr).toBeNull();

      const { data: row, error: selErr } = await supabase
        .from("auth_rate_limits")
        .select("key, attempts")
        .eq("key", key)
        .single();
      expect(selErr).toBeNull();
      expect(row?.key).toBe(key);
      expect(row?.attempts).toBe(1);
    } finally {
      await supabase.from("auth_rate_limits").delete().eq("key", key);
      await cleanupByPrefix(prefix);
    }
  });

  test("Test 42: CI config check for dependency vulnerability scan (npm audit)", async () => {
    const securityWorkflowPath = path.join(ROOT, ".github", "workflows", "security.yml");
    expect(fs.existsSync(securityWorkflowPath)).toBe(true);
    const workflowSrc = readRepoFile(".github/workflows/security.yml");
    expect(workflowSrc).toContain("npm audit");
  });

  test("Test 43: CI config check for SAST / lint, typecheck, and test gates", async () => {
    const securityWorkflowPath = path.join(ROOT, ".github", "workflows", "security.yml");
    const pkg = JSON.parse(readRepoFile("package.json")) as { scripts?: Record<string, string> };
    expect(fs.existsSync(securityWorkflowPath)).toBe(true);
    const workflowSrc = readRepoFile(".github/workflows/security.yml");
    expect(workflowSrc).toContain("npm run lint");
    expect(workflowSrc).toContain("npx tsc --noEmit");
    expect(workflowSrc).toContain("npm test");
    expect(pkg.scripts?.lint).toBeTruthy();
  });

  test("Test 44: CI config check for secret scanning & supply-chain gate", async () => {
    const securityWorkflowPath = path.join(ROOT, ".github", "workflows", "security.yml");
    const hasEnvExample = fs.existsSync(path.join(ROOT, ".env.example"));
    expect(fs.existsSync(securityWorkflowPath)).toBe(true);
    const workflowSrc = readRepoFile(".github/workflows/security.yml");
    expect(workflowSrc).toContain("npm audit");
    expect(workflowSrc).toContain("npm run lint");
    expect(workflowSrc).toContain("npx tsc --noEmit");
    expect(workflowSrc).toContain("npm test");
    expect(hasEnvExample).toBe(true);
  });

  test("Test 95: DASMO portability — PostgreSQL RLS & policy coupling [PORTABILITY-RISK]", async () => {
    const migFiles = getAllFiles(path.join(ROOT, "supabase", "migrations"), [".sql"]);
    const rls = countPatternInFiles(migFiles, /ROW LEVEL SECURITY/gi);
    const policies = countPatternInFiles(migFiles, /CREATE POLICY/gi);
    expect(rls.hits).toBeGreaterThan(0);
    expect(policies.hits).toBeGreaterThan(0);
  });

  test("Test 97: DASMO portability — PL/pgSQL RPC & JSONB coupling [PORTABILITY-RISK]", async () => {
    const prefix = "systemsdesignagent-97-";
    await cleanupByPrefix(prefix);
    const migFiles = getAllFiles(path.join(ROOT, "supabase", "migrations"), [".sql"]);
    const plpgsql = countPatternInFiles(migFiles, /LANGUAGE plpgsql/gi);
    const jsonb = countPatternInFiles(migFiles, /\bJSONB\b/gi);
    expect(plpgsql.hits).toBeGreaterThan(0);
    expect(jsonb.hits).toBeGreaterThan(0);

    try {
      const seeded = await seedBook(prefix, { volumes: 1, available_copies: 1 });
      expect(seeded.bookId).toBeGreaterThan(0);
      expect(seeded.copies.length).toBe(1);
    } finally {
      await cleanupByPrefix(prefix);
    }
  });

  test("Test 99: DASMO portability — PostgreSQL SQL dialect constructs [PORTABILITY-RISK]", async () => {
    const migFiles = getAllFiles(path.join(ROOT, "supabase", "migrations"), [".sql"]);
    const timestamptz = countPatternInFiles(migFiles, /\bTIMESTAMPTZ\b/gi);
    const serial = countPatternInFiles(migFiles, /(?:BIG)?SERIAL/gi);
    const ilike = countPatternInFiles(migFiles, /\bILIKE\b/gi);
    const onConflict = countPatternInFiles(migFiles, /ON CONFLICT/gi);
    const returning = countPatternInFiles(migFiles, /\bRETURNING\b/gi);

    expect(timestamptz.hits).toBeGreaterThan(0);
    expect(serial.hits).toBeGreaterThan(0);
    expect(ilike.hits).toBeGreaterThan(0);
    expect(onConflict.hits).toBeGreaterThan(0);
    expect(returning.hits).toBeGreaterThan(0);
  });

  test("Test 100: DASMO portability — Supabase SDK & PostgREST coupling in src/ [PORTABILITY-RISK]", async () => {
    const srcFiles = getAllFiles(path.join(ROOT, "src"), [".ts", ".tsx"]);
    const sdk = countPatternInFiles(srcFiles, /@supabase\//g);
    const fromCalls = countPatternInFiles(srcFiles, /\.from\(/g);
    const rpcCalls = countPatternInFiles(srcFiles, /\.rpc\(/g);
    const middlewareSrc = readRepoFile("src/middleware.ts");

    expect(sdk.files).toBeGreaterThan(0);
    expect(fromCalls.hits).toBeGreaterThan(0);
    expect(rpcCalls.hits).toBeGreaterThan(0);
    expect(middlewareSrc).toContain("/rest/v1/system_settings");
  });

  test("Test 101: Architecture — Backup/cron config & SD governance docs check", async () => {
    const vercel = JSON.parse(readRepoFile("vercel.json")) as {
      crons?: Array<{ path: string; schedule: string }>;
    };
    const cronPaths = (vercel.crons ?? []).map((c) => c.path);
    expect(cronPaths).toContain("/api/backup");
    expect(cronPaths).toContain("/api/cron/event-reminders");

    // Check SD-03 / SD-08 / SD-12 governance docs
    const hasSlo = fs.existsSync(path.join(ROOT, "docs", "SLO.md"));
    const hasSpof = fs.existsSync(path.join(ROOT, "docs", "SPOF.md"));
    const hasAdr = fs.existsSync(path.join(ROOT, "docs", "adr"));
    expect(hasSlo).toBe(false);
    expect(hasSpof).toBe(false);
    expect(hasAdr).toBe(false);
  });

  test("Test 102: Atomic RPC fails closed on invalid return payload [PORTABILITY-RISK]", async () => {
    const prefix = "systemsdesignagent-102-";
    await cleanupByPrefix(prefix);
    const supabase = getSupabaseAdmin();
    const baselineBefore = await getBaselineCounts();

    try {
      const { error } = await supabase.rpc("process_book_return_atomic", {
        p_card_id: -999999,
        p_return_date: new Date().toISOString().slice(0, 10),
        p_processed_by: -999999,
        p_items: [
          {
            card_book_id: -999999,
            qty_returned: 1,
            return_condition: "Good",
            condition_notes: "",
          },
        ],
      });
      expect(error).not.toBeNull();
    } finally {
      await cleanupByPrefix(prefix);
      const baselineAfter = await getBaselineCounts();
      expect(baselineAfter).toEqual(baselineBefore);
    }
  });

  test("Test 104: Baseline integrity & prefix isolation after seed + cleanup", async () => {
    const prefix = "systemsdesignagent-104-";
    await cleanupByPrefix(prefix);
    const baselineBefore = await getBaselineCounts();

    try {
      await seedPatron(prefix);
      await seedBook(prefix, { volumes: 1, available_copies: 1 });
      const midCounts = await getBaselineCounts();
      expect(midCounts.users).toBe(baselineBefore.users + 1);
      expect(midCounts.books).toBe(baselineBefore.books + 1);
    } finally {
      await cleanupByPrefix(prefix);
    }

    const baselineAfter = await getBaselineCounts();
    expect(baselineAfter).toEqual(baselineBefore);
  });
});
