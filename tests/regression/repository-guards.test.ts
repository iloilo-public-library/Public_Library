import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AdminMutationError } from '@/repositories/shared';
import { UnauthorizedError, ForbiddenError, AppError } from '@/lib/errors';

// Mock Supabase client factory
function createMockSupabase(overrides: Record<string, any> = {}) {
  const mockFrom = vi.fn((table: string) => {
    const baseMock = {
      select: vi.fn().mockReturnThis(),
      insert: vi.fn().mockReturnThis(),
      update: vi.fn().mockReturnThis(),
      delete: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      is: vi.fn().mockReturnThis(),
      gt: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      lt: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn(),
      single: vi.fn(),
      limit: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      neq: vi.fn().mockReturnThis(),
      not: vi.fn().mockReturnThis(),
    };
    
    if (overrides[table]) {
      return { ...baseMock, ...overrides[table]() };
    }
    if (table === 'login_sessions') {
      return {
        ...baseMock,
        data: [{ id: 1, user_id: 1, session_token: 'test-token', logout_at: null }],
        error: null,
        maybeSingle: vi.fn().mockResolvedValue({
          data: { id: 1, user_id: 1, session_token: 'test-token', logout_at: null },
          error: null,
        }),
      };
    }
    return baseMock;
  });

  const mockClient = {
    rpc: vi.fn(),
    from: mockFrom,
  };
  
  if (overrides.rpc) {
    mockClient.rpc = overrides.rpc;
  }
  
  return mockClient;
}

