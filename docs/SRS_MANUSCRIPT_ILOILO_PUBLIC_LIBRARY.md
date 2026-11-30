<div align="center">

<br /><br /><br />

# Iloilo City Public Library Management System

### Software Requirements Specification

*Dr. Graciano Lopez Jaena Learning Resource Center & Museum — Unified Cloud-Ready Digital Library Platform*

<br /><br />

**Version:** 3.0 (Hardened Release)  
**Status:** For Head IT Review  
**Prepared by:** Iloilo City Public Library Modernization Team (DASMO Iloilo City)  
**Date:** November 30, 2026

<br /><br /><br />

</div>

<div style="page-break-after: always;"></div>

## 1. Introduction

### 1.1 Document Purpose

This Software Requirements Specification (SRS) defines the functional requirements, non-functional quality attributes, business rules, system architecture, database schema, and operational setup of the **Iloilo City Public Library Management System**. It serves as the official technical handover and review manuscript for the Head of Information Technology at DASMO Iloilo City prior to production sign-off and future on-premise MySQL migration.

### 1.2 Product Scope

The legacy prototype of the library portal ran across a local Python Flask and XAMPP MySQL desktop installation (`127.0.0.1:5000`) storing uploads on local disk, encrypting public catalog fields with local keys, and executing backups via in-process Python threads. That architecture introduced single-machine reliability risks, blocked full-text catalog search, and lacked copy-level condition tracking.

The upgraded system replaces that prototype with a single cloud-ready **Next.js 16 (TypeScript) + Supabase PostgreSQL** web platform featuring:
- Public book catalog search (`/browse`), event listings, and institutional information pages.
- Multi-method patron and staff authentication (password, email OTP, 6-digit PIN, QR code sign-in, and password/PIN reset).
- Three-step online patron registration with Valid ID upload and explicit RA 10173 Data Privacy Act consent.
- A self-service Member Portal (borrowed books tracking, loan renewal requests, borrow history, favorites, search history, event calendar, notifications, and multi-language/theme preferences).
- Dedicated Librarian and Administrator workspaces covering copy-level book cataloging (`book_copies`), atomic borrowing and return circulation workflows, overdue fine assessment, fine payments and waivers, lost/damaged replacement tracking, patron account approvals, CSV exports, automated/manual Dropbox backups, and security/audit logs.

**Outside Scope:**
- The legacy Python Flask application (`legacy-flask/`) is archived for historical reference only and is out of scope for deployment or maintenance.
- Online payment gateway processing (credit cards, e-wallets, or bank transfers); all fine payments are recorded over-the-counter in PHP by library staff.
- Direct hardware integration with dedicated RFID security gates or proprietary POS thermal printer drivers; the system prints standard receipts and physical library cards through browser print views.

### 1.3 Definitions and Terminology

| Term / Abbreviation | Definition |
| :--- | :--- |
| **Administrator** | Authorized system administrator with full oversight over staff/member accounts, role changes, fine waivers, system maintenance/lockdown, backups, and security/error logs. |
| **Librarian** | Authorized library staff member responsible for cataloging books, issuing library cards, processing checkouts, returns, renewals, incidents, and fine collections, without access to patron contact PII. |
| **Registered Member** | Approved citizen patron holding an authenticated account linked to a member library card, eligible to access the Member Portal and submit online renewal requests. |
| **Walk-In Borrower** | Patron assisted directly at the front desk by staff using a walk-in borrower library card entry without requiring an online member login. |
| **Copy-Level Inventory (`book_copies`)** | Database tracking of each individual physical volume under a book title using a unique copy number and accession barcode identifier. |
| **Accession Number** | Unique library property identifier assigned to each physical copy (e.g., `ICPL-0001-C001`) for physical inventory and condition auditing. |
| **RBAC** | Role-Based Access Control enforcing distinct permissions for `user` (member), `librarian`, and `admin` roles at middleware, API route, and repository layers. |
| **MFA / OTP / PIN** | Multi-Factor Authentication supporting optional email One-Time Passcodes (OTP) and 6-digit Personal Identification Numbers (PIN). |
| **RLS** | Row Level Security in PostgreSQL restricting direct anonymous key reads while server routes execute authorized operations using app-layer checks. |
| **CSP / CSRF / SSRF** | Content Security Policy, Cross-Site Request Forgery, and Server-Side Request Forgery browser and backend protections. |
| **RA 10173** | Republic Act No. 10173, the Philippine Data Privacy Act of 2012, governing lawful processing, consent logging, and protection of citizen PII. |
| **Centavo Integer Math** | Internal financial computation storing and calculating PHP currency strictly in integer centavos (e.g., `50000` centavos for ₱500.00) to eliminate floating-point rounding drift. |
| **DASMO** | City government IT infrastructure environment targeted for future database migration to MySQL 8+. |

### 1.4 Document Overview

- **Section 2 (Product Overview):** Workflow perspective, role-based capabilities, user classes, constraints, dependencies, and future roadmap.
- **Section 3 (System Requirements):** External interfaces, 16 formal functional requirements (`FR-01`–`FR-16`), 10 non-functional requirements (`NFR-01`–`NFR-10`), 12 business rules (`BR-01`–`BR-12`), and security/privacy/compliance controls.
- **Section 4 (MVP and Future Direction):** Production release scope and phased DASMO MySQL handover plan.
- **Section 5 (System Flowchart):** End-to-end authentication/routing and circulation process flowcharts.
- **Section 6 (Use Case Diagram):** UML-style actor use case map and detailed use case specifications (`UC-01`–`UC-10`).
- **Section 7 (ERD and Data Dictionary):** Entity Relationship Diagram and complete column definitions across all 28 database tables (`001`–`020`).
- **Section 8 (Technical Documentation):** Exact software stack, module architecture, and installation/configuration guide.

---

## 2. Product Overview

### 2.1 Product Perspective

The Iloilo City Public Library Management System is a standalone, full-stack web application built on **Next.js 16 App Router** and hosted cloud infrastructure, replacing the legacy desktop Flask/XAMPP application. Public visitors and members interact over standard HTTPS browsers, while staff operate dedicated portals sharing unified API routes (`/api/*`), domain services (`src/services/`), Zod validators (`src/validators/`), and data repositories (`src/repositories/`).

Currently backed by **Supabase PostgreSQL**, all core security, authentication, circulation validation, and currency math are enforced at the **Next.js application layer** (`requireSession`, `requireStaff`, `requireAdmin`, `verifyRepositoryActor`) rather than relying exclusively on Postgres RLS policies. This ensures a structured migration path to **DASMO MySQL 8+** with a documented **38.5% Postgres-specific footprint** (`10` of `26` hardened audit fixes and `444` Supabase `.from()` calls + `8` PL/pgSQL RPCs).

### 2.2 Product Functions

- **Public Visitor:** Browse and search the live catalog, filter by category/condition/availability, inspect book details and shelf locations, view recurring library events and global announcements, sign up online (`SignupWizard`), and submit QR login handoffs.
- **Registered Member:** Sign in with password, MFA (OTP/PIN), or QR scan; track active borrowed books and due dates; request loan renewals; inspect full return history and fines; manage favorite books and search history; view targeted notifications; switch UI language (`English`, `Filipino`, `Hiligaynon`) and themes; and request account deactivation or deletion.
- **Librarian:** Access operational dashboards; add, edit, and retire physical copies (`book_copies`); catalog titles via ISBN auto-fill; register member and walk-in library cards; process returns, renewals, fine payments, and lost/damaged incidents; print permanent library cards and borrowing slips; approve/reject member registrations and renewals; and manage events and announcements without viewing patron phone/address/ID PII.
- **Administrator:** Perform all Librarian functions plus approve/manage Librarian and Admin accounts, assign/revoke roles, waive overdue fines, perform admin backdated checkouts/returns, resolve replacement cases, delete return/audit records, inspect decrypted patron Valid IDs and contact details, export CSV reports, manage library closed holidays, toggle maintenance mode or emergency system lockdown, and trigger manual or scheduled Dropbox backups.

### 2.3 Target Users

| User Class | Role Key | Primary Responsibilities & Access Level |
| :--- | :--- | :--- |
| **Public Visitor** | Unauthenticated | Read-only catalog search (`/browse`), About Us, Events view, Registration (`/signup`), and Login (`/login`). |
| **Registered Member** | `user` | Self-service portal under `/user/*` scoped strictly to their own loans, renewals, favorites, history, and preferences. |
| **Librarian** | `librarian` | Front-desk catalog, copy inventory, and circulation workflows under `/librarian/*`; contact PII and Valid IDs are redacted. |
| **Administrator** | `admin` | Full governance, user/staff management, fine waivers, system settings, audit logs, and cloud backups under `/admin/*` and `/system-settings`. |
| **DASMO IT Operations** | Infrastructure / DevOps | Environment provisioning, Supabase/MySQL administration, CI/CD security checks, cron secret rotation, and disaster recovery. |

### 2.4 Product Limitations

- Over-the-counter fine collection only; no online payment processor (GCash, Maya, card) is connected.
- Requires active internet connectivity; there is no offline local synchronization cache for front-desk terminals.
- Card and receipt printing relies on standard browser print stylesheets (`window.print()`) rather than native thermal printer SDKs.
- Data retention and legal hold controls in `/system-settings` currently display retention policies and lock destructive purge buttons as read-only safeguards pending backend automated purge scheduling.
- Atomic database RPCs (`create_book_with_copies`, `borrow_book_copy_atomic`, `borrow_card_books_atomic`, `process_book_return_atomic`) currently use PostgreSQL PL/pgSQL and must be ported to MySQL InnoDB stored procedures or application transactions during DASMO handover.

### 2.5 Assumptions and Dependencies

- Users access the portal using modern evergreen browsers (Chrome, Edge, Firefox, Safari) with JavaScript and cookies enabled.
- Production hosting runs Node.js 20+ with verified HTTPS termination (`x-real-ip` / trusted proxy headers).
- The application depends on:
  - **PostgreSQL (Supabase):** Core relational datastore (migrations `001` through `020` applied).
  - **Dropbox API:** Encrypted/cloud storage for book cover uploads, event banners, Valid ID documents, library card photos, and compressed database/file backups.
  - **Resend API:** Transactional email delivery for MFA OTPs, password/PIN resets, and optional event reminders.
  - **Open Library & Google Books APIs:** Optional ISBN metadata lookup invoked from server-side routes through SSRF-hardened HTTPS validation.
- Official library operational dates, due dates, closed holidays, and overnight cron windows follow the **Asia/Manila (UTC+8)** timezone.

### 2.6 Future Scope

