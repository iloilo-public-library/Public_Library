# QA, Accessibility, Performance, and Hardening Report

Project: Iloilo City Public Library Management System (Next.js 16 + Supabase PostgreSQL + Dropbox Storage + Gmail SMTP)
Branch: Neil
Prepared: December 4, 2026
Audience: DASMO Supervisors, Technical Reviewers, and Capstone Defense Panelists

## Executive Summary

Between December 3 and December 4, 2026, the library platform passed a full-stack quality assurance, accessibility, security, performance, and infrastructure hardening cycle. Every automated gate passes with zero failures: TypeScript strict type-checking, ESLint, 155 Vitest regression tests across 16 files, 158 Node unit tests across 25 files, 287 live API route integration checks, and the 78-route production build.

In live browser audits using Chrome DevTools Lighthouse and Performance traces, all 8 Public routes and all 11 Librarian routes now achieve 100 on Accessibility. Fixing a Content Security Policy block restored the embedded Google Map on the About Us page and lifted Best Practices from 92 to 100. Removing an initial hidden-opacity animation on the About Us hero heading cut Largest Contentful Paint from 2,178 ms to 1,400 ms, a 35.7 percent load-time improvement.

---

## 1. What Was Tested

### Automated Verification Suites
- TypeScript compiler verification: npx tsc --noEmit
- Static linting: npm run lint (ESLint across all TypeScript and React files)
- Regression test suite: npm test (16 Vitest files covering security headers, error mapping, SMTP and backup alerts, circulation integrity, UI/UX accessibility contracts, and shared ISBN identity)
- Unit test suite: 25 Node unit test files covering auth, admin mutations, inventory, borrowing, fines, renewals, calendar recurrence, and privacy rules
- Live API integration suite: npm run verify:routes testing 287 endpoint, authentication, CSRF origin, and validation probes
- Production build verification: npm run build compiling and generating all 78 Next.js App Router pages and API routes
- Playwright automated accessibility scan: axe-core WCAG 2.1 AA tests on /, /login, and /browse

### Live Infrastructure Verification
- Automated and manual database backup: POST /api/backup generating compressed Supabase JSON backups to Dropbox and logging completion in backup_logs
- Transactional and alert email delivery: live Gmail SMTP handshake, backup completion notification, simulated backup failure alert to ALERT_RECIPIENT, and login OTP delivery
- File storage round trip: live Dropbox cover upload via POST /api/storage/upload, authenticated image fetch via /cover/[name], and verified file cleanup returning HTTP 404 after deletion
- Memory stability: 4 Chrome DevTools heap snapshots compared across 10 Admin modal and single-page navigation cycles

### Live Browser DevTools and SEO Coverage Across All 4 Entities

| Entity | Total Page Routes | Live Audited in Chrome DevTools | Remaining for Next Pass |
|---|---|---|---|
| Public (Unauthenticated) | 8 | 8 of 8 (100 percent) | 0 |
| Librarian Portal | 11 | 11 of 11 (100 percent) | 0 |
| Admin Portal | 15 | 4 of 15 (27 percent) plus heap profiling | 11 |
| Member Portal | 9 | 0 of 9 (0 percent) | 9 |
| Total Application | 43 | 23 of 43 (53 percent) | 20 |

---

## 2. Problems Found

### Security, Build, and Infrastructure Issues
1. Blocked Google Maps embed on About Us: next.config.ts omitted a frame-src rule in Content-Security-Policy, so browsers fell back to default-src self and blocked the Google Maps iframe on /no_user_about. This produced console errors, DevTools Inspector issues, a blank map box, and a 92 Best Practices score.
2. Production build error on /api/public/books: exporting revalidate = 60 caused Next.js 16 to attempt static build-time prerendering on a route that reads request.url query parameters, triggering DYNAMIC_SERVER_USAGE errors that the catch block logged as HTTP 500.
3. Middleware latency and missing-storage resilience: repeated system-mode database lookups lacked request coalescing and timeout bounds, and unconfigured Dropbox environments emitted broken /cover/ URLs on public book listings.
4. No SMTP delivery or backup failure alerting: email transport relied solely on Resend without Gmail SMTP fallback, and backup job failures did not notify operations staff.

