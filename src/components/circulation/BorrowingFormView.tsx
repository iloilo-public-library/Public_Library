"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import useSWR from "swr";
import {
  AlertTriangle,
  BookOpen,
  Calendar,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  History,
  Image as ImageIcon,
  Loader2,
  Lock,
  Printer,
  RotateCcw,
  Search,
  ShieldCheck,
  Upload,
  UserCheck,
  UserPlus,
  X,
  Settings,
  AlertCircle,
  Clock,
  User,
  BookMarked,
} from "lucide-react";
import { StaffShell } from "@/components/layout/StaffShell";
import { apiMutate, swrPrivateConfig } from "@/lib/api";
import { PendingBorrowRequestsPanel } from "./PendingBorrowRequestsPanel";
import {
  CIRCULATION_POLICY,
  type ApproveBorrowRequestResponse,
  type CatalogBook,
  type CatalogBookCopy,
  type CirculationToast,
  type LibraryCardRow,
  type PickerMember,
  type StaffBorrowRequestCopy,
  type StaffBorrowRequestItem,
  type StaffBorrowRequestsResponse,
  addDaysToIsoDate,
  computeAutoValidUntil,
  formatPhp,
  getManilaLongDate,
  getManilaTodayISO,
} from "./types";
import "./circulation.css";

function BorrowRequestsTabSync({
  onTabChange,
}: {
  onTabChange: (view: "form" | "requests") => void;
}) {
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab");
  useEffect(() => {
    if (tabParam === "requests") {
      onTabChange("requests");
    }
  }, [tabParam, onTabChange]);
  return null;
}

interface SelectedBookEntry {
  key: string;
  book: CatalogBook;
  copy_id: number | null;
  accession_number?: string;
  quantity: number;
}

interface ReceiptBookItem {
  bookId: number;
  title: string;
  author: string;
  isbn: string;
  accessionNumber?: string;
  quantity: number;
}

interface ReceiptData {
  cardId: number;
  category: "member" | "borrower";
  fullname: string;
  dateIssued: string;
  dateReturn: string;
  cardType: string;
  validUntil: string;
  books: ReceiptBookItem[];
}

export interface BorrowingFormViewProps {
  role?: "admin" | "librarian";
  canBorrow?: boolean;
}

function isBorrowableCopy(cp: CatalogBookCopy): boolean {
  const statusOk = String(cp.circulation_status ?? "Available") === "Available";
  const cond = String(cp.condition ?? "Good");
  const condOk = cond === "Good" || cond === "Fair";
  return statusOk && condOk && cp.is_borrowable !== false;
}

function getAvailableCopyCount(b: CatalogBook): number {
  if (Array.isArray(b.copies) && b.copies.length > 0) {
    return b.copies.filter(isBorrowableCopy).length;
  }
  if (b.is_borrowable === false) return 0;
  return Math.max(0, Number(b.available_copies ?? 0));
}

function formatBorrowErrorMessage(raw: string): string {
  const lower = raw.toLowerCase();
  if (lower.includes("unpaid fine")) {
    return `Borrowing blocked: ${raw} Record payment or request an admin waiver before issuing a new loan.`;
  }
  if (lower.includes("maximum") || lower.includes("limit") || lower.includes("5 book")) {
    return `Borrowing limit reached: ${raw}`;
  }
  if (lower.includes("expired")) {
    return `Library card expired: ${raw}`;
  }
  return raw;
}

