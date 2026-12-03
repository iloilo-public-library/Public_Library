import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import nodemailer from "nodemailer";
import {
  isSmtpConfigured,
  resetSmtpTransporterCache,
  sendBackupAlertEmail,
  sendEmail,
  verifySmtpConnection,
} from "@/lib/email";
import { runSupabaseBackup, shouldSendBackupAlert } from "@/lib/jobs/backup";
import { logger } from "@/lib/logger";

function createBackupMockSupabase() {
  const insertedLogs: Array<Record<string, unknown>> = [];
  let nextLogId = 200;

  const client = {
    from(table: string) {
      let insertPayload: Record<string, unknown> | null = null;
      const chain: Record<string, unknown> = {
        select: vi.fn(() => chain),
        limit: vi.fn(async () => ({
          data: table === "books" ? [{ id: 1, title: "Test Book" }] : [],
          error: null,
        })),
        insert: vi.fn((payload: Record<string, unknown>) => {
          insertPayload = payload;
          return chain;
        }),
        single: vi.fn(async () => {
          if (table === "backup_logs" && insertPayload) {
            const row = {
              id: ++nextLogId,
              created_at: "2026-12-03T05:00:00.000Z",
              ...insertPayload,
            };
            insertedLogs.push(row);
            return { data: row, error: null };
          }
          return { data: null, error: null };
        }),
      };
      return chain;
    },
  };

  return { client, insertedLogs };
}

