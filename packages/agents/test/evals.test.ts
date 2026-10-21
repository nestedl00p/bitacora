import { describe, expect, it } from "vitest";
import { FIELD_CASES } from "../eval/cases/field-reporter";
import { COLLECTION_CASES, CUSTOMER_CASES, IMPORT_CASES, POLICY_CASES, REVIEW_CASES } from "../eval/cases/others";
import { MACHINES } from "../eval/fixtures";

// The eval sets themselves (no model calls): they must describe things the fixture yard has.
describe("eval sets", () => {
  it("has 50 field reports, each about machines that exist", () => {
    expect(FIELD_CASES).toHaveLength(50);
    expect(new Set(FIELD_CASES.map((c) => c.id)).size).toBe(50);
    const ids = new Set(MACHINES.map((m) => m.id));
    for (const c of FIELD_CASES) for (const e of c.expect) expect(ids, c.id).toContain(e.machine);
  });

  it("has unique ids and enough cases for every other agent", () => {
    for (const set of [CUSTOMER_CASES, POLICY_CASES, IMPORT_CASES, REVIEW_CASES, COLLECTION_CASES]) {
      expect(set.length).toBeGreaterThanOrEqual(6);
      expect(new Set(set.map((c) => c.id)).size).toBe(set.length);
    }
  });

  it("maps import columns that exist", () => {
    for (const c of IMPORT_CASES) for (const col of Object.values(c.mapping ?? {})) if (col !== null) expect(col).toBeLessThan(c.headers.length);
  });
});
