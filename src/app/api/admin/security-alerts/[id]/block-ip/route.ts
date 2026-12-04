import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/rbac";
import { createSupabaseServerClient, getSupabaseSecretKey } from "@/lib/supabase/server";
import { toErrorResponse } from "@/lib/errors";
import {
  blockIpFromAlertService,
  unblockIpFromAlertService,
} from "@/services/security-alerts.service";
import { alertIdParamSchema, blockIpSchema } from "@/validators/security-alerts";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: Request, context: RouteContext) {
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

  let body: unknown = {};
  try {
    const text = await request.text();
    if (text.trim()) body = JSON.parse(text);
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsedBody = blockIpSchema.safeParse(body);
  if (!parsedBody.success) {
    return NextResponse.json(
      { ok: false, error: parsedBody.error.issues[0]?.message || "Invalid block IP payload." },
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
    const payload = await blockIpFromAlertService(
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

export async function DELETE(_request: Request, context: RouteContext) {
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
    const payload = await unblockIpFromAlertService(supabase, session, parsedId.data);
    return NextResponse.json(payload);
  } catch (error) {
    return toErrorResponse(error);
  }
}