### Accessibility, Performance, and UX Issues
5. Hero LCP hydration delay on /no_user_about: wrapping the above-the-fold h1 heading in an opacity-0 Framer Motion Reveal delayed paint by 1,702 ms out of 2,178 ms total LCP (78.1 percent render delay).
6. Missing main landmarks on recovery pages: /reset-password and /reset-pin used div containers instead of semantic main landmarks, failing Lighthouse landmark-one-main (98 Accessibility).
7. Fallback Home page titles and crawl rules: /no_user_about, /maintenance, /reset-password, /reset-pin, and /scan-qr inherited Home | Iloilo City Public Library instead of descriptive titles, and utility/auth routes lacked noindex directives.
8. Undersized touch targets and missing skip link: 30 interactive links and pills on /no_user_about plus buttons and links on /reset-password, /reset-pin, and /scan-qr measured 16 px to 40 px tall instead of the 44 px accessibility baseline, and /no_user_about lacked a Skip to main content link.
9. Staff portal contrast, headings, labels, CLS, and modal focus loss: bright dashboard chart bars used white text instead of dark ink; footer and legal modal copy used low-opacity text; calendar cover upload had an unlinked file input; several staff modals failed to restore keyboard focus to the opening button on Escape; and table loading skeletons shifted page layout.

### Automated Test Parity Issues
10. Stale unit and route test stubs: 8 Node unit test files lagged behind atomic RPC migrations 017 to 019, the shared ISBN policy, and the 500 PHP fine cap, while verify-routes.mjs lacked same-origin CSRF headers and DB-backed login_sessions records.

---

## 3. Fixes Applied

### Security, Build, and Backend Hardening
- CSP Google Maps support (next.config.ts): added frame-src 'self' https://www.google.com while keeping frame-ancestors 'none' and all existing security header tests passing.
- Dynamic public catalog API (src/app/api/public/books/route.ts, tests/regression/shared-isbn-identity.test.ts, commit ef03245): replaced static revalidate = 60 with dynamic = "force-dynamic", rethrew DYNAMIC_SERVER_USAGE bailouts, and preserved public CDN Cache-Control headers.
- Middleware and cover proxy hardening (src/middleware.ts, src/app/api/public/books/route.ts, commit 2631ddc): added in-flight lookup coalescing, a 5,000 ms timeout, 10 s TTL, bounded 30 s timeout-only stale grace, admin cache invalidation, and unconfigured cover guards.
- Gmail SMTP and backup alerts (src/lib/email/index.ts, src/lib/jobs/backup.ts, src/config/env.ts, .env.example, commit 7b94823): added Nodemailer SMTP transport with Resend fallback and non-blocking failure/completion alerts to ALERT_RECIPIENT.
- Test suite modernization (tests/unit/mock-rpc-helpers.mjs, 8 unit files, tests/integration/verify-routes.mjs, commit f92c9ad): aligned mocks with current RPCs and real session/CSRF checks without relaxing production security rules.

### Accessibility, Performance, and Frontend Polish
- Public hero LCP and skip link (src/components/landing/AboutUsContent.tsx, src/app/(public)/no_user_about/page.tsx): rendered the above-the-fold hero heading immediately at full opacity and added an accessible Skip to main content anchor targeting #main-content.
- Recovery page landmarks (src/app/(public)/reset-password/page.tsx, src/app/(public)/reset-pin/page.tsx): replaced outer div wrappers with semantic main elements.
- Route metadata and robots rules (5 new server layout.tsx files under src/app/(public)/): assigned dedicated titles to About Us, Maintenance, Reset Password, Reset Security PIN, and QR Code Login, with robots noindex and nofollow on the 4 utility and authentication routes.
- 44 px minimum touch targets (AboutUsContent.tsx, PublicTopbar.tsx, PublicFooter.tsx, reset-password/page.tsx, reset-pin/page.tsx, scan-qr/page.tsx): increased interactive links, pills, inputs, tabs, and icon buttons to at least 44 px height and width.
- Librarian and Admin WCAG 2.1 AA fixes (14 files, commits 51859ad and 5800852): applied theme-aware dark ink on chart segments, promoted footer and section headings, linked calendar file inputs, synced document.title in StaffShell, stabilized loading skeletons, and implemented deterministic trigger focus restoration across AnnouncementModal, DeleteAnnouncementModal, AccountModals, LegalModal, AdminActionModals, admin/error-logs, and system-settings.

