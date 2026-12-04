"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import {
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  Hash,
  Heart,
  Layers,
  Lock,
  LogIn,
  MapPin,
  Send,
  User,
  X,
} from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { BorrowRequestModal } from "@/components/catalog/BorrowRequestModal";
import { swrPrivateConfig } from "@/lib/api";
import type { Book } from "@/types/library";

type CatalogBook = Book & { catalog_code?: string };

interface SessionStatusResponse {
  authenticated?: boolean;
  user?: { id: number; role: "admin" | "librarian" | "user"; email: string } | null;
}

interface PatronBorrowRequestsSummary {
  ok?: boolean;
  pending_book_ids?: number[];
}

interface BookDetailModalProps {
  book: CatalogBook | null;
  onClose: () => void;
  isAuthenticated?: boolean;
  isFavorite?: boolean;
  onToggleFavorite?: (bookId: number) => void;
  hasPendingRequest?: boolean;
  onBorrowRequested?: () => void;
}

export function BookDetailModal({
  book,
  onClose,
  isAuthenticated,
  isFavorite = false,
  onToggleFavorite,
  hasPendingRequest,
  onBorrowRequested,
}: BookDetailModalProps) {
  const [requestModalOpen, setRequestModalOpen] = useState(false);
  const [justRequested, setJustRequested] = useState(false);
  const prevFocusedRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setRequestModalOpen(false);
    setJustRequested(false);
  }, [book?.id]);

  const { data: sessionData } = useSWR<SessionStatusResponse>(
    book !== null && isAuthenticated === undefined ? "/api/auth/session" : null,
    swrPrivateConfig
  );

  const isSignedIn =
    isAuthenticated !== undefined ? isAuthenticated : Boolean(sessionData?.authenticated);
  const userRole = sessionData?.user?.role;
  const isMember = isAuthenticated === true || userRole === "user";

  const { data: borrowReqData, mutate: mutateBorrowReqs } =
    useSWR<PatronBorrowRequestsSummary>(
      book !== null && isMember && hasPendingRequest === undefined
        ? "/api/user/borrow-requests"
        : null,
      swrPrivateConfig
    );

  const isBorrowable = book ? book.is_borrowable !== false : true;
  const hasCopiesAvailable = book ? book.available_copies > 0 : false;
  const isPendingForBook = book
    ? justRequested ||
      (hasPendingRequest !== undefined
        ? hasPendingRequest
        : (borrowReqData?.pending_book_ids ?? []).includes(book.id))
    : false;

  const canRequestBorrow = isMember && isBorrowable && hasCopiesAvailable && !isPendingForBook;

  const borrowButtonLabel = !isBorrowable
    ? "In-Library Use Only — Cannot Be Taken Home"
    : isPendingForBook
      ? "Request Pending"
      : !hasCopiesAvailable
        ? "Currently Unavailable"
        : "Request to Borrow";

  const catalogCode = book?.catalog_code || book?.call_number || "—";

  const handleRequestSuccess = () => {
    setJustRequested(true);
    mutateBorrowReqs();
    onBorrowRequested?.();
  };

  return (
    <>
      <Dialog open={book !== null} onOpenChange={(open) => !open && onClose()}>
        <DialogContent
          onOpenAutoFocus={() => {
            if (typeof document !== "undefined" && document.activeElement instanceof HTMLElement) {
              prevFocusedRef.current = document.activeElement;
            }
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const target = prevFocusedRef.current;
            prevFocusedRef.current = null;
            if (target && target.isConnected) {
              target.focus();
            }
          }}
          className="flex max-h-[88vh] max-w-[680px] flex-col p-0"
        >
          {book && (
            <>
              <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
                <DialogTitle className="flex items-center gap-2 text-[0.95rem] font-bold text-accent">
                  <BookOpen className="h-4 w-4" /> Book Details
                  <span className="rounded-md border border-white/10 bg-white/5 px-2 py-0.5 font-mono text-[0.68rem] font-medium text-white/60">
                    #{book.id}
                  </span>
                </DialogTitle>
                <DialogDescription className="sr-only">
                  Detailed catalog metadata for {book.title}
                </DialogDescription>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close"
                  className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-white/10 bg-white/6 text-white/60 transition hover:bg-danger/15 hover:text-danger"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-6">
                <div className="flex flex-col gap-6 sm:flex-row">
                  {/* Cover */}
                  <div className="mx-auto w-[150px] shrink-0 overflow-hidden rounded-xl border border-white/10 bg-bg1 sm:mx-0">
                    {book.thumbnail_url ? (
                      <img
                        src={book.thumbnail_url}
                        alt={book.title}
                        className="aspect-[3/4] w-full object-cover"
                      />
                    ) : (
                      <div className="flex aspect-[3/4] w-full flex-col items-center justify-center gap-2 p-3 text-center">
                        <BookOpen className="h-8 w-8 text-accent/40" />
                        <span className="text-[0.72rem] text-white/50">No Cover</span>
                      </div>
                    )}
                  </div>

                  {/* Metadata */}
                  <div className="flex-1 space-y-3">
                    <div>
                      <h2 className="text-[1.2rem] font-bold leading-snug text-white">
                        {book.title}
                      </h2>
                      {book.subtitle && (
                        <p className="mt-0.5 text-[0.84rem] text-tl/75">{book.subtitle}</p>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2 text-[0.75rem]">
                      <span className="inline-flex items-center gap-1 rounded-md border border-accent/20 bg-accent/10 px-2.5 py-0.5 font-semibold text-accent">
                        <User className="h-3 w-3" /> {book.author || "Unknown Author"}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-md border border-white/12 bg-white/6 px-2.5 py-0.5 text-white/75">
                        <Layers className="h-3 w-3" /> {book.category || book.genre || "General"}
                      </span>
                      {!isBorrowable ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-warn/35 bg-warn/15 px-2.5 py-0.5 font-semibold text-warn">
                          <Lock className="h-3 w-3" /> In-Library Use Only
                        </span>
                      ) : (
                        <span
                          className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-0.5 font-semibold ${
                            book.available_copies > 0
                              ? "border-accent2/30 bg-accent2/15 text-accent2"
                              : "border-danger/30 bg-danger/15 text-danger"
                          }`}
                        >
                          {book.available_copies} / {book.total_copies} Copies Available
                        </span>
                      )}
                    </div>

                    {!isBorrowable && (
                      <div
                        role="note"
                        className="flex items-start gap-2.5 rounded-xl border border-warn/30 bg-warn/10 px-3.5 py-2.5 text-xs leading-relaxed text-tl"
                      >
                        <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" />
                        <p>
                          <span className="font-semibold text-warn">In-Library Use Only:</span>{" "}
                          Some library titles are not allowed to be borrowed outside the library or
                          brought home. This volume may only be read inside the library.
                        </p>
                      </div>
                    )}

                    {justRequested && (
                      <div
                        role="status"
                        className="flex items-start gap-2.5 rounded-xl border border-accent2/35 bg-accent2/10 px-3.5 py-2.5 text-xs leading-relaxed text-accent2"
                      >
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                        <div>
                          <p className="font-semibold">Borrow request submitted.</p>
                          <p className="mt-0.5 text-tl/85">
                            Library staff will review your request. Track its status in{" "}
                            <Link
                              href="/user/notifications"
                              onClick={onClose}
                              className="font-semibold text-accent underline underline-offset-2"
                            >
                              Notifications &amp; Requests
                            </Link>
                            .
                          </p>
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] p-3.5 text-[0.78rem]">
                      <div>
                        <span className="block text-[0.68rem] uppercase tracking-wider text-white/45">
                          Call / Catalog Code
                        </span>
                        <span className="font-mono font-medium text-white">{catalogCode}</span>
                      </div>
                      <div>
                        <span className="block text-[0.68rem] uppercase tracking-wider text-white/45">
                          Shelf Location
                        </span>
                        <span className="inline-flex items-center gap-1 text-white/85">
                          <MapPin className="h-3 w-3 text-accent/60" />
                          {book.shelf_location || "Main Stack"}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[0.68rem] uppercase tracking-wider text-white/45">
                          ISBN
                        </span>
                        <span className="inline-flex items-center gap-1 font-mono text-white">
                          <Hash className="h-3 w-3 text-accent/60" /> {book.isbn || "No ISBN"}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[0.68rem] uppercase tracking-wider text-white/45">
                          Publisher
                        </span>
                        <span className="text-white/85">{book.publisher || "—"}</span>
                      </div>
                      <div className="col-span-2">
                        <span className="block text-[0.68rem] uppercase tracking-wider text-white/45">
                          Published / Copyright
                        </span>
                        <span className="inline-flex items-center gap-1 text-white/85">
                          <Calendar className="h-3 w-3 text-accent/60" />{" "}
                          {book.published_date || book.copy_right || "—"}
                        </span>
                      </div>
                    </div>

                    {book.description && (
                      <div>
                        <span className="mb-1 block text-[0.72rem] font-bold uppercase tracking-wider text-white/45">
                          Description
                        </span>
                        <p className="text-[0.82rem] leading-relaxed text-tl/80">
                          {book.description}
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 px-6 py-4">
                <span className="text-[0.76rem] text-white/50">
                  {isSignedIn
                    ? isMember
                      ? !isBorrowable
                        ? "This volume is restricted to inside-library reading only."
                        : isPendingForBook
                          ? "You already have an active pending request for this title."
                          : hasCopiesAvailable
                            ? "Submit a borrow request for staff approval and desk pickup."
                            : "All copies are currently checked out."
                      : "Signed in with staff access."
                    : "Log in as a registered member to bookmark or request to borrow."}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="secondary" size="sm" onClick={onClose}>
                    Close
                  </Button>
                  {isSignedIn ? (
                    <>
                      {onToggleFavorite && (
                        <Button
                          variant={isFavorite ? "danger" : "secondary"}
                          size="sm"
                          onClick={() => onToggleFavorite(book.id)}
                        >
                          <Heart className={`h-3.5 w-3.5 ${isFavorite ? "fill-current" : ""}`} />
                          {isFavorite ? "Saved" : "Save"}
                        </Button>
                      )}
                      {isMember && (
                        <Button
                          variant={canRequestBorrow ? "accent" : "secondary"}
                          size="sm"
                          disabled={!canRequestBorrow}
                          onClick={() => setRequestModalOpen(true)}
                        >
                          {!isBorrowable ? (
                            <Lock className="h-3.5 w-3.5" />
                          ) : isPendingForBook ? (
                            <Clock className="h-3.5 w-3.5" />
                          ) : (
                            <Send className="h-3.5 w-3.5" />
                          )}
                          {borrowButtonLabel}
                        </Button>
                      )}
                    </>
                  ) : (
                    <Button variant="accent" size="sm" asChild>
                      <Link href="/login">
                        <LogIn className="h-3.5 w-3.5" /> Member Login
                      </Link>
                    </Button>
                  )}
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <BorrowRequestModal
        book={book}
        open={requestModalOpen}
        onClose={() => setRequestModalOpen(false)}
        onSuccess={handleRequestSuccess}
      />
    </>
  );
}
