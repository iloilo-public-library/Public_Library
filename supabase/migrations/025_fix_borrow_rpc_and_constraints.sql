-- ============================================================================
-- Iloilo City Public Library — Migration 025: Fix Borrow RPC, Error Logs & Catalog Code Uniqueness
-- Fully idempotent; safe to run multiple times in Supabase SQL Editor.
-- ============================================================================
-- Fixes live DEV DB issues found in Playwright E2E:
--   1. public.borrow_card_books_atomic:
--      - Qualifies every `book_id` column reference with a table alias so it
--        never collides with the RETURNS TABLE OUT parameter `book_id`.
--      - Deterministically syncs public.book_inventory via
--        public.sync_book_inventory_from_copies(v_book_id) after marking
--        physical copies as 'Borrowed'.
--   2. public.error_logs:
--      - Idempotently ensures table, indexes, and RLS policy exist (matching
--        003_error_logs.sql) to resolve PGRST205 on environments where 003 was
--        not applied.
--   3. public.books (catalog_code) & public.create_book_with_copies:
--      - Normalizes blank catalog_code values to NULL and idempotently ensures
--        a partial unique index on public.books (catalog_code) WHERE
--        catalog_code IS NOT NULL AND btrim(catalog_code) <> ''.
--      - Re-applies public.create_book_with_copies (021 parity + SET search_path)
--        so p_catalog_code is normalized, persisted into public.books.catalog_code,
--        and guaranteed to raise SQLSTATE 23505 on duplicate non-empty catalog_code
--        with full transaction rollback.
-- ============================================================================

