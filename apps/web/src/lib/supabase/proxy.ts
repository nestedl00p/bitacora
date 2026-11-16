import type { Database } from "@bitacora/db";
import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";
import { SUPABASE_KEY, SUPABASE_URL } from "./env";

/** Open to signed-out visitors: the landing page ("/" exactly), sign-in and the privacy policy. */
const PUBLIC_PATHS = ["/login", "/auth", "/privacidad"];
const isPublic = (pathname: string) => pathname === "/" || PUBLIC_PATHS.some((p) => pathname.startsWith(p));

/**
 * The QR reporter and its PWA files are used in the field without an account (a staff PIN
 * authorizes each report), so they skip the session entirely. So do the WhatsApp webhook
 * (signed by Meta) and the scheduled jobs (CRON_SECRET).
 */
const NO_SESSION_PATHS = ["/m/", "/api/qr/", "/api/whatsapp", "/api/cron/", "/sw.js", "/manifest.webmanifest"];

/** Refreshes the auth session cookie on every request and sends signed-out users to /login. */
export async function updateSession(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (NO_SESSION_PATHS.some((p) => pathname.startsWith(p))) return NextResponse.next();

  let response = NextResponse.next({ request });
  const supabase = createServerClient<Database>(SUPABASE_URL, SUPABASE_KEY, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (toSet, headers) => {
        for (const { name, value } of toSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of toSet) response.cookies.set(name, value, options);
        for (const [key, value] of Object.entries(headers ?? {})) response.headers.set(key, value);
      },
    },
  });

  // Verifies the JWT; don't run code between client creation and this call.
  const { data } = await supabase.auth.getClaims();
  const signedIn = !!data?.claims;

  if (!signedIn && !isPublic(pathname)) {
    const url = request.nextUrl.clone();
    const { search } = request.nextUrl;
    url.pathname = "/login";
    // Back to the page they asked for once they sign in (a link from the phone app, mostly).
    url.search = `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }
  return response;
}
