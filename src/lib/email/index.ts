import crypto from "node:crypto";
import nodemailer, { type Transporter } from "nodemailer";
import { logger } from "@/lib/logger";

const RESEND_URL = "https://api.resend.com/emails";
const DEFAULT_SMTP_PORT = 587;
const EMAIL_ADDRESS_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const SECRET_KV_RE =
  /\b(password|smtp_password|token|refresh_token|secret|api_key|authorization)\s*[=:]\s*\S+/gi;

export interface SendEmailInput {
  to: string;
  subject: string;
  html: string;
  text?: string;
}

interface SmtpConfig {
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
  fingerprint: string;
}

let cachedTransporter: { fingerprint: string; transporter: Transporter } | null = null;

function scrubLogText(value: string): string {
  if (!value) return "";
  return value
    .replace(SECRET_KV_RE, "$1=[REDACTED]")
    .replace(EMAIL_ADDRESS_RE, "[REDACTED_EMAIL]");
}

function getSmtpConfig(): SmtpConfig | null {
  const host = process.env.SMTP_HOST?.trim() || "";
  const user = process.env.SMTP_USER?.trim() || "";
  const pass = process.env.SMTP_PASSWORD?.trim() || "";
  if (!host || !user || !pass) {
    return null;
  }

  const rawPort = Number.parseInt(process.env.SMTP_PORT?.trim() || String(DEFAULT_SMTP_PORT), 10);
  const port =
    Number.isFinite(rawPort) && rawPort > 0 && rawPort <= 65535 ? rawPort : DEFAULT_SMTP_PORT;

  const customFrom = process.env.SMTP_FROM?.trim() || "";
  const from = customFrom || `Iloilo City Public Library <${user}>`;

  const fingerprint = crypto
    .createHash("sha256")
    .update(`${host}|${port}|${user}|${pass}|${from}`)
    .digest("hex");

  return { host, port, user, pass, from, fingerprint };
}

export function isSmtpConfigured(): boolean {
  return getSmtpConfig() !== null;
}

export function resetSmtpTransporterCache(): void {
  if (cachedTransporter) {
    try {
      cachedTransporter.transporter.close();
    } catch {
      // Ignore close errors during reset
    }
    cachedTransporter = null;
  }
}

function getOrCreateSmtpTransporter(cfg: SmtpConfig): Transporter {
  if (cachedTransporter && cachedTransporter.fingerprint === cfg.fingerprint) {
    return cachedTransporter.transporter;
  }

  resetSmtpTransporterCache();

  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.port === 465,
    requireTLS: cfg.port === 587,
    auth: {
      user: cfg.user,
      pass: cfg.pass,
    },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });

  cachedTransporter = { fingerprint: cfg.fingerprint, transporter };
  return transporter;
}

export async function verifySmtpConnection(): Promise<{ ok: boolean; error?: string }> {
  const cfg = getSmtpConfig();
  if (!cfg) {
    return { ok: false, error: "SMTP credentials are not configured." };
  }

  try {
    const transporter = getOrCreateSmtpTransporter(cfg);
    await transporter.verify();
    return { ok: true };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const safeMsg = scrubLogText(rawMsg).slice(0, 240);
    logger.error("SMTP connection verification failed", { error: safeMsg });
    return { ok: false, error: safeMsg };
  }
}

async function sendViaSmtp(
  cfg: SmtpConfig,
  { to, subject, html, text }: SendEmailInput
): Promise<boolean> {
  try {
    const transporter = getOrCreateSmtpTransporter(cfg);
    await transporter.sendMail({
      from: cfg.from,
      to,
      subject,
      html,
      ...(text ? { text } : {}),
    });
    logger.info("Email delivered via SMTP", { subject });
    return true;
  } catch (err) {
    const code =
      err && typeof err === "object" && "responseCode" in err
        ? Number((err as { responseCode?: unknown }).responseCode) || undefined
        : undefined;
    const rawMsg = err instanceof Error ? err.message : String(err);
    logger.error("SMTP email delivery failed", {
      subject,
      ...(code ? { code } : {}),
      error: scrubLogText(rawMsg).slice(0, 300),
    });
    return false;
  }
}

