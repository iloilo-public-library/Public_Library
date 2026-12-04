"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  Calendar,
  CheckCircle2,
  Clock,
  CloudUpload,
  Download,
  Info,
  Loader2,
  Lock,
  RefreshCw,
  RotateCcw,
  Save,
  Scale,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Unlock,
  Users,
  Wrench,
  X,
} from "lucide-react";
import { StaffShell } from "@/components/layout/StaffShell";
import { Button } from "@/components/ui/button";
import { apiMutate, swrPrivateConfig } from "@/lib/api";

interface SystemSettingsResponse {
  settings: {
    maintenance_enabled: boolean;
    maintenance_message: string;
    bypass_role: string;
    lockdown_enabled: boolean;
    backup_frequency: string;
    updated_at: string | null;
  } | null;
  backupLogs: {
    id: number;
    backup_type: string;
    scope: string;
    file_name: string;
    file_size_bytes: number;
    dropbox_path: string;
    status: string;
    created_at: string;
  }[];
  errorCount?: number;
}

interface SecurityBackupStatsResponse {
  ok: boolean;
  stats?: {
    total: number;
    by_severity: { low: number; medium: number; high: number; critical: number };
    by_status: { new: number; reviewed: number; resolved: number; false_positive: number };
    unresolved_critical_high: number;
    blocked_ips_count: number;
  };
}

type SettingsTab = "maintenance" | "lockdown" | "backup" | "security-backup";

const DEFAULT_MAINTENANCE_MSG =
  "The library system is currently under scheduled maintenance. We'll be back shortly. Thank you for your patience.";

const SCHEDULE_OPTIONS: { value: string; label: string }[] = [
  { value: "hourly", label: "Every Hour" },
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
  { value: "off", label: "Off" },
];

const SETTINGS_TABS: { id: SettingsTab; label: string }[] = [
  { id: "maintenance", label: "Maintenance" },
  { id: "lockdown", label: "Emergency" },
  { id: "backup", label: "Backup" },
  { id: "security-backup", label: "Security Alert Backup" },
];

