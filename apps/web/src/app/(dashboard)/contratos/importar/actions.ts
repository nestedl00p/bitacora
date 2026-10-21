"use server";

import Anthropic from "@anthropic-ai/sdk";
import { excelImport, excelImportInput, ImportProposalSchema, proposalMapping, runStructured } from "@bitacora/agents";
import type { Json } from "@bitacora/db";
import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { dbFailure } from "@/lib/action";
import { agentHost, aiConfigured } from "@/lib/agents/host";
import { FIELDS, planImport, REQUIRED_FIELDS } from "@/lib/import/schedule";
import { requireMembership, requireUser } from "@/lib/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const MAX_ROWS = 5000;

const Input = z.object({
  rows: z.array(z.array(z.union([z.string().max(1000), z.number(), z.boolean(), z.null()])).max(200)).max(MAX_ROWS),
  mapping: z.object(Object.fromEntries(FIELDS.map((f) => [f, z.number().int().min(0).max(199).nullable()]))),
  dateOrder: z.enum(["dmy", "mdy"]),
  policyId: z.uuid().nullable(),
  /** The import assistant's suggestion this mapping came from, marked applied on success. */
  proposalId: z.uuid().nullable().optional(),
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
  if (input.data.proposalId) {
    await supabase.rpc("resolve_agent_draft", { p_draft: input.data.proposalId, p_status: "applied", p_result: null as unknown as string });
  }
  revalidatePath("/", "layout");
  return { stats: data as Extract<ImportResult, { stats: unknown }>["stats"] };
}

const Suggest = z.object({
  headers: z.array(z.string().max(200)).max(200),
  rows: z.array(z.array(z.union([z.string().max(1000), z.number(), z.boolean(), z.null()])).max(200)).max(25),
});

export type SuggestResult =
  | { error: string }
  | { proposalId: string; mapping: Record<string, number | null>; dateOrder: "dmy" | "mdy"; layout: string; notes: string; flaggedRows: number[] };

/**
 * The import assistant's reading of the sheet: which column holds which field, the date
 * order, and rows that look wrong. It only fills in the mapping; the preview and the import
 * are the same as without it. Sends the headers and the first 25 rows, no more.
 */
export async function suggestMapping(raw: unknown): Promise<SuggestResult> {
  const [m, user] = await Promise.all([requireMembership(), requireUser()]);
  const t = await getTranslations();
  if (m.role !== "owner") return { error: t("common.ownerOnly") };
  const input = Suggest.safeParse(raw);
  if (!input.success) return { error: t("common.invalid") };
  if (!aiConfigured()) return { error: t("agents.noKey") };

  const admin = createAdminClient();
  const host = agentHost(admin, { orgId: m.orgId, timezone: m.timezone, source: `user:${user.id}` });
  const fields = FIELDS.map((key) => ({ key, label: t(`import.fields.${key}`), required: REQUIRED_FIELDS.includes(key) }));
  const r = await runStructured({
    client: new Anthropic(),
    host,
    agent: excelImport,
    schema: ImportProposalSchema,
    input: excelImportInput({ fields, headers: input.data.headers, rows: input.data.rows }),
  });
  if (r.status === "capped") return { error: t(r.budget.reason === "cap_reached" ? "agents.errors.capped" : "agents.errors.disabled") };
  if (r.status !== "done") return { error: t("agents.errors.failed") };

  const mapping = proposalMapping(r.output, fields, input.data.headers.length);
  const flaggedRows = r.output.flaggedRows.map((f) => f.row);
  const proposalId = await host.createDraft({
    agent: "excel_import",
    sessionId: null,
    kind: "import_mapping",
    summary: r.output.notes.slice(0, 300) || "Columnas sugeridas",
    payload: { mapping, date_order: r.output.dateOrder, layout: r.output.layout, flagged_rows: r.output.flaggedRows, notes: r.output.notes },
  });
  return { proposalId, mapping, dateOrder: r.output.dateOrder, layout: r.output.layout, notes: r.output.notes, flaggedRows };
}
