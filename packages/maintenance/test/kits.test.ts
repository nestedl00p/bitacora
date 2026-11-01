import { describe, expect, it } from "vitest";
import { serviceParts } from "../src/kits";

const ladder = [
  { id: "s250", intervalHours: 250 },
  { id: "s500", intervalHours: 500 },
  { id: "s1000", intervalHours: 1000 },
  { id: "s4000", intervalHours: 4000 },
  { id: "s300", intervalHours: 300 },
];
const lists = [
  { scheduleId: "s250", partId: "oil-filter", quantity: 1 },
  { scheduleId: "s250", partId: "15w40", quantity: 5 },
  { scheduleId: "s500", partId: "air-primary", quantity: 1 },
  { scheduleId: "s500", partId: "80w90", quantity: 2 },
  { scheduleId: "s1000", partId: "air-secondary", quantity: 1 },
  // Written down again on the bigger level, as the Gama sheets do.
  { scheduleId: "s1000", partId: "15w40", quantity: 5 },
  { scheduleId: "s4000", partId: "hydraulic-oil", quantity: 36 },
  { scheduleId: "s300", partId: "odd", quantity: 1 },
];
const ids = (r: { partId: string }[]) => r.map((p) => p.partId).sort();

describe("service parts", () => {
  it("takes the level's own list", () => {
    expect(serviceParts("s250", ladder, lists)).toEqual([
      { partId: "oil-filter", quantity: 1 },
      { partId: "15w40", quantity: 5 },
    ]);
  });

  it("adds the lists of the levels it includes", () => {
    expect(ids(serviceParts("s500", ladder, lists))).toEqual(["15w40", "80w90", "air-primary", "oil-filter"]);
    expect(ids(serviceParts("s1000", ladder, lists))).toEqual(["15w40", "80w90", "air-primary", "air-secondary", "oil-filter"]);
    expect(serviceParts("s4000", ladder, lists)).toHaveLength(6);
  });

  it("counts a part listed on several levels once, at its largest quantity", () => {
    const more = [...lists, { scheduleId: "s500", partId: "15w40", quantity: 6 }];
    expect(serviceParts("s1000", ladder, more).filter((p) => p.partId === "15w40")).toEqual([{ partId: "15w40", quantity: 6 }]);
  });

  it("leaves out levels it doesn't include, and unknown levels", () => {
    expect(ids(serviceParts("s1000", ladder, lists))).not.toContain("odd");
    expect(serviceParts("s300", ladder, lists)).toEqual([{ partId: "odd", quantity: 1 }]);
    expect(serviceParts("nope", ladder, lists)).toEqual([]);
  });
});
