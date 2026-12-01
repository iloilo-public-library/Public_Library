"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import useSWR from "swr";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  IdCard,
  KeyRound,
  Lock,
  Moon,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
  Unlock,
  Users,
  UserX,
  X,
} from "lucide-react";
import { StaffShell } from "@/components/layout/StaffShell";
import { apiMutate, swrPrivateConfig } from "@/lib/api";
import {
  AddAccountModal,
  ConfirmActionModal,
  ResetPasswordModal,
  UserDetailsModal,
} from "./AccountModals";
import {
  formatDateOnly,
  formatDateTime,
  formatTimeOnly,
  type AccountManagementConfig,
  type ManagedAccountRow,
} from "./types";
import "./accounts.css";

interface AccountsApiResponse {
  rows: ManagedAccountRow[];
}

interface SessionApiResponse {
  authenticated: boolean;
  user: { id: number; role: string; email: string } | null;
}

type FilterKey = "all" | "active" | "deactivated" | "locked";
type SortKey = "name" | "registered" | "attempts";
type SortDir = "asc" | "desc";

interface ToastItem {
  id: number;
  type: "success" | "error" | "warn";
  msg: string;
}

const ROWS_PER_PAGE = 10;

const ACCT_THEME_VARS = {
  "--acct-card-bg": "var(--adm-surface)",
  "--acct-card-hover": "var(--adm-surface-hover)",
  "--acct-border": "var(--adm-border)",
  "--acct-border-subtle": "var(--adm-border)",
  "--acct-thead-bg": "var(--adm-surface-subtle)",
  "--acct-row-hover": "var(--adm-surface-hover)",
  "--acct-input-bg": "var(--adm-input-bg)",
  "--acct-input-border": "var(--adm-border-strong)",
  "--acct-pill-bg": "var(--adm-surface-subtle)",
  "--acct-pill-border": "var(--adm-border)",
  "--acct-inner-bg": "var(--adm-surface-subtle)",
  "--acct-modal-bg": "var(--modal-bg)",
  "--acct-modal-border": "var(--adm-border-strong)",
  "--acct-toast-bg": "var(--adm-surface-raised)",
  "--acct-text-primary": "var(--adm-text)",
  "--acct-text-secondary": "var(--adm-text-secondary)",
  "--acct-text-muted": "var(--adm-text-muted)",
  "--acct-text-faint": "var(--adm-text-muted)",
  "--accent": "var(--adm-accent)",
  "--on-accent": "var(--adm-on-accent)",
  "--accent2": "var(--adm-success)",
  "--warn": "var(--adm-warn)",
  "--danger": "var(--adm-danger)",
} as CSSProperties;

function getPageRange(current: number, total: number): (number | "…")[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const set = new Set(
    [1, total, current, current - 1, current + 1].filter(
      (p) => p >= 1 && p <= total
    )
  );
  const sorted = Array.from(set).sort((a, b) => a - b);
  const result: (number | "…")[] = [];
  let prev: number | null = null;
  for (const p of sorted) {
    if (prev !== null && p - prev > 1) result.push("…");
    result.push(p);
    prev = p;
  }
  return result;
}

