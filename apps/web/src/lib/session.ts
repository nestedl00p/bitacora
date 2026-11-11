import "server-only";
import type { Role } from "@bitacora/actions";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { asFuelUnit, type FuelUnit } from "./fuel";
import { createClient } from "./supabase/server";
import { timed } from "./timing";

/** Cookie holding the org the user last worked in, for users who belong to several. */
export const ORG_COOKIE = "bitacora_org";

export interface CurrentUser {
  id: string;
  email: string | null;
}

/** The verified signed-in user, or null. Memoized per request. */
export const getUser = cache(async (): Promise<CurrentUser | null> => {
  const supabase = await createClient();
  const { data } = await timed("auth", supabase.auth.getClaims());
  if (!data?.claims) return null;
  return { id: data.claims.sub, email: (data.claims.email as string | undefined) ?? null };
});

export async function requireUser(): Promise<CurrentUser> {
  const user = await getUser();
  if (!user) redirect("/login");
  return user;
}

export interface Membership {
  orgId: string;
  orgName: string;
  role: Role;
  timezone: string;
  /** What fuel is entered and shown in (it's stored in liters). */
  fuelUnit: FuelUnit;
  displayName: string | null;
  plan: { id: string; name: string; maxMachines: number | null; maxUsers: number | null };
}

/**
 * The org the user is working in. Sends users without an org to onboarding, and users whose
 * only orgs are suspended to /suspendida.
 * Authorization still happens in the database (RLS); this only picks what to show.
 */
export const requireMembership = cache(async (): Promise<Membership> => {
  const user = await requireUser();
  const supabase = await createClient();
  const { data } = await timed(
    "membership",
    supabase
      .from("org_members")
      .select("org_id, role, display_name, orgs(name, timezone, fuel_unit, suspended_at, plans(id, name, max_machines, max_users))")
      .eq("user_id", user.id)
      .order("created_at"),
  );
  if (!data || data.length === 0) redirect("/onboarding");

  const preferred = (await cookies()).get(ORG_COOKIE)?.value;
  // A company the backoffice suspended is closed to its members; someone who also belongs to
  // another one keeps working there.
  const open = data.filter((r) => !r.orgs?.suspended_at);
  if (open.length === 0) redirect("/suspendida");
  const m = open.find((r) => r.org_id === preferred) ?? open[0]!;
  const org = m.orgs!;
  return {
    orgId: m.org_id,
    orgName: org.name,
    role: m.role,
    timezone: org.timezone,
    fuelUnit: asFuelUnit(org.fuel_unit),
    displayName: m.display_name,
    plan: {
      id: org.plans!.id,
      name: org.plans!.name,
      maxMachines: org.plans!.max_machines,
      maxUsers: org.plans!.max_users,
    },
  };
});

/** One clock reading per request, so every component on a page agrees on "now". */
export const requestTime = cache((): number => Date.now());
