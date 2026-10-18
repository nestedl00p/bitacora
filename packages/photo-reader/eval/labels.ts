export interface Label {
  file: string;
  /** Real hour-meter value; null when the photo is expected to be unreadable. */
  hourMeter: number | null;
  notes: string;
}

/** Parses labels.csv: `file,hour_meter,notes`, header row required, notes may contain commas. */
export function parseLabels(csv: string): Label[] {
  const rows = csv.split(/\r?\n/).map((r) => r.trim()).filter((r) => r && !r.startsWith("#"));
  const [header, ...body] = rows;
  if (header?.replace(/\s/g, "") !== "file,hour_meter,notes") {
    throw new Error('labels.csv must start with the header "file,hour_meter,notes"');
  }
  return body.map((row, i) => {
    const [file = "", hours = "", ...rest] = row.split(",");
    const value = hours.trim().replace(/^"|"$/g, "");
    const hourMeter = value === "" ? null : Number(value);
    if (!file.trim() || (hourMeter !== null && !Number.isFinite(hourMeter))) {
      throw new Error(`labels.csv line ${i + 2}: expected "photo.jpg,1234.5,notes", got "${row}"`);
    }
    return { file: file.trim(), hourMeter, notes: rest.join(",").trim() };
  });
}
