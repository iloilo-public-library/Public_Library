# Database Architecture & Switching Guide (AI Agent Runbook)

> **Purpose:** Authoritative, code-verified instructions for an AI assistant whenever asked to toggle between configured databases (`supabase` ↔ `mysql`) or migrate this repository to a new database engine or ORM/query builder (e.g. Postgres + Drizzle/Prisma, SQLite, MSSQL).
> **Last verified against codebase:** 2026-12-05

---

## 1. Current Setup

- **Active Database:** Supabase PostgreSQL (`DB_DRIVER=supabase`, also the default when unset)
- **Built-in Secondary Driver (inactive by default):** MySQL / MariaDB (`DB_DRIVER=mysql`, tested against MariaDB 10.4 / `iloilo_public_library_db`)
- **ORM / Query Layer:** **None** (no Prisma or Drizzle). All repositories/services speak the `@supabase/supabase-js` PostgREST query-builder API (`.from()`, `.rpc()`). When `DB_DRIVER=mysql`, a custom adapter implements a `SupabaseClient`-compatible surface over `mysql2/promise`.
- **Installed Package Versions** (verified from `package.json` and `package-lock.json`):
  - `@supabase/supabase-js`: `^2.119.2` (installed `2.119.2`)
  - `@supabase/ssr`: `^0.12.7` (installed `0.12.7` — not imported by active server code)
  - `@supabase/server`: `^1.9.2` (installed `1.9.2` — not imported by active server code)
  - `mysql2`: `^3.26.1` (installed `3.26.1`)
  - Runtime/Tooling: `next` `16.4.6`, `react` `19.3.1`, `zod` `4.6.7`, `vitest` `5.1.2`, `@playwright/test` `1.65.1`, Node.js 22 LTS (CI)

### Connection & Driver File Paths
| File | Role |
|---|---|
| `src/lib/db/supabase.ts` | Primary DB router & server client factory: `getActiveDbDriver()`, `createSupabaseServerClient(useSecret)`, `getSupabaseSecretKey()`, `isSupabaseConfigured()`. Routes to `createMysqlSupabaseAdapter()` when `DB_DRIVER=mysql`, else `@supabase/supabase-js`. |
| `src/lib/supabase/server.ts` | One-line barrel re-export (`export * from "@/lib/db/supabase"`). Almost all routes/helpers import from here. |
| `src/lib/db/mysql.ts` | Lazy `mysql2/promise` connection pool (`getMysqlPool()`, `query()`, `ping()`, `closeMysql()`; `connectionLimit: 10`, `charset: "utf8mb4"`, `timezone: "Z"`). |
| `src/lib/db/mysql-adapter.ts` | Translates `SupabaseClient` `.from()` chains and 5 `.rpc()` calls into parameterized MySQL SQL + transactions, normalizes booleans/dates/JSON arrays, and maps MySQL errnos to PostgreSQL SQLSTATE codes. |
| `src/lib/supabase/client.ts` | Browser client factory `createSupabaseBrowserClient()` (currently **unused** anywhere else in `src/`). |
| `src/middleware.ts` | **Edge Runtime** direct `fetch()` to `${SUPABASE_URL}/rest/v1/system_settings` for maintenance/lockdown mode. Returns `{ ok: true, settings: null }` (bypasses Edge check) when `DB_DRIVER=mysql`. |
| `src/config/env.ts` | Zod validation schemas (`publicEnvSchema`, `serverEnvSchema`) for all DB and app env vars. |

---

## 2. Schema and Migrations

### Where Schema & Migrations Live
- **Canonical PostgreSQL migrations (26 files):** `supabase/migrations/001_initial_schema.sql` → `supabase/migrations/026_security_alerts.sql`
  - Define **32 tables**, **8 PL/pgSQL functions** (5 RPCs + 3 helpers), **10 `updated_at` triggers**, **1 extension (`pg_trgm`)**, and **Row-Level Security (RLS) on all 32 tables**.
- **MariaDB/MySQL supplementary script:** `scripts/mariadb_026_security_alerts.sql` (MariaDB 10.4+ equivalent of `026_security_alerts.sql`).
- **No ORM migration tool is configured** (no `prisma/`, no `drizzle.config.*`, no `supabase/config.toml`). Migrations are plain numbered SQL files.

