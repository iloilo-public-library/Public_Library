"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  BookOpen,
  BookPlus,
  Calendar,
  CheckCircle2,
  Clock,
  HardDrive,
  Landmark,
  LayoutDashboard,
  RefreshCw,
  RotateCcw,
  Settings,
  UserCheck,
  UserPlus,
  Users,
} from "lucide-react";
import { swrPrivateConfig } from "@/lib/api";
import type { DashboardStats } from "@/types/library";
import "@/components/home/catalog-drawer-hero.css";

interface AdminProfileResponse {
  profile?: {
    firstname?: string;
    lastname?: string;
    fullname?: string;
    email?: string;
    role?: string;
  };
}

export interface CatalogDrawerHeroProps {
  role: "admin" | "librarian";
}

interface ManilaClockState {
  greeting: string;
  dateLabel: string;
  isoDate: string;
}

function getManilaClock(now: Date): ManilaClockState {
  const hourStr = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Manila",
    hour: "numeric",
    hour12: false,
  }).format(now);
  const hour = Number.parseInt(hourStr, 10) % 24;

  const greeting =
    hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

  const dateLabel = new Intl.DateTimeFormat("en-PH", {
    timeZone: "Asia/Manila",
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(now);

  const isoParts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);

  return {
    greeting,
    dateLabel,
    isoDate: isoParts,
  };
}

function resolveDisplayName(
  profile: AdminProfileResponse["profile"] | undefined,
  role: "admin" | "librarian"
): string {
  const full = profile?.fullname?.trim();
  if (full) return full;

  const combined = [profile?.firstname, profile?.lastname]
    .filter((part): part is string => Boolean(part && part.trim()))
    .join(" ")
    .trim();
  if (combined) return combined;

  return role === "admin" ? "Administrator" : "Librarian";
}

type StampTone = "danger" | "warn" | "ok" | "info" | "neutral";

interface StatTileConfig {
  id: string;
  callNo: string;
  label: string;
  href: string;
  numericValue: number | null;
  staticValue?: string;
  stampText: string;
  stampTone: StampTone;
  stampIcon: "alert" | "clock" | "check" | "book" | "users" | "backup";
}

interface AttentionItemConfig {
  id: string;
  title: string;
  count: number;
  unit: string;
  href: string;
  ctaLabel: string;
  tone: "danger" | "warn";
}

function renderStampIcon(icon: StatTileConfig["stampIcon"]) {
  switch (icon) {
    case "alert":
      return <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />;
    case "clock":
      return <Clock className="h-3.5 w-3.5" aria-hidden="true" />;
    case "check":
      return <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />;
    case "book":
      return <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />;
    case "users":
      return <Users className="h-3.5 w-3.5" aria-hidden="true" />;
    case "backup":
      return <HardDrive className="h-3.5 w-3.5" aria-hidden="true" />;
  }
}

