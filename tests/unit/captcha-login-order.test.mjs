import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { ILOILO_CAPTCHA_QUESTIONS } from "../../src/lib/auth/captcha-questions.ts";
import {
  signCaptchaChallenge,
  signVerifiedCaptchaToken,
} from "../../src/lib/auth/captcha.ts";
import {
  PENDING_MFA_COOKIE_NAME,
  PENDING_MFA_MAX_AGE_SEC,
  SESSION_COOKIE_NAME,
  signPendingMfaToken,
  verifyPendingMfaToken,
  verifySession,
} from "../../src/lib/auth/session.ts";
import {
  authenticateUserLogin,
  verifyOtpService,
  verifyPinService,
} from "../../src/services/auth.service.ts";
import { clearRateLimitMemory } from "../../src/lib/auth/rate-limit.ts";
import {
  GET as getCaptchaRoute,
  POST as postCaptchaRoute,
} from "../../src/app/api/auth/verify-captcha/route.ts";

const TEST_SECRET = "captcha-login-order-unit-test-secret-0123456789abcdef";
const TEST_PASSWORD = "StrongPassword@123";
const TEST_PASSWORD_HASH = bcrypt.hashSync(TEST_PASSWORD, 4);
const TEST_PIN = "654321";
const TEST_PIN_HASH = bcrypt.hashSync(TEST_PIN, 4);

function withTestSecret(fn) {
  return async () => {
    const prevSecret = process.env.SECRET_KEY;
    process.env.SECRET_KEY = TEST_SECRET;
    clearRateLimitMemory();
    try {
      await fn();
    } finally {
      clearRateLimitMemory();
      if (prevSecret === undefined) {
        delete process.env.SECRET_KEY;
      } else {
        process.env.SECRET_KEY = prevSecret;
      }
    }
  };
}

function createAuthMockDb(overrides = {}) {
  const db = {
    users: structuredClone(overrides.users ?? []),
    login_sessions: structuredClone(overrides.login_sessions ?? []),
    system_settings: structuredClone(
      overrides.system_settings ?? [
        {
          id: 1,
          maintenance_enabled: false,
          maintenance_message: "",
          bypass_role: "admin",
          lockdown_enabled: false,
        },
      ]
    ),
    audit_logs: [],
    error_logs: [],
    auth_rate_limits: [],
  };
  let userQueryCount = 0;

  function makeQuery(tableName) {
    const state = {
      table: tableName,
      op: "select",
      filters: [],
      payload: null,
      limitCount: null,
      singleMode: null,
    };

    function matchesFilters(row) {
      return state.filters.every((f) => {
        const val = row[f.col];
        if (f.type === "eq") return val === f.val;
        if (f.type === "in") return Array.isArray(f.val) && f.val.includes(val);
        if (f.type === "is") return f.val === null ? val === null || val === undefined : val === f.val;
        return true;
      });
    }

    function execute() {
      const table = db[state.table] ?? (db[state.table] = []);
      if (state.table === "users" && state.op === "select") {
        userQueryCount++;
      }

      if (state.op === "insert") {
        const rows = Array.isArray(state.payload) ? state.payload : [state.payload];
        const inserted = rows.map((r) => {
          const nextId =
            r.id ?? (table.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0) + 1);
          const copy = { id: nextId, logout_at: null, ...structuredClone(r) };
          table.push(copy);
          return copy;
        });
        const data = state.singleMode ? inserted[0] ?? null : inserted;
        return { data, error: null };
      }

      if (state.op === "update") {
        const updated = [];
        for (const row of table) {
          if (matchesFilters(row)) {
            Object.assign(row, structuredClone(state.payload));
            updated.push(row);
          }
        }
        return { data: updated, error: null };
      }

      if (state.op === "delete") {
        const kept = [];
        const removed = [];
        for (const row of table) {
          if (matchesFilters(row)) {
            removed.push(row);
          } else {
            kept.push(row);
          }
        }
        db[state.table] = kept;
        return { data: removed, error: null };
      }

      let rows = table.filter(matchesFilters);
      if (state.limitCount !== null) {
        rows = rows.slice(0, state.limitCount);
      }
      if (state.singleMode === "maybeSingle") {
        return { data: rows[0] ? structuredClone(rows[0]) : null, error: null };
      }
      if (state.singleMode === "single") {
        if (!rows[0]) return { data: null, error: { code: "PGRST116", message: "Not found" } };
        return { data: structuredClone(rows[0]), error: null };
      }
      return { data: structuredClone(rows), error: null };
    }

    const builder = {
      select() {
        return builder;
      },
      insert(payload) {
        state.op = "insert";
        state.payload = payload;
        return builder;
      },
      update(payload) {
        state.op = "update";
        state.payload = payload;
        return builder;
      },
      delete() {
        state.op = "delete";
        return builder;
      },
      eq(col, val) {
        state.filters.push({ type: "eq", col, val });
        return builder;
      },
      in(col, val) {
        state.filters.push({ type: "in", col, val });
        return builder;
      },
      is(col, val) {
        state.filters.push({ type: "is", col, val });
        return builder;
      },
      lt(col, val) {
        state.filters.push({ type: "lt", col, val });
        return builder;
      },
      limit(count) {
        state.limitCount = count;
        return builder;
      },
      maybeSingle() {
        state.singleMode = "maybeSingle";
        return Promise.resolve(execute());
      },
      single() {
        state.singleMode = "single";
        return Promise.resolve(execute());
      },
      then(resolve, reject) {
        return Promise.resolve(execute()).then(resolve, reject);
      },
    };

    return builder;
  }

  return {
    db,
    getUserQueryCount: () => userQueryCount,
    supabase: {
      from(tableName) {
        return makeQuery(tableName);
      },
    },
  };
}

