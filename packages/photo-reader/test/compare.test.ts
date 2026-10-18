import { describe, expect, it } from "vitest";
import { parseLabels } from "../eval/labels";
import { score } from "../eval/score";
import { type PhotoReading, verifyReading } from "../src/index";

const read = (hourMeter: number | null, confidence: PhotoReading["confidence"] = "high"): PhotoReading => ({
  hourMeter,
  confidence,
  warningLights: [],
  fuelLevelPct: null,
  notes: "",
});

describe("verifyReading", () => {
  it("matches the same value, and within one tenth", () => {
    expect(verifyReading(4521.3, read(4521.3))).toBe("match");
    expect(verifyReading(4521.3, read(4521.4))).toBe("match");
    expect(verifyReading(4521.3, read(4521.2))).toBe("match");
  });

  it("flags a different value", () => {
    expect(verifyReading(4521.3, read(4512.3))).toBe("mismatch");
    expect(verifyReading(4521.3, read(4521.5))).toBe("mismatch");
  });

  it("accepts typed tenths against a meter that shows whole hours", () => {
    expect(verifyReading(12873.6, read(12873))).toBe("match");
    expect(verifyReading(12874.0, read(12873))).toBe("mismatch");
  });

  it("never flags when the photo couldn't be read with confidence", () => {
    expect(verifyReading(4521.3, read(null))).toBe("unverified");
    expect(verifyReading(4521.3, read(9999, "low"))).toBe("unverified");
  });
});

describe("eval scoring", () => {
  it("scores reads against the label", () => {
    expect(score(4521.3, read(4521.3))).toBe("correct");
    expect(score(4521.3, read(4512.3))).toBe("wrong");
    expect(score(4521.3, read(4521.3, "low"))).toBe("unreadable");
    expect(score(4521.3, null)).toBe("unreadable");
  });

  it("rewards giving up on an unreadable photo and punishes guessing", () => {
    expect(score(null, read(null))).toBe("correct");
    expect(score(null, read(4521.3, "low"))).toBe("correct");
    expect(score(null, read(4521.3, "medium"))).toBe("wrong");
  });
});

describe("parseLabels", () => {
  it("parses rows, blank readings, comments and commas in notes", () => {
    const csv = "file,hour_meter,notes\n# comment\na.jpg,4521.3,LCD, sol directo\nb.jpg,,borrosa\r\n";
    expect(parseLabels(csv)).toEqual([
      { file: "a.jpg", hourMeter: 4521.3, notes: "LCD, sol directo" },
      { file: "b.jpg", hourMeter: null, notes: "borrosa" },
    ]);
  });

  it("rejects a bad header or a non-numeric reading", () => {
    expect(() => parseLabels("foto,horas\na.jpg,1")).toThrow(/header/);
    expect(() => parseLabels("file,hour_meter,notes\na.jpg,12o4,")).toThrow(/line 2/);
  });
});