- Full **DASMO MySQL 8+ / MariaDB** migration replacing Supabase `.from()` calls and PostgreSQL RPCs with unified SQL transactions.
- Execution of automated data retention purge jobs integrated with the existing Legal Hold safeguard.
- Direct USB/Bluetooth hardware barcode scanner integration workflows and SMS due-date notifications.
- Execution of CI-integrated k6 load benchmarks (`test/k6/load.js`) and full live browser `axe-core` WCAG verification against staging environments.

---

## 3. System Requirements

### 3.1 External Interfaces

- **User Interfaces:** Responsive web interface built with React 19 and Tailwind CSS v4 supporting 6 themes (Midnight Navy dark/indigo/slate variants and 4 high-contrast daylight themes: Daylight Light, Cobalt, Riso Cream, Raw Clay), minimum 44x44px touch targets, modal focus traps, keyboard arrow navigation, skip-to-content landmarks, and live English, Filipino, and Hiligaynon translations.
- **Hardware Interfaces:** Standard workstation monitors, mobile devices, keyboard wedge barcode scanners (supporting ISBN/Accession code search entry), and office laser/inkjet or cardstock printers for permanent wallet-sized physical library cards and borrowing receipts.
- **Software & External API Interfaces:**
  - **PostgreSQL REST & RPC Client (`@supabase/supabase-js` / `@supabase/ssr`):** Server-side database queries and transactional stored procedures over HTTPS.
  - **Dropbox Content & API (`api.dropboxapi.com`, `content.dropboxapi.com`):** OAuth refresh-token uploads, temporary preview links, cleanup deletes, and compressed JSON backup archives.
  - **Resend Email Service:** HTTPS REST calls for OTP codes, password/PIN reset links, and event reminder batches.
  - **Metadata Fetchers (`www.googleapis.com`, `openlibrary.org`):** Server-side ISBN lookup and thumbnail downloaders restricted by manual-redirect SSRF validation.
  - **Cron / Scheduler Endpoints (`/api/backup`, `/api/cron/event-reminders`):** Authenticated via constant-time `Authorization: Bearer <CRON_SECRET>` headers.

### 3.2 Functional Requirements

#### FR-01 — Multi-Method Authentication & Session Management
- **Actor:** Registered Member, Librarian, Administrator
- **Requirement:** The system shall authenticate users via email/username and bcrypt-verified password, optional OTP/PIN MFA challenges, and time-limited QR login tokens, issuing HTTP-only session cookies recorded in `login_sessions` and enforcing single-use 30-minute reset tokens.
- **Acceptance Criteria:** Valid credentials create an active row in `login_sessions` (`logout_at IS NULL`); five failed login attempts lock the account temporarily (`423`); logout marks `logout_at` and revoked cookies are immediately rejected (`401`) across all authenticated routes.

#### FR-02 — Online Patron Registration & RA 10173 Consent
- **Actor:** Public Visitor
- **Requirement:** The system shall provide a 3-step registration wizard (`SignupWizard`) requiring complete personal profile details, Valid ID image upload, password criteria validation, and mandatory explicit RA 10173 privacy consent.
- **Acceptance Criteria:** Submission without `privacy_consent === true` is rejected by both client validation and server Zod validation (`400`); valid submissions create a pending user (`is_approved = FALSE`) and persist `consent_granted_at` in UTC ISO format.

#### FR-03 — Public Catalog Search & Accessibility
- **Actor:** Public Visitor, Registered Member
- **Requirement:** The system shall allow unauthenticated and authenticated users to search catalog titles, authors, categories, ISBNs, call numbers, and accession numbers with plain-language bilingual labels (`Shelf Location / Call Number`, `Book Code / ISBN`, `Available to Borrow`, `Reading Room Only`).
- **Acceptance Criteria:** Filtered results return accurate copy availability from `book_inventory` and `book_copies`, render in under 500ms on indexed fields, and display step-by-step front-desk borrowing instructions in `BookDetailModal`.

#### FR-04 — Atomic Book Cataloging & Copy-Level Inventory
- **Actor:** Librarian, Administrator
- **Requirement:** The system shall create a new book record, its `book_inventory` summary row, and its tracked `book_copies` rows atomically through `create_book_with_copies`, supporting optional ISBN auto-fill and unique catalog/accession identifiers.
- **Acceptance Criteria:** Duplicate catalog codes or accession numbers roll back the entire transaction and raise a structured `BookConflictError` (`409`); counter mismatches violating non-negative or `sum <= volumes` check constraints return HTTP `400`.

#### FR-05 — Physical Copy Condition & Lifecycle Management
- **Actor:** Librarian, Administrator
- **Requirement:** The system shall track individual physical copies across conditions (`Good`, `Fair`, `Damaged`, `Destroyed`, `Lost`, `Under Repair`) and circulation statuses (`Available`, `Borrowed`, `Reserved`, `Unusable`) using optimistic concurrency and anti-resurrection guards.
- **Acceptance Criteria:** Retiring or updating a `Destroyed`/`Lost` `Unusable` copy back into circulation is blocked (`409`); concurrent updates colliding on `updated_at` return HTTP `409`; inventory summary counters recompute automatically from `book_copies`.

#### FR-06 — Library Card Issuance & Permanent Printable Physical Card
- **Actor:** Librarian, Administrator
- **Requirement:** The system shall allow staff to register Member or Walk-In Borrower library cards via `/admin/library-cards` or `/librarian/library-cards` and print both a permanent, reusable wallet-sized Library Card (`PrintLibraryCardModal`) and a separate transactional borrowing receipt.
- **Acceptance Criteria:** The printable physical library card excludes temporary book lists and due dates, displaying library seal, patron name, photo/avatar, card number, tier badge, issued/expiry dates, `*ICPL-XXXXXX*` barcode, and signature lines cleanly under `@media print`.

#### FR-07 — Atomic Book Checkout & Borrowing Limits
- **Actor:** Librarian, Administrator
- **Requirement:** The system shall execute all book checkouts through atomic database RPCs (`borrow_book_copy_atomic` / `borrow_card_books_atomic`), failing closed with `503` if RPCs are unavailable and enforcing member eligibility guards, Reference Section blocks, and the maximum active borrow limit.
- **Acceptance Criteria:** Simultaneous checkouts for the last available copy produce exactly one success and one `409` conflict; Reference Section or non-borrowable books return `400`; members exceeding `MAX_ACTIVE_BORROWS` (`2`), having unpaid fines >= ₱1.00, having expired cards, having pending replacements, or marked inactive/unapproved are rejected (`400`/`403`/`409`).

#### FR-08 — Atomic Book Return & Overdue Fine Calculation
- **Actor:** Librarian, Administrator
- **Requirement:** The system shall process all book returns atomically via `process_book_return_atomic` using integer centavo arithmetic in Asia/Manila working days (Monday–Saturday excluding Sundays and `library_holidays`) at ₱10.00/day per returned volume, capped at `MAXIMUM_OVERDUE_FINE_CAP_PHP` (₱500.00).
- **Acceptance Criteria:** Repeating a return on an already-returned or terminally resolved loan returns `409` (`ALREADY_RETURNED`); overdue fines accumulate only on open working days, never suffer floating-point drift, never exceed ₱500.00, and atomically update `book_returns`, `book_return_items`, `library_card_books`, `book_copies`, and `book_inventory`.

#### FR-09 — Loan Renewal Management
- **Actor:** Registered Member, Librarian, Administrator
- **Requirement:** The system shall allow active members to submit at most one pending renewal request per card and allow staff to approve or directly execute renewals up to a maximum of 2 renewals, extending `date_return` by 7 days capped at 14 days from issue/today.
- **Acceptance Criteria:** Renewal is blocked (`409`) if the card is expired, overdue, at max 2 renewals, has pending replacements, has unpaid fines >= ₱1.00, or if another patron holds a `Reserved` copy when no `Available` copies remain; optimistic locking prevents double-click renewal races.

#### FR-10 — Fine Payment Recording, Idempotency & Admin Waiver
- **Actor:** Librarian (record payment), Administrator (record payment & waive fine)
- **Requirement:** The system shall record partial or full fine payments into `fine_payments` using required unique `idempotency_key` values and permit Administrators alone to waive fines with a mandatory reason.
- **Acceptance Criteria:** Retrying a request with the same `idempotency_key` returns the original payment cleanly (`idempotent_replay: true`) without double-charging; overpayments exceeding the remaining centavo balance fail (`400`); non-admins attempting `waive_fine` receive `403`.

#### FR-11 — Lost & Damaged Replacement Workflow
- **Actor:** Librarian, Administrator
- **Requirement:** The system shall flag loans returned as `Damaged`, `Destroyed`, or `Lost` under `replacement_pending` (requiring an affidavit reference of at least 3 characters for `Lost` items) and block new checkouts for that patron until an Administrator resolves the replacement (`replaced`, `paid_equivalent`, or `waived`).
- **Acceptance Criteria:** Reporting a lost book without a valid affidavit fails (`400`); new borrows by the patron fail with `409` (`REPLACEMENT_PENDING`) until resolved and recorded with resolver metadata.

#### FR-12 — Member Portal Features
- **Actor:** Registered Member
- **Requirement:** The system shall provide authenticated patrons access to their currently borrowed books, return history, saved favorites, personal search history, announcements drawer, and UI theme/language settings under `/user/*`.
- **Acceptance Criteria:** All `/api/user/*` endpoints require `role = 'user'` (`403` for wrong role, `401` for revoked sessions), reject mass-assignment of privileged columns (`role`, `fine_balance`, `is_active`, `is_approved`, `__proto__`), and confirm before logging out in `MemberShell`.

#### FR-13 — Library Events Calendar & Automated Reminders
- **Actor:** Librarian, Administrator, Cron Runner
- **Requirement:** The system shall support creating single and recurring events (`daily`, `weekly`, `monthly`, `yearly`) with per-occurrence exceptions (`skipped`, `modified`) and automated reminder delivery deduplicated in `event_reminder_log`.
- **Acceptance Criteria:** Event start/end dates and times are validated against calendar constraints; reminder dispatches record one row per `(event_id, occurrence_date, remind_before_minutes)` to prevent duplicate emails.

#### FR-14 — Announcements & Targeted Notifications
- **Actor:** Librarian, Administrator, Registered Member
- **Requirement:** The system shall support publishing pinned, categorized (`general`, `urgent`, `event`, `reminder`) global or user-targeted announcements and persisting member read/dismiss state in `notification_reads`.
- **Acceptance Criteria:** Public unauthenticated callers only see global announcements (`target_user_id IS NULL`); members see both global and their own targeted notices and can dismiss or mark them read.

#### FR-15 — Administrative Controls, Audit Logs & Backups
- **Actor:** Administrator, Cron Runner
- **Requirement:** The system shall provide real-time dashboard analytics, CSV exports (with formula-injection neutralization), maintenance/emergency lockdown toggles, Data Retention & Legal Hold visibility, audit/error logging, and Dropbox backups.
- **Acceptance Criteria:** CSV exports log `export_csv` audit entries; role changes, fine waivers, backdated overrides, purges, and failed logins are logged with monotonic UTC timestamps; destructive retention purge buttons remain locked whenever Legal Hold is active; and `middleware.ts` fails closed (`503`) if `system_settings` cannot be verified.

