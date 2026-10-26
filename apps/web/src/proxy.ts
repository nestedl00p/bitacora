import { type NextRequest, NextResponse } from "next/server";
import { isHiddenPath, MAINTENANCE_ONLY } from "@/lib/modules";
import { updateSession } from "@/lib/supabase/proxy";

export function proxy(request: NextRequest) {
  if (MAINTENANCE_ONLY && isHiddenPath(request.nextUrl.pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = "/mantenimiento";
    url.search = "";
    return NextResponse.redirect(url);
  }
  return updateSession(request);
}

export const config = {
  // Everything except static assets. The QR reporter skips the session in updateSession.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
