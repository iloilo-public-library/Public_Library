"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  Ban,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldBan,
  ShieldCheck,
  X,
} from "lucide-react";
import { StaffShell } from "@/components/layout/StaffShell";
import { Button } from "@/components/ui/button";
import { LibraryTooltip } from "@/components/ui/tooltip";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { apiMutate, swrPrivateConfig } from "@/lib/api";

type AlertType = "brute_force" | "sql_injection" | "xss" | "ddos" | "other";
type AlertSeverity = "low" | "medium" | "high" | "critical";
type AlertStatus = "new" | "reviewed" | "resolved" | "false_positive";
type NotifiedState = "pending" | "sent" | "failed";

interface SecurityAlertRow {
  id: number;
  severity: AlertSeverity;
  alert_type: AlertType;
  source_ip: string;
  endpoint: string | null;
  method: string | null;
  user_agent: string | null;
  user_id: number | null;
  details: string | null;
  payload_hash: string | null;
  occurrence_count: number;
  status: AlertStatus;
  notified: NotifiedState;
  created_at: string;
  last_seen_at: string;
  reviewed_by: number | null;
  reviewed_at: string | null;
  resolution_note: string | null;
}

interface BlockedIpRow {
  ip: string;
  reason: string | null;
  blocked_by: number | null;
  created_at: string;
  expires_at: string | null;
}

interface SecurityAlertsListResponse {
  ok: boolean;
  rows: SecurityAlertRow[];
  total: number;
  page: number;
  limit: number;
}

interface SecurityAlertStatsResponse {
  ok: boolean;
  stats: {
    total: number;
    by_severity: Record<AlertSeverity, number>;
    by_status: Record<AlertStatus, number>;
    unresolved_critical_high: number;
    blocked_ips_count: number;
  };
}

interface BlockedIpsResponse {
  ok: boolean;
  rows: BlockedIpRow[];
}

type PendingAction =
  | { kind: "status"; status: "reviewed" | "resolved" | "false_positive" }
  | { kind: "block_alert_ip" }
  | { kind: "unblock_alert_ip" }
  | null;

const ALERT_TYPE_LABELS: Record<AlertType, string> = {
  brute_force: "Brute Force",
  sql_injection: "SQL Injection",
  xss: "XSS",
  ddos: "DDoS",
  other: "Other",
};

const SEVERITY_LABELS: Record<AlertSeverity, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  critical: "Critical",
};

const STATUS_LABELS: Record<AlertStatus, string> = {
  new: "New",
  reviewed: "Reviewed",
  resolved: "Resolved",
  false_positive: "False Positive",
};

const PAGE_SIZE = 20;

function severityBadgeClass(severity: AlertSeverity): string {
  if (severity === "critical" || severity === "high") return "adm-badge--danger";
  if (severity === "medium") return "adm-badge--warn";
  return "adm-badge--neutral";
}

function statusBadgeClass(status: AlertStatus): string {
  if (status === "new") return "adm-badge--danger";
  if (status === "reviewed") return "adm-badge--warn";
  if (status === "resolved") return "adm-badge--success";
  return "adm-badge--neutral";
}

function notifiedBadgeClass(notified: NotifiedState): string {
  if (notified === "sent") return "adm-badge--accent";
  if (notified === "failed") return "adm-badge--danger";
  return "adm-badge--neutral";
}

function formatManilaDateTime(value: string | null): string {
  if (!value) return "Permanent";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString("en-US", {
    timeZone: "Asia/Manila",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });
}

function SecurityAlertsContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const initialQ = searchParams.get("q") ?? "";
  const initialType = searchParams.get("alert_type") ?? "all";
  const initialSeverity = searchParams.get("severity") ?? "all";
  const initialStatus = searchParams.get("status") ?? "all";
  const initialPage = Math.max(1, Number.parseInt(searchParams.get("page") ?? "1", 10) || 1);

  const [activeTab, setActiveTab] = useState<"alerts" | "blocked">("alerts");
  const [searchInput, setSearchInput] = useState(initialQ);
  const [debouncedQ, setDebouncedQ] = useState(initialQ);
  const [typeFilter, setTypeFilter] = useState(initialType);
  const [severityFilter, setSeverityFilter] = useState(initialSeverity);
  const [statusFilter, setStatusFilter] = useState(initialStatus);
  const [page, setPage] = useState(initialPage);

  const [blockedSearch, setBlockedSearch] = useState("");
  const [inspectAlert, setInspectAlert] = useState<SecurityAlertRow | null>(null);
  const [resolutionNote, setResolutionNote] = useState("");
  const [pendingAction, setPendingAction] = useState<PendingAction>(null);
  const [confirmUnblockIp, setConfirmUnblockIp] = useState<string | null>(null);

  const [manualBlockOpen, setManualBlockOpen] = useState(false);
  const [manualIp, setManualIp] = useState("");
  const [manualReason, setManualReason] = useState("");
  const [manualExpiryHours, setManualExpiryHours] = useState<string>("24");

  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ ok: boolean; msg: string } | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const prevCriticalHighRef = useRef<number | null>(null);
  const inspectTriggerRef = useRef<HTMLElement | null>(null);

  // Debounce search input by 300ms and reset to page 1 when search changes
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQ((prev) => {
        if (prev !== searchInput) setPage(1);
        return searchInput;
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Sync filters to URL query parameters
  useEffect(() => {
    const params = new URLSearchParams();
    if (debouncedQ.trim()) params.set("q", debouncedQ.trim());
    if (typeFilter !== "all") params.set("alert_type", typeFilter);
    if (severityFilter !== "all") params.set("severity", severityFilter);
    if (statusFilter !== "all") params.set("status", statusFilter);
    if (page > 1) params.set("page", String(page));

    const qs = params.toString();
    const targetUrl = qs ? `${pathname}?${qs}` : pathname;
    router.replace(targetUrl, { scroll: false });
  }, [debouncedQ, typeFilter, severityFilter, statusFilter, page, pathname, router]);

  const alertsQueryUrl = useMemo(() => {
    const params = new URLSearchParams();
    params.set("page", String(page));
    params.set("limit", String(PAGE_SIZE));
    if (debouncedQ.trim()) params.set("q", debouncedQ.trim());
    if (typeFilter !== "all") params.set("alert_type", typeFilter);
    if (severityFilter !== "all") params.set("severity", severityFilter);
    if (statusFilter !== "all") params.set("status", statusFilter);
    return `/api/admin/security-alerts?${params.toString()}`;
  }, [page, debouncedQ, typeFilter, severityFilter, statusFilter]);

  const {
    data: alertsData,
    error: alertsError,
    isLoading: alertsLoading,
    mutate: mutateAlerts,
  } = useSWR<SecurityAlertsListResponse>(alertsQueryUrl, {
    ...swrPrivateConfig,
    refreshInterval: 20_000,
  });

  const { data: statsData, mutate: mutateStats } = useSWR<SecurityAlertStatsResponse>(
    "/api/admin/security-alerts/stats",
    {
      ...swrPrivateConfig,
      refreshInterval: 20_000,
    }
  );

  const {
    data: blockedData,
    error: blockedError,
    isLoading: blockedLoading,
    mutate: mutateBlocked,
  } = useSWR<BlockedIpsResponse>(
    `/api/admin/security-alerts/blocked-ips${
      blockedSearch.trim() ? `?q=${encodeURIComponent(blockedSearch.trim())}` : ""
    }`,
    {
      ...swrPrivateConfig,
      refreshInterval: 20_000,
    }
  );

  const alerts = alertsData?.rows ?? [];
  const totalAlerts = alertsData?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalAlerts / PAGE_SIZE));
  const stats = statsData?.stats;
  const blockedIps = blockedData?.rows ?? [];

  const blockedIpSet = useMemo(
    () => new Set(blockedIps.map((b) => b.ip.trim().toLowerCase())),
    [blockedIps]
  );

  // Toast alert when polling detects new unresolved HIGH/CRITICAL alerts
  useEffect(() => {
    const current = stats?.unresolved_critical_high;
    if (typeof current !== "number") return;
    if (prevCriticalHighRef.current !== null && current > prevCriticalHighRef.current) {
      const diff = current - prevCriticalHighRef.current;
      setToastMsg(
        `${diff} new unresolved High/Critical security ${diff === 1 ? "alert" : "alerts"} detected.`
      );
    }
    prevCriticalHighRef.current = current;
  }, [stats?.unresolved_critical_high]);

  const refreshAll = async () => {
    await Promise.all([mutateAlerts(), mutateStats(), mutateBlocked()]);
  };

  const openInspectModal = (alert: SecurityAlertRow) => {
    setInspectAlert(alert);
    setResolutionNote(alert.resolution_note ?? "");
    setPendingAction(null);
  };

  const handleConfirmAlertStatus = async (
    alert: SecurityAlertRow,
    nextStatus: "reviewed" | "resolved" | "false_positive"
  ) => {
    setBusy(true);
    setBanner(null);
    const prevAlerts = alertsData;
    const prevInspect = inspectAlert;

    // Optimistic update
    const optimisticRow: SecurityAlertRow = {
      ...alert,
      status: nextStatus,
      resolution_note: resolutionNote.trim() || null,
      reviewed_at: new Date().toISOString(),
    };
    setInspectAlert(optimisticRow);
    setPendingAction(null);
    if (alertsData) {
      void mutateAlerts(
        {
          ...alertsData,
          rows: alertsData.rows.map((r) => (r.id === alert.id ? optimisticRow : r)),
        },
        false
      );
    }

    try {
      const res = await apiMutate<{ ok: boolean; alert: SecurityAlertRow }>(
        `/api/admin/security-alerts/${alert.id}`,
        {
          method: "PATCH",
          body: {
            status: nextStatus,
            resolution_note: resolutionNote.trim() || null,
          },
        }
      );
      setInspectAlert(res.alert);
      await refreshAll();
      setBanner({
        ok: true,
        msg: `Alert #${alert.id} marked as ${STATUS_LABELS[nextStatus]}.`,
      });
    } catch (err) {
      // Rollback optimistic update
      if (prevAlerts) void mutateAlerts(prevAlerts, false);
      setInspectAlert(prevInspect);
      setBanner({
        ok: false,
        msg: err instanceof Error ? err.message : "Failed to update alert status.",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleBlockFromAlert = async (alert: SecurityAlertRow) => {
    setBusy(true);
    setBanner(null);
    setPendingAction(null);
    try {
      await apiMutate(`/api/admin/security-alerts/${alert.id}/block-ip`, {
        method: "POST",
        body: {
          reason: `Blocked from alert #${alert.id} (${ALERT_TYPE_LABELS[alert.alert_type]})`,
          expires_in_hours: null,
        },
      });
      await refreshAll();
      setBanner({
        ok: true,
        msg: `IP ${alert.source_ip} has been blocked.`,
      });
    } catch (err) {
      setBanner({
        ok: false,
        msg: err instanceof Error ? err.message : "Failed to block IP.",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleUnblockFromAlert = async (alert: SecurityAlertRow) => {
    setBusy(true);
    setBanner(null);
    setPendingAction(null);
    try {
      await apiMutate(`/api/admin/security-alerts/${alert.id}/block-ip`, {
        method: "DELETE",
      });
      await refreshAll();
      setBanner({
        ok: true,
        msg: `IP ${alert.source_ip} has been unblocked.`,
      });
    } catch (err) {
      setBanner({
        ok: false,
        msg: err instanceof Error ? err.message : "Failed to unblock IP.",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleManualBlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setBanner(null);
    const hours =
      manualExpiryHours === "permanent"
        ? null
        : Number.parseInt(manualExpiryHours, 10) || 24;
    try {
      await apiMutate("/api/admin/security-alerts/blocked-ips", {
        method: "POST",
        body: {
          ip: manualIp.trim(),
          reason: manualReason.trim() || null,
          expires_in_hours: hours,
        },
      });
      setManualBlockOpen(false);
      setManualIp("");
      setManualReason("");
      await refreshAll();
      setBanner({ ok: true, msg: `IP ${manualIp.trim()} blocked.` });
    } catch (err) {
      setBanner({
        ok: false,
        msg: err instanceof Error ? err.message : "Failed to block IP address.",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleUnblockIp = async (ip: string) => {
    setBusy(true);
    setBanner(null);
    setConfirmUnblockIp(null);
    const prevBlocked = blockedData;
    if (blockedData) {
      void mutateBlocked(
        { ...blockedData, rows: blockedData.rows.filter((b) => b.ip !== ip) },
        false
      );
    }

    try {
      await apiMutate(
        `/api/admin/security-alerts/blocked-ips?ip=${encodeURIComponent(ip)}`,
        { method: "DELETE" }
      );
      await refreshAll();
      setBanner({ ok: true, msg: `IP ${ip} unblocked.` });
    } catch (err) {
      if (prevBlocked) void mutateBlocked(prevBlocked, false);
      setBanner({
        ok: false,
        msg: err instanceof Error ? err.message : "Failed to unblock IP.",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <StaffShell title="Security Alerts">
      <div className="adm-page">
        {/* Civic Page Header */}
        <header className="adm-page-header">
          <div className="adm-page-header__row">
            <div className="adm-page-header__identity">
              <div className="adm-page-header__icon">
                <ShieldAlert className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <div className="adm-page-header__eyebrow">Threat Monitoring</div>
                <h1 className="adm-page-header__title">Security Alerts</h1>
                <p className="adm-page-header__subtitle">
                  Monitor brute force attempts, SQL injection, XSS, DDoS activity, and blocked IPs.
                </p>
              </div>
            </div>

            <div className="adm-page-header__actions">
              <button
                type="button"
                disabled={busy}
                onClick={() => setManualBlockOpen(true)}
                className="adm-btn adm-btn--danger adm-btn--sm"
              >
                <ShieldBan className="h-3.5 w-3.5" aria-hidden="true" />
                Block IP
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void refreshAll()}
                className="adm-btn adm-btn--secondary adm-btn--sm"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${alertsLoading ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                Refresh
              </button>
            </div>
          </div>
        </header>

        {/* Live New Critical/High Toast */}
        {toastMsg && (
          <div role="alert" className="adm-alert adm-alert--danger">
            <span>{toastMsg}</span>
            <button
              type="button"
              onClick={() => setToastMsg(null)}
              aria-label="Dismiss security alert notification"
              className="cursor-pointer rounded p-0.5 opacity-80 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Operation Feedback Banner */}
        {banner && (
          <div
            role="status"
            className={`adm-alert ${banner.ok ? "adm-alert--success" : "adm-alert--danger"}`}
          >
            <span>{banner.msg}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              aria-label="Dismiss notification"
              className="cursor-pointer rounded p-0.5 opacity-80 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* KPI Summary Cards */}
        <section aria-label="Security alerts summary">
          <div className="mb-3.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5 border-b border-[rgba(var(--fg-rgb),0.14)] pb-2.5">
            <h2 className="m-0 font-serif text-[1.08rem] font-bold text-[var(--fg)]">
              Threat Overview
            </h2>
            <span className="font-mono text-[0.74rem] tabular-nums text-[var(--tl)]">
              {stats?.total ?? totalAlerts} recorded{" "}
              {(stats?.total ?? totalAlerts) === 1 ? "alert" : "alerts"}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-[12px] border border-[rgba(var(--fg-rgb),0.16)] bg-[rgba(var(--fg-rgb),0.14)] lg:grid-cols-4">
            <div className="flex min-w-0 flex-col gap-1.5 bg-[var(--card)] px-[22px] py-[18px]">
              <span className="text-[0.74rem] font-bold uppercase tracking-[0.04em] text-[var(--tl)]">
                Total Alerts
              </span>
              <span className="font-mono text-[1.9rem] font-medium leading-[1.1] tabular-nums text-[var(--fg)]">
                {stats?.total ?? 0}
              </span>
              <span className="text-[0.76rem] text-[var(--tl)]">All detected incidents</span>
            </div>

            <div className="flex min-w-0 flex-col gap-1.5 bg-[var(--card)] px-[22px] py-[18px]">
              <span className="text-[0.74rem] font-bold uppercase tracking-[0.04em] text-[var(--tl)]">
                Critical &amp; High
              </span>
              <span className="font-mono text-[1.9rem] font-medium leading-[1.1] tabular-nums text-[var(--fg)]">
                {(stats?.by_severity.critical ?? 0) + (stats?.by_severity.high ?? 0)}
              </span>
              <span className="text-[0.76rem] text-[var(--tl)]">Priority threat events</span>
            </div>

            <div className="flex min-w-0 flex-col gap-1.5 bg-[var(--card)] px-[22px] py-[18px]">
              <span className="text-[0.74rem] font-bold uppercase tracking-[0.04em] text-[var(--tl)]">
                Unresolved (New)
              </span>
              <span className="font-mono text-[1.9rem] font-medium leading-[1.1] tabular-nums text-[var(--fg)]">
                {stats?.by_status.new ?? 0}
              </span>
              <span className="text-[0.76rem] text-[var(--tl)]">Awaiting triage</span>
            </div>

            <div className="flex min-w-0 flex-col gap-1.5 bg-[var(--card)] px-[22px] py-[18px]">
              <span className="text-[0.74rem] font-bold uppercase tracking-[0.04em] text-[var(--tl)]">
                Blocked IPs
              </span>
              <span className="font-mono text-[1.9rem] font-medium leading-[1.1] tabular-nums text-[var(--fg)]">
                {stats?.blocked_ips_count ?? blockedIps.length}
              </span>
              <span className="text-[0.76rem] text-[var(--tl)]">Active IP restrictions</span>
            </div>
          </div>
        </section>

        {/* Tab Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="adm-pill-group" role="tablist" aria-label="Security monitoring sections">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "alerts"}
              onClick={() => setActiveTab("alerts")}
              className={`adm-pill ${activeTab === "alerts" ? "is-active" : ""}`}
            >
              Security Alerts ({stats?.total ?? totalAlerts})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "blocked"}
              onClick={() => setActiveTab("blocked")}
              className={`adm-pill ${activeTab === "blocked" ? "is-active" : ""}`}
            >
              Blocked IPs ({blockedIps.length})
            </button>
          </div>
        </div>

        {activeTab === "alerts" ? (
          <>
            {/* Search & Filters Toolbar */}
            <div className="adm-toolbar">
              <div className="adm-toolbar__row">
                <div className="adm-search-box">
                  <Search className="adm-search-icon h-4 w-4" aria-hidden="true" />
                  <input
                    type="text"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    aria-label="Search security alerts"
                    placeholder="Search source IP, endpoint, details, or user agent..."
                    className="adm-search-input"
                  />
                  {searchInput && (
                    <button
                      type="button"
                      onClick={() => setSearchInput("")}
                      aria-label="Clear security alert search"
                      className="adm-search-clear"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={typeFilter}
                    onChange={(e) => {
                      setTypeFilter(e.target.value);
                      setPage(1);
                    }}
                    aria-label="Filter by alert type"
                    className="adm-select !w-auto min-w-[148px]"
                  >
                    <option value="all" className="bg-[var(--modal-bg)] text-[var(--fg)]">
                      Type: All
                    </option>
                    {(Object.keys(ALERT_TYPE_LABELS) as AlertType[]).map((key) => (
                      <option
                        key={key}
                        value={key}
                        className="bg-[var(--modal-bg)] text-[var(--fg)]"
                      >
                        Type: {ALERT_TYPE_LABELS[key]}
                      </option>
                    ))}
                  </select>

                  <select
                    value={severityFilter}
                    onChange={(e) => {
                      setSeverityFilter(e.target.value);
                      setPage(1);
                    }}
                    aria-label="Filter by severity"
                    className="adm-select !w-auto min-w-[144px]"
                  >
                    <option value="all" className="bg-[var(--modal-bg)] text-[var(--fg)]">
                      Severity: All
                    </option>
                    {(Object.keys(SEVERITY_LABELS) as AlertSeverity[]).map((key) => (
                      <option
                        key={key}
                        value={key}
                        className="bg-[var(--modal-bg)] text-[var(--fg)]"
                      >
                        Severity: {SEVERITY_LABELS[key]}
                      </option>
                    ))}
                  </select>

                  <select
                    value={statusFilter}
                    onChange={(e) => {
                      setStatusFilter(e.target.value);
                      setPage(1);
                    }}
                    aria-label="Filter by status"
                    className="adm-select !w-auto min-w-[148px]"
                  >
                    <option value="all" className="bg-[var(--modal-bg)] text-[var(--fg)]">
                      Status: All
                    </option>
                    {(Object.keys(STATUS_LABELS) as AlertStatus[]).map((key) => (
                      <option
                        key={key}
                        value={key}
                        className="bg-[var(--modal-bg)] text-[var(--fg)]"
                      >
                        Status: {STATUS_LABELS[key]}
                      </option>
                    ))}
                  </select>

                  <span className="adm-badge adm-badge--neutral adm-tabular">
                    <strong className="font-semibold text-[var(--adm-text)]">
                      {alerts.length}
                    </strong>{" "}
                    / {totalAlerts}
                  </span>
                </div>
              </div>
            </div>

            {/* Security Alerts Table */}
            {alertsError ? (
              <div className="adm-alert adm-alert--danger items-center" role="alert">
                <span>{alertsError.message || "Unable to load security alerts."}</span>
                <Button variant="accent" size="sm" asChild>
                  <Link href="/login">Sign In</Link>
                </Button>
              </div>
            ) : alertsLoading ? (
              <div className="adm-card space-y-2.5" aria-busy="true" aria-label="Loading alerts">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-10 animate-pulse rounded-[10px]"
                    style={{ backgroundColor: "var(--adm-surface-subtle)" }}
                  />
                ))}
              </div>
            ) : alerts.length === 0 ? (
              <div className="adm-table-card">
                <div className="adm-empty-state">
                  <ShieldCheck
                    className="mx-auto mb-2 h-9 w-9"
                    style={{ color: "var(--adm-success)" }}
                    aria-hidden="true"
                  />
                  <h3 className="adm-empty-state__title">No security alerts matching filters</h3>
                  <p className="adm-empty-state__desc">
                    All monitored endpoints are clean or no incidents matched your active filters.
                  </p>
                </div>
              </div>
            ) : (
              <>
                <div className="adm-table-card">
                  <div className="adm-table-wrap">
                    <table className="adm-table">
                      <thead>
                        <tr>
                          <th>Severity</th>
                          <th>Alert Type</th>
                          <th>Source IP</th>
                          <th>Endpoint</th>
                          <th>Details</th>
                          <th>Hits</th>
                          <th>Status</th>
                          <th>Notified</th>
                          <th>Created (Manila)</th>
                          <th className="text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {alerts.map((alert) => (
                          <tr key={alert.id}>
                            <td>
                              <span
                                className={`adm-badge font-mono uppercase ${severityBadgeClass(alert.severity)}`}
                              >
                                {alert.severity}
                              </span>
                            </td>
                            <td className="whitespace-nowrap font-semibold text-[var(--adm-text)]">
                              {ALERT_TYPE_LABELS[alert.alert_type] ?? alert.alert_type}
                            </td>
                            <td className="font-mono text-[0.78rem] text-[var(--adm-text)]">
                              {alert.source_ip}
                              {blockedIpSet.has(alert.source_ip.trim().toLowerCase()) && (
                                <span className="ml-1.5 adm-badge adm-badge--danger">Blocked</span>
                              )}
                            </td>
                            <td className="font-mono text-[0.75rem] text-[var(--adm-accent)]">
                              {alert.method ? `${alert.method} ` : ""}
                              {alert.endpoint
                                ? alert.endpoint.length > 26
                                  ? `${alert.endpoint.slice(0, 26)}…`
                                  : alert.endpoint
                                : "—"}
                            </td>
                            <td className="text-[var(--adm-text-secondary)]">
                              {alert.details
                                ? alert.details.length > 52
                                  ? `${alert.details.slice(0, 52)}…`
                                  : alert.details
                                : "—"}
                            </td>
                            <td className="font-mono adm-tabular">{alert.occurrence_count}</td>
                            <td>
                              <span
                                className={`adm-badge whitespace-nowrap ${statusBadgeClass(alert.status)}`}
                              >
                                {STATUS_LABELS[alert.status] ?? alert.status}
                              </span>
                            </td>
                            <td>
                              <span
                                className={`adm-badge capitalize ${notifiedBadgeClass(alert.notified)}`}
                              >
                                {alert.notified}
                              </span>
                            </td>
                            <td className="font-mono text-[0.74rem] whitespace-nowrap adm-tabular">
                              {formatManilaDateTime(alert.created_at)}
                            </td>
                            <td className="text-right whitespace-nowrap">
                              <LibraryTooltip label="Inspect full alert details">
                                <button
                                  type="button"
                                  aria-label={`Inspect alert #${alert.id}`}
                                  onClick={() => openInspectModal(alert)}
                                  className="adm-btn adm-btn--secondary adm-btn--sm"
                                >
                                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                                  Inspect
                                </button>
                              </LibraryTooltip>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Pagination */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <span className="font-mono text-xs text-[var(--tl)]">
                    Page {page} of {totalPages} ({totalAlerts} total)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="adm-btn adm-btn--secondary adm-btn--sm disabled:opacity-50"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={page >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      className="adm-btn adm-btn--secondary adm-btn--sm disabled:opacity-50"
                    >
                      Next
                      <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </>
            )}
          </>
        ) : (
          <>
            {/* Blocked IPs Search Toolbar */}
            <div className="adm-toolbar">
              <div className="adm-toolbar__row">
                <div className="adm-search-box">
                  <Search className="adm-search-icon h-4 w-4" aria-hidden="true" />
                  <input
                    type="text"
                    value={blockedSearch}
                    onChange={(e) => setBlockedSearch(e.target.value)}
                    aria-label="Search blocked IPs"
                    placeholder="Search IP address or block reason..."
                    className="adm-search-input"
                  />
                  {blockedSearch && (
                    <button
                      type="button"
                      onClick={() => setBlockedSearch("")}
                      aria-label="Clear blocked IP search"
                      className="adm-search-clear"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="adm-badge adm-badge--neutral adm-tabular">
                    <strong className="font-semibold text-[var(--adm-text)]">
                      {blockedIps.length}
                    </strong>{" "}
                    blocked
                  </span>
                </div>
              </div>
            </div>

            {blockedError ? (
              <div className="adm-alert adm-alert--danger" role="alert">
                <span>{blockedError.message || "Unable to load blocked IPs."}</span>
              </div>
            ) : blockedLoading ? (
              <div className="adm-card space-y-2.5" aria-busy="true">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-10 animate-pulse rounded-[10px]"
                    style={{ backgroundColor: "var(--adm-surface-subtle)" }}
                  />
                ))}
              </div>
            ) : blockedIps.length === 0 ? (
              <div className="adm-table-card">
                <div className="adm-empty-state">
                  <CheckCircle2
                    className="mx-auto mb-2 h-9 w-9"
                    style={{ color: "var(--adm-success)" }}
                    aria-hidden="true"
                  />
                  <h3 className="adm-empty-state__title">No blocked IPs</h3>
                  <p className="adm-empty-state__desc">
                    No IP addresses are currently blocked.
                  </p>
                </div>
              </div>
            ) : (
              <div className="adm-table-card">
                <div className="adm-table-wrap">
                  <table className="adm-table">
                    <thead>
                      <tr>
                        <th>IP Address</th>
                        <th>Reason</th>
                        <th>Blocked At (Manila)</th>
                        <th>Expires At (Manila)</th>
                        <th className="text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {blockedIps.map((entry) => (
                        <tr key={entry.ip}>
                          <td className="font-mono font-semibold text-[var(--adm-text)]">
                            {entry.ip}
                          </td>
                          <td className="text-[var(--adm-text-secondary)]">
                            {entry.reason || "—"}
                          </td>
                          <td className="font-mono text-[0.74rem] whitespace-nowrap adm-tabular">
                            {formatManilaDateTime(entry.created_at)}
                          </td>
                          <td className="whitespace-nowrap">
                            {entry.expires_at ? (
                              <span className="font-mono text-[0.74rem] adm-tabular">
                                {formatManilaDateTime(entry.expires_at)}
                              </span>
                            ) : (
                              <span className="adm-badge adm-badge--danger">Permanent</span>
                            )}
                          </td>
                          <td className="text-right whitespace-nowrap">
                            {confirmUnblockIp === entry.ip ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleUnblockIp(entry.ip)}
                                  className="adm-btn adm-btn--danger adm-btn--sm"
                                >
                                  Confirm Unblock
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => setConfirmUnblockIp(null)}
                                  className="adm-btn adm-btn--secondary adm-btn--sm"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => setConfirmUnblockIp(entry.ip)}
                                className="adm-btn adm-btn--secondary adm-btn--sm"
                              >
                                <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                                Unblock
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}

        {/* Inspect Alert Dialog */}
        <Dialog
          open={inspectAlert !== null}
          onOpenChange={(o) => {
            if (!o) {
              setInspectAlert(null);
              setPendingAction(null);
            }
          }}
        >
          <DialogContent
            className="max-w-[700px] rounded-[12px] border-[rgba(var(--fg-rgb),0.18)] bg-[var(--modal-bg)] p-0"
            onOpenAutoFocus={() => {
              const active = document.activeElement as HTMLElement | null;
              if (active && active !== document.body) {
                inspectTriggerRef.current = active;
              }
            }}
            onCloseAutoFocus={(e) => {
              const prev = inspectTriggerRef.current;
              if (prev && document.contains(prev)) {
                e.preventDefault();
                prev.focus();
              }
              inspectTriggerRef.current = null;
            }}
          >
            <div
              className="flex items-center justify-between px-6 py-4"
              style={{ borderBottom: "1px solid var(--adm-border)" }}
            >
              <DialogTitle className="flex items-center gap-2 text-sm font-bold text-[var(--adm-text)]">
                <ShieldAlert className="h-4 w-4 text-[var(--adm-accent)]" aria-hidden="true" />{" "}
                Security Alert #{inspectAlert?.id}
              </DialogTitle>
              <DialogDescription className="sr-only">
                Full security alert metadata, occurrence history, and triage actions
              </DialogDescription>
              <button
                type="button"
                aria-label="Close security alert details"
                onClick={() => setInspectAlert(null)}
                className="adm-btn adm-btn--secondary adm-btn--icon"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {inspectAlert && (
              <div className="max-h-[78vh] space-y-3.5 overflow-y-auto p-6 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`adm-badge font-mono uppercase ${severityBadgeClass(inspectAlert.severity)}`}
                  >
                    {inspectAlert.severity}
                  </span>
                  <span className="adm-badge adm-badge--accent">
                    {ALERT_TYPE_LABELS[inspectAlert.alert_type] ?? inspectAlert.alert_type}
                  </span>
                  <span className={`adm-badge ${statusBadgeClass(inspectAlert.status)}`}>
                    {STATUS_LABELS[inspectAlert.status] ?? inspectAlert.status}
                  </span>
                  <span className={`adm-badge capitalize ${notifiedBadgeClass(inspectAlert.notified)}`}>
                    Notified: {inspectAlert.notified}
                  </span>
                  <span className="adm-badge adm-badge--neutral font-mono">
                    Occurrences: {inspectAlert.occurrence_count}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div
                    className="rounded-[10px] p-3"
                    style={{
                      backgroundColor: "var(--adm-surface-subtle)",
                      border: "1px solid var(--adm-border)",
                    }}
                  >
                    <div className="font-mono text-[0.65rem] uppercase text-[var(--adm-accent)]">
                      Source IP
                    </div>
                    <div className="mt-1 font-mono text-[var(--adm-text)]">
                      {inspectAlert.source_ip}
                    </div>
                  </div>

                  <div
                    className="rounded-[10px] p-3"
                    style={{
                      backgroundColor: "var(--adm-surface-subtle)",
                      border: "1px solid var(--adm-border)",
                    }}
                  >
                    <div className="font-mono text-[0.65rem] uppercase text-[var(--adm-accent)]">
                      Target Endpoint
                    </div>
                    <div className="mt-1 font-mono text-[var(--adm-text)]">
                      {inspectAlert.method ? `${inspectAlert.method} ` : ""}
                      {inspectAlert.endpoint || "—"}
                    </div>
                  </div>

                  <div
                    className="rounded-[10px] p-3"
                    style={{
                      backgroundColor: "var(--adm-surface-subtle)",
                      border: "1px solid var(--adm-border)",
                    }}
                  >
                    <div className="font-mono text-[0.65rem] uppercase text-[var(--adm-accent)]">
                      First Seen (Asia/Manila)
                    </div>
                    <div className="mt-1 font-mono text-[var(--adm-text)]">
                      {formatManilaDateTime(inspectAlert.created_at)}
                    </div>
                  </div>

                  <div
                    className="rounded-[10px] p-3"
                    style={{
                      backgroundColor: "var(--adm-surface-subtle)",
                      border: "1px solid var(--adm-border)",
                    }}
                  >
                    <div className="font-mono text-[0.65rem] uppercase text-[var(--adm-accent)]">
                      Last Seen (Asia/Manila)
                    </div>
                    <div className="mt-1 font-mono text-[var(--adm-text)]">
                      {formatManilaDateTime(inspectAlert.last_seen_at)}
                    </div>
                  </div>

                  <div
                    className="rounded-[10px] p-3"
                    style={{
                      backgroundColor: "var(--adm-surface-subtle)",
                      border: "1px solid var(--adm-border)",
                    }}
                  >
                    <div className="font-mono text-[0.65rem] uppercase text-[var(--adm-accent)]">
                      Targeted User ID
                    </div>
                    <div className="mt-1 font-mono text-[var(--adm-text)]">
                      {inspectAlert.user_id !== null
                        ? `#${inspectAlert.user_id}`
                        : "Unauthenticated"}
                    </div>
                  </div>

                  <div
                    className="rounded-[10px] p-3"
                    style={{
                      backgroundColor: "var(--adm-surface-subtle)",
                      border: "1px solid var(--adm-border)",
                    }}
                  >
                    <div className="font-mono text-[0.65rem] uppercase text-[var(--adm-accent)]">
                      Reviewed By / At
                    </div>
                    <div className="mt-1 font-mono text-[var(--adm-text)]">
                      {inspectAlert.reviewed_by
                        ? `Admin #${inspectAlert.reviewed_by} (${formatManilaDateTime(inspectAlert.reviewed_at)})`
                        : "Not reviewed yet"}
                    </div>
                  </div>
                </div>

                <div
                  className="rounded-[10px] p-3"
                  style={{
                    backgroundColor: "var(--adm-surface-subtle)",
                    border: "1px solid var(--adm-border)",
                  }}
                >
                  <div className="font-mono text-[0.65rem] uppercase text-[var(--adm-accent)]">
                    User Agent
                  </div>
                  <div className="mt-1 break-all font-mono text-[0.72rem] text-[var(--adm-text)]">
                    {inspectAlert.user_agent || "—"}
                  </div>
                </div>

                <div
                  className="rounded-[10px] p-3.5"
                  style={{
                    backgroundColor: "var(--adm-surface-subtle)",
                    border: "1px solid var(--adm-border)",
                  }}
                >
                  <div className="font-mono text-[0.65rem] uppercase text-[var(--adm-accent)]">
                    Sanitized Details / Payload
                  </div>
                  <pre className="mt-1.5 max-h-[200px] overflow-auto whitespace-pre-wrap break-words font-mono text-[0.72rem] text-[var(--adm-text-secondary)]">
                    {inspectAlert.details || "No payload details captured."}
                  </pre>
                  {inspectAlert.payload_hash && (
                    <div className="mt-2 font-mono text-[0.68rem] text-[var(--tl)]">
                      SHA-256: {inspectAlert.payload_hash}
                    </div>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="alert-resolution-note"
                    className="mb-1 block font-mono text-[0.68rem] uppercase text-[var(--adm-accent)]"
                  >
                    Resolution / Triage Note (optional)
                  </label>
                  <textarea
                    id="alert-resolution-note"
                    rows={2}
                    maxLength={1000}
                    value={resolutionNote}
                    onChange={(e) => setResolutionNote(e.target.value)}
                    placeholder="Document investigation findings or action taken..."
                    className="w-full rounded-[8px] border border-[rgba(var(--fg-rgb),0.18)] bg-[var(--adm-surface-subtle)] px-3 py-2 text-xs text-[var(--adm-text)] focus:outline-none focus:ring-2 focus:ring-[var(--adm-accent)]"
                  />
                </div>

                {/* Confirmation Strip */}
                {pendingAction && (
                  <div className="adm-alert adm-alert--warn flex-wrap items-center justify-between gap-2">
                    <span>
                      {pendingAction.kind === "status"
                        ? `Confirm changing alert #${inspectAlert.id} status to "${STATUS_LABELS[pendingAction.status]}"?`
                        : pendingAction.kind === "block_alert_ip"
                          ? `Confirm blocking IP ${inspectAlert.source_ip} across all library endpoints?`
                          : `Confirm unblocking IP ${inspectAlert.source_ip}?`}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          if (pendingAction.kind === "status") {
                            void handleConfirmAlertStatus(inspectAlert, pendingAction.status);
                          } else if (pendingAction.kind === "block_alert_ip") {
                            void handleBlockFromAlert(inspectAlert);
                          } else {
                            void handleUnblockFromAlert(inspectAlert);
                          }
                        }}
                        className="adm-btn adm-btn--danger adm-btn--sm"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setPendingAction(null)}
                        className="adm-btn adm-btn--secondary adm-btn--sm"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {/* Triage Actions */}
                <div
                  className="flex flex-wrap items-center justify-end gap-2 pt-3"
                  style={{ borderTop: "1px solid var(--adm-border)" }}
                >
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setPendingAction({ kind: "status", status: "reviewed" })}
                    className="adm-btn adm-btn--secondary adm-btn--sm"
                  >
                    Mark Reviewed
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      setPendingAction({ kind: "status", status: "false_positive" })
                    }
                    className="adm-btn adm-btn--secondary adm-btn--sm"
                  >
                    False Positive
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setPendingAction({ kind: "status", status: "resolved" })}
                    className="adm-btn adm-btn--success adm-btn--sm"
                  >
                    Resolve
                  </button>
                  {blockedIpSet.has(inspectAlert.source_ip.trim().toLowerCase()) ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setPendingAction({ kind: "unblock_alert_ip" })}
                      className="adm-btn adm-btn--secondary adm-btn--sm"
                    >
                      <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                      Unblock IP
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setPendingAction({ kind: "block_alert_ip" })}
                      className="adm-btn adm-btn--danger adm-btn--sm"
                    >
                      <ShieldBan className="h-3.5 w-3.5" aria-hidden="true" />
                      Block IP
                    </button>
                  )}
                </div>
              </div>
            )}
          </DialogContent>
        </Dialog>

        {/* Manual Block IP Dialog */}
        <Dialog open={manualBlockOpen} onOpenChange={setManualBlockOpen}>
          <DialogContent className="max-w-[460px] rounded-[12px] border-[rgba(var(--fg-rgb),0.18)] bg-[var(--modal-bg)] p-0">
            <div
              className="flex items-center justify-between px-6 py-4"
              style={{ borderBottom: "1px solid var(--adm-border)" }}
            >
              <DialogTitle className="flex items-center gap-2 text-sm font-bold text-[var(--adm-text)]">
                <ShieldBan className="h-4 w-4 text-[var(--adm-danger)]" aria-hidden="true" />{" "}
                Block IP Address
              </DialogTitle>
              <DialogDescription className="sr-only">
                Manually block an IPv4 or IPv6 address from accessing library endpoints
              </DialogDescription>
              <button
                type="button"
                aria-label="Close block IP modal"
                onClick={() => setManualBlockOpen(false)}
                className="adm-btn adm-btn--secondary adm-btn--icon"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleManualBlockSubmit} className="space-y-3.5 p-6 text-xs">
              <div>
                <label
                  htmlFor="manual-block-ip"
                  className="mb-1 block font-mono text-[0.68rem] uppercase text-[var(--adm-accent)]"
                >
                  IP Address (IPv4 or IPv6)
                </label>
                <input
                  id="manual-block-ip"
                  type="text"
                  required
                  value={manualIp}
                  onChange={(e) => setManualIp(e.target.value)}
                  placeholder="e.g. 185.220.101.47"
                  className="w-full rounded-[8px] border border-[rgba(var(--fg-rgb),0.18)] bg-[var(--adm-surface-subtle)] px-3 py-2 font-mono text-xs text-[var(--adm-text)]"
                />
              </div>

              <div>
                <label
                  htmlFor="manual-block-reason"
                  className="mb-1 block font-mono text-[0.68rem] uppercase text-[var(--adm-accent)]"
                >
                  Reason
                </label>
                <input
                  id="manual-block-reason"
                  type="text"
                  maxLength={255}
                  value={manualReason}
                  onChange={(e) => setManualReason(e.target.value)}
                  placeholder="e.g. Repeated automated brute-force attempts"
                  className="w-full rounded-[8px] border border-[rgba(var(--fg-rgb),0.18)] bg-[var(--adm-surface-subtle)] px-3 py-2 text-xs text-[var(--adm-text)]"
                />
              </div>

              <div>
                <label
                  htmlFor="manual-block-expiry"
                  className="mb-1 block font-mono text-[0.68rem] uppercase text-[var(--adm-accent)]"
                >
                  Duration
                </label>
                <select
                  id="manual-block-expiry"
                  value={manualExpiryHours}
                  onChange={(e) => setManualExpiryHours(e.target.value)}
                  className="adm-select"
                >
                  <option value="1" className="bg-[var(--modal-bg)] text-[var(--fg)]">
                    1 Hour
                  </option>
                  <option value="24" className="bg-[var(--modal-bg)] text-[var(--fg)]">
                    24 Hours
                  </option>
                  <option value="168" className="bg-[var(--modal-bg)] text-[var(--fg)]">
                    7 Days
                  </option>
                  <option value="permanent" className="bg-[var(--modal-bg)] text-[var(--fg)]">
                    Permanent
                  </option>
                </select>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setManualBlockOpen(false)}
                  className="adm-btn adm-btn--secondary adm-btn--sm"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy || !manualIp.trim()}
                  className="adm-btn adm-btn--danger adm-btn--sm"
                >
                  Confirm Block
                </button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    </StaffShell>
  );
}

export default function AdminSecurityAlertsPage() {
  return (
    <Suspense
      fallback={
        <StaffShell title="Security Alerts">
          <div className="adm-page">
            <div className="adm-card space-y-2.5" aria-busy="true">
              {Array.from({ length: 5 }).map((_, i) => (
                <div
                  key={i}
                  className="h-10 animate-pulse rounded-[10px]"
                  style={{ backgroundColor: "var(--adm-surface-subtle)" }}
                />
              ))}
            </div>
          </div>
        </StaffShell>
      }
    >
      <SecurityAlertsContent />
    </Suspense>
  );
}
