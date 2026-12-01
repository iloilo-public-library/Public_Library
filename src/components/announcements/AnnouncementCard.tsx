"use client";

import { useState } from "react";
import {
  AlertTriangle,
  CalendarDays,
  Clock,
  Megaphone,
  Pencil,
  Pin,
  Trash2,
  UserCheck,
  UserCircle2,
} from "lucide-react";
import {
  formatAnnouncementDate,
  normalizeCategory,
  TAG_META,
  type AnnouncementCategory,
  type AnnouncementRow,
} from "./types";

interface AnnouncementCardProps {
  announcement: AnnouncementRow;
  delayMs: number;
  pinning: boolean;
  onTogglePin: (ann: AnnouncementRow) => void;
  onEdit: (ann: AnnouncementRow, triggerEl: HTMLButtonElement | null) => void;
  onDelete: (ann: AnnouncementRow, triggerEl: HTMLButtonElement | null) => void;
  role?: "admin" | "librarian";
  canPin?: boolean;
  canEdit?: boolean;
  canDelete?: boolean;
}

const CATEGORY_ICON: Record<AnnouncementCategory, typeof Megaphone> = {
  general: Megaphone,
  urgent: AlertTriangle,
  event: CalendarDays,
  reminder: Clock,
};

export function AnnouncementCard({
  announcement,
  delayMs,
  pinning,
  onTogglePin,
  onEdit,
  onDelete,
  role = "admin",
  canPin = true,
  canEdit = true,
  canDelete = true,
}: AnnouncementCardProps) {
  const [expanded, setExpanded] = useState(false);

  const cat = normalizeCategory(announcement.category);
  const meta = TAG_META[cat];
  const TagIcon = CATEGORY_ICON[cat];
  const isLong = announcement.body.length > 240;

  return (
    <article
      className={`ann-card ${announcement.pinned ? "is-pinned" : ""}`}
      style={{ animationDelay: `${delayMs}ms` }}
    >
      {/* Header Row: Category Pill + Pinned Indicator + Recipient Badge */}
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        <span
          className="inline-flex items-center gap-1 rounded-[6px] px-2 py-[2px] text-[0.68rem] font-semibold uppercase tracking-[0.04em]"
          style={{
            color: meta.color,
            backgroundColor: meta.bg,
            border: `1px solid ${meta.border}`,
          }}
        >
          <TagIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
          {meta.label}
        </span>

        {announcement.pinned && (
          <span
            className="inline-flex items-center gap-1 rounded-[6px] px-2 py-[2px] text-[0.68rem] font-semibold"
            style={{
              backgroundColor: "rgba(var(--warn-rgb), 0.12)",
              color: "var(--warn)",
            }}
          >
            <Pin className="h-3 w-3 shrink-0" aria-hidden="true" />
            Pinned
          </span>
        )}

        {announcement.target_user_id ? (
          <span
            className="inline-flex items-center gap-1 rounded-[6px] px-2 py-[2px] text-[0.68rem] font-medium"
            style={{
              backgroundColor: "rgba(var(--accent-rgb), 0.1)",
              border: "1px solid rgba(var(--accent-rgb), 0.22)",
              color: "var(--accent)",
            }}
          >
            <UserCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
            Sent to {announcement.target_user_name || `Member #${announcement.target_user_id}`}
          </span>
        ) : (
          <span
            className="ml-auto text-[0.7rem] font-medium"
            style={{ color: "var(--ann-text-faint)" }}
          >
            All members
          </span>
        )}
      </div>

      {/* Content */}
      <div className="flex-1">
        <h3
          className="mb-1.5 text-[0.96rem] font-semibold leading-[1.35] tracking-[-0.01em]"
          style={{ color: "var(--ann-text-primary)" }}
        >
          {announcement.title}
        </h3>

        <p
          className={`whitespace-pre-wrap text-[0.83rem] leading-[1.6] ${
            expanded ? "" : "ann-body-clamp"
          }`}
          style={{ color: "var(--ann-text-secondary)" }}
        >
          {announcement.body}
        </p>

        {isLong && (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
            className="mt-1.5 inline-flex items-center bg-transparent p-0 text-[0.75rem] font-semibold transition-opacity hover:opacity-80 hover:underline cursor-pointer"
            style={{ color: "var(--accent)" }}
          >
            {expanded ? "Show less" : "Read more"}
          </button>
        )}
      </div>

      {/* Footer: Author + Relative Date + Compact Ghost Action Buttons */}
      <div
        className="mt-4 flex items-center justify-between gap-2 border-t pt-3"
        style={{ borderColor: "var(--ann-border)" }}
      >
        <div
          className="flex min-w-0 items-center gap-1.5 text-[0.72rem]"
          style={{ color: "var(--ann-text-muted)" }}
        >
          <UserCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">
            {announcement.author || (role === "librarian" ? "Librarian" : "Admin")}
          </span>
          <span aria-hidden="true">·</span>
          <span className="shrink-0">{formatAnnouncementDate(announcement.created_at)}</span>
        </div>

        {(canPin || canEdit || canDelete) && (
          <div className="flex shrink-0 items-center gap-1">
            {canPin && (
              <button
                type="button"
                disabled={pinning}
                title={announcement.pinned ? "Unpin" : "Pin"}
                aria-label={
                  announcement.pinned
                    ? `Unpin "${announcement.title}"`
                    : `Pin "${announcement.title}"`
                }
                onClick={() => onTogglePin(announcement)}
                className={`ann-action-btn ${
                  announcement.pinned ? "ann-action-btn-pinned" : ""
                }`}
              >
                <Pin className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}

            {canEdit && (
              <button
                type="button"
                title="Edit"
                aria-label={`Edit "${announcement.title}"`}
                onClick={(e) => onEdit(announcement, e.currentTarget)}
                className="ann-action-btn"
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}

            {canDelete && (
              <button
                type="button"
                title="Delete"
                aria-label={`Delete "${announcement.title}"`}
                onClick={(e) => onDelete(announcement, e.currentTarget)}
                className="ann-action-btn ann-action-btn-danger"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
