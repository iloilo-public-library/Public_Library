import { NextResponse } from "next/server";
import { LIBRARY_INFO } from "@/config/library-info";
import { recordAuditEvent } from "@/lib/audit/audit-logger";
import {
  ASSISTANT_GREETING,
  ASSISTANT_MAIN_OPTIONS,
  getAssistantNode,
  matchAssistantMessage,
  type AssistantOptionKey,
} from "@/lib/assistant/content";
import { enforceRateLimit } from "@/lib/auth/rate-limit";
import { requireRole } from "@/lib/auth/rbac";
import { CIRCULATION_POLICY } from "@/lib/circulation/policy";
import { sendEmail } from "@/lib/email";
import { AppError, RateLimitError, toErrorResponse } from "@/lib/errors";
import { createSupabaseServerClient, getSupabaseSecretKey } from "@/lib/supabase/server";
import { getMemberBorrowedBooks } from "@/repositories/member";
import { assistantRequestSchema } from "@/validators/user";

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function sanitizeEscalationMessage(raw: string): string {
  // Strip any accidental credential-like strings before forwarding to staff email.
  return raw
    .replace(/gAAAAAB[A-Za-z0-9_-]{10,}/g, "[redacted]")
    .replace(/\bBearer\s+[A-Za-z0-9._-]{10,}/gi, "[redacted]")
    .replace(/\b(password|passcode|pin|token)\s*[:=]\s*\S+/gi, "$1=[redacted]")
    .trim();
}