#### FR-16 — Role-Based Patron PII Redaction
- **Actor:** Librarian
- **Requirement:** The system shall redact patron contact information (`phone_number`, `address`, decrypted contact strings, and Valid ID images) from all API responses and CSV exports served to `librarian` actors.
- **Acceptance Criteria:** Automated unit and regression tests verify `phone_number`, `address`, and `/api/admin/valid-id/*` return redacted/denied results (`403`) for Librarian sessions while remaining accessible to Administrators.

---

### 3.3 Non-Functional Requirements

| ID | Category | Requirement | Measurable Target / Verification |
| :--- | :--- | :--- | :--- |
| **NFR-01** | Cryptographic Storage | Passwords and 6-digit PINs shall be hashed with `bcryptjs`, never stored or logged in plaintext; sensitive patron PII and Valid IDs stored securely via Fernet/AES and Dropbox private storage. | Zero plaintext credentials in DB or logs (`audit-logger` PII scrubbing). |
| **NFR-02** | Access Control | Every private API route and repository helper shall enforce `requireSession`/`requireStaff`/`requireAdmin`/`requireRole` and active `login_sessions` verification (`logout_at IS NULL`). | `wave2-authz.test.ts` (10/10) + `wave1-security.test.ts` (18/18) passing. |
| **NFR-03** | Performance & Scale | Catalog queries across titles, authors, categories, and accession numbers shall leverage B-Tree and `pg_trgm` GIN indexes. | k6 threshold (`test/k6/load.js`): `p(95) < 500ms`, error rate `< 1%`. |
| **NFR-04** | Reliability & Fail-Closed Design | Database outages on `system_settings` in Edge middleware, missing secret keys in server clients, or unavailable checkout/return RPCs shall fail closed. | HTTP `503` returned cleanly; zero non-atomic split-write fallbacks in checkout/return/catalog create. |
| **NFR-05** | Accessibility (WCAG 2.1 AA) | UI shall maintain `>= 4.5:1` text contrast across all 6 themes, `>= 44x44px` touch targets, `>= 14px` body copy, skip-to-content links, modal focus traps, and arrow-key tab navigation. | Verified in `wave3-uiux.test.ts` (8/8); live `:3000` `axe-core` scan pending server launch. |
| **NFR-06** | Localization (i18n) | Staff and member interfaces shall support English (`english`), Filipino (`tagalog`), and Hiligaynon (`hiligaynon`) without duplicate dictionary keys. | `staff-i18n.ts` deduplicated cleanly (`wave1-security.test.ts` / `uiuxagent.spec.ts` passing). |
| **NFR-07** | Currency Precision | All monetary computations (overdue fines, partial payments, cap limits) shall execute strictly in integer centavos. | Zero floating-point drift across 10,000+ iterations (`wave2-inventory-peso.test.ts`). |
| **NFR-08** | Auditability & Timezone | All audit logs shall record server-generated monotonic UTC ISO timestamps, while circulation due dates and holidays evaluate in `Asia/Manila` (`UTC+8`). | Verified across `wave2-audit.test.ts`, `wave3-data-integrity.test.ts`, and `wave3-integration.test.ts`. |
| **NFR-09** | Automated Verification | All TypeScript types, ESLint rules, and regression suites shall pass continuously via CI (`.github/workflows/security.yml`). | `tsc --noEmit` (exit `0`), `npm run lint` (exit `0`), Vitest (`130/130` tests across `13` files passing). |
| **NFR-10** | DASMO MySQL Portability | Security controls, authz guards, state machines, and centavo math shall live in the Next.js TypeScript layer with documented Postgres portability inventory. | `FINAL_AUDIT_REPORT.md` tracks `38.5%` Postgres-specific fixes (`10/26`) and MySQL migration blockers. |

---

### 3.4 Business Rules

| ID | Rule | Enforcing Modules |
| :--- | :--- | :--- |
| **BR-01** | **Maximum Active Loans:** A patron may have at most **2** active borrowed books (`MAX_ACTIVE_BORROWS = 2`) at one time. | `src/lib/circulation/policy.ts`, `017_replacement_status.sql` |
| **BR-02** | **Loan Duration:** Default checkout loan period is **3 days** (`DEFAULT_LOAN_DAYS = 3`); maximum allowed due span is **14 days** (`MAX_LOAN_DAYS = 14`). | `src/lib/circulation/policy.ts`, `rules.ts` |
| **BR-03** | **Renewals Limit:** A library card loan may be renewed at most **2 times**, extending the due date by **7 days** per renewal (`MAX_RENEWALS = 2`, `RENEWAL_EXTENSION_DAYS = 7`), capped at 14 days total. | `src/lib/circulation/policy.ts`, `library-cards.ts` |
| **BR-04** | **Working-Day Overdue Calculation:** Overdue fines accrue at **₱10.00 per working day per returned volume** (`DAILY_OVERDUE_FINE_PHP = 10`, `GRACE_PERIOD_DAYS = 0`), excluding Sundays and closed dates in `library_holidays`. Due dates landing on closed days shift to the next open working day. | `src/lib/circulation/policy.ts`, `rules.ts`, `016`, `019` |
| **BR-05** | **Maximum Overdue Fine Cap:** Overdue fines stop accumulating at **₱500.00** (`MAXIMUM_OVERDUE_FINE_CAP_PHP = 500`, configurable via `MAXIMUM_OVERDUE_FINE_CAP_PHP` env var). | `src/lib/circulation/policy.ts`, `rules.ts` |
| **BR-06** | **Unpaid Fine Borrow/Renew Block:** Any unpaid, unwaived fine balance **>= ₱1.00** (`BLOCKING_UNPAID_FINE_PHP = 1`) blocks new checkouts and loan renewals until settled or waived. | `src/lib/circulation/policy.ts`, `library-cards.ts` |
| **BR-07** | **Reference Section Room-Use-Only:** Books flagged `is_borrowable = FALSE` or classified under Reference / General Reference cannot be checked out (`400`). | `src/lib/circulation/rules.ts`, `017_replacement_status.sql` |
| **BR-08** | **Lost Book Affidavit & Replacement Lock:** Reporting a book as `Lost` requires an affidavit reference (`>= 3` characters) and blocks new borrowing (`replacement_pending`) until resolved by an Admin. | `src/validators/admin.ts`, `library-cards.ts`, `017` |
| **BR-09** | **Copy Condition Gate:** Only copies with `circulation_status = 'Available'` and `condition IN ('Good', 'Fair')` can be borrowed; `Destroyed` and `Lost` (`Unusable`) copies cannot be checked out or resurrected. | `014`, `017`, `src/repositories/inventory.ts` |
| **BR-10** | **Admin-Only Privileges:** Role mutations, fine waivers, deleting return/audit records, backdated checkouts/returns (with mandatory `backdate_reason`), and viewing patron Valid IDs/contact details are restricted strictly to `admin`. | `src/app/api/admin/data/route.ts`, `rbac.ts`, `library-cards.ts` |
| **BR-11** | **Mandatory RA 10173 Signup Consent:** No citizen account may register unless `privacy_consent === true`, recorded with `consent_granted_at`. | `SignupWizard.tsx`, `validators/auth.ts`, `020` |
| **BR-12** | **No Negative or Drift Inventory:** `book_inventory` counters (`available`, `borrowed`, `damaged`, `destroyed`, `lost`) must remain `>= 0` and their sum must strictly satisfy `<= volumes`. | `018_book_inventory_constraints_and_rpc.sql` |

---

### 3.5 Security, Privacy and Compliance

The system underwent a 5-wave OWASP Top 10 (2021) & RA 10173 security hardening and regression audit covering 104 test specifications:

- **Authentication & Session Integrity:** `requireSession` and `verifyRepositoryActor` validate active `login_sessions` rows (`logout_at IS NULL`) on every request; `auth.service.ts` enforces 30-minute single-use CAS-consumed reset tokens and per-IP + per-account anti-enumeration rate limits (`rate-limit.ts`), halving thresholds conservatively and logging warnings during in-memory fallbacks.
- **CSRF, CSP & Header Hardening:** `src/middleware.ts` enforces `Origin`/`Referer` host verification against `Host` on all state-changing `/api/*` mutations using cookies (`403` on mismatch, exempting `/api/cron/*` with Bearer credentials). `next.config.ts` enforces `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Strict-Transport-Security`, private `Cache-Control` across authenticated APIs and `/logout`, and strict production `script-src` CSP (`'unsafe-inline'`/`'unsafe-eval'` stripped in production).
- **SSRF, Path Traversal, Mass Assignment & Open Redirects:** `src/lib/storage/thumbnail.ts` blocks loopback, RFC1918, and link-local/metadata IPs (`127.0.0.1`, `169.254.169.254`) across manual redirects; `src/lib/storage/index.ts` enforces `COVER_NAME_RE` and `isSafeDropboxPath`; `/api/user/settings` rejects restricted/prototype-pollution keys (`role`, `fine_balance`, `__proto__`); `redirect.ts` and auth routes restrict redirect params to verified relative paths.
- **Cryptographic Constant-Time Checks & Step-Up Auth:** Cron endpoints (`/api/backup`, `/api/cron/event-reminders`) and signed export paths validate tokens/HMAC signatures using `crypto.timingSafeEqual`; `/api/auth/step-up` supports session-bound admin step-up verification.
- **RA 10173 Compliance & Auditability:** Mandatory signup consent timestamping (`020_add_consent_timestamp.sql`), field-level PII redaction for librarians, automatic PII scrubbing in logs (`audit-logger.ts`), Data Retention & Legal Hold UI safeguards (`/system-settings`), encrypted/compressed Dropbox backups, and unified audit logging across role changes, fine waivers, overrides, purges, exports, and failed logins.

---

## 4. MVP and Future Direction

### 4.1 Minimum Viable Product

The Version 3.0 Hardened Release encompasses the full operational MVP ready for Head IT review and production use:
- Public catalog browsing, event discovery, and accessible walk-in/member registration (`SignupWizard`).
- Multi-factor authentication (password, OTP, PIN, QR login) with active session revocation.
- Complete Member Portal (active loans, renewal requests, borrow history, favorites, search history, announcements, notifications, theme/language switcher).
- Complete Librarian and Administrator front-desk workflows (atomic book creation with copy-level accession tracking, Member & Walk-In borrowing, atomic returns with ₱10/working-day centavo fines capped at ₱500.00, partial/full fine payments with idempotency, replacements, permanent library card & receipt printing, and Admin oversight/backups).
- Continuous quality gates (`npx tsc --noEmit`, `npm run lint`, 130 Vitest regression tests across 13 suites, GitHub Actions CI security workflow, and Playwright E2E test specifications).

