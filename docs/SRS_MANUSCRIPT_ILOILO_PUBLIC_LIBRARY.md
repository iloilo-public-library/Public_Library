<div align="center">

<br /><br /><br />

# Iloilo City Public Library Management System

### Software Requirements Specification

*Dr. Graciano Lopez Jaena Learning Resource Center & Museum — Unified Cloud-Ready Digital Library Platform*

<br /><br />

**Version:** 3.0 (Hardened Release)  
**Status:** For Head IT & Stakeholder Review  
**Prepared by:** Group 3  
**Date:** December 1, 2026

<br /><br /><br />

</div>

<div style="page-break-after: always;"></div>

## 1. Introduction

### 1.1 Document Purpose

This Software Requirements Specification (SRS) explains how the **Iloilo City Public Library Management System** works, what rules it enforces, how it protects patron data, and how to run and maintain it. It is written for both **library leadership and non-technical stakeholders** reviewing day-to-day operations and the **Head of Information Technology at DASMO Iloilo City** preparing for production sign-off and future City Hall MySQL migration.

> **How to Read This Document:**
> - **Sections 1 through 6** are written in clear, everyday language so library heads, librarians, and city officials can understand every workflow, rule, and safety feature without needing an IT background. Short **IT Reference** notes appear at the bottom of technical items so IT reviewers can trace exact system modules.
> - **Sections 7 and 8** provide the complete database map, column dictionary, software list, and installation guide for the Head IT and technical operations team.

### 1.2 Product Scope

Previously, the project began as the PHINMA University of Iloilo Cybersecurity-Enhanced Library Management System (CELMS) capstone prototype running on a **single local office computer** using Python Flask and a local XAMPP MySQL database (`127.0.0.1:5000`, with 14 initial tables). Files were stored only on that computer's hard drive, public book fields were locked with local encryption keys that prevented normal search, and backups stopped if that computer turned off.

Version 3.0 upgrades and hardens that foundation into an **always-online, 29-table cloud-ready web portal** built on **Next.js 16 (TypeScript) and Supabase PostgreSQL**, preserving core security features such as the Iloilo City trivia CAPTCHA, email OTP, RBAC, and encryption:
- **Public Book Search & Info:** Anyone can search the library catalog online (`/browse`), check real-time shelf availability, see upcoming library events, and read library announcements.
- **Flexible, Protected Sign-In:** Patrons and staff can sign in with a password, a quick QR code scan, an optional email One-Time Passcode (OTP), or a 6-digit security PIN, and reset forgotten passwords or PINs by email.
- **3-Step Online Membership Sign-Up:** Citizens apply online in three guided steps, upload a Valid ID photo, and explicitly check the mandatory Philippine Data Privacy Act (RA 10173) consent box.
- **Member Self-Service Portal:** Approved members can view borrowed books and due dates, request renewals online, review borrowing history and fines, save favorite books, manage notifications, and switch between English, Filipino, and Hiligaynon or choose from 6 dark and daylight themes.
- **Librarian & Administrator Workspaces:** Staff track every individual physical book copy (`book_copies`), process borrow and return transactions safely without double-counting, collect overdue fines or record waivers, issue permanent wallet-sized library cards, approve patron accounts, download safe spreadsheet exports, back up files to Dropbox, and review audit logs.

**Outside Scope:**
- The old Python Flask prototype (`legacy-flask/`) is kept only for historical reference and will not be deployed or maintained.
- Online payment apps or credit cards (such as GCash, Maya, or online banking gateways) are not directly connected; staff record all fine payments at the front desk in Philippine Pesos (PHP).
- Specialized hardware such as walk-through RFID security gates or proprietary thermal receipt drivers are not integrated; library cards and borrowing slips print cleanly from standard web browsers.

### 1.3 Definitions and Terminology (Plain-Language Glossary)

| Term | Plain-English Meaning |
| :--- | :--- |
| **Administrator (`admin`)** | Top-level library system manager. Has full control over staff and member accounts, role approvals, fine waivers, lost-book settlements, holiday closures, emergency system lockdowns, cloud backups, and audit logs. |
| **Librarian (`librarian`)** | Front-desk library staff. Manages book cataloging, individual copy conditions, library card creation, checkouts, returns, renewals, fine collection, events, and announcements. Cannot view private patron phone numbers, home addresses, or Valid ID images. |
| **Registered Member (`user`)** | Approved citizen patron with a personal portal account linked to a member library card. Can track loans, save favorites, and request renewals online. |
| **Walk-In Borrower (`borrower`)** | Visitor assisted directly at the front desk by staff using a walk-in library card record without needing an online account. |
| **Copy-Level Inventory (`book_copies`)** | Tracking each physical copy of a book individually instead of only keeping one lump-sum count, so staff know exactly which physical copy is available, borrowed, damaged, or lost. |
| **Accession Number** | Unique sticker/barcode property number placed on each individual physical copy (for example, `ICPL-0001-C001`). |
| **Role-Based Access Control (RBAC)** | Digital permission levels ensuring patrons, librarians, and administrators can only see pages and perform actions allowed for their role. |
| **All-or-Nothing Saving (Atomic RPC)** | A database safety rule where multi-step actions (like checking out a book and updating shelf counts) either succeed completely together or cancel cleanly together—never leaving half-finished or mismatched records. |
| **Multi-Factor Authentication (MFA / OTP / PIN)** | Extra sign-in checks beyond a password, such as a temporary code sent by email (OTP) or a 6-digit personal PIN. |
| **Centavo Integer Math** | Counting money strictly in whole centavos inside the computer (for example, storing ₱500.00 as `50000` centavos) so rounding errors can never add or drop a single centavo. |
| **RA 10173** | Philippine Data Privacy Act of 2012, which requires clear citizen consent before collecting personal details and strict protection of personal information and Valid IDs. |
| **Security Shields (RLS / CSP / CSRF / SSRF)** | Built-in safety locks that block direct database snooping (RLS), stop unsafe browser scripts (CSP), reject forged web requests from outside sites (CSRF), and prevent the server from fetching internal/private network links (SSRF). |
| **DASMO** | The Iloilo City Government IT environment where the database is planned to move from cloud PostgreSQL to an on-premise MySQL server in Phase 2. |

### 1.4 Document Overview

- **Section 2 (Product Overview):** Plain-language summary of how the portal works for each user group, current limits, external tools used, and future plans.
- **Section 3 (System Requirements):** Screens and devices supported, 16 core system features (`FR-01`–`FR-16`), 10 quality standards (`NFR-01`–`NFR-10`), 12 library policy rules (`BR-01`–`BR-12`), and privacy/security safeguards.
- **Section 4 (MVP and Future Direction):** What is ready for launch today and the step-by-step plan for the future DASMO MySQL handover.
- **Section 5 (System Flowchart):** Visual step-by-step diagrams for Sign-In Safety Checks and Book Borrowing/Return Workflows.
- **Section 6 (Use Case Diagram):** Actor overview diagram plus 10 step-by-step guides (`UC-01`–`UC-10`) showing normal actions and error handling.
- **Section 7 (ERD and Data Dictionary):** Plain-language table guide plus complete technical diagram and column reference for all 29 database tables (`001`–`025`).
- **Section 8 (Technical Documentation):** Software versions, folder guide, environment setup, and terminal commands for IT staff.

---

## 2. Product Overview

### 2.1 Product Perspective

The Iloilo City Public Library Management System is a unified, modern web portal used through ordinary desktop or mobile web browsers. Citizens browse books and manage their accounts online, while librarians and administrators sign in to dedicated front-desk workspaces.

Behind the scenes, all safety rules—such as verifying who is signed in, checking staff roles, enforcing borrowing limits, and calculating overdue fines in centavos—run directly inside the application server (`Next.js`), not solely inside cloud database settings. This makes the system resilient today and simplifies moving the database to City Hall's **DASMO MySQL** server later, with **38.5% (`10` of `26`)** of audited security fixes relying on PostgreSQL-specific features documented for conversion.

### 2.2 Product Functions

- **Public Visitors:** Search and filter the library catalog by title, author, category, ISBN, or accession barcode; see whether a book is *Available to Borrow* or *Reading Room Only*; inspect shelf locations; read library announcements and events; register online with Valid ID upload; or sign in via QR code.
- **Registered Members:** Sign in securely with password, email OTP, 6-digit PIN, or QR scan; see active borrowed books and due dates; submit online renewal requests; view borrow history and any unpaid fines; bookmark favorites and check search history; read personal notifications; switch UI themes or languages (`English`, `Filipino`, `Hiligaynon`); and request account deactivation or deletion.
- **Librarians:** View daily circulation summaries; add books (manually or via ISBN lookup) and track individual copies; register Member and Walk-In Borrower cards; lend and return books; handle renewals, overdue fine payments, and damaged/lost reports; print reusable physical library cards and borrowing receipts; review patron sign-up and renewal requests; and post announcements or events (with patron contact phone numbers, home addresses, and Valid ID photos automatically hidden).
- **Administrators:** Perform every librarian task plus approve librarian/admin accounts, assign or revoke roles, waive overdue fines with recorded justification, handle backdated staff corrections, mark lost-book replacements as settled, delete erroneous return/audit records, view encrypted patron Valid IDs and contact details, export CSV reports, manage library closed holidays, toggle maintenance mode or emergency lockdown, review security logs, and trigger Dropbox cloud backups.

### 2.3 Target Users

| User Group | System Role | What They Do in the System |
| :--- | :--- | :--- |
| **Public Visitor** | Visitor (Not signed in) | Searches the public book catalog, views events and About Us info, registers for membership, and signs in. |
| **Registered Member** | `user` | Uses the Member Portal (`/user/*`) to track personal loans, submit renewal requests, save favorites, and adjust language or theme settings. |
| **Librarian** | `librarian` | Runs daily front-desk catalog, copy inventory, and circulation tasks (`/librarian/*`); private patron contact info and Valid ID images are hidden. |
| **Administrator** | `admin` | Manages staff approvals, roles, fine waivers, closed holidays, maintenance/lockdown, security logs, and Dropbox backups (`/admin/*`, `/system-settings`). |
| **DASMO IT Team** | IT Operations | Hosts the application, manages environment secrets, runs security checks, applies database updates, and oversees the future MySQL transition. |

### 2.4 Product Limitations

- **Front-Desk Payments Only:** Fines and lost-book payments are collected in person and recorded by staff; no online credit card or e-wallet payment checkout is integrated.
- **Requires Internet Connection:** Because all staff terminals share live inventory counts to prevent double-lending, an active internet connection is required.
- **Standard Browser Printing:** Physical library cards and borrowing slips print through standard browser print dialogs (`window.print()`) rather than specialized thermal receipt hardware drivers.
- **Retention Cleanup Safeguard:** The System Settings page displays official retention periods and locks destructive cleanup buttons under Legal Hold until automated server purge jobs are enabled in Phase 3.
- **Database Procedures Use PostgreSQL Today:** All-or-nothing borrow, return, and book-creation routines currently run as PostgreSQL stored procedures (`001`–`025`) and will be translated into MySQL transactions during the DASMO handover.

