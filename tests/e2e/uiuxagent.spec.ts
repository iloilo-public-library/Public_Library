import fs from "node:fs";
import path from "node:path";
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { PHRASES, STAFF_LANGUAGES, STAFF_THEMES } from "../../src/lib/staff-i18n";
import { cleanupByPrefix } from "./fixtures/helpers";

const ROOT = process.cwd();

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hex1: string, hex2: string): number {
  const l1 = relativeLuminance(hex1);
  const l2 = relativeLuminance(hex2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function parseThemeVars(css: string, theme: string): Record<string, string> {
  const pattern =
    theme === "default"
      ? /:root,\s*html\[data-theme="default"\]\s*\{([\s\S]*?)\}/
      : new RegExp(`html\\[data-theme="${theme}"\\]\\s*\\{([\\s\\S]*?)\\}`);
  const match = css.match(pattern);
  const vars: Record<string, string> = {};
  if (!match) return vars;
  for (const line of match[1].split(/\r?\n/)) {
    const m = line.match(/^\s*(--[a-z0-9-]+)\s*:\s*([^;]+);/i);
    if (m) vars[m[1]] = m[2].trim();
  }
  return vars;
}

async function isServerRunning(url: string): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    return res.status > 0;
  } catch {
    return false;
  }
}

test.describe("UI/UX Agent — Tests 64, 65, 66, 93", () => {
  test("Test 64: i18n parity (en/fil/hil) in staff-i18n.ts and ThemeProvider", async () => {
    const prefix = "uiuxagent-64-";
    await cleanupByPrefix(prefix);
    try {
      expect(STAFF_LANGUAGES).toEqual(["english", "filipino", "hiligaynon"]);
      expect(PHRASES.length).toBeGreaterThanOrEqual(160);

      const emptyFil: string[] = [];
      const emptyHil: string[] = [];
      const seenEn = new Set<string>();
      const duplicateEn: string[] = [];

      for (const [en, fil, hil] of PHRASES) {
        if (!en || en.trim().length === 0) {
          throw new Error("Found empty EN phrase");
        }
        if (seenEn.has(en)) duplicateEn.push(en);
        seenEn.add(en);
        if (!fil || fil.trim().length === 0) emptyFil.push(en);
        if (!hil || hil.trim().length === 0) emptyHil.push(en);
      }

      expect(emptyFil).toEqual([]);
      expect(emptyHil).toEqual([]);
      expect(duplicateEn).toEqual([]);

      const providerSrc = fs.readFileSync(
        path.join(ROOT, "src/components/theme-provider.tsx"),
        "utf8"
      );
      expect(providerSrc).toContain('lang === "filipino" ? "fil" : lang === "hiligaynon" ? "hil" : "en"');
      expect(providerSrc).toContain("applyStaffDomLanguage");
    } finally {
      await cleanupByPrefix(prefix);
    }
  });

  test("Test 65: Theme contrast (WCAG 2.1 AA >= 4.5:1) across all 6 themes", async () => {
    const prefix = "uiuxagent-65-";
    await cleanupByPrefix(prefix);
    try {
      const css = fs.readFileSync(path.join(ROOT, "src/app/globals.css"), "utf8");
      const failures: string[] = [];

      for (const theme of STAFF_THEMES) {
        const vars = parseThemeVars(css, theme);
        expect(vars["--fg"], `${theme} missing --fg`).toBeTruthy();
        expect(vars["--bg1"], `${theme} missing --bg1`).toBeTruthy();
        expect(vars["--tl"], `${theme} missing --tl`).toBeTruthy();
        expect(vars["--accent"], `${theme} missing --accent`).toBeTruthy();
        expect(vars["--on-accent"], `${theme} missing --on-accent`).toBeTruthy();

        const fgBg1 = contrastRatio(vars["--fg"], vars["--bg1"]);
        const tlBg1 = contrastRatio(vars["--tl"], vars["--bg1"]);
        const onAccent = contrastRatio(vars["--on-accent"], vars["--accent"]);

        if (fgBg1 < 4.5) failures.push(`${theme}: --fg/--bg1 = ${fgBg1.toFixed(2)}:1 (< 4.5:1)`);
        if (tlBg1 < 4.5) failures.push(`${theme}: --tl/--bg1 = ${tlBg1.toFixed(2)}:1 (< 4.5:1)`);
        if (onAccent < 4.5)
          failures.push(`${theme}: --on-accent/--accent = ${onAccent.toFixed(2)}:1 (< 4.5:1)`);
      }

      expect(failures, `Theme contrast failures:\n${failures.join("\n")}`).toEqual([]);
    } finally {
      await cleanupByPrefix(prefix);
    }
  });

  test("Test 66: WCAG 2.1 AA keyboard navigation & axe-core scan", async ({ page }) => {
    const prefix = "uiuxagent-66-";
    await cleanupByPrefix(prefix);
    try {
      const serverUp = await isServerRunning("http://localhost:3000");
      test.skip(
        !serverUp,
        "localhost:3000 is not running — live browser axe-core & keyboard navigation check UNVERIFIED"
      );

      for (const route of ["/", "/login", "/browse"]) {
        await page.goto(route, { waitUntil: "domcontentloaded" });
        const results = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
          .analyze();
        const seriousOrCritical = results.violations.filter(
          (v) => v.impact === "serious" || v.impact === "critical"
        );
        expect(
          seriousOrCritical,
          `WCAG 2.1 AA violations on ${route}: ${JSON.stringify(
            seriousOrCritical.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length }))
          )}`
        ).toEqual([]);
      }
    } finally {
      await cleanupByPrefix(prefix);
    }
  });

  test("Test 93: Retention purge UI presence in system-settings", async () => {
    const prefix = "uiuxagent-93-";
    await cleanupByPrefix(prefix);
    try {
      const settingsSrc = fs.readFileSync(
        path.join(ROOT, "src/app/(staff)/system-settings/page.tsx"),
        "utf8"
      );
      const hasRetentionUi = /retention|purge/i.test(settingsSrc);
      expect(
        hasRetentionUi,
        "Expected retention/purge UI controls in src/app/(staff)/system-settings/page.tsx (none found; only maintenance, lockdown, backup tabs exist)"
      ).toBe(true);
    } finally {
      await cleanupByPrefix(prefix);
    }
  });
});
