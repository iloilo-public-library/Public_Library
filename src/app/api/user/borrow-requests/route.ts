import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth/rbac";
import { getClientIp } from "@/lib/auth/rate-limit";
import { createSupabaseServerClient, getSupabaseSecretKey } from "@/lib/supabase/server";
import { recordErrorLog } from "@/lib/audit/error-logger";
import { AppError, toErrorResponse } from "@/lib/errors";
import {
  createPatronBorrowRequest,
  listPatronBorrowRequests,
} from "@/repositories/borrow-requests";
import { createBorrowRequestSchema } from "@/validators/borrow-requests";

export async function GET() {
  let session;
  try {
    session = await requireRole(["user"], "Forbidden — member access required.");
  } catch (err) {
    return toErrorResponse(err);
  }

  if (!getSupabaseSecretKey()) {
    return NextResponse.json(
      { ok: false, error: "SUPABASE_SECRET_KEY is not configured." },
      { status: 503 }
    );
  }

  const supabase = createSupabaseServerClient(true);
  try {
    const result = await listPatronBorrowRequests(
      supabase,
      session.userId,
      session.sessionToken
    );
    return NextResponse.json(result);
  } catch (err) {
    if (!(err instanceof AppError) || err.status >= 500) {
      await recordErrorLog(
        {
          level: "error",
          source: "User",
          route: "/api/user/borrow-requests",
          method: "GET",
          status_code: err instanceof AppError ? err.status : 500,
          message:
            err instanceof Error ? err.message : "Failed to load borrow requests.",
          user_email: session.email,
        },
        supabase
      );
    }
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  let session;
  try {
    session = await requireRole(["user"], "Forbidden — member access required.");
  } catch (err) {
    return toErrorResponse(err);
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

  const parsed = createBorrowRequestSchema.safeParse(rawBody);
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
    const result = await createPatronBorrowRequest(
      supabase,
      session,
      parsed.data,
      getClientIp(request)
    );
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    if (!(err instanceof AppError) || err.status >= 500) {
      await recordErrorLog(
        {
          level: "error",
          source: "User",
          route: "/api/user/borrow-requests",
          method: "POST",
          status_code: err instanceof AppError ? err.status : 500,
          message:
            err instanceof Error ? err.message : "Failed to create borrow request.",
          user_email: session.email,
        },
        supabase
      );
    }
    return toErrorResponse(err);
  }
}
