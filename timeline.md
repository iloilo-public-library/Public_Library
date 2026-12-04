# Project Development Timeline

- **Project:** Iloilo Public Library Management System (`library-management-system-v3`)
- **Start Date:** November 21, 2026
- **Stack:** Next.js App Router (TypeScript), Supabase PostgreSQL, Dropbox Storage, Resend Email

## Branch: tony@dev

**Author:** `antzyyy123`

### Activities Completed

#### November 21, 2026
- Cleaned up tracked `.pyc` and `tsconfig.tsbuildinfo` files, updated `.gitignore`, added `INTEGRATION_PLAN.md`, and tagged the `pre-migration` baseline. (`b3f42cb`)
- Restructured the repository by moving Flask to `legacy-flask/`, consolidating `public/` assets, grouping Next.js routes, and splitting data access into `src/repositories/`. (`7701fea`)
- Built the layered architecture (`config`, `services`, `validators`, `middleware`, `rbac`, `audit`), confirmed Supabase PostgreSQL as the single source of truth, removed legacy MySQL scripts, and set up `timeline.md`. (`7701fea`, `9576691`, `64af6f5`)
- Ported all 11 Librarian pages with role-aware staff navigation and renewal-only RBAC. (`3ea1757`)
- Added Resend email, password/PIN reset, QR login, Dropbox uploads and `/cover/[name]`, automated Supabase-to-Dropbox backups with daily cron, and `/user/settings`. (`3ea1757`)
- Removed the Flask bridge and rewrites, added the 54-route verification suite, and completed the standalone Next.js cutover while keeping `legacy-flask/` archived. (`3ea1757`)
- Restored the legacy About Us content on public and member pages, along with the legacy admin sidebar, topbar, footer, Admin Settings, and System Settings. (`e8d317c`, `6450e65`)

#### November 22, 2026
- Simplified `timeline.md` into a branch-separated summary, set up the AI rules system (`rules/`), and added pointer instructions to `AGENTS.md`. (`e32a18f`, `46ec48f`, `5c705e3`)
- Redesigned `/login` with the top-bar Log In/Sign Up nav, non-overlapping hologram projector funnel, small Baybayin book (`Noto_Sans_Tagalog`), CSS 3D book-opening intro & 3-page riffle flip transitions (`useBookFlip.ts`), reused landing-page floating 3D props, and `PhysicsLamp` while preserving all auth logic and `SignupWizard`. (`d20b571`)
- Removed the `/login` book, Baybayin font/text, hologram effects, and page-flip hook, enlarged the translucent navy + gold-bordered auth card (`AuthCard.tsx`), moved the lamp and floating props into the sliding hero panel, removed in-card tabs, and added the CSS swap/roll/expand/float-label/shake/morph animations. (`05689ed`)
- Restored the legacy standalone two-column Admin Settings layout (`100dvh`, fixed left sidebar with mobile drawer, sticky topbar, search, Overview with full Login Activity tiles, GitHub-style heatmap, Last 7 days bar chart, and Recent sessions list, Personal Details, Password & Security, and Appearance), hardened backend Zod/PIN/session queries (fixing the Zod v4 `nullableIdSchema` mutation bug), and enabled all 3 themes and 3 languages. (`e2740fb`)