function makeUser(overrides = {}) {
  return {
    id: 101,
    username: "patron.flow@example.com",
    email_display: "patron.flow@example.com",
    password: TEST_PASSWORD_HASH,
    role: "user",
    is_active: true,
    is_approved: true,
    is_locked: false,
    failed_attempts: 0,
    lock_until: null,
    otp_enabled: false,
    otp_code: null,
    otp_expiry: null,
    pin_enabled: false,
    pin_code: null,
    pin_set_at: new Date().toISOString(),
    pin_reset_token: null,
    pin_reset_token_expiry: null,
    ...overrides,
  };
}

function findAnswerForQuestion(questionText) {
  const match = ILOILO_CAPTCHA_QUESTIONS.find((q) => q.question === questionText);
  assert.ok(match, `Question should exist in ILOILO_CAPTCHA_QUESTIONS: ${questionText}`);
  return match.answer;
}

test("1. All 17 Iloilo trivia questions are restored verbatim with 4 unique options including answer", () => {
  assert.equal(ILOILO_CAPTCHA_QUESTIONS.length, 17);
  for (const item of ILOILO_CAPTCHA_QUESTIONS) {
    assert.ok(item.question.length > 10);
    assert.equal(item.options.length, 4);
    assert.equal(new Set(item.options).size, 4);
    assert.ok(item.options.includes(item.answer), `Missing answer in options for ${item.id}`);
  }
  assert.ok(
    ILOILO_CAPTCHA_QUESTIONS.some(
      (q) => q.answer === "Santo Niño" && q.options.includes("Our Lady of Peñafrancia")
    )
  );
  assert.ok(
    ILOILO_CAPTCHA_QUESTIONS.some(
      (q) => q.answer === "Tatoy's Manokan and Seafood" && q.options.includes("JD Bakery Café")
    )
  );
  assert.ok(
    ILOILO_CAPTCHA_QUESTIONS.some((q) => q.question === 'Iloilo is often called the "Heart of" what region?')
  );
});

test(
  "2. GET /api/auth/verify-captcha hides answer, shuffles options, and avoids back-to-back repeats per client",
  withTestSecret(async () => {
    const clientIp = "198.51.100.42";
    let prevQuestion = null;
    const seenOrders = new Set();

    for (let i = 0; i < 12; i++) {
      const res = await getCaptchaRoute(
        new Request("https://library.test/api/auth/verify-captcha", {
          headers: { "x-real-ip": clientIp },
        })
      );
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.ok, true);
      assert.equal(typeof body.question, "string");
      assert.equal(Array.isArray(body.options), true);
      assert.equal(body.options.length, 4);
      assert.equal(typeof body.token, "string");
      assert.equal(typeof body.expiresAt, "string");
      assert.equal("answer" in body, false, "Answer must never be exposed in GET JSON");

      const answer = findAnswerForQuestion(body.question);
      assert.ok(body.options.includes(answer));

      const rawTokenPayload = Buffer.from(body.token.split(".")[0], "base64url").toString("utf8");
      const parsedPayload = JSON.parse(rawTokenPayload);
      assert.equal("expected" in parsedPayload, false);
      assert.equal("answer" in parsedPayload, false);
      assert.equal(rawTokenPayload.includes(answer), false, "Plaintext answer must not appear in token");

      if (prevQuestion !== null) {
        assert.notEqual(body.question, prevQuestion, "Consecutive GET must not repeat same question");
      }
      prevQuestion = body.question;
      seenOrders.add(`${body.question}:${body.options.join("|")}`);
    }

    assert.ok(seenOrders.size >= 2);
  })
);

