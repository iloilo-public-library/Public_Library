import { toManilaDateKey } from "@/lib/errors";
import {
  ACTIVE_LOAN_STATUSES,
  BOOK_COPY_CIRCULATION_STATUSES,
  BOOK_COPY_CONDITIONS,
  BOOK_COPY_RETIRE_CONDITIONS,
  BOOK_RETURN_CONDITIONS,
  CIRCULATION_POLICY,
  getMaxOverdueFineCapPhp,
  LOAN_STATUSES,
  PAYMENT_METHODS,
  REPLACEMENT_RESOLUTIONS,
  TERMINAL_LOAN_STATUSES,
  USER_ROLES,
  type ActiveLoanStatus,
  type BookCopyCirculationStatus,
  type BookCopyCondition,
  type BookCopyRetireCondition,
  type BookReturnCondition,
  type LoanStatus,
  type PaymentMethod,
  type ReplacementResolution,
  type TerminalLoanStatus,
  type UserRoleContract,
} from "./policy";

export const CIRCULATION_RULES = CIRCULATION_POLICY;
export {
  CIRCULATION_POLICY,
  getMaxOverdueFineCapPhp,
  LOAN_STATUSES,
  ACTIVE_LOAN_STATUSES,
  TERMINAL_LOAN_STATUSES,
  REPLACEMENT_RESOLUTIONS,
  BOOK_COPY_CONDITIONS,
  BOOK_COPY_RETIRE_CONDITIONS,
  BOOK_COPY_CIRCULATION_STATUSES,
  BOOK_RETURN_CONDITIONS,
  PAYMENT_METHODS,
  USER_ROLES,
  type LoanStatus,
  type ActiveLoanStatus,
  type TerminalLoanStatus,
  type ReplacementResolution,
  type BookCopyCondition,
  type BookCopyRetireCondition,
  type BookCopyCirculationStatus,
  type BookReturnCondition,
  type PaymentMethod,
  type UserRoleContract,
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function getManilaTodayISO(now: Date = new Date()): string {
  return toManilaDateKey(now);
}

export function isIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() + 1 === m &&
    dt.getUTCDate() === d
  );
}

const MONTH_INDEX_MAP: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

function formatYmd(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() + 1 !== month ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Parses `valid_until` values (ISO YYYY-MM-DD, YYYY/MM/DD, or en-PH/US locale
 * strings such as "January 1, 2020" / "1 January 2020") into an ISO YYYY-MM-DD
 * string. Returns null for empty values or non-date text (e.g. "Until Retirement").
 */
export function parseCardValidUntilToManilaIso(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;

  if (isIsoDate(s)) return s;

  const isoPrefix = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
  if (isoPrefix) {
    return formatYmd(Number(isoPrefix[1]), Number(isoPrefix[2]), Number(isoPrefix[3]));
  }

  const mdyText = s.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/);
  if (mdyText) {
    const month = MONTH_INDEX_MAP[mdyText[1].toLowerCase()];
    if (month) return formatYmd(Number(mdyText[3]), month, Number(mdyText[2]));
  }

  const dmyText = s.match(/^(\d{1,2})\s+([A-Za-z]+),?\s+(\d{4})$/);
  if (dmyText) {
    const month = MONTH_INDEX_MAP[dmyText[2].toLowerCase()];
    if (month) return formatYmd(Number(dmyText[3]), month, Number(dmyText[1]));
  }

  const mdySlash = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (mdySlash) {
    return formatYmd(Number(mdySlash[3]), Number(mdySlash[1]), Number(mdySlash[2]));
  }

  return null;
}

/**
 * Returns true if `validUntil` represents a calendar date strictly before `todayIso`.
 * Non-date strings (e.g. LGU "Until Retirement") return false.
 */
export function isCardExpired(
  validUntil: unknown,
  todayIso: string = getManilaTodayISO()
): boolean {
  const parsedIso = parseCardValidUntilToManilaIso(validUntil);
  if (!parsedIso || !isIsoDate(todayIso)) return false;
  return parsedIso < todayIso;
}

function isoToUtcMs(isoDate: string): number {
  const [y, m, d] = isoDate.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

export function addDaysToIsoDate(isoDate: string, days: number): string {
  const trimmed = String(isoDate ?? "").trim();
  if (!isIsoDate(trimmed) || !Number.isFinite(days)) return isoDate;
  const [y, m, d] = trimmed.split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + Math.trunc(days)));
  return next.toISOString().slice(0, 10);
}