#### November 23, 2026
- Restored the legacy Admin Announcements Board layout inside `StaffShell` with stat cards, category filter pills, live search, pinned/all card grids with read-more expand, accessible Create/Edit and Delete modals, live preview, and wired the live `"Send To"` member picker + recipient badges. (`ba807cd`)
- Added backend "Send To" recipient support for admin announcements (`target_user_id` Zod validation, active-member check, staff-only `target_user_name`, member notification privacy enforcement, audit logging of recipient ID, and minimal `GET /api/admin/users?role=member` picker mode). (`ba807cd`)
- Restored the legacy Admin Dashboard (`Library Dashboard`) with 7 animated KPI cards, hand-built accessible SVG/CSS charts (`Users by Role`, `Online Status`, `Books Added`), `Collection Condition` health meter, `Alerts & Attention` panel, and `Book Availability Snapshot` table without touching backend files. (`ba807cd`)
- Restored the legacy Admin Management, Librarian Management, and User Management pages via one shared `AccountManagementView` component with stat cards, debounced search, status filter pills, sortable columns, pagination, accessible Add/Reset/Confirm/5-tab View Details modals (including protected Valid ID preview), and self-delete protection. (`ba807cd`)
- Restored the legacy Admin Account Requests page (`src/app/(staff)/admin/account-requests/page.tsx`) with 6 stat cards, category section switcher (`New Signups`, `Card Renewals`, `Deactivation / Deletion`), status filter pills, debounced search, colored-strip request cards, 2-tab Detail modal with protected Valid ID preview (`/api/admin/valid-id/[userId]`), and focus-trapped Approve/Reject/Delete confirmation modals without affecting `/librarian/account-requests`. (`ba807cd`)
- Removed the admin top bar navigation (`StaffTopbar`) from `StaffShell` (admin role only) and `/dashboard`, adjusted main top spacing, and kept a mobile-only menu button for opening the sidebar on small screens. (`ba807cd`)
- Restored the legacy Admin Home page (`src/app/(staff)/admin/home/page.tsx`) with Hero Option B, the interactive Holographic Guardian Eagle SVG scene with 6 orbiting Next.js shortcuts + Pause/Play orbit toggle + eye-tracking, floating Pending Account Requests alert card, 4 quick-action cards, and 3-metric catalog summary row wired to `GET /api/dashboard/stats`. (`ba807cd`)
- Restored the legacy Admin Event Calendar page (`src/app/(staff)/admin/calendar/page.tsx`) with a pure CSS Grid + `Intl`/`Date` Asia/Manila calendar engine (`Month`/`Week`/`Day`/`List` views, keyboard arrow/PageUp/PageDown/Enter nav, URL hash sync, mobile compact strip + agenda), 3 header stat chips, 5-category legend filter with icons, `Events Summary` + `Next Upcoming Events`, and focus-trapped Add/Edit/Detail/Delete modals. (`ba807cd`)
- Added full Event Calendar backend support (migrations `005`–`007`, pure recurrence engine `src/lib/calendar/recurrence.ts` with 7 Node unit tests, range-filtered/expanded `events` & `event_categories` repository, hardened 2 MB magic-byte/EXIF-stripped Dropbox event cover upload + `/cover/events/[name]` serving + cleanup, and `CRON_SECRET`-protected `GET /api/cron/event-reminders` in `vercel.json`) and wired the entire Admin Event Calendar UI end-to-end. (`ba807cd`)
- Restored the legacy Admin Borrowing Form (`src/app/(staff)/admin/library-cards/page.tsx`) and Borrow History (`src/app/(staff)/admin/records-returns/page.tsx`) pages via `src/components/circulation/*` with Member/Borrower tabs, keyboard-accessible `role="combobox"` member & book/ISBN barcode pickers, stock validation, confirmation modal + printable receipt, 4 circulation stat cards, `All Records`/`Return History` tabs, Overdue/date-range filters, CSV export, mobile stacked cards, polished button variants, and focus-trapped View/Return/Edit/Delete modals. (`ba807cd`)
- Restored Librarian Batch 1 pages and shell (`StaffSidebar` `LIBRARIAN_NAV`, `LibrarianFooter`, Librarian Home with `OwlHeroVisual`, Librarian Dashboard with `TopCategoriesCard` and shared chart/inventory cards, and Librarian Settings reusing `admin-settings` components with `role="librarian"`). (`d92fefb`)
- Removed `StaffTopbar` from `StaffShell` for both admin and librarian roles, added role-scoped pending `Account Requests` badges into `StaffSidebar`, removed the theme toggle from `StaffSidebar` and `/login`, and added a 44px mobile menu button with focus-trapped/Esc-closable slide-in drawer. (`d92fefb`)
- Restored the legacy Librarian Announcements Board page (`src/app/(staff)/librarian/announcements/page.tsx`) reusing role-configurable `AnnouncementCard`, `AnnouncementModal` (upgraded `Send To` picker with `role="combobox"` keyboard navigation), and `DeleteAnnouncementModal` with 300ms debounced search and category filters. (`d92fefb`)
- Replaced the Librarian Event Calendar page (`src/app/(staff)/librarian/calendar/page.tsx`) with the shared role-configurable `EventCalendarView`, `CalendarGrid`, and `CalendarModals` (`canManageCategories={false}` per backend RBAC, keeping the legacy librarian subtitle). (`d92fefb`)
- Replaced the Librarian Borrowing Form (`src/app/(staff)/librarian/library-cards/page.tsx`) and Borrow History (`src/app/(staff)/librarian/records-returns/page.tsx`) pages with the shared role-configurable `BorrowingFormView`, `BorrowHistoryView`, and `BorrowHistoryModals` components enforcing read-only patron contact privacy, accession/ISBN barcode scanning, and focus-trapped confirmation modals. (`d92fefb`)
- Restored the legacy Librarian Account Requests page (`src/app/(staff)/librarian/account-requests/page.tsx`) via role-configurable `AccountRequestsView`, `RequestCard`, `RequestDetailModal`, and `ActionModals` (`requestTypes={["renew"]}`, `canViewValidId={false}`) and fixed the `StaffSidebar` librarian renewal badge filter. (`d92fefb`)