describe('Repository Guards — Checkout & Return Integrity', () => {
  let mockSupabase: ReturnType<typeof createMockSupabase>;

  beforeEach(() => {
    mockSupabase = createMockSupabase();
    vi.clearAllMocks();
  });

  it('claimCopyAtomically fails closed with 503 when RPC unavailable', async () => {
    const { claimCopyAtomically } = await import('@/repositories/library-cards');

    const mockNoRpc = {
      rpc: undefined,
      from: vi.fn(),
    };

    await expect(claimCopyAtomically(mockNoRpc as any, {
      cardId: 1,
      bookId: 5,
      copyId: 10,
      bookTitle: 'Test Book',
      bookAuthor: 'Author',
      bookIsbn: '1234567890',
    })).rejects.toThrow(AdminMutationError);

    try {
      await claimCopyAtomically(mockNoRpc as any, {
        cardId: 1,
        bookId: 5,
        copyId: 10,
        bookTitle: 'Test Book',
        bookAuthor: 'Author',
        bookIsbn: '1234567890',
      });
    } catch (e) {
      expect(e).toBeInstanceOf(AdminMutationError);
      expect((e as AdminMutationError).status).toBe(503);
      expect((e as AdminMutationError).message).toContain('Atomic borrow RPC is required');
    }
  });

  it('claimCopyAtomically fails closed with AppError 500 when RPC errors (not function not found)', async () => {
    const { claimCopyAtomically } = await import('@/repositories/library-cards');

    const mockErrorRpc = {
      rpc: vi.fn().mockResolvedValue({
        error: { code: 'P0002', message: 'Some other RPC error' },
        data: null,
      }),
      from: vi.fn(),
    };

    await expect(claimCopyAtomically(mockErrorRpc as any, {
      cardId: 1,
      bookId: 5,
      copyId: 10,
      bookTitle: 'Test Book',
      bookAuthor: 'Author',
      bookIsbn: '1234567890',
    })).rejects.toThrow(AppError);

    try {
      await claimCopyAtomically(mockErrorRpc as any, {
        cardId: 1,
        bookId: 5,
        copyId: 10,
        bookTitle: 'Test Book',
        bookAuthor: 'Author',
        bookIsbn: '1234567890',
      });
    } catch (e) {
      expect(e).toBeInstanceOf(AppError);
      expect((e as AppError).status).toBe(500);
      expect((e as AppError).message).toContain('Atomic borrow RPC failed');
    }
  });

  it('claimCopyAtomically throws 409 when RPC returns COPY_NOT_AVAILABLE', async () => {
    const { claimCopyAtomically } = await import('@/repositories/library-cards');

    const mockRpc = {
      rpc: vi.fn().mockResolvedValue({
        error: { code: 'P0001', message: 'COPY_NOT_AVAILABLE: copy is borrowed' },
        data: null,
      }),
      from: vi.fn(),
    };

    await expect(claimCopyAtomically(mockRpc as any, {
      cardId: 1,
      bookId: 5,
      copyId: 10,
      bookTitle: 'Test Book',
      bookAuthor: 'Author',
      bookIsbn: '1234567890',
    })).rejects.toThrow(AdminMutationError);

    try {
      await claimCopyAtomically(mockRpc as any, {
        cardId: 1,
        bookId: 5,
        copyId: 10,
        bookTitle: 'Test Book',
        bookAuthor: 'Author',
        bookIsbn: '1234567890',
      });
    } catch (e) {
      expect(e).toBeInstanceOf(AdminMutationError);
      expect((e as AdminMutationError).status).toBe(409);
      expect((e as AdminMutationError).message).toContain('no longer available');
    }
  });

  it('return action calls process_book_return_atomic and maps ALREADY_RETURNED', async () => {
    const { mutateLibraryCards } = await import('@/repositories/library-cards');

    mockSupabase = createMockSupabase({
      users: () => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({
          data: { id: 1, role: 'librarian', is_active: true, is_approved: true },
          error: null,
        }),
      }),
      library_cards: () => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({
          data: { id: 1, date_return: '2025-01-15' },
          error: null,
        }),
      }),
      library_card_books: () => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        data: [{ id: 100, card_id: 1, book_id: 5, copy_id: 10, loan_status: 'borrowed', quantity: 1 }],
        error: null,
      }),
    });

    mockSupabase.rpc.mockResolvedValue({
      error: { code: '23505', message: 'DUPLICATE_RETURN: ALREADY_RETURNED' },
      data: null,
    });

    const session = { userId: 1, role: 'librarian', sessionToken: 'test-token' } as any;
    const payload = { return_date: '2025-01-20', items: [{ card_book_id: 100, qty_returned: 1, return_condition: 'Good' }] };

    await expect(mutateLibraryCards(mockSupabase as any, session, 'return_books', 1, payload))
      .rejects.toThrow(AdminMutationError);

    try {
      await mutateLibraryCards(mockSupabase as any, session, 'return_books', 1, payload);
    } catch (e) {
      expect(e).toBeInstanceOf(AdminMutationError);
      expect((e as AdminMutationError).status).toBe(409);
      expect((e as AdminMutationError).message).toContain('already returned');
    }
  });

  it('return action calls process_book_return_atomic and maps LOAN_NOT_FOUND', async () => {
    const { mutateLibraryCards } = await import('@/repositories/library-cards');

    mockSupabase = createMockSupabase({
      users: () => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({
          data: { id: 1, role: 'librarian', is_active: true, is_approved: true },
          error: null,
        }),
      }),
      library_cards: () => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({
          data: { id: 1, date_return: '2025-01-15' },
          error: null,
        }),
      }),
      library_card_books: () => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        data: [{ id: 100, card_id: 1, book_id: 5, copy_id: 10, loan_status: 'borrowed', quantity: 1 }],
        error: null,
      }),
    });

    mockSupabase.rpc.mockResolvedValue({
      error: { code: 'P0001', message: 'LOAN_NOT_FOUND: loan does not exist' },
      data: null,
    });

    const session = { userId: 1, role: 'librarian', sessionToken: 'test-token' } as any;
    const payload = { return_date: '2025-01-20', items: [{ card_book_id: 100, qty_returned: 1, return_condition: 'Good' }] };

    await expect(mutateLibraryCards(mockSupabase as any, session, 'return_books', 1, payload))
      .rejects.toThrow(AdminMutationError);

    try {
      await mutateLibraryCards(mockSupabase as any, session, 'return_books', 1, payload);
    } catch (e) {
      expect(e).toBeInstanceOf(AdminMutationError);
      expect((e as AdminMutationError).status).toBe(404);
      expect((e as AdminMutationError).message).toContain('not found');
    }
  });

  it('book creation invokes create_book_with_copies and maps 23505 to structured conflict', async () => {
    const { mutateBooks } = await import('@/repositories/books');

    mockSupabase = createMockSupabase({
      users: () => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({
          data: { id: 1, role: 'admin', is_active: true, is_approved: true },
          error: null,
        }),
        not: vi.fn().mockReturnThis(),
        neq: vi.fn().mockReturnThis(),
      }),
    });

    mockSupabase.rpc.mockResolvedValue({
      error: { code: '23505', message: 'DUPLICATE_CATALOG_CODE_OR_ACCESSION: duplicate key value violates unique constraint uq_books_catalog_code' },
      data: null,
    });

    const session = { userId: 1, role: 'admin', sessionToken: 'test-token' } as any;
    const payload = {
      title: 'Test Book',
      author: 'Author',
      isbn: '9780134685991', // Valid ISBN-13
      call_number: 'FIC TEST',
      category: 'Fiction',
      volumes: 1,
      available_copies: 1,
      damaged_copies: 0,
      destroyed_copies: 0,
      lost_copies: 0,
    };

    await expect(mutateBooks(mockSupabase as any, session, 'create', null, payload))
      .rejects.toThrow(AdminMutationError);

    try {
      await mutateBooks(mockSupabase as any, session, 'create', null, payload);
    } catch (e) {
      expect(e).toBeInstanceOf(AdminMutationError);
      expect((e as AdminMutationError).status).toBe(409);
      expect((e as AdminMutationError).message).toContain('catalog code already exists');
    }
  });

  it('book creation invokes create_book_with_copies and maps 23514 to structured validation error', async () => {
    const { mutateBooks } = await import('@/repositories/books');

    mockSupabase = createMockSupabase({
      users: () => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({
          data: { id: 1, role: 'admin', is_active: true, is_approved: true },
          error: null,
        }),
        not: vi.fn().mockReturnThis(),
        neq: vi.fn().mockReturnThis(),
      }),
    });

    mockSupabase.rpc.mockResolvedValue({
      error: { code: '23514', message: 'INVENTORY_CONSTRAINT_VIOLATION: check constraint violated' },
      data: null,
    });

    const session = { userId: 1, role: 'admin', sessionToken: 'test-token' } as any;
    const payload = {
      title: 'Test Book',
      author: 'Author',
      isbn: '9780134685991', // Valid ISBN-13
      call_number: 'FIC TEST',
      category: 'Fiction',
      volumes: 1,
      available_copies: 1,
      damaged_copies: 0,
      destroyed_copies: 0,
      lost_copies: 0,
    };

    await expect(mutateBooks(mockSupabase as any, session, 'create', null, payload))
      .rejects.toThrow(AdminMutationError);

    try {
      await mutateBooks(mockSupabase as any, session, 'create', null, payload);
    } catch (e) {
      expect(e).toBeInstanceOf(AdminMutationError);
      expect((e as AdminMutationError).status).toBe(400);
      expect((e as AdminMutationError).message).toContain('Inventory constraint violation');
    }
  });
});