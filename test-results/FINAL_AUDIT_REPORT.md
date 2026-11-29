# Iloilo City Public Library — Final QA, Security & Portability Audit Report (Wave 4)

**Audit Date:** 2026-11-30  
**Scope:** Next.js App Router (`src/`), Supabase PostgreSQL migrations (`supabase/migrations/001`–`019`), regression/unit/E2E suites (`tests/`), CI/load tooling (`.github/workflows/security.yml`, `test/k6/load.js`). `legacy-flask/` remained untouched.  
**Build & Automated Test Gates (Re-verified in Wave 4):**
- `npx tsc --noEmit`: **PASS** (exit code `0`)
- `npm test` (Vitest): **PASS** (`Test Files 12 passed (12)`, `Tests 121 passed (121)`, exit code `0`)
- Prior Wave/Preflight Gates Observed on Record:
  - `npm run lint` (Wave 3 verifier #65): **PASS** (exit code `0`)
  - `node --import ./tests/unit/ts-loader.mjs --test tests/unit/librarian-security.test.mjs tests/unit/member-security.test.mjs` (Wave 1 verifier #45): **PASS** (`21/21`)
  - `npx playwright test tests/e2e/smoke.spec.ts` (Preflight #22): **PASS** (`1/1` against DEV Supabase; baseline counts `users: 4, books: 13, library_cards: 2` intact)
  - `npx playwright test tests/e2e/uiuxagent.spec.ts` (Wave 3 `wave3-uiux` #64): **3 passed, 1 skipped** (Tests `64, 65, 93` passed; Test `66` live `axe-core` scan skipped because `http://localhost:3000` is not running)

---

## 1. Executive Summary & 104-Test Inventory Reconciliation

### 1.1 Total Test ID Accounting (`1`–`104`)
| Segment | Count | Exact Test IDs | Notes |
|---|---|---|---|
| **Pre-Merge 7-Agent Matrix** | **96** distinct IDs (`97` rows) | `1–17, 22, 24–27, 30–48, 49–97, 99–104` | Test `90` intentionally double-covered by `securityagent` & `integrationagent` (`#39`) |
| **Added in Wave 2** | **1** ID | `98` | App-Layer Authz (`wave2-authz-audit` -> `tests/regression/wave2-authz.test.ts`) |
| **Unassigned IDs** | **7** IDs | `18, 19, 20, 21, 23, 28, 29` | Not included in initial 7-agent briefs or Waves 1–3 |
| **Total Inventory** | **104** IDs | `1–104` | `96 + 1 + 7 = 104` (`98` total matrix rows including double-covered `90`) |

### 1.2 Pass / Fail / Unverified Progression (Pre-Merge -> Post-Wave 3)
In Pre-Merge (`#39`), the 97 matrix rows stood at **30 PASS | 15 FAIL | 52 UNVERIFIED** (0 SKIPPED, 0 PENDING-MIG). Across Waves 1–3:
- **Baseline PASS retained:** **30** rows (`productmanageragent`: 9, `securityagent`: 10, `systemsdesignagent`: 5, `integrationagent`: 5, `uiuxagent`: 1).
- **Wave 1–3 Fixes Verified via Vitest (`121/121`):**
  - **12 of 15 baseline FAILs fully remediated & Vitest-verified:**
    - Wave 1 (7): Tests `16, 22, 38, 59, 64, 77, 80` (`tests/regression/wave1-security.test.ts`, plus `uiuxagent.spec.ts` for `64`).
    - Wave 2 (1): Test `73` (`tests/regression/wave2-inventory-peso.test.ts` — integer centavo arithmetic).
    - Wave 3 (4): Tests `74` (`wave3-data-integrity.test.ts`; live DEV DB re-run pending), `75` (`018` constraint tightened + `wave3-data-integrity.test.ts`; DEV DB migration re-apply pending), `78` (`wave3-security.test.ts`), `93` (`wave3-uiux.test.ts` + `uiuxagent.spec.ts`).
  - **1 of 15 baseline FAILs partially remediated:**
    - Test `54`: Open Redirect (`src/components/library-login/redirect.ts`, `src/services/auth.service.ts`) is **FIXED** and verified in `wave3-security.test.ts`, while `next.config.ts:5` still retains `'unsafe-inline' 'unsafe-eval'` in `script-src` (**OPEN FAIL** for CSP hardening).
  - **Wave 2–3 Expansions of Previously Unverified / Unassigned Tests (Vitest-verified):**
    - `56, 98` (`wave2-authz.test.ts`), `92` (`wave2-audit.test.ts`), `45, 46` (`wave2-inventory-peso.test.ts`), `47, 48, 71, 82, 83, 85, 90` (`wave3-integration.test.ts`), `49, 50, 68, 69, 76, 88, 89` (`wave3-data-integrity.test.ts`), `13–15, 24–27, 51–53, 55, 58, 60, 79, 81, 86, 87` (`wave3-security.test.ts`), `65, 66` static checks (`wave3-uiux.test.ts`).
    - Tooling created in Wave 2: `test/k6/load.js` (`Test 39`), `.github/workflows/security.yml` (`Tests 42–44`).
- **Remaining Open FAILs (3 full + 1 partial CSP):**
  1. **Test 32** (High — RA 10173 Signup Consent Persistence)
  2. **Test 62** (High — No Maximum Overdue Fine Cap)
  3. **Test 101** (Medium — Missing `docs/SLO.md`, `docs/SPOF.md`, `docs/adr/`)
  4. **Test 54 (CSP sub-check)** (High — `script-src` `'unsafe-inline' 'unsafe-eval'` in `next.config.ts:5`; Open Redirect sub-check is fixed)
- **Remaining Runtime-UNVERIFIED Categories:**
  - **Operator / External Tooling:** `Test 39` (`k6` runtime execution), `Tests 42–44` (`npm audit` / CI workflow execution), `Test 57` (manual `grep -r "service_role" .next/` on production build), `Test 66` (live browser `axe-core` scan against running `:3000`), `Test 103` (manual `test-results/manual_rls_test.sql` execution).
  - **Live DEV Supabase / Live `:3000` Playwright Runs:** `tests/e2e/{productmanageragent,securityagent,systemsdesignagent,integrationagent,dbaagent,researchagent}.spec.ts` remain unexecuted end-to-end in live Playwright due to sandbox outbound network blocking, unsandboxed prompt timeouts during the E2E phase, and no running `localhost:3000` server (though core atomic RPCs were verified live in `tests/e2e/smoke.spec.ts` and all contract/security/integrity logic is covered by `121/121` Vitest tests).

---

## 2. Portability Audit & Score (Tests 95, 96, 97, 99, 100, 101, 102)

### 2.1 Codebase Coupling Baseline (Measured Directly)
- **Application Layer (`src/`):** `444` Supabase `.from(` calls across `54` files; `4` `.rpc(` calls across `2` files (`src/repositories/books.ts`, `src/repositories/library-cards.ts`); `29` `@supabase/` imports across `29` files; direct PostgREST `fetch` to `/rest/v1/system_settings` in `src/middleware.ts:251`.
- **Database Layer (`supabase/migrations/001`–`019`):** `30` `ENABLE ROW LEVEL SECURITY` statements, `7` `CREATE POLICY` statements, `8` PL/pgSQL functions (`LANGUAGE plpgsql`), `14` partial `WHERE` indexes, `14` `JSONB` occurrences, `19` `RETURNING` clauses, `6` `FOR UPDATE` clauses (including `FOR UPDATE SKIP LOCKED`), `1` `generate_series`, `54` `TIMESTAMPTZ`, `17` `SERIAL`/`BIGSERIAL`, `7` `ILIKE`, `19` `ON CONFLICT`.

### 2.2 Portability Risk Score for Waves 1–3 Fixes

**Portability Risk Score: `10 / 26 = 38.5%` of distinct Waves 1–3 fixes rely on Postgres-only features or Supabase `.from()`/`.rpc()`** (`16 / 26 = 61.5%` are fully portable TypeScript / Next.js / React / CI logic).

| # | Wave | Test #(s) | File(s) & Fix | Postgres / Supabase Coupling | Portable? |
|---|---|---|---|---|---|
| 1 | W1 | 16 | `src/lib/auth/rbac.ts:91-140,199-201` (`assertActiveLoginSession`) | Uses `supabase.from("login_sessions")` + relies on `idx_ls_session_token_active` (`WHERE logout_at IS NULL`) | **Postgres/Supabase-only** |
| 2 | W1 | 22 | `src/middleware.ts:43-107,308-311` (`verifyCsrfOrigin`) | None (Web Request `Origin`/`Referer`/`Host` check) | **Portable** |
| 3 | W1 | 38 | `src/lib/supabase/server.ts:29-50` (`useSecret` fail-closed check) | Configures `@supabase/supabase-js` `createClient` | **Postgres/Supabase-only** |
| 4 | W1 | 77 | `src/lib/auth/rate-limit.ts:32-47` (`getClientIp` rightmost XFF) | None (HTTP header parsing) | **Portable** |
| 5 | W1 | 59 | `next.config.ts:15-33,61-73` (`PRIVATE_NO_CACHE_HEADERS`) | None (Next.js response headers) | **Portable** |
| 6 | W1 | 80 | `src/lib/auth/cron.ts:7-22`, `api/{backup,cron/*}` (`timingSafeEqual`) | None (`node:crypto`) | **Portable** |
| 7 | W1 | 64 | `src/lib/staff-i18n.ts:147,155,204-205` (remove duplicate EN keys) | None (TS array) | **Portable** |
| 8 | W2 | 45, 46 | `src/repositories/books.ts:21-60,375-382,502-511,549-629` (`BookConflictError` + `create_book_with_copies`) | Supabase `.rpc()`/`.from()`, PL/pgSQL, `jsonb`, `RETURNING`, partial index `uq_books_catalog_code`, PG `23505` | **Postgres/Supabase-only** |
| 9 | W2 | 56, 98 | `src/app/api/{admin/*,backup,storage/upload,error-logs,auth/*,user/*}/route.ts` (App-layer authz) | Invokes `requireSession`/`requireStaff`/`requireAdmin`/`requireRole` backed by `supabase.from("login_sessions"\|"users"\|"system_settings")` | **Postgres/Supabase-only** |
| 10 | W2 | 73 | `src/lib/circulation/rules.ts:253-336` (integer centavo arithmetic) | None (pure TS integer math) | **Portable** |
| 11 | W2 | 92 | `src/app/api/admin/data/route.ts`, `valid-id`, `auth/login`, `library-cards.ts` (6-category audit) | Persists via `recordAuditEvent` -> `recordErrorLog` (`supabase.from("error_logs").insert()`) + `library-cards.ts` `.from()` | **Postgres/Supabase-only** |
| 12 | W2 | 39, 42–44 | `test/k6/load.js`, `.github/workflows/security.yml` | None (k6 JS + GitHub Actions YAML) | **Portable** |
| 13 | W3 | 75 | `supabase/migrations/018_book_inventory_constraints_and_rpc.sql:99-142` (`<= volumes` CHECK + reconcile) | PL/pgSQL `DO $$`, `COUNT(*) FILTER (WHERE ...)`, PG `CHECK` | **Postgres/Supabase-only** |
| 14 | W3 | 74 | `src/repositories/library-cards.ts:681-701,746-845`, `books.ts:559-639` (`recomputeBookInventoryCounts` sync) | Supabase `.rpc()`/`.from()`, PL/pgSQL `borrow_card_books_atomic` (`FOR UPDATE SKIP LOCKED`, `jsonb`, `RETURNING`) | **Postgres/Supabase-only** |
| 15 | W3 | 49, 68, 69, 76 | `library-cards.ts`, `inventory.ts`, `books.ts` (active/approved renewal guard, copy pre-checks, `updated_at` CAS, release filters) | Supabase `.from()` query/update chains | **Postgres/Supabase-only** |
| 16 | W3 | 88, 89 | `src/lib/audit/{audit-logger,error-logger}.ts` (`DATA_CLASSIFICATION_REGISTRY`, scrubbing, `nextMonotonicUtcIso`, sort) | None in core classification/scrubbing/clock helpers (persistence layer uses #11) | **Portable** |
| 17 | W3 | 47, 82 | `src/lib/circulation/policy.ts`, `src/validators/{admin,auth,events}.ts` (canonical enum parity) | None (TS + Zod) | **Portable** |
| 18 | W3 | 48, 71 | `src/lib/circulation/rules.ts` (UTC calendar & Asia/Manila holiday/leap-year math) | None (TS Date/UTC math) | **Portable** |
| 19 | W3 | 83, 85, 90 | `src/lib/storage/index.ts:444-580` (`isSafeDropboxPath`, `signExportPath`/`verifySignedExportPath`) | None (`node:crypto` + Dropbox path validation) | **Portable** |
| 20 | W3 | 52 | `src/lib/storage/thumbnail.ts`, `src/app/api/admin/data/route.ts` (SSRF IP/DNS/redirect guard) | None (`node:dns`/`node:net`/Fetch) | **Portable** |
| 21 | W3 | 53 | `src/app/api/user/{settings,valid-id}/route.ts` (mass-assignment/`__proto__` block + `nosniff`) | None (TS/NextResponse) | **Portable** |
| 22 | W3 | 54 | `src/components/library-login/{redirect.ts,LoginPage,LibraryLoginPage}`, `auth.service.ts` (open redirect) | None (TS URL validation) | **Portable** |
| 23 | W3 | 78, 86, 87 | `src/services/auth.service.ts:1111-1455`, `check_email`, `verify-captcha` (30m TTL, CAS token consume, per-IP rate limits) | Supabase `.from("users")` / `.from("auth_rate_limits")` + partial indexes `idx_users_reset_token`/`idx_users_pin_reset_token` | **Postgres/Supabase-only** |
| 24 | W3 | 79 | `src/app/api/auth/step-up/route.ts`, `auth.service.ts:1457-1695`, `admin/data/route.ts` (step-up + role-tamper block) | `verifyAdminStepUpFromRequest` & `verifyRepositoryActor` query `supabase.from("users")` | **Postgres/Supabase-only** |
| 25 | W3 | 65, 66 | `circulation.css`, `BorrowHistory*`, `BorrowingFormView`, `layout/*` (WCAG tokens, focus traps, ARIA, keyboard nav) | None (CSS/React) | **Portable** |
| 26 | W3 | 93 | `src/app/(staff)/system-settings/page.tsx` (Data Retention & Legal Hold UI) | None (React UI) | **Portable** |

### 2.3 Remaining FAIL / UNVERIFIED Items Classified as `DURABLE` vs `TEMPORARY`

| Category | Test #(s) | Classification | Rationale |
|---|---|---|---|
| **Open FAIL — Consent Persistence** | `32` | `DURABLE` | Legal/compliance requirement (RA 10173); schema + validator fix applies across Postgres & MySQL alike |
| **Open FAIL — Fine Cap** | `62` | `DURABLE` | Business policy invariant needed in `CIRCULATION_POLICY`, TypeScript rules, and DB return procedure |
| **Open FAIL — CSP `unsafe-inline`/`unsafe-eval`** | `54` (CSP portion) | `DURABLE` | HTTP security header hardening in `next.config.ts` / nonce middleware (DB-agnostic) |
| **Open FAIL — Missing Governance Docs** | `101` | `DURABLE` | `docs/SLO.md`, `docs/SPOF.md`, `docs/adr/` architecture documentation (DB-agnostic) |
| **UNVERIFIED — Live `axe-core` Scan** | `66` | `DURABLE` | WCAG 2.1 AA browser validation once `:3000` is running |
| **UNVERIFIED — Production Bundle Secret Grep** | `57` | `DURABLE` | Build-time check (`npm run build && grep -r "service_role" .next/`) |
| **UNVERIFIED — CI Scans (`npm audit`, SAST, secrets)** | `42, 43, 44` | `DURABLE` | Workflow `.github/workflows/security.yml` is written; awaits first CI/audit execution |
| **UNVERIFIED — k6 Load Test** | `39` | `TEMPORARY` | Local tooling gap (`k6` CLI not installed); `test/k6/load.js` is ready for staging |
| **UNVERIFIED — Manual RLS-Substitution SQL** | `103` | `DURABLE` (goal) / `TEMPORARY` (SQL script) | Proving app-layer RBAC independence is `DURABLE` for DASMO readiness; `ALTER TABLE ... DISABLE ROW LEVEL SECURITY` itself is Postgres-specific |
| **UNVERIFIED — Live Playwright DEV DB Specs** | `1–9, 11, 13–17, 24–27, 33, 41, 45–46, 49–51, 55, 58, 60–63, 67–70, 72, 74–76, 83, 85–89, 92, 95–97, 99–100, 102, 104` | `TEMPORARY` (DB-coupled specs) / `DURABLE` (HTTP & contract assertions) | Blocked by sandbox network / missing `:3000`; `46` rows in the pre-merge matrix flagged `PORTABILITY-RISK` (`Tests 2–6, 9, 13–17, 24–27, 33, 37, 41, 45–46, 49–56, 58, 60–63, 67–70, 74–76, 83, 85, 89, 95–97, 99–100, 102–103`) |
| **Unassigned IDs** | `18, 19, 20, 21, 23, 28, 29` | `TEMPORARY` (scope gap) | Never assigned in the 96-test custom agent matrix or Waves 1–3 |

---

## 3. Top 5 Remaining Risks (with Exact `file:line`)

1. **Uncapped Overdue Fines (`Test 62` — High):**  
   `src/lib/circulation/policy.ts:9` (`DAILY_OVERDUE_FINE_PHP: 10`), `src/lib/circulation/rules.ts:392-399` (`computeOverdueFine` explicitly documented `"with no cap"`), and `supabase/migrations/019_atomic_book_returns.sql:83` (`v_fine_amount := (v_overdue_days * 10.00 * GREATEST(1, v_total_qty))::NUMERIC(10,2)`) impose zero upper bound on overdue fines, permitting multi-thousand-peso liabilities on long-overdue loans.
2. **Missing Server-Validated & Persisted RA 10173 Privacy Consent (`Test 32` — High):**  
   `src/components/auth/SignupWizard.tsx:92,285,868-894` tracks `acceptedTerms` only in client React state. `src/validators/auth.ts:23-52` (`signupSchema` `.strict()`) does not accept or require a consent field, and `supabase/migrations/001_initial_schema.sql:20-60` (`public.users`) has no `privacy_consent_at` or `privacy_policy_version` column for auditable consent records.
3. **Missing RLS on `public.fine_payments` & Unverified Live RLS-Substitution (`Test 103` / Migration `015` — High):**  
   `supabase/migrations/015_circulation_fines_payments_renewals.sql:14-33` creates `public.fine_payments` without `ALTER TABLE public.fine_payments ENABLE ROW LEVEL SECURITY;`. Additionally, `test-results/manual_rls_test.sql` has not yet been executed against DEV/staging, and `supabase/migrations/018_book_inventory_constraints_and_rpc.sql:99-142` (Wave 3 strict `<= volumes` constraint) still needs re-application on live DEV/prod DBs.
4. **Permissive `script-src` CSP & Fail-Open Edge/Memory Fallbacks (`Tests 54-CSP, 40` — Medium/High):**  
   `next.config.ts:5` still includes `'unsafe-inline' 'unsafe-eval'` in `script-src`. Separately, `src/middleware.ts:223-284` (`getSystemModeSettingsEdge`) returns `null` (fail-open) if Supabase is unreachable during maintenance/lockdown checks, and `src/lib/auth/rate-limit.ts:25-30` falls back to per-instance `__icplRateLimits` in-memory state if DB persistence fails.
5. **Missing System Design Governance Docs & Unexecuted Runtime Gates (`Tests 101, 39, 42–44, 57, 66` — Medium):**  
   `docs/SLO.md`, `docs/SPOF.md`, and `docs/adr/` do not exist (`docs/` contains only `PROJECT_OVERVIEW.md` and `OJT_WEEKLY_ACCOMPLISHMENT_REPORT_NOV16-27_2026.md`). Runtime `k6` (`test/k6/load.js`), CI `npm audit` (`.github/workflows/security.yml`), `.next/` `service_role` secret grep (`Test 57`), and live `axe-core` scan (`Test 66`) remain unexecuted; also `REQUIRE_ADMIN_STEP_UP` in `src/app/api/admin/data/route.ts:595-597` defaults to opt-in unless set to `"true"`/`"1"`.

---

## 4. DASMO (MySQL 8+) Migration Blockers

| Blocker Category | Observed ICPL Footprint | MySQL 8+ Migration Target |
|---|---|---|
| **PL/pgSQL Stored RPCs** | `8` `LANGUAGE plpgsql` functions (`set_updated_at`, `borrow_book_copy_atomic`, `borrow_card_books_atomic`, `create_book_with_copies`, `process_book_return_atomic` + earlier versions across `001, 011, 012, 014, 017, 018, 019`); `4` `.rpc()` calls in `src/repositories/{books,library-cards}.ts` | Replace with application-layer InnoDB transactions (`START TRANSACTION` ... `COMMIT`/`ROLLBACK`) using `SELECT ... FOR UPDATE` (and `FOR UPDATE SKIP LOCKED`, supported in MySQL 8.0.1+) |
| **Row Level Security (RLS)** | `30` `ENABLE ROW LEVEL SECURITY` statements + `7` `CREATE POLICY` statements (`001`–`016`; omitted on `fine_payments` in `015`) | MySQL 8+ has no native RLS; enforce repository-layer RBAC (`verifyRepositoryActor`) + mandatory `WHERE user_id = ?` scoping + remove direct browser PostgREST exposure |
| **Partial `WHERE` Indexes** | `14` partial indexes across `006, 010, 011, 012, 015, 017, 018` (including functional+partial `uq_books_isbn_non_empty` in `012` and `uq_lcb_active_copy` in `011`) | MySQL ignores/rejects `WHERE` on `CREATE INDEX`; convert to generated columns (`GENERATED ALWAYS AS (...) STORED/VIRTUAL`) + composite/unique indexes or transactional app invariants |
| **`JSONB` Payloads** | `14` `JSONB` usages across `014, 017, 018, 019` (RPC input/output arrays & objects) | Use MySQL `JSON` / `JSON_TABLE()` or pass normalized typed rows via parameterized batch `INSERT`/`UPDATE` in the TypeScript service layer |
| **Supabase SDK / PostgREST Coupling** | `444` `.from(` calls across `54` files, `29` `@supabase/` imports across `29` files, plus `src/middleware.ts:251` direct `/rest/v1/system_settings` fetch and PG error codes in `src/lib/errors.ts` (`23505`/`23503`/`23514`/`23502`/`PGRST116`)) | Introduce repository interface abstraction backed by Drizzle, Prisma, or `mysql2`, and map MySQL `ER_DUP_ENTRY` (`1062`), `ER_NO_REFERENCED_ROW_2` (`1452`), `ER_CHECK_CONSTRAINT_VIOLATED` (`3819`) in `mapDatabaseError` |
| **`RETURNING` Clauses** | `19` `RETURNING` clauses in `011, 012, 014, 017, 018, 019` plus `.select()` chained mutations in `src/repositories/` | Use `LAST_INSERT_ID()` for auto-increment IDs or follow-up `SELECT` inside the same InnoDB transaction |
| **`generate_series` & Dialect SQL** | `1` `generate_series` (`019_atomic_book_returns.sql:75`), `54` `TIMESTAMPTZ`, `17` `SERIAL`/`BIGSERIAL`, `7` `ILIKE`, `19` `ON CONFLICT`, `COUNT(*) FILTER (WHERE ...)` (`018`), `DO $$` blocks | Replace `generate_series` with `WITH RECURSIVE` calendar CTE or TS `computeOverdueDays`; convert `TIMESTAMPTZ` -> `DATETIME(3)` UTC, `SERIAL` -> `BIGINT AUTO_INCREMENT`, `ILIKE` -> `LOWER()` / `utf8mb4_unicode_ci`, `ON CONFLICT` -> `ON DUPLICATE KEY UPDATE`, `FILTER` -> `SUM(CASE WHEN ... THEN 1 ELSE 0 END)` |
| **Dropbox / Storage Parity** | Dropbox API (`src/lib/storage/index.ts`, `connect-src` in `next.config.ts:9`) used for Valid IDs, covers, backups | Decouple `src/lib/storage/` behind a `StorageProvider` interface supporting DASMO object storage (S3/MinIO) or encrypted local volume alongside signed export tokens (`signExportPath`) |

---

## 5. OWASP Top 10 (2021) Coverage Matrix

| OWASP Category | Mapped Test #(s) | Verified Controls & Evidence | Current Status |
|---|---|---|---|
| **A01: Broken Access Control** | `13–17, 22, 24–27, 31, 35, 51, 56, 79, 98, 103` | `requireSession` active `login_sessions` check (`rbac.ts:91-140`), `requireStaff`/`requireAdmin`/`requireRole` across all PII routes (`wave2-authz.test.ts`), `verifyRepositoryActor`, CSRF `Origin`/`Referer` guard (`middleware.ts:43-107`), `POST /api/auth/step-up` & role-tamper block (`wave3-security.test.ts`), Valid ID owner/admin guard (`Test 31/35`) | **PASS (Vitest)**; `Test 103` manual RLS SQL & `fine_payments` RLS (`015`) pending |
| **A02: Cryptographic Failures** | `30, 57, 59, 80, 90, 92, 94` | Fernet AES-128-CBC + HMAC-SHA256 PII encryption (`src/lib/crypto/fernet.ts`), bcrypt password hashing (`Test 92`), `crypto.timingSafeEqual` for `CRON_SECRET` (`cron.ts:7-22`), HMAC-SHA256 signed export tokens (`storage/index.ts:444-580`), `Cache-Control: private, no-store` (`next.config.ts:15-33`), `HSTS` | **PASS (Vitest)**; `Test 57` `.next/` `service_role` grep **UNVERIFIED** |
| **A03: Injection** | `48, 53, 54, 58, 60, 81` | Parameterized Supabase/PostgREST queries & strict `.strict()` Zod validators (`src/validators/*`), CSV formula-injection neutralization (`escapeCsvCell`, `Test 48`), open-redirect relative-path enforcement (`redirect.ts`, `auth.service.ts`), magic-byte upload checks (`detectImageSignature`) | **PASS (Vitest)**; `next.config.ts:5` CSP `'unsafe-inline' 'unsafe-eval'` remains open |
| **A04: Insecure Design** | `1–12, 32, 45–46, 50, 61–63, 67–69, 73–75, 83, 85` | Atomic RPCs (`create_book_with_copies`, `borrow_book_copy_atomic`, `borrow_card_books_atomic`, `process_book_return_atomic`), `BookConflictError` 409, integer centavos (`rules.ts`), `fine_payments` idempotency, strict `<= volumes` check (`018`), Legal Hold UI (`Test 93`) | **PASS (Vitest)** for circulation/centavos/concurrency; **FAIL** on `Test 32` (consent) & `Test 62` (fine cap) |
| **A05: Security Misconfiguration** | `38, 40, 54, 59, 101` | `createSupabaseServerClient(true)` fails closed on missing secret key (`server.ts:29-50`), `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy` (`next.config.ts:50-60`) | **PARTIAL**: `Test 38/59` **PASS**; `Test 54` (CSP `unsafe-inline`/`unsafe-eval`) & `Test 101` (`docs/SLO,SPOF,adr`) **OPEN FAIL** |
| **A06: Vulnerable & Outdated Components** | `42, 43, 44` | `.github/workflows/security.yml` created with `npm audit --audit-level=high`, `npm run lint`, `npx tsc --noEmit`, `npm test`, and Playwright smoke E2E | **UNVERIFIED** (CI workflow not yet triggered / `npm audit` not yet run) |
| **A07: Identification & Authentication Failures** | `13–17, 77, 78, 86, 87` | Active `login_sessions` revocation (`Test 16`), rightmost XFF IP parsing (`Test 77`), 30m reset TTL + atomic CAS single-use consumption + per-IP rate limits (`auth.service.ts`), `/api/check_email` anti-enumeration (`Test 78`), CAPTCHA rate limit | **PASS (Vitest)** |
| **A08: Software & Data Integrity Failures** | `47, 49, 76, 80, 82, 83, 85, 90, 96` | `verifyRepositoryActor` + copy `updated_at` optimistic concurrency (`inventory.ts:734-885`), retired copy resurrection block (`Test 76`), monotonic UTC timestamps & PII scrubbing (`audit-logger.ts`), cron Bearer `timingSafeEqual` (`Test 80`), signed export HMAC (`storage/index.ts`) | **PASS (Vitest)**; live DB concurrency re-run pending |
| **A09: Security Logging & Monitoring Failures** | `34, 70, 72, 73, 84, 88, 89, 92` | `recordAuditEvent` covering all 6 categories (role changes, fine waivers, circulation overrides, purges, CSV exports + `view_valid_id`, failed logins 400/401/423/429 in `wave2-audit.test.ts`), `user#<id>` PII redaction, `DATA_CLASSIFICATION_REGISTRY`, monotonic UTC ordering (`nextMonotonicUtcIso`) | **PASS (Vitest)** |
| **A10: Server-Side Request Forgery (SSRF)** | `52` | `isPrivateOrReservedIp`, `validateSafeExternalUrl`, `safeFetchExternalUrl` (`redirect: "manual"`, per-hop validation, DNS resolution blocking loopback/RFC1918/link-local `169.254.169.254`), applied in `src/lib/storage/thumbnail.ts` & `src/app/api/admin/data/route.ts` | **PASS (Vitest)** |

---

## 6. Target 4: Final Cleanup & Workspace Integrity Check

- **Verified files present in `test-results/`:**
  - `test-results/manual_rls_test.sql` (created in Wave 4)
  - `test-results/FINAL_AUDIT_REPORT.md` (created in Wave 4)
  - `test-results/.last-run.json`
- **Important Cleanup Observation:** `test-results/FULL_MATRIX.md`, `test-results/dbaagent/103/rls-substitution.sql`, and the 7 agent `test-results/<agent>/MATRIX.md` files (which were present at Pre-Merge `#39`) are **not currently in `test-results/`** because `playwright.config.ts` defaults `outputDir` to `test-results/`, and Playwright clears `outputDir` at the start of every run (occurring when `wave3-uiux` ran `npx playwright test tests/e2e/uiuxagent.spec.ts` at `#64`). Setting a separate `outputDir` (e.g., `test-results/playwright-artifacts`) in `playwright.config.ts` is recommended before running Playwright suites alongside persistent audit reports.
- **Scope Boundary Check:** `legacy-flask/` has zero changes; `supabase/migrations/001`–`012` have zero changes (only pre-existing renames `013->018` and `014->019` plus Wave 3 `018` constraint tightening).