#### November 25, 2026
- Integrated and hardened the Batch 1 Admin backend (`auth` & `session` foundation, Admin Settings & Login Activity, Admin Dashboard, and Admin Home) with `route -> service -> repository` layering, strict `.strict()` Zod validators, shared server + repository RBAC guards with 60s throttled `login_sessions` heartbeats, table-backed abuse rate limiting (`010_batch1_auth_rate_limits_and_indexes.sql`), `Asia/Manila` dashboard day boundaries, scrubbed audit logging, unit tests, and 87-route integration verification. (`d92fefb`)

#### November 26, 2026
- Integrated the remaining `legacy-flask/routes/admin_routes.py` backend modules (`books`, `inventory`, `users`/`librarians`/`admins`, `account_requests`, `library_cards`, `returns`, `announcements`, `system_settings`, `/api/admin/users`, and `/api/admin/valid-id/[userId]`) into Node.js/Next.js with Zod validation, duplicate ISBN conflict checks, cascade account cleanup, registration decision emails (`sendRegistrationDecisionEmail`), Fernet decrypted search fallback, multi-book & partial-item return circulation support, Dropbox card-photo cleanup, and repository-level RBAC guards. (`a509952`)
- Completed and unit-tested Batch 2 admin and librarian account management plus account-request backend hardening with role-scoped account mutations, strict Zod payloads, repository-backed `/api/admin/users`, encrypted search fallback, and database-error propagation. (`29d557f`)
- Completed and verified Batch 3 backend hardening for targeted announcements ("Send To" privacy, picker mode, and audit logging) and the Event Calendar (range loading, categories, Dropbox cover uploads, recurrence splitting, and `CRON_SECRET` event reminders). (`f4ec56a`)

#### November 29, 2026
- Merged the `Neil` branch (printable library card, atomic return RPC, and regression test suite) into `tony@dev`, resolving conflicts in `next.config.ts`, the circulation modals/view, and `library-cards.ts` by keeping both features and failing closed on the atomic borrow/return RPCs. (`5a38f6e`)

#### December 1, 2026
- Added a shared `InitialsAvatar` component and Unicode-safe `getInitials` helper (with unit tests) and wired it into `MemberShell` and `/user/settings` so member avatars display uppercase first-and-last-name initials instead of static icons. (`9453450`)
- Added accessible per-card Renew and Details modals to the member Borrowed Books page (`/user/borrowed`) matching legacy behavior with API-driven eligibility states and Asia/Manila dates. (`9453450`)
- Added strict book cover upload rules (`book-covers` 2 MB / 1600px / EXIF stripping / cleanup on replace and delete) and wired a shared `BookCoverField` and table cover thumbnails into Add Book, Edit Book, and staff book management pages. (`9453450`)
- Restored the scripted LIRA Customer Service assistant (`POST /api/user/assistant` and `CustomerServicePanel`) in `/user/settings` with policy-synced replies, member-scoped lookups, and rate-limited staff email escalation. (`9453450`)

#### December 2, 2026
- Completed and verified Batch 4 backend hardening for Books, Inventory copy-level tracking, atomic circulation borrowing/returns/renewals/fines (`011_circulation_rules.sql`), emergency lockdown/maintenance enforcement, and idempotent rate-limited backups/restore validation. (`f4ec56a`)

#### December 3, 2026
- Fixed the signed-in `"Member Login"` bug in `BookDetailModal` and `/user/browse`, migrated canonical book identity from ISBN to `books.id` with optional checksum-validated ISBNs (`012_book_id_identity.sql`), and verified all 57 unit tests and 161 route checks. (`f4ec56a`)
- Converted the 30-table Supabase PostgreSQL schema (`supabase_schema.sql`) to MariaDB 10.4 InnoDB/`utf8mb4` for XAMPP (`mariadb_schema.sql`) with all 46 foreign keys moved to `ALTER TABLE` statements and documented unsupported triggers, RLS policies, expression/GIN/partial indexes, and InnoDB key alignments in `CONVERSION_NOTES.md`. (uncommitted)

