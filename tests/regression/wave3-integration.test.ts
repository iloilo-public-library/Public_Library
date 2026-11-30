import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  ACTIVE_LOAN_STATUSES,
  BOOK_COPY_CIRCULATION_STATUSES as POLICY_COPY_STATUSES,
  BOOK_COPY_CONDITIONS as POLICY_COPY_CONDITIONS,
  BOOK_COPY_RETIRE_CONDITIONS as POLICY_RETIRE_CONDITIONS,
  BOOK_RETURN_CONDITIONS as POLICY_RETURN_CONDITIONS,
  CIRCULATION_POLICY,
  LOAN_STATUSES as POLICY_LOAN_STATUSES,
  PAYMENT_METHODS as POLICY_PAYMENT_METHODS,
  REPLACEMENT_RESOLUTIONS as POLICY_REPLACEMENT_RESOLUTIONS,
  TERMINAL_LOAN_STATUSES,
  USER_ROLES as POLICY_USER_ROLES,
} from "@/lib/circulation/policy";
import {
  CIRCULATION_RULES,
  LOAN_STATUSES as RULES_LOAN_STATUSES,
  BOOK_COPY_CONDITIONS as RULES_COPY_CONDITIONS,
  BOOK_COPY_CIRCULATION_STATUSES as RULES_COPY_STATUSES,
  BOOK_RETURN_CONDITIONS as RULES_RETURN_CONDITIONS,
  PAYMENT_METHODS as RULES_PAYMENT_METHODS,
  USER_ROLES as RULES_USER_ROLES,
  addDaysToIsoDate,
  buildBorrowHistoryCsv,
  computeOverdueDays,
  computeOverdueFine,
  diffIsoDays,
  escapeCsvCell,
  isIsoDate,
  isLibraryClosedDay,
  resolveEffectiveDueDate,
  validateAndResolveDueDate,
} from "@/lib/circulation/rules";
import {
  BOOK_COPY_CIRCULATION_STATUSES as VALIDATOR_COPY_STATUSES,
  BOOK_COPY_CONDITIONS as VALIDATOR_COPY_CONDITIONS,
  BOOK_COPY_RETIRE_CONDITIONS as VALIDATOR_RETIRE_CONDITIONS,
  BOOK_RETURN_CONDITIONS as VALIDATOR_RETURN_CONDITIONS,
  LOAN_STATUSES as VALIDATOR_LOAN_STATUSES,
  PAYMENT_METHODS as VALIDATOR_PAYMENT_METHODS,
  REPLACEMENT_RESOLUTIONS as VALIDATOR_REPLACEMENT_RESOLUTIONS,
  USER_ROLES as VALIDATOR_USER_ROLES,
  accountCreateSchema,
  adminUsersQuerySchema,
  bookCopyRetirePayloadSchema,
  copyCirculationStatusSchema,
  copyConditionSchema,
  libraryCardRecordFinePaymentSchema,
  libraryCardResolveReplacementSchema,
  libraryCardReturnItemSchema,
  libraryHolidayCreateSchema,
  loanStatusSchema,
  paymentMethodSchema,
  returnConditionSchema,
} from "@/validators/admin";
import { signupSchema } from "@/validators/auth";
import { eventCreateSchema, eventQueryRangeSchema } from "@/validators/events";
import { ROLES } from "@/config/constants";
import {
  AppError,
  ConflictError,
  RateLimitError,
  ValidationError,
  getManilaLastNDays,
  mapDatabaseError,
  toErrorResponse,
  toManilaDateKey,
} from "@/lib/errors";
import { isScheduledBackupDue } from "@/lib/jobs/backup";
import {
  COVER_NAME_RE,
  EVENT_COVER_NAME_RE,
  EVENT_COVER_REF_RE,
  SAFE_FILENAME_RE,
  downloadDropboxAsset,
  isSafeDropboxPath,
  signExportPath,
  verifySignedExportPath,
} from "@/lib/storage";
import { isAuthorizedCronRequest } from "@/lib/auth/cron";
import { mutateLibraryCards } from "@/repositories/library-cards";
import { GET as cronEventRemindersGet } from "@/app/api/cron/event-reminders/route";

