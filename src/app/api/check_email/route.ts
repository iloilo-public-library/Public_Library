import { NextResponse } from "next/server";
import { createSupabaseServerClient, getSupabaseSecretKey } from "@/lib/supabase/server";
import { enforceRateLimit, getClientIp } from "@/lib/auth/rate-limit";
import { getServerSession } from "@/lib/auth/session";
import { verifyRepositoryActor } from "@/lib/auth/rbac";
import { RateLimitError, toErrorResponse } from "@/lib/errors";
import { checkEmailAvailabilityService } from "@/services/auth.service";
import { checkEmailQuerySchema } from "@/validators/auth";
import { emailSchema } from "@/validators/common";

const UNIFORM_CHECK_EMAIL_RESPONSE = {
  available: true,
  taken: false,
  reason: "",
} as const;

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const queryObj = Object.fromEntries(searchParams.entries());
  const parsedQuery = checkEmailQuerySchema.safeParse(queryObj);

  if (!parsedQuery.success) {
    return NextResponse.json({
      available: false,
      taken: false,
      reason: "Enter a valid email address.",
    });
  }

  const emailCheck = emailSchema.safeParse(parsedQuery.data.email);
  if (!emailCheck.success) {
    return NextResponse.json({
      available: false,
      taken: false,
      reason: "Enter a valid email address.",
    });
  }

  if (!getSupabaseSecretKey()) {
    return NextResponse.json(UNIFORM_CHECK_EMAIL_RESPONSE);
  }

  try {
    const supabase = createSupabaseServerClient(true);
    await enforceRateLimit(
      {
        scope: "auth:check_email",
        identifier: getClientIp(request),
        maxAttempts: 10,
        windowSeconds: 60,
        blockSeconds: 300,
      },
      supabase
    );

    // Prevent unauthenticated bulk email enumeration: only verified active admins
    // may inspect whether an address is already registered; public callers receive
    // a uniform non-enumerating response and duplicate checks happen on POST /api/auth/signup.
    const session = await getServerSession();
    if (!session || session.role !== "admin" || !session.sessionToken) {
      return NextResponse.json(UNIFORM_CHECK_EMAIL_RESPONSE);
    }

    try {
      await verifyRepositoryActor(
        supabase,
        session.userId,
        ["admin"],
        session.sessionToken
      );
    } catch {
      return NextResponse.json(UNIFORM_CHECK_EMAIL_RESPONSE);
    }

    const result = await checkEmailAvailabilityService(supabase, emailCheck.data);
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof RateLimitError) {
      return toErrorResponse(err);
    }
    return NextResponse.json(UNIFORM_CHECK_EMAIL_RESPONSE);
  }
}
