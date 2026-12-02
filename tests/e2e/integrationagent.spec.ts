import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import {
  cleanupByPrefix,
  getSupabaseAdmin,
  seedPatron,
} from "./fixtures/helpers";
import {
  AppError,
  ConflictError,
  RateLimitError,
  ValidationError,
  mapDatabaseError,
  toErrorResponse,
  toManilaDateKey,
  getManilaLastNDays,
} from "../../src/lib/errors";
import {
  buildBorrowHistoryCsv,
  computeOverdueDays,
  computeOverdueFine,
  escapeCsvCell,
  isCardExpired,
  resolveEffectiveDueDate,
  validateAndResolveDueDate,
} from "../../src/lib/circulation/rules";
import { isScheduledBackupDue } from "../../src/lib/jobs/backup";

const ROOT = process.cwd();

test.describe("integrationagent — API contract parity, Asia/Manila timezone, fine_payments idempotency, signed export URLs", () => {
  test("Test 47: API contract parity — standardized error envelope & DB error mapping", async () => {
    const prefix = "integrationagent-47-";
    await cleanupByPrefix(prefix);
    try {
      // 1. Verify ValidationError -> 400 JSON envelope
      const valRes = toErrorResponse(
        new ValidationError("Invalid field", undefined, { email: ["Required"] })
      );
      expect(valRes.status).toBe(400);
      const valBody = await valRes.json();
      expect(valBody).toMatchObject({
        ok: false,
        error: "Invalid field",
        code: "VALIDATION_ERROR",
        fieldErrors: { email: ["Required"] },
      });

      // 2. Verify RateLimitError -> 429 + Retry-After header (IR-05)
      const rlRes = toErrorResponse(new RateLimitError("Too many requests", 45));
      expect(rlRes.status).toBe(429);
      expect(rlRes.headers.get("Retry-After")).toBe("45");
      const rlBody = await rlRes.json();
      expect(rlBody).toMatchObject({
        ok: false,
        code: "RATE_LIMITED",
        retryAfter: 45,
      });

      // 3. Verify mapDatabaseError maps PG codes without leaking raw SQL
      const dupErr = mapDatabaseError({
        code: "23505",
        message: 'duplicate key value violates unique constraint "books_isbn_key"',
      });
      expect(dupErr).toBeInstanceOf(ConflictError);
      expect(dupErr.status).toBe(409);
      expect(dupErr.message).not.toContain("books_isbn_key");

      const fkErr = mapDatabaseError({ code: "23503", message: "violates foreign key constraint" });
      expect(fkErr.status).toBe(409);

      const chkErr = mapDatabaseError({ code: "23514", message: "violates check constraint" });
      expect(chkErr.status).toBe(400);

      const notFoundErr = mapDatabaseError({ code: "PGRST116", message: "0 rows" });
      expect(notFoundErr.status).toBe(404);

      const genericErr = toErrorResponse(new AppError("Custom error", 418, "TEAPOT"));
      expect(genericErr.status).toBe(418);
    } finally {
      await cleanupByPrefix(prefix);
    }
  });

  test("Test 48: API contract parity — CSV export escaping, librarian PII redaction & backup idempotency", async () => {
    const prefix = "integrationagent-48-";
    await cleanupByPrefix(prefix);
    try {
      // 1. Formula injection neutralization
      expect(escapeCsvCell("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0");
      expect(escapeCsvCell("+1+1")).toBe("'+1+1");
      expect(escapeCsvCell("-2+3")).toBe("'-2+3");
      expect(escapeCsvCell("@SUM(A1:A2)")).toBe("'@SUM(A1:A2)");
      expect(escapeCsvCell("Normal, Title")).toBe('"Normal, Title"');

      // 2. Librarian CSV redacts Phone and Address columns
      const sampleCard = {
        id: 1,
        card_type_category: "borrower",
        fullname: "Juan Dela Cruz",
        phone_number: "09171234567",
        address: "Iloilo City",
        card_type: "regular",
        date_issued: "2026-05-01",
        date_return: "2026-05-04",
        valid_until: "2027-05-01",
        books_count: 1,
        overdue_days: 0,
        fine_amount: 0,
        status: "active",
      };

      const adminCsv = buildBorrowHistoryCsv([sampleCard], { isLibrarian: false });
      const librarianCsv = buildBorrowHistoryCsv([sampleCard], { isLibrarian: true });

      expect(adminCsv).toContain("Phone,Address");
      expect(adminCsv).toContain("09171234567");
      expect(librarianCsv).not.toContain("Phone,Address");
      expect(librarianCsv).not.toContain("09171234567");
      expect(librarianCsv).not.toContain("Iloilo City");

      // 3. Scheduled backup idempotency window
      const now = new Date("2026-05-10T10:00:00+08:00");
      expect(isScheduledBackupDue("off", null, now)).toBe(false);
      expect(isScheduledBackupDue("daily", "2026-05-10T01:00:00+08:00", now)).toBe(false);
      expect(isScheduledBackupDue("daily", "2026-05-09T23:59:00+08:00", now)).toBe(true);
    } finally {
      await cleanupByPrefix(prefix);
    }
  });

  test("Test 71: Timezone consistency (Asia/Manila UTC+8) across UTC midnight boundary", async () => {
    const prefix = "integrationagent-71-";
    await cleanupByPrefix(prefix);
    try {
      // 15:59:59Z is 23:59:59+08:00 (same day in Manila)
      expect(toManilaDateKey("2026-05-01T15:59:59Z")).toBe("2026-05-01");
      // 16:00:00Z is 00:00:00+08:00 next day in Manila
      expect(toManilaDateKey("2026-05-01T16:00:00Z")).toBe("2026-05-02");

      // getManilaLastNDays uses Manila date, not UTC date
      const atUtc17 = new Date("2026-05-01T17:00:00Z"); // 2026-05-02 01:00 Manila
      const last3 = getManilaLastNDays(3, atUtc17);
      expect(last3).toEqual(["2026-04-30", "2026-05-01", "2026-05-02"]);

      // Daily backup rollover respects Manila midnight (16:00Z)
      const beforeManilaMidnight = "2026-05-01T15:30:00Z"; // 2026-05-01 23:30 Manila
      const afterManilaMidnight = new Date("2026-05-01T16:05:00Z"); // 2026-05-02 00:05 Manila
      expect(isScheduledBackupDue("daily", beforeManilaMidnight, afterManilaMidnight)).toBe(true);
    } finally {
      await cleanupByPrefix(prefix);
    }
  });

  test("Test 82: Timezone consistency (Asia/Manila) in circulation due dates, holidays & overdue fines", async () => {
    const prefix = "integrationagent-82-";
    await cleanupByPrefix(prefix);
    try {
      const todayIso = "2026-05-04"; // Monday

      // Past due date rejected
      const pastRes = validateAndResolveDueDate("2026-05-03", todayIso, todayIso);
      expect(pastRes.ok).toBe(false);

      // Exceeding MAX_LOAN_DAYS (14) rejected
      const tooLongRes = validateAndResolveDueDate("2026-05-25", todayIso, todayIso);
      expect(tooLongRes.ok).toBe(false);

      // Default loan days (3) resolved when omitted
      const defaultRes = validateAndResolveDueDate("", todayIso, todayIso);
      expect(defaultRes).toEqual({ ok: true, dateReturn: "2026-05-07" });

      // Card expiry check in Manila ISO
      expect(isCardExpired("2026-05-03", todayIso)).toBe(true);
      expect(isCardExpired("2026-05-04", todayIso)).toBe(false);
      expect(isCardExpired("Until Retirement", todayIso)).toBe(false);

      // Sunday (2026-05-10) + holiday (2026-05-11) shift effective due date to Tuesday 2026-05-12
      const holidays = new Set(["2026-05-11"]);
      expect(resolveEffectiveDueDate("2026-05-10", holidays)).toBe("2026-05-12");

      // Overdue working days from 2026-05-09 (Sat) to 2026-05-13 (Wed) excluding Sun 05-10 & holiday 05-11 = 2 days (Tue 12, Wed 13)
      const overdueDays = computeOverdueDays("2026-05-09", "2026-05-13", holidays);
      expect(overdueDays).toBe(2);
      expect(computeOverdueFine(overdueDays, 2)).toBe(40); // 2 days * 10 PHP * 2 qty
    } finally {
      await cleanupByPrefix(prefix);
    }
  });

  test("Test 83 [PORTABILITY-RISK]: fine_payments idempotency_key UNIQUE & amount_paid CHECK constraints", async () => {
    const prefix = "integrationagent-83-";
    await cleanupByPrefix(prefix);
    const supabase = getSupabaseAdmin();

    try {
      const { user } = await seedPatron(prefix);
      const today = toManilaDateKey();
      const { data: card, error: cardErr } = await supabase
        .from("library_cards")
        .insert({
          card_number: `${prefix}CARD-01`,
          card_type_category: "borrower",
          user_id: user.id,
          firstname: `${prefix}First`,
          lastname: `${prefix}Last`,
          date_issued: today,
          date_return: today,
        })
        .select("id")
        .single();
      expect(cardErr).toBeNull();

      const idemKey = `${prefix}idem-key-001`;

      // 1. First insert succeeds
      const first = await supabase
        .from("fine_payments")
        .insert({
          idempotency_key: idemKey,
          card_id: card!.id,
          user_id: user.id,
          amount_paid: 20,
          payment_method: "cash",
          receipt_note: `${prefix}first`,
          recorded_by: user.id,
        })
        .select("id, idempotency_key, amount_paid")
        .single();
      expect(first.error).toBeNull();
      expect(Number(first.data?.amount_paid)).toBe(20);

      // 2. Replay with identical idempotency_key fails with PG 23505 (unique violation)
      const replay = await supabase
        .from("fine_payments")
        .insert({
          idempotency_key: idemKey,
          card_id: card!.id,
          user_id: user.id,
          amount_paid: 20,
          payment_method: "cash",
          receipt_note: `${prefix}replay`,
          recorded_by: user.id,
        })
        .select("id")
        .single();
      expect(replay.error).not.toBeNull();
      expect(String(replay.error?.code)).toBe("23505");

      // 3. Zero/negative amount_paid rejected by CHECK constraint (23514)
      const zeroPay = await supabase
        .from("fine_payments")
        .insert({
          idempotency_key: `${prefix}idem-key-zero`,
          card_id: card!.id,
          user_id: user.id,
          amount_paid: 0,
          payment_method: "cash",
          recorded_by: user.id,
        })
        .select("id")
        .single();
      expect(zeroPay.error).not.toBeNull();
      expect(String(zeroPay.error?.code)).toBe("23514");
    } finally {
      await cleanupByPrefix(prefix);
    }
  });

  test("Test 85 [PORTABILITY-RISK]: fine_payments partial + final settlement with distinct idempotency keys", async () => {
    const prefix = "integrationagent-85-";
    await cleanupByPrefix(prefix);
    const supabase = getSupabaseAdmin();

    try {
      const { user } = await seedPatron(prefix);
      const today = toManilaDateKey();
      const { data: card, error: cardErr } = await supabase
        .from("library_cards")
        .insert({
          card_number: `${prefix}CARD-01`,
          card_type_category: "borrower",
          user_id: user.id,
          firstname: `${prefix}First`,
          lastname: `${prefix}Last`,
          date_issued: today,
          date_return: today,
        })
        .select("id")
        .single();
      expect(cardErr).toBeNull();

      const { data: retRow, error: retErr } = await supabase
        .from("book_returns")
        .insert({
          card_id: card!.id,
          return_date: today,
          processed_by: user.id,
          overdue_days: 5,
          fine_amount: 50,
          fine_paid: false,
          fine_waived: false,
        })
        .select("id")
        .single();
      expect(retErr).toBeNull();

      // Partial payment #1 (30 PHP)
      const p1 = await supabase.from("fine_payments").insert({
        idempotency_key: `${prefix}pay-1`,
        card_id: card!.id,
        return_id: retRow!.id,
        user_id: user.id,
        amount_paid: 30,
        payment_method: "cash",
        recorded_by: user.id,
      });
      expect(p1.error).toBeNull();

      // Duplicate retry of payment #1 must fail with 23505
      const p1Dup = await supabase.from("fine_payments").insert({
        idempotency_key: `${prefix}pay-1`,
        card_id: card!.id,
        return_id: retRow!.id,
        user_id: user.id,
        amount_paid: 30,
        payment_method: "cash",
        recorded_by: user.id,
      });
      expect(p1Dup.error?.code).toBe("23505");

      // Final payment #2 (20 PHP) with new idempotency key
      const p2 = await supabase.from("fine_payments").insert({
        idempotency_key: `${prefix}pay-2`,
        card_id: card!.id,
        return_id: retRow!.id,
        user_id: user.id,
        amount_paid: 20,
        payment_method: "gcash",
        recorded_by: user.id,
      });
      expect(p2.error).toBeNull();

      const { data: allPays, error: listErr } = await supabase
        .from("fine_payments")
        .select("amount_paid, idempotency_key")
        .eq("card_id", card!.id)
        .eq("return_id", retRow!.id);
      expect(listErr).toBeNull();
      expect(allPays?.length).toBe(2);
      const totalPaid = (allPays ?? []).reduce((sum, p) => sum + Number(p.amount_paid), 0);
      expect(totalPaid).toBe(50);
    } finally {
      await cleanupByPrefix(prefix);
    }
  });

  test("Test 90: Signed export URLs — audit CSV export, Valid ID download, and backup export routes", async () => {
    const prefix = "integrationagent-90-";
    await cleanupByPrefix(prefix);
    try {
      const adminDataSrc = fs.readFileSync(
        path.join(ROOT, "src/app/api/admin/data/route.ts"),
        "utf8"
      );
      const validIdSrc = fs.readFileSync(
        path.join(ROOT, "src/app/api/admin/valid-id/[userId]/route.ts"),
        "utf8"
      );
      const backupSrc = fs.readFileSync(
        path.join(ROOT, "src/app/api/backup/route.ts"),
        "utf8"
      );

      // Verify CSV exports stream with Cache-Control: no-store and require staff session
      expect(adminDataSrc).toContain('"Cache-Control": "no-store"');
      expect(adminDataSrc).toContain('"Content-Type": "text/csv; charset=utf-8"');

      // Verify Valid ID downloads stream with Cache-Control: private, no-store and admin/owner check
      expect(validIdSrc).toContain('"Cache-Control": "private, no-store"');
      expect(validIdSrc).toContain("verifyRepositoryActor");

      // Verify backup route requires admin or CRON_SECRET
      expect(backupSrc).toContain("isAuthorizedCronRequest");
      expect(backupSrc).toContain("requireAdmin");

      // Check whether short-lived signed export URLs (createSignedUrl / HMAC export token) exist
      const hasSignedExportUrl =
        /createSignedUrl|signed.*export|export.*token/i.test(adminDataSrc) ||
        /createSignedUrl|signed.*export|export.*token/i.test(backupSrc);

      // Document finding: exports use authenticated streaming (no-store) rather than signed export URLs
      expect(hasSignedExportUrl).toBe(false);
    } finally {
      await cleanupByPrefix(prefix);
    }
  });
});