const ROOT = process.cwd();

describe("Wave 3 Integration — Contract Parity (Tests 47, 82)", () => {
  it("keeps loan status enums aligned across policy.ts, rules.ts, validators, and migration 017", () => {
    const expected = [
      "borrowed",
      "returned",
      "overdue",
      "lost",
      "replacement_pending",
      "replaced",
      "paid_equivalent",
      "waived",
    ];
    expect([...POLICY_LOAN_STATUSES]).toEqual(expected);
    expect([...RULES_LOAN_STATUSES]).toEqual(expected);
    expect([...VALIDATOR_LOAN_STATUSES]).toEqual(expected);
    expect([...ACTIVE_LOAN_STATUSES]).toEqual(["borrowed", "overdue"]);
    expect([...TERMINAL_LOAN_STATUSES]).toEqual([
      "returned",
      "replaced",
      "paid_equivalent",
      "waived",
    ]);

    for (const status of expected) {
      expect(loanStatusSchema.safeParse(status).success).toBe(true);
    }
    expect(loanStatusSchema.safeParse("cancelled").success).toBe(false);

    const mig017 = fs.readFileSync(
      path.join(ROOT, "supabase/migrations/017_replacement_status.sql"),
      "utf8"
    );
    for (const status of expected) {
      expect(mig017).toContain(`'${status}'`);
    }
  });

  it("keeps copy conditions, return conditions, and copy circulation statuses aligned", () => {
    const expectedConditions = [
      "Good",
      "Fair",
      "Damaged",
      "Destroyed",
      "Lost",
      "Under Repair",
    ];
    const expectedCircStatuses = ["Available", "Borrowed", "Reserved", "Unusable"];
    const expectedReturnConditions = ["Good", "Fair", "Damaged", "Destroyed", "Lost"];

    expect([...POLICY_COPY_CONDITIONS]).toEqual(expectedConditions);
    expect([...RULES_COPY_CONDITIONS]).toEqual(expectedConditions);
    expect([...VALIDATOR_COPY_CONDITIONS]).toEqual(expectedConditions);

    expect([...POLICY_COPY_STATUSES]).toEqual(expectedCircStatuses);
    expect([...RULES_COPY_STATUSES]).toEqual(expectedCircStatuses);
    expect([...VALIDATOR_COPY_STATUSES]).toEqual(expectedCircStatuses);

    expect([...POLICY_RETURN_CONDITIONS]).toEqual(expectedReturnConditions);
    expect([...RULES_RETURN_CONDITIONS]).toEqual(expectedReturnConditions);
    expect([...VALIDATOR_RETURN_CONDITIONS]).toEqual(expectedReturnConditions);

    expect([...POLICY_RETIRE_CONDITIONS]).toEqual([...VALIDATOR_RETIRE_CONDITIONS]);
    expect([...POLICY_REPLACEMENT_RESOLUTIONS]).toEqual([...VALIDATOR_REPLACEMENT_RESOLUTIONS]);
    expect([...POLICY_PAYMENT_METHODS]).toEqual([...RULES_PAYMENT_METHODS]);
    expect([...POLICY_PAYMENT_METHODS]).toEqual([...VALIDATOR_PAYMENT_METHODS]);

    for (const cond of expectedConditions) {
      expect(copyConditionSchema.safeParse(cond).success).toBe(true);
    }
    for (const st of expectedCircStatuses) {
      expect(copyCirculationStatusSchema.safeParse(st).success).toBe(true);
    }
    for (const rc of expectedReturnConditions) {
      expect(returnConditionSchema.safeParse(rc).success).toBe(true);
      expect(
        libraryCardReturnItemSchema.safeParse({ qty_returned: 1, return_condition: rc }).success
      ).toBe(true);
    }
    expect(
      libraryCardReturnItemSchema.safeParse({ qty_returned: 1, return_condition: "Under Repair" })
        .success
    ).toBe(false);
    expect(
      bookCopyRetirePayloadSchema.safeParse({ condition: "Good" }).success
    ).toBe(false);
    expect(paymentMethodSchema.safeParse("gcash").success).toBe(true);
    expect(paymentMethodSchema.safeParse("crypto").success).toBe(false);
  });

  it("keeps role enums aligned across policy.ts, rules.ts, constants.ts, and auth/admin validators", () => {
    expect([...POLICY_USER_ROLES]).toEqual([...ROLES]);
    expect([...RULES_USER_ROLES]).toEqual([...ROLES]);
    expect([...VALIDATOR_USER_ROLES]).toEqual([...ROLES]);

    for (const role of ROLES) {
      expect(
        accountCreateSchema.safeParse({
          firstname: "Maria",
          lastname: "Santos",
          email: "maria@example.com",
          password: "Password1!",
          role,
        }).success
      ).toBe(true);
      expect(
        signupSchema.safeParse({
          firstname: "Maria",
          lastname: "Santos",
          email: "maria@example.com",
          password: "Password1!",
          gender: "Female",
          age: 24,
          phone: "09171234567",
          role,
          privacy_consent: true,
        }).success
      ).toBe(true);
      expect(adminUsersQuerySchema.safeParse({ role }).success).toBe(true);
    }

    expect(
      accountCreateSchema.safeParse({
        firstname: "Maria",
        lastname: "Santos",
        email: "maria@example.com",
        password: "Password1!",
        role: "superadmin",
      }).success
    ).toBe(false);

    // Picker alias remains accepted on adminUsersQuerySchema
    expect(adminUsersQuerySchema.safeParse({ role: "member" }).success).toBe(true);
    expect(adminUsersQuerySchema.safeParse({ role: "all" }).success).toBe(true);
  });

  it("produces standardized error envelopes and safe DB error mappings (Test 47)", async () => {
    const valRes = toErrorResponse(
      new ValidationError("Invalid field", undefined, { email: ["Required"] })
    );
    expect(valRes.status).toBe(400);
    expect(await valRes.json()).toMatchObject({
      ok: false,
      error: "Invalid field",
      code: "VALIDATION_ERROR",
      fieldErrors: { email: ["Required"] },
    });

    const rlRes = toErrorResponse(new RateLimitError("Slow down", 45));
    expect(rlRes.status).toBe(429);
    expect(rlRes.headers.get("Retry-After")).toBe("45");
    expect(await rlRes.json()).toMatchObject({
      ok: false,
      code: "RATE_LIMITED",
      retryAfter: 45,
    });

    const dup = mapDatabaseError({
      code: "23505",
      message: 'duplicate key value violates unique constraint "books_isbn_key"',
    });
    expect(dup).toBeInstanceOf(ConflictError);
    expect(dup.status).toBe(409);
    expect(dup.message).not.toContain("books_isbn_key");

    expect(mapDatabaseError({ code: "23503" }).status).toBe(409);
    expect(mapDatabaseError({ code: "23514" }).status).toBe(400);
    expect(mapDatabaseError({ code: "23502" }).status).toBe(400);
    expect(mapDatabaseError({ code: "PGRST116" }).status).toBe(404);
    expect(toErrorResponse(new AppError("Teapot", 418, "TEAPOT")).status).toBe(418);
  });
});

