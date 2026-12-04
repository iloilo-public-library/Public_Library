"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import Link from "next/link";
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BookOpen,
  Boxes,
  Check,
  CheckCircle2,
  ChevronDown,
  Database,
  Edit3,
  Eye,
  Filter,
  KeyRound,
  Layers,
  Lock,
  LockOpen,
  Pin,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
  UserCheck,
  UserX,
  Users,
  X,
  XCircle,
} from "lucide-react";
import { StaffShell } from "@/components/layout/StaffShell";
import { LibraryTooltip } from "@/components/ui/tooltip";
import { AdminActionModals, type AdminModalState } from "@/components/admin/AdminActionModals";
import { apiMutate, swrPrivateConfig } from "@/lib/api";

export interface ColumnDef {
  key: string;
  label: string;
  mono?: boolean;
}

function BookTableTitleCell({
  title,
  thumbnailUrl,
}: {
  title: string;
  thumbnailUrl: string | null;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const trimmed = thumbnailUrl?.trim() || "";
  const showImage = Boolean(trimmed) && failedSrc !== trimmed;
  const truncatedTitle = title.length > 52 ? `${title.slice(0, 52)}…` : title;

  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <div className="flex h-11 w-8 shrink-0 items-center justify-center overflow-hidden rounded-md border border-white/12 bg-bg1/70">
        {showImage ? (
          <img
            src={trimmed}
            alt={`Cover of ${title}`}
            loading="lazy"
            onError={() => setFailedSrc(trimmed)}
            className="h-full w-full object-cover"
          />
        ) : (
          <BookOpen className="h-3.5 w-3.5 text-tl/45" aria-hidden="true" />
        )}
      </div>
      <span className="truncate font-medium">{truncatedTitle}</span>
    </div>
  );
}

interface AdminResourceViewProps {
  title: string;
  accentWord: string;
  subtitle: string;
  resource: string;
  columns: ColumnDef[];
  role?: "admin" | "librarian";
}

interface KpiSummaryItem {
  label: string;
  value: number;
  hint: string;
  tone: "accent" | "success" | "warn" | "danger";
  icon: typeof BookOpen;
}

const CREATE_BUTTON_LABELS: Record<string, string> = {
  books: "Add Book",
  users: "Add User",
  librarians: "Add Librarian",
  admins: "Add Admin",
  library_cards: "Issue Library Card",
  returns: "Record Return",
  events: "Create Event",
  announcements: "Post Notice",
};

const SEARCH_PLACEHOLDERS: Record<string, string> = {
  books: "Search titles, authors, ISBN, Book ID, call number, or subject...",
  inventory: "Search book title, Book ID, accession barcode, or shelf location...",
  account_requests: "Search applicant name, email address, or request reason...",
  library_cards: "Search borrower name, card number, phone, or borrowed title...",
  returns: "Search borrower name, returned book title, or ISBN...",
  events: "Search event title, category, location, or date...",
  announcements: "Search announcement title, message body, or author...",
  users: "Search member name, email address, phone, or school...",
  librarians: "Search librarian name, email address, or phone...",
  admins: "Search administrator name, email address, or phone...",
};

