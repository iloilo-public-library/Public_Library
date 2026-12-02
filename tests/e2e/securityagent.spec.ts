import fs from "node:fs";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import {
  assertDevEnv,
  cleanupByPrefix,
  getBaselineCounts,
  getSupabaseAdmin,
  seedPatron,
} from "./fixtures/helpers";
import {
  createSessionToken,
  signSession,
  verifySession,
  signPendingMfaToken,
  verifyPendingMfaToken,
} from "../../src/lib/auth/session";
import { verifyRepositoryActor } from "../../src/lib/auth/rbac";
import {
  clearRateLimitMemory,
  enforceRateLimit,
} from "../../src/lib/auth/rate-limit";
import { loginSchema, signupSchema } from "../../src/validators/auth";
import { updateUserProfileSchema } from "../../src/validators/user";
import { detectImageSignature } from "../../src/lib/storage/index";

function getAnonClient() {
  assertDevEnv();
  const url =
    process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const anonKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    "";
  if (!url || !anonKey) {
    throw new Error("Missing Supabase URL or anon/publishable key in .env.local");
  }
  return createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

test.describe("securityagent defensive QA verification", () => {
  test("Tests 13-17: Session HMAC integrity, tamper rejection, and token revocation (DB + crypto)", async () => {
    const prefix = "securityagent-13-";
    await cleanupByPrefix(prefix);
    const baselineBefore = await getBaselineCounts();

    try {
      const { user } = await seedPatron(prefix, { role: "user" });
      const supabase = getSupabaseAdmin();
      const sessionToken = createSessionToken();

      // Valid signed session verifies cleanly
      const signed = signSession({
        userId: user.id,
        role: "user",
        email: user.email_display,
        sessionToken,
      });
      const verified = verifySession(signed);
      expect(verified).not.toBeNull();
      expect(verified?.userId).toBe(user.id);
      expect(verified?.role).toBe("user");

      // Tampered payload or signature must be rejected
      const [dataPart, sigPart] = signed.split(".");
      const tamperedData = Buffer.from(
        JSON.stringify({
          userId: user.id,
          role: "admin",
          email: user.email_display,
          sessionToken,
          exp: Math.floor(Date.now() / 1000) + 3600,
        })
      ).toString("base64url");
      expect(verifySession(`${tamperedData}.${sigPart}`)).toBeNull();
      expect(verifySession(`${dataPart}.invalidsig`)).toBeNull();

      // Pending MFA token cannot be used as a full session token
      const mfaToken = signPendingMfaToken({
        uid: user.id,
        step: "otp",
        methods: ["otp"],
      });
      expect(verifySession(mfaToken)).toBeNull();
      expect(verifyPendingMfaToken(mfaToken)?.uid).toBe(user.id);

      // Active login_sessions row passes verifyRepositoryActor; revoked row is rejected
      const nowIso = new Date().toISOString();
      const { error: insertErr } = await supabase.from("login_sessions").insert({
        user_id: user.id,
        session_token: sessionToken,
        login_at: nowIso,
        last_active_at: nowIso,
      });
      expect(insertErr).toBeNull();

      const actor = await verifyRepositoryActor(
        supabase,
        user.id,
        ["user"],
        sessionToken
      );
      expect(actor.id).toBe(user.id);
      expect(actor.role).toBe("user");

      // Revoke session via logout_at
      await supabase
        .from("login_sessions")
        .update({ logout_at: new Date().toISOString() })
        .eq("session_token", sessionToken);

      await expect(
        verifyRepositoryActor(supabase, user.id, ["user"], sessionToken)
      ).rejects.toThrow(/terminated or expired/i);

      // Clean up login_sessions row for this test user
      await supabase
        .from("login_sessions")
        .delete()
        .eq("session_token", sessionToken);
    } finally {
      await cleanupByPrefix(prefix);
      const baselineAfter = await getBaselineCounts();
      expect(baselineAfter).toEqual(baselineBefore);
    }
  });

  test("Tests 22, 24-27: RBAC role enforcement & mass-assignment rejection via Zod strict schemas", async () => {
    const prefix = "securityagent-24-";
    await cleanupByPrefix(prefix);
    const baselineBefore = await getBaselineCounts();

    try {
      const { user } = await seedPatron(prefix, { role: "user" });
      const supabase = getSupabaseAdmin();

      // Patron cannot pass verifyRepositoryActor for admin/librarian roles
      await expect(
        verifyRepositoryActor(supabase, user.id, ["admin"])
      ).rejects.toThrow(/Forbidden/i);
      await expect(
        verifyRepositoryActor(supabase, user.id, ["admin", "librarian"])
      ).rejects.toThrow(/Forbidden/i);

      // Mass assignment: extra privileged fields rejected by .strict() schemas
      const profileMassAssign = updateUserProfileSchema.safeParse({
        action: "update_profile",
        firstname: "Valid",
        lastname: "Patron",
        role: "admin",
        is_approved: true,
      });
      expect(profileMassAssign.success).toBe(false);

      const signupMassAssign = signupSchema.safeParse({
        firstname: "Valid",
        lastname: "Patron",
        email: "securityagent-24-test@example.test",
        password: "StrongPassword123!",
        confirm_password: "StrongPassword123!",
        gender: "Male",
        age: 25,
        phone: "09171234567",
        is_approved: true,
        is_active: true,
      });
      expect(signupMassAssign.success).toBe(false);

      const loginMassAssign = loginSchema.safeParse({
        email: "securityagent-24-test@example.test",
        password: "StrongPassword123!",
        captcha_token: "1234567890abcdef",
        role: "admin",
      });
      expect(loginMassAssign.success).toBe(false);
    } finally {
      await cleanupByPrefix(prefix);
      const baselineAfter = await getBaselineCounts();
      expect(baselineAfter).toEqual(baselineBefore);
    }
  });

  test("Tests 51-56, 58-60: RLS anon isolation on private tables & public catalog read-only", async () => {
    const anon = getAnonClient();

    // Private tables must return 0 rows (or error) for anon key due to RLS
    const privateTables = [
      "users",
      "login_sessions",
      "library_cards",
      "backup_logs",
      "system_settings",
      "error_logs",
      "auth_rate_limits",
    ];
    for (const table of privateTables) {
      const { data } = await anon.from(table).select("*").limit(5);
      expect(data ?? []).toHaveLength(0);
    }

    // Public catalog tables remain readable
    const { data: books, error: booksErr } = await anon
      .from("books")
      .select("id")
      .limit(1);
    expect(booksErr).toBeNull();
    expect(Array.isArray(books)).toBe(true);
  });

  test("Tests 77-81, 86-87, 90: Rate limiting, file magic-byte validation, and static security header checks", async () => {
    clearRateLimitMemory();
    const rateKey = `securityagent-77-${Date.now()}`;

    // Rate limiter in-memory fallback uses a conservative 50% limit (maxAttempts: 4 -> effective limit 2)
    await enforceRateLimit({
      scope: "securityagent:qa",
      identifier: rateKey,
      maxAttempts: 4,
      windowSeconds: 60,
      blockSeconds: 60,
    });
    await enforceRateLimit({
      scope: "securityagent:qa",
      identifier: rateKey,
      maxAttempts: 4,
      windowSeconds: 60,
      blockSeconds: 60,
    });
    await expect(
      enforceRateLimit({
        scope: "securityagent:qa",
        identifier: rateKey,
        maxAttempts: 4,
        windowSeconds: 60,
        blockSeconds: 60,
      })
    ).rejects.toThrow(/Too many attempts/i);

    // Magic-byte validation rejects spoofed text/HTML payloads
    const fakeSvg = new TextEncoder().encode("<svg onload=alert(1)></svg>");
    expect(detectImageSignature(fakeSvg)).toBeNull();
    const validPng = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    expect(detectImageSignature(validPng)).toBe("png");

    // Static check on next.config.ts security headers
    const nextConfigText = fs.readFileSync(
      path.resolve(process.cwd(), "next.config.ts"),
      "utf8"
    );
    expect(nextConfigText).toContain("Strict-Transport-Security");
    expect(nextConfigText).toContain("X-Frame-Options");
    expect(nextConfigText).toContain("X-Content-Type-Options");
    expect(nextConfigText).toContain("Referrer-Policy");
    expect(nextConfigText).toContain("frame-ancestors 'none'");
  });
});