export function diffIsoDays(laterIso: string, earlierIso: string): number {
  const later = String(laterIso ?? "").trim();
  const earlier = String(earlierIso ?? "").trim();
  if (!isIsoDate(later) || !isIsoDate(earlier)) return 0;
  const laterMs = isoToUtcMs(later);
  const earlierMs = isoToUtcMs(earlier);
  return Math.floor((laterMs - earlierMs) / (24 * 60 * 60 * 1000));
}

/**
 * Validates or computes a due date in Asia/Manila time.
 * Rejects due dates in the past or beyond MAX_LOAN_DAYS from date_issued.
 */
export function validateAndResolveDueDate(
  rawDateReturn: string | null | undefined,
  dateIssuedIso: string,
  todayIso: string = getManilaTodayISO()
): { ok: true; dateReturn: string } | { ok: false; error: string } {
  const trimmed = String(rawDateReturn ?? "").trim();
  if (!trimmed) {
    const base = isIsoDate(dateIssuedIso) ? dateIssuedIso : todayIso;
    return {
      ok: true,
      dateReturn: addDaysToIsoDate(base, CIRCULATION_RULES.DEFAULT_LOAN_DAYS),
    };
  }

  if (!isIsoDate(trimmed)) {
    return { ok: false, error: "Due date must be a valid YYYY-MM-DD date." };
  }

  if (trimmed < todayIso) {
    return { ok: false, error: "Due date cannot be in the past." };
  }

  const baseIssued = isIsoDate(dateIssuedIso) ? dateIssuedIso : todayIso;
  if (trimmed < baseIssued) {
    return { ok: false, error: "Due date cannot be earlier than the issue date." };
  }

  const spanDays = diffIsoDays(trimmed, baseIssued);
  if (spanDays > CIRCULATION_RULES.MAX_LOAN_DAYS) {
    return {
      ok: false,
      error: `Due date cannot exceed the maximum loan period of ${CIRCULATION_RULES.MAX_LOAN_DAYS} days.`,
    };
  }

  return { ok: true, dateReturn: trimmed };
}

type HolidayCollection = ReadonlySet<string> | readonly string[];

function toHolidaySet(holidays?: HolidayCollection): ReadonlySet<string> {
  if (!holidays) return new Set<string>();
  if ("has" in holidays && typeof holidays.has === "function") {
    return holidays;
  }
  const normalized = new Set<string>();
  for (const item of holidays as readonly string[]) {
    const iso = String(item ?? "").trim().slice(0, 10);
    if (isIsoDate(iso)) normalized.add(iso);
  }
  return normalized;
}

/**
 * Returns true if the given YYYY-MM-DD date in Asia/Manila is a Sunday
 * or appears in the library holidays collection.
 * Library operating days are Monday through Saturday (inclusive).
 */
export function isLibraryClosedDay(
  isoDate: string,
  holidays?: HolidayCollection
): boolean {
  const trimmed = String(isoDate ?? "").trim();
  if (!trimmed || !isIsoDate(trimmed)) return false;
  const dow = new Date(isoToUtcMs(trimmed)).getUTCDay();
  if (dow === 0) return true;
  const holidaySet = toHolidaySet(holidays);
  return holidaySet.has(trimmed);
}

/**
 * If dueDateIso falls on a closed day (Sunday or holiday), advances day-by-day
 * to the next open Monday-Saturday non-holiday date. Preserves empty/invalid input safely.
 */
export function resolveEffectiveDueDate(
  dueDateIso: string,
  holidays?: HolidayCollection
): string {
  const trimmed = String(dueDateIso ?? "").trim();
  if (!trimmed || !isIsoDate(trimmed)) return trimmed;
  const holidaySet = toHolidaySet(holidays);
  let current = trimmed;
  for (let i = 0; i < 366; i++) {
    if (!isLibraryClosedDay(current, holidaySet)) {
      return current;
    }
    current = addDaysToIsoDate(current, 1);
  }
  return current;
}