### All 32 Tables (by Domain)
- **Identity & Auth:** `users`, `login_sessions`, `qr_login_tokens`, `auth_rate_limits`, `account_requests`
- **Catalog & Inventory:** `books`, `book_inventory`, `book_copies`
- **Circulation & Fines:** `borrow_requests`, `library_cards`, `library_card_books`, `book_returns`, `book_return_items`, `fine_payments`, `library_holidays`
- **Events & Announcements:** `announcements`, `notification_reads`, `events`, `event_categories`, `event_exceptions`, `event_reminders`, `event_reminder_log`
- **User/Staff Preferences:** `user_favorites`, `user_search_history`, `user_appearance`, `user_preferences`, `staff_appearance`
- **Operations & Security:** `system_settings`, `backup_logs`, `error_logs`, `security_alerts`, `blocked_ips`

### Commands to Generate and Run Migrations
- **Create a new migration:** Never edit `001`–`026`. Create the next sequential file:
  - PostgreSQL: `supabase/migrations/027_<short_name>.sql`
  - MySQL/MariaDB parity (if supporting `DB_DRIVER=mysql`): `scripts/mariadb_027_<short_name>.sql` and update `BOOLEAN_COLUMNS` / `DATE_COLUMNS` / `JSON_TEXT_COLUMNS` in `src/lib/db/mysql-adapter.ts`.
- **Apply to Supabase PostgreSQL:**
  - **Recommended:** Run each new `.sql` file in numeric order in **Supabase Dashboard → SQL Editor**.
  - **CLI alternative (if `psql` + direct Postgres URI are available):**
    ```bash
    psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/026_security_alerts.sql
    ```
- **Apply to local MySQL / MariaDB (XAMPP):**
  ```bash
  mysql -h 127.0.0.1 -u root iloilo_public_library_db < scripts/mariadb_026_security_alerts.sql
  ```

---

## 3. Environment Variables

### Loading Order & Files
- **Template (tracked):** `.env.example`
- **Local secrets (gitignored):** `.env` (base) and `.env.local` (overrides `.env` in Next.js)
- **Production/CI:** Vercel Project Settings and GitHub Actions secrets (`.github/workflows/security.yml`)
- **Loaded/validated in:** `src/config/env.ts`, `src/lib/db/supabase.ts`, `src/lib/db/mysql.ts`, `src/lib/supabase/client.ts`, `src/middleware.ts`, `tests/e2e/fixtures/helpers.ts`, `tests/e2e/securityagent.spec.ts`, `scripts/migrate-local-files-to-dropbox.ts`.

### Database-Related Variables
| Variable | Format / Default | Required When | Loaded In |
|---|---|---|---|
| `DB_DRIVER` | `supabase` (default) or `mysql` | Optional (defaults to `supabase`) | `src/lib/db/supabase.ts`, `src/middleware.ts`, `src/config/env.ts` |
| `SUPABASE_URL` | `https://<project-ref>.supabase.co` | `DB_DRIVER=supabase` | `src/lib/db/supabase.ts`, `src/middleware.ts`, `src/config/env.ts` |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<project-ref>.supabase.co` | `DB_DRIVER=supabase` (fallback for `SUPABASE_URL`) | `src/lib/db/supabase.ts`, `src/lib/supabase/client.ts`, `src/middleware.ts` |
| `SUPABASE_SECRET_KEY` | `sb_secret_...` (or service role JWT) | `DB_DRIVER=supabase` (`useSecret=true`) | `src/lib/db/supabase.ts`, `src/middleware.ts`, `src/config/env.ts` |
| `SUPABASE_SERVICE_ROLE_KEY` | Legacy JWT fallback for `SUPABASE_SECRET_KEY` | Optional fallback | `src/lib/db/supabase.ts`, `src/middleware.ts`, `src/config/env.ts` |
| `SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_...` | `DB_DRIVER=supabase` (`useSecret=false`) | `src/lib/db/supabase.ts`, `src/config/env.ts` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_...` (or `NEXT_PUBLIC_SUPABASE_ANON_KEY`) | Public catalog / health / E2E RLS tests | `src/lib/db/supabase.ts`, `src/lib/supabase/client.ts`, `tests/e2e/securityagent.spec.ts` |
| `DB_HOST` | Hostname/IP (e.g. `127.0.0.1`) | `DB_DRIVER=mysql` | `src/lib/db/mysql.ts`, `src/lib/db/supabase.ts` |
| `DB_PORT` | Integer `1–65535` (default `3306`) | `DB_DRIVER=mysql` (optional) | `src/lib/db/mysql.ts` |
| `DB_USER` | DB username (e.g. `root`) | `DB_DRIVER=mysql` | `src/lib/db/mysql.ts`, `src/lib/db/supabase.ts` |
| `DB_PASSWORD` | String (may be empty `""`, must be defined) | `DB_DRIVER=mysql` | `src/lib/db/mysql.ts`, `src/lib/db/supabase.ts` |
| `DB_NAME` | Database name (e.g. `iloilo_public_library_db`) | `DB_DRIVER=mysql` | `src/lib/db/mysql.ts`, `src/lib/db/supabase.ts` |
| `DB_SSL` | `"true"` enables TLS (`ssl: {}`) | `DB_DRIVER=mysql` (optional) | `src/lib/db/mysql.ts` |

