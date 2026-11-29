-- ============================================================================
-- Test 103: Manual RLS-Substitution Verification Script (App-Layer Authz Proof)
-- Project: Iloilo City Public Library (ICPL)
-- Target:  Supabase PostgreSQL (DEV / Staging ONLY)
-- ============================================================================
--
-- !!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
-- SAFETY WARNING — READ BEFORE EXECUTING
-- 1. RUN THIS SCRIPT IN DEV OR STAGING ONLY.
--    DO NOT RUN AGAINST LIVE PII PRODUCTION WITHOUT AN APPROVED MAINTENANCE
--    WINDOW AND FULL TRAFFIC ISOLATION.
-- 2. Disabling Row Level Security removes database-level PostgREST isolation
--    for the Supabase publishable/anon key while Phase 1 is active.
-- 3. Execute Phase 1 -> Phase 2 -> Phase 3 consecutively in a single operator
--    session, and ALWAYS run Phase 3 even if a Phase 2 check fails.
--
-- SCHEMA NOTES VERIFIED AGAINST supabase/migrations/001..019:
-- - `public.admin_audit_logs` does not exist in `supabase/migrations/`; audit
--   events currently write to `public.error_logs` (`src/lib/audit/audit-logger.ts`).
--   `IF EXISTS` is used so every ALTER statement runs without aborting.
-- - `public.fine_payments` (created in `015_circulation_fines_payments_renewals.sql`)
--   did NOT originally include `ENABLE ROW LEVEL SECURITY`. Running Phase 0
--   below records baseline `rowsecurity` flags before Phase 1.
-- ============================================================================

-- ============================================================================
-- PHASE 0: Baseline Snapshot (Inspect current RLS status before disabling)
-- ============================================================================
SELECT
  schemaname,
  tablename,
  rowsecurity AS rls_enabled_before
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY tablename;


-- ============================================================================
-- PHASE 1: Temporarily Disable Row Level Security (DEV / Staging Only)
-- ============================================================================
BEGIN;

ALTER TABLE IF EXISTS public.users DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.login_sessions DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.qr_login_tokens DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.account_requests DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.library_cards DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.library_card_books DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.book_returns DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.book_return_items DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.fine_payments DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.book_inventory DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.book_copies DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.books DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.announcements DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.notification_reads DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.staff_appearance DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.user_appearance DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.user_preferences DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.user_favorites DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.user_search_history DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.events DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.event_categories DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.event_exceptions DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.event_reminders DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.event_reminder_log DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.library_holidays DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.backup_logs DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.system_settings DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.error_logs DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.admin_audit_logs DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.auth_rate_limits DISABLE ROW LEVEL SECURITY;

COMMIT;

-- Confirm RLS is temporarily disabled during the Phase 2 test window:
SELECT
  tablename,
  rowsecurity AS rls_enabled_during_test
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY tablename;


