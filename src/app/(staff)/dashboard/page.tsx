"use client";

import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import useSWR from "swr";
import Link from "next/link";
import {
  Archive,
  AlertCircle,
  BarChart3,
  BookOpen,
  CheckCircle2,
  Circle,
  Clock,
  Gauge,
  Lock,
  RefreshCw,
  Shield,
  UserCog,
  Users,
} from "lucide-react";
import { StaffShell } from "@/components/layout/StaffShell";
import { swrPrivateConfig } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { DashboardStats } from "@/types/library";
import { UsersRoleChartCard } from "@/components/dashboard/UsersRoleChartCard";
import { OnlineStatusChartCard } from "@/components/dashboard/OnlineStatusChartCard";
import { BooksAddedChartCard } from "@/components/dashboard/BooksAddedChartCard";
import { CollectionConditionCard } from "@/components/dashboard/CollectionConditionCard";
import { AlertsPanelCard } from "@/components/dashboard/AlertsPanelCard";
import { BookAvailabilityTableCard } from "@/components/dashboard/BookAvailabilityTableCard";
import {
  useCountUp,
  type DashboardAlertItem,
  type InventoryApiResponse,
} from "@/components/dashboard/types";
import "@/components/dashboard/dashboard.css";

type KpiTone = "accent" | "success" | "warn" | "danger";

interface KpiCardProps {
  label: string;
  sub: string;
  value: number | null | undefined;
  icon: typeof BookOpen;
  tone: KpiTone;
  isLoading: boolean;
  delayMs: number;
}

const KPI_TONE_CLASS: Record<KpiTone, string> = {
  accent: "dash-kpi-card--accent",
  success: "dash-kpi-card--success",
  warn: "dash-kpi-card--warn",
  danger: "dash-kpi-card--danger",
};

const DASHBOARD_THEME_VARS = {
  "--dash-card-bg": "var(--adm-surface)",
  "--dash-card-hover": "var(--adm-surface-hover)",
  "--dash-border": "var(--adm-border)",
  "--dash-border-subtle": "var(--adm-border)",
  "--dash-inner-bg": "var(--adm-surface-subtle)",
  "--dash-track-bg": "rgba(var(--fg-rgb), 0.1)",
  "--dash-text-primary": "var(--adm-text)",
  "--dash-text-secondary": "var(--adm-text-secondary)",
  "--dash-text-muted": "var(--adm-text-muted)",
  "--dash-text-faint": "var(--adm-text-muted)",
  "--dash-grid-line": "var(--adm-border)",
  "--dash-donut-stroke": "var(--bg2)",
  "--dash-tooltip-bg": "var(--tip-bg)",
  "--dash-tooltip-border": "var(--adm-border-strong)",
  "--dash-tooltip-text": "#ffffff",
  "--c-blue": "var(--adm-accent)",
  "--c-green": "var(--adm-success)",
  "--c-teal": "var(--adm-success)",
  "--c-orange": "var(--adm-warn)",
  "--c-gold": "var(--adm-warn)",
  "--c-red": "var(--adm-danger)",
  "--c-purple": "var(--adm-accent)",
} as CSSProperties;

function KpiCard({
  label,
  sub,
  value,
  icon: Icon,
  tone,
  isLoading,
  delayMs,
}: KpiCardProps) {
  const animated = useCountUp(value);

  return (
    <div
      className={cn("dash-kpi-card dash-fade-up", KPI_TONE_CLASS[tone])}
      style={{ animationDelay: `${delayMs}ms` }}
    >
      <div className="dash-kpi-card__top">
        <span className="dash-kpi-card__label">{label}</span>
        <span className="dash-kpi-card__icon">
          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
      </div>
      {isLoading ? (
        <div
          className="h-7 w-14 animate-pulse rounded-md"
          style={{ backgroundColor: "var(--dash-track-bg)" }}
        />
      ) : (
        <div className="dash-kpi-card__value dash-tabular">
          {animated !== null ? animated.toLocaleString() : "—"}
        </div>
      )}
      <div className="dash-kpi-card__sub">{sub}</div>
    </div>
  );
}