function countWorkingDaysBetween(
  earlierIso: string,
  laterIso: string,
  holidays?: HolidayCollection
): number {
  if (!isIsoDate(earlierIso) || !isIsoDate(laterIso)) return 0;
  const startMs = isoToUtcMs(earlierIso);
  const endMs = isoToUtcMs(laterIso);
  if (endMs <= startMs) return 0;
  const holidaySet = toHolidaySet(holidays);
  let working = 0;
  const dayMs = 24 * 60 * 60 * 1000;
  for (let t = startMs + dayMs; t <= endMs; t += dayMs) {
    const dt = new Date(t);
    const dow = dt.getUTCDay();
    if (dow === 0) continue;
    const iso = dt.toISOString().slice(0, 10);
    if (holidaySet.has(iso)) continue;
    working++;
  }
  return working;
}

/**
 * Computes overdue days after applying the grace period in Asia/Manila time,
 * respecting CIRCULATION_RULES.FINE_DAY_MODE ("calendar" or "working").
 * In "working" mode, Mondays-Saturdays excluding Sundays and holidays count,
 * and due dates falling on closed days shift to the next open working day.
 */
export function computeOverdueDays(
  dueDateIso: string | null | undefined,
  referenceDateIso: string = getManilaTodayISO(),
  holidays?: HolidayCollection
): number {
  const due = String(dueDateIso ?? "").trim();
  const ref = String(referenceDateIso ?? "").trim();
  if (!due || !isIsoDate(due) || !isIsoDate(ref)) return 0;
  if (CIRCULATION_RULES.FINE_DAY_MODE === "working") {
    const effectiveDue = resolveEffectiveDueDate(due, holidays);
    if (ref <= effectiveDue) return 0;
    const rawLate = countWorkingDaysBetween(effectiveDue, ref, holidays);
    return Math.max(0, rawLate - CIRCULATION_RULES.GRACE_PERIOD_DAYS);
  }
  const rawLate = diffIsoDays(ref, due);
  return Math.max(0, rawLate - CIRCULATION_RULES.GRACE_PERIOD_DAYS);
}

/**
 * Converts a PHP Peso amount (number or numeric string) into integer centavos
 * without binary floating-point accumulation drift.
 */
export function pesosToCentavos(pesos: number | string | null | undefined): number {
  if (pesos === null || pesos === undefined || pesos === "") return 0;
  const numeric = typeof pesos === "number" ? pesos : Number(String(pesos).trim());
  if (!Number.isFinite(numeric)) return 0;

  const normalizedStr = typeof pesos === "string" ? pesos.trim() : String(numeric);
  const decimalMatch = normalizedStr.match(/^([+-])?(\d+)(?:\.(\d+))?$/);
  if (decimalMatch) {
    const sign = decimalMatch[1] === "-" ? -1 : 1;
    const whole = Number(decimalMatch[2]);
    const frac = decimalMatch[3] ?? "";
    const baseCentavos = Number((frac + "00").slice(0, 2));
    const roundUp = frac.length > 2 && Number(frac[2]) >= 5 ? 1 : 0;
    const total = sign * (whole * 100 + baseCentavos + roundUp);
    return total === 0 ? 0 : total;
  }

  const rounded = Math.round(numeric * 100);
  return rounded === 0 ? 0 : rounded;
}

/**
 * Converts integer centavos to a 2-decimal PHP Peso number using integer division
 * and remainder formatting so no IEEE-754 rounding drift occurs.
 */
export function centavosToPesos(centavos: number): number {
  if (!Number.isFinite(centavos)) return 0;
  const safeCentavos = Math.round(centavos);
  if (safeCentavos === 0) return 0;
  const sign = safeCentavos < 0 ? "-" : "";
  const abs = Math.abs(safeCentavos);
  const whole = Math.floor(abs / 100);
  const rem = abs % 100;
  return Number(`${sign}${whole}.${String(rem).padStart(2, "0")}`);
}

/**
 * Sums integer centavo values using exact integer addition.
 */
export function addCentavos(...values: number[]): number {
  let total = 0;
  for (const val of values) {
    if (typeof val === "number" && Number.isFinite(val)) {
      total += Math.round(val);
    }
  }
  return total === 0 ? 0 : total;
}

/**
 * Computes the overdue fine in integer centavos using
 * min(overdueDays * DAILY_OVERDUE_FINE_PHP_CENTAVOS * quantity, capCentavos).
 */
