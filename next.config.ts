import type { NextConfig } from "next";

const ALLOWED_MEDIA_ORIGINS = [
  "https://covers.openlibrary.org",
  "https://books.google.com",
  "https://images.unsplash.com",
  "https://*.supabase.co",
].join(" ");

/**
 * Builds the Content-Security-Policy header value dynamically per environment.
 *
 * Production omits `'unsafe-inline'` and `'unsafe-eval'` from `script-src`, restricting
 * script execution to `'self'` and explicit HTTPS origins. Non-production dev mode retains
 * `'unsafe-inline'` and `'unsafe-eval'` strictly for Next.js Fast Refresh / HMR.
 *
 * Nonce / Hash Strategy (for any future inline script needs in production):
 * 1. Per-request cryptographic nonce: generate a random base64 nonce via `crypto.randomUUID()`
 *    in `src/middleware.ts`, pass it to Server Components on the `x-nonce` request header,
 *    set `script-src 'self' 'nonce-<value>' 'strict-dynamic' ...` on the response CSP, and
 *    attach `nonce={nonce}` on Next.js `<Script>` / `<script>` tags.
 * 2. Static inline script hashes: compute SHA-256 digests (`'sha256-...'`) at build time
 *    for deterministic bootstrap snippets instead of allowing `'unsafe-inline'`.
 */
export function buildCspHeader(
  isProd: boolean = process.env.NODE_ENV === "production"
): string {
  const scriptSrc = isProd
    ? `script-src 'self' ${ALLOWED_MEDIA_ORIGINS}`
    : `script-src 'self' 'unsafe-inline' 'unsafe-eval' ${ALLOWED_MEDIA_ORIGINS}`;

  return [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    `img-src 'self' data: blob: ${ALLOWED_MEDIA_ORIGINS}`,
    "connect-src 'self' https://*.supabase.co https://api.dropboxapi.com https://content.dropboxapi.com",
    "frame-src 'self' https://www.google.com",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}

const PRIVATE_NO_CACHE_HEADERS = [
  {
    key: "Cache-Control",
    value: "private, no-store, no-cache, must-revalidate",
  },
  { key: "Pragma", value: "no-cache" },
];

const PRIVATE_NO_CACHE_SOURCES = [
  "/api/auth/:path*",
  "/api/user/:path*",
  "/api/admin/:path*",
  "/api/staff/:path*",
  "/api/dashboard/:path*",
  "/api/backup",
  "/api/error-logs",
  "/api/storage/:path*",
  "/logout",
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  images: {
    unoptimized: true,
    remotePatterns: [
      { protocol: "https", hostname: "covers.openlibrary.org" },
      { protocol: "https", hostname: "books.google.com" },
      { protocol: "https", hostname: "images.unsplash.com" },
      { protocol: "https", hostname: "*.supabase.co" },
    ],
  },
  async headers() {
    const csp = buildCspHeader();
    return [
      {
        source: "/(.*)",
        headers: [
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Content-Security-Policy", value: csp },
        ],
      },
      {
        source: "/api/public/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, s-maxage=60, stale-while-revalidate=300",
          },
        ],
      },
      ...PRIVATE_NO_CACHE_SOURCES.map((source) => ({
        source,
        headers: PRIVATE_NO_CACHE_HEADERS,
      })),
    ];
  },
};

export default nextConfig;