export default function AdminDashboardPage() {
  const [lastUpdated, setLastUpdated] = useState<string>("");

  const {
    data: stats,
    error: statsError,
    isLoading: statsLoading,
    isValidating: statsValidating,
    mutate: mutateStats,
  } = useSWR<DashboardStats>("/api/dashboard/stats", swrPrivateConfig);

  const {
    data: invData,
    error: invError,
    isLoading: invLoading,
    isValidating: invValidating,
    mutate: mutateInv,
  } = useSWR<InventoryApiResponse>(
    "/api/admin/data?resource=inventory",
    swrPrivateConfig
  );

  useEffect(() => {
    if (stats || invData) {
      setLastUpdated(
        new Date().toLocaleTimeString("en-PH", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        })
      );
    }
  }, [stats, invData]);

  const handleRefreshAll = useCallback(() => {
    void mutateStats();
    void mutateInv();
  }, [mutateStats, mutateInv]);

  const inventoryRows = invData?.rows ?? [];

  // Aggregate inventory totals from inventory rows (fallback to stats if inventory fails)
  const invTotals = useMemo(() => {
    if (inventoryRows.length > 0) {
      return inventoryRows.reduce(
        (acc, r) => ({
          available: acc.available + (r.available_copies || 0),
          damaged: acc.damaged + (r.damaged_copies || 0),
          lost: acc.lost + (r.lost_copies || 0),
          total: acc.total + (r.volumes || 0),
        }),
        { available: 0, damaged: 0, lost: 0, total: 0 }
      );
    }
    return {
      available: stats?.available_books ?? 0,
      damaged: stats?.damaged_books ?? 0,
      lost: stats?.lost_books ?? 0,
      total: stats?.total_volumes ?? 0,
    };
  }, [inventoryRows, stats]);

  const totalAllUsers = stats
    ? (stats.roles?.admin ?? stats.total_admins ?? 0) +
      (stats.roles?.librarian ?? stats.total_librarians ?? 0) +
      (stats.roles?.user ?? stats.total_users ?? 0)
    : null;

  // Build Alerts & Attention list matching legacy dashboard.html verbatim
  const alerts = useMemo<DashboardAlertItem[]>(() => {
    const list: DashboardAlertItem[] = [];

    if (stats) {
      const locked = stats.locked_users ?? 0;
      if (locked > 0) {
        list.push({
          id: "locked-users",
          severity: "danger",
          icon: "lock",
          title: `${locked} account${locked > 1 ? "s" : ""} locked`,
          body: "Users are locked out due to failed login attempts. Review in User Management.",
          href: "/admin/users",
        });
      }

      const active = stats.status?.active ?? stats.online_users ?? 0;
      const offline = stats.status?.offline ?? stats.offline_users ?? 0;
      const offlinePct =
        active + offline > 0 ? Math.round((offline / (active + offline)) * 100) : 0;
      if (offlinePct > 80 && (totalAllUsers ?? 0) > 0) {
        list.push({
          id: "offline-users",
          severity: "warn",
          icon: "wifi-off",
          title: `${offlinePct}% of users currently offline`,
          body: "Most users are inactive. This is normal outside library hours.",
        });
      }

      if ((stats.roles?.admin ?? stats.total_admins ?? 0) === 0) {
        list.push({
          id: "no-admins",
          severity: "warn",
          icon: "shield",
          title: "No admin accounts found",
          body: "Create at least one admin account to manage the system.",
          href: "/admin/admins",
        });
      }
    }

    if (inventoryRows.length > 0) {
      const lowStock = inventoryRows.filter(
        (b) => (b.available_copies || 0) === 0 && (b.volumes || 0) > 0
      );
      const damaged = inventoryRows.filter((b) => (b.damaged_copies || 0) > 0);
      const lost = inventoryRows.filter((b) => (b.lost_copies || 0) > 0);

      if (lowStock.length > 0) {
        list.push({
          id: "out-of-stock",
          severity: "danger",
          icon: "out-of-stock",
          title: `${lowStock.length} book title${lowStock.length > 1 ? "s" : ""} out of stock`,
          body: `No available copies: ${lowStock
            .slice(0, 3)
            .map((b) => b.book_title)
            .join(", ")}${lowStock.length > 3 ? " and more…" : ""}`,
          href: "/admin/books",
        });
      }

      if (damaged.length > 0) {
        list.push({
          id: "damaged-copies",
          severity: "warn",
          icon: "damaged",
          title: `${damaged.length} title${damaged.length > 1 ? "s" : ""} have damaged copies`,
          body: `${invTotals.damaged} damaged cop${
            invTotals.damaged > 1 ? "ies" : "y"
          } need attention or replacement.`,
          href: "/admin/books",
        });
      }

      if (lost.length > 0) {
        list.push({
          id: "lost-copies",
          severity: "warn",
          icon: "lost",
          title: `${invTotals.lost} cop${invTotals.lost > 1 ? "ies" : "y"} marked as lost`,
          body: `Across ${lost.length} title${
            lost.length > 1 ? "s" : ""
          }. Consider reporting to management.`,
          href: "/admin/books",
        });
      }
    }

    return list;
  }, [stats, totalAllUsers, inventoryRows, invTotals]);

  const partialAlertWarning =
    statsError && !invError
      ? "User status alerts unavailable (stats request failed)."
      : invError && !statsError
      ? "Inventory alerts unavailable (inventory request failed)."
      : null;

  const isRefreshing = statsValidating || invValidating;
  const lockedCount = stats?.locked_users ?? 0;

  return (
    <StaffShell title="Library Dashboard" role="admin">
      <div
        className="admin-dashboard-page adm-page overflow-x-clip"
        style={DASHBOARD_THEME_VARS}
      >
        {/* Unified Civic Page Header */}
        <header className="adm-page-header !mb-0">
          <div className="adm-page-header__row">
            <div className="adm-page-header__identity">
              <div className="adm-page-header__icon">
                <Gauge className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="adm-page-header__eyebrow">
                  Iloilo City Public Library · Analytics
                </div>
                <h1 className="adm-page-header__title">Library Dashboard</h1>
                <p className="adm-page-header__subtitle">
                  Real-time overview of library activity, circulation readiness, and collection resources.
                </p>
              </div>
            </div>

            <div className="adm-page-header__actions">
              {lastUpdated && (
                <span className="adm-page-header__meta adm-tabular">
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  Updated {lastUpdated}
                </span>
              )}
              <Link
                href="/admin/books"
                className="adm-btn adm-btn--secondary adm-btn--sm"
              >
                <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                Manage Catalog
              </Link>
              <button
                type="button"
                onClick={handleRefreshAll}
                disabled={isRefreshing}
                className="adm-btn adm-btn--primary adm-btn--sm"
              >
                <RefreshCw
                  className={cn("h-3.5 w-3.5", isRefreshing && "animate-spin")}
                  aria-hidden="true"
                />
                Refresh
              </button>
            </div>
          </div>
        </header>

        {statsError && invError && (
          <div className="adm-alert adm-alert--danger" role="alert">
            <div className="flex items-center gap-2.5">
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Unable to load live dashboard metrics right now.</span>
            </div>
            <button
              type="button"
              onClick={handleRefreshAll}
              className="adm-btn adm-btn--secondary adm-btn--sm"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </button>
          </div>
        )}

        {/* 7 STAT CARDS — Gapless 1px-Hairline Segmented Bento Strip */}
        <section aria-label="Library key metrics">
          <div className="adm-section-head">
            <h2 className="adm-section-heading">Key Metrics</h2>
            <span className="adm-section-meta">7 live indicators</span>
          </div>
          <div className="dash-kpi-grid">
            <KpiCard
              label="Total Books"
              sub="Cataloged titles"
              value={stats ? stats.total_books : null}
              icon={BookOpen}
              tone="accent"
              isLoading={statsLoading}
              delayMs={30}
            />
            <KpiCard
              label="Total Users"
              sub="All roles"
              value={totalAllUsers}
              icon={Users}
              tone="accent"
              isLoading={statsLoading}
              delayMs={60}
            />
            <KpiCard
              label="Active Now"
              sub="Online sessions"
              value={stats ? stats.status?.active ?? stats.online_users : null}
              icon={Circle}
              tone="success"
              isLoading={statsLoading}
              delayMs={90}
            />
            <KpiCard
              label="Admins"
              sub="System stewards"
              value={stats ? stats.roles?.admin ?? stats.total_admins : null}
              icon={Shield}
              tone="accent"
              isLoading={statsLoading}
              delayMs={120}
            />
            <KpiCard
              label="Librarians"
              sub="Desk staff"
              value={stats ? stats.roles?.librarian ?? stats.total_librarians : null}
              icon={UserCog}
              tone="warn"
              isLoading={statsLoading}
              delayMs={150}
            />
            <KpiCard
              label="Locked"
              sub="Security hold"
              value={stats ? stats.locked_users : null}
              icon={Lock}
              tone={lockedCount > 0 ? "danger" : "warn"}
              isLoading={statsLoading}
              delayMs={180}
            />
            <KpiCard
              label="Available"
              sub="Ready copies"
              value={!invLoading || stats ? invTotals.available : null}
              icon={CheckCircle2}
              tone="success"
              isLoading={invLoading && statsLoading}
              delayMs={210}
            />
          </div>
        </section>

        {/* USER ANALYTICS */}
        <section aria-label="User analytics">
          <div className="adm-section-head">
            <h2 className="adm-section-heading">
              <BarChart3 className="h-4 w-4 shrink-0" aria-hidden="true" />
              User Analytics
            </h2>
            <span className="adm-section-meta">Roles · Presence · Daily intake</span>
          </div>

          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            <UsersRoleChartCard
              roles={stats?.roles}
              isLoading={statsLoading}
              hasError={Boolean(statsError)}
              onRetry={() => void mutateStats()}
            />
            <OnlineStatusChartCard
              status={stats?.status}
              isLoading={statsLoading}
              hasError={Boolean(statsError)}
              onRetry={() => void mutateStats()}
            />
            <BooksAddedChartCard
              booksPerDay={stats?.books_per_day}
              isLoading={statsLoading}
              hasError={Boolean(statsError)}
              onRetry={() => void mutateStats()}
            />
          </div>
        </section>

        {/* INVENTORY OVERVIEW */}
        <section aria-label="Inventory overview">
          <div className="adm-section-head">
            <h2 className="adm-section-heading">
              <Archive className="h-4 w-4 shrink-0" aria-hidden="true" />
              Inventory Overview
            </h2>
            <span className="adm-section-meta">
              {invTotals.total.toLocaleString()} total copies
            </span>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <CollectionConditionCard
              totalCopies={invTotals.total}
              available={invTotals.available}
              damaged={invTotals.damaged}
              lost={invTotals.lost}
              isLoading={invLoading && statsLoading}
              hasError={Boolean(invError && statsError)}
              onRetry={handleRefreshAll}
            />

            <AlertsPanelCard
              alerts={alerts}
              isLoading={statsLoading && invLoading}
              partialWarning={partialAlertWarning}
            />

            <BookAvailabilityTableCard
              rows={inventoryRows}
              isLoading={invLoading}
              hasError={Boolean(invError)}
              onRetry={() => void mutateInv()}
            />
          </div>
        </section>
      </div>
    </StaffShell>
  );
}