// Placeholder policy schedule until backend retention/purge endpoints are implemented
const RETENTION_WINDOWS: {
  id: string;
  category: string;
  windowLabel: string;
  basis: string;
}[] = [
  {
    id: "circulation",
    category: "Borrow & Return Records",
    windowLabel: "5 Years",
    basis: "LGU financial & audit archive",
  },
  {
    id: "audit_logs",
    category: "Audit & Security Logs",
    windowLabel: "1 Year",
    basis: "Incident & compliance traceability",
  },
  {
    id: "backup_logs",
    category: "Backup Snapshots & Logs",
    windowLabel: "90 Days",
    basis: "Operational recovery window",
  },
  {
    id: "search_history",
    category: "Patron Search History",
    windowLabel: "90 Days",
    basis: "RA 10173 data minimization",
  },
];

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function SystemSettingsPage() {
  const { data, isLoading, mutate } = useSWR<SystemSettingsResponse>(
    "/api/admin/data?resource=system_settings",
    swrPrivateConfig
  );
  const { data: securityStatsData, mutate: mutateSecurityStats } =
    useSWR<SecurityBackupStatsResponse>(
      "/api/admin/security-alerts/stats",
      swrPrivateConfig
    );

  const [activeTab, setActiveTab] = useState<SettingsTab>("maintenance");
  const [maintenanceEnabled, setMaintenanceEnabled] = useState(false);
  const [lockdownEnabled, setLockdownEnabled] = useState(false);
  const [bypassRole, setBypassRole] = useState("admin");
  const [backupFrequency, setBackupFrequency] = useState("weekly");
  const [maintenanceMessage, setMaintenanceMessage] = useState(DEFAULT_MAINTENANCE_MSG);
  const [bkpDatabase, setBkpDatabase] = useState(true);
  const [secBkpAlerts, setSecBkpAlerts] = useState(true);
  const [secBkpBlockedIps, setSecBkpBlockedIps] = useState(true);
  const [exportingSecurityBackup, setExportingSecurityBackup] = useState(false);

  const [saving, setSaving] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [confirmLockModal, setConfirmLockModal] = useState<boolean>(false);
  const [pendingLockState, setPendingLockState] = useState<boolean | null>(null);
  const [legalHoldActive, setLegalHoldActive] = useState<boolean>(true);
  const [feedback, setFeedback] = useState<{ ok: boolean; msg: string } | null>(null);
  const lockModalRef = useRef<HTMLDivElement | null>(null);
  const savingRef = useRef(saving);
  savingRef.current = saving;

  useEffect(() => {
    if (!confirmLockModal) return;
    const prevFocused = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    lockModalRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !savingRef.current) {
        e.preventDefault();
        setConfirmLockModal(false);
        setPendingLockState(null);
        return;
      }
      if (e.key === "Tab" && lockModalRef.current) {
        const focusable = lockModalRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (
          !lockModalRef.current.contains(document.activeElement) ||
          document.activeElement === lockModalRef.current
        ) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
          return;
        }
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = prevOverflow;
      if (!prevFocused || document.contains(prevFocused)) {
        prevFocused?.focus();
      }
    };
  }, [confirmLockModal]);

  useEffect(() => {
    if (!data?.settings) return;
    setMaintenanceEnabled(Boolean(data.settings.maintenance_enabled));
    setLockdownEnabled(Boolean(data.settings.lockdown_enabled));
    setBypassRole(data.settings.bypass_role || "admin");
    setBackupFrequency(data.settings.backup_frequency || "weekly");
    setMaintenanceMessage(data.settings.maintenance_message || DEFAULT_MAINTENANCE_MSG);
  }, [data?.settings]);

  const persistSettings = async (
    overrides?: Partial<{
      maintenance_enabled: boolean;
      lockdown_enabled: boolean;
      bypass_role: string;
      backup_frequency: string;
      maintenance_message: string;
    }>,
    successMsg = "System settings saved."
  ) => {
    setSaving(true);
    setFeedback(null);
    try {
      await apiMutate("/api/admin/data", {
        method: "PUT",
        body: {
          resource: "system_settings",
          action: "update",
          payload: {
            maintenance_enabled: overrides?.maintenance_enabled ?? maintenanceEnabled,
            lockdown_enabled: overrides?.lockdown_enabled ?? lockdownEnabled,
            bypass_role: overrides?.bypass_role ?? bypassRole,
            backup_frequency: overrides?.backup_frequency ?? backupFrequency,
            maintenance_message: overrides?.maintenance_message ?? maintenanceMessage,
          },
        },
      });
      await mutate();
      setFeedback({ ok: true, msg: successMsg });
      return true;
    } catch (err) {
      setFeedback({
        ok: false,
        msg: err instanceof Error ? err.message : "Failed to save system settings.",
      });
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleResetMaintenance = () => {
    setMaintenanceEnabled(false);
    setBypassRole("admin");
    setMaintenanceMessage(DEFAULT_MAINTENANCE_MSG);
    setFeedback({
      ok: true,
      msg: "Maintenance fields reset to defaults. Click Save Changes to apply.",
    });
  };

  const openLockConfirm = (nextState: boolean) => {
    setPendingLockState(nextState);
    setConfirmLockModal(true);
  };

  const executeLockdown = async () => {
    if (pendingLockState === null) return;
    const next = pendingLockState;
    setConfirmLockModal(false);
    setPendingLockState(null);
    setLockdownEnabled(next);
    const ok = await persistSettings(
      { lockdown_enabled: next },
      next ? "Emergency Lockdown activated." : "Emergency Lockdown disabled."
    );
    if (!ok) {
      setLockdownEnabled(!next);
    }
  };

  const handleRunBackup = async () => {
    if (!bkpDatabase) {
      setFeedback({ ok: false, msg: "Select Database scope before running a backup." });
      return;
    }
    setBackingUp(true);
    setFeedback(null);
    try {
      await apiMutate("/api/admin/data", {
        method: "POST",
        body: {
          resource: "system_settings",
          action: "run_backup",
          payload: { scope: "Database" },
        },
      });
      await mutate();
      setFeedback({ ok: true, msg: "Manual backup snapshot logged successfully." });
    } catch (err) {
      setFeedback({
        ok: false,
        msg: err instanceof Error ? err.message : "Failed to run backup.",
      });
    } finally {
      setBackingUp(false);
    }
  };

  const handleExportSecurityBackup = async (format: "json" | "csv") => {
    if (!secBkpAlerts && !secBkpBlockedIps) {
      setFeedback({
        ok: false,
        msg: "Select at least Security Alerts or Blocked IPs before exporting.",
      });
      return;
    }
    setExportingSecurityBackup(true);
    setFeedback(null);
    try {
      const [alertsPayload, blockedPayload] = await Promise.all([
        secBkpAlerts
          ? fetch("/api/admin/security-alerts?page=1&limit=100", {
              credentials: "include",
              headers: { Accept: "application/json" },
            }).then(async (r) => {
              if (!r.ok) throw new Error(`Failed to fetch security alerts (${r.status}).`);
              return r.json() as Promise<{ rows?: Record<string, unknown>[]; total?: number }>;
            })
          : Promise.resolve({ rows: [] as Record<string, unknown>[], total: 0 }),
        secBkpBlockedIps
          ? fetch("/api/admin/security-alerts/blocked-ips", {
              credentials: "include",
              headers: { Accept: "application/json" },
            }).then(async (r) => {
              if (!r.ok) throw new Error(`Failed to fetch blocked IPs (${r.status}).`);
              return r.json() as Promise<{ rows?: Record<string, unknown>[] }>;
            })
          : Promise.resolve({ rows: [] as Record<string, unknown>[] }),
      ]);

      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
      let content = "";
      let mime = "application/json;charset=utf-8";
      let ext = "json";

      if (format === "json") {
        content = JSON.stringify(
          {
            exported_at: new Date().toISOString(),
            timezone: "Asia/Manila",
            security_alerts_total: alertsPayload.total ?? alertsPayload.rows?.length ?? 0,
            security_alerts: alertsPayload.rows ?? [],
            blocked_ips: blockedPayload.rows ?? [],
          },
          null,
          2
        );
      } else {
        mime = "text/csv;charset=utf-8";
        ext = "csv";
        const escapeCsv = (val: unknown) => {
          const str = val === null || val === undefined ? "" : String(val);
          return `"${str.replaceAll('"', '""')}"`;
        };
        const lines: string[] = [];
        if (secBkpAlerts) {
          lines.push(
            [
              "record_type",
              "id_or_ip",
              "severity",
              "alert_type",
              "source_ip",
              "endpoint",
              "method",
              "occurrence_count",
              "status",
              "notified",
              "details_or_reason",
              "created_at",
              "last_seen_or_expires_at",
            ].join(",")
          );
          for (const row of alertsPayload.rows ?? []) {
            lines.push(
              [
                "security_alert",
                row.id,
                row.severity,
                row.alert_type,
                row.source_ip,
                row.endpoint,
                row.method,
                row.occurrence_count,
                row.status,
                row.notified,
                row.details,
                row.created_at,
                row.last_seen_at,
              ]
                .map(escapeCsv)
                .join(",")
            );
          }
        }
        if (secBkpBlockedIps) {
          if (!secBkpAlerts) {
            lines.push(
              ["record_type", "ip", "reason", "blocked_by", "created_at", "expires_at"].join(",")
            );
          }
          for (const row of blockedPayload.rows ?? []) {
            lines.push(
              [
                "blocked_ip",
                row.ip,
                "",
                "",
                row.ip,
                "",
                "",
                "",
                "blocked",
                "",
                row.reason,
                row.created_at,
                row.expires_at ?? "permanent",
              ]
                .map(escapeCsv)
                .join(",")
            );
          }
        }
        content = lines.join("\n");
      }

      const blob = new Blob([content], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `icpl-security-alerts-backup-${stamp}.${ext}`;
      a.click();
      URL.revokeObjectURL(url);
      await mutateSecurityStats();
      setFeedback({
        ok: true,
        msg: `Security alert log backup downloaded (${ext.toUpperCase()}).`,
      });
    } catch (err) {
      setFeedback({
        ok: false,
        msg: err instanceof Error ? err.message : "Failed to export security alert backup.",
      });
    } finally {
      setExportingSecurityBackup(false);
    }
  };

  const logs = data?.backupLogs ?? [];
  const activeScheduleLabel =
    SCHEDULE_OPTIONS.find((o) => o.value === backupFrequency)?.label || "Weekly";

  return (
    <StaffShell title="System Settings">
      <div className="adm-page">
        {/* Emergency Lockdown Active Banner */}
        {lockdownEnabled && (
          <div className="adm-alert adm-alert--danger items-center" role="status">
            <div className="flex items-center gap-3">
              <ShieldAlert className="h-5 w-5 shrink-0" aria-hidden="true" />
              <div>
                <div className="text-xs font-bold">Emergency Lockdown is ACTIVE</div>
                <div className="mt-0.5 text-[0.78rem] text-[var(--adm-text)]">
                  All non-admin sessions are terminated. Login for non-admins is blocked.
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Civic Page Header */}
        <header className="adm-page-header !mb-0">
          <div className="adm-page-header__row">
            <div className="adm-page-header__identity">
              <div className="adm-page-header__icon">
                <Settings className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <div className="adm-page-header__eyebrow">Admin Panel</div>
                <h1 className="adm-page-header__title">System Settings</h1>
                <p className="adm-page-header__subtitle">
                  Manage maintenance mode, access restrictions, emergency lockdown, and backup logs.
                </p>
              </div>
            </div>

            <div className="adm-page-header__actions">
              <Link href="/admin/error-logs" className="adm-btn adm-btn--secondary adm-btn--sm">
                <AlertCircle
                  className="h-3.5 w-3.5"
                  style={{ color: "var(--adm-warn)" }}
                  aria-hidden="true"
                />
                Error Logs ({data?.errorCount ?? 0})
              </Link>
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

        {feedback && (
          <div
            role="status"
            className={`adm-alert items-center ${
              feedback.ok ? "adm-alert--success" : "adm-alert--danger"
            }`}
          >
            <div className="flex items-center gap-2.5">
              {feedback.ok ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <span>{feedback.msg}</span>
            </div>
          </div>
        )}

        {/* 3-Tab Switcher (legacy order: Maintenance | Emergency | Backup) */}
        <div
          role="tablist"
          aria-label="System settings tabs"
          onKeyDown={(e) => {
            const idx = SETTINGS_TABS.findIndex((t) => t.id === activeTab);
            if (idx === -1) return;
            let nextIdx: number | null = null;
            if (e.key === "ArrowRight") nextIdx = (idx + 1) % SETTINGS_TABS.length;
            else if (e.key === "ArrowLeft")
              nextIdx = (idx - 1 + SETTINGS_TABS.length) % SETTINGS_TABS.length;
            else if (e.key === "Home") nextIdx = 0;
            else if (e.key === "End") nextIdx = SETTINGS_TABS.length - 1;
            if (nextIdx !== null) {
              e.preventDefault();
              const nextTab = SETTINGS_TABS[nextIdx].id;
              setActiveTab(nextTab);
              document.getElementById(`ss-tab-${nextTab}`)?.focus();
            }
          }}
          className="adm-tabs w-full flex-wrap"
        >
          <button
            id="ss-tab-maintenance"
            type="button"
            role="tab"
            aria-selected={activeTab === "maintenance"}
            aria-controls="ss-panel-maintenance"
            tabIndex={activeTab === "maintenance" ? 0 : -1}
            onClick={() => setActiveTab("maintenance")}
            className={`adm-tab flex-1 justify-center min-h-[44px] min-w-[120px] ${
              activeTab === "maintenance" ? "is-active" : ""
            }`}
          >
            <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Maintenance</span>
            {maintenanceEnabled && (
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: "var(--adm-warn)" }}
                aria-hidden="true"
              />
            )}
          </button>

          <button
            id="ss-tab-lockdown"
            type="button"
            role="tab"
            aria-selected={activeTab === "lockdown"}
            aria-controls="ss-panel-lockdown"
            tabIndex={activeTab === "lockdown" ? 0 : -1}
            onClick={() => setActiveTab("lockdown")}
            className={`adm-tab flex-1 justify-center min-h-[44px] min-w-[120px] ${
              activeTab === "lockdown" ? "is-active" : ""
            }`}
          >
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Emergency</span>
            {lockdownEnabled && (
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: "var(--adm-danger)" }}
                aria-hidden="true"
              />
            )}
          </button>

          <button
            id="ss-tab-backup"
            type="button"
            role="tab"
            aria-selected={activeTab === "backup"}
            aria-controls="ss-panel-backup"
            tabIndex={activeTab === "backup" ? 0 : -1}
            onClick={() => setActiveTab("backup")}
            className={`adm-tab flex-1 justify-center min-h-[44px] min-w-[140px] ${
              activeTab === "backup" ? "is-active" : ""
            }`}
          >
            <Archive className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Backup &amp; Retention</span>
          </button>

          <button
            id="ss-tab-security-backup"
            type="button"
            role="tab"
            aria-selected={activeTab === "security-backup"}
            aria-controls="ss-panel-security-backup"
            tabIndex={activeTab === "security-backup" ? 0 : -1}
            onClick={() => setActiveTab("security-backup")}
            className={`adm-tab flex-1 justify-center min-h-[44px] min-w-[160px] ${
              activeTab === "security-backup" ? "is-active" : ""
            }`}
          >
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Security Alert Backup</span>
          </button>
        </div>

        {/* TAB 1: MAINTENANCE */}
        {activeTab === "maintenance" && (
          <div
            id="ss-panel-maintenance"
            role="tabpanel"
            aria-labelledby="ss-tab-maintenance"
            className="adm-card adm-card--flush overflow-hidden"
          >
            <div
              className="flex flex-wrap items-center justify-between gap-3 px-6 py-4"
              style={{
                borderBottom: "1px solid var(--adm-border)",
                backgroundColor: "var(--adm-surface-subtle)",
              }}
            >
              <div className="flex items-center gap-3">
                <div
                  className="flex h-10 w-10 items-center justify-center rounded-[10px]"
                  style={{
                    backgroundColor: "var(--adm-accent-tint)",
                    color: "var(--adm-accent)",
                  }}
                >
                  <Wrench className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="adm-card-title">Maintenance Mode</h2>
                  <p className="adm-card-subtitle">
                    Temporarily restrict access while the system is being updated.
                  </p>
                </div>
              </div>
              <span
                className={`adm-badge uppercase tracking-wider ${
                  maintenanceEnabled ? "adm-badge--warn" : "adm-badge--neutral"
                }`}
              >
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{
                    backgroundColor: maintenanceEnabled ? "var(--adm-warn)" : "currentColor",
                  }}
                />
                {maintenanceEnabled ? "Active" : "Inactive"}
              </span>
            </div>

            <div className="space-y-5 p-6">
              {/* Master Toggle */}
              <label className="flex cursor-pointer items-center justify-between gap-4">
                <div>
                  <div className="text-xs font-semibold text-[var(--adm-text)]">
                    Enable Maintenance Mode
                  </div>
                  <div className="mt-0.5 text-[0.78rem] text-[var(--adm-text-muted)]">
                    When active, non-authorized users will see a maintenance page and cannot access
                    the system.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={maintenanceEnabled}
                  onChange={(e) => setMaintenanceEnabled(e.target.checked)}
                  className="h-4 w-4 cursor-pointer accent-[var(--warn)]"
                />
              </label>

              <div className="adm-divider" />

              {/* Message + Preview */}
              <div>
                <label
                  htmlFor="ss-maint-msg"
                  className="mb-2 block font-mono text-[0.7rem] font-bold uppercase tracking-wider text-[var(--adm-accent)]"
                >
                  Maintenance Page Message
                </label>
                <textarea
                  id="ss-maint-msg"
                  rows={3}
                  maxLength={300}
                  value={maintenanceMessage}
                  onChange={(e) => setMaintenanceMessage(e.target.value)}
                  placeholder="e.g. The library system is currently under maintenance."
                  className="adm-textarea text-xs"
                />
                <div className="mt-1 text-right font-mono text-[0.7rem] text-[var(--adm-text-muted)] adm-tabular">
                  {maintenanceMessage.length} / 300
                </div>

                <div className="mt-4">
                  <div className="mb-2 font-mono text-[0.7rem] font-bold uppercase tracking-wider text-[var(--adm-accent)]">
                    Preview
                  </div>
                  <div
                    className="rounded-[12px] p-4"
                    style={{
                      backgroundColor: "var(--adm-surface-subtle)",
                      border: "1px solid var(--adm-border)",
                    }}
                  >
                    <div className="mb-2.5 flex items-center gap-3">
                      <div
                        className="flex h-9 w-9 items-center justify-center rounded-[10px]"
                        style={{
                          backgroundColor: "var(--adm-warn-tint)",
                          color: "var(--adm-warn)",
                        }}
                      >
                        <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                      </div>
                      <div>
                        <div className="text-xs font-bold text-[var(--adm-text)]">
                          System Under Maintenance
                        </div>
                        <div className="text-[0.74rem] text-[var(--adm-text-muted)]">
                          Shown to non-authorized users
                        </div>
                      </div>
                    </div>
                    <div
                      className="pt-2.5 text-xs leading-relaxed text-[var(--adm-text-secondary)]"
                      style={{ borderTop: "1px solid var(--adm-border)" }}
                    >
                      {maintenanceMessage || "(no message set)"}
                    </div>
                  </div>
                </div>
              </div>

              <div className="adm-divider" />

              {/* Access & Bypass Permissions */}
              <div>
                <div className="mb-1 font-mono text-[0.7rem] font-bold uppercase tracking-wider text-[var(--adm-accent)]">
                  Access &amp; Bypass Permissions
                </div>
                <p className="mb-3 text-xs text-[var(--adm-text-muted)]">
                  Choose which roles can bypass maintenance mode and still access the system.
                </p>

                <div
                  className="space-y-2.5 rounded-[12px] p-4"
                  style={{
                    backgroundColor: "var(--adm-surface-subtle)",
                    border: "1px solid var(--adm-border)",
                  }}
                >
                  <label
                    className="flex cursor-pointer items-center gap-3 rounded-[10px] p-3.5 transition"
                    style={{
                      backgroundColor:
                        bypassRole === "admin" ? "var(--adm-accent-tint)" : "var(--adm-surface)",
                      border:
                        bypassRole === "admin"
                          ? "1px solid var(--adm-accent)"
                          : "1px solid var(--adm-border)",
                    }}
                  >
                    <input
                      type="radio"
                      name="bypass_role"
                      value="admin"
                      checked={bypassRole === "admin"}
                      onChange={() => setBypassRole("admin")}
                      className="accent-[var(--accent)]"
                    />
                    <div>
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--adm-text)]">
                        <ShieldCheck
                          className="h-3.5 w-3.5"
                          style={{ color: "var(--adm-warn)" }}
                          aria-hidden="true"
                        />{" "}
                        Admin Only
                      </div>
                      <div className="mt-0.5 text-[0.75rem] text-[var(--adm-text-muted)]">
                        Only administrators can access the system during maintenance.
                      </div>
                    </div>
                  </label>

                  <label
                    className="flex cursor-pointer items-center gap-3 rounded-[10px] p-3.5 transition"
                    style={{
                      backgroundColor:
                        bypassRole === "admin_librarian"
                          ? "var(--adm-accent-tint)"
                          : "var(--adm-surface)",
                      border:
                        bypassRole === "admin_librarian"
                          ? "1px solid var(--adm-accent)"
                          : "1px solid var(--adm-border)",
                    }}
                  >
                    <input
                      type="radio"
                      name="bypass_role"
                      value="admin_librarian"
                      checked={bypassRole === "admin_librarian"}
                      onChange={() => setBypassRole("admin_librarian")}
                      className="accent-[var(--accent)]"
                    />
                    <div>
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--adm-text)]">
                        <Users
                          className="h-3.5 w-3.5"
                          style={{ color: "var(--adm-success)" }}
                          aria-hidden="true"
                        />{" "}
                        Admin + Librarian
                      </div>
                      <div className="mt-0.5 text-[0.75rem] text-[var(--adm-text-muted)]">
                        Administrators and librarians can both access during maintenance.
                      </div>
                    </div>
                  </label>
                </div>
              </div>

              {/* Role Access Summary */}
              <div>
                <div className="mb-2.5 font-mono text-[0.7rem] font-bold uppercase tracking-wider text-[var(--adm-accent)]">
                  Role Access Summary
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div
                    className="rounded-[12px] p-3.5"
                    style={{
                      backgroundColor: "var(--adm-surface-subtle)",
                      border: "1px solid var(--adm-border)",
                    }}
                  >
                    <div
                      className="mb-2 font-mono text-[0.68rem] font-bold uppercase"
                      style={{ color: "var(--adm-warn)" }}
                    >
                      Admin
                    </div>
                    <span className="adm-badge adm-badge--success uppercase">Always Access</span>
                  </div>
                  <div
                    className="rounded-[12px] p-3.5"
                    style={{
                      backgroundColor: "var(--adm-surface-subtle)",
                      border: "1px solid var(--adm-border)",
                    }}
                  >
                    <div className="mb-2 font-mono text-[0.68rem] font-bold uppercase text-[var(--adm-accent)]">
                      Librarian
                    </div>
                    <span
                      className={`adm-badge uppercase ${
                        bypassRole === "admin_librarian"
                          ? "adm-badge--success"
                          : "adm-badge--neutral"
                      }`}
                    >
                      {bypassRole === "admin_librarian" ? "Bypass Allowed" : "Depends on bypass"}
                    </span>
                  </div>
                  <div
                    className="rounded-[12px] p-3.5"
                    style={{
                      backgroundColor: "var(--adm-surface-subtle)",
                      border: "1px solid var(--adm-border)",
                    }}
                  >
                    <div className="mb-2 font-mono text-[0.68rem] font-bold uppercase text-[var(--adm-accent)]">
                      Member
                    </div>
                    <span className="adm-badge adm-badge--danger uppercase">Blocked</span>
                  </div>
                </div>
              </div>

              <div className="adm-divider" />

              <div className="adm-alert adm-alert--info items-start">
                <div className="flex items-start gap-2.5 text-xs leading-relaxed">
                  <Info
                    className="mt-0.5 h-4 w-4 shrink-0 text-[var(--adm-accent)]"
                    aria-hidden="true"
                  />
                  <span>
                    Admins always retain full dashboard access during maintenance. Emergency lockdown
                    overrides all settings and blocks every non-admin user.
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <Button
                  type="button"
                  variant="accent"
                  size="sm"
                  disabled={saving}
                  onClick={() => persistSettings(undefined, "Maintenance settings saved.")}
                >
                  {saving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Save className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  Save Changes
                </Button>
                <button
                  type="button"
                  className="adm-btn adm-btn--secondary adm-btn--sm"
                  disabled={saving}
                  onClick={handleResetMaintenance}
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Reset to Default
                </button>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: EMERGENCY */}
        {activeTab === "lockdown" && (
          <div
            id="ss-panel-lockdown"
            role="tabpanel"
            aria-labelledby="ss-tab-lockdown"
            className="space-y-5"
          >
            <div
              className="adm-card adm-card--flush overflow-hidden"
              style={{ borderColor: "rgba(var(--danger-rgb), 0.3)" }}
            >
              <div
                className="flex flex-wrap items-center justify-between gap-3 px-6 py-4"
                style={{
                  borderBottom: "1px solid rgba(var(--danger-rgb), 0.22)",
                  backgroundColor: "var(--adm-danger-tint)",
                }}
              >
                <div className="flex items-center gap-3">
                  <div
                    className="flex h-10 w-10 items-center justify-center rounded-[10px]"
                    style={{
                      backgroundColor: "rgba(var(--danger-rgb), 0.16)",
                      color: "var(--adm-danger)",
                    }}
                  >
                    <ShieldAlert className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="adm-card-title">Emergency Lockdown Mode</h2>
                    <p className="adm-card-subtitle">
                      Immediately terminate all non-admin sessions and block login access.
                    </p>
                  </div>
                </div>
                <span
                  className={`adm-badge uppercase tracking-wider ${
                    lockdownEnabled ? "adm-badge--danger" : "adm-badge--neutral"
                  }`}
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{
                      backgroundColor: lockdownEnabled ? "var(--adm-danger)" : "currentColor",
                    }}
                  />
                  {lockdownEnabled ? "Active" : "Inactive"}
                </span>
              </div>

              <div className="space-y-5 p-6">
                <div className="adm-alert adm-alert--danger items-start">
                  <div className="flex items-start gap-2.5 text-xs leading-relaxed text-[var(--adm-text)]">
                    <AlertTriangle
                      className="mt-0.5 h-4 w-4 shrink-0"
                      style={{ color: "var(--adm-danger)" }}
                      aria-hidden="true"
                    />
                    <div>
                      <strong>Critical Action:</strong> Enabling lockdown will immediately log out
                      ALL active non-admin sessions and prevent any non-admin user from logging in.
                      This overrides maintenance mode and access restriction settings.
                    </div>
                  </div>
                </div>

                <label className="flex cursor-pointer items-center justify-between gap-4">
                  <div>
                    <div className="text-xs font-semibold text-[var(--adm-text)]">
                      Activate Emergency Lockdown
                    </div>
                    <div className="mt-0.5 text-[0.78rem] text-[var(--adm-text-muted)]">
                      When enabled, all librarians and members are immediately logged out and cannot
                      log back in until this is disabled.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={lockdownEnabled}
                    onChange={(e) => openLockConfirm(e.target.checked)}
                    className="h-4 w-4 cursor-pointer accent-[var(--danger)]"
                  />
                </label>

                <div className="adm-divider" />

                <div>
                  <div className="mb-2.5 font-mono text-[0.7rem] font-bold uppercase tracking-wider text-[var(--adm-accent)]">
                    Lockdown Effects
                  </div>
                  <div className="space-y-2 text-xs">
                    <div className="adm-alert adm-alert--danger text-[var(--adm-text)]">
                      <span>
                        All non-admin active sessions are <strong>immediately terminated</strong>
                      </span>
                    </div>
                    <div className="adm-alert adm-alert--danger text-[var(--adm-text)]">
                      <span>
                        Login page shows:{" "}
                        <em>&ldquo;System is temporarily locked for security reasons&rdquo;</em>
                      </span>
                    </div>
                    <div className="adm-alert adm-alert--danger text-[var(--adm-text)]">
                      <span>
                        Overrides maintenance mode — maintenance settings are ignored while lockdown
                        is active
                      </span>
                    </div>
                    <div className="adm-alert adm-alert--success text-[var(--adm-text)]">
                      <span>Admin accounts retain full access to all system functions</span>
                    </div>
                  </div>
                </div>

                <div className="adm-alert adm-alert--warn items-start">
                  <div className="flex items-start gap-2.5 text-xs leading-relaxed text-[var(--adm-text)]">
                    <AlertCircle
                      className="mt-0.5 h-4 w-4 shrink-0"
                      style={{ color: "var(--adm-warn)" }}
                      aria-hidden="true"
                    />
                    <span>
                      Use this feature only in genuine security emergencies. Disable it as soon as
                      the situation is resolved to restore normal access.
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    className="adm-btn adm-btn--danger adm-btn--sm"
                    disabled={saving}
                    onClick={() => openLockConfirm(!lockdownEnabled)}
                  >
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    {lockdownEnabled ? "Disable Lockdown" : "Activate Lockdown"}
                  </button>
                  <button
                    type="button"
                    className="adm-btn adm-btn--secondary adm-btn--sm"
                    onClick={() => setActiveTab("backup")}
                  >
                    <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                    View Backup Log
                  </button>
                </div>
              </div>
            </div>

            {/* Recent Lockdown Events */}
            <div className="adm-card adm-card--flush overflow-hidden">
              <div
                className="flex items-center gap-3 px-6 py-4"
                style={{
                  borderBottom: "1px solid var(--adm-border)",
                  backgroundColor: "var(--adm-surface-subtle)",
                }}
              >
                <div
                  className="flex h-10 w-10 items-center justify-center rounded-[10px]"
                  style={{
                    backgroundColor: "var(--adm-warn-tint)",
                    color: "var(--adm-warn)",
                  }}
                >
                  <Clock className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="adm-card-title">Recent Lockdown Events</h2>
                  <p className="adm-card-subtitle">
                    History of emergency lockdown activations and deactivations.
                  </p>
                </div>
              </div>
              <div className="px-6 py-8 text-center text-xs text-[var(--adm-text-muted)]">
                No lockdown events recorded (lockdown history logging not available yet).
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: BACKUP & RETENTION */}
        {activeTab === "backup" && (
          <div
            id="ss-panel-backup"
            role="tabpanel"
            aria-labelledby="ss-tab-backup"
            className="space-y-5"
          >
            {/* System Backup Card */}
            <div className="adm-card adm-card--flush overflow-hidden">
              <div
                className="flex flex-wrap items-center justify-between gap-3 px-6 py-4"
                style={{
                  borderBottom: "1px solid var(--adm-border)",
                  backgroundColor: "var(--adm-surface-subtle)",
                }}
              >
                <div className="flex items-center gap-3">
                  <div
                    className="flex h-10 w-10 items-center justify-center rounded-[10px]"
                    style={{
                      backgroundColor: "var(--adm-accent-tint)",
                      color: "var(--adm-accent)",
                    }}
                  >
                    <Archive className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="adm-card-title">System Backup</h2>
                    <p className="adm-card-subtitle">
                      Create a manual backup of the database and system files.
                    </p>
                  </div>
                </div>
                <span className="adm-badge adm-badge--neutral uppercase tracking-wider">
                  {backingUp ? "Running" : "Idle"}
                </span>
              </div>

              <div className="space-y-4 p-6">
                <div className="font-mono text-[0.7rem] font-bold uppercase tracking-wider text-[var(--adm-accent)]">
                  Backup Scope
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label
                    className="flex cursor-pointer items-center gap-3 rounded-[10px] p-3.5 transition"
                    style={{
                      backgroundColor: "var(--adm-surface-subtle)",
                      border: "1px solid var(--adm-border)",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={bkpDatabase}
                      onChange={(e) => setBkpDatabase(e.target.checked)}
                      className="h-4 w-4 accent-[var(--accent)]"
                    />
                    <div>
                      <div className="text-xs font-semibold text-[var(--adm-text)]">Database</div>
                      <div className="text-[0.74rem] text-[var(--adm-text-muted)]">
                        All tables &amp; records
                      </div>
                    </div>
                  </label>

                  <label
                    className="flex cursor-not-allowed items-center gap-3 rounded-[10px] p-3.5 opacity-65"
                    style={{
                      backgroundColor: "var(--adm-surface-subtle)",
                      border: "1px solid var(--adm-border)",
                    }}
                  >
                    <input
                      type="checkbox"
                      disabled
                      checked={false}
                      className="h-4 w-4 accent-[var(--accent)]"
                    />
                    <div>
                      <div className="flex items-center gap-2 text-xs font-semibold text-[var(--adm-text)]">
                        <span>System Files</span>
                        <span className="adm-badge adm-badge--neutral text-[0.65rem]">
                          Not available yet
                        </span>
                      </div>
                      <div className="text-[0.74rem] text-[var(--adm-text-muted)]">
                        Config &amp; static assets
                      </div>
                    </div>
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <Button
                    type="button"
                    variant="accent"
                    size="sm"
                    disabled={backingUp}
                    onClick={handleRunBackup}
                  >
                    {backingUp ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <CloudUpload className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    Backup Now
                  </Button>
                  <button
                    type="button"
                    className="adm-btn adm-btn--secondary adm-btn--sm"
                    disabled={legalHoldActive || true}
                    aria-disabled="true"
                    title={
                      legalHoldActive
                        ? "Locked while Legal Hold is active (Not available yet)"
                        : "Clear Log History is not available yet"
                    }
                  >
                    {legalHoldActive ? (
                      <Lock
                        className="h-3.5 w-3.5"
                        style={{ color: "var(--adm-warn)" }}
                        aria-hidden="true"
                      />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {legalHoldActive
                      ? "Clear Log History (Locked by Legal Hold · Not available yet)"
                      : "Clear Log History (Not available yet)"}
                  </button>
                </div>
              </div>
            </div>

            {/* Automatic Backup Schedule Card */}
            <div className="adm-card adm-card--flush overflow-hidden">
              <div
                className="flex flex-wrap items-center justify-between gap-3 px-6 py-4"
                style={{
                  borderBottom: "1px solid var(--adm-border)",
                  backgroundColor: "var(--adm-surface-subtle)",
                }}
              >
                <div className="flex items-center gap-3">
                  <div
                    className="flex h-10 w-10 items-center justify-center rounded-[10px]"
                    style={{
                      backgroundColor: "var(--adm-accent-tint)",
                      color: "var(--adm-accent)",
                    }}
                  >
                    <Calendar className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="adm-card-title">Automatic Backup Schedule</h2>
                    <p className="adm-card-subtitle">
                      Set how often the system creates automatic backups.
                    </p>
                  </div>
                </div>
                <span className="adm-badge adm-badge--success uppercase tracking-wider">
                  {activeScheduleLabel}
                </span>
              </div>

              <div className="space-y-5 p-6">
                <div>
                  <div className="mb-2.5 font-mono text-[0.7rem] font-bold uppercase tracking-wider text-[var(--adm-accent)]">
                    Frequency
                  </div>
                  <div className="adm-pill-group">
                    {SCHEDULE_OPTIONS.map((opt) => {
                      const active = backupFrequency === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setBackupFrequency(opt.value)}
                          className={`adm-pill rounded-[10px] ${active ? "is-active" : ""}`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-4 opacity-65">
                  <div>
                    <div className="flex items-center gap-2 text-xs font-semibold text-[var(--adm-text)]">
                      <span>Notify admin after each backup</span>
                      <span className="adm-badge adm-badge--neutral text-[0.65rem]">
                        Not available yet
                      </span>
                    </div>
                    <div className="mt-0.5 text-[0.75rem] text-[var(--adm-text-muted)]">
                      Send a system notification when an automatic backup completes.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    disabled
                    checked={false}
                    aria-label="Notify admin after each backup (not available yet)"
                    className="h-4 w-4 cursor-not-allowed"
                  />
                </div>

                <div className="adm-divider" />

                <div className="adm-alert adm-alert--info items-start">
                  <div className="flex items-start gap-2.5 text-xs leading-relaxed">
                    <Info
                      className="mt-0.5 h-4 w-4 shrink-0 text-[var(--adm-accent)]"
                      aria-hidden="true"
                    />
                    <span>
                      Automatic backups run in the background and do not interrupt system usage.
                      Backup files are stored in{" "}
                      <code className="font-mono text-[var(--adm-accent)]">/backups/</code> on the
                      server.
                    </span>
                  </div>
                </div>

                <div>
                  <Button
                    type="button"
                    variant="accent"
                    size="sm"
                    disabled={saving}
                    onClick={() => persistSettings(undefined, "Backup schedule saved.")}
                  >
                    {saving ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Save className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    Save Schedule
                  </Button>
                </div>
              </div>
            </div>

            {/* Data Retention & Legal Hold Card (Test 93) */}
            <section
              aria-labelledby="retention-legal-hold-title"
              className="adm-card adm-card--flush overflow-hidden"
            >
              <div
                className="flex flex-wrap items-center justify-between gap-3 px-6 py-4"
                style={{
                  borderBottom: "1px solid var(--adm-border)",
                  backgroundColor: "var(--adm-surface-subtle)",
                }}
              >
                <div className="flex items-center gap-3">
                  <div
                    className="flex h-10 w-10 items-center justify-center rounded-[10px]"
                    style={{
                      backgroundColor: legalHoldActive
                        ? "var(--adm-warn-tint)"
                        : "var(--adm-success-tint)",
                      color: legalHoldActive ? "var(--adm-warn)" : "var(--adm-success)",
                    }}
                  >
                    <Scale className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 id="retention-legal-hold-title" className="adm-card-title">
                      Data Retention &amp; Legal Hold
                    </h2>
                    <p className="adm-card-subtitle">
                      Active retention windows and Legal Hold lock for destructive purge operations.
                    </p>
                  </div>
                </div>
                <span
                  role="status"
                  className={`adm-badge uppercase tracking-wider ${
                    legalHoldActive ? "adm-badge--warn" : "adm-badge--success"
                  }`}
                >
                  {legalHoldActive ? (
                    <Lock className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <Unlock className="h-3 w-3" aria-hidden="true" />
                  )}
                  {legalHoldActive ? "Legal Hold Active — Purge Locked" : "No Active Legal Hold"}
                </span>
              </div>

              <div className="space-y-5 p-6">
                {legalHoldActive && (
                  <div role="status" className="adm-alert adm-alert--warn items-start">
                    <div className="flex items-start gap-2.5 text-xs leading-relaxed text-[var(--adm-text)]">
                      <ShieldAlert
                        className="mt-0.5 h-4 w-4 shrink-0"
                        style={{ color: "var(--adm-warn)" }}
                        aria-hidden="true"
                      />
                      <div>
                        <strong>Legal Hold Active:</strong> Destructive purge actions (Purge Expired
                        Records and Clear Log History) are locked and disabled to preserve records
                        for compliance and audit review.
                      </div>
                    </div>
                  </div>
                )}

                <label
                  htmlFor="ss-legal-hold-toggle"
                  className="flex cursor-pointer items-center justify-between gap-4 rounded-[10px] px-4 py-3"
                  style={{
                    backgroundColor: "var(--adm-surface-subtle)",
                    border: "1px solid var(--adm-border)",
                  }}
                >
                  <div>
                    <div className="text-xs font-semibold text-[var(--adm-text)]">
                      Enforce Legal Hold Protection
                    </div>
                    <div className="mt-0.5 text-[0.75rem] text-[var(--adm-text-muted)]">
                      When enabled, all automated and manual data purge actions are locked. (Preview
                      control — backend retention persistence not available yet.)
                    </div>
                  </div>
                  <input
                    id="ss-legal-hold-toggle"
                    type="checkbox"
                    checked={legalHoldActive}
                    onChange={(e) => setLegalHoldActive(e.target.checked)}
                    aria-label="Enforce Legal Hold Protection"
                    className="h-4 w-4 shrink-0 cursor-pointer accent-[var(--warn)]"
                  />
                </label>

                <div>
                  <div className="mb-2.5 font-mono text-[0.7rem] font-bold uppercase tracking-wider text-[var(--adm-accent)]">
                    Active Retention Windows
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {RETENTION_WINDOWS.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-start justify-between gap-3 rounded-[10px] p-3.5"
                        style={{
                          backgroundColor: "var(--adm-surface-subtle)",
                          border: "1px solid var(--adm-border)",
                        }}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[var(--adm-text)]">
                            {item.category}
                          </div>
                          <div className="mt-0.5 text-[0.74rem] text-[var(--adm-text-muted)]">
                            {item.basis}
                          </div>
                        </div>
                        <div className="shrink-0 text-right">
                          <span className="adm-badge adm-badge--accent font-mono adm-tabular">
                            {item.windowLabel}
                          </span>
                          <div className="mt-1 text-[0.68rem] font-semibold text-[var(--adm-text-muted)]">
                            {legalHoldActive ? "Held (Purge Locked)" : "Retention Active"}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div
                  className="flex flex-wrap items-center justify-between gap-3 pt-4"
                  style={{ borderTop: "1px solid var(--adm-border)" }}
                >
                  <div className="flex items-center gap-2 text-xs text-[var(--adm-text-muted)]">
                    <Info className="h-4 w-4 shrink-0 text-[var(--adm-accent)]" aria-hidden="true" />
                    <span>
                      Purge execution requires backend retention APIs (not available yet).
                    </span>
                  </div>
                  <button
                    type="button"
                    className="adm-btn adm-btn--danger adm-btn--sm"
                    disabled={legalHoldActive || true}
                    aria-disabled="true"
                    title={
                      legalHoldActive
                        ? "Purge Expired Records is locked while Legal Hold is active"
                        : "Purge Expired Records is not available yet"
                    }
                  >
                    {legalHoldActive ? (
                      <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {legalHoldActive
                      ? "Purge Expired Records (Locked by Legal Hold · Not available yet)"
                      : "Purge Expired Records (Not available yet)"}
                  </button>
                </div>
              </div>
            </section>

            {/* Backup Log Table */}
            <div className="adm-table-card">
              <div
                className="flex flex-wrap items-center justify-between gap-2 px-6 py-4"
                style={{
                  borderBottom: "1px solid var(--adm-border)",
                  backgroundColor: "var(--adm-surface-subtle)",
                }}
              >
                <div>
                  <h2 className="adm-card-title">Backup Log</h2>
                  <p className="adm-card-subtitle">
                    History of all backup operations — manual and automatic.
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono text-xs text-[var(--adm-text-muted)] adm-tabular">
                    {logs.length} {logs.length === 1 ? "entry" : "entries"}
                  </span>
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

              <div className="adm-table-wrap">
                <table className="adm-table">
                  <thead>
                    <tr>
                      <th>Timestamp</th>
                      <th>File Name</th>
                      <th>Type</th>
                      <th>Scope</th>
                      <th>Size</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {logs.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-[var(--adm-text-muted)]">
                          No backup logs yet. Run your first backup above.
                        </td>
                      </tr>
                    ) : (
                      logs.map((log) => (
                        <tr key={log.id}>
                          <td className="font-mono whitespace-nowrap adm-tabular">
                            {log.created_at
                              ? new Date(log.created_at).toLocaleString("en-US", {
                                  month: "short",
                                  day: "numeric",
                                  year: "numeric",
                                  hour: "numeric",
                                  minute: "2-digit",
                                })
                              : "—"}
                          </td>
                          <td className="font-mono font-semibold text-[var(--adm-text)]">
                            {log.file_name}
                          </td>
                          <td className="capitalize">{log.backup_type}</td>
                          <td>{log.scope}</td>
                          <td className="font-mono adm-tabular">
                            {formatBytes(log.file_size_bytes)}
                          </td>
                          <td>
                            <span
                              className={`adm-badge uppercase ${
                                log.status === "success" ? "adm-badge--success" : "adm-badge--danger"
                              }`}
                            >
                              {log.status}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {activeTab === "security-backup" && (
          <div
            id="ss-panel-security-backup"
            role="tabpanel"
            aria-labelledby="ss-tab-security-backup"
            className="space-y-5"
          >
            {/* Security Alert Log Backup Card */}
            <div className="adm-card adm-card--flush overflow-hidden">
              <div
                className="flex flex-wrap items-center justify-between gap-3 px-6 py-4"
                style={{
                  borderBottom: "1px solid var(--adm-border)",
                  backgroundColor: "var(--adm-surface-subtle)",
                }}
              >
                <div className="flex items-center gap-3">
                  <div
                    className="flex h-10 w-10 items-center justify-center rounded-[10px]"
                    style={{
                      backgroundColor: "var(--adm-accent-tint)",
                      color: "var(--adm-accent)",
                    }}
                  >
                    <ShieldAlert className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="adm-card-title">Security Alert Log Backup</h2>
                    <p className="adm-card-subtitle">
                      Export security alerts and blocked IP logs for City Hall audit archiving.
                    </p>
                  </div>
                </div>
                <span className="adm-badge adm-badge--neutral uppercase tracking-wider">
                  {exportingSecurityBackup ? "Exporting" : "Ready"}
                </span>
              </div>

              <div className="space-y-4 p-6">
                <div className="font-mono text-[0.7rem] font-bold uppercase tracking-wider text-[var(--adm-accent)]">
                  Backup Scope
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label
                    className="flex cursor-pointer items-center gap-3 rounded-[10px] p-3.5 transition"
                    style={{
                      backgroundColor: "var(--adm-surface-subtle)",
                      border: "1px solid var(--adm-border)",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={secBkpAlerts}
                      onChange={(e) => setSecBkpAlerts(e.target.checked)}
                      className="h-4 w-4 accent-[var(--accent)]"
                    />
                    <div>
                      <div className="flex items-center gap-2 text-xs font-semibold text-[var(--adm-text)]">
                        <span>Security Alerts</span>
                        <span className="adm-badge adm-badge--accent font-mono text-[0.65rem]">
                          {securityStatsData?.stats?.total ?? 0} rows
                        </span>
                      </div>
                      <div className="text-[0.74rem] text-[var(--adm-text-muted)]">
                        Brute force, SQLi, XSS, and DDoS incident logs
                      </div>
                    </div>
                  </label>

                  <label
                    className="flex cursor-pointer items-center gap-3 rounded-[10px] p-3.5 transition"
                    style={{
                      backgroundColor: "var(--adm-surface-subtle)",
                      border: "1px solid var(--adm-border)",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={secBkpBlockedIps}
                      onChange={(e) => setSecBkpBlockedIps(e.target.checked)}
                      className="h-4 w-4 accent-[var(--accent)]"
                    />
                    <div>
                      <div className="flex items-center gap-2 text-xs font-semibold text-[var(--adm-text)]">
                        <span>Blocked IPs</span>
                        <span className="adm-badge adm-badge--danger font-mono text-[0.65rem]">
                          {securityStatsData?.stats?.blocked_ips_count ?? 0} active
                        </span>
                      </div>
                      <div className="text-[0.74rem] text-[var(--adm-text-muted)]">
                        Blocked IP addresses, reasons, and expiration timestamps
                      </div>
                    </div>
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <Button
                    type="button"
                    variant="accent"
                    size="sm"
                    disabled={exportingSecurityBackup}
                    onClick={() => void handleExportSecurityBackup("json")}
                  >
                    {exportingSecurityBackup ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    Export JSON Backup
                  </Button>

                  <button
                    type="button"
                    disabled={exportingSecurityBackup}
                    onClick={() => void handleExportSecurityBackup("csv")}
                    className="adm-btn adm-btn--secondary adm-btn--sm"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    Export CSV Backup
                  </button>

                  <button
                    type="button"
                    disabled
                    aria-disabled="true"
                    title="Dedicated Dropbox snapshot upload for security alerts is not available yet"
                    className="adm-btn adm-btn--secondary adm-btn--sm cursor-not-allowed opacity-60"
                  >
                    <CloudUpload className="h-3.5 w-3.5" aria-hidden="true" />
                    Upload Snapshot to Dropbox (Not available yet)
                  </button>
                </div>
              </div>
            </div>

            {/* Retention & Summary Policy Card */}
            <div className="adm-card adm-card--flush overflow-hidden">
              <div
                className="flex flex-wrap items-center justify-between gap-3 px-6 py-4"
                style={{
                  borderBottom: "1px solid var(--adm-border)",
                  backgroundColor: "var(--adm-surface-subtle)",
                }}
              >
                <div className="flex items-center gap-3">
                  <div
                    className="flex h-10 w-10 items-center justify-center rounded-[10px]"
                    style={{
                      backgroundColor: "var(--adm-accent-tint)",
                      color: "var(--adm-accent)",
                    }}
                  >
                    <Clock className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="adm-card-title">Security Alert Retention &amp; Summary</h2>
                    <p className="adm-card-subtitle">
                      Automated 90-day retention schedule and current security log volume.
                    </p>
                  </div>
                </div>
                <Link
                  href="/admin/security-alerts"
                  className="adm-btn adm-btn--secondary adm-btn--sm"
                >
                  <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                  Open Security Alerts
                </Link>
              </div>

              <div className="space-y-4 p-6">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div
                    className="rounded-[10px] p-3.5"
                    style={{
                      backgroundColor: "var(--adm-surface-subtle)",
                      border: "1px solid var(--adm-border)",
                    }}
                  >
                    <div className="text-[0.68rem] font-bold uppercase tracking-wider text-[var(--adm-text-muted)]">
                      Total Alerts
                    </div>
                    <div className="mt-1 font-mono text-lg font-semibold text-[var(--adm-text)]">
                      {securityStatsData?.stats?.total ?? 0}
                    </div>
                  </div>
                  <div
                    className="rounded-[10px] p-3.5"
                    style={{
                      backgroundColor: "var(--adm-surface-subtle)",
                      border: "1px solid var(--adm-border)",
                    }}
                  >
                    <div className="text-[0.68rem] font-bold uppercase tracking-wider text-[var(--adm-text-muted)]">
                      Critical &amp; High
                    </div>
                    <div className="mt-1 font-mono text-lg font-semibold text-[var(--adm-text)]">
                      {(securityStatsData?.stats?.by_severity.critical ?? 0) +
                        (securityStatsData?.stats?.by_severity.high ?? 0)}
                    </div>
                  </div>
                  <div
                    className="rounded-[10px] p-3.5"
                    style={{
                      backgroundColor: "var(--adm-surface-subtle)",
                      border: "1px solid var(--adm-border)",
                    }}
                  >
                    <div className="text-[0.68rem] font-bold uppercase tracking-wider text-[var(--adm-text-muted)]">
                      Unresolved (New)
                    </div>
                    <div className="mt-1 font-mono text-lg font-semibold text-[var(--adm-text)]">
                      {securityStatsData?.stats?.by_status.new ?? 0}
                    </div>
                  </div>
                  <div
                    className="rounded-[10px] p-3.5"
                    style={{
                      backgroundColor: "var(--adm-surface-subtle)",
                      border: "1px solid var(--adm-border)",
                    }}
                  >
                    <div className="text-[0.68rem] font-bold uppercase tracking-wider text-[var(--adm-text-muted)]">
                      Retention Window
                    </div>
                    <div className="mt-1 font-mono text-lg font-semibold text-[var(--adm-text)]">
                      90 Days
                    </div>
                  </div>
                </div>

                <div className="adm-alert adm-alert--accent items-center">
                  <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    Automated retention cleanup runs daily at 03:00 UTC via{" "}
                    <code className="font-mono">/api/cron/security-alerts-retention</code>. Export
                    a JSON or CSV backup above before old alerts age past 90 days.
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Confirmation Modal for Emergency Lockdown */}
        {confirmLockModal && (
          <div
            role="presentation"
            onClick={(e) => {
              if (e.target === e.currentTarget && !saving) {
                setConfirmLockModal(false);
                setPendingLockState(null);
              }
            }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
          >
            <div
              ref={lockModalRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="lockdown-confirm-title"
              aria-describedby="lockdown-confirm-desc"
              tabIndex={-1}
              className="w-full max-w-md rounded-[12px] p-6 shadow-2xl focus:outline-none"
              style={{
                backgroundColor: "var(--modal-bg)",
                border: "1px solid rgba(var(--fg-rgb), 0.18)",
                color: "var(--fg)",
              }}
            >
              <div
                className="mb-4 flex h-11 w-11 items-center justify-center rounded-[10px]"
                style={{
                  backgroundColor: "var(--adm-danger-tint)",
                  color: "var(--adm-danger)",
                }}
              >
                <ShieldAlert className="h-5 w-5" aria-hidden="true" />
              </div>
              <h3 id="lockdown-confirm-title" className="text-base font-bold text-[var(--fg)]">
                {pendingLockState
                  ? "Activate Emergency Lockdown?"
                  : "Disable Emergency Lockdown?"}
              </h3>
              <p
                id="lockdown-confirm-desc"
                className="mt-2 text-xs leading-relaxed text-[var(--tl)]"
              >
                {pendingLockState
                  ? "This will immediately log out all librarians and members. They will not be able to log back in until lockdown is disabled. Admin access is unaffected. Are you sure you want to proceed?"
                  : "Disabling lockdown will restore normal login access for librarians and members. Are you sure you want to proceed?"}
              </p>
              <div className="mt-5 flex justify-end gap-2.5">
                <button
                  type="button"
                  className="adm-btn adm-btn--secondary adm-btn--sm"
                  disabled={saving}
                  onClick={() => {
                    setConfirmLockModal(false);
                    setPendingLockState(null);
                  }}
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" /> Cancel
                </button>
                <button
                  type="button"
                  className="adm-btn adm-btn--danger adm-btn--sm"
                  disabled={saving}
                  onClick={executeLockdown}
                >
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  {pendingLockState ? "Yes, Activate" : "Yes, Disable"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </StaffShell>
  );
}