export function CatalogDrawerHero({ role }: CatalogDrawerHeroProps) {
  const [clock, setClock] = useState<ManilaClockState>(() => getManilaClock(new Date()));

  useEffect(() => {
    setClock(getManilaClock(new Date()));
  }, []);

  const {
    data: stats,
    error: statsError,
    isLoading: statsLoading,
    mutate: retryStats,
  } = useSWR<DashboardStats>("/api/dashboard/stats", swrPrivateConfig);

  const { data: profileData } = useSWR<AdminProfileResponse>(
    "/api/admin/data?resource=admin_profile",
    swrPrivateConfig
  );

  const displayName = resolveDisplayName(profileData?.profile, role);

  const overdueBooks = typeof stats?.overdue_books === "number" ? stats.overdue_books : null;
  const pendingRequests =
    typeof stats?.pending_requests === "number" ? stats.pending_requests : null;
  const availableBooks =
    typeof stats?.available_books === "number" ? stats.available_books : null;
  const borrowedBooks =
    typeof stats?.borrowed_books === "number" ? stats.borrowed_books : null;
  const totalUsers = typeof stats?.total_users === "number" ? stats.total_users : null;

  const isAdmin = role === "admin";

  if (isAdmin) {
    const queueIssueCount =
      (pendingRequests !== null && pendingRequests > 0 ? 1 : 0) +
      (overdueBooks !== null && overdueBooks > 0 ? 1 : 0);

    const queueStatusSummary = statsLoading
      ? "Checking queues…"
      : statsError
        ? "Counts unavailable"
        : queueIssueCount > 0
          ? `${queueIssueCount} ${queueIssueCount === 1 ? "queue" : "queues"} needing review`
          : "All queues clear";

    const queueRows = [
      {
        id: "pending-requests",
        label: "Pending Account Requests",
        detail:
          pendingRequests !== null && pendingRequests > 0
            ? "Awaiting administrative approval"
            : "No pending requests",
        href: "/admin/account-requests",
        value: pendingRequests,
        tone:
          pendingRequests !== null && pendingRequests > 0 ? "warn" : "ok",
      },
      {
        id: "overdue-books",
        label: "Overdue Circulation Loans",
        detail:
          overdueBooks !== null && overdueBooks > 0
            ? "Past due date — follow-up needed"
            : "No overdue items",
        href: "/admin/records-returns",
        value: overdueBooks,
        tone:
          overdueBooks !== null && overdueBooks > 0 ? "danger" : "ok",
      },
      {
        id: "borrowed-books",
        label: "Books Currently Borrowed",
        detail: "Active patron circulation",
        href: "/admin/library-cards",
        value: borrowedBooks,
        tone: "info",
      },
    ] as const;

    return (
      <section
        className="ah-console"
        aria-label="Iloilo City Public Library administrative console"
      >
        <header className="ah-masthead">
          <div className="ah-masthead-brand">
            <img
              src="/images/logo.png"
              alt="Iloilo City Public Library seal"
              className="ah-seal"
              width={40}
              height={40}
            />
            <div className="ah-masthead-titles">
              <span className="ah-masthead-eyebrow">Iloilo City Public Library</span>
              <span className="ah-masthead-institution">
                Dr. Graciano Lopez Jaena Learning Resource Center &amp; Museum
              </span>
            </div>
          </div>

          <div className="ah-masthead-meta">
            <time
              className="ah-masthead-date"
              dateTime={clock.isoDate}
              suppressHydrationWarning
            >
              {clock.dateLabel}
            </time>
            <span className="ah-masthead-role">Administrative Console</span>
          </div>
        </header>

        <div className="ah-console-grid">
          <div className="ah-console-intro">
            <h1 className="ah-greeting" suppressHydrationWarning>
              {clock.greeting}, {displayName}
            </h1>

            <p className="ah-subtitle">
              System administration, catalog stewardship, and municipal circulation oversight.
            </p>

            <div className="ah-actions" aria-label="Primary administrative actions">
              <Link href="/dashboard" className="ah-btn-primary">
                <LayoutDashboard className="h-4 w-4" aria-hidden="true" />
                <span>Open Dashboard</span>
              </Link>
              <Link href="/admin/account-requests" className="ah-btn-secondary">
                <UserCheck className="h-4 w-4" aria-hidden="true" />
                <span>
                  Account Requests
                  {!statsLoading && pendingRequests !== null && pendingRequests > 0
                    ? ` (${pendingRequests.toLocaleString()})`
                    : ""}
                </span>
              </Link>
              <Link href="/system-settings" className="ah-btn-secondary">
                <Settings className="h-4 w-4" aria-hidden="true" />
                <span>System Settings</span>
              </Link>
            </div>
          </div>

          <div className="ah-queues" aria-label="Operational queues">
            <div className="ah-queues-header">
              <h2 className="ah-queues-title">Operational Queues</h2>
              <span
                className="ah-queues-status"
                aria-live="polite"
                aria-atomic="true"
              >
                {queueStatusSummary}
              </span>
            </div>

            <ul className="ah-queue-list">
              {queueRows.map((row) => (
                <li key={row.id}>
                  <Link
                    href={row.href}
                    className={`ah-queue-row ah-queue-row-${row.tone}`}
                  >
                    <div className="ah-queue-text">
                      <span className="ah-queue-label">{row.label}</span>
                      <span className="ah-queue-detail">{row.detail}</span>
                    </div>
                    <div className="ah-queue-metric">
                      {statsLoading ? (
                        <span
                          className="ah-skel-inline"
                          aria-label={`Loading ${row.label}`}
                        />
                      ) : (
                        <span className="ah-queue-val">
                          {row.value !== null ? row.value.toLocaleString() : "—"}
                        </span>
                      )}
                      <ArrowRight className="ah-queue-arrow h-4 w-4" aria-hidden="true" />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>
    );
  }

  /* Librarian Home: preserve Catalog Drawer Hero layout & catalog-drawer-hero.css styling */
  const subtitle =
    "Circulation desk, member assistance, and catalog care for Iloilo City readers.";

  const tiles: StatTileConfig[] = [
    {
      id: "overdue-books",
      callNo: "CIRC · 01",
      label: "Overdue books",
      href: "/librarian/records-returns",
      numericValue: overdueBooks,
      stampText: overdueBooks !== null && overdueBooks > 0 ? "Overdue" : "Clear",
      stampTone: overdueBooks !== null && overdueBooks > 0 ? "danger" : "ok",
      stampIcon: overdueBooks !== null && overdueBooks > 0 ? "alert" : "check",
    },
    {
      id: "renewal-requests",
      callNo: "REQ · 02",
      label: "Renewal requests",
      href: "/librarian/account-requests",
      numericValue: pendingRequests,
      stampText: pendingRequests !== null && pendingRequests > 0 ? "Pending" : "Clear",
      stampTone: pendingRequests !== null && pendingRequests > 0 ? "warn" : "ok",
      stampIcon: pendingRequests !== null && pendingRequests > 0 ? "clock" : "check",
    },
    {
      id: "available-books",
      callNo: "CAT · 03",
      label: "Available books",
      href: "/librarian/books",
      numericValue: availableBooks,
      stampText: "On shelf",
      stampTone: "info",
      stampIcon: "book",
    },
    {
      id: "registered-members",
      callNo: "MEM · 04",
      label: "Registered members",
      href: "/librarian/users",
      numericValue: totalUsers,
      stampText: "Active",
      stampTone: "info",
      stampIcon: "users",
    },
  ];

  const attentionItems: AttentionItemConfig[] = [];
  if (overdueBooks !== null && overdueBooks > 0) {
    attentionItems.push({
      id: "librarian-overdue",
      title: "Overdue books",
      count: overdueBooks,
      unit: overdueBooks === 1 ? "book past due" : "books past due",
      href: "/librarian/records-returns",
      ctaLabel: "Process return",
      tone: "danger",
    });
  }
  if (pendingRequests !== null && pendingRequests > 0) {
    attentionItems.push({
      id: "librarian-renewals",
      title: "Pending renewal requests",
      count: pendingRequests,
      unit: pendingRequests === 1 ? "renewal awaiting review" : "renewals awaiting review",
      href: "/librarian/account-requests",
      ctaLabel: "Review",
      tone: "warn",
    });
  }

  const liveSummaryText = statsLoading
    ? "Loading library counts…"
    : statsError
      ? "Live counts unavailable"
      : attentionItems.length > 0
        ? `${attentionItems.length} ${attentionItems.length === 1 ? "category" : "categories"} need attention`
        : "All queues clear";

  return (
    <section
      className="cdh-hero"
      aria-label="Librarian catalog drawer overview"
    >
      <div className="cdh-hero-pattern" aria-hidden="true" />

      <div className="cdh-inner">
        <div className="cdh-grid">
          {/* LEFT COLUMN */}
          <div className="cdh-left">
            <div className="cdh-center-pill">
              <Landmark className="cdh-center-pill-icon h-3.5 w-3.5" aria-hidden="true" />
              <span>Dr. Graciano Lopez Jaena Learning Resource Center</span>
            </div>

            <time
              className="cdh-date"
              dateTime={clock.isoDate}
              suppressHydrationWarning
            >
              <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{clock.dateLabel}</span>
            </time>

            <h1 className="cdh-greeting" suppressHydrationWarning>
              {clock.greeting},{" "}
              <span className="cdh-greeting-name">{displayName}</span>
            </h1>

            <p className="cdh-subtitle">{subtitle}</p>

            <div className="cdh-actions" aria-label="Primary role actions">
              <Link href="/librarian/library-cards" className="cdh-btn-primary">
                <BookPlus className="h-4 w-4" aria-hidden="true" />
                <span>Borrow a book</span>
              </Link>
              <Link href="/librarian/records-returns" className="cdh-btn-secondary">
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                <span>Process return</span>
              </Link>
              <Link href="/librarian/users" className="cdh-btn-secondary">
                <UserPlus className="h-4 w-4" aria-hidden="true" />
                <span>Register member</span>
              </Link>
            </div>
          </div>

          {/* RIGHT COLUMN */}
          <div className="cdh-right">
            <div className="cdh-right-header">
              <h2 className="cdh-section-heading">Today at the library</h2>
              <p className="cdh-live-summary" aria-live="polite" aria-atomic="true">
                {liveSummaryText}
              </p>
            </div>

            {statsError && (
              <div className="cdh-error-bar" role="alert">
                <span className="cdh-error-msg">
                  <AlertCircle className="cdh-error-icon h-4 w-4" aria-hidden="true" />
                  <span>Live library counts could not be loaded.</span>
                </span>
                <button
                  type="button"
                  className="cdh-retry-btn"
                  onClick={() => retryStats()}
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Retry</span>
                </button>
              </div>
            )}

            <div className="cdh-tiles">
              {tiles.map((tile, index) => {
                const isStatic = typeof tile.staticValue === "string";
                const displayValue = isStatic
                  ? tile.staticValue
                  : statsLoading
                    ? "Loading"
                    : tile.numericValue !== null
                      ? tile.numericValue.toLocaleString()
                      : "Unavailable";

                const showStamp = isStatic || (!statsLoading && tile.numericValue !== null);

                return (
                  <Link
                    key={tile.id}
                    href={tile.href}
                    className="cdh-card"
                    style={{ animationDelay: `calc(${index} * var(--stagger-step))` }}
                    aria-label={`${tile.label}: ${displayValue}${showStamp ? `, ${tile.stampText}` : ""}`}
                  >
                    <div className="cdh-card-top">
                      <span className="cdh-card-tab">{tile.callNo}</span>
                      <ArrowRight className="cdh-card-arrow h-3.5 w-3.5" aria-hidden="true" />
                    </div>

                    <div className="cdh-card-body">
                      <div className="cdh-card-metric">
                        {isStatic ? (
                          <span className="cdh-card-value cdh-card-value-muted">
                            {tile.staticValue}
                          </span>
                        ) : statsLoading ? (
                          <span className="cdh-skeleton" aria-hidden="true" />
                        ) : (
                          <span className="cdh-card-value">
                            {tile.numericValue !== null
                              ? tile.numericValue.toLocaleString()
                              : "—"}
                          </span>
                        )}
                        <span className="cdh-card-label">{tile.label}</span>
                      </div>

                      {showStamp && (
                        <span className={`cdh-stamp cdh-stamp-${tile.stampTone}`}>
                          {renderStampIcon(tile.stampIcon)}
                          <span>{tile.stampText}</span>
                        </span>
                      )}
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>
        </div>

        {/* BELOW HERO COLUMNS: NEEDS ATTENTION */}
        <div className="cdh-attention" aria-label="Needs attention">
          <div className="cdh-attention-header">
            <h2 className="cdh-attention-heading">Needs attention</h2>
          </div>

          {statsLoading ? (
            <p className="cdh-attention-loading">Checking catalog queues…</p>
          ) : statsError ? (
            <p className="cdh-attention-loading">
              Queue status is unavailable until live statistics reload.
            </p>
          ) : attentionItems.length > 0 ? (
            <ul className="cdh-attention-list">
              {attentionItems.map((item) => (
                <li key={item.id}>
                  <Link
                    href={item.href}
                    className={`cdh-attention-item cdh-attention-item-${item.tone}`}
                  >
                    <span className="cdh-attention-main">
                      {item.tone === "danger" ? (
                        <AlertTriangle
                          className="cdh-attention-icon-danger h-4 w-4"
                          aria-hidden="true"
                        />
                      ) : (
                        <Clock
                          className="cdh-attention-icon-warn h-4 w-4"
                          aria-hidden="true"
                        />
                      )}
                      <span className="cdh-attention-text">
                        <span className="cdh-attention-title">{item.title}</span>
                        <span className="cdh-attention-meta">
                          {item.count.toLocaleString()} {item.unit}
                        </span>
                      </span>
                    </span>
                    <span className="cdh-attention-cta">
                      <span>{item.ctaLabel}</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <div className="cdh-all-clear">
              <CheckCircle2 className="cdh-all-clear-icon h-4 w-4" aria-hidden="true" />
              <span>
                All clear — no overdue books or pending renewal requests right now.
              </span>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
