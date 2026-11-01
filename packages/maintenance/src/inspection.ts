// The mechanic's inspection report ("Reporte técnico"): a checklist by system, each item rated,
// and the machine's condition when it's handed back. The condition says whether the machine can
// work and is chosen on its own: open findings don't force or forbid any condition.

/** The checklist, in the order of the paper form. Keys are stored; labels live in the app's messages. */
export const INSPECTION_SYSTEMS = [
  { key: "engine", items: ["engine_oil", "coolant", "belts", "engine_filters", "engine_leaks"] },
  { key: "hydraulic", items: ["hydraulic_oil", "hoses", "cylinders", "main_pump"] },
  { key: "undercarriage", items: ["tracks", "tires", "final_drives", "brakes"] },
  { key: "cab", items: ["instruments", "batteries", "lights", "air_conditioning"] },
  { key: "structure", items: ["bucket", "pins_bushings", "frame"] },
] as const;

export type InspectionSystem = (typeof INSPECTION_SYSTEMS)[number]["key"];
export type InspectionItem = (typeof INSPECTION_SYSTEMS)[number]["items"][number];

export const INSPECTION_ITEMS: readonly InspectionItem[] = INSPECTION_SYSTEMS.flatMap((s) => s.items);

/** B / A / F / N/A on the paper form. */
export const INSPECTION_RATINGS = ["good", "attention", "failed", "na"] as const;
export type InspectionRating = (typeof INSPECTION_RATINGS)[number];

/** Operativo, operativo con restricciones, inoperativo. */
export const MACHINE_CONDITIONS = ["operational", "restricted", "down"] as const;
export type MachineCondition = (typeof MACHINE_CONDITIONS)[number];

export interface InspectionEntry {
  item: string;
  rating: InspectionRating;
  note?: string | null;
}

/** An item that needs attention or failed: it stays open until it's resolved or checked again. */
export function isFinding(rating: InspectionRating): boolean {
  return rating === "attention" || rating === "failed";
}

export type InspectionProblem = "unknown_item" | "duplicate_item" | "note_required";

/** What's wrong with an inspection, if anything: unknown or repeated items, or a finding without a note. */
export function inspectionProblem(entries: readonly InspectionEntry[]): InspectionProblem | null {
  const seen = new Set<string>();
  for (const e of entries) {
    if (!(INSPECTION_ITEMS as readonly string[]).includes(e.item)) return "unknown_item";
    if (seen.has(e.item)) return "duplicate_item";
    seen.add(e.item);
  }
  return entries.some((e) => isFinding(e.rating) && !e.note?.trim()) ? "note_required" : null;
}

export function systemOf(item: string): InspectionSystem | undefined {
  return INSPECTION_SYSTEMS.find((s) => (s.items as readonly string[]).includes(item))?.key;
}
