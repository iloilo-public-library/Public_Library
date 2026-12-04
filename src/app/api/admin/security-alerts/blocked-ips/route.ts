import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/rbac";
import { createSupabaseServerClient, getSupabaseSecretKey } from "@/lib/supabase/server";
import { toErrorResponse } from "@/lib/errors";
import {
  listBlockedIpsService,
  manualBlockIpService,
  manualUnblockIpService,
} from "@/services/security-alerts.service";
import { manualBlockIpSchema, unblockIpSchema } from "@/validators/security-alerts";

export async function GET(request: Request) {
  let session;
  try {
    session = await requireAdmin();
  } catch (error) {
    return toErrorResponse(error);
  }

  if (!getSupabaseSecretKey()) {
    return NextResponse.json(
      { ok: false, error: "Database credentials are not configured." },
      { status: 503 }
    );
  }

  const q = new URL(request.url).searchParams.get("q") || "";
  try {
    const supabase = createSupabaseServerClient(true);
    const payload = await listBlockedIpsService(supabase, session, q);
    return NextResponse.json(payload);
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function POST(request: Request) {
  let session;
  try {
    session = await requireAdmin();
  } catch (error) {
    return toErrorResponse(error);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = manualBlockIpSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Invalid IP block payload." },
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
    const payload = await manualBlockIpService(supabase, session, parsed.data);
    return NextResponse.json(payload, { status: 201 });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function DELETE(request: Request) {
  let session;
  try {
    session = await requireAdmin();
  } catch (error) {
    return toErrorResponse(error);
  }

  const queryIp = new URL(request.url).searchParams.get("ip");
  let rawIp: unknown = queryIp;
  if (!rawIp) {
    try {
      const body = (await request.json()) as { ip?: unknown };
      rawIp = body?.ip;
    } catch {
      rawIp = null;
    }
  }

  const parsed = unblockIpSchema.safeParse({ ip: rawIp });
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Valid IP is required." },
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
    const payload = await manualUnblockIpService(supabase, session, parsed.data.ip);
    return NextResponse.json(payload);
  } catch (error) {
    return toErrorResponse(error);
  }
}
