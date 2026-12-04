import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  SecurityAlertSeverity,
  SecurityAlertStatus,
  SecurityAlertType,
  SecurityNotifiedState,
} from "@/lib/security/detector";
import type { ListSecurityAlertsQuery } from "@/validators/security-alerts";

export interface SecurityAlertRecord {
  id: number;
  severity: SecurityAlertSeverity;
  alert_type: SecurityAlertType;
  source_ip: string;
  endpoint: string | null;
  method: string | null;
  user_agent: string | null;
  user_id: number | null;
  details: string | null;
  payload_hash: string | null;
  occurrence_count: number;
  status: SecurityAlertStatus;
  notified: SecurityNotifiedState;
  created_at: string;
  last_seen_at: string;
  reviewed_by: number | null;
  reviewed_at: string | null;
  resolution_note: string | null;
}

export interface BlockedIpRecord {
  ip: string;
  reason: string | null;
  blocked_by: number | null;
  created_at: string;
  expires_at: string | null;
}

export interface SecurityAlertStats {
  total: number;
  by_severity: Record<SecurityAlertSeverity, number>;
  by_status: Record<SecurityAlertStatus, number>;
  unresolved_critical_high: number;
  blocked_ips_count: number;
}

const ALERT_COLUMNS =
  "id, severity, alert_type, source_ip, endpoint, method, user_agent, user_id, details, payload_hash, occurrence_count, status, notified, created_at, last_seen_at, reviewed_by, reviewed_at, resolution_note";

function sanitizeLikeTerm(raw: string): string {
  return raw.replace(/[%_,()]/g, " ").trim();
}

export async function listSecurityAlertsRepo(
  supabase: SupabaseClient,
  filters: ListSecurityAlertsQuery
): Promise<{ rows: SecurityAlertRecord[]; total: number; page: number; limit: number }> {
  const from = (filters.page - 1) * filters.limit;
  const to = from + filters.limit - 1;

  let query = supabase
    .from("security_alerts")
    .select(ALERT_COLUMNS, { count: "exact" })
    .order("created_at", { ascending: false })
    .range(from, to);

  if (filters.alert_type !== "all") {
    query = query.eq("alert_type", filters.alert_type);
  }
  if (filters.severity !== "all") {
    query = query.eq("severity", filters.severity);
  }
  if (filters.status !== "all") {
    query = query.eq("status", filters.status);
  }
  if (filters.q) {
    const safeQ = sanitizeLikeTerm(filters.q);
    if (safeQ) {
      query = query.or(
        `source_ip.ilike.%${safeQ}%,endpoint.ilike.%${safeQ}%,details.ilike.%${safeQ}%,user_agent.ilike.%${safeQ}%`
      );
    }
  }

  const { data, error, count } = await query;
  if (error) {
    throw new Error(`Failed to query security_alerts: ${error.message}`);
  }

  return {
    rows: (Array.isArray(data) ? data : []) as SecurityAlertRecord[],
    total: typeof count === "number" ? count : Array.isArray(data) ? data.length : 0,
    page: filters.page,
    limit: filters.limit,
  };
}

export async function getSecurityAlertByIdRepo(
  supabase: SupabaseClient,
  id: number
): Promise<SecurityAlertRecord | null> {
  const { data, error } = await supabase
    .from("security_alerts")
    .select(ALERT_COLUMNS)
    .eq("id", id)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to fetch security alert #${id}: ${error.message}`);
  }
  return (data as SecurityAlertRecord | null) ?? null;
}

export async function updateSecurityAlertStatusRepo(
  supabase: SupabaseClient,
  id: number,
  payload: {
    status: "reviewed" | "resolved" | "false_positive";
    reviewed_by: number;
    resolution_note: string | null;
  }
): Promise<SecurityAlertRecord | null> {
  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from("security_alerts")
    .update({
      status: payload.status,
      reviewed_by: payload.reviewed_by,
      reviewed_at: nowIso,
      resolution_note: payload.resolution_note,
    })
    .eq("id", id)
    .select(ALERT_COLUMNS)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to update security alert #${id}: ${error.message}`);
  }
  return (data as SecurityAlertRecord | null) ?? null;
}

