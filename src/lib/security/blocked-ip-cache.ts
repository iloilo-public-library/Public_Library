import type { SupabaseClient } from "@supabase/supabase-js";
import { isTrustedIp } from "@/lib/security/detector";

const CACHE_TTL_MS = 30_000;

interface CachedBlockedIps {
  entries: Map<string, number | null>; // ip -> expiresAtMs or null for permanent
  fetchedAtMs: number;
}

interface GlobalWithBlockedIpCache {
  __icplBlockedIpCache?: CachedBlockedIps | null;
  __icplBlockedIpInFlight?: Promise<Map<string, number | null>> | null;
}

const g = globalThis as unknown as GlobalWithBlockedIpCache;

export function invalidateBlockedIpCache(): void {
  g.__icplBlockedIpCache = null;
  g.__icplBlockedIpInFlight = null;
}

async function loadBlockedIps(
  supabase: SupabaseClient
): Promise<Map<string, number | null>> {
  const { data, error } = await supabase
    .from("blocked_ips")
    .select("ip, expires_at")
    .limit(5000);

  if (error || !Array.isArray(data)) {
    return g.__icplBlockedIpCache?.entries ?? new Map();
  }

  const map = new Map<string, number | null>();
  const nowMs = Date.now();
  for (const row of data) {
    const ip = typeof row.ip === "string" ? row.ip.trim().toLowerCase() : "";
    if (!ip) continue;
    const expRaw = row.expires_at ? Date.parse(String(row.expires_at)) : null;
    if (expRaw !== null && !Number.isNaN(expRaw) && expRaw <= nowMs) {
      continue;
    }
    map.set(ip, expRaw !== null && !Number.isNaN(expRaw) ? expRaw : null);
  }

  g.__icplBlockedIpCache = {
    entries: map,
    fetchedAtMs: nowMs,
  };
  return map;
}

export async function isIpBlockedCached(
  supabase: SupabaseClient,
  ip: string | null | undefined
): Promise<boolean> {
  if (!ip) return false;
  const normalized = ip.trim().toLowerCase();
  if (!normalized || normalized === "unknown" || isTrustedIp(normalized)) {
    return false;
  }

  const nowMs = Date.now();
  const cached = g.__icplBlockedIpCache;
  let entries: Map<string, number | null>;

  if (cached && nowMs - cached.fetchedAtMs < CACHE_TTL_MS) {
    entries = cached.entries;
  } else if (g.__icplBlockedIpInFlight) {
    entries = await g.__icplBlockedIpInFlight;
  } else {
    const pending = loadBlockedIps(supabase).finally(() => {
      if (g.__icplBlockedIpInFlight === pending) {
        g.__icplBlockedIpInFlight = null;
      }
    });
    g.__icplBlockedIpInFlight = pending;
    entries = await pending;
  }

  if (!entries.has(normalized)) return false;
  const exp = entries.get(normalized);
  if (exp !== null && exp !== undefined && exp <= nowMs) {
    entries.delete(normalized);
    return false;
  }
  return true;
}
