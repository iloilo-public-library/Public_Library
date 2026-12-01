"use client";

import { useCallback, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import useSWR from "swr";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Megaphone,
  Plus,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { StaffShell } from "@/components/layout/StaffShell";
import { apiMutate, swrPrivateConfig } from "@/lib/api";
import { AnnouncementCard } from "@/components/announcements/AnnouncementCard";
import { AnnouncementModal } from "@/components/announcements/AnnouncementModal";
import { DeleteAnnouncementModal } from "@/components/announcements/DeleteAnnouncementModal";
import {
  isAnnouncementToday,
  normalizeCategory,
  type AnnouncementFormValues,
  type AnnouncementRow,
  type CategoryFilter,
} from "@/components/announcements/types";
import "@/components/announcements/announcements.css";

interface AnnouncementsResponse {
  rows: AnnouncementRow[];
}

interface ToastItem {
  id: number;
  type: "success" | "error";
  msg: string;
}

const FILTER_PILLS: { value: CategoryFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "general", label: "General" },
  { value: "urgent", label: "Urgent" },
  { value: "event", label: "Event" },
  { value: "reminder", label: "Reminder" },
];

const EMPTY_FORM: AnnouncementFormValues = {
  title: "",
  body: "",
  category: "general",
  pinned: false,
  target_user_id: null,
  target_user_name: null,
};

