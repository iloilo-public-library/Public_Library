"use client";

import Link from "next/link";
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  HelpCircle,
  Lock,
  ShieldAlert,
  WifiOff,
  Wrench,
} from "lucide-react";
import type { DashboardAlertItem } from "./types";

interface AlertsPanelCardProps {
  alerts: DashboardAlertItem[];
  isLoading: boolean;
  partialWarning?: string | null;
  emptyMessage?: string;
}

const ALERT_ICONS: Record<DashboardAlertItem["icon"], typeof Lock> = {
  lock: Lock,
  "wifi-off": WifiOff,
  shield: ShieldAlert,
  "out-of-stock": AlertCircle,
  damaged: Wrench,
  lost: HelpCircle,
};

export function AlertsPanelCard({
  alerts,
  isLoading,
  partialWarning,
  emptyMessage = "All systems look good!",
}: AlertsPanelCardProps) {
  const count = alerts.length;
  const allClear = !isLoading && count === 0;

  return (
    <div className="dash-chart-card">
      <div className="dash-card-header">
        <h2 className="dash-card-title">
          <span
            className="dash-card-icon"
            style={{
              backgroundColor: allClear ? "var(--adm-success-tint)" : "var(--adm-danger-tint)",
              color: allClear ? "var(--adm-success)" : "var(--adm-danger)",
            }}
          >
            <Bell className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          Alerts &amp; Attention
        </h2>

        <span
          className="dash-card-badge dash-tabular"
          style={
            allClear
              ? {
                  backgroundColor: "var(--adm-success-tint)",
                  color: "var(--adm-success)",
                  borderColor: "transparent",
                }
              : {
                  backgroundColor: "var(--adm-danger-tint)",
                  color: "var(--adm-danger)",
                  borderColor: "transparent",
                }
          }
        >
          {count} {count === 1 ? "issue" : "issues"}
        </span>
      </div>

      {isLoading ? (
        <div className="space-y-2.5 py-2">
          {[1, 2, 3].map((k) => (
            <div
              key={k}
              className="h-14 w-full animate-pulse rounded-[10px]"
              style={{ backgroundColor: "var(--dash-track-bg)" }}
            />
          ))}
        </div>
      ) : count === 0 ? (
        <div
          className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center text-[0.8rem]"
          style={{ color: "var(--dash-text-muted)" }}
        >
          <CheckCircle2
            className="h-8 w-8"
            style={{ color: "var(--c-green)" }}
            aria-hidden="true"
          />
          <span>{emptyMessage}</span>
          {partialWarning && (
            <span className="text-[0.72rem]" style={{ color: "var(--c-orange)" }}>
              {partialWarning}
            </span>
          )}
        </div>
      ) : (
        <div className="mt-1 flex flex-col gap-2">
          {alerts.map((alert) => {
            const Icon = ALERT_ICONS[alert.icon];
            const isDanger = alert.severity === "danger";
            const color = isDanger
              ? "var(--adm-danger)"
              : alert.severity === "warn"
              ? "var(--adm-warn)"
              : "var(--adm-accent)";
            const bg = isDanger
              ? "var(--adm-danger-tint)"
              : alert.severity === "warn"
              ? "var(--adm-warn-tint)"
              : "var(--adm-accent-tint)";

            const inner = (
              <>
                <Icon
                  className="mt-0.5 h-4 w-4 shrink-0"
                  style={{ color }}
                  aria-hidden="true"
                />
                <div
                  className="text-[0.8rem] leading-[1.45]"
                  style={{ color: "var(--dash-text-secondary)" }}
                >
                  <strong
                    className="mb-0.5 block font-semibold"
                    style={{ color: "var(--dash-text-primary)" }}
                  >
                    {alert.title}
                  </strong>
                  {alert.body}
                </div>
              </>
            );

            return alert.href ? (
              <Link
                key={alert.id}
                href={alert.href}
                className="dash-alert-item min-h-[44px]"
                style={{ backgroundColor: bg }}
              >
                {inner}
              </Link>
            ) : (
              <div
                key={alert.id}
                className="dash-alert-item"
                style={{ backgroundColor: bg }}
              >
                {inner}
              </div>
            );
          })}
          {partialWarning && (
            <p className="pt-1 text-[0.72rem]" style={{ color: "var(--c-orange)" }}>
              {partialWarning}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
