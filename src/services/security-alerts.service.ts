import type { SupabaseClient } from "@supabase/supabase-js";
import type { SessionPayload } from "@/lib/auth/session";
import { verifyRepositoryActor } from "@/lib/auth/rbac";
import { recordAuditEvent } from "@/lib/audit/audit-logger";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { invalidateBlockedIpCache } from "@/lib/security/blocked-ip-cache";
import {
  archiveOldSecurityAlertsRepo,
  deleteBlockedIpRepo,
  getSecurityAlertByIdRepo,
  getSecurityAlertStatsRepo,
  listBlockedIpsRepo,
  listSecurityAlertsRepo,
  updateSecurityAlertStatusRepo,
  upsertBlockedIpRepo,
  type BlockedIpRecord,
  type SecurityAlertRecord,
  type SecurityAlertStats,
} from "@/repositories/security-alerts";
import type {
  BlockIpInput,
  ListSecurityAlertsQuery,
  PatchSecurityAlertInput,
} from "@/validators/security-alerts";

const ALLOWED_STATUS_TRANSITIONS: Record<string, ReadonlySet<string>> = {
  new: new Set(["reviewed", "resolved", "false_positive"]),
  reviewed: new Set(["reviewed", "resolved", "false_positive"]),
  resolved: new Set(["reviewed", "resolved", "false_positive"]),
  false_positive: new Set(["reviewed", "resolved", "false_positive"]),
};

export async function getSecurityAlertsListService(
  supabase: SupabaseClient,
  session: SessionPayload,
  filters: ListSecurityAlertsQuery
): Promise<{
  ok: true;
  rows: SecurityAlertRecord[];
  total: number;
  page: number;
  limit: number;
}> {
  await verifyRepositoryActor(supabase, session.userId, ["admin"], session.sessionToken);
  const result = await listSecurityAlertsRepo(supabase, filters);
  return { ok: true, ...result };
}

export async function getSecurityAlertStatsService(
  supabase: SupabaseClient,
  session: SessionPayload
): Promise<{ ok: true; stats: SecurityAlertStats }> {
  await verifyRepositoryActor(supabase, session.userId, ["admin"], session.sessionToken);
  const stats = await getSecurityAlertStatsRepo(supabase);
  return { ok: true, stats };
}

export async function getSecurityAlertDetailService(
  supabase: SupabaseClient,
  session: SessionPayload,
  id: number
): Promise<{ ok: true; alert: SecurityAlertRecord }> {
  await verifyRepositoryActor(supabase, session.userId, ["admin"], session.sessionToken);
  const alert = await getSecurityAlertByIdRepo(supabase, id);
  if (!alert) {
    throw new NotFoundError(`Security alert #${id} was not found.`);
  }
  return { ok: true, alert };
}

export async function updateSecurityAlertStatusService(
  supabase: SupabaseClient,
  session: SessionPayload,
  id: number,
  input: PatchSecurityAlertInput
): Promise<{ ok: true; alert: SecurityAlertRecord }> {
  await verifyRepositoryActor(supabase, session.userId, ["admin"], session.sessionToken);

  const existing = await getSecurityAlertByIdRepo(supabase, id);
  if (!existing) {
    throw new NotFoundError(`Security alert #${id} was not found.`);
  }

  const allowedNext = ALLOWED_STATUS_TRANSITIONS[existing.status];
  if (!allowedNext || !allowedNext.has(input.status)) {
    throw new ValidationError(
      `Invalid status transition from '${existing.status}' to '${input.status}'.`
    );
  }

  const updated = await updateSecurityAlertStatusRepo(supabase, id, {
    status: input.status,
    reviewed_by: session.userId,
    resolution_note: input.resolution_note ?? null,
  });
  if (!updated) {
    throw new NotFoundError(`Security alert #${id} was not found.`);
  }

  await recordAuditEvent(
    {
      action: "UPDATE_STATUS",
      resource: "security_alerts",
      actorId: session.userId,
      actorEmail: session.email,
      actorRole: session.role,
      targetId: id,
      route: `/api/admin/security-alerts/${id}`,
      method: "PATCH",
      details: `status=${existing.status}->${input.status}${
        input.resolution_note ? ` | note=${input.resolution_note}` : ""
      }`,
    },
    supabase
  );

  return { ok: true, alert: updated };
}

