"use server";

import type { Json } from "@bitacora/db";
import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { dbFailure } from "@/lib/action";
import { FIELDS, planImport } from "@/lib/import/schedule";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

const MAX_ROWS = 5000;

const Input = z.object({
  rows: z.array(z.array(z.union([z.string().max(1000), z.number(), z.boolean(), z.null()])).max(200)).max(MAX_ROWS),
  mapping: z.object(Object.fromEntries(FIELDS.map((f) => [f, z.number().int().min(0).max(199).nullable()]))),
  dateOrder: z.enum(["dmy", "mdy"]),
  policyId: z.uuid().nullable(),
});

export type ImportResult =
  | { error: string }
  | {
      stats: {
        customers_created: number;
        customers_matched: number;
        machines_created: number;
        machines_matched: number;
        categories_created: number;
        contracts_created: number;
        contracts_skipped: number;
      };
    };

/**
 * Imports a spreadsheet. The browser sends the raw cells and the column mapping; the plan is
 * rebuilt here so nothing computed in the browser is trusted. Rows with errors are skipped,
 * exactly as the preview showed; everything else is written in one transaction.
 */
export async function importSchedule(raw: unknown): Promise<ImportResult> {
  const m = await requireMembership();
  const t = await getTranslations();
  if (m.role !== "owner") return { error: t("common.ownerOnly") };
  const input = Input.safeParse(raw);
  if (!input.success) return { error: t("common.invalid") };

  const plan = planImport(input.data.rows, input.data.mapping as Parameters<typeof planImport>[1], {
    dateOrder: input.data.dateOrder,
    timezone: m.timezone,
    now: new Date().toISOString(),
  });
  if (plan.payload.contracts.length === 0) return { error: t("import.nothing") };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("import_schedule", {
    p_org: m.orgId,
    // The payload is plain JSON; optional fields are simply absent.
    p: { ...plan.payload, policy_id: input.data.policyId } as unknown as Json,
  });
  if (error) return { error: (await dbFailure(error)).error! };
  revalidatePath("/", "layout");
  return { stats: data as Extract<ImportResult, { stats: unknown }>["stats"] };
}
