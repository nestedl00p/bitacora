import QRCode from "qrcode";

/** The address a machine's QR label points to. */
export const reporterUrl = (origin: string, token: string): string => `${origin.replace(/\/$/, "")}/m/${token}`;

export interface QrMatrix {
  size: number;
  dark: (row: number, col: number) => boolean;
}

/**
 * QR modules for `text`. Level Q survives a quarter of the code being dirty or scratched,
 * which matters on a sticker that lives on a machine in the field.
 */
export function qrMatrix(text: string): QrMatrix {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: "Q" });
  return { size: modules.size, dark: (row, col) => modules.get(row, col) === 1 };
}

/** One SVG path drawing every dark module, in module units (viewBox 0 0 size size). */
export function qrPath({ size, dark }: QrMatrix): string {
  const parts: string[] = [];
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (!dark(row, col)) continue;
      // Merge horizontal runs so the path stays small.
      let run = 1;
      while (col + run < size && dark(row, col + run)) run++;
      parts.push(`M${col} ${row}h${run}v1h-${run}z`);
      col += run - 1;
    }
  }
  return parts.join("");
}