> **Preserve encryption keys during any DB switch:** `SECRET_KEY`, `ENCRYPTION_KEY`, `PII_ENCRYPTION_KEY`, and `EMAIL_ENCRYPTION_KEY` encrypt/decrypt Fernet ciphertext (`gAAAAAB...`) stored inside DB columns (`src/lib/crypto/fernet.ts`). Never rotate them during a migration unless you explicitly re-encrypt all affected rows.

---

## 4. Data Access Inventory & DB-Specific Features

### A. Files That Query the Database Directly (Real Paths)

#### Core DB & Edge Middleware (5 files)
- `src/lib/db/supabase.ts` — Server client factory & driver switch
- `src/lib/db/mysql.ts` — `mysql2/promise` pool & raw `query()`/`ping()`
- `src/lib/db/mysql-adapter.ts` — Parameterized SQL builder + 5 transactional RPC implementations
- `src/lib/supabase/server.ts` — Re-export of `src/lib/db/supabase.ts`
- `src/middleware.ts` — Raw `fetch("${supabaseUrl}/rest/v1/system_settings?...")` in Edge Runtime
- *(Unused)* `src/lib/supabase/client.ts` — Browser client factory

#### Repositories (17 query files + 1 barrel)
- `src/repositories/account-requests.ts` — `account_requests`, `users`, `announcements`, `notification_reads`, `user_appearance`, `user_favorites`, `user_preferences`, `user_search_history`
- `src/repositories/admin-profile.ts` — `users`, `login_sessions`
- `src/repositories/announcements.ts` — `announcements`, `users`
- `src/repositories/auth.repository.ts` — `users`, `login_sessions`, `account_requests`
- `src/repositories/books.ts` — `books`, `book_inventory`, `book_copies`, `library_card_books` + **RPC `create_book_with_copies`**
- `src/repositories/borrow-requests.ts` — `borrow_requests`, `books`, `book_copies`, `book_inventory`, `library_cards`, `users`, `announcements` + **RPC `approve_borrow_request_atomic`**
- `src/repositories/dashboard.repository.ts` — `users`, `books`, `book_inventory`, `library_cards`, `library_card_books`, `book_returns`, `account_requests`, `staff_appearance`, `user_preferences`
- `src/repositories/events.ts` — `events`, `event_categories`, `event_exceptions`, `event_reminders`
- `src/repositories/holidays.ts` — `library_holidays`
- `src/repositories/inventory.ts` — `books`, `book_inventory`, `book_copies`
- `src/repositories/library-cards.ts` — `library_cards`, `library_card_books`, `books`, `book_copies`, `book_inventory`, `book_returns`, `book_return_items`, `fine_payments`, `users` + **RPCs `borrow_book_copy_atomic`, `borrow_card_books_atomic`, `process_book_return_atomic`**
- `src/repositories/member.ts` — `users`, `login_sessions`, `books`, `book_copies`, `library_cards`, `library_card_books`, `book_returns`, `book_return_items`, `account_requests`, `announcements`, `notification_reads`, `user_favorites`, `user_search_history`
- `src/repositories/returns.ts` — `book_returns`, `book_return_items`, `library_cards`, `users`
- `src/repositories/security-alerts.ts` — `security_alerts`, `blocked_ips`
- `src/repositories/shared.ts` — `users`
- `src/repositories/system-settings.ts` — `system_settings`, `backup_logs`, `login_sessions`, `users`
- `src/repositories/users.ts` — `users`, `library_cards`, `notification_reads`, `user_appearance`, `user_favorites`, `user_preferences`, `user_search_history`
- `src/repositories/index.ts` — Barrel re-exports