### 4.2 Future Development

- **Phase 2 — DASMO MySQL 8+ Infrastructure Migration:**
  - Replace the 444 Supabase `.from()` calls across 54 files and 4 `.rpc()` calls with a clean MySQL repository layer (Prisma/Drizzle/`mysql2` transactions).
  - Translate the 8 PL/pgSQL atomic RPCs (`create_book_with_copies`, `borrow_book_copy_atomic`, `borrow_card_books_atomic`, `process_book_return_atomic`) into InnoDB `SELECT ... FOR UPDATE` transactions, convert 14 PostgreSQL partial indexes into generated columns or composite indexes, replace `RETURNING` with `LAST_INSERT_ID()`, and port `pg_trgm` searches to MySQL `FULLTEXT` or external search indexes.
- **Phase 3 — Operational & Governance Enhancements:**
  - Implement server-side automated retention purge cron jobs respecting Legal Hold status flags.
  - Execute full CI k6 load benchmarks (`test/k6/load.js`), `npm audit`, and live `axe-core` browser audits against deployed staging URLs.
  - Author formal infrastructure runbooks (`docs/SLO.md`, `docs/SPOF.md`, `docs/adr/`).
  - Optional future integrations: dedicated SMS notifications, offline queue resilience, and USB/RFID circulation terminal extensions.

---

## 5. System Flowchart

### 5.1 Authentication, Security Gate & Portal Routing Flowchart

```mermaid
flowchart TD
    Start(["Start: User Requests Portal or API"]) --> MwGuard{"Middleware Security Gate"}
    MwGuard -->|"Cross-Origin API Mutation"| Deny403["Return 403 Forbidden (CSRF Blocked)"]
    MwGuard -->|"DB Unreachable (Fail-Closed)"| Deny503["Return 503 Maintenance / Unavailable"]
    MwGuard -->|"Maintenance Active & Non-Admin"| MaintView["Redirect / Render Maintenance Page"]
    MwGuard -->|"Checks Passed"| AuthCheck{"Authenticated Session & Active in login_sessions?"}
    AuthCheck -->|"No / Revoked"| LoginFlow["Login Page (/login) or QR Login"]
    LoginFlow --> CredsValid{"Valid Password / QR / CAPTCHA?"}
    CredsValid -->|"No (Increment Failed Attempts)"| LockCheck{"5+ Failed Attempts?"}
    LockCheck -->|"Yes"| Locked423["Lock Account (423) & Log Security Event"]
    LockCheck -->|"No"| ErrLogin["Display Error & Log Failed Login"]
    CredsValid -->|"Yes"| MfaCheck{"OTP or PIN MFA Enabled?"}
    MfaCheck -->|"Yes"| VerifyMfa{"Valid OTP / PIN Code?"}
    VerifyMfa -->|"No"| ErrLogin
    VerifyMfa -->|"Yes"| CreateSession["Create HTTP-Only Cookie + login_sessions Row"]
    MfaCheck -->|"No"| CreateSession
    AuthCheck -->|"Yes"| RoleRoute{"Verify User Role"}
    CreateSession --> RoleRoute
    RoleRoute -->|"role = user"| MemberPortal["Member Portal (/user/home, browse, borrowed, settings)"]
    RoleRoute -->|"role = librarian"| LibrarianPortal["Librarian Workspace (/librarian/* - Contact PII Redacted)"]
    RoleRoute -->|"role = admin"| AdminPortal["Admin Workspace (/admin/*, /system-settings - Full Control)"]
    MemberPortal --> End(["End"])
    LibrarianPortal --> End
    AdminPortal --> End
```

### 5.2 Atomic Book Checkout, Renewal & Return Circulation Flowchart

```mermaid
flowchart TD
    Start(["Start: Patron Requests Book at Desk"]) --> TabChoice{"Member or Walk-In Borrower?"}
    TabChoice -->|"Member"| MemberElig{"Active, Approved, Card Not Expired, No Pending Replacement, Fines < 1 PHP?"}
    MemberElig -->|"No"| BlockBorrow["Reject Checkout (400 / 403 / 409)"]
    MemberElig -->|"Yes"| RefCheck
    TabChoice -->|"Walk-In Borrower"| RefCheck{"Book Borrowable & Non-Reference Section?"}
    RefCheck -->|"No (Reference Only)"| BlockBorrow
    RefCheck -->|"Yes"| LimitCheck{"Active + Requested <= 2 Volumes?"}
    LimitCheck -->|"No"| BlockBorrow
    LimitCheck -->|"Yes"| AtomicBorrow["Call borrow_book_copy_atomic / borrow_card_books_atomic RPC"]
    AtomicBorrow --> CopyAvail{"Copy Available & Good/Fair?"}
    CopyAvail -->|"No (Concurrent Conflict)"| Conflict409["Rollback Card & Return 409 Conflict"]
    CopyAvail -->|"Yes"| Issued["Copy = Borrowed; Sync book_inventory; Print Slip & Physical Card"]
    Issued --> PatronAction{"Subsequent Patron Event"}
    PatronAction -->|"Request Renewal"| RenewCheck{"Renewals < 2, Not Overdue, No Blocking Reserve, Fines < 1 PHP?"}
    RenewCheck -->|"No"| RejectRenew["Deny Renewal (400 / 409)"]
    RenewCheck -->|"Yes"| ExtendDue["Extend date_return (+7d, Max 14d) Optimistically"]
    ExtendDue --> ReturnFlow
    PatronAction -->|"Return Book(s)"| ReturnFlow["Staff Submits Return Condition (Good/Fair/Damaged/Destroyed/Lost)"]
    ReturnFlow --> AtomicReturn["Call process_book_return_atomic RPC (Monotonic Working-Day Centavo Fine <= 500 PHP)"]
    AtomicReturn --> IncidentCheck{"Damaged / Destroyed / Lost?"}
    IncidentCheck -->|"No (Good/Fair)"| Restock["Copy = Available; Recompute book_inventory"]
    IncidentCheck -->|"Yes"| Unusable["Copy = Unusable; Flag replacement_pending; Wait Admin Resolution"]
    Restock --> FinePay{"Unpaid Fine > 0?"}
    Unusable --> FinePay
    FinePay -->|"Yes (Pay / Waive)"| SettleFine["Record fine_payments (Idempotency Key) or Admin Waive"]
    FinePay -->|"No"| End(["End: Transaction Logged"])
    SettleFine --> End
```

---

## 6. Use Case Diagram

```mermaid
flowchart LR
    Visitor(["Public Visitor"])
    Member(["Registered Member"])
    Librarian(["Librarian"])
    Admin(["Administrator"])

    subgraph "Iloilo City Public Library System"
        UC_Browse["Browse & Search Catalog"]
        UC_Signup["Register Online + RA 10173 Consent"]
        UC_Auth["Sign In (Password / OTP / PIN / QR)"]
        UC_MemberPortal["View Loans, History, Favorites & Request Renewal"]
        UC_Prefs["Change Theme, Language & Account Requests"]
        UC_Catalog["Manage Books & Physical Copy Inventory"]
        UC_Checkout["Issue Library Cards & Atomic Checkout"]
        UC_Return["Process Book Returns & Fine Payments"]
        UC_PrintCard["Print Permanent Physical Card & Slip"]
        UC_Notices["Manage Events & Announcements"]
        UC_Users["Manage Member, Librarian & Admin Accounts"]
        UC_Waive["Waive Fines & Resolve Replacements"]
        UC_SysAdmin["System Lockdown, Audit Logs, Exports & Backups"]
    end

    Visitor --> UC_Browse
    Visitor --> UC_Signup
    Visitor --> UC_Auth

    Member --> UC_Browse
    Member --> UC_Auth
    Member --> UC_MemberPortal
    Member --> UC_Prefs

    Librarian --> UC_Auth
    Librarian --> UC_Catalog
    Librarian --> UC_Checkout
    Librarian --> UC_Return
    Librarian --> UC_PrintCard
    Librarian --> UC_Notices

    Admin --> UC_Auth
    Admin --> UC_Catalog
    Admin --> UC_Checkout
    Admin --> UC_Return
    Admin --> UC_PrintCard
    Admin --> UC_Notices
    Admin --> UC_Users
    Admin --> UC_Waive
    Admin --> UC_SysAdmin
```

### 6.1 Use Case Description

#### UC-01 — Search Public Book Catalog
- **Actor:** Public Visitor, Registered Member
- **Precondition:** User navigates to `/browse` or `/user/browse`.
- **Main Flow:** User enters a keyword (title, author, topic, ISBN, accession ID) or selects a collection/availability filter and clicks a book card to inspect shelf location and borrowing steps.
- **Alternative Flow:** No matching titles exist; the system displays an empty state with a "Reset / Clear Filters" prompt.
- **Postcondition:** Matching catalog titles, physical availability counts, and shelf locations are displayed.
- **Related Requirement:** FR-03

#### UC-02 — Online Patron Registration with RA 10173 Consent
- **Actor:** Public Visitor
- **Precondition:** Visitor accesses the registration form and has a valid email address and government/school ID image.
- **Main Flow:** Visitor completes the 3-step `SignupWizard`, uploads a Valid ID, ticks the mandatory RA 10173 Data Privacy consent checkbox, and submits.
- **Alternative Flow:** Invalid email, weak password, missing Valid ID, or unchecked consent checkbox prevents submission and renders inline field validation errors (`400`).
- **Postcondition:** A pending user account (`is_approved = FALSE`) is created with `consent_granted_at` timestamped in UTC.
- **Related Requirement:** FR-02

#### UC-03 — Multi-Method Sign-In & Session Activation
- **Actor:** Registered Member, Librarian, Administrator
- **Precondition:** User has a registered, active, approved account.
- **Main Flow:** User submits username/email + password (or scans QR login token), completes optional OTP/PIN verification, and is redirected to their role-specific home portal.
- **Alternative Flow:** Invalid credentials increment `failed_attempts`; after 5 consecutive failures, the account is locked (`423`), the failure is logged, and access is denied.
- **Postcondition:** A `login_sessions` row is created (`logout_at = NULL`) and an HTTP-only signed cookie is issued.
- **Related Requirement:** FR-01

#### UC-04 — Atomic Book Creation with Copy-Level Tracking
- **Actor:** Librarian, Administrator
- **Precondition:** Staff actor is signed in and authorized on `/admin/books` or `/librarian/books`.
- **Main Flow:** Staff fills book metadata (or auto-fills via ISBN lookup), sets volume counts/conditions and shelf location, and submits; backend invokes `create_book_with_copies`.
- **Alternative Flow:** Duplicate catalog code or accession number triggers PG `23505`, rolling back all inserts cleanly and returning a `BookConflictError` (`409`).
- **Postcondition:** Synchronized rows exist in `books`, `book_inventory`, and `book_copies` with unique accession barcodes.
- **Related Requirement:** FR-04, FR-05

