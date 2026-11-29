import dns from "node:dns/promises";
import net from "node:net";
import {
  COVER_NAME_RE,
  DROPBOX_FOLDERS,
  MAX_UPLOAD_BYTES,
  detectImageSignature,
  downloadDropboxAsset,
  uploadFileToDropboxFolder,
} from "@/lib/storage";
import { ValidationError } from "@/lib/errors";

const DEFAULT_MAX_REDIRECTS = 3;
const DEFAULT_FETCH_TIMEOUT_MS = 5000;

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
]);

/** Error thrown when an external URL or redirect target violates SSRF boundaries. */
export class SSRFBlockedError extends ValidationError {
  constructor(message: string) {
    super(message);
    this.name = "SSRFBlockedError";
  }
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    nums.push(n);
  }
  return [nums[0], nums[1], nums[2], nums[3]];
}

function isUnsafeIpv4Octets([a, b, c]: [number, number, number, number]): boolean {
  // 0.0.0.0/8 ("this network")
  if (a === 0) return true;
  // 10.0.0.0/8 (RFC1918)
  if (a === 10) return true;
  // 100.64.0.0/10 (CGNAT / shared address space)
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 127.0.0.0/8 (loopback)
  if (a === 127) return true;
  // 169.254.0.0/16 (link-local & cloud metadata 169.254.169.254)
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12 (RFC1918)
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.0.0.0/24 (IETF protocol assignments) & 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  // 192.168.0.0/16 (RFC1918)
  if (a === 192 && b === 168) return true;
  // 198.18.0.0/15 (benchmarking) & 198.51.100.0/24 (TEST-NET-2)
  if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return true;
  // 203.0.113.0/24 (TEST-NET-3)
  if (a === 203 && b === 0 && c === 113) return true;
  // 224.0.0.0/4 (multicast) & 240.0.0.0/4 (reserved / broadcast)
  if (a >= 224) return true;
  return false;
}

