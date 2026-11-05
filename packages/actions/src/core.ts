import type { Database } from "@bitacora/db";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FuelUnit } from "./fuel";

/** A Supabase client acting as the signed-in member, so RLS decides what each write may touch. */
export type Db = SupabaseClient<Database>;

// Written out until the field_roles migration is in the generated types.
export type Role = "owner" | "staff" | "mechanic" | "operator";

/** What an action needs to know about who is calling. The web's Membership is one. */
export interface Member {
  orgId: string;
  role: Role;
  timezone: string;
  fuelUnit: FuelUnit;
}

export interface DbError {
  code?: string;
  hint?: string | null;
  details?: string | null;
  message: string;
}

/**
 * What every action returns. Failures carry a message key (from es.json) or the database error,
 * untranslated: the web and the app each turn them into text.
 */
export type ActionResult<T extends object = object> =
  | ({ ok: true } & T)
  | { ok: false; key: string; values?: Record<string, string | number> }
  | { ok: false; db: DbError };

export const done = { ok: true } as const;

export const fail = (key: string, values?: Record<string, string | number>): ActionResult<never> =>
  values ? { ok: false, key, values } : { ok: false, key };

export const dbFail = (db: DbError): ActionResult<never> => ({ ok: false, db });

/** Hour meters keep one decimal. */
export const tenths = (n: number): number => Math.round(n * 10) / 10;

/** Quantities keep two decimals. */
export const hundredths = (n: number): number => Math.round(n * 100) / 100;