export function BorrowingFormView({
  role = "admin",
  canBorrow = true,
}: BorrowingFormViewProps = {}) {
  const todayISO = useMemo(() => getManilaTodayISO(), []);
  const todayLong = useMemo(() => getManilaLongDate(), []);
  const isAdmin = role === "admin";
  const isLibrarian = role === "librarian";
  const basePrefix = isLibrarian ? "/librarian" : "/admin";
  const borrowingFormHref = `${basePrefix}/library-cards`;
  const borrowHistoryHref = `${basePrefix}/records-returns`;

  const [activeView, setActiveView] = useState<"form" | "requests">("form");
  const [tab, setTab] = useState<"member" | "borrower">("member");

  const [activeBorrowRequest, setActiveBorrowRequest] = useState<StaffBorrowRequestItem | null>(null);
  const [requestReturnDate, setRequestReturnDate] = useState("");
  const [requestAdminNote, setRequestAdminNote] = useState("");
  const [requestSelectedCopyId, setRequestSelectedCopyId] = useState<number | null>(null);

  const [memberQuery, setMemberQuery] = useState("");
  const [debouncedMemberQ, setDebouncedMemberQ] = useState("");
  const [memberDropOpen, setMemberDropOpen] = useState(false);
  const [memberHighlight, setMemberHighlight] = useState(0);
  const [selectedMember, setSelectedMember] = useState<PickerMember | null>(null);

  const [firstname, setFirstname] = useState("");
  const [lastname, setLastname] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");

  const [bookQuery, setBookQuery] = useState("");
  const [debouncedBookQ, setDebouncedBookQ] = useState("");
  const [bookDropOpen, setBookDropOpen] = useState(false);
  const [bookHighlight, setBookHighlight] = useState(0);
  const [selectedBooks, setSelectedBooks] = useState<SelectedBookEntry[]>([]);

  const [cardType, setCardType] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [adminBackdate, setAdminBackdate] = useState(false);
  const [backdateIssued, setBackdateIssued] = useState(todayISO);
  const [backdateReason, setBackdateReason] = useState("");

  const [photoPath, setPhotoPath] = useState("");
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState("");
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  const [toast, setToast] = useState<CirculationToast | null>(null);

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const memberComboRef = useRef<HTMLDivElement>(null);
  const bookComboRef = useRef<HTMLDivElement>(null);
  const bookInputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const confirmModalRef = useRef<HTMLDivElement>(null);

  const effectiveIssueISO = isAdmin && adminBackdate && backdateIssued ? backdateIssued : todayISO;
  const expectedDueISO = useMemo(
    () => addDaysToIsoDate(effectiveIssueISO, CIRCULATION_POLICY.DEFAULT_LOAN_DAYS),
    [effectiveIssueISO]
  );
  const maxAllowedDueISO = useMemo(
    () => addDaysToIsoDate(effectiveIssueISO, CIRCULATION_POLICY.MAX_LOAN_DAYS),
    [effectiveIssueISO]
  );
  const [customDueDate, setCustomDueDate] = useState(() =>
    addDaysToIsoDate(todayISO, CIRCULATION_POLICY.DEFAULT_LOAN_DAYS)
  );
  const [dueDateTouched, setDueDateTouched] = useState(false);

  useEffect(() => {
    if (!dueDateTouched) {
      setCustomDueDate(expectedDueISO);
    }
  }, [expectedDueISO, dueDateTouched]);

  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        bookInputRef.current?.focus();
        if (bookQuery.trim()) setBookDropOpen(true);
      }
    };
    window.addEventListener("keydown", onGlobalKey);
    return () => window.removeEventListener("keydown", onGlobalKey);
  }, [bookQuery]);

  useEffect(() => {
    if (!confirmOpen) return;
    const prev = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    confirmModalRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) {
        e.preventDefault();
        setConfirmOpen(false);
        return;
      }
      if (e.key === "Tab" && confirmModalRef.current) {
        const focusable = confirmModalRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (!confirmModalRef.current.contains(document.activeElement) || document.activeElement === confirmModalRef.current) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
          return;
        }
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = prevOverflow;
      prev?.focus();
    };
  }, [confirmOpen, submitting]);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedMemberQ(memberQuery.trim()), 280);
    return () => window.clearTimeout(t);
  }, [memberQuery]);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedBookQ(bookQuery.trim().toLowerCase()), 280);
    return () => window.clearTimeout(t);
  }, [bookQuery]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (memberComboRef.current && !memberComboRef.current.contains(e.target as Node)) {
        setMemberDropOpen(false);
      }
      if (bookComboRef.current && !bookComboRef.current.contains(e.target as Node)) {
        setBookDropOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const showToast = useCallback((message: string, tone: CirculationToast["tone"] = "info") => {
    setToast({ id: Date.now(), message, tone });
  }, []);

  const {
    data: memberData,
    error: memberError,
    isLoading: memberLoading,
    isValidating: memberValidating,
  } = useSWR<{ ok?: boolean; users?: PickerMember[]; error?: string }>(
    tab === "member" && debouncedMemberQ.length > 0
      ? `/api/admin/users?role=member&mode=picker&limit=20&q=${encodeURIComponent(debouncedMemberQ)}`
      : null,
    swrPrivateConfig
  );

  const {
    data: booksData,
    error: baseBooksError,
    isLoading: baseBooksLoading,
    mutate: mutateBooks,
  } = useSWR<{ rows?: CatalogBook[] }>(
    "/api/admin/data?resource=books&pageSize=200",
    swrPrivateConfig
  );

  const {
    data: liveBooksData,
    error: liveBooksError,
    isLoading: liveBooksLoading,
  } = useSWR<{ rows?: CatalogBook[] }>(
    debouncedBookQ.length > 0
      ? `/api/admin/data?resource=books&pageSize=30&q=${encodeURIComponent(debouncedBookQ)}`
      : null,
    swrPrivateConfig
  );

  const { data: cardsData, mutate: mutateCards } = useSWR<{ rows?: LibraryCardRow[] }>(
    "/api/admin/data?resource=library_cards&pageSize=200",
    swrPrivateConfig
  );

  const {
    data: pendingRequestsData,
    error: pendingRequestsError,
    isLoading: pendingRequestsLoading,
    mutate: mutatePendingRequests,
  } = useSWR<StaffBorrowRequestsResponse>(
    "/api/staff/borrow-requests?status=pending",
    swrPrivateConfig
  );

  const pendingRequests = useMemo(
    () => pendingRequestsData?.requests ?? [],
    [pendingRequestsData?.requests]
  );
  const pendingRequestCount = Number(
    pendingRequestsData?.pending_count ?? pendingRequests.length
  );

  const trimmedMemberQ = memberQuery.trim();
  const memberSearchPending =
    trimmedMemberQ.length > 0 &&
    (trimmedMemberQ !== debouncedMemberQ ||
      memberLoading ||
      (memberValidating && !memberData && !memberError));
  const memberSearchError =
    memberError instanceof Error
      ? memberError.message
      : memberData?.ok === false
        ? memberData.error || "Failed to search members."
        : null;
  const memberResults = useMemo(() => memberData?.users ?? [], [memberData?.users]);
  const allBooks = useMemo(() => {
    const byId = new Map<number, CatalogBook>();
    for (const b of booksData?.rows ?? []) byId.set(b.id, b);
    for (const b of liveBooksData?.rows ?? []) byId.set(b.id, b);
    return Array.from(byId.values());
  }, [booksData?.rows, liveBooksData?.rows]);
  const trimmedBookQ = bookQuery.trim().toLowerCase();
  const booksLoading =
    (trimmedBookQ.length > 0 && trimmedBookQ !== debouncedBookQ) ||
    baseBooksLoading ||
    liveBooksLoading;
  const booksSearchError =
    liveBooksError instanceof Error
      ? liveBooksError.message
      : baseBooksError instanceof Error && allBooks.length === 0
        ? baseBooksError.message
        : null;

  const filteredBooks = useMemo(() => {
    if (!debouncedBookQ) return [];
    const cleanIdQ = debouncedBookQ.replace(/^#/, "");
    const numericMatch = /^\d+$/.test(cleanIdQ) ? cleanIdQ : "";
    return allBooks
      .filter(
        (b) =>
          (numericMatch && String(b.id) === numericMatch) ||
          (b.title || "").toLowerCase().includes(debouncedBookQ) ||
          (b.author || "").toLowerCase().includes(debouncedBookQ) ||
          (b.isbn || "").toLowerCase().includes(debouncedBookQ) ||
          (b.catalog_code || "").toLowerCase().includes(debouncedBookQ) ||
          (b.copies ?? []).some((cp) =>
            (cp.accession_number || "").toLowerCase().includes(debouncedBookQ)
          )
      )
      .slice(0, 25);
  }, [allBooks, debouncedBookQ]);

  const { memberBorrowedCount, memberUnpaidFine } = useMemo(() => {
    if (!selectedMember) return { memberBorrowedCount: 0, memberUnpaidFine: 0 };
    let activeCount = 0;
    let unpaidFine = 0;
    for (const c of cardsData?.rows ?? []) {
      if (c.user_id !== selectedMember.id) continue;
      if (!c.fine_waived && Number(c.fine_amount ?? 0) > 0) {
        unpaidFine += Number(c.fine_amount ?? 0);
      }
      if (c.is_returned) continue;
      const activeCardBooks = (c.books ?? []).filter((b) => {
        const ls = String(b.loan_status ?? "borrowed");
        return ls === "borrowed" || ls === "overdue";
      });
      if (activeCardBooks.length > 0) {
        activeCount += activeCardBooks.reduce((s, b) => s + Math.max(1, Number(b.quantity ?? 1) || 1), 0);
      } else if (c.status !== "lost") {
        activeCount += Math.max(0, Number(c.books_count ?? 0));
      }
    }
    return {
      memberBorrowedCount: activeCount,
      memberUnpaidFine: Number(unpaidFine.toFixed(2)),
    };
  }, [cardsData?.rows, selectedMember]);

  const memberBlockedReason = useMemo(() => {
    if (!selectedMember) return null;
    if (selectedMember.is_active === false) return "Member account is inactive.";
    if (selectedMember.is_approved === false) return "Member account is pending approval.";
    if (memberUnpaidFine >= CIRCULATION_POLICY.BLOCKING_UNPAID_FINE_PHP) {
      return `Member has ${formatPhp(memberUnpaidFine)} in unpaid fines. Settle or waive fines before issuing new books.`;
    }
    if (memberBorrowedCount >= CIRCULATION_POLICY.MAX_ACTIVE_BORROWS) {
      return `Member has reached the ${CIRCULATION_POLICY.MAX_ACTIVE_BORROWS}-book active borrow limit.`;
    }
    return null;
  }, [selectedMember, memberUnpaidFine, memberBorrowedCount]);

  const maxAddable = useMemo(() => {
    if (tab === "member" && selectedMember) {
      return Math.max(0, CIRCULATION_POLICY.MAX_ACTIVE_BORROWS - memberBorrowedCount);
    }
    return CIRCULATION_POLICY.MAX_ACTIVE_BORROWS;
  }, [tab, selectedMember, memberBorrowedCount]);

  const selectedTotalQty = useMemo(
    () => selectedBooks.reduce((sum, entry) => sum + entry.quantity, 0),
    [selectedBooks]
  );

  const getSelectedQtyForBook = useCallback(
    (bookId: number) =>
      selectedBooks
        .filter((entry) => entry.book.id === bookId)
        .reduce((s, entry) => s + entry.quantity, 0),
    [selectedBooks]
  );

  const stockProblemEntry = useMemo(() => {
    return selectedBooks.find((entry) => getSelectedQtyForBook(entry.book.id) > getAvailableCopyCount(entry.book)) ?? null;
  }, [selectedBooks, getSelectedQtyForBook]);

  const limitExceeded =
    (tab === "member"
      ? memberBorrowedCount + selectedTotalQty > CIRCULATION_POLICY.MAX_ACTIVE_BORROWS
      : selectedTotalQty > CIRCULATION_POLICY.MAX_ACTIVE_BORROWS);

  const handleSelectMember = (m: PickerMember) => {
    setSelectedMember(m);
    const parts = (m.fullname || "").trim().split(/\s+/);
    setFirstname(m.firstname || parts[0] || "");
    setLastname(m.lastname || parts.slice(1).join(" ") || "");
    setMemberQuery(m.fullname || `${m.firstname ?? ""} ${m.lastname ?? ""}`.trim());
    setMemberDropOpen(false);
    setFormError(null);
  };

  const handleClearMember = () => {
    setSelectedMember(null);
    setMemberQuery("");
    setFirstname("");
    setLastname("");
    setPhone("");
    setAddress("");
  };

  const handleAddBook = (b: CatalogBook, specificCopy?: CatalogBookCopy) => {
    if (b.is_borrowable === false) {
      showToast(`"${b.title}" is for In-Library Use Only and cannot be borrowed outside.`, "danger");
      return;
    }
    const avail = getAvailableCopyCount(b);
    if (avail <= 0) {
      showToast(`"${b.title}" has no borrowable copies available.`, "danger");
      return;
    }
    if (selectedTotalQty + 1 > maxAddable) {
      const msg =
        tab === "member" && selectedMember
          ? `Borrow limit exceeded: ${memberBorrowedCount} active + ${selectedTotalQty} selected reaches the ${CIRCULATION_POLICY.MAX_ACTIVE_BORROWS}-book limit.`
          : `Borrow limit exceeded: maximum ${CIRCULATION_POLICY.MAX_ACTIVE_BORROWS} books per card.`;
      setFormError(msg);
      showToast(msg, "danger");
      return;
    }
    const alreadyForBook = getSelectedQtyForBook(b.id);
    if (alreadyForBook + 1 > avail) {
      showToast(`All ${avail} borrowable copy/copies of "${b.title}" are already selected.`, "danger");
      return;
    }

    if (specificCopy?.id) {
      if (!isBorrowableCopy(specificCopy)) {
        showToast("This copy is not available or not in Good/Fair condition.", "danger");
        return;
      }
      const copyKey = `copy:${specificCopy.id}`;
      if (selectedBooks.some((e) => e.key === copyKey)) {
        showToast(`Copy ${specificCopy.accession_number || `#${specificCopy.id}`} is already selected.`, "info");
        return;
      }
      setSelectedBooks((prev) => [
        ...prev,
        {
          key: copyKey,
          book: b,
          copy_id: Number(specificCopy.id),
          accession_number: specificCopy.accession_number,
          quantity: 1,
        },
      ]);
    } else {
      const genericKey = `book:${b.id}`;
      setSelectedBooks((prev) => {
        const idx = prev.findIndex((e) => e.key === genericKey);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = { ...next[idx], quantity: next[idx].quantity + 1 };
          return next;
        }
        return [...prev, { key: genericKey, book: b, copy_id: null, quantity: 1 }];
      });
    }

    setBookQuery("");
    setBookDropOpen(false);
    setFormError(null);
  };

  const handleUpdateEntryQty = (key: string, nextQty: number) => {
    const safeNext = Math.max(1, Math.trunc(nextQty) || 1);
    setSelectedBooks((prev) =>
      prev.map((entry) => {
        if (entry.key !== key || entry.copy_id !== null) return entry;
        const otherTotal = prev
          .filter((e) => e.key !== key)
          .reduce((s, e) => s + e.quantity, 0);
        const otherSameBook = prev
          .filter((e) => e.key !== key && e.book.id === entry.book.id)
          .reduce((s, e) => s + e.quantity, 0);
        const capByStock = Math.max(1, getAvailableCopyCount(entry.book) - otherSameBook);
        const capByLimit = Math.max(1, maxAddable - otherTotal);
        return { ...entry, quantity: Math.min(safeNext, capByStock, capByLimit) };
      })
    );
  };

  const handleRemoveEntry = (key: string) => {
    setSelectedBooks((prev) => prev.filter((e) => e.key !== key));
  };

  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPhotoError(null);

    const allowed = new Set(["image/jpeg", "image/png", "image/webp"]);
    if (!allowed.has(file.type)) {
      setPhotoError("Invalid file type. Please choose a JPEG, PNG, or WebP image.");
      e.target.value = "";
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setPhotoError("Photo must be 2 MB or smaller.");
      e.target.value = "";
      return;
    }

    setPhotoUploading(true);
    try {
      const formData = new FormData();
      formData.append("folder", "card-photos");
      formData.append("file", file);

      const res = await fetch("/api/storage/upload", {
        method: "POST",
        credentials: "same-origin",
        body: formData,
      });
      const json = (await res.json()) as {
        ok?: boolean;
        path?: string;
        url?: string;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || "Failed to upload card photo.");
      }

      const storedPath = json.path || json.url || "";
      setPhotoPath(storedPath);
      setPhotoPreviewUrl(json.url || URL.createObjectURL(file));
      showToast("1×1 card photo uploaded.", "success");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Photo upload failed.";
      setPhotoError(msg);
      showToast(msg, "danger");
    } finally {
      setPhotoUploading(false);
      e.target.value = "";
    }
  };

  const handleClearPhoto = () => {
    setPhotoPath("");
    setPhotoPreviewUrl("");
    setPhotoError(null);
  };

  const handleReset = () => {
    handleClearMember();
    setSelectedBooks([]);
    setBookQuery("");
    setCardType("");
    setValidUntil("");
    setAdminBackdate(false);
    setBackdateIssued(todayISO);
    setBackdateReason("");
    setDueDateTouched(false);
    setCustomDueDate(addDaysToIsoDate(todayISO, CIRCULATION_POLICY.DEFAULT_LOAN_DAYS));
    setActiveBorrowRequest(null);
    setRequestReturnDate("");
    setRequestAdminNote("");
    setRequestSelectedCopyId(null);
    handleClearPhoto();
    setFormError(null);
    setReceipt(null);
  };

  const handleSwitchView = useCallback(
    (nextView: "form" | "requests") => {
      setActiveView(nextView);
      if (typeof window !== "undefined") {
        const targetUrl =
          nextView === "requests" ? `${borrowingFormHref}?tab=requests` : borrowingFormHref;
        window.history.replaceState(null, "", targetUrl);
      }
    },
    [borrowingFormHref]
  );

  const handleReviewAndAutoFill = useCallback(
    (req: StaffBorrowRequestItem, selectedCopy: StaffBorrowRequestCopy | null) => {
      const patron = req.patron;
      const book = req.book;
      const fullName =
        patron?.fullname ||
        `${patron?.firstname ?? ""} ${patron?.lastname ?? ""}`.trim() ||
        `Patron #${req.user_id}`;
      const nameParts = fullName.trim().split(/\s+/);
      const resolvedFirst = patron?.firstname || nameParts[0] || "";
      const resolvedLast = patron?.lastname || nameParts.slice(1).join(" ") || "";

      setActiveBorrowRequest(req);
      setTab("member");
      setSelectedMember({
        id: req.user_id,
        fullname: fullName,
        firstname: resolvedFirst,
        lastname: resolvedLast,
        email: patron?.email,
        is_active: patron?.is_active ?? true,
        is_approved: patron?.is_approved ?? true,
        library_card_number: patron?.library_card_number ?? null,
      });
      setMemberQuery(fullName);
      setFirstname(resolvedFirst);
      setLastname(resolvedLast);
      setPhone(patron?.phone_number ?? "");
      setAddress(patron?.address ?? "");

      const existingCardType = patron?.library_card?.card_type;
      const resolvedCardType =
        existingCardType === "city_govt" || existingCardType === "regular"
          ? existingCardType
          : patron?.is_government_employee || patron?.is_government
            ? "city_govt"
            : "regular";
      setCardType(resolvedCardType);
      setValidUntil(
        patron?.library_card?.valid_until || computeAutoValidUntil(resolvedCardType)
      );

      const effectiveCopy =
        selectedCopy ?? req.available_physical_copies?.[0] ?? null;
      setRequestSelectedCopyId(effectiveCopy?.id ?? null);

      if (book) {
        const catalogBook: CatalogBook = {
          id: book.id,
          title: book.title,
          author: book.author,
          isbn: book.isbn ?? "",
          category: "",
          thumbnail_url: book.thumbnail_url ?? "",
          available_copies: Number(book.available_copies ?? 0),
          total_copies: Number(book.total_copies ?? 0),
          catalog_code: book.catalog_code ?? undefined,
          call_number: book.call_number ?? undefined,
          is_borrowable: book.is_borrowable,
        };
        setSelectedBooks([
          {
            key: effectiveCopy ? `copy:${effectiveCopy.id}` : `book:${book.id}`,
            book: catalogBook,
            copy_id: effectiveCopy?.id ?? null,
            accession_number: effectiveCopy?.accession_number ?? undefined,
            quantity: 1,
          },
        ]);
      } else {
        setSelectedBooks([]);
      }

      setRequestReturnDate(req.requested_return_date || expectedDueISO);
      setRequestAdminNote("");
      setAdminBackdate(false);
      setBackdateIssued(todayISO);
      setBackdateReason("");
      setFormError(null);
      setReceipt(null);
      handleSwitchView("form");
      showToast(
        `Auto-filled borrowing form from Request #${req.id} (${fullName}).`,
        "info"
      );
    },
    [expectedDueISO, handleSwitchView, showToast, todayISO]
  );

  const handleDetachBorrowRequest = () => {
    handleReset();
    showToast("Detached borrow request. Form reset for manual entry.", "info");
  };

  const handleSwitchTab = (next: "member" | "borrower") => {
    if (activeBorrowRequest && next === "borrower") {
      setActiveBorrowRequest(null);
      setRequestReturnDate("");
      setRequestAdminNote("");
      setRequestSelectedCopyId(null);
    }
    setTab(next);
    setFormError(null);
    setMemberDropOpen(false);
    setBookDropOpen(false);
    if (next === "borrower") {
      setSelectedMember(null);
      setMemberQuery("");
    }
  };

  const handleOpenConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (tab === "member" && !selectedMember) {
      setFormError("Please search and select a registered member first.");
      return;
    }
    if (!firstname.trim() || !lastname.trim()) {
      setFormError("First name and last name are required.");
      return;
    }
    if (!activeBorrowRequest && !cardType) {
      setFormError("Please select a Card Type.");
      return;
    }
    if (activeBorrowRequest && (!requestReturnDate || !/^\d{4}-\d{2}-\d{2}$/.test(requestReturnDate))) {
      setFormError("Please select a valid return date for this borrow request.");
      return;
    }
    if (selectedBooks.length === 0) {
      setFormError("Please select at least one available book to borrow.");
      return;
    }
    if (stockProblemEntry) {
      const avail = getAvailableCopyCount(stockProblemEntry.book);
      setFormError(
        `Cannot register — requested quantity for "${stockProblemEntry.book.title}" exceeds available Good/Fair copies (${avail}).`
      );
      return;
    }
    if (limitExceeded) {
      setFormError(
        `Borrow limit exceeded: maximum ${CIRCULATION_POLICY.MAX_ACTIVE_BORROWS} active borrowed books allowed.`
      );
      return;
    }
    if (memberBlockedReason) {
      setFormError(memberBlockedReason);
      return;
    }
    if (isAdmin && adminBackdate) {
      if (!backdateIssued || backdateIssued > todayISO) {
        setFormError("Backdate issue date must be today or earlier.");
        return;
      }
      if (backdateReason.trim().length < 3) {
        setFormError("Admin backdating requires a reason (at least 3 characters).");
        return;
      }
    }
    setConfirmOpen(true);
  };

  const handleConfirmSubmit = async () => {
    if (selectedBooks.length === 0) return;
    setSubmitting(true);
    setFormError(null);
    try {
      if (activeBorrowRequest) {
        const primaryEntry = selectedBooks[0];
        const chosenCopyId = requestSelectedCopyId ?? primaryEntry.copy_id ?? null;
        const approveBody: Record<string, unknown> = {
          copy_id: chosenCopyId,
          date_return: requestReturnDate || expectedDueISO,
        };
        if (requestAdminNote.trim().length > 0) {
          approveBody.admin_note = requestAdminNote.trim();
        }

        const res = (await apiMutate(
          `/api/staff/borrow-requests/${activeBorrowRequest.id}/approve`,
          {
            method: "POST",
            body: approveBody,
          }
        )) as ApproveBorrowRequestResponse;

        await Promise.all([mutateCards(), mutateBooks(), mutatePendingRequests()]);
        setConfirmOpen(false);

        const approval = res.approval;
        const approvedRequestId = activeBorrowRequest.id;
        setReceipt({
          cardId: approval?.library_card_id ?? 0,
          category: "member",
          fullname: `${firstname.trim()} ${lastname.trim()}`.trim(),
          dateIssued: todayISO,
          dateReturn: approval?.date_return || requestReturnDate || expectedDueISO,
          cardType:
            cardType === "city_govt"
              ? "Iloilo City Government (LGU)"
              : "Regular / Student / Others",
          validUntil: validUntil.trim() || "—",
          books: [
            {
              bookId: approval?.book_id ?? primaryEntry.book.id,
              title: primaryEntry.book.title,
              author: primaryEntry.book.author,
              isbn: primaryEntry.book.isbn || "",
              accessionNumber:
                approval?.accession_number ?? primaryEntry.accession_number,
              quantity: 1,
            },
          ],
        });
        setActiveBorrowRequest(null);
        setRequestReturnDate("");
        setRequestAdminNote("");
        setRequestSelectedCopyId(null);
        showToast(
          `Borrow request #${approvedRequestId} approved and library card issued!`,
          "success"
        );
        return;
      }

      const bookIdsPayload = selectedBooks.map((entry) =>
        entry.copy_id
          ? { book_id: entry.book.id, copy_id: entry.copy_id, qty: 1 }
          : { book_id: entry.book.id, qty: entry.quantity }
      );

      const payload: Record<string, unknown> = {
        card_type_category: tab,
        user_id: tab === "member" ? selectedMember?.id ?? null : null,
        firstname: firstname.trim(),
        lastname: lastname.trim(),
        phone_number: phone.trim(),
        address: address.trim(),
        card_type: cardType,
        date_return: customDueDate || expectedDueISO,
        valid_until: validUntil.trim() || null,
        book_ids: bookIdsPayload,
      };
      if (photoPath) {
        payload.photo_path = photoPath;
      }
      if (isAdmin && adminBackdate) {
        payload.date_issued = backdateIssued;
        payload.backdate_reason = backdateReason.trim();
      }

      const res = (await apiMutate("/api/admin/data", {
        method: "POST",
        body: {
          resource: "library_cards",
          action: "create",
          payload,
        },
      })) as { ok?: boolean; id?: number; date_return?: string };

      await Promise.all([mutateCards(), mutateBooks()]);
      setConfirmOpen(false);
      setReceipt({
        cardId: res.id ?? 0,
        category: tab,
        fullname: `${firstname.trim()} ${lastname.trim()}`,
        dateIssued: effectiveIssueISO,
        dateReturn: res.date_return || customDueDate || expectedDueISO,
        cardType: cardType === "city_govt" ? "Iloilo City Government (LGU)" : "Regular / Student / Others",
        validUntil: validUntil.trim() || "—",
        books: selectedBooks.map((entry) => ({
          bookId: entry.book.id,
          title: entry.book.title,
          author: entry.book.author,
          isbn: entry.book.isbn || "",
          accessionNumber: entry.accession_number,
          quantity: entry.quantity,
        })),
      });
      showToast(
        tab === "member"
          ? "Member library card registered successfully!"
          : "Borrower library card registered successfully!",
        "success"
      );
    } catch (err) {
      setConfirmOpen(false);
      const rawMsg = err instanceof Error ? err.message : "Failed to register library card.";
      const friendly = formatBorrowErrorMessage(rawMsg);
      setFormError(friendly);
      showToast(friendly, "danger");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <StaffShell title={activeView === "requests" ? "Pending Borrow Requests" : "Borrowing Form"} role={role}>
      <Suspense fallback={null}>
        <BorrowRequestsTabSync onTabChange={setActiveView} />
      </Suspense>
      <div className="admin-circulation-page bf-modern">
        {/* Modern Header */}
        <header className="bf-header no-print">
          <div className="bf-header-left">
            <div className="bf-header-icon">
              <CreditCard className="h-6 w-6" aria-hidden="true" />
            </div>
            <div>
              <h1>
                {activeView === "requests"
                  ? "Pending Borrow Requests"
                  : "Borrowing Registration"}
              </h1>
              <p className="bf-subtitle">Dr. Graciano Lopez Jaena Learning Resource Center</p>
            </div>
          </div>
          <div className="bf-header-right">
            <nav className="circ-view-switch" aria-label="Borrow management views">
              <button
                type="button"
                onClick={() => handleSwitchView("form")}
                className={`circ-view-switch-link${activeView === "form" ? " active" : ""}`}
                aria-current={activeView === "form" ? "page" : undefined}
              >
                <CreditCard className="h-4 w-4" aria-hidden="true" />
                <span>Borrowing Form</span>
              </button>
              <button
                type="button"
                onClick={() => handleSwitchView("requests")}
                className={`circ-view-switch-link${activeView === "requests" ? " active" : ""}`}
                aria-current={activeView === "requests" ? "page" : undefined}
              >
                <ClipboardList className="h-4 w-4" aria-hidden="true" />
                <span>Pending Requests</span>
                {pendingRequestCount > 0 && (
                  <span
                    className="circ-view-switch-badge"
                    aria-label={`${pendingRequestCount} pending`}
                  >
                    {pendingRequestCount}
                  </span>
                )}
              </button>
              <Link href={borrowHistoryHref} className="circ-view-switch-link">
                <History className="h-4 w-4" aria-hidden="true" />
                <span>Borrow History</span>
              </Link>
            </nav>
            <div className="bf-date-display">
              {todayLong}
            </div>
            {activeView === "form" && (
              <div
                className="bf-mode-selector"
                role="tablist"
                aria-label="Registration type"
                onKeyDown={(e) => {
                  if (e.key === "ArrowRight" || e.key === "ArrowLeft" || e.key === "Home" || e.key === "End") {
                    e.preventDefault();
                    const next =
                      e.key === "Home"
                        ? "member"
                        : e.key === "End"
                          ? "borrower"
                          : tab === "member"
                            ? "borrower"
                            : "member";
                    handleSwitchTab(next);
                    document.getElementById(next === "member" ? "bf-tab-member" : "bf-tab-borrower")?.focus();
                  }
                }}
              >
                <button
                  id="bf-tab-member"
                  type="button"
                  role="tab"
                  aria-selected={tab === "member"}
                  aria-controls="bf-form-panel"
                  tabIndex={tab === "member" ? 0 : -1}
                  className={`bf-tab ${tab === "member" ? "active" : ""}`}
                  onClick={() => handleSwitchTab("member")}
                >
                  <UserCheck className="h-4 w-4" aria-hidden="true" />
                  <span>Member</span>
                </button>
                <button
                  id="bf-tab-borrower"
                  type="button"
                  role="tab"
                  aria-selected={tab === "borrower"}
                  aria-controls="bf-form-panel"
                  tabIndex={tab === "borrower" ? 0 : -1}
                  className={`bf-tab ${tab === "borrower" ? "active" : ""}`}
                  onClick={() => handleSwitchTab("borrower")}
                >
                  <UserPlus className="h-4 w-4" aria-hidden="true" />
                  <span>Borrower</span>
                </button>
              </div>
            )}
          </div>
        </header>

        {activeView === "requests" ? (
          <PendingBorrowRequestsPanel
            requests={pendingRequests}
            isLoading={pendingRequestsLoading}
            error={pendingRequestsError}
            canBorrow={canBorrow}
            onRefresh={() => mutatePendingRequests()}
            onReviewAndAutoFill={handleReviewAndAutoFill}
            onToast={showToast}
          />
        ) : (
          <>
            {/* Auto-Filled Borrow Request Banner */}
            {activeBorrowRequest && (
              <div className="brq-autofill-banner no-print" role="status" aria-live="polite">
                <div className="brq-autofill-info">
                  <div className="brq-autofill-title">
                    <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Auto-filled from registered patron profile</span>
                    <span className="brq-req-id">Request #{activeBorrowRequest.id}</span>
                  </div>
                  <p className="brq-autofill-sub">
                    Patron details are locked from the verified account. Confirm the physical copy and due date below to approve and issue atomically.
                  </p>
                </div>
                <button
                  type="button"
                  className="bf-btn bf-btn-secondary bf-btn-sm"
                  onClick={handleDetachBorrowRequest}
                  disabled={submitting}
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                  <span>Clear / Detach Request</span>
                </button>
              </div>
            )}

            {/* Contextual Member Search - Only shown for Member tab when not fulfilling a borrow request */}
            {tab === "member" && !activeBorrowRequest && (
          <div className="bf-member-search no-print">
            <div className="bf-search-header">
              <Search className="h-4 w-4" aria-hidden="true" />
              <span>Find Registered Member</span>
            </div>
            <div className="bf-combo" ref={memberComboRef}>
              <div className="bf-search-input-wrapper">
                <Search className="h-4 w-4 shrink-0" style={{ color: "var(--circ-accent)" }} aria-hidden="true" />
                <input
                  id="bf-member-search"
                  name="member_search"
                  type="text"
                  role="combobox"
                  aria-expanded={memberDropOpen && trimmedMemberQ.length > 0}
                  aria-autocomplete="list"
                  aria-controls="bf-member-listbox"
                  aria-activedescendant={
                    memberDropOpen && memberResults[memberHighlight]
                      ? `bf-member-opt-${memberResults[memberHighlight].id}`
                      : undefined
                  }
                  aria-label="Search registered members by name"
                  value={memberQuery}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setMemberQuery(nextVal);
                    setMemberDropOpen(nextVal.trim().length > 0);
                    setMemberHighlight(0);
                  }}
                  onFocus={() => {
                    if (memberQuery.trim().length > 0) setMemberDropOpen(true);
                  }}
                  onKeyDown={(e) => {
                    if (!memberDropOpen) return;
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      setMemberHighlight((i) => Math.min(Math.max(0, memberResults.length - 1), i + 1));
                    } else if (e.key === "ArrowUp") {
                      e.preventDefault();
                      setMemberHighlight((i) => Math.max(0, i - 1));
                    } else if (e.key === "Enter" && memberResults[memberHighlight]) {
                      e.preventDefault();
                      handleSelectMember(memberResults[memberHighlight]);
                    } else if (e.key === "Escape") {
                      setMemberDropOpen(false);
                    }
                  }}
                  placeholder="Type first or last name to search…"
                />
                {(selectedMember || memberQuery) && (
                  <button
                    type="button"
                    onClick={handleClearMember}
                    aria-label="Clear selected member"
                    className="bf-search-clear"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </div>

              {memberDropOpen && trimmedMemberQ.length > 0 && (
                <div id="bf-member-listbox" className="bf-dropdown" role="listbox" aria-label="Member search results">
                  {memberSearchPending ? (
                    <div className="bf-dropdown-loading">
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Searching members…</span>
                    </div>
                  ) : memberSearchError ? (
                    <div className="bf-dropdown-error" role="alert">
                      <AlertCircle className="h-5 w-5" aria-hidden="true" />
                      <span>{memberSearchError}</span>
                    </div>
                  ) : memberResults.length === 0 ? (
                    <div className="bf-dropdown-empty">
                      <User className="h-5 w-5" aria-hidden="true" />
                      <span>No members found matching &ldquo;{debouncedMemberQ}&rdquo;</span>
                    </div>
                  ) : (
                    memberResults.map((m, idx) => (
                      <button
                        key={m.id}
                        id={`bf-member-opt-${m.id}`}
                        type="button"
                        role="option"
                        aria-selected={idx === memberHighlight}
                        className={`bf-dropdown-item ${idx === memberHighlight ? "highlighted" : ""}`}
                        onClick={() => handleSelectMember(m)}
                      >
                        <div className="bf-dropdown-item-main">
                          <div className="bf-dropdown-item-name">{m.fullname}</div>
                          <div className="bf-dropdown-item-meta">
                            {m.library_card_number
                              ? `Card ${m.library_card_number}`
                              : `Member ID #${m.id}`}
                            <span className={`bf-status-dot ${m.is_active === false ? "inactive" : "active"}`} />
                            {m.is_active === false ? "Inactive" : "Active"}
                          </div>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            {selectedMember && (
              <div className={`bf-member-selected ${memberBlockedReason ? "blocked" : ""}`}>
                <div className="bf-member-selected-info">
                  <div className="bf-member-selected-name">
                    <UserCheck className="h-4 w-4" aria-hidden="true" />
                    <strong>{selectedMember.fullname}</strong>
                  </div>
                  <div className="bf-member-selected-details">
                    <span>Active borrowed: <strong>{memberBorrowedCount} / {CIRCULATION_POLICY.MAX_ACTIVE_BORROWS}</strong></span>
                    {memberUnpaidFine > 0 && (
                      <span className="bf-fine-warning">
                        <AlertCircle className="h-3 w-3" aria-hidden="true" />
                        Unpaid fines: {formatPhp(memberUnpaidFine)}
                      </span>
                    )}
                  </div>
                </div>
                {memberBlockedReason && (
                  <div className="bf-member-blocked">
                    <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                    <span>{memberBlockedReason}</span>
                  </div>
                )}
                <button type="button" className="bf-clear-btn" onClick={handleClearMember}>
                  <X className="h-4 w-4" aria-hidden="true" />
                  Clear
                </button>
              </div>
            )}
          </div>
        )}

        {/* Printable Receipt Success State */}
        {receipt && (
          <div
            className="bf-receipt no-print"
            role="status"
            aria-live="polite"
          >
            <div className="bf-receipt-header">
              <div className="bf-receipt-title">
                <CheckCircle2 className="h-5 w-5" style={{ color: "var(--circ-accent2)" }} aria-hidden="true" />
                <div>
                  <div style={{ fontWeight: 700, fontSize: "1rem" }}>
                    {receipt.category === "member" ? "Member" : "Borrower"} Registered — Card #{receipt.cardId}
                  </div>
                  <div style={{ fontSize: "0.85rem", color: "var(--circ-tl)" }}>
                    Iloilo City Public Library · Borrowing Slip
                  </div>
                </div>
              </div>
              <div className="bf-receipt-actions">
                <button type="button" className="bf-btn bf-btn-secondary" onClick={() => window.print()}>
                  <Printer className="h-4 w-4" aria-hidden="true" /> Print Receipt
                </button>
                <button type="button" className="bf-btn bf-btn-primary" onClick={handleReset}>
                  New Registration
                </button>
              </div>
            </div>

            <div className="bf-receipt-grid">
              <div className="bf-receipt-field"><strong>Cardholder:</strong> {receipt.fullname}</div>
              <div className="bf-receipt-field"><strong>Date Issued:</strong> {receipt.dateIssued}</div>
              <div className="bf-receipt-field"><strong>Due Date (Server):</strong> {receipt.dateReturn}</div>
              <div className="bf-receipt-field"><strong>Card Type:</strong> {receipt.cardType}</div>
              <div className="bf-receipt-field"><strong>Valid Until:</strong> {receipt.validUntil}</div>
              <div className="bf-receipt-field"><strong>Total Books:</strong> {receipt.books.reduce((s, b) => s + b.quantity, 0)}</div>
            </div>

            <div className="bf-receipt-books">
              <div className="bf-receipt-section-title">
                <BookMarked className="h-4 w-4" aria-hidden="true" />
                Borrowed Items
              </div>
              <ul>
                {receipt.books.map((item, idx) => (
                  <li key={`${item.bookId}-${item.accessionNumber ?? idx}`}>
                    <strong>#{item.bookId} · {item.title}</strong> ({item.author}) — ×{item.quantity}
                    {item.accessionNumber ? ` · Copy ${item.accessionNumber}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {formError && (
          <div
            className="bf-error no-print"
            role="alert"
            aria-live="assertive"
          >
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            <span>{formError}</span>
          </div>
        )}

        <div
          id="bf-form-panel"
          role="tabpanel"
          aria-labelledby={tab === "member" ? "bf-tab-member" : "bf-tab-borrower"}
        >
        <form
          onSubmit={handleOpenConfirm}
          className="no-print"
        >
          <div className="bf-form-layout">
            {/* LEFT COLUMN */}
            <aside className="bf-sidebar" aria-label="Member & Personal Information">
              <div className="bf-sidebar-card">
                <div className="bf-sidebar-card-header">
                  <User className="h-4 w-4" aria-hidden="true" />
                  <h2>Personal Information</h2>
                </div>
                <div className="bf-sidebar-card-body">
                  <div className="bf-field-group">
                    <label htmlFor="cf-fn" className="bf-label">First Name <span className="bf-required">*</span></label>
                    <input
                      id="cf-fn"
                      type="text"
                      value={firstname}
                      readOnly={tab === "member" || !!activeBorrowRequest}
                      onChange={(e) => setFirstname(e.target.value)}
                      placeholder="First name"
                      required
                      className="bf-input"
                    />
                  </div>
                  <div className="bf-field-group">
                    <label htmlFor="cf-ln" className="bf-label">Last Name <span className="bf-required">*</span></label>
                    <input
                      id="cf-ln"
                      type="text"
                      value={lastname}
                      readOnly={tab === "member" || !!activeBorrowRequest}
                      onChange={(e) => setLastname(e.target.value)}
                      placeholder="Last name"
                      required
                      className="bf-input"
                    />
                  </div>
                  {(!(isLibrarian && tab === "member") || !!activeBorrowRequest) && (
                    <>
                      <div className="bf-field-group">
                        <label htmlFor="cf-phone" className="bf-label">Phone Number</label>
                        <input
                          id="cf-phone"
                          type="text"
                          value={phone}
                          readOnly={!!activeBorrowRequest}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="e.g. 0912-345-6789"
                          className="bf-input"
                        />
                      </div>
                      <div className="bf-field-group">
                        <label htmlFor="cf-addr" className="bf-label">Address</label>
                        <input
                          id="cf-addr"
                          type="text"
                          value={address}
                          readOnly={!!activeBorrowRequest}
                          onChange={(e) => setAddress(e.target.value)}
                          placeholder="Home or office address"
                          className="bf-input"
                        />
                      </div>
                    </>
                  )}
                </div>
              </div>

              <div className="bf-sidebar-card">
                <div className="bf-sidebar-card-header">
                  <ImageIcon className="h-4 w-4" aria-hidden="true" />
                  <h2>1×1 Card Photo</h2>
                </div>
                <div className="bf-sidebar-card-body">
                  <input
                    ref={photoInputRef}
                    id="bf-card-photo"
                    name="card_photo"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handlePhotoChange}
                    aria-label="Upload 1x1 library card photo"
                    style={{ display: "none" }}
                  />

                  {photoPreviewUrl ? (
                    <div className="bf-photo-preview">
                      <img
                        src={photoPreviewUrl}
                        alt="1x1 Library card preview"
                        className="bf-photo-img"
                      />
                      <div className="bf-photo-actions">
                        <button
                          type="button"
                          className="bf-btn bf-btn-secondary bf-btn-sm"
                          disabled={photoUploading || submitting}
                          onClick={() => photoInputRef.current?.click()}
                        >
                          Replace
                        </button>
                        <button
                          type="button"
                          className="bf-btn bf-btn-danger bf-btn-sm"
                          disabled={photoUploading || submitting}
                          onClick={handleClearPhoto}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={photoUploading || submitting}
                      onClick={() => photoInputRef.current?.click()}
                      className="bf-photo-upload"
                    >
                      {photoUploading ? (
                        <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Upload className="h-5 w-5" aria-hidden="true" />
                      )}
                      <span>{photoUploading ? "Uploading photo…" : "Click to upload 1×1 ID photo"}</span>
                      <span className="bf-photo-hint">JPEG, PNG, or WebP · Max 2 MB</span>
                    </button>
                  )}

                  {photoError && (
                    <div className="bf-photo-error" role="alert">
                      {photoError}
                    </div>
                  )}
                </div>
              </div>
            </aside>

            {/* RIGHT COLUMN */}
            <div className="bf-main">
              {/* Books Section */}
              <section className="bf-section" aria-labelledby="books-heading">
                <div className="bf-section-header">
                  <h2 id="books-heading" className="bf-section-title">
                    <BookOpen className="h-5 w-5" aria-hidden="true" />
                    Books Borrowed
                  </h2>
                  <p className="bf-section-desc">Search by Book ID (#), title, author, ISBN, or scan accession/barcode (<kbd>⌘K</kbd>)</p>
                </div>

                <div className="bf-book-search">
                  {!activeBorrowRequest && (
                  <div className="bf-combo" ref={bookComboRef}>
                    <div className="bf-search-input-wrapper bf-book-search-wrapper">
                      <Search className="h-4 w-4 shrink-0" style={{ color: "var(--circ-accent2)" }} aria-hidden="true" />
                      <input
                        ref={bookInputRef}
                        id="bf-book-search"
                        name="book_search"
                        type="text"
                        role="combobox"
                        aria-expanded={bookDropOpen && trimmedBookQ.length > 0}
                        aria-autocomplete="list"
                        aria-controls="bf-book-listbox"
                        aria-activedescendant={
                          bookDropOpen && filteredBooks[bookHighlight]
                            ? `bf-book-opt-${filteredBooks[bookHighlight].id}`
                            : undefined
                        }
                        aria-label="Search books by ID, title, author, ISBN, or accession number"
                        value={bookQuery}
                        onChange={(e) => {
                          const nextVal = e.target.value;
                          setBookQuery(nextVal);
                          setBookDropOpen(nextVal.trim().length > 0);
                          setBookHighlight(0);
                        }}
                        onFocus={() => {
                          if (bookQuery.trim().length > 0) setBookDropOpen(true);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            const rawQ = bookQuery.trim().toLowerCase();
                            for (const b of allBooks) {
                              const matchedCopy = (b.copies ?? []).find(
                                (cp) =>
                                  (cp.accession_number || "").toLowerCase() === rawQ &&
                                  isBorrowableCopy(cp)
                              );
                              if (matchedCopy) {
                                handleAddBook(b, matchedCopy);
                                return;
                              }
                            }
                            const cleanIdQ = rawQ.replace(/^#/, "");
                            const exactBook = allBooks.find(
                              (b) =>
                                getAvailableCopyCount(b) > 0 &&
                                ((b.catalog_code || "").toLowerCase() === rawQ ||
                                  (/^\d+$/.test(cleanIdQ) && String(b.id) === cleanIdQ))
                            );
                            if (exactBook) {
                              handleAddBook(exactBook);
                              return;
                            }
                            const cleanIsbnQ = rawQ.replace(/[-\s]/g, "");
                            if (cleanIsbnQ.length >= 10) {
                              const isbnMatchesList = allBooks.filter((b) => {
                                if (getAvailableCopyCount(b) <= 0) return false;
                                const bIsbn = (b.isbn || "").trim().toLowerCase();
                                const bIsbnClean = bIsbn.replace(/[-\s]/g, "");
                                return bIsbn === rawQ || (bIsbnClean.length > 0 && bIsbnClean === cleanIsbnQ);
                              });
                              if (isbnMatchesList.length === 1) {
                                handleAddBook(isbnMatchesList[0]);
                                return;
                              }
                              if (isbnMatchesList.length > 1) {
                                setDebouncedBookQ(rawQ);
                                setBookDropOpen(true);
                                setBookHighlight(0);
                                showToast(
                                  "Multiple titles share this ISBN — select the exact Book #ID from the list.",
                                  "info"
                                );
                                return;
                              }
                            }
                            const picked = filteredBooks[bookHighlight];
                            if (picked && getAvailableCopyCount(picked) > 0) {
                              handleAddBook(picked);
                            }
                          } else if (e.key === "ArrowDown" && bookDropOpen) {
                            e.preventDefault();
                            setBookHighlight((i) => Math.min(Math.max(0, filteredBooks.length - 1), i + 1));
                          } else if (e.key === "ArrowUp" && bookDropOpen) {
                            e.preventDefault();
                            setBookHighlight((i) => Math.max(0, i - 1));
                          } else if (e.key === "Escape") {
                            setBookDropOpen(false);
                          }
                        }}
                        placeholder="Search Book ID (#), title, author, ISBN, or accession… (⌘K)"
                        className="bf-input bf-search-input"
                      />
                      <span className={`bf-search-count ${limitExceeded ? "warning" : ""}`}>
                        {selectedTotalQty} / {maxAddable}
                      </span>
                    </div>

                    {bookDropOpen && trimmedBookQ.length > 0 && (
                      <div id="bf-book-listbox" className="bf-dropdown bf-book-dropdown" role="listbox" aria-label="Book search results">
                        {booksLoading ? (
                          <div className="bf-dropdown-loading">
                            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                            <span>Searching books…</span>
                          </div>
                        ) : booksSearchError ? (
                          <div className="bf-dropdown-error" role="alert">
                            <AlertCircle className="h-5 w-5" aria-hidden="true" />
                            <span>{booksSearchError}</span>
                          </div>
                        ) : filteredBooks.length === 0 ? (
                          <div className="bf-dropdown-empty">
                            <BookOpen className="h-5 w-5" aria-hidden="true" />
                            <span>No books match your search</span>
                          </div>
                        ) : (
                          filteredBooks.map((b, idx) => {
                            const isInLibraryOnly = b.is_borrowable === false;
                            const avail = getAvailableCopyCount(b);
                            const outOfStock = isInLibraryOnly || avail <= 0;
                            const sampleAccessions = (b.copies ?? [])
                              .filter((cp) => String(cp.circulation_status ?? "Available") === "Available" && cp.accession_number)
                              .slice(0, 2)
                              .map((cp) => cp.accession_number)
                              .join(", ");
                            return (
                              <button
                                key={b.id}
                                id={`bf-book-opt-${b.id}`}
                                type="button"
                                role="option"
                                aria-selected={idx === bookHighlight}
                                disabled={outOfStock}
                                className={`bf-dropdown-item bf-book-dropdown-item ${idx === bookHighlight ? "highlighted" : ""} ${outOfStock ? "out-of-stock" : ""}`}
                                onClick={() => handleAddBook(b)}
                              >
                                <div className="bf-book-dropdown-info">
                                  <div className="bf-book-dropdown-title">{b.title}</div>
                                  <div className="bf-book-dropdown-meta">
                                    Book ID #{b.id} · {b.author}
                                    {b.isbn ? ` · ISBN: ${b.isbn}` : ""}
                                    {sampleAccessions ? ` · Copy: ${sampleAccessions}` : ""}
                                  </div>
                                </div>
                                <span className={`bf-book-dropdown-status ${outOfStock ? "out" : "in"}`}>
                                  {isInLibraryOnly
                                    ? "In-Library Use Only"
                                    : outOfStock
                                      ? "Out of stock"
                                      : `${avail} available`}
                                </span>
                              </button>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>
                  )}

                {selectedBooks.length > 0 && (
                  <div className="bf-selected-books" aria-live="polite">
                    <div className="bf-selected-books-header">
                      <h3 className="bf-selected-books-title">
                        <BookMarked className="h-4 w-4" aria-hidden="true" />
                        Selected Books ({selectedBooks.length})
                      </h3>
                      <span className="bf-selected-books-count">{selectedTotalQty} / {maxAddable} books</span>
                    </div>
                    <div className="bf-selected-books-list">
                      {selectedBooks.map((entry, idx) => (
                        <div key={entry.key} className="bf-selected-book-row">
                          <div className="bf-selected-book-info">
                            <div className="bf-selected-book-title">{entry.book.title}</div>
                            <div className="bf-selected-book-meta">
                              Book ID #{entry.book.id} · by {entry.book.author}
                              {entry.book.isbn ? ` · ISBN: ${entry.book.isbn}` : ""}
                              {entry.accession_number ? ` · Copy: ${entry.accession_number}` : ""}
                            </div>
                          </div>
                            <div className="bf-selected-book-controls">
                            {activeBorrowRequest ? (
                              activeBorrowRequest.available_physical_copies.length > 0 ? (
                                <select
                                  aria-label="Select physical accession copy"
                                  className="bf-input bf-select brq-copy-select"
                                  value={requestSelectedCopyId ?? ""}
                                  onChange={(e) => {
                                    const nextId = Number(e.target.value) || null;
                                    setRequestSelectedCopyId(nextId);
                                    const matched = activeBorrowRequest.available_physical_copies.find(
                                      (cp) => cp.id === nextId
                                    );
                                    setSelectedBooks((prev) =>
                                      prev.map((item, i) =>
                                        i === idx
                                          ? {
                                              ...item,
                                              copy_id: nextId,
                                              accession_number: matched?.accession_number ?? undefined,
                                            }
                                          : item
                                      )
                                    );
                                  }}
                                >
                                  {activeBorrowRequest.available_physical_copies.map((cp) => (
                                    <option key={cp.id} value={cp.id}>
                                      {cp.accession_number || `Copy #${cp.copy_number ?? cp.id}`}
                                      {cp.condition ? ` · ${cp.condition}` : ""}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <span className="brq-badge brq-badge-neutral">Auto-assign copy</span>
                              )
                            ) : (
                              <>
                                <div className="bf-qty-control">
                                  <label htmlFor={`qty-${entry.key}`} className="bf-qty-label">Qty</label>
                                  <input
                                    id={`qty-${entry.key}`}
                                    type="number"
                                    min={1}
                                    max={Math.max(1, entry.copy_id ? 1 : getAvailableCopyCount(entry.book))}
                                    value={entry.quantity}
                                    onChange={(e) => handleUpdateEntryQty(entry.key, Number(e.target.value) || 1)}
                                    className="bf-qty-input"
                                  />
                                </div>
                                <button
                                  type="button"
                                  className="bf-btn bf-btn-icon bf-btn-danger"
                                  aria-label={`Remove ${entry.book.title}`}
                                  onClick={() => handleRemoveEntry(entry.key)}
                                  disabled={submitting}
                                >
                                  <X className="h-4 w-4" aria-hidden="true" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                    {limitExceeded && (
                      <div className="bf-limit-warning">
                        <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                        <span>Borrow limit exceeded: maximum {CIRCULATION_POLICY.MAX_ACTIVE_BORROWS} active borrowed books allowed.</span>
                      </div>
                    )}
                  </div>
                )}

                {selectedBooks.length === 0 && (
                  <div className="bf-empty-state">
                    <BookOpen className="h-10 w-10" aria-hidden="true" />
                    <h3>No books selected</h3>
                    <p>Search above to add books to borrow</p>
                  </div>
                )}
              </div>
            </section>

              {/* Card & Dates Section */}
              <section className="bf-section" aria-labelledby="card-heading">
                <div className="bf-section-header">
                  <h2 id="card-heading" className="bf-section-title">
                    <Calendar className="h-5 w-5" aria-hidden="true" />
                    Card & Dates
                  </h2>
                  <p className="bf-section-desc">Issuance, due date, card type, and validity period (Asia/Manila timezone)</p>
                </div>

                <div className="bf-card-dates-grid">
                  <div className="bf-field-group bf-field-wide">
                    <label htmlFor="cf-issued" className="bf-label">Date Issued <span className="bf-required">*</span></label>
                    <input
                      id="cf-issued"
                      type="date"
                      value={effectiveIssueISO}
                      max={todayISO}
                      readOnly={!isAdmin}
                      onChange={
                        isAdmin
                          ? (e) => {
                              const nextIssued = e.target.value;
                              if (!nextIssued) return;
                              if (nextIssued < todayISO) {
                                setBackdateIssued(nextIssued);
                                setAdminBackdate(true);
                              } else {
                                setBackdateIssued(todayISO);
                                setAdminBackdate(false);
                              }
                            }
                          : undefined
                      }
                      required
                      className="bf-input"
                    />
                    {isAdmin ? (
                      <div className="bf-field-hint">
                        <Settings className="h-3 w-3" aria-hidden="true" />
                        {adminBackdate
                          ? "Admin backdating enabled (provide reason below)"
                          : "Editable · Selecting an earlier date enables backdate reason"}
                      </div>
                    ) : (
                      <div className="bf-field-hint">
                        <Clock className="h-3 w-3" aria-hidden="true" />
                        Today&apos;s date (Admin role required to change issue date)
                      </div>
                    )}
                  </div>

                  <div className="bf-field-group bf-field-wide">
                    <label htmlFor="cf-due" className="bf-label">
                      {activeBorrowRequest ? "Return Date (From Request)" : "Due Date"}{" "}
                      <span className="bf-required">*</span>
                    </label>
                    <input
                      id="cf-due"
                      type="date"
                      value={activeBorrowRequest ? requestReturnDate : customDueDate}
                      min={activeBorrowRequest ? todayISO : effectiveIssueISO}
                      max={
                        activeBorrowRequest
                          ? addDaysToIsoDate(todayISO, 30)
                          : maxAllowedDueISO
                      }
                      onChange={(e) => {
                        if (activeBorrowRequest) {
                          setRequestReturnDate(e.target.value);
                        } else {
                          setCustomDueDate(e.target.value);
                          setDueDateTouched(true);
                        }
                      }}
                      required
                      className="bf-input"
                    />
                    <div className="bf-field-hint">
                      <Clock className="h-3 w-3" aria-hidden="true" />
                      {activeBorrowRequest
                        ? `Pre-filled from patron's requested return date (${activeBorrowRequest.requested_return_date})`
                        : `Editable · Defaults to ${CIRCULATION_POLICY.DEFAULT_LOAN_DAYS} days from issuance (max ${CIRCULATION_POLICY.MAX_LOAN_DAYS} days)`}
                    </div>
                  </div>

                  {activeBorrowRequest && (
                    <div className="bf-field-group bf-field-wide">
                      <label htmlFor="cf-req-note" className="bf-label">
                        Approval Note (Optional)
                      </label>
                      <input
                        id="cf-req-note"
                        type="text"
                        value={requestAdminNote}
                        onChange={(e) => setRequestAdminNote(e.target.value)}
                        placeholder="Optional pickup instructions or note for the patron…"
                        maxLength={500}
                        className="bf-input"
                      />
                    </div>
                  )}

                  <div className="bf-field-group">
                    <label htmlFor="cf-ctype" className="bf-label">Card Type <span className="bf-required">*</span></label>
                    <select
                      id="cf-ctype"
                      value={cardType}
                      onChange={(e) => {
                        const val = e.target.value;
                        setCardType(val);
                        setValidUntil(computeAutoValidUntil(val));
                      }}
                      required
                      className="bf-input bf-select"
                    >
                      <option value="">— Select Card Type —</option>
                      <option value="city_govt">Iloilo City Government (LGU)</option>
                      <option value="regular">Regular / Student / Others</option>
                    </select>
                  </div>

                  <div className="bf-field-group">
                    <label htmlFor="cf-valid" className="bf-label">Valid Until</label>
                    <input
                      id="cf-valid"
                      type="text"
                      value={validUntil}
                      onChange={(e) => setValidUntil(e.target.value)}
                      placeholder="Auto-fills on card type selection"
                      className="bf-input"
                    />
                  </div>
                </div>

                {isAdmin && (
                  <div className="bf-admin-backdate">
                    <label className="bf-checkbox-label">
                      <input
                        id="bf-admin-backdate"
                        name="admin_backdate"
                        type="checkbox"
                        checked={adminBackdate}
                        onChange={(e) => setAdminBackdate(e.target.checked)}
                        className="bf-checkbox"
                      />
                      <span>Backdate issuance (Admin only)</span>
                    </label>
                    {adminBackdate && (
                      <div className="bf-backdate-fields">
                        <div className="bf-field-group">
                          <label htmlFor="cf-backdate" className="bf-label">Issue Date <span className="bf-required">*</span></label>
                          <input
                            id="cf-backdate"
                            type="date"
                            value={backdateIssued}
                            max={todayISO}
                            onChange={(e) => setBackdateIssued(e.target.value)}
                            required
                            className="bf-input"
                          />
                        </div>
                        <div className="bf-field-group">
                          <label htmlFor="cf-reason" className="bf-label">Reason <span className="bf-required">*</span></label>
                          <textarea
                            id="cf-reason"
                            value={backdateReason}
                            onChange={(e) => setBackdateReason(e.target.value)}
                            placeholder="Reason for backdating (min 3 characters)"
                            minLength={3}
                            required
                            rows={2}
                            className="bf-input bf-textarea"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="bf-validity-info">
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  <div>
                    <strong>Validity Period Rules</strong>
                    <ul>
                      <li><strong>LGU Card:</strong> Valid until retirement or separation from service</li>
                      <li><strong>Other users:</strong> Valid for One (1) Year from issuance</li>
                    </ul>
                  </div>
                </div>
              </section>
            </div>
          </div>

          {/* Form Actions */}
          <div className="bf-form-actions no-print">
            <button type="button" className="bf-btn bf-btn-secondary" onClick={handleReset} disabled={submitting}>
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              Clear Form
            </button>
            <button
              type="submit"
              className={`bf-btn bf-btn-primary ${tab === "member" ? "" : "bf-btn-success"}`}
              disabled={
                !canBorrow ||
                submitting ||
                selectedBooks.length === 0 ||
                limitExceeded ||
                !!stockProblemEntry ||
                !!memberBlockedReason ||
                (!activeBorrowRequest && !cardType) ||
                !firstname.trim() ||
                !lastname.trim()
              }
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Processing…
                </>
              ) : activeBorrowRequest ? (
                <>Approve &amp; Issue Borrow Request</>
              ) : (
                <>
                  {tab === "member" ? "Register Member" : "Register Borrower"}
                </>
              )}
            </button>
          </div>
        </form>
        </div>
          </>
        )}

        {/* Confirmation Modal */}
        {confirmOpen && selectedBooks.length > 0 && (
          <div
            className="bf-modal-backdrop no-print"
            role="presentation"
            onClick={(e) => {
              if (e.target === e.currentTarget && !submitting) setConfirmOpen(false);
            }}
          >
            <div
              ref={confirmModalRef}
              className="bf-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="bf-confirm-title"
              tabIndex={-1}
            >
              <div className="bf-modal-header">
                <h2 id="bf-confirm-title" style={{ margin: 0, fontSize: "1.1rem", fontWeight: 700, display: "flex", alignItems: "center", gap: 8 }}>
                  <CreditCard className="h-5 w-5" aria-hidden="true" />
                  {activeBorrowRequest
                    ? `Confirm Borrow Request Approval (#${activeBorrowRequest.id})`
                    : `Confirm ${tab === "member" ? "Member" : "Borrower"} Registration`}
                </h2>
                <button
                  type="button"
                  className="bf-modal-close"
                  onClick={() => setConfirmOpen(false)}
                  disabled={submitting}
                  aria-label="Close confirmation"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              <div className="bf-modal-body">
                <div className="bf-confirm-summary">
                  <div className="bf-confirm-row"><strong>Cardholder:</strong> {firstname} {lastname}</div>
                  <div className="bf-confirm-row">
                    <strong>Type:</strong>{" "}
                    {activeBorrowRequest
                      ? `Borrow Request #${activeBorrowRequest.id} (Atomic Approval)`
                      : tab === "member"
                        ? "Registered Member"
                        : "Walk-In Borrower"}
                  </div>
                  <div className="bf-confirm-row"><strong>Books:</strong> {selectedBooks.length} title{selectedBooks.length !== 1 ? "s" : ""} ({selectedTotalQty} volume{selectedTotalQty !== 1 ? "s" : ""})</div>
                  <div className="bf-confirm-row"><strong>Date Issued:</strong> {activeBorrowRequest ? effectiveIssueISO : effectiveIssueISO}</div>
                  <div className="bf-confirm-row"><strong>Due Date:</strong> {activeBorrowRequest ? requestReturnDate || expectedDueISO : customDueDate || expectedDueISO}</div>
                  <div className="bf-confirm-row"><strong>Card Type:</strong> {cardType === "city_govt" ? "LGU" : "Regular"}</div>
                  <div className="bf-confirm-row"><strong>Valid Until:</strong> {validUntil || "—"}</div>
                  {activeBorrowRequest && requestAdminNote.trim() && (
                    <div className="bf-confirm-row"><strong>Approval Note:</strong> {requestAdminNote.trim()}</div>
                  )}
                </div>
                <div className="bf-confirm-books">
                  <strong>Books to Borrow:</strong>
                  <ul>
                    {selectedBooks.map((entry, idx) => (
                      <li key={`${entry.key}-${idx}`}>
                        {entry.book.title} (×{entry.quantity})
                        {entry.accession_number ? ` — Copy: ${entry.accession_number}` : ""}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
              <div className="bf-modal-footer">
                <button type="button" className="bf-btn bf-btn-secondary" onClick={() => setConfirmOpen(false)} disabled={submitting}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="bf-btn bf-btn-primary"
                  onClick={handleConfirmSubmit}
                  disabled={submitting}
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Confirming…
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Confirm & Issue
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}

        {toast && (
          <div className={`bf-toast ${toast.tone}`} role="status" aria-live="polite">
            <span>{toast.message}</span>
          </div>
        )}
      </div>
    </StaffShell>
  );
}