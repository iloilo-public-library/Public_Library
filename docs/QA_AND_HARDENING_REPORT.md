# QA, Accessibility, Performance, and Hardening Report

Project: Iloilo City Public Library Management System (Next.js 16 + Supabase PostgreSQL + Dropbox Storage + Gmail SMTP)
Branch: Neil
Prepared: December 4, 2026
Audience: DASMO Supervisors, Technical Reviewers, and Capstone Defense Panelists

## Executive Summary

Between December 3 and December 4, 2026, the library platform completed a full-stack quality assurance, accessibility, security, performance, and infrastructure hardening cycle covering 100 percent of all application routes. Every automated gate passes with zero failures: TypeScript strict type-checking, ESLint, 155 Vitest regression tests across 16 files, 158 Node unit tests across 25 files, 287 live API route and RBAC integration checks, and the 78-route production build.

In live Chrome DevTools Lighthouse, Performance, and Security audits, all 43 of 43 application routes (100 percent) are now verified live across all 4 entities: Public (8 of 8), Librarian (11 of 11), Admin (15 of 15), and Member (9 of 9). Out of 43 routes, 42 score 100 on Accessibility and 1 (/admin-settings) scores 96 due to 14x14 px login-heatmap buttons. Fixing a Content Security Policy block restored the embedded Google Map on /no_user_about and /user/about and lifted Best Practices from 92 to 100 on desktop and mobile. Removing an opacity-0 hero animation cut /no_user_about Largest Contentful Paint from 2,178 ms to 1,400 ms (35.7 percent faster). Live security verification confirmed HttpOnly SameSite=lax session cookies, 401 server-side rejection of replayed post-logout tokens on protected APIs, 403 rejection on missing or cross-origin CSRF Origin headers, strict role boundaries across 287 live probes, and verified CSP/HSTS/X-Frame-Options/no-store headers.

---

## 1. What Was Tested

### Automated Verification Suites
- TypeScript compiler verification: npx tsc --noEmit
- Static linting: npm run lint (ESLint across all TypeScript and React files)
- Regression test suite: npm test (16 Vitest files covering security headers, error mapping, SMTP and backup alerts, circulation integrity, UI/UX accessibility contracts, and shared ISBN identity)
- Unit test suite: 25 Node unit test files covering auth, admin mutations, inventory, borrowing, fines, renewals, calendar recurrence, and privacy rules
- Live API and RBAC integration suite: npm run verify:routes testing 287 endpoint, authentication, role boundary, CSRF origin, and validation probes against http://localhost:3000
- Production build verification: npm run build compiling and generating all 78 Next.js App Router pages and API routes
- Playwright automated accessibility scan: axe-core WCAG 2.1 AA tests on /, /login, and /browse

