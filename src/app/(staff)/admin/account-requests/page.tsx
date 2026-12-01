"use client";

import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import useSWR from "swr";
import {
  AlertTriangle,
  CheckCircle2,
  Inbox,
  RefreshCw,
  Search,
  ShieldAlert,
  UserPlus,
  WifiOff,
  X,
  XCircle,
} from "lucide-react";
import { StaffShell } from "@/components/layout/StaffShell";
import { apiMutate, swrPrivateConfig } from "@/lib/api";
import {
  type AccountRequestRow,
  type RequestSection,
  type StatusFilter,
  type ToastState,
  matchesSection,
} from "@/components/account-requests/types";
import { RequestCard } from "@/components/account-requests/RequestCard";
import { RequestDetailModal } from "@/components/account-requests/RequestDetailModal";
import {
  ApproveModal,
  DeleteRecordModal,
  RejectModal,
} from "@/components/account-requests/ActionModals";
import "@/components/account-requests/account-requests.css";

const SECTION_META: Record<
  RequestSection,
  {
    title: string;
    color: string;
    icon: typeof UserPlus;
  }
> = {
  register: {
    title: "New Signup Requests",
    color: "var(--req-reg)",
    icon: UserPlus,
  },
  renew: {
    title: "Card Renewal Requests",
    color: "var(--req-renew)",
    icon: RefreshCw,
  },
  danger: {
    title: "Deactivation & Deletion Requests",
    color: "var(--req-danger)",
    icon: AlertTriangle,
  },
};

