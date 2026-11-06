import "server-only";
import type { ActionResult } from "@bitacora/actions";
import { getTranslations } from "next-intl/server";
import { dbErrorKey } from "./db-errors";

/** What every form action returns to its useActionState hook. */
export interface ActionState {
  error?: string;
  ok?: boolean;
}

/** A translated message for a database error. */
export async function dbFailure(error: { code?: string; hint?: string | null; details?: string | null; message: string }): Promise<ActionState> {
  const t = await getTranslations("errors");
  const { key, values } = dbErrorKey(error);
  return { error: t(key, values) };
}

export async function failure(key: string, values?: Record<string, string | number>): Promise<ActionState> {
  const t = await getTranslations();
  return { error: t(key, values) };
}

/** The form state for what a shared action (@bitacora/actions) returned, translated. */
export async function toState(result: ActionResult): Promise<ActionState> {
  if (result.ok) return { ok: true };
  return "db" in result ? dbFailure(result.db) : failure(result.key, result.values);
}

/** FormData as a plain object with blank strings dropped, ready for a Zod schema. */
export function formValues(form: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of form) {
    if (typeof v === "string" && v.trim() !== "" && !k.startsWith("$ACTION")) out[k] = v.trim();
  }
  return out;
}
