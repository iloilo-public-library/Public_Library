import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth/rbac";
import { createSupabaseServerClient, getSupabaseSecretKey } from "@/lib/supabase/server";
import { recordErrorLog } from "@/lib/audit/error-logger";
import { AppError, toErrorResponse } from "@/lib/errors";
import { cancelPatronBorrowRequest } from "@/repositories/borrow-requests";
import {
  borrowRequestIdParamSchema,
  cancelBorrowRequestSchema,
} from "@/validators/borrow-requests";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  let session;
  try {
    session = await requireRole(["user"], "Forbidden — member access required.");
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

  // Accept either an empty body or a strict JSON object `{ action?: "cancel" }`
  const rawText = await request.text();
  if (rawText.trim().length > 0) {
    let rawBody: unknown;
    try {
      rawBody = JSON.parse(rawText);
    } catch {
      return NextResponse.json(
        { ok: false, error: "Invalid JSON payload." },
        { status: 400 }
      );
    }
    const parsedBody = cancelBorrowRequestSchema.safeParse(rawBody);
    if (!parsedBody.success) {
      return toErrorResponse(parsedBody.error);
    }
  }

  if (!getSupabaseSecretKey()) {
    return NextResponse.json(
      { ok: false, error: "SUPABASE_SECRET_KEY is not configured." },
      { status: 503 }
    );
  }

  const supabase = createSupabaseServerClient(true);
  try {
    const result = await cancelPatronBorrowRequest(
      supabase,
      session,
      parsedId.data
    );
    return NextResponse.json(result);
  } catch (err) {
    if (!(err instanceof AppError) || err.status >= 500) {
      await recordErrorLog(
        {
          level: "error",
          source: "User",
          route: `/api/user/borrow-requests/${parsedId.data}`,
          method: "PATCH",
          status_code: err instanceof AppError ? err.status : 500,
          message:
            err instanceof Error ? err.message : "Failed to cancel borrow request.",
          user_email: session.email,
        },
        supabase
      );
    }
    return toErrorResponse(err);
  }
}