describe("Wave 3 Integration — Asia/Manila Timezone & Calendar Edge Cases (Tests 48, 71, 82)", () => {
  it("validates calendar ISO dates strictly without silent Feb-29/31 rollover", () => {
    expect(isIsoDate("2024-02-29")).toBe(true);
    expect(isIsoDate("2028-02-29")).toBe(true);
    expect(isIsoDate("2025-02-29")).toBe(false);
    expect(isIsoDate("2024-02-30")).toBe(false);
    expect(isIsoDate("2024-04-31")).toBe(false);
    expect(isIsoDate("2024-13-01")).toBe(false);
    expect(isIsoDate("not-a-date")).toBe(false);

    // Validators reject nonexistent calendar dates like 2025-02-29
    expect(
      libraryHolidayCreateSchema.safeParse({
        holiday_date: "2025-02-29",
        name: "Invalid Leap Day",
      }).success
    ).toBe(false);
    expect(
      libraryHolidayCreateSchema.safeParse({
        holiday_date: "2024-02-29",
        name: "Valid Leap Day",
      }).success
    ).toBe(true);
    expect(
      eventCreateSchema.safeParse({
        title: "Leap Event",
        event_date: "2025-02-29",
      }).success
    ).toBe(false);
    expect(
      eventQueryRangeSchema.safeParse({
        from: "2024-02-28",
        to: "2024-02-29",
      }).success
    ).toBe(true);
  });

  it("handles addDaysToIsoDate and diffIsoDays across leap years, year boundaries, and bad inputs", () => {
    // Leap years 2024 & 2028
    expect(addDaysToIsoDate("2024-02-28", 1)).toBe("2024-02-29");
    expect(addDaysToIsoDate("2024-02-29", 1)).toBe("2024-03-01");
    expect(addDaysToIsoDate("2028-02-28", 2)).toBe("2028-03-01");
    expect(addDaysToIsoDate("2028-03-01", -1)).toBe("2028-02-29");

    // Non-leap 2025
    expect(addDaysToIsoDate("2025-02-28", 1)).toBe("2025-03-01");
    expect(addDaysToIsoDate("2025-03-01", -1)).toBe("2025-02-28");

    // Year boundaries
    expect(addDaysToIsoDate("2024-12-31", 1)).toBe("2025-01-01");
    expect(addDaysToIsoDate("2025-01-01", -1)).toBe("2024-12-31");

    // Non-throwing / safe handling of NaN, Infinity, invalid date
    expect(addDaysToIsoDate("2024-02-29", Number.NaN)).toBe("2024-02-29");
    expect(addDaysToIsoDate("2024-02-29", Number.POSITIVE_INFINITY)).toBe("2024-02-29");
    expect(addDaysToIsoDate("2025-02-29", 1)).toBe("2025-02-29");

    // diffIsoDays across leap years & year boundaries
    expect(diffIsoDays("2024-03-01", "2024-02-28")).toBe(2);
    expect(diffIsoDays("2025-03-01", "2025-02-28")).toBe(1);
    expect(diffIsoDays("2028-03-01", "2028-02-29")).toBe(1);
    expect(diffIsoDays("2025-01-02", "2024-12-30")).toBe(3);
    expect(diffIsoDays("2025-02-29", "2025-02-28")).toBe(0);
  });

  it("resolves effective due dates and overdue working days across leap years, year boundaries, Sundays, and holidays with zero DST drift", () => {
    // 2024-02-29 is Thursday (open); if holiday, shifts to Friday 2024-03-01
    expect(isLibraryClosedDay("2024-02-29")).toBe(false);
    expect(resolveEffectiveDueDate("2024-02-29", new Set(["2024-02-29"]))).toBe("2024-03-01");

    // 2028-02-29 is Tuesday; if Tue & Wed are holidays, shifts to Thu 2028-03-02
    expect(
      resolveEffectiveDueDate("2028-02-29", ["2028-02-29", "2028-03-01"])
    ).toBe("2028-03-02");

    // Year boundary: 2024-12-29 is Sunday; 2024-12-30 (Rizal Day), 2024-12-31, 2025-01-01 (New Year) -> 2025-01-02 (Thu)
    const yearEndHolidays = new Set(["2024-12-30", "2024-12-31", "2025-01-01"]);
    expect(resolveEffectiveDueDate("2024-12-29", yearEndHolidays)).toBe("2025-01-02");

    // Due 2024-12-28 (Sat), returned 2025-01-04 (Sat):
    // Closed: Dec 29 (Sun), Dec 30 (Hol), Dec 31 (Hol), Jan 1 (Hol) -> Late working days: Jan 2, Jan 3, Jan 4 = 3 days
    const lateDays = computeOverdueDays("2024-12-28", "2025-01-04", yearEndHolidays);
    expect(lateDays).toBe(3);
    expect(computeOverdueFine(lateDays, 1)).toBe(3 * CIRCULATION_RULES.DAILY_OVERDUE_FINE_PHP);

    // US DST transition weekend (2024-03-10 Sunday): Manila has zero DST drift
    // Due 2024-03-09 (Sat), reference 2024-03-12 (Tue) -> skips Sun 03-10 -> Mon 11, Tue 12 = 2 days
    expect(computeOverdueDays("2024-03-09", "2024-03-12")).toBe(2);

    // Due date validation enforces Asia/Manila bounds
    expect(validateAndResolveDueDate("2024-02-28", "2024-02-29", "2024-02-29").ok).toBe(false);
    expect(validateAndResolveDueDate("", "2024-02-28", "2024-02-28")).toEqual({
      ok: true,
      dateReturn: "2024-03-02",
    });
    expect(CIRCULATION_POLICY.DEFAULT_LOAN_DAYS).toBe(3);
  });

  it("maintains Manila UTC+8 day boundaries, CSV neutralization, and backup idempotency (Tests 48, 71)", () => {
    expect(toManilaDateKey("2024-02-29T15:59:59Z")).toBe("2024-02-29");
    expect(toManilaDateKey("2024-02-29T16:00:00Z")).toBe("2024-03-01");
    expect(getManilaLastNDays(3, new Date("2024-02-29T17:00:00Z"))).toEqual([
      "2024-02-28",
      "2024-02-29",
      "2024-03-01",
    ]);

    expect(
      isScheduledBackupDue("daily", "2024-02-29T15:30:00Z", new Date("2024-02-29T16:05:00Z"))
    ).toBe(true);
    expect(
      isScheduledBackupDue("daily", "2024-02-29T16:01:00Z", new Date("2024-02-29T23:59:00Z"))
    ).toBe(false);

    expect(escapeCsvCell("=CMD()")).toBe("'=CMD()");
    expect(escapeCsvCell("\t@SUM(A1)")).toBe("'\t@SUM(A1)");
    const libCsv = buildBorrowHistoryCsv(
      [
        {
          id: 10,
          card_type_category: "borrower",
          fullname: "Ana Reyes",
          phone_number: "09180001111",
          address: "Jaro, Iloilo City",
          card_type: "regular",
          date_issued: "2024-02-29",
          date_return: "2024-03-03",
          valid_until: "2025-02-28",
          books_count: 1,
        },
      ],
      { isLibrarian: true }
    );
    expect(libCsv).not.toContain("Phone,Address");
    expect(libCsv).not.toContain("09180001111");
    expect(libCsv).not.toContain("Jaro, Iloilo City");
  });
});

