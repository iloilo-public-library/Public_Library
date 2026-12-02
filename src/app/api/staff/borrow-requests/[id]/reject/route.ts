import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/auth/rbac";
import { createSupabaseServerClient, getSupabaseSecretKey } from "@/lib/supabase/server";
import { recordErrorLog } from "@/lib/audit/error-logger";
import { AppError, toErrorResponse } from "@/lib/errors";
import { rejectStaffBorrowRequest } from "@/repositories/borrow-requests";
import {
  borrowRequestIdParamSchema,
  rejectBorrowRequestSchema,
} from "@/validators/borrow-requests";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  let session;
  try {
    session = await requireStaff();
  } catch (err) {
    return toErrorResponse(err);
  }

  const { id: rawId } = await context.params;
  const parsedId = borrowRequestIdParamSchema.safeParse(rawId);
  if (!parsedId.success) {
    return NextResponse.json(
      { ok: false, error: "Invalid borrow request ID." },
      { status: 400 }
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON payload." },
      { status: 400 }
    );
  }

  const parsedBody = rejectBorrowRequestSchema.safeParse(rawBody);
  if (!parsedBody.success) {
    return toErrorResponse(parsedBody.error);
  }

  if (!getSupabaseSecretKey()) {
    return NextResponse.json(
      { ok: false, error: "SUPABASE_SECRET_KEY is not configured." },
      { status: 503 }
    );
  }

  const supabase = createSupabaseServerClient(true);
  try {
    const result = await rejectStaffBorrowRequest(
      supabase,
      session,
      parsedId.data,
      parsedBody.data.admin_note
    );
    return NextResponse.json(result);
  } catch (err) {
    if (!(err instanceof AppError) || err.status >= 500) {
      await recordErrorLog(
        {
          level: "error",
          source: "Staff",
          route: `/api/staff/borrow-requests/${parsedId.data}/reject`,
          method: "POST",
          status_code: err instanceof AppError ? err.status : 500,
          message:
            err instanceof Error ? err.message : "Failed to reject borrow request.",
          user_email: session.email,
        },
        supabase
      );
    }
    return toErrorResponse(err);
  }
}