export async function blockIpFromAlertService(
  supabase: SupabaseClient,
  session: SessionPayload,
  alertId: number,
  input: BlockIpInput
): Promise<{ ok: true; blocked: BlockedIpRecord }> {
  await verifyRepositoryActor(supabase, session.userId, ["admin"], session.sessionToken);

  const alert = await getSecurityAlertByIdRepo(supabase, alertId);
  if (!alert) {
    throw new NotFoundError(`Security alert #${alertId} was not found.`);
  }

  const targetIp = (input.ip || alert.source_ip || "").trim().toLowerCase();
  if (!targetIp || targetIp === "unknown") {
    throw new ValidationError("Cannot block an unknown IP address.");
  }

  const expiresAt =
    input.expires_in_hours && input.expires_in_hours > 0
      ? new Date(Date.now() + input.expires_in_hours * 3600_000).toISOString()
      : null;

  const blocked = await upsertBlockedIpRepo(supabase, {
    ip: targetIp,
    reason:
      input.reason?.trim() ||
      `Blocked from alert #${alert.id} (${alert.alert_type})`,
    blocked_by: session.userId,
    expires_at: expiresAt,
  });

  invalidateBlockedIpCache();

  await recordAuditEvent(
    {
      action: "BLOCK_IP",
      resource: "blocked_ips",
      actorId: session.userId,
      actorEmail: session.email,
      actorRole: session.role,
      targetId: targetIp,
      route: `/api/admin/security-alerts/${alertId}/block-ip`,
      method: "POST",
      details: `alert_id=${alertId} | expires_at=${expiresAt ?? "permanent"} | reason=${blocked.reason ?? ""}`,
    },
    supabase
  );

  return { ok: true, blocked };
}

export async function unblockIpFromAlertService(
  supabase: SupabaseClient,
  session: SessionPayload,
  alertId: number
): Promise<{ ok: true; ip: string }> {
  await verifyRepositoryActor(supabase, session.userId, ["admin"], session.sessionToken);

  const alert = await getSecurityAlertByIdRepo(supabase, alertId);
  if (!alert) {
    throw new NotFoundError(`Security alert #${alertId} was not found.`);
  }

  const targetIp = alert.source_ip.trim().toLowerCase();
  await deleteBlockedIpRepo(supabase, targetIp);
  invalidateBlockedIpCache();

  await recordAuditEvent(
    {
      action: "UNBLOCK_IP",
      resource: "blocked_ips",
      actorId: session.userId,
      actorEmail: session.email,
      actorRole: session.role,
      targetId: targetIp,
      route: `/api/admin/security-alerts/${alertId}/block-ip`,
      method: "DELETE",
      details: `alert_id=${alertId}`,
    },
    supabase
  );

  return { ok: true, ip: targetIp };
}

export async function listBlockedIpsService(
  supabase: SupabaseClient,
  session: SessionPayload,
  search = ""
): Promise<{ ok: true; rows: BlockedIpRecord[] }> {
  await verifyRepositoryActor(supabase, session.userId, ["admin"], session.sessionToken);
  const rows = await listBlockedIpsRepo(supabase, search);
  return { ok: true, rows };
}

export async function manualBlockIpService(
  supabase: SupabaseClient,
  session: SessionPayload,
  input: { ip: string; reason?: string | null; expires_in_hours?: number | null }
): Promise<{ ok: true; blocked: BlockedIpRecord }> {
  await verifyRepositoryActor(supabase, session.userId, ["admin"], session.sessionToken);

  const expiresAt =
    input.expires_in_hours && input.expires_in_hours > 0
      ? new Date(Date.now() + input.expires_in_hours * 3600_000).toISOString()
      : null;

  const blocked = await upsertBlockedIpRepo(supabase, {
    ip: input.ip,
    reason: input.reason?.trim() || "Manually blocked by admin",
    blocked_by: session.userId,
    expires_at: expiresAt,
  });

  invalidateBlockedIpCache();

  await recordAuditEvent(
    {
      action: "BLOCK_IP",
      resource: "blocked_ips",
      actorId: session.userId,
      actorEmail: session.email,
      actorRole: session.role,
      targetId: blocked.ip,
      route: "/api/admin/security-alerts/blocked-ips",
      method: "POST",
      details: `expires_at=${expiresAt ?? "permanent"} | reason=${blocked.reason ?? ""}`,
    },
    supabase
  );

  return { ok: true, blocked };
}

export async function manualUnblockIpService(
  supabase: SupabaseClient,
  session: SessionPayload,
  ip: string
): Promise<{ ok: true; ip: string }> {
  await verifyRepositoryActor(supabase, session.userId, ["admin"], session.sessionToken);
  const cleanIp = ip.trim().toLowerCase();
  await deleteBlockedIpRepo(supabase, cleanIp);
  invalidateBlockedIpCache();

  await recordAuditEvent(
    {
      action: "UNBLOCK_IP",
      resource: "blocked_ips",
      actorId: session.userId,
      actorEmail: session.email,
      actorRole: session.role,
      targetId: cleanIp,
      route: "/api/admin/security-alerts/blocked-ips",
      method: "DELETE",
    },
    supabase
  );

  return { ok: true, ip: cleanIp };
}

export async function runSecurityAlertsRetentionService(
  supabase: SupabaseClient,
  retentionDays: number
): Promise<{ archived_count: number; retention_days: number }> {
  const archivedCount = await archiveOldSecurityAlertsRepo(supabase, retentionDays);
  return { archived_count: archivedCount, retention_days: retentionDays };
}
