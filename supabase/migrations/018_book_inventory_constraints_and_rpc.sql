-- ============================================================================
-- Iloilo City Public Library — Migration 018: Book Inventory Constraints & Atomic Creation RPC
-- Adds CHECK constraints on book_inventory counters, replaces catalog_code index with
-- unique partial index, and creates atomic create_book_with_copies RPC.
-- Run in Supabase Dashboard -> SQL Editor (idempotent; safe to run multiple times)
-- ============================================================================

-- PREFLIGHT CHECK: Verify no duplicate non-NULL catalog_code values exist before
-- creating the unique partial index. If this query returns rows, resolve duplicates
-- manually (e.g., set one to NULL or update to distinct values) before applying.
-- SELECT catalog_code, COUNT(*) FROM public.books
-- WHERE catalog_code IS NOT NULL
-- GROUP BY catalog_code HAVING COUNT(*) > 1;

-- 1. NORMALIZE catalog_code: blank strings -> NULL to avoid unique index conflicts
UPDATE public.books
SET catalog_code = NULL
WHERE catalog_code IS NOT NULL AND TRIM(catalog_code) = '';

-- 2. REPLACE non-unique catalog_code index with UNIQUE partial index (WHERE catalog_code IS NOT NULL)
DROP INDEX IF EXISTS public.idx_books_catalog_code;
CREATE UNIQUE INDEX IF NOT EXISTS uq_books_catalog_code
  ON public.books (catalog_code)
  WHERE catalog_code IS NOT NULL;

ALTER TABLE public.book_inventory
  ADD COLUMN IF NOT EXISTS destroyed_copies INTEGER NOT NULL DEFAULT 0;

-- 3. ADD CHECK CONSTRAINTS to book_inventory to prevent negative counters and
--    ensure sum of status counters never exceeds volumes
DO $$
BEGIN
  -- available_copies >= 0
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_book_inventory_available_nonneg'
      AND conrelid = 'public.book_inventory'::regclass
  ) THEN
    ALTER TABLE public.book_inventory
      ADD CONSTRAINT chk_book_inventory_available_nonneg
      CHECK (available_copies >= 0);
  END IF;

  -- borrowed_copies >= 0
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_book_inventory_borrowed_nonneg'
      AND conrelid = 'public.book_inventory'::regclass
  ) THEN
    ALTER TABLE public.book_inventory
      ADD CONSTRAINT chk_book_inventory_borrowed_nonneg
      CHECK (borrowed_copies >= 0);
  END IF;

  -- damaged_copies >= 0
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_book_inventory_damaged_nonneg'
      AND conrelid = 'public.book_inventory'::regclass
  ) THEN
    ALTER TABLE public.book_inventory
      ADD CONSTRAINT chk_book_inventory_damaged_nonneg
      CHECK (damaged_copies >= 0);
  END IF;

  -- destroyed_copies >= 0
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_book_inventory_destroyed_nonneg'
      AND conrelid = 'public.book_inventory'::regclass
  ) THEN
    ALTER TABLE public.book_inventory
      ADD CONSTRAINT chk_book_inventory_destroyed_nonneg
      CHECK (destroyed_copies >= 0);
  END IF;

  -- lost_copies >= 0
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_book_inventory_lost_nonneg'
      AND conrelid = 'public.book_inventory'::regclass
  ) THEN
    ALTER TABLE public.book_inventory
      ADD CONSTRAINT chk_book_inventory_lost_nonneg
      CHECK (lost_copies >= 0);
  END IF;

  -- volumes >= 0
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_book_inventory_volumes_nonneg'
      AND conrelid = 'public.book_inventory'::regclass
  ) THEN
    ALTER TABLE public.book_inventory
      ADD CONSTRAINT chk_book_inventory_volumes_nonneg
      CHECK (volumes >= 0);
  END IF;

  -- Reconcile existing book_inventory rows from physical book_copies before tightening constraint
  UPDATE public.book_inventory bi
  SET
    volumes = counts.total_copies,
    available_copies = counts.avail_count,
    borrowed_copies = counts.borrowed_count,
    damaged_copies = counts.damaged_count,
    destroyed_copies = counts.destroyed_count,
    lost_copies = counts.lost_count,
    updated_at = NOW()
  FROM (
    SELECT
      bc.book_id,
      COUNT(*)::INTEGER AS total_copies,
      COUNT(*) FILTER (WHERE bc.circulation_status = 'Available' AND bc.condition NOT IN ('Damaged', 'Under Repair', 'Destroyed', 'Lost'))::INTEGER AS avail_count,
      COUNT(*) FILTER (WHERE bc.circulation_status = 'Borrowed')::INTEGER AS borrowed_count,
      COUNT(*) FILTER (WHERE bc.circulation_status <> 'Borrowed' AND bc.condition IN ('Damaged', 'Under Repair'))::INTEGER AS damaged_count,
      COUNT(*) FILTER (WHERE bc.circulation_status <> 'Borrowed' AND bc.condition = 'Destroyed')::INTEGER AS destroyed_count,
      COUNT(*) FILTER (WHERE bc.circulation_status <> 'Borrowed' AND bc.condition = 'Lost')::INTEGER AS lost_count
    FROM public.book_copies bc
    GROUP BY bc.book_id
  ) AS counts
  WHERE bi.book_id = counts.book_id;

  -- Sum of status counters <= volumes (strict parity; zero drift tolerance)
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_book_inventory_status_sum_le_volumes'
      AND conrelid = 'public.book_inventory'::regclass
  ) THEN
    ALTER TABLE public.book_inventory
      DROP CONSTRAINT chk_book_inventory_status_sum_le_volumes;
  END IF;

  ALTER TABLE public.book_inventory
    ADD CONSTRAINT chk_book_inventory_status_sum_le_volumes
    CHECK (
      COALESCE(available_copies, 0) +
      COALESCE(borrowed_copies, 0) +
      COALESCE(damaged_copies, 0) +
      COALESCE(destroyed_copies, 0) +
      COALESCE(lost_copies, 0) <= volumes
    );
