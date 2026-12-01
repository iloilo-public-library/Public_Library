import { NextResponse } from "next/server";
import {
  selectNextCaptchaQuestion,
  signCaptchaChallenge,
  signVerifiedCaptchaToken,
  verifyCaptchaAnswerHash,
  verifyCaptchaChallengeToken,
} from "@/lib/auth/captcha";
import { enforceRateLimit, getClientIp } from "@/lib/auth/rate-limit";
import { toErrorResponse } from "@/lib/errors";
import { verifyCaptchaSchema } from "@/validators/auth";

export async function GET(request: Request) {
  try {
    const clientIp = getClientIp(request);
    const picked = selectNextCaptchaQuestion(clientIp);
    const { token, exp } = signCaptchaChallenge(picked.id, picked.answer);

    return NextResponse.json({
      ok: true,
      question: picked.question,
      options: picked.options,
      token,
      expiresAt: new Date(exp).toISOString(),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400 });
  }

  try {
    await enforceRateLimit({
      scope: "auth:verify-captcha",
      identifier: getClientIp(request),
      maxAttempts: 30,
      windowSeconds: 60,
      blockSeconds: 120,
    });

    const parsed = verifyCaptchaSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message || "Invalid CAPTCHA submission." },
        { status: 400 }
      );
    }

    const challenge = verifyCaptchaChallengeToken(parsed.data.token, { consume: true });
    if (!challenge) {
      return NextResponse.json(
        { ok: false, error: "CAPTCHA challenge expired or invalid. Please refresh." },
        { status: 400 }
      );
    }

    if (!verifyCaptchaAnswerHash(challenge.qid, parsed.data.answer.trim(), challenge.answerHash)) {
      return NextResponse.json(
        { ok: false, error: "Incorrect CAPTCHA answer. Please try again." },
        { status: 400 }
      );
    }

    const { captcha_token, expiresAt } = signVerifiedCaptchaToken();
    return NextResponse.json({
      ok: true,
      verified: true,
      captcha_token,
      expiresAt,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
