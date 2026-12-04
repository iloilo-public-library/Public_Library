import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockServerSupabase } = vi.hoisted(() => ({
  mockServerSupabase: {
    from: vi.fn(),
  },
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: vi.fn(() => mockServerSupabase),
}));

import { BookConflictError, mutateBooks } from "@/repositories/books";
import { mutateLibraryCards } from "@/repositories/library-cards";
import { AdminMutationError } from "@/repositories/shared";
import { libraryCardBookItemSchema, libraryCardCreateSchema } from "@/validators/admin";
import { dynamic as publicBooksDynamic, GET as publicBooksGet } from "@/app/api/public/books/route";

function createTestSupabase(overrides: Record<string, () => Record<string, unknown>> = {}) {
  const from = vi.fn((table: string) => {
    const baseMock = {
      select: vi.fn().mockReturnThis(),
      insert: vi.fn().mockReturnThis(),
      update: vi.fn().mockReturnThis(),
      delete: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      neq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      not: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      single: vi.fn().mockResolvedValue({ data: null, error: null }),
    };

    if (overrides[table]) {
      return { ...baseMock, ...overrides[table]() };
    }
    if (table === "login_sessions") {
      return {
        ...baseMock,
        data: [{ id: 1, user_id: 1, session_token: "test-token", logout_at: null }],
        error: null,
      };
    }
    if (table === "users") {
      return {
        ...baseMock,
        maybeSingle: vi.fn().mockResolvedValue({
          data: { id: 1, role: "admin", is_active: true, is_approved: true },
          error: null,
        }),
      };
    }
    return baseMock;
  });

  return {
    from,
    rpc: vi.fn(),
  };
}

