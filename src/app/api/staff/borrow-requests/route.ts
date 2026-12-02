import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/auth/rbac";
import { createSupabaseServerClient, getSupabaseSecretKey } from "@/lib/supabase/server";
import { recordErrorLog } from "@/lib/audit/error-logger";
import { AppError, toErrorResponse } from "@/lib/errors";
import { listStaffBorrowRequests } from "@/repositories/borrow-requests";
import { staffBorrowRequestsQuerySchema } from "@/validators/borrow-requests";

export async function GET(request: Request) {
  let session;
  try {
    session = await requireStaff();
  } catch (err) {
    return toErrorResponse(err);
  }

  const url = new URL(request.url);
  const rawParams: Record<string, string> = {};
  for (const [k, v] of url.searchParams.entries()) {
    rawParams[k] = v;
  }

  const parsed = staffBorrowRequestsQuerySchema.safeParse(rawParams);
  if (!parsed.success) {
    return toErrorResponse(parsed.error);
  }

  if (!getSupabaseSecretKey()) {
    return NextResponse.json(
      { ok: false, error: "SUPABASE_SECRET_KEY is not configured." },
      { status: 503 }
    );
  }

  const supabase = createSupabaseServerClient(true);
  try {
    const result = await listStaffBorrowRequests(
      supabase,
      session.userId,
      parsed.data,
      session.sessionToken
    );
    return NextResponse.json(result);
  } catch (err) {
    if (!(err instanceof AppError) || err.status >= 500) {
      await recordErrorLog(
        {
          level: "error",
          source: "Staff",
          route: "/api/staff/borrow-requests",
          method: "GET",
          status_code: err instanceof AppError ? err.status : 500,
          message:
            err instanceof Error
              ? err.message
              : "Failed to load staff borrow requests queue.",
          user_email: session.email,
        },
        supabase
      );
    }
    return toErrorResponse(err);
  }
}
