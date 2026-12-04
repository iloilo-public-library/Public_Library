#!/usr/bin/env node
/* global process, console, fetch, URL */
/**
 * Safe localhost-only attack simulation script for City Hall security demo.
 * Triggers brute_force, sql_injection, xss, and ddos alerts against localhost only.
 *
 * Usage:
 *   npm run simulate-attacks
 *   TARGET_ORIGIN=http://localhost:3000 npm run simulate-attacks
 */

const targetOrigin = (process.env.TARGET_ORIGIN || "http://localhost:3000").replace(/\/+$/, "");

const parsed = new URL(targetOrigin);
if (parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") {
  console.error(
    `REFUSED: simulate-attacks only runs against localhost/127.0.0.1 (got ${parsed.hostname}).`
  );
  process.exit(1);
}

const DEMO_HEADERS = {
  "Content-Type": "application/json",
  "Origin": targetOrigin,
  "X-Real-IP": "198.51.100.77",
  "User-Agent": "ICPL-Security-Demo/1.0",
};

async function runBruteForce() {
  console.log("\n[1/4] Simulating Brute Force (6 failed login requests)...");
  for (let i = 1; i <= 6; i += 1) {
    const res = await fetch(`${targetOrigin}/api/auth/login`, {
      method: "POST",
      headers: DEMO_HEADERS,
      body: JSON.stringify({
        email: "demo-nonexistent-user@example.com",
        password: "WrongDemoPassword123!",
        captcha_token: "demo-invalid-captcha-token",
      }),
    });
    console.log(`  Attempt ${i}/6 -> HTTP ${res.status}`);
  }
}

async function runSqlInjection() {
  console.log("\n[2/4] Simulating SQL Injection probe on /api/public/books...");
  const payload = encodeURIComponent("' UNION SELECT null, table_name FROM information_schema.tables --");
  const res = await fetch(`${targetOrigin}/api/public/books?q=${payload}`, {
    method: "GET",
    headers: {
      "X-Real-IP": "198.51.100.88",
      "User-Agent": "sqlmap-demo/1.0",
    },
  });
  console.log(`  SQLi probe -> HTTP ${res.status}`);
}

async function runXss() {
  console.log("\n[3/4] Simulating XSS probe on /api/public/books...");
  const payload = encodeURIComponent('<img src=x onerror="alert(1)">');
  const res = await fetch(`${targetOrigin}/api/public/books?q=${payload}`, {
    method: "GET",
    headers: {
      "X-Real-IP": "198.51.100.99",
      "User-Agent": "xss-demo/1.0",
    },
  });
  console.log(`  XSS probe -> HTTP ${res.status}`);
}

async function runDdosBurst() {
  const count = Number.parseInt(process.env.DDOS_BURST_COUNT || "130", 10);
  console.log(`\n[4/4] Simulating DDoS rate burst (${count} requests to /api/public/books)...`);
  let status429 = 0;
  let lastStatus = 0;
  const batchSize = 20;
  for (let offset = 0; offset < count; offset += batchSize) {
    const slice = Array.from({ length: Math.min(batchSize, count - offset) }, () =>
      fetch(`${targetOrigin}/api/public/books?limit=1`, {
        method: "GET",
        headers: {
          "X-Real-IP": "203.0.113.55",
          "User-Agent": "ddos-demo/1.0",
        },
      }).then((r) => {
        lastStatus = r.status;
        if (r.status === 429) status429 += 1;
      })
    );
    await Promise.all(slice);
  }
  console.log(`  DDoS burst complete -> ${status429} requests rate-limited (429), last status=${lastStatus}`);
}

async function main() {
  console.log(`Starting safe localhost security demo against ${targetOrigin}`);
  await runBruteForce();
  await runSqlInjection();
  await runXss();
  await runDdosBurst();
  console.log("\nDone! Open /admin/security-alerts to inspect the recorded alerts.");
}

main().catch((err) => {
  console.error("Simulation failed:", err);
  process.exit(1);
});
