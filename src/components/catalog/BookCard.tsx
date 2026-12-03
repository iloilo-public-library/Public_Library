"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { BookOpen, Lock } from "lucide-react";
import { LibraryTooltip } from "@/components/ui/tooltip";
import type { Book } from "@/types/library";

interface BookCardProps {
  book: Book;
  onSelect: (book: Book) => void;
  hasPendingRequest?: boolean;
}

export function BookCard({ book, onSelect, hasPendingRequest = false }: BookCardProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const isBorrowable = book.is_borrowable !== false;
  const isAvailable = isBorrowable && book.available_copies > 0;
  const coverSrc = !imgFailed ? book.thumbnail_url || "" : "";

  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18 }}
      className="group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border border-white/10 bg-card-glass backdrop-blur-sm transition-colors hover:border-accent/35 hover:bg-card-glass-hover focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent"
    >
      {/* Cover */}
      <div className="relative aspect-[3/4] w-full overflow-hidden bg-bg1/80">
        {coverSrc ? (
          <img
            src={coverSrc}
            alt={book.title}
            loading="lazy"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2.5 bg-bg2/60 p-5 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-accent/20 bg-accent/10">
              <BookOpen className="h-6 w-6 text-accent/70" />
            </div>
            <span className="line-clamp-3 text-xs font-semibold leading-relaxed text-white/80">
              {book.title || "Untitled Book"}
            </span>
            <span className="line-clamp-1 text-[0.68rem] text-tl/65">
              {book.author || "Iloilo City Public Library"}
            </span>
          </div>
        )}

        {/* Availability / Circulation Policy Pill */}
        <div className="absolute left-2.5 top-2.5 flex flex-wrap items-center gap-1.5 pr-10">
          <span
            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[0.66rem] font-semibold backdrop-blur-md ${
              !isBorrowable
                ? "border border-warn/40 bg-bg1/85 text-warn"
                : isAvailable
                  ? "border border-accent2/35 bg-bg1/85 text-accent2"
                  : "border border-danger/35 bg-bg1/85 text-danger"
            }`}
          >
            {!isBorrowable && <Lock className="h-2.5 w-2.5 shrink-0" />}
            {!isBorrowable
              ? "In-Library Use Only"
              : isAvailable
                ? `${book.available_copies} Avail`
                : "Borrowed"}
          </span>
          {hasPendingRequest && isBorrowable && (
            <span className="rounded-md border border-accent/40 bg-bg1/85 px-2 py-0.5 text-[0.64rem] font-semibold text-accent backdrop-blur-md">
              Requested
            </span>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="flex flex-1 flex-col p-3.5">
        <LibraryTooltip label={book.title}>
          <h2 className="mb-1 line-clamp-2 text-[0.86rem] font-bold leading-snug text-white group-hover:text-accent">
            <button
              type="button"
              onClick={() => onSelect(book)}
              className="cursor-pointer text-left focus-visible:outline-none after:absolute after:inset-0 after:content-['']"
            >
              {book.title || "Untitled"}
            </button>
          </h2>
        </LibraryTooltip>
        <p className="mb-2 line-clamp-1 text-[0.76rem] text-tl/75">
          {book.author || "Unknown Author"}
        </p>

        {!isBorrowable && (
          <p className="mb-2 text-[0.68rem] leading-snug text-warn/90">
            Inside-library reading only &middot; Cannot be taken home
          </p>
        )}

        <div className="mt-auto flex items-center justify-between gap-2 border-t border-white/8 pt-2.5 text-[0.68rem]">
          <span className="truncate rounded-md bg-accent/10 px-2 py-0.5 font-medium text-accent">
            {book.category || book.genre || "General"}
          </span>
          {book.call_number && (
            <span className="shrink-0 font-mono text-white/70">{book.call_number}</span>
          )}
        </div>
      </div>
    </motion.article>
  );
}
