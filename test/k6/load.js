/* global __ENV */
import http from "k6/http";
import { check, group, sleep } from "k6";
import { Rate, Trend } from "k6/metrics";

const BASE_URL = (__ENV.BASE_URL || "http://localhost:3000").replace(/\/+$/, "");

const catalogErrorRate = new Rate("catalog_errors");
const catalogDuration = new Trend("catalog_api_duration", true);

export const options = {
  stages: [
    { duration: "15s", target: 5 },
    { duration: "30s", target: 20 },
    { duration: "30s", target: 20 },
    { duration: "15s", target: 0 },
  ],
  thresholds: {
    http_req_failed: ["rate<0.01"],
    http_req_duration: ["p(95)<500"],
    checks: ["rate>0.99"],
    catalog_errors: ["rate<0.01"],
  },
};

export default function () {
  group("public_landing", () => {
    const res = http.get(`${BASE_URL}/`, {
      tags: { endpoint: "landing" },
    });
    check(res, {
      "landing returns 200": (r) => r.status === 200,
      "landing body non-empty": (r) => Boolean(r.body && r.body.length > 0),
    });
  });

  sleep(0.5);

  group("public_browse", () => {
    const res = http.get(`${BASE_URL}/browse`, {
      tags: { endpoint: "browse" },
    });
    check(res, {
      "browse returns 200": (r) => r.status === 200,
      "browse body non-empty": (r) => Boolean(r.body && r.body.length > 0),
    });
  });

  sleep(0.5);

  group("public_books_api", () => {
    const res = http.get(`${BASE_URL}/api/public/books`, {
      headers: { Accept: "application/json" },
      tags: { endpoint: "api_public_books" },
    });

    catalogDuration.add(res.timings.duration);

    let parsed = null;
    try {
      parsed = res.json();
    } catch {
      parsed = null;
    }

    const ok = check(res, {
      "books API returns 200": (r) => r.status === 200,
      "books API returns books array": () => Array.isArray(parsed && parsed.books),
      "books API reports supabase source": () =>
        Boolean(parsed && parsed.source === "supabase"),
    });

    catalogErrorRate.add(!ok);
  });

  group("health_supabase", () => {
    const res = http.get(`${BASE_URL}/api/health/supabase`, {
      headers: { Accept: "application/json" },
      tags: { endpoint: "api_health_supabase" },
    });

    let parsed = null;
    try {
      parsed = res.json();
    } catch {
      parsed = null;
    }

    check(res, {
      "health returns 200": (r) => r.status === 200,
      "health reports connected": () => Boolean(parsed && parsed.connected === true),
    });
  });

  sleep(1);
}
