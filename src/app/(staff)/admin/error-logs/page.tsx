"use client";

import { useMemo, useRef, useState } from "react";
import useSWR from "swr";
import Link from "next/link";
import {
  Bug,
  CheckCircle2,
  Download,
  Eye,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import { StaffShell } from "@/components/layout/StaffShell";
import { Button } from "@/components/ui/button";
import { LibraryTooltip } from "@/components/ui/tooltip";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { apiMutate, swrPrivateConfig } from "@/lib/api";

interface ErrorLogRow {
  id: string;
  level: "error" | "security" | "warning" | "info";
  source: string;
  route: string;
  method: string;
  status_code: number;
  message: string;
  details: string;
  user_email: string;
  resolved: boolean;
  created_at: string;
  persistent?: boolean;
}

export default function AdminErrorLogsPage() {
  const [search, setSearch] = useState("");
  const [levelFilter, setLevelFilter] = useState<string>("all");
  const [sourceFilter, setSourceFilter] = useState<string>("all");
  const [inspectRow, setInspectRow] = useState<ErrorLogRow | null>(null);
  const inspectTriggerRef = useRef<HTMLElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ ok: boolean; msg: string } | null>(null);

  const { data, error, isLoading, mutate } = useSWR<{ rows?: ErrorLogRow[] }>(
    "/api/admin/data?resource=error_logs",
    swrPrivateConfig
  );

  const rows = data?.rows ?? [];

  const counts = useMemo(() => {
    return {
      total: rows.length,
      errors: rows.filter((r) => r.level === "error").length,
      security: rows.filter((r) => r.level === "security").length,
      warnings: rows.filter((r) => r.level === "warning").length,
    };
  }, [rows]);

  const sources = useMemo(() => {
    const s = new Set<string>(["API", "Auth", "Client", "Backup", "Database", "404"]);
    for (const r of rows) {
      if (r.source) s.add(r.source);
    }
    return Array.from(s);
  }, [rows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (levelFilter !== "all" && r.level !== levelFilter) return false;
      if (sourceFilter !== "all" && r.source !== sourceFilter) return false;
      if (!q) return true;
      return (
        r.message.toLowerCase().includes(q) ||
        r.route.toLowerCase().includes(q) ||
        r.user_email.toLowerCase().includes(q) ||
        r.source.toLowerCase().includes(q) ||
        r.id.toLowerCase().includes(q)
      );
    });
  }, [rows, levelFilter, sourceFilter, search]);

  const mutateLog = async (
    method: "POST" | "PUT" | "DELETE",
    action: string,
    id: string | null,
    payload: Record<string, unknown>,
    successMsg: string
  ) => {
    setBusy(true);
    setBanner(null);
    try {
      await apiMutate("/api/admin/data", {
        method,
        body: { resource: "error_logs", action, id, payload },
      });
      await mutate();
      setBanner({ ok: true, msg: successMsg });
    } catch (err) {
      setBanner({
        ok: false,
        msg: err instanceof Error ? err.message : "Operation failed.",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(filtered, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `icpl-error-logs-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const badgeTone = (level: ErrorLogRow["level"]) => {
    if (level === "error") return "adm-badge--danger";
    if (level === "security") return "adm-badge--warn";
    if (level === "warning") return "adm-badge--warn";
    return "adm-badge--accent";
  };

  return (
    <StaffShell title="Error & Security Logs">
      <div className="adm-page">
        {/* Civic Page Header */}
        <header className="adm-page-header">
          <div className="adm-page-header__row">
            <div className="adm-page-header__identity">
              <div className="adm-page-header__icon">
                <ShieldAlert className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <div className="adm-page-header__eyebrow">System Diagnostics</div>
                <h1 className="adm-page-header__title">Error &amp; Security Logs</h1>
                <p className="adm-page-header__subtitle">
                  Real-time runtime exceptions, 404 misses, authentication failures, and backup
                  alerts.
                </p>
              </div>
            </div>

            <div className="adm-page-header__actions">
              <button
                type="button"
                className="adm-btn adm-btn--secondary adm-btn--sm"
                disabled={busy}
                onClick={() =>
                  mutateLog(
                    "POST",
                    "test",
                    null,
                    {
                      level: "error",
                      source: "API",
                      route: "/api/admin/data",
                      method: "POST",
                      status_code: 500,
                      message: "Diagnostic test error event triggered from Error Logs dashboard",
                    },
                    "Simulated test error recorded."
                  )
                }
              >
                <Bug className="h-3.5 w-3.5" aria-hidden="true" />
                Test Log
              </button>
              <button
                type="button"
                className="adm-btn adm-btn--secondary adm-btn--sm"
                onClick={handleExportJson}
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Export JSON
              </button>
              <button
                type="button"
                className="adm-btn adm-btn--danger adm-btn--sm"
                disabled={busy || rows.length === 0}
                onClick={() =>
                  mutateLog("DELETE", "clear", null, {}, "Cleared runtime error log entries.")
                }
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Clear Logs
              </button>
              <button
                type="button"
                className="adm-btn adm-btn--secondary adm-btn--sm"
                onClick={() => mutate()}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                Refresh
              </button>
            </div>
          </div>
        </header>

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

        {/* KPI Strip */}
        <section aria-label="Error log summary">
          <div className="mb-3.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5 border-b border-[rgba(var(--fg-rgb),0.14)] pb-2.5">
            <h2 className="m-0 font-serif text-[1.08rem] font-bold text-[var(--fg)]">
              Diagnostics Overview
            </h2>
            <span className="font-mono text-[0.74rem] tabular-nums text-[var(--tl)]">
              {counts.total} recorded {counts.total === 1 ? "event" : "events"}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-[12px] border border-[rgba(var(--fg-rgb),0.16)] bg-[rgba(var(--fg-rgb),0.14)] lg:grid-cols-4">
            <div className="flex min-w-0 flex-col gap-1.5 bg-[var(--card)] px-[22px] py-[18px]">
              <span className="text-[0.74rem] font-bold uppercase tracking-[0.04em] text-[var(--tl)]">
                Total Events
              </span>
              <span className="font-mono text-[1.9rem] font-medium leading-[1.1] tabular-nums text-[var(--fg)]">
                {counts.total}
              </span>
              <span className="text-[0.76rem] text-[var(--tl)]">All captured logs</span>
            </div>

            <div className="flex min-w-0 flex-col gap-1.5 bg-[var(--card)] px-[22px] py-[18px]">
              <span className="text-[0.74rem] font-bold uppercase tracking-[0.04em] text-[var(--tl)]">
                Runtime &amp; API Errors
              </span>
              <span className="font-mono text-[1.9rem] font-medium leading-[1.1] tabular-nums text-[var(--fg)]">
                {counts.errors}
              </span>
              <span className="text-[0.76rem] text-[var(--tl)]">Server exceptions</span>
            </div>

            <div className="flex min-w-0 flex-col gap-1.5 bg-[var(--card)] px-[22px] py-[18px]">
              <span className="text-[0.74rem] font-bold uppercase tracking-[0.04em] text-[var(--tl)]">
                Security Alerts
              </span>
              <span className="font-mono text-[1.9rem] font-medium leading-[1.1] tabular-nums text-[var(--fg)]">
                {counts.security}
              </span>
              <span className="text-[0.76rem] text-[var(--tl)]">Auth &amp; access events</span>
            </div>

            <div className="flex min-w-0 flex-col gap-1.5 bg-[var(--card)] px-[22px] py-[18px]">
              <span className="text-[0.74rem] font-bold uppercase tracking-[0.04em] text-[var(--tl)]">
                Warnings &amp; 404s
              </span>
              <span className="font-mono text-[1.9rem] font-medium leading-[1.1] tabular-nums text-[var(--fg)]">
                {counts.warnings}
              </span>
              <span className="text-[0.76rem] text-[var(--tl)]">Non-fatal notices</span>
            </div>
          </div>
        </section>

        {/* Search & Severity/Source Filter Toolbar */}
        <div className="adm-toolbar">
          <div className="adm-toolbar__row">
            <div className="adm-search-box">
              <Search className="adm-search-icon h-4 w-4" aria-hidden="true" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Search error logs"
                placeholder="Search route, error message, user email, or event ID..."
                className="adm-search-input"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  aria-label="Clear search"
                  className="adm-search-clear"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="adm-pill-group" role="group" aria-label="Filter by severity level">
                {["all", "error", "security", "warning"].map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    aria-pressed={levelFilter === lvl}
                    onClick={() => setLevelFilter(lvl)}
                    className={`adm-pill capitalize ${levelFilter === lvl ? "is-active" : ""}`}
                  >
                    {lvl === "all" ? "All Levels" : lvl}
                  </button>
                ))}
              </div>

              <select
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value)}
                aria-label="Filter by source"
                className="adm-select !w-auto min-w-[140px]"
              >
                <option value="all" className="bg-[var(--modal-bg)] text-[var(--fg)]">
                  Source: All
                </option>
                {sources.map((src) => (
                  <option key={src} value={src} className="bg-[var(--modal-bg)] text-[var(--fg)]">
                    Source: {src}
                  </option>
                ))}
              </select>

              <span className="adm-badge adm-badge--neutral adm-tabular">
                <strong className="font-semibold text-[var(--adm-text)]">{filtered.length}</strong>{" "}
                / {rows.length}
              </span>
            </div>
          </div>
        </div>

        {/* Table */}
        {error ? (
          <div className="adm-alert adm-alert--danger items-center" role="alert">
            <span>{error.message || "Unable to load error logs."}</span>
            <Button variant="accent" size="sm" asChild>
              <Link href="/login">Sign In</Link>
            </Button>
          </div>
        ) : isLoading ? (
          <div className="adm-card space-y-2.5">
            {Array.from({ length: 5 }).map((_, i) => (
              <div
                key={i}
                className="h-10 animate-pulse rounded-[10px]"
                style={{ backgroundColor: "var(--adm-surface-subtle)" }}
              />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="adm-table-card">
            <div className="adm-empty-state">
              <CheckCircle2
                className="mx-auto mb-2 h-9 w-9"
                style={{ color: "var(--adm-success)" }}
                aria-hidden="true"
              />
              <h3 className="adm-empty-state__title">No error events matching filters</h3>
              <p className="adm-empty-state__desc">
                All monitored endpoints, auth checks, and backup routines are clean.
              </p>
            </div>
          </div>
        ) : (
          <div className="adm-table-card">
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>Level</th>
                    <th>Source</th>
                    <th>Code</th>
                    <th>Route</th>
                    <th>Message</th>
                    <th>Status</th>
                    <th>Timestamp</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <span className={`adm-badge uppercase font-mono ${badgeTone(row.level)}`}>
                          {row.level}
                        </span>
                      </td>
                      <td className="font-mono font-semibold text-[var(--adm-text)]">
                        {row.source}
                      </td>
                      <td className="font-mono adm-tabular">{row.status_code}</td>
                      <td className="font-mono text-[0.75rem] text-[var(--adm-accent)]">
                        {row.method}{" "}
                        {row.route.length > 28 ? `${row.route.slice(0, 28)}…` : row.route}
                      </td>
                      <td className="text-[var(--adm-text-secondary)]">
                        {row.message.length > 56 ? `${row.message.slice(0, 56)}…` : row.message}
                      </td>
                      <td>
                        <span
                          className={`adm-badge ${
                            row.resolved ? "adm-badge--success" : "adm-badge--warn"
                          }`}
                        >
                          {row.resolved ? "Resolved" : "Open"}
                        </span>
                      </td>
                      <td className="font-mono text-[0.74rem] whitespace-nowrap adm-tabular">
                        {row.created_at
                          ? new Date(row.created_at).toLocaleString("en-US", {
                              month: "short",
                              day: "numeric",
                              hour: "numeric",
                              minute: "2-digit",
                            })
                          : "—"}
                      </td>
                      <td className="text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <LibraryTooltip label="Inspect Trace / Details">
                            <button
                              type="button"
                              aria-label={`Inspect trace for ${row.id}`}
                              onClick={() => setInspectRow(row)}
                              className="adm-btn adm-btn--secondary adm-btn--icon"
                            >
                              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </LibraryTooltip>
                          <LibraryTooltip label={row.resolved ? "Reopen Event" : "Mark Resolved"}>
                            <button
                              type="button"
                              aria-label={
                                row.resolved
                                  ? `Reopen event ${row.id}`
                                  : `Mark event ${row.id} resolved`
                              }
                              disabled={busy}
                              onClick={() =>
                                mutateLog(
                                  "PUT",
                                  "resolve",
                                  row.id,
                                  { resolved: !row.resolved },
                                  `Log ${row.id} marked ${!row.resolved ? "resolved" : "open"}.`
                                )
                              }
                              className={`adm-btn adm-btn--icon ${
                                row.resolved ? "adm-btn--success" : "adm-btn--secondary"
                              }`}
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </LibraryTooltip>
                          <LibraryTooltip label="Delete Event">
                            <button
                              type="button"
                              aria-label={`Delete event ${row.id}`}
                              disabled={busy}
                              onClick={() =>
                                mutateLog("DELETE", "delete", row.id, {}, `Log ${row.id} deleted.`)
                              }
                              className="adm-btn adm-btn--danger adm-btn--icon"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </LibraryTooltip>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Inspect Stack / Details Dialog */}
        <Dialog open={inspectRow !== null} onOpenChange={(o) => !o && setInspectRow(null)}>
          <DialogContent
            className="max-w-[620px] rounded-[12px] border-[rgba(var(--fg-rgb),0.18)] bg-[var(--modal-bg)] p-0"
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
                <Bug className="h-4 w-4 text-[var(--adm-accent)]" aria-hidden="true" /> Error Event{" "}
                {inspectRow?.id}
              </DialogTitle>
              <DialogDescription className="sr-only">
                Full diagnostic payload and trace information
              </DialogDescription>
              <button
                type="button"
                aria-label="Close diagnostic details"
                onClick={() => setInspectRow(null)}
                className="adm-btn adm-btn--secondary adm-btn--icon"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            {inspectRow && (
              <div className="space-y-3 p-6 text-xs">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div
                    className="rounded-[10px] p-3"
                    style={{
                      backgroundColor: "var(--adm-surface-subtle)",
                      border: "1px solid var(--adm-border)",
                    }}
                  >
                    <div className="font-mono text-[0.65rem] uppercase text-[var(--adm-accent)]">
                      Route
                    </div>
                    <div className="mt-1 font-mono text-[var(--adm-text)]">
                      {inspectRow.method} {inspectRow.route}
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
                      Actor / User
                    </div>
                    <div className="mt-1 font-mono text-[var(--adm-text)]">
                      {inspectRow.user_email || "system"}
                    </div>
                  </div>
                </div>
                <div className="adm-alert adm-alert--danger flex-col">
                  <div className="font-mono text-[0.65rem] uppercase font-bold">Message</div>
                  <div className="text-[var(--adm-text)]">{inspectRow.message}</div>
                </div>
                <div
                  className="rounded-[10px] p-3.5"
                  style={{
                    backgroundColor: "var(--adm-surface-subtle)",
                    border: "1px solid var(--adm-border)",
                  }}
                >
                  <div className="font-mono text-[0.65rem] uppercase text-[var(--adm-accent)]">
                    Diagnostic Details / Stack
                  </div>
                  <pre className="mt-1.5 max-h-[220px] overflow-auto whitespace-pre-wrap font-mono text-[0.72rem] text-[var(--adm-text-secondary)]">
                    {inspectRow.details || "No stack trace recorded for this event."}
                  </pre>
                </div>
              </div>
            )}
          </DialogContent>
        </Dialog>
      </div>
    </StaffShell>
  );
}
