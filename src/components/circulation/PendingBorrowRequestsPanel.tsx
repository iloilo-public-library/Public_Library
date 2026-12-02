"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardList,
  CreditCard,
  GraduationCap,
  Inbox,
  Loader2,
  Mail,
  MapPin,
  Phone,
  RefreshCw,
  Search,
  User,
  X,
  XCircle,
} from "lucide-react";
import { apiMutate } from "@/lib/api";
import type {
  CirculationToast,
  StaffBorrowRequestCopy,
  StaffBorrowRequestItem,
} from "./types";

export interface PendingBorrowRequestsPanelProps {
  requests: StaffBorrowRequestItem[];
  isLoading: boolean;
  error: unknown;
  canBorrow?: boolean;
  onRefresh: () => Promise<unknown> | void;
  onReviewAndAutoFill: (
    request: StaffBorrowRequestItem,
    selectedCopy: StaffBorrowRequestCopy | null
  ) => void;
  onToast: (message: string, tone?: CirculationToast["tone"]) => void;
}

function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString("en-PH", {
    timeZone: "Asia/Manila",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatCopyOptionLabel(cp: StaffBorrowRequestCopy): string {
  const parts: string[] = [];
  if (cp.accession_number) parts.push(cp.accession_number);
  else if (cp.copy_number) parts.push(`Copy #${cp.copy_number}`);
  else parts.push(`Copy ID #${cp.id}`);
  if (cp.condition) parts.push(cp.condition);
  if (cp.shelf_location) parts.push(cp.shelf_location);
  return parts.join(" · ");
}

interface PhysicalCopyComboboxProps {
  inputId: string;
  copies: StaffBorrowRequestCopy[];
  selectedCopy: StaffBorrowRequestCopy | null;
  onSelect: (copy: StaffBorrowRequestCopy) => void;
}

function PhysicalCopyCombobox({
  inputId,
  copies,
  selectedCopy,
  onSelect,
}: PhysicalCopyComboboxProps) {
  const selectedLabel = selectedCopy ? formatCopyOptionLabel(selectedCopy) : "";
  const [open, setOpen] = useState(false);
  const [inputValue, setInputValue] = useState(selectedLabel);
  const [isFiltering, setIsFiltering] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listboxId = `${inputId}-listbox`;

  useEffect(() => {
    if (!open) {
      setInputValue(selectedLabel);
      setIsFiltering(false);
    }
  }, [open, selectedLabel]);

  useEffect(() => {
    if (!open) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
        setInputValue(selectedLabel);
        setIsFiltering(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [open, selectedLabel]);

  const filteredCopies = useMemo(() => {
    if (!isFiltering) return copies;
    const q = inputValue.trim().toLowerCase();
    if (!q) return copies;
    return copies.filter((cp) => {
      const acc = cp.accession_number?.toLowerCase() ?? "";
      const copyNum = cp.copy_number ? String(cp.copy_number).toLowerCase() : "";
      const cond = cp.condition?.toLowerCase() ?? "";
      const shelf = cp.shelf_location?.toLowerCase() ?? "";
      const label = formatCopyOptionLabel(cp).toLowerCase();
      return (
        acc.includes(q) ||
        copyNum.includes(q) ||
        cond.includes(q) ||
        shelf.includes(q) ||
        label.includes(q)
      );
    });
  }, [copies, inputValue, isFiltering]);

  useEffect(() => {
    if (!open) return;
    const selectedIdx = filteredCopies.findIndex((cp) => cp.id === selectedCopy?.id);
    setActiveIndex(selectedIdx >= 0 ? selectedIdx : 0);
  }, [open, filteredCopies, selectedCopy?.id]);

  const handleSelectCopy = (cp: StaffBorrowRequestCopy) => {
    onSelect(cp);
    setInputValue(formatCopyOptionLabel(cp));
    setIsFiltering(false);
    setOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      if (filteredCopies.length > 0) {
        setActiveIndex((prev) => (prev + 1) % filteredCopies.length);
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      if (filteredCopies.length > 0) {
        setActiveIndex((prev) => (prev - 1 + filteredCopies.length) % filteredCopies.length);
      }
    } else if (e.key === "Enter" && open) {
      e.preventDefault();
      const chosen = filteredCopies[activeIndex] ?? filteredCopies[0];
      if (chosen) {
        handleSelectCopy(chosen);
      }
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      setOpen(false);
      setInputValue(selectedLabel);
      setIsFiltering(false);
    }
  };

  const displayValue = open ? inputValue : selectedLabel;

  return (
    <div ref={containerRef} className="brq-copy-combo">
      <div className="brq-copy-input-wrap">
        <Search className="h-3.5 w-3.5 brq-copy-search-icon" aria-hidden="true" />
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? listboxId : undefined}
          aria-activedescendant={
            open && filteredCopies[activeIndex]
              ? `${listboxId}-opt-${filteredCopies[activeIndex].id}`
              : undefined
          }
          className="bf-input brq-copy-input"
          value={displayValue}
          placeholder={selectedLabel || "Search accession #, condition, or shelf…"}
          onFocus={(e) => {
            setOpen(true);
            e.currentTarget.select();
          }}
          onClick={(e) => {
            if (!open) {
              setOpen(true);
              e.currentTarget.select();
            }
          }}
          onChange={(e) => {
            setInputValue(e.target.value);
            setIsFiltering(true);
            setOpen(true);
            setActiveIndex(0);
          }}
          onKeyDown={handleKeyDown}
        />
        <div className="brq-copy-controls">
          {open && inputValue && (
            <button
              type="button"
              className="brq-copy-clear"
              aria-label="Clear copy filter"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setInputValue("");
                setIsFiltering(true);
                setOpen(true);
                inputRef.current?.focus();
              }}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            className="brq-copy-toggle"
            aria-label={open ? "Close copy list" : "Show all available copies"}
            aria-expanded={open}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (open) {
                setOpen(false);
                setInputValue(selectedLabel);
                setIsFiltering(false);
              } else {
                setInputValue(selectedLabel);
                setIsFiltering(false);
                setOpen(true);
                inputRef.current?.focus();
              }
            }}
          >
            <ChevronDown className={`h-4 w-4 ${open ? "is-open" : ""}`} aria-hidden="true" />
          </button>
        </div>
      </div>

      {open && (
        <div
          id={listboxId}
          role="listbox"
          aria-label="Available physical copies"
          className="brq-copy-menu"
        >
          {filteredCopies.length === 0 ? (
            <div className="brq-copy-empty">
              <span>No matching physical copies for &ldquo;{inputValue}&rdquo;.</span>
            </div>
          ) : (
            filteredCopies.map((cp, idx) => {
              const isSelected = cp.id === selectedCopy?.id;
              const isActive = idx === activeIndex;
              const copyTitle =
                cp.accession_number ||
                (cp.copy_number ? `Copy #${cp.copy_number}` : `Copy ID #${cp.id}`);
              return (
                <button
                  key={cp.id}
                  id={`${listboxId}-opt-${cp.id}`}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`brq-copy-option ${isSelected ? "is-selected" : ""} ${
                    isActive ? "is-active" : ""
                  }`}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => handleSelectCopy(cp)}
                >
                  <div className="brq-copy-option-main">
                    <span className="brq-copy-option-code">{copyTitle}</span>
                    <span className="brq-copy-option-meta">
                      {[cp.condition, cp.shelf_location].filter(Boolean).join(" · ") ||
                        "Available"}
                    </span>
                  </div>
                  {isSelected && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

export function PendingBorrowRequestsPanel({
  requests,
  isLoading,
  error,
  canBorrow = true,
  onRefresh,
  onReviewAndAutoFill,
  onToast,
}: PendingBorrowRequestsPanelProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCopyByReqId, setSelectedCopyByReqId] = useState<Record<number, number>>({});
  const [refreshing, setRefreshing] = useState(false);

  const [rejectTarget, setRejectTarget] = useState<StaffBorrowRequestItem | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [rejectError, setRejectError] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);

  const rejectModalRef = useRef<HTMLDivElement>(null);
  const rejectReasonRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!rejectTarget) return;
    const prev = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    rejectReasonRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !rejecting) {
        e.preventDefault();
        setRejectTarget(null);
        return;
      }
      if (e.key === "Tab" && rejectModalRef.current) {
        const focusable = rejectModalRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (!rejectModalRef.current.contains(document.activeElement)) {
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
  }, [rejectTarget, rejecting]);

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return requests;
    return requests.filter((req) => {
      const patronName = req.patron?.fullname?.toLowerCase() ?? "";
      const patronEmail = req.patron?.email?.toLowerCase() ?? "";
      const patronUser = req.patron?.username?.toLowerCase() ?? "";
      const bookTitle = req.book?.title?.toLowerCase() ?? "";
      const bookAuthor = req.book?.author?.toLowerCase() ?? "";
      const catalogCode = req.book?.catalog_code?.toLowerCase() ?? "";
      return (
        String(req.id) === q ||
        patronName.includes(q) ||
        patronEmail.includes(q) ||
        patronUser.includes(q) ||
        bookTitle.includes(q) ||
        bookAuthor.includes(q) ||
        catalogCode.includes(q)
      );
    });
  }, [requests, searchQuery]);

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  const getSelectedCopy = (req: StaffBorrowRequestItem): StaffBorrowRequestCopy | null => {
    const copies = req.available_physical_copies ?? [];
    if (copies.length === 0) return null;
    const chosenId = selectedCopyByReqId[req.id];
    if (chosenId) {
      const match = copies.find((cp) => cp.id === chosenId);
      if (match) return match;
    }
    return copies[0] ?? null;
  };

  const openRejectModal = (req: StaffBorrowRequestItem) => {
    setRejectTarget(req);
    setRejectReason("");
    setRejectError(null);
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;
    const trimmed = rejectReason.trim();
    if (trimmed.length < 3) {
      setRejectError("Please provide a rejection reason (at least 3 characters).");
      return;
    }
    setRejecting(true);
    setRejectError(null);
    try {
      await apiMutate(`/api/staff/borrow-requests/${rejectTarget.id}/reject`, {
        method: "POST",
        body: { admin_note: trimmed },
      });
      await onRefresh();
      const patronLabel = rejectTarget.patron?.fullname || `User #${rejectTarget.user_id}`;
      setRejectTarget(null);
      setRejectReason("");
      onToast(`Borrow request #${rejectTarget.id} for ${patronLabel} was rejected.`, "info");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to reject borrow request.";
      setRejectError(msg);
      onToast(msg, "danger");
    } finally {
      setRejecting(false);
    }
  };

  const errorMessage =
    error instanceof Error ? error.message : error ? "Failed to load pending borrow requests." : null;

  return (
    <section
      id="bf-requests-panel"
      className="brq-panel no-print"
      aria-label="Pending Borrow Requests Queue"
    >
      {/* Queue Toolbar */}
      <div className="brq-toolbar">
        <div className="brq-toolbar-left">
          <div className="brq-toolbar-title">
            <ClipboardList className="h-4 w-4" aria-hidden="true" />
            <h2>Pending Borrow Requests</h2>
            <span className="brq-count-pill" aria-label={`${requests.length} pending requests`}>
              {requests.length}
            </span>
          </div>
          <p className="brq-toolbar-sub">
            Review patron requests and auto-fill the borrowing form with zero manual typing.
          </p>
        </div>

        <div className="brq-toolbar-actions">
          <div className="brq-search-wrap">
            <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter by patron, book, or catalog code…"
              aria-label="Filter pending borrow requests"
              className="brq-search-input"
            />
            {searchQuery && (
              <button
                type="button"
                className="bf-search-clear"
                onClick={() => setSearchQuery("")}
                aria-label="Clear filter"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
          <button
            type="button"
            className="bf-btn bf-btn-secondary"
            onClick={handleManualRefresh}
            disabled={isLoading || refreshing}
          >
            <RefreshCw
              className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* States */}
      {isLoading && requests.length === 0 ? (
        <div className="brq-empty-card" role="status" aria-live="polite">
          <Loader2 className="h-6 w-6 animate-spin" aria-hidden="true" />
          <p>Loading pending borrow requests…</p>
        </div>
      ) : errorMessage ? (
        <div className="bf-error" role="alert">
          <AlertCircle className="h-5 w-5" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      ) : filteredRequests.length === 0 ? (
        <div className="brq-empty-card">
          <Inbox className="h-8 w-8" aria-hidden="true" />
          <h3>{searchQuery ? "No matching pending requests" : "No pending borrow requests"}</h3>
          <p>
            {searchQuery
              ? "Try a different patron name, book title, or catalog code."
              : "All patron borrow requests have been reviewed."}
          </p>
        </div>
      ) : (
        <div className="brq-list">
          {filteredRequests.map((req) => {
            const patron = req.patron;
            const book = req.book;
            const copies = req.available_physical_copies ?? [];
            const selectedCopy = getSelectedCopy(req);
            const isNonBorrowable = book ? book.is_borrowable === false : false;
            const availableCount = book ? Number(book.available_copies ?? 0) : 0;
            const hasNoCopies = availableCount <= 0 && copies.length === 0;
            const canApproveThis = canBorrow && !!book && !isNonBorrowable && !hasNoCopies;

            const isGov = Boolean(patron?.is_government_employee || patron?.is_government);
            const isStudent = Boolean(patron?.is_student);

            return (
              <article key={req.id} className="brq-card">
                {/* Card Header */}
                <div className="brq-card-header">
                  <div className="brq-card-meta-left">
                    <span className="brq-req-id">Request #{req.id}</span>
                    <span className="brq-meta-sep" aria-hidden="true">·</span>
                    <span className="brq-meta-date">
                      Submitted {formatDateShort(req.created_at)}
                    </span>
                  </div>
                  <div className="brq-card-badges">
                    <span className="brq-badge brq-badge-due">
                      <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                      Requested return: {req.requested_return_date}
                    </span>
                    {patron?.library_card_status === "active" ? (
                      <span className="brq-badge brq-badge-success">
                        <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                        Active Card{patron.library_card_number ? ` · ${patron.library_card_number}` : ""}
                      </span>
                    ) : patron?.library_card_status === "expired" ? (
                      <span className="brq-badge brq-badge-warn">
                        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                        Expired Card
                      </span>
                    ) : (
                      <span className="brq-badge brq-badge-neutral">
                        <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                        New Card on Approval
                      </span>
                    )}
                  </div>
                </div>

                {/* Card Body: Patron + Book Grid */}
                <div className="brq-card-grid">
                  {/* Patron Details */}
                  <div className="brq-col">
                    <div className="brq-col-label">
                      <User className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Registered Patron</span>
                    </div>
                    <div className="brq-primary-title">
                      {patron?.fullname || `Patron #${req.user_id}`}
                    </div>
                    <div className="brq-tag-row">
                      {isGov && (
                        <span className="brq-tag brq-tag-accent">
                          <Building2 className="h-3 w-3" aria-hidden="true" />
                          Government Employee (LGU)
                        </span>
                      )}
                      {isStudent && (
                        <span className="brq-tag brq-tag-info">
                          <GraduationCap className="h-3 w-3" aria-hidden="true" />
                          Student{patron?.school ? ` · ${patron.school}` : ""}
                        </span>
                      )}
                      {!isGov && !isStudent && (
                        <span className="brq-tag brq-tag-neutral">
                          {patron?.patron_category || "Regular Patron"}
                        </span>
                      )}
                    </div>
                    <dl className="brq-kv-list">
                      {(patron?.email || patron?.username) && (
                        <div className="brq-kv-row">
                          <dt>
                            <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Account</span>
                          </dt>
                          <dd>
                            {patron.email || "—"}
                            {patron.username ? ` (@${patron.username})` : ""}
                          </dd>
                        </div>
                      )}
                      {patron?.phone_number && (
                        <div className="brq-kv-row">
                          <dt>
                            <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Phone</span>
                          </dt>
                          <dd>{patron.phone_number}</dd>
                        </div>
                      )}
                      {patron?.address && (
                        <div className="brq-kv-row">
                          <dt>
                            <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Address</span>
                          </dt>
                          <dd>{patron.address}</dd>
                        </div>
                      )}
                    </dl>
                  </div>

                  {/* Requested Book Details */}
                  <div className="brq-col">
                    <div className="brq-col-label">
                      <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Requested Book</span>
                    </div>
                    <div className="brq-primary-title">
                      {book?.title || `Book #${req.book_id}`}
                    </div>
                    <div className="brq-book-sub">
                      {book?.author || "Unknown Author"}
                      {book?.catalog_code ? ` · ${book.catalog_code}` : ""}
                      {book?.shelf_location ? ` · Shelf ${book.shelf_location}` : ""}
                    </div>

                    <div className="brq-tag-row">
                      {isNonBorrowable ? (
                        <span className="brq-badge brq-badge-danger">
                          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                          In-Library Use Only
                        </span>
                      ) : (
                        <span
                          className={`brq-badge ${
                            availableCount > 0 ? "brq-badge-success" : "brq-badge-danger"
                          }`}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          {availableCount} available
                          {book?.total_copies ? ` of ${book.total_copies}` : ""}
                        </span>
                      )}
                    </div>

                    {/* Physical Copy Searchable Dropdown */}
                    {copies.length > 0 ? (
                      <div className="brq-copy-picker">
                        <label htmlFor={`brq-copy-${req.id}`} className="brq-copy-label">
                          Physical Copy (Accession #) · {copies.length} available
                        </label>
                        <PhysicalCopyCombobox
                          inputId={`brq-copy-${req.id}`}
                          copies={copies}
                          selectedCopy={selectedCopy}
                          onSelect={(cp) =>
                            setSelectedCopyByReqId((prev) => ({
                              ...prev,
                              [req.id]: cp.id,
                            }))
                          }
                        />
                      </div>
                    ) : (
                      <div className="brq-copy-hint">
                        {isNonBorrowable
                          ? "Reference / In-Library Use Only titles cannot be borrowed outside."
                          : "No available physical accession copies found in book_copies."}
                      </div>
                    )}
                  </div>
                </div>

                {/* Patron Notes */}
                {req.notes && req.notes.trim().length > 0 && (
                  <div className="brq-notes">
                    <span className="brq-notes-label">Patron Note:</span>
                    <span>{req.notes}</span>
                  </div>
                )}

                {/* Card Actions */}
                <div className="brq-card-actions">
                  <button
                    type="button"
                    className="bf-btn bf-btn-danger"
                    onClick={() => openRejectModal(req)}
                  >
                    <XCircle className="h-4 w-4" aria-hidden="true" />
                    <span>Reject</span>
                  </button>
                  <button
                    type="button"
                    className="bf-btn bf-btn-primary"
                    disabled={!canApproveThis}
                    onClick={() => onReviewAndAutoFill(req, selectedCopy)}
                  >
                    <span>Review &amp; Auto-Fill Borrowing Form</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Reject Request Confirmation Modal */}
      {rejectTarget && (
        <div
          className="bf-modal-backdrop no-print"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget && !rejecting) setRejectTarget(null);
          }}
        >
          <div
            ref={rejectModalRef}
            className="bf-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="brq-reject-title"
            tabIndex={-1}
          >
            <form onSubmit={handleConfirmReject}>
              <div className="bf-modal-header">
                <h2
                  id="brq-reject-title"
                  style={{
                    margin: 0,
                    fontSize: "1.05rem",
                    fontWeight: 700,
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <XCircle className="h-5 w-5" aria-hidden="true" />
                  Reject Borrow Request #{rejectTarget.id}
                </h2>
                <button
                  type="button"
                  className="bf-modal-close"
                  onClick={() => setRejectTarget(null)}
                  disabled={rejecting}
                  aria-label="Close reject dialog"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              <div className="bf-modal-body">
                <p className="brq-reject-summary">
                  Rejecting request for{" "}
                  <strong>{rejectTarget.book?.title || `Book #${rejectTarget.book_id}`}</strong>{" "}
                  submitted by{" "}
                  <strong>
                    {rejectTarget.patron?.fullname || `Patron #${rejectTarget.user_id}`}
                  </strong>
                  . The patron will receive a notification with your reason.
                </p>
                <div className="bf-field-group">
                  <label htmlFor="brq-reject-reason" className="bf-label">
                    Reason for Rejection <span className="bf-required">*</span>
                  </label>
                  <textarea
                    ref={rejectReasonRef}
                    id="brq-reject-reason"
                    value={rejectReason}
                    onChange={(e) => {
                      setRejectReason(e.target.value);
                      if (rejectError) setRejectError(null);
                    }}
                    placeholder="Explain why this borrow request cannot be approved (min 3 characters)…"
                    rows={3}
                    required
                    minLength={3}
                    maxLength={500}
                    className="bf-input bf-textarea"
                  />
                </div>
                {rejectError && (
                  <div className="bf-error" role="alert" style={{ marginBottom: 0 }}>
                    <AlertCircle className="h-4 w-4" aria-hidden="true" />
                    <span>{rejectError}</span>
                  </div>
                )}
              </div>
              <div className="bf-modal-footer">
                <button
                  type="button"
                  className="bf-btn bf-btn-secondary"
                  onClick={() => setRejectTarget(null)}
                  disabled={rejecting}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="bf-btn bf-btn-danger"
                  disabled={rejecting || rejectReason.trim().length < 3}
                >
                  {rejecting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Rejecting…</span>
                    </>
                  ) : (
                    <span>Confirm Rejection</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
