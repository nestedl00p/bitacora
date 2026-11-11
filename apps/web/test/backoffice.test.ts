import { describe, expect, it } from "vitest";
import { byPrice, isAdminEmail, monthlyRevenueCents, NO_STATS, type OrgStats, setupProgress, stageOf, usage } from "../src/lib/backoffice";

const stats = (over: Partial<OrgStats> = {}): OrgStats => ({ ...NO_STATS, ...over });

describe("isAdminEmail", () => {
  it("matches the list whatever the case or spacing", () => {
    expect(isAdminEmail("Ana@Bitacora.app", " ana@bitacora.app , otro@x.com")).toBe(true);
    expect(isAdminEmail("otro@x.com", "ana@bitacora.app,otro@x.com")).toBe(true);
  });
  it("lets nobody in when the list is empty or the email is missing", () => {
    expect(isAdminEmail("ana@bitacora.app", "")).toBe(false);
    expect(isAdminEmail(null, "ana@bitacora.app")).toBe(false);
    expect(isAdminEmail("", ",")).toBe(false);
  });
  it("doesn't match part of an address", () => {
    expect(isAdminEmail("ana@bitacora.app.evil.com", "ana@bitacora.app")).toBe(false);
  });
});

describe("stageOf", () => {
  it("is invited until an owner signs in", () => {
    expect(stageOf(stats({ activeMachines: 5, fieldReports: 3 }), null)).toBe("invited");
  });
  it("is in setup until there are machines and a first field report", () => {
    expect(stageOf(stats({ ownersSignedIn: 1 }), null)).toBe("setup");
    expect(stageOf(stats({ ownersSignedIn: 1, activeMachines: 4 }), null)).toBe("setup");
    expect(stageOf(stats({ ownersSignedIn: 1, fieldReports: 2 }), null)).toBe("setup");
  });
  it("is active with an owner in, machines and a report", () => {
    expect(stageOf(stats({ ownersSignedIn: 1, activeMachines: 4, fieldReports: 1 }), null)).toBe("active");
  });
  it("is suspended whatever else is true", () => {
    expect(stageOf(stats({ ownersSignedIn: 1, activeMachines: 4, fieldReports: 1 }), "2026-11-11T00:00:00Z")).toBe("suspended");
  });
});

describe("setupProgress", () => {
  it("ticks the steps the data shows and the ones marked by hand", () => {
    const steps = setupProgress(stats({ ownersSignedIn: 1, activeMachines: 2, members: 1 }), {
      labelsDeliveredAt: "2026-11-10T00:00:00Z",
      setupFeePaidAt: null,
    });
    expect(Object.fromEntries(steps.map((s) => [s.step, s.done]))).toEqual({
      ownerSignedIn: true,
      machines: true,
      team: false, // the owner alone isn't a team
      firstReport: false,
      labels: true,
      setupFee: false,
    });
  });
});

describe("monthlyRevenueCents", () => {
  it("leaves suspended companies out", () => {
    expect(
      monthlyRevenueCents([
        { priceCents: 2900, suspendedAt: null },
        { priceCents: 6900, suspendedAt: "2026-11-01T00:00:00Z" },
        { priceCents: 14900, suspendedAt: null },
      ]),
    ).toBe(17800);
  });
});

describe("usage", () => {
  it("shows the limit and flags going past it", () => {
    expect(usage(3, 10)).toEqual({ text: "3 / 10", over: false });
    expect(usage(10, 10)).toEqual({ text: "10 / 10", over: false });
    expect(usage(12, 10)).toEqual({ text: "12 / 10", over: true });
    expect(usage(40, null)).toEqual({ text: "40", over: false });
  });
});

describe("byPrice", () => {
  it("puts the plan without a list price last", () => {
    expect(byPrice([{ price_cents: 0 }, { price_cents: 6900 }, { price_cents: 2900 }]).map((p) => p.price_cents)).toEqual([2900, 6900, 0]);
  });
});
