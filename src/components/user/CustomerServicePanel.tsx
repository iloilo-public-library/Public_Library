"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Bot,
  Headset,
  Loader2,
  Mail,
  RotateCcw,
  Send,
} from "lucide-react";
import {
  ASSISTANT_GREETING,
  ASSISTANT_MAIN_OPTIONS,
  type AssistantOption,
  type AssistantOptionKey,
} from "@/lib/assistant/content";

interface ChatMessage {
  id: string;
  role: "bot" | "user";
  text: string;
  time: string;
}

interface PendingRequest {
  option?: AssistantOptionKey;
  message?: string;
  userBubbleText: string;
}

function formatManilaTime(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-PH", {
    timeZone: "Asia/Manila",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

/**
 * Renders limited safe inline formatting (`**bold**`, `[text](/internal-or-https)`, line breaks)
 * without dangerouslySetInnerHTML.
 */
function renderInlineLine(line: string, keyPrefix: string): ReactNode[] {
  const tokenRe = /(\*\*[^*]+\*\*|\[[^\]]+\]\((?:\/[A-Za-z0-9/_-]+|https:\/\/[^\s)]+|mailto:[^\s)]+)\))/g;
  const parts = line.split(tokenRe);
  return parts.map((part, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={key} className="font-bold text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    const linkMatch = /^\[([^\]]+)\]\(((?:\/[A-Za-z0-9/_-]+|https:\/\/[^\s)]+|mailto:[^\s)]+))\)$/.exec(
      part
    );
    if (linkMatch) {
      const [, label, href] = linkMatch;
      if (href.startsWith("/")) {
        return (
          <Link
            key={key}
            href={href}
            className="font-semibold text-accent underline underline-offset-2 hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            {label}
          </Link>
        );
      }
      return (
        <a
          key={key}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold text-accent underline underline-offset-2 hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          {label}
        </a>
      );
    }
    return <span key={key}>{part}</span>;
  });
}

function SafeMessageText({ text }: { text: string }) {
  const lines = text.split("\n");
  return (
    <div className="space-y-1.5 break-words text-[0.82rem] leading-relaxed">
      {lines.map((line, i) =>
        line.trim() === "" ? (
          <div key={i} className="h-1" aria-hidden="true" />
        ) : (
          <p key={i}>{renderInlineLine(line, `l-${i}`)}</p>
        )
      )}
    </div>
  );
}