test(
  "3. POST /api/auth/verify-captcha accepts correct answer and rejects wrong, replayed, expired, and tampered tokens",
  withTestSecret(async () => {
    const getRes = await getCaptchaRoute(
      new Request("https://library.test/api/auth/verify-captcha", {
        headers: { "x-real-ip": "198.51.100.77" },
      })
    );
    const challenge = await getRes.json();
    const correctAnswer = findAnswerForQuestion(challenge.question);

    // Correct answer passes
    const passRes = await postCaptchaRoute(
      new Request("https://library.test/api/auth/verify-captcha", {
        method: "POST",
        headers: { "content-type": "application/json", "x-real-ip": "198.51.100.77" },
        body: JSON.stringify({ token: challenge.token, answer: correctAnswer }),
      })
    );
    assert.equal(passRes.status, 200);
    const passBody = await passRes.json();
    assert.equal(passBody.ok, true);
    assert.ok(passBody.captcha_token);

    // Replayed challenge token fails even with the correct answer
    const replayRes = await postCaptchaRoute(
      new Request("https://library.test/api/auth/verify-captcha", {
        method: "POST",
        headers: { "content-type": "application/json", "x-real-ip": "198.51.100.77" },
        body: JSON.stringify({ token: challenge.token, answer: correctAnswer }),
      })
    );
    assert.equal(replayRes.status, 400);

    // Wrong answer fails with 400
    const getRes2 = await getCaptchaRoute(
      new Request("https://library.test/api/auth/verify-captcha", {
        headers: { "x-real-ip": "198.51.100.78" },
      })
    );
    const ch2 = await getRes2.json();
    const wrongChoice = ch2.options.find((opt) => opt !== findAnswerForQuestion(ch2.question));
    const wrongRes = await postCaptchaRoute(
      new Request("https://library.test/api/auth/verify-captcha", {
        method: "POST",
        headers: { "content-type": "application/json", "x-real-ip": "198.51.100.78" },
        body: JSON.stringify({ token: ch2.token, answer: wrongChoice }),
      })
    );
    assert.equal(wrongRes.status, 400);

    // Expired token fails with 400
    const expiredPayload = Buffer.from(
      JSON.stringify({
        typ: "captcha_challenge",
        qid: "iloilo-festival",
        ah: "deadbeef",
        jti: "0123456789abcdef0123456789abcdef",
        exp: Date.now() - 5000,
      })
    ).toString("base64url");
    const expiredSig = crypto
      .createHmac("sha256", TEST_SECRET)
      .update(expiredPayload)
      .digest("base64url");
    const expRes = await postCaptchaRoute(
      new Request("https://library.test/api/auth/verify-captcha", {
        method: "POST",
        headers: { "content-type": "application/json", "x-real-ip": "198.51.100.79" },
        body: JSON.stringify({
          token: `${expiredPayload}.${expiredSig}`,
          answer: "Dinagyang Festival",
        }),
      })
    );
    assert.equal(expRes.status, 400);

    // Tampered token fails with 400
    const chSign = signCaptchaChallenge("iloilo-festival", "Dinagyang Festival");
    const [d, s] = chSign.token.split(".");
    const tamperedSig = `${s.slice(0, -1)}${s.endsWith("a") ? "b" : "a"}`;
    const tamperRes = await postCaptchaRoute(
      new Request("https://library.test/api/auth/verify-captcha", {
        method: "POST",
        headers: { "content-type": "application/json", "x-real-ip": "198.51.100.80" },
        body: JSON.stringify({
          token: `${d}.${tamperedSig}`,
          answer: "Dinagyang Festival",
        }),
      })
    );
    assert.equal(tamperRes.status, 400);
  })
);

