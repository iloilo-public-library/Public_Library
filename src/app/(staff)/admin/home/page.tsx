"use client";

import Link from "next/link";
import useSWR from "swr";
import {
  AlertCircle,
  ArrowLeftRight,
  ArrowRight,
  Boxes,
  ClipboardList,
  RefreshCw,
  ShieldAlert,
  UserCog,
  Users,
} from "lucide-react";
import { StaffShell } from "@/components/layout/StaffShell";
import { swrPrivateConfig } from "@/lib/api";
import type { DashboardStats } from "@/types/library";
import { CatalogDrawerHero } from "@/components/home/CatalogDrawerHero";
import "@/components/home/admin-home.css";

export default function AdminHomePage() {
  const {
    data: stats,
    error: statsError,
    isLoading: statsLoading,
    mutate: retryStats,
  } = useSWR<DashboardStats>("/api/dashboard/stats", swrPrivateConfig);

  const totalBooks = typeof stats?.total_books === "number" ? stats.total_books : null;
  const totalVolumes = typeof stats?.total_volumes === "number" ? stats.total_volumes : null;
  const availableBooks = typeof stats?.available_books === "number" ? stats.available_books : null;
  const totalUsers = typeof stats?.total_users === "number" ? stats.total_users : null;
  const totalLibrarians =
    typeof stats?.total_librarians === "number" ? stats.total_librarians : null;

  const quickActions = [
    {
      href: "/admin/librarians",
      code: "STAFF · 01",
      title: "Librarians",
      description:
        !statsLoading && totalLibrarians !== null
          ? `${totalLibrarians.toLocaleString()} librarian ${totalLibrarians === 1 ? "account" : "accounts"}`
          : "Manage librarian accounts and roles",
      icon: UserCog,
    },
    {
      href: "/admin/users",
      code: "PATRONS · 02",
      title: "Members",
      description: statsLoading
        ? "Loading member count…"
        : totalUsers !== null
          ? `${totalUsers.toLocaleString()} registered members`
          : "Manage registered library patrons",
      icon: Users,
    },
    {
      href: "/admin/library-cards",
      code: "CIRC · 03",
      title: "Borrowing",
      description: "Issue borrower cards and record checkouts",
      icon: ArrowLeftRight,
    },
    {
      href: "/admin/books",
      code: "CAT · 04",
      title: "Manage Books & Inventory",
      description: statsLoading
        ? "Loading availability…"
        : availableBooks !== null
          ? `${availableBooks.toLocaleString()} copies available`
          : "Maintain catalog records and shelf stock",
      icon: Boxes,
    },
    {
      href: "/admin/records-returns",
      code: "LOG · 05",
      title: "Records & Returns",
      description: "Process returns, renewals, and overdue fines",
      icon: ClipboardList,
    },
    {
      href: "/admin/error-logs",
      code: "AUDIT · 06",
      title: "Error & Security Logs",
      description: "Review system diagnostics and security events",
      icon: ShieldAlert,
    },
  ] as const;

  return (
    <StaffShell title="Admin Home" role="admin">
      <div className="admin-home-page">
        <div className="ah-shell">
          <CatalogDrawerHero role="admin" />

          {/* KPI SUMMARY STRIP */}
          <section className="ah-kpi-section" aria-labelledby="ah-kpi-heading">
            <div className="ah-section-head">
              <h2 id="ah-kpi-heading" className="ah-section-heading">
                Catalog &amp; Membership Summary
              </h2>
              <span className="ah-section-meta">
                {statsLoading
                  ? "Synchronizing…"
                  : statsError
                    ? "Unavailable"
                    : "Live database totals"}
              </span>
            </div>

            {statsError && (
              <div className="ah-error-note" role="alert">
                <span className="ah-error-text">
                  <AlertCircle className="ah-error-icon h-4 w-4" aria-hidden="true" />
                  <span>Live library statistics are temporarily unavailable.</span>
                </span>
                <button
                  type="button"
                  className="ah-retry-btn"
                  onClick={() => retryStats()}
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Retry</span>
                </button>
              </div>
            )}

            <div className="ah-kpi-grid" aria-label="Library catalog summary">
              <div className="ah-kpi-cell">
                <div className="ah-kpi-label">Total Books</div>
                <div className="ah-kpi-val">
                  {statsLoading ? (
                    <span className="ah-skel-inline" aria-label="Loading total books count" />
                  ) : totalBooks !== null ? (
                    totalBooks.toLocaleString()
                  ) : (
                    "—"
                  )}
                </div>
                <div className="ah-kpi-sub">
                  {!statsLoading && totalVolumes !== null
                    ? `${totalVolumes.toLocaleString()} total volumes`
                    : "Cataloged titles"}
                </div>
              </div>

              <div className="ah-kpi-cell">
                <div className="ah-kpi-label">Available Books</div>
                <div className="ah-kpi-val">
                  {statsLoading ? (
                    <span className="ah-skel-inline" aria-label="Loading available books count" />
                  ) : availableBooks !== null ? (
                    availableBooks.toLocaleString()
                  ) : (
                    "—"
                  )}
                </div>
                <div className="ah-kpi-sub">Copies ready on shelf</div>
              </div>

              <div className="ah-kpi-cell">
                <div className="ah-kpi-label">Registered Members</div>
                <div className="ah-kpi-val">
                  {statsLoading ? (
                    <span className="ah-skel-inline" aria-label="Loading registered members count" />
                  ) : totalUsers !== null ? (
                    totalUsers.toLocaleString()
                  ) : (
                    "—"
                  )}
                </div>
                <div className="ah-kpi-sub">Active patron accounts</div>
              </div>
            </div>
          </section>

          {/* QUICK-ACTION SHORTCUT CARDS */}
          <section className="ah-shortcuts-section" aria-labelledby="ah-shortcuts-heading">
            <div className="ah-section-head">
              <h2 id="ah-shortcuts-heading" className="ah-section-heading">
                Administration &amp; Operations
              </h2>
              <span className="ah-section-meta">Staff management directory</span>
            </div>

            <nav className="ah-card-grid" aria-label="Quick management shortcuts">
              {quickActions.map((item) => {
                const Icon = item.icon;
                return (
                  <Link key={item.href} href={item.href} className="ah-quick-card">
                    <div className="ah-qc-top">
                      <span className="ah-qc-code">{item.code}</span>
                      <ArrowRight className="ah-qc-arrow h-4 w-4" aria-hidden="true" />
                    </div>
                    <div className="ah-qc-body">
                      <span className="ah-qc-icon-box" aria-hidden="true">
                        <Icon className="h-4 w-4" />
                      </span>
                      <div className="ah-qc-text">
                        <div className="ah-qc-name">{item.title}</div>
                        <div className="ah-qc-sub">{item.description}</div>
                      </div>
                    </div>
                  </Link>
                );
              })}
            </nav>
          </section>
        </div>
      </div>
    </StaffShell>
  );
}