export default function AdminAccountRequestsPage() {
  const [activeSection, setActiveSection] = useState<RequestSection>("register");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  const [detailRow, setDetailRow] = useState<AccountRequestRow | null>(null);
  const [approveRow, setApproveRow] = useState<AccountRequestRow | null>(null);
  const [rejectRow, setRejectRow] = useState<AccountRequestRow | null>(null);
  const [deleteRow, setDeleteRow] = useState<AccountRequestRow | null>(null);
  const [mutating, setMutating] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  const { data, error, isLoading, mutate } = useSWR<{ rows?: AccountRequestRow[] }>(
    "/api/admin/data?resource=account_requests",
    swrPrivateConfig
  );

  // 300ms debounced search
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim().toLowerCase());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Auto-hide toast
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const showToast = useCallback((message: string, tone: ToastState["tone"]) => {
    setToast({ id: Date.now(), message, tone });
  }, []);

  const requests = useMemo(() => data?.rows ?? [], [data?.rows]);

  // Global stats across all requests
  const stats = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let rejected = 0;
    let signups = 0;
    let renewals = 0;
    let danger = 0;

    for (const r of requests) {
      if (r.status === "pending") pending++;
      else if (r.status === "approved") approved++;
      else if (r.status === "rejected") rejected++;

      if (r.request_type === "register") signups++;
      else if (r.request_type === "renew") renewals++;
      else if (r.request_type === "deactivate" || r.request_type === "delete") danger++;
    }

    return {
      pending,
      approved,
      rejected,
      signups,
      renewals,
      danger,
      total: requests.length,
    };
  }, [requests]);

  // Requests inside active section
  const sectionRows = useMemo(
    () => requests.filter((r) => matchesSection(r, activeSection)),
    [requests, activeSection]
  );

  // Per-section status counts
  const tabCounts = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let rejected = 0;
    for (const r of sectionRows) {
      if (r.status === "pending") pending++;
      else if (r.status === "approved") approved++;
      else if (r.status === "rejected") rejected++;
    }
    return {
      all: sectionRows.length,
      pending,
      approved,
      rejected,
    };
  }, [sectionRows]);

  // Visible cards after status filter + debounced search
  const visibleRows = useMemo(() => {
    return sectionRows.filter((r) => {
      if (statusFilter !== "all" && r.status !== statusFilter) return false;
      if (!debouncedSearch) return true;
      const haystack = `${r.fullname || ""} ${r.username || ""} ${r.email || ""} ${r.reason || ""}`.toLowerCase();
      return haystack.includes(debouncedSearch);
    });
  }, [sectionRows, statusFilter, debouncedSearch]);

  const handleSwitchSection = (sec: RequestSection) => {
    setActiveSection(sec);
    setStatusFilter("all");
    setSearchInput("");
    setDebouncedSearch("");
  };

  const handleConfirmApprove = async (row: AccountRequestRow, adminNote: string) => {
    setMutating(true);
    try {
      await apiMutate("/api/admin/data", {
        method: "PUT",
        body: {
          resource: "account_requests",
          action: "approve",
          id: row.id,
          payload: { admin_note: adminNote },
        },
      });
      await mutate();
      setApproveRow(null);
      const msgs: Record<AccountRequestRow["request_type"], string> = {
        delete: "Account permanently deleted",
        deactivate: "Account deactivated successfully",
        renew: "Card renewal approved & applied!",
        register: "Account approved! User has been notified.",
      };
      showToast(msgs[row.request_type] || "Request approved", "success");
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Failed to approve request",
        "err"
      );
    } finally {
      setMutating(false);
    }
  };

  const handleConfirmReject = async (row: AccountRequestRow, adminNote: string) => {
    setMutating(true);
    try {
      await apiMutate("/api/admin/data", {
        method: "PUT",
        body: {
          resource: "account_requests",
          action: "reject",
          id: row.id,
          payload: { admin_note: adminNote },
        },
      });
      await mutate();
      setRejectRow(null);
      showToast(
        row.request_type === "register"
          ? "Registration rejected. User has been notified."
          : "Request rejected",
        "warn"
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Failed to reject request",
        "err"
      );
    } finally {
      setMutating(false);
    }
  };

  const handleConfirmDelete = async (row: AccountRequestRow) => {
    setMutating(true);
    try {
      await apiMutate("/api/admin/data", {
        method: "DELETE",
        body: {
          resource: "account_requests",
          action: "delete",
          id: row.id,
          payload: {},
        },
      });
      await mutate();
      setDeleteRow(null);
      showToast("Record deleted", "warn");
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Failed to delete record",
        "err"
      );
    } finally {
      setMutating(false);
    }
  };

  const currentSectionMeta = SECTION_META[activeSection];

  const themeVars = {
    "--req-accent": "var(--accent)",
    "--req-accent2": "var(--accent2)",
    "--req-warn": "var(--warn)",
    "--req-danger": "var(--danger)",
    "--req-renew": "var(--accent)",
    "--req-reg": "var(--accent2)",
    "--req-tl": "var(--tl)",
    "--req-text": "var(--fg)",
    "--req-text-muted": "var(--tl)",
    "--req-text-faint": "rgba(var(--fg-rgb), 0.62)",
    "--req-card": "var(--card)",
    "--req-card-hover": "var(--card-b)",
    "--req-border": "rgba(var(--fg-rgb), 0.14)",
    "--req-border-soft": "rgba(var(--fg-rgb), 0.1)",
    "--req-surface-soft": "var(--surface-deep)",
    "--req-surface-input": "var(--surface-deep)",
    "--req-modal-bg": "var(--modal-bg)",
    "--req-modal-border": "rgba(var(--fg-rgb), 0.18)",
    "--req-shadow": "0 8px 24px rgba(0, 0, 0, 0.16)",
  } as CSSProperties;

  return (
    <StaffShell title="Account Requests" role="admin">
      <div className="admin-account-requests-page" style={themeVars}>
        {/* Civic Page Header */}
        <header className="mb-5 rounded-[12px] border border-[rgba(var(--fg-rgb),0.14)] bg-[var(--card)] p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <span className="mb-2 inline-flex items-center gap-1.5 rounded-[8px] border border-[rgba(var(--fg-rgb),0.14)] bg-[var(--surface-deep)] px-2.5 py-1 text-[0.7rem] font-bold uppercase tracking-[0.06em] text-[var(--accent)]">
                <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                Admin Panel
              </span>
              <h1 className="text-[1.65rem] font-bold tracking-[-0.025em] text-[var(--fg)]">
                Account <span className="text-[var(--accent)]">Requests</span>
              </h1>
              <p className="mt-1 text-[0.86rem] text-[var(--tl)]">
                Review and act on user-submitted registrations, deactivation, deletion, and card
                renewal requests.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void mutate()}
              className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[10px] border border-[rgba(var(--fg-rgb),0.16)] bg-[var(--surface-deep)] px-4 py-2 text-xs font-semibold text-[var(--fg)] transition hover:border-[var(--accent)]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`} aria-hidden="true" />
              Refresh
            </button>
          </div>
        </header>

        {/* 6-Cell Segmented Bento KPI Strip */}
        <section className="mb-5" aria-label="Account request statistics">
          <div className="mb-3.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5 border-b border-[rgba(var(--fg-rgb),0.14)] pb-2.5">
            <h2 className="m-0 font-serif text-[1.08rem] font-bold text-[var(--fg)]">
              Queue Summary
            </h2>
            <span className="font-mono text-[0.74rem] tabular-nums text-[var(--tl)]">
              {stats.pending} pending review
            </span>
          </div>
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-[12px] border border-[rgba(var(--fg-rgb),0.16)] bg-[rgba(var(--fg-rgb),0.14)] sm:grid-cols-3 lg:grid-cols-6">
            <div className="flex min-w-0 flex-col gap-1.5 bg-[var(--card)] px-[18px] py-4">
              <span className="text-[0.72rem] font-bold uppercase tracking-[0.04em] text-[var(--tl)]">
                Pending
              </span>
              <span className="font-mono text-[1.75rem] font-medium leading-[1.1] tabular-nums text-[var(--fg)]">
                {stats.pending}
              </span>
              <span className="text-[0.74rem] text-[var(--tl)]">Awaiting action</span>
            </div>

            <div className="flex min-w-0 flex-col gap-1.5 bg-[var(--card)] px-[18px] py-4">
              <span className="text-[0.72rem] font-bold uppercase tracking-[0.04em] text-[var(--tl)]">
                Approved
              </span>
              <span className="font-mono text-[1.75rem] font-medium leading-[1.1] tabular-nums text-[var(--fg)]">
                {stats.approved}
              </span>
              <span className="text-[0.74rem] text-[var(--tl)]">Completed</span>
            </div>

            <div className="flex min-w-0 flex-col gap-1.5 bg-[var(--card)] px-[18px] py-4">
              <span className="text-[0.72rem] font-bold uppercase tracking-[0.04em] text-[var(--tl)]">
                Rejected
              </span>
              <span className="font-mono text-[1.75rem] font-medium leading-[1.1] tabular-nums text-[var(--fg)]">
                {stats.rejected}
              </span>
              <span className="text-[0.74rem] text-[var(--tl)]">Declined</span>
            </div>

            <div className="flex min-w-0 flex-col gap-1.5 bg-[var(--card)] px-[18px] py-4">
              <span className="text-[0.72rem] font-bold uppercase tracking-[0.04em] text-[var(--tl)]">
                Signups
              </span>
              <span className="font-mono text-[1.75rem] font-medium leading-[1.1] tabular-nums text-[var(--fg)]">
                {stats.signups}
              </span>
              <span className="text-[0.74rem] text-[var(--tl)]">New accounts</span>
            </div>

            <div className="flex min-w-0 flex-col gap-1.5 bg-[var(--card)] px-[18px] py-4">
              <span className="text-[0.72rem] font-bold uppercase tracking-[0.04em] text-[var(--tl)]">
                Renewals
              </span>
              <span className="font-mono text-[1.75rem] font-medium leading-[1.1] tabular-nums text-[var(--fg)]">
                {stats.renewals}
              </span>
              <span className="text-[0.74rem] text-[var(--tl)]">Card extensions</span>
            </div>

            <div className="flex min-w-0 flex-col gap-1.5 bg-[var(--card)] px-[18px] py-4">
              <span className="text-[0.72rem] font-bold uppercase tracking-[0.04em] text-[var(--tl)]">
                Total
              </span>
              <span className="font-mono text-[1.75rem] font-medium leading-[1.1] tabular-nums text-[var(--fg)]">
                {stats.total}
              </span>
              <span className="text-[0.74rem] text-[var(--tl)]">All requests</span>
            </div>
          </div>
        </section>

        {/* Section Switcher */}
        <nav className="section-switcher !rounded-[12px]" aria-label="Request categories">
          <span className="section-switcher-lbl">View:</span>
          <button
            type="button"
            className={`sw-btn sw-reg ${activeSection === "register" ? "active" : ""}`}
            aria-pressed={activeSection === "register"}
            onClick={() => handleSwitchSection("register")}
          >
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            New Signups
            <span className="sw-badge tabular-nums">{stats.signups}</span>
          </button>

          <button
            type="button"
            className={`sw-btn sw-renew ${activeSection === "renew" ? "active" : ""}`}
            aria-pressed={activeSection === "renew"}
            onClick={() => handleSwitchSection("renew")}
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Card Renewals
            <span className="sw-badge tabular-nums">{stats.renewals}</span>
          </button>

          <button
            type="button"
            className={`sw-btn sw-danger ${activeSection === "danger" ? "active" : ""}`}
            aria-pressed={activeSection === "danger"}
            onClick={() => handleSwitchSection("danger")}
          >
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            Deactivation / Deletion
            <span className="sw-badge tabular-nums">{stats.danger}</span>
          </button>
        </nav>

        {/* Section Title Bar */}
        <div className="mb-3.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5 border-b border-[rgba(var(--fg-rgb),0.14)] pb-2.5">
          <h2 className="m-0 font-serif text-[1.08rem] font-bold text-[var(--fg)]">
            {currentSectionMeta.title}
          </h2>
          <div className="font-mono text-[0.74rem] tabular-nums text-[var(--tl)]" aria-live="polite">
            Showing {visibleRows.length} of {sectionRows.length} request
            {sectionRows.length === 1 ? "" : "s"}
          </div>
        </div>

        {/* Clean Civic Search & Status Filter Toolbar */}
        <div className="mb-5 rounded-[12px] border border-[rgba(var(--fg-rgb),0.14)] bg-[var(--card)] p-3">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            <div className="relative flex-1">
              <div className="flex min-h-[44px] items-center rounded-[10px] border border-[rgba(var(--fg-rgb),0.14)] bg-[var(--surface-deep)] px-3.5 transition-colors focus-within:border-[var(--accent)]">
                <Search className="h-4 w-4 shrink-0 text-[var(--tl)]" aria-hidden="true" />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search applicant name, email address, or request reason..."
                  aria-label="Search requests by name, email, or reason"
                  className="w-full bg-transparent py-2 pl-2.5 pr-2 text-[0.88rem] text-[var(--fg)] placeholder:text-[rgba(var(--fg-rgb),0.52)] focus:outline-none"
                />
                {searchInput && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchInput("");
                      setDebouncedSearch("");
                    }}
                    aria-label="Clear search"
                    className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[rgba(var(--fg-rgb),0.12)] bg-[var(--card)] text-[var(--tl)] transition hover:text-[var(--fg)]"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { key: "all", label: "All", count: tabCounts.all },
                  { key: "pending", label: "Pending", count: tabCounts.pending },
                  { key: "approved", label: "Approved", count: tabCounts.approved },
                  { key: "rejected", label: "Rejected", count: tabCounts.rejected },
                ] as const
              ).map((tab) => {
                const active = statusFilter === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setStatusFilter(tab.key)}
                    className={`inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[10px] border px-3.5 text-xs font-semibold transition-colors ${
                      active
                        ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]"
                        : "border-[rgba(var(--fg-rgb),0.14)] bg-[var(--surface-deep)] text-[var(--tl)] hover:border-[rgba(var(--fg-rgb),0.28)] hover:text-[var(--fg)]"
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`rounded-md px-1.5 py-0.5 font-mono text-[0.68rem] tabular-nums ${
                        active
                          ? "bg-[rgba(0,0,0,0.16)] text-[var(--on-accent)]"
                          : "bg-[rgba(var(--fg-rgb),0.08)] text-[var(--fg)]"
                      }`}
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}

              <div className="ml-auto flex min-h-[44px] items-center rounded-[10px] border border-[rgba(var(--fg-rgb),0.12)] bg-[var(--surface-deep)] px-3.5 text-xs text-[var(--tl)] lg:ml-0">
                <span className="whitespace-nowrap tabular-nums">
                  <strong className="font-semibold text-[var(--fg)]">{visibleRows.length}</strong> /{" "}
                  {sectionRows.length}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Cards Grid */}
        <div className="cards-grid">
          {error ? (
            <div className="empty-state" role="alert">
              <WifiOff className="empty-state-icon h-9 w-9" aria-hidden="true" />
              <p>Failed to load requests. Check your connection or try again.</p>
              <button type="button" className="retry-btn" onClick={() => mutate()}>
                Retry
              </button>
            </div>
          ) : isLoading ? (
            [0, 1, 2].map((i) => (
              <div key={i} className="skel-card" style={{ opacity: 1 - i * 0.25 }}>
                <div className="skel-box" style={{ width: "60%" }} />
                <div className="skel-box" style={{ width: "80%" }} />
                <div className="skel-box" style={{ width: "50%" }} />
              </div>
            ))
          ) : visibleRows.length === 0 ? (
            <div className="empty-state">
              <Inbox className="empty-state-icon h-10 w-10" aria-hidden="true" />
              <p>
                {statusFilter === "pending"
                  ? "No pending requests — all clear!"
                  : "No requests match your filter."}
              </p>
            </div>
          ) : (
            visibleRows.map((row) => (
              <RequestCard
                key={row.id}
                row={row}
                onViewDetail={(r) => setDetailRow(r)}
                onApprove={(r) => setApproveRow(r)}
                onReject={(r) => setRejectRow(r)}
                onDeleteRecord={(r) => setDeleteRow(r)}
              />
            ))
          )}
        </div>
      </div>

      {/* Modals */}
      <RequestDetailModal
        row={detailRow}
        onClose={() => setDetailRow(null)}
        onApprove={(r) => setApproveRow(r)}
        onReject={(r) => setRejectRow(r)}
      />

      <ApproveModal
        row={approveRow}
        busy={mutating}
        onClose={() => setApproveRow(null)}
        onConfirm={handleConfirmApprove}
      />

      <RejectModal
        row={rejectRow}
        busy={mutating}
        onClose={() => setRejectRow(null)}
        onConfirm={handleConfirmReject}
      />

      <DeleteRecordModal
        row={deleteRow}
        busy={mutating}
        onClose={() => setDeleteRow(null)}
        onConfirm={handleConfirmDelete}
      />

      {/* Toast */}
      {toast && (
        <div
          className="req-toast"
          role="status"
          aria-live="polite"
          style={{
            backgroundColor: "var(--modal-bg)",
            border: "1px solid rgba(var(--fg-rgb), 0.18)",
            color: "var(--fg)",
          }}
        >
          {toast.tone === "success" ? (
            <CheckCircle2 className="h-4 w-4" style={{ color: "var(--accent2)" }} aria-hidden="true" />
          ) : toast.tone === "warn" ? (
            <AlertTriangle className="h-4 w-4" style={{ color: "var(--warn)" }} aria-hidden="true" />
          ) : (
            <XCircle className="h-4 w-4" style={{ color: "var(--danger)" }} aria-hidden="true" />
          )}
          <span>{toast.message}</span>
        </div>
      )}
    </StaffShell>
  );
}