#### December 4, 2026
- Moved the server-side Supabase client into `src/lib/db/supabase.ts` with a one-line re-export in `src/lib/supabase/server.ts`, added and live-tested the lazy `mysql2/promise` pool helper in `src/lib/db/mysql.ts` against `iloilo_public_library_db` (30 tables on `10.4.32-MariaDB`) with optional `DB_*` placeholders in `.env.example`, and switched the active database to MySQL via `src/lib/db/mysql-adapter.ts` (`DB_DRIVER=mysql`, 5 transactional RPC ports, Edge middleware bypass, and `env.ts` validation). (`677426a`)
- Added the `Security Alerts` admin sidebar tab and search index entry in `StaffSidebar` and built the `/admin/security-alerts` UI page with mock `security_alerts` and `blocked_ips` datasets, KPI summary cards, search/type/severity/status filters, an inspect dialog, and disabled backend controls labeled `"Not available yet"`. (`677426a`)
- Implemented end-to-end Security Alerts detection, admin APIs, retention cron, and live UI: added `026_security_alerts.sql` and `scripts/mariadb_026_security_alerts.sql`, built `src/lib/security/` (brute-force, SQLi, XSS, DDoS, 10-minute deduplication, blocked-IP cache, and `high`/`critical` email notifications), Zod validators, `security-alerts` repository/service with `audit_logs`, `/api/admin/security-alerts*` and `/api/cron/security-alerts-retention`, middleware and auth/public route hooks, `scripts/simulate-attacks.mjs`, unit/regression tests, and live SWR-polled `/admin/security-alerts` UI with `StaffSidebar` critical-alert badge. (`677426a`)
- Fixed brute-force and DDoS alert persistence by hooking `400` CAPTCHA/login failures into `recordFailedAuthAttempt`, routing `/api/public/books`, `/api/auth/login`, and `/api/auth/verify-pin` DDoS checks through Node `inspectRequestSecurity`, and matching `loginSchema` in `scripts/simulate-attacks.mjs`. (`677426a`)
- Normalized client IP capture across `getClientIp` and `getEdgeClientIp` (`normalizeClientIp` in `src/lib/security/detector.ts`) to resolve `cf-connecting-ip` / `x-vercel-forwarded-for` / `x-real-ip` / `x-forwarded-for`, strip `::ffff:` prefixes, and map IPv6 loopback (`::1`) to `127.0.0.1`. (`677426a`)
- Added a `Security Alert Backup` tab to `src/app/(staff)/system-settings/page.tsx` with live `security_alerts` and `blocked_ips` scope counts, JSON/CSV log backup export downloads, 90-day retention summary, and a disabled Dropbox snapshot button labeled `"Not available yet"`. (`677426a`)

### Git Commit History

| Date | Time | Commit | Message |
|---|---|---|---|
| 2026-11-21 | 09:45:53 +0800 | `b3f42cb` | `chore: pre-migration cleanup, ignore generated files` |
| 2026-11-21 | 13:45:58 +0800 | `7701fea` | `feat: complete Phase 2 restructure and Phase 3 layered architecture skeleton` |
| 2026-11-21 | 13:47:48 +0800 | `9576691` | `docs: record Phase 2 and Phase 3 commit in timeline.md` |
| 2026-11-21 | 19:05:56 +0800 | `3ea1757` | `feat: complete Phases 4-6 (librarian module, auth/storage/backup/settings, standalone Next.js cutover)` |
| 2026-11-21 | 19:06:48 +0800 | `64af6f5` | `docs: record Phase 4-6 commit in timeline.md` |
| 2026-11-21 | 19:39:33 +0800 | `e8d317c` | `content: restore old About Us content (landing and member side)` |
| 2026-11-21 | 20:04:32 +0800 | `6450e65` | `content: restore legacy admin layout, admin settings, and system settings` |
| 2026-11-22 | 14:09:59 +0800 | `e32a18f` | `docs: simplify timeline.md and separate by branch` |
| 2026-11-22 | 14:21:07 +0800 | `46ec48f` | `chore: add AI rules system and AGENTS.md pointer` |
| 2026-11-22 | 14:22:11 +0800 | `5c705e3` | `docs: record AI rules system commit in timeline.md` |
| 2026-11-22 | 17:25:19 +0800 | `d20b571` | `feat(login): add hologram projector layout, Baybayin 3D book flip, PhysicsLamp, and shared floating props` |
| 2026-11-22 | 17:59:21 +0800 | `05689ed` | `feat(login): remove book/hologram, enlarge gold auth card, add swap/roll/morph animations, and move lamp with hero` |
| 2026-11-22 | 19:02 | `e2740fb` | `feat(admin-settings): restore legacy layout, login activity, 3 themes/languages, and fix Zod v4 mutations` |
| 2026-11-23 | 11:37:28 +0800 | `ba807cd` | `feat(admin): restore announcements, dashboard, accounts, requests, home, calendar, and circulation pages` |
| 2026-11-25 | 22:37 | `d92fefb` | `feat: restore librarian pages and integrate batch 1 admin auth, settings, and dashboard backend` |
| 2026-11-26 | 07:57 | `a509952` | `feat(backend): integrate remaining admin backend modules, circulation, and rbac guards` |
| 2026-11-26 | 09:34 | `29d557f` | `feat(backend): batch 2 account management and account requests` |
| 2026-11-26 | 21:48 | `f4ec56a` | `feat: complete batch 3-4 backend, member login fix, and book id identity` |
| 2026-11-29 | 22:37 | `5a38f6e` | `Merge branch 'Neil' into tony@dev` |
| 2026-12-01 | 20:59 | `9453450` | `feat(library): add member initials avatar, borrowed renewals/details, book covers, and LIRA assistant` |
| 2026-12-04 | 12:46 | `677426a` | `feat(security): add security alerts detection, admin APIs, live UI, and alert backup tab` |




















