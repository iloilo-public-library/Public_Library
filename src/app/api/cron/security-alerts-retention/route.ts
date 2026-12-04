import { NextResponse } from "next/server";
import { isAuthorizedCronRequest } from "@/lib/auth/cron";
import { logger } from "@/lib/logger";
import { createSupabaseServerClient, getSupabaseSecretKey } from "@/lib/supabase/server";
import { runSecurityAlertsRetentionService } from "@/services/security-alerts.service";

export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized cron invocation." },
      { status: 401 }
    );
  }

  if (!getSupabaseSecretKey()) {
    return NextResponse.json(
      { ok: false, error: "Database credentials are not configured." },
      { status: 503 }
    );
  }

  const rawDays = Number.parseInt(
    process.env.SECURITY_ALERT_RETENTION_DAYS?.trim() || "90",
    10
  );
  const retentionDays = Number.isFinite(rawDays) && rawDays >= 1 ? rawDays : 90;

  try {
    const supabase = createSupabaseServerClient(true);
    const result = await runSecurityAlertsRetentionService(supabase, retentionDays);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    logger.error("Security alerts retention cron failed", {
      error: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json(
      { ok: false, error: "Security alerts retention job failed." },
      { status: 500 }
    );
  }
}