describe("Shared ISBN & Canonical Book ID Identity", () => {
  const adminSession = { userId: 1, role: "admin", sessionToken: "test-token" } as any;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("allows creating two distinct books and updating an existing book with the same ISBN without 409 conflict", async () => {
    const sharedIsbn = "9780134685991";
    const mockSupabase = createTestSupabase({
      books: () => ({
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            maybeSingle: vi.fn().mockResolvedValue({ data: { id: 2 }, error: null }),
          })),
        })),
        update: vi.fn(() => ({
          eq: vi.fn().mockResolvedValue({ error: null }),
        })),
      }),
      book_inventory: () => ({
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            limit: vi.fn().mockResolvedValue({
              data: [{ id: 2 }],
              error: null,
            }),
          })),
        })),
        update: vi.fn(() => ({
          eq: vi.fn().mockResolvedValue({ error: null }),
        })),
      }),
    });

    mockSupabase.rpc
      .mockResolvedValueOnce({ data: { id: 1, book_id: 1, created_copies: 1, volumes: 1 }, error: null })
      .mockResolvedValueOnce({ data: { id: 2, book_id: 2, created_copies: 1, volumes: 1 }, error: null });

    const first = await mutateBooks(mockSupabase as any, adminSession, "create", null, {
      title: "Effective Java (Vol. 1)",
      author: "Joshua Bloch",
      isbn: sharedIsbn,
      catalog_code: "EJ-VOL1",
      volumes: 1,
    });
    const second = await mutateBooks(mockSupabase as any, adminSession, "create", null, {
      title: "Effective Java (Hardcover Reprint)",
      author: "Joshua Bloch",
      isbn: sharedIsbn,
      catalog_code: "EJ-REPRINT",
      volumes: 1,
    });
    const updated = await mutateBooks(mockSupabase as any, adminSession, "update", 2, {
      title: "Effective Java (Updated Edition)",
      author: "Joshua Bloch",
      isbn: sharedIsbn,
      catalog_code: "EJ-REPRINT",
    });

    expect(first).toMatchObject({ ok: true, id: 1 });
    expect(second).toMatchObject({ ok: true, id: 2 });
    expect(updated).toMatchObject({ ok: true, id: 2 });
  });

  it("still throws BookConflictError 409 for duplicate catalog_code or accession_number", async () => {
    const mockSupabase = createTestSupabase();
    mockSupabase.rpc.mockResolvedValueOnce({
      error: {
        code: "23505",
        message: "duplicate key value violates unique constraint book_copies_accession_number_key",
      },
      data: null,
    });

    await expect(
      mutateBooks(mockSupabase as any, adminSession, "create", null, {
        title: "Book With Accession Conflict",
        author: "Author",
        isbn: "9780134685991",
      })
    ).rejects.toMatchObject({
      name: "BookConflictError",
      status: 409,
    });
  });

  it("rejects ISBN-only loan payloads lacking book_id or copy_id at Zod and repository layers", async () => {
    expect(libraryCardBookItemSchema.safeParse({ isbn: "9780134685991", qty: 1 }).success).toBe(false);
    expect(libraryCardBookItemSchema.safeParse({ qty: 1 }).success).toBe(false);
    expect(libraryCardBookItemSchema.safeParse({ book_id: 42, qty: 1 }).success).toBe(true);
    expect(libraryCardBookItemSchema.safeParse({ copy_id: 105 }).success).toBe(true);

    expect(
      libraryCardCreateSchema.safeParse({
        firstname: "Maria",
        lastname: "Santos",
        isbn: "9780134685991",
      }).success
    ).toBe(false);

    expect(
      libraryCardCreateSchema.safeParse({
        firstname: "Maria",
        lastname: "Santos",
        book_isbn: "9780134685991",
      }).success
    ).toBe(false);

    const mockSupabase = createTestSupabase();
    await expect(
      mutateLibraryCards(mockSupabase as any, adminSession, "create", null, {
        firstname: "Maria",
        lastname: "Santos",
        isbn: "9780134685991",
      })
    ).rejects.toBeInstanceOf(AdminMutationError);

    await expect(
      mutateLibraryCards(mockSupabase as any, adminSession, "create", null, {
        firstname: "Maria",
        lastname: "Santos",
        book_ids: [{ isbn: "9780134685991", qty: 1 }],
      })
    ).rejects.toBeInstanceOf(AdminMutationError);
  });

  it("GET /api/public/books?isbn=... returns all matching editions and omits ambiguous top-level id", async () => {
    const sharedRows = [
      {
        id: 202,
        call_number: "QA 76.73",
        date_received: "2026-01-01",
        class: "Computer Science",
        author: "Author B",
        title: "Edition Two",
        isbn: "978-0-13-468599-1",
        edition: "2nd",
        page_count: 350,
        category: "Technology",
        source_of_fund: "",
        cost_price: 0,
        publisher: "",
        copy_right: "",
        subtitle: "",
        published_date: "",
        description: "",
        language: "en",
        thumbnail_url: "",
        api_source: "Manual",
        is_borrowable: true,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
        book_inventory: [{ volumes: 1, available_copies: 1, shelf_location: "Main", status: "Available" }],
      },
      {
        id: 101,
        call_number: "QA 76.73",
        date_received: "2025-01-01",
        class: "Computer Science",
        author: "Author A",
        title: "Edition One",
        isbn: "9780134685991",
        edition: "1st",
        page_count: 320,
        category: "Technology",
        source_of_fund: "",
        cost_price: 0,
        publisher: "",
        copy_right: "",
        subtitle: "",
        published_date: "",
        description: "",
        language: "en",
        thumbnail_url: "",
        api_source: "Manual",
        is_borrowable: true,
        created_at: "2025-01-01T00:00:00Z",
        updated_at: "2025-01-01T00:00:00Z",
        book_inventory: [{ volumes: 2, available_copies: 2, shelf_location: "Main", status: "Available" }],
      },
    ];

    mockServerSupabase.from.mockImplementation(() => {
      let idFilter: number | null = null;
      const chain: Record<string, unknown> = {
        select: vi.fn(() => chain),
        order: vi.fn(() => chain),
        eq: vi.fn((col: string, val: unknown) => {
          if (col === "id") idFilter = Number(val);
          return chain;
        }),
        then: (resolve: (val: { data: unknown[]; error: null }) => unknown) => {
          const rows =
            idFilter !== null ? sharedRows.filter((r) => r.id === idFilter) : sharedRows;
          return Promise.resolve({ data: rows, error: null }).then(resolve);
        },
      };
      return chain;
    });

    const isbnRes = await publicBooksGet(
      new Request("https://library.test/api/public/books?isbn=9780134685991")
    );
    const isbnBody = await isbnRes.json();
    expect(isbnRes.status).toBe(200);
    expect(isbnBody.books).toHaveLength(2);
    expect(isbnBody.id).toBeUndefined();

    const idRes = await publicBooksGet(
      new Request("https://library.test/api/public/books?id=202")
    );
    const idBody = await idRes.json();
    expect(idRes.status).toBe(200);
    expect(idBody.id).toBe(202);
    expect(idRes.headers.get("cache-control")).toBe("public, s-maxage=60, stale-while-revalidate=300");
  });

  it("marks /api/public/books force-dynamic and rethrows Next.js DYNAMIC_SERVER_USAGE bailouts", async () => {
    expect(publicBooksDynamic).toBe("force-dynamic");
    const dynamicErr = Object.assign(new Error("Dynamic server usage"), {
      digest: "DYNAMIC_SERVER_USAGE",
    });
    const fakeReq = {
      get url() {
        throw dynamicErr;
      },
    } as unknown as Request;
    await expect(publicBooksGet(fakeReq)).rejects.toBe(dynamicErr);
  });

  it("enforces migration 022 drop of ISBN uniqueness and safe BorrowingFormView Enter disambiguation", () => {
    const migrationSql = fs.readFileSync(
      path.join(process.cwd(), "supabase/migrations/022_allow_shared_isbn.sql"),
      "utf8"
    );
    expect(migrationSql).toContain("DROP CONSTRAINT IF EXISTS books_isbn_key");
    expect(migrationSql).toContain("DROP INDEX IF EXISTS public.uq_books_isbn_non_empty");
    expect(migrationSql).not.toMatch(/CREATE\s+UNIQUE\s+INDEX/i);

    const pickerSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/circulation/BorrowingFormView.tsx"),
      "utf8"
    );
    expect(pickerSrc).toContain("if (isbnMatchesList.length === 1)");
    expect(pickerSrc).toContain("Multiple titles share this ISBN");
  });
});