END $$;

-- 4. ATOMIC RPC: create_book_with_copies
--    Inserts into books, book_inventory, and book_copies in a single transaction.
--    Recomputes exact copy status counts into book_inventory before returning.
--    Rolls back completely on any 23505 conflict (catalog_code duplicate or accession_number duplicate).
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
AS $$
DECLARE
  v_book_id INTEGER;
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
  v_result JSONB;
BEGIN
  -- Insert book row
  INSERT INTO public.books (
    title, author, isbn, call_number, catalog_code, class, category,
    publisher, published_date, subtitle, description, language,
    thumbnail_url, api_source, source_of_fund, copy_right,
    cost_price, page_count, date_received, edition, is_borrowable,
    created_at, updated_at
  ) VALUES (
    p_title, p_author, p_isbn, p_call_number, p_catalog_code, p_class, p_category,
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

  -- Insert book_copies
  IF v_copies IS NOT NULL AND jsonb_typeof(v_copies) = 'array' AND jsonb_array_length(v_copies) > 0 THEN
    -- Use provided copies array
    FOR v_i IN 0 .. jsonb_array_length(v_copies) - 1 LOOP
      v_prefix := COALESCE(
        p_accession_prefix,
        p_call_number,
        'ICPL-' || LPAD(v_book_id::TEXT, 4, '0')
      );
      v_prefix := UPPER(TRIM(v_prefix));
      v_prefix := REPLACE(v_prefix, ' ', '-');

      v_accession := v_prefix || '-C' || LPAD((v_i + 1)::TEXT, 3, '0');
      v_cond := COALESCE(v_copies->v_i->>'condition', 'Good');
      v_circ := COALESCE(v_copies->v_i->>'circulation_status', 'Available');
      v_notes := COALESCE(v_copies->v_i->>'condition_notes', '');

      INSERT INTO public.book_copies (
        book_id, copy_number, accession_number, condition, circulation_status,
        condition_notes, shelf_location, acquired_at, created_at, updated_at
      ) VALUES (
        v_book_id, v_i + 1, v_accession, v_cond, v_circ,
        v_notes, p_shelf_location, CURRENT_DATE, NOW(), NOW()
      );

      -- Accumulate counts from provided copies
      CASE v_cond
        WHEN 'Damaged' THEN v_damaged_count := v_damaged_count + 1;
        WHEN 'Destroyed' THEN v_destroyed_count := v_destroyed_count + 1;
        WHEN 'Lost' THEN v_lost_count := v_lost_count + 1;
        ELSE
          CASE v_circ
            WHEN 'Borrowed' THEN v_borrowed_count := v_borrowed_count + 1;
            ELSE v_available_count := v_available_count + 1;
          END CASE;
      END CASE;
    END LOOP;
  ELSE
    -- Auto-generate copies based on counts
    v_prefix := COALESCE(
      p_accession_prefix,
      p_call_number,
      'ICPL-' || LPAD(v_book_id::TEXT, 4, '0')
    );
    v_prefix := UPPER(TRIM(v_prefix));
    v_prefix := REPLACE(v_prefix, ' ', '-');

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
        v_notes, p_shelf_location, CURRENT_DATE, NOW(), NOW()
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
    -- Rollback happens automatically; return structured error
    RAISE EXCEPTION 'DUPLICATE_CATALOG_CODE_OR_ACCESSION: %', SQLERRM USING ERRCODE = '23505';
  WHEN check_violation THEN
    RAISE EXCEPTION 'INVENTORY_CONSTRAINT_VIOLATION: %', SQLERRM USING ERRCODE = '23514';
  WHEN OTHERS THEN
    RAISE;
END;
$$;

-- Grant execute to authenticated roles (service_role bypasses RLS anyway)
GRANT EXECUTE ON FUNCTION public.create_book_with_copies TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_book_with_copies TO service_role;