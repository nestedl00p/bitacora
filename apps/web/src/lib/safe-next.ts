/**
 * Where to go after signing in: the page the visitor asked for, if it's a path on this site.
 * Anything that could leave the site ("//host", "/\host", a full URL) is dropped.
 */
export function safeNext(next: string | null | undefined): string | null {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\") || /[\u0000-\u001f]/.test(next)) return null;
  if (next === "/login" || next.startsWith("/login?") || next.startsWith("/auth")) return null;
  return next;
}