===============================================================================================
## Branch: Neil

**Author:** `Neil Mar De Asis`

### Activities Completed

#### November 21, 2026
- Normalized the database schema (`004_schema_normalization.sql`) with copy-level inventory (`book_copies`), condition filtering, B-Tree and `pg_trgm` GIN indexes, and missing foreign keys. (`92845ef`)
- Upgraded `/browse` search, converted `/login` to a civic split-screen layout, and compacted the 3-step `SignupWizard`. (`92845ef`)
- Merged `tony@dev` updates into `Neil` while preserving copy-level inventory, selective encryption, and the split-screen `/login` page. (`cb4b99f`, `05baf45`)
- Built live Member APIs (`/api/user/*`), Auth MFA and CAPTCHA APIs (`/api/auth/verify-*`, `resend-otp`), and Staff Utility APIs (`/api/staff/appearance`, `/api/admin/users`). (`1a7fb3f`)
- Completed the final helper parity audit and marked 100% of `MIGRATION.md` as done in Next.js. (`1a7fb3f`)

#### November 23, 2026
- Unified member navigation, added missing admin sidebar links, removed developer jargon across UI routes, authored `docs/PROJECT_OVERVIEW.md`, and merged `origin/tony@dev` into `Neil`. (`dfafb8f`, `a572c77`)
- Seeded and normalized the `anthonyojera47@gmail.com` admin account (`008_seed_admin_account.sql`) and updated `/api/auth/login`, `/api/auth/reset-password`, and `/api/auth/reset-pin` to match both `username` and `email_display`. (`b86e840`)
- Displayed `Book ID` (`book_id` / `#<id>`) across the Admin and Librarian Inventory tables, Book Management tables, Borrowing Form book picker, and Borrow History views to distinguish books with identical titles. (`b86e840`)
- Added `src/types/inventory.ts` (`CopyCondition`, `CirculationStatus`, `BookCopyRecord`, `BookWithInventoryRow`, `AddBookWithCopiesInput`) and `src/components/admin/AddBookModal.tsx` with a cohesive two-section layout, ISBN metadata lookup, copy stepper, and live accession barcode chip preview (`C001…C00N`) wired into `AdminActionModals.tsx`. (`b86e840`)
- Upgraded `lookupByIsbn` in `/api/admin/data` to strip ISBN hyphens, match exact `industryIdentifiers`, merge Google Books and Open Library subjects, filter out internal Open Library tags (`series:...`, `Accessible book`, etc.), and auto-fill both `category` and `class`/`genre`. (`b86e840`)
- Added `Destroyed` copy condition support (`009_destroyed_condition_and_catalog_code.sql`, `books.ts`, `inventory.ts`, `AdminResourceView.tsx`, `AdminActionModals.tsx`), fixed multi-word table pill wrapping (`whitespace-nowrap`), redesigned all `AdminActionModals`, eliminated focus-stealing `useEffect` loops across modal components, and hardened API route authentication, RBAC, email lookups, and PostgREST embeds. (`b86e840`)
- Unified the search, filter, sort, and edit command bars across all Admin, Librarian, and Member pages (`AdminResourceView.tsx`, `AccountManagementView.tsx`, `/admin/account-requests`, `BorrowHistoryView.tsx`, `/admin/announcements`, `/admin/error-logs`, `/user/borrowed`, `/user/borrow-history`, `/user/notifications`) to match the `48px` Browse Catalog design language. (`b86e840`)
- Updated the `/api/cron/event-reminders` schedule in `vercel.json` from `*/15 * * * *` to `0 0 * * *` (daily at 08:00 AM Manila time) with a 24-hour reminder dispatch window to comply with Vercel Hobby plan daily cron limits. (`b86e840`)
- Added a custom page-turning book loader (`src/components/ui/book-loader.tsx`, `src/app/loading.tsx`) restyled to the ICPL design (navy + gold-tooled cover, Plus Jakarta Sans / DM Mono type) over an animated library backdrop (drifting accent/gold/green aurora, catalog dot grid, bookshelf silhouettes, rising gold dust motes, reading-lamp halo, progress shimmer), theme-aware and `prefers-reduced-motion` safe. (`27e76f2`)

