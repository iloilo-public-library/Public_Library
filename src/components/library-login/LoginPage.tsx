"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  Lock,
  LogIn,
  Mail,
  QrCode,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { CaptchaModal } from "./CaptchaModal";
import {
  FloatingField,
  MorphSubmitButton,
  PasswordEyeToggle,
  StatusBanner,
  type SubmitButtonState,
} from "./forms";
import { getSafeRedirectPath } from "./redirect";

export { getSafeRedirectPath, isSafeRedirectPath } from "./redirect";

export interface LoginCredentials {
  email: string;
  password: string;
  captcha_token: string;
}

export interface LoginNotice {
  kind: "success" | "warning";
  title?: string;
  message: string;
}

export interface LoginResult {
  ok: boolean;
  error?: string;
  pendingApproval?: boolean;
  mfaRequired?: boolean;
  mfaStep?: "otp" | "pin";
  mfaMethods?: ("otp" | "pin")[];
  redirectTo?: string;
  onCompleteRedirect?: () => void;
}

export interface LoginPageProps {
  email: string;
  password: string;
  onEmailChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  isActive: boolean;
  isBusy: boolean;
  onBusyChange: (busy: boolean) => void;
  onAnnounce: (text: string) => void;
  onLogin: (credentials: LoginCredentials) => Promise<LoginResult>;
  onMfaComplete?: (redirectUrl?: string) => void;
  initialNotice?: LoginNotice | null;
  externalSuccess: string | null;
  onClearExternalSuccess: () => void;
}

const RESEND_COOLDOWN_SEC = 60;