#### Services Querying Directly (2 files)
- `src/services/auth.service.ts` — `users`, `login_sessions`
- `src/services/event-reminders.service.ts` — `events`, `event_exceptions`, `event_reminders`, `event_reminder_log`, `announcements`, `users`

#### Cross-Cutting Library Modules (9 query files + error mapper)
- `src/lib/audit/error-logger.ts` — `error_logs`, `backup_logs`, `users` *(also called by `src/lib/audit/audit-logger.ts`)*
- `src/lib/auth/qr.ts` — `qr_login_tokens`, `login_sessions`, `users`
- `src/lib/auth/rate-limit.ts` — `auth_rate_limits` (uses `.upsert(..., { onConflict: "key" })`)
- `src/lib/auth/rbac.ts` — `users`, `login_sessions`
- `src/lib/auth/system-mode.ts` — `system_settings`
- `src/lib/jobs/backup.ts` — `backup_logs` + **dynamic `.from(table)`** iterating `BACKUP_TABLES` (23 tables)
- `src/lib/security/blocked-ip-cache.ts` — `blocked_ips`
- `src/lib/security/monitor.ts` — `security_alerts`
- `src/lib/security/notifications.ts` — `security_alerts`
- `src/lib/errors.ts` — `mapDatabaseError()` maps PostgreSQL/PostgREST error codes (`23505`, `23503`, `23514`, `23502`, `PGRST116`)

#### API Routes With Direct `.from()` Queries (4 files)
- `src/app/api/admin/valid-id/[userId]/route.ts` — `users`
- `src/app/api/backup/route.ts` — `backup_logs`, `system_settings`
- `src/app/api/health/supabase/route.ts` — `books` (`count: "exact", head: true`)
- `src/app/api/public/books/route.ts` — `books` with PostgREST embedded `book_inventory (...)` join

#### API Routes Instantiating `createSupabaseServerClient()` and Passing It Downstream (39 files)
- `src/app/api/admin/data/route.ts`
- `src/app/api/admin/security-alerts/route.ts`
- `src/app/api/admin/security-alerts/stats/route.ts`
- `src/app/api/admin/security-alerts/blocked-ips/route.ts`
- `src/app/api/admin/security-alerts/[id]/route.ts`
- `src/app/api/admin/security-alerts/[id]/block-ip/route.ts`
- `src/app/api/admin/users/route.ts`
- `src/app/api/auth/login/route.ts`
- `src/app/api/auth/qr/route.ts`
- `src/app/api/auth/resend-otp/route.ts`
- `src/app/api/auth/reset-password/route.ts`
- `src/app/api/auth/reset-pin/route.ts`
- `src/app/api/auth/session/route.ts`
- `src/app/api/auth/signup/route.ts`
- `src/app/api/auth/step-up/route.ts`
- `src/app/api/auth/verify-otp/route.ts`
- `src/app/api/auth/verify-pin/route.ts`
- `src/app/api/check_email/route.ts`
- `src/app/api/cron/event-reminders/route.ts`
- `src/app/api/cron/security-alerts-retention/route.ts`
- `src/app/api/dashboard/stats/route.ts`
- `src/app/api/error-logs/route.ts`
- `src/app/api/staff/appearance/route.ts`
- `src/app/api/staff/borrow-requests/route.ts`
- `src/app/api/staff/borrow-requests/[id]/approve/route.ts`
- `src/app/api/staff/borrow-requests/[id]/reject/route.ts`
- `src/app/api/storage/upload/route.ts`
- `src/app/api/user/assistant/route.ts`
- `src/app/api/user/borrow-requests/route.ts`
- `src/app/api/user/borrow-requests/[id]/route.ts`
- `src/app/api/user/borrowed-books/route.ts`
- `src/app/api/user/favorites/route.ts`
- `src/app/api/user/notifications/route.ts`
- `src/app/api/user/renew/route.ts`
- `src/app/api/user/return-history/route.ts`
- `src/app/api/user/search-history/route.ts`
- `src/app/api/user/settings/route.ts`
- `src/app/api/user/valid-id/route.ts`
- `src/app/logout/route.ts`

