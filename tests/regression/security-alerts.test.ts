import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  checkDdosRate,
  detectSqlInjection,
  detectXss,
  evaluateBruteForceSeverity,
  resetSecurityDetectorWindows,
} from "@/lib/security/detector";

const mockRequireAdmin = vi.fn();

vi.mock("@/lib/auth/rbac", () => ({
  requireAdmin: () => mockRequireAdmin(),
  verifyRepositoryActor: vi.fn().mockResolvedValue({
    id: 1,
    role: "admin",
    is_active: true,
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseSecretKey: () => "test-secret-key",
  createSupabaseServerClient: () => ({}),
}));

describe("Security Alerts detection & API guards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetSecurityDetectorWindows();
  });

  it("detects SQLi and XSS payloads without leaking passwords", () => {
    expect(detectSqlInjection({ q: "' UNION SELECT null, null --" })?.alertType).toBe("sql_injection");
    expect(detectSqlInjection({ password: "' OR 1=1 --" })).toBeNull();
    expect(detectXss({ q: "%3Cscript%3Ealert(1)%3C/script%3E" })?.alertType).toBe("xss");
  });

  it("evaluates brute force thresholds and DDoS rate limits", () => {
    expect(evaluateBruteForceSeverity(4)).toBeNull();
    expect(evaluateBruteForceSeverity(5)).toBe("medium");
    expect(evaluateBruteForceSeverity(15)).toBe("high");
    expect(evaluateBruteForceSeverity(40)).toBe("critical");

    const prevRpm = process.env.SECURITY_DDOS_RPM;
    process.env.SECURITY_DDOS_RPM = "2";
    try {
      expect(checkDdosRate("198.51.100.10", 5000).exceeded).toBe(false);
      expect(checkDdosRate("198.51.100.10", 5001).exceeded).toBe(false);
      expect(checkDdosRate("198.51.100.10", 5002).exceeded).toBe(true);
    } finally {
      if (prevRpm === undefined) delete process.env.SECURITY_DDOS_RPM;
      else process.env.SECURITY_DDOS_RPM = prevRpm;
    }
  });

  it("rejects unauthenticated requests to GET /api/admin/security-alerts with 401", async () => {
    const { UnauthorizedError } = await import("@/lib/errors");
    mockRequireAdmin.mockRejectedValueOnce(new UnauthorizedError("Unauthorized"));

    const { GET } = await import("@/app/api/admin/security-alerts/route");
    const res = await GET(new Request("http://localhost:3000/api/admin/security-alerts"));
    expect(res.status).toBe(401);
  });

  it("rejects invalid status patch payloads on PATCH /api/admin/security-alerts/:id with 400", async () => {
    mockRequireAdmin.mockResolvedValueOnce({
      userId: 1,
      role: "admin",
      email: "admin@library.local",
      sessionToken: "tok",
    });

    const { PATCH } = await import("@/app/api/admin/security-alerts/[id]/route");
    const res = await PATCH(
      new Request("http://localhost:3000/api/admin/security-alerts/1", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "new" }),
      }),
      { params: Promise.resolve({ id: "1" }) }
    );
    expect(res.status).toBe(400);
  });
});
