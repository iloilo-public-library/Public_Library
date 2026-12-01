-- ============================================================================
-- Migration 022: Allow Shared ISBNs Across Distinct Catalog Titles/Editions
-- PORTABILITY: Postgres index/constraint DDL; on MySQL/DASMO, ensure `books.isbn`
-- carries no UNIQUE key and uses a regular non-unique secondary index instead.
-- ============================================================================
-- Context:
--   Multiple distinct catalog titles, volumes, or editions can legitimately
--   share the same ISBN. Canonical book identity is `books.id` (with
--   `books.catalog_code` for staff catalog codes and `book_copies.accession_number`
--   for physical copies).
--   Idempotent: safe to run repeatedly.
-- ============================================================================

-- 1. Drop legacy table-level UNIQUE constraint on books.isbn if present
ALTER TABLE public.books
  DROP CONSTRAINT IF EXISTS books_isbn_key;

-- 2. Drop partial unique index added in 012_book_id_identity.sql
DROP INDEX IF EXISTS public.uq_books_isbn_non_empty;

-- 3. Keep idx_books_isbn_trgm (from 004) intact and provide a non-unique
--    normalized lookup index for fast non-blocking ISBN search/filtering.
CREATE INDEX IF NOT EXISTS idx_books_isbn_normalized
  ON public.books ((UPPER(REGEXP_REPLACE(BTRIM(isbn), '[-\s]', '', 'g'))))
  WHERE isbn IS NOT NULL AND BTRIM(isbn) <> '';
