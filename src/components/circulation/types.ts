import { CIRCULATION_POLICY } from "@/lib/circulation/policy";
export { CIRCULATION_POLICY };

export interface CardBookItem {
  id: number;
  card_id?: number;
  book_id: number | null;
  copy_id?: number | null;
  book_title: string;
  book_author: string;
  book_isbn: string | null;
  quantity: number;
  loan_status?: "borrowed" | "overdue" | "returned" | "lost" | "damaged" | string;
  fine_amount?: number;
  fine_paid?: boolean;
  fine_waived?: boolean;
}

export interface LibraryCardRow {
  id: number;
  card_type_category: "member" | "borrower" | string;
  user_id: number | null;
  firstname: string;
  lastname: string;
  fullname: string;
  phone_number?: string;
  address?: string;
  date_issued: string;
  date_return: string | null;
  renewal1_checked: boolean;
  renewal1_date: string | null;
  renewal2_checked: boolean;
  renewal2_date: string | null;
  card_type: string;
  valid_until: string | null;
  photo_path: string | null;
  photo_url?: string;
  registered_by: number | string | null;
  registered_by_name?: string;
  created_at: string;
  books: CardBookItem[];
  books_count: number;
  is_returned?: boolean;
  status?: "active" | "overdue" | "returned" | "lost" | string;
  overdue_days?: number;
  fine_amount?: number;
  fine_waived?: boolean;
}

export interface ReturnItemRow {
  id: number;
  return_id: number;
  card_id: number | null;
  card_book_id: number | null;
  book_title: string;
  book_author: string;
  book_isbn: string | null;
  qty_returned: number;
  return_condition?: string;
  condition_notes?: string | null;
  date_issued?: string;
  return_date: string;
  borrower_name: string;
  card_category: string;
  processed_by_name?: string;
  overdue_days?: number;
  fine_amount?: number;
  fine_waived?: boolean;
}

export interface PickerMember {
  id: number;
  fullname: string;
  firstname?: string;
  lastname?: string;
  email?: string;
  is_active?: boolean;
  is_approved?: boolean;
  library_card_number?: string | null;
}

export interface CatalogBookCopy {
  id?: number;
  book_id?: number;
  copy_number?: number;
  accession_number?: string;
  condition?: string;
  circulation_status?: string;
  shelf_location?: string;
  is_borrowable?: boolean;
}

export interface CatalogBook {
  id: number;
  title: string;
  author: string;
  isbn: string;
  category: string;
  thumbnail_url: string;
  available_copies: number;
  total_copies?: number;
  status?: string;
  catalog_code?: string;
  call_number?: string;
  is_borrowable?: boolean;
  copies?: CatalogBookCopy[];
}

export interface CirculationToast {
  id: number;
  message: string;
  tone: "success" | "danger" | "info";
}

export interface StaffBorrowRequestPatronCard {
  id: number;
  card_number: string | null;
  card_type: string | null;
  valid_until: string | null;
  is_expired: boolean;
  status: string;
}

export interface StaffBorrowRequestPatron {
  id: number;
  firstname: string;
  lastname: string;
  fullname: string;
  email: string;
  username: string;
  phone_number: string;
  city: string;
  province: string;
  address: string;
  school: string;
  occupation: string;
  is_government: boolean;
  is_government_employee: boolean;
  is_student: boolean;
  patron_category: string;
  is_active: boolean;
  is_approved: boolean;
  has_library_card: boolean;
  library_card_status: "active" | "expired" | "none";
  library_card_number: string | null;
  library_card: StaffBorrowRequestPatronCard | null;
}

export interface StaffBorrowRequestBook {
  id: number;
  catalog_code: string | null;
  call_number: string | null;
  title: string;
  author: string;
  isbn: string | null;
  shelf_location: string | null;
  available_copies: number;
  total_copies: number;
  is_borrowable: boolean;
  thumbnail_url: string | null;
}

export interface StaffBorrowRequestCopy {
  id: number;
  accession_number: string | null;
  copy_number: number | null;
  condition: string | null;
  shelf_location?: string | null;
}

export interface StaffBorrowRequestItem {
  id: number;
  user_id: number;
  book_id: number;
  copy_id: number | null;
  quantity: number;
  requested_return_date: string;
  notes: string | null;
  status: "pending" | "approved" | "rejected" | "cancelled";
  reviewed_by: number | null;
  reviewed_at: string | null;
  admin_note: string | null;
  library_card_id: number | null;
  created_at: string;
  updated_at: string;
  patron: StaffBorrowRequestPatron | null;
  book: StaffBorrowRequestBook | null;
  available_physical_copies: StaffBorrowRequestCopy[];
  assigned_copy: StaffBorrowRequestCopy | null;
}

export interface StaffBorrowRequestsResponse {
  ok?: boolean;
  pending_count?: number;
  total?: number;
  requests?: StaffBorrowRequestItem[];
  error?: string;
}

export interface ApproveBorrowRequestResponse {
  ok?: boolean;
  approval?: {
    request_id: number;
    library_card_id: number;
    library_card_book_id: number;
    book_id: number;
    copy_id: number;
    accession_number: string | null;
    date_return: string;
  };
  error?: string;
}

export function getManilaTodayISO(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === "year")?.value ?? "2026";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

export function getManilaLongDate(): string {
  return new Date().toLocaleDateString("en-PH", {
    timeZone: "Asia/Manila",
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

export function computeAutoValidUntil(cardType: string): string {
  if (cardType === "city_govt") {
    return "Until retirement or separation from service";
  }
  if (cardType === "regular") {
    const today = getManilaTodayISO();
    const [y, m, d] = today.split("-").map(Number);
    const nextYear = new Date(Date.UTC(y + 1, m - 1, d, 12));
    return nextYear.toLocaleDateString("en-PH", {
      timeZone: "Asia/Manila",
      year: "numeric",
      month: "long",
      day: "numeric",
    });
  }
  return "";
}

export function getDaysOverdue(dateReturn: string | null | undefined, todayISO: string): number {
  if (!dateReturn) return 0;
  const due = dateReturn.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due) || due >= todayISO) return 0;
  const [dy, dm, dd] = due.split("-").map(Number);
  const [ty, tm, td] = todayISO.split("-").map(Number);
  const diff = Math.round(
    (Date.UTC(ty, tm - 1, td) - Date.UTC(dy, dm - 1, dd)) / 86_400_000
  );
  return Math.max(0, diff);
}

export function formatCardTypeLabel(ct: string | null | undefined): string {
  if (ct === "city_govt") return "LGU";
  if (ct === "regular") return "Regular";
  return "—";
}

export function addDaysToIsoDate(isoDate: string, days: number): string {
  const baseMs = Date.parse(`${isoDate}T00:00:00Z`);
  if (!Number.isFinite(baseMs)) return isoDate;
  return new Date(baseMs + days * 86_400_000).toISOString().slice(0, 10);
}

export function formatPhp(amount: number | null | undefined): string {
  const val = Number(amount ?? 0);
  return `₱${(Number.isFinite(val) ? val : 0).toFixed(2)}`;
}
