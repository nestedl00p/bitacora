import { describe, expect, it } from "vitest";
import { dateRange, money } from "../src/format.js";
import { dayMinutes, localDate, normalize, roundCents, subtract } from "../src/time.js";
import { sv, TZ } from "./helpers.js";

const t = (s: string) => Date.parse(sv(s));

describe("intervals", () => {
  it("merges overlapping and touching intervals", () => {
    expect(normalize([{ start: 5, end: 8 }, { start: 0, end: 3 }, { start: 3, end: 6 }])).toEqual([{ start: 0, end: 8 }]);
  });
  it("subtracts holes", () => {
    expect(subtract([{ start: 0, end: 10 }], [{ start: 2, end: 4 }, { start: 8, end: 12 }])).toEqual([
      { start: 0, end: 2 },
      { start: 4, end: 8 },
    ]);
  });
});

describe("time zone", () => {
  it("uses the org's local date, not UTC", () => {
    // 23:30 local on Oct 5 is already Oct 6 in UTC.
    expect(localDate(t("2026-10-05 23:30"), TZ)).toBe("2026-10-05");
  });
  it("measures local days as 1440 day-minutes", () => {
    expect(dayMinutes([{ start: t("2026-10-05 00:00"), end: t("2026-10-07 12:00") }], TZ)).toBe(2.5 * 1440);
  });
  it("counts a 23-hour DST day as a full day", () => {
    const ny = "America/New_York"; // 2026-03-08 springs forward
    const start = Date.parse("2026-03-08T00:00:00-05:00");
    const end = Date.parse("2026-03-09T00:00:00-04:00");
    expect(end - start).toBe(23 * 3_600_000);
    expect(dayMinutes([{ start, end }], ny)).toBe(1440);
  });
});

describe("formatting", () => {
  it("formats USD", () => {
    expect(money(123456)).toBe("$1,234.56");
    expect(money(-5)).toBe("-$0.05");
  });
  it("formats Spanish date ranges", () => {
    expect(dateRange(t("2026-10-12 00:00"), t("2026-10-15 00:00"), TZ, "es")).toBe("12–14 oct");
    expect(dateRange(t("2026-09-30 00:00"), t("2026-10-03 00:00"), TZ, "es")).toBe("30 sept – 2 oct");
    expect(dateRange(t("2026-10-12 09:00"), t("2026-10-12 12:00"), TZ, "en")).toBe("Oct 12");
  });
  it("rounds half away from zero", () => {
    expect(roundCents(2.5)).toBe(3);
    expect(roundCents(-2.5)).toBe(-3);
    expect(roundCents(2.4)).toBe(2);
  });
});
