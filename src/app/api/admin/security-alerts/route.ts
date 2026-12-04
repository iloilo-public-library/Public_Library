import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/rbac";
import { createSupabaseServerClient, getSupabaseSecretKey } from "@/lib/supabase/server";
import { toErrorResponse } from "@/lib/errors";
import { getSecurityAlertsListService } from "@/services/security-alerts.service";
import { listSecurityAlertsQuerySchema } from "@/validators/security-alerts";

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

  const url = new URL(request.url);
  const parsed = listSecurityAlertsQuerySchema.safeParse({
    page: url.searchParams.get("page") || 1,
    limit: url.searchParams.get("limit") || 20,
    q: url.searchParams.get("q") || "",
    alert_type: url.searchParams.get("alert_type") || "all",
    severity: url.searchParams.get("severity") || "all",
    status: url.searchParams.get("status") || "all",
  });

  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Invalid query parameters." },
      { status: 400 }
    );
  }

  try {
    const supabase = createSupabaseServerClient(true);
    const payload = await getSecurityAlertsListService(supabase, session, parsed.data);
    return NextResponse.json(payload);
  } catch (error) {
    return toErrorResponse(error);
  }
}
