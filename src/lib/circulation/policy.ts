export const CIRCULATION_POLICY = {
  MAX_ACTIVE_BORROWS: 5,
  DEFAULT_LOAN_DAYS: 3,
  MAX_LOAN_DAYS: 14,
  MAX_RENEWALS: 2,
  RENEWAL_EXTENSION_DAYS: 7,
  GRACE_PERIOD_DAYS: 0,
  FINE_DAY_MODE: "working" as "calendar" | "working",
  DAILY_OVERDUE_FINE_PHP: 10,
  MAXIMUM_OVERDUE_FINE_CAP_PHP: 500,
  BLOCKING_UNPAID_FINE_PHP: 1,
  MAX_CSV_EXPORT_ROWS: 5000,
} as const;

/**
 * Returns the maximum overdue fine cap in PHP pesos, allowing an optional
 * positive finite `MAXIMUM_OVERDUE_FINE_CAP_PHP` environment override.
 */
export function getMaxOverdueFineCapPhp(): number {
  const raw =
    typeof process !== "undefined" ? process.env?.MAXIMUM_OVERDUE_FINE_CAP_PHP : undefined;
  if (raw !== undefined && raw.trim() !== "") {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return CIRCULATION_POLICY.MAXIMUM_OVERDUE_FINE_CAP_PHP;
}

export const LOAN_STATUSES = [
  "borrowed",
  "returned",
  "overdue",
  "lost",
  "replacement_pending",
  "replaced",
  "paid_equivalent",
  "waived",
] as const;
export type LoanStatus = (typeof LOAN_STATUSES)[number];

export const ACTIVE_LOAN_STATUSES = ["borrowed", "overdue"] as const;
export type ActiveLoanStatus = (typeof ACTIVE_LOAN_STATUSES)[number];

export const TERMINAL_LOAN_STATUSES = [
  "returned",
  "replaced",
  "paid_equivalent",
  "waived",
] as const;
export type TerminalLoanStatus = (typeof TERMINAL_LOAN_STATUSES)[number];

export const REPLACEMENT_RESOLUTIONS = [
  "replaced",
  "paid_equivalent",
  "waived",
] as const;
export type ReplacementResolution = (typeof REPLACEMENT_RESOLUTIONS)[number];

export const BOOK_COPY_CONDITIONS = [
  "Good",
  "Fair",
  "Damaged",
  "Destroyed",
  "Lost",
  "Under Repair",
] as const;
export type BookCopyCondition = (typeof BOOK_COPY_CONDITIONS)[number];

export const BOOK_COPY_RETIRE_CONDITIONS = [
  "Damaged",
  "Destroyed",
  "Lost",
  "Under Repair",
] as const;
export type BookCopyRetireCondition = (typeof BOOK_COPY_RETIRE_CONDITIONS)[number];

export const BOOK_COPY_CIRCULATION_STATUSES = [
  "Available",
  "Borrowed",
  "Reserved",
  "Unusable",
] as const;
export type BookCopyCirculationStatus =
  (typeof BOOK_COPY_CIRCULATION_STATUSES)[number];

export const BOOK_RETURN_CONDITIONS = [
  "Good",
  "Fair",
  "Damaged",
  "Destroyed",
  "Lost",
] as const;
export type BookReturnCondition = (typeof BOOK_RETURN_CONDITIONS)[number];

export const PAYMENT_METHODS = ["cash", "gcash", "bank", "other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const USER_ROLES = ["admin", "librarian", "user"] as const;
export type UserRoleContract = (typeof USER_ROLES)[number];
