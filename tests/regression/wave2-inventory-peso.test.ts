import { describe, it, expect, vi } from "vitest";
import { AdminMutationError } from "@/repositories/shared";
import { BookConflictError, mutateBooks } from "@/repositories/books";
import {
  CIRCULATION_RULES,
  pesosToCentavos,
  centavosToPesos,
  addCentavos,
  computeOverdueFineCentavos,
  formatCentavosPhp,
  computeOverdueFine,
} from "@/lib/circulation/rules";

function createBookTestSupabase(overrides: Record<string, () => Record<string, unknown>> = {}) {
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

describe("Wave 2 — BookConflictError & Atomic Book Mutations (Tests 45 & 46)", () => {
  it("BookConflictError extends AdminMutationError with status 409 and proper name", () => {
    const err = new BookConflictError("Duplicate catalog code.");
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(AdminMutationError);
    expect(err).toBeInstanceOf(BookConflictError);
    expect(err.status).toBe(409);
    expect(err.name).toBe("BookConflictError");
    expect(err.message).toBe("Duplicate catalog code.");
  });

  it("create uses create_book_with_copies RPC without fallback and maps 23505 to BookConflictError", async () => {
    const mockSupabase = createBookTestSupabase({
      books: () => ({
        limit: vi.fn().mockResolvedValue({ data: [], error: null }),
      }),
    });

    mockSupabase.rpc.mockResolvedValue({
      error: {
        code: "23505",
        message:
          "DUPLICATE_CATALOG_CODE_OR_ACCESSION: duplicate key value violates unique constraint uq_books_catalog_code",
      },
      data: null,
    });

    const session = { userId: 1, role: "admin", sessionToken: "test-token" } as any;
    const payload = {
      title: "Atomic Book",
      author: "Library Author",
      call_number: "QA-001",
      catalog_code: "QA-001",
      volumes: 2,
      available_copies: 2,
    };

    let caught: unknown;
    try {
      await mutateBooks(mockSupabase as any, session, "create", null, payload);
    } catch (e) {
      caught = e;
    }

    expect(mockSupabase.rpc).toHaveBeenCalledTimes(1);
    expect(mockSupabase.rpc).toHaveBeenCalledWith(
      "create_book_with_copies",
      expect.objectContaining({ p_title: "Atomic Book", p_catalog_code: "QA-001" })
    );
    expect(caught).toBeInstanceOf(BookConflictError);
    expect(caught).toBeInstanceOf(AdminMutationError);
    expect((caught as BookConflictError).status).toBe(409);
    expect((caught as BookConflictError).name).toBe("BookConflictError");
    expect((caught as BookConflictError).message).toContain("catalog code already exists");
  });

  it("update maps direct PG 23505 unique constraint errors to BookConflictError", async () => {
    const booksUpdateEq = vi.fn().mockResolvedValue({
      error: {
        code: "23505",
        message: "duplicate key value violates unique constraint uq_books_catalog_code",
      },
    });
    const booksSelectMaybeSingle = vi.fn().mockResolvedValue({
      data: { id: 42 },
      error: null,
    });

    const mockSupabase = createBookTestSupabase({
      books: () => ({
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            maybeSingle: booksSelectMaybeSingle,
          })),
        })),
        update: vi.fn(() => ({
          eq: booksUpdateEq,
        })),
      }),
    });

    const session = { userId: 1, role: "admin", sessionToken: "test-token" } as any;
    const payload = {
      title: "Updated Book",
      author: "Library Author",
      call_number: "QA-002",
    };

    let caught: unknown;
    try {
      await mutateBooks(mockSupabase as any, session, "update", 42, payload);
    } catch (e) {
      caught = e;
    }

    expect(caught).toBeInstanceOf(BookConflictError);
    expect(caught).toBeInstanceOf(AdminMutationError);
    expect((caught as BookConflictError).status).toBe(409);
    expect((caught as BookConflictError).name).toBe("BookConflictError");
  });

  it("allows creating another distinct book sharing the same ISBN without throwing BookConflictError", async () => {
    const mockSupabase = createBookTestSupabase({
      books: () => ({
        limit: vi.fn().mockResolvedValue({
          data: [{ id: 9, isbn: "9780134685991" }],
          error: null,
        }),
      }),
    });

    mockSupabase.rpc.mockResolvedValue({
      data: { id: 10, book_id: 10, created_copies: 1, volumes: 1 },
      error: null,
    });

    const session = { userId: 1, role: "admin", sessionToken: "test-token" } as any;
    const payload = {
      title: "Shared ISBN Second Edition",
      author: "Author",
      isbn: "9780134685991",
      volumes: 1,
    };

    const result = await mutateBooks(mockSupabase as any, session, "create", null, payload);

    expect(result).toMatchObject({ ok: true, id: 10, book_id: 10 });
    expect(mockSupabase.rpc).toHaveBeenCalledWith(
      "create_book_with_copies",
      expect.objectContaining({ p_isbn: "9780134685991", p_title: "Shared ISBN Second Edition" })
    );
  });
});

