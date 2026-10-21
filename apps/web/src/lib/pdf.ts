import type { PDFFont } from "pdf-lib";

// Characters the engine and the app write that the standard PDF fonts (WinAnsi) lack.
const SUBSTITUTES: Record<string, string> = { "→": "->", "≈": "~", "≤": "<=", "≥": ">=", " ": " ", " ": " " };

/** Text the standard PDF font can draw: known symbols get an ASCII stand-in, anything else outside WinAnsi becomes "?". */
export function printable(font: PDFFont, text: string): string {
  const supported = new Set(font.getCharacterSet());
  return [...text.normalize("NFC")].map((ch) => SUBSTITUTES[ch] ?? (supported.has(ch.codePointAt(0)!) ? ch : "?")).join("");
}

/** Splits text into lines no wider than maxWidth, breaking at spaces (and inside words that don't fit). */
export function wrap(font: PDFFont, text: string, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  let current = "";
  for (const word of printable(font, text).split(/\s+/).filter(Boolean)) {
    const next = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) <= maxWidth) {
      current = next;
      continue;
    }
    if (current) lines.push(current);
    current = word;
    while (font.widthOfTextAtSize(current, size) > maxWidth && current.length > 1) {
      let cut = current.length - 1;
      while (cut > 1 && font.widthOfTextAtSize(current.slice(0, cut), size) > maxWidth) cut--;
      lines.push(current.slice(0, cut));
      current = current.slice(cut);
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [""];
}
