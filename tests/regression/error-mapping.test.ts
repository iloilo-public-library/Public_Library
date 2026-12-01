import { describe, it, expect } from 'vitest';
import { mapDatabaseError, ConflictError, ValidationError, NotFoundError } from '@/lib/errors';

describe('Database Error Mapping (mapDatabaseError)', () => {
  it('maps 23505 (unique_violation) to ConflictError', () => {
    const err = { code: '23505', message: 'duplicate key value violates unique constraint' };
    const mapped = mapDatabaseError(err, 'fallback');
    expect(mapped).toBeInstanceOf(ConflictError);
    expect(mapped.status).toBe(409);
    expect(mapped.code).toBe('CONFLICT');
    expect(String(mapped.message)).not.toContain('duplicate key');
    expect(String(mapped.message)).not.toContain('constraint');
  });

  it('maps 23505 with email to user-friendly message', () => {
    const err = { code: '23505', message: 'duplicate key value violates unique constraint users_email_key' };
    const mapped = mapDatabaseError(err, 'fallback');
    expect(mapped).toBeInstanceOf(ConflictError);
    expect(String(mapped.message).toLowerCase()).toContain('email');
  });

  it('maps 23505 with legacy books_isbn_key to generic ConflictError without claiming ISBN uniqueness', () => {
    const err = { code: '23505', message: 'duplicate key value violates unique constraint books_isbn_key' };
    const mapped = mapDatabaseError(err, 'fallback');
    expect(mapped).toBeInstanceOf(ConflictError);
    expect(mapped.status).toBe(409);
    expect(String(mapped.message).toLowerCase()).not.toContain('isbn');
    expect(String(mapped.message)).toBe('A record with those details already exists.');
  });

  it('maps 23505 with accession_number to user-friendly message', () => {
    const err = { code: '23505', message: 'duplicate key value violates unique constraint book_copies_accession_number_key' };
    const mapped = mapDatabaseError(err, 'fallback');
    expect(mapped).toBeInstanceOf(ConflictError);
    expect(String(mapped.message).toLowerCase()).toContain('accession');
  });

  it('maps 23503 (foreign_key_violation) to ConflictError', () => {
    const err = { code: '23503', message: 'violates foreign key constraint' };
    const mapped = mapDatabaseError(err, 'fallback');
    expect(mapped).toBeInstanceOf(ConflictError);
    expect(mapped.status).toBe(409);
    expect(String(mapped.message)).toContain('referenced by other');
  });

  it('maps 23514 (check_violation) to ValidationError', () => {
    const err = { code: '23514', message: 'violates check constraint' };
    const mapped = mapDatabaseError(err, 'fallback');
    expect(mapped).toBeInstanceOf(ValidationError);
    expect(mapped.status).toBe(400);
    expect(String(mapped.message)).toContain('permitted range');
  });

  it('maps 23502 (not_null_violation) to ValidationError', () => {
    const err = { code: '23502', message: 'violates not-null constraint' };
    const mapped = mapDatabaseError(err, 'fallback');
    expect(mapped).toBeInstanceOf(ValidationError);
    expect(mapped.status).toBe(400);
    expect(String(mapped.message)).toContain('required field');
  });

  it('maps PGRST116 (not found) to NotFoundError', () => {
    const err = { code: 'PGRST116', message: 'not found' };
    const mapped = mapDatabaseError(err, 'fallback');
    expect(mapped).toBeInstanceOf(NotFoundError);
    expect(mapped.status).toBe(404);
  });

  it('does not leak raw SQL or table names in error messages', () => {
    const err = { code: '23505', message: 'duplicate key value violates unique constraint public.users_email_key' };
    const mapped = mapDatabaseError(err, 'fallback');
    const msg = String(mapped.message).toLowerCase();
    expect(msg).not.toContain('public.');
    expect(msg).not.toContain('users_email_key');
    expect(msg).not.toContain('duplicate key value violates');
    expect(msg).not.toContain('constraint');
    expect(msg).not.toContain('key');
  });

  it('passes through AppError instances unchanged', () => {
    const original = new ConflictError('custom conflict');
    const mapped = mapDatabaseError(original, 'fallback');
    expect(mapped).toBe(original);
  });

  it('returns generic AppError for unknown codes', () => {
    const err = { code: '99999', message: 'some unknown error' };
    const mapped = mapDatabaseError(err, 'fallback message');
    expect(mapped.status).toBe(500);
    expect(mapped.code).toBe('DATABASE_ERROR');
    expect(mapped.message).toBe('fallback message');
  });
});