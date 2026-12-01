"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  RotateCw,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  formatCardTypeLabel,
  formatPhp,
  getDaysOverdue,
  getManilaTodayISO,
} from "@/components/circulation/types";
import { ApiError, apiMutate } from "@/lib/api";

export interface BorrowedBookItem {
  id: number;
  card_id: number;
  book_id: number | null;
  book_title: string;
  book_author: string;
  book_isbn: string;
  quantity: number;
  date_issued: string | null;
  date_return: string | null;
  card_type_category: string;
  loan_status?: "borrowed" | "overdue" | "returned" | "lost" | "replacement_pending" | string;
  overdue_days?: number;
  fine_amount?: number;
  can_renew: boolean;
  renew_block_reason?: string | null;
  has_pending_renewal: boolean;
}

export interface BorrowedCardBookItem {
  id: number;
  card_id: number;
  book_id: number | null;
  book_title: string;
  book_author: string;
  book_isbn: string | null;
  quantity: number;
  loan_status?: string;
  fine_amount?: number;
  added_at?: string | null;
}

export interface BorrowedCardItem {
  id: number;
  card_type_category?: string;
  card_type?: string | null;
  fullname?: string | null;
  date_issued?: string | null;
  date_return?: string | null;
  valid_until?: string | null;
  renewal1_checked?: boolean;
  renewal1_date?: string | null;
  renewal2_checked?: boolean;
  renewal2_date?: string | null;
  is_returned?: boolean;
  has_replacement_pending?: boolean;
  loan_status?: string;
  overdue_days?: number;
  fine_amount?: number;
  has_pending_renewal?: boolean;
  can_renew?: boolean;
  renew_block_reason?: string | null;
  books?: BorrowedCardBookItem[];
}

export interface BorrowedResponse {
  ok: boolean;
  cards?: BorrowedCardItem[];
  borrowedBooks: BorrowedBookItem[];
}

export function formatManilaDate(value?: string | null): string {
  if (!value) return "—";
  const trimmed = value.trim();
  if (!trimmed) return "—";
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [y, m, d] = trimmed.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d, 12));
    return dt.toLocaleDateString("en-PH", {
      timeZone: "Asia/Manila",
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return trimmed;
  return parsed.toLocaleDateString("en-PH", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function getDueCountdownText(
  dateReturn?: string | null,
  apiOverdueDays?: number
): { label: string; isOverdue: boolean; isDueToday: boolean } {
  const todayISO = getManilaTodayISO();
  const computedOverdue = getDaysOverdue(dateReturn, todayISO);
  const overdueDays = Math.max(Number(apiOverdueDays ?? 0), computedOverdue);

  if (overdueDays > 0) {
    return {
      label: `${overdueDays} ${overdueDays === 1 ? "day" : "days"} overdue`,
      isOverdue: true,
      isDueToday: false,
    };
  }

  if (!dateReturn) {
    return { label: "No due date", isOverdue: false, isDueToday: false };
  }

  const due = dateReturn.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) {
    return { label: formatManilaDate(dateReturn), isOverdue: false, isDueToday: false };
  }

  if (due === todayISO) {
    return { label: "Due today", isOverdue: false, isDueToday: true };
  }

  const [dy, dm, dd] = due.split("-").map(Number);
  const [ty, tm, td] = todayISO.split("-").map(Number);
  const daysLeft = Math.round(
    (Date.UTC(dy, dm - 1, dd) - Date.UTC(ty, tm - 1, td)) / 86_400_000
  );

  if (daysLeft <= 0) {
    return { label: "Due today", isOverdue: false, isDueToday: true };
  }

  return {
    label: `${daysLeft} ${daysLeft === 1 ? "day" : "days"} left`,
    isOverdue: false,
    isDueToday: false,
  };
}

export function getRenewBlockLabel(reason?: string | null): string {
  switch (reason) {
    case "pending_renewal":
      return "Renewal pending staff approval";
    case "expired":
      return "Card expired — renew at the library";
    case "overdue":
      return "Overdue — please return at the library";
    case "unpaid_fines":
      return "Blocked by unpaid fines";
    case "max_renewals":
      return "Maximum renewals reached";
    case "reserved":
      return "Reserved by another patron";
    case "returned":
      return "Loan already returned";
    case "replacement_pending":
      return "Replacement pending staff review";
    default:
      return reason || "Not eligible for renewal";
  }
}

export function getRenewalsUsedCount(card?: BorrowedCardItem): number | null {
  if (!card) return null;
  if (
    typeof card.renewal1_checked !== "boolean" &&
    typeof card.renewal2_checked !== "boolean"
  ) {
    return null;
  }
  return (card.renewal1_checked ? 1 : 0) + (card.renewal2_checked ? 1 : 0);
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

function useModalFocusTrap(
  isOpen: boolean,
  onClose: () => void,
  canClose = true
) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    const previouslyFocused = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const focusFirst = () => {
      const container = containerRef.current;
      if (!container) return;
      const focusables = container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
      if (focusables.length > 0) {
        focusables[0].focus();
      } else {
        container.focus();
      }
    };

    const raf = window.requestAnimationFrame(focusFirst);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (canClose) {
          e.preventDefault();
          onClose();
        }
        return;
      }

      if (e.key !== "Tab") return;
      const container = containerRef.current;
      if (!container) return;
      const focusables = Array.from(
        container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
      );
      if (focusables.length === 0) {
        e.preventDefault();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === first || !container.contains(document.activeElement)) {
          e.preventDefault();
          last.focus();
        }
      } else if (
        document.activeElement === last ||
        !container.contains(document.activeElement)
      ) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);

    return () => {
      window.cancelAnimationFrame(raf);
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = prevOverflow;
      if (previouslyFocused && typeof previouslyFocused.focus === "function") {
        previouslyFocused.focus();
      }
    };
  }, [isOpen, onClose, canClose]);

  return containerRef;
}

interface RenewLoanModalProps {
  book: BorrowedBookItem | null;
  onClose: () => void;
  onSuccess: () => Promise<void> | void;
}

export function RenewLoanModal({ book, onClose, onSuccess }: RenewLoanModalProps) {
  const titleId = useId();
  const descId = useId();
  const reasonId = useId();
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [canRetry, setCanRetry] = useState(false);

  const isOpen = Boolean(book);
  const containerRef = useModalFocusTrap(isOpen, onClose, !submitting);

  useEffect(() => {
    if (book) {
      setReason("");
      setErrorMsg(null);
      setCanRetry(false);
    }
  }, [book]);

  if (!book) return null;

  const submitRenewal = async () => {
    setSubmitting(true);
    setErrorMsg(null);
    setCanRetry(false);

    const trimmedReason = reason.trim();
    const payload: Record<string, unknown> = {
      card_id: book.card_id,
      ...(trimmedReason ? { reason: trimmedReason } : {}),
    };

    try {
      await apiMutate("/api/user/renew", {
        method: "POST",
        body: payload,
      });
      await onSuccess();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 409) {
          setErrorMsg("You already have a pending renewal request for this loan.");
          setCanRetry(false);
        } else if (err.status === 429) {
          setErrorMsg(
            "Too many renewal attempts. Please wait a moment and try again."
          );
          setCanRetry(true);
        } else {
          setErrorMsg(
            err.message || "We could not submit your renewal request. Please try again."
          );
          setCanRetry(true);
        }
      } else {
        setErrorMsg("We could not submit your renewal request. Please try again.");
        setCanRetry(true);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose();
        }
      }}
    >
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        tabIndex={-1}
        className="w-full max-w-md rounded-2xl border border-white/15 bg-bg1 p-5 text-white shadow-2xl outline-none"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id={titleId} className="text-lg font-bold text-white">
              Request Renewal
            </h2>
            <p id={descId} className="mt-1 text-xs text-tl/80">
              Staff will review your request.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close renewal dialog"
            className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-xl border border-white/10 bg-white/5 text-white/75 transition hover:border-white/25 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent motion-reduce:transition-none disabled:cursor-not-allowed disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 rounded-xl border border-white/10 bg-white/[0.04] p-3.5">
          <p className="text-sm font-semibold text-white">{book.book_title}</p>
          <p className="mt-0.5 text-xs text-tl/80">{book.book_author}</p>
          <div className="mt-2.5 flex items-center gap-1.5 font-mono text-xs text-warn">
            <CalendarClock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Current Due Date: {formatManilaDate(book.date_return)}</span>
          </div>
        </div>

        <form
          className="mt-4 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submitRenewal();
          }}
        >
          <div>
            <label
              htmlFor={reasonId}
              className="mb-1.5 block text-xs font-semibold text-white/90"
            >
              Reason for Renewal (optional)
            </label>
            <textarea
              id={reasonId}
              rows={3}
              maxLength={500}
              value={reason}
              disabled={submitting}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Haven't finished reading, need more time for research…"
              className="w-full rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2.5 text-sm text-white placeholder:text-white/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60"
            />
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-danger/35 bg-danger/12 px-3.5 py-2.5 text-xs text-danger"
            >
              <span className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{errorMsg}</span>
              </span>
              {canRetry && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={submitting}
                  onClick={() => void submitRenewal()}
                  className="min-h-[44px]"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Retry
                </Button>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="secondary"
              disabled={submitting}
              onClick={onClose}
              className="min-h-[44px] focus-visible:ring-2 focus-visible:ring-accent"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="accent"
              disabled={submitting}
              className="min-h-[44px] focus-visible:ring-2 focus-visible:ring-accent"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              ) : (
                <RotateCw className="h-4 w-4" aria-hidden="true" />
              )}
              {submitting ? "Submitting…" : "Confirm Renewal"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface BorrowDetailsModalProps {
  book: BorrowedBookItem | null;
  card?: BorrowedCardItem;
  onClose: () => void;
}

export function BorrowDetailsModal({
  book,
  card,
  onClose,
}: BorrowDetailsModalProps) {
  const titleId = useId();
  const isOpen = Boolean(book);
  const containerRef = useModalFocusTrap(isOpen, onClose, true);

  if (!book) return null;

  const countdown = getDueCountdownText(book.date_return, book.overdue_days);
  const fineAmount = Number(book.fine_amount ?? card?.fine_amount ?? 0);
  const isOverdue = book.loan_status === "overdue" || countdown.isOverdue;
  const isReplacementPending =
    book.loan_status === "replacement_pending" || card?.has_replacement_pending;
  const isPendingRenewal =
    Boolean(book.has_pending_renewal) ||
    Boolean(card?.has_pending_renewal) ||
    book.renew_block_reason === "pending_renewal";
  const renewalsUsed = getRenewalsUsedCount(card);

  const renewalStatusText = isPendingRenewal
    ? "Renewal pending"
    : book.can_renew
      ? "Eligible for renewal"
      : getRenewBlockLabel(book.renew_block_reason);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-white/15 bg-bg1 p-5 text-white shadow-2xl outline-none"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id={titleId} className="text-lg font-bold text-white">
              Borrow Details
            </h2>
            <p className="mt-0.5 text-xs text-tl/75">
              Loan schedule, renewal status, and card information
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close borrow details dialog"
            className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-xl border border-white/10 bg-white/5 text-white/75 transition hover:border-white/25 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent motion-reduce:transition-none"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 rounded-xl border border-white/10 bg-white/[0.04] p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <h3 className="text-base font-bold text-white">{book.book_title}</h3>
              <p className="mt-0.5 text-xs text-tl/80">by {book.book_author}</p>
            </div>
            {isOverdue ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-danger/35 bg-danger/12 px-2.5 py-1 font-mono text-[0.7rem] font-semibold text-danger">
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                Overdue
              </span>
            ) : isReplacementPending ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-warn/35 bg-warn/12 px-2.5 py-1 font-mono text-[0.7rem] font-semibold text-warn">
                <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                Replacement Pending
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border border-accent2/30 bg-accent2/10 px-2.5 py-1 font-mono text-[0.7rem] font-semibold text-accent2">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                {book.loan_status === "borrowed" ? "Borrowed" : book.loan_status || "Active"}
              </span>
            )}
          </div>

          <dl className="mt-3 grid grid-cols-1 gap-2.5 border-t border-white/10 pt-3 text-xs sm:grid-cols-2">
            {book.book_isbn && (
              <div>
                <dt className="text-white/50">ISBN</dt>
                <dd className="mt-0.5 font-mono text-white/90">{book.book_isbn}</dd>
              </div>
            )}
            <div>
              <dt className="text-white/50">Quantity</dt>
              <dd className="mt-0.5 font-medium text-white">
                {book.quantity} {book.quantity === 1 ? "copy" : "copies"}
              </dd>
            </div>
            <div>
              <dt className="text-white/50">Accession / Copy Number</dt>
              <dd className="mt-0.5 text-tl/75">Not available yet</dd>
            </div>
            <div>
              <dt className="text-white/50">Fine Amount</dt>
              <dd
                className={`mt-0.5 font-mono font-semibold ${
                  fineAmount > 0 ? "text-danger" : "text-white/90"
                }`}
              >
                {formatPhp(fineAmount)}
              </dd>
            </div>
          </dl>
        </div>

        <dl className="mt-4 grid grid-cols-1 gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-4 text-xs sm:grid-cols-2">
          <div>
            <dt className="text-white/50">Date Borrowed</dt>
            <dd className="mt-0.5 font-medium text-white">
              {formatManilaDate(book.date_issued)}
            </dd>
          </div>
          <div>
            <dt className="text-white/50">Due Date</dt>
            <dd className="mt-0.5 font-medium text-white">
              {formatManilaDate(book.date_return)}
            </dd>
          </div>
          <div>
            <dt className="text-white/50">Time Remaining / Overdue</dt>
            <dd
              className={`mt-0.5 font-medium ${
                countdown.isOverdue
                  ? "text-danger"
                  : countdown.isDueToday
                    ? "text-warn"
                    : "text-accent2"
              }`}
            >
              {countdown.label}
            </dd>
          </div>
          <div>
            <dt className="text-white/50">Renewal Status</dt>
            <dd className="mt-0.5 flex items-center gap-1.5 font-medium text-white">
              {isPendingRenewal && (
                <Clock className="h-3.5 w-3.5 shrink-0 text-warn" aria-hidden="true" />
              )}
              <span>{renewalStatusText}</span>
            </dd>
          </div>
          <div>
            <dt className="text-white/50">Card Type</dt>
            <dd className="mt-0.5 font-medium text-white">
              {formatCardTypeLabel(card?.card_type)}
            </dd>
          </div>
          <div>
            <dt className="text-white/50">Card Validity</dt>
            <dd className="mt-0.5 font-medium text-white">
              {card?.valid_until ? formatManilaDate(card.valid_until) : "—"}
            </dd>
          </div>
        </dl>

        {(card?.renewal1_checked || card?.renewal2_checked || renewalsUsed !== null) && (
          <div className="mt-4 rounded-xl border border-white/10 bg-white/[0.03] p-4 text-xs">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-semibold text-white">Renewal History</h3>
              {renewalsUsed !== null && (
                <span className="font-mono text-white/70">
                  Renewals used: {renewalsUsed}
                </span>
              )}
            </div>
            {card?.renewal1_checked || card?.renewal2_checked ? (
              <ul className="mt-2.5 space-y-1.5 text-white/85">
                {card.renewal1_checked && (
                  <li className="flex items-center justify-between gap-2">
                    <span className="text-white/60">1st Renewal</span>
                    <span className="font-mono">
                      {formatManilaDate(card.renewal1_date)}
                    </span>
                  </li>
                )}
                {card.renewal2_checked && (
                  <li className="flex items-center justify-between gap-2">
                    <span className="text-white/60">2nd Renewal</span>
                    <span className="font-mono">
                      {formatManilaDate(card.renewal2_date)}
                    </span>
                  </li>
                )}
              </ul>
            ) : (
              <p className="mt-1.5 text-tl/75">No renewals recorded yet.</p>
            )}
          </div>
        )}

        <div className="mt-5 flex justify-end">
          <Button
            type="button"
            variant="secondary"
            onClick={onClose}
            className="min-h-[44px] focus-visible:ring-2 focus-visible:ring-accent"
          >
            <BookOpen className="h-4 w-4" aria-hidden="true" />
            Close
          </Button>
        </div>
      </div>
    </div>
  );
}
