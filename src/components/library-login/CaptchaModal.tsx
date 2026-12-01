"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, RefreshCw, ShieldCheck, X } from "lucide-react";

export type CaptchaStatus = "idle" | "verifying" | "correct" | "wrong";

export interface CaptchaModalProps {
  open: boolean;
  onClose: () => void;
  onVerified: (captchaToken: string) => void;
  returnFocusTo?: HTMLElement | null;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const HOLD_CORRECT_MS = 700;
const FADE_OUT_MS = 180;
const WRONG_RELOAD_MS = 900;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function CaptchaModal({
  open,
  onClose,
  onVerified,
  returnFocusTo,
}: CaptchaModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const timersRef = useRef<number[]>([]);
  const openRef = useRef(open);
  const requestSeqRef = useRef(0);

  const [status, setStatus] = useState<CaptchaStatus>("idle");
  const [closingFade, setClosingFade] = useState(false);
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState<string[]>([]);
  const [optionsAnimKey, setOptionsAnimKey] = useState(0);
  const [challengeToken, setChallengeToken] = useState("");
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [retryAfterSec, setRetryAfterSec] = useState(0);

  openRef.current = open;

  const clearAllTimers = useCallback(() => {
    for (const id of timersRef.current) {
      window.clearTimeout(id);
    }
    timersRef.current = [];
  }, []);

  const scheduleTimer = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms);
    timersRef.current.push(id);
    return id;
  }, []);

  const focusFirstOption = useCallback(() => {
    scheduleTimer(() => {
      if (!openRef.current) return;
      if (optionRefs.current[0]) {
        optionRefs.current[0].focus();
      } else {
        closeBtnRef.current?.focus();
      }
    }, 30);
  }, [scheduleTimer]);

  const loadQuestion = useCallback(
    async (opts?: { announceReload?: boolean; resetErrors?: boolean }) => {
      const seq = ++requestSeqRef.current;
      setLoading(true);
      setSelectedOption(null);
      if (opts?.resetErrors) {
        setBannerError(null);
        setInlineError(null);
      }

      try {
        const res = await fetch("/api/auth/verify-captcha", { cache: "no-store" });
        const data = (await res.json()) as {
          ok?: boolean;
          question?: string;
          options?: string[];
          token?: string;
          error?: string;
        };

        if (!openRef.current || seq !== requestSeqRef.current) return;

        if (
          res.ok &&
          data.ok &&
          data.question &&
          Array.isArray(data.options) &&
          data.options.length > 0 &&
          data.token
        ) {
          setQuestion(data.question);
          setOptions(data.options);
          setOptionsAnimKey((k) => k + 1);
          setChallengeToken(data.token);
          setStatus("idle");
          if (opts?.announceReload) {
            setAnnouncement("Incorrect answer, new question loaded");
          }
          focusFirstOption();
        } else {
          setQuestion("");
          setOptions([]);
          setChallengeToken("");
          setStatus("idle");
          setBannerError(
            data.error || "Please complete the CAPTCHA verification. Unable to load challenge."
          );
        }
      } catch {
        if (!openRef.current || seq !== requestSeqRef.current) return;
        setQuestion("");
        setOptions([]);
        setChallengeToken("");
        setStatus("idle");
        setBannerError("Please complete the CAPTCHA verification. Network error loading challenge.");
      } finally {
        if (openRef.current && seq === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [focusFirstOption]
  );

  // Open / close lifecycle
  useEffect(() => {
    if (!open) {
      requestSeqRef.current += 1;
      clearAllTimers();
      setStatus("idle");
      setClosingFade(false);
      setRetryAfterSec(0);
      setInlineError(null);
      setBannerError(null);
      setAnnouncement("");
      return;
    }

    setStatus("idle");
    setClosingFade(false);
    setBannerError(null);
    setInlineError(null);
    setAnnouncement("");
    setRetryAfterSec(0);
    void loadQuestion({ resetErrors: true });

    return () => {
      requestSeqRef.current += 1;
      clearAllTimers();
    };
  }, [open, loadQuestion, clearAllTimers]);

  // 429 rate-limit countdown
  useEffect(() => {
    if (!open || retryAfterSec <= 0) return;
    const interval = window.setInterval(() => {
      setRetryAfterSec((prev) => {
        if (prev <= 1) {
          window.clearInterval(interval);
          if (openRef.current) {
            setInlineError(null);
            setBannerError(null);
            void loadQuestion({ resetErrors: true });
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [open, retryAfterSec, loadQuestion]);

  // Scroll lock, background inert/aria-hidden, Esc, focus trap, and focus restoration
  useEffect(() => {
    if (!open) return;

    const prevBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const pageRoot = document.querySelector<HTMLElement>(".ilpl");
    const prevInert = pageRoot ? pageRoot.inert : false;
    const prevAriaHidden = pageRoot ? pageRoot.getAttribute("aria-hidden") : null;
    if (pageRoot) {
      pageRoot.inert = true;
      pageRoot.setAttribute("aria-hidden", "true");
    }

    const focusTimer = window.setTimeout(() => {
      if (optionRefs.current[0]) {
        optionRefs.current[0].focus();
      } else {
        closeBtnRef.current?.focus();
      }
    }, 40);

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (status !== "correct") {
          onClose();
        }
        return;
      }

      if (event.key === "Tab" && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) return;

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (event.shiftKey) {
          if (!active || active === first || !dialogRef.current.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !dialogRef.current.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = prevBodyOverflow;
      if (pageRoot) {
        pageRoot.inert = prevInert;
        if (prevAriaHidden === null) {
          pageRoot.removeAttribute("aria-hidden");
        } else {
          pageRoot.setAttribute("aria-hidden", prevAriaHidden);
        }
      }
      if (returnFocusTo && document.contains(returnFocusTo)) {
        returnFocusTo.focus();
      }
    };
  }, [open, status, onClose, returnFocusTo]);

  if (!open || typeof document === "undefined") return null;

  const isLocked = status === "verifying" || status === "correct" || status === "wrong";
  const isDisabled = loading || isLocked || retryAfterSec > 0;

  const handleRadioKeyDown = (index: number, event: KeyboardEvent<HTMLButtonElement>) => {
    if (options.length === 0 || isDisabled) return;
    let nextIndex: number | null = null;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      nextIndex = (index + 1) % options.length;
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      nextIndex = (index - 1 + options.length) % options.length;
    }
    if (nextIndex !== null) {
      event.preventDefault();
      const nextValue = options[nextIndex];
      setSelectedOption(nextValue);
      setBannerError(null);
      setInlineError(null);
      optionRefs.current[nextIndex]?.focus();
    }
  };

  const handleVerifySubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (loading || isLocked || retryAfterSec > 0) return;

    if (!selectedOption) {
      setBannerError("Please complete the CAPTCHA verification");
      return;
    }

    if (!challengeToken) {
      setBannerError("Please complete the CAPTCHA verification");
      void loadQuestion({ resetErrors: false });
      return;
    }

    const seq = ++requestSeqRef.current;
    setStatus("verifying");
    setBannerError(null);
    setInlineError(null);

    try {
      const res = await fetch("/api/auth/verify-captcha", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: challengeToken,
          answer: selectedOption,
        }),
      });

      const retryHeader = res.headers.get("Retry-After");
      const data = (await res.json()) as {
        ok?: boolean;
        captcha_token?: string;
        retryAfter?: number;
        error?: string;
      };

      if (!openRef.current || seq !== requestSeqRef.current) return;

      if (res.status === 429) {
        const parsedSeconds = Number(data.retryAfter ?? retryHeader ?? 60);
        const waitSec =
          Number.isFinite(parsedSeconds) && parsedSeconds > 0
            ? Math.ceil(parsedSeconds)
            : 60;
        setRetryAfterSec(waitSec);
        setStatus("idle");
        setSelectedOption(null);
        setInlineError(
          data.error || `Too many attempts. Please wait ${waitSec}s before trying again.`
        );
        return;
      }

      if (res.ok && data.ok && data.captcha_token) {
        const verifiedToken = data.captcha_token;
        const reduced = prefersReducedMotion();
        setStatus("correct");
        setAnnouncement("Correct, verified");

        scheduleTimer(() => {
          if (!openRef.current || seq !== requestSeqRef.current) return;
          setClosingFade(true);
          scheduleTimer(() => {
            if (!openRef.current || seq !== requestSeqRef.current) return;
            onVerified(verifiedToken);
          }, reduced ? 150 : FADE_OUT_MS);
        }, reduced ? 150 : HOLD_CORRECT_MS);
        return;
      }

      // Server rejected (wrong or expired challenge) — animate wrong, then reload a fresh challenge
      const reduced = prefersReducedMotion();
      setStatus("wrong");
      setInlineError("Incorrect answer. Try again.");

      scheduleTimer(() => {
        if (!openRef.current || seq !== requestSeqRef.current) return;
        setInlineError(null);
        void loadQuestion({ announceReload: true });
      }, reduced ? 250 : WRONG_RELOAD_MS);
    } catch {
      if (!openRef.current || seq !== requestSeqRef.current) return;
      const reduced = prefersReducedMotion();
      setStatus("wrong");
      setInlineError("Incorrect answer. Try again.");

      scheduleTimer(() => {
        if (!openRef.current || seq !== requestSeqRef.current) return;
        setInlineError(null);
        void loadQuestion({ announceReload: true });
      }, reduced ? 250 : WRONG_RELOAD_MS);
    }
  };

  return createPortal(
    <div
      className="ilpl-captcha-overlay"
      data-closing={closingFade ? "true" : "false"}
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && status !== "correct") {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ilpl-captcha-title"
        aria-describedby="ilpl-captcha-question"
        data-status={status}
        className="ilpl-captcha-dialog"
      >
        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {announcement}
        </div>

        <div className="ilpl-captcha-header">
          <div className="ilpl-captcha-title-wrap">
            <span className="ilpl-captcha-badge" data-status={status} aria-hidden="true">
              {status === "correct" ? (
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 12.5 L10 17.5 L19 7.5" className="ilpl-captcha-svg-draw" />
                </svg>
              ) : (
                <ShieldCheck className="h-4 w-4" />
              )}
            </span>
            <div>
              <h3 id="ilpl-captcha-title" className="ilpl-captcha-title">
                {status === "correct" ? "Verified" : "Security Verification"}
              </h3>
              <p className="ilpl-captcha-subtitle">
                Iloilo Heritage Trivia &bull; Step 1 of Sign In
              </p>
            </div>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            disabled={status === "correct"}
            onClick={onClose}
            aria-label="Close security verification"
            className="ilpl-captcha-close"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {bannerError && (
          <div role="alert" className="ilpl-captcha-error">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{bannerError}</span>
          </div>
        )}

        <form onSubmit={handleVerifySubmit}>
          <p id="ilpl-captcha-question" className="ilpl-captcha-question" aria-live="polite">
            {loading ? "Loading Iloilo trivia question..." : question || "Trivia challenge unavailable."}
          </p>

          <div
            key={optionsAnimKey}
            role="radiogroup"
            aria-labelledby="ilpl-captcha-question"
            className="ilpl-captcha-options ilpl-captcha-options-fade"
          >
            {options.map((opt, idx) => {
              const checked = selectedOption === opt;
              const optState =
                checked && status === "verifying"
                  ? "verifying"
                  : checked && status === "correct"
                    ? "correct"
                    : checked && status === "wrong"
                      ? "wrong"
                      : checked
                        ? "selected"
                        : "idle";

              return (
                <button
                  key={`${optionsAnimKey}-${opt}-${idx}`}
                  ref={(el) => {
                    optionRefs.current[idx] = el;
                  }}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  disabled={isDisabled}
                  onClick={() => {
                    setSelectedOption(opt);
                    if (bannerError) setBannerError(null);
                    if (inlineError && retryAfterSec === 0) setInlineError(null);
                  }}
                  onKeyDown={(event) => handleRadioKeyDown(idx, event)}
                  data-selected={checked ? "true" : "false"}
                  data-state={optState}
                  className="ilpl-captcha-option"
                >
                  <span className="ilpl-captcha-radio-dot" aria-hidden="true">
                    {optState === "verifying" ? (
                      <span className="ilpl-captcha-spinner" />
                    ) : optState === "correct" ? (
                      <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M4 10.5 L8.2 14.5 L16 6" className="ilpl-captcha-svg-draw" />
                      </svg>
                    ) : optState === "wrong" ? (
                      <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                        <path d="M5.5 5.5 L14.5 14.5" className="ilpl-captcha-svg-draw" />
                        <path d="M14.5 5.5 L5.5 14.5" className="ilpl-captcha-svg-draw" />
                      </svg>
                    ) : checked ? (
                      <span className="ilpl-captcha-radio-inner" />
                    ) : null}
                  </span>
                  <span className="min-w-0 flex-1">{opt}</span>
                </button>
              );
            })}
          </div>

          {inlineError && (
            <p role="alert" className="ilpl-captcha-inline-error">
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                {retryAfterSec > 0
                  ? `${inlineError} (${retryAfterSec}s)`
                  : inlineError}
              </span>
            </p>
          )}

          <div className="ilpl-captcha-actions">
            <button
              type="button"
              disabled={isDisabled}
              onClick={() => {
                setBannerError(null);
                setInlineError(null);
                void loadQuestion({ resetErrors: true });
              }}
              className="ilpl-captcha-refresh"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
              New Question
            </button>

            <button
              type="submit"
              disabled={!selectedOption || isDisabled}
              className="ilpl-captcha-verify"
            >
              {status === "verifying"
                ? "Verifying..."
                : status === "correct"
                  ? "Verified"
                  : retryAfterSec > 0
                    ? `Wait ${retryAfterSec}s`
                    : "Verify"}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
