import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/rbac";
import { createSupabaseServerClient, getSupabaseSecretKey } from "@/lib/supabase/server";
import { toErrorResponse } from "@/lib/errors";
import {
  getSecurityAlertDetailService,
  updateSecurityAlertStatusService,
} from "@/services/security-alerts.service";
import { alertIdParamSchema, patchSecurityAlertSchema } from "@/validators/security-alerts";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(_request: Request, context: RouteContext) {
  let session;
  try {
    session = await requireAdmin();
  } catch (error) {
    return toErrorResponse(error);
  }

  const { id: rawId } = await context.params;
  const parsedId = alertIdParamSchema.safeParse(rawId);
  if (!parsedId.success) {
    return NextResponse.json({ ok: false, error: "Invalid alert ID." }, { status: 400 });
  }

  if (!getSupabaseSecretKey()) {
    return NextResponse.json(
      { ok: false, error: "Database credentials are not configured." },
      { status: 503 }
    );
  }

  try {
    const supabase = createSupabaseServerClient(true);
    const payload = await getSecurityAlertDetailService(supabase, session, parsedId.data);
    return NextResponse.json(payload);
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  let session;
  try {
    session = await requireAdmin();
  } catch (error) {
    return toErrorResponse(error);
  }

  const { id: rawId } = await context.params;
  const parsedId = alertIdParamSchema.safeParse(rawId);
  if (!parsedId.success) {
    return NextResponse.json({ ok: false, error: "Invalid alert ID." }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsedBody = patchSecurityAlertSchema.safeParse(body);
  if (!parsedBody.success) {
    return NextResponse.json(
      { ok: false, error: parsedBody.error.issues[0]?.message || "Invalid update payload." },
      { status: 400 }
    );
  }

  if (!getSupabaseSecretKey()) {
    return NextResponse.json(
      { ok: false, error: "Database credentials are not configured." },
      { status: 503 }
    );
  }

  try {
    const supabase = createSupabaseServerClient(true);
    const payload = await updateSecurityAlertStatusService(
      supabase,
      session,
      parsedId.data,
      parsedBody.data
    );
    return NextResponse.json(payload);
  } catch (error) {
    return toErrorResponse(error);
  }
}
