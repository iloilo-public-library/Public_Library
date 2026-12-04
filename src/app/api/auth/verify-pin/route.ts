import { NextResponse } from "next/server";
import {
  getPendingMfaSession,
  PENDING_MFA_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SEC,
} from "@/lib/auth/session";
import { getClientIp } from "@/lib/auth/rate-limit";
import { createSupabaseServerClient, getSupabaseSecretKey } from "@/lib/supabase/server";
import { AppError, toErrorResponse } from "@/lib/errors";
import { inspectRequestSecurity, recordFailedAuthAttempt } from "@/lib/security/monitor";
import { assertSafeRedirectQueryParams, verifyPinService } from "@/services/auth.service";
import { verifyPinSchema } from "@/validators/auth";

export async function POST(request: Request) {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400 });
  }

  let pendingMfaUserId: number | null = null;
  try {
    const securityBlocked = await inspectRequestSecurity(request, { body: rawBody });
    if (securityBlocked) return securityBlocked;

    assertSafeRedirectQueryParams(request.url);
    const parsed = verifyPinSchema.parse(rawBody);
    const pendingMfa = await getPendingMfaSession();
    pendingMfaUserId = pendingMfa?.uid ?? null;
    if (!pendingMfa) {
      return NextResponse.json(
        { ok: false, error: "MFA verification session is missing or expired. Please sign in again." },
        { status: 401 }
      );
    }

    if (!getSupabaseSecretKey()) {
      return NextResponse.json(
        { ok: false, error: "SUPABASE_SECRET_KEY is not configured." },
        { status: 503 }
      );
    }

    const supabase = createSupabaseServerClient(true);
    const parsedUrl = new URL(request.url);
    const origin = parsedUrl.origin;
    const nextPath = parsedUrl.searchParams.get("next");
    const result = await verifyPinService(
      supabase,
      pendingMfa,
      parsed,
      origin,
      getClientIp(request),
      nextPath
    );

    const response = NextResponse.json({
      ok: true,
      verified: true,
      role: result.role,
      redirectTo: result.redirectTo,
      redirectUrl: result.redirectUrl,
    });

    response.cookies.set(PENDING_MFA_COOKIE_NAME, "", {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 0,
    });

    response.cookies.set(SESSION_COOKIE_NAME, result.signedCookie, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: SESSION_MAX_AGE_SEC,
    });

    return response;
  } catch (err) {
    if (err instanceof AppError && (err.status === 401 || err.status === 423 || err.status === 429)) {
      const supabaseForLog = getSupabaseSecretKey() ? createSupabaseServerClient(true) : undefined;
      void recordFailedAuthAttempt(supabaseForLog, {
        ip: getClientIp(request),
        endpoint: "/api/auth/verify-pin",
        userId: pendingMfaUserId,
        userAgent: request.headers.get("user-agent"),
        kind: "pin",
      });
    }
    const response = toErrorResponse(err);
    if (
      err instanceof AppError &&
      err.details &&
      typeof err.details === "object" &&
      "clearPendingMfa" in err.details &&
      (err.details as { clearPendingMfa?: boolean }).clearPendingMfa
    ) {
      response.cookies.set(PENDING_MFA_COOKIE_NAME, "", {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: 0,
      });
    }
    return response;
  }
}