export function computeOverdueFineCentavos(
  overdueDays: number,
  quantity: number = 1
): number {
  const safeDays = Math.max(0, Math.trunc(Number(overdueDays) || 0));
  const safeQty = Math.max(1, Math.trunc(Number(quantity) || 1));
  const dailyRateCentavos = pesosToCentavos(CIRCULATION_RULES.DAILY_OVERDUE_FINE_PHP);
  const maxCapCentavos = pesosToCentavos(getMaxOverdueFineCapPhp());
  const rawTotal = safeDays * dailyRateCentavos * safeQty;
  const total = Math.min(rawTotal, maxCapCentavos);
  return total === 0 ? 0 : total;
}

/**
 * Formats integer centavos as a PHP Peso string (e.g. "₱10.05").
 */
export function formatCentavosPhp(centavos: number): string {
  const safeCentavos = Number.isFinite(centavos) ? Math.round(centavos) : 0;
  const sign = safeCentavos < 0 ? "-" : "";
  const abs = Math.abs(safeCentavos);
  const whole = Math.floor(abs / 100);
  const rem = String(abs % 100).padStart(2, "0");
  return `${sign}₱${whole}.${rem}`;
}

/**
 * Computes overdue fine on the server using a single shared formula
 * routed through integer centavos and capped at `getMaxOverdueFineCapPhp()`.
 * Never trust client-supplied fines.
 */
export function computeOverdueFine(overdueDays: number, quantity: number = 1): number {
  return centavosToPesos(computeOverdueFineCentavos(overdueDays, quantity));
}

const REFERENCE_SECTION_RE = /\b(general\s+)?reference(\s+section)?\b/i;

/**
 * Returns true if the book is non-borrowable or belongs to the Reference / General Reference section.
 */
export function isReferenceSectionBook(book: {
  is_borrowable?: unknown;
  category?: unknown;
  class?: unknown;
  shelf_location?: unknown;
}): boolean {
  if (!book) return false;
  if (book.is_borrowable === false) return true;
  return [book.category, book.class, book.shelf_location].some((val) =>
    REFERENCE_SECTION_RE.test(String(val ?? ""))
  );
}

export function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? "");
  // Neutralize spreadsheet formula injection including leading tab/CR/whitespace
  const safe = /^(?:[\t\r\n ]*[=+\-@]|[\t\r])/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildBorrowHistoryCsv(
  rows: Array<Record<string, unknown>>,
  options: { isLibrarian?: boolean; resource?: "library_cards" | "returns" } = {}
): string {
  const capped = rows.slice(0, CIRCULATION_RULES.MAX_CSV_EXPORT_ROWS);
  if (options.resource === "returns") {
    const headers = [
      "Return ID",
      "Card ID",
      "Borrower",
      "Category",
      "Book Title",
      "ISBN",
      "Qty Returned",
      "Date Issued",
      "Return Date",
      "Overdue Days",
      "Fine (PHP)",
      "Processed By",
    ];
    const lines = [headers.join(",")];
    for (const r of capped) {
      lines.push(
        [
          r.return_id,
          r.card_id,
          r.borrower_name,
          r.card_category,
          r.book_title,
          r.book_isbn,
          r.qty_returned,
          r.date_issued,
          r.return_date,
          r.overdue_days ?? 0,
          r.fine_amount ?? 0,
          r.processed_by_name,
        ]
          .map(escapeCsvCell)
          .join(",")
      );
    }
    return lines.join("\r\n");
  }

  const headers = [
    "Card ID",
    "Category",
    "Full Name",
    ...(options.isLibrarian ? [] : ["Phone", "Address"]),
    "Card Type",
    "Date Issued",
    "Due Date",
    "Valid Until",
    "Books Count",
    "Overdue Days",
    "Fine (PHP)",
    "Status",
  ];
  const lines = [headers.join(",")];
  for (const c of capped) {
    lines.push(
      [
        c.id,
        c.card_type_category,
        c.fullname,
        ...(options.isLibrarian ? [] : [c.phone_number, c.address]),
        c.card_type,
        c.date_issued,
        c.date_return,
        c.valid_until,
        c.books_count,
        c.overdue_days ?? 0,
        c.fine_amount ?? 0,
        c.status ?? "active",
      ]
        .map(escapeCsvCell)
        .join(",")
    );
  }
  return lines.join("\r\n");
}