#### Scripts & Tests Coupled to Supabase / MySQL
- `scripts/migrate-local-files-to-dropbox.ts` (uses `createSupabaseServerClient(true)`)
- `tests/e2e/fixtures/helpers.ts`, `tests/e2e/securityagent.spec.ts`, `tests/e2e/systemsdesignagent.spec.ts` (use `@supabase/supabase-js` directly, including RLS anon checks)
- `tests/unit/mysql-client.test.mjs` (tests `mysql.ts` + `DB_DRIVER=mysql`)
- `tests/regression/*.test.ts` (mock `@/lib/supabase/server` with chainable PostgREST fakes)

---

### B. DB-Specific Syntax, Types & Features in Use (Do Not Overlook)

1. **5 Atomic PL/pgSQL RPCs** (transactional with `FOR UPDATE` row locks, `JSONB` args/returns, and `P0001`/`23505`/`23514` errors):
   - `create_book_with_copies` (called in `src/repositories/books.ts:471`; latest SQL in `025`)
   - `borrow_book_copy_atomic` (called in `src/repositories/library-cards.ts:677`; latest SQL in `014`)
   - `borrow_card_books_atomic` (called in `src/repositories/library-cards.ts:768`; latest SQL in `025`)
   - `process_book_return_atomic` (called in `src/repositories/library-cards.ts:1686`; latest SQL in `021`)
   - `approve_borrow_request_atomic` (called in `src/repositories/borrow-requests.ts:1151`; latest SQL in `024`)
   - Internal DB helpers: `sync_book_inventory_from_copies` (`024`), `set_updated_at` (`001`), `current_app_user_id` (`024`).
   - All 5 RPCs are already ported to TypeScript transactions in `src/lib/db/mysql-adapter.ts` (`runRpc`). Any new DB driver MUST preserve their exact transaction/locking semantics and return payloads.
2. **PostgREST Embedded Relation Join (Known Gotcha):**
   - `src/app/api/public/books/route.ts:71-79` executes `.from("books").select("..., book_inventory ( volumes, available_copies, shelf_location, status )")`.
   - `src/lib/db/mysql-adapter.ts`'s `parseSelectColumns()` does **not** currently support embedded relation syntax; switching to MySQL (or a new adapter) requires either adding embedded-join support or rewriting that route into two separate queries (`books` + `book_inventory`).
3. **PostgREST Query Operators Used Across `src/`:**
   - `.select(..., { count: "exact", head: true })`, `.single()`, `.maybeSingle()`, `.upsert(..., { onConflict })`, `.or(...)` (including nested `and(...)`), `.ilike()`, `.in()`, `.is()`, `.not()`, `.neq()`, `.gt()`/`.gte()`/`.lt()`/`.lte()`, `.filter()`, `.range()`, `.order()`, `.limit()`.
