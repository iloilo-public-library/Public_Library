import type { SupabaseClient } from "@supabase/supabase-js";
import {
  nextMonotonicUtcIso,
  recordErrorLog,
  scrubAuditText,
} from "@/lib/audit/error-logger";
import { logger } from "@/lib/logger";

export type DataClassificationTier =
  | "Public"
  | "Internal"
  | "Confidential"
  | "Restricted/PII";

export const DATA_CLASSIFICATION_REGISTRY: Readonly<
  Record<
    string,
    { tier: DataClassificationTier; fields: readonly string[]; encryptedAtRest: boolean }
  >
> = {
  books_catalog: {
    tier: "Public",
    fields: ["title", "author", "isbn", "call_number", "category", "publisher"],
    encryptedAtRest: false,
  },
  circulation_inventory: {
    tier: "Internal",
    fields: ["book_inventory", "book_copies", "library_holidays", "audit_details"],
    encryptedAtRest: false,
  },
  patron_circulation_records: {
    tier: "Confidential",
    fields: ["library_cards", "library_card_books", "book_returns", "fine_payments"],
    encryptedAtRest: false,
  },
  patron_identity_pii: {
    tier: "Restricted/PII",
    fields: [
      "email_display",
      "firstname",
      "lastname",
      "phone_number",
      "address",
      "valid_id_path",
      "office_phone",
    ],
    encryptedAtRest: true,
  },
  auth_credentials: {
    tier: "Restricted/PII",
    fields: ["password", "otp_code", "pin_code", "reset_token", "session_token"],
    encryptedAtRest: true,
  },
};

export interface AuditEventInput {
  action: string;
  resource: string;
  actorId?: number | string | null;
  targetId?: string | number | null;
  actorEmail?: string;
  actorRole: string;
  route?: string;
  method?: string;
  details?: string;
}

export function scrubSensitiveDetails(details: string | undefined): string {
  if (!details) return "";
  return scrubAuditText(details).slice(0, 1000);
}

export async function recordAuditEvent(
  event: AuditEventInput,
  supabase?: SupabaseClient
): Promise<void> {
  const nowIso = nextMonotonicUtcIso();
  const actorTag =
    event.actorId !== undefined && event.actorId !== null
      ? `actor_id=${event.actorId}`
      : event.actorEmail
        ? `actor=${scrubAuditText(event.actorEmail)}`
        : "actor=system";
  const targetTag =
    event.targetId !== undefined && event.targetId !== null
      ? `target_id=${event.targetId}`
      : "target_id=none";

  const summary = `Audit [${event.actorRole}] ${event.action} ${event.resource}${
    event.targetId !== undefined && event.targetId !== null ? ` #${event.targetId}` : ""
  }`;

  const safeExtra = scrubSensitiveDetails(event.details);
  const fullDetails = [actorTag, targetTag, `at=${nowIso}`, safeExtra]
    .filter(Boolean)
    .join(" | ");

  logger.info(summary, {
    action: event.action,
    resource: event.resource,
    actorId: event.actorId ?? null,
    targetId: event.targetId ?? null,
    actorRole: event.actorRole,
    timestamp: nowIso,
  });

  await recordErrorLog(
    {
      level: "info",
      source: "API",
      route: event.route ?? `/api/admin/data?resource=${event.resource}`,
      method: event.method ?? "POST",
      status_code: 200,
      message: summary,
      details: fullDetails,
      user_email:
        event.actorId !== undefined && event.actorId !== null
          ? `user#${event.actorId}`
          : event.actorEmail ?? "",
    },
    supabase
  );
}
