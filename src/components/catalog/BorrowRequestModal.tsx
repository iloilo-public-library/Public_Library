"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { AlertTriangle, BookOpen, Calendar, MapPin, Send, X } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { apiMutate } from "@/lib/api";
import type { Book } from "@/types/library";

type CatalogBook = Book & { catalog_code?: string };

interface BorrowRequestModalProps {
  book: CatalogBook | null;
  open: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

function formatLocalIsoDate(daysFromToday: number): string {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() + daysFromToday);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function BorrowRequestModal({
  book,
  open,
  onClose,
  onSuccess,
}: BorrowRequestModalProps) {
  const minDate = formatLocalIsoDate(1);
  const defaultDate = formatLocalIsoDate(7);
  const maxDate = formatLocalIsoDate(30);

  const [returnDate, setReturnDate] = useState(defaultDate);
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const prevFocusedRef = useRef<HTMLElement | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setReturnDate(formatLocalIsoDate(7));
      setNotes("");
      setError(null);
      setSubmitting(false);
    }
  }, [open, book?.id]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!book || submitting) return;

    if (!returnDate) {
      setError("Please select your preferred return date.");
      return;
    }
    if (returnDate < minDate || returnDate > maxDate) {
      setError(`Return date must be between ${minDate} and ${maxDate}.`);
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await apiMutate("/api/user/borrow-requests", {
        method: "POST",
        body: {
          book_id: book.id,
          requested_return_date: returnDate,
          notes: notes.trim() ? notes.trim() : null,
        },
      });
      onSuccess?.();
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to submit borrow request. Please try again."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const catalogCode = book?.catalog_code || book?.call_number || "—";

  return (
    <Dialog open={open && book !== null} onOpenChange={(isOpen) => !isOpen && onClose()}>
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
        className="flex max-h-[88vh] max-w-[480px] flex-col p-0"
      >
        {book && (
          <form onSubmit={handleSubmit} className="flex flex-col">
            <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
              <DialogTitle className="flex items-center gap-2 text-[0.95rem] font-bold text-white">
                <BookOpen className="h-4 w-4 text-accent" />
                Request to Borrow
              </DialogTitle>
              <DialogDescription className="sr-only">
                Submit a borrow request for {book.title}
              </DialogDescription>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close borrow request dialog"
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-white/10 bg-white/6 text-white/60 transition hover:bg-danger/15 hover:text-danger"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 overflow-y-auto p-5">
              {/* Book Summary */}
              <div className="rounded-xl border border-white/10 bg-white/[0.04] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[0.7rem]">
                  <span className="font-mono font-semibold text-accent">
                    {catalogCode}
                  </span>
                  {book.shelf_location && (
                    <span className="inline-flex items-center gap-1 text-tl/75">
                      <MapPin className="h-3 w-3 text-accent/70" />
                      {book.shelf_location}
                    </span>
                  )}
                </div>
                <h3 className="mt-1 text-sm font-bold leading-snug text-white">
                  {book.title}
                </h3>
                <p className="mt-0.5 text-xs text-tl/75">
                  {book.author || "Unknown Author"}
                </p>
              </div>

              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-xs text-danger"
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {/* Return Date Picker */}
              <div>
                <label
                  htmlFor="borrow-request-return-date"
                  className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-white"
                >
                  <Calendar className="h-3.5 w-3.5 text-accent" />
                  Preferred Return Date
                </label>
                <input
                  id="borrow-request-return-date"
                  type="date"
                  required
                  min={minDate}
                  max={maxDate}
                  value={returnDate}
                  onChange={(e) => setReturnDate(e.target.value)}
                  className="w-full rounded-xl border border-white/15 bg-bg1 px-3.5 py-2.5 text-sm text-white focus:border-accent/60 focus:outline-none"
                />
                <p className="mt-1 text-[0.72rem] text-tl/70">
                  Defaults to 7 days from today. Library staff will confirm final due date upon approval.
                </p>
              </div>

              {/* Optional Short Notes */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label
                    htmlFor="borrow-request-notes"
                    className="text-xs font-semibold text-white"
                  >
                    Notes for Library Staff{" "}
                    <span className="font-normal text-tl/65">(optional)</span>
                  </label>
                  <span className="font-mono text-[0.68rem] text-white/45">
                    {notes.length}/500
                  </span>
                </div>
                <textarea
                  id="borrow-request-notes"
                  rows={3}
                  maxLength={500}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional pickup schedule or note for the librarian..."
                  className="w-full resize-none rounded-xl border border-white/15 bg-bg1 px-3.5 py-2.5 text-xs leading-relaxed text-white placeholder:text-white/35 focus:border-accent/60 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-white/10 px-5 py-3.5">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={onClose}
                disabled={submitting}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="accent"
                size="sm"
                disabled={submitting}
              >
                <Send className="h-3.5 w-3.5" />
                {submitting ? "Submitting..." : "Submit Request"}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