function normalizeHostname(rawHost: string): string {
  const trimmed = rawHost.trim().toLowerCase().replace(/\.+$/, "");
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function expandIpv6ToWords(ip: string): number[] | null {
  const zoneIdx = ip.indexOf("%");
  const clean = zoneIdx === -1 ? ip : ip.slice(0, zoneIdx);
  if (!clean) return null;

  // Handle embedded dotted IPv4 tail (e.g. ::ffff:127.0.0.1 or ::127.0.0.1)
  const lastColon = clean.lastIndexOf(":");
  let headPart = clean;
  let embeddedWords: number[] | null = null;
  if (lastColon !== -1 && clean.slice(lastColon + 1).includes(".")) {
    const v4 = parseIpv4Octets(clean.slice(lastColon + 1));
    if (!v4) return null;
    embeddedWords = [(v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]];
    headPart = clean.slice(0, lastColon);
    if (!headPart.includes(":")) headPart = `${headPart}:`;
  }

  const targetTotalWords = embeddedWords ? 6 : 8;
  const halves = headPart.split("::");
  if (halves.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const groups = side.split(":");
    const words: number[] = [];
    for (const g of groups) {
      if (!/^[0-9a-f]{1,4}$/i.test(g)) return null;
      words.push(parseInt(g, 16));
    }
    return words;
  };

  if (halves.length === 1) {
    const words = parseSide(halves[0]);
    if (!words || words.length !== targetTotalWords) return null;
    return embeddedWords ? [...words, ...embeddedWords] : words;
  }

  const left = parseSide(halves[0]);
  const right = parseSide(halves[1]);
  if (!left || !right) return null;
  const missing = targetTotalWords - left.length - right.length;
  if (missing < 0) return null;

  return [...left, ...new Array<number>(missing).fill(0), ...right, ...(embeddedWords ?? [])];
}

/**
 * Returns true if the given IPv4 or IPv6 address belongs to loopback, link-local,
 * cloud metadata, RFC1918 private, CGNAT, ULA, multicast, or reserved ranges.
 */
export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = normalizeHostname(rawIp);
  if (!ip) return true;

  const v4 = parseIpv4Octets(ip);
  if (v4) {
    return isUnsafeIpv4Octets(v4);
  }

  const words = expandIpv6ToWords(ip);
  if (!words || words.length !== 8) {
    return true;
  }

  const isAllZeroPrefix =
    words[0] === 0 &&
    words[1] === 0 &&
    words[2] === 0 &&
    words[3] === 0 &&
    words[4] === 0;

  // :: (unspecified) and ::1 (loopback)
  if (isAllZeroPrefix && words[5] === 0 && words[6] === 0 && (words[7] === 0 || words[7] === 1)) {
    return true;
  }

  // ::ffff:0:0/96 (IPv4-mapped IPv6) & ::/96 (IPv4-compatible IPv6)
  if (isAllZeroPrefix && (words[5] === 0xffff || words[5] === 0)) {
    const octets: [number, number, number, number] = [
      (words[6] >>> 8) & 0xff,
      words[6] & 0xff,
      (words[7] >>> 8) & 0xff,
      words[7] & 0xff,
    ];
    return isUnsafeIpv4Octets(octets);
  }

  // 64:ff9b::/96 (NAT64)
  if (
    words[0] === 0x0064 &&
    words[1] === 0xff9b &&
    words[2] === 0 &&
    words[3] === 0 &&
    words[4] === 0 &&
    words[5] === 0
  ) {
    const octets: [number, number, number, number] = [
      (words[6] >>> 8) & 0xff,
      words[6] & 0xff,
      (words[7] >>> 8) & 0xff,
      words[7] & 0xff,
    ];
    return isUnsafeIpv4Octets(octets);
  }

  // 100::/64 (discard-only)
  if (words[0] === 0x0100 && words[1] === 0 && words[2] === 0 && words[3] === 0) {
    return true;
  }

  // fc00::/7 (Unique Local Addresses)
  if ((words[0] & 0xfe00) === 0xfc00) {
    return true;
  }

  // fe80::/10 (Link-local) and fec0::/10 (Site-local deprecated)
  if ((words[0] & 0xffc0) === 0xfe80 || (words[0] & 0xffc0) === 0xfec0) {
    return true;
  }

  // ff00::/8 (Multicast)
  if ((words[0] & 0xff00) === 0xff00) {
    return true;
  }

  return false;
}

/**
 * Validates that a remote URL uses HTTPS, carries no credentials, does not target
 * localhost/internal hostnames or private/reserved IP ranges, and optionally matches an allowlist.
 */
export function validateSafeExternalUrl(
  rawUrl: string,
  options?: { allowedHosts?: ReadonlySet<string> }
): URL {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new SSRFBlockedError("External URL cannot be empty.");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new SSRFBlockedError("Invalid external URL.");
  }

  if (parsed.protocol !== "https:") {
    throw new SSRFBlockedError(`Disallowed URL protocol: ${parsed.protocol}`);
  }

  if (parsed.username || parsed.password) {
    throw new SSRFBlockedError("Credentials are not permitted in external URLs.");
  }

  const host = normalizeHostname(parsed.hostname);
  if (!host) {
    throw new SSRFBlockedError("External URL is missing a valid hostname.");
  }

  if (
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".home.arpa")
  ) {
    throw new SSRFBlockedError(`Blocked internal or local hostname: ${host}`);
  }

  if (net.isIP(host) !== 0 && isPrivateOrReservedIp(host)) {
    throw new SSRFBlockedError(`Blocked private, loopback, or reserved IP address: ${host}`);
  }

  // Reject integer/hex/octal single-label IPv4 representations if not normalized by URL parser
  if (/^(0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(host)) {
    throw new SSRFBlockedError(`Blocked numeric host representation: ${host}`);
  }

  if (options?.allowedHosts && !options.allowedHosts.has(host)) {
    throw new SSRFBlockedError(`External host is not in the allowed host list: ${host}`);
  }

  return parsed;
}

