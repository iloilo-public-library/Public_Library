import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { getClientIp } from "@/lib/auth/rate-limit";
import { logger } from "@/lib/logger";
import { createSupabaseServerClient, getSupabaseSecretKey } from "@/lib/supabase/server";
import { isIpBlockedCached } from "@/lib/security/blocked-ip-cache";
import {
  checkDdosRate,
  evaluateBruteForceSeverity,
  inspectStringPayloads,
  isTrustedIp,
  recordSlidingBruteForceHit,
  sanitizeSnippet,
  severityRank,
  type SecurityAlertSeverity,
  type SecurityAlertType,
} from "@/lib/security/detector";
import { notifyHighSeverityAlert } from "@/lib/security/notifications";

const DEDUPE_WINDOW_MS = 10 * 60_000;

export interface RecordSecurityAlertInput {
  severity: SecurityAlertSeverity;
  alertType: SecurityAlertType;
  sourceIp: string;
  endpoint?: string | null;
  method?: string | null;
  userAgent?: string | null;
  userId?: number | null;
  details?: string | null;
  rawPayloadForHash?: string | null;
}

export function computePayloadHash(raw: string | null | undefined): string | null {
  if (!raw) return null;
  return crypto.createHash("sha256").update(raw).digest("hex");
}

function resolveClient(supabase?: SupabaseClient | null): SupabaseClient | null {
  if (supabase) return supabase;
  if (!getSupabaseSecretKey()) return null;
  try {
    return createSupabaseServerClient(true);
  } catch {
    return null;
  }
}

/**
 * Non-blocking alert recorder with 10-minute deduplication by (source_ip, alert_type, endpoint).
 * Never throws so security monitoring cannot crash application requests.
 */
