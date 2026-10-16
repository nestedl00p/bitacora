import "server-only";
import { headers } from "next/headers";

/**
 * The app's public address, for links that leave the browser (QR labels). APP_URL wins, so a
 * label printed from localhost can still point at an address a phone can reach.
 */
export async function appOrigin(): Promise<string> {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const local = /^(localhost|127\.|\[::1\])/.test(host);
  return `${h.get("x-forwarded-proto") ?? (local ? "http" : "https")}://${host}`;
}