4. **PostgreSQL Column Types, Constraints & Indexes in Migrations:**
   - **Auto-increment PKs:** `INTEGER GENERATED BY DEFAULT AS IDENTITY` (`001`–`025`), `BIGINT GENERATED BY DEFAULT AS IDENTITY` (`borrow_requests`), `BIGSERIAL` (`security_alerts`).
   - **Dates/Timestamps:** `TIMESTAMPTZ` (UTC stored; `Asia/Manila` day boundaries computed in app via `src/lib/errors.ts`), `DATE`, `TIME`.
   - **Array Column:** `events.recurrence_weekdays SMALLINT[]` (`006_events_recurrence_and_exceptions.sql:7`) — serialized as JSON text in non-array DBs (see `JSON_TEXT_COLUMNS` in `mysql-adapter.ts`).
   - **Booleans:** Native `BOOLEAN` in Postgres; stored as `TINYINT(1)` in MySQL/SQLite (must normalize back to JS `boolean` on reads).
   - **Indexes & Extensions:** `pg_trgm` GIN indexes (`004`), partial indexes `WHERE ...` (13 migration files), expression indexes `LOWER(...)` / `COALESCE(...)` (6 migration files).
   - **Triggers:** 10 `BEFORE UPDATE` triggers updating `updated_at` automatically—non-trigger DBs must set `updated_at` in application/adapter writes.
   - **RLS:** Enabled on all 32 tables in Supabase; non-RLS DBs rely 100% on app-layer RBAC (`requireSession`, `requireRole`, `verifyRepositoryActor`).
5. **PostgreSQL / PostgREST Error Codes Expected by App Code:**
   - `src/lib/errors.ts` (`mapDatabaseError`), `src/repositories/books.ts`, `src/repositories/library-cards.ts`, and `src/services/auth.service.ts` branch on `23505` (unique), `23503` (FK), `23514` (check), `23502` (not-null), `42703` (missing column), `42P01` (missing table), `P0001` (custom RPC business error), and `PGRST116` (single-row mismatch).
6. **Edge Middleware Coupling:**
   - `src/middleware.ts` runs in Next.js Edge Runtime and cannot import Node TCP drivers (`mysql2`, `pg`, `better-sqlite3`). It currently calls PostgREST HTTP for Supabase and **skips** Edge maintenance/lockdown checks when `DB_DRIVER=mysql`. Moving away from Supabase requires an Edge-compatible HTTP check (or migrating middleware to Node runtime / internal check) so fail-closed `503` behavior is preserved.
7. **Hardcoded `source: "supabase"` Response Field:**
   - `src/app/api/public/books/route.ts:158` returns `source: "supabase"`, which `test/k6/load.js:70` asserts. Do not rename this field without asking the user and updating tests.

---

## 5. Switching Procedure

### Path A: Fast Toggle Between Already-Wired Drivers (`supabase` ↔ `mysql`)
1. **Confirm schema parity** on the target DB (all 32 tables including `security_alerts` and `blocked_ips` from `026_security_alerts.sql` / `scripts/mariadb_026_security_alerts.sql`).
2. **Update `.env.local`** (local) and/or hosting env vars:
   - For Supabase: set `DB_DRIVER=supabase` and ensure `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` are set.
   - For MySQL/MariaDB: set `DB_DRIVER=mysql` and `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` (plus `DB_SSL=true` for remote TLS).
3. **Verify MySQL-specific caveats** if switching *to* `mysql`:
   - Check `src/app/api/public/books/route.ts` embedded `book_inventory (...)` join (must be handled by adapter or split into two queries).
   - Note that `src/middleware.ts:294` skips Edge `system_settings` maintenance/lockdown checks when `DB_DRIVER=mysql`.
4. **Restart the Next.js server** (`npm run dev` or redeploy) so env vars reload.
5. **Run Section 6 Verification** and **update `timeline.md`**.

### Path B: Full Migration to a New Database Engine or ORM (e.g. SQLite, Standalone Postgres + Drizzle/Prisma, MSSQL)
Follow this exact order:

1. **Ask the user & back up existing data first:**
   - Confirm target engine, ORM/adapter strategy (keep `SupabaseClient`-compatible adapter vs refactor repositories directly to Drizzle/Prisma), and hosting runtime constraints (Vercel serverless/Edge vs self-hosted Node).
   - Export a full backup via `POST /api/backup` (or `pg_dump`) before touching schemas or data.
2. **Install dependencies:**
   - Add the new driver/ORM to `package.json` (e.g., `pg`, `drizzle-orm`, `drizzle-kit`, `prisma`, `better-sqlite3`).
   - Do **not** remove `@supabase/supabase-js` or `mysql2` until every test passes and the user approves removal.
3. **Add & validate environment variables:**
   - Update `.env.example`, `.env.local`, and `src/config/env.ts` (`serverEnvSchema`, extend `DB_DRIVER` enum if keeping multi-driver support).
4. **Create the connection & adapter/ORM layer in `src/lib/db/`:**
   - Add `src/lib/db/<new-driver>.ts` with lazy singleton pooling, parameterized queries only, and graceful close helper for tests.
   - **If keeping adapter pattern:** implement a `SupabaseClient`-compatible adapter (like `src/lib/db/mysql-adapter.ts`) and wire it into `src/lib/db/supabase.ts` (`getActiveDbDriver`, `createSupabaseServerClient`, `getSupabaseSecretKey`, `isSupabaseConfigured`).
   - **If migrating to an ORM (Drizzle/Prisma):** define the schema for all 32 tables, replace `createSupabaseServerClient()` call sites across the 39 routes + 17 repositories + 2 services + 9 lib modules listed in Section 4A, and ensure **all** error codes normalize cleanly in `src/lib/errors.ts` (`mapDatabaseError()`).
5. **Translate the 32-table schema & migrations:**
   - Replay all changes across `supabase/migrations/001`–`026` (do **not** edit `001`–`026`).
   - Map PostgreSQL features carefully:
     - `GENERATED BY DEFAULT AS IDENTITY` / `BIGSERIAL` → target autoincrement PK
     - `TIMESTAMPTZ` → UTC ISO timestamps (preserve `Z`/UTC semantics so `Asia/Manila` conversions in `src/lib/errors.ts` remain exact)
     - `BOOLEAN` → native bool or `TINYINT(1)`/`INTEGER` with JS boolean normalization
     - `events.recurrence_weekdays SMALLINT[]` → native array or JSON text with parse/stringify
     - `CHECK` constraints, `UNIQUE` constraints, and foreign keys (46 FKs across the schema)
     - Replace `pg_trgm` GIN, partial, and expression indexes with target equivalents or app-layer checks
     - Replace the 10 `set_updated_at` triggers with target triggers or write-time `updated_at` updates
6. **Port the 5 atomic RPCs + inventory sync inside explicit transactions:**
   - Port `create_book_with_copies`, `borrow_book_copy_atomic`, `borrow_card_books_atomic`, `process_book_return_atomic`, `approve_borrow_request_atomic`, and `sync_book_inventory_from_copies` using database transactions and row locking (or `BEGIN IMMEDIATE` in SQLite).
   - Never split `books` + `book_inventory` + `book_copies` or borrow/return mutations outside a transaction.
7. **Update special non-repository call sites:**
   - `src/middleware.ts` — Replace the raw `/rest/v1/system_settings` fetch with an Edge-compatible check (or Node-runtime strategy) while keeping fail-closed `503` behavior intact.
   - `src/app/api/public/books/route.ts` — Replace embedded `book_inventory (...)` join if target does not support PostgREST embeds.
   - `src/app/api/health/supabase/route.ts` — Ensure health check queries the active DB cleanly.
   - `src/lib/jobs/backup.ts` — Confirm all `BACKUP_TABLES` (and consider whether `security_alerts`/`blocked_ips`/`borrow_requests`/`fine_payments`/`library_holidays` belong in backups).
   - `src/lib/auth/rate-limit.ts` — Preserve upsert-on-`key` semantics for `auth_rate_limits`.
   - `src/lib/errors.ts` — Map target DB error codes into `ConflictError` / `ValidationError` / `NotFoundError`.
8. **Migrate existing data safely:**
   - Keep `ENCRYPTION_KEY` / `PII_ENCRYPTION_KEY` / `EMAIL_ENCRYPTION_KEY` / `SECRET_KEY` unchanged so Fernet-encrypted columns remain decryptable.
   - Load tables in foreign-key parent-before-child order (`users`, `books`, `event_categories`, `system_settings`, `library_holidays` first; dependent tables next), preserving original primary key IDs.
   - Reset autoincrement sequences to `MAX(id) + 1` on every identity table after import.
   - Verify per-table row counts match source vs destination.
