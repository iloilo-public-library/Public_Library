import assert from "node:assert/strict";
import test from "node:test";
import {
  checkDdosRate,
  detectSqlInjection,
  detectXss,
  evaluateBruteForceSeverity,
  isTrustedIp,
  recordSlidingBruteForceHit,
  resetSecurityDetectorWindows,
  sanitizeSnippet,
} from "../../src/lib/security/detector.ts";
import {
  blockIpSchema,
  listSecurityAlertsQuerySchema,
  patchSecurityAlertSchema,
} from "../../src/validators/security-alerts.ts";

test("detectSqlInjection flags UNION SELECT, tautology, stacked DDL, SLEEP, and skips password fields", () => {
  const sqli1 = detectSqlInjection({ q: "' UNION SELECT null, table_name FROM information_schema.tables --" });
  assert.ok(sqli1);
  assert.equal(sqli1.alertType, "sql_injection");
  assert.equal(sqli1.severity, "high");

  const sqli2 = detectSqlInjection({ id: "1; DROP TABLE users;" });
  assert.ok(sqli2);
  assert.equal(sqli2.severity, "critical");

  const sqli3 = detectSqlInjection({ search: "test' OR 1=1 --" });
  assert.ok(sqli3);

  const sqli4 = detectSqlInjection({ q: "SLEEP(5)" });
  assert.ok(sqli4);

  // Sensitive fields like password, token, pin must never be scanned or logged
  const ignoredSensitive = detectSqlInjection({
    password: "' OR 1=1 -- supersecret",
    token: "UNION SELECT password",
    pin_code: "1234; DROP TABLE users",
    normalField: "Clean Library Book Title",
  });
  assert.equal(ignoredSensitive, null);
});

test("detectXss flags raw, event-handler, javascript: URI, and URL/HTML-encoded variants", () => {
  const xssRaw = detectXss({ comment: '<script>alert(1)</script>' });
  assert.ok(xssRaw);
  assert.equal(xssRaw.alertType, "xss");
  assert.equal(xssRaw.severity, "high");

  const xssEvent = detectXss({ title: '<img src=x onerror=alert(1)>' });
  assert.ok(xssEvent);

  const xssEncodedUrl = detectXss({ q: "%3Cscript%3Ealert(1)%3C/script%3E" });
  assert.ok(xssEncodedUrl);

  const xssEncodedHtml = detectXss({ q: "&lt;script&gt;alert(1)&lt;/script&gt;" });
  assert.ok(xssEncodedHtml);

  const xssUri = detectXss({ url: "javascript:alert(document.cookie)" });
  assert.ok(xssUri);

  assert.equal(detectXss({ q: "Noli Me Tangere by Jose Rizal" }), null);
});

test("evaluateBruteForceSeverity and sliding counter respect configurable thresholds", () => {
  resetSecurityDetectorWindows();
  const prevMed = process.env.SECURITY_BF_MEDIUM;
  const prevHigh = process.env.SECURITY_BF_HIGH;
  const prevCrit = process.env.SECURITY_BF_CRITICAL;

  try {
    process.env.SECURITY_BF_MEDIUM = "5";
    process.env.SECURITY_BF_HIGH = "15";
    process.env.SECURITY_BF_CRITICAL = "40";

    assert.equal(evaluateBruteForceSeverity(4), null);
    assert.equal(evaluateBruteForceSeverity(5), "medium");
    assert.equal(evaluateBruteForceSeverity(15), "high");
    assert.equal(evaluateBruteForceSeverity(40), "critical");

    let latestCount = 0;
    for (let i = 0; i < 6; i += 1) {
      latestCount = recordSlidingBruteForceHit("bf:ip:login:203.0.113.10");
    }
    assert.equal(latestCount, 6);
    assert.equal(evaluateBruteForceSeverity(latestCount), "medium");
  } finally {
    if (prevMed === undefined) delete process.env.SECURITY_BF_MEDIUM;
    else process.env.SECURITY_BF_MEDIUM = prevMed;
    if (prevHigh === undefined) delete process.env.SECURITY_BF_HIGH;
    else process.env.SECURITY_BF_HIGH = prevHigh;
    if (prevCrit === undefined) delete process.env.SECURITY_BF_CRITICAL;
    else process.env.SECURITY_BF_CRITICAL = prevCrit;
    resetSecurityDetectorWindows();
  }
});

test("checkDdosRate enforces per-IP requests/min limit and honors SECURITY_TRUSTED_IPS", () => {
  resetSecurityDetectorWindows();
  const prevRpm = process.env.SECURITY_DDOS_RPM;
  const prevTrusted = process.env.SECURITY_TRUSTED_IPS;

  try {
    process.env.SECURITY_DDOS_RPM = "3";
    process.env.SECURITY_TRUSTED_IPS = "10.0.0.1, 192.168.1.50";

    assert.equal(isTrustedIp("10.0.0.1"), true);
    assert.equal(isTrustedIp("198.51.100.1"), false);

    // Trusted IP never exceeds limit
    for (let i = 0; i < 5; i += 1) {
      assert.equal(checkDdosRate("10.0.0.1", 1000 + i).exceeded, false);
    }

    // Untrusted IP exceeds after 3 requests within 60s
    assert.equal(checkDdosRate("198.51.100.2", 1000).exceeded, false);
    assert.equal(checkDdosRate("198.51.100.2", 1001).exceeded, false);
    assert.equal(checkDdosRate("198.51.100.2", 1002).exceeded, false);
    const fourth = checkDdosRate("198.51.100.2", 1003);
    assert.equal(fourth.exceeded, true);
    assert.equal(fourth.count, 4);
  } finally {
    if (prevRpm === undefined) delete process.env.SECURITY_DDOS_RPM;
    else process.env.SECURITY_DDOS_RPM = prevRpm;
    if (prevTrusted === undefined) delete process.env.SECURITY_TRUSTED_IPS;
    else process.env.SECURITY_TRUSTED_IPS = prevTrusted;
    resetSecurityDetectorWindows();
  }
});

test("sanitizeSnippet redacts tokens/secrets and truncates safely", () => {
  const raw = "Authorization Bearer abcdef1234567890 token " + "x".repeat(300);
  const clean = sanitizeSnippet(raw, 120);
  assert.ok(clean.includes("[REDACTED]"));
  assert.ok(!clean.includes("abcdef1234567890"));
  assert.ok(clean.length <= 120);
});

test("security-alerts Zod schemas validate query, patch, and IP block inputs", () => {
  const qOk = listSecurityAlertsQuerySchema.safeParse({
    page: "2",
    limit: "25",
    alert_type: "sql_injection",
    severity: "high",
    status: "new",
  });
  assert.equal(qOk.success, true);

  const patchBad = patchSecurityAlertSchema.safeParse({
    status: "new", // cannot transition back to new
  });
  assert.equal(patchBad.success, false);

  const blockBadIp = blockIpSchema.safeParse({
    ip: "not an ip!!",
  });
  assert.equal(blockBadIp.success, false);

  const blockGoodIp = blockIpSchema.safeParse({
    ip: "185.220.101.47",
    reason: "Brute force",
    expires_in_hours: 24,
  });
  assert.equal(blockGoodIp.success, true);
});
