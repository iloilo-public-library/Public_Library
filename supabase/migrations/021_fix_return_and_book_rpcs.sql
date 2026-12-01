-- ============================================================================
-- Migration 021: Fix process_book_return_atomic & create_book_with_copies RPCs
-- PORTABILITY: SUPABASE-ONLY (convert to T-SQL stored procedure or ORM transaction on DASMO MSSQL)
-- ============================================================================
-- Fixes:
--   BUG-07: Replacement workflow & affidavit_reference in process_book_return_atomic
--   BUG-08: Idempotency for lost/replacement_pending, partial return cumulative qty,
--           mutually exclusive copy-state counts matching 018 CHECK constraint,
--           and copy-less book_inventory delta updates without zeroing volumes
--   BUG-09: create_book_with_copies copy-state counting (Under Repair/Reserved/Unusable)
--           and Asia/Manila acquired_at date
-- ============================================================================

CREATE OR REPLACE FUNCTION public.process_book_return_atomic(
  p_card_id BIGINT,
  p_return_date DATE,
  p_processed_by BIGINT,
  p_items JSONB, -- array of {card_book_id, qty_returned, return_condition, condition_notes, affidavit_reference}
  p_now TIMESTAMPTZ DEFAULT NOW()
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_return_id BIGINT;
  v_date_return DATE;
  v_effective_due DATE;
  v_overdue_days INTEGER := 0;
  v_total_qty INTEGER := 0;
  v_fine_amount NUMERIC(10,2) := 0.00;
  v_item JSONB;
  v_cb RECORD;
  v_inv RECORD;
  v_qty_returned INTEGER;
  v_prev_returned INTEGER;
  v_cum_returned INTEGER;
  v_return_condition TEXT;
  v_condition_notes TEXT;
  v_affidavit_ref TEXT;
  v_touched_book_ids BIGINT[] := ARRAY[]::BIGINT[];
  v_bid BIGINT;
  v_available_copies INTEGER;
  v_borrowed_copies INTEGER;
  v_damaged_copies INTEGER;
  v_destroyed_copies INTEGER;
  v_lost_copies INTEGER;
  v_volumes INTEGER;
  v_condition_status TEXT;
  v_status TEXT;
  v_result JSONB;
BEGIN
  -- 1. Validate card exists & fetch due date
  SELECT date_return INTO v_date_return
  FROM public.library_cards
  WHERE id = p_card_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CARD_NOT_FOUND' USING ERRCODE = 'P0001';
  END IF;

  -- Validate return items array before computing totals
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'NO_RETURN_ITEMS' USING ERRCODE = 'P0001';
  END IF;

  SELECT COALESCE(SUM(GREATEST(1, COALESCE((elem->>'qty_returned')::INTEGER, 1))), 0)
  INTO v_total_qty
  FROM jsonb_array_elements(p_items) AS elem;

  -- 2. Compute overdue working days (excluding Sundays & public.library_holidays from 016) and fine (₱10/day)
  IF v_date_return IS NOT NULL THEN
    v_effective_due := v_date_return;
    WHILE EXTRACT(DOW FROM v_effective_due) = 0
       OR EXISTS (SELECT 1 FROM public.library_holidays WHERE holiday_date = v_effective_due)
    LOOP
      v_effective_due := v_effective_due + 1;
    END LOOP;

    IF p_return_date > v_effective_due THEN
      SELECT COUNT(*) INTO v_overdue_days
      FROM generate_series(v_effective_due + 1, p_return_date, INTERVAL '1 day') AS d(day_ts)
      WHERE EXTRACT(DOW FROM d.day_ts::DATE) <> 0
        AND NOT EXISTS (
          SELECT 1 FROM public.library_holidays lh WHERE lh.holiday_date = d.day_ts::DATE
        );
    END IF;
  END IF;

  v_fine_amount := (v_overdue_days * 10.00 * GREATEST(1, v_total_qty))::NUMERIC(10,2); -- DAILY_OVERDUE_FINE_PHP = 10

  -- 3. Insert book_returns row
  INSERT INTO public.book_returns (
    card_id, return_date, processed_by, overdue_days, fine_amount, returned_at
  ) VALUES (
    p_card_id, p_return_date, p_processed_by, v_overdue_days, v_fine_amount, p_now
  ) RETURNING id INTO v_return_id;

  -- 4. Process each return item
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    -- Validate and lock the library_card_books row
    SELECT lcb.id, lcb.book_id, lcb.copy_id, lcb.loan_status,
           GREATEST(1, COALESCE(lcb.quantity, 1))::INTEGER AS quantity
    INTO v_cb
    FROM public.library_card_books lcb
    WHERE lcb.id = (v_item->>'card_book_id')::BIGINT
      AND lcb.card_id = p_card_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'LOAN_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    -- Idempotency: reject already-returned, lost, replacement_pending, or terminally resolved loans
    IF v_cb.loan_status IN ('returned', 'lost', 'replacement_pending', 'replaced', 'paid_equivalent', 'waived') THEN
      RAISE EXCEPTION 'ALREADY_RETURNED' USING ERRCODE = '23505';
    END IF;

    v_qty_returned := GREATEST(1, COALESCE((v_item->>'qty_returned')::INTEGER, 1));
    v_return_condition := COALESCE(NULLIF(TRIM(v_item->>'return_condition'), ''), 'Good');
    v_condition_notes := NULLIF(v_item->>'condition_notes', '');
    v_affidavit_ref := NULLIF(TRIM(COALESCE(v_item->>'affidavit_reference', '')), '');

    -- Track cumulative returned quantity from book_return_items for partial returns
    SELECT COALESCE(SUM(GREATEST(1, COALESCE(bri.qty_returned, 1))), 0)::INTEGER
    INTO v_prev_returned
    FROM public.book_return_items bri
    WHERE bri.card_book_id = v_cb.id;

    IF v_prev_returned >= v_cb.quantity THEN
      RAISE EXCEPTION 'ALREADY_RETURNED' USING ERRCODE = '23505';
    END IF;

    IF (v_prev_returned + v_qty_returned) > v_cb.quantity THEN
      RAISE EXCEPTION 'RETURN_QTY_EXCEEDS_REMAINING' USING ERRCODE = 'P0001';
    END IF;

    -- 5. Insert book_return_items
    INSERT INTO public.book_return_items (
      return_id, card_book_id, book_id, copy_id,
      book_title, book_author, book_isbn, qty_returned,
      return_condition, condition_notes
    )
    SELECT
      v_return_id,
      v_cb.id,
      v_cb.book_id,
      v_cb.copy_id,
      lcb.book_title,
      lcb.book_author,
      lcb.book_isbn,
      v_qty_returned,
      v_return_condition,
      v_condition_notes
    FROM public.library_card_books lcb
    WHERE lcb.id = v_cb.id;

    v_cum_returned := v_prev_returned + v_qty_returned;

    -- 6. Update library_card_books status:
    --    - Damaged/Destroyed/Lost -> replacement_pending (do NOT mark returned)
    --    - Full return -> returned
    --    - Partial return (v_cum_returned < v_cb.quantity) -> keep active loan_status ('borrowed'/'overdue')
    IF v_return_condition IN ('Damaged', 'Destroyed', 'Lost') THEN
      UPDATE public.library_card_books
      SET loan_status = 'replacement_pending',
          incident_type = CASE WHEN v_return_condition = 'Lost' THEN 'lost' ELSE 'damaged' END,
          affidavit_reference = COALESCE(v_affidavit_ref, affidavit_reference)
      WHERE id = v_cb.id;
    ELSIF v_cum_returned >= v_cb.quantity THEN
      UPDATE public.library_card_books
      SET loan_status = 'returned',
          returned_at = p_now
      WHERE id = v_cb.id;
    END IF;

    -- 7. Update book_copies if copy_id exists
    IF v_cb.copy_id IS NOT NULL THEN
      UPDATE public.book_copies
      SET circulation_status = CASE
                                 WHEN v_return_condition IN ('Damaged', 'Destroyed', 'Lost')
                                 THEN 'Unusable'
                                 ELSE 'Available'
                               END,
          condition = v_return_condition,
          condition_notes = v_condition_notes,
          updated_at = p_now
      WHERE id = v_cb.copy_id;
    END IF;

    -- Track copy-backed books for recompute, or apply delta directly for copy-less books
    IF v_cb.book_id IS NOT NULL THEN
      SELECT COUNT(*)::INTEGER INTO v_volumes
      FROM public.book_copies
      WHERE book_id = v_cb.book_id;

      IF v_volumes > 0 THEN
        IF NOT (v_cb.book_id = ANY(v_touched_book_ids)) THEN
          v_touched_book_ids := array_append(v_touched_book_ids, v_cb.book_id);
        END IF;
      ELSE
        -- Copy-less book: update book_inventory deltas without zeroing volumes
        SELECT id, volumes, available_copies, borrowed_copies, damaged_copies, destroyed_copies, lost_copies
        INTO v_inv
        FROM public.book_inventory
        WHERE book_id = v_cb.book_id
        FOR UPDATE;

        IF FOUND THEN
          v_borrowed_copies := GREATEST(0, COALESCE(v_inv.borrowed_copies, 0) - v_qty_returned);
          v_available_copies := COALESCE(v_inv.available_copies, 0);
          v_damaged_copies := COALESCE(v_inv.damaged_copies, 0);
          v_destroyed_copies := COALESCE(v_inv.destroyed_copies, 0);
          v_lost_copies := COALESCE(v_inv.lost_copies, 0);

          IF v_return_condition IN ('Damaged', 'Under Repair') THEN
            v_damaged_copies := v_damaged_copies + v_qty_returned;
          ELSIF v_return_condition = 'Destroyed' THEN
            v_destroyed_copies := v_destroyed_copies + v_qty_returned;
          ELSIF v_return_condition = 'Lost' THEN
            v_lost_copies := v_lost_copies + v_qty_returned;
          ELSE
            v_available_copies := LEAST(
              COALESCE(v_inv.volumes, v_available_copies + v_qty_returned),
              v_available_copies + v_qty_returned
            );
          END IF;

          v_condition_status := CASE
            WHEN v_damaged_copies > 0 AND v_destroyed_copies > 0 AND v_lost_copies > 0 THEN 'Damaged, Destroyed & Lost Copies'
            WHEN v_damaged_copies > 0 AND v_destroyed_copies > 0 THEN 'Damaged & Destroyed Copies'
            WHEN v_damaged_copies > 0 AND v_lost_copies > 0 THEN 'Damaged & Lost Copies'
            WHEN v_destroyed_copies > 0 AND v_lost_copies > 0 THEN 'Destroyed & Lost Copies'
            WHEN v_damaged_copies > 0 THEN 'Has Damaged Copies'
            WHEN v_destroyed_copies > 0 THEN 'Has Destroyed Copies'
            WHEN v_lost_copies > 0 THEN 'Has Lost Copies'
            WHEN v_available_copies = 0 THEN 'Out of Stock'
            ELSE 'All Good'
          END;
          v_status := CASE WHEN v_available_copies > 0 THEN 'Available' ELSE 'Out of Stock' END;

          UPDATE public.book_inventory
          SET available_copies = v_available_copies,
              borrowed_copies = v_borrowed_copies,
              damaged_copies = v_damaged_copies,
              destroyed_copies = v_destroyed_copies,
              lost_copies = v_lost_copies,
              condition_status = v_condition_status,
              status = v_status,
              updated_at = p_now
          WHERE id = v_inv.id;
        END IF;
      END IF;
    END IF;
  END LOOP;

  -- 8. Recompute book_inventory with mutually exclusive copy-state counts for copy-backed books
  FOREACH v_bid IN ARRAY v_touched_book_ids LOOP
    SELECT
      COUNT(*)::INTEGER,
      COUNT(*) FILTER (WHERE circulation_status = 'Available' AND condition NOT IN ('Damaged', 'Under Repair', 'Destroyed', 'Lost'))::INTEGER,
      COUNT(*) FILTER (WHERE circulation_status = 'Borrowed')::INTEGER,
      COUNT(*) FILTER (WHERE circulation_status <> 'Borrowed' AND condition IN ('Damaged', 'Under Repair'))::INTEGER,
      COUNT(*) FILTER (WHERE circulation_status <> 'Borrowed' AND condition = 'Destroyed')::INTEGER,
      COUNT(*) FILTER (WHERE circulation_status <> 'Borrowed' AND condition = 'Lost')::INTEGER
    INTO
      v_volumes,
      v_available_copies,
      v_borrowed_copies,
      v_damaged_copies,
      v_destroyed_copies,
      v_lost_copies
    FROM public.book_copies
    WHERE book_id = v_bid;

    IF v_volumes > 0 THEN
      v_condition_status := CASE
        WHEN v_damaged_copies > 0 AND v_destroyed_copies > 0 AND v_lost_copies > 0 THEN 'Damaged, Destroyed & Lost Copies'
        WHEN v_damaged_copies > 0 AND v_destroyed_copies > 0 THEN 'Damaged & Destroyed Copies'
        WHEN v_damaged_copies > 0 AND v_lost_copies > 0 THEN 'Damaged & Lost Copies'
        WHEN v_destroyed_copies > 0 AND v_lost_copies > 0 THEN 'Destroyed & Lost Copies'
        WHEN v_damaged_copies > 0 THEN 'Has Damaged Copies'
        WHEN v_destroyed_copies > 0 THEN 'Has Destroyed Copies'
        WHEN v_lost_copies > 0 THEN 'Has Lost Copies'
        WHEN v_available_copies = 0 THEN 'Out of Stock'
        ELSE 'All Good'
      END;

      v_status := CASE WHEN v_available_copies > 0 THEN 'Available' ELSE 'Out of Stock' END;

      UPDATE public.book_inventory
      SET
        volumes = v_volumes,
        available_copies = v_available_copies,
        borrowed_copies = v_borrowed_copies,
        damaged_copies = v_damaged_copies,
        destroyed_copies = v_destroyed_copies,
        lost_copies = v_lost_copies,
        condition_status = v_condition_status,
        status = v_status,
        updated_at = p_now
      WHERE book_id = v_bid;
    END IF;
  END LOOP;

  -- 9. Return synchronized result
  v_result := jsonb_build_object(
    'ok', true,
    'return_id', v_return_id,
    'overdue_days', v_overdue_days,
    'fine_amount', v_fine_amount,
    'audit_details', 'action=return_books card_id=' || p_card_id || ' return_id=' || v_return_id || ' overdue_days=' || v_overdue_days || ' fine=' || v_fine_amount
  );

  RETURN v_result;

EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'DUPLICATE_RETURN: %', SQLERRM USING ERRCODE = '23505';
  WHEN check_violation THEN
    RAISE EXCEPTION 'INVENTORY_CONSTRAINT_VIOLATION: %', SQLERRM USING ERRCODE = '23514';
  WHEN foreign_key_violation THEN
    RAISE EXCEPTION 'FK_VIOLATION: %', SQLERRM USING ERRCODE = '23503';
  WHEN OTHERS THEN
    IF SQLSTATE IN ('P0001', '23505') THEN
      RAISE;
    END IF;
    RAISE EXCEPTION 'RETURN_PROCESSING_FAILED: %', SQLERRM USING ERRCODE = 'P0001';
END;
$$;

GRANT EXECUTE ON FUNCTION public.process_book_return_atomic TO authenticated;
GRANT EXECUTE ON FUNCTION public.process_book_return_atomic TO service_role;

-- ============================================================================
-- Fix create_book_with_copies (BUG-09):
--   - Exclude Under Repair / Reserved / Unusable from v_available_count
--   - Use (NOW() AT TIME ZONE 'Asia/Manila')::DATE for acquired_at
--   - Treat blank accession_prefix / call_number as NULL for ICPL-<id> fallback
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
  v_manila_today DATE := (NOW() AT TIME ZONE 'Asia/Manila')::DATE;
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

  v_prefix := COALESCE(
    NULLIF(TRIM(COALESCE(p_accession_prefix, '')), ''),
    NULLIF(TRIM(COALESCE(p_call_number, '')), ''),
    'ICPL-' || LPAD(v_book_id::TEXT, 4, '0')
  );
  v_prefix := UPPER(TRIM(v_prefix));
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