9. **Update tests & documentation:**
   - Update DB-coupled tests (`tests/e2e/fixtures/helpers.ts`, `tests/e2e/securityagent.spec.ts`, `tests/unit/mysql-client.test.mjs`, `tests/regression/*.test.ts`).
   - Update **this file (`src/lib/db/SWITCHING_DATABASE.md`)** and log the activity in `timeline.md`.

---

## 6. Verification

Run every applicable check in order; all must pass before declaring a switch complete:

```powershell
# 1. TypeScript typecheck
npx tsc --noEmit

# 2. ESLint
npm run lint

# 3. Vitest regression & security suites (tests/regression/**/*.test.ts)
npm test

# 4. Node unit tests (includes auth, circulation, security detection; add mysql-client.test.mjs for MySQL)
node --import ./tests/unit/ts-loader.mjs --test tests/unit/security-detection.test.mjs
# Full MySQL driver check (only when local MySQL/MariaDB is running):
node --import ./tests/unit/ts-loader.mjs --test tests/unit/mysql-client.test.mjs

# 5. Production Next.js build
npm run build

# 6. Route matrix check (start server first with npm run dev or npm run start)
npm run verify:routes

# 7. Playwright E2E smoke & security suites (against staging/dev environment)
npx playwright test tests/e2e/smoke.spec.ts tests/e2e/securityagent.spec.ts
```

### Live Smoke Confirmation (Against Running Server)
- `GET /api/health/supabase` → returns `{ ok: true, connected: true, schemaReady: true, booksCount: <n> }`
- `GET /api/public/books` → returns `200` with populated `books[]` including `total_copies` and `available_copies`
- Sign in as an admin → verify `GET /api/dashboard/stats`, `/admin/security-alerts`, creating a book (tests `create_book_with_copies`), and a borrow/return cycle (tests atomic circulation RPCs).

---

## 7. Rules for the AI

### MUST NOT Change
- **Never touch frontend files** (`src/components/**`, `src/app/**/page.tsx`, `layout.tsx`, CSS, `public/**`) during a database switch. If a UI change is needed, stop and list it for the user (`rules/backend.md`).
- **Never edit applied migrations** `supabase/migrations/001`–`026`. Always create a new numbered migration file.
- **Never weaken security or domain invariants** (`AGENT_CONSTRAINTS.md`):
  - Keep `requireSession`, `requireRole`, `verifyRepositoryActor` RBAC guards on every protected route (app-layer auth is mandatory, especially on DBs without RLS).
  - Keep fail-closed `503` handling in `src/middleware.ts`.
  - Keep strict CSP in `next.config.ts`, integer-centavo peso fine math, ₱500 fine cap, and RA 10173 consent checks.
  - Never bypass the 5 atomic circulation/inventory transactions (`create_book_with_copies`, `borrow_book_copy_atomic`, `borrow_card_books_atomic`, `process_book_return_atomic`, `approve_borrow_request_atomic`).
- **Never hardcode secrets**, commit `.env`/`.env.local`, or change Fernet encryption keys during a DB switch.

### MUST ASK the User Before Doing
1. **Target engine & architecture choice:** Ask whether to toggle `DB_DRIVER`, add a `SupabaseClient`-compatible adapter, or refactor repositories to an ORM (Prisma/Drizzle), and confirm the target hosting runtime (Vercel Edge/Serverless vs self-hosted).
2. **Destructive or live-data actions:** Ask before dropping tables, truncating data, running migrations against production, or overwriting existing DB records.
3. **Removing old drivers/files:** Ask before uninstalling `@supabase/supabase-js` / `mysql2` or deleting `src/lib/db/mysql*.ts` or `src/lib/db/supabase.ts`.
4. **Breaking API or rule changes:** Ask before changing any API request/response shape (including `source: "supabase"` in `/api/public/books`) or updating `rules/backend.md` rule #8 if permanently moving off Supabase.

### Mandatory Post-Switch Reminder
**After ANY database switch, driver addition, ORM migration, or new DB-querying module/RPC:**
1. **Update `src/lib/db/SWITCHING_DATABASE.md`** so Sections 1–6 reflect the new active database, versions, env vars, file list, and verification commands.
2. **Log the completed work in `timeline.md`** following `rules/timeline.md`.
