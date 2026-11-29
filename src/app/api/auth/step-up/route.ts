import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/rbac";
import { getClientIp } from "@/lib/auth/rate-limit";
import { createSupabaseServerClient, getSupabaseSecretKey } from "@/lib/supabase/server";
import { toErrorResponse } from "@/lib/errors";
import { issueAdminStepUpToken } from "@/services/auth.service";

const stepUpBodySchema = z
  .object({
    password: z.string().min(1).max(128).optional(),
    pin: z
      .string()
      .trim()
      .regex(/^\d{6}$/, "PIN must be exactly 6 digits.")
      .optional(),
  })
  .strict()
  .refine((d) => Boolean(d.password || d.pin), {
    message: "Current password or 6-digit security PIN is required.",
  });

export async function POST(request: Request) {
  let session;
  try {
    session = await requireAdmin();
  } catch (err) {
    return toErrorResponse(err);
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = stepUpBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return toErrorResponse(parsed.error);
  }

  if (!getSupabaseSecretKey()) {
    return NextResponse.json(
      { ok: false, error: "SUPABASE_SECRET_KEY is not configured." },
      { status: 503 }
    );
  }

  try {
    const supabase = createSupabaseServerClient(true);
    const result = await issueAdminStepUpToken(
      supabase,
      session,
      parsed.data,
      getClientIp(request)
    );
    return NextResponse.json(result);
  } catch (err) {
    return toErrorResponse(err);
  }
}
