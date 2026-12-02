import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  approveBorrowRequestSchema,
  cancelBorrowRequestSchema,
  createBorrowRequestSchema,
  rejectBorrowRequestSchema,
  staffBorrowRequestsQuerySchema,
} from "@/validators/borrow-requests";
import { createPatronBorrowRequest } from "@/repositories/borrow-requests";
import { ValidationError } from "@/lib/errors";
import { clearRateLimitMemory } from "@/lib/auth/rate-limit";
import { getManilaTodayISO } from "@/lib/circulation/rules";

const ROOT = process.cwd();

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(ROOT, relPath), "utf8");
}

function collectSourceFiles(dirRel: string): string[] {
  const dirAbs = path.resolve(ROOT, dirRel);
  if (!fs.existsSync(dirAbs)) return [];
  const results: string[] = [];
  const entries = fs.readdirSync(dirAbs, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dirAbs, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(path.relative(ROOT, full)));
    } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) {
      results.push(path.relative(ROOT, full).replace(/\\/g, "/"));
    }
  }
  return results;
}

describe("Patron Borrow Requests & Staff One-Click Auto-Fill Regression Suite", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearRateLimitMemory();
  });

  afterEach(() => {
    clearRateLimitMemory();
    vi.restoreAllMocks();
  });

  describe("1. Migration 024 Schema, Atomic RPCs, and Row-Level Security", () => {
    const sql = readProjectFile("supabase/migrations/024_borrow_requests.sql");

    it("defines public.borrow_requests with partial unique pending index", () => {
      expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.borrow_requests");
      expect(sql).toContain("uq_borrow_requests_pending_user_book");
      expect(sql).toContain("WHERE status = 'pending'");
      expect(sql).toContain("CHECK (quantity = 1)");
      expect(sql).toContain("CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled'))");
    });

    it("enables RLS on public.borrow_requests and revokes anon privileges", () => {
      expect(sql).toContain("ALTER TABLE public.borrow_requests ENABLE ROW LEVEL SECURITY;");
      expect(sql).toContain("REVOKE ALL ON public.borrow_requests FROM anon;");
    });

    it("defines patron and staff RLS policies enforcing active/approved patron and borrowable available books", () => {
      expect(sql).toContain('CREATE POLICY "borrow_requests_patron_select"');
      expect(sql).toContain('CREATE POLICY "borrow_requests_patron_insert"');
      expect(sql).toContain('CREATE POLICY "borrow_requests_patron_cancel"');
      expect(sql).toContain('CREATE POLICY "borrow_requests_staff_select"');
      expect(sql).toContain('CREATE POLICY "borrow_requests_staff_update"');

      expect(sql).toContain("u.role = 'user'");
      expect(sql).toContain("u.is_active = TRUE");
      expect(sql).toContain("u.is_approved = TRUE");
      expect(sql).toContain("b.is_borrowable = TRUE");
      expect(sql).toContain("bi.available_copies > 0");
      expect(sql).toContain("u.role IN ('librarian', 'admin')");
    });

    it("creates deterministic sync_book_inventory_from_copies and approve_borrow_request_atomic RPCs", () => {
      expect(sql).toContain("CREATE OR REPLACE FUNCTION public.sync_book_inventory_from_copies(");
      expect(sql).toContain("CREATE OR REPLACE FUNCTION public.approve_borrow_request_atomic(");
      expect(sql).toContain("SECURITY DEFINER");
      expect(sql).toContain("SET search_path = public");
      expect(sql).toContain("FOR UPDATE");
      expect(sql).toContain("v_book.is_borrowable IS NOT TRUE");
      expect(sql).toContain("INSERT INTO public.library_cards");
      expect(sql).toContain("INSERT INTO public.library_card_books");
      expect(sql).toContain("PERFORM public.sync_book_inventory_from_copies(v_book.id);");
    });
  });

  describe("2. Strict Zod Validators & API/Repository Security Guards", () => {
    it("enforces .strict() on all borrow-request Zod schemas", () => {
      expect(
        createBorrowRequestSchema.safeParse({
          book_id: 10,
          requested_return_date: "2027-01-15",
          notes: "Will pick up after lunch",
        }).success
      ).toBe(true);

      expect(
        createBorrowRequestSchema.safeParse({
          book_id: 10,
          requested_return_date: "2027-01-15",
          unexpected_field: "inject",
        }).success
      ).toBe(false);

      expect(
        cancelBorrowRequestSchema.safeParse({ action: "cancel", extra: true }).success
      ).toBe(false);

      expect(
        staffBorrowRequestsQuerySchema.safeParse({ status: "pending", extra: "1" }).success
      ).toBe(false);

      expect(
        approveBorrowRequestSchema.safeParse({
          copy_id: 5,
          date_return: "2027-01-15",
          extra: "nope",
        }).success
      ).toBe(false);

      expect(
        rejectBorrowRequestSchema.safeParse({ admin_note: "No" }).success
      ).toBe(false);
      expect(
        rejectBorrowRequestSchema.safeParse({
          admin_note: "Book is reserved for class.",
          extra: "nope",
        }).success
      ).toBe(false);
      expect(
        rejectBorrowRequestSchema.safeParse({
          admin_note: "Book is reserved for class.",
        }).success
      ).toBe(true);
    });

    it("enforces requireRole(['user']) on patron routes and requireStaff() on staff routes", () => {
      const patronListCreate = readProjectFile("src/app/api/user/borrow-requests/route.ts");
      const patronCancel = readProjectFile("src/app/api/user/borrow-requests/[id]/route.ts");
      const staffList = readProjectFile("src/app/api/staff/borrow-requests/route.ts");
      const staffApprove = readProjectFile("src/app/api/staff/borrow-requests/[id]/approve/route.ts");
      const staffReject = readProjectFile("src/app/api/staff/borrow-requests/[id]/reject/route.ts");

      expect(patronListCreate).toContain('requireRole(["user"]');
      expect(patronListCreate).toContain("createBorrowRequestSchema.safeParse");
      expect(patronCancel).toContain('requireRole(["user"]');
      expect(patronCancel).toContain("cancelBorrowRequestSchema.safeParse");

      expect(staffList).toContain("requireStaff()");
      expect(staffList).toContain("staffBorrowRequestsQuerySchema.safeParse");
      expect(staffApprove).toContain("requireStaff()");
      expect(staffApprove).toContain("approveBorrowRequestSchema.safeParse");
      expect(staffReject).toContain("requireStaff()");
      expect(staffReject).toContain("rejectBorrowRequestSchema.safeParse");
    });

    it("verifies repository actor via verifyRepositoryActor across all repository entrypoints", () => {
      const repoSrc = readProjectFile("src/repositories/borrow-requests.ts");
      const verifyMatches = repoSrc.match(/await\s+verifyRepositoryActor\(/g) ?? [];
      expect(verifyMatches.length).toBeGreaterThanOrEqual(6);
      expect(repoSrc).toMatch(/\.rpc\(\s*["']approve_borrow_request_atomic["']/);
    });

    it("rejects non-borrowable (In-Library Use Only) books in createPatronBorrowRequest", async () => {
      const todayIso = getManilaTodayISO();
      const insertedRows: unknown[] = [];

      const mockSupabase = {
        from(table: string) {
          const chain: Record<string, unknown> = {
            select: vi.fn(() => chain),
            insert: vi.fn((payload: unknown) => {
              insertedRows.push({ table, payload });
              return chain;
            }),
            upsert: vi.fn(() => Promise.resolve({ data: [], error: null })),
            update: vi.fn(() => chain),
            eq: vi.fn(() => chain),
            limit: vi.fn(() => {
              if (table === "login_sessions") {
                return Promise.resolve({
                  data: [{ id: 1, logout_at: null }],
                  error: null,
                });
              }
              if (table === "borrow_requests") {
                return Promise.resolve({ data: [], error: null });
              }
              return Promise.resolve({ data: [], error: null });
            }),
            maybeSingle: vi.fn(async () => {
              if (table === "users") {
                return {
                  data: {
                    id: 42,
                    role: "user",
                    is_active: true,
                    is_approved: true,
                    session_token: "tok-42",
                  },
                  error: null,
                };
              }
              if (table === "books") {
                return {
                  data: {
                    id: 77,
                    title: "Philippine Encyclopedia Vol. 1",
                    author: "Editorial Board",
                    isbn: "978-0-00-000001-0",
                    call_number: "REF 031",
                    catalog_code: "ICPL-REF-0077",
                    is_borrowable: false,
                    category: "Reference",
                    class: "General Works",
                    thumbnail_url: "",
                  },
                  error: null,
                };
              }
              return { data: null, error: null };
            }),
            then(
              onFulfilled: (val: { data: unknown; error: null }) => unknown,
              onRejected?: (reason: unknown) => unknown
            ) {
              if (table === "book_inventory") {
                return Promise.resolve({
                  data: [{ book_id: 77, volumes: 2, available_copies: 2, shelf_location: "Reference" }],
                  error: null,
                }).then(onFulfilled, onRejected);
              }
              return Promise.resolve({ data: [], error: null }).then(onFulfilled, onRejected);
            },
          };
          return chain;
        },
      };

      await expect(
        createPatronBorrowRequest(
          mockSupabase as never,
          {
            userId: 42,
            role: "user",
            email: "patron@example.test",
            sessionToken: "tok-42",
            exp: Math.floor(Date.now() / 1000) + 3600,
          },
          {
            book_id: 77,
            requested_return_date: todayIso,
            notes: null,
          },
          "127.0.0.1"
        )
      ).rejects.toThrow(ValidationError);

      expect(insertedRows).toHaveLength(0);
    });
  });

  describe("3. Zero Secret / PII Key Exposure in Client Components", () => {
    it("ensures src/components/** and src/app/user/** never reference service_role or PII encryption keys", () => {
      const files = [
        ...collectSourceFiles("src/components"),
        ...collectSourceFiles("src/app/user"),
      ];
      expect(files.length).toBeGreaterThan(0);

      const forbiddenPatterns = [
        /\bSUPABASE_SECRET_KEY\b/,
        /\bSUPABASE_SERVICE_ROLE_KEY\b/,
        /\bservice_role\b/,
        /process\.env\.PII_ENCRYPTION_KEY\b/,
        /process\.env\.DATA_ENCRYPTION_KEY\b/,
        /\bsafeDecryptPii\b/,
        /\bencryptPii\b/,
      ];

      const violations: string[] = [];
      for (const rel of files) {
        const content = readProjectFile(rel);
        for (const pattern of forbiddenPatterns) {
          if (pattern.test(content)) {
            violations.push(`${rel} matched ${pattern.source}`);
          }
        }
        if (
          (rel.startsWith("src/components/catalog/") ||
            rel.startsWith("src/components/circulation/") ||
            rel.startsWith("src/app/user/")) &&
          /\b(PII_ENCRYPTION_KEY|DATA_ENCRYPTION_KEY)\b/.test(content)
        ) {
          violations.push(`${rel} referenced encryption key identifier`);
        }
      }

      expect(violations).toEqual([]);
    });
  });

  describe("4. Patron & Staff UI Invariants", () => {
    it("displays In-Library Use Only labels across patron catalog and staff book picker", () => {
      const bookCard = readProjectFile("src/components/catalog/BookCard.tsx");
      const bookDetail = readProjectFile("src/components/catalog/BookDetailModal.tsx");
      const userBrowse = readProjectFile("src/app/user/browse/page.tsx");
      const publicBrowse = readProjectFile("src/app/(public)/browse/page.tsx");
      const borrowingForm = readProjectFile("src/components/circulation/BorrowingFormView.tsx");

      expect(bookCard).toContain("In-Library Use Only");
      expect(bookDetail).toContain("In-Library Use Only");
      expect(bookDetail).toContain("Request to Borrow");
      expect(userBrowse).toContain("In-Library Use Only");
      expect(publicBrowse).toContain("In-Library Use Only");
      expect(borrowingForm).toContain("In-Library Use Only");
    });

    it("wires patron borrow request creation and cancellation UI to user APIs", () => {
      const modal = readProjectFile("src/components/catalog/BorrowRequestModal.tsx");
      const notifications = readProjectFile("src/app/user/notifications/page.tsx");

      expect(modal).toContain("/api/user/borrow-requests");
      expect(notifications).toContain("My Borrow Requests");
      expect(notifications).toContain("/api/user/borrow-requests");
    });

    it("supports staff Pending Requests queue, one-click auto-fill, and atomic approval", () => {
      const panel = readProjectFile("src/components/circulation/PendingBorrowRequestsPanel.tsx");
      const borrowingForm = readProjectFile("src/components/circulation/BorrowingFormView.tsx");
      const borrowHistory = readProjectFile("src/components/circulation/BorrowHistoryView.tsx");

      expect(panel).toMatch(/Review\s+(?:&amp;|&)\s+Auto-Fill Borrowing Form/);
      expect(panel).toContain("/api/staff/borrow-requests/");
      expect(panel).toContain("/reject");

      expect(borrowingForm).toContain("Pending Requests");
      expect(borrowingForm).toContain("/api/staff/borrow-requests?status=pending");
      expect(borrowingForm).toContain("Auto-filled from registered patron profile");
      expect(borrowingForm).toContain("Clear / Detach Request");
      expect(borrowingForm).toContain("/approve");

      expect(borrowHistory).toContain("Pending Requests");
      expect(borrowHistory).toContain("tab=requests");
    });
  });
});
