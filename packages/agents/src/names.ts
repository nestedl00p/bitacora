/** Every agent, as plans.agents and orgs.agents_enabled name them. */
export const AGENTS = [
  "policy_setup",
  "field_reporter",
  "customer_assistant",
  "excel_import",
  "billing_reviewer",
  "collections",
  "owner_copilot",
] as const;
export type AgentName = (typeof AGENTS)[number];

export const isAgentName = (s: string): s is AgentName => (AGENTS as readonly string[]).includes(s);

/** The cheap model for high-volume work, and the one for judgment and conversation (build plan, Agents). */
export const HAIKU = "claude-haiku-5-5";
export const SONNET = "claude-sonnet-5-5";

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

/** What an agent may write: a pending record a person applies or dismisses. */
export const DRAFT_KINDS = ["downtime", "reading", "policy", "import_mapping", "handoff", "run_review", "collection_message"] as const;
export type DraftKind = (typeof DRAFT_KINDS)[number];

/** Downtime reason codes, as the QR reporter and the engine's policies use them. */
export const REASON_CODES = ["repair", "parts", "customer_damage", "weather", "maintenance", "other"] as const;
export type ReasonCode = (typeof REASON_CODES)[number];