export async function POST(request: Request) {
  let session;
  try {
    session = await requireRole(["user"], "Forbidden — member access required.");
  } catch (err) {
    return toErrorResponse(err);
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = assistantRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return toErrorResponse(parsed.error);
  }

  const supabase = getSupabaseSecretKey() ? createSupabaseServerClient(true) : null;
  const { option, message, escalate, category } = parsed.data;

  // Escalation flow: "Technical Support" or "Other Concerns" -> staff email (max 3/hr)
  if (escalate) {
    try {
      await enforceRateLimit(
        {
          scope: "user_assistant_escalate",
          identifier: `user:${session.userId}`,
          maxAttempts: 3,
          windowSeconds: 3600,
        },
        supabase
      );
    } catch (err) {
      if (err instanceof RateLimitError) {
        return NextResponse.json(
          { ok: false, error: err.message },
          { status: 429, headers: { "Retry-After": String(err.retryAfterSec) } }
        );
      }
      throw err;
    }

    const topicLabel = category === "support" ? "Technical Support" : "Other Concerns";
    const safeMessage = sanitizeEscalationMessage(message ?? "");
    const staffEmail = process.env.STAFF_SUPPORT_EMAIL?.trim() || LIBRARY_INFO.email;

    const sent = await sendEmail({
      to: staffEmail,
      subject: `[ICPL Member Inquiry] ${topicLabel} — Member #${session.userId}`,
      html: `<p><strong>Category:</strong> ${escapeHtml(topicLabel)}</p>
             <p><strong>Member ID:</strong> #${session.userId}</p>
             <p><strong>Message:</strong></p>
             <p style="white-space:pre-wrap;">${escapeHtml(safeMessage)}</p>`,
      text: `Category: ${topicLabel}\nMember ID: #${session.userId}\n\nMessage:\n${safeMessage}`,
    });

    if (!sent) {
      return NextResponse.json(
        { ok: false, error: "Unable to send your message right now. Please try again later." },
        { status: 502 }
      );
    }

    if (supabase) {
      await recordAuditEvent(
        {
          action: "assistant_escalate",
          resource: "assistant",
          actorId: session.userId,
          targetId: category ?? "other",
          actorRole: session.role,
          route: "/api/user/assistant",
          method: "POST",
          details: `category=${category ?? "other"}`,
        },
        supabase
      );
    }

    return NextResponse.json({
      ok: true,
      reply: "Staff will respond by email.",
      options: [{ key: "root", label: "Back to main menu" }],
      escalate: false,
    });
  }

  // Standard chat query rate limit (per member)
  try {
    await enforceRateLimit(
      {
        scope: "user_assistant",
        identifier: `user:${session.userId}`,
        maxAttempts: 30,
        windowSeconds: 60,
      },
      supabase
    );
  } catch (err) {
    if (err instanceof RateLimitError) {
      return NextResponse.json(
        { ok: false, error: err.message },
        { status: 429, headers: { "Retry-After": String(err.retryAfterSec) } }
      );
    }
    throw err;
  }

  let resolvedKey: AssistantOptionKey | null = option ?? null;
  let lowConfidence = false;

  if (!resolvedKey && message) {
    const match = matchAssistantMessage(message);
    resolvedKey = match.matchedKey;
    lowConfidence = match.lowConfidence;
  }

  // Member-specific lookups scoped strictly to session.userId
  if (resolvedKey === "my_borrowed" || resolvedKey === "my_fines") {
    if (!supabase) {
      return NextResponse.json(
        { ok: false, error: "Member account data service is temporarily unavailable." },
        { status: 503 }
      );
    }
    try {
      const data = await getMemberBorrowedBooks(
        supabase,
        session.userId,
        session.sessionToken
      );
      const cards = data.cards ?? [];
      const activeCards = cards.filter(
        (c) => c.loan_status === "borrowed" || c.loan_status === "overdue"
      );

      if (supabase) {
        await recordAuditEvent(
          {
            action: "assistant_query",
            resource: "assistant",
            actorId: session.userId,
            targetId: resolvedKey,
            actorRole: session.role,
            route: "/api/user/assistant",
            method: "POST",
          },
          supabase
        );
      }

      if (resolvedKey === "my_borrowed") {
        if (activeCards.length === 0) {
          return NextResponse.json({
            ok: true,
            reply:
              "**Your Borrowed Books**\nYou currently have no active borrowed books. You may borrow up to **" +
              `${CIRCULATION_POLICY.MAX_ACTIVE_BORROWS} books** at a time.`,
            options: [
              { key: "borrowing", label: "Borrowing & Return Policies" },
              { key: "root", label: "Back to main menu" },
            ],
            escalate: false,
          });
        }
        const summaryLines = activeCards.slice(0, 5).map((card) => {
          const titles =
            card.books.map((b) => b.book_title).filter(Boolean).join(", ") || "Borrowed book";
          const due = card.date_return || "Check card";
          const status = card.overdue_days > 0 ? `Overdue (${card.overdue_days} working day(s))` : "Active";
          return `• ${titles} — Due: **${due}** (${status})`;
        });
        return NextResponse.json({
          ok: true,
          reply: `**Your Active Loans (${activeCards.length})**\n${summaryLines.join("\n")}\n\nManage renewals on [/user/borrowed](/user/borrowed).`,
          options: [
            { key: "my_fines", label: "Check my unpaid fines" },
            { key: "borrow_renew", label: "How renewals work" },
            { key: "root", label: "Back to main menu" },
          ],
          escalate: false,
        });
      }

      const totalOutstanding = cards.reduce(
        (sum, c) => sum + Math.max(0, Number(c.fine_amount ?? 0)),
        0
      );
      const overdueCount = activeCards.filter((c) => c.overdue_days > 0).length;
      const fineReply =
        totalOutstanding > 0
          ? `**Your Fine Summary**\nCurrent balance / accrued overdue charges: **PHP ${totalOutstanding.toFixed(2)}**${overdueCount > 0 ? ` across ${overdueCount} overdue loan(s)` : ""}. Please settle fines at the circulation desk.`
          : "**Your Fine Summary**\nYou have **PHP 0.00** in unpaid or accrued overdue fines.";

      return NextResponse.json({
        ok: true,
        reply: fineReply,
        options: [
          { key: "fine_rate", label: "Overdue fine rules" },
          { key: "my_borrowed", label: "Check my borrowed books" },
          { key: "root", label: "Back to main menu" },
        ],
        escalate: false,
      });
    } catch (err) {
      if (err instanceof AppError) {
        return toErrorResponse(err);
      }
      throw err;
    }
  }

  const responsePayload = !resolvedKey
    ? lowConfidence
      ? {
          reply:
            "I couldn't find an exact match for your question. Please choose one of the options below, or send a message to library staff.",
          options: [...ASSISTANT_MAIN_OPTIONS, { key: "contact_staff", label: "Contact staff" }],
          escalate: true,
          auditTarget: "low_confidence",
        }
      : {
          reply: ASSISTANT_GREETING,
          options: [...ASSISTANT_MAIN_OPTIONS],
          escalate: false,
          auditTarget: "root",
        }
    : (() => {
        const node = getAssistantNode(resolvedKey);
        return {
          reply: node.reply,
          options: node.options,
          escalate: Boolean(node.escalate),
          auditTarget: resolvedKey,
        };
      })();

  if (supabase) {
    await recordAuditEvent(
      {
        action: "assistant_query",
        resource: "assistant",
        actorId: session.userId,
        targetId: responsePayload.auditTarget,
        actorRole: session.role,
        route: "/api/user/assistant",
        method: "POST",
      },
      supabase
    );
  }

  return NextResponse.json({
    ok: true,
    reply: responsePayload.reply,
    options: responsePayload.options,
    escalate: responsePayload.escalate,
  });
}
