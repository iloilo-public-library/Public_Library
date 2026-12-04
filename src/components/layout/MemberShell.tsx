"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import useSWR from "swr";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  Bell,
  Building2,
  CalendarDays,
  Check,
  CheckCheck,
  LogOut,
  Megaphone,
  Menu,
  Pin,
  X,
  Zap,
} from "lucide-react";
import { InitialsAvatar } from "@/components/shared/InitialsAvatar";
import { LibraryTooltip } from "@/components/ui/tooltip";
import { apiMutate, swrPrivateConfig } from "@/lib/api";
import { cn } from "@/lib/utils";

interface ShellNotification {
  id: number;
  title: string;
  body: string;
  category: string;
  pinned: boolean;
  author: string;
  created_at: string;
  is_read: boolean;
}

function formatRelativeTime(iso: string): string {
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return "";
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (diffMin < 1) return "just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return new Date(iso).toLocaleDateString();
}

const MEMBER_NAV = [
  { href: "/user/home", label: "Home" },
  { href: "/user/browse", label: "Browse Books" },
  { href: "/user/borrowed", label: "Borrowed" },
  { href: "/user/borrow-history", label: "History" },
  { href: "/user/event", label: "Events" },
  { href: "/user/about", label: "About Us" },
];

const MEMBER_PAGE_TITLES: Record<string, string> = {
  "/user/home": "Home",
  "/user/browse": "Browse Catalog",
  "/user/borrowed": "Borrowed Books",
  "/user/borrow-history": "Borrow History",
  "/user/event": "Library Events",
  "/user/notifications": "Notifications",
  "/user/about": "About Us",
  "/user/edit_profile": "Edit Profile",
  "/user/settings": "Account & Settings",
};

function useDrawerFocusTrap(
  open: boolean,
  drawerRef: React.RefObject<HTMLElement | null>,
  initialFocusRef: React.RefObject<HTMLElement | null>,
  onClose: () => void
) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const prevFocused = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    (initialFocusRef.current ?? drawerRef.current)?.focus();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab" || !drawerRef.current) return;
      const focusable = drawerRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!drawerRef.current.contains(document.activeElement) || document.activeElement === drawerRef.current) {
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
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = prevOverflow;
      prevFocused?.focus();
    };
  }, [open, drawerRef, initialFocusRef]);
}

