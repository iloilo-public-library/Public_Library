import type { SupabaseClient } from "@supabase/supabase-js";
import type { SessionPayload } from "@/lib/auth/session";
import { verifyRepositoryActor } from "@/lib/auth/rbac";
import { enforceRateLimit } from "@/lib/auth/rate-limit";
import { recordAuditEvent } from "@/lib/audit/audit-logger";
import { STAFF_ROLES } from "@/config/constants";
import { safeDecryptData, safeDecryptPii } from "@/lib/crypto/fernet";
import {
  diffIsoDays,
  getManilaTodayISO,
  isCardExpired,
  isIsoDate,
  isReferenceSectionBook,
} from "@/lib/circulation/rules";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  mapDatabaseError,
} from "@/lib/errors";
import {
  formatFullName,
  getStaffDisplayName,
  resolveEmail,
} from "@/repositories/shared";
import type {
  ApproveBorrowRequestInput,
  CreateBorrowRequestInput,
  StaffBorrowRequestsQueryInput,
} from "@/validators/borrow-requests";

const NON_BORROWABLE_MESSAGE =
  "This book is for in-library use only and cannot be borrowed outside the library.";

const MAX_REQUEST_ADVANCE_DAYS = 30;

function cleanDecryptedCatalog(value: unknown, fallback = ""): string {
  const dec = safeDecryptData(value ?? "");
  if (!dec || dec.startsWith("gAAAAAB")) return fallback;
  return dec.trim();
}

function cleanDecryptedPii(value: unknown): string {
  const dec = safeDecryptPii(value ?? "");
  if (!dec || dec.startsWith("gAAAAAB")) return "";
  return dec.trim();
}

function resolveCatalogCode(
  bookId: number,
  catalogCode: unknown,
  callNumber: unknown
): string {
  const cc = String(catalogCode ?? "").trim();
  if (cc) return cc;
  const cn = String(callNumber ?? "").trim();
  if (cn) return cn;
  return `ICPL-BK-${String(bookId).padStart(4, "0")}`;
}

export interface BorrowRequestBookSummary {
  id: number;
  catalog_code: string;
  call_number: string;
  title: string;
  author: string;
  isbn: string;
  shelf_location: string;
  available_copies: number;
  total_copies: number;
  is_borrowable: boolean;
  thumbnail_url: string;
}

export interface BorrowRequestCopyOption {
  id: number;
  accession_number: string;
  copy_number: number;
  condition: string;
  shelf_location: string;
}

export interface PatronBorrowRequestItem {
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
  book: BorrowRequestBookSummary | null;
  assigned_copy: {
    id: number;
    accession_number: string;
    copy_number: number;
  } | null;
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
  patron: {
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
    library_card: {
      id: number;
      card_number: string;
      card_type: string;
      valid_until: string | null;
      is_expired: boolean;
      status: "active" | "expired";
    } | null;
  } | null;
  book: BorrowRequestBookSummary | null;
  available_physical_copies: BorrowRequestCopyOption[];
  assigned_copy: {
    id: number;
    accession_number: string;
    copy_number: number;
    condition: string;
  } | null;
}

export interface ApproveBorrowRequestRpcResult {
  request_id: number;
  library_card_id: number;
  library_card_book_id: number;
  book_id: number;
  copy_id: number;
  accession_number: string;
  date_return: string;
}

/**
 * Lists the authenticated patron's own borrow requests, enriched with
 * catalog metadata and a convenience list of currently pending book IDs.
 */