describe("SMTP Email Transport & Backup Alerts", () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    resetSmtpTransporterCache();
    process.env = { ...originalEnv };
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_PORT;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASSWORD;
    delete process.env.SMTP_FROM;
    delete process.env.ALERT_RECIPIENT;
    delete process.env.BACKUP_ALERT_ON_SUCCESS;
    delete process.env.RESEND_API_KEY;
    delete process.env.RESEND_FROM;
    delete process.env.DROPBOX_APP_KEY;
    delete process.env.DROPBOX_APP_SECRET;
    delete process.env.DROPBOX_REFRESH_TOKEN;
  });

  afterEach(() => {
    resetSmtpTransporterCache();
    globalThis.fetch = originalFetch;
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("delivers email via Nodemailer SMTP when SMTP_* env vars are configured", async () => {
    process.env.SMTP_HOST = "smtp.gmail.com";
    process.env.SMTP_PORT = "587";
    process.env.SMTP_USER = "library-alerts@example.com";
    process.env.SMTP_PASSWORD = "abcdefghijklmnop";

    expect(isSmtpConfigured()).toBe(true);

    const sendMail = vi.fn().mockResolvedValue({ messageId: "<msg-1@example.com>" });
    const verify = vi.fn().mockResolvedValue(true);
    const close = vi.fn();
    const createTransportSpy = vi
      .spyOn(nodemailer, "createTransport")
      .mockReturnValue({ sendMail, verify, close } as never);
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy;

    const verifyRes = await verifySmtpConnection();
    expect(verifyRes.ok).toBe(true);
    expect(verify).toHaveBeenCalledTimes(1);

    const ok = await sendEmail({
      to: "admin@example.com",
      subject: "Test SMTP Subject",
      html: "<p>Hello</p>",
      text: "Hello",
    });

    expect(ok).toBe(true);
    expect(createTransportSpy).toHaveBeenCalledTimes(1);
    expect(createTransportSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        host: "smtp.gmail.com",
        port: 587,
        secure: false,
        requireTLS: true,
        auth: {
          user: "library-alerts@example.com",
          pass: "abcdefghijklmnop",
        },
      })
    );
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: "Iloilo City Public Library <library-alerts@example.com>",
        to: "admin@example.com",
        subject: "Test SMTP Subject",
      })
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("falls back to Resend when SMTP fails and RESEND_API_KEY is set, scrubbing PII from logs", async () => {
    process.env.SMTP_HOST = "smtp.gmail.com";
    process.env.SMTP_PORT = "587";
    process.env.SMTP_USER = "sender.secret@example.com";
    process.env.SMTP_PASSWORD = "supersecretapppw";
    process.env.RESEND_API_KEY = "re_fallback_test_key";

    const sendMail = vi
      .fn()
      .mockRejectedValue(
        Object.assign(
          new Error("535 auth failed for sender.secret@example.com password=supersecretapppw"),
          { responseCode: 535 }
        )
      );
    vi.spyOn(nodemailer, "createTransport").mockReturnValue({
      sendMail,
      verify: vi.fn(),
      close: vi.fn(),
    } as never);

    const errSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
    vi.spyOn(logger, "warn").mockImplementation(() => {});
    vi.spyOn(logger, "info").mockImplementation(() => {});

    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: "re_1" }), { status: 200 }));
    globalThis.fetch = fetchMock;

    const ok = await sendEmail({
      to: "private.patron@example.com",
      subject: "Fallback Verification",
      html: "<p>Hi</p>",
    });

    expect(ok).toBe(true);
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const logged = JSON.stringify(errSpy.mock.calls);
    expect(logged).not.toContain("private.patron@example.com");
    expect(logged).not.toContain("sender.secret@example.com");
    expect(logged).not.toContain("supersecretapppw");
  });

  it("returns false when SMTP fails and RESEND_API_KEY is unset", async () => {
    process.env.SMTP_HOST = "smtp.gmail.com";
    process.env.SMTP_PORT = "587";
    process.env.SMTP_USER = "sender@example.com";
    process.env.SMTP_PASSWORD = "badpassword12345";

    vi.spyOn(nodemailer, "createTransport").mockReturnValue({
      sendMail: vi.fn().mockRejectedValue(new Error("Connection refused")),
      verify: vi.fn(),
      close: vi.fn(),
    } as never);
    vi.spyOn(logger, "error").mockImplementation(() => {});

    const ok = await sendEmail({
      to: "recipient@example.com",
      subject: "No Fallback Test",
      html: "<p>Body</p>",
    });

    expect(ok).toBe(false);
  });

  it("evaluates backup alert policy for failures and optional completion summaries", () => {
    expect(shouldSendBackupAlert("failed", { backupType: "scheduled" })).toBe(true);
    expect(shouldSendBackupAlert("failed", { backupType: "manual" })).toBe(true);
    expect(shouldSendBackupAlert("success", { backupType: "manual" })).toBe(true);
    expect(shouldSendBackupAlert("success", { backupType: "scheduled" })).toBe(false);

    process.env.BACKUP_ALERT_ON_SUCCESS = "true";
    expect(shouldSendBackupAlert("success", { backupType: "scheduled" })).toBe(true);

    process.env.BACKUP_ALERT_ON_SUCCESS = "false";
    expect(shouldSendBackupAlert("success", { backupType: "manual" })).toBe(false);
    expect(shouldSendBackupAlert("success", { backupType: "scheduled", notifyOnSuccess: true })).toBe(true);
  });

  it("sends failure alert on backup error and escapes HTML / redacts credentials", async () => {
    process.env.SMTP_HOST = "smtp.gmail.com";
    process.env.SMTP_PORT = "587";
    process.env.SMTP_USER = "alerts@example.com";
    process.env.SMTP_PASSWORD = "abcdefghijklmnop";
    process.env.ALERT_RECIPIENT = "ops@example.com";

    const sendMail = vi.fn().mockResolvedValue({ messageId: "<alert-1>" });
    vi.spyOn(nodemailer, "createTransport").mockReturnValue({
      sendMail,
      verify: vi.fn(),
      close: vi.fn(),
    } as never);

    const ok = await sendBackupAlertEmail({
      status: "failed",
      backupType: "scheduled",
      scope: "<script>alert(1)</script> Snapshot",
      fileName: "supabase_backup_test.json.gz",
      fileSizeBytes: 0,
      errorMessage: "Upload error token=secret123 for admin@example.com",
    });

    expect(ok).toBe(true);
    expect(sendMail).toHaveBeenCalledTimes(1);
    const mailArg = sendMail.mock.calls[0][0] as { subject: string; html: string; text: string };
    expect(mailArg.subject).toContain("[ALERT] Backup Failed");
    expect(mailArg.html).not.toContain("<script>");
    expect(mailArg.html).toContain("&lt;script&gt;");
    expect(mailArg.html).not.toContain("secret123");
    expect(mailArg.html).not.toContain("admin@example.com");
  });

  it("sends backup failure alert via runSupabaseBackup when Dropbox is unconfigured and never throws when alert dispatch errors", async () => {
    const { client, insertedLogs } = createBackupMockSupabase();
    const alertSpy = vi.fn().mockRejectedValue(new Error("SMTP socket closed"));
    vi.spyOn(logger, "error").mockImplementation(() => {});

    // Case 1: Dropbox unconfigured -> backup fails, failure alert is called, SMTP throw is swallowed
    const failRes = await runSupabaseBackup(client as never, {
      backupType: "scheduled",
      scope: "Scheduled Snapshot",
      sendAlertFn: alertSpy,
    });

    expect(failRes.ok).toBe(false);
    expect(insertedLogs).toHaveLength(1);
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(alertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "failed",
        backupType: "scheduled",
      })
    );

    // Case 2: Dropbox upload succeeds, manual backup triggers summary, SMTP throw NEVER fails backup result
    alertSpy.mockClear();
    process.env.DROPBOX_APP_KEY = "key";
    process.env.DROPBOX_APP_SECRET = "secret";
    process.env.DROPBOX_REFRESH_TOKEN = "refresh";

    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      if (String(url).includes("/oauth2/token")) {
        return new Response(JSON.stringify({ access_token: "tok", expires_in: 14400 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ id: "file_1" }), { status: 200 });
    });

    const okRes = await runSupabaseBackup(client as never, {
      backupType: "manual",
      scope: "Manual Snapshot",
      sendAlertFn: alertSpy,
    });

    expect(okRes.ok).toBe(true);
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(alertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "success",
        backupType: "manual",
      })
    );
  });
});