#### November 24, 2026
- Removed the Terms link from the login card footer, moved the "Forgot password?" link below the password input box, and relocated Back to Home to a top-left icon button in `AuthCard`. (`db485f2`)
- Overhauled `PublicTopbar` to a streamlined, icon-free glassmorphic header with scroll-triggered backdrop blur, smooth active-pill transitions, scroll-spy click locking, and no theme toggle or locked preview icons. (`db485f2`)
- Fixed `PublicTopbar` section hash routing from `/no_user_about` back to `/#<section>` and eliminated scroll transition stutters using a fixed header height with GPU-composited `opacity` fade on the blurred glass layer. (`12816ff`)
- Replaced the login button's circular loading spinner with the fullscreen `BookLoader` screen on sign-in submission in `LibraryLoginPage` and `LoginPage`. (`12816ff`)
- Removed `ThemeToggle` across every page and component (`MemberShell`, `StaffTopbar`, `LibraryLoginPage`, `/librarian/settings`, `/user/settings`) and upgraded `MemberShell` and `StaffTopbar` to use GPU-composited scroll-reactive glassmorphic headers with smooth active-pill transitions. (`12816ff`)
- Enhanced `AboutUsContent` with editorial serif typography, warm gold and sky accent glassmorphism, ambient hero dot-grid and radial glows, a 4-item key-facts strip, quick-jump section pills, 2-column scannable guidelines and branches grids, and updated policy cards. (`12816ff`)
- Overhauled the Member Portal (`MemberShell` slide-over Notifications Feed drawer, interactive Month/List Event Calendar in `/user/event`, restyled activity-feed cards in `/user/notifications`, and unified editorial serif + frosted glassmorphism styling on `/user/borrowed`, `/user/borrow-history`, and `/user/settings`). (`12816ff`)
- Restructured `/user/settings` with a sticky left sidebar (`Overview`, `Personal Details`, `Password & Security`, `Preferences`) while keeping all existing profile, password, OTP/PIN, privacy controls, and session history intact. (`12816ff`)
- Added 4 daylight themes (`light` Ice White/Deep Teal/Peach, `cobalt` Mauve Lavender, `riso` Riso Cream, `clay` Raw Clay) in `globals.css`, `staff-i18n.ts`, `layout.tsx`, and `/user/settings` Preferences, wired live Filipino/Hiligaynon translations across landing and member pages, replaced `public/images/logo.png` with a transparent emblem PNG, and unified theme-matched header and section contrast across all 6 themes. (`12816ff`)

#### December 1, 2026
- Removed ISBN uniqueness constraints (`022_allow_shared_isbn.sql`), duplicate-ISBN errors, and ISBN-based loan/lookup fallbacks across backend repositories, APIs, Zod validators, and borrowing UI pickers so canonical `books.id` and `copy_id` govern all identity operations while preserving shared ISBN search and auto-fill. (`f9cd807`)
- Replaced `/admin/records-returns` icon rows with a Radix dropdown menu in `BorrowHistoryView.tsx`, matched `PrintLibraryCardModal` to the legacy `ICPL Form 2 - 11/04` physical library card design, and redesigned Admin Home into an institutional civic library console across all 6 themes. (`0fd9866`)

#### December 2, 2026
- Built the Patron Borrow Request and Staff One-Click Auto-Fill workflow (`024_borrow_requests.sql` with RLS and atomic `approve_borrow_request_atomic` / `sync_book_inventory_from_copies` RPCs, 5 patron/staff API routes with server-side PII decryption, `BorrowRequestModal`, `PendingBorrowRequestsPanel` with live badge count and searchable physical copy combobox, patron request status/cancel UI, and In-Library Use Only catalog labels). (`397767c`, `47afd54`)
- Raised the active borrow limit from 2 to 5 books in `CIRCULATION_POLICY`, made `Card & Dates` directly editable in `BorrowingFormView` with server-validated custom due dates, and matched `PrintLibraryCardModal` to the legacy Flask A4 Portrait `ICPL Form 2 - 11/04` layout. (`afd25ba`, `e2d5104`)
- Upgraded GitHub Actions CI (`security.yml`) to Node.js 22 LTS for Vitest 5 compatibility, serialized Playwright E2E workers (`workers: 1`), created `025_fix_borrow_rpc_and_constraints.sql`, resolved WCAG 2.1 AA contrast and `/login` `inert` accessibility issues, and updated E2E assertions so the full CI gate passed green. (`467c939`, `c7a43ae`)