function createFinePaymentSupabaseMock(options: {
  existingPayment?: { id: number; card_id: number; amount_paid: number } | null;
  insertError?: { code: string; message: string } | null;
  replayAfterConflict?: { id: number; card_id: number; amount_paid: number } | null;
  priorPayments?: Array<{ id: number; amount_paid: number }>;
  returnFineAmount?: number;
}) {
  const insertedPayloads: Array<Record<string, unknown>> = [];
  const bookReturnsUpdated: Array<Record<string, unknown>> = [];

  const from = vi.fn((table: string) => {
    const chain = {
      select: vi.fn().mockReturnThis(),
      insert: vi.fn((payload: Record<string, unknown>) => {
        if (table === "fine_payments") insertedPayloads.push(payload);
        return {
          select: vi.fn(() => ({
            single: vi.fn().mockResolvedValue(
              options.insertError
                ? { data: null, error: options.insertError }
                : { data: { id: 901 }, error: null }
            ),
          })),
        };
      }),
      update: vi.fn((patch: Record<string, unknown>) => {
        if (table === "book_returns") bookReturnsUpdated.push(patch);
        return {
          eq: vi.fn().mockResolvedValue({ error: null }),
        };
      }),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn(async () => {
        if (table === "users") {
          return {
            data: { id: 1, role: "admin", is_active: true, is_approved: true },
            error: null,
          };
        }
        if (table === "book_returns") {
          return {
            data: {
              id: 50,
              card_id: 12,
              fine_amount: options.returnFineAmount ?? 50,
              fine_paid: false,
              fine_waived: false,
            },
            error: null,
          };
        }
        if (table === "library_cards") {
          return { data: { id: 12, user_id: 77 }, error: null };
        }
        if (table === "fine_payments") {
          if (options.existingPayment) {
            return { data: options.existingPayment, error: null };
          }
          if (options.insertError?.code === "23505" && insertedPayloads.length > 0) {
            return { data: options.replayAfterConflict ?? null, error: null };
          }
          return { data: null, error: null };
        }
        return { data: null, error: null };
      }),
    };

    if (table === "login_sessions") {
      return {
        ...chain,
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            eq: vi.fn(() => ({
              limit: vi.fn().mockResolvedValue({
                data: [{ id: 1, user_id: 1, session_token: "tok", logout_at: null }],
                error: null,
              }),
            })),
          })),
        })),
      };
    }

    if (table === "fine_payments") {
      let byIdempotency = false;
      const fpChain = {
        ...chain,
        eq: vi.fn((col: string) => {
          if (col === "idempotency_key") byIdempotency = true;
          return fpChain;
        }),
        then: (resolve: (val: { data: unknown; error: null }) => void) => {
          resolve({
            data: byIdempotency ? [] : (options.priorPayments ?? []),
            error: null,
          });
        },
      };
      return fpChain;
    }

    return chain;
  });

  return { supabase: { from, rpc: vi.fn() }, insertedPayloads, bookReturnsUpdated };
}

