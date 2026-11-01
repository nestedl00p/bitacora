import { describe, expect, it } from "vitest";
import { formatEndDate, formatMoment } from "../src/lib/format";
import { asFuelUnit, fromLiters, fuelSymbol, toLiters } from "../src/lib/fuel";
import { centsToInput, parseDollars } from "../src/lib/money";
import { formatPhone, normalizePhone, waLink } from "../src/lib/phone";
import { isoToLocalInput, localInputToIso, monthBounds, todayLocal } from "../src/lib/time";

describe("parseDollars", () => {
  it.each([
    ["150", 15000],
    ["$1,234.50", 123450],
    ["1234,5", 123450],
    ["1.234,50", 123450],
    [" 0.99 ", 99],
    [150.255, 15026],
    ["", null],
    [null, null],
    ["abc", undefined],
    ["-5", undefined],
  ] as const)("%s → %s", (input, cents) => {
    expect(parseDollars(input)).toBe(cents);
  });

  it("round-trips through form inputs", () => {
    expect(centsToInput(15000)).toBe("150");
    expect(centsToInput(1550)).toBe("15.50");
    expect(parseDollars(centsToInput(1550))).toBe(1550);
  });
});

describe("normalizePhone", () => {
  it.each([
    ["7000-0001", "+50370000001"],
    ["(503) 7000 0001", "+50370000001"],
    ["+1 555 123 4567", "+15551234567"],
    ["0050370000001", "+50370000001"],
    ["", null],
    ["123", undefined],
  ])("%s → %s", (input, e164) => {
    expect(normalizePhone(input)).toBe(e164);
  });

  it("formats El Salvador numbers for display", () => {
    expect(formatPhone("+50370000001")).toBe("7000-0001");
    expect(formatPhone("+15551234567")).toBe("+15551234567");
  });
});

describe("time", () => {
  const tz = "America/El_Salvador";
  it("converts datetime-local values in the org's time zone", () => {
    expect(localInputToIso("2026-10-12T08:00", tz)).toBe("2026-10-12T14:00:00.000Z");
    expect(isoToLocalInput("2026-10-12T14:00:00.000Z", tz)).toBe("2026-10-12T08:00");
    expect(localInputToIso("", tz)).toBeNull();
  });

  it("knows today and month bounds locally", () => {
    // 03:00 UTC on Nov 1 is still Oct 31 in El Salvador.
    expect(todayLocal(tz, new Date("2026-11-01T03:00:00Z"))).toBe("2026-10-31");
    expect(monthBounds("2028-02-10")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  });
});

describe("format", () => {
  const tz = "America/El_Salvador";
  it("shows midnight ends as the last full day", () => {
    expect(formatEndDate("2026-08-30T06:00:00Z", tz)).toBe(formatEndDate("2026-08-29T20:00:00Z", tz));
    expect(formatMoment("2026-08-30T06:00:00Z", tz, "end")).toContain("29");
    expect(formatMoment("2026-08-03T06:00:00Z", tz)).toContain("3");
    expect(formatMoment("2026-08-03T14:00:00Z", tz)).toMatch(/08:00/);
  });
});

describe("waLink", () => {
  it("opens WhatsApp to the number, with the message ready when there is one", () => {
    expect(waLink("+50370000001")).toBe("https://wa.me/50370000001");
    expect(waLink("+50370000001", "Saldo: $415.30 & gracias")).toBe("https://wa.me/50370000001?text=Saldo%3A%20%24415.30%20%26%20gracias");
  });
});

describe("fuel units", () => {
  it("stores gallons as liters and shows them back", () => {
    expect(toLiters(10, "gal")).toBe(37.85);
    expect(toLiters(10, "l")).toBe(10);
    expect(fromLiters(37.85, "gal")).toBe(10);
    expect(fromLiters(223.6, "gal")).toBe(59.07);
    expect(fromLiters(12.345, "l")).toBe(12.35);
  });

  it("reads anything but gal as liters", () => {
    expect(asFuelUnit("gal")).toBe("gal");
    expect(asFuelUnit("l")).toBe("l");
    expect(asFuelUnit(undefined)).toBe("l");
    expect(fuelSymbol("gal")).toBe("gal");
    expect(fuelSymbol("l")).toBe("L");
  });
});
