import crypto from "node:crypto";

/**
 * Verifies `Authorization: Bearer <CRON_SECRET>` using constant-time
 * `crypto.timingSafeEqual` on equal-length UTF-8 buffers.
 */
export function isAuthorizedCronRequest(request: Request): boolean {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret) return false;

  const authHeader = request.headers.get("authorization");
  if (!authHeader) return false;

  const expected = `Bearer ${cronSecret}`;
  const providedBuf = Buffer.from(authHeader, "utf-8");
  const expectedBuf = Buffer.from(expected, "utf-8");
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}
