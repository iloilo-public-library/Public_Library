import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { createSupabaseServerClient, getSupabaseSecretKey } from "@/lib/supabase/server";
import {
  PENDING_MFA_COOKIE_NAME,
  PENDING_MFA_MAX_AGE_SEC,
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SEC,
} from "@/lib/auth/session";
import { getClientIp } from "@/lib/auth/rate-limit";
import { recordErrorLog } from "@/lib/audit/error-logger";
import { inspectRequestSecurity, recordFailedAuthAttempt } from "@/lib/security/monitor";
import { AppError, LockedError, RateLimitError, ValidationError, toErrorResponse } from "@/lib/errors";
import { assertSafeRedirectQueryParams, authenticateUserLogin } from "@/services/auth.service";
import { loginSchema } from "@/validators/auth";

export async function POST(request: Request) {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON payload." },
      { status: 400 }
    );
  }

  try {
    const securityBlocked = await inspectRequestSecurity(request, { body: rawBody });
    if (securityBlocked) return securityBlocked;

    assertSafeRedirectQueryParams(request.url);
    const parsed = loginSchema.parse(rawBody);
    const nextPath = new URL(request.url).searchParams.get("next");

    if (!getSupabaseSecretKey()) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "SUPABASE_SECRET_KEY is missing in this runtime. Locally: stop (Ctrl+C) and restart `npm run dev` after saving .env.local. On Vercel: add SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) in Project Settings → Environment Variables and Redeploy.",
        },
        { status: 503 }
      );
    }

    const supabase = createSupabaseServerClient(true);
    const result = await authenticateUserLogin(
      supabase,
      parsed,
      getClientIp(request),
      nextPath
    );

    if (result.mfa_required) {
      const response = NextResponse.json({
        ok: true,
        mfa_required: true,
        step: result.step,
        methods: result.methods,
      });

      response.cookies.set(PENDING_MFA_COOKIE_NAME, result.pendingMfaCookie, {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: PENDING_MFA_MAX_AGE_SEC,
      });

      return response;
    }

    const response = NextResponse.json({
      ok: true,
      redirectTo: result.redirectTo,
      user: result.user,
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
    const supabaseForLog = getSupabaseSecretKey() ? createSupabaseServerClient(true) : undefined;
    if (
      err instanceof AppError &&
      (err.status === 400 || err.status === 401 || err.status === 423 || err.status === 429)
    ) {
      void recordFailedAuthAttempt(supabaseForLog, {
        ip: getClientIp(request),
        endpoint: "/api/auth/login",
        userAgent: request.headers.get("user-agent"),
        kind: "login",
      });
    }
    if (err instanceof LockedError && err.message.startsWith("Account temporarily locked")) {
      await recordErrorLog(
        {
          level: "security",
          source: "Auth",
          route: "/api/auth/login",
          method: "POST",
          status_code: 423,
          message: "Failed login attempt on locked account",
          user_email: "unknown",
        },
        supabaseForLog
      );
    } else if (err instanceof RateLimitError) {
      await recordErrorLog(
        {
          level: "security",
          source: "Auth",
          route: "/api/auth/login",
          method: "POST",
          status_code: 429,
          message: "Failed login attempt blocked by rate limit",
          user_email: "unknown",
        },
        supabaseForLog
      );
    } else if (err instanceof ValidationError || err instanceof ZodError) {
      await recordErrorLog(
        {
          level: "warning",
          source: "Auth",
          route: "/api/auth/login",
          method: "POST",
          status_code: 400,
          message: "Failed login validation attempt",
          user_email: "unknown",
        },
        supabaseForLog
      );
    }

    if (err instanceof AppError && err.code === "PENDING_APPROVAL") {
      return NextResponse.json(
        {
          ok: false,
          pendingApproval: true,
          error: err.message,
        },
        { status: err.status }
      );
    }
    return toErrorResponse(err);
  }
}