#### UC-05 — Atomic Book Checkout & Library Card Issuance
- **Actor:** Librarian, Administrator
- **Precondition:** Patron is eligible (member active/approved, card not expired, fines < ₱1.00, no pending replacements) and copy condition is `Good`/`Fair` and `Available`.
- **Main Flow:** Staff selects member or enters walk-in details, scans/selects up to 2 borrowable books, and submits checkout; backend invokes `borrow_book_copy_atomic` / `borrow_card_books_atomic`.
- **Alternative Flow:** Book belongs to Reference Section (`400`), borrow limit exceeded (`409`), or another clerk claims the copy simultaneously (`409`); transaction rolls back with no orphan card.
- **Postcondition:** Copy status changes to `Borrowed`, `library_card_books` records the active loan, and `book_inventory` counts are recomputed.
- **Related Requirement:** FR-06, FR-07

#### UC-06 — Print Permanent Physical Library Card & Receipt
- **Actor:** Librarian, Administrator
- **Precondition:** A `library_cards` record exists in `/admin/records-returns` or `/librarian/records-returns`.
- **Main Flow:** Staff clicks "Print Library Card", verifies the patron's name, photo, tier badge, validity dates, and `*ICPL-XXXXXX*` barcode in `PrintLibraryCardModal`, and prints on cardstock.
- **Alternative Flow:** Staff cancels preview without printing.
- **Postcondition:** Patron receives a durable physical library ID free of single-transaction book lists.
- **Related Requirement:** FR-06

#### UC-07 — Atomic Book Return & Working-Day Fine Assessment
- **Actor:** Librarian, Administrator
- **Precondition:** Target library card has at least one `borrowed` or `overdue` book.
- **Main Flow:** Staff selects returned items and their physical conditions (`Good`, `Fair`, `Damaged`, `Destroyed`, `Lost`), enters notes/affidavit if damaged/lost, and submits; backend executes `process_book_return_atomic`.
- **Alternative Flow:** Items already returned reject with `409` (`ALREADY_RETURNED`); Lost books lacking an affidavit reference (`>= 3` chars) reject with `400`.
- **Postcondition:** Working-day overdue fine (₱10.00/day excluding Sundays/holidays, integer centavos, capped at ₱500.00) is saved, copy status updates (`Available` or `Unusable`), and `book_inventory` recomputes atomically.
- **Related Requirement:** FR-08, FR-11

#### UC-08 — Online Member Renewal Request & Approval
- **Actor:** Registered Member, Librarian, Administrator
- **Precondition:** Member holds an active, non-expired, non-overdue loan with fewer than 2 renewals used and no blocking reservations or fines.
- **Main Flow:** Member submits a renewal request from `/user/borrowed`; staff reviews and approves it, triggering `renewLibraryCardAtomically` (`+7` days, capped at 14 days).
- **Alternative Flow:** Duplicate pending renewal request is blocked by partial unique index `uq_ar_pending_renew_card`; concurrent approval collision returns `409`.
- **Postcondition:** `date_return` and renewal slot (`renewal1_checked` / `renewal2_checked`) update atomically.
- **Related Requirement:** FR-09

#### UC-09 — Over-the-Counter Fine Payment & Admin Waiver
- **Actor:** Librarian (payment), Administrator (payment or waiver)
- **Precondition:** Library card has a positive unpaid fine balance.
- **Main Flow:** Staff submits a payment amount (`<=` outstanding balance) with a unique `idempotency_key` (`fine_payments`); or Admin submits `waive_fine` with a written reason and optional step-up verification.
- **Alternative Flow:** Duplicate `idempotency_key` returns `idempotent_replay: true` cleanly; Librarian attempting `waive_fine` is blocked with `403`.
- **Postcondition:** When remaining balance reaches zero centavos or is waived, affected `book_returns`/`library_card_books` are marked settled and audited.
- **Related Requirement:** FR-10, FR-15

#### UC-10 — System Maintenance Lockdown, Legal Hold & Cloud Backup
- **Actor:** Administrator
- **Precondition:** Actor is an active, verified Administrator on `/system-settings`.
- **Main Flow:** Admin views Data Retention & Legal Hold locks, toggles maintenance mode or emergency lockdown, or clicks manual backup to archive DB tables and files into Dropbox.
- **Alternative Flow:** Missing `CRON_SECRET` / invalid admin credentials reject with `401`/`403`; while Legal Hold is active, purge buttons remain locked (`disabled`); DB outage during middleware checks returns `503` fail-closed.
- **Postcondition:** Updated settings and `backup_logs` / `error_logs` entries are stored with monotonic UTC timestamps.
- **Related Requirement:** FR-15

---

## 7. Entity Relationship Diagram (ERD) and Data Dictionary

### 7.1 Entity Relationship Diagram

```mermaid
erDiagram
    users ||--o{ login_sessions : "has active/past"
    users ||--o{ qr_login_tokens : "authorizes"
    users ||--o{ library_cards : "holds member card"
    users ||--o{ account_requests : "submits/reviews"
    users ||--o{ notification_reads : "tracks reads"
    users ||--o| staff_appearance : "configures"
    users ||--o| user_appearance : "configures"
    users ||--o{ user_favorites : "saves"
    users ||--o{ user_search_history : "logs"
    users ||--o{ fine_payments : "records/owes"
    users ||--o{ book_returns : "processes"

    books ||--|| book_inventory : "summarizes"
    books ||--o{ book_copies : "tracks physical"
    books ||--o{ library_card_books : "referenced by"
    books ||--o{ book_return_items : "returned in"
    books ||--o{ user_favorites : "favorited in"

    book_copies ||--o{ library_card_books : "claimed by"
    book_copies ||--o{ book_return_items : "returned as"

    library_cards ||--o{ library_card_books : "contains loans"
    library_cards ||--o{ book_returns : "has returns"
    library_cards ||--o{ fine_payments : "receives payments"
    library_cards ||--o{ account_requests : "renew target"

    book_returns ||--o{ book_return_items : "details"
    book_returns ||--o{ fine_payments : "settled by"
    library_card_books ||--o{ book_return_items : "fulfilled by"
    library_card_books ||--o{ fine_payments : "pays incident/fine"

    announcements ||--o{ notification_reads : "read by"
    events ||--o{ event_exceptions : "overrides occurrence"
    events ||--o{ event_reminders : "schedules"
    events ||--o{ event_reminder_log : "logs delivery"
```

### 7.2 Data Dictionary / Column Definitions

All column definitions below reflect the complete schema across applied migrations `001` through `020`.

#### Table: `users`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Auto-generated unique user identifier (`IDENTITY`). |
| `username` | `VARCHAR(255)` | Unique | Normalized email or blind-index login identifier (widened in `013`). |
| `email_display` | `TEXT` | None | Encrypted/masked or display email for staff reference. |
| `firstname` | `VARCHAR(255)` | None | Encrypted user first name. |
| `lastname` | `VARCHAR(255)` | None | Encrypted user last name. |
| `password` | `VARCHAR(255)` | None | Bcrypt password hash. |
| `created_at` | `TIMESTAMPTZ` | None | Account creation timestamp (`NOW()`). |
| `failed_attempts` | `INTEGER` | None | Consecutive failed login attempt counter. |
| `is_locked` | `BOOLEAN` | None | Whether login lockout is active. |
| `lock_until` | `TIMESTAMPTZ` | None | Timestamp when temporary login lock expires. |
| `otp_code` | `VARCHAR(255)` | None | Hashed one-time verification code for MFA/reset. |
| `otp_expiry` | `TIMESTAMPTZ` | None | OTP expiration timestamp. |
| `status` | `VARCHAR(10)` | None | Presence indicator (`offline`/`online`). |
| `last_seen` | `TIMESTAMPTZ` | None | Timestamp of last verified activity. |
| `role` | `VARCHAR(20)` | None | Access role (`user`, `librarian`, `admin`). |
| `phone_number` | `VARCHAR(255)` | None | Encrypted patron/staff phone number. |
| `reset_token` | `VARCHAR(255)` | None | Hashed single-use password reset token. |
| `reset_token_expiry` | `TIMESTAMPTZ` | None | Password reset token expiration (30-min TTL). |
| `age` | `VARCHAR(255)` | None | Encrypted patron age field. |
| `is_active` | `BOOLEAN` | None | Account active flag (`FALSE` blocks login & borrowing). |
| `is_approved` | `BOOLEAN` | None | Staff/Admin approval flag (`FALSE` until verified). |
| `otp_enabled` | `BOOLEAN` | None | Whether email OTP MFA is enabled. |
| `pin_enabled` | `BOOLEAN` | None | Whether 6-digit PIN MFA is enabled. |
| `pin_code` | `VARCHAR(255)` | None | Bcrypt hash of 6-digit security PIN. |
| `pin_set_at` | `TIMESTAMPTZ` | None | Timestamp when PIN was configured. |
| `pin_reset_token` | `VARCHAR(255)` | None | Hashed single-use PIN reset token. |
| `pin_reset_token_expiry` | `TIMESTAMPTZ` | None | PIN reset token expiration timestamp. |
| `gender` | `VARCHAR(120)` | None | Patron demographic gender field. |
| `school` | `VARCHAR(255)` | None | Patron school or institution. |
| `city` | `VARCHAR(120)` | None | Patron city/municipality. |
| `province` | `VARCHAR(120)` | None | Patron province. |
| `education_level` | `VARCHAR(120)` | None | Patron education level. |
| `occupation` | `VARCHAR(120)` | None | Patron occupation. |
| `is_government` | `BOOLEAN` | None | Whether patron works for LGU/government. |
| `office_phone` | `VARCHAR(120)` | None | Office telephone for LGU personnel. |
| `valid_id_path` | `VARCHAR(512)` | None | Dropbox/storage path to uploaded Valid ID image. |
| `consent_granted_at` | `TIMESTAMPTZ` | None | UTC timestamp when patron accepted RA 10173 notice (`020`). |

#### Table: `login_sessions`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Auto-generated session ID. |
| `user_id` | `INTEGER` | Foreign Key (`users.id`) | Authenticated user owning the session. |
| `session_token` | `CHAR(32)` | Unique | Server-tracked active session token. |
| `login_at` | `TIMESTAMPTZ` | None | Session sign-in timestamp. |
| `last_active_at` | `TIMESTAMPTZ` | None | Most recent authenticated request timestamp. |
| `logout_at` | `TIMESTAMPTZ` | None | Explicit logout/revocation timestamp (`NULL` = active). |

