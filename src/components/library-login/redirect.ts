const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const PROTOCOL_SCHEME_RE = /^[a-zA-Z][a-zA-Z\d+.-]*:/;

/**
 * Validates that a redirect target is a safe relative path starting with a single "/"
 * (never "//", "/\\", backslashes, or external/script schemes such as https: or javascript:).
 */
export function getSafeRedirectPath(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  if (CONTROL_CHARS_RE.test(raw)) return null;

  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (PROTOCOL_SCHEME_RE.test(trimmed)) return null;
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;
  if (trimmed.includes("\\") || trimmed.startsWith("/\\")) return null;

  let decoded = trimmed;
  try {
    decoded = decodeURIComponent(trimmed);
  } catch {
    return null;
  }
  if (
    CONTROL_CHARS_RE.test(decoded) ||
    decoded.startsWith("//") ||
    decoded.includes("\\") ||
    decoded.startsWith("/\\")
  ) {
    return null;
  }

  try {
    const baseOrigin = "https://library.local";
    const resolved = new URL(trimmed, baseOrigin);
    if (resolved.origin !== baseOrigin) return null;
    if (!resolved.pathname.startsWith("/") || resolved.pathname.startsWith("//")) {
      return null;
    }
    if (resolved.pathname === "/login") return null;
    return `${resolved.pathname}${resolved.search}${resolved.hash}`;
  } catch {
    return null;
  }
}

export function isSafeRedirectPath(raw: string | null | undefined): boolean {
  return getSafeRedirectPath(raw) !== null;
}

export function resolveSafeRedirectPath(
  raw: string | null | undefined,
  fallback = "/user/home"
): string {
  return getSafeRedirectPath(raw) ?? fallback;
}