#### December 3, 2026
- Resolved WCAG 2.1 AA form labeling, modal focus restoration, keyboard navigation, contrast, heading order, search toolbar wrapping, and route metadata findings across public and admin pages while verifying zero application memory leaks across 10 SPA modal and navigation cycles. (`51859ad`)
- Hardened `src/middleware.ts` system-mode checks with in-flight request coalescing, a 5000ms fetch timeout, a 10s post-fetch TTL, bounded 30s timeout-only stale grace, and admin mutation cache invalidation, and prevented `/api/public/books` from emitting unservable `/cover/` URLs when Dropbox is unconfigured. (`2631ddc`)
- Added Nodemailer SMTP email transport with Resend fallback in `src/lib/email/index.ts`, wired non-blocking backup failure and optional completion email alerts to `ALERT_RECIPIENT` in `src/lib/jobs/backup.ts`, documented the SMTP variables in `src/config/env.ts` and `.env.example`, and verified live Gmail SMTP delivery and regression tests. (`7b94823`)
- Modernized 8 stale Node unit test files (`tests/unit/mock-rpc-helpers.mjs` for atomic RPC migrations 017–019, shared ISBN policy, 500 PHP fine cap, DB rate-limit mock, valid 1x1 JPEG EXIF fixture) and `tests/integration/verify-routes.mjs` (same-origin CSRF headers, ephemeral DB-backed `login_sessions` with cleanup, negative CSRF/session checks, and signup `privacy_consent`) to achieve 100% pass across all 25 unit files (158/158) and 287 route checks. (`f92c9ad`)
- Replaced static `revalidate = 60` with `dynamic = "force-dynamic"` and `DYNAMIC_SERVER_USAGE` rethrow in `src/app/api/public/books/route.ts` with regression test coverage while preserving public CDN `Cache-Control` headers so production builds emit zero static prerender errors. (`ef03245`)
- Fixed WCAG 2.1 AA contrast, heading hierarchy, form labeling, document title sync, CLS skeleton heights, and keyboard focus restoration across librarian and remaining admin UI components, lifting all 11 librarian routes to 100 Lighthouse Accessibility. (`5800852`)

#### December 4, 2026
- Merged `tony@dev` ERD and timeline documentation updates into `Neil`. (`8c5a44f`)
- Added Google Maps `frame-src` CSP support in `next.config.ts`, removed the hero `Reveal` opacity delay and added a skip link on `/no_user_about` (cutting LCP from 2,178 ms to 1,400 ms), added `<main>` landmarks on `/reset-password` and `/reset-pin`, added 5 public route `layout.tsx` metadata files with `noindex` utility rules, raised public interactive touch targets to 44 px minimum, and published `docs/QA_AND_HARDENING_REPORT.md`. (`f2fc700`)
- Completed the live Chrome DevTools Lighthouse, Escape focus restoration, and console/network sweep across all 11 remaining Admin routes (15/15 Admin coverage) plus live session cookie, post-logout 401 replay, CSRF 403, security header, and 287-check RBAC verification, updating `docs/QA_AND_HARDENING_REPORT.md`. (`987f3a2`)
- Completed the 9-route Member Portal live DevTools sweep (reaching 43/43 full application route coverage), fixed the `MemberShell` avatar `label-content-name-mismatch`, linked 15 orphaned form inputs and 2 headings in `/user/settings`, added Radix Escape focus restoration to `BookDetailModal`, `BorrowRequestModal`, and `/user/event`, and updated `docs/QA_AND_HARDENING_REPORT.md`. (`987f3a2`)
- Fast-forward merged `origin/tony@dev` (`677426a`, `a671821`) security alerts, admin UI, alert backup tab, and MySQL adapter updates into `Neil` and restored both branches in `timeline.md`. (uncommitted)

### Git Commit History

