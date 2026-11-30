import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth/rbac";
import { createSupabaseServerClient, getSupabaseSecretKey } from "@/lib/supabase/server";
import { getMemberReturnHistory } from "@/repositories/member";
import { recordErrorLog } from "@/lib/audit/error-logger";
import { AppError, toErrorResponse } from "@/lib/errors";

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
    const result = await getMemberReturnHistory(supabase, session.userId, session.sessionToken);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    if (!(err instanceof AppError) || err.status >= 500) {
      await recordErrorLog(
        {
          level: "error",
          source: "User",
          route: "/api/user/return-history",
          method: "GET",
          status_code: err instanceof AppError ? err.status : 500,
          message: err instanceof Error ? err.message : "Failed to load return history.",
          user_email: session.email,
        },
        supabase
      );
    }
    return toErrorResponse(err);
  }
}