describe("Wave 3 Integration — Payment Idempotency, Safe/Signed Storage Paths & Cron Auth (Tests 83, 85, 90)", () => {
  const originalCronSecret = process.env.CRON_SECRET;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    if (originalCronSecret === undefined) {
      delete process.env.CRON_SECRET;
    } else {
      process.env.CRON_SECRET = originalCronSecret;
    }
  });

  it("enforces fine_payments contract parity on libraryCardRecordFinePaymentSchema & replacement schema (Tests 83, 85)", () => {
    const valid = libraryCardRecordFinePaymentSchema.safeParse({
      return_id: 10,
      amount: 25.5,
      payment_method: "gcash",
      idempotency_key: "pay-key-2026-0001",
    });
    expect(valid.success).toBe(true);

    // Rejects short/missing/oversized idempotency_key, non-positive/sub-centavo/infinite amounts
    expect(
      libraryCardRecordFinePaymentSchema.safeParse({
        return_id: 10,
        amount: 25,
        idempotency_key: "short",
      }).success
    ).toBe(false);
    expect(
      libraryCardRecordFinePaymentSchema.safeParse({
        return_id: 10,
        amount: 25,
        idempotency_key: "x".repeat(129),
      }).success
    ).toBe(false);
    expect(
      libraryCardRecordFinePaymentSchema.safeParse({
        return_id: 10,
        amount: 0,
        idempotency_key: "pay-key-2026-0002",
      }).success
    ).toBe(false);
    expect(
      libraryCardRecordFinePaymentSchema.safeParse({
        return_id: 10,
        amount: 0.001,
        idempotency_key: "pay-key-2026-0003",
      }).success
    ).toBe(false);
    expect(
      libraryCardRecordFinePaymentSchema.safeParse({
        return_id: 10,
        amount: Number.POSITIVE_INFINITY,
        idempotency_key: "pay-key-2026-0004",
      }).success
    ).toBe(false);
    expect(
      libraryCardResolveReplacementSchema.safeParse({
        card_book_id: 1,
        resolution: "paid_equivalent",
        reason: "Paid book cost",
        amount: 0.001,
      }).success
    ).toBe(false);

    const mig015 = fs.readFileSync(
      path.join(ROOT, "supabase/migrations/015_circulation_fines_payments_renewals.sql"),
      "utf8"
    );
    expect(mig015).toContain("idempotency_key VARCHAR(128) NOT NULL UNIQUE");
    expect(mig015).toContain("CHECK (amount_paid > 0)");
  });

  it("handles idempotent replay (pre-check and 23505 race), partial payments, and overpayment rejection (Tests 83, 85)", async () => {
    const adminSession = {
      userId: 1,
      role: "admin",
      email: "admin@icpl.gov.ph",
      sessionToken: "tok",
      exp: Math.floor(Date.now() / 1000) + 3600,
    } as const;

    // 1. Pre-check replay returns existing payment without double insert
    const replayMock = createFinePaymentSupabaseMock({
      existingPayment: { id: 700, card_id: 12, amount_paid: 30 },
    });
    const replayRes = await mutateLibraryCards(
      replayMock.supabase as never,
      adminSession,
      "record_fine_payment",
      12,
      { return_id: 50, amount: 30, payment_method: "cash", idempotency_key: "idem-replay-0001" }
    );
    expect(replayRes).toMatchObject({
      ok: true,
      idempotent_replay: true,
      payment_id: 700,
      amount_paid: 30,
    });
    expect(replayMock.insertedPayloads.length).toBe(0);

    // 2. Concurrent 23505 race condition recovers cleanly as idempotent_replay
    const raceMock = createFinePaymentSupabaseMock({
      insertError: { code: "23505", message: "duplicate key on fine_payments_idempotency_key_key" },
      replayAfterConflict: { id: 701, card_id: 12, amount_paid: 30 },
      returnFineAmount: 50,
    });
    const raceRes = await mutateLibraryCards(
      raceMock.supabase as never,
      adminSession,
      "record_fine_payment",
      12,
      { return_id: 50, amount: 30, payment_method: "cash", idempotency_key: "idem-race-0002" }
    );
    expect(raceRes).toMatchObject({
      ok: true,
      idempotent_replay: true,
      payment_id: 701,
    });

    // 3. Partial payment (30 of 50) leaves fine_paid=false and remaining_balance=20
    const partialMock = createFinePaymentSupabaseMock({
      priorPayments: [],
      returnFineAmount: 50,
    });
    const partialRes = await mutateLibraryCards(
      partialMock.supabase as never,
      adminSession,
      "record_fine_payment",
      12,
      { return_id: 50, amount: 30, payment_method: "cash", idempotency_key: "idem-partial-0003" }
    );
    expect(partialRes).toMatchObject({
      ok: true,
      amount_paid: 30,
      remaining_balance: 20,
      fine_paid: false,
    });
    expect(partialMock.bookReturnsUpdated.length).toBe(0);

    // 4. Final settlement (20 after 30 already paid) sets fine_paid=true
    const finalMock = createFinePaymentSupabaseMock({
      priorPayments: [{ id: 901, amount_paid: 30 }],
      returnFineAmount: 50,
    });
    const finalRes = await mutateLibraryCards(
      finalMock.supabase as never,
      adminSession,
      "record_fine_payment",
      12,
      { return_id: 50, amount: 20, payment_method: "gcash", idempotency_key: "idem-final-0004" }
    );
    expect(finalRes).toMatchObject({
      ok: true,
      amount_paid: 20,
      remaining_balance: 0,
      fine_paid: true,
    });
    expect(finalMock.bookReturnsUpdated).toEqual([{ fine_paid: true }]);

    // 5. Overpayment rejected with 400
    const overMock = createFinePaymentSupabaseMock({
      priorPayments: [{ id: 901, amount_paid: 30 }],
      returnFineAmount: 50,
    });
    await expect(
      mutateLibraryCards(overMock.supabase as never, adminSession, "record_fine_payment", 12, {
        return_id: 50,
        amount: 25,
        payment_method: "cash",
        idempotency_key: "idem-over-0005",
      })
    ).rejects.toMatchObject({ status: 400 });
  });

  it("rejects traversal, encoded, and tampered storage/export paths and enforces signed URL expiry (Test 90)", async () => {
    const validHex = "a".repeat(32);
    expect(COVER_NAME_RE.test(`${validHex}.png`)).toBe(true);
    expect(EVENT_COVER_NAME_RE.test(`${validHex}.webp`)).toBe(true);
    expect(EVENT_COVER_REF_RE.test(`/cover/events/${validHex}.jpg`)).toBe(true);
    expect(SAFE_FILENAME_RE.test(`${validHex}.pdf`)).toBe(true);

    // Traversal & tampered filenames rejected
    for (const bad of [
      "../secret.png",
      "..\\secret.png",
      `${validHex}.png?foo=bar`,
      `${validHex}.svg`,
      "http://127.0.0.1/evil.png",
      `${validHex}/evil.png`,
    ]) {
      expect(COVER_NAME_RE.test(bad)).toBe(false);
      expect(EVENT_COVER_NAME_RE.test(bad)).toBe(false);
      expect(SAFE_FILENAME_RE.test(bad)).toBe(false);
    }

    // Dropbox asset paths reject traversal, percent-encoded probes, URL schemes, and null bytes
    expect(isSafeDropboxPath(`/Iloilo_Public_Library_Covers/${validHex}.png`)).toBe(true);
    for (const badPath of [
      "relative/path.png",
      "/Iloilo_Public_Library_Covers/../secret.png",
      "/Iloilo_Public_Library_Covers/./secret.png",
      "/Iloilo_Public_Library_Covers//secret.png",
      "/Iloilo_Public_Library_Covers/%2e%2e/secret.png",
      "/Iloilo_Public_Library_Covers/%2fsecret.png",
      "/Iloilo_Public_Library_Covers/secret.png?token=1",
      "/Iloilo_Public_Library_Covers/secret.png#frag",
      "/Iloilo_Public_Library_Covers\\secret.png",
      "https://evil.com/secret.png",
      "/Iloilo_Public_Library_Covers/secret.png\0.jpg",
    ]) {
      expect(isSafeDropboxPath(badPath)).toBe(false);
      await expect(downloadDropboxAsset(badPath)).resolves.toBeNull();
    }

    // Signed export path enforces signature, TTL expiry, and safe path
    const secret = "test-export-signing-secret-32chars!";
    const nowMs = 1_700_000_000_000;
    const safePath = "/Iloilo_Public_Library_Backups/export.csv";
    const token = signExportPath(safePath, 60, { nowMs, secret });

    expect(verifySignedExportPath(token, { nowMs: nowMs + 30_000, secret })).toEqual({
      valid: true,
      path: safePath,
      exp: Math.floor(nowMs / 1000) + 60,
    });

    // Expired token rejected
    expect(verifySignedExportPath(token, { nowMs: nowMs + 61_000, secret })).toEqual({
      valid: false,
      reason: "expired",
    });

    // Tampered token signature rejected
    const [payloadB64, sigB64] = token.split(".");
    const tamperedSig = `${sigB64.slice(0, -1)}${sigB64.endsWith("A") ? "B" : "A"}`;
    expect(
      verifySignedExportPath(`${payloadB64}.${tamperedSig}`, { nowMs, secret })
    ).toEqual({
      valid: false,
      reason: "invalid_signature",
    });

    // Traversal path cannot be signed
    expect(() =>
      signExportPath("/Iloilo_Public_Library_Backups/../etc/passwd", 60, { nowMs, secret })
    ).toThrow();
  });

  it("enforces constant-time CRON_SECRET bearer authentication on cron/webhook endpoints (Tests 80/90)", async () => {
    delete process.env.CRON_SECRET;
    expect(
      isAuthorizedCronRequest(
        new Request("https://example.com/api/cron/event-reminders", {
          headers: { authorization: "Bearer any-secret" },
        })
      )
    ).toBe(false);

    process.env.CRON_SECRET = "super-secret-cron-token-12345";
    expect(
      isAuthorizedCronRequest(new Request("https://example.com/api/cron/event-reminders"))
    ).toBe(false);
    expect(
      isAuthorizedCronRequest(
        new Request("https://example.com/api/cron/event-reminders", {
          headers: { authorization: "Basic c3VwZXI=" },
        })
      )
    ).toBe(false);
    expect(
      isAuthorizedCronRequest(
        new Request("https://example.com/api/cron/event-reminders", {
          headers: { authorization: "Bearer super-secret-cron-token-12346" },
        })
      )
    ).toBe(false);
    expect(
      isAuthorizedCronRequest(
        new Request("https://example.com/api/cron/event-reminders", {
          headers: { authorization: "Bearer super-secret-cron-token-12345" },
        })
      )
    ).toBe(true);

    // Route handler returns 401 when bearer token is missing or invalid
    const unauthRes = await cronEventRemindersGet(
      new Request("https://example.com/api/cron/event-reminders", {
        headers: { authorization: "Bearer wrong-token" },
      })
    );
    expect(unauthRes.status).toBe(401);
  });
});