| Date | Time | Commit | Message |
|---|---|---|---|
| 2026-11-21 | 19:30:38 +0800 | `92845ef` | `feat: improve browse search, split-screen login, and schema normalization with copy-level inventory` |
| 2026-11-21 | 19:39:02 +0800 | `cb4b99f` | `Merge remote-tracking branch 'origin/tony@dev' into Neil` |
| 2026-11-21 | 20:08:10 +0800 | `05baf45` | `Merge branch 'tony@dev' into Neil` |
| 2026-11-21 | 23:44:40 +0800 | `1a7fb3f` | `feat: complete remaining member, auth MFA/CAPTCHA, and staff utility APIs (100% MIGRATION.md)` |
| 2026-11-23 | 11:39 | `dfafb8f` | `ui: unify member navigation, add missing admin sidebar links, remove developer jargon, and add PROJECT_OVERVIEW.md` |
| 2026-11-23 | 11:43 | `a572c77` | `Merge branch 'tony@dev' of https://github.com/iloilo-public-library/Public_Library into Neil` |
| 2026-11-23 | 14:15 | `b86e840` | `feat: redesign modals, add destroyed copy tracking, unify catalog search/filters, and harden api routes` |
| 2026-11-23 | 15:08 | `27e76f2` | `feat(ui): add animated page-turning book loader and ambient library backdrop` |
| 2026-11-24 | 08:40 | `db485f2` | `ui: refine login card layout and overhaul public topbar with glassmorphism and scroll blur` |
| 2026-11-24 | 14:30 | `12816ff` | `feat(ui): overhaul member portal, about us, 6 themes, i18n translations, and transparent logo` |
| 2026-12-01 | 10:41 | `f9cd807` | `fix: allow shared ISBNs and enforce canonical book_id/copy_id identity` |
| 2026-12-01 | 13:10 | `0fd9866` | `ui(admin): convert borrow history actions to dropdown, match legacy ICPL Form 2 card, and polish Admin Home` |
| 2026-12-02 | 09:12 | `397767c` | `feat(circulation): add patron borrow requests, staff one-click auto-fill, and in-library-only labels` |
| 2026-12-02 | 09:44 | `47afd54` | `feat(circulation): add patron borrow requests, searchable copy dropdown, one-click auto-fill, and in-library-only labels` |
| 2026-12-02 | 10:50 | `afd25ba` | `feat(circulation): add patron borrow requests, editable card dates, 4x6 auto-sized print cards, 5-book limit, and in-library-only labels` |
| 2026-12-02 | 11:00 | `e2d5104` | `feat(circulation): add patron borrow requests, editable card dates, legacy A4 print cards, 5-book limit, and in-library-only labels` |
| 2026-12-02 | 11:35 | `467c939` | `feat(circulation): add patron borrow requests, editable card dates, legacy A4 print cards, 5-book limit, and Node 22 CI` |
| 2026-12-02 | 13:15 | `c7a43ae` | `feat(circulation): add patron borrow requests, editable dates, legacy A4 print card, 5-book limit, and E2E/WCAG fixes` |
| 2026-12-03 | 12:11 | `51859ad` | `fix(a11y): achieve 100 Lighthouse accessibility and restore modal focus across public and admin routes` |
| 2026-12-03 | 12:51 | `2631ddc` | `fix(middleware): coalesce system-mode lookups and guard unconfigured cover proxies` |
| 2026-12-03 | 12:51 | `7b94823` | `feat(email): add Gmail SMTP transport with Resend fallback and backup alerts` |
| 2026-12-03 | 13:17 | `f92c9ad` | `test: modernize unit RPC mocks, verify-routes CSRF and sessions, and backfill timeline` |
| 2026-12-03 | 13:19 | `b05927d` | `docs: record f92c9ad in timeline.md` |
| 2026-12-03 | 14:54 | `ef03245` | `fix(api): mark /api/public/books force-dynamic and rethrow DYNAMIC_SERVER_USAGE` |
| 2026-12-03 | 14:59 | `5800852` | `fix(a11y): achieve 100 accessibility and deterministic focus restoration across librarian and admin UI` |
| 2026-12-03 | 15:00 | `e8e7240` | `docs: record ef03245 and 5800852 in timeline.md` |
| 2026-12-04 | 08:25 | `8c5a44f` | `Merge branch 'tony@dev' of https://github.com/iloilo-public-library/Public_Library into Neil` |
| 2026-12-04 | 08:36 | `f2fc700` | `fix(public): allow Google Maps CSP embed, cut About Us LCP, add public landmarks/metadata/44px targets, and publish QA report` |
| 2026-12-04 | 09:11 | `987f3a2` | `fix(member-a11y): fix MemberShell avatar mismatch, link 15 settings fields, restore dialog focus, and record 43/43 QA coverage` |
| 2026-12-04 | 12:48 | `a671821` | `docs: record security alerts commit in timeline.md` |


















=================================================================================================

## Ongoing Activities
- **tony@dev:** None.
- **Neil:** None.

## Pre-Production Checklist
- Run `supabase/migrations/004_schema_normalization.sql` in Supabase to create `book_copies`, indexes, and foreign-key constraints.
- Set `SUPABASE_*`, `SECRET_KEY`, `DROPBOX_*`, `RESEND_API_KEY`, `RESEND_FROM`, and `CRON_SECRET` in hosting environment variables.
- Rotate and remove previously tracked sensitive files (`cert.pem`, `key.pem`, `backup_2026-05-30_13-59-59.zip.enc`, `restore/`, `valid_id_vault/`) from Git history.
- Optionally remove `legacy-flask/` (`git rm -rf legacy-flask`) after final City Hall IT review.

## Documentation Guidelines
- Keep entries in chronological order, newest last.
- Update this file on every completed activity or Git commit.
- Never delete historical records unless explicitly instructed.
- Avoid duplicate entries.
