import type { SupabaseClient } from "@supabase/supabase-js";
import { sendEmail } from "@/lib/email";
import { logger } from "@/lib/logger";
import type { SecurityAlertSeverity, SecurityAlertType } from "@/lib/security/detector";

export interface AlertNotificationPayload {
  id: number;
  severity: SecurityAlertSeverity;
  alert_type: SecurityAlertType;
  source_ip: string;
  endpoint: string | null;
  method: string | null;
  details: string | null;
  created_at: string;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function getSecurityAlertRecipient(): string {
  return (
    process.env.SECURITY_ALERT_RECIPIENT?.trim() ||
    process.env.ALERT_RECIPIENT?.trim() ||
    process.env.SMTP_USER?.trim() ||
    ""
  );
}

/**
 * Sends a non-blocking notification email for HIGH/CRITICAL security alerts
 * with 1 retry, then updates `security_alerts.notified` to `sent` or `failed`.
 */
export async function notifyHighSeverityAlert(
  supabase: SupabaseClient,
  alert: AlertNotificationPayload
): Promise<void> {
  if (alert.severity !== "high" && alert.severity !== "critical") {
    return;
  }

  const recipient = getSecurityAlertRecipient();
  if (!recipient) {
    logger.warn("Security alert notification skipped: no SECURITY_ALERT_RECIPIENT or ALERT_RECIPIENT set", {
      alertId: alert.id,
    });
    await supabase
      .from("security_alerts")
      .update({ notified: "failed" })
      .eq("id", alert.id);
    return;
  }

  const subject = `[ICPL Security ${alert.severity.toUpperCase()}] ${alert.alert_type} from ${alert.source_ip}`;
  const safeEndpoint = escapeHtml(alert.endpoint || "N/A");
  const safeMethod = escapeHtml(alert.method || "N/A");
  const safeIp = escapeHtml(alert.source_ip);
  const safeDetails = escapeHtml(alert.details || "No additional details recorded.");

  const html = `
    <div style="font-family:Segoe UI,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;background:#0f172a;color:#e2e8f0;border-radius:12px;">
      <h2 style="margin:0 0 12px;color:#f87171;">Security Alert #${alert.id} (${escapeHtml(alert.severity.toUpperCase())})</h2>
      <p style="margin:0 0 16px;color:#cbd5e1;">Iloilo City Public Library detected suspicious activity:</p>
      <table style="width:100%;border-collapse:collapse;font-size:14px;">
        <tr><td style="padding:6px 0;color:#94a3b8;">Type</td><td style="padding:6px 0;font-weight:600;">${escapeHtml(alert.alert_type)}</td></tr>
        <tr><td style="padding:6px 0;color:#94a3b8;">Source IP</td><td style="padding:6px 0;font-family:monospace;">${safeIp}</td></tr>
        <tr><td style="padding:6px 0;color:#94a3b8;">Endpoint</td><td style="padding:6px 0;font-family:monospace;">${safeMethod} ${safeEndpoint}</td></tr>
        <tr><td style="padding:6px 0;color:#94a3b8;">Detected At</td><td style="padding:6px 0;">${escapeHtml(alert.created_at)}</td></tr>
      </table>
      <div style="margin-top:16px;padding:12px;background:#1e293b;border-radius:8px;font-family:monospace;font-size:12px;white-space:pre-wrap;">${safeDetails}</div>
    </div>
  `;

  let delivered = false;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      delivered = await sendEmail({
        to: recipient,
        subject,
        html,
        text: `Security Alert #${alert.id} (${alert.severity.toUpperCase()})\nType: ${alert.alert_type}\nSource IP: ${alert.source_ip}\nEndpoint: ${alert.method ?? ""} ${alert.endpoint ?? ""}\nDetails: ${alert.details ?? ""}`,
      });
      if (delivered) break;
    } catch {
      delivered = false;
    }
  }

  try {
    await supabase
      .from("security_alerts")
      .update({ notified: delivered ? "sent" : "failed" })
      .eq("id", alert.id);
  } catch (err) {
    logger.warn("Failed to update security_alerts.notified", {
      alertId: alert.id,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