test(
  "4. Skipping CAPTCHA fails BEFORE user lookup; wrong password and unknown email give identical 401 responses",
  withTestSecret(async () => {
    const { supabase, getUserQueryCount } = createAuthMockDb({
      users: [makeUser()],
    });

    await assert.rejects(
      () =>
        authenticateUserLogin(
          supabase,
          {
            email: "patron.flow@example.com",
            password: TEST_PASSWORD,
            captcha_token: "invalid-or-skipped-captcha-token",
          },
          "127.0.0.1"
        ),
      (err) => err.status === 400
    );
    assert.equal(getUserQueryCount(), 0, "users table must NOT be queried before CAPTCHA passes");

    const tokWrongPw = signVerifiedCaptchaToken().captcha_token;
    const tokUnknown = signVerifiedCaptchaToken().captcha_token;

    let errWrongPw;
    try {
      await authenticateUserLogin(
        supabase,
        {
          email: "patron.flow@example.com",
          password: "WrongPassword@999",
          captcha_token: tokWrongPw,
        },
        "127.0.0.1"
      );
    } catch (e) {
      errWrongPw = e;
    }

    let errUnknown;
    try {
      await authenticateUserLogin(
        supabase,
        {
          email: "does.not.exist@example.com",
          password: TEST_PASSWORD,
          captcha_token: tokUnknown,
        },
        "127.0.0.1"
      );
    } catch (e) {
      errUnknown = e;
    }

    assert.equal(errWrongPw.status, 401);
    assert.equal(errUnknown.status, 401);
    assert.equal(errWrongPw.code, errUnknown.code);
    assert.equal(errWrongPw.message, errUnknown.message);
  })
);

test(
  "5. Strict MFA order: CAPTCHA -> password -> OTP -> PIN, no session until last step, no skip/replay, and role/next redirect",
  withTestSecret(async () => {
    const otpPlain = "ABC123";
    const otpHash = bcrypt.hashSync(otpPlain, 4);
    const user = makeUser({
      id: 205,
      role: "admin",
      username: "admin.mfa@example.com",
      email_display: "admin.mfa@example.com",
      otp_enabled: true,
      otp_code: otpHash,
      otp_expiry: new Date(Date.now() + 300_000).toISOString(),
      pin_enabled: true,
      pin_code: TEST_PIN_HASH,
      pin_set_at: new Date().toISOString(),
    });
    const { supabase, db } = createAuthMockDb({ users: [user] });

    const { captcha_token } = signVerifiedCaptchaToken();
    const loginRes = await authenticateUserLogin(
      supabase,
      {
        email: "admin.mfa@example.com",
        password: TEST_PASSWORD,
        captcha_token,
      },
      "127.0.0.1"
    );

    assert.equal(loginRes.mfa_required, true);
    assert.equal(loginRes.step, "otp");
    assert.deepEqual(loginRes.methods, ["otp", "pin"]);
    assert.equal(db.login_sessions.length, 0, "No session row after password step");

    const pendingStep1 = verifyPendingMfaToken(loginRes.pendingMfaCookie);
    assert.ok(pendingStep1);
    assert.equal(pendingStep1.step, "otp");
    assert.ok(pendingStep1.exp - Math.floor(Date.now() / 1000) <= PENDING_MFA_MAX_AGE_SEC);

    // Trying PIN directly while on OTP step fails
    await assert.rejects(
      () => verifyPinService(supabase, pendingStep1, { pin: TEST_PIN }, "https://library.test", "127.0.0.1"),
      (err) => err.status === 400
    );

    // Forged/direct step="pin" pending token without OTP completion for an OTP-enabled user fails
    const skippedOtpToken = verifyPendingMfaToken(
      signPendingMfaToken({ uid: 205, step: "pin", methods: ["pin"] })
    );
    await assert.rejects(
      () => verifyPinService(supabase, skippedOtpToken, { pin: TEST_PIN }, "https://library.test", "127.0.0.1"),
      (err) => err.status === 400 && /OTP verification must be completed/i.test(err.message)
    );

    // Refresh OTP code in mock DB (authenticateUserLogin hashed a fresh OTP and sent email)
    db.users[0].otp_code = bcrypt.hashSync("XYZ789", 4);
    const otpRes = await verifyOtpService(
      supabase,
      pendingStep1,
      { otp: "XYZ789" },
      "https://library.test",
      "127.0.0.1"
    );
    assert.equal(otpRes.mfa_required, true);
    assert.equal(otpRes.step, "pin");
    assert.deepEqual(otpRes.methods, ["pin"]);
    assert.equal(db.login_sessions.length, 0, "No session row after OTP step when PIN remains");

    // OTP replay with same pending-MFA cookie fails
    await assert.rejects(
      () => verifyOtpService(supabase, pendingStep1, { otp: "XYZ789" }, "https://library.test", "127.0.0.1"),
      (err) => err.status === 401
    );

    const pendingStep2 = verifyPendingMfaToken(otpRes.pendingMfaCookie);
    assert.ok(pendingStep2);
    assert.equal(pendingStep2.step, "pin");

    // Final step: verify PIN with same-origin next redirect
    const pinRes = await verifyPinService(
      supabase,
      pendingStep2,
      { pin: TEST_PIN },
      "https://library.test",
      "127.0.0.1",
      "/admin/reports?tab=1"
    );
    assert.equal(pinRes.ok, true);
    assert.equal(pinRes.redirectTo, "/admin/reports?tab=1");
    assert.equal(db.login_sessions.length, 1, "login_sessions row created only on LAST step");
    assert.ok(verifySession(pinRes.signedCookie));

    // Accounts with neither OTP nor PIN go straight to role homepage
    const plainUser = makeUser({
      id: 206,
      role: "librarian",
      username: "lib.nomfa@example.com",
      email_display: "lib.nomfa@example.com",
    });
    const plainDb = createAuthMockDb({ users: [plainUser] });
    const plainRes = await authenticateUserLogin(
      plainDb.supabase,
      {
        email: "lib.nomfa@example.com",
        password: TEST_PASSWORD,
        captcha_token: signVerifiedCaptchaToken().captcha_token,
      },
      "127.0.0.1",
      "https://evil.example/phish"
    );
    assert.equal(plainRes.mfa_required, false);
    assert.equal(plainRes.redirectTo, "/librarian/dashboard", "External next must be ignored");
    assert.equal(plainDb.db.login_sessions.length, 1);
  })
);

