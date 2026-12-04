export type SecurityAlertSeverity = "low" | "medium" | "high" | "critical";
export type SecurityAlertType =
  | "brute_force"
  | "sql_injection"
  | "xss"
  | "ddos"
  | "other";
export type SecurityAlertStatus =
  | "new"
  | "reviewed"
  | "resolved"
  | "false_positive";
export type SecurityNotifiedState = "pending" | "sent" | "failed";

export interface DetectionMatch {
  alertType: "sql_injection" | "xss";
  severity: SecurityAlertSeverity;
  field: string;
  rule: string;
  snippet: string;
}

const SENSITIVE_KEY_RE =
  /pass(word|phrase)?|token|secret|pin(_code)?|otp(_code)?|cookie|auth(orization)?|api[_-]?key|session/i;

const BEARER_OR_SECRET_VAL_RE =
  /\b(Bearer\s+[A-Za-z0-9\-._~+/]+=*|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|gAAAAAB[A-Za-z0-9_-]{16,})\b/gi;

const SQLI_PATTERNS: ReadonlyArray<{ rule: string; re: RegExp; severity: SecurityAlertSeverity }> = [
  {
    rule: "union_select",
    re: /\bunion\s+(?:all\s+)?select\b/i,
    severity: "high",
  },
  {
    rule: "tautology_or_eq",
    re: /(?:'|"|%27|%22)\s*(?:or|and)\s+(?:\d+\s*=\s*\d+|'[^']*'\s*=\s*'[^']*'|true|false)\b/i,
    severity: "high",
  },
  {
    rule: "stacked_query_ddl",
    re: /;\s*(?:drop|truncate|alter|delete|insert|update|exec(?:ute)?)\b/i,
    severity: "critical",
  },
  {
    rule: "time_based_sleep",
    re: /\b(?:sleep|benchmark|pg_sleep)\s*\(\s*\d+/i,
    severity: "high",
  },
  {
    rule: "waitfor_delay",
    re: /\bwaitfor\s+delay\s+'/i,
    severity: "high",
  },
  {
    rule: "info_schema_probe",
    re: /\binformation_schema\.(?:tables|columns|schemata)\b/i,
    severity: "high",
  },
  {
    rule: "sql_comment_probe",
    re: /(?:'|"|%27)\s*(?:--|#|\/\*)/i,
    severity: "medium",
  },
];

const XSS_PATTERNS: ReadonlyArray<{ rule: string; re: RegExp; severity: SecurityAlertSeverity }> = [
  {
    rule: "script_tag",
    re: /<\s*\/?\s*script\b/i,
    severity: "high",
  },
  {
    rule: "encoded_script_tag",
    re: /(?:%3c|&lt;|&#0*60;|&#x0*3c;)\s*\/?\s*script\b/i,
    severity: "high",
  },
  {
    rule: "event_handler",
    re: /\bon(?:error|load|click|mouseover|focus|mouseenter|submit|toggle|animationstart)\s*=/i,
    severity: "medium",
  },
  {
    rule: "javascript_uri",
    re: /\b(?:javascript|vbscript)\s*:/i,
    severity: "high",
  },
  {
    rule: "encoded_javascript_uri",
    re: /\bjavascript\s*(?:%3a|&#0*58;|&#x0*3a;)/i,
    severity: "high",
  },
  {
    rule: "dangerous_embed_tag",
    re: /(?:<|%3c|&lt;)\s*(?:iframe|object|embed|svg)\b[^>]*(?:onload|onerror|srcdoc|data\s*:)/i,
    severity: "high",
  },
];

export function sanitizeSnippet(raw: string, maxLen = 240): string {
  if (!raw) return "";
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(BEARER_OR_SECRET_VAL_RE, "[REDACTED]")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1)}…`;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function collectInspectableStrings(
  input: unknown,
  pathPrefix = "body",
  out: Array<{ field: string; value: string }> = [],
  depth = 0
): Array<{ field: string; value: string }> {
  if (depth > 5 || out.length >= 64 || input === null || input === undefined) {
    return out;
  }
  if (typeof input === "string") {
    if (input.length > 0) {
      out.push({ field: pathPrefix, value: input.slice(0, 2000) });
    }
    return out;
  }
  if (typeof input === "number" || typeof input === "boolean") {
    return out;
  }
  if (Array.isArray(input)) {
    for (let i = 0; i < Math.min(input.length, 25); i += 1) {
      collectInspectableStrings(input[i], `${pathPrefix}[${i}]`, out, depth + 1);
    }
    return out;
  }
  if (typeof input === "object") {
    for (const [key, val] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(key)) {
        continue;
      }
      collectInspectableStrings(val, `${pathPrefix}.${key}`, out, depth + 1);
    }
  }
  return out;
}

export function detectSqlInjection(
  input: unknown,
  sourceLabel = "input"
): DetectionMatch | null {
  const entries = collectInspectableStrings(input, sourceLabel);
  for (const { field, value } of entries) {
    const candidates = [value, safeDecode(value)];
    for (const candidate of candidates) {
      for (const pattern of SQLI_PATTERNS) {
        if (pattern.re.test(candidate)) {
          return {
            alertType: "sql_injection",
            severity: pattern.severity,
            field,
            rule: pattern.rule,
            snippet: sanitizeSnippet(`${field}: ${candidate}`),
          };
        }
      }
    }
  }
  return null;
}

export function detectXss(
  input: unknown,
  sourceLabel = "input"
): DetectionMatch | null {
  const entries = collectInspectableStrings(input, sourceLabel);
  for (const { field, value } of entries) {
    const candidates = [value, safeDecode(value)];
    for (const candidate of candidates) {
      for (const pattern of XSS_PATTERNS) {
        if (pattern.re.test(candidate)) {
          return {
            alertType: "xss",
            severity: pattern.severity,
            field,
            rule: pattern.rule,
            snippet: sanitizeSnippet(`${field}: ${candidate}`),
          };
        }
      }
    }
  }
  return null;
}

export function inspectStringPayloads(
  input: unknown,
  sourceLabel = "input"
): DetectionMatch | null {
  return detectSqlInjection(input, sourceLabel) ?? detectXss(input, sourceLabel);
}

function parsePositiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function getBruteForceThresholds(): {
  medium: number;
  high: number;
  critical: number;
} {
  return {
    medium: parsePositiveIntEnv("SECURITY_BF_MEDIUM", 5),
    high: parsePositiveIntEnv("SECURITY_BF_HIGH", 15),
    critical: parsePositiveIntEnv("SECURITY_BF_CRITICAL", 40),
  };
}

export function evaluateBruteForceSeverity(
  attemptCount: number
): SecurityAlertSeverity | null {
  const { medium, high, critical } = getBruteForceThresholds();
  if (attemptCount >= critical) return "critical";
  if (attemptCount >= high) return "high";
  if (attemptCount >= medium) return "medium";
  return null;
}

export function getTrustedIps(): Set<string> {
  const raw = process.env.SECURITY_TRUSTED_IPS?.trim() || "";
  if (!raw) return new Set();
  return new Set(
    raw
      .split(",")
      .map((ip) => ip.trim().toLowerCase())
      .filter(Boolean)
  );
}

export function isTrustedIp(ip: string | null | undefined): boolean {
  if (!ip) return false;
  const normalized = ip.trim().toLowerCase();
  if (!normalized || normalized === "unknown") return false;
  return getTrustedIps().has(normalized);
}

interface GlobalWithSecurityCounters {
  __icplDdosWindows?: Map<string, number[]>;
  __icplBruteForceWindows?: Map<string, number[]>;
}

const g = globalThis as unknown as GlobalWithSecurityCounters;

function getDdosStore(): Map<string, number[]> {
  if (!g.__icplDdosWindows) {
    g.__icplDdosWindows = new Map<string, number[]>();
  }
  return g.__icplDdosWindows;
}

function getBruteForceStore(): Map<string, number[]> {
  if (!g.__icplBruteForceWindows) {
    g.__icplBruteForceWindows = new Map<string, number[]>();
  }
  return g.__icplBruteForceWindows;
}

export function getDdosRpmThreshold(): number {
  return parsePositiveIntEnv("SECURITY_DDOS_RPM", 120);
}

export function checkDdosRate(
  ip: string,
  nowMs = Date.now()
): { exceeded: boolean; count: number; limit: number } {
  const limit = getDdosRpmThreshold();
  if (!ip || ip === "unknown" || isTrustedIp(ip)) {
    return { exceeded: false, count: 0, limit };
  }

  const store = getDdosStore();
  const windowMs = 60_000;
  const cutoff = nowMs - windowMs;

  if (store.size > 5000) {
    for (const [key, timestamps] of store.entries()) {
      const recent = timestamps.filter((t) => t > cutoff);
      if (recent.length === 0) store.delete(key);
      else store.set(key, recent);
    }
  }

  const prev = store.get(ip) ?? [];
  const recent = prev.filter((t) => t > cutoff);
  recent.push(nowMs);
  store.set(ip, recent);

  return {
    exceeded: recent.length > limit,
    count: recent.length,
    limit,
  };
}

export function recordSlidingBruteForceHit(
  key: string,
  windowMs = 15 * 60_000,
  nowMs = Date.now()
): number {
  const store = getBruteForceStore();
  const cutoff = nowMs - windowMs;

  if (store.size > 5000) {
    for (const [k, timestamps] of store.entries()) {
      const recent = timestamps.filter((t) => t > cutoff);
      if (recent.length === 0) store.delete(k);
      else store.set(k, recent);
    }
  }

  const prev = store.get(key) ?? [];
  const recent = prev.filter((t) => t > cutoff);
  recent.push(nowMs);
  store.set(key, recent);
  return recent.length;
}

export function resetSecurityDetectorWindows(): void {
  g.__icplDdosWindows?.clear();
  g.__icplBruteForceWindows?.clear();
}

export function severityRank(severity: SecurityAlertSeverity): number {
  if (severity === "critical") return 4;
  if (severity === "high") return 3;
  if (severity === "medium") return 2;
  return 1;
}

export function normalizeClientIp(raw: string): string {
  let ip = raw.trim();
  if (!ip) return "unknown";
  if (ip.toLowerCase().startsWith("::ffff:")) {
    ip = ip.slice(7);
  }
  if (ip === "::1" || ip === "0:0:0:0:0:0:0:1") {
    return "127.0.0.1";
  }
  return ip.slice(0, 64);
}
