import { type BillingInputRaw, localPeriod, type PolicyInput } from "../src/index.js";

export const TZ = "America/El_Salvador";

/** Local El Salvador wall-clock time ("2026-10-05 08:00") as an ISO instant. */
export const sv = (local: string): string => `${local.replace(" ", "T")}:00-06:00`;

export const OCT = localPeriod("2026-10-01", "2026-10-31", TZ);
export const NOV = localPeriod("2026-11-01", "2026-11-30", TZ);

export const policy = (over: Partial<PolicyInput> = {}): PolicyInput => ({
  schemaVersion: 1,
  name: "Prueba",
  rates: { day: 10_000 },
  cascade: false,
  ...over,
});

export const input = (over: Partial<BillingInputRaw> = {}): BillingInputRaw => ({
  contractId: "c1",
  policy: policy(),
  machines: [{ machineId: "m1", name: "Retro 3", onRentAt: sv("2026-10-05 00:00"), offRentAt: sv("2026-10-11 00:00") }],
  period: OCT,
  timezone: TZ,
  ...over,
});

export const repair = (id: string, from: string, to: string | null, over: Record<string, unknown> = {}) => ({
  id,
  machineId: "m1",
  startedAt: sv(from),
  endedAt: to === null ? null : sv(to),
  reasonCode: "repair",
  customerStatus: "confirmed" as const,
  ...over,
});