test(
  "6. Failed OTP/PIN attempts count toward lockout and expired PIN sends reset email",
  withTestSecret(async () => {
    const otpUser = makeUser({
      id: 301,
      username: "lock.mfa@example.com",
      email_display: "lock.mfa@example.com",
      otp_enabled: true,
      otp_code: bcrypt.hashSync("111222", 4),
      otp_expiry: new Date(Date.now() + 300_000).toISOString(),
      failed_attempts: 4,
    });
    const { supabase, db } = createAuthMockDb({ users: [otpUser] });
    const pendingOtp = verifyPendingMfaToken(
      signPendingMfaToken({ uid: 301, step: "otp", methods: ["otp"] })
    );

    await assert.rejects(
      () => verifyOtpService(supabase, pendingOtp, { otp: "999999" }, "https://library.test", "127.0.0.1"),
      (err) => err.status === 423
    );
    assert.equal(db.users[0].is_locked, true);
    assert.equal(db.users[0].failed_attempts, 5);

    const expiredPinUser = makeUser({
      id: 302,
      username: "expired.pin@example.com",
      email_display: "expired.pin@example.com",
      pin_enabled: true,
      pin_code: TEST_PIN_HASH,
      pin_set_at: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString(),
    });
    const expDb = createAuthMockDb({ users: [expiredPinUser] });
    const pendingPin = verifyPendingMfaToken(
      signPendingMfaToken({ uid: 302, step: "pin", methods: ["pin"] })
    );
    await assert.rejects(
      () => verifyPinService(expDb.supabase, pendingPin, { pin: TEST_PIN }, "https://library.test", "127.0.0.1"),
      (err) => err.status === 400 && err.code === "PIN_EXPIRED"
    );
    assert.ok(expDb.db.users[0].pin_reset_token, "Expired PIN must issue a reset token for email");
    assert.equal(expDb.db.login_sessions.length, 0);
  })
);
