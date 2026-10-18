import "server-only";
import { timingSafeEqual } from "node:crypto";

/**
 * Scheduled jobs (/api/cron/*) run without a user. Vercel Cron sends CRON_SECRET as a bearer
 * token; without the variable the jobs refuse to run rather than being open to anyone.
 */
export function cronAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** The app's public address for links in messages: APP_URL, else the address the job was called on. */
export const publicUrl = (request: Request) => (process.env.APP_URL || new URL(request.url).origin).replace(/\/$/, "");
