import "server-only";
import { notFound } from "next/navigation";
import { isAdminEmail } from "./backoffice";
import { requireUser } from "./session";

export interface Admin {
  id: string;
  email: string;
  /** How the audit log names what this person does from the backoffice. */
  actor: string;
}

/**
 * The signed-in person, if they run the platform (ADMIN_EMAILS); a 404 for everyone else, so
 * the backoffice doesn't show that it exists. Call it at the top of every /admin page and
 * action: the service-role client they use bypasses RLS, so this check is the only gate.
 */
export async function requireAdmin(): Promise<Admin> {
  const user = await requireUser();
  if (!isAdminEmail(user.email)) notFound();
  const email = user.email!.toLowerCase();
  return { id: user.id, email, actor: `admin:${email}` };
}