export function LoginPage({
  email,
  password,
  onEmailChange,
  onPasswordChange,
  isActive,
  isBusy,
  onBusyChange,
  onAnnounce,
  onLogin,
  onMfaComplete,
  initialNotice = null,
  externalSuccess,
  onClearExternalSuccess,
}: LoginPageProps) {
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const signInBtnRef = useRef<HTMLButtonElement>(null);
  const otpRef = useRef<HTMLInputElement>(null);
  const pinRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef(false);
  const redirectTimerRef = useRef<number | null>(null);

  const [showPassword, setShowPassword] = useState(false);
  const [submitState, setSubmitState] = useState<SubmitButtonState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<LoginNotice | null>(initialNotice);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [shakeKey, setShakeKey] = useState(0);

  // Trivia CAPTCHA modal state
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaModalOpen, setCaptchaModalOpen] = useState(false);

  // MFA challenge state ("otp" -> "pin")
  const [mfaStep, setMfaStep] = useState<"otp" | "pin" | null>(null);
  const [mfaMethods, setMfaMethods] = useState<("otp" | "pin")[]>([]);
  const [otpCode, setOtpCode] = useState("");
  const [otpError, setOtpError] = useState<string | null>(null);
  const [pinCode, setPinCode] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);
  const [showPin, setShowPin] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resendingOtp, setResendingOtp] = useState(false);

  useEffect(() => {
    setNotice(initialNotice);
  }, [initialNotice]);

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current !== null) {
        window.clearTimeout(redirectTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const id = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [resendCooldown]);

  useEffect(() => {
    if (mfaStep === "otp") {
      window.setTimeout(() => otpRef.current?.focus(), 60);
    } else if (mfaStep === "pin") {
      window.setTimeout(() => pinRef.current?.focus(), 60);
    }
  }, [mfaStep]);

  const triggerErrorAnimation = (msg: string) => {
    setShakeKey((k) => k + 1);
    setSubmitState("error");
    onAnnounce(msg);
    window.setTimeout(() => setSubmitState("idle"), 420);
  };

  const resetMfaToCredentials = (message?: string) => {
    setMfaStep(null);
    setMfaMethods([]);
    setOtpCode("");
    setOtpError(null);
    setPinCode("");
    setPinError(null);
    setShowPin(false);
    setResendCooldown(0);
    setCaptchaToken(null);
    setCaptchaModalOpen(false);
    setError(message || null);
    window.setTimeout(() => emailRef.current?.focus(), 60);
  };

  const performLogin = useCallback(
    async (verifiedCaptchaToken: string) => {
      if (submittingRef.current || isBusy || !isActive) return;

      submittingRef.current = true;
      onBusyChange(true);
      setError(null);
      setNotice(null);
      setEmailError(null);
      setPasswordError(null);
      onClearExternalSuccess();
      setSubmitState("loading");
      onAnnounce("Signing in");

      // Single-use token is consumed by the backend request; clear local copy immediately.
      setCaptchaToken(null);

      try {
        const result = await onLogin({
          email,
          password,
          captcha_token: verifiedCaptchaToken,
        });

        if (!result.ok) {
          const msg = result.error || "Authentication failed. Please try again.";
          if (result.pendingApproval) {
            setNotice({
              kind: "warning",
              title: "Account Pending Approval",
              message: msg,
            });
            setError(null);
          } else {
            setError(msg);
            if (/email/i.test(msg) && !/password/i.test(msg)) {
              setEmailError(msg);
              emailRef.current?.focus();
            } else if (/password/i.test(msg) && !/email/i.test(msg)) {
              setPasswordError(msg);
              passwordRef.current?.focus();
            }
          }

          triggerErrorAnimation(msg);
          submittingRef.current = false;
          onBusyChange(false);
          return;
        }

        if (result.mfaRequired) {
          const methods = result.mfaMethods?.length
            ? result.mfaMethods
            : (["otp"] as ("otp" | "pin")[]);
          const firstStep = result.mfaStep ?? methods[0];
          setMfaMethods(methods);
          setMfaStep(firstStep);
          setOtpCode("");
          setOtpError(null);
          setPinCode("");
          setPinError(null);
          setSubmitState("idle");
          if (firstStep === "otp") {
            setResendCooldown(RESEND_COOLDOWN_SEC);
            setNotice({
              kind: "success",
              title: "Verification Code Sent",
              message: "We sent a 6-character security code to your registered email address.",
            });
            onAnnounce("Enter verification code sent to your email");
          } else {
            setNotice(null);
            onAnnounce("Enter your 6-digit security PIN");
          }
          submittingRef.current = false;
          onBusyChange(false);
          return;
        }

        onAnnounce("Signed in");
        const safeResult =
          result.redirectTo && !getSafeRedirectPath(result.redirectTo)
            ? { ...result, redirectTo: undefined }
            : result;
        safeResult.onCompleteRedirect?.();
      } catch {
        const msg = "Network error while connecting to authentication.";
        setError(msg);
        triggerErrorAnimation(msg);
        submittingRef.current = false;
        onBusyChange(false);
      }
    },
    [email, isActive, isBusy, onAnnounce, onBusyChange, onClearExternalSuccess, onLogin, password]
  );

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || isBusy || !isActive) return;

    let hasLocalIssue = false;
    if (!email.trim()) {
      setEmailError("Email address is required.");
      hasLocalIssue = true;
    }
    if (!password) {
      setPasswordError("Password is required.");
      hasLocalIssue = true;
    }
    if (hasLocalIssue) {
      triggerErrorAnimation("Please complete the required fields.");
      if (!email.trim()) emailRef.current?.focus();
      else passwordRef.current?.focus();
      return;
    }

    if (!captchaToken) {
      setError(null);
      setNotice(null);
      onClearExternalSuccess();
      setCaptchaModalOpen(true);
      onAnnounce("Complete security verification to sign in");
      return;
    }

    await performLogin(captchaToken);
  };

  const handleCaptchaVerified = (verifiedToken: string) => {
    setCaptchaToken(verifiedToken);
    setCaptchaModalOpen(false);
    void performLogin(verifiedToken);
  };

  const handleOtpSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || isBusy || !isActive || mfaStep !== "otp") return;

    const candidate = otpCode.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(candidate)) {
      const msg = "Please enter the 6-character verification code.";
      setOtpError(msg);
      otpRef.current?.focus();
      triggerErrorAnimation(msg);
      return;
    }

    submittingRef.current = true;
    onBusyChange(true);
    setError(null);
    setOtpError(null);
    setSubmitState("loading");
    onAnnounce("Verifying code");

    try {
      const res = await fetch("/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ otp: candidate }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        verified?: boolean;
        mfa_required?: boolean;
        step?: "otp" | "pin";
        methods?: ("otp" | "pin")[];
        redirectTo?: string;
        redirectUrl?: string;
        error?: string;
      };

      if (!res.ok || !data.ok) {
        const msg = data.error || "Invalid verification code.";
        if (res.status === 401 || res.status === 423) {
          resetMfaToCredentials(msg);
        } else {
          setError(msg);
          setOtpError(msg);
          otpRef.current?.focus();
        }
        triggerErrorAnimation(msg);
        submittingRef.current = false;
        onBusyChange(false);
        return;
      }

      if (data.mfa_required || data.methods?.includes("pin") || data.step === "pin") {
        setMfaMethods((prev) => (prev.includes("otp") ? ["otp", "pin"] : ["pin"]));
        setMfaStep("pin");
        setOtpCode("");
        setOtpError(null);
        setPinCode("");
        setPinError(null);
        setSubmitState("idle");
        setNotice({
          kind: "success",
          title: "Email Code Verified",
          message: "Please enter your 6-digit security PIN to finish signing in.",
        });
        onAnnounce("Email code verified. Enter your 6-digit security PIN.");
        submittingRef.current = false;
        onBusyChange(false);
        return;
      }

      onAnnounce("Signed in");
      onMfaComplete?.(getSafeRedirectPath(data.redirectTo ?? data.redirectUrl) ?? undefined);
    } catch {
      const msg = "Network error while verifying code.";
      setError(msg);
      triggerErrorAnimation(msg);
      submittingRef.current = false;
      onBusyChange(false);
    }
  };

  const handleResendOtp = async () => {
    if (resendingOtp || resendCooldown > 0 || isBusy || mfaStep !== "otp") return;
    setResendingOtp(true);
    setError(null);
    setOtpError(null);
    try {
      const res = await fetch("/api/auth/resend-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string; message?: string };
      if (!res.ok || !data.ok) {
        const msg = data.error || "Unable to resend verification code.";
        if (res.status === 401) {
          resetMfaToCredentials(msg);
        } else {
          setError(msg);
        }
        onAnnounce(msg);
        return;
      }
      setResendCooldown(RESEND_COOLDOWN_SEC);
      setNotice({
        kind: "success",
        title: "Code Resent",
        message: data.message || "A new verification code was sent to your email.",
      });
      onAnnounce("A new verification code was sent to your email.");
    } catch {
      setError("Network error while resending verification code.");
    } finally {
      setResendingOtp(false);
    }
  };

  const handlePinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || isBusy || !isActive || mfaStep !== "pin") return;

    const candidate = pinCode.trim();
    if (!/^\d{6}$/.test(candidate)) {
      const msg = "PIN must be exactly 6 digits.";
      setPinError(msg);
      pinRef.current?.focus();
      triggerErrorAnimation(msg);
      return;
    }

    submittingRef.current = true;
    onBusyChange(true);
    setError(null);
    setPinError(null);
    setSubmitState("loading");
    onAnnounce("Verifying security PIN");

    try {
      const res = await fetch("/api/auth/verify-pin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: candidate }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        verified?: boolean;
        redirectTo?: string;
        redirectUrl?: string;
        error?: string;
      };

      if (!res.ok || !data.ok) {
        const msg = data.error || "Incorrect security PIN.";
        if (res.status === 401 || res.status === 423) {
          resetMfaToCredentials(msg);
        } else if (/expired/i.test(msg)) {
          resetMfaToCredentials();
          setNotice({
            kind: "warning",
            title: "Security PIN Expired",
            message: msg,
          });
        } else {
          setError(msg);
          setPinError(msg);
          pinRef.current?.focus();
        }
        triggerErrorAnimation(msg);
        submittingRef.current = false;
        onBusyChange(false);
        return;
      }

      onAnnounce("Signed in");
      onMfaComplete?.(getSafeRedirectPath(data.redirectTo ?? data.redirectUrl) ?? undefined);
    } catch {
      const msg = "Network error while verifying PIN.";
      setError(msg);
      triggerErrorAnimation(msg);
      submittingRef.current = false;
      onBusyChange(false);
    }
  };

  const noticeBanner = notice ? (
    <div
      role="status"
      className={`mb-4 flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm leading-snug ${
        notice.kind === "warning"
          ? "border-[#f5cf7a]/45 bg-[#33270d]/90 text-[#fde68a]"
          : "border-[#48c78e]/45 bg-[#0e2e23]/90 text-[#bbf7d0]"
      }`}
    >
      {notice.kind === "warning" ? (
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      ) : (
        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      )}
      <div>
        {notice.title && <div className="font-semibold">{notice.title}</div>}
        <div>{notice.message}</div>
      </div>
    </div>
  ) : null;

  if (mfaStep === "otp") {
    return (
      <div id="ilpl-panel-login">
        <StatusBanner error={error} success={null} />
        {noticeBanner}

        <div className="mb-3 flex items-center justify-between text-xs text-[#c2d4e7]">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#f5cf7a]">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            Step 2 of {mfaMethods.includes("pin") ? 3 : 2}: Email Verification
          </span>
        </div>

        <form onSubmit={handleOtpSubmit} className="ilpl-form-fields" noValidate>
          <FloatingField
            ref={otpRef}
            id="ilpl-login-otp"
            label="6-Character Verification Code"
            type="text"
            name="otp"
            inputMode="text"
            autoComplete="one-time-code"
            autoCapitalize="characters"
            maxLength={6}
            required
            disabled={!isActive}
            value={otpCode}
            error={otpError}
            shakeKey={shakeKey}
            onChange={(e) => {
              setOtpCode(e.target.value.toUpperCase().slice(0, 6));
              if (otpError) setOtpError(null);
              if (error) setError(null);
            }}
            icon={<KeyRound className="h-5 w-5" />}
          />

          <div className="pt-1">
            <MorphSubmitButton
              state={submitState === "error" ? "error" : "idle"}
              locked={isBusy || !isActive}
              idleLabel="Verify Code"
              shakeKey={shakeKey}
              icon={<ShieldCheck className="h-5 w-5" />}
            />
          </div>
        </form>

        <div className="ilpl-card-footer">
          <button
            type="button"
            disabled={!isActive || resendingOtp || resendCooldown > 0}
            onClick={() => void handleResendOtp()}
            className="ilpl-footer-link ilpl-footer-link-accent disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${resendingOtp ? "animate-spin" : ""}`} />
            {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : "Resend Code"}
          </button>
          <button
            type="button"
            disabled={!isActive || isBusy}
            onClick={() => resetMfaToCredentials()}
            className="ilpl-footer-link"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Sign In
          </button>
        </div>
      </div>
    );
  }

  if (mfaStep === "pin") {
    return (
      <div id="ilpl-panel-login">
        <StatusBanner error={error} success={null} />
        {noticeBanner}

        <div className="mb-3 flex items-center justify-between text-xs text-[#c2d4e7]">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#f5cf7a]">
            <Lock className="h-4 w-4" aria-hidden="true" />
            {mfaMethods.includes("otp") ? "Step 3 of 3: Security PIN" : "Step 2 of 2: Security PIN"}
          </span>
        </div>

        <form onSubmit={handlePinSubmit} className="ilpl-form-fields" noValidate>
          <FloatingField
            ref={pinRef}
            id="ilpl-login-pin"
            label="6-Digit Security PIN"
            type={showPin ? "text" : "password"}
            name="pin"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            required
            disabled={!isActive}
            value={pinCode}
            error={pinError}
            shakeKey={shakeKey}
            onChange={(e) => {
              setPinCode(e.target.value.replace(/\D/g, "").slice(0, 6));
              if (pinError) setPinError(null);
              if (error) setError(null);
            }}
            icon={<KeyRound className="h-5 w-5" />}
            rightSlot={
              <PasswordEyeToggle
                shown={showPin}
                disabled={!isActive}
                onToggle={() => setShowPin((prev) => !prev)}
              />
            }
          />

          <div className="mt-1.5 flex justify-end">
            <Link
              href="/reset-pin"
              tabIndex={isActive ? 0 : -1}
              className="rounded text-[0.875rem] font-semibold text-[#f5cf7a] underline-offset-2 transition hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f5cf7a]"
            >
              Forgot PIN?
            </Link>
          </div>

          <div className="pt-1">
            <MorphSubmitButton
              state={submitState === "error" ? "error" : "idle"}
              locked={isBusy || !isActive}
              idleLabel="Verify PIN"
              shakeKey={shakeKey}
              icon={<ShieldCheck className="h-5 w-5" />}
            />
          </div>
        </form>

        <div className="ilpl-card-footer !justify-center">
          <button
            type="button"
            disabled={!isActive || isBusy}
            onClick={() => resetMfaToCredentials()}
            className="ilpl-footer-link"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Sign In
          </button>
        </div>
      </div>
    );
  }

  return (
    <div id="ilpl-panel-login">
      <StatusBanner error={error} success={externalSuccess} />
      {!externalSuccess && noticeBanner}

      <form onSubmit={handleSubmit} className="ilpl-form-fields" noValidate>
        <FloatingField
          ref={emailRef}
          id="ilpl-login-email"
          label="Email Address"
          type="email"
          name="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          required
          disabled={!isActive}
          value={email}
          error={emailError}
          shakeKey={shakeKey}
          onChange={(e) => {
            onEmailChange(e.target.value);
            if (emailError) setEmailError(null);
            if (error) setError(null);
            if (notice) setNotice(null);
          }}
          icon={<Mail className="h-5 w-5" />}
        />

        <div>
          <FloatingField
            ref={passwordRef}
            id="ilpl-login-password"
            label="Password"
            type={showPassword ? "text" : "password"}
            name="password"
            autoComplete="current-password"
            required
            disabled={!isActive}
            value={password}
            error={passwordError}
            shakeKey={shakeKey}
            onChange={(e) => {
              onPasswordChange(e.target.value);
              if (passwordError) setPasswordError(null);
              if (error) setError(null);
              if (notice) setNotice(null);
            }}
            icon={<Lock className="h-5 w-5" />}
            rightSlot={
              <PasswordEyeToggle
                shown={showPassword}
                disabled={!isActive}
                onToggle={() => setShowPassword((prev) => !prev)}
              />
            }
          />
          <div className="mt-1.5 flex justify-end">
            <Link
              href="/reset-password"
              tabIndex={isActive ? 0 : -1}
              className="rounded text-[0.875rem] font-semibold text-[#f5cf7a] underline-offset-2 transition hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f5cf7a]"
            >
              Forgot password?
            </Link>
          </div>
        </div>

        <div className="pt-1">
          <MorphSubmitButton
            buttonRef={signInBtnRef}
            state={submitState === "error" ? "error" : "idle"}
            locked={isBusy || !isActive}
            idleLabel="Sign In"
            shakeKey={shakeKey}
            icon={<LogIn className="h-5 w-5" />}
          />
        </div>
      </form>

      {/* Bottom link (QR Login) */}
      <div className="ilpl-card-footer !justify-center">
        <Link
          href="/scan-qr"
          tabIndex={isActive ? 0 : -1}
          className="ilpl-footer-link ilpl-footer-link-accent"
        >
          <QrCode className="h-4 w-4" />
          QR Login
        </Link>
      </div>

      <CaptchaModal
        open={captchaModalOpen}
        onClose={() => setCaptchaModalOpen(false)}
        onVerified={handleCaptchaVerified}
        returnFocusTo={signInBtnRef.current}
      />
    </div>
  );
}