export async function getSecurityAlertStatsRepo(
  supabase: SupabaseClient
): Promise<SecurityAlertStats> {
  const [alertsRes, blockedRes] = await Promise.all([
    supabase.from("security_alerts").select("severity, status"),
    supabase.from("blocked_ips").select("ip, expires_at"),
  ]);

  if (alertsRes.error) {
    throw new Error(`Failed to compute alert stats: ${alertsRes.error.message}`);
  }
  if (blockedRes.error) {
    throw new Error(`Failed to count blocked IPs: ${blockedRes.error.message}`);
  }

  const bySeverity: Record<SecurityAlertSeverity, number> = {
    low: 0,
    medium: 0,
    high: 0,
    critical: 0,
  };
  const byStatus: Record<SecurityAlertStatus, number> = {
    new: 0,
    reviewed: 0,
    resolved: 0,
    false_positive: 0,
  };
  let unresolvedCriticalHigh = 0;

  const alertRows = Array.isArray(alertsRes.data) ? alertsRes.data : [];
  for (const row of alertRows) {
    const sev = row.severity as SecurityAlertSeverity;
    const st = row.status as SecurityAlertStatus;
    if (sev in bySeverity) bySeverity[sev] += 1;
    if (st in byStatus) byStatus[st] += 1;
    if (st === "new" && (sev === "critical" || sev === "high")) {
      unresolvedCriticalHigh += 1;
    }
  }

  const nowMs = Date.now();
  const blockedRows = Array.isArray(blockedRes.data) ? blockedRes.data : [];
  const activeBlockedCount = blockedRows.filter((b) => {
    if (!b.expires_at) return true;
    const exp = Date.parse(String(b.expires_at));
    return Number.isNaN(exp) || exp > nowMs;
  }).length;

  return {
    total: alertRows.length,
    by_severity: bySeverity,
    by_status: byStatus,
    unresolved_critical_high: unresolvedCriticalHigh,
    blocked_ips_count: activeBlockedCount,
  };
}

export async function listBlockedIpsRepo(
  supabase: SupabaseClient,
  search = ""
): Promise<BlockedIpRecord[]> {
  let query = supabase
    .from("blocked_ips")
    .select("ip, reason, blocked_by, created_at, expires_at")
    .order("created_at", { ascending: false })
    .limit(500);

  const safeQ = sanitizeLikeTerm(search);
  if (safeQ) {
    query = query.or(`ip.ilike.%${safeQ}%,reason.ilike.%${safeQ}%`);
  }

  const { data, error } = await query;
  if (error) {
    throw new Error(`Failed to query blocked_ips: ${error.message}`);
  }
  return (Array.isArray(data) ? data : []) as BlockedIpRecord[];
}

export async function upsertBlockedIpRepo(
  supabase: SupabaseClient,
  payload: {
    ip: string;
    reason: string | null;
    blocked_by: number;
    expires_at: string | null;
  }
): Promise<BlockedIpRecord> {
  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from("blocked_ips")
    .upsert(
      {
        ip: payload.ip.trim().toLowerCase(),
        reason: payload.reason,
        blocked_by: payload.blocked_by,
        created_at: nowIso,
        expires_at: payload.expires_at,
      },
      { onConflict: "ip" }
    )
    .select("ip, reason, blocked_by, created_at, expires_at")
    .single();

  if (error || !data) {
    throw new Error(`Failed to block IP: ${error?.message || "unknown"}`);
  }
  return data as BlockedIpRecord;
}

export async function deleteBlockedIpRepo(
  supabase: SupabaseClient,
  ip: string
): Promise<void> {
  const { error } = await supabase
    .from("blocked_ips")
    .delete()
    .eq("ip", ip.trim().toLowerCase());

  if (error) {
    throw new Error(`Failed to unblock IP: ${error.message}`);
  }
}

export async function archiveOldSecurityAlertsRepo(
  supabase: SupabaseClient,
  retentionDays: number
): Promise<number> {
  const cutoffIso = new Date(
    Date.now() - Math.max(1, retentionDays) * 86_400_000
  ).toISOString();

  const { data, error } = await supabase
    .from("security_alerts")
    .delete()
    .lt("created_at", cutoffIso)
    .select("id");

  if (error) {
    throw new Error(`Failed to archive old security_alerts: ${error.message}`);
  }
  return Array.isArray(data) ? data.length : 0;
}