#### Table: `qr_login_tokens`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Auto-generated QR handoff ID. |
| `token` | `VARCHAR(64)` | Unique | Ephemeral QR sign-in challenge token. |
| `user_id` | `INTEGER` | Foreign Key (`users.id`) | User confirming the QR sign-in (`NULL` while pending). |
| `status` | `VARCHAR(20)` | None | Token state (`pending`, `confirmed`, `expired`). |
| `created_at` | `TIMESTAMPTZ` | None | Challenge creation time. |
| `expires_at` | `TIMESTAMPTZ` | None | Challenge expiration time. |

#### Table: `auth_rate_limits`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `key` | `VARCHAR(255)` | Primary Key | Composite rate-limit bucket key (action + IP/identifier). |
| `attempts` | `INTEGER` | None | Hit count within current window (`>= 0`). |
| `window_start` | `TIMESTAMPTZ` | None | Start of current rate-limit window. |
| `blocked_until` | `TIMESTAMPTZ` | None | Optional lockout end timestamp (`NULL` if unblocked). |
| `updated_at` | `TIMESTAMPTZ` | None | Last bucket update timestamp. |

#### Table: `books`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Canonical numeric Book ID (`IDENTITY`). |
| `call_number` | `VARCHAR(255)` | None | Dewey / Library shelf call number. |
| `catalog_code` | `VARCHAR(64)` | Unique (Partial) | Normalized library catalog code (`uq_books_catalog_code` where not NULL). |
| `date_received` | `DATE` | None | Date acquired by the library. |
| `class` | `VARCHAR(500)` | None | Classification label or genre class. |
| `author` | `VARCHAR(1000)` | None | Author(s) of the work. |
| `title` | `VARCHAR(1000)` | None | Book title. |
| `isbn` | `VARCHAR(1000)` | Unique (Partial) | Optional ISBN (`uq_books_isbn_non_empty` normalized where non-empty). |
| `edition` | `VARCHAR(100)` | None | Book edition label. |
| `page_count` | `INTEGER` | None | Page count (`NULL` or `>= 0`). |
| `category` | `VARCHAR(500)` | None | Collection/subject category. |
| `source_of_fund` | `VARCHAR(255)` | None | Acquisition funding source. |
| `cost_price` | `NUMERIC(10, 2)` | None | Replacement/acquisition unit price in PHP. |
| `publisher` | `VARCHAR(1000)` | None | Publisher name. |
| `copy_right` | `VARCHAR(255)` | None | Copyright notice/year. |
| `subtitle` | `VARCHAR(500)` | None | Book subtitle. |
| `published_date` | `VARCHAR(20)` | None | Publication year or date string. |
| `description` | `TEXT` | None | Synopsis or catalog notes. |
| `language` | `CHAR(5)` | None | ISO language code (default `'en'`). |
| `thumbnail_url` | `VARCHAR(800)` | None | Validated cover image URL or asset path. |
| `api_source` | `VARCHAR(50)` | None | Metadata origin (`Manual`, `Google Books`, `Open Library`). |
| `is_borrowable` | `BOOLEAN` | None | `FALSE` for Reference / Room-Use-Only works. |
| `created_at` | `TIMESTAMPTZ` | None | Record creation timestamp. |
| `updated_at` | `TIMESTAMPTZ` | None | Record last-modified timestamp. |

#### Table: `book_inventory`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Inventory summary ID. |
| `book_id` | `INTEGER` | Foreign Key (`books.id`), Unique | One-to-one reference to catalog book. |
| `volumes` | `INTEGER` | None | Total cataloged copies (`>= 0`). |
| `available_copies` | `INTEGER` | None | Copies currently borrowable (`>= 0`). |
| `borrowed_copies` | `INTEGER` | None | Copies currently checked out (`>= 0`). |
| `damaged_copies` | `INTEGER` | None | Copies flagged `Damaged` or `Under Repair` (`>= 0`). |
| `destroyed_copies` | `INTEGER` | None | Copies flagged `Destroyed` (`>= 0`, added in `009`/`018`). |
| `lost_copies` | `INTEGER` | None | Copies flagged `Lost` (`>= 0`). |
| `condition_status` | `VARCHAR(32)` | None | Derived condition summary label (e.g., `All Good`). |
| `damage_notes` | `TEXT` | None | General inventory damage remarks. |
| `shelf_location` | `VARCHAR(255)` | None | Physical section/shelf designation. |
| `status` | `VARCHAR(50)` | None | Overall availability (`Available` or `Out of Stock`). |
| `created_at` | `TIMESTAMPTZ` | None | Row creation timestamp. |
| `updated_at` | `TIMESTAMPTZ` | None | Last recomputed timestamp. |

#### Table: `book_copies`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Physical copy ID. |
| `book_id` | `INTEGER` | Foreign Key (`books.id`) | Parent book title (`UNIQUE(book_id, copy_number)`). |
| `copy_number` | `INTEGER` | None | Sequential copy index (`>= 1`). |
| `accession_number` | `VARCHAR(64)` | Unique | Unique property barcode ID (e.g., `ICPL-0001-C001`). |
| `condition` | `VARCHAR(24)` | None | Physical state (`Good`, `Fair`, `Damaged`, `Destroyed`, `Lost`, `Under Repair`). |
| `circulation_status` | `VARCHAR(24)` | None | Loan status (`Available`, `Borrowed`, `Reserved`, `Unusable`). |
| `condition_notes` | `TEXT` | None | Per-copy inspection/repair comments. |
| `shelf_location` | `VARCHAR(120)` | None | Specific shelf location override. |
| `acquired_at` | `DATE` | None | Copy acquisition date. |
| `created_at` | `TIMESTAMPTZ` | None | Record creation timestamp. |
| `updated_at` | `TIMESTAMPTZ` | None | Optimistic concurrency update timestamp. |

#### Table: `library_cards`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Unique library card / transaction card ID. |
| `card_number` | `VARCHAR(32)` | Unique | Optional custom formatted card number. |
| `card_type_category` | `VARCHAR(20)` | None | Classification (`member` or `borrower`). |
| `user_id` | `INTEGER` | Foreign Key (`users.id`) | Linked member user (`NULL` for walk-in borrowers). |
| `firstname` | `VARCHAR(100)` | None | Encrypted/stored cardholder first name. |
| `lastname` | `VARCHAR(100)` | None | Encrypted/stored cardholder last name. |
| `phone_number` | `VARCHAR(100)` | None | Encrypted contact number (redacted for librarians). |
| `address` | `TEXT` | None | Encrypted street/barangay address (redacted for librarians). |
| `date_issued` | `DATE` | None | Card/loan issue date. |
| `date_return` | `DATE` | None | Scheduled loan due date. |
| `renewal1_checked` | `BOOLEAN` | None | Whether first renewal slot was used. |
| `renewal1_date` | `DATE` | None | Date first renewal occurred. |
| `renewal2_checked` | `BOOLEAN` | None | Whether second renewal slot was used. |
| `renewal2_date` | `DATE` | None | Date second renewal occurred. |
| `card_type` | `VARCHAR(20)` | None | Tier (`regular` or `city_govt`). |
| `valid_until` | `VARCHAR(200)` | None | Expiration date or `'Until Retirement'` for LGU staff. |
| `photo_path` | `VARCHAR(500)` | None | Cardholder photo storage path. |
| `registered_by` | `INTEGER` | Foreign Key (`users.id`) | Staff user who issued/created the card. |
| `created_at` | `TIMESTAMPTZ` | None | Record creation timestamp. |
| `updated_at` | `TIMESTAMPTZ` | None | Record update timestamp. |

#### Table: `library_card_books`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Loan line-item ID. |
| `card_id` | `INTEGER` | Foreign Key (`library_cards.id`) | Parent library card. |
| `book_id` | `INTEGER` | Foreign Key (`books.id`) | Canonical catalog book ID. |
| `copy_id` | `INTEGER` | Foreign Key (`book_copies.id`) | Specific claimed copy (`uq_lcb_active_copy` where active). |
| `book_title` | `VARCHAR(400)` | None | Snapshot of book title at checkout. |
| `book_author` | `VARCHAR(300)` | None | Snapshot of book author at checkout. |
| `book_isbn` | `VARCHAR(30)` | None | Snapshot of ISBN at checkout. |
| `quantity` | `INTEGER` | None | Quantity checked out on line item (`>= 1`). |
| `loan_status` | `VARCHAR(30)` | None | Status (`borrowed`, `returned`, `overdue`, `lost`, `replacement_pending`, `replaced`, `paid_equivalent`, `waived`). |
| `added_at` | `TIMESTAMPTZ` | None | Loan creation timestamp. |
| `returned_at` | `TIMESTAMPTZ` | None | Loan closure timestamp (`011`). |
| `fine_amount` | `NUMERIC(10, 2)` | None | Assessed fine amount (`>= 0`). |
| `fine_paid` | `BOOLEAN` | None | Whether loan fine is settled. |
| `fine_waived` | `BOOLEAN` | None | Whether loan fine was waived by Admin. |
| `fine_waived_by` | `BIGINT` | Foreign Key (`users.id`) | Admin who waived the fine. |
| `fine_waived_reason` | `TEXT` | None | Mandatory waiver justification. |
| `fine_waived_at` | `TIMESTAMPTZ` | None | Waiver timestamp. |
| `incident_reason` | `TEXT` | None | Reason noted on lost/damaged incidents. |
| `incident_type` | `VARCHAR(20)` | None | Incident classification (`lost` or `damaged`, `017`). |
| `affidavit_reference` | `TEXT` | None | Affidavit reference number/description for lost books (`017`). |
| `replacement_resolution` | `VARCHAR(30)` | None | Resolution mode (`replaced`, `paid_equivalent`, `waived`, `017`). |
| `replacement_resolved_by` | `BIGINT` | Foreign Key (`users.id`) | Admin resolving replacement (`017`). |
| `replacement_resolved_at` | `TIMESTAMPTZ` | None | Replacement resolution timestamp (`017`). |
| `replacement_resolution_reason` | `TEXT` | None | Audit note for replacement resolution (`017`). |
| `replacement_copy_id` | `BIGINT` | Foreign Key (`book_copies.id`) | Newly cataloged replacement copy (`017`). |
| `replacement_payment_id` | `BIGINT` | Foreign Key (`fine_payments.id`) | Linked payment receipt if paid equivalent (`017`). |