### Live Security, Session, and Infrastructure Verification
- Session cookie and logout replay test: inspected live Set-Cookie headers on POST /api/auth/login and GET /logout, confirmed zero client JavaScript visibility via cookieStore and document.cookie, and replayed the pre-logout cookie after logout against /api/admin/data, /api/backup, /api/auth/session, and /system-settings
- CSRF Origin enforcement: sent missing-Origin and cross-origin (https://evil.example) POST probes with an active admin cookie to /api/admin/data and /api/backup
- Live HTTP security header audit: inspected Content-Security-Policy, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Strict-Transport-Security, Permissions-Policy, Cache-Control, and Pragma across public and authenticated responses
- Automated and manual database backup: POST /api/backup generating compressed Supabase JSON backups to Dropbox and logging completion in backup_logs
- Transactional and alert email delivery: live Gmail SMTP handshake, backup completion notification, simulated backup failure alert to ALERT_RECIPIENT, and login OTP delivery
- File storage round trip: live Dropbox cover upload via POST /api/storage/upload, authenticated image fetch via /cover/[name], and verified file cleanup returning HTTP 404 after deletion
- Memory stability: 4 Chrome DevTools heap snapshots compared across 10 Admin modal and single-page navigation cycles

### Live Browser DevTools and SEO Coverage Across All 4 Entities

| Entity | Total Page Routes | Live Audited in Chrome DevTools | Accessibility 100 Routes | Remaining |
|---|---|---|---|---|
| Public (Unauthenticated) | 8 | 8 of 8 (100 percent) | 8 of 8 | 0 |
| Librarian Portal | 11 | 11 of 11 (100 percent) | 11 of 11 | 0 |
| Admin Portal | 15 | 15 of 15 (100 percent) plus heap profiling | 14 of 15 | 0 |
| Member Portal | 9 | 9 of 9 (100 percent) | 9 of 9 | 0 |
| Total Application | 43 | 43 of 43 (100 percent) | 42 of 43 (98 percent) | 0 |

---

## 2. Problems Found

### Security, Build, and Infrastructure Issues
1. Blocked Google Maps embed on About Us: next.config.ts omitted a frame-src rule in Content-Security-Policy, causing browsers to fall back to default-src self and block the Google Maps iframe on /no_user_about and /user/about. This produced console errors, DevTools Inspector issues, a blank map box, and a 92 Best Practices score.
2. Production build error on /api/public/books: exporting revalidate = 60 caused Next.js 16 to attempt static build-time prerendering on a route that reads request.url query parameters, triggering DYNAMIC_SERVER_USAGE errors that the catch block logged as HTTP 500.
3. Middleware latency and unconfigured cover proxies: repeated system-mode database lookups lacked request coalescing and timeout bounds, and unconfigured Dropbox environments emitted broken /cover/ URLs on public book listings.
4. No SMTP delivery or backup failure alerting: email transport relied solely on Resend without Gmail SMTP fallback, and backup job failures did not notify operations staff.
5. Security header and session-shell observations (tracked for future hardening): Permissions-Policy is not currently configured in next.config.ts; and on stale post-logout cookie replay, GET /system-settings serves the static HTML shell (200) because src/middleware.ts validates HMAC signature, role, and expiry without querying login_sessions, while all underlying APIs (/api/admin/data, /api/backup) fail closed with 401 and /api/auth/session returns authenticated: false.

### Accessibility, Performance, and UX Issues
6. Hero LCP hydration delay on /no_user_about: wrapping the above-the-fold h1 heading in an opacity-0 Framer Motion Reveal delayed paint by 1,702 ms out of 2,178 ms total LCP (78.1 percent render delay).
7. Missing main landmarks on recovery pages: /reset-password and /reset-pin used div containers instead of semantic main landmarks, failing Lighthouse landmark-one-main (98 Accessibility).
8. Fallback Home page titles and crawl rules: /no_user_about, /maintenance, /reset-password, /reset-pin, and /scan-qr inherited Home | Iloilo City Public Library instead of descriptive titles, and utility/auth routes lacked noindex directives.
9. Undersized touch targets and missing skip link: 30 interactive links and pills on /no_user_about plus buttons and links on /reset-password, /reset-pin, and /scan-qr measured 16 px to 40 px tall instead of the 44 px baseline, and /no_user_about lacked a Skip to main content link.
10. Staff portal contrast, headings, labels, CLS, and modal focus loss: bright dashboard chart bars used white text instead of dark ink; footer and legal modal copy used low-opacity text; calendar cover upload had an unlinked file input; several staff modals failed to restore keyboard focus to the opening button on Escape; and table loading skeletons shifted page layout.
11. Member portal avatar name mismatch, unlinked settings forms, and dialog focus loss: MemberShell failed Lighthouse label-content-name-mismatch across all 9 /user/* routes because the Account & Settings link used aria-label over visible initials; /user/settings contained 15 unlinked form inputs and 2 non-input label headings across Personal Details, Password & Security, and Preferences tabs (triggering 8 Chrome DevTools form issues); and BookDetailModal, BorrowRequestModal, and the Member Event detail dialog dropped focus to body on Escape.
12. Remaining Admin UI observations discovered in the 15/15 sweep: /admin-settings scored 96 Accessibility due to 104 14x14 px login-activity heatmap buttons in src/components/admin-settings/LoginActivityCard.tsx (lines 377 to 389) failing axe target-size (24x24 px); and /dashboard recorded 0.37 CLS during SWR card hydration.

### Automated Test Parity Issues
13. Stale unit and route test stubs: 8 Node unit test files lagged behind atomic RPC migrations 017 to 019, the shared ISBN policy, and the 500 PHP fine cap, while verify-routes.mjs lacked same-origin CSRF headers and DB-backed login_sessions records.

---

## 3. Fixes Applied

### Security, Build, and Backend Hardening
- CSP Google Maps support (next.config.ts, commit f2fc700): added frame-src 'self' https://www.google.com while keeping frame-ancestors 'none' and all existing security header tests passing.
- Dynamic public catalog API (src/app/api/public/books/route.ts, tests/regression/shared-isbn-identity.test.ts, commit ef03245): replaced static revalidate = 60 with dynamic = "force-dynamic", rethrew DYNAMIC_SERVER_USAGE bailouts, and preserved public CDN Cache-Control headers.
- Middleware and cover proxy hardening (src/middleware.ts, src/app/api/public/books/route.ts, commit 2631ddc): added in-flight lookup coalescing, a 5,000 ms timeout, 10 s TTL, bounded 30 s timeout-only stale grace, admin cache invalidation, and unconfigured cover guards.
- Gmail SMTP and backup alerts (src/lib/email/index.ts, src/lib/jobs/backup.ts, src/config/env.ts, .env.example, commit 7b94823): added Nodemailer SMTP transport with Resend fallback and non-blocking failure/completion alerts to ALERT_RECIPIENT.
- Test suite modernization (tests/unit/mock-rpc-helpers.mjs, 8 unit files, tests/integration/verify-routes.mjs, commit f92c9ad): aligned mocks with current RPCs and real session/CSRF checks without relaxing production security rules.

### Accessibility, Performance, and Frontend Polish
- Public hero LCP, skip link, landmarks, metadata, and 44 px targets (commit f2fc700): removed the hero Reveal wrapper on /no_user_about, added Skip to main content, replaced div wrappers with main on /reset-password and /reset-pin, created 5 public server layout.tsx metadata files with noindex rules on utility/auth routes, and raised interactive controls across public pages to at least 44 px.
- Librarian and Admin WCAG 2.1 AA fixes (14 files, commits 51859ad and 5800852): applied theme-aware dark ink on chart segments, promoted footer and section headings, linked calendar file inputs, synced document.title in StaffShell, stabilized loading skeletons, and implemented deterministic trigger focus restoration across AnnouncementModal, DeleteAnnouncementModal, AccountModals, LegalModal, AdminActionModals, admin/error-logs, and system-settings.
- Member Portal WCAG 2.1 AA and focus restoration fixes (MemberShell.tsx, user/settings/page.tsx, BookDetailModal.tsx, BorrowRequestModal.tsx, user/event/page.tsx): replaced the mismatching aria-label on the avatar link with an sr-only accessible label alongside decorative InitialsAvatar, added document title sync, linked all 15 unlinked settings inputs with htmlFor/id/name/aria-label and converted 2 non-input labels to h3 headings, and added Radix onOpenAutoFocus/onCloseAutoFocus trigger restoration to BookDetailModal, BorrowRequestModal, and the Member Event dialog.

---

## 4. Verified Before and After Results

### Automated Quality Gates

| Gate | Before Hardening | After Hardening | Status |
|---|---|---|---|
| TypeScript (npx tsc --noEmit) | Passing | 0 errors | Passed |
| ESLint (npm run lint) | Passing | 0 warnings, 0 errors | Passed |
| Vitest Regression Suite (npm test) | 148 tests | 155 of 155 passed (16 files) | Passed |
| Node Unit Test Suite | 19 failures across 8 stale files | 158 of 158 passed (25 files) | Passed |
| Live Route & RBAC Integration (verify:routes) | Blocked by missing CSRF/session setup | 287 of 287 passed, 0 leftover DB rows | Passed |
| Production Build (npm run build) | DYNAMIC_SERVER_USAGE error on /api/public/books | 78 of 78 routes clean, 0 errors | Passed |
| Admin SPA Heap Memory Check | Unverified | 0 application leaks across 10 cycles | Passed |

### Live Security and Session Verification

| Security Control | Live Verification Method | Verified Result |
|---|---|---|
| Session Cookie Flags | Set-Cookie on POST /api/auth/login + JS cookieStore/document.cookie | icpl_session sets Path=/, Max-Age=3600, HttpOnly, SameSite=lax (Secure enabled in production); JS visibility is empty |
| Logout Cookie Clear | GET /logout response headers | Returns 307 to /login with icpl_session=; Path=/; Max-Age=0; HttpOnly; SameSite=lax and Cache-Control private, no-store |
| Server Session Revocation | Replay exact pre-logout cookie after GET /logout | /api/admin/data and /api/backup return 401 Unauthorized; /api/auth/session returns authenticated: false |
| CSRF Origin Enforcement | POST /api/admin/data and POST /api/backup with missing or evil Origin | 4 of 4 probes rejected with HTTP 403 cross-origin error |
| Security Headers | Live headers on /no_user_about and /api/admin/data | CSP with frame-src Google Maps, X-Frame-Options DENY, X-Content-Type-Options nosniff, Referrer-Policy, HSTS, and admin no-store verified; Permissions-Policy not yet set |
| RBAC Role Boundaries | Unauthenticated probes + 287-check verify:routes suite | Unauthenticated /api/admin/data returns 401 and /system-settings returns 307 to /login; patron/librarian restricted probes return 403/307 |

### Live Browser Lighthouse, Performance, and Accessibility Before vs After

| Entity / Route | Metric | Before | After | Change |
|---|---|---|---|---|
| Public: /no_user_about (Desktop & Mobile) | Best Practices | 92 | 100 | +8 (0 CSP console errors) |
| Public: /no_user_about (Desktop Trace) | Largest Contentful Paint (LCP) | 2,178 ms | 1,400 ms | -778 ms (-35.7 percent) |
| Public: /no_user_about (Desktop Trace) | Element Render Delay | 1,702 ms | 959 ms | -743 ms (-43.7 percent) |
| Public: /no_user_about | Small Touch Targets (< 44 px) | 30 | 0 | -30 (100 percent resolved) |
| Public: /reset-password & /reset-pin | Accessibility | 98 | 100 | +2 (main landmark added) |
| Public: / and /browse | SEO Score | 91 | 100 | +9 |
| Librarian: All 11 Routes | Accessibility | 95 to 100 | 100 on all 11 | 11 of 11 at 100 |
| Admin: 14 of 15 Routes | Accessibility / Best Practices / SEO | 85 to 97 on initial 4; 10 newly audited | 100 / 100 / 100 on all 14 | 0 console errors; 5 modal Escape checks passed |
| Admin: /admin-settings | Accessibility / BP / SEO / Agentic | Newly audited | 96 / 100 / 100 / 100 | 14x14 px heatmap buttons tracked in roadmap |
| Member: All 9 Routes (/user/*) | Lighthouse Failed Audits (MemberShell mismatch) | 1 failed per route | 0 failed on 8 of 9 routes (51 to 53 passed, 100 A11y on all 9) | label-content-name-mismatch eliminated |
| Member: /user/settings (All 5 Tabs) | Orphaned Form Inputs & DevTools Issues | 15 orphaned inputs, 8 DevTools issues | 0 orphaned inputs, 0 DevTools issues | 100 percent resolved |
| Member: /user/browse & /user/home | Modal & Drawer Escape Focus Restoration | BookDetailModal dropped to BODY | BookDetailModal & Notifications Drawer restore trigger | Verified live |

Notes:
- On /reset-password and /reset-pin, Lighthouse intentionally reports SEO 60 because meta robots content="noindex, nofollow" blocks search engines from indexing account recovery pages.
- On /librarian/books and /user/browse, Best Practices reports 96 solely due to one orphaned development database cover reference (/cover/143e849ac3dc4f18aa973fccae58d1b0.jpg returning 404).

---

## 5. Remaining Optional Polish Roadmap

All 43 of 43 routes across all 4 entities are live-verified. The following targeted polish items are optional next improvements:

1. Admin Settings heatmap target-size fix: update the 14x14 px login-activity cells in src/components/admin-settings/LoginActivityCard.tsx (lines 377 to 389) so /admin-settings rises from 96 to 100 Accessibility (making all 43 of 43 routes 100 Accessibility).
2. Optional security header and Dashboard CLS polish: add a Permissions-Policy header in next.config.ts, stabilize SWR card heights on /dashboard to reduce 0.37 CLS, and optionally add a DB session check on sensitive HTML routes if immediate HTML-shell redirect after logout replay is desired.
3. Technical SEO additions for public discovery: add robots.ts, sitemap.ts, manifest.ts, metadataBase, Open Graph metadata, and canonical URLs for public landing and catalog pages.
4. Dev database media cleanup: replace or remove the orphaned book cover reference /cover/143e849ac3dc4f18aa973fccae58d1b0.jpg in the development database so /librarian/books and /user/browse reach 100 Best Practices.
