import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/rbac";
import { createSupabaseServerClient, getSupabaseSecretKey } from "@/lib/supabase/server";
import { toErrorResponse } from "@/lib/errors";
import { getSecurityAlertStatsService } from "@/services/security-alerts.service";

export async function GET() {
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

  try {
    const supabase = createSupabaseServerClient(true);
    const payload = await getSecurityAlertStatsService(supabase, session);
    return NextResponse.json(payload);
  } catch (error) {
    return toErrorResponse(error);
  }
}