#### Table: `book_returns`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Return batch ID. |
| `card_id` | `INTEGER` | Foreign Key (`library_cards.id`) | Card returning books. |
| `return_date` | `DATE` | None | Effective return date. |
| `processed_by` | `INTEGER` | Foreign Key (`users.id`) | Staff user processing the return. |
| `created_at` | `TIMESTAMPTZ` | None | Record creation timestamp. |
| `overdue_days` | `INTEGER` | None | Server-computed late working days (`011`). |
| `fine_amount` | `NUMERIC(10, 2)` | None | Server-computed fine in PHP (`011`). |
| `fine_paid` | `BOOLEAN` | None | Full settlement status (`011`). |
| `fine_waived` | `BOOLEAN` | None | Admin waiver flag (`011`). |
| `fine_waived_by` | `BIGINT` | Foreign Key (`users.id`) | Admin who waived the return fine (`011`). |
| `fine_waived_reason` | `TEXT` | None | Waiver justification (`011`). |
| `fine_waived_at` | `TIMESTAMPTZ` | None | Waiver timestamp (`011`). |
| `returned_at` | `TIMESTAMPTZ` | None | Timestamp return finalized (`011`). |

#### Table: `book_return_items`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Returned volume line ID. |
| `return_id` | `INTEGER` | Foreign Key (`book_returns.id`) | Parent return batch. |
| `card_book_id` | `INTEGER` | Foreign Key (`library_card_books.id`) | Original loan line item. |
| `book_id` | `INTEGER` | Foreign Key (`books.id`) | Canonical catalog book ID (`012`). |
| `copy_id` | `INTEGER` | Foreign Key (`book_copies.id`) | Specific physical copy returned. |
| `book_title` | `VARCHAR(500)` | None | Snapshot title. |
| `book_author` | `VARCHAR(300)` | None | Snapshot author. |
| `book_isbn` | `VARCHAR(100)` | None | Snapshot ISBN. |
| `qty_returned` | `INTEGER` | None | Quantity returned in this batch. |
| `return_condition` | `VARCHAR(24)` | None | Inspection grade (`Good`, `Fair`, `Damaged`, `Destroyed`, `Lost`). |
| `condition_notes` | `TEXT` | None | Staff notes on returned copy state. |

#### Table: `fine_payments`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `BIGINT` | Primary Key | Fine payment ledger ID (`015`). |
| `idempotency_key` | `VARCHAR(128)` | Unique | Unique client request key preventing duplicate charges. |
| `card_id` | `BIGINT` | Foreign Key (`library_cards.id`) | Associated library card. |
| `return_id` | `BIGINT` | Foreign Key (`book_returns.id`) | Optional target return batch. |
| `card_book_id` | `BIGINT` | Foreign Key (`library_card_books.id`) | Optional target loan item. |
| `user_id` | `BIGINT` | Foreign Key (`users.id`) | Linked patron account if member. |
| `amount_paid` | `NUMERIC(10, 2)` | None | Amount collected (`> 0`). |
| `payment_method` | `VARCHAR(40)` | None | Payment channel (default `'cash'`). |
| `receipt_note` | `TEXT` | None | Optional official receipt reference note. |
| `recorded_by` | `BIGINT` | Foreign Key (`users.id`) | Staff user collecting payment. |
| `created_at` | `TIMESTAMPTZ` | None | Timestamp payment recorded. |

#### Table: `library_holidays`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `BIGINT` | Primary Key | Holiday entry ID (`016`). |
| `holiday_date` | `DATE` | Unique | Calendar date library is closed. |
| `name` | `VARCHAR(160)` | None | Official holiday/closure description. |
| `created_by` | `BIGINT` | Foreign Key (`users.id`) | Admin who registered the holiday. |
| `created_at` | `TIMESTAMPTZ` | None | Record creation timestamp. |

#### Table: `account_requests`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Request ticket ID. |
| `user_id` | `INTEGER` | Foreign Key (`users.id`) | Requesting patron ID. |
| `username` | `VARCHAR(255)` | None | Patron username/email identifier. |
| `request_type` | `VARCHAR(20)` | None | Type (`deactivate`, `delete`, `renew`, `register`). |
| `reason` | `TEXT` | None | Submitted justification text. |
| `status` | `VARCHAR(20)` | None | State (`pending`, `approved`, `rejected`). |
| `reviewed_by` | `INTEGER` | Foreign Key (`users.id`) | Reviewing staff user. |
| `reviewed_at` | `TIMESTAMPTZ` | None | Review timestamp. |
| `admin_note` | `TEXT` | None | Staff/admin decision notes. |
| `created_at` | `TIMESTAMPTZ` | None | Request submission timestamp. |
| `card_id` | `INTEGER` | Foreign Key (`library_cards.id`) | Card to renew (`uq_ar_pending_renew_card` if pending renew). |
| `renewal1_checked` | `BOOLEAN` | None | Snapshot/target flag for renewal 1. |
| `renewal1_date` | `DATE` | None | Snapshot/target date for renewal 1. |
| `renewal2_checked` | `BOOLEAN` | None | Snapshot/target flag for renewal 2. |
| `renewal2_date` | `DATE` | None | Snapshot/target date for renewal 2. |

#### Table: `announcements`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Announcement ID. |
| `title` | `VARCHAR(120)` | None | Notice headline. |
| `body` | `TEXT` | None | Announcement body content. |
| `category` | `VARCHAR(20)` | None | Category (`general`, `urgent`, `event`, `reminder`). |
| `pinned` | `BOOLEAN` | None | Pin priority flag. |
| `author` | `VARCHAR(100)` | None | Display sender name. |
| `target_user_id` | `INTEGER` | Foreign Key (`users.id`) | Target member (`NULL` = global public notice). |
| `created_at` | `TIMESTAMPTZ` | None | Publication timestamp. |
| `updated_at` | `TIMESTAMPTZ` | None | Last update timestamp. |

#### Table: `notification_reads`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Read-state record ID. |
| `user_id` | `INTEGER` | Foreign Key (`users.id`) | Member user (`UNIQUE(user_id, announcement_id)`). |
| `announcement_id` | `INTEGER` | Foreign Key (`announcements.id`) | Announcement read/dismissed. |
| `read_at` | `TIMESTAMPTZ` | None | Read timestamp. |
| `dismissed` | `BOOLEAN` | None | Whether user dismissed notice from feed. |

#### Table: `staff_appearance`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Preference row ID. |
| `user_id` | `INTEGER` | Foreign Key (`users.id`), Unique | Staff account ID. |
| `theme` | `VARCHAR(20)` | None | Selected UI theme key (default `'default'`). |
| `language` | `VARCHAR(20)` | None | UI language (`english`, `tagalog`, `hiligaynon`). |
| `updated_at` | `TIMESTAMPTZ` | None | Last preference update timestamp. |

#### Table: `user_appearance`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Member preference row ID. |
| `user_id` | `INTEGER` | Foreign Key (`users.id`), Unique | Member account ID. |
| `theme` | `VARCHAR(20)` | None | Selected UI theme key (default `'ocean'`). |
| `language` | `VARCHAR(20)` | None | UI language (`english`, `tagalog`, `hiligaynon`). |
| `updated_at` | `TIMESTAMPTZ` | None | Last preference update timestamp. |

#### Table: `user_favorites`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Favorite bookmark ID. |
| `user_id` | `INTEGER` | Foreign Key (`users.id`) | Member user (`UNIQUE(user_id, book_id)`). |
| `book_id` | `INTEGER` | Foreign Key (`books.id`) | Bookmarked book ID. |
| `created_at` | `TIMESTAMPTZ` | None | Timestamp bookmarked. |

#### Table: `user_search_history`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Search log ID. |
| `user_id` | `INTEGER` | Foreign Key (`users.id`) | Member who ran the query. |
| `query` | `VARCHAR(255)` | None | Recorded search keyword string. |
| `searched_at` | `TIMESTAMPTZ` | None | Search execution timestamp. |

#### Table: `events`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Calendar event ID. |
| `title` | `VARCHAR(255)` | None | Event title. |
| `description` | `TEXT` | None | Event details. |
| `event_date` | `DATE` | None | Event start date. |
| `end_date` | `DATE` | None | Optional multi-day end date (`005`). |
| `start_time` | `TIME` | None | Optional start time. |
| `end_time` | `TIME` | None | Optional end time. |
| `all_day` | `BOOLEAN` | None | All-day event flag (`005`). |
| `timezone` | `VARCHAR(64)` | None | Event timezone (default `'Asia/Manila'`, `005`). |
| `audience` | `VARCHAR(20)` | None | Target group (`all`, `members`, `staff`, `005`). |
| `location` | `VARCHAR(255)` | None | Venue inside or outside the library. |
| `image` | `VARCHAR(500)` | None | Legacy image field. |
| `cover_image` | `VARCHAR(500)` | None | Event banner asset path (`005`). |
| `category` | `VARCHAR(32)` | None | Category slug matching `event_categories`. |
| `recurrence_freq` | `VARCHAR(16)` | None | Frequency (`daily`, `weekly`, `monthly`, `yearly`, `006`). |
| `recurrence_interval` | `INTEGER` | None | Repeat interval `1..12` (`006`). |
| `recurrence_weekdays` | `SMALLINT[]` | None | Weekly days array (`006`). |
| `recurrence_day_of_month` | `SMALLINT` | None | Monthly day `1..31` (`006`). |
| `recurrence_until` | `DATE` | None | Optional recurrence end date (`006`). |
| `recurrence_count` | `INTEGER` | None | Max occurrences `1..366` (`006`). |
| `created_at` | `TIMESTAMPTZ` | None | Record creation timestamp. |

#### Table: `event_categories`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Event category ID (`005`). |
| `slug` | `VARCHAR(32)` | Unique | Programmatic identifier (`general`, `workshop`, `holiday`, `exhibit`, `closure`). |
| `name` | `VARCHAR(80)` | None | Display category title. |
| `color` | `VARCHAR(20)` | None | Hex badge color. |
| `is_system` | `BOOLEAN` | None | Protected default category flag. |
| `created_at` | `TIMESTAMPTZ` | None | Creation timestamp. |

#### Table: `event_exceptions`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Recurrence exception ID (`006`). |
| `event_id` | `INTEGER` | Foreign Key (`events.id`) | Parent recurring event (`UNIQUE(event_id, original_date)`). |
| `original_date` | `DATE` | None | Occurrence date being overridden or skipped. |
| `action` | `VARCHAR(16)` | None | Exception action (`skipped` or `modified`). |
| `title` | `VARCHAR(255)` | None | Overridden occurrence title. |
| `description` | `TEXT` | None | Overridden occurrence description. |
| `event_date` | `DATE` | None | Rescheduled occurrence start date. |
| `end_date` | `DATE` | None | Rescheduled occurrence end date. |
| `start_time` | `TIME` | None | Overridden start time. |
| `end_time` | `TIME` | None | Overridden end time. |
| `all_day` | `BOOLEAN` | None | Overridden all-day toggle. |
| `location` | `VARCHAR(255)` | None | Overridden location. |
| `category` | `VARCHAR(32)` | None | Overridden category slug. |
| `cover_image` | `VARCHAR(500)` | None | Overridden banner path. |
| `created_at` | `TIMESTAMPTZ` | None | Exception creation timestamp. |