export async function listPatronBorrowRequests(
  supabase: SupabaseClient,
  userId: number,
  sessionToken?: string | null
): Promise<{
  ok: true;
  requests: PatronBorrowRequestItem[];
  pending_book_ids: number[];
  pending_count: number;
}> {
  await verifyRepositoryActor(supabase, userId, ["user"], sessionToken);

  const { data: rows, error } = await supabase
    .from("borrow_requests")
    .select(
      "id, user_id, book_id, copy_id, quantity, requested_return_date, notes, status, reviewed_by, reviewed_at, admin_note, library_card_id, created_at, updated_at"
    )
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(200);

  if (error) {
    throw mapDatabaseError(error, "Failed to load borrow requests.");
  }

  const requestRows = rows ?? [];
  if (requestRows.length === 0) {
    return { ok: true, requests: [], pending_book_ids: [], pending_count: 0 };
  }

  const bookIds = Array.from(
    new Set(requestRows.map((r) => Number(r.book_id)).filter((id) => id > 0))
  );
  const copyIds = Array.from(
    new Set(
      requestRows
        .map((r) => (r.copy_id ? Number(r.copy_id) : 0))
        .filter((id) => id > 0)
    )
  );

  const [booksRes, invRes, copiesRes] = await Promise.all([
    bookIds.length > 0
      ? supabase
          .from("books")
          .select(
            "id, title, author, isbn, call_number, catalog_code, is_borrowable, thumbnail_url"
          )
          .in("id", bookIds)
      : Promise.resolve({ data: [], error: null }),
    bookIds.length > 0
      ? supabase
          .from("book_inventory")
          .select("book_id, volumes, available_copies, shelf_location")
          .in("book_id", bookIds)
      : Promise.resolve({ data: [], error: null }),
    copyIds.length > 0
      ? supabase
          .from("book_copies")
          .select("id, accession_number, copy_number")
          .in("id", copyIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (booksRes.error) {
    throw mapDatabaseError(booksRes.error, "Failed to load book details.");
  }
  if (invRes.error) {
    throw mapDatabaseError(invRes.error, "Failed to load book inventory.");
  }
  if (copiesRes.error) {
    throw mapDatabaseError(copiesRes.error, "Failed to load assigned copy details.");
  }

  const invByBook = new Map<
    number,
    { available: number; total: number; shelf_location: string }
  >();
  for (const inv of invRes.data ?? []) {
    const bid = Number(inv.book_id);
    const existing = invByBook.get(bid) ?? {
      available: 0,
      total: 0,
      shelf_location: "",
    };
    existing.available += Number(inv.available_copies ?? 0);
    existing.total += Number(inv.volumes ?? 0);
    if (!existing.shelf_location && inv.shelf_location) {
      existing.shelf_location = String(inv.shelf_location).trim();
    }
    invByBook.set(bid, existing);
  }

  const bookMap = new Map<number, BorrowRequestBookSummary>();
  for (const b of booksRes.data ?? []) {
    const bid = Number(b.id);
    const inv = invByBook.get(bid);
    const callNumber = String(b.call_number ?? "").trim();
    bookMap.set(bid, {
      id: bid,
      catalog_code: resolveCatalogCode(bid, b.catalog_code, callNumber),
      call_number: callNumber,
      title: cleanDecryptedCatalog(b.title, `Catalog Volume #${bid}`),
      author: cleanDecryptedCatalog(b.author, "Library Author"),
      isbn: cleanDecryptedCatalog(b.isbn, ""),
      shelf_location: inv?.shelf_location ?? "",
      available_copies: inv?.available ?? 0,
      total_copies: inv?.total ?? 0,
      is_borrowable: b.is_borrowable !== false,
      thumbnail_url: String(b.thumbnail_url ?? ""),
    });
  }

  const copyMap = new Map<
    number,
    { id: number; accession_number: string; copy_number: number }
  >();
  for (const cp of copiesRes.data ?? []) {
    const cid = Number(cp.id);
    copyMap.set(cid, {
      id: cid,
      accession_number: String(cp.accession_number ?? ""),
      copy_number: Number(cp.copy_number ?? 1),
    });
  }

  const requests: PatronBorrowRequestItem[] = requestRows.map((r) => {
    const bid = Number(r.book_id);
    const cid = r.copy_id ? Number(r.copy_id) : null;
    return {
      id: Number(r.id),
      user_id: Number(r.user_id),
      book_id: bid,
      copy_id: cid,
      quantity: Number(r.quantity ?? 1),
      requested_return_date: String(r.requested_return_date ?? ""),
      notes: r.notes ? String(r.notes) : null,
      status: String(r.status ?? "pending") as PatronBorrowRequestItem["status"],
      reviewed_by: r.reviewed_by ? Number(r.reviewed_by) : null,
      reviewed_at: r.reviewed_at ? String(r.reviewed_at) : null,
      admin_note: r.admin_note ? String(r.admin_note) : null,
      library_card_id: r.library_card_id ? Number(r.library_card_id) : null,
      created_at: String(r.created_at ?? ""),
      updated_at: String(r.updated_at ?? ""),
      book: bookMap.get(bid) ?? null,
      assigned_copy: cid ? (copyMap.get(cid) ?? null) : null,
    };
  });

  const pendingBookIds = Array.from(
    new Set(
      requests.filter((r) => r.status === "pending").map((r) => r.book_id)
    )
  );

  return {
    ok: true,
    requests,
    pending_book_ids: pendingBookIds,
    pending_count: pendingBookIds.length,
  };
}

/**
 * Creates a new pending borrow request for an active, approved patron.
 * Rejects non-borrowable books, unavailable titles, and duplicate pending requests.
 */
export async function createPatronBorrowRequest(
  supabase: SupabaseClient,
  session: SessionPayload,
  input: CreateBorrowRequestInput,
  clientIp = "127.0.0.1"
): Promise<{ ok: true; request: PatronBorrowRequestItem }> {
  await verifyRepositoryActor(
    supabase,
    session.userId,
    ["user"],
    session.sessionToken
  );

  await enforceRateLimit(
    {
      scope: "user:borrow-request",
      identifier: `${clientIp}:${session.userId}`,
      maxAttempts: 15,
      windowSeconds: 300,
      blockSeconds: 300,
    },
    supabase
  );

  // Explicitly verify patron is_active = true and is_approved = true
  const { data: patronRow, error: patronErr } = await supabase
    .from("users")
    .select("id, is_active, is_approved")
    .eq("id", session.userId)
    .maybeSingle();

  if (patronErr) {
    throw mapDatabaseError(patronErr, "Failed to verify patron account.");
  }
  if (!patronRow || !patronRow.is_active || !patronRow.is_approved) {
    throw new ForbiddenError(
      "Your patron account must be active and approved before requesting to borrow books."
    );
  }

  // Validate requested_return_date against Manila local date
  const todayIso = getManilaTodayISO();
  if (!isIsoDate(input.requested_return_date)) {
    throw new ValidationError("Requested return date must be a valid YYYY-MM-DD date.");
  }
  if (input.requested_return_date < todayIso) {
    throw new ValidationError("Requested return date cannot be in the past.");
  }
  if (diffIsoDays(input.requested_return_date, todayIso) > MAX_REQUEST_ADVANCE_DAYS) {
    throw new ValidationError(
      `Requested return date cannot be more than ${MAX_REQUEST_ADVANCE_DAYS} days from today.`
    );
  }

  // Verify book exists, is borrowable, and has available copies
  const [bookRes, invRes, pendingRes] = await Promise.all([
    supabase
      .from("books")
      .select(
        "id, title, author, isbn, call_number, catalog_code, is_borrowable, category, class, thumbnail_url"
      )
      .eq("id", input.book_id)
      .maybeSingle(),
    supabase
      .from("book_inventory")
      .select("book_id, volumes, available_copies, shelf_location")
      .eq("book_id", input.book_id),
    supabase
      .from("borrow_requests")
      .select("id")
      .eq("user_id", session.userId)
      .eq("book_id", input.book_id)
      .eq("status", "pending")
      .limit(1),
  ]);

  if (bookRes.error) {
    throw mapDatabaseError(bookRes.error, "Failed to look up requested book.");
  }
  if (!bookRes.data) {
    throw new NotFoundError("The requested book was not found.");
  }
  if (invRes.error) {
    throw mapDatabaseError(invRes.error, "Failed to check book availability.");
  }
  if (pendingRes.error) {
    throw mapDatabaseError(pendingRes.error, "Failed to check existing borrow requests.");
  }

  const book = bookRes.data;
  const invRows = invRes.data ?? [];
  const availableCopies = invRows.reduce(
    (sum, row) => sum + Number(row.available_copies ?? 0),
    0
  );
  const totalCopies = invRows.reduce(
    (sum, row) => sum + Number(row.volumes ?? 0),
    0
  );
  const shelfLocation =
    invRows
      .map((row) => String(row.shelf_location ?? "").trim())
      .find((s) => s.length > 0) ?? "";

  const bookCategory = cleanDecryptedCatalog(book.category, "");
  const bookClass = cleanDecryptedCatalog(book.class, "");

  if (
    book.is_borrowable === false ||
    isReferenceSectionBook({
      is_borrowable: book.is_borrowable,
      category: bookCategory,
      class: bookClass,
      shelf_location: shelfLocation,
    })
  ) {
    throw new ValidationError(NON_BORROWABLE_MESSAGE);
  }

  if (availableCopies <= 0) {
    throw new ConflictError(
      "No copies of this book are currently available for borrowing."
    );
  }

  if (pendingRes.data && pendingRes.data.length > 0) {
    throw new ConflictError(
      "You already have a pending borrow request for this book."
    );
  }

  const { data: inserted, error: insertErr } = await supabase
    .from("borrow_requests")
    .insert({
      user_id: session.userId,
      book_id: input.book_id,
      quantity: 1,
      requested_return_date: input.requested_return_date,
      notes: input.notes ?? null,
      status: "pending",
    })
    .select(
      "id, user_id, book_id, copy_id, quantity, requested_return_date, notes, status, reviewed_by, reviewed_at, admin_note, library_card_id, created_at, updated_at"
    )
    .single();

  if (insertErr || !inserted) {
    const code =
      insertErr && typeof insertErr === "object"
        ? String((insertErr as { code?: unknown }).code ?? "")
        : "";
    if (code === "23505") {
      throw new ConflictError(
        "You already have a pending borrow request for this book."
      );
    }
    throw mapDatabaseError(insertErr, "Failed to submit borrow request.");
  }

  await recordAuditEvent(
    {
      action: "create_borrow_request",
      resource: "borrow_requests",
      actorId: session.userId,
      targetId: Number(inserted.id),
      actorRole: session.role,
      route: "/api/user/borrow-requests",
      method: "POST",
      details: `book_id=${input.book_id} requested_return_date=${input.requested_return_date}`,
    },
    supabase
  );

  const callNumber = String(book.call_number ?? "").trim();
  const requestItem: PatronBorrowRequestItem = {
    id: Number(inserted.id),
    user_id: Number(inserted.user_id),
    book_id: Number(inserted.book_id),
    copy_id: null,
    quantity: Number(inserted.quantity ?? 1),
    requested_return_date: String(inserted.requested_return_date ?? ""),
    notes: inserted.notes ? String(inserted.notes) : null,
    status: "pending",
    reviewed_by: null,
    reviewed_at: null,
    admin_note: null,
    library_card_id: null,
    created_at: String(inserted.created_at ?? ""),
    updated_at: String(inserted.updated_at ?? ""),
    book: {
      id: Number(book.id),
      catalog_code: resolveCatalogCode(Number(book.id), book.catalog_code, callNumber),
      call_number: callNumber,
      title: cleanDecryptedCatalog(book.title, `Catalog Volume #${book.id}`),
      author: cleanDecryptedCatalog(book.author, "Library Author"),
      isbn: cleanDecryptedCatalog(book.isbn, ""),
      shelf_location: shelfLocation,
      available_copies: availableCopies,
      total_copies: totalCopies,
      is_borrowable: book.is_borrowable !== false,
      thumbnail_url: String(book.thumbnail_url ?? ""),
    },
    assigned_copy: null,
  };

  return { ok: true, request: requestItem };
}

/**
 * Cancels the authenticated patron's own pending borrow request.
 */
export async function cancelPatronBorrowRequest(
  supabase: SupabaseClient,
  session: SessionPayload,
  requestId: number
): Promise<{ ok: true; id: number; status: "cancelled" }> {
  await verifyRepositoryActor(
    supabase,
    session.userId,
    ["user"],
    session.sessionToken
  );

  const { data: existing, error: fetchErr } = await supabase
    .from("borrow_requests")
    .select("id, user_id, book_id, status")
    .eq("id", requestId)
    .eq("user_id", session.userId)
    .maybeSingle();

  if (fetchErr) {
    throw mapDatabaseError(fetchErr, "Failed to look up borrow request.");
  }
  if (!existing) {
    throw new NotFoundError("Borrow request not found.");
  }
  if (existing.status !== "pending") {
    throw new ConflictError("Only pending borrow requests can be cancelled.");
  }

  const { data: updated, error: updateErr } = await supabase
    .from("borrow_requests")
    .update({ status: "cancelled" })
    .eq("id", requestId)
    .eq("user_id", session.userId)
    .eq("status", "pending")
    .select("id")
    .maybeSingle();

  if (updateErr) {
    throw mapDatabaseError(updateErr, "Failed to cancel borrow request.");
  }
  if (!updated) {
    throw new ConflictError(
      "Borrow request status changed before it could be cancelled. Please refresh."
    );
  }

  await recordAuditEvent(
    {
      action: "cancel_borrow_request",
      resource: "borrow_requests",
      actorId: session.userId,
      targetId: requestId,
      actorRole: session.role,
      route: `/api/user/borrow-requests/${requestId}`,
      method: "PATCH",
      details: `book_id=${existing.book_id}`,
    },
    supabase
  );

  return { ok: true, id: requestId, status: "cancelled" };
}

/**
 * Lists borrow requests for staff review with server-side decrypted patron PII,
 * existing library card status, government/student flag, book metadata, and
 * available physical copies from `public.book_copies`.
 */
export async function listStaffBorrowRequests(
  supabase: SupabaseClient,
  staffUserId: number,
  query: StaffBorrowRequestsQueryInput,
  sessionToken?: string | null
): Promise<{
  ok: true;
  requests: StaffBorrowRequestItem[];
  pending_count: number;
  total: number;
}> {
  await verifyRepositoryActor(supabase, staffUserId, STAFF_ROLES, sessionToken);

  let listQuery = supabase
    .from("borrow_requests")
    .select(
      "id, user_id, book_id, copy_id, quantity, requested_return_date, notes, status, reviewed_by, reviewed_at, admin_note, library_card_id, created_at, updated_at"
    )
    .order("created_at", { ascending: false })
    .limit(query.limit);

  if (query.status !== "all") {
    listQuery = listQuery.eq("status", query.status);
  }

  const [listRes, pendingCountRes] = await Promise.all([
    listQuery,
    supabase
      .from("borrow_requests")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending"),
  ]);

  if (listRes.error) {
    throw mapDatabaseError(listRes.error, "Failed to load borrow requests queue.");
  }
  if (pendingCountRes.error) {
    throw mapDatabaseError(
      pendingCountRes.error,
      "Failed to count pending borrow requests."
    );
  }

  const pendingCount = pendingCountRes.count ?? 0;
  const rows = listRes.data ?? [];

  if (rows.length === 0) {
    return { ok: true, requests: [], pending_count: pendingCount, total: 0 };
  }

  const userIds = Array.from(
    new Set(rows.map((r) => Number(r.user_id)).filter((id) => id > 0))
  );
  const bookIds = Array.from(
    new Set(rows.map((r) => Number(r.book_id)).filter((id) => id > 0))
  );

  const [usersRes, cardsRes, booksRes, invRes, copiesRes] = await Promise.all([
    userIds.length > 0
      ? supabase
          .from("users")
          .select(
            "id, username, email_display, firstname, lastname, phone_number, city, province, school, occupation, is_government, is_active, is_approved"
          )
          .in("id", userIds)
      : Promise.resolve({ data: [], error: null }),
    userIds.length > 0
      ? supabase
          .from("library_cards")
          .select(
            "id, user_id, card_number, card_type_category, card_type, valid_until, date_issued, date_return"
          )
          .in("user_id", userIds)
          .eq("card_type_category", "member")
          .order("id", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
    bookIds.length > 0
      ? supabase
          .from("books")
          .select(
            "id, title, author, isbn, call_number, catalog_code, is_borrowable, thumbnail_url"
          )
          .in("id", bookIds)
      : Promise.resolve({ data: [], error: null }),
    bookIds.length > 0
      ? supabase
          .from("book_inventory")
          .select("book_id, volumes, available_copies, shelf_location")
          .in("book_id", bookIds)
      : Promise.resolve({ data: [], error: null }),
    bookIds.length > 0
      ? supabase
          .from("book_copies")
          .select(
            "id, book_id, accession_number, copy_number, condition, circulation_status, shelf_location"
          )
          .in("book_id", bookIds)
          .order("copy_number", { ascending: true })
          .order("id", { ascending: true })
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (usersRes.error) {
    throw mapDatabaseError(usersRes.error, "Failed to load patron profiles.");
  }
  if (cardsRes.error) {
    throw mapDatabaseError(cardsRes.error, "Failed to load patron library cards.");
  }
  if (booksRes.error) {
    throw mapDatabaseError(booksRes.error, "Failed to load requested book metadata.");
  }
  if (invRes.error) {
    throw mapDatabaseError(invRes.error, "Failed to load book inventory.");
  }
  if (copiesRes.error) {
    throw mapDatabaseError(copiesRes.error, "Failed to load physical book copies.");
  }

  const todayIso = getManilaTodayISO();

  // Map latest member library card per patron
  const latestCardByUser = new Map<
    number,
    {
      id: number;
      card_number: string;
      card_type: string;
      valid_until: string | null;
      is_expired: boolean;
      status: "active" | "expired";
    }
  >();
  for (const card of cardsRes.data ?? []) {
    const uid = Number(card.user_id);
    if (latestCardByUser.has(uid)) continue;
    const cid = Number(card.id);
    const expired = isCardExpired(card.valid_until, todayIso);
    latestCardByUser.set(uid, {
      id: cid,
      card_number:
        String(card.card_number ?? "").trim() ||
        `ICPL-CARD-${String(cid).padStart(5, "0")}`,
      card_type: String(card.card_type ?? "regular"),
      valid_until: card.valid_until ? String(card.valid_until) : null,
      is_expired: expired,
      status: expired ? "expired" : "active",
    });
  }

  // Server-side PII decryption for patrons
  const patronMap = new Map<number, NonNullable<StaffBorrowRequestItem["patron"]>>();
  for (const u of usersRes.data ?? []) {
    const uid = Number(u.id);
    const firstname = cleanDecryptedPii(u.firstname);
    const lastname = cleanDecryptedPii(u.lastname);
    const fullname = formatFullName(u.firstname, u.lastname);
    const email = resolveEmail(u.email_display, u.username);
    const phoneNumber = cleanDecryptedPii(u.phone_number);
    const city = cleanDecryptedPii(u.city);
    const province = cleanDecryptedPii(u.province);
    const address = [city, province].filter(Boolean).join(", ");
    const school = cleanDecryptedPii(u.school);
    const occupation = cleanDecryptedPii(u.occupation);
    const isGovernment = Boolean(u.is_government);
    const isStudent = school.length > 0;
    const patronCategory = isGovernment
      ? "Government Employee"
      : isStudent
        ? "Student"
        : "Regular Member";
    const card = latestCardByUser.get(uid) ?? null;

    patronMap.set(uid, {
      id: uid,
      firstname,
      lastname,
      fullname,
      email,
      username: email || String(u.username ?? ""),
      phone_number: phoneNumber,
      city,
      province,
      address,
      school,
      occupation,
      is_government: isGovernment,
      is_government_employee: isGovernment,
      is_student: isStudent,
      patron_category: patronCategory,
      is_active: Boolean(u.is_active),
      is_approved: Boolean(u.is_approved),
      has_library_card: card !== null,
      library_card_status: card ? card.status : "none",
      library_card_number: card ? card.card_number : null,
      library_card: card,
    });
  }

  const invByBook = new Map<
    number,
    { available: number; total: number; shelf_location: string }
  >();
  for (const inv of invRes.data ?? []) {
    const bid = Number(inv.book_id);
    const cur = invByBook.get(bid) ?? {
      available: 0,
      total: 0,
      shelf_location: "",
    };
    cur.available += Number(inv.available_copies ?? 0);
    cur.total += Number(inv.volumes ?? 0);
    if (!cur.shelf_location && inv.shelf_location) {
      cur.shelf_location = String(inv.shelf_location).trim();
    }
    invByBook.set(bid, cur);
  }

  const bookMap = new Map<number, BorrowRequestBookSummary>();
  for (const b of booksRes.data ?? []) {
    const bid = Number(b.id);
    const inv = invByBook.get(bid);
    const callNumber = String(b.call_number ?? "").trim();
    bookMap.set(bid, {
      id: bid,
      catalog_code: resolveCatalogCode(bid, b.catalog_code, callNumber),
      call_number: callNumber,
      title: cleanDecryptedCatalog(b.title, `Catalog Volume #${bid}`),
      author: cleanDecryptedCatalog(b.author, "Library Author"),
      isbn: cleanDecryptedCatalog(b.isbn, ""),
      shelf_location: inv?.shelf_location ?? "",
      available_copies: inv?.available ?? 0,
      total_copies: inv?.total ?? 0,
      is_borrowable: b.is_borrowable !== false,
      thumbnail_url: String(b.thumbnail_url ?? ""),
    });
  }

  const availableCopiesByBook = new Map<number, BorrowRequestCopyOption[]>();
  const copyById = new Map<
    number,
    { id: number; accession_number: string; copy_number: number; condition: string }
  >();

  for (const cp of copiesRes.data ?? []) {
    const cid = Number(cp.id);
    const bid = Number(cp.book_id);
    const condition = String(cp.condition ?? "Good");
    const status = String(cp.circulation_status ?? "Available");
    const accessionNumber = String(cp.accession_number ?? "");
    const copyNumber = Number(cp.copy_number ?? 1);
    const shelfLoc = String(cp.shelf_location ?? "").trim();

    copyById.set(cid, {
      id: cid,
      accession_number: accessionNumber,
      copy_number: copyNumber,
      condition,
    });

    if (status === "Available" && (condition === "Good" || condition === "Fair")) {
      const list = availableCopiesByBook.get(bid) ?? [];
      list.push({
        id: cid,
        accession_number: accessionNumber,
        copy_number: copyNumber,
        condition,
        shelf_location: shelfLoc,
      });
      availableCopiesByBook.set(bid, list);
    }
  }

  let requests: StaffBorrowRequestItem[] = rows.map((r) => {
    const uid = Number(r.user_id);
    const bid = Number(r.book_id);
    const cid = r.copy_id ? Number(r.copy_id) : null;

    return {
      id: Number(r.id),
      user_id: uid,
      book_id: bid,
      copy_id: cid,
      quantity: Number(r.quantity ?? 1),
      requested_return_date: String(r.requested_return_date ?? ""),
      notes: r.notes ? String(r.notes) : null,
      status: String(r.status ?? "pending") as StaffBorrowRequestItem["status"],
      reviewed_by: r.reviewed_by ? Number(r.reviewed_by) : null,
      reviewed_at: r.reviewed_at ? String(r.reviewed_at) : null,
      admin_note: r.admin_note ? String(r.admin_note) : null,
      library_card_id: r.library_card_id ? Number(r.library_card_id) : null,
      created_at: String(r.created_at ?? ""),
      updated_at: String(r.updated_at ?? ""),
      patron: patronMap.get(uid) ?? null,
      book: bookMap.get(bid) ?? null,
      available_physical_copies: availableCopiesByBook.get(bid) ?? [],
      assigned_copy: cid ? (copyById.get(cid) ?? null) : null,
    };
  });

  if (query.q) {
    const needle = query.q.toLowerCase();
    requests = requests.filter((item) => {
      const haystack = [
        String(item.id),
        item.patron?.fullname ?? "",
        item.patron?.email ?? "",
        item.patron?.phone_number ?? "",
        item.patron?.school ?? "",
        item.patron?.library_card_number ?? "",
        item.book?.title ?? "",
        item.book?.author ?? "",
        item.book?.catalog_code ?? "",
        item.book?.isbn ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(needle);
    });
  }

  return {
    ok: true,
    requests,
    pending_count: pendingCount,
    total: requests.length,
  };
}

/**
 * Rejects a pending borrow request with a required staff reason (`admin_note`),
 * sends a targeted patron notification, and records an audit event.
 */
export async function rejectStaffBorrowRequest(
  supabase: SupabaseClient,
  session: SessionPayload,
  requestId: number,
  adminNote: string
): Promise<{
  ok: true;
  id: number;
  status: "rejected";
  reviewed_by: number;
  reviewed_at: string;
  admin_note: string;
}> {
  await verifyRepositoryActor(
    supabase,
    session.userId,
    STAFF_ROLES,
    session.sessionToken
  );

  const { data: reqRow, error: fetchErr } = await supabase
    .from("borrow_requests")
    .select("id, user_id, book_id, status")
    .eq("id", requestId)
    .maybeSingle();

  if (fetchErr) {
    throw mapDatabaseError(fetchErr, "Failed to load borrow request.");
  }
  if (!reqRow) {
    throw new NotFoundError("Borrow request not found.");
  }
  if (reqRow.status !== "pending") {
    throw new ConflictError("This borrow request has already been processed.");
  }

  const reviewedAt = new Date().toISOString();
  const { data: updated, error: updateErr } = await supabase
    .from("borrow_requests")
    .update({
      status: "rejected",
      reviewed_by: session.userId,
      reviewed_at: reviewedAt,
      admin_note: adminNote,
    })
    .eq("id", requestId)
    .eq("status", "pending")
    .select("id")
    .maybeSingle();

  if (updateErr) {
    throw mapDatabaseError(updateErr, "Failed to reject borrow request.");
  }
  if (!updated) {
    throw new ConflictError(
      "This borrow request was updated concurrently. Please refresh."
    );
  }

  const { data: bookRow } = await supabase
    .from("books")
    .select("title")
    .eq("id", Number(reqRow.book_id))
    .maybeSingle();

  const bookTitle = cleanDecryptedCatalog(
    bookRow?.title,
    `Book #${reqRow.book_id}`
  );
  const author = await getStaffDisplayName(
    supabase,
    session.userId,
    session.role
  );

  const { error: notifErr } = await supabase.from("announcements").insert({
    title: `Borrow Request Declined: ${bookTitle}`.slice(0, 120),
    body: `Your borrow request for "${bookTitle}" was declined. Reason: ${adminNote}`.slice(
      0,
      1000
    ),
    category: "general",
    pinned: false,
    author,
    target_user_id: Number(reqRow.user_id),
  });

  if (notifErr) {
    // Non-fatal: request rejection already committed; log via audit details
    console.error("[borrow-requests] failed to insert rejection notification:", notifErr);
  }

  await recordAuditEvent(
    {
      action: "reject_borrow_request",
      resource: "borrow_requests",
      actorId: session.userId,
      targetId: requestId,
      actorRole: session.role,
      route: `/api/staff/borrow-requests/${requestId}/reject`,
      method: "POST",
      details: `patron_id=${reqRow.user_id} book_id=${reqRow.book_id}`,
    },
    supabase
  );

  return {
    ok: true,
    id: requestId,
    status: "rejected",
    reviewed_by: session.userId,
    reviewed_at: reviewedAt,
    admin_note: adminNote,
  };
}

/**
 * Atomically approves a pending borrow request via `approve_borrow_request_atomic`,
 * passing server-decrypted patron PII for member library card creation/reuse,
 * inserts a targeted patron approval notification, and records an audit event.
 */
export async function approveStaffBorrowRequest(
  supabase: SupabaseClient,
  session: SessionPayload,
  requestId: number,
  input: ApproveBorrowRequestInput
): Promise<{ ok: true; approval: ApproveBorrowRequestRpcResult }> {
  await verifyRepositoryActor(
    supabase,
    session.userId,
    STAFF_ROLES,
    session.sessionToken
  );

  const { data: reqRow, error: fetchErr } = await supabase
    .from("borrow_requests")
    .select("id, user_id, book_id, requested_return_date, status")
    .eq("id", requestId)
    .maybeSingle();

  if (fetchErr) {
    throw mapDatabaseError(fetchErr, "Failed to load borrow request.");
  }
  if (!reqRow) {
    throw new NotFoundError("Borrow request not found.");
  }
  if (reqRow.status !== "pending") {
    throw new ConflictError("This borrow request has already been processed.");
  }

  const dateReturn = input.date_return ?? String(reqRow.requested_return_date ?? "");
  const todayIso = getManilaTodayISO();
  if (!isIsoDate(dateReturn)) {
    throw new ValidationError("Return date must be a valid YYYY-MM-DD date.");
  }
  if (dateReturn < todayIso) {
    throw new ValidationError("Return date cannot be in the past.");
  }
  if (diffIsoDays(dateReturn, todayIso) > MAX_REQUEST_ADVANCE_DAYS) {
    throw new ValidationError(
      `Return date cannot exceed ${MAX_REQUEST_ADVANCE_DAYS} days from today.`
    );
  }

  // Decrypt patron PII server-side so library_cards creation receives clean values
  const [patronRes, bookRes] = await Promise.all([
    supabase
      .from("users")
      .select("id, firstname, lastname, phone_number, city, province")
      .eq("id", Number(reqRow.user_id))
      .maybeSingle(),
    supabase
      .from("books")
      .select("id, title")
      .eq("id", Number(reqRow.book_id))
      .maybeSingle(),
  ]);

  if (patronRes.error) {
    throw mapDatabaseError(patronRes.error, "Failed to load patron profile.");
  }
  if (!patronRes.data) {
    throw new NotFoundError("Patron account was not found.");
  }

  const fullName = formatFullName(
    patronRes.data.firstname,
    patronRes.data.lastname
  );
  const borrowerName = fullName && fullName !== "—" ? fullName : null;
  const phoneNumber = cleanDecryptedPii(patronRes.data.phone_number) || null;
  const city = cleanDecryptedPii(patronRes.data.city);
  const province = cleanDecryptedPii(patronRes.data.province);
  const address = [city, province].filter(Boolean).join(", ") || null;

  const { data: rpcData, error: rpcErr } = await supabase.rpc(
    "approve_borrow_request_atomic",
    {
      p_request_id: requestId,
      p_reviewed_by: session.userId,
      p_copy_id: input.copy_id ?? null,
      p_date_return: dateReturn,
      p_admin_note: input.admin_note ?? null,
      p_borrower_name: borrowerName,
      p_phone_number: phoneNumber,
      p_address: address,
    }
  );

  if (rpcErr) {
    const msg = String(rpcErr.message ?? "");
    const code = String(rpcErr.code ?? "");
    if (msg.includes("BORROW_REQUEST_NOT_FOUND")) {
      throw new NotFoundError("Borrow request not found.");
    }
    if (msg.includes("BORROW_REQUEST_NOT_PENDING")) {
      throw new ConflictError("This borrow request has already been processed.");
    }
    if (msg.includes("INVALID_RETURN_DATE")) {
      throw new ValidationError("A valid return date is required.");
    }
    if (msg.includes("USER_NOT_FOUND")) {
      throw new NotFoundError("Patron account was not found.");
    }
    if (msg.includes("BOOK_NOT_FOUND")) {
      throw new NotFoundError("Requested book was not found.");
    }
    if (msg.includes("BOOK_NOT_BORROWABLE")) {
      throw new ValidationError(NON_BORROWABLE_MESSAGE);
    }
    if (msg.includes("COPY_NOT_FOUND")) {
      throw new NotFoundError("Selected physical book copy was not found.");
    }
    if (
      code === "23505" ||
      msg.includes("COPY_NOT_AVAILABLE") ||
      msg.includes("COPY_ALREADY_BORROWED")
    ) {
      throw new ConflictError(
        "The selected book copy is no longer available for borrowing."
      );
    }
    throw mapDatabaseError(
      rpcErr,
      "Failed to approve borrow request atomically."
    );
  }

  const rawResult = (Array.isArray(rpcData) ? rpcData[0] : rpcData) as
    | Record<string, unknown>
    | null;

  if (!rawResult || !rawResult.library_card_id) {
    throw mapDatabaseError(
      null,
      "Atomic borrow approval returned an unexpected result."
    );
  }

  const approval: ApproveBorrowRequestRpcResult = {
    request_id: Number(rawResult.request_id ?? requestId),
    library_card_id: Number(rawResult.library_card_id),
    library_card_book_id: Number(rawResult.library_card_book_id),
    book_id: Number(rawResult.book_id ?? reqRow.book_id),
    copy_id: Number(rawResult.copy_id),
    accession_number: String(rawResult.accession_number ?? ""),
    date_return: String(rawResult.date_return ?? dateReturn),
  };

  const bookTitle = cleanDecryptedCatalog(
    bookRes.data?.title,
    `Book #${approval.book_id}`
  );
  const author = await getStaffDisplayName(
    supabase,
    session.userId,
    session.role
  );
  const noteSuffix = input.admin_note ? ` Note from staff: ${input.admin_note}` : "";
  const copySuffix = approval.accession_number
    ? ` (Copy ${approval.accession_number})`
    : "";

  const { error: notifErr } = await supabase.from("announcements").insert({
    title: `Borrow Request Approved: ${bookTitle}`.slice(0, 120),
    body: `Your borrow request for "${bookTitle}"${copySuffix} has been approved. Please return the book on or before ${approval.date_return}.${noteSuffix}`.slice(
      0,
      1000
    ),
    category: "reminder",
    pinned: false,
    author,
    target_user_id: Number(reqRow.user_id),
  });

  if (notifErr) {
    console.error("[borrow-requests] failed to insert approval notification:", notifErr);
  }

  await recordAuditEvent(
    {
      action: "approve_borrow_request",
      resource: "borrow_requests",
      actorId: session.userId,
      targetId: requestId,
      actorRole: session.role,
      route: `/api/staff/borrow-requests/${requestId}/approve`,
      method: "POST",
      details: `patron_id=${reqRow.user_id} book_id=${approval.book_id} copy_id=${approval.copy_id} card_id=${approval.library_card_id} due=${approval.date_return}`,
    },
    supabase
  );

  return { ok: true, approval };
}
