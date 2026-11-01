import { describe, expect, it } from "vitest";
import { INSPECTION_ITEMS, INSPECTION_SYSTEMS, inspectionProblem, isFinding, systemOf } from "../src/inspection";

describe("inspection checklist", () => {
  it("has the paper form's 20 items, each in one system", () => {
    expect(INSPECTION_ITEMS).toHaveLength(20);
    expect(new Set(INSPECTION_ITEMS).size).toBe(20);
    expect(INSPECTION_SYSTEMS.map((s) => s.key)).toEqual(["engine", "hydraulic", "undercarriage", "cab", "structure"]);
    expect(systemOf("bucket")).toBe("structure");
    expect(systemOf("nope")).toBeUndefined();
  });

  it("only attention and failed are findings", () => {
    expect(["good", "attention", "failed", "na"].filter((r) => isFinding(r as never))).toEqual(["attention", "failed"]);
  });

  it("accepts a partial checklist, and good or N/A without a note", () => {
    expect(inspectionProblem([])).toBeNull();
    expect(inspectionProblem([{ item: "engine_oil", rating: "good" }, { item: "tires", rating: "na" }])).toBeNull();
    expect(inspectionProblem([{ item: "bucket", rating: "attention", note: "Juego en el pin principal" }])).toBeNull();
  });

  it("needs a note on every finding", () => {
    expect(inspectionProblem([{ item: "air_conditioning", rating: "attention" }])).toBe("note_required");
    expect(inspectionProblem([{ item: "main_pump", rating: "failed", note: "  " }])).toBe("note_required");
  });

  it("refuses unknown and repeated items", () => {
    expect(inspectionProblem([{ item: "wings", rating: "good" }])).toBe("unknown_item");
    expect(inspectionProblem([{ item: "belts", rating: "good" }, { item: "belts", rating: "failed", note: "rota" }])).toBe("duplicate_item");
  });
});
