import crypto from "node:crypto";
import { getSigningSecret } from "@/lib/auth/session";
import { pickRandomCaptchaQuestion } from "@/lib/auth/captcha-questions";

export const CAPTCHA_TTL_MS = 5 * 60 * 1000;
const LAST_QUESTION_TTL_MS = 10 * 60 * 1000;

interface CaptchaChallengePayload {
  typ: "captcha_challenge";
  qid: string;
  ah: string;
  jti: string;
  exp: number;
}

interface CaptchaVerifiedPayload {
  typ: "captcha_verified";
  jti: string;
  exp: number;
}

// Track consumed verified-CAPTCHA & challenge jtis in memory with TTL pruning to prevent replay attacks.
const consumedCaptchaJtis = new Map<string, number>();
const consumedChallengeJtis = new Map<string, number>();
const lastQuestionByClient = new Map<string, { qid: string; exp: number }>();

function pruneMapByExpiry(map: Map<string, number>, nowMs: number): void {
  for (const [key, expMs] of map.entries()) {
    if (expMs <= nowMs) {
      map.delete(key);
    }
  }
}

function pruneLastQuestionMap(nowMs: number): void {
  for (const [key, entry] of lastQuestionByClient.entries()) {
    if (entry.exp <= nowMs) {
      lastQuestionByClient.delete(key);
    }
  }
}

function signPayload(payload: object): string {
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(data)
    .digest("base64url");
  return `${data}.${sig}`;
}

function verifyPayload(token: string | undefined): Record<string, unknown> | null {
  if (!token || !token.includes(".")) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  if (!data || !sig) return null;

  const expectedSig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(data)
    .digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(data, "base64url").toString("utf-8"));
    if (!parsed || typeof parsed !== "object") return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function hashCaptchaAnswer(questionId: string, answer: string): string {
  return crypto
    .createHmac("sha256", getSigningSecret())
    .update(`${questionId}:${answer.trim()}`, "utf-8")
    .digest("hex");
}

export function verifyCaptchaAnswerHash(
  questionId: string,
  candidateAnswer: string,
  expectedHash: string
): boolean {
  if (!expectedHash) return false;
  const candidateHash = hashCaptchaAnswer(questionId, candidateAnswer);
  const a = Buffer.from(candidateHash, "utf-8");
  const b = Buffer.from(expectedHash, "utf-8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function selectNextCaptchaQuestion(clientKey: string): {
  id: string;
  question: string;
  options: string[];
  answer: string;
} {
  const now = Date.now();
  pruneLastQuestionMap(now);
  const normalizedKey = clientKey.trim() || "default";
  const previous = lastQuestionByClient.get(normalizedKey);
  const picked = pickRandomCaptchaQuestion(previous?.qid);
  lastQuestionByClient.set(normalizedKey, {
    qid: picked.id,
    exp: now + LAST_QUESTION_TTL_MS,
  });
  return picked;
}

export function signCaptchaChallenge(
  questionIdOrExpected: string,
  answer?: string
): { token: string; exp: number } {
  const qid = answer !== undefined ? questionIdOrExpected : "legacy";
  const expected = answer !== undefined ? answer : questionIdOrExpected;
  const exp = Date.now() + CAPTCHA_TTL_MS;
  const payload: CaptchaChallengePayload = {
    typ: "captcha_challenge",
    qid,
    ah: hashCaptchaAnswer(qid, expected),
    jti: crypto.randomBytes(16).toString("hex"),
    exp,
  };
  return { token: signPayload(payload), exp };
}

export function verifyCaptchaChallengeToken(
  token: string,
  options?: { consume?: boolean }
): { qid: string; answerHash: string; jti: string; exp: number } | null {
  const now = Date.now();
  pruneMapByExpiry(consumedChallengeJtis, now);

  const parsed = verifyPayload(token);
  if (!parsed) return null;
  if (parsed.typ !== "captcha_challenge") return null;
  if (
    typeof parsed.qid !== "string" ||
    !parsed.qid ||
    typeof parsed.ah !== "string" ||
    !parsed.ah ||
    typeof parsed.jti !== "string" ||
    parsed.jti.length < 16 ||
    typeof parsed.exp !== "number"
  ) {
    return null;
  }
  if (parsed.exp < now) return null;
  if (consumedChallengeJtis.has(parsed.jti)) return null;

  if (options?.consume !== false) {
    consumedChallengeJtis.set(parsed.jti, parsed.exp);
  }

  return {
    qid: parsed.qid,
    answerHash: parsed.ah,
    jti: parsed.jti,
    exp: parsed.exp,
  };
}

export function signVerifiedCaptchaToken(): {
  captcha_token: string;
  expiresAt: string;
} {
  const jti = crypto.randomBytes(16).toString("hex");
  const exp = Date.now() + CAPTCHA_TTL_MS;
  const payload: CaptchaVerifiedPayload = {
    typ: "captcha_verified",
    jti,
    exp,
  };
  return {
    captcha_token: signPayload(payload),
    expiresAt: new Date(exp).toISOString(),
  };
}

export function consumeVerifiedCaptchaToken(token: string | undefined): {
  valid: boolean;
  reason?: string;
} {
  const now = Date.now();
  pruneMapByExpiry(consumedCaptchaJtis, now);

  const parsed = verifyPayload(token);
  if (!parsed || parsed.typ !== "captcha_verified") {
    return {
      valid: false,
      reason: "Invalid or expired CAPTCHA verification. Please complete the CAPTCHA again.",
    };
  }

  const jti = typeof parsed.jti === "string" ? parsed.jti : "";
  const exp = typeof parsed.exp === "number" ? parsed.exp : 0;

  if (!jti || jti.length < 16 || !exp || exp < now) {
    return {
      valid: false,
      reason: "CAPTCHA verification has expired. Please complete the CAPTCHA again.",
    };
  }

  if (consumedCaptchaJtis.has(jti)) {
    return {
      valid: false,
      reason: "CAPTCHA verification has already been used. Please complete a new CAPTCHA.",
    };
  }

  consumedCaptchaJtis.set(jti, exp);
  return { valid: true };
}