describe("Wave 2 — Integer Centavo PHP Peso Arithmetic (Test 73)", () => {
  it("converts between pesos and integer centavos without IEEE-754 drift", () => {
    expect(pesosToCentavos(0)).toBe(0);
    expect(pesosToCentavos(0.1)).toBe(10);
    expect(pesosToCentavos(0.2)).toBe(20);
    expect(pesosToCentavos(10.05)).toBe(1005);
    expect(pesosToCentavos("19.99")).toBe(1999);
    expect(pesosToCentavos(1.005)).toBe(101);
    expect(pesosToCentavos(null)).toBe(0);
    expect(pesosToCentavos(undefined)).toBe(0);
    expect(pesosToCentavos(Number.NaN)).toBe(0);

    const sumCentavos = addCentavos(pesosToCentavos(0.1), pesosToCentavos(0.2));
    expect(sumCentavos).toBe(30);
    expect(centavosToPesos(sumCentavos)).toBe(0.3);
  });

  it("maintains zero floating-point drift across 10,000+ PHP 0.10 additions", () => {
    const increment = pesosToCentavos(0.1);
    expect(increment).toBe(10);

    let totalCentavos = 0;
    for (let i = 0; i < 10_000; i++) {
      totalCentavos = addCentavos(totalCentavos, increment);
    }

    expect(totalCentavos).toBe(100_000);
    expect(centavosToPesos(totalCentavos)).toBe(1000);
    expect(formatCentavosPhp(totalCentavos)).toBe("₱1000.00");

    // Verify spread addCentavos over 10,000 items matches exact integer total
    const tenThousandDimes = Array.from({ length: 10_000 }, () => increment);
    expect(addCentavos(...tenThousandDimes)).toBe(100_000);
  });

  it("maintains zero floating-point drift across 10,000+ PHP 10.05 and 12,345 PHP 0.15 additions", () => {
    const tenOhFive = pesosToCentavos(10.05);
    expect(tenOhFive).toBe(1005);

    let totalLargeCentavos = 0;
    for (let i = 0; i < 10_000; i++) {
      totalLargeCentavos = addCentavos(totalLargeCentavos, tenOhFive);
    }
    expect(totalLargeCentavos).toBe(10_050_000);
    expect(centavosToPesos(totalLargeCentavos)).toBe(100_500);
    expect(formatCentavosPhp(totalLargeCentavos)).toBe("₱100500.00");

    const fifteenCentavos = pesosToCentavos(0.15);
    let totalOddCentavos = 0;
    for (let i = 0; i < 12_345; i++) {
      totalOddCentavos = addCentavos(totalOddCentavos, fifteenCentavos);
    }
    expect(totalOddCentavos).toBe(185_175);
    expect(centavosToPesos(totalOddCentavos)).toBe(1851.75);
    expect(formatCentavosPhp(totalOddCentavos)).toBe("₱1851.75");
  });

  it("routes computeOverdueFine through integer centavos via computeOverdueFineCentavos", () => {
    const dailyCentavos = pesosToCentavos(CIRCULATION_RULES.DAILY_OVERDUE_FINE_PHP);
    expect(computeOverdueFineCentavos(0, 1)).toBe(0);
    expect(computeOverdueFineCentavos(-3, 2)).toBe(0);
    expect(computeOverdueFineCentavos(5, 1)).toBe(5 * dailyCentavos);
    expect(computeOverdueFineCentavos(7, 3)).toBe(21 * dailyCentavos);

    expect(computeOverdueFine(0, 1)).toBe(0);
    expect(computeOverdueFine(7, 3)).toBe(centavosToPesos(computeOverdueFineCentavos(7, 3)));
    expect(formatCentavosPhp(computeOverdueFineCentavos(7, 3))).toBe(
      `₱${(21 * CIRCULATION_RULES.DAILY_OVERDUE_FINE_PHP).toFixed(2)}`
    );
  });

  it("formats centavos cleanly including zero and negative values", () => {
    expect(formatCentavosPhp(0)).toBe("₱0.00");
    expect(formatCentavosPhp(5)).toBe("₱0.05");
    expect(formatCentavosPhp(1005)).toBe("₱10.05");
    expect(formatCentavosPhp(-500)).toBe("-₱5.00");
  });
});
