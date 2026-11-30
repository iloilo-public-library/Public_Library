-- ============================================================================
-- Migration 019: Atomic Book Return RPC & Return Idempotency
-- PORTABILITY: SUPABASE-ONLY (convert to T-SQL stored procedure or ORM transaction on DASMO MSSQL)
-- ============================================================================
-- Creates process_book_return_atomic RPC that:
--   1. Inserts book_returns row (using official ₱10/working-day fine excluding Sundays & library_holidays)
--   2. Inserts book_return_items rows
--   3. Marks library_card_books as returned/lost (rejects terminal statuses from 017 for idempotency)
--   4. Updates book_copies circulation_status & condition
--   5. Recomputes book_inventory counts
-- All in a single transaction with full rollback on any failure.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.process_book_return_atomic(
  p_card_id BIGINT,
  p_return_date DATE,
  p_processed_by BIGINT,
  p_items JSONB, -- array of {card_book_id, qty_returned, return_condition, condition_notes}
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
    -- Shift due date forward if it falls on Sunday or a library holiday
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
    SELECT lcb.id, lcb.book_id, lcb.copy_id, lcb.loan_status
    INTO v_cb
    FROM public.library_card_books lcb
    WHERE lcb.id = (v_item->>'card_book_id')::BIGINT
      AND lcb.card_id = p_card_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'LOAN_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    -- Idempotency: reject already-returned or terminally resolved loans (aligned with 017_replacement_status.sql)
    IF v_cb.loan_status IN ('returned', 'replaced', 'paid_equivalent', 'waived') THEN
      RAISE EXCEPTION 'ALREADY_RETURNED' USING ERRCODE = '23505';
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
      (v_item->>'qty_returned')::INTEGER,
      v_item->>'return_condition',
      NULLIF(v_item->>'condition_notes', '')
    FROM public.library_card_books lcb
    WHERE lcb.id = v_cb.id;

    -- 6. Mark library_card_books as returned (or lost if return_condition = 'Lost')
    UPDATE public.library_card_books
    SET loan_status = CASE
                        WHEN (v_item->>'return_condition') = 'Lost' THEN 'lost'
                        ELSE 'returned'
                      END,
        returned_at = p_now
    WHERE id = v_cb.id;

    -- 7. Update book_copies if copy_id exists
    IF v_cb.copy_id IS NOT NULL THEN
      UPDATE public.book_copies
      SET circulation_status = CASE
                                 WHEN (v_item->>'return_condition') IN ('Damaged', 'Destroyed', 'Lost')
                                 THEN 'Unusable'
                                 ELSE 'Available'
                               END,
          condition = v_item->>'return_condition',
          condition_notes = NULLIF(v_item->>'condition_notes', ''),
          updated_at = p_now
      WHERE id = v_cb.copy_id;
    END IF;

    -- Track books for inventory recompute
    IF v_cb.book_id IS NOT NULL THEN
      v_touched_book_ids := array_append(v_touched_book_ids, v_cb.book_id);
    END IF;
  END LOOP;

  -- 8. Recompute book_inventory for all touched books
  FOREACH v_bid IN ARRAY v_touched_book_ids LOOP
    SELECT COUNT(*) INTO v_volumes
    FROM public.book_copies
    WHERE book_id = v_bid;

    SELECT COUNT(*) INTO v_available_copies
    FROM public.book_copies
    WHERE book_id = v_bid AND circulation_status = 'Available';

    SELECT COUNT(*) INTO v_borrowed_copies
    FROM public.book_copies
    WHERE book_id = v_bid AND circulation_status = 'Borrowed';

    SELECT COUNT(*) INTO v_damaged_copies
    FROM public.book_copies
    WHERE book_id = v_bid AND condition IN ('Damaged', 'Under Repair');

    SELECT COUNT(*) INTO v_destroyed_copies
    FROM public.book_copies
    WHERE book_id = v_bid AND condition = 'Destroyed';

    SELECT COUNT(*) INTO v_lost_copies
    FROM public.book_copies
    WHERE book_id = v_bid AND condition = 'Lost';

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
    -- Catches ALREADY_RETURNED (23505) and other unique violations
    RAISE EXCEPTION 'DUPLICATE_RETURN: %', SQLERRM USING ERRCODE = '23505';
  WHEN check_violation THEN
    RAISE EXCEPTION 'INVENTORY_CONSTRAINT_VIOLATION: %', SQLERRM USING ERRCODE = '23514';
  WHEN foreign_key_violation THEN
    RAISE EXCEPTION 'FK_VIOLATION: %', SQLERRM USING ERRCODE = '23503';
  WHEN OTHERS THEN
    -- Re-raise our custom exceptions
    IF SQLSTATE IN ('P0001', '23505') THEN
      RAISE;
    END IF;
    RAISE EXCEPTION 'RETURN_PROCESSING_FAILED: %', SQLERRM USING ERRCODE = 'P0001';
END;
$$;

GRANT EXECUTE ON FUNCTION public.process_book_return_atomic TO authenticated;
GRANT EXECUTE ON FUNCTION public.process_book_return_atomic TO service_role;