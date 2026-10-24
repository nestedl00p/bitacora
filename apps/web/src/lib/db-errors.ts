import type { DbRuleHint } from "@bitacora/db";

interface DbError {
  code?: string;
  hint?: string | null;
  details?: string | null;
  message: string;
}

/** Message key under "errors" plus values, for a database error raised by RLS, a constraint or a trigger. */
export function dbErrorKey(error: DbError): { key: string; values?: Record<string, string> } {
  const hint = error.hint as DbRuleHint | undefined;
  switch (hint) {
    case "machine_overlap":
      return { key: "machineOverlap", values: { machine: error.details ?? "" } };
    case "plan_limit:machines":
      return { key: "planMachines" };
    case "plan_limit:users":
      return { key: "planUsers" };
    case "immutable":
      return { key: "immutable" };
    case "policy_missing":
      return { key: "policyMissing" };
    case "no_machines":
      return { key: "noMachines" };
    case "not_draft":
      return { key: "notDraft" };
    case "not_active":
    case "contract_closed":
      return { key: "notActive" };
    case "end_before_on_rent":
      return { key: "endBeforeOnRent" };
    case "last_owner":
      return { key: "lastOwner" };
    case "pin_format":
      return { key: "pinFormat" };
    case "pin_weak":
      return { key: "pinWeak" };
    case "pin_taken":
      return { key: "pinTaken" };
    case "contract_unsigned":
      return { key: "contractUnsigned" };
    case "run_not_draft":
      return { key: "runNotDraft" };
    case "payment_run":
      return { key: "paymentRun" };
    case "draft_resolved":
      return { key: "draftResolved" };
    case "no_open_downtime":
      return { key: "noOpenDowntime" };
    case "draft_kind":
      return { key: "invalid" };
    case "parts_stock":
      return { key: "partsStock" };
    case "cost_required":
      return { key: "costRequired" };
    case "order_final":
      return { key: "orderFinal" };
    case "order_empty":
      return { key: "orderEmpty" };
  }
  if (error.message.includes("billing_runs_no_overlap")) return { key: "runOverlap" };
  if (error.message.includes("downtime_one_open_per_machine")) return { key: "downtimeOpen" };
  if (error.message.includes("downtime_no_overlap")) return { key: "downtimeOverlap" };
  switch (error.code) {
    case "42501":
      return { key: "forbidden" };
    case "23505":
      return { key: "duplicate" };
    case "23503":
      return { key: "inUse" };
    case "23514":
      return { key: "invalid" };
  }
  return { key: "unexpected", values: { message: error.message } };
}