---

## 4. Verified Before and After Results

### Automated Quality Gates

| Gate | Before Hardening | After Hardening | Status |
|---|---|---|---|
| TypeScript (npx tsc --noEmit) | Passing | 0 errors | Passed |
| ESLint (npm run lint) | Passing | 0 warnings, 0 errors | Passed |
| Vitest Regression Suite (npm test) | 148 tests | 155 of 155 passed (16 files) | Passed |
| Node Unit Test Suite | 19 failures across 8 stale files | 158 of 158 passed (25 files) | Passed |
| Live Route Integration (verify:routes) | Blocked by missing CSRF/session setup | 287 of 287 passed, 0 leftover DB rows | Passed |
| Production Build (npm run build) | DYNAMIC_SERVER_USAGE error on /api/public/books | 78 of 78 routes clean, 0 errors | Passed |
| Admin SPA Heap Memory Check | Unverified | 0 application leaks across 10 cycles | Passed |

### Live Browser Lighthouse and Performance Before vs After

| Route | Metric | Before | After | Change |
|---|---|---|---|---|
| /no_user_about (Desktop & Mobile) | Best Practices | 92 | 100 | +8 (0 CSP console errors) |
| /no_user_about (Desktop Trace) | Largest Contentful Paint (LCP) | 2,178 ms | 1,400 ms | -778 ms (-35.7 percent) |
| /no_user_about (Desktop Trace) | Element Render Delay | 1,702 ms | 959 ms | -743 ms (-43.7 percent) |
| /no_user_about | Small Touch Targets (< 44 px) | 30 | 0 | -30 (100 percent resolved) |
| /reset-password (Desktop & Mobile) | Accessibility | 98 | 100 | +2 (main landmark added) |
| /reset-pin (Desktop & Mobile) | Accessibility | 98 | 100 | +2 (main landmark added) |
| / and /browse | SEO Score | 91 | 100 | +9 |
| /librarian/home | Accessibility | 96 | 100 | +4 |
| /librarian/dashboard | Accessibility | 97 | 100 | +3 |
| /librarian/inventory | Accessibility / Agentic CLS | 97 / 75 | 100 / 100 | +3 / +25 |
| /librarian/records-returns | Accessibility | 95 | 100 | +5 |
| /librarian/account-requests | Accessibility | 95 | 100 | +5 |
| /librarian/announcements | Accessibility | 95 | 100 | +5 |
| /librarian/calendar | Accessibility | 97 | 100 | +3 |
| /librarian/users | Accessibility | 97 | 100 | +3 |
| /librarian/books | Accessibility | 97 | 100 | +3 |
| /librarian/library-cards | Accessibility | 97 | 100 | +3 |
| /admin/books, /inventory, /library-cards, /records-returns | Accessibility | 85 to 97 | 100 | All 4 at 100 |

Note on /reset-password and /reset-pin Lighthouse SEO score: Lighthouse intentionally reports SEO 60 when a page declares meta robots content="noindex, nofollow". This confirms search engines will not index password or PIN recovery pages while all other SEO checks pass.

---

## 5. Remaining Coverage Roadmap

The following areas are clear next steps if additional browser QA cycles are scheduled:

1. Member Portal live Chrome DevTools sweep: audit all 9 authenticated member routes (/user/home, /user/browse, /user/borrowed, /user/borrow-history, /user/event, /user/notifications, /user/about, /user/edit_profile, /user/settings).
2. Remaining Admin Portal live Chrome DevTools sweep: run authenticated Lighthouse checks on the remaining 11 admin routes (/admin/home, /dashboard, /admin/account-requests, /admin/admins, /admin/announcements, /admin/calendar, /admin/error-logs, /admin/librarians, /admin/users, /admin-settings, /system-settings).
3. Technical SEO additions for public discovery: add robots.ts, sitemap.ts, manifest.ts, metadataBase, Open Graph metadata, and canonical URLs for public landing and catalog pages.
4. Dev database media cleanup: replace or remove the orphaned book cover reference /cover/143e849ac3dc4f18aa973fccae58d1b0.jpg in the development database so /librarian/books reaches 100 Best Practices (currently 96 due to that single missing cover asset).