export function AdminResourceView({
  title,
  accentWord,
  subtitle,
  resource,
  columns,
  role = "admin",
}: AdminResourceViewProps) {
  const isLibrarian = role === "librarian";
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [modal, setModal] = useState<AdminModalState>({ type: "none" });
  const [actionBanner, setActionBanner] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  const [conditionMenuOpen, setConditionMenuOpen] = useState(false);
  const [categoryMenuOpen, setCategoryMenuOpen] = useState(false);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const lastModalTriggerRef = useRef<HTMLElement | null>(null);
  const conditionMenuRef = useRef<HTMLDivElement>(null);
  const categoryMenuRef = useRef<HTMLDivElement>(null);
  const sortMenuRef = useRef<HTMLDivElement>(null);

  // Cmd/Ctrl+K shortcut & outside-click dismissal matching Browse Catalog
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === "Escape") {
        setConditionMenuOpen(false);
        setCategoryMenuOpen(false);
        setSortMenuOpen(false);
      }
    };
    const onMouseDown = (e: MouseEvent) => {
      if (
        conditionMenuRef.current &&
        !conditionMenuRef.current.contains(e.target as Node)
      ) {
        setConditionMenuOpen(false);
      }
      if (
        categoryMenuRef.current &&
        !categoryMenuRef.current.contains(e.target as Node)
      ) {
        setCategoryMenuOpen(false);
      }
      if (sortMenuRef.current && !sortMenuRef.current.contains(e.target as Node)) {
        setSortMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onMouseDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onMouseDown);
    };
  }, []);

  const toggleSort = (colKey: string) => {
    if (sortCol === colKey) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortCol(colKey);
      setSortDir(
        colKey === "available_copies" ||
          colKey === "damaged_copies" ||
          colKey === "destroyed_copies" ||
          colKey === "lost_copies"
          ? "desc"
          : "asc"
      );
    }
  };

  const { data, error, isLoading, mutate } = useSWR<{ rows?: Record<string, unknown>[] }>(
    `/api/admin/data?resource=${encodeURIComponent(resource)}`,
    swrPrivateConfig
  );

  const openModal = useCallback((next: AdminModalState, trigger?: HTMLElement | null) => {
    const activeEl =
      trigger ??
      (typeof document !== "undefined" && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null);
    lastModalTriggerRef.current = activeEl;
    setModal(next);
  }, []);

  const handleCloseModal = useCallback(() => {
    setModal({ type: "none" });
  }, []);

  const handleModalCompleted = useCallback(() => {
    void mutate();
  }, [mutate]);

  const rows = useMemo(() => {
    const raw = data?.rows ?? [];
    if (isLibrarian && resource === "account_requests") {
      return raw.filter((row) => String(row.request_type) === "renew");
    }
    return raw;
  }, [data?.rows, isLibrarian, resource]);

  // Collection categories & counts for Books / Inventory (matches Browse Catalog)
  const { categories, categoryCounts } = useMemo(() => {
    const counts = new Map<string, number>();
    if (resource === "books" || resource === "inventory") {
      for (const r of rows) {
        const cat = String(r.category || r.class || "").trim();
        if (cat && !cat.startsWith("gAAAAAB")) {
          counts.set(cat, (counts.get(cat) ?? 0) + 1);
        }
      }
    }
    const sorted = Array.from(counts.keys()).sort((a, b) => a.localeCompare(b));
    return { categories: ["All", ...sorted], categoryCounts: counts };
  }, [rows, resource]);

  const checkRowMatchesStatus = useCallback(
    (row: Record<string, unknown>, filterId: string) => {
      if (filterId === "all") return true;
      if (resource === "account_requests") {
        return String(row.status) === filterId;
      }
      if (resource === "inventory" || resource === "books") {
        const avail = Number(row.available_copies ?? 0);
        const dmg = Number(row.damaged_copies ?? 0);
        const destroyed = Number(row.destroyed_copies ?? 0);
        const lost = Number(row.lost_copies ?? 0);
        const copies = Array.isArray(row.copies) ? (row.copies as Record<string, unknown>[]) : [];
        const hasDestroyedCopy =
          destroyed > 0 || copies.some((cp) => String(cp.condition) === "Destroyed");
        const hasDamagedCopy =
          dmg > 0 ||
          copies.some(
            (cp) => String(cp.condition) === "Damaged" || String(cp.condition) === "Under Repair"
          );
        const hasLostCopy =
          lost > 0 || copies.some((cp) => String(cp.condition) === "Lost");

        if (filterId === "all_good") {
          return avail > 0 && !hasDamagedCopy && !hasDestroyedCopy && !hasLostCopy;
        }
        if (filterId === "available") return avail > 0;
        if (filterId === "damaged") return hasDamagedCopy;
        if (filterId === "destroyed") return hasDestroyedCopy;
        if (filterId === "lost") return hasLostCopy;
        if (filterId === "out_of_stock") return avail <= 0;
      }
      if (resource === "users" || resource === "librarians" || resource === "admins") {
        if (filterId === "pending") return !Boolean(row.is_approved);
        if (filterId === "locked") return Boolean(row.is_locked);
        if (filterId === "inactive") return !Boolean(row.is_active);
      }
      return true;
    },
    [resource]
  );

  const statusFilterOptions = useMemo(() => {
    if (resource === "inventory" || resource === "books") {
      return [
        { id: "all", label: "All Conditions" },
        { id: "all_good", label: "All Good" },
        { id: "available", label: "Available Copies (>0)" },
        { id: "damaged", label: "Has Damaged Copies" },
        { id: "destroyed", label: "Has Destroyed Copies" },
        { id: "lost", label: "Has Lost Copies" },
        { id: "out_of_stock", label: "Out of Stock" },
      ];
    }
    if (resource === "account_requests") {
      return [
        { id: "all", label: "All Requests" },
        { id: "pending", label: "Pending Review" },
        { id: "approved", label: "Approved" },
        { id: "rejected", label: "Rejected" },
      ];
    }
    if (resource === "users" || resource === "librarians" || resource === "admins") {
      return [
        { id: "all", label: "All Accounts" },
        { id: "pending", label: "Pending Approval" },
        { id: "locked", label: "Locked Accounts" },
        { id: "inactive", label: "Deactivated" },
      ];
    }
    return [];
  }, [resource]);

  const statusCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const opt of statusFilterOptions) {
      map.set(
        opt.id,
        rows.filter((r) => checkRowMatchesStatus(r, opt.id)).length
      );
    }
    return map;
  }, [rows, statusFilterOptions, checkRowMatchesStatus]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = rows.filter((row) => {
      if (!checkRowMatchesStatus(row, statusFilter)) return false;
      if (
        (resource === "books" || resource === "inventory") &&
        selectedCategory !== "All"
      ) {
        const cat = String(row.category || row.class || "").trim();
        if (cat !== selectedCategory) return false;
      }
      if (!q) return true;
      return Object.values(row).some((v) => String(v ?? "").toLowerCase().includes(q));
    });

    if (!sortCol) return list;

    return [...list].sort((a, b) => {
      const av = a[sortCol];
      const bv = b[sortCol];
      const aNum = Number(av);
      const bNum = Number(bv);
      let cmp = 0;
      if (
        av !== null &&
        bv !== null &&
        av !== "" &&
        bv !== "" &&
        !Number.isNaN(aNum) &&
        !Number.isNaN(bNum)
      ) {
        cmp = aNum - bNum;
      } else {
        cmp = String(av ?? "").localeCompare(String(bv ?? ""), undefined, { numeric: true });
      }
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [rows, search, resource, statusFilter, selectedCategory, sortCol, sortDir, checkRowMatchesStatus]);

  // Resource-aware KPI Strip
  const kpiItems = useMemo<KpiSummaryItem[]>(() => {
    if (resource === "books") {
      const borrowable = rows.filter((r) => Boolean(r.is_borrowable)).length;
      const availableCopies = rows.reduce(
        (sum, r) => sum + Math.max(0, Number(r.available_copies ?? 0)),
        0
      );
      const flagged = rows.filter(
        (r) => Number(r.damaged_copies ?? 0) > 0 || Number(r.available_copies ?? 0) <= 0
      ).length;
      return [
        {
          label: "Total Titles",
          value: rows.length,
          hint: "Cataloged records",
          tone: "accent",
          icon: BookOpen,
        },
        {
          label: "Borrowable",
          value: borrowable,
          hint: "Open for checkout",
          tone: "success",
          icon: CheckCircle2,
        },
        {
          label: "Available Copies",
          value: availableCopies,
          hint: "Ready on shelf",
          tone: "accent",
          icon: Layers,
        },
        {
          label: "Needs Attention",
          value: flagged,
          hint: "Out of stock or damaged",
          tone: flagged > 0 ? "warn" : "success",
          icon: AlertTriangle,
        },
      ];
    }

    if (resource === "inventory") {
      const totalCopies = rows.reduce(
        (sum, r) => sum + Math.max(0, Number(r.volumes ?? 0)),
        0
      );
      const availableCopies = rows.reduce(
        (sum, r) => sum + Math.max(0, Number(r.available_copies ?? 0)),
        0
      );
      const flaggedCopies = rows.reduce(
        (sum, r) =>
          sum +
          Math.max(0, Number(r.damaged_copies ?? 0)) +
          Math.max(0, Number(r.destroyed_copies ?? 0)) +
          Math.max(0, Number(r.lost_copies ?? 0)),
        0
      );
      return [
        {
          label: "Cataloged Titles",
          value: rows.length,
          hint: "Tracked inventory lines",
          tone: "accent",
          icon: Boxes,
        },
        {
          label: "Total Copies",
          value: totalCopies,
          hint: "Physical volumes held",
          tone: "accent",
          icon: Layers,
        },
        {
          label: "Available Copies",
          value: availableCopies,
          hint: "Ready for circulation",
          tone: "success",
          icon: CheckCircle2,
        },
        {
          label: "Flagged Copies",
          value: flaggedCopies,
          hint: "Damaged, destroyed, or lost",
          tone: flaggedCopies > 0 ? "danger" : "success",
          icon: AlertTriangle,
        },
      ];
    }

    if (resource === "users" || resource === "librarians" || resource === "admins") {
      const activeCount = rows.filter((r) => Boolean(r.is_active)).length;
      const pendingCount = rows.filter((r) => !Boolean(r.is_approved)).length;
      const lockedCount = rows.filter((r) => Boolean(r.is_locked)).length;
      return [
        {
          label: "Total Accounts",
          value: rows.length,
          hint: "Registered records",
          tone: "accent",
          icon: Users,
        },
        {
          label: "Active Accounts",
          value: activeCount,
          hint: "Enabled for access",
          tone: "success",
          icon: CheckCircle2,
        },
        {
          label: "Pending Approval",
          value: pendingCount,
          hint: "Awaiting review",
          tone: pendingCount > 0 ? "warn" : "success",
          icon: UserCheck,
        },
        {
          label: "Locked Accounts",
          value: lockedCount,
          hint: "Security hold",
          tone: lockedCount > 0 ? "danger" : "success",
          icon: Lock,
        },
      ];
    }

    return [
      {
        label: "Total Records",
        value: rows.length,
        hint: "In current ledger",
        tone: "accent",
        icon: Database,
      },
      {
        label: "Matching Filter",
        value: filtered.length,
        hint: "Visible in table",
        tone: "success",
        icon: SlidersHorizontal,
      },
    ];
  }, [resource, rows, filtered.length]);

  const hasActiveFilters =
    search.trim() !== "" || statusFilter !== "all" || selectedCategory !== "All";

  const activeStatusLabel =
    statusFilterOptions.find((o) => o.id === statusFilter)?.label ?? "All";

  const activeSortLabel = useMemo(() => {
    if (!sortCol) return "Default Order";
    const col = columns.find((c) => c.key === sortCol);
    return `${col?.label ?? sortCol} (${sortDir === "asc" ? "↑" : "↓"})`;
  }, [sortCol, sortDir, columns]);

  const runQuickAction = async (
    method: "POST" | "PUT" | "DELETE",
    action: string,
    id: number,
    payload: Record<string, unknown>,
    successMsg: string
  ) => {
    setActionBanner(null);
    try {
      await apiMutate("/api/admin/data", {
        method,
        body: { resource, action, id, payload },
      });
      setActionBanner({ type: "ok", text: successMsg });
      await mutate();
    } catch (err) {
      setActionBanner({
        type: "err",
        text: err instanceof Error ? err.message : "Action failed.",
      });
    }
  };

  const formatCell = (colKey: string, value: unknown, row?: Record<string, unknown>) => {
    if (resource === "books" && colKey === "title") {
      const thumb = typeof row?.thumbnail_url === "string" ? row.thumbnail_url : null;
      return <BookTableTitleCell title={String(value || "Untitled")} thumbnailUrl={thumb} />;
    }
    if (value === null || value === undefined || value === "") return "—";
    if (typeof value === "boolean") {
      return (
        <span className={`adm-badge ${value ? "adm-badge--success" : "adm-badge--neutral"}`}>
          {value ? "Yes" : "No"}
        </span>
      );
    }
    const str = String(value);
    if (str.startsWith("gAAAAAB")) {
      return (
        <LibraryTooltip label="Fernet ciphertext (add ENCRYPTION_KEY/PII_ENCRYPTION_KEY/EMAIL_ENCRYPTION_KEY in .env.local to decrypt)">
          <span className="adm-badge adm-badge--accent font-mono">[Encrypted]</span>
        </LibraryTooltip>
      );
    }
    if (colKey === "status" || colKey === "condition_status") {
      const low = str.toLowerCase();
      const badgeTone =
        low === "approved" || low === "active" || low === "available" || low === "all good"
          ? "adm-badge--success"
          : low.includes("destroyed") ||
              low === "rejected" ||
              low === "out of stock" ||
              low.includes("lost")
            ? "adm-badge--danger"
            : low === "pending" ||
                low === "low stock" ||
                low.includes("damaged") ||
                low.includes("repair")
              ? "adm-badge--warn"
              : "adm-badge--neutral";
      return <span className={`adm-badge capitalize ${badgeTone}`}>{str}</span>;
    }
    if (colKey === "catalog_code") {
      const code = str && str !== "undefined" && str !== "null" ? str : "CAT-AUTO";
      return <span className="adm-badge adm-badge--accent font-mono">{code}</span>;
    }
    if (colKey === "book_id" || (colKey === "id" && resource === "books")) {
      return <span className="adm-badge adm-badge--accent font-mono">#{str}</span>;
    }
    if (colKey === "damaged_copies") {
      const num = Number(str);
      return (
        <span
          className={`adm-badge adm-tabular font-mono ${
            num > 0 ? "adm-badge--warn" : "adm-badge--neutral"
          }`}
        >
          {num}
        </span>
      );
    }
    if (colKey === "destroyed_copies" || colKey === "lost_copies") {
      const num = Number(str);
      return (
        <span
          className={`adm-badge adm-tabular font-mono ${
            num > 0 ? "adm-badge--danger" : "adm-badge--neutral"
          }`}
        >
          {num}
        </span>
      );
    }
    if (colKey === "available_copies") {
      const num = Number(str);
      return (
        <span
          className={`adm-badge adm-tabular font-mono ${
            num > 0 ? "adm-badge--success" : "adm-badge--danger"
          }`}
        >
          {num}
        </span>
      );
    }
    if (
      (colKey === "created_at" || colKey === "last_seen" || colKey === "reviewed_at") &&
      str.includes("T")
    ) {
      const d = new Date(str);
      if (!Number.isNaN(d.getTime())) {
        return d.toLocaleString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
          hour: "numeric",
          minute: "2-digit",
        });
      }
    }
    return str.length > 52 ? `${str.slice(0, 52)}…` : str;
  };

  const createLabel =
    isLibrarian && (resource === "users" || resource === "librarians" || resource === "admins")
      ? undefined
      : CREATE_BUTTON_LABELS[resource];

  const HeaderIcon =
    resource === "books"
      ? BookOpen
      : resource === "inventory"
        ? Boxes
        : resource === "users" || resource === "librarians" || resource === "admins"
          ? Users
          : Database;

  return (
    <StaffShell title={`${title} ${accentWord}`.trim()} role={role}>
      <div className="adm-page">
        {/* Structured Institutional Civic Page Header */}
        <header className="adm-page-header !mb-0">
          <div className="adm-page-header__row">
            <div className="adm-page-header__identity">
              <div className="adm-page-header__icon">
                <HeaderIcon className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="adm-page-header__eyebrow">
                  {isLibrarian
                    ? "Iloilo City Public Library · Librarian Desk"
                    : "Iloilo City Public Library · Administration"}
                </div>
                <h1 className="adm-page-header__title">
                  {title}{" "}
                  <span style={{ color: "var(--adm-accent)" }}>{accentWord}</span>
                </h1>
                <p className="adm-page-header__subtitle">{subtitle}</p>
              </div>
            </div>

            <div className="adm-page-header__actions">
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch("");
                    setStatusFilter("all");
                    setSelectedCategory("All");
                  }}
                  className="adm-btn adm-btn--ghost adm-btn--sm"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  Reset filters
                </button>
              )}
              {createLabel && (
                <button
                  type="button"
                  onClick={(e) => openModal({ type: "create" }, e.currentTarget)}
                  className="adm-btn adm-btn--primary adm-btn--sm"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  {createLabel}
                </button>
              )}
              <LibraryTooltip label="Refresh records">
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
              </LibraryTooltip>
            </div>
          </div>
        </header>

        {/* KPI Summary Strip */}
        <section aria-label={`${title} ${accentWord} summary`}>
          <div className="adm-section-head">
            <h2 className="adm-section-heading">Summary</h2>
            <span className="adm-section-meta">
              {rows.length.toLocaleString()} total records
            </span>
          </div>
          <div
            className={`adm-kpi-strip adm-kpi-strip--cols-${kpiItems.length} !mb-0`}
          >
            {kpiItems.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.label}
                  className={`adm-kpi-card adm-kpi-card--${item.tone}`}
                >
                  <div className="adm-kpi-card__top">
                    <span className="adm-kpi-card__label">{item.label}</span>
                    <span className="adm-kpi-card__icon">
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                  </div>
                  <div className="adm-kpi-card__body">
                    {isLoading ? (
                      <div
                        className="mt-1 h-7 w-14 animate-pulse rounded"
                        style={{ backgroundColor: "var(--adm-surface-subtle)" }}
                      />
                    ) : (
                      <div className="adm-kpi-card__value adm-tabular">
                        {item.value.toLocaleString()}
                      </div>
                    )}
                    <div className="adm-kpi-card__hint">{item.hint}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {actionBanner && (
          <div
            role={actionBanner.type === "err" ? "alert" : "status"}
            className={`adm-alert ${
              actionBanner.type === "ok" ? "adm-alert--success" : "adm-alert--danger"
            }`}
          >
            <span>{actionBanner.text}</span>
            <button
              type="button"
              onClick={() => setActionBanner(null)}
              aria-label="Dismiss notification"
              className="cursor-pointer opacity-80 transition hover:opacity-100"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Unified Toolbar Card */}
        <section className="adm-toolbar !mb-0" aria-label="Search and filter records">
          <div className="adm-toolbar__row">
            <div className="adm-search-box">
              <Search className="adm-search-icon h-4 w-4" aria-hidden="true" />
              <input
                ref={searchInputRef}
                id={`admin-search-${resource}`}
                name="search"
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label={
                  SEARCH_PLACEHOLDERS[resource] ||
                  `Search ${resource.replace(/_/g, " ")} records`
                }
                placeholder={
                  SEARCH_PLACEHOLDERS[resource] ||
                  `Search ${rows.length} ${resource.replace(/_/g, " ")} record(s)...`
                }
                className="adm-search-input pr-16"
              />
              {search ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearch("");
                    searchInputRef.current?.focus();
                  }}
                  aria-label="Clear search"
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
              {/* Collection Popover (for books & inventory) */}
              {(resource === "books" || resource === "inventory") && (isLoading || categories.length > 1) && (
                <div ref={categoryMenuRef} className="relative">
                  <button
                    type="button"
                    disabled={isLoading || categories.length <= 1}
                    onClick={() => {
                      setCategoryMenuOpen((v) => !v);
                      setConditionMenuOpen(false);
                      setSortMenuOpen(false);
                    }}
                    aria-expanded={categoryMenuOpen}
                    className={`adm-btn ${
                      selectedCategory !== "All" ? "adm-btn--primary" : "adm-btn--secondary"
                    }`}
                  >
                    <Layers className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="max-w-[140px] truncate">
                      {selectedCategory === "All" ? "All Subjects" : selectedCategory}
                    </span>
                    <span
                      className="adm-tabular rounded-md px-1.5 py-0.5 font-mono text-[0.68rem]"
                      style={{
                        backgroundColor:
                          selectedCategory !== "All"
                            ? "rgba(0, 0, 0, 0.16)"
                            : "var(--adm-surface-subtle)",
                      }}
                    >
                      {selectedCategory === "All"
                        ? rows.length
                        : (categoryCounts.get(selectedCategory) ?? 0)}
                    </span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 transition-transform duration-150 ${
                        categoryMenuOpen ? "rotate-180" : ""
                      }`}
                      aria-hidden="true"
                    />
                  </button>

                  {categoryMenuOpen && (
                    <div
                      className="absolute left-0 top-[calc(100%+8px)] z-40 w-[300px] sm:w-[420px] rounded-[12px] p-3"
                      style={{
                        backgroundColor: "var(--adm-surface-raised)",
                        border: "1px solid var(--adm-border-strong)",
                        boxShadow: "var(--adm-shadow-lg)",
                      }}
                    >
                      <div className="mb-2 flex items-center justify-between px-1.5">
                        <span
                          className="text-[0.7rem] font-bold uppercase tracking-wider"
                          style={{ color: "var(--adm-text-muted)" }}
                        >
                          Filter by Collection ({categories.length - 1} subjects)
                        </span>
                        {selectedCategory !== "All" && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedCategory("All");
                              setCategoryMenuOpen(false);
                            }}
                            className="cursor-pointer text-[0.72rem] font-semibold hover:underline"
                            style={{ color: "var(--adm-accent)" }}
                          >
                            Show All
                          </button>
                        )}
                      </div>
                      <div className="grid max-h-[280px] grid-cols-1 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
                        {categories.map((cat) => {
                          const active = selectedCategory === cat;
                          const count =
                            cat === "All" ? rows.length : (categoryCounts.get(cat) ?? 0);
                          return (
                            <button
                              key={cat}
                              type="button"
                              onClick={() => {
                                setSelectedCategory(cat);
                                setCategoryMenuOpen(false);
                              }}
                              className="flex cursor-pointer items-center justify-between gap-2 rounded-[8px] px-3 py-2 text-left text-xs font-medium transition"
                              style={
                                active
                                  ? {
                                      backgroundColor: "var(--adm-accent)",
                                      color: "var(--adm-on-accent)",
                                      fontWeight: 600,
                                    }
                                  : {
                                      color: "var(--adm-text-secondary)",
                                    }
                              }
                            >
                              <span className="flex items-center gap-2 truncate">
                                {active ? (
                                  <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                ) : (
                                  <span
                                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                                    style={{ backgroundColor: "var(--adm-accent)" }}
                                  />
                                )}
                                <span className="truncate">
                                  {cat === "All" ? "All Collections" : cat}
                                </span>
                              </span>
                              <span
                                className="adm-tabular shrink-0 rounded px-1.5 py-0.5 font-mono text-[0.68rem]"
                                style={{
                                  backgroundColor: active
                                    ? "rgba(0, 0, 0, 0.16)"
                                    : "var(--adm-surface-subtle)",
                                  color: active
                                    ? "var(--adm-on-accent)"
                                    : "var(--adm-text-muted)",
                                }}
                              >
                                {count}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Condition / Status Popover Dropdown */}
              {statusFilterOptions.length > 0 && (
                <div ref={conditionMenuRef} className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setConditionMenuOpen((v) => !v);
                      setCategoryMenuOpen(false);
                      setSortMenuOpen(false);
                    }}
                    aria-expanded={conditionMenuOpen}
                    className={`adm-btn ${
                      statusFilter !== "all" ? "adm-btn--primary" : "adm-btn--secondary"
                    }`}
                  >
                    <Filter className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="whitespace-nowrap">{activeStatusLabel}</span>
                    <span
                      className="adm-tabular rounded-md px-1.5 py-0.5 font-mono text-[0.68rem]"
                      style={{
                        backgroundColor:
                          statusFilter !== "all"
                            ? "rgba(0, 0, 0, 0.16)"
                            : "var(--adm-surface-subtle)",
                      }}
                    >
                      {statusCounts.get(statusFilter) ?? rows.length}
                    </span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 transition-transform duration-150 ${
                        conditionMenuOpen ? "rotate-180" : ""
                      }`}
                      aria-hidden="true"
                    />
                  </button>

                  {conditionMenuOpen && (
                    <div
                      className="absolute left-0 top-[calc(100%+8px)] z-40 w-[265px] rounded-[12px] p-2.5"
                      style={{
                        backgroundColor: "var(--adm-surface-raised)",
                        border: "1px solid var(--adm-border-strong)",
                        boxShadow: "var(--adm-shadow-lg)",
                      }}
                    >
                      <div
                        className="mb-1.5 px-2 text-[0.68rem] font-bold uppercase tracking-wider"
                        style={{ color: "var(--adm-text-muted)" }}
                      >
                        Filter by{" "}
                        {resource === "books" || resource === "inventory"
                          ? "Copy Condition"
                          : "Record Status"}
                      </div>
                      <div className="space-y-1">
                        {statusFilterOptions.map((opt) => {
                          const active = statusFilter === opt.id;
                          const count = statusCounts.get(opt.id) ?? 0;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => {
                                setStatusFilter(opt.id);
                                setConditionMenuOpen(false);
                                if (opt.id === "damaged") {
                                  setSortCol("damaged_copies");
                                  setSortDir("desc");
                                } else if (opt.id === "destroyed") {
                                  setSortCol("destroyed_copies");
                                  setSortDir("desc");
                                } else if (opt.id === "lost") {
                                  setSortCol("lost_copies");
                                  setSortDir("desc");
                                } else if (opt.id === "available" || opt.id === "all_good") {
                                  setSortCol("available_copies");
                                  setSortDir("desc");
                                }
                              }}
                              className="flex w-full cursor-pointer items-center justify-between rounded-[8px] px-3 py-2 text-left text-xs font-medium transition"
                              style={
                                active
                                  ? {
                                      backgroundColor: "var(--adm-accent)",
                                      color: "var(--adm-on-accent)",
                                      fontWeight: 600,
                                    }
                                  : {
                                      color: "var(--adm-text-secondary)",
                                    }
                              }
                            >
                              <span className="flex items-center gap-2">
                                {active ? (
                                  <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                ) : (
                                  <span
                                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                                    style={{ backgroundColor: "var(--adm-accent)" }}
                                  />
                                )}
                                <span>{opt.label}</span>
                              </span>
                              <span
                                className="adm-tabular rounded px-1.5 py-0.5 font-mono text-[0.68rem]"
                                style={{
                                  backgroundColor: active
                                    ? "rgba(0, 0, 0, 0.16)"
                                    : "var(--adm-surface-subtle)",
                                  color: active
                                    ? "var(--adm-on-accent)"
                                    : "var(--adm-text-muted)",
                                }}
                              >
                                {count}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Available Now One-Click Toggle (on Books & Inventory) */}
              {(resource === "books" || resource === "inventory") && (
                <button
                  type="button"
                  onClick={() =>
                    setStatusFilter((prev) => (prev === "available" ? "all" : "available"))
                  }
                  aria-pressed={statusFilter === "available"}
                  className={`adm-btn ${
                    statusFilter === "available" ? "adm-btn--success" : "adm-btn--secondary"
                  }`}
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  Available Now
                </button>
              )}

              {/* Sort Popover Dropdown */}
              <div ref={sortMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setSortMenuOpen((v) => !v);
                    setConditionMenuOpen(false);
                    setCategoryMenuOpen(false);
                  }}
                  aria-expanded={sortMenuOpen}
                  className="adm-btn adm-btn--secondary"
                >
                  <ArrowUpDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="whitespace-nowrap">Sort: {activeSortLabel}</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform duration-150 ${
                      sortMenuOpen ? "rotate-180" : ""
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {sortMenuOpen && (
                  <div
                    className="absolute right-0 top-[calc(100%+8px)] z-40 w-[230px] rounded-[12px] p-2"
                    style={{
                      backgroundColor: "var(--adm-surface-raised)",
                      border: "1px solid var(--adm-border-strong)",
                      boxShadow: "var(--adm-shadow-lg)",
                    }}
                  >
                    <div
                      className="mb-1 px-2.5 py-1 text-[0.68rem] font-bold uppercase tracking-wider"
                      style={{ color: "var(--adm-text-muted)" }}
                    >
                      Sort Columns
                    </div>
                    {columns.map((col) => {
                      const active = sortCol === col.key;
                      return (
                        <button
                          key={col.key}
                          type="button"
                          onClick={() => {
                            toggleSort(col.key);
                            setSortMenuOpen(false);
                          }}
                          className="flex w-full cursor-pointer items-center justify-between rounded-[8px] px-3 py-2 text-left text-xs font-medium transition"
                          style={
                            active
                              ? {
                                  backgroundColor: "var(--adm-accent)",
                                  color: "var(--adm-on-accent)",
                                  fontWeight: 600,
                                }
                              : {
                                  color: "var(--adm-text-secondary)",
                                }
                          }
                        >
                          <span>{col.label}</span>
                          {active && (
                            <span className="font-mono text-[0.7rem]">
                              {sortDir === "asc" ? "↑ ASC" : "↓ DESC"}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Results Counter Pill */}
              <div className="adm-page-header__meta adm-tabular">
                <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="whitespace-nowrap">
                  <strong style={{ color: "var(--adm-text)" }}>{filtered.length}</strong> /{" "}
                  {rows.length}
                </span>
              </div>
            </div>
          </div>

          {/* Active Filter Dismissal Chips */}
          {hasActiveFilters && (
            <div className="flex flex-wrap items-center gap-2 border-t pt-2.5" style={{ borderColor: "var(--adm-border)" }}>
              <span
                className="text-[0.72rem] font-semibold uppercase tracking-wider"
                style={{ color: "var(--adm-text-muted)" }}
              >
                Active filters:
              </span>
              {selectedCategory !== "All" && (
                <button
                  type="button"
                  onClick={() => setSelectedCategory("All")}
                  className="adm-badge adm-badge--accent cursor-pointer"
                >
                  <span>Collection: {selectedCategory}</span>
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
              {statusFilter !== "all" && (
                <button
                  type="button"
                  onClick={() => setStatusFilter("all")}
                  className="adm-badge adm-badge--success cursor-pointer"
                >
                  <span>{activeStatusLabel}</span>
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
              {search.trim() !== "" && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="adm-badge adm-badge--neutral cursor-pointer"
                >
                  <span>Query: &ldquo;{search.trim()}&rdquo;</span>
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </section>

        {/* Table Card */}
        {error ? (
          <div className="adm-alert adm-alert--danger" role="alert">
            <div className="flex items-center gap-2.5">
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error.message || "Unable to load library records."}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void mutate()}
                className="adm-btn adm-btn--secondary adm-btn--sm"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Retry
              </button>
              <Link href="/login" className="adm-btn adm-btn--primary adm-btn--sm">
                Sign In
              </Link>
            </div>
          </div>
        ) : isLoading ? (
          <div className="adm-card min-h-[640px] space-y-2.5">
            {Array.from({ length: 10 }).map((_, i) => (
              <div
                key={i}
                className="h-11 animate-pulse rounded-lg"
                style={{ backgroundColor: "var(--adm-surface-subtle)" }}
              />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="adm-table-card">
            <div className="adm-empty-state">
              <Database
                className="mx-auto mb-2 h-9 w-9 opacity-60"
                style={{ color: "var(--adm-accent)" }}
                aria-hidden="true"
              />
              <h3 className="adm-empty-state__title">No records found</h3>
              <p className="adm-empty-state__desc">
                {rows.length === 0
                  ? "Run 001_initial_schema.sql and 002_seed_data.sql in the Supabase SQL Editor to seed records."
                  : "No rows match your current filter query."}
              </p>
            </div>
          </div>
        ) : (
          <div className="adm-table-card">
            <div className="adm-table-wrap">
              <table className="adm-table" aria-label={`${title} ${accentWord} records`}>
                <caption className="sr-only">
                  {title} {accentWord} records
                </caption>
                <thead>
                  <tr>
                    {columns.map((col) => {
                      const isSorted = sortCol === col.key;
                      return (
                        <th
                          key={col.key}
                          scope="col"
                          aria-sort={
                            isSorted
                              ? sortDir === "asc"
                                ? "ascending"
                                : "descending"
                              : "none"
                          }
                        >
                          <button
                            type="button"
                            onClick={() => toggleSort(col.key)}
                            className="inline-flex cursor-pointer items-center gap-1 text-left uppercase tracking-[0.06em] transition hover:opacity-80"
                          >
                            <span>{col.label}</span>
                            {isSorted ? (
                              sortDir === "asc" ? (
                                <ArrowUp className="h-3 w-3" aria-hidden="true" />
                              ) : (
                                <ArrowDown className="h-3 w-3" aria-hidden="true" />
                              )
                            ) : (
                              <ArrowUpDown className="h-3 w-3 opacity-45" aria-hidden="true" />
                            )}
                          </button>
                        </th>
                      );
                    })}
                    <th scope="col" className="text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((row, idx) => {
                    const rowId = Number(row.id);
                    const rowLabel = String(
                      row.book_title || row.title || row.fullname || row.username || `Record #${rowId}`
                    );
                    return (
                      <tr key={String(row.id ?? idx)}>
                        {columns.map((col) => (
                          <td
                            key={col.key}
                            className={col.mono ? "font-mono text-[0.78rem]" : ""}
                          >
                            {formatCell(col.key, row[col.key], row)}
                          </td>
                        ))}

                        <td className="text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {/* Inspect full record */}
                            <LibraryTooltip label="Inspect Details & Physical Copies">
                              <button
                                type="button"
                                aria-label={`Inspect ${rowLabel}`}
                                onClick={(e) => openModal({ type: "inspect", row }, e.currentTarget)}
                                className="adm-btn adm-btn--secondary adm-btn--sm"
                              >
                                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                                <span className="hidden xl:inline">Inspect</span>
                              </button>
                            </LibraryTooltip>

                            {/* Account Requests: Approve / Reject / Delete */}
                            {resource === "account_requests" && row.status === "pending" && (
                              <>
                                <LibraryTooltip label="Approve Request">
                                  <button
                                    type="button"
                                    aria-label={`Approve ${rowLabel}`}
                                    onClick={(e) =>
                                      openModal({ type: "review", row, decision: "approve" }, e.currentTarget)
                                    }
                                    className="adm-btn adm-btn--success adm-btn--sm"
                                  >
                                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span className="hidden xl:inline">Approve</span>
                                  </button>
                                </LibraryTooltip>
                                <LibraryTooltip label="Reject Request">
                                  <button
                                    type="button"
                                    aria-label={`Reject ${rowLabel}`}
                                    onClick={(e) =>
                                      openModal({ type: "review", row, decision: "reject" }, e.currentTarget)
                                    }
                                    className="adm-btn adm-btn--danger adm-btn--sm"
                                  >
                                    <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span className="hidden xl:inline">Reject</span>
                                  </button>
                                </LibraryTooltip>
                              </>
                            )}
                            {resource === "account_requests" && row.status !== "pending" && (
                              <LibraryTooltip label="Delete Processed Request">
                                <button
                                  type="button"
                                  aria-label="Delete Processed Request"
                                  onClick={(e) => openModal({ type: "delete", row }, e.currentTarget)}
                                  className="adm-btn adm-btn--danger adm-btn--icon"
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              </LibraryTooltip>
                            )}

                            {/* Users / Librarians / Admins Actions (admin only) */}
                            {!isLibrarian &&
                              (resource === "users" ||
                                resource === "librarians" ||
                                resource === "admins") && (
                                <>
                                  {!row.is_approved && (
                                    <LibraryTooltip label="Approve Account">
                                      <button
                                        type="button"
                                        aria-label="Approve Account"
                                        onClick={() =>
                                          runQuickAction(
                                            "PUT",
                                            "approve",
                                            rowId,
                                            {},
                                            `Account #${rowId} approved.`
                                          )
                                        }
                                        className="adm-btn adm-btn--success adm-btn--icon"
                                      >
                                        <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                                      </button>
                                    </LibraryTooltip>
                                  )}
                                  {Boolean(row.is_locked) && (
                                    <LibraryTooltip label="Unlock Account">
                                      <button
                                        type="button"
                                        aria-label="Unlock Account"
                                        onClick={() =>
                                          runQuickAction(
                                            "PUT",
                                            "unlock",
                                            rowId,
                                            {},
                                            `Account #${rowId} unlocked.`
                                          )
                                        }
                                        className="adm-btn adm-btn--warn adm-btn--icon"
                                      >
                                        <LockOpen className="h-3.5 w-3.5" aria-hidden="true" />
                                      </button>
                                    </LibraryTooltip>
                                  )}
                                  <LibraryTooltip
                                    label={row.is_active ? "Deactivate Account" : "Activate Account"}
                                  >
                                    <button
                                      type="button"
                                      aria-label={
                                        row.is_active ? "Deactivate Account" : "Activate Account"
                                      }
                                      onClick={() =>
                                        runQuickAction(
                                          "PUT",
                                          "toggle_active",
                                          rowId,
                                          { is_active: !row.is_active },
                                          `Account #${rowId} ${
                                            row.is_active ? "deactivated" : "activated"
                                          }.`
                                        )
                                      }
                                      className="adm-btn adm-btn--secondary adm-btn--icon"
                                    >
                                      {row.is_active ? (
                                        <UserX className="h-3.5 w-3.5" aria-hidden="true" />
                                      ) : (
                                        <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                                      )}
                                    </button>
                                  </LibraryTooltip>
                                  <LibraryTooltip label="Reset Password">
                                    <button
                                      type="button"
                                      aria-label="Reset Password"
                                      onClick={(e) => openModal({ type: "reset_password", row }, e.currentTarget)}
                                      className="adm-btn adm-btn--secondary adm-btn--icon"
                                    >
                                      <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                                    </button>
                                  </LibraryTooltip>
                                  <LibraryTooltip label="Delete Account">
                                    <button
                                      type="button"
                                      aria-label="Delete Account"
                                      onClick={(e) => openModal({ type: "delete", row }, e.currentTarget)}
                                      className="adm-btn adm-btn--danger adm-btn--icon"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                    </button>
                                  </LibraryTooltip>
                                </>
                              )}

                            {/* Books, Inventory, Cards, Events, & Announcements Edit */}
                            {(resource === "books" ||
                              resource === "inventory" ||
                              resource === "library_cards" ||
                              resource === "events" ||
                              resource === "announcements") && (
                              <LibraryTooltip label="Edit Record & Copy Conditions">
                                <button
                                  type="button"
                                  aria-label={`Edit ${rowLabel}`}
                                  onClick={(e) => openModal({ type: "edit", row }, e.currentTarget)}
                                  className="adm-btn adm-btn--outline adm-btn--sm"
                                >
                                  <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span className="hidden xl:inline">Edit</span>
                                </button>
                              </LibraryTooltip>
                            )}

                            {resource === "announcements" && (
                              <LibraryTooltip label={row.pinned ? "Unpin Notice" : "Pin Notice"}>
                                <button
                                  type="button"
                                  aria-label={row.pinned ? "Unpin Notice" : "Pin Notice"}
                                  onClick={() =>
                                    runQuickAction(
                                      "PUT",
                                      "toggle_pin",
                                      rowId,
                                      { pinned: !row.pinned },
                                      `Announcement #${rowId} ${
                                        row.pinned ? "unpinned" : "pinned"
                                      }.`
                                    )
                                  }
                                  className={`adm-btn adm-btn--icon ${
                                    row.pinned ? "adm-btn--warn" : "adm-btn--secondary"
                                  }`}
                                >
                                  <Pin className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              </LibraryTooltip>
                            )}

                            {resource === "library_cards" && (
                              <LibraryTooltip label="Process Book Return">
                                <button
                                  type="button"
                                  aria-label={`Return ${rowLabel}`}
                                  onClick={(e) => openModal({ type: "return_card", row }, e.currentTarget)}
                                  className="adm-btn adm-btn--success adm-btn--sm"
                                >
                                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span className="hidden xl:inline">Return</span>
                                </button>
                              </LibraryTooltip>
                            )}

                            {(resource === "books" ||
                              resource === "library_cards" ||
                              resource === "returns" ||
                              resource === "events" ||
                              resource === "announcements") && (
                              <LibraryTooltip label="Delete Record">
                                <button
                                  type="button"
                                  aria-label={`Delete ${rowLabel}`}
                                  onClick={(e) => openModal({ type: "delete", row }, e.currentTarget)}
                                  className="adm-btn adm-btn--danger adm-btn--icon"
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              </LibraryTooltip>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <AdminActionModals
          resource={resource}
          modal={modal}
          onClose={handleCloseModal}
          onCompleted={handleModalCompleted}
          triggerRef={lastModalTriggerRef}
        />
      </div>
    </StaffShell>
  );
}