export function MemberShell({
  children,
  fullBleed = false,
}: {
  children: ReactNode;
  fullBleed?: boolean;
}) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifError, setNotifError] = useState<string | null>(null);
  const [isScrolled, setIsScrolled] = useState(false);
  const isSettingsActive = pathname === "/user/settings" || pathname === "/user/edit_profile";

  const mobileDrawerRef = useRef<HTMLElement | null>(null);
  const mobileCloseBtnRef = useRef<HTMLButtonElement | null>(null);
  const notifDrawerRef = useRef<HTMLElement | null>(null);
  const notifCloseBtnRef = useRef<HTMLButtonElement | null>(null);

  useDrawerFocusTrap(mobileOpen, mobileDrawerRef, mobileCloseBtnRef, () => setMobileOpen(false));
  useDrawerFocusTrap(notifOpen, notifDrawerRef, notifCloseBtnRef, () => setNotifOpen(false));

  const { data: notifData, mutate: mutateNotif } = useSWR<{
    ok?: boolean;
    notifications?: ShellNotification[];
    unreadCount?: number;
  }>("/api/user/notifications", swrPrivateConfig);

  const { data: settingsData } = useSWR<{
    profile?: { firstname?: string; lastname?: string; fullname?: string };
  }>("/api/user/settings", swrPrivateConfig);

  const notifications = notifData?.notifications ?? [];
  const unreadCount = notifData?.unreadCount ?? 0;

  const handleMarkNotif = async (action: "read" | "read_all", announcementId?: number) => {
    setNotifError(null);
    try {
      await apiMutate("/api/user/notifications", {
        method: "PUT",
        body: action === "read_all" ? { action } : { action, announcement_id: announcementId },
      });
      await mutateNotif();
    } catch (err) {
      setNotifError(
        err instanceof Error ? err.message : "Unable to update notification right now."
      );
    }
  };

  useEffect(() => {
    const pageTitle = MEMBER_PAGE_TITLES[pathname];
    if (pageTitle) {
      document.title = `${pageTitle} | Iloilo City Public Library`;
    }
  }, [pathname]);

  useEffect(() => {
    const updateScroll = () => setIsScrolled(window.scrollY > 24);
    updateScroll();
    window.addEventListener("scroll", updateScroll, { passive: true });
    return () => window.removeEventListener("scroll", updateScroll);
  }, []);

  return (
    <div className="min-h-screen">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[1300] focus:inline-flex focus:min-h-[44px] focus:items-center focus:rounded-lg focus:bg-accent focus:px-4 focus:py-2 focus:text-sm focus:font-bold focus:text-on-accent focus:shadow-lg focus:outline-2 focus:outline-offset-2 focus:outline-white"
      >
        Skip to main content
      </a>

      <header className="fixed inset-x-0 top-0 z-[1100] flex h-[64px] items-center justify-between px-4 lg:px-10">
        {/* Base frosted glass header layer */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 -z-20 border-b border-white/10 bg-topbar/88 backdrop-blur-xl"
        />
        {/* GPU-composited deeper glass layer fading on scroll */}
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute inset-0 -z-10 border-b border-white/15 bg-topbar/96 shadow-[0_8px_28px_rgba(0,0,0,0.2)] backdrop-blur-2xl backdrop-saturate-150 transition-opacity duration-300 ease-out will-change-[opacity]",
            isScrolled ? "opacity-100" : "opacity-0"
          )}
        />
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Open member menu"
            aria-expanded={mobileOpen}
            className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-lg border border-white/10 bg-white/5 text-white/80 transition-colors duration-200 hover:bg-white/12 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent lg:hidden"
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </button>

          <Link href="/user/home" className="flex shrink-0 items-center gap-2.5 rounded-lg text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
            <img
              src="/images/logo.png"
              alt="Iloilo City Public Library Logo"
              className="h-[34px] w-[34px] rounded-lg object-cover"
            />
            <span className="hidden text-[1.05rem] font-bold tracking-[-0.02em] sm:inline">
              Iloilo City Public Library
            </span>
          </Link>
        </div>

        <nav aria-label="Member navigation" className="hidden items-center gap-1 lg:flex">
          {MEMBER_NAV.map((item) => {
            const isActive = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "relative z-0 whitespace-nowrap rounded-full px-3.5 py-2 text-[0.875rem] font-medium transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                  isActive ? "text-accent" : "text-white/75 hover:text-white"
                )}
              >
                {isActive && (
                  <motion.span
                    layoutId="member-topbar-active-pill"
                    transition={{ type: "spring", stiffness: 450, damping: 36, mass: 0.8 }}
                    className="absolute inset-0 -z-10 rounded-full border border-accent/25 bg-accent/18 shadow-[0_0_16px_rgba(159,193,225,0.18)]"
                  />
                )}
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="flex items-center gap-2">
          <LibraryTooltip label="Events Calendar">
            <Link
              href="/user/event"
              aria-label="Events Calendar"
              className={cn(
                "flex h-11 w-11 items-center justify-center rounded-lg transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                pathname === "/user/event"
                  ? "bg-accent/15 text-accent"
                  : "text-white/75 hover:bg-white/8 hover:text-accent"
              )}
            >
              <CalendarDays className="h-[18px] w-[18px]" aria-hidden="true" />
            </Link>
          </LibraryTooltip>
          <LibraryTooltip label="Notifications">
            <button
              type="button"
              onClick={() => setNotifOpen(true)}
              aria-label="Open notifications feed"
              aria-expanded={notifOpen}
              className={cn(
                "relative flex h-11 w-11 cursor-pointer items-center justify-center rounded-lg transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                notifOpen || pathname === "/user/notifications"
                  ? "bg-accent/15 text-accent"
                  : "text-white/75 hover:bg-white/8 hover:text-accent"
              )}
            >
              <Bell className="h-[18px] w-[18px]" aria-hidden="true" />
              {unreadCount > 0 && (
                <span className="absolute right-0.5 top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-danger px-1 font-mono text-[0.6rem] font-bold text-white shadow">
                  {unreadCount > 99 ? "99+" : unreadCount}
                </span>
              )}
            </button>
          </LibraryTooltip>
          <LibraryTooltip label="Account & Settings">
            <Link
              href="/user/settings"
              className="flex h-11 w-11 items-center justify-center rounded-full transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <span className="sr-only">Account &amp; Settings</span>
              <InitialsAvatar
                firstname={settingsData?.profile?.firstname}
                lastname={settingsData?.profile?.lastname}
                fullname={settingsData?.profile?.fullname}
                size="sm"
                decorative
                className={isSettingsActive ? "ring-2 ring-accent ring-offset-2 ring-offset-surface-deep" : undefined}
              />
            </Link>
          </LibraryTooltip>
          <LibraryTooltip label="Log Out">
            <a
              href="/logout"
              aria-label="Log Out"
              className="flex h-11 w-11 items-center justify-center rounded-lg border border-danger/20 bg-danger/10 text-danger/90 transition hover:bg-danger/20 hover:text-danger focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
            </a>
          </LibraryTooltip>
        </div>
      </header>

      {/* Mobile Navigation Drawer */}
      <AnimatePresence>
        {mobileOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              aria-hidden="true"
              onClick={() => setMobileOpen(false)}
              className="fixed inset-0 z-[1190] bg-black/60 backdrop-blur-[3px] lg:hidden"
            />
            <motion.aside
              ref={mobileDrawerRef}
              role="dialog"
              aria-modal="true"
              aria-label="Member navigation"
              tabIndex={-1}
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ type: "tween", duration: 0.25 }}
              className="fixed inset-y-0 left-0 z-[1200] flex w-[min(280px,85vw)] flex-col overflow-y-auto border-r border-accent/10 bg-[#162432]/99 pb-6 shadow-[8px_0_32px_rgba(0,0,0,0.55)] backdrop-blur-xl lg:hidden"
            >
              <div className="mb-2 flex h-[60px] shrink-0 items-center justify-between border-b border-accent/10 bg-accent/4 px-3.5">
                <span className="flex items-center gap-1.5 text-[0.85rem] font-bold text-accent">
                  <Building2 className="h-4 w-4" aria-hidden="true" />
                  Member Portal
                </span>
                <button
                  ref={mobileCloseBtnRef}
                  type="button"
                  onClick={() => setMobileOpen(false)}
                  aria-label="Close menu"
                  className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-[9px] border border-white/10 bg-white/7 text-white/80 transition hover:bg-white/14 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <nav aria-label="Member mobile navigation" className="flex flex-col gap-0.5 px-2">
                {MEMBER_NAV.map((item) => {
                  const isActive = pathname === item.href;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setMobileOpen(false)}
                      className={cn(
                        "flex min-h-[44px] items-center rounded-[10px] px-4 py-3 text-[0.92rem] font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                        isActive
                          ? "bg-accent/15 text-accent"
                          : "text-white/80 hover:bg-accent/10 hover:text-white"
                      )}
                    >
                      {item.label}
                    </Link>
                  );
                })}
                <Link
                  href="/user/settings"
                  onClick={() => setMobileOpen(false)}
                  className={cn(
                    "flex min-h-[44px] items-center rounded-[10px] px-4 py-3 text-[0.92rem] font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                    isSettingsActive
                      ? "bg-accent/15 text-accent"
                      : "text-white/80 hover:bg-accent/10 hover:text-white"
                  )}
                >
                  Account &amp; Settings
                </Link>
              </nav>
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      {/* Right-Side Notifications Slide-Over Drawer */}
      <AnimatePresence>
        {notifOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              aria-hidden="true"
              onClick={() => setNotifOpen(false)}
              className="fixed inset-0 z-[1190] bg-black/55 backdrop-blur-sm"
            />
            <motion.aside
              ref={notifDrawerRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="notif-drawer-title"
              tabIndex={-1}
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ type: "tween", duration: 0.25, ease: [0.4, 0, 0.2, 1] }}
              className="fixed inset-y-0 right-0 z-[1200] flex w-[min(420px,92vw)] flex-col border-l border-white/12 bg-[#0d1622]/96 shadow-[-12px_0_40px_rgba(0,0,0,0.6)] backdrop-blur-2xl"
            >
              {/* Drawer Header */}
              <div className="flex shrink-0 items-start justify-between border-b border-white/10 px-5 py-4">
                <div className="flex items-start gap-2.5">
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-warn/30 bg-warn/15 text-warn">
                    <Zap className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 id="notif-drawer-title" className="text-[0.95rem] font-bold tracking-tight text-white">
                      Notifications Feed
                    </h2>
                    <p className="text-[0.73rem] text-tl/75">
                      Real-time library bulletins &amp; updates
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={() => handleMarkNotif("read_all")}
                      title="Mark all read"
                      className="inline-flex min-h-[36px] cursor-pointer items-center gap-1 rounded-lg border border-accent2/30 bg-accent2/12 px-2.5 text-[0.7rem] font-semibold text-accent2 transition hover:bg-accent2/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" /> Mark all
                    </button>
                  )}
                  <button
                    ref={notifCloseBtnRef}
                    type="button"
                    onClick={() => setNotifOpen(false)}
                    aria-label="Close notifications drawer"
                    className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-lg border border-white/10 bg-white/5 text-white/80 transition hover:bg-white/12 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* Scrollable Feed Items */}
              <div className="flex-1 divide-y divide-white/8 overflow-y-auto px-5 py-2">
                {notifError && (
                  <div
                    role="alert"
                    className="my-2 flex items-center justify-between gap-2 rounded-lg border border-danger/30 bg-danger/12 px-3 py-2 text-[0.72rem] text-danger"
                  >
                    <span>{notifError}</span>
                    <button
                      type="button"
                      onClick={() => setNotifError(null)}
                      aria-label="Dismiss notification error"
                      className="cursor-pointer rounded p-0.5 text-danger/80 hover:text-danger"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
                {notifications.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-14 text-center">
                    <Bell className="mb-2.5 h-8 w-8 text-accent/45" />
                    <p className="text-xs font-semibold text-white">You&apos;re all caught up!</p>
                    <p className="mt-1 text-[0.72rem] text-tl/60">
                      No new notices or bulletins right now.
                    </p>
                  </div>
                ) : (
                  notifications.slice(0, 12).map((item) => {
                    const cat = (item.category || "general").toLowerCase();
                    const isUrgent = cat === "urgent";
                    const isEvent = cat === "event";
                    const iconColor = isUrgent
                      ? "text-danger"
                      : isEvent
                        ? "text-gold"
                        : "text-warn";
                    const catTextColor = isUrgent
                      ? "text-danger"
                      : isEvent
                        ? "text-gold"
                        : "text-accent";
                    return (
                      <div
                        key={item.id}
                        className={cn(
                          "-mx-2 rounded-lg px-2 py-4 transition hover:bg-white/[0.02]",
                          item.is_read ? "opacity-75" : ""
                        )}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex min-w-0 flex-1 items-start gap-2.5">
                            <span className={`mt-0.5 shrink-0 ${iconColor}`}>
                              {isUrgent ? (
                                <AlertTriangle className="h-4 w-4" />
                              ) : isEvent ? (
                                <CalendarDays className="h-4 w-4" />
                              ) : (
                                <Megaphone className="h-4 w-4" />
                              )}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                {!item.is_read && (
                                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                                )}
                                {item.pinned && (
                                  <Pin className="h-3 w-3 shrink-0 text-gold" />
                                )}
                                <span className="break-words text-[0.84rem] font-bold text-white">
                                  {item.title}
                                </span>
                              </div>
                              <div
                                className={`mt-0.5 text-[0.7rem] font-semibold tracking-[0.03em] ${catTextColor}`}
                              >
                                <span className="uppercase">{item.category}</span>
                                <span className="font-normal text-tl/65">
                                  {" "}
                                  by <strong className="text-white/85">{item.author || "Library Staff"}</strong>
                                </span>
                              </div>
                            </div>
                          </div>
                          <span className="shrink-0 whitespace-nowrap font-mono text-[0.68rem] text-white/45">
                            {formatRelativeTime(item.created_at)}
                          </span>
                        </div>

                        {item.body && (
                          <p className="mt-2 whitespace-pre-line break-words pl-6 text-[0.78rem] leading-relaxed text-tl/80">
                            {item.body}
                          </p>
                        )}

                        {!item.is_read && (
                          <div className="mt-2.5 flex justify-end pl-6">
                            <button
                              type="button"
                              onClick={() => handleMarkNotif("read", item.id)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-accent2/30 bg-accent2/10 px-2.5 py-1 text-[0.68rem] font-semibold text-accent2 transition hover:bg-accent2/20"
                            >
                              <Check className="h-3 w-3" /> Mark read
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              {/* Sticky Drawer Footer */}
              <div className="shrink-0 border-t border-white/10 bg-bg1/80 px-5 py-3.5 text-center">
                <Link
                  href="/user/notifications"
                  onClick={() => setNotifOpen(false)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-gold transition hover:underline"
                >
                  View Full Notifications &rarr;
                </Link>
              </div>
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      {fullBleed ? (
        <main id="main-content" tabIndex={-1} className="focus:outline-none">
          {children}
        </main>
      ) : (
        <main id="main-content" tabIndex={-1} className="mx-auto max-w-[1360px] px-4 pb-16 pt-[88px] focus:outline-none md:px-10">
          {children}
        </main>
      )}
    </div>
  );
}