export async function recordSecurityAlert(
  input: RecordSecurityAlertInput,
  supabaseArg?: SupabaseClient | null
): Promise<void> {
  try {
    if (isTrustedIp(input.sourceIp)) return;
    const supabase = resolveClient(supabaseArg);
    if (!supabase) return;

    const nowIso = new Date().toISOString();
    const dedupeSinceIso = new Date(Date.now() - DEDUPE_WINDOW_MS).toISOString();
    const safeIp = (input.sourceIp || "unknown").slice(0, 45);
    const safeEndpoint = input.endpoint ? input.endpoint.slice(0, 255) : null;
    const safeMethod = input.method ? input.method.slice(0, 16) : null;
    const safeUa = input.userAgent ? sanitizeSnippet(input.userAgent, 255) : null;
    const safeDetails = input.details ? sanitizeSnippet(input.details, 500) : null;
    const payloadHash = computePayloadHash(input.rawPayloadForHash ?? safeDetails);

    let dedupeQuery = supabase
      .from("security_alerts")
      .select("id, occurrence_count, severity")
      .eq("source_ip", safeIp)
      .eq("alert_type", input.alertType)
      .gte("last_seen_at", dedupeSinceIso)
      .order("last_seen_at", { ascending: false })
      .limit(1);

    dedupeQuery = safeEndpoint
      ? dedupeQuery.eq("endpoint", safeEndpoint)
      : dedupeQuery.is("endpoint", null);

    const { data: existingRows } = await dedupeQuery;
    const existing = Array.isArray(existingRows) ? existingRows[0] : null;

    if (existing && typeof existing.id === "number") {
      const currentSev = (existing.severity as SecurityAlertSeverity) || "low";
      const nextSev =
        severityRank(input.severity) > severityRank(currentSev)
          ? input.severity
          : currentSev;

      await supabase
        .from("security_alerts")
        .update({
          occurrence_count: Number(existing.occurrence_count || 1) + 1,
          last_seen_at: nowIso,
          severity: nextSev,
          ...(safeDetails ? { details: safeDetails } : {}),
        })
        .eq("id", existing.id);
      return;
    }

    const { data: inserted, error: insertError } = await supabase
      .from("security_alerts")
      .insert({
        severity: input.severity,
        alert_type: input.alertType,
        source_ip: safeIp,
        endpoint: safeEndpoint,
        method: safeMethod,
        user_agent: safeUa,
        user_id: input.userId ?? null,
        details: safeDetails,
        payload_hash: payloadHash,
        occurrence_count: 1,
        status: "new",
        notified:
          input.severity === "high" || input.severity === "critical"
            ? "pending"
            : "sent",
        created_at: nowIso,
        last_seen_at: nowIso,
      })
      .select("id, severity, alert_type, source_ip, endpoint, method, details, created_at")
      .single();

    if (insertError || !inserted) {
      logger.warn("Failed to insert security alert", {
        error: insertError?.message || "unknown",
      });
      return;
    }

    if (input.severity === "high" || input.severity === "critical") {
      void notifyHighSeverityAlert(supabase, {
        id: Number(inserted.id),
        severity: inserted.severity as SecurityAlertSeverity,
        alert_type: inserted.alert_type as SecurityAlertType,
        source_ip: String(inserted.source_ip),
        endpoint: inserted.endpoint ? String(inserted.endpoint) : null,
        method: inserted.method ? String(inserted.method) : null,
        details: inserted.details ? String(inserted.details) : null,
        created_at: String(inserted.created_at),
      });
    }
  } catch (err) {
    logger.warn("Security alert recording suppressed error", {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function recordFailedAuthAttempt(
  supabase: SupabaseClient | null | undefined,
  opts: {
    ip: string;
    endpoint: string;
    userId?: number | null;
    userAgent?: string | null;
    kind: "login" | "pin";
  }
): Promise<void> {
  try {
    if (isTrustedIp(opts.ip)) return;
    const ipHits = recordSlidingBruteForceHit(`bf:ip:${opts.kind}:${opts.ip}`);
    const userHits =
      opts.userId && opts.userId > 0
        ? recordSlidingBruteForceHit(`bf:user:${opts.kind}:${opts.userId}`)
        : 0;

    const maxHits = Math.max(ipHits, userHits);
    const severity = evaluateBruteForceSeverity(maxHits);
    if (!severity) return;

    await recordSecurityAlert(
      {
        severity,
        alertType: "brute_force",
        sourceIp: opts.ip,
        endpoint: opts.endpoint,
        method: "POST",
        userAgent: opts.userAgent ?? null,
        userId: opts.userId ?? null,
        details: `Detected ${maxHits} failed ${opts.kind} attempts within 15 minutes.`,
        rawPayloadForHash: `bf:${opts.kind}:${opts.ip}:${opts.userId ?? "anon"}`,
      },
      supabase
    );
  } catch {
    // Non-blocking
  }
}

/**
 * Inspects an incoming API request for blocked IPs (403), DDoS bursts (429),
 * and SQLi / XSS signatures in query params or parsed JSON body.
 * Returns a NextResponse only when the request should be blocked (403/429).
 */
export async function inspectRequestSecurity(
  request: Request,
  opts?: {
    body?: unknown;
    userId?: number | null;
    supabase?: SupabaseClient | null;
  }
): Promise<NextResponse | null> {
  try {
    const ip = getClientIp(request);
    if (isTrustedIp(ip)) return null;

    const url = new URL(request.url);
    const endpoint = url.pathname;
    const method = request.method.toUpperCase();
    const userAgent = request.headers.get("user-agent");
    const supabase = resolveClient(opts?.supabase);

    if (supabase && (await isIpBlockedCached(supabase, ip))) {
      return NextResponse.json(
        { ok: false, error: "Forbidden — your IP address has been blocked." },
        { status: 403 }
      );
    }

    const rate = checkDdosRate(ip);
    if (rate.exceeded) {
      void recordSecurityAlert(
        {
          severity: rate.count >= rate.limit * 2 ? "critical" : "high",
          alertType: "ddos",
          sourceIp: ip,
          endpoint,
          method,
          userAgent,
          userId: opts?.userId ?? null,
          details: `Rate burst exceeded threshold: ${rate.count} requests/min (limit ${rate.limit}/min).`,
          rawPayloadForHash: `ddos:${ip}:${endpoint}`,
        },
        supabase
      );
      return NextResponse.json(
        { ok: false, error: "Too many requests — please slow down." },
        { status: 429, headers: { "Retry-After": "60" } }
      );
    }

    const queryObj = Object.fromEntries(url.searchParams.entries());
    const match =
      inspectStringPayloads(queryObj, "query") ??
      (opts?.body !== undefined ? inspectStringPayloads(opts.body, "body") : null);

    if (match) {
      void recordSecurityAlert(
        {
          severity: match.severity,
          alertType: match.alertType,
          sourceIp: ip,
          endpoint,
          method,
          userAgent,
          userId: opts?.userId ?? null,
          details: `Rule=${match.rule} | ${match.snippet}`,
          rawPayloadForHash: `${match.alertType}:${match.rule}:${match.snippet}`,
        },
        supabase
      );
    }

    return null;
  } catch {
    return null;
  }
}