### 2.5 Assumptions and Dependencies

- Users have a current web browser (Chrome, Edge, Firefox, or Safari) with JavaScript and cookies enabled.
- Production servers run Node.js 20 or newer over encrypted HTTPS connections.
- The system connects to four external services:
  - **Supabase PostgreSQL:** Stores all library records (`001` through `025` database updates applied).
  - **Dropbox:** Safely stores uploaded book covers, event banners, Valid ID images, card photos, and compressed backup archives.
  - **Resend Email Service:** Sends login OTP codes, password/PIN reset links, and optional event reminder emails.
  - **Open Library & Google Books:** Looks up book details and cover images when staff enter an ISBN (with built-in URL safety checks blocking private network addresses).
- All loan dates, overdue day calculations, closed holidays, and overnight reminders follow **Philippine Time (`Asia/Manila`, UTC+8)**.

### 2.6 Future Scope

- **Phase 2 (City Hall MySQL Handover):** Move database operations from cloud PostgreSQL (`444` table queries across `54` files and `8` stored procedures) to City Hall's on-premise **DASMO MySQL 8+ / MariaDB** server.
- **Phase 3 (Governance & Quality Expansion):** Activate automated scheduled record purging synchronized with Legal Hold, run automated live browser accessibility (`axe-core`) and high-traffic stress (`k6`) checks in CI, and publish formal IT recovery runbooks.
- **Future Conveniences:** Optional SMS due-date reminders, offline front-desk fallback queue, and direct USB/RFID hardware integrations.

---

## 3. System Requirements

### 3.1 External Interfaces

- **Screens & Accessibility:** Works across desktop monitors, tablets, and phones. Offers 6 high-contrast themes (midnight dark variants plus 4 bright daylight themes: Light, Cobalt, Riso Cream, Raw Clay), large 44x44px buttons, keyboard navigation inside menus and pop-ups, and full English, Filipino, and Hiligaynon translations.
- **Office Hardware:** Works with everyday PCs, mobile devices, USB barcode scanners (typing ISBN or Accession numbers straight into search boxes), and standard office printers for wallet-sized physical library cards and transaction receipts.
- **Connected Online Services:** Communicates over secure HTTPS links with Supabase PostgreSQL for live library data, Dropbox for protected document and backup storage, Resend for verification emails, and Google Books / Open Library for optional ISBN metadata auto-fill.

### 3.2 Functional Requirements

#### FR-01 — Flexible Sign-In and Instant Sign-Out Control
- **Who Uses It:** Registered Members, Librarians, Administrators
- **What the System Does:** Lets users sign in using email or username plus password, passes an Iloilo City trivia CAPTCHA check to block automated bots, supports optional email One-Time Passcodes (OTP), 6-digit PINs, or a quick QR scan, and lets users reset forgotten passwords or PINs using single-use links valid for 30 minutes.
- **How We Verify It Works:** Each sign-in creates an active tracked session; 5 consecutive wrong attempts lock the account temporarily for protection; signing out immediately voids the browser session so even a saved cookie cannot reopen private pages.
- *IT Reference:* `auth.service.ts`, `login_sessions` (`logout_at IS NULL`), HTTP `401`/`423`.

#### FR-02 — Online Patron Sign-Up and Mandatory Data Privacy Consent
- **Who Uses It:** Public Visitors
- **What the System Does:** Guides new patrons through a 3-step registration form collecting personal details, a clear photo of their Valid ID, a strong password, and mandatory agreement to the RA 10173 Data Privacy notice.
- **How We Verify It Works:** Submitting without checking the privacy consent box is blocked on both the screen and the server. Approved submissions save as "Pending Approval" alongside the exact UTC date and time privacy consent was granted.
- *IT Reference:* `SignupWizard.tsx`, `validators/auth.ts`, migration `020_add_consent_timestamp.sql` (`consent_granted_at`).

#### FR-03 — Plain-Language Public Book Search
- **Who Uses It:** Public Visitors, Registered Members
- **What the System Does:** Allows anyone to search books by title, author, category, ISBN, call number, or physical copy accession number, showing clear plain-language tags like *Shelf Location / Call Number*, *Available to Borrow*, and *Reading Room Only*.
- **How We Verify It Works:** Matching books load quickly using high-speed search indexes, display accurate on-shelf counts, and provide clear front-desk borrowing instructions when a book is clicked.
- *IT Reference:* `/browse`, `BookDetailModal`, `books` / `book_inventory` / `book_copies`, `pg_trgm` indexes.

#### FR-04 — Safe Book Creation with Individual Copy Tracking
- **Who Uses It:** Librarians, Administrators
- **What the System Does:** Creates a book title, its summary stock record, and every physical copy row together as one all-or-nothing step, optionally fetching details automatically by ISBN.
- **How We Verify It Works:** If a catalog code or accession barcode already exists, the entire save cancels cleanly without leaving half-saved book records or broken stock counts.
- *IT Reference:* `create_book_with_copies` RPC (`018`, `021`), `BookConflictError` (`409`).

#### FR-05 — Physical Copy Condition & Anti-Resurrection Rules
- **Who Uses It:** Librarians, Administrators
- **What the System Does:** Tracks each individual copy's physical condition (*Good*, *Fair*, *Damaged*, *Destroyed*, *Lost*, *Under Repair*) and availability (*Available*, *Borrowed*, *Reserved*, *Unusable*), preventing simultaneous conflicting edits.
- **How We Verify It Works:** Copies marked *Destroyed* or *Lost* cannot be accidentally placed back into circulation, simultaneous edits by two staff members return a conflict warning instead of overwriting data, and total book counts automatically recalculate from individual copies.
- *IT Reference:* `src/repositories/inventory.ts`, `book_copies.updated_at` optimistic check (`409`), migrations `014`/`017`/`018`.

#### FR-06 — Permanent Printable Library Cards and Borrowing Slips
- **Who Uses It:** Librarians, Administrators
- **What the System Does:** Lets staff issue Member or Walk-In Borrower library cards and print two separate documents: a permanent wallet-sized Library Card for everyday visits, and a transaction receipt showing borrowed titles and due dates.
- **How We Verify It Works:** The permanent physical card displays the official library seal, patron name and photo, card ID, membership tier, validity dates, scannable barcode, and signature lines without cluttering it with single-visit book lists.
- *IT Reference:* `/admin/library-cards`, `/librarian/library-cards`, `PrintLibraryCardModal`.

#### FR-07 — Safe Book Checkout & Borrowing Limit Enforcement
- **Who Uses It:** Librarians, Administrators
- **What the System Does:** Checks patron eligibility and completes checkouts all-or-nothing so two front-desk clerks can never lend the exact same copy at the exact same moment.
- **How We Verify It Works:** If two staff click Checkout on the last available copy simultaneously, one succeeds and the second is safely blocked. Borrowing is also blocked if a patron is inactive, has an expired card, has a pending lost-book replacement, owes ₱1.00 or more in unpaid fines, already holds 5 books, or selects a *Reference / Reading Room Only* book. Registered patrons can also submit borrow requests from the catalog (`borrow_requests`), which staff can approve with one-click Borrowing Form auto-fill.
- *IT Reference:* `borrow_book_copy_atomic` / `borrow_card_books_atomic` RPCs (`503` fail-closed, `400`/`403`/`409`).

#### FR-08 — Book Returns & Automatic Working-Day Fine Calculation
- **Who Uses It:** Librarians, Administrators
- **What the System Does:** Records returned books alongside their inspected condition and calculates overdue fines automatically at ₱10.00 per open working day per book (Monday to Saturday, skipping Sundays and declared library holidays), capped at ₱500.00.
- **How We Verify It Works:** Submitting a return twice for the same loan is rejected cleanly so fines cannot double. Overdue math executes strictly in integer centavos, pauses on Sundays and closed holidays, stops at the ₱500.00 cap, and updates stock counts together in one safe step.
- *IT Reference:* `process_book_return_atomic` RPC (`021`), `policy.ts`, `rules.ts`, `library_holidays` (`016`).

#### FR-09 — Loan Renewal Requests & Staff Approvals
- **Who Uses It:** Registered Members, Librarians, Administrators
- **What the System Does:** Allows eligible members to submit one pending renewal request per card from their portal, and allows staff to approve or directly extend due dates by 7 days (up to 2 renewals and a 14-day maximum span).
- **How We Verify It Works:** Renewals are blocked automatically when the card is expired, overdue, already renewed twice, owes ₱1.00 or more in unpaid fines, has a pending replacement, or when another patron holds a reservation on the last available copy.
- *IT Reference:* `uq_ar_pending_renew_card`, `renewLibraryCardAtomically`, `account_requests`.

#### FR-10 — Fine Collection, Duplicate Protection & Admin Waivers
- **Who Uses It:** Librarians (collect payments), Administrators (collect payments and waive fines)
- **What the System Does:** Records partial or full cash/desk fine payments safely against duplicate clicks using a unique payment key, while allowing only Administrators to waive fines after writing an explanation.
- **How We Verify It Works:** If a slow connection resends the same payment request, the system recognizes the unique key and returns the existing receipt without charging twice. Payments larger than what is owed are rejected, and non-administrators attempting to waive a fine are blocked.
- *IT Reference:* `fine_payments.idempotency_key` (`015`), `record_fine_payment`, `waive_fine` (`403` for non-admin).

#### FR-11 — Lost & Damaged Book Replacement Tracking
- **Who Uses It:** Librarians, Administrators
- **What the System Does:** Flags loans returned as *Damaged*, *Destroyed*, or *Lost* as "Replacement Pending" (requiring a written affidavit reference for lost books) and pauses further borrowing by that patron until resolved.
- **How We Verify It Works:** Reporting a lost book without an affidavit reference of at least 3 characters is rejected. Once flagged, new loans for that patron remain blocked until an Administrator marks the item replaced, paid at equivalent value, or formally waived.
- *IT Reference:* `017_replacement_status.sql`, `affidavit_reference`, `replacement_pending` / `REPLACEMENT_PENDING` (`409`).

