// What the backoffice (/admin) works out about a company from its numbers. Pure, so it's tested
// without a database (test/backoffice.test.ts).

/** The emails in ADMIN_EMAILS (comma separated) run the backoffice. */
export function isAdminEmail(email: string | null | undefined, list = process.env.ADMIN_EMAILS ?? ""): boolean {
  if (!email) return false;
  return list
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
    .includes(email.trim().toLowerCase());
}

export interface OrgStats {
  activeMachines: number;
  members: number;
  ownersSignedIn: number;
  contracts: number;
  fieldReports: number;
  lastActivityAt: string | null;
}

export const NO_STATS: OrgStats = { activeMachines: 0, members: 0, ownersSignedIn: 0, contracts: 0, fieldReports: 0, lastActivityAt: null };

/**
 * Where a company is on its way in:
 * - invited: no owner has signed in yet
 * - setup: an owner is in, but there are no machines or nothing has been reported from the field
 * - active: machines loaded and at least one reading or stop reported
 * - suspended: access paused from the backoffice, whatever else is true
 */
export const STAGES = ["invited", "setup", "active", "suspended"] as const;
export type Stage = (typeof STAGES)[number];

export function stageOf(stats: OrgStats, suspendedAt: string | null): Stage {
  if (suspendedAt) return "suspended";
  if (stats.ownersSignedIn === 0) return "invited";
  if (stats.activeMachines === 0 || stats.fieldReports === 0) return "setup";
  return "active";
}

export const STAGE_TONE = { invited: "info", setup: "warn", active: "good", suspended: "bad" } as const;

/** The setup checklist. The first four come from the company's data; the last two are ticked by hand. */
export const SETUP_STEPS = ["ownerSignedIn", "machines", "team", "firstReport", "labels", "setupFee"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];
export const MANUAL_STEPS = ["labels", "setupFee"] as const satisfies readonly SetupStep[];
export type ManualStep = (typeof MANUAL_STEPS)[number];

export interface Milestones {
  labelsDeliveredAt: string | null;
  setupFeePaidAt: string | null;
}

export function setupProgress(stats: OrgStats, milestones: Milestones): { step: SetupStep; done: boolean }[] {
  const done: Record<SetupStep, boolean> = {
    ownerSignedIn: stats.ownersSignedIn > 0,
    machines: stats.activeMachines > 0,
    team: stats.members > 1,
    firstReport: stats.fieldReports > 0,
    labels: !!milestones.labelsDeliveredAt,
    setupFee: !!milestones.setupFeePaidAt,
  };
  return SETUP_STEPS.map((step) => ({ step, done: done[step] }));
}

/** Monthly plan revenue from the companies that aren't suspended, in cents. */
export function monthlyRevenueCents(orgs: { priceCents: number; suspendedAt: string | null }[]): number {
  return orgs.reduce((sum, o) => sum + (o.suspendedAt ? 0 : o.priceCents), 0);
}

/** "3 de 10", or "3" when the plan has no limit; `over` when the company is past its plan. */
export function usage(used: number, max: number | null): { text: string; over: boolean } {
  return max === null ? { text: String(used), over: false } : { text: `${used} / ${max}`, over: used > max };
}

/** Time zones offered when onboarding (the database accepts any IANA zone). */
export const TIMEZONES = [
  "America/El_Salvador",
  "America/Guatemala",
  "America/Tegucigalpa",
  "America/Managua",
  "America/Costa_Rica",
  "America/Panama",
  "America/Mexico_City",
  "America/Bogota",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
] as const;

export const MEMBER_ROLES = ["owner", "staff", "mechanic", "operator"] as const;

/** Plans cheapest first, with the made-to-measure one (no list price) last. */
export function byPrice<T extends { price_cents: number }>(plans: T[]): T[] {
  return [...plans].sort((a, b) => (a.price_cents || Infinity) - (b.price_cents || Infinity));
}