async function sendViaResend(
  apiKey: string,
  { to, subject, html, text }: SendEmailInput
): Promise<boolean> {
  const from = process.env.RESEND_FROM?.trim() || "onboarding@resend.dev";

  try {
    const payload: Record<string, unknown> = {
      from,
      to: [to],
      subject,
      html,
    };
    if (text) payload.text = text;

    const resp = await fetch(RESEND_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    if (resp.ok) {
      logger.info("Email delivered via Resend", { subject });
      return true;
    }

    const errText = await resp.text().catch(() => "");
    logger.error("Resend API returned error", {
      subject,
      status: resp.status,
      body: scrubLogText(errText).slice(0, 300),
    });
    return false;
  } catch (err) {
    logger.error("Email delivery failed", {
      subject,
      error: scrubLogText(err instanceof Error ? err.message : String(err)).slice(0, 300),
    });
    return false;
  }
}

export async function sendEmail(input: SendEmailInput): Promise<boolean> {
  const smtpCfg = getSmtpConfig();
  const resendApiKey = process.env.RESEND_API_KEY?.trim() || "";

  if (!smtpCfg && !resendApiKey) {
    logger.info("Email skipped (dev mode: neither SMTP nor RESEND_API_KEY configured)", {
      subject: input.subject,
    });
    return true;
  }

  if (smtpCfg) {
    const smtpOk = await sendViaSmtp(smtpCfg, input);
    if (smtpOk) {
      return true;
    }
    if (resendApiKey) {
      logger.warn("Falling back to Resend after SMTP delivery failure", {
        subject: input.subject,
      });
      return sendViaResend(resendApiKey, input);
    }
    return false;
  }

  return sendViaResend(resendApiKey, input);
}

function wrapEmailLayout(headerSubtitle: string, bodyHtml: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1.0"/>
</head>
<body style="margin:0;padding:0;background-color:#eef2f7;font-family:'Segoe UI',Tahoma,Geneva,Verdana,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#eef2f7;padding:40px 16px;">
    <tr><td align="center">
      <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:16px;box-shadow:0 8px 32px rgba(0,0,0,0.08);overflow:hidden;max-width:560px;width:100%;">
        <tr>
          <td style="background:linear-gradient(140deg,#0f2d5e 0%,#1a4fae 60%,#2563eb 100%);padding:32px 36px;text-align:center;">
            <h1 style="margin:0;color:#ffffff;font-size:20px;font-weight:700;">Iloilo City Public Library</h1>
            <p style="margin:6px 0 0;color:#93c5fd;font-size:12px;letter-spacing:1.4px;text-transform:uppercase;font-weight:600;">${headerSubtitle}</p>
          </td>
        </tr>
        <tr>
          <td style="padding:32px 36px;color:#1f2937;font-size:15px;line-height:1.6;">
            ${bodyHtml}
          </td>
        </tr>
        <tr>
          <td style="padding:18px 36px;background:#f8fafc;border-top:1px solid #e2e8f0;color:#64748b;font-size:12px;text-align:center;">
            This is an automated security email from Iloilo City Public Library. Do not reply directly.
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

export async function sendPasswordResetEmail(toEmail: string, resetUrl: string): Promise<boolean> {
  const html = wrapEmailLayout(
    "Password Reset Request",
    `<p style="margin:0 0 14px;">We received a request to reset the password for your Iloilo City Public Library account.</p>
     <p style="margin:0 0 22px;">Click the button below to choose a new password. This link expires in <strong>30 minutes</strong>.</p>
     <p style="text-align:center;margin:0 0 22px;">
       <a href="${resetUrl}" style="display:inline-block;background:#1a4fae;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 26px;border-radius:10px;">Reset Password</a>
     </p>
     <p style="margin:0;font-size:13px;color:#64748b;">If you did not request a password reset, you can safely ignore this email.</p>`
  );
  return sendEmail({
    to: toEmail,
    subject: "Reset your Iloilo City Public Library password",
    html,
    text: `Reset your password (valid for 30 minutes): ${resetUrl}`,
  });
}

export async function sendPinResetEmail(toEmail: string, resetUrl: string): Promise<boolean> {
  const html = wrapEmailLayout(
    "Security PIN Reset",
    `<p style="margin:0 0 14px;">We received a request to reset the 6-digit security PIN for your Iloilo City Public Library account.</p>
     <p style="margin:0 0 22px;">Click the button below to set a new 6-digit PIN. This link expires in <strong>30 minutes</strong>.</p>
     <p style="text-align:center;margin:0 0 22px;">
       <a href="${resetUrl}" style="display:inline-block;background:#1a4fae;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 26px;border-radius:10px;">Reset Security PIN</a>
     </p>
     <p style="margin:0;font-size:13px;color:#64748b;">If you did not request a PIN reset, please ignore this email and review your account security.</p>`
  );
  return sendEmail({
    to: toEmail,
    subject: "Reset your Iloilo City Public Library security PIN",
    html,
    text: `Reset your 6-digit security PIN (valid for 30 minutes): ${resetUrl}`,
  });
}

export async function sendOtpEmail(toEmail: string, otp: string): Promise<boolean> {
  const html = wrapEmailLayout(
    "Secure Login Verification",
    `<p style="margin:0 0 14px;">Use the verification code below to complete your sign-in to Iloilo City Public Library:</p>
     <div style="text-align:center;margin:20px 0;">
       <span style="display:inline-block;font-family:monospace;font-size:28px;font-weight:700;letter-spacing:6px;background:#f1f5f9;color:#0f2d5e;padding:14px 28px;border-radius:12px;border:1px solid #cbd5e1;">${otp}</span>
     </div>
     <p style="margin:0;font-size:13px;color:#64748b;">This one-time code expires shortly. Never share it with anyone.</p>`
  );
  return sendEmail({
    to: toEmail,
    subject: "Your Iloilo City Public Library verification code",
    html,
    text: `Your Iloilo City Public Library verification code is: ${otp}`,
  });
}

export interface RegistrationDecisionEmailInput {
  toEmail: string;
  firstname: string;
  approved: boolean;
  note?: string;
  siteUrl?: string;
}

/**
 * Matches `send_registration_decision_email` in `legacy-flask/email_config/email_config.py`.
 * Sends an approval or rejection email when an administrator reviews a `register` account request.
 */
export async function sendRegistrationDecisionEmail({
  toEmail,
  firstname,
  approved,
  note = "",
  siteUrl,
}: RegistrationDecisionEmailInput): Promise<boolean> {
  const cleanEmail = toEmail.trim();
  if (!cleanEmail || !cleanEmail.includes("@")) return false;

  const displayFirst = firstname.trim() || "Member";
  const cleanNote = note.trim();
  const baseUrl =
    siteUrl?.trim() ||
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    "http://localhost:3000";

  const subject = approved
    ? "Registration Approved — Iloilo City Public Library"
    : "Registration Update — Iloilo City Public Library";
  const headline = approved
    ? "Your Registration is Approved!"
    : "Registration Not Approved";
  const badgeColor = approved ? "#48c78e" : "#ff6363";
  const bodyText = approved
    ? `Welcome, ${displayFirst}! Your account has been approved by our admin. You can now log in and start exploring the library.`
    : `Hi ${displayFirst}, we're sorry to inform you that your registration request was reviewed and was not approved at this time.`;
  const noteLabel = approved ? "Admin Note" : "Reason";
  const ctaText = approved ? "Log In Now" : "Visit Our Website";
  const ctaUrl = approved ? `${baseUrl.replace(/\/+$/, "")}/login` : baseUrl;

  const noteBlock =
    cleanNote || !approved
      ? `<div style="margin:0 0 22px;padding:14px 18px;background:#f8fbff;border:1px solid #d0e4f5;border-radius:10px;">
           <div style="font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;margin-bottom:4px;">${noteLabel}</div>
           <div style="font-size:14px;color:#334155;">${cleanNote || "No additional note provided."}</div>
         </div>`
      : "";

  const html = wrapEmailLayout(
    approved ? "Account Approved" : "Registration Update",
    `<h2 style="margin:0 0 12px;color:${badgeColor};font-size:19px;font-weight:700;">${headline}</h2>
     <p style="margin:0 0 18px;">${bodyText}</p>
     ${noteBlock}
     <p style="text-align:center;margin:0;">
       <a href="${ctaUrl}" style="display:inline-block;background:${badgeColor};color:${approved ? "#0d1a24" : "#ffffff"};text-decoration:none;font-weight:700;padding:12px 28px;border-radius:24px;">${ctaText}</a>
     </p>`
  );

  return sendEmail({
    to: cleanEmail,
    subject,
    html,
    text: `${bodyText}${cleanNote ? `\n\n${noteLabel}: ${cleanNote}` : ""}\n\n${ctaUrl}`,
  });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface NewRegistrationAdminNotifyInput {
  adminEmails: string[];
  firstname: string;
  lastname: string;
  applicantEmail: string;
  siteUrl?: string;
}

/**
 * Matches `notify_admins_new_registration` in `legacy-flask/email_config/email_config.py`.
 * Notifies active administrators when a new patron submits a registration request.
 */
export async function notifyAdminsNewRegistration({
  adminEmails,
  firstname,
  lastname,
  applicantEmail,
  siteUrl,
}: NewRegistrationAdminNotifyInput): Promise<void> {
  const recipients = Array.from(
    new Set(
      adminEmails
        .map((e) => e.trim().toLowerCase())
        .filter((e) => e.includes("@"))
    )
  );
  if (recipients.length === 0) return;

  const fullName = `${firstname.trim()} ${lastname.trim()}`.trim() || "New Patron";
  const cleanApplicantEmail = applicantEmail.trim();
  const baseUrl =
    siteUrl?.trim() ||
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    "http://localhost:3000";
  const requestsUrl = `${baseUrl.replace(/\/+$/, "")}/admin/account-requests`;

  const subject = "New Registration Request — Iloilo City Public Library";
  const html = wrapEmailLayout(
    "Admin Notification",
    `<h2 style="margin:0 0 12px;color:#0f2d5e;font-size:18px;font-weight:700;">New Registration Request</h2>
     <p style="margin:0 0 18px;">A new patron has signed up and is waiting for administrator approval:</p>
     <div style="margin:0 0 22px;padding:14px 18px;background:#f8fbff;border:1px solid #d0e4f5;border-radius:10px;">
       <div style="font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;margin-bottom:4px;">Full Name</div>
       <div style="font-size:15px;color:#0f172a;font-weight:600;margin-bottom:12px;">${escapeHtml(fullName)}</div>
       <div style="font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;margin-bottom:4px;">Email</div>
       <div style="font-size:14px;color:#334155;">${escapeHtml(cleanApplicantEmail)}</div>
     </div>
     <p style="text-align:center;margin:0;">
       <a href="${requestsUrl}" style="display:inline-block;background:#1a4fae;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 26px;border-radius:10px;">Review Request</a>
     </p>`
  );

  const text = `New registration request: ${fullName} (${cleanApplicantEmail}). Review at: ${requestsUrl}`;

  await Promise.allSettled(
    recipients.map((to) =>
      sendEmail({
        to,
        subject,
        html,
        text,
      })
    )
  );
}

export interface BackupAlertEmailInput {
  status: "success" | "failed";
  backupType: "manual" | "scheduled";
  scope: string;
  fileName: string;
  fileSizeBytes: number;
  tableCounts?: Record<string, number>;
  errorMessage?: string;
  occurredAt?: string;
  recipientOverride?: string;
}

function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 bytes";
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB (${bytes.toLocaleString("en-US")} bytes)`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB (${bytes.toLocaleString("en-US")} bytes)`;
}

function formatManilaTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return (
      new Intl.DateTimeFormat("en-PH", {
        timeZone: "Asia/Manila",
        year: "numeric",
        month: "short",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: true,
      }).format(date) + " PHT"
    );
  } catch {
    return iso;
  }
}

