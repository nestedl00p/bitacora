import { describe, expect, it } from "vitest";
import { calculate, PRESETS, presetPolicy } from "../src/index.js";
import { input, sv } from "./helpers.js";

// Two weeks plus three days, Mon Oct 5 → Wed Oct 21 (Sundays 11 and 18 not billed): 15 billable days.
const machines = [{ machineId: "m1", name: "Retro 3", onRentAt: sv("2026-10-05 00:00"), offRentAt: sv("2026-10-22 00:00") }];
const readings = [
  { machineId: "m1", readAt: sv("2026-10-05 07:00"), hourMeter: 2_000 },
  { machineId: "m1", readAt: sv("2026-10-21 17:00"), hourMeter: 2_130 },
];

describe("presets", () => {
  it("all four presets validate", () => {
    expect(PRESETS.map((p) => p.id)).toEqual(["por_dia", "mejor_tarifa", "por_horas", "turno_horas_extra"]);
    for (const p of PRESETS) expect(() => presetPolicy(p.id)).not.toThrow();
  });

  it("Por día: 15 days × $150", () => {
    const r = calculate(input({ policy: presetPolicy("por_dia"), machines }));
    expect(r.subtotalCents).toBe(225_000);
  });

  it("Mejor tarifa: 2 weeks + 3 days", () => {
    const r = calculate(input({ policy: presetPolicy("mejor_tarifa"), machines }));
    expect(r.lines.map((l) => [l.unit, l.quantity, l.amountCents])).toEqual([
      ["week", 2, 150_000],
      ["day", 3, 45_000],
    ]);
  });

  it("Por horas: 130 meter hours × $25", () => {
    const r = calculate(input({ policy: presetPolicy("por_horas"), machines, readings }));
    expect(r.subtotalCents).toBe(325_000);
  });

  it("Turno con horas extra: 2 weeks + 3 days with 104 h included, 26 h overtime", () => {
    const r = calculate(input({ policy: presetPolicy("turno_horas_extra"), machines, readings }));
    // $150/day ÷ 8 h = $18.75 × 1.5 = $28.13/h (rounded to the cent).
    expect(r.lines.map((l) => [l.code, l.amountCents])).toEqual([
      ["rental", 150_000],
      ["rental", 45_000],
      ["overtime", 26 * 2_813],
    ]);
  });

  it("presets accept the owner's own prices", () => {
    expect(presetPolicy("por_dia", { day: 30_000 }).rates).toEqual({ day: 30_000 });
  });
});
