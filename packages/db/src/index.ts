import type { Database, Json } from "./database.types";

export type { Database, Json };

type PublicSchema = Database["public"];
export type Tables<T extends keyof PublicSchema["Tables"]> = PublicSchema["Tables"][T]["Row"];
export type TablesInsert<T extends keyof PublicSchema["Tables"]> = PublicSchema["Tables"][T]["Insert"];
export type TablesUpdate<T extends keyof PublicSchema["Tables"]> = PublicSchema["Tables"][T]["Update"];
export type Enums<T extends keyof PublicSchema["Enums"]> = PublicSchema["Enums"][T];

/** Every table that carries org_id (kept in sync with the schema by test/isolation.test.ts). */
export const ORG_TABLES = [
  "adjustments",
  "agent_drafts",
  "agent_jobs",
  "agent_sessions",
  "agent_usage",
  "audit_log",
  "billing_policies",
  "billing_policy_versions",
  "billing_runs",
  "contract_machines",
  "contracts",
  "customers",
  "downtime_events",
  "extras",
  "holidays",
  "machine_categories",
  "machines",
  "maintenance_events",
  "maintenance_schedules",
  "notifications",
  "org_members",
  "payments",
  "usage_readings",
] as const satisfies readonly (keyof PublicSchema["Tables"])[];

/** Org tables only owners can read: agent transcripts, AI usage and jobs. */
export const OWNER_ONLY_TABLES: readonly (typeof ORG_TABLES)[number][] = ["agent_jobs", "agent_sessions", "agent_usage"];

/** Hints raised by database triggers (see supabase/migrations/*_security.sql). */
export type DbRuleHint =
  | "immutable"
  | "last_owner"
  | "plan_limit:machines"
  | "plan_limit:users"
  | "machine_overlap"
  | "policy_missing"
  | "no_machines"
  | "not_draft"
  | "not_active"
  | "contract_closed"
  | "end_before_on_rent"
  | "pin_format"
  | "pin_weak"
  | "pin_taken"
  | "contract_unsigned"
  | "run_not_draft"
  | "payment_run"
  | "draft_resolved"
  | "draft_kind"
  | "no_open_downtime"
  | "parts_stock"
  | "cost_required"
  | "order_final"
  | "order_empty";

export { type AdjustmentRow, loadBillingInput, toBillingInput, type BillingSources } from "./billing";