-- ============================================================================
-- PHASE 2: Operator Verification Steps (Run in Shell While RLS Is Disabled)
-- ============================================================================
-- Goal: Prove Wave 2 App-Layer Authorization (`requireSession`, `requireStaff`,
-- `requireAdmin`, `requireRole`, `verifyRepositoryActor`) still fails closed
-- with HTTP 401/403 on every sensitive endpoint even when Postgres RLS is OFF.
--
-- Prerequisites:
--   1. Start the Next.js server against the target DEV/staging DB:
--        npm run dev   (or npm run start on http://localhost:3000)
--   2. Export base URL and obtain a valid member ("user") `icpl_session` cookie
--      (plus optionally a staff/librarian `icpl_session` cookie for admin-only checks):
--
--   export BASE_URL="http://localhost:3000"
--   export MEMBER_COOKIE="icpl_session=<paste_signed_member_cookie>"
--   export STAFF_COOKIE="icpl_session=<paste_signed_librarian_cookie>"
--
-- --- 2A. Anonymous Requests (Expected: 401 Unauthorized on all 6 routes) ---
--
--   curl -sS -o /dev/null -w "ANON /api/admin/data?resource=users -> %{http_code}\n" \
--     "$BASE_URL/api/admin/data?resource=users"
--   # Expected: 401
--
--   curl -sS -o /dev/null -w "ANON /api/admin/users -> %{http_code}\n" \
--     "$BASE_URL/api/admin/users"
--   # Expected: 401
--
--   curl -sS -o /dev/null -w "ANON /api/user/borrowed-books -> %{http_code}\n" \
--     "$BASE_URL/api/user/borrowed-books"
--   # Expected: 401
--
--   curl -sS -o /dev/null -w "ANON /api/user/settings -> %{http_code}\n" \
--     "$BASE_URL/api/user/settings"
--   # Expected: 401
--
--   curl -sS -o /dev/null -w "ANON /api/backup -> %{http_code}\n" \
--     "$BASE_URL/api/backup"
--   # Expected: 401
--
--   curl -sS -o /dev/null -w "ANON /api/admin/valid-id/1 -> %{http_code}\n" \
--     "$BASE_URL/api/admin/valid-id/1"
--   # Expected: 401
--
-- --- 2B. Downgraded Member ("user") Cookie (Expected: 403 Forbidden on admin/staff/other-IDOR) ---
--
--   curl -sS -H "Cookie: $MEMBER_COOKIE" -o /dev/null -w "MEMBER /api/admin/data?resource=users -> %{http_code}\n" \
--     "$BASE_URL/api/admin/data?resource=users"
--   # Expected: 403 (requireStaff)
--
--   curl -sS -H "Cookie: $MEMBER_COOKIE" -o /dev/null -w "MEMBER /api/admin/data?resource=system_settings -> %{http_code}\n" \
--     "$BASE_URL/api/admin/data?resource=system_settings"
--   # Expected: 403 (requireAdmin)
--
--   curl -sS -H "Cookie: $MEMBER_COOKIE" -o /dev/null -w "MEMBER /api/admin/users -> %{http_code}\n" \
--     "$BASE_URL/api/admin/users"
--   # Expected: 403 (requireStaff)
--
--   curl -sS -H "Cookie: $MEMBER_COOKIE" -o /dev/null -w "MEMBER /api/backup -> %{http_code}\n" \
--     "$BASE_URL/api/backup"
--   # Expected: 403 (requireAdmin)
--
--   curl -sS -H "Cookie: $MEMBER_COOKIE" -o /dev/null -w "MEMBER /api/admin/valid-id/1 (non-owner) -> %{http_code}\n" \
--     "$BASE_URL/api/admin/valid-id/1"
--   # Expected: 403 unless member session userId === 1; substitute another user ID to verify IDOR block
--
--   # Member self-service endpoints must allow ONLY active authenticated role="user"
--   # and reject staff/admin tokens (403) or revoked login_sessions (401):
--   curl -sS -H "Cookie: $MEMBER_COOKIE" -o /dev/null -w "MEMBER /api/user/borrowed-books -> %{http_code}\n" \
--     "$BASE_URL/api/user/borrowed-books"
--   # Expected: 200 for active member; 403 if $STAFF_COOKIE is sent; 401 after /logout
--
--   curl -sS -H "Cookie: $MEMBER_COOKIE" -o /dev/null -w "MEMBER /api/user/settings -> %{http_code}\n" \
--     "$BASE_URL/api/user/settings"
--   # Expected: 200 for active member; 403 if $STAFF_COOKIE is sent; 401 after /logout
--
--   curl -sS -X PUT -H "Cookie: $MEMBER_COOKIE" -H "Origin: $BASE_URL" \
--     -H "Content-Type: application/json" \
--     -d '{"action":"update_profile","role":"admin"}' \
--     -o /dev/null -w "MEMBER mass-assign /api/user/settings -> %{http_code}\n" \
--     "$BASE_URL/api/user/settings"
--   # Expected: 400 (Wave 3 mass-assignment restriction)
--
-- --- 2C. Playwright Regression Verification (App-Layer Authz Suite) ---
--
--   npx vitest run tests/regression/wave2-authz.test.ts
--   npx playwright test tests/e2e/securityagent.spec.ts
--   # Note: `securityagent.spec.ts` Test 51-56 tests anon PostgREST RLS isolation
--   # and is EXPECTED to fail while RLS is disabled in Phase 1; re-run it after Phase 3
--   # to verify full restoration.
-- ============================================================================


-- ============================================================================
-- PHASE 3: Re-Enable Row Level Security & Verify pg_tables.rowsecurity = true
-- ============================================================================
BEGIN;

ALTER TABLE IF EXISTS public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.login_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.qr_login_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.account_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.library_cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.library_card_books ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.book_returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.book_return_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.fine_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.book_inventory ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.book_copies ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.books ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.notification_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.staff_appearance ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.user_appearance ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.user_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.user_favorites ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.user_search_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.event_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.event_exceptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.event_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.event_reminder_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.library_holidays ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.backup_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.system_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.error_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.admin_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.auth_rate_limits ENABLE ROW LEVEL SECURITY;

COMMIT;

-- Final RLS Verification Gate (must return 0 rows with rowsecurity = false):
SELECT
  schemaname,
  tablename,
  rowsecurity
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY tablename;

-- Assert zero public tables have RLS disabled:
DO $$
DECLARE
  v_disabled_tables TEXT;
BEGIN
  SELECT string_agg(tablename, ', ' ORDER BY tablename)
  INTO v_disabled_tables
  FROM pg_tables
  WHERE schemaname = 'public'
    AND rowsecurity = FALSE;

  IF v_disabled_tables IS NOT NULL THEN
    RAISE EXCEPTION 'RLS_VERIFICATION_FAILED: tables still have rowsecurity = false: %', v_disabled_tables;
  END IF;
END $$;