export default function AdminAnnouncementsPage() {
  const { data, error, isLoading, mutate } = useSWR<AnnouncementsResponse>(
    "/api/admin/data?resource=announcements",
    swrPrivateConfig
  );

  const [currentFilter, setCurrentFilter] = useState<CategoryFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");

  // Create / Edit modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [formValues, setFormValues] = useState<AnnouncementFormValues>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Delete modal state
  const [deleteTarget, setDeleteTarget] = useState<AnnouncementRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Pinning row ID
  const [pinningId, setPinningId] = useState<number | null>(null);

  // Focus return ref
  const lastTriggerRef = useRef<HTMLButtonElement | null>(null);

  // Toasts
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const pushToast = useCallback((type: "success" | "error", msg: string) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, type, msg }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3800);
  }, []);

  const announcements = data?.rows ?? [];

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return announcements.filter((a) => {
      const cat = normalizeCategory(a.category);
      const matchesCat = currentFilter === "all" || cat === currentFilter;
      const matchesSearch =
        !q ||
        a.title.toLowerCase().includes(q) ||
        a.body.toLowerCase().includes(q);
      return matchesCat && matchesSearch;
    });
  }, [announcements, currentFilter, searchQuery]);

  const pinnedList = useMemo(() => filtered.filter((a) => a.pinned), [filtered]);
  const unpinnedList = useMemo(() => filtered.filter((a) => !a.pinned), [filtered]);

  const totalCount = announcements.length;
  const pinnedCount = useMemo(
    () => announcements.filter((a) => a.pinned).length,
    [announcements]
  );
  const todayCount = useMemo(
    () => announcements.filter((a) => isAnnouncementToday(a.created_at)).length,
    [announcements]
  );

  const restoreFocus = useCallback(() => {
    window.requestAnimationFrame(() => {
      lastTriggerRef.current?.focus();
    });
  }, []);

  const handleOpenCreate = (triggerEl: HTMLButtonElement | null) => {
    lastTriggerRef.current = triggerEl;
    setEditingId(null);
    setFormValues(EMPTY_FORM);
    setFormError(null);
    setModalOpen(true);
  };

  const handleOpenEdit = (
    ann: AnnouncementRow,
    triggerEl: HTMLButtonElement | null
  ) => {
    lastTriggerRef.current = triggerEl;
    setEditingId(ann.id);
    setFormValues({
      title: ann.title,
      body: ann.body,
      category: normalizeCategory(ann.category),
      pinned: Boolean(ann.pinned),
      target_user_id: ann.target_user_id ?? null,
      target_user_name: ann.target_user_name ?? null,
    });
    setFormError(null);
    setModalOpen(true);
  };

  const handleCloseModal = useCallback(() => {
    setModalOpen(false);
    setFormError(null);
    restoreFocus();
  }, [restoreFocus]);

  const handleSubmitForm = async (e: FormEvent) => {
    e.preventDefault();
    const title = formValues.title.trim();
    const body = formValues.body.trim();

    if (!title) {
      setFormError("Please enter a title.");
      pushToast("error", "Please enter a title.");
      return;
    }
    if (!body) {
      setFormError("Please enter a message.");
      pushToast("error", "Please enter a message.");
      return;
    }

    setSubmitting(true);
    setFormError(null);
    try {
      if (editingId !== null) {
        await apiMutate("/api/admin/data", {
          method: "PUT",
          body: {
            resource: "announcements",
            action: "update",
            id: editingId,
            payload: {
              title,
              body,
              category: formValues.category,
              pinned: formValues.pinned,
            },
          },
        });
        await mutate();
        setModalOpen(false);
        pushToast("success", "Announcement updated!");
        restoreFocus();
      } else {
        await apiMutate("/api/admin/data", {
          method: "POST",
          body: {
            resource: "announcements",
            action: "create",
            payload: {
              title,
              body,
              category: formValues.category,
              pinned: formValues.pinned,
              target_user_id: formValues.target_user_id,
            },
          },
        });
        await mutate();
        setModalOpen(false);
        pushToast("success", "Announcement posted!");
        restoreFocus();
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Something went wrong.";
      // Keep form input intact when validation/save fails
      setFormError(msg);
      pushToast("error", msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleTogglePin = async (ann: AnnouncementRow) => {
    const nextPinned = !ann.pinned;
    setPinningId(ann.id);
    try {
      await apiMutate("/api/admin/data", {
        method: "PUT",
        body: {
          resource: "announcements",
          action: "toggle_pin",
          id: ann.id,
          payload: { pinned: nextPinned },
        },
      });
      await mutate();
      pushToast("success", nextPinned ? "Pinned!" : "Unpinned.");
    } catch (err) {
      pushToast(
        "error",
        err instanceof Error ? err.message : "Failed to update pin status."
      );
    } finally {
      setPinningId(null);
    }
  };

  const handleOpenDelete = (
    ann: AnnouncementRow,
    triggerEl: HTMLButtonElement | null
  ) => {
    lastTriggerRef.current = triggerEl;
    setDeleteTarget(ann);
  };

  const handleCancelDelete = useCallback(() => {
    setDeleteTarget(null);
    restoreFocus();
  }, [restoreFocus]);

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiMutate("/api/admin/data", {
        method: "DELETE",
        body: {
          resource: "announcements",
          action: "delete",
          id: deleteTarget.id,
        },
      });
      await mutate();
      setDeleteTarget(null);
      pushToast("success", "Announcement deleted.");
      restoreFocus();
    } catch (err) {
      pushToast(
        "error",
        err instanceof Error ? err.message : "Failed to delete announcement."
      );
    } finally {
      setDeleting(false);
    }
  };

  const hasActiveFilter = currentFilter !== "all" || searchQuery.trim().length > 0;

  const themeVars = {
    "--ann-card-bg": "var(--card)",
    "--ann-card-hover": "var(--card-b)",
    "--ann-border": "rgba(var(--fg-rgb), 0.14)",
    "--ann-border-hover": "rgba(var(--accent-rgb), 0.35)",
    "--ann-text-primary": "var(--fg)",
    "--ann-text-secondary": "var(--tl)",
    "--ann-text-muted": "rgba(var(--fg-rgb), 0.7)",
    "--ann-text-faint": "rgba(var(--fg-rgb), 0.54)",
    "--ann-pill-bg": "var(--surface-deep)",
    "--ann-pill-border": "rgba(var(--fg-rgb), 0.14)",
    "--ann-input-bg": "var(--surface-deep)",
    "--ann-input-border": "rgba(var(--fg-rgb), 0.18)",
    "--ann-preview-bg": "rgba(var(--fg-rgb), 0.04)",
    "--ann-modal-bg": "var(--modal-bg)",
    "--ann-modal-border": "rgba(var(--fg-rgb), 0.18)",
    "--ann-pinned-bg": "rgba(var(--warn-rgb), 0.08)",
    "--ann-pinned-border": "rgba(var(--warn-rgb), 0.32)",
    "--ann-toast-bg": "var(--modal-bg)",
  } as CSSProperties;

  return (
    <StaffShell title="Announcements">
      <div
        className="admin-announcements-page mx-auto max-w-[1200px] overflow-x-clip pb-10"
        style={themeVars}
      >
        {/* Civic Page Header */}
        <header className="mb-5 rounded-[12px] border border-[rgba(var(--fg-rgb),0.14)] bg-[var(--card)] p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <span className="mb-2 inline-flex items-center gap-1.5 rounded-[8px] border border-[rgba(var(--fg-rgb),0.14)] bg-[var(--surface-deep)] px-2.5 py-1 text-[0.7rem] font-bold uppercase tracking-[0.06em] text-[var(--accent)]">
                <Megaphone className="h-3.5 w-3.5" aria-hidden="true" />
                Communications
              </span>
              <h1 className="text-[1.65rem] font-bold tracking-[-0.025em] text-[var(--fg)]">
                Announcements <span className="text-[var(--accent)]">Board</span>
              </h1>
              <p className="mt-1 text-[0.86rem] text-[var(--tl)]">
                Manage and publish announcements for library members
              </p>
            </div>

            <button
              type="button"
              onClick={(e) => handleOpenCreate(e.currentTarget)}
              className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 whitespace-nowrap rounded-[10px] px-5 py-2.5 text-[0.86rem] font-bold transition-opacity hover:opacity-90"
              style={{
                backgroundColor: "var(--accent)",
                color: "var(--on-accent)",
              }}
            >
              <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Post Announcement</span>
            </button>
          </div>
        </header>

        {/* Stats Strip */}
        <section aria-label="Announcement statistics" className="mb-5">
          <div className="mb-3.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5 border-b border-[rgba(var(--fg-rgb),0.14)] pb-2.5">
            <h2 className="m-0 font-serif text-[1.08rem] font-bold text-[var(--fg)]">
              Board Overview
            </h2>
            <span className="font-mono text-[0.74rem] tabular-nums text-[var(--tl)]">
              {totalCount} {totalCount === 1 ? "notice" : "notices"}
            </span>
          </div>
          <div className="grid grid-cols-1 gap-px overflow-hidden rounded-[12px] border border-[rgba(var(--fg-rgb),0.16)] bg-[rgba(var(--fg-rgb),0.14)] sm:grid-cols-3">
            <div className="flex min-w-0 flex-col gap-1.5 bg-[var(--card)] px-[22px] py-[18px]">
              <span className="text-[0.74rem] font-bold uppercase tracking-[0.04em] text-[var(--tl)]">
                Total
              </span>
              <span className="font-mono text-[1.9rem] font-medium leading-[1.1] tabular-nums text-[var(--fg)]">
                {totalCount}
              </span>
              <span className="text-[0.76rem] text-[var(--tl)]">Published announcements</span>
            </div>

            <div className="flex min-w-0 flex-col gap-1.5 bg-[var(--card)] px-[22px] py-[18px]">
              <span className="text-[0.74rem] font-bold uppercase tracking-[0.04em] text-[var(--tl)]">
                Pinned
              </span>
              <span className="font-mono text-[1.9rem] font-medium leading-[1.1] tabular-nums text-[var(--fg)]">
                {pinnedCount}
              </span>
              <span className="text-[0.76rem] text-[var(--tl)]">Highlighted at top</span>
            </div>

            <div className="flex min-w-0 flex-col gap-1.5 bg-[var(--card)] px-[22px] py-[18px]">
              <span className="text-[0.74rem] font-bold uppercase tracking-[0.04em] text-[var(--tl)]">
                Today
              </span>
              <span className="font-mono text-[1.9rem] font-medium leading-[1.1] tabular-nums text-[var(--fg)]">
                {todayCount}
              </span>
              <span className="text-[0.76rem] text-[var(--tl)]">Posted today</span>
            </div>
          </div>
        </section>

        {/* Clean Civic Search & Category Filter Toolbar */}
        <div className="mb-6 rounded-[12px] border border-[rgba(var(--fg-rgb),0.14)] bg-[var(--card)] p-3">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            <div className="relative flex-1">
              <div className="flex min-h-[44px] items-center rounded-[10px] border border-[rgba(var(--fg-rgb),0.14)] bg-[var(--surface-deep)] px-3.5 transition-colors focus-within:border-[var(--accent)]">
                <Search className="h-4 w-4 shrink-0 text-[var(--tl)]" aria-hidden="true" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  aria-label="Search announcements"
                  placeholder="Search announcements by title, body content, or author..."
                  className="w-full bg-transparent py-2 pl-2.5 pr-2 text-[0.88rem] text-[var(--fg)] placeholder:text-[rgba(var(--fg-rgb),0.52)] focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setSearchQuery("")}
                    className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[rgba(var(--fg-rgb),0.12)] bg-[var(--card)] text-[var(--tl)] transition hover:text-[var(--fg)]"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>

            <div
              className="flex flex-wrap items-center gap-2"
              role="group"
              aria-label="Filter announcements by category"
            >
              {FILTER_PILLS.map((pill) => {
                const active = currentFilter === pill.value;
                return (
                  <button
                    key={pill.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setCurrentFilter(pill.value)}
                    className={`inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[10px] border px-3.5 text-xs font-semibold transition-colors ${
                      active
                        ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]"
                        : "border-[rgba(var(--fg-rgb),0.14)] bg-[var(--surface-deep)] text-[var(--tl)] hover:border-[rgba(var(--fg-rgb),0.28)] hover:text-[var(--fg)]"
                    }`}
                  >
                    {pill.label}
                  </button>
                );
              })}

              <div className="ml-auto flex min-h-[44px] items-center rounded-[10px] border border-[rgba(var(--fg-rgb),0.12)] bg-[var(--surface-deep)] px-3.5 text-xs text-[var(--tl)] lg:ml-0">
                <span className="whitespace-nowrap tabular-nums">
                  <strong className="font-semibold text-[var(--fg)]">{filtered.length}</strong> /{" "}
                  {totalCount}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Loading State */}
        {isLoading && (
          <div className="flex flex-col items-center justify-center gap-3 rounded-[12px] border border-[rgba(var(--fg-rgb),0.14)] bg-[var(--card)] py-16 text-center text-[var(--tl)]">
            <Loader2
              className="h-7 w-7 animate-spin"
              style={{ color: "var(--accent)" }}
              aria-hidden="true"
            />
            <p className="text-[0.85rem]">Loading announcements…</p>
          </div>
        )}

        {/* Error State */}
        {!isLoading && error && (
          <div
            role="alert"
            className="flex flex-col items-center justify-center gap-3 rounded-[12px] px-6 py-14 text-center"
            style={{
              backgroundColor: "rgba(var(--danger-rgb), 0.1)",
              border: "1px solid rgba(var(--danger-rgb), 0.35)",
            }}
          >
            <AlertCircle
              className="h-8 w-8"
              style={{ color: "var(--danger)" }}
              aria-hidden="true"
            />
            <p className="text-[0.9rem] font-semibold text-[var(--fg)]">
              Failed to load announcements.
            </p>
            <button
              type="button"
              onClick={() => void mutate()}
              className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[10px] border border-[rgba(var(--fg-rgb),0.18)] bg-[var(--surface-deep)] px-5 py-2 text-[0.82rem] font-semibold text-[var(--fg)] transition hover:border-[var(--accent)]"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </button>
          </div>
        )}

        {/* Pinned + All Announcements Grids */}
        {!isLoading && !error && (
          <>
            {pinnedList.length > 0 && (
              <section aria-label="Pinned announcements" className="mb-6">
                <div className="mb-3.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5 border-b border-[rgba(var(--fg-rgb),0.14)] pb-2.5">
                  <h2 className="m-0 font-serif text-[1.08rem] font-bold text-[var(--fg)]">
                    Pinned
                  </h2>
                  <span className="font-mono text-[0.74rem] tabular-nums text-[var(--tl)]">
                    {pinnedList.length} pinned
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {pinnedList.map((ann, idx) => (
                    <AnnouncementCard
                      key={ann.id}
                      announcement={ann}
                      delayMs={idx * 50}
                      pinning={pinningId === ann.id}
                      onTogglePin={(item) => void handleTogglePin(item)}
                      onEdit={handleOpenEdit}
                      onDelete={handleOpenDelete}
                    />
                  ))}
                </div>
              </section>
            )}

            <section aria-label="All announcements">
              <div className="mb-3.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5 border-b border-[rgba(var(--fg-rgb),0.14)] pb-2.5">
                <h2 className="m-0 font-serif text-[1.08rem] font-bold text-[var(--fg)]">
                  All Announcements
                </h2>
                <span className="font-mono text-[0.74rem] tabular-nums text-[var(--tl)]">
                  {unpinnedList.length} {unpinnedList.length === 1 ? "notice" : "notices"}
                </span>
              </div>

              {unpinnedList.length > 0 && (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {unpinnedList.map((ann, idx) => (
                    <AnnouncementCard
                      key={ann.id}
                      announcement={ann}
                      delayMs={idx * 50}
                      pinning={pinningId === ann.id}
                      onTogglePin={(item) => void handleTogglePin(item)}
                      onEdit={handleOpenEdit}
                      onDelete={handleOpenDelete}
                    />
                  ))}
                </div>
              )}

              {/* Empty State (verbatim legacy wording when board is empty) */}
              {filtered.length === 0 && (
                <div className="rounded-[12px] border border-[rgba(var(--fg-rgb),0.14)] bg-[var(--card)] px-5 py-16 text-center">
                  <Megaphone
                    className="mx-auto mb-3.5 h-12 w-12 opacity-40"
                    style={{ color: "var(--tl)" }}
                    aria-hidden="true"
                  />
                  <h3 className="mb-1.5 text-[1rem] font-semibold text-[var(--fg)]">
                    {hasActiveFilter
                      ? "No matching announcements"
                      : "No announcements yet"}
                  </h3>
                  <p className="text-[0.84rem] text-[var(--tl)]">
                    {hasActiveFilter
                      ? "Try clearing your search or choosing another category."
                      : 'Click "Post Announcement" to create the first one.'}
                  </p>
                </div>
              )}
            </section>
          </>
        )}

        {/* Create / Edit Modal */}
        <AnnouncementModal
          open={modalOpen}
          mode={editingId !== null ? "edit" : "create"}
          values={formValues}
          submitting={submitting}
          formError={formError}
          onChange={setFormValues}
          onClose={handleCloseModal}
          onSubmit={handleSubmitForm}
        />

        {/* Delete Confirmation Modal */}
        <DeleteAnnouncementModal
          open={deleteTarget !== null}
          title={deleteTarget?.title ?? ""}
          deleting={deleting}
          onCancel={handleCancelDelete}
          onConfirm={handleConfirmDelete}
        />

        {/* Toast Notifications */}
        {toasts.length > 0 && (
          <div
            aria-live="polite"
            className="fixed bottom-[22px] right-[22px] z-[9999] flex max-w-[340px] flex-col gap-2"
          >
            {toasts.map((t) => (
              <div
                key={t.id}
                className="ann-toast flex items-center gap-2.5 rounded-[11px] px-4 py-3 text-[0.84rem] shadow-[0_8px_24px_rgba(0,0,0,0.35)]"
                style={{
                  backgroundColor: "var(--ann-toast-bg)",
                  border: `1px solid ${
                    t.type === "success"
                      ? "rgba(var(--accent2-rgb), 0.4)"
                      : "rgba(var(--danger-rgb), 0.4)"
                  }`,
                  color: "var(--ann-text-primary)",
                }}
              >
                {t.type === "success" ? (
                  <CheckCircle2
                    className="h-4 w-4 shrink-0"
                    style={{ color: "var(--accent2)" }}
                    aria-hidden="true"
                  />
                ) : (
                  <AlertCircle
                    className="h-4 w-4 shrink-0"
                    style={{ color: "var(--danger)" }}
                    aria-hidden="true"
                  />
                )}
                <span>{t.msg}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </StaffShell>
  );
}