export async function sendBackupAlertEmail(input: BackupAlertEmailInput): Promise<boolean> {
  const rawRecipients = input.recipientOverride ?? process.env.ALERT_RECIPIENT ?? "";
  const recipients = Array.from(
    new Set(
      rawRecipients
        .split(/[,;]+/)
        .map((r) => r.trim())
        .filter((r) => r.includes("@"))
    )
  );

  if (recipients.length === 0) {
    logger.info("Backup alert email skipped (ALERT_RECIPIENT not configured)", {
      status: input.status,
      backupType: input.backupType,
    });
    return false;
  }

  const isFailed = input.status === "failed";
  const timestampIso = input.occurredAt || new Date().toISOString();
  const timestampLabel = formatManilaTimestamp(timestampIso);
  const typeLabel = input.backupType === "manual" ? "Manual" : "Scheduled";
  const sizeLabel = formatByteSize(input.fileSizeBytes);

  const counts = input.tableCounts ?? {};
  const tableEntries = Object.entries(counts);
  const totalRows = tableEntries.reduce((sum, [, n]) => sum + (Number.isFinite(n) ? n : 0), 0);
  const tableCount = tableEntries.length;

  const safeScope = escapeHtml(input.scope || "Supabase Full Database Snapshot");
  const safeFile = escapeHtml(input.fileName || "unknown");
  const sanitizedError = scrubLogText(input.errorMessage?.trim() || "Unknown backup error.");
  const safeError = escapeHtml(sanitizedError);

  const subject = isFailed
    ? "[ALERT] Backup Failed — Iloilo City Public Library"
    : "Backup Completed — Iloilo City Public Library";

  const accentColor = isFailed ? "#dc2626" : "#15803d";
  const badgeBg = isFailed ? "#fef2f2" : "#f0fdf4";
  const badgeBorder = isFailed ? "#fecaca" : "#bbf7d0";
  const headline = isFailed ? "Database Backup Failed" : "Database Backup Completed";
  const intro = isFailed
    ? "The library database backup job encountered an error and requires attention."
    : "The library database snapshot completed and uploaded to Dropbox successfully.";

  const errorBlock = isFailed
    ? `<div style="margin:0 0 20px;padding:14px 18px;background:#fef2f2;border:1px solid #fecaca;border-radius:10px;">
         <div style="font-size:11px;font-weight:700;color:#991b1b;text-transform:uppercase;margin-bottom:4px;">Failure Reason</div>
         <div style="font-size:14px;color:#7f1d1d;font-family:monospace;word-break:break-word;">${safeError}</div>
       </div>`
    : "";

  const html = wrapEmailLayout(
    isFailed ? "Backup Failure Alert" : "Backup Summary",
    `<div style="display:inline-block;margin:0 0 14px;padding:4px 10px;border-radius:999px;background:${badgeBg};border:1px solid ${badgeBorder};color:${accentColor};font-size:11px;font-weight:700;letter-spacing:0.6px;text-transform:uppercase;">${isFailed ? "Action Required" : "Success"}</div>
     <h2 style="margin:0 0 10px;color:#0f172a;font-size:19px;font-weight:700;">${headline}</h2>
     <p style="margin:0 0 18px;">${intro}</p>
     ${errorBlock}
     <div style="margin:0;padding:16px 18px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;font-size:14px;color:#334155;">
       <p style="margin:0 0 6px;"><strong>Type:</strong> ${typeLabel}</p>
       <p style="margin:0 0 6px;"><strong>Scope:</strong> ${safeScope}</p>
       <p style="margin:0 0 6px;"><strong>Archive:</strong> <span style="font-family:monospace;">${safeFile}</span></p>
       <p style="margin:0 0 6px;"><strong>Size:</strong> ${escapeHtml(sizeLabel)}</p>
       ${tableCount > 0 ? `<p style="margin:0 0 6px;"><strong>Records:</strong> ${totalRows.toLocaleString("en-US")} rows across ${tableCount} tables</p>` : ""}
       <p style="margin:0;"><strong>Timestamp:</strong> ${escapeHtml(timestampLabel)}</p>
     </div>`
  );

  const textLines = [
    `${headline} (${typeLabel})`,
    `Scope: ${input.scope || "Supabase Full Database Snapshot"}`,
    `Archive: ${input.fileName || "unknown"}`,
    `Size: ${sizeLabel}`,
    ...(tableCount > 0 ? [`Records: ${totalRows} rows across ${tableCount} tables`] : []),
    `Timestamp: ${timestampLabel} (${timestampIso})`,
    ...(isFailed ? ["", `Reason: ${sanitizedError}`] : []),
  ];

  const results = await Promise.allSettled(
    recipients.map((to) =>
      sendEmail({
        to,
        subject,
        html,
        text: textLines.join("\n"),
      })
    )
  );

  return results.some((r) => r.status === "fulfilled" && r.value === true);
}
