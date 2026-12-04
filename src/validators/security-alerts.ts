import { z } from "zod";

export const ALERT_SEVERITIES = ["low", "medium", "high", "critical"] as const;
export const ALERT_TYPES = [
  "brute_force",
  "sql_injection",
  "xss",
  "ddos",
  "other",
] as const;
export const ALERT_STATUSES = [
  "new",
  "reviewed",
  "resolved",
  "false_positive",
] as const;

export const listSecurityAlertsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(120).default(""),
  alert_type: z.enum(["all", ...ALERT_TYPES]).default("all"),
  severity: z.enum(["all", ...ALERT_SEVERITIES]).default("all"),
  status: z.enum(["all", ...ALERT_STATUSES]).default("all"),
});

export type ListSecurityAlertsQuery = z.infer<typeof listSecurityAlertsQuerySchema>;

export const alertIdParamSchema = z.coerce.number().int().positive();

export const patchSecurityAlertSchema = z
  .object({
    status: z.enum(["reviewed", "resolved", "false_positive"]),
    resolution_note: z.string().trim().max(1000).optional().nullable(),
  })
  .strict();

export type PatchSecurityAlertInput = z.infer<typeof patchSecurityAlertSchema>;

const IP_STRING_SCHEMA = z
  .string()
  .trim()
  .min(3, "IP address is required.")
  .max(45, "IP address is too long.")
  .regex(/^[0-9a-fA-F.:]+$/, "Invalid IPv4 or IPv6 address format.");

export const blockIpSchema = z
  .object({
    ip: IP_STRING_SCHEMA.optional(),
    reason: z.string().trim().max(255).optional().nullable(),
    expires_in_hours: z.number().int().min(1).max(24 * 365).optional().nullable(),
  })
  .strict();

export type BlockIpInput = z.infer<typeof blockIpSchema>;

export const manualBlockIpSchema = z
  .object({
    ip: IP_STRING_SCHEMA,
    reason: z.string().trim().max(255).optional().nullable(),
    expires_in_hours: z.number().int().min(1).max(24 * 365).optional().nullable(),
  })
  .strict();

export const unblockIpSchema = z
  .object({
    ip: IP_STRING_SCHEMA,
  })
  .strict();