export function AccountManagementView({
  config,
}: {
  config: AccountManagementConfig;
}) {
  const { data, error, isLoading, mutate } = useSWR<AccountsApiResponse>(
    `/api/admin/data?resource=${config.resource}`,
    swrPrivateConfig
  );

  const { data: sessionData } = useSWR<SessionApiResponse>(
    "/api/auth/session",
    swrPrivateConfig
  );
  const currentUserId = sessionData?.user?.id ?? null;

  // Search (300ms debounced), filter, sort, pagination
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [filter, setFilter] = useState<FilterKey>("all");
  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [page, setPage] = useState(1);

  // Modal & action state
  const [addOpen, setAddOpen] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [resetTarget, setResetTarget] = useState<ManagedAccountRow | null>(null);
  const [resetError, setResetError] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<{
    variant: "delete" | "deactivate" | "reactivate";
    row: ManagedAccountRow;
  } | null>(null);
  const [viewUser, setViewUser] = useState<ManagedAccountRow | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [modalSubmitting, setModalSubmitting] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const lastTriggerRef = useRef<HTMLButtonElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim().toLowerCase());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const pushToast = useCallback(
    (type: "success" | "error" | "warn", msg: string) => {
      const id = Date.now() + Math.random();
      setToasts((prev) => [...prev, { id, type, msg }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3800);
    },
    []
  );

  const restoreFocus = useCallback(() => {
    window.requestAnimationFrame(() => {
      lastTriggerRef.current?.focus();
    });
  }, []);

  const rows = data?.rows ?? [];

  // Stats matching legacy computation
  const stats = useMemo(() => {
    let active = 0;
    let offline = 0;
    let locked = 0;
    let deactivated = 0;
    for (const r of rows) {
      if (config.showDeactivatedStat && !r.is_active) {
        deactivated++;
        continue;
      }
      if (r.status === "active") active++;
      else offline++;
      if (r.is_locked) locked++;
    }
    return { total: rows.length, active, offline, locked, deactivated };
  }, [rows, config.showDeactivatedStat]);

  // Filter + sort
  const processedRows = useMemo(() => {
    const filtered = rows.filter((r) => {
      const haystack = `${r.fullname} ${r.email} ${r.username ?? ""}`.toLowerCase();
      const matchSearch = !debouncedSearch || haystack.includes(debouncedSearch);
      let matchFilter = true;
      if (config.showFilterTabs) {
        if (filter === "active") matchFilter = Boolean(r.is_active);
        if (filter === "deactivated") matchFilter = !r.is_active;
        if (filter === "locked") matchFilter = Boolean(r.is_locked);
      }
      return matchSearch && matchFilter;
    });

    if (!sortKey) return filtered;

    return [...filtered].sort((a, b) => {
      let cmp = 0;
      if (sortKey === "name") {
        cmp = a.fullname.localeCompare(b.fullname);
      } else if (sortKey === "registered") {
        cmp =
          (a.created_at ? Date.parse(a.created_at) : 0) -
          (b.created_at ? Date.parse(b.created_at) : 0);
      } else if (sortKey === "attempts") {
        cmp = (a.failed_attempts || 0) - (b.failed_attempts || 0);
      }
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [rows, debouncedSearch, filter, config.showFilterTabs, sortKey, sortDir]);

  const totalPages = config.enablePagination
    ? Math.max(1, Math.ceil(processedRows.length / ROWS_PER_PAGE))
    : 1;
  const safePage = Math.min(page, totalPages);

  const visibleRows = config.enablePagination
    ? processedRows.slice(
        (safePage - 1) * ROWS_PER_PAGE,
        safePage * ROWS_PER_PAGE
      )
    : processedRows;

  const toggleSort = (key: SortKey) => {
    if (sortKey !== key) {
      setSortKey(key);
      setSortDir("asc");
    } else if (sortDir === "asc") {
      setSortDir("desc");
    } else {
      setSortKey(null);
      setSortDir("asc");
    }
  };

  const getAriaSort = (key: SortKey): "ascending" | "descending" | "none" => {
    if (sortKey !== key) return "none";
    return sortDir === "asc" ? "ascending" : "descending";
  };

  /* ── Mutations (existing Next.js /api/admin/data endpoints) ── */
  const handleCreateAccount = async (values: {
    firstname: string;
    lastname: string;
    email: string;
    password: string;
  }): Promise<boolean> => {
    setModalSubmitting(true);
    setAddError(null);
    try {
      await apiMutate("/api/admin/data", {
        method: "POST",
        body: {
          resource: config.resource,
          action: "create",
          payload: {
            ...values,
            role: config.addRole,
          },
        },
      });
      await mutate();
      pushToast(
        "success",
        `${config.addRole === "admin" ? "Admin" : "Librarian"} account created`
      );
      restoreFocus();
      return true;
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed to create account.";
      setAddError(msg);
      return false;
    } finally {
      setModalSubmitting(false);
    }
  };

  const handleUnlock = async (row: ManagedAccountRow) => {
    setBusyId(row.id);
    try {
      await apiMutate("/api/admin/data", {
        method: "PUT",
        body: {
          resource: config.resource,
          action: "unlock",
          id: row.id,
          payload: {},
        },
      });
      await mutate();
      pushToast("success", "Account unlocked");
    } catch (err) {
      pushToast(
        "error",
        err instanceof Error ? err.message : "Failed to unlock account."
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleResetPassword = async (
    userId: number,
    newPassword: string
  ): Promise<boolean> => {
    setModalSubmitting(true);
    setResetError(null);
    try {
      await apiMutate("/api/admin/data", {
        method: "PUT",
        body: {
          resource: config.resource,
          action: "reset_password",
          id: userId,
          payload: { new_password: newPassword },
        },
      });
      await mutate();
      pushToast("success", "Password reset successfully");
      restoreFocus();
      return true;
    } catch (err) {
      setResetError(err instanceof Error ? err.message : "Reset failed.");
      return false;
    } finally {
      setModalSubmitting(false);
    }
  };

  const handleConfirmAction = async () => {
    if (!confirmState) return;
    const { variant, row } = confirmState;
    setModalSubmitting(true);
    try {
      if (variant === "delete") {
        await apiMutate("/api/admin/data", {
          method: "DELETE",
          body: {
            resource: config.resource,
            action: "delete",
            id: row.id,
          },
        });
        await mutate();
        pushToast("success", config.deleteSuccessToast);
      } else {
        const nextActive = variant === "reactivate";
        await apiMutate("/api/admin/data", {
          method: "PUT",
          body: {
            resource: config.resource,
            action: "toggle_active",
            id: row.id,
            payload: { is_active: nextActive },
          },
        });
        await mutate();
        pushToast(
          nextActive ? "success" : "warn",
          nextActive ? "Account reactivated" : "Account deactivated"
        );
      }
      setConfirmState(null);
      restoreFocus();
    } catch (err) {
      pushToast(
        "error",
        err instanceof Error ? err.message : "Operation failed."
      );
    } finally {
      setModalSubmitting(false);
    }
  };

  const HeaderIcon = config.resource === "users" ? Users : IdCard;
  const colSpan =
    6 +
    (config.showUsernameColumn ? 1 : 0) +
    (config.showLastSeenColumn ? 1 : 0) +
    (config.showAccountStatusColumn ? 1 : 0);

  const kpiCards = [
    {
      label: config.totalStatLabel,
      val: stats.total,
      icon: Users,
      tone: "accent" as const,
      hint: "Registered records",
    },
    {
      label: "Active",
      val: stats.active,
      icon: Circle,
      tone: "success" as const,
      hint: "Currently online",
    },
    {
      label: "Offline",
      val: stats.offline,
      icon: Moon,
      tone: "warn" as const,
      hint: "Inactive session",
    },
    {
      label: "Locked",
      val: stats.locked,
      icon: Lock,
      tone: (stats.locked > 0 ? "danger" : "warn") as "danger" | "warn",
      hint: "Security hold",
    },
    ...(config.showDeactivatedStat
      ? [
          {
            label: "Deactivated",
            val: stats.deactivated,
            icon: PauseCircle,
            tone: "accent" as const,
            hint: "Disabled access",
          },
        ]
      : []),
  ];

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) {
      return <ArrowUpDown className="h-3 w-3 opacity-45" aria-hidden="true" />;
    }
    return sortDir === "asc" ? (
      <ArrowUp className="h-3 w-3" aria-hidden="true" />
    ) : (
      <ArrowDown className="h-3 w-3" aria-hidden="true" />
    );
  };

  return (
    <StaffShell title={config.topbarTitle}>
      <div
        className="admin-accounts-page adm-page overflow-x-clip pb-8"
        style={ACCT_THEME_VARS}
      >
        {/* Structured Civic Page Header */}
        <header className="adm-page-header !mb-0">
          <div className="adm-page-header__row">
            <div className="adm-page-header__identity">
              <div className="adm-page-header__icon">
                <HeaderIcon className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="adm-page-header__eyebrow">
                  Iloilo City Public Library · Account Stewardship
                </div>
                <h1 className="adm-page-header__title">
                  {config.headingPrefix}{" "}
                  <span style={{ color: "var(--adm-accent)" }}>
                    {config.headingAccent}
                  </span>
                </h1>
                <p className="adm-page-header__subtitle">{config.subtitle}</p>
              </div>
            </div>

            <div className="adm-page-header__actions">
              {(debouncedSearch || filter !== "all") && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput("");
                    setFilter("all");
                    setPage(1);
                  }}
                  className="adm-btn adm-btn--ghost adm-btn--sm"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  Reset filters
                </button>
              )}
              <button
                type="button"
                onClick={() => void mutate()}
                className="adm-btn adm-btn--secondary adm-btn--sm"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                Refresh
              </button>
              {config.enableAddModal && config.addRole && (
                <button
                  type="button"
                  onClick={(e) => {
                    lastTriggerRef.current = e.currentTarget;
                    setAddError(null);
                    setAddOpen(true);
                  }}
                  className="adm-btn adm-btn--primary"
                >
                  <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    {config.addRole === "admin" ? "Add Admin" : "Add Librarian"}
                  </span>
                </button>
              )}
            </div>
          </div>
        </header>

        {/* KPI Strip */}
        <section aria-label={`${config.topbarTitle} summary`}>
          <div className="adm-section-head">
            <h2 className="adm-section-heading">Account Summary</h2>
            <span className="adm-section-meta">
              {stats.total.toLocaleString()} {config.pluralLabel}
            </span>
          </div>
          <div
            className={`adm-kpi-strip ${
              config.showDeactivatedStat
                ? "adm-kpi-strip--cols-5"
                : "adm-kpi-strip--cols-4"
            } !mb-0`}
          >
            {kpiCards.map(({ label, val, icon: Icon, tone, hint }) => (
              <div
                key={label}
                className={`adm-kpi-card adm-kpi-card--${tone}`}
              >
                <div className="adm-kpi-card__top">
                  <span className="adm-kpi-card__label">{label}</span>
                  <span className="adm-kpi-card__icon">
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                </div>
                <div className="adm-kpi-card__body">
                  {isLoading ? (
                    <div
                      className="mt-1 h-7 w-12 animate-pulse rounded"
                      style={{ backgroundColor: "var(--adm-surface-subtle)" }}
                    />
                  ) : (
                    <div className="adm-kpi-card__value adm-tabular">
                      {val.toLocaleString()}
                    </div>
                  )}
                  <div className="adm-kpi-card__hint">{hint}</div>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Unified Toolbar Card */}
        <section className="adm-toolbar !mb-0" aria-label="Search and filter accounts">
          <div className="adm-toolbar__row">
            <div className="adm-search-box">
              <Search className="adm-search-icon h-4 w-4" aria-hidden="true" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                aria-label={config.searchPlaceholder}
                placeholder={config.searchPlaceholder}
                className="adm-search-input pr-16"
              />
              {searchInput ? (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => {
                    setSearchInput("");
                    searchInputRef.current?.focus();
                  }}
                  className="adm-search-clear"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : (
                <kbd
                  className="pointer-events-none absolute right-2.5 hidden items-center rounded-md border px-1.5 py-0.5 font-mono text-[0.68rem] font-medium sm:inline-flex"
                  style={{
                    borderColor: "var(--adm-border)",
                    backgroundColor: "var(--adm-surface-subtle)",
                    color: "var(--adm-text-muted)",
                  }}
                >
                  ⌘K
                </kbd>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {config.showFilterTabs && (
                <div
                  role="group"
                  aria-label="Filter users by status"
                  className="adm-pill-group"
                >
                  {(
                    [
                      { id: "all", label: "All Accounts" },
                      { id: "active", label: "Active" },
                      { id: "deactivated", label: "Deactivated" },
                      { id: "locked", label: "Locked" },
                    ] as const
                  ).map((tab) => {
                    const active = filter === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          setFilter(tab.id);
                          setPage(1);
                        }}
                        className={`adm-pill ${active ? "is-active" : ""}`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              )}

              <button
                type="button"
                onClick={() => toggleSort(sortKey === "name" ? "registered" : "name")}
                className="adm-btn adm-btn--secondary"
              >
                <ArrowUpDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="capitalize whitespace-nowrap">
                  Sort: {sortKey ?? "Default"} ({sortDir === "asc" ? "↑" : "↓"})
                </span>
              </button>

              <div className="adm-page-header__meta adm-tabular">
                <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="whitespace-nowrap">
                  <strong style={{ color: "var(--adm-text)" }}>
                    {processedRows.length}
                  </strong>{" "}
                  / {rows.length}{" "}
                  {processedRows.length === 1 ? config.singularLabel : config.pluralLabel}
                </span>
              </div>
            </div>
          </div>

          {(debouncedSearch || filter !== "all") && (
            <div
              className="flex flex-wrap items-center gap-2 border-t pt-2.5"
              style={{ borderColor: "var(--adm-border)" }}
            >
              <span
                className="text-[0.72rem] font-semibold uppercase tracking-wider"
                style={{ color: "var(--adm-text-muted)" }}
              >
                Active filters:
              </span>
              {filter !== "all" && (
                <button
                  type="button"
                  onClick={() => {
                    setFilter("all");
                    setPage(1);
                  }}
                  className="adm-badge adm-badge--accent capitalize cursor-pointer"
                >
                  <span>Status: {filter}</span>
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
              {debouncedSearch && (
                <button
                  type="button"
                  onClick={() => setSearchInput("")}
                  className="adm-badge adm-badge--neutral cursor-pointer"
                >
                  <span>Query: &ldquo;{debouncedSearch}&rdquo;</span>
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </section>

        {/* Error State */}
        {error && !isLoading && (
          <div role="alert" className="adm-alert adm-alert--danger">
            <span className="inline-flex items-center gap-2 font-semibold">
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              Failed to load {config.pluralLabel}.
            </span>
            <button
              type="button"
              onClick={() => void mutate()}
              className="adm-btn adm-btn--secondary adm-btn--sm"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </button>
          </div>
        )}

        {/* Table Card (Desktop / Tablet >= 640px) + Stacked Cards (< 640px) */}
        <div className="adm-table-card">
          {/* Desktop/Tablet Table */}
          <div className="adm-table-wrap hidden sm:block">
            <table className="adm-table min-w-[920px]">
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">Role</th>
                  <th scope="col" aria-sort={getAriaSort("name")}>
                    <button
                      type="button"
                      onClick={() => toggleSort("name")}
                      className="inline-flex min-h-[32px] items-center gap-1 uppercase cursor-pointer"
                    >
                      Name
                      {renderSortIcon("name")}
                    </button>
                  </th>
                  {config.showUsernameColumn && <th scope="col">Username</th>}
                  <th scope="col">
                    {config.showAccountStatusColumn ? "Online Status" : "Status"}
                  </th>
                  {config.showAccountStatusColumn && (
                    <th scope="col">Account Status</th>
                  )}
                  <th scope="col">Lock Status</th>
                  <th scope="col" aria-sort={getAriaSort("attempts")}>
                    <button
                      type="button"
                      onClick={() => toggleSort("attempts")}
                      className="inline-flex min-h-[32px] items-center gap-1 uppercase cursor-pointer"
                    >
                      Failed Attempts
                      {renderSortIcon("attempts")}
                    </button>
                  </th>
                  {config.showLastSeenColumn && <th scope="col">Last Seen</th>}
                  <th scope="col" aria-sort={getAriaSort("registered")}>
                    <button
                      type="button"
                      onClick={() => toggleSort("registered")}
                      className="inline-flex min-h-[32px] items-center gap-1 uppercase cursor-pointer"
                    >
                      Registered
                      {renderSortIcon("registered")}
                    </button>
                  </th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {isLoading ? (
                  Array.from({ length: 5 }).map((_, i) => (
                    <tr key={i}>
                      <td colSpan={colSpan}>
                        <div
                          className="h-8 w-full animate-pulse rounded-lg"
                          style={{ backgroundColor: "var(--adm-surface-subtle)" }}
                        />
                      </td>
                    </tr>
                  ))
                ) : visibleRows.length === 0 ? (
                  <tr>
                    <td colSpan={colSpan} className="!p-0">
                      <div className="adm-empty-state">
                        <UserX
                          className="mx-auto mb-2.5 h-9 w-9 opacity-45"
                          aria-hidden="true"
                        />
                        <p className="adm-empty-state__title">
                          {debouncedSearch || filter !== "all"
                            ? `No matching ${config.pluralLabel} found`
                            : config.emptyText}
                        </p>
                        <p className="adm-empty-state__desc">
                          {debouncedSearch || filter !== "all"
                            ? "Try adjusting your search query or status filter."
                            : `New ${config.pluralLabel} will appear here once registered.`}
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  visibleRows.map((row, idx) => {
                    const rowNum = config.enablePagination
                      ? (safePage - 1) * ROWS_PER_PAGE + idx + 1
                      : idx + 1;
                    const isSelf = currentUserId !== null && row.id === currentUserId;
                    const isOnline = row.status === "active";
                    const attempts = row.failed_attempts || 0;

                    return (
                      <tr
                        key={row.id}
                        className={
                          !row.is_active && config.showAccountStatusColumn
                            ? "opacity-70"
                            : ""
                        }
                      >
                        <td
                          className="adm-tabular text-[0.75rem]"
                          style={{ color: "var(--adm-text-muted)" }}
                        >
                          {rowNum}
                        </td>
                        <td>
                          <span className="adm-badge adm-badge--accent capitalize">
                            {row.role}
                          </span>
                        </td>
                        <td>
                          <div
                            className="text-[0.86rem] font-semibold"
                            style={{ color: "var(--adm-text)" }}
                          >
                            {row.fullname}
                            {isSelf && (
                              <span className="adm-badge adm-badge--success ml-1.5">
                                You
                              </span>
                            )}
                          </div>
                        </td>
                        {config.showUsernameColumn && (
                          <td
                            className="font-mono text-[0.78rem]"
                            style={{ color: "var(--adm-text-muted)" }}
                          >
                            {row.email || "—"}
                          </td>
                        )}
                        <td>
                          <span
                            className={`adm-badge ${
                              isOnline ? "adm-badge--success" : "adm-badge--neutral"
                            }`}
                          >
                            <span
                              className={`inline-block h-1.5 w-1.5 rounded-full bg-current ${
                                isOnline ? "acct-pulse-dot" : ""
                              }`}
                              aria-hidden="true"
                            />
                            {isOnline ? "Active" : "Offline"}
                          </span>
                        </td>
                        {config.showAccountStatusColumn && (
                          <td>
                            <span
                              className={`adm-badge ${
                                row.is_active
                                  ? "adm-badge--success"
                                  : "adm-badge--danger"
                              }`}
                            >
                              {row.is_active ? (
                                <>
                                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                  Enabled
                                </>
                              ) : (
                                <>
                                  <PauseCircle className="h-3 w-3" aria-hidden="true" />
                                  Deactivated
                                </>
                              )}
                            </span>
                          </td>
                        )}
                        <td>
                          {row.is_locked ? (
                            <div>
                              <span className="adm-badge adm-badge--danger">
                                <Lock className="h-3 w-3" aria-hidden="true" />
                                Locked
                              </span>
                              {row.lock_until && (
                                <div
                                  className="mt-1 text-[0.7rem]"
                                  style={{ color: "var(--adm-text-muted)" }}
                                >
                                  Until {formatTimeOnly(row.lock_until)}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="adm-badge adm-badge--success">
                              <Unlock className="h-3 w-3" aria-hidden="true" />
                              Active
                            </span>
                          )}
                        </td>
                        <td>
                          <span
                            className="adm-tabular text-[0.82rem] font-bold"
                            style={{
                              color:
                                attempts >= 3
                                  ? "var(--adm-danger)"
                                  : "var(--adm-success)",
                            }}
                          >
                            {attempts}/5
                          </span>
                        </td>
                        {config.showLastSeenColumn && (
                          <td
                            className="whitespace-nowrap text-[0.76rem]"
                            style={{ color: "var(--adm-text-secondary)" }}
                          >
                            {row.last_seen ? (
                              formatDateTime(row.last_seen)
                            ) : (
                              <span style={{ color: "var(--adm-text-muted)" }}>Never</span>
                            )}
                          </td>
                        )}
                        <td
                          className="adm-tabular whitespace-nowrap text-[0.76rem]"
                          style={{ color: "var(--adm-text-secondary)" }}
                        >
                          {formatDateOnly(row.created_at)}
                        </td>
                        <td>
                          <div className="flex flex-nowrap items-center gap-1.5">
                            {config.enableViewDetails && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  lastTriggerRef.current = e.currentTarget;
                                  setViewUser(row);
                                }}
                                className="adm-btn adm-btn--outline adm-btn--sm"
                              >
                                <IdCard className="h-3.5 w-3.5" aria-hidden="true" />
                                View
                              </button>
                            )}

                            {row.is_locked && (
                              <button
                                type="button"
                                disabled={busyId === row.id}
                                onClick={() => void handleUnlock(row)}
                                className="adm-btn adm-btn--success adm-btn--sm"
                              >
                                <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                                Unlock
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={(e) => {
                                lastTriggerRef.current = e.currentTarget;
                                setResetError(null);
                                setResetTarget(row);
                              }}
                              className="adm-btn adm-btn--warn adm-btn--sm"
                            >
                              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                              Reset
                            </button>

                            {config.enableDeactivateToggle && (
                              <button
                                type="button"
                                disabled={isSelf}
                                title={
                                  isSelf
                                    ? "You cannot deactivate your own signed-in account"
                                    : row.is_active
                                    ? "Deactivate account"
                                    : "Reactivate account"
                                }
                                onClick={(e) => {
                                  lastTriggerRef.current = e.currentTarget;
                                  setConfirmState({
                                    variant: row.is_active ? "deactivate" : "reactivate",
                                    row,
                                  });
                                }}
                                className={`adm-btn adm-btn--sm ${
                                  row.is_active ? "adm-btn--warn" : "adm-btn--success"
                                }`}
                              >
                                {row.is_active ? (
                                  <>
                                    <PauseCircle className="h-3.5 w-3.5" aria-hidden="true" />
                                    Deactivate
                                  </>
                                ) : (
                                  <>
                                    <PlayCircle className="h-3.5 w-3.5" aria-hidden="true" />
                                    Reactivate
                                  </>
                                )}
                              </button>
                            )}

                            <button
                              type="button"
                              disabled={isSelf}
                              title={
                                isSelf
                                  ? "You cannot delete your own signed-in account"
                                  : `Delete ${row.fullname}`
                              }
                              aria-label={
                                isSelf
                                  ? `Cannot delete your own account (${row.fullname})`
                                  : `Delete ${row.fullname}`
                              }
                              onClick={(e) => {
                                lastTriggerRef.current = e.currentTarget;
                                setConfirmState({ variant: "delete", row });
                              }}
                              className="adm-btn adm-btn--danger adm-btn--icon shrink-0"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Mobile Stacked Cards (< 640px) */}
          <div className="divide-y sm:hidden" style={{ borderColor: "var(--adm-border)" }}>
            {isLoading ? (
              Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="p-4">
                  <div
                    className="h-24 w-full animate-pulse rounded-xl"
                    style={{ backgroundColor: "var(--adm-surface-subtle)" }}
                  />
                </div>
              ))
            ) : visibleRows.length === 0 ? (
              <div className="adm-empty-state">
                <UserX
                  className="mx-auto mb-2 h-8 w-8 opacity-45"
                  aria-hidden="true"
                />
                <p className="adm-empty-state__title">
                  {debouncedSearch || filter !== "all"
                    ? `No matching ${config.pluralLabel} found`
                    : config.emptyText}
                </p>
              </div>
            ) : (
              visibleRows.map((row) => {
                const isSelf = currentUserId !== null && row.id === currentUserId;
                const isOnline = row.status === "active";
                return (
                  <div
                    key={row.id}
                    className={`space-y-3 p-4 ${
                      !row.is_active && config.showAccountStatusColumn ? "opacity-70" : ""
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div
                          className="truncate text-sm font-bold"
                          style={{ color: "var(--adm-text)" }}
                        >
                          {row.fullname} {isSelf ? "(You)" : ""}
                        </div>
                        {config.showUsernameColumn && (
                          <div
                            className="truncate font-mono text-xs"
                            style={{ color: "var(--adm-text-muted)" }}
                          >
                            {row.email}
                          </div>
                        )}
                      </div>
                      <span
                        className={`adm-badge shrink-0 ${
                          isOnline ? "adm-badge--success" : "adm-badge--neutral"
                        }`}
                      >
                        {isOnline ? "Active" : "Offline"}
                      </span>
                    </div>

                    <div
                      className="flex flex-wrap gap-2 text-xs"
                      style={{ color: "var(--adm-text-muted)" }}
                    >
                      <span>Registered: {formatDateOnly(row.created_at)}</span>
                      <span>· Attempts: {row.failed_attempts || 0}/5</span>
                      {row.is_locked && (
                        <span style={{ color: "var(--adm-danger)" }}>· Locked</span>
                      )}
                      {config.showAccountStatusColumn && !row.is_active && (
                        <span style={{ color: "var(--adm-warn)" }}>· Deactivated</span>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {config.enableViewDetails && (
                        <button
                          type="button"
                          onClick={(e) => {
                            lastTriggerRef.current = e.currentTarget;
                            setViewUser(row);
                          }}
                          className="adm-btn adm-btn--outline adm-btn--sm min-h-[44px]"
                        >
                          View
                        </button>
                      )}
                      {row.is_locked && (
                        <button
                          type="button"
                          disabled={busyId === row.id}
                          onClick={() => void handleUnlock(row)}
                          className="adm-btn adm-btn--success adm-btn--sm min-h-[44px]"
                        >
                          Unlock
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          lastTriggerRef.current = e.currentTarget;
                          setResetError(null);
                          setResetTarget(row);
                        }}
                        className="adm-btn adm-btn--warn adm-btn--sm min-h-[44px]"
                      >
                        Reset
                      </button>
                      {config.enableDeactivateToggle && (
                        <button
                          type="button"
                          disabled={isSelf}
                          onClick={(e) => {
                            lastTriggerRef.current = e.currentTarget;
                            setConfirmState({
                              variant: row.is_active ? "deactivate" : "reactivate",
                              row,
                            });
                          }}
                          className={`adm-btn adm-btn--sm min-h-[44px] ${
                            row.is_active ? "adm-btn--warn" : "adm-btn--success"
                          }`}
                        >
                          {row.is_active ? "Deactivate" : "Reactivate"}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isSelf}
                        aria-label={`Delete ${row.fullname}`}
                        onClick={(e) => {
                          lastTriggerRef.current = e.currentTarget;
                          setConfirmState({ variant: "delete", row });
                        }}
                        className="adm-btn adm-btn--danger adm-btn--icon !h-11 !w-11"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Pagination (Users / Members page, matching legacy 10 rows/page) */}
          {config.enablePagination && processedRows.length > ROWS_PER_PAGE && (
            <div
              className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
              style={{
                borderTop: "1px solid var(--adm-border)",
                backgroundColor: "var(--adm-surface-subtle)",
              }}
            >
              <div
                className="adm-tabular text-[0.78rem]"
                style={{ color: "var(--adm-text-secondary)" }}
              >
                Showing{" "}
                <strong style={{ color: "var(--adm-text)" }}>
                  {(safePage - 1) * ROWS_PER_PAGE + 1}–
                  {Math.min(safePage * ROWS_PER_PAGE, processedRows.length)}
                </strong>{" "}
                of{" "}
                <strong style={{ color: "var(--adm-text)" }}>
                  {processedRows.length}
                </strong>{" "}
                {config.pluralLabel}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="adm-btn adm-btn--secondary adm-btn--sm min-h-[44px]"
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Prev
                </button>

                {getPageRange(safePage, totalPages).map((item, idx) =>
                  item === "…" ? (
                    <span
                      key={`e-${idx}`}
                      className="px-2 text-xs"
                      style={{ color: "var(--adm-text-muted)" }}
                    >
                      …
                    </span>
                  ) : (
                    <button
                      key={item}
                      type="button"
                      aria-current={item === safePage ? "page" : undefined}
                      onClick={() => setPage(item)}
                      className={`adm-btn adm-btn--sm min-h-[44px] min-w-[44px] ${
                        item === safePage ? "adm-btn--primary" : "adm-btn--secondary"
                      }`}
                    >
                      {item}
                    </button>
                  )
                )}

                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="adm-btn adm-btn--secondary adm-btn--sm min-h-[44px]"
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Modals */}
        {config.enableAddModal && config.addRole && (
          <AddAccountModal
            open={addOpen}
            role={config.addRole}
            submitting={modalSubmitting}
            error={addError}
            onClose={() => {
              setAddOpen(false);
              restoreFocus();
            }}
            onSubmit={handleCreateAccount}
          />
        )}

        <ResetPasswordModal
          open={resetTarget !== null}
          account={resetTarget}
          submitting={modalSubmitting}
          error={resetError}
          onClose={() => {
            setResetTarget(null);
            restoreFocus();
          }}
          onSubmit={handleResetPassword}
        />

        <ConfirmActionModal
          open={confirmState !== null}
          variant={confirmState?.variant ?? "delete"}
          title={
            confirmState?.variant === "deactivate"
              ? "Deactivate Account"
              : confirmState?.variant === "reactivate"
              ? "Reactivate Account"
              : "Confirm Delete"
          }
          leadText={
            confirmState?.variant === "deactivate"
              ? "Deactivate"
              : confirmState?.variant === "reactivate"
              ? "Reactivate"
              : config.deletePromptPrefix
          }
          personName={confirmState?.row.fullname ?? ""}
          subtext={
            confirmState?.variant === "deactivate"
              ? "The user will be logged out and blocked from logging in. You can reactivate them at any time."
              : confirmState?.variant === "reactivate"
              ? "The user will be able to log in and use the library again."
              : config.deleteSubtext
          }
          confirmLabel={
            confirmState?.variant === "deactivate"
              ? "Deactivate"
              : confirmState?.variant === "reactivate"
              ? "Reactivate"
              : "Delete"
          }
          submitting={modalSubmitting}
          onCancel={() => {
            setConfirmState(null);
            restoreFocus();
          }}
          onConfirm={handleConfirmAction}
        />

        {config.enableViewDetails && (
          <UserDetailsModal
            open={viewUser !== null}
            user={viewUser}
            onClose={() => {
              setViewUser(null);
              restoreFocus();
            }}
          />
        )}

        {/* Toast Notifications */}
        {toasts.length > 0 && (
          <div
            aria-live="polite"
            className="fixed bottom-[22px] right-[22px] z-[9999] flex max-w-[340px] flex-col gap-2"
          >
            {toasts.map((t) => (
              <div
                key={t.id}
                className="flex items-center gap-2.5 rounded-[12px] px-4 py-3 text-[0.84rem]"
                style={{
                  backgroundColor: "var(--adm-surface-raised)",
                  border: `1px solid ${
                    t.type === "success"
                      ? "rgba(var(--accent2-rgb), 0.45)"
                      : t.type === "warn"
                      ? "rgba(var(--warn-rgb), 0.45)"
                      : "rgba(var(--danger-rgb), 0.45)"
                  }`,
                  boxShadow: "var(--adm-shadow-lg)",
                  color: "var(--adm-text)",
                }}
              >
                {t.type === "success" ? (
                  <CheckCircle2
                    className="h-4 w-4 shrink-0"
                    style={{ color: "var(--adm-success)" }}
                    aria-hidden="true"
                  />
                ) : t.type === "warn" ? (
                  <PauseCircle
                    className="h-4 w-4 shrink-0"
                    style={{ color: "var(--adm-warn)" }}
                    aria-hidden="true"
                  />
                ) : (
                  <AlertCircle
                    className="h-4 w-4 shrink-0"
                    style={{ color: "var(--adm-danger)" }}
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