async function assertResolvedHostIsPublic(hostname: string): Promise<void> {
  const host = normalizeHostname(hostname);
  if (net.isIP(host) !== 0) {
    if (isPrivateOrReservedIp(host)) {
      throw new SSRFBlockedError(`Blocked private, loopback, or reserved IP address: ${host}`);
    }
    return;
  }

  let records: Array<{ address: string }>;
  try {
    records = await dns.lookup(host, { all: true });
  } catch {
    // Allow network/fetch layer to handle DNS resolution failures cleanly when offline or mocked
    return;
  }

  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new SSRFBlockedError(
        `Blocked DNS resolution to private or reserved IP address: ${rec.address}`
      );
    }
  }
}

/**
 * Fetches an external HTTPS resource with strict SSRF checks on the initial URL
 * and every manual HTTP redirect hop.
 */
export async function safeFetchExternalUrl(
  rawUrl: string,
  options?: {
    allowedHosts?: ReadonlySet<string>;
    maxRedirects?: number;
    timeoutMs?: number;
    headers?: HeadersInit;
    next?: NextFetchRequestConfig;
  }
): Promise<Response> {
  const maxRedirects = options?.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
  let currentUrl = validateSafeExternalUrl(rawUrl, { allowedHosts: options?.allowedHosts });

  for (let hop = 0; hop <= maxRedirects; hop++) {
    await assertResolvedHostIsPublic(currentUrl.hostname);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    try {
      response = await fetch(currentUrl.toString(), {
        method: "GET",
        headers: options?.headers,
        redirect: "manual",
        signal: controller.signal,
        ...(options?.next ? { next: options.next } : {}),
      });
    } finally {
      clearTimeout(timer);
    }

    const isRedirect =
      response.status === 301 ||
      response.status === 302 ||
      response.status === 303 ||
      response.status === 307 ||
      response.status === 308;

    if (!isRedirect) {
      return response;
    }

    const location = response.headers.get("location");
    if (!location) {
      throw new SSRFBlockedError("Redirect response is missing a Location header.");
    }
    if (hop === maxRedirects) {
      throw new SSRFBlockedError("Too many redirects while fetching external resource.");
    }

    let nextUrl: URL;
    try {
      nextUrl = new URL(location, currentUrl);
    } catch {
      throw new SSRFBlockedError("Invalid redirect target URL.");
    }

    currentUrl = validateSafeExternalUrl(nextUrl.toString(), {
      allowedHosts: options?.allowedHosts,
    });
  }

  throw new SSRFBlockedError("Too many redirects while fetching external resource.");
}

/**
 * Safely fetches a remote HTTPS image thumbnail after SSRF, redirect, content-type,
 * byte-length, and magic-byte signature validation.
 */
export async function fetchRemoteThumbnail(
  rawUrl: string,
  options?: { allowedHosts?: ReadonlySet<string>; maxBytes?: number }
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  const maxBytes = options?.maxBytes ?? MAX_UPLOAD_BYTES;
  const response = await safeFetchExternalUrl(rawUrl, {
    allowedHosts: options?.allowedHosts,
    headers: { Accept: "image/jpeg,image/png,image/webp,image/gif" },
  });

  if (!response.ok) {
    return null;
  }

  const contentType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (!contentType.startsWith("image/")) {
    throw new ValidationError("Remote thumbnail response is not an image.");
  }

  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredBytes = Number(contentLengthHeader);
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
      throw new ValidationError("Remote thumbnail exceeds maximum allowed size.");
    }
  }

  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength === 0 || bytes.byteLength > maxBytes) {
    return null;
  }

  const sig = detectImageSignature(bytes);
  if (!sig) {
    throw new ValidationError("Remote thumbnail failed image signature verification.");
  }

  return { bytes, contentType };
}

export async function uploadBookCover(file: File): Promise<string> {
  const result = await uploadFileToDropboxFolder("book-covers", file);
  return result.url; // "/cover/<uuid>.<ext>"
}

export async function downloadBookCover(
  name: string
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  if (!COVER_NAME_RE.test(name)) {
    return null;
  }
  const coversDir = DROPBOX_FOLDERS["book-covers"]().replace(/\/+$/, "");
  return downloadDropboxAsset(`${coversDir}/${name}`);
}
