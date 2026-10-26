import { describe, expect, it } from "vitest";
import { averageDailyHours, dueForMachine, serviceDue, type Schedule } from "../src/due";
import { missingShift } from "../src/missing";
import { readingFlags, submitWarnings, suggestShiftKind } from "../src/flags";

const TZ = "America/El_Salvador";
const sv = (local: string) => Date.parse(`${local.replace(" ", "T")}:00-06:00`);

const schedule = (over: Partial<Schedule> = {}): Schedule => ({
  id: "s1",
  name: "Servicio 250 h",
  intervalHours: 250,
  dueSoonHours: 25,
  categoryId: "cat",
  machineId: null,
  active: true,
  ...over,
});

describe("service due", () => {
  it("counts from the first reading when there is no service yet", () => {
    const d = serviceDue(4210, 4000, null, schedule(), 5);
    expect(d).toMatchObject({ nextDue: 4250, remaining: 40, status: "ok", estimatedDays: 8 });
  });

  it("resets the counter from the last service", () => {
    const d = serviceDue(4262.5, 4000, { machineId: "m", scheduleId: "s1", hourMeter: 4020, performedAt: 1 }, schedule(), 8);
    expect(d).toMatchObject({ nextDue: 4270, remaining: 7.5, status: "due_soon" });
    expect(d!.estimatedDays).toBe(0.9);
  });

  it("is overdue at or past next_due", () => {
    expect(serviceDue(4270, 4000, { machineId: "m", scheduleId: "s1", hourMeter: 4020, performedAt: 1 }, schedule(), null)?.status).toBe(
      "overdue",
    );
  });

  it("uses the machine's own schedules instead of the category's", () => {
    const dues = dueForMachine(
      { id: "m", categoryId: "cat" },
      [
        schedule(),
        schedule({ id: "s2", name: "Servicio 500 h", intervalHours: 500, categoryId: null, machineId: "m" }),
      ],
      [],
      [{ machineId: "m", readAt: sv("2026-10-01 08:00"), hourMeter: 100 }],
      sv("2026-10-18 08:00"),
    );
    expect(dues.map((d) => d.name)).toEqual(["Servicio 500 h"]);
    expect(dues[0]!.nextDue).toBe(600);
  });

  it("carries the count across a meter replacement", () => {
    // Serviced at 4020 on the old meter; it read 4100 when swapped for a new one at 0.
    const readings = [
      { machineId: "m", readAt: sv("2026-09-01 08:00"), hourMeter: 4000 },
      { machineId: "m", readAt: sv("2026-10-10 17:00"), hourMeter: 4100, kind: "shift_end" as const },
      { machineId: "m", readAt: sv("2026-10-11 07:00"), hourMeter: 0, kind: "meter_reset" as const },
      { machineId: "m", readAt: sv("2026-10-15 17:00"), hourMeter: 40, kind: "shift_end" as const },
    ];
    const before = { machineId: "m", scheduleId: "s1", hourMeter: 4020, performedAt: sv("2026-09-05 08:00") };
    const [d] = dueForMachine({ id: "m", categoryId: "cat" }, [schedule()], [before], readings, sv("2026-10-18 08:00"));
    // 80 h on the old meter + 40 on the new = 120 run since the service.
    expect(d).toMatchObject({ remaining: 130, nextDue: 170, status: "ok" });

    const after = { machineId: "m", scheduleId: "s1", hourMeter: 10, performedAt: sv("2026-10-12 08:00") };
    const [d2] = dueForMachine({ id: "m", categoryId: "cat" }, [schedule()], [before, after], readings, sv("2026-10-18 08:00"));
    expect(d2).toMatchObject({ remaining: 220, nextDue: 260 });
  });

  it("counts from the first reading across a replacement when never serviced", () => {
    const readings = [
      { machineId: "m", readAt: sv("2026-09-01 08:00"), hourMeter: 4000 },
      { machineId: "m", readAt: sv("2026-10-10 17:00"), hourMeter: 4200 },
      { machineId: "m", readAt: sv("2026-10-11 07:00"), hourMeter: 0, kind: "meter_reset" as const },
      { machineId: "m", readAt: sv("2026-10-15 17:00"), hourMeter: 60 },
    ];
    const [d] = dueForMachine({ id: "m", categoryId: "cat" }, [schedule()], [], readings, sv("2026-10-18 08:00"));
    expect(d).toMatchObject({ remaining: -10, nextDue: 50, status: "overdue" });
  });
});

describe("average daily hours", () => {
  it("divides hours in the window by the span in days", () => {
    const avg = averageDailyHours(
      [
        { machineId: "m", readAt: sv("2026-10-05 07:00"), hourMeter: 1000, kind: "shift_start" },
        { machineId: "m", readAt: sv("2026-10-12 17:00"), hourMeter: 1056, kind: "shift_end" },
      ],
      sv("2026-10-18 08:00"),
    );
    expect(avg).toBeCloseTo(56 / 7.4166, 1);
  });

  it("splits at a meter_reset", () => {
    const avg = averageDailyHours(
      [
        { machineId: "m", readAt: sv("2026-10-05 07:00"), hourMeter: 5000 },
        { machineId: "m", readAt: sv("2026-10-06 12:00"), hourMeter: 5010 },
        { machineId: "m", readAt: sv("2026-10-06 12:05"), hourMeter: 0, kind: "meter_reset" },
        { machineId: "m", readAt: sv("2026-10-12 17:00"), hourMeter: 40 },
      ],
      sv("2026-10-18 08:00"),
    );
    expect(avg).toBeGreaterThan(6);
    expect(avg).toBeLessThan(8);
  });

  it("needs two readings", () => {
    expect(averageDailyHours([{ machineId: "m", readAt: 1, hourMeter: 10 }], 2)).toBeNull();
  });
});

