import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { STAFF_THEMES } from "@/lib/staff-i18n";

const ROOT = process.cwd();

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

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

describe("Wave 3 UI/UX — Test 65: Theme Contrast & Circulation Tokens", () => {
  it("meets WCAG 2.1 AA (>= 4.5:1) contrast across all 6 staff/patron themes in globals.css", () => {
    const css = readSrc("src/app/globals.css");
    for (const theme of STAFF_THEMES) {
      const vars = parseThemeVars(css, theme);
      expect(vars["--fg"], `${theme} missing --fg`).toBeTruthy();
      expect(vars["--bg1"], `${theme} missing --bg1`).toBeTruthy();
      expect(vars["--tl"], `${theme} missing --tl`).toBeTruthy();
      expect(vars["--accent"], `${theme} missing --accent`).toBeTruthy();
      expect(vars["--on-accent"], `${theme} missing --on-accent`).toBeTruthy();

      expect(contrastRatio(vars["--fg"], vars["--bg1"])).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(vars["--tl"], vars["--bg1"])).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(vars["--on-accent"], vars["--accent"])).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("applies light-theme token overrides for all 4 light themes and visible focus rings in circulation.css", () => {
    const circCss = readSrc("src/components/circulation/circulation.css");
    // BF-MODERN class with light theme overrides
    expect(circCss).toContain(
      ':is(html[data-theme="light"], html[data-theme="cobalt"], html[data-theme="riso"], html[data-theme="clay"]) .bf-modern'
    );
    // Check that light theme overrides use proper values (either theme var refs or hardcoded)
    expect(circCss).toContain("--bf-text: #0f172a"); // light theme text color
    expect(circCss).toContain("--bf-text-muted: #64748b"); // light theme muted text
    expect(circCss).toContain("--bf-text-faint: #94a3b8"); // light theme faint text
    // Focus visible selectors for BF-MODERN components
    expect(circCss).toContain(".bf-btn:focus-visible");
    expect(circCss).toContain(".bf-input:focus-visible");
    expect(circCss).toContain(".bf-modal-close:focus-visible");
    expect(circCss).toContain(".bf-search-clear:focus-visible");
    expect(circCss).toContain(".bf-dropdown-item:focus-visible");
    expect(circCss).toContain(".bf-search-input:focus-visible");
    expect(circCss).toContain("prefers-reduced-motion: reduce");
  });
});

describe("Wave 3 UI/UX — Test 66: Focus Traps, Escape Close, ARIA & Keyboard Navigation", () => {
  it("BorrowHistoryModals implements focus trap, Escape close, body scroll lock, and ARIA dialog attributes on all modals", () => {
    const src = readSrc("src/components/circulation/BorrowHistoryModals.tsx");
    expect(src).toContain("function useDialogTrap");
    expect(src).toContain('e.key === "Escape"');
    expect(src).toContain('e.key === "Tab"');
    expect(src).toContain("prev?.focus()");
    expect(src).toContain("document.body.style.overflow");
    expect(src).toContain("a[href], button:not([disabled])");

    const dialogCount = (src.match(/role="dialog"/g) ?? []).length;
    const modalTrueCount = (src.match(/aria-modal="true"/g) ?? []).length;
    expect(dialogCount).toBeGreaterThanOrEqual(10);
    expect(modalTrueCount).toBe(dialogCount);

    // EditCardModal book search combobox ARIA
    expect(src).toContain('aria-controls="ec-book-listbox"');
    expect(src).toContain('id="ec-book-listbox"');
    expect(src).toContain('role="listbox"');
    expect(src).toContain('role="option"');
  });

  it("BorrowHistoryView supports keyboard arrow tab switching, tabpanel ARIA, and descriptive action labels", () => {
    const src = readSrc("src/components/circulation/BorrowHistoryView.tsx");
    expect(src).toContain('role="tablist"');
    expect(src).toContain('role="tab"');
    expect(src).toContain('role="tabpanel"');
    expect(src).toContain('aria-controls="bh-records-panel"');
    expect(src).toContain('e.key === "ArrowRight"');
    expect(src).toContain('e.key === "ArrowLeft"');
    expect(src).toContain('aria-label={`View details for ${c.fullname}`}');
    expect(src).toContain('aria-label={`Print library card for ${c.fullname}`}');
  });

  it("BorrowingFormView implements modal focus trap, Escape close, tablist keyboard nav, and combobox ARIA", () => {
    const src = readSrc("src/components/circulation/BorrowingFormView.tsx");
    expect(src).toContain('role="dialog"');
    expect(src).toContain('aria-modal="true"');
    expect(src).toContain('aria-labelledby="bf-confirm-title"');
    expect(src).toContain('e.key === "Escape" && !submitting');
    expect(src).toContain("document.body.style.overflow");
    expect(src).toContain('aria-controls="bf-form-panel"');
    expect(src).toContain('aria-controls="bf-member-listbox"');
    expect(src).toContain('aria-controls="bf-book-listbox"');
    expect(src).toContain("aria-activedescendant");
    expect(src).toContain('role="tabpanel"');
  });

  it("layout shells and sidebars include skip links, drawer focus traps, Escape handlers, and ARIA labels", () => {
    const staffShell = readSrc("src/components/layout/StaffShell.tsx");
    expect(staffShell).toContain('href="#main-content"');
    expect(staffShell).toContain('id="main-content"');

    const memberShell = readSrc("src/components/layout/MemberShell.tsx");
    expect(memberShell).toContain('href="#main-content"');
    expect(memberShell).toContain('id="main-content"');
    expect(memberShell).toContain("function useDrawerFocusTrap");
    expect(memberShell).toContain('role="dialog"');
    expect(memberShell).toContain('aria-modal="true"');
    expect(memberShell).toContain('aria-label="Member navigation"');
    expect(memberShell).toContain('aria-labelledby="notif-drawer-title"');
    expect(memberShell).toContain('aria-label="Events Calendar"');
    expect(memberShell).toContain('<span className="sr-only">Account &amp; Settings</span>');
    expect(memberShell).toContain('aria-label="Log Out"');
    expect(memberShell).toContain("aria-expanded={mobileOpen}");
    expect(memberShell).toContain("aria-expanded={notifOpen}");

    const staffSidebar = readSrc("src/components/layout/StaffSidebar.tsx");
    expect(staffSidebar).toContain('role="dialog"');
    expect(staffSidebar).toContain('aria-modal="true"');
    expect(staffSidebar).toContain('aria-label="Staff navigation"');
    expect(staffSidebar).toContain('aria-label="Admin navigation"');
    expect(staffSidebar).toContain('aria-label="Librarian navigation"');
    expect(staffSidebar).toContain('aria-label="Search navigation"');
    expect(staffSidebar).toContain('e.key === "Escape"');
    expect(staffSidebar).toContain("aria-expanded={!isCompact ? isOpen : undefined}");

    const adminFooter = readSrc("src/components/layout/AdminFooter.tsx");
    const librarianFooter = readSrc("src/components/layout/LibrarianFooter.tsx");
    expect(adminFooter).toContain("min-h-[44px]");
    expect(librarianFooter).toContain("min-h-[44px]");
  });

  it("system-settings modal implements focus trap, Escape close, tab keyboard nav, and ARIA dialog attributes", () => {
    const src = readSrc("src/app/(staff)/system-settings/page.tsx");
    expect(src).toContain('role="dialog"');
    expect(src).toContain('aria-modal="true"');
    expect(src).toContain('aria-labelledby="lockdown-confirm-title"');
    expect(src).toContain('aria-describedby="lockdown-confirm-desc"');
    expect(src).toContain('e.key === "Escape" && !saving');
    expect(src).toContain('e.key === "Tab" && lockModalRef.current');
    expect(src).toContain("prevFocused?.focus()");
    expect(src).toContain('e.key === "ArrowRight"');
    expect(src).toContain('e.key === "ArrowLeft"');
    expect(src).toContain('role="tabpanel"');
  });
});

describe("Wave 3 UI/UX — Test 93: Data Retention & Legal Hold UI", () => {
  it("renders Data Retention & Legal Hold card with active retention windows and locked purge actions", () => {
    const src = readSrc("src/app/(staff)/system-settings/page.tsx");
    expect(src).toContain("Data Retention &amp; Legal Hold");
    expect(src).toContain("RETENTION_WINDOWS");
    expect(src).toContain("5 Years");
    expect(src).toContain("1 Year");
    expect(src).toContain("90 Days");
    expect(src).toContain("useState<boolean>(true)");
    expect(src).toContain("Legal Hold Active — Purge Locked");
    expect(src).toContain("Purge Expired Records");
    expect(src).toContain("Clear Log History");
    expect(src).toContain("disabled={legalHoldActive || true}");
    expect(src).toContain('aria-disabled="true"');
    expect(src).toContain("Locked by Legal Hold");
    expect(src).toContain("Not available yet");
  });
});