-- ============================================================================
-- 1. FIX RPC: public.borrow_card_books_atomic
-- ============================================================================
CREATE OR REPLACE FUNCTION public.borrow_card_books_atomic(
    p_card_id    BIGINT,
    p_user_id    BIGINT DEFAULT NULL,
    p_max_active INTEGER DEFAULT 2,
    p_items      JSONB DEFAULT '[]'::JSONB
)
RETURNS TABLE (card_book_id BIGINT, claimed_copy_id BIGINT, book_id BIGINT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_active_count      INTEGER := 0;
    v_requested_qty     INTEGER := 0;
    v_item              JSONB;
    v_book_id           BIGINT;
    v_copy_id           BIGINT;
    v_qty               INTEGER;
    v_title             TEXT;
    v_author            TEXT;
    v_isbn              TEXT;
    v_is_reference_only BOOLEAN := FALSE;
    v_has_copies        BOOLEAN;
    v_claimed_id        BIGINT;
    v_lcb_id            BIGINT;
    v_inv_id            BIGINT;
    v_i                 INTEGER;
BEGIN
    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
        RAISE EXCEPTION 'INVALID_BORROW_ITEMS' USING ERRCODE = 'P0001';
    END IF;

    SELECT COALESCE(SUM(GREATEST(1, COALESCE((elem->>'qty')::INTEGER, 1))), 0)
      INTO v_requested_qty
      FROM jsonb_array_elements(p_items) AS elem;

    IF p_user_id IS NOT NULL THEN
        -- Serialize concurrent borrows for the same member
        PERFORM 1 FROM public.users u WHERE u.id = p_user_id FOR UPDATE;

        IF EXISTS (
            SELECT 1
              FROM public.library_card_books lcb
              JOIN public.library_cards lc ON lc.id = lcb.card_id
             WHERE lc.user_id = p_user_id
               AND lcb.loan_status = 'replacement_pending'
        ) THEN
            RAISE EXCEPTION 'REPLACEMENT_PENDING' USING ERRCODE = 'P0001';
        END IF;

        SELECT COALESCE(SUM(GREATEST(1, COALESCE(lcb.quantity, 1))), 0)
          INTO v_active_count
          FROM public.library_card_books lcb
          JOIN public.library_cards lc ON lc.id = lcb.card_id
         WHERE lc.user_id = p_user_id
           AND lc.id <> p_card_id
           AND lcb.loan_status IN ('borrowed', 'overdue');

        IF (v_active_count + v_requested_qty) > p_max_active THEN
            RAISE EXCEPTION 'BORROW_LIMIT_EXCEEDED' USING ERRCODE = 'P0001';
        END IF;
    ELSE
        IF v_requested_qty > p_max_active THEN
            RAISE EXCEPTION 'BORROW_LIMIT_EXCEEDED' USING ERRCODE = 'P0001';
        END IF;
    END IF;

    FOR v_item IN SELECT value FROM jsonb_array_elements(p_items)
    LOOP
        v_book_id := (v_item->>'book_id')::BIGINT;
        v_copy_id := NULLIF(BTRIM(COALESCE(v_item->>'copy_id', '')), '')::BIGINT;
        v_qty     := GREATEST(1, COALESCE((v_item->>'qty')::INTEGER, 1));
        v_title   := COALESCE(v_item->>'title', '');
        v_author  := COALESCE(v_item->>'author', '');
        v_isbn    := NULLIF(BTRIM(COALESCE(v_item->>'isbn', '')), '');

        SELECT EXISTS (
            SELECT 1
              FROM public.books b
              LEFT JOIN public.book_inventory bi ON bi.book_id = b.id
              LEFT JOIN public.book_copies bc ON bc.id = v_copy_id AND bc.book_id = b.id
             WHERE b.id = v_book_id
               AND (
                   b.is_borrowable = FALSE
                   OR COALESCE(b.category, '') ~* '\m(general\s+)?reference(\s+section)?\M'
                   OR COALESCE(b.class, '') ~* '\m(general\s+)?reference(\s+section)?\M'
                   OR COALESCE(bi.shelf_location, '') ~* '\m(general\s+)?reference(\s+section)?\M'
                   OR COALESCE(bc.shelf_location, '') ~* '\m(general\s+)?reference(\s+section)?\M'
               )
        ) INTO v_is_reference_only;

        IF v_is_reference_only THEN
            RAISE EXCEPTION 'REFERENCE_ONLY' USING ERRCODE = 'P0001';
        END IF;

        IF v_copy_id IS NOT NULL THEN
            UPDATE public.book_copies bc
               SET circulation_status = 'Borrowed',
                   updated_at         = NOW()
             WHERE bc.id                 = v_copy_id
               AND bc.book_id            = v_book_id
               AND bc.circulation_status = 'Available'
               AND bc.condition IN ('Good', 'Fair')
            RETURNING bc.id INTO v_claimed_id;

            IF v_claimed_id IS NULL THEN
                RAISE EXCEPTION 'COPY_NOT_AVAILABLE' USING ERRCODE = 'P0001';
            END IF;

            PERFORM public.sync_book_inventory_from_copies(v_book_id);

            INSERT INTO public.library_card_books (
                card_id, book_id, copy_id, book_title, book_author, book_isbn, quantity, loan_status
            )
            VALUES (
                p_card_id, v_book_id, v_claimed_id, v_title, v_author, v_isbn, 1, 'borrowed'
            )
            RETURNING id INTO v_lcb_id;

            RETURN QUERY SELECT v_lcb_id, v_claimed_id, v_book_id;
        ELSE
            SELECT EXISTS(SELECT 1 FROM public.book_copies bc WHERE bc.book_id = v_book_id)
              INTO v_has_copies;

            IF v_has_copies THEN
                FOR v_i IN 1..v_qty LOOP
                    SELECT bc.id
                      INTO v_claimed_id
                      FROM public.book_copies bc
                     WHERE bc.book_id = v_book_id
                       AND bc.circulation_status = 'Available'
                       AND bc.condition IN ('Good', 'Fair')
                     ORDER BY bc.copy_number ASC, bc.id ASC
                     LIMIT 1
                     FOR UPDATE SKIP LOCKED;

                    IF v_claimed_id IS NULL THEN
                        RAISE EXCEPTION 'COPY_NOT_AVAILABLE' USING ERRCODE = 'P0001';
                    END IF;

                    UPDATE public.book_copies bc
                       SET circulation_status = 'Borrowed',
                           updated_at         = NOW()
                     WHERE bc.id = v_claimed_id;

                    INSERT INTO public.library_card_books (
                        card_id, book_id, copy_id, book_title, book_author, book_isbn, quantity, loan_status
                    )
                    VALUES (
                        p_card_id, v_book_id, v_claimed_id, v_title, v_author, v_isbn, 1, 'borrowed'
                    )
                    RETURNING id INTO v_lcb_id;

                    RETURN QUERY SELECT v_lcb_id, v_claimed_id, v_book_id;
                END LOOP;

                PERFORM public.sync_book_inventory_from_copies(v_book_id);
            ELSE
                UPDATE public.book_inventory bi
                   SET available_copies = bi.available_copies - v_qty,
                       borrowed_copies  = COALESCE(bi.borrowed_copies, 0) + v_qty,
                       status           = CASE
                                            WHEN (bi.available_copies - v_qty) > 0 THEN 'Available'
                                            ELSE 'Out of Stock'
                                          END,
                       updated_at       = NOW()
                 WHERE bi.book_id          = v_book_id
                   AND bi.available_copies >= v_qty
                RETURNING bi.id INTO v_inv_id;

                IF v_inv_id IS NULL THEN
                    RAISE EXCEPTION 'COPY_NOT_AVAILABLE' USING ERRCODE = 'P0001';
                END IF;

                INSERT INTO public.library_card_books (
                    card_id, book_id, copy_id, book_title, book_author, book_isbn, quantity, loan_status
                )
                VALUES (
                    p_card_id, v_book_id, NULL, v_title, v_author, v_isbn, v_qty, 'borrowed'
                )
                RETURNING id INTO v_lcb_id;

                RETURN QUERY SELECT v_lcb_id, NULL::BIGINT, v_book_id;
            END IF;
        END IF;
    END LOOP;
END;
$$;

GRANT EXECUTE ON FUNCTION public.borrow_card_books_atomic(BIGINT, BIGINT, INTEGER, JSONB)
  TO authenticated, service_role;

-- ============================================================================
-- 2. IDEMPOTENTLY ENSURE public.error_logs TABLE, INDEXES & RLS (003 parity)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.error_logs (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  level VARCHAR(20) NOT NULL DEFAULT 'error' CHECK (level IN ('error', 'security', 'warning', 'info')),
  source VARCHAR(40) NOT NULL DEFAULT 'API',
  route VARCHAR(255) NOT NULL DEFAULT '',
  method VARCHAR(12) NOT NULL DEFAULT 'GET',
  status_code INTEGER NOT NULL DEFAULT 500,
  message TEXT NOT NULL,
  details TEXT DEFAULT '',
  user_email VARCHAR(255) DEFAULT '',
  resolved BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_error_logs_level ON public.error_logs (level);
CREATE INDEX IF NOT EXISTS idx_error_logs_created_at ON public.error_logs (created_at DESC);

ALTER TABLE public.error_logs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename = 'error_logs'
       AND policyname = 'Public insert client error logs'
  ) THEN
    CREATE POLICY "Public insert client error logs"
      ON public.error_logs FOR INSERT
      WITH CHECK (source IN ('Client', '404'));
  END IF;
END $$;

-- ============================================================================
-- 3. IDEMPOTENTLY ENSURE PARTIAL UNIQUE INDEX ON public.books (catalog_code)
-- ============================================================================
UPDATE public.books
   SET catalog_code = NULL
 WHERE catalog_code IS NOT NULL
   AND btrim(catalog_code) = '';

DROP INDEX IF EXISTS public.idx_books_catalog_code;

CREATE UNIQUE INDEX IF NOT EXISTS uq_books_catalog_code_nonempty
  ON public.books (catalog_code)
  WHERE catalog_code IS NOT NULL AND btrim(catalog_code) <> '';

-- ============================================================================
-- 4. FIX RPC: public.create_book_with_copies
--    Ensures p_catalog_code is normalized and persisted into public.books.catalog_code,
--    and raises SQLSTATE 23505 (rolling back the entire transaction) on duplicate
--    non-empty catalog_code or accession_number.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.create_book_with_copies(
  p_title TEXT,
  p_author TEXT,
  p_isbn TEXT DEFAULT NULL,
  p_call_number TEXT DEFAULT NULL,
  p_catalog_code TEXT DEFAULT NULL,
  p_class TEXT DEFAULT NULL,
  p_category TEXT DEFAULT NULL,
  p_publisher TEXT DEFAULT NULL,
  p_published_date TEXT DEFAULT NULL,
  p_subtitle TEXT DEFAULT NULL,
  p_description TEXT DEFAULT NULL,
  p_language CHAR(5) DEFAULT 'en',
  p_thumbnail_url TEXT DEFAULT NULL,
  p_api_source TEXT DEFAULT 'Manual',
  p_source_of_fund TEXT DEFAULT NULL,
  p_copy_right TEXT DEFAULT NULL,
  p_cost_price NUMERIC(10,2) DEFAULT NULL,
  p_page_count INTEGER DEFAULT NULL,
  p_date_received DATE DEFAULT NULL,
  p_edition TEXT DEFAULT NULL,
  p_is_borrowable BOOLEAN DEFAULT TRUE,
  p_volumes INTEGER DEFAULT 1,
  p_available_copies INTEGER DEFAULT NULL,
  p_damaged_copies INTEGER DEFAULT 0,
  p_destroyed_copies INTEGER DEFAULT 0,
  p_lost_copies INTEGER DEFAULT 0,
  p_shelf_location TEXT DEFAULT NULL,
  p_accession_prefix TEXT DEFAULT NULL,
  p_copies_json JSONB DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_book_id INTEGER;
  v_catalog_code TEXT := NULLIF(BTRIM(COALESCE(p_catalog_code, '')), '');
  v_volumes INTEGER := GREATEST(1, COALESCE(p_volumes, 1));
  v_available INTEGER;
  v_damaged INTEGER := GREATEST(0, COALESCE(p_damaged_copies, 0));
  v_destroyed INTEGER := GREATEST(0, COALESCE(p_destroyed_copies, 0));
  v_lost INTEGER := GREATEST(0, COALESCE(p_lost_copies, 0));
  v_copies JSONB := p_copies_json;
  v_prefix TEXT;
  v_accession TEXT;
  v_cond TEXT;
  v_circ TEXT;
  v_notes TEXT;
  v_i INTEGER;
  v_available_count INTEGER := 0;
  v_borrowed_count INTEGER := 0;
  v_damaged_count INTEGER := 0;
  v_destroyed_count INTEGER := 0;
  v_lost_count INTEGER := 0;
  v_manila_today DATE := (NOW() AT TIME ZONE 'Asia/Manila')::DATE;
  v_result JSONB;
BEGIN
  -- Explicit duplicate catalog_code guard (backed by uq_books_catalog_code_nonempty)
  IF v_catalog_code IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.books b WHERE b.catalog_code = v_catalog_code
  ) THEN
    RAISE EXCEPTION 'DUPLICATE_CATALOG_CODE_OR_ACCESSION: duplicate catalog_code "%"', v_catalog_code
      USING ERRCODE = '23505';
  END IF;

  -- Insert book row
  INSERT INTO public.books (
    title, author, isbn, call_number, catalog_code, class, category,
    publisher, published_date, subtitle, description, language,
    thumbnail_url, api_source, source_of_fund, copy_right,
    cost_price, page_count, date_received, edition, is_borrowable,
    created_at, updated_at
  ) VALUES (
    p_title, p_author, p_isbn, p_call_number, v_catalog_code, p_class, p_category,
    p_publisher, p_published_date, p_subtitle, p_description, p_language,
    p_thumbnail_url, p_api_source, p_source_of_fund, p_copy_right,
    p_cost_price, p_page_count, p_date_received, p_edition, p_is_borrowable,
    NOW(), NOW()
  ) RETURNING id INTO v_book_id;

  -- Default available copies if not provided
  v_available := COALESCE(p_available_copies, v_volumes - v_damaged - v_destroyed - v_lost);
  v_available := GREATEST(0, v_available);

  -- Insert book_inventory row (will be updated with exact counts after copies)
  INSERT INTO public.book_inventory (
    book_id, volumes, available_copies, borrowed_copies,
    damaged_copies, destroyed_copies, lost_copies,
    condition_status, shelf_location, status, created_at, updated_at
  ) VALUES (
    v_book_id, v_volumes, v_available, 0,
    v_damaged, v_destroyed, v_lost,
    'All Good', p_shelf_location, 'Available', NOW(), NOW()
  );

  v_prefix := COALESCE(
    NULLIF(BTRIM(COALESCE(p_accession_prefix, '')), ''),
    NULLIF(BTRIM(COALESCE(p_call_number, '')), ''),
    'ICPL-' || LPAD(v_book_id::TEXT, 4, '0')
  );
  v_prefix := UPPER(BTRIM(v_prefix));
  v_prefix := REPLACE(v_prefix, ' ', '-');

  -- Insert book_copies
  IF v_copies IS NOT NULL AND jsonb_typeof(v_copies) = 'array' AND jsonb_array_length(v_copies) > 0 THEN
    FOR v_i IN 0 .. jsonb_array_length(v_copies) - 1 LOOP
      v_accession := v_prefix || '-C' || LPAD((v_i + 1)::TEXT, 3, '0');
      v_cond := COALESCE(v_copies->v_i->>'condition', 'Good');
      v_circ := COALESCE(v_copies->v_i->>'circulation_status', 'Available');
      v_notes := COALESCE(v_copies->v_i->>'condition_notes', '');

      INSERT INTO public.book_copies (
        book_id, copy_number, accession_number, condition, circulation_status,
        condition_notes, shelf_location, acquired_at, created_at, updated_at
      ) VALUES (
        v_book_id, v_i + 1, v_accession, v_cond, v_circ,
        v_notes, p_shelf_location, v_manila_today, NOW(), NOW()
      );

      -- Mutually exclusive counts matching recomputeBookInventoryCounts and 018 CHECK constraint
      IF v_circ = 'Borrowed' THEN
        v_borrowed_count := v_borrowed_count + 1;
      ELSIF v_cond IN ('Damaged', 'Under Repair') THEN
        v_damaged_count := v_damaged_count + 1;
      ELSIF v_cond = 'Destroyed' THEN
        v_destroyed_count := v_destroyed_count + 1;
      ELSIF v_cond = 'Lost' THEN
        v_lost_count := v_lost_count + 1;
      ELSIF v_circ = 'Available' THEN
        v_available_count := v_available_count + 1;
      END IF;
    END LOOP;
  ELSE
    FOR v_i IN 1 .. v_volumes LOOP
      v_accession := v_prefix || '-C' || LPAD(v_i::TEXT, 3, '0');

      IF v_i <= v_damaged THEN
        v_cond := 'Damaged';
        v_circ := 'Unusable';
        v_notes := 'Copy #' || v_i || ' flagged as damaged — awaiting repair/replacement';
        v_damaged_count := v_damaged_count + 1;
      ELSIF v_i <= v_damaged + v_destroyed THEN
        v_cond := 'Destroyed';
        v_circ := 'Unusable';
        v_notes := 'Copy #' || v_i || ' marked as destroyed / beyond repair';
        v_destroyed_count := v_destroyed_count + 1;
      ELSIF v_i <= v_damaged + v_destroyed + v_lost THEN
        v_cond := 'Lost';
        v_circ := 'Unusable';
        v_notes := 'Copy #' || v_i || ' reported lost';
        v_lost_count := v_lost_count + 1;
      ELSIF v_i <= v_damaged + v_destroyed + v_lost + v_available THEN
        v_cond := 'Good';
        v_circ := 'Available';
        v_notes := '';
        v_available_count := v_available_count + 1;
      ELSE
        v_cond := 'Good';
        v_circ := 'Borrowed';
        v_notes := '';
        v_borrowed_count := v_borrowed_count + 1;
      END IF;

      INSERT INTO public.book_copies (
        book_id, copy_number, accession_number, condition, circulation_status,
        condition_notes, shelf_location, acquired_at, created_at, updated_at
      ) VALUES (
        v_book_id, v_i, v_accession, v_cond, v_circ,
        v_notes, p_shelf_location, v_manila_today, NOW(), NOW()
      );
    END LOOP;
  END IF;

  -- Recompute exact status counts from book_copies and update book_inventory
  UPDATE public.book_inventory
  SET
    volumes = (SELECT COUNT(*) FROM public.book_copies WHERE book_id = v_book_id),
    available_copies = v_available_count,
    borrowed_copies = v_borrowed_count,
    damaged_copies = v_damaged_count,
    destroyed_copies = v_destroyed_count,
    lost_copies = v_lost_count,
    condition_status = CASE
      WHEN v_damaged_count > 0 AND v_destroyed_count > 0 AND v_lost_count > 0 THEN 'Damaged, Destroyed & Lost Copies'
      WHEN v_damaged_count > 0 AND v_destroyed_count > 0 THEN 'Damaged & Destroyed Copies'
      WHEN v_damaged_count > 0 AND v_lost_count > 0 THEN 'Damaged & Lost Copies'
      WHEN v_destroyed_count > 0 AND v_lost_count > 0 THEN 'Destroyed & Lost Copies'
      WHEN v_damaged_count > 0 THEN 'Has Damaged Copies'
      WHEN v_destroyed_count > 0 THEN 'Has Destroyed Copies'
      WHEN v_lost_count > 0 THEN 'Has Lost Copies'
      WHEN v_available_count = 0 THEN 'Out of Stock'
      ELSE 'All Good'
    END,
    status = CASE WHEN v_available_count > 0 THEN 'Available' ELSE 'Out of Stock' END,
    updated_at = NOW()
  WHERE book_id = v_book_id;

  -- Return synchronized result
  v_result := jsonb_build_object(
    'ok', true,
    'id', v_book_id,
    'book_id', v_book_id,
    'volumes', (SELECT volumes FROM public.book_inventory WHERE book_id = v_book_id),
    'available_copies', (SELECT available_copies FROM public.book_inventory WHERE book_id = v_book_id),
    'borrowed_copies', (SELECT borrowed_copies FROM public.book_inventory WHERE book_id = v_book_id),
    'damaged_copies', (SELECT damaged_copies FROM public.book_inventory WHERE book_id = v_book_id),
    'destroyed_copies', (SELECT destroyed_copies FROM public.book_inventory WHERE book_id = v_book_id),
    'lost_copies', (SELECT lost_copies FROM public.book_inventory WHERE book_id = v_book_id),
    'condition_status', (SELECT condition_status FROM public.book_inventory WHERE book_id = v_book_id),
    'status', (SELECT status FROM public.book_inventory WHERE book_id = v_book_id),
    'audit_details', 'action=create_book book_id=' || v_book_id || ' volumes=' || v_volumes
  );

  RETURN v_result;

EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'DUPLICATE_CATALOG_CODE_OR_ACCESSION: %', SQLERRM USING ERRCODE = '23505';
  WHEN check_violation THEN
    RAISE EXCEPTION 'INVENTORY_CONSTRAINT_VIOLATION: %', SQLERRM USING ERRCODE = '23514';
  WHEN OTHERS THEN
    RAISE;
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_book_with_copies TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_book_with_copies TO service_role;