describe("reading flags", () => {
  const prev = { kind: "shift_end" as const, readAt: sv("2026-10-05 17:00"), hourMeter: 100 };
  it("flags a decrease, except on meter_reset", () => {
    expect(readingFlags(prev, { kind: "shift_start", readAt: sv("2026-10-06 07:00"), hourMeter: 90 })).toEqual(["decreased"]);
    expect(readingFlags(prev, { kind: "meter_reset", readAt: sv("2026-10-06 07:00"), hourMeter: 0 })).toEqual([]);
  });
  it("flags more hours than wall-clock time", () => {
    expect(readingFlags(prev, { kind: "manual", readAt: sv("2026-10-05 18:00"), hourMeter: 110 })).toEqual(["impossible_jump"]);
  });
  it("flags a shift start above the previous shift end", () => {
    expect(readingFlags(prev, { kind: "shift_start", readAt: sv("2026-10-06 07:00"), hourMeter: 104 })).toEqual(["off_shift_use"]);
  });
  it("warns in the form for a lower value or a 24 h jump", () => {
    expect(submitWarnings(100, 99)).toEqual({ lower: true, jump: false });
    expect(submitWarnings(100, 125)).toEqual({ lower: false, jump: true });
    expect(submitWarnings(null, 10)).toEqual({ lower: false, jump: false });
  });
  it("suggests the other half of today's shift", () => {
    expect(suggestShiftKind(null)).toBe("shift_start");
    expect(suggestShiftKind("shift_start")).toBe("shift_end");
    expect(suggestShiftKind("shift_end")).toBe("shift_start");
  });
});

describe("missing shift", () => {
  it("asks for a start after 10:00 when nothing was logged today", () => {
    expect(missingShift({ onRent: true, last: null, now: sv("2026-10-18 10:00"), tz: TZ })).toBe("missing_start");
    expect(missingShift({ onRent: true, last: null, now: sv("2026-10-18 09:00"), tz: TZ })).toBeNull();
  });
  it("asks for an end the morning after a shift start", () => {
    expect(
      missingShift({
        onRent: true,
        last: { kind: "shift_start", readAt: sv("2026-10-17 07:00") },
        now: sv("2026-10-18 08:00"),
        tz: TZ,
      }),
    ).toBe("missing_end");
    expect(
      missingShift({
        onRent: true,
        last: { kind: "shift_start", readAt: sv("2026-10-18 07:00") },
        now: sv("2026-10-18 18:00"),
        tz: TZ,
      }),
    ).toBeNull();
  });
  it("ignores machines not on rent", () => {
    expect(missingShift({ onRent: false, last: null, now: sv("2026-10-18 12:00"), tz: TZ })).toBeNull();
  });
});

describe("service ladder", () => {
  const ladder = [250, 500, 1000, 4000].map((h) => schedule({ id: `s${h}`, name: `Servicio ${h} h`, intervalHours: h }));
  const machine = { id: "m", categoryId: "cat" };
  const at = (hours: number) => ({ machineId: "m", readAt: sv("2026-01-01 08:00") + hours * 3_600_000, hourMeter: hours });
  const svc = (h: number, hours: number) => ({ machineId: "m", scheduleId: `s${h}`, hourMeter: hours, performedAt: sv("2026-01-01 08:00") + hours * 3_600_000 });

  it("counts each level from the first reading until it's done", () => {
    const d = dueForMachine(machine, ladder, [svc(250, 250)], [at(0), at(480)], sv("2026-03-01 08:00"));
    expect(d.map((x) => [x.name, x.nextDue, x.includes])).toEqual([
      ["Servicio 500 h", 500, ["Servicio 250 h"]],
      ["Servicio 1000 h", 1000, []],
      ["Servicio 4000 h", 4000, []],
    ]);
  });

  it("a bigger service resets the smaller ones it includes", () => {
    const d = dueForMachine(machine, ladder, [svc(250, 250), svc(500, 500), svc(250, 750), svc(1000, 1000)], [at(0), at(1010)], sv("2026-03-01 08:00"));
    expect(d.map((x) => [x.name, x.nextDue])).toEqual([
      ["Servicio 250 h", 1250],
      ["Servicio 500 h", 1500],
      ["Servicio 1000 h", 2000],
      ["Servicio 4000 h", 4000],
    ]);
  });

  it("folds the levels due at the same hour into the biggest, with the worst status", () => {
    const d = dueForMachine(machine, ladder, [svc(250, 750), svc(500, 500)], [at(0), at(1003)], sv("2026-03-01 08:00"));
    expect(d[0]).toMatchObject({ name: "Servicio 1000 h", includes: ["Servicio 500 h", "Servicio 250 h"], nextDue: 1000, remaining: -3, status: "overdue" });
    expect(d).toHaveLength(2);
  });

  it("starts the cycle over after the top service", () => {
    const d = dueForMachine(machine, ladder, [svc(4000, 4010)], [at(0), at(4020)], sv("2026-03-01 08:00"));
    expect(d.map((x) => x.nextDue)).toEqual([4260, 4510, 5010, 8010]);
  });

  it("an unrelated interval is not reset by the ladder", () => {
    const hydraulic = schedule({ id: "s300", name: "Hidráulico 300 h", intervalHours: 300 });
    const d = dueForMachine(machine, [...ladder, hydraulic], [svc(1000, 1000)], [at(0), at(1010)], sv("2026-03-01 08:00"));
    expect(d.find((x) => x.scheduleId === "s300")!.nextDue).toBe(300);
  });
});