export function CustomerServicePanel() {
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    {
      id: "greeting",
      role: "bot",
      text: ASSISTANT_GREETING,
      time: formatManilaTime(),
    },
  ]);
  const [options, setOptions] = useState<AssistantOption[]>([...ASSISTANT_MAIN_OPTIONS]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorBanner, setErrorBanner] = useState<{
    message: string;
    lastReq: PendingRequest | null;
  } | null>(null);
  const [showEscalation, setShowEscalation] = useState(false);
  const [escalateCategory, setEscalateCategory] = useState<"support" | "other">("support");
  const [escalateMsg, setEscalateMsg] = useState("");
  const [escalating, setEscalating] = useState(false);

  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "auto" });
  }, [messages, loading]);

  const sendAssistantQuery = async (req: PendingRequest, skipAppendUser = false) => {
    if (loading) return;
    setErrorBanner(null);

    if (!skipAppendUser) {
      setMessages((prev) => [
        ...prev,
        {
          id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role: "user",
          text: req.userBubbleText,
          time: formatManilaTime(),
        },
      ]);
    }

    setLoading(true);
    try {
      const payload: Record<string, string> = {};
      if (req.option) payload.option = req.option;
      if (req.message) payload.message = req.message;

      const res = await fetch("/api/user/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(payload),
      });

      if (res.status === 429) {
        setErrorBanner({
          message: "Please wait a moment before sending another question.",
          lastReq: req,
        });
        return;
      }

      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        reply?: string;
        options?: AssistantOption[];
        escalate?: boolean;
        error?: string;
      };

      if (!res.ok || !json.ok || !json.reply) {
        setErrorBanner({
          message: json.error || "Unable to reach LIRA right now.",
          lastReq: req,
        });
        return;
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `b-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role: "bot",
          text: json.reply!,
          time: formatManilaTime(),
        },
      ]);
      if (Array.isArray(json.options) && json.options.length > 0) {
        setOptions(json.options);
      }
      setShowEscalation(Boolean(json.escalate));
      if (req.option === "support") setEscalateCategory("support");
      else if (req.option === "other") setEscalateCategory("other");
    } catch {
      setErrorBanner({
        message: "Connection error. Please try again.",
        lastReq: req,
      });
    } finally {
      setLoading(false);
    }
  };

  const handleOptionSelect = (opt: AssistantOption) => {
    void sendAssistantQuery({
      option: opt.key,
      userBubbleText: opt.label,
    });
  };

  const handleSendText = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || loading) return;
    setInput("");
    void sendAssistantQuery({
      message: trimmed.slice(0, 300),
      userBubbleText: trimmed.slice(0, 300),
    });
  };

  const handleEscalateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = escalateMsg.trim();
    if (trimmed.length < 5 || escalating) return;
    setErrorBanner(null);
    setEscalating(true);
    try {
      const res = await fetch("/api/user/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          escalate: true,
          category: escalateCategory,
          message: trimmed.slice(0, 300),
        }),
      });
      if (res.status === 429) {
        setErrorBanner({
          message: "Please wait a moment before sending another staff inquiry (limit 3 per hour).",
          lastReq: null,
        });
        return;
      }
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        reply?: string;
        options?: AssistantOption[];
        error?: string;
      };
      if (!res.ok || !json.ok) {
        setErrorBanner({
          message: json.error || "Unable to send your message to staff.",
          lastReq: null,
        });
        return;
      }
      setEscalateMsg("");
      setShowEscalation(false);
      setMessages((prev) => [
        ...prev,
        {
          id: `u-esc-${Date.now()}`,
          role: "user",
          text: `Sent inquiry (${escalateCategory === "support" ? "Technical Support" : "Other Concerns"})`,
          time: formatManilaTime(),
        },
        {
          id: `b-esc-${Date.now()}`,
          role: "bot",
          text: json.reply || "Staff will respond by email.",
          time: formatManilaTime(),
        },
      ]);
      if (Array.isArray(json.options) && json.options.length > 0) {
        setOptions(json.options);
      }
    } catch {
      setErrorBanner({
        message: "Connection error while contacting staff.",
        lastReq: null,
      });
    } finally {
      setEscalating(false);
    }
  };

  const handleRestart = () => {
    setErrorBanner(null);
    setShowEscalation(false);
    setInput("");
    setEscalateMsg("");
    setOptions([...ASSISTANT_MAIN_OPTIONS]);
    setMessages([
      {
        id: `greeting-${Date.now()}`,
        role: "bot",
        text: ASSISTANT_GREETING,
        time: formatManilaTime(),
      },
    ]);
  };

  // Keys 1-7 pick visible options when no text input is focused
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (loading || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        target?.isContentEditable
      ) {
        return;
      }
      if (/^[1-7]$/.test(e.key)) {
        const idx = Number(e.key) - 1;
        const opt = options[idx];
        if (opt) {
          e.preventDefault();
          void sendAssistantQuery({
            option: opt.key,
            userBubbleText: opt.label,
          });
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  return (
    <section
      aria-label="Customer Service Assistant"
      className="overflow-hidden rounded-[22px] border border-white/10 bg-white/[0.035] backdrop-blur-md"
    >
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_270px]">
        {/* LEFT: CHAT PANEL */}
        <div className="flex min-w-0 flex-col border-b border-white/10 lg:border-b-0 lg:border-r">
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-bg1/65 px-4 py-3.5 sm:px-5">
            <div className="flex min-w-0 items-center gap-3">
              <div className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 border-accent/35 bg-accent/15 text-accent">
                <Bot className="h-5 w-5" aria-hidden="true" />
                <span
                  className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-bg1 bg-accent2"
                  aria-hidden="true"
                />
              </div>
              <div className="min-w-0">
                <h2 className="truncate text-sm font-bold text-white">
                  LIRA — Library Assistant
                </h2>
                <p className="flex items-center gap-1.5 text-[0.72rem] font-medium text-accent2">
                  <span className="h-1.5 w-1.5 rounded-full bg-accent2" aria-hidden="true" />
                  <span>Online and ready to help</span>
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleRestart}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.04] px-3 py-2 text-xs font-semibold text-tl transition hover:border-white/25 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent motion-reduce:transition-none cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Start over</span>
            </button>
          </div>

          {/* Transcript */}
          <div
            role="log"
            aria-live="polite"
            aria-label="Conversation with LIRA"
            className="flex max-h-[400px] min-h-[300px] flex-1 flex-col gap-4 overflow-y-auto px-4 py-4 sm:px-5"
          >
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex items-end gap-2.5 ${
                  m.role === "user"
                    ? "self-end flex-row-reverse max-w-[85%]"
                    : "self-start max-w-[92%]"
                }`}
              >
                {m.role === "bot" && (
                  <div
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-accent/30 bg-accent/15 text-accent"
                    aria-hidden="true"
                  >
                    <Headset className="h-3.5 w-3.5" />
                  </div>
                )}
                <div className="min-w-0">
                  <div
                    className={`rounded-2xl border px-3.5 py-2.5 ${
                      m.role === "bot"
                        ? "rounded-bl-sm border-accent/20 bg-accent/10 text-tl"
                        : "rounded-br-sm border-accent/35 bg-accent/20 text-white"
                    }`}
                  >
                    <SafeMessageText text={m.text} />
                  </div>
                  <div
                    className={`mt-1 px-1 font-mono text-[0.65rem] text-tl/55 ${
                      m.role === "user" ? "text-right" : "text-left"
                    }`}
                  >
                    {m.time} · PHT
                  </div>
                </div>
              </div>
            ))}

            {loading && (
              <div className="flex items-end gap-2.5 self-start">
                <div
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-accent/30 bg-accent/15 text-accent"
                  aria-hidden="true"
                >
                  <Headset className="h-3.5 w-3.5" />
                </div>
                <div
                  aria-label="LIRA is typing"
                  className="flex items-center gap-1.5 rounded-2xl rounded-bl-sm border border-accent/20 bg-accent/10 px-3.5 py-2.5 text-xs text-tl"
                >
                  <Loader2
                    className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none text-accent"
                    aria-hidden="true"
                  />
                  <span>LIRA is checking...</span>
                </div>
              </div>
            )}

            <div ref={chatEndRef} />
          </div>

          {/* Error Banner */}
          {errorBanner && (
            <div
              role="alert"
              className="mx-4 mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-danger/35 bg-danger/12 px-3.5 py-2.5 text-xs text-danger sm:mx-5"
            >
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{errorBanner.message}</span>
              </div>
              {errorBanner.lastReq && (
                <button
                  type="button"
                  onClick={() => void sendAssistantQuery(errorBanner.lastReq!, true)}
                  className="inline-flex min-h-[44px] items-center rounded-lg border border-danger/35 bg-danger/15 px-3 py-1.5 text-xs font-semibold text-danger hover:bg-danger/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger cursor-pointer"
                >
                  Retry
                </button>
              )}
            </div>
          )}

          {/* Optional Escalation Form (Technical Support / Other Concerns) */}
          {showEscalation && (
            <form
              onSubmit={handleEscalateSubmit}
              className="mx-4 mb-3 space-y-2.5 rounded-xl border border-accent2/25 bg-accent2/[0.06] p-3.5 sm:mx-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                  <Mail className="h-3.5 w-3.5 text-accent2" aria-hidden="true" />
                  <span>Message Library Staff</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setEscalateCategory("support")}
                    className={`min-h-[44px] rounded-lg border px-2.5 py-1 text-[0.7rem] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent cursor-pointer ${
                      escalateCategory === "support"
                        ? "border-accent2/45 bg-accent2/20 text-accent2"
                        : "border-white/12 bg-white/[0.03] text-tl/75"
                    }`}
                  >
                    Technical Support
                  </button>
                  <button
                    type="button"
                    onClick={() => setEscalateCategory("other")}
                    className={`min-h-[44px] rounded-lg border px-2.5 py-1 text-[0.7rem] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent cursor-pointer ${
                      escalateCategory === "other"
                        ? "border-accent2/45 bg-accent2/20 text-accent2"
                        : "border-white/12 bg-white/[0.03] text-tl/75"
                    }`}
                  >
                    Other Concerns
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="cs-escalate-msg" className="sr-only">
                  Message to library staff
                </label>
                <textarea
                  id="cs-escalate-msg"
                  rows={2}
                  maxLength={300}
                  required
                  value={escalateMsg}
                  onChange={(e) => setEscalateMsg(e.target.value)}
                  placeholder="Describe your concern (no passwords, PINs, or attachments)..."
                  className="w-full rounded-xl border border-white/12 bg-bg1/85 px-3 py-2 text-xs text-white placeholder:text-tl/45 focus:border-accent2/60 focus:outline-none focus:ring-2 focus:ring-accent2/25"
                />
                <div className="mt-1 flex items-center justify-between text-[0.68rem] text-tl/65">
                  <span>{escalateMsg.length}/300</span>
                  <button
                    type="submit"
                    disabled={escalating || escalateMsg.trim().length < 5}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-accent2/40 bg-accent2/20 px-3.5 py-2 text-xs font-bold text-accent2 transition hover:bg-accent2/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent2 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none cursor-pointer"
                  >
                    {escalating ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
                    ) : (
                      <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{escalating ? "Sending..." : "Send to Staff"}</span>
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* Bottom Message Input */}
          <form
            onSubmit={handleSendText}
            className="border-t border-white/10 bg-bg1/45 px-4 py-3 sm:px-5"
          >
            <div className="flex items-stretch gap-2">
              <div className="min-w-0 flex-1">
                <label htmlFor="cs-message-input" className="sr-only">
                  Ask LIRA a question
                </label>
                <input
                  id="cs-message-input"
                  type="text"
                  maxLength={300}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Ask about hours, borrowing, fines, or books..."
                  disabled={loading}
                  className="min-h-[44px] w-full rounded-xl border border-white/12 bg-bg1/85 px-3.5 py-2 text-xs text-white placeholder:text-tl/45 focus:border-accent/60 focus:outline-none focus:ring-2 focus:ring-accent/25"
                />
              </div>
              <button
                type="submit"
                disabled={loading || input.trim().length === 0}
                className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-accent/40 bg-accent/20 px-4 py-2 text-xs font-bold text-accent transition hover:bg-accent/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Send</span>
              </button>
            </div>
            <div className="mt-1.5 flex items-center justify-between text-[0.66rem] text-tl/55">
              <span>Press keys 1–7 to select an option</span>
              <span className="font-mono">{input.length}/300</span>
            </div>
          </form>
        </div>

        {/* RIGHT: CHOOSE AN OPTION PANEL */}
        <aside
          aria-label="Choose an option"
          className="flex min-w-0 flex-col justify-between bg-bg1/55 p-4"
        >
          <div>
            <div className="mb-3 font-mono text-[0.66rem] font-bold uppercase tracking-[0.1em] text-tl/60">
              Choose an option
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1">
              {options.map((opt, idx) => (
                <button
                  key={`${opt.key}-${idx}`}
                  type="button"
                  disabled={loading}
                  onClick={() => handleOptionSelect(opt)}
                  className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl border border-white/12 bg-white/[0.04] px-3 py-2.5 text-left text-xs font-medium text-tl transition hover:border-accent/40 hover:bg-accent/12 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none cursor-pointer"
                >
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-accent/30 bg-accent/15 font-mono text-[0.7rem] font-bold text-accent">
                    {idx + 1}
                  </span>
                  <span className="min-w-0 break-words leading-snug">{opt.label}</span>
                </button>
              ))}
            </div>
          </div>
        </aside>
      </div>
    </section>
  );
}