#### FR-12 — Member Portal & Account Safeguards
- **Who Uses It:** Registered Members
- **What the System Does:** Provides approved members a dedicated space to check active loans, past returns, favorites, search history, announcements, and language/theme preferences, with a confirmation dialog before logging out.
- **How We Verify It Works:** Only verified members can open member pages or endpoints, and attempts to sneak privileged fields (such as changing one's own role or fine balance) through settings forms are automatically stripped and rejected.
- *IT Reference:* `/user/*`, `/api/user/*` (`401`/`403`), `MemberShell.tsx`, `src/validators/user.ts`.

#### FR-13 — Library Events Calendar & Reminder Emails
- **Who Uses It:** Librarians, Administrators, Automated Scheduler
- **What the System Does:** Lets staff create one-time or recurring library events (daily, weekly, monthly, or yearly), adjust or skip single dates without breaking the whole series, and dispatch automated email reminders.
- **How We Verify It Works:** Date and time ranges are validated cleanly, and a reminder log guarantees only one reminder batch is sent per event date and lead-time window.
- *IT Reference:* `events`, `event_exceptions`, `event_reminders`, `event_reminder_log`, `/api/cron/event-reminders`.

#### FR-14 — Library Announcements & Reader Notifications
- **Who Uses It:** Librarians, Administrators, Registered Members
- **What the System Does:** Publishes public or member-specific announcements tagged by priority (*general*, *urgent*, *event*, *reminder*) and tracks which notices each member has read or dismissed.
- **How We Verify It Works:** Public visitors see only library-wide announcements, while signed-in members see both library-wide notices and messages sent specifically to their account.
- *IT Reference:* `announcements` (`target_user_id IS NULL` for public), `notification_reads`.

#### FR-15 — Admin Dashboard, Reports, Lockdown & Cloud Backups
- **Who Uses It:** Administrators, Automated Scheduler
- **What the System Does:** Displays live library metrics, exports spreadsheet-safe CSV files, toggles maintenance or emergency lockdown modes, displays retention rules with Legal Hold locks, records security/audit events, and saves encrypted backups to Dropbox.
- **How We Verify It Works:** Every export, role change, fine waiver, override, and failed sign-in writes a chronological UTC audit log; purge buttons stay disabled while Legal Hold is active; and if the database becomes unreachable during a system-setting check, the portal safely blocks entry with a 503 screen instead of failing open.
- *IT Reference:* `src/middleware.ts` (`503` fail-closed), `/system-settings`, `/api/backup`, `error_logs`, `backup_logs`.

#### FR-16 — Automatic Privacy Hiding for Librarians
- **Who Uses It:** Librarians
- **What the System Does:** Automatically removes sensitive personal contact details (phone numbers, street addresses, and Valid ID photos) from screens, API responses, and CSV downloads accessed by Librarians.
- **How We Verify It Works:** Automated checks confirm Librarians receive redacted values on circulation queries and are blocked from opening Valid ID endpoints, while Administrators retain full authorized access.
- *IT Reference:* `/api/admin/valid-id/*` (`403` for `librarian`), `redactPatronPii` across repositories/CSV exports.

---

### 3.3 Non-Functional Requirements

| ID | Quality Standard | What It Means in Practice | How It Is Measured / Verified |
| :--- | :--- | :--- | :--- |
| **NFR-01** | Protected Secrets & IDs | Passwords and 6-digit PINs are scrambled irreversibly (`bcryptjs`) and never saved in readable text or logs; Valid IDs and personal contact details are encrypted. | Zero readable passwords or PII leaks in database or log files (`audit-logger` scrubbing). |
| **NFR-02** | Strict Access Checks | Every private screen and server endpoint verifies an active sign-in session and user role before loading or changing data. | `wave2-authz.test.ts` (10/10) and `wave1-security.test.ts` (18/18) passing. |
| **NFR-03** | Fast Catalog Search | Book searches across title, author, category, and accession codes use high-speed database indexes so pages stay responsive as the collection grows. | k6 load benchmark (`test/k6/load.js`): 95% of requests under `500ms`, `< 1%` error rate. |
| **NFR-04** | Safe Fail-Closed Behavior | If the database is unreachable or a transaction procedure is missing, the system stops safely rather than bypassing security or leaving partial edits. | Returns HTTP `503`; zero partial split-writes allowed in checkout, return, or cataloging. |
| **NFR-05** | Accessibility (WCAG 2.1 AA) | High text contrast across all 6 light/dark themes, large tap buttons (`>= 44x44px`), keyboard navigation, skip links, and focus locks inside pop-ups. | `wave3-uiux.test.ts` (8/8) passing; live browser `axe-core` audit ready on running server. |
| **NFR-06** | Local Language Support | Staff and member portals switch cleanly between **English**, **Filipino**, and **Hiligaynon** without missing or duplicate translation labels. | `staff-i18n.ts` verified with zero duplicate keys. |
| **NFR-07** | Exact Currency Math | All fines, partial payments, and caps calculate in whole centavos internally so totals never drift by fractions of a peso. | Verified across 10,000+ simulated cycles in `wave2-inventory-peso.test.ts`. |
| **NFR-08** | Accurate Audit Clocks & Local Hours | Security logs use exact sequential server UTC timestamps for investigations, while due dates and holidays use Philippine Time (`Asia/Manila`). | Verified across `wave2-audit.test.ts`, `wave3-data-integrity.test.ts`, and `wave3-integration.test.ts`. |
| **NFR-09** | Continuous Automated Testing | Every code update runs automated TypeScript type checks, ESLint quality checks, and 130 security/regression tests in GitHub Actions CI. | `tsc --noEmit` (exit `0`), `npm run lint` (exit `0`), Vitest (`130/130` tests across 13 suites). |
| **NFR-10** | Ready for City Hall MySQL | Security rules and fine math stay in the Next.js app layer so switching databases later requires changing only the data connector layer. | `FINAL_AUDIT_REPORT.md` tracks `38.5%` Postgres-specific fixes (`10/26`) for DASMO handover. |

---

### 3.4 Business Rules (Official Library Policies Built Into the Software)

| ID | Library Policy Rule | Plain-Language Explanation | Enforcing Modules |
| :--- | :--- | :--- | :--- |
| **BR-01** | **5-Book Borrow Limit** | A patron may hold at most **5 active borrowed books** at a time (`MAX_ACTIVE_BORROWS = 5`). | `policy.ts`, `017_replacement_status.sql` |
| **BR-02** | **Loan Duration** | Standard borrowing period is **3 days** (`DEFAULT_LOAN_DAYS = 3`), with a hard limit of **14 days** (`MAX_LOAN_DAYS = 14`). | `policy.ts`, `rules.ts` |
| **BR-03** | **Maximum 2 Renewals** | Loans may be renewed up to **2 times**, adding **7 days** each time, never exceeding 14 days from issue/today. | `policy.ts`, `library-cards.ts` |
| **BR-04** | **₱10/Working-Day Fine** | Late books accrue **₱10.00 per working day per returned book**, automatically skipping **Sundays** and **registered library holidays**. Due dates falling on closed days shift to the next open day. | `policy.ts`, `rules.ts`, `016`, `019` |
| **BR-05** | **₱500.00 Overdue Fine Cap** | Total overdue fine stops growing once it reaches **₱500.00** (`MAXIMUM_OVERDUE_FINE_CAP_PHP = 500`, configurable via env var). | `policy.ts`, `rules.ts` |
| **BR-06** | **Unpaid Fine Borrow Block** | Patrons owing **₱1.00 or more** in unpaid, unwaived fines cannot borrow new books or renew loans until settled. | `policy.ts`, `library-cards.ts` |
| **BR-07** | **Reference Room-Use Only** | Books marked **Reference** or non-borrowable (`is_borrowable = FALSE`) cannot be checked out for home use. | `rules.ts`, `017_replacement_status.sql` |
| **BR-08** | **Lost Book Affidavit & Hold** | Reporting a book as *Lost* requires an affidavit reference (3+ characters) and blocks further borrowing until resolved by an Admin. | `validators/admin.ts`, `library-cards.ts`, `017` |
| **BR-09** | **Copy Condition Gate** | Only copies marked *Available* and in *Good* or *Fair* condition may be lent out; *Destroyed* and *Lost* copies are permanently locked out of circulation. | `014`, `017`, `inventory.ts` |
| **BR-10** | **Admin-Only Special Powers** | Only Administrators can change user roles, waive fines, delete audit/return rows, enter backdated transactions (with mandatory reason), or view patron Valid IDs and contact details. | `admin/data/route.ts`, `rbac.ts` |
| **BR-11** | **Mandatory Privacy Consent** | New members cannot finish signing up unless they tick the RA 10173 Data Privacy consent box, saved with an exact UTC timestamp. | `SignupWizard.tsx`, `validators/auth.ts`, `020` |
| **BR-12** | **Accurate Stock Counters** | Available, borrowed, damaged, destroyed, and lost copy counts can never go below zero and can never exceed total volumes owned. | `018_book_inventory_constraints_and_rpc.sql` |

---

### 3.5 Security, Privacy and Compliance

All security improvements were tested across **104 security, concurrency, and privacy checks** aligned with **OWASP Top 10 (2021)** and **RA 10173**:

- **Account Lockout & Instant Sign-Out (`requireSession`, `auth.service.ts`):** Every sign-in tracks an active server session (`login_sessions` where `logout_at IS NULL`) and immediately rejects signed-out cookies. Five wrong password/OTP/PIN tries lock the account temporarily, rate limits slow down automated guessing (switching cleanly to stricter conservative limits with warning logs if database counters are unreachable), and reset links expire in 30 minutes after a single use.
- **Safe Web Forms & Browser Locks (`middleware.ts`, `next.config.ts`):** State-changing actions verify they originate from the library website itself (blocking cross-site CSRF tricks), and production browser security headers block unauthorized scripts (`strict script-src` CSP without `unsafe-inline` or `unsafe-eval`), block clickjacking frames (`X-Frame-Options: DENY`), and stop browsers from caching private responses.
- **Blocking Unsafe Links & Profile Tampering (`thumbnail.ts`, `redirect.ts`):** Cover-image downloads block private internal server addresses (`127.0.0.1`, `169.254.169.254`, local network ranges) even across redirects, login redirects stay inside the portal, and user settings forms strip out protected fields such as `role`, `fine_balance`, or `is_approved`.
- **Extra Verification for Sensitive Admin Actions (`/api/auth/step-up`, `crypto.timingSafeEqual`):** Scheduled backup/reminder jobs and signed exports use constant-time secret comparison, and sensitive admin overrides support step-up password re-verification.
- **Citizen Data Privacy & Cloud Backups (RA 10173):** Every new sign-up logs explicit privacy consent (`020`), Librarians never see patron phone numbers/addresses/Valid IDs, automatic log cleaners scrub sensitive values (`audit-logger.ts`), destructive cleanup buttons stay locked behind Legal Hold flags in `/system-settings`, and compressed backups archive safely to Dropbox.

---

## 4. MVP and Future Direction

### 4.1 Minimum Viable Product (Ready Today)

Version 3.0 delivers the complete everyday library platform ready for Head IT approval and public launch:
- Public catalog browsing, library calendar, announcements, and accessible 3-step member registration with RA 10173 consent.
- Multi-option sign-in (password, OTP, PIN, QR scan) with lockout protection and instant logout revocation.
- Full Member Portal (borrowed items, renewal requests, borrow history, favorites, search history, 6 accessible themes, English/Filipino/Hiligaynon support).
- Full Librarian & Administrator desk system (atomic book creation and copy tracking, Member & Walk-In borrowing, atomic returns with ₱10/working-day centavo fines capped at ₱500, partial/full cash payments with duplicate protection, lost-book replacement holds, permanent printable physical library cards and borrowing receipts, holiday schedules, Dropbox backups, and audit logs).
- Automated quality checks passing across TypeScript, ESLint, 130 Vitest regression tests, Playwright E2E scripts, and GitHub Actions CI.

### 4.2 Future Development

- **Phase 2 — Moving to City Hall's DASMO MySQL Server:**
  - Replace the `444` Supabase table queries across `54` files and `4` RPC wrappers with a unified MySQL repository adapter (`mysql2`, Drizzle, or Prisma transactions).
  - Translate the `8` PostgreSQL all-or-nothing procedures into MySQL InnoDB row-locked transactions (`SELECT ... FOR UPDATE`), convert `14` Postgres partial indexes into generated/composite indexes, replace `RETURNING` clauses with `LAST_INSERT_ID()`, and switch `pg_trgm` text search to MySQL `FULLTEXT` indexes.
- **Phase 3 — Operations & Future Conveniences:**
  - Enable automated scheduled purging connected to the existing Legal Hold safeguard, wire live `k6` stress tests and `axe-core` browser accessibility scans into staging CI, publish formal IT runbooks, and expand long-term capstone recommendations including a versatile AI library chatbot, union cataloging across partner libraries, automated security patch alerts, SMS notifications, and USB/RFID desk extensions.

---

## 5. System Flowchart

### 5.1 Sign-In, Safety Checks & Role Access Flowchart

```mermaid
flowchart TD
    Start(["Start: Visitor or Staff Opens Website"]) --> MwGuard{"System Safety Gate (Middleware)"}
    MwGuard -->|"Outside Site Forgery Attempt"| Deny403["Blocked: Return 403 Forbidden (CSRF Protection)"]
    MwGuard -->|"Database Unreachable"| Deny503["Safe Stop: Show 503 Unavailable (Fail-Closed)"]
    MwGuard -->|"Maintenance Active (Non-Admin)"| MaintView["Show Maintenance Notice Page"]
    MwGuard -->|"Safety Checks Passed"| AuthCheck{"Already Signed In with Active Session?"}
    AuthCheck -->|"No or Signed Out"| LoginFlow["Open Sign-In Screen (/login or QR Scan)"]
    LoginFlow --> CredsValid{"Password / QR / Security Check Valid?"}
    CredsValid -->|"No (Add Failed Try)"| LockCheck{"5 Failed Tries Reached?"}
    LockCheck -->|"Yes"| Locked423["Temporarily Lock Account (423) & Log Event"]
    LockCheck -->|"No"| ErrLogin["Show Friendly Error & Record Warning"]
    CredsValid -->|"Yes"| MfaCheck{"Extra Email OTP or 6-Digit PIN Enabled?"}
    MfaCheck -->|"Yes"| VerifyMfa{"OTP or PIN Matches?"}
    VerifyMfa -->|"No"| ErrLogin
    VerifyMfa -->|"Yes"| CreateSession["Save Active Session & Secure Browser Cookie"]
    MfaCheck -->|"No"| CreateSession
    AuthCheck -->|"Yes"| RoleRoute{"Check User Account Role"}
    CreateSession --> RoleRoute
    RoleRoute -->|"Member (user)"| MemberPortal["Open Member Portal (/user/home, browse, borrowed, settings)"]
    RoleRoute -->|"Librarian (librarian)"| LibrarianPortal["Open Librarian Desk (/librarian/* - Contact Info Hidden)"]
    RoleRoute -->|"Administrator (admin)"| AdminPortal["Open Admin Console (/admin/*, /system-settings - Full Access)"]
    MemberPortal --> End(["End"])
    LibrarianPortal --> End
    AdminPortal --> End
```

### 5.2 Book Borrowing, Renewal & Return Workflow Flowchart

```mermaid
flowchart TD
    Start(["Start: Patron Requests Book at Front Desk"]) --> TabChoice{"Registered Member or Walk-In Borrower?"}
    TabChoice -->|"Member"| MemberElig{"Active Account, Approved, Valid Card, No Replacement Hold, Fines Below 1 PHP?"}
    MemberElig -->|"No"| BlockBorrow["Stop Checkout: Show Exact Reason to Clerk"]
    MemberElig -->|"Yes"| RefCheck
    TabChoice -->|"Walk-In Borrower"| RefCheck{"Is Book Borrowable (Not Reference Only)?"}
    RefCheck -->|"No (Reference Only)"| BlockBorrow
    RefCheck -->|"Yes"| LimitCheck{"Total Borrowed Books 2 or Fewer?"}
    LimitCheck -->|"No"| BlockBorrow
    LimitCheck -->|"Yes"| AtomicBorrow["Run All-or-Nothing Checkout Save"]
    AtomicBorrow --> CopyAvail{"Copy Available & Good or Fair Condition?"}
    CopyAvail -->|"No (Taken by Another Clerk)"| Conflict409["Cancel Save Cleanly & Show 409 Conflict"]
    CopyAvail -->|"Yes"| Issued["Mark Copy Borrowed; Update Stock; Print Card & Slip"]
    Issued --> PatronAction{"Next Patron Action"}
    PatronAction -->|"Requests Renewal"| RenewCheck{"Fewer Than 2 Renewals, Not Overdue, No Hold Reserve, Fines Below 1 PHP?"}
    RenewCheck -->|"No"| RejectRenew["Decline Renewal & Keep Current Due Date"]
    RenewCheck -->|"Yes"| ExtendDue["Add 7 Days (Max 14 Days Total) & Save"]
    ExtendDue --> ReturnFlow
    PatronAction -->|"Returns Book(s)"| ReturnFlow["Clerk Inspects Return Condition (Good, Fair, Damaged, Destroyed, Lost)"]
    ReturnFlow --> AtomicReturn["Run All-or-Nothing Return & Compute Fine (10 PHP/Working Day, Max 500 PHP)"]
    AtomicReturn --> IncidentCheck{"Book Damaged, Destroyed, or Lost?"}
    IncidentCheck -->|"No (Good or Fair)"| Restock["Mark Copy Available & Recalculate Stock"]
    IncidentCheck -->|"Yes"| Unusable["Mark Copy Unusable; Pause Borrowing Until Admin Resolves"]
    Restock --> FinePay{"Unpaid Fine Greater Than 0?"}
    Unusable --> FinePay
    FinePay -->|"Yes (Pay or Waive)"| SettleFine["Record Payment (Unique Key) or Admin Waiver"]
    FinePay -->|"No"| End(["End: Return Complete & Logged"])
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
        UC_Browse["Search & Browse Book Catalog"]
        UC_Signup["Register Online + RA 10173 Privacy Consent"]
        UC_Auth["Sign In (Password / Email OTP / 6-Digit PIN / QR)"]
        UC_MemberPortal["Track Loans, History, Favorites & Request Renewal"]
        UC_Prefs["Switch Theme, Language & Account Requests"]
        UC_Catalog["Add Books & Track Every Physical Copy"]
        UC_Checkout["Issue Library Cards & Lend Books Safely"]
        UC_Return["Accept Returns, Inspect Copies & Collect Fines"]
        UC_PrintCard["Print Permanent Wallet Library Card & Slip"]
        UC_Notices["Post Events, Reminders & Announcements"]
        UC_Users["Approve Patrons & Manage Staff Accounts"]
        UC_Waive["Waive Fines & Close Lost-Book Replacements"]
        UC_SysAdmin["Holiday Dates, Audit Logs, Lockdown & Backups"]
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
- **Who Performs It:** Public Visitor or Registered Member
- **Starting Point:** User opens `/browse` (or `/user/browse` when signed in).
- **Normal Steps:** User types a book title, author, topic, ISBN, or barcode number, or picks a category filter, then selects a book to view its exact shelf location and borrowing instructions.
- **If Nothing Matches:** The page shows a clear "No books found" message with a button to clear filters.
- **End Result:** Matching books, shelf locations, and live copy counts appear cleanly.
- **Related Requirement:** FR-03

#### UC-02 — Online Member Sign-Up with RA 10173 Privacy Consent
- **Who Performs It:** Public Visitor
- **Starting Point:** Visitor opens `/signup` with an email address and a Valid ID photo ready.
- **Normal Steps:** Visitor fills out the 3-step form, uploads their Valid ID, ticks the mandatory RA 10173 Data Privacy consent box, and submits.
- **If Something Is Missing or Wrong:** Missing consent, weak passwords, or missing IDs stop submission and display clear inline messages.
- **End Result:** A pending membership account is saved along with the exact UTC consent timestamp for staff review.
- **Related Requirement:** FR-02

#### UC-03 — Secure Sign-In & Session Protection
- **Who Performs It:** Registered Member, Librarian, Administrator
- **Starting Point:** User opens `/login` or scans a QR code at the desk.
- **Normal Steps:** User enters email/username and password (or confirms QR login), finishes OTP/PIN check if turned on, and enters their portal.
- **If Credentials Fail:** Wrong attempts are counted; after 5 failed tries in a row, the account pauses temporarily to block guessing.
- **End Result:** An active session is recorded on the server and protected by a secure HTTP-only cookie.
- **Related Requirement:** FR-01

#### UC-04 — Add New Book & Generate Physical Copy Barcodes
- **Who Performs It:** Librarian or Administrator
- **Starting Point:** Staff member opens the Books screen (`/librarian/books` or `/admin/books`).
- **Normal Steps:** Staff types book details (or fetches them by ISBN), enters how many copies exist and their condition/shelf location, and clicks Save.
- **If a Code Already Exists:** Any duplicate catalog code or accession barcode cancels the whole save safely so no half-created book records remain.
- **End Result:** The catalog title, stock totals, and individual tracked copies save together in perfect sync.
- **Related Requirement:** FR-04, FR-05

#### UC-05 — Issue Library Card & Lend Books at Front Desk
- **Who Performs It:** Librarian or Administrator
- **Starting Point:** Patron is eligible (active account, valid card, unpaid fines under ₱1.00, no lost-book hold) and selects up to 2 borrowable copies in Good or Fair condition.
- **Normal Steps:** Staff chooses a Member or creates a Walk-In Borrower card, selects the exact book copies, and confirms checkout.
- **If Blocked or Taken Simultaneously:** Reference-only books, overdue/blocked patrons, or copies grabbed milliseconds earlier by another clerk stop safely with a clear notice and zero orphan cards.
- **End Result:** The copy status switches to Borrowed, the loan is saved, and shelf availability updates automatically.
- **Related Requirement:** FR-06, FR-07

#### UC-06 — Print Permanent Wallet Library Card & Receipt
- **Who Performs It:** Librarian or Administrator
- **Starting Point:** Patron has a library card listed in Records & Returns.
- **Normal Steps:** Staff clicks "Print Library Card", checks the patron's name, photo, membership tier, validity dates, and scannable `*ICPL-XXXXXX*` barcode, and prints it on cardstock. Staff can separately print a transaction slip for current loans.
- **If Canceled:** Staff closes the preview without printing and no data changes.
- **End Result:** Patron leaves with a reusable permanent library card free of single-visit due dates.
- **Related Requirement:** FR-06

#### UC-07 — Process Book Returns & Automatic Overdue Fines
- **Who Performs It:** Librarian or Administrator
- **Starting Point:** A library card has at least one active or overdue borrowed book.
- **Normal Steps:** Staff selects the returned copy, marks its inspected condition (*Good*, *Fair*, *Damaged*, *Destroyed*, or *Lost*), adds inspection notes or an affidavit reference if lost, and submits.
- **If Already Returned or Missing Affidavit:** Submitting an already-closed return stops safely without adding duplicate fines; reporting a Lost book without an affidavit reference of at least 3 characters is rejected.
- **End Result:** Any late fine (₱10.00 per open working day excluding Sundays and holidays, capped at ₱500.00) is saved in centavos, and copy availability recalculates automatically.
- **Related Requirement:** FR-08, FR-11

#### UC-08 — Online Renewal Request & Staff Approval
- **Who Performs It:** Registered Member (requests), Librarian or Administrator (approves)
- **Starting Point:** Member holds an active, on-time loan with fewer than 2 renewals used and no blocking unpaid fines or reservations.
- **Normal Steps:** Member clicks Request Renewal in `/user/borrowed`; staff reviews the request and approves it, extending the due date by 7 days (up to 14 days maximum).
- **If Ineligible or Duplicate:** Duplicate pending requests or concurrent staff clicks are blocked safely.
- **End Result:** The updated due date and renewal checkmark save cleanly.
- **Related Requirement:** FR-09

#### UC-09 — Record Fine Payment or Admin Fine Waiver
- **Who Performs It:** Librarian (collect payment), Administrator (collect payment or waive fine)
- **Starting Point:** Library card shows an unpaid fine balance.
- **Normal Steps:** Staff enters the cash payment amount (up to the owed balance) using a unique transaction key, or an Administrator enters a waiver reason to forgive the balance.
- **If Retried or Unauthorized:** Slow-connection retries with the same key return the original receipt without double-charging; non-administrators attempting a waiver are blocked.
- **End Result:** Remaining balance updates in exact centavos and settled loans are marked paid or waived in the audit trail.
- **Related Requirement:** FR-10, FR-15

#### UC-10 — Holiday Dates, Emergency Lockdown, Legal Hold & Cloud Backup
- **Who Performs It:** Administrator
- **Starting Point:** Administrator signs in and opens `/system-settings`.
- **Normal Steps:** Administrator registers closed library holidays (pausing late fines on those dates), checks Legal Hold safeguards before any record cleanup, activates maintenance/lockdown if needed, or starts a manual Dropbox backup.
- **If Unauthorized or Locked:** Non-admins or invalid scheduler keys are denied, and Legal Hold keeps record purge buttons locked.
- **End Result:** Settings, holiday closures, and backup history save cleanly with exact UTC timestamps.
- **Related Requirement:** FR-15

---

## 7. Entity Relationship Diagram (ERD) and Data Dictionary

> **Note for Non-Technical Readers:** This section shows how the library's digital filing cabinets (database tables) organize every book, card, loan, event, and security record. Subsection **7.1** summarizes all 29 filing cabinets in everyday terms; subsections **7.2** and **7.3** provide the full technical blueprint for the IT team.

### 7.1 Plain-Language Map of Library Records

| Group | What It Keeps Track Of | Database Tables Included |
| :--- | :--- | :--- |
| **People & Sign-In Safety** | Patron and staff accounts, active sign-in sessions, temporary QR login codes, and login rate-limit counters. | `users`, `login_sessions`, `qr_login_tokens`, `auth_rate_limits` |
| **Books & Physical Copies** | Master book details, live shelf stock summaries, and individual physical volume barcode/condition records. | `books`, `book_inventory`, `book_copies` |
| **Cards, Borrowing & Fines** | Issued library cards, patron borrow requests, borrowed book line items, return receipts, returned volume conditions, cash fine payments, and holiday closures. | `library_cards`, `borrow_requests`, `library_card_books`, `book_returns`, `book_return_items`, `fine_payments`, `library_holidays` |
| **Approvals & Notices** | Membership/renewal/deactivation requests, library announcements, and which notices each member has read. | `account_requests`, `announcements`, `notification_reads` |
| **Member Preferences & Events** | Theme/language choices, saved favorites, search history, calendar events, recurring rule exceptions, and email reminder logs. | `staff_appearance`, `user_appearance`, `user_favorites`, `user_search_history`, `events`, `event_categories`, `event_exceptions`, `event_reminders`, `event_reminder_log` |
| **System Health & Backups** | Cloud backup history, maintenance/lockdown toggles, and chronological audit/security/error logs. | `backup_logs`, `system_settings`, `error_logs` |

### 7.2 Entity Relationship Diagram

```mermaid
erDiagram
    users ||--o{ login_sessions : "has active/past"
    users ||--o{ qr_login_tokens : "authorizes"
    users ||--o{ library_cards : "holds member card"
    users ||--o{ borrow_requests : "submits/reviews"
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
    books ||--o{ borrow_requests : "requested in"
    books ||--o{ library_card_books : "referenced by"
    books ||--o{ book_return_items : "returned in"
    books ||--o{ user_favorites : "favorited in"

    book_copies ||--o{ library_card_books : "claimed by"
    book_copies ||--o{ borrow_requests : "assigned to"
    book_copies ||--o{ book_return_items : "returned as"

    library_cards ||--o{ library_card_books : "contains loans"
    library_cards ||--o{ borrow_requests : "fulfilled by"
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

### 7.3 Data Dictionary / Column Definitions

All column definitions below reflect the complete schema across database updates `001` through `025`.

#### Table: `users`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Auto-generated unique account number (`IDENTITY`). |
| `username` | `VARCHAR(255)` | Unique | Login email or protected lookup identifier (widened in `013`). |
| `email_display` | `TEXT` | None | Encrypted or masked email displayed to authorized staff. |
| `firstname` | `VARCHAR(255)` | None | Encrypted user first name. |
| `lastname` | `VARCHAR(255)` | None | Encrypted user last name. |
| `password` | `VARCHAR(255)` | None | Scrambled password hash (`bcryptjs`). |
| `created_at` | `TIMESTAMPTZ` | None | Account creation date and time (`NOW()`). |
| `failed_attempts` | `INTEGER` | None | Count of consecutive wrong password/OTP/PIN tries. |
| `is_locked` | `BOOLEAN` | None | Whether temporary account lockout is active. |
| `lock_until` | `TIMESTAMPTZ` | None | Date and time when temporary lock ends. |
| `otp_code` | `VARCHAR(255)` | None | Scrambled temporary email passcode for verification. |
| `otp_expiry` | `TIMESTAMPTZ` | None | Expiration time for email passcode. |
| `status` | `VARCHAR(10)` | None | Activity badge (`offline` or `online`). |
| `last_seen` | `TIMESTAMPTZ` | None | Last verified activity timestamp. |
| `role` | `VARCHAR(20)` | None | Permission level (`user`, `librarian`, `admin`). |
| `phone_number` | `VARCHAR(255)` | None | Encrypted patron/staff phone number. |
| `reset_token` | `VARCHAR(255)` | None | Scrambled single-use password reset key. |
| `reset_token_expiry` | `TIMESTAMPTZ` | None | Password reset key expiration (30-minute limit). |
| `age` | `VARCHAR(255)` | None | Encrypted patron age field. |
| `is_active` | `BOOLEAN` | None | Active toggle (`FALSE` blocks sign-in and borrowing). |
| `is_approved` | `BOOLEAN` | None | Staff approval toggle (`FALSE` until reviewed). |
| `otp_enabled` | `BOOLEAN` | None | Whether email passcode verification is turned on. |
| `pin_enabled` | `BOOLEAN` | None | Whether 6-digit PIN verification is turned on. |
| `pin_code` | `VARCHAR(255)` | None | Scrambled 6-digit security PIN (`bcryptjs`). |
| `pin_set_at` | `TIMESTAMPTZ` | None | When security PIN was configured. |
| `pin_reset_token` | `VARCHAR(255)` | None | Scrambled single-use PIN reset key. |
| `pin_reset_token_expiry` | `TIMESTAMPTZ` | None | PIN reset key expiration timestamp. |
| `gender` | `VARCHAR(120)` | None | Patron gender profile entry. |
| `school` | `VARCHAR(255)` | None | Patron school or institution. |
| `city` | `VARCHAR(120)` | None | Patron city or municipality. |
| `province` | `VARCHAR(120)` | None | Patron province. |
| `education_level` | `VARCHAR(120)` | None | Patron education level. |
| `occupation` | `VARCHAR(120)` | None | Patron occupation. |
| `is_government` | `BOOLEAN` | None | Whether patron works for city/government office. |
| `office_phone` | `VARCHAR(120)` | None | Office telephone for LGU staff. |
| `valid_id_path` | `VARCHAR(512)` | None | Protected cloud folder path to uploaded Valid ID image. |
| `consent_granted_at` | `TIMESTAMPTZ` | None | Exact UTC time patron agreed to RA 10173 privacy notice (`020`). |

#### Table: `login_sessions`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Auto-generated sign-in session ID. |
| `user_id` | `INTEGER` | Foreign Key (`users.id`) | User account owning the active session. |
| `session_token` | `CHAR(32)` | Unique | Server-side session token matching browser cookie. |
| `login_at` | `TIMESTAMPTZ` | None | Sign-in date and time. |
| `last_active_at` | `TIMESTAMPTZ` | None | Most recent activity timestamp. |
| `logout_at` | `TIMESTAMPTZ` | None | Sign-out timestamp (`NULL` means still active). |

#### Table: `qr_login_tokens`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Auto-generated QR sign-in challenge ID. |
| `token` | `VARCHAR(64)` | Unique | Short-lived QR login challenge code. |
| `user_id` | `INTEGER` | Foreign Key (`users.id`) | User who confirmed the QR scan (`NULL` while waiting). |
| `status` | `VARCHAR(20)` | None | Challenge state (`pending`, `confirmed`, `expired`). |
| `created_at` | `TIMESTAMPTZ` | None | Challenge creation time. |
| `expires_at` | `TIMESTAMPTZ` | None | Challenge expiration time. |

#### Table: `auth_rate_limits`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `key` | `VARCHAR(255)` | Primary Key | Rate-limit counter name (action plus IP or account). |
| `attempts` | `INTEGER` | None | Number of tries during current window (`>= 0`). |
| `window_start` | `TIMESTAMPTZ` | None | Start time of current counting window. |
| `blocked_until` | `TIMESTAMPTZ` | None | Temporary cooldown expiration (`NULL` if allowed). |
| `updated_at` | `TIMESTAMPTZ` | None | Last counter update timestamp. |

#### Table: `books`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Canonical numeric Book ID (`IDENTITY`). |
| `call_number` | `VARCHAR(255)` | None | Shelf / Dewey call number. |
| `catalog_code` | `VARCHAR(64)` | Unique (Partial) | Normalized library catalog code (`uq_books_catalog_code`). |
| `date_received` | `DATE` | None | Date acquired by the library. |
| `class` | `VARCHAR(500)` | None | Genre class or classification label. |
| `author` | `VARCHAR(1000)` | None | Book author(s). |
| `title` | `VARCHAR(1000)` | None | Book title. |
| `isbn` | `VARCHAR(1000)` | Unique (Partial) | Optional ISBN (`uq_books_isbn_non_empty` normalized). |
| `edition` | `VARCHAR(100)` | None | Book edition label. |
| `page_count` | `INTEGER` | None | Page count (`NULL` or `>= 0`). |
| `category` | `VARCHAR(500)` | None | Subject collection category. |
| `source_of_fund` | `VARCHAR(255)` | None | Acquisition funding source. |
| `cost_price` | `NUMERIC(10, 2)` | None | Unit acquisition/replacement cost in PHP. |
| `publisher` | `VARCHAR(1000)` | None | Publisher name. |
| `copy_right` | `VARCHAR(255)` | None | Copyright year/notice. |
| `subtitle` | `VARCHAR(500)` | None | Book subtitle. |
| `published_date` | `VARCHAR(20)` | None | Publication year or date. |
| `description` | `TEXT` | None | Summary or catalog description. |
| `language` | `CHAR(5)` | None | Short language code (default `'en'`). |
| `thumbnail_url` | `VARCHAR(800)` | None | Validated cover image web link or storage path. |
| `api_source` | `VARCHAR(50)` | None | Catalog entry source (`Manual`, `Google Books`, `Open Library`). |
| `is_borrowable` | `BOOLEAN` | None | `FALSE` for Reference / Reading-Room-Only books. |
| `created_at` | `TIMESTAMPTZ` | None | Record creation time. |
| `updated_at` | `TIMESTAMPTZ` | None | Record last-edited time. |

#### Table: `book_inventory`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Stock summary row ID. |
| `book_id` | `INTEGER` | Foreign Key (`books.id`), Unique | One-to-one link to master book record. |
| `volumes` | `INTEGER` | None | Total physical copies owned (`>= 0`). |
| `available_copies` | `INTEGER` | None | Copies currently ready to borrow (`>= 0`). |
| `borrowed_copies` | `INTEGER` | None | Copies currently out on loan (`>= 0`). |
| `damaged_copies` | `INTEGER` | None | Copies marked `Damaged` or `Under Repair` (`>= 0`). |
| `destroyed_copies` | `INTEGER` | None | Copies marked `Destroyed` (`>= 0`, `009`/`018`). |
| `lost_copies` | `INTEGER` | None | Copies marked `Lost` (`>= 0`). |
| `condition_status` | `VARCHAR(32)` | None | Overall condition summary (for example, `All Good`). |
| `damage_notes` | `TEXT` | None | General stock damage notes. |
| `shelf_location` | `VARCHAR(255)` | None | Shelf or section name. |
| `status` | `VARCHAR(50)` | None | Summary status (`Available` or `Out of Stock`). |
| `created_at` | `TIMESTAMPTZ` | None | Creation time. |
| `updated_at` | `TIMESTAMPTZ` | None | Last recalculated time. |

#### Table: `book_copies`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Physical volume ID. |
| `book_id` | `INTEGER` | Foreign Key (`books.id`) | Master book ID (`UNIQUE(book_id, copy_number)`). |
| `copy_number` | `INTEGER` | None | Sequential copy count (`>= 1`). |
| `accession_number` | `VARCHAR(64)` | Unique | Unique barcode/property sticker ID (for example, `ICPL-0001-C001`). |
| `condition` | `VARCHAR(24)` | None | Physical grade (`Good`, `Fair`, `Damaged`, `Destroyed`, `Lost`, `Under Repair`). |
| `circulation_status` | `VARCHAR(24)` | None | Shelf status (`Available`, `Borrowed`, `Reserved`, `Unusable`). |
| `condition_notes` | `TEXT` | None | Inspection or repair notes for this specific volume. |
| `shelf_location` | `VARCHAR(120)` | None | Specific shelf override. |
| `acquired_at` | `DATE` | None | Date acquired (`Asia/Manila` date default refined in `021`). |
| `created_at` | `TIMESTAMPTZ` | None | Creation time. |
| `updated_at` | `TIMESTAMPTZ` | None | Last-edited timestamp used to block conflicting simultaneous edits. |

#### Table: `library_cards`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Unique library card / circulation record ID. |
| `card_number` | `VARCHAR(32)` | Unique | Optional custom formatted card number. |
| `card_type_category` | `VARCHAR(20)` | None | Patron category (`member` or `borrower`). |
| `user_id` | `INTEGER` | Foreign Key (`users.id`) | Linked online member (`NULL` for Walk-In Borrowers). |
| `firstname` | `VARCHAR(100)` | None | Cardholder first name. |
| `lastname` | `VARCHAR(100)` | None | Cardholder last name. |
| `phone_number` | `VARCHAR(100)` | None | Encrypted phone number (hidden from librarians). |
| `address` | `TEXT` | None | Encrypted home address (hidden from librarians). |
| `date_issued` | `DATE` | None | Date card or loan started. |
| `date_return` | `DATE` | None | Scheduled loan due date. |
| `renewal1_checked` | `BOOLEAN` | None | Whether 1st renewal was used. |
| `renewal1_date` | `DATE` | None | Date of 1st renewal. |
| `renewal2_checked` | `BOOLEAN` | None | Whether 2nd renewal was used. |
| `renewal2_date` | `DATE` | None | Date of 2nd renewal. |
| `card_type` | `VARCHAR(20)` | None | Membership tier (`regular` or `city_govt`). |
| `valid_until` | `VARCHAR(200)` | None | Card expiration date or `'Until Retirement'` for LGU staff. |
| `photo_path` | `VARCHAR(500)` | None | Cardholder photo path. |
| `registered_by` | `INTEGER` | Foreign Key (`users.id`) | Staff account that created the card. |
| `created_at` | `TIMESTAMPTZ` | None | Creation time. |
| `updated_at` | `TIMESTAMPTZ` | None | Last-updated time. |

#### Table: `library_card_books`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Borrowed book line-item ID. |
| `card_id` | `INTEGER` | Foreign Key (`library_cards.id`) | Library card holding the loan. |
| `book_id` | `INTEGER` | Foreign Key (`books.id`) | Catalog book ID. |
| `copy_id` | `INTEGER` | Foreign Key (`book_copies.id`) | Specific borrowed copy (`uq_lcb_active_copy` prevents double-lending). |
| `book_title` | `VARCHAR(400)` | None | Book title saved at checkout time. |
| `book_author` | `VARCHAR(300)` | None | Book author saved at checkout time. |
| `book_isbn` | `VARCHAR(30)` | None | Book ISBN saved at checkout time. |
| `quantity` | `INTEGER` | None | Number of volumes lent on this line (`>= 1`). |
| `loan_status` | `VARCHAR(30)` | None | Loan state (`borrowed`, `returned`, `overdue`, `lost`, `replacement_pending`, `replaced`, `paid_equivalent`, `waived`). |
| `added_at` | `TIMESTAMPTZ` | None | Checkout timestamp. |
| `returned_at` | `TIMESTAMPTZ` | None | Loan closure timestamp (`011`). |
| `fine_amount` | `NUMERIC(10, 2)` | None | Fine owed in PHP (`>= 0`). |
| `fine_paid` | `BOOLEAN` | None | Whether fine has been paid. |
| `fine_waived` | `BOOLEAN` | None | Whether fine was forgiven by an Admin. |
| `fine_waived_by` | `BIGINT` | Foreign Key (`users.id`) | Admin who waived the fine. |
| `fine_waived_reason` | `TEXT` | None | Written explanation for waiver. |
| `fine_waived_at` | `TIMESTAMPTZ` | None | Waiver timestamp. |
| `incident_reason` | `TEXT` | None | Explanation recorded on damaged/lost incident. |
| `incident_type` | `VARCHAR(20)` | None | Incident kind (`lost` or `damaged`, `017`). |
| `affidavit_reference` | `TEXT` | None | Affidavit reference required for lost books (`017`). |
| `replacement_resolution` | `VARCHAR(30)` | None | How replacement settled (`replaced`, `paid_equivalent`, `waived`, `017`). |
| `replacement_resolved_by` | `BIGINT` | Foreign Key (`users.id`) | Admin who closed replacement hold (`017`). |
| `replacement_resolved_at` | `TIMESTAMPTZ` | None | Replacement settlement timestamp (`017`). |
| `replacement_resolution_reason` | `TEXT` | None | Audit note for replacement closure (`017`). |
| `replacement_copy_id` | `BIGINT` | Foreign Key (`book_copies.id`) | Newly added replacement copy (`017`). |
| `replacement_payment_id` | `BIGINT` | Foreign Key (`fine_payments.id`) | Linked equivalent payment receipt (`017`). |

#### Table: `book_returns`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Return batch ID. |
| `card_id` | `INTEGER` | Foreign Key (`library_cards.id`) | Library card returning books. |
| `return_date` | `DATE` | None | Return date used for overdue computation. |
| `processed_by` | `INTEGER` | Foreign Key (`users.id`) | Staff account accepting return. |
| `created_at` | `TIMESTAMPTZ` | None | Record creation timestamp. |
| `overdue_days` | `INTEGER` | None | Server-computed open working days late (`011`, `021`). |
| `fine_amount` | `NUMERIC(10, 2)` | None | Computed overdue fine in PHP (`011`, `021`). |
| `fine_paid` | `BOOLEAN` | None | Whether batch fine is settled (`011`). |
| `fine_waived` | `BOOLEAN` | None | Admin waiver status (`011`). |
| `fine_waived_by` | `BIGINT` | Foreign Key (`users.id`) | Admin who waived the fine (`011`). |
| `fine_waived_reason` | `TEXT` | None | Waiver explanation (`011`). |
| `fine_waived_at` | `TIMESTAMPTZ` | None | Waiver timestamp (`011`). |
| `returned_at` | `TIMESTAMPTZ` | None | Timestamp return finalized (`011`). |

#### Table: `book_return_items`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Returned item line ID. |
| `return_id` | `INTEGER` | Foreign Key (`book_returns.id`) | Parent return transaction. |
| `card_book_id` | `INTEGER` | Foreign Key (`library_card_books.id`) | Original loan line item. |
| `book_id` | `INTEGER` | Foreign Key (`books.id`) | Catalog book ID (`012`). |
| `copy_id` | `INTEGER` | Foreign Key (`book_copies.id`) | Specific physical volume returned. |
| `book_title` | `VARCHAR(500)` | None | Book title snapshot. |
| `book_author` | `VARCHAR(300)` | None | Book author snapshot. |
| `book_isbn` | `VARCHAR(100)` | None | Book ISBN snapshot. |
| `qty_returned` | `INTEGER` | None | Volumes returned in this transaction. |
| `return_condition` | `VARCHAR(24)` | None | Condition noted (`Good`, `Fair`, `Damaged`, `Destroyed`, `Lost`). |
| `condition_notes` | `TEXT` | None | Inspection remarks from staff. |

#### Table: `fine_payments`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `BIGINT` | Primary Key | Payment ledger ID (`015`). |
| `idempotency_key` | `VARCHAR(128)` | Unique | Unique request key preventing duplicate charges on retries. |
| `card_id` | `BIGINT` | Foreign Key (`library_cards.id`) | Library card credited. |
| `return_id` | `BIGINT` | Foreign Key (`book_returns.id`) | Optional target return record. |
| `card_book_id` | `BIGINT` | Foreign Key (`library_card_books.id`) | Optional target loan item. |
| `user_id` | `BIGINT` | Foreign Key (`users.id`) | Member account if applicable. |
| `amount_paid` | `NUMERIC(10, 2)` | None | Amount received in PHP (`> 0`). |
| `payment_method` | `VARCHAR(40)` | None | Collection method (default `'cash'`). |
| `receipt_note` | `TEXT` | None | Official receipt note or number. |
| `recorded_by` | `BIGINT` | Foreign Key (`users.id`) | Staff account recording payment. |
| `created_at` | `TIMESTAMPTZ` | None | Payment timestamp. |

#### Table: `library_holidays`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `BIGINT` | Primary Key | Holiday entry ID (`016`). |
| `holiday_date` | `DATE` | Unique | Calendar date library is closed. |
| `name` | `VARCHAR(160)` | None | Holiday or closure reason. |
| `created_by` | `BIGINT` | Foreign Key (`users.id`) | Admin adding the closed date. |
| `created_at` | `TIMESTAMPTZ` | None | Creation time. |

#### Table: `account_requests`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Request ticket ID. |
| `user_id` | `INTEGER` | Foreign Key (`users.id`) | Requesting member account. |
| `username` | `VARCHAR(255)` | None | Member identifier. |
| `request_type` | `VARCHAR(20)` | None | Request category (`deactivate`, `delete`, `renew`, `register`). |
| `reason` | `TEXT` | None | Member explanation. |
| `status` | `VARCHAR(20)` | None | Review outcome (`pending`, `approved`, `rejected`). |
| `reviewed_by` | `INTEGER` | Foreign Key (`users.id`) | Staff reviewer account. |
| `reviewed_at` | `TIMESTAMPTZ` | None | Review timestamp. |
| `admin_note` | `TEXT` | None | Staff/Admin decision note. |
| `created_at` | `TIMESTAMPTZ` | None | Submission timestamp. |
| `card_id` | `INTEGER` | Foreign Key (`library_cards.id`) | Card to renew (one pending renew allowed per card). |
| `renewal1_checked` | `BOOLEAN` | None | Snapshot/target flag for 1st renewal. |
| `renewal1_date` | `DATE` | None | Snapshot/target date for 1st renewal. |
| `renewal2_checked` | `BOOLEAN` | None | Snapshot/target flag for 2nd renewal. |
| `renewal2_date` | `DATE` | None | Snapshot/target date for 2nd renewal. |

#### Table: `borrow_requests`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `BIGINT` | Primary Key | Auto-generated borrow request ID (`024`). |
| `user_id` | `BIGINT` | Foreign Key (`users.id`) | Requesting registered patron account (`ON DELETE CASCADE`). |
| `book_id` | `BIGINT` | Foreign Key (`books.id`) | Requested catalog book (`ON DELETE CASCADE`). |
| `copy_id` | `BIGINT` | Foreign Key (`book_copies.id`) | Optional/assigned physical copy (`ON DELETE SET NULL`). |
| `quantity` | `INTEGER` | None | Requested copy count (`DEFAULT 1`, `CHECK (quantity = 1)`). |
| `requested_return_date` | `DATE` | None | Patron's requested return date. |
| `notes` | `TEXT` | None | Optional patron note. |
| `status` | `TEXT` | None | Workflow status (`pending`, `approved`, `rejected`, `cancelled`). |
| `reviewed_by` | `BIGINT` | Foreign Key (`users.id`) | Staff reviewer account (`ON DELETE SET NULL`). |
| `reviewed_at` | `TIMESTAMPTZ` | None | Timestamp when staff approved or rejected. |
| `admin_note` | `TEXT` | None | Staff approval or rejection note. |
| `library_card_id` | `BIGINT` | Foreign Key (`library_cards.id`) | Linked library card created or reused on approval (`ON DELETE SET NULL`). |
| `created_at` | `TIMESTAMPTZ` | None | Request submission timestamp. |
| `updated_at` | `TIMESTAMPTZ` | None | Last modification timestamp. |

#### Table: `announcements`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Announcement ID. |
| `title` | `VARCHAR(120)` | None | Notice title. |
| `body` | `TEXT` | None | Notice message body. |
| `category` | `VARCHAR(20)` | None | Label (`general`, `urgent`, `event`, `reminder`). |
| `pinned` | `BOOLEAN` | None | Whether pinned near top of list. |
| `author` | `VARCHAR(100)` | None | Display sender name. |
| `target_user_id` | `INTEGER` | Foreign Key (`users.id`) | Target member (`NULL` = visible to all public visitors). |
| `created_at` | `TIMESTAMPTZ` | None | Publication time. |
| `updated_at` | `TIMESTAMPTZ` | None | Last-edited time. |

#### Table: `notification_reads`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Read-tracking record ID. |
| `user_id` | `INTEGER` | Foreign Key (`users.id`) | Member (`UNIQUE(user_id, announcement_id)`). |
| `announcement_id` | `INTEGER` | Foreign Key (`announcements.id`) | Announcement opened or dismissed. |
| `read_at` | `TIMESTAMPTZ` | None | Time marked read. |
| `dismissed` | `BOOLEAN` | None | Whether member hid the notice. |

#### Table: `staff_appearance`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Staff appearance preference ID. |
| `user_id` | `INTEGER` | Foreign Key (`users.id`), Unique | Staff account ID. |
| `theme` | `VARCHAR(20)` | None | Selected color theme (default `'default'`). |
| `language` | `VARCHAR(20)` | None | Selected interface language (`english`, `tagalog`, `hiligaynon`). |
| `updated_at` | `TIMESTAMPTZ` | None | Last saved timestamp. |

#### Table: `user_appearance`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Member appearance preference ID. |
| `user_id` | `INTEGER` | Foreign Key (`users.id`), Unique | Member account ID. |
| `theme` | `VARCHAR(20)` | None | Selected color theme (default `'ocean'`). |
| `language` | `VARCHAR(20)` | None | Selected interface language (`english`, `tagalog`, `hiligaynon`). |
| `updated_at` | `TIMESTAMPTZ` | None | Last saved timestamp. |

#### Table: `user_favorites`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Bookmark ID. |
| `user_id` | `INTEGER` | Foreign Key (`users.id`) | Member (`UNIQUE(user_id, book_id)`). |
| `book_id` | `INTEGER` | Foreign Key (`books.id`) | Bookmarked book. |
| `created_at` | `TIMESTAMPTZ` | None | Date bookmarked. |

#### Table: `user_search_history`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Search entry ID. |
| `user_id` | `INTEGER` | Foreign Key (`users.id`) | Member who searched. |
| `query` | `VARCHAR(255)` | None | Saved keyword text. |
| `searched_at` | `TIMESTAMPTZ` | None | Timestamp searched. |

#### Table: `events`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Calendar event ID. |
| `title` | `VARCHAR(255)` | None | Event title. |
| `description` | `TEXT` | None | Event description. |
| `event_date` | `DATE` | None | Event start date. |
| `end_date` | `DATE` | None | Optional multi-day end date (`005`). |
| `start_time` | `TIME` | None | Optional start time. |
| `end_time` | `TIME` | None | Optional end time. |
| `all_day` | `BOOLEAN` | None | All-day event toggle (`005`). |
| `timezone` | `VARCHAR(64)` | None | Event timezone (default `'Asia/Manila'`, `005`). |
| `audience` | `VARCHAR(20)` | None | Audience filter (`all`, `members`, `staff`, `005`). |
| `location` | `VARCHAR(255)` | None | Event room or venue. |
| `image` | `VARCHAR(500)` | None | Legacy banner path. |
| `cover_image` | `VARCHAR(500)` | None | Event banner image path (`005`). |
| `category` | `VARCHAR(32)` | None | Category matching `event_categories`. |
| `recurrence_freq` | `VARCHAR(16)` | None | Repeat pattern (`daily`, `weekly`, `monthly`, `yearly`, `006`). |
| `recurrence_interval` | `INTEGER` | None | Repeat spacing (`1` to `12`, `006`). |
| `recurrence_weekdays` | `SMALLINT[]` | None | Days of week for weekly events (`006`). |
| `recurrence_day_of_month` | `SMALLINT` | None | Day of month `1..31` for monthly events (`006`). |
| `recurrence_until` | `DATE` | None | Optional last repeat date (`006`). |
| `recurrence_count` | `INTEGER` | None | Max occurrences (`1..366`, `006`). |
| `created_at` | `TIMESTAMPTZ` | None | Creation timestamp. |

#### Table: `event_categories`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Event category ID (`005`). |
| `slug` | `VARCHAR(32)` | Unique | Internal key (`general`, `workshop`, `holiday`, `exhibit`, `closure`). |
| `name` | `VARCHAR(80)` | None | Display category title. |
| `color` | `VARCHAR(20)` | None | Hex color badge. |
| `is_system` | `BOOLEAN` | None | Protects built-in categories from deletion. |
| `created_at` | `TIMESTAMPTZ` | None | Creation time. |

#### Table: `event_exceptions`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Single-date schedule override ID (`006`). |
| `event_id` | `INTEGER` | Foreign Key (`events.id`) | Parent repeating event (`UNIQUE(event_id, original_date)`). |
| `original_date` | `DATE` | None | Original date being modified or skipped. |
| `action` | `VARCHAR(16)` | None | Change type (`skipped` or `modified`). |
| `title` | `VARCHAR(255)` | None | Updated title for that date. |
| `description` | `TEXT` | None | Updated description for that date. |
| `event_date` | `DATE` | None | Moved start date. |
| `end_date` | `DATE` | None | Moved end date. |
| `start_time` | `TIME` | None | Updated start time. |
| `end_time` | `TIME` | None | Updated end time. |
| `all_day` | `BOOLEAN` | None | Updated all-day flag. |
| `location` | `VARCHAR(255)` | None | Updated room/venue. |
| `category` | `VARCHAR(32)` | None | Updated category. |
| `cover_image` | `VARCHAR(500)` | None | Updated banner image. |
| `created_at` | `TIMESTAMPTZ` | None | Creation time. |

#### Table: `event_reminders`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Reminder schedule rule ID (`007`). |
| `event_id` | `INTEGER` | Foreign Key (`events.id`) | Target event (`UNIQUE(event_id, remind_before_minutes)`). |
| `remind_before_minutes` | `INTEGER` | None | Minutes before event (`10`, `30`, `60`, `1440`). |
| `created_at` | `TIMESTAMPTZ` | None | Creation time. |

#### Table: `event_reminder_log`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Sent-reminder log ID (`007`). |
| `event_id` | `INTEGER` | Foreign Key (`events.id`) | Event notified (`UNIQUE(event_id, occurrence_date, remind_before_minutes)`). |
| `occurrence_date` | `DATE` | None | Date of occurrence notified. |
| `remind_before_minutes` | `INTEGER` | None | Lead-time bucket sent. |
| `sent_at` | `TIMESTAMPTZ` | None | Email dispatch timestamp. |
| `recipient_count` | `INTEGER` | None | Count of recipients emailed. |

#### Table: `backup_logs`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Backup run record ID. |
| `backup_type` | `VARCHAR(20)` | None | Trigger mode (`auto` or `manual`). |
| `scope` | `VARCHAR(100)` | None | Backup contents (`Database + Files`). |
| `file_name` | `VARCHAR(255)` | None | Saved archive filename. |
| `file_size_bytes` | `BIGINT` | None | Archive size in bytes. |
| `dropbox_path` | `VARCHAR(500)` | None | Dropbox destination folder path. |
| `status` | `VARCHAR(20)` | None | Outcome (`success` or `failed`). |
| `error_message` | `TEXT` | None | Failure reason if unsuccessful. |
| `created_at` | `TIMESTAMPTZ` | None | Backup execution time. |

#### Table: `system_settings`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | Single configuration row (`DEFAULT 1`). |
| `maintenance_enabled` | `BOOLEAN` | None | Maintenance mode on/off toggle. |
| `maintenance_message` | `TEXT` | None | Custom notice shown during maintenance. |
| `bypass_role` | `VARCHAR(30)` | None | Role allowed access during maintenance (`admin`). |
| `lockdown_enabled` | `BOOLEAN` | None | Emergency lockdown on/off toggle. |
| `backup_frequency` | `VARCHAR(20)` | None | Scheduled backup interval (`hourly`, `daily`, `weekly`, `monthly`, `off`). |
| `updated_at` | `TIMESTAMPTZ` | None | Last change timestamp. |

#### Table: `error_logs`
| Column Name | Data Type | Key | Description |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | Primary Key | System error or audit entry ID (`003`). |
| `level` | `VARCHAR(20)` | None | Category (`error`, `security`, `warning`, `info`). |
| `source` | `VARCHAR(40)` | None | Origin area (`API`, `Client`, `404`, `Auth`, `Admin`). |
| `route` | `VARCHAR(255)` | None | Screen or API path involved. |
| `method` | `VARCHAR(12)` | None | Action method (`GET`, `POST`, `PUT`, `DELETE`). |
| `status_code` | `INTEGER` | None | Response code (`401`, `403`, `409`, `500`, etc.). |
| `message` | `TEXT` | None | Plain scrubbed summary of what happened. |
| `details` | `TEXT` | None | Additional scrubbed technical context. |
| `user_email` | `VARCHAR(255)` | None | Masked/safe identifier of actor if signed in. |
| `resolved` | `BOOLEAN` | None | Whether Administrator marked issue resolved. |
| `created_at` | `TIMESTAMPTZ` | None | Sequential server UTC timestamp. |

---

## 8. Technical Documentation (For IT Staff)

> **Note for Non-Technical Readers:** Section 8 is the hands-on setup and maintenance guide for the IT team installing, updating, and testing the software.

### 8.1 Technology Stack

| Layer | Technology / Package | Version | What It Does |
| :--- | :--- | :--- | :--- |
| **Web Platform** | Next.js (`next`) & React (`react`, `react-dom`) | `^16.4.6` / `^19.3.1` | Powers all web pages and server API endpoints in one unified app. |
| **Programming Language** | TypeScript (`typescript`) | `^7.0.2` | Checks data shapes before deployment to catch bugs early. |
| **Styling & Dialogs** | Tailwind CSS (`tailwindcss`) & Radix UI (`@radix-ui/react-*`) | `^4.3.5` / `^1.3–^2.2` | Provides accessible buttons, focus-trapped modals, and 6 light/dark themes. |
| **Visuals & Charts** | `framer-motion`, `three`, `@react-three/fiber`, `chart.js`, `react-chartjs-2`, `lucide-react` | `^14.14.0` / `^0.187.0` / `^4.6.1` | Renders homepage visuals, Admin dashboard charts, and icons. |
| **Database Connector** | `@supabase/supabase-js`, `@supabase/ssr`, `@supabase/server` | `^2.119.2` / `^0.12.7` | Runs server-side SQL queries and all-or-nothing database procedures. |
| **Security & Validation** | `zod`, `bcryptjs`, Node `crypto` | `^4.6.7` / `^3.0.3` | Checks form inputs, scrambles passwords/PINs, and runs encryption checks. |
| **Screen Data Refresh** | `swr` | `^2.5.1` | Keeps staff and member tables fresh without full page reloads. |
| **Quality & Safety Testing** | `vitest`, `@playwright/test`, `@axe-core/playwright`, `eslint`, k6 | `^5.1.2` / `^1.65.1` / `^4.14.1` | Runs automated regression (`130` tests), browser E2E, contrast/ARIA, lint, and load checks. |

### 8.2 Project Structure and Modules

| Folder / File | What Lives Here |
| :--- | :--- |
| `src/app/(public)/` | Public website pages: homepage, `/browse`, About Us, `/login`, `/signup`, `/scan-qr`, `/maintenance`. |
| `src/app/user/` | Registered Member pages (`home`, `browse`, `borrowed`, `borrow-history`, `settings`). |
| `src/app/(staff)/` | Protected Librarian (`/librarian/*`) and Administrator (`/admin/*`, `/dashboard`, `/system-settings`, `/admin-settings`) desks. |
| `src/app/api/` | All server API endpoints (`admin/*`, `auth/*`, `user/*`, `backup`, `cron/event-reminders`, `dashboard/stats`, `error-logs`, `health/supabase`, `public/books`, `staff/appearance`, `storage/upload`, `check_email`). |
| `src/middleware.ts` | First-line security gate: stops forged cross-site requests, checks maintenance/lockdown mode (failing closed with `503` if DB is unreachable), and routes user roles safely. |
| `src/services/` | Core workflows (`auth.service.ts`, `dashboard.service.ts`, event reminder services). |
| `src/repositories/` | Database read/write helpers (`books.ts`, `inventory.ts`, `library-cards.ts`, `returns.ts`, `users.ts`, `member.ts`, `holidays.ts`, `events.ts`, `announcements.ts`, `account-requests.ts`, `auth.repository.ts`). |
| `src/validators/` | Strict form and payload rules (`admin.ts`, `auth.ts`, `events.ts`, `user.ts`) matched with `policy.ts`. |
| `src/lib/` | Shared building blocks: `auth/` (`rbac.ts`, `session.ts`, `rate-limit.ts`, `cron.ts`, `qr.ts`), `circulation/` (`policy.ts`, `rules.ts`), `audit/`, `crypto/`, `email/`, `storage/`, `supabase/`, `errors.ts`, `staff-i18n.ts`. |
| `src/components/` | Reusable screen widgets for borrowing, cataloging, sign-in/sign-up, navigation bars, charts, and landing views. |
| `supabase/migrations/` | Ordered database setup and upgrade scripts (`001_initial_schema.sql` through `025_fix_borrow_rpc_and_constraints.sql`, where `024`–`025` add borrow requests and refined atomic RPCs). |
| `tests/` & `test/k6/` | Vitest regression tests (`tests/regression/wave*-*.test.ts`), unit tests (`tests/unit/`), Playwright browser E2E scripts (`tests/e2e/`), and k6 load tests (`test/k6/load.js`). |
| `.github/workflows/` | Automated GitHub security & test checks (`security.yml`). |
| `AGENT_CONSTRAINTS.md` | Baseline safety rules preventing future updates from weakening security or portability. |

### 8.3 Installation and Configuration

#### What You Need First
- **Node.js:** Version 20 LTS or newer (includes `npm` package manager).
- **Database:** A Supabase PostgreSQL project with access to its SQL Editor or CLI.
- **Optional Testing Tools:** Playwright Chromium (`npx playwright install chromium`) and `k6` if running browser E2E or load tests.

#### Step 1 — Install Software Dependencies
Installs all required packages listed in `package.json`:
```powershell
npm ci --legacy-peer-deps
```

#### Step 2 — Configure Secret Keys & Environment Variables
Copy `.env.example` into a private `.env.local` file and replace the sample placeholders below with official library credentials (never upload real secrets to Git):

```env
# Supabase Database Connection
SUPABASE_URL=https://your-project-ref.supabase.co
SUPABASE_PUBLISHABLE_KEY=sb_publishable_example_placeholder
SUPABASE_SECRET_KEY=sb_secret_example_placeholder
NEXT_PUBLIC_SUPABASE_URL=https://your-project-ref.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_example_placeholder

# Application Signing & Personal Data Encryption Keys
SECRET_KEY=replace-with-long-random-hex-secret
ENCRYPTION_KEY=replace-with-fernet-base64-key
PII_ENCRYPTION_KEY=replace-with-fernet-base64-key
EMAIL_ENCRYPTION_KEY=replace-with-fernet-base64-key

# Dropbox Cloud Storage (Book Covers, Valid IDs & Backups)
DROPBOX_APP_KEY=sample_dropbox_app_key
DROPBOX_APP_SECRET=sample_dropbox_app_secret
DROPBOX_REFRESH_TOKEN=sample_dropbox_refresh_token
DROPBOX_COVERS_FOLDER=/Iloilo_Public_Library_Covers
DROPBOX_EVENTS_FOLDER=/Iloilo_Public_Library_Events
DROPBOX_FOLDER=/Iloilo_Public_Library_Backups

# Resend Email Service (OTP, Resets & Event Reminders)
RESEND_API_KEY=re_sample_api_key
RESEND_FROM=onboarding@resend.dev
EVENT_REMINDER_EMAILS_ENABLED=false

# Scheduled Task Secret & Maximum Overdue Fine Limit
CRON_SECRET=replace-with-strong-cron-secret
MAXIMUM_OVERDUE_FINE_CAP_PHP=500
```

#### Step 3 — Initialize & Update the Database
Run every SQL script in `supabase/migrations/` in numerical order from `001_initial_schema.sql` through `025_fix_borrow_rpc_and_constraints.sql` using the Supabase Dashboard SQL Editor or `supabase db push`. Scripts `010` through `025` use safe idempotent guards so re-running them will not break existing tables.

#### Step 4 — Start, Build & Run Safety Checks
Run these commands in the terminal from the project folder (all verification commands must finish cleanly with exit code `0`):

```powershell
# Start local portal preview at http://localhost:3000
npm run dev

# Build production website bundle
npm run build

# Run mandatory type, code-quality, and automated safety checks
npx tsc --noEmit
npm run lint
npm test

# Optional: run browser end-to-end smoke check (requires running server or Playwright webServer)
npx playwright test tests/e2e/smoke.spec.ts
```

*Governance Reminder:* All future updates must respect [AGENT_CONSTRAINTS.md](file:///c:/Users/neil/publiclibrary/AGENT_CONSTRAINTS.md) so OWASP Top 10 protections, RA 10173 privacy safeguards, centavo currency accuracy, and DASMO MySQL readiness stay intact.
