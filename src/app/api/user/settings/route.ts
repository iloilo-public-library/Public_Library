import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth/rbac";
import { getClientIp } from "@/lib/auth/rate-limit";
import { createSupabaseServerClient, getSupabaseSecretKey } from "@/lib/supabase/server";
import { getMemberSettings, mutateMemberSettings } from "@/repositories/member";
import { recordErrorLog } from "@/lib/audit/error-logger";
import { AppError, toErrorResponse } from "@/lib/errors";
import { userSettingsMutationSchema } from "@/validators/user";

const RESTRICTED_MASS_ASSIGNMENT_FIELDS = new Set([
  "id",
  "user_id",
  "userId",
  "role",
  "fine_balance",
  "fineBalance",
  "is_active",
  "isActive",
  "is_approved",
  "isApproved",
  "is_locked",
  "isLocked",
  "lock_until",
  "failed_attempts",
  "reset_token",
  "reset_token_expiry",
  "pin_reset_token",
  "pin_reset_token_expiry",
  "otp_code",
  "otp_expiry",
  "pin_code",
  "pin_set_at",
  "valid_id_path",
  "username",
  "email_display",
  "status",
  "last_seen",
  "created_at",
  "__proto__",
  "constructor",
  "prototype",
]);

function findRestrictedFields(body: Record<string, unknown>): string[] {
  const found: string[] = [];
  for (const key of Object.getOwnPropertyNames(body)) {
    if (RESTRICTED_MASS_ASSIGNMENT_FIELDS.has(key)) {
      found.push(key);
    }
  }
  return found;
}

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
    const result = await getMemberSettings(supabase, session.userId, session.sessionToken);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    if (!(err instanceof AppError) || err.status >= 500) {
      await recordErrorLog(
        {
          level: "error",
          source: "User",
          route: "/api/user/settings",
          method: "GET",
          status_code: err instanceof AppError ? err.status : 500,
          message: err instanceof Error ? err.message : "Failed to load user settings.",
          user_email: session.email,
        },
        supabase
      );
    }
    return toErrorResponse(err);
  }
}

export async function PUT(request: Request) {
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
    return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400 });
  }

  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return NextResponse.json({ ok: false, error: "Request body must be a JSON object." }, { status: 400 });
  }

  const restricted = findRestrictedFields(rawBody as Record<string, unknown>);
  if (restricted.length > 0) {
    return NextResponse.json(
      {
        ok: false,
        error: `Restricted field(s) cannot be modified: ${restricted.join(", ")}.`,
      },
      { status: 400 }
    );
  }

  const parsed = userSettingsMutationSchema.safeParse(rawBody);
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
    const result = await mutateMemberSettings(
      supabase,
      session,
      parsed.data,
      getClientIp(request)
    );
    return NextResponse.json(result);
  } catch (err) {
    if (!(err instanceof AppError) || err.status >= 500) {
      await recordErrorLog(
        {
          level: "error",
          source: "User",
          route: "/api/user/settings",
          method: "PUT",
          status_code: err instanceof AppError ? err.status : 500,
          message: err instanceof Error ? err.message : "Failed to update settings.",
          user_email: session.email,
        },
        supabase
      );
    }
    return toErrorResponse(err);
  }
}