#### Table: `event_reminders`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Reminder rule ID (`007`). |
| `event_id` | `INTEGER` | Foreign Key (`events.id`) | Target event (`UNIQUE(event_id, remind_before_minutes)`). |
| `remind_before_minutes` | `INTEGER` | None | Lead time (`10`, `30`, `60`, `1440` minutes). |
| `created_at` | `TIMESTAMPTZ` | None | Creation timestamp. |

#### Table: `event_reminder_log`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Delivery deduplication ID (`007`). |
| `event_id` | `INTEGER` | Foreign Key (`events.id`) | Target event (`UNIQUE(event_id, occurrence_date, remind_before_minutes)`). |
| `occurrence_date` | `DATE` | None | Occurrence date notified. |
| `remind_before_minutes` | `INTEGER` | None | Lead-time offset triggered. |
| `sent_at` | `TIMESTAMPTZ` | None | Dispatch timestamp. |
| `recipient_count` | `INTEGER` | None | Number of emailed recipients. |

#### Table: `backup_logs`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Backup execution log ID. |
| `backup_type` | `VARCHAR(20)` | None | Execution trigger (`auto` or `manual`). |
| `scope` | `VARCHAR(100)` | None | Snapshot scope (`Database + Files`). |
| `file_name` | `VARCHAR(255)` | None | Generated archive file name. |
| `file_size_bytes` | `BIGINT` | None | Archive size in bytes. |
| `dropbox_path` | `VARCHAR(500)` | None | Destination path inside Dropbox. |
| `status` | `VARCHAR(20)` | None | Result (`success` or `failed`). |
| `error_message` | `TEXT` | None | Diagnostic message if failed. |
| `created_at` | `TIMESTAMPTZ` | None | Backup timestamp. |

#### Table: `system_settings`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Singleton configuration row (`DEFAULT 1`). |
| `maintenance_enabled` | `BOOLEAN` | None | Global maintenance mode toggle. |
| `maintenance_message` | `TEXT` | None | Custom maintenance banner message. |
| `bypass_role` | `VARCHAR(30)` | None | Role allowed access during maintenance (`admin`). |
| `lockdown_enabled` | `BOOLEAN` | None | Emergency read/access lockdown toggle. |
| `backup_frequency` | `VARCHAR(20)` | None | Schedule (`hourly`, `daily`, `weekly`, `monthly`, `off`). |
| `updated_at` | `TIMESTAMPTZ` | None | Last setting change timestamp. |

#### Table: `error_logs`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Error/audit entry ID (`003`). |
| `level` | `VARCHAR(20)` | None | Severity (`error`, `security`, `warning`, `info`). |
| `source` | `VARCHAR(40)` | None | Origin component (`API`, `Client`, `404`, `Auth`, `Admin`). |
| `route` | `VARCHAR(255)` | None | Request path or endpoint. |
| `method` | `VARCHAR(12)` | None | HTTP method (`GET`, `POST`, etc.). |
| `status_code` | `INTEGER` | None | Returned HTTP status code. |
| `message` | `TEXT` | None | Sanitized summary message. |
| `details` | `TEXT` | None | Scrubbed structured/audit details. |
| `user_email` | `VARCHAR(255)` | None | Actor identifier (if known). |
| `resolved` | `BOOLEAN` | None | Admin resolution flag. |
| `created_at` | `TIMESTAMPTZ` | None | Server-generated UTC timestamp. |

---

## 8. Technical Documentation

### 8.1 Technology Stack

| Layer | Technology / Package | Version | Purpose |
| :--- | :--- | :--- | :--- |
| **Framework & Runtime** | Next.js (`next`) / React (`react`, `react-dom`) | `^16.4.6` / `^19.3.1` | Full-stack App Router SSR/API platform. |
| **Language** | TypeScript (`typescript`) | `^7.0.2` | Strict static typing across client and server. |
| **Styling & UI Primitives** | Tailwind CSS (`tailwindcss`) & Radix UI (`@radix-ui/react-*`) | `^4.3.5` / `^1.3–^2.2` | Multi-theme design system and accessible dialogs/menus. |
| **Motion & Visualization** | `framer-motion`, `three`, `@react-three/fiber`, `chart.js`, `react-chartjs-2`, `lucide-react` | `^14.14.0` / `^0.187.0` / `^4.6.1` | Hero 3D scenes, dashboard charts, and icons. |
| **Database Client** | `@supabase/supabase-js`, `@supabase/ssr`, `@supabase/server` | `^2.119.2` / `^0.12.7` | PostgreSQL querying and transactional RPC invocation. |
| **Validation & Security** | `zod`, `bcryptjs`, Node `crypto` | `^4.6.7` / `^3.0.3` | Schema validation, password/PIN hashing, HMAC/Fernet/timing-safe checks. |
| **Data Fetching** | `swr` | `^2.5.1` | Stale-while-revalidate client caching for portal views. |
| **Testing & Quality** | `vitest`, `@playwright/test`, `@axe-core/playwright`, `eslint`, k6 | `^5.1.2` / `^1.65.1` / `^4.14.1` | Regression tests (130 tests), E2E browser/a11y specs, linting, and load tests. |

### 8.2 Project Structure and Modules

| Directory / File | Responsibility |
| :--- | :--- |
| `src/app/(public)/` | Public landing, `/browse` catalog, About Us, `/login`, `/signup`, `/scan-qr`, `/maintenance`. |
| `src/app/user/` | Member Portal pages (`home`, `browse`, `borrowed`, `borrow-history`, `settings`). |
| `src/app/(staff)/` | Protected Librarian (`/librarian/*`) and Administrator (`/admin/*`, `/dashboard`, `/system-settings`, `/admin-settings`) views. |
| `src/app/api/` | 31 REST Route Handlers (`admin/*`, `auth/*`, `user/*`, `backup`, `cron/event-reminders`, `dashboard/stats`, `error-logs`, `health/supabase`, `public/books`, `staff/appearance`, `storage/upload`, `check_email`). |
| `src/middleware.ts` | Edge security gate: CSRF Origin/Referer verification, maintenance/lockdown fail-closed check (`503`), and role routing. |
| `src/services/` | Domain business orchestration (`auth.service.ts`, `dashboard.service.ts`, event reminders). |
| `src/repositories/` | Data access modules (`books.ts`, `inventory.ts`, `library-cards.ts`, `returns.ts`, `users.ts`, `member.ts`, `holidays.ts`, `events.ts`, `announcements.ts`, `account-requests.ts`, `auth.repository.ts`). |
| `src/validators/` | Strict Zod validation schemas (`admin.ts`, `auth.ts`, `events.ts`, `user.ts`) synchronized with `policy.ts`. |
| `src/lib/` | Cross-cutting utilities: `auth/` (`rbac.ts`, `session.ts`, `rate-limit.ts`, `cron.ts`, `qr.ts`), `circulation/` (`policy.ts`, `rules.ts`), `audit/`, `crypto/`, `email/`, `storage/`, `supabase/`, `errors.ts`, `staff-i18n.ts`. |
| `src/components/` | UI components for circulation, catalog, login/signup, shells/navigation, charts, and landing pages. |
| `supabase/migrations/` | Ordered SQL migrations `001_initial_schema.sql` through `020_add_consent_timestamp.sql`. |
| `tests/` & `test/k6/` | Vitest regression suites (`tests/regression/wave*-*.test.ts`), unit checks, Playwright E2E suite (`tests/e2e/`), and k6 load test (`test/k6/load.js`). |
| `.github/workflows/` | Automated CI security pipeline (`security.yml`). |
| `AGENT_CONSTRAINTS.md` | Governance lock documenting protected baseline rules for future contributors. |

### 8.3 Installation and Configuration

#### Prerequisites
- **Node.js:** v20.x LTS or newer (`npm` included)
- **Database:** Supabase PostgreSQL project (with SQL Editor or Supabase CLI access)
- **Optional Tooling:** Playwright Chromium (`npx playwright install chromium`), `k6` CLI for load benchmarks

#### Step 1 — Install Dependencies
```powershell
npm ci --legacy-peer-deps
```

#### Step 2 — Configure Environment Variables
Copy `.env.example` to `.env.local` and supply environment-appropriate keys (sample placeholder values shown below — never commit real secrets):

```env
# Supabase Configuration
SUPABASE_URL=https://your-project-ref.supabase.co
SUPABASE_PUBLISHABLE_KEY=sb_publishable_example_placeholder
SUPABASE_SECRET_KEY=sb_secret_example_placeholder
NEXT_PUBLIC_SUPABASE_URL=https://your-project-ref.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_example_placeholder

# Application Signing & Legacy Encryption Keys
SECRET_KEY=replace-with-long-random-hex-secret
ENCRYPTION_KEY=replace-with-fernet-base64-key
PII_ENCRYPTION_KEY=replace-with-fernet-base64-key
EMAIL_ENCRYPTION_KEY=replace-with-fernet-base64-key

# Dropbox Storage (Book Covers, Valid IDs & Backups)
DROPBOX_APP_KEY=sample_dropbox_app_key
DROPBOX_APP_SECRET=sample_dropbox_app_secret
DROPBOX_REFRESH_TOKEN=sample_dropbox_refresh_token
DROPBOX_COVERS_FOLDER=/Iloilo_Public_Library_Covers
DROPBOX_EVENTS_FOLDER=/Iloilo_Public_Library_Events
DROPBOX_FOLDER=/Iloilo_Public_Library_Backups

# Resend Email API
RESEND_API_KEY=re_sample_api_key
RESEND_FROM=onboarding@resend.dev
EVENT_REMINDER_EMAILS_ENABLED=false

# Scheduled Cron & Fine Policy Configuration
CRON_SECRET=replace-with-strong-cron-secret
MAXIMUM_OVERDUE_FINE_CAP_PHP=500
```

#### Step 3 — Initialize & Migrate Database
Apply all SQL migration scripts in numerical order (`001_initial_schema.sql` through `020_add_consent_timestamp.sql`) using the Supabase Dashboard SQL Editor or `supabase db push`. Migrations `010`–`020` include idempotent `IF NOT EXISTS` and `CREATE OR REPLACE` guards.

#### Step 4 — Run, Build & Verify
```powershell
# Start local development server on http://localhost:3000
npm run dev

# Build for production
npm run build

# Mandatory Quality & Security Verification Gates (All must exit 0)
npx tsc --noEmit
npm run lint
npm test
npx playwright test tests/e2e/smoke.spec.ts
```

*Governance Note:* All future modifications must adhere to [AGENT_CONSTRAINTS.md](file:///c:/Users/neil/publiclibrary/AGENT_CONSTRAINTS.md) to preserve OWASP Top 10 protections, RA 10173 compliance, centavo currency precision, and DASMO MySQL portability readiness.
