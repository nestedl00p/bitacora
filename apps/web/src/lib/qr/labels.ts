import { PDFDocument, type PDFFont, type PDFPage, rgb, StandardFonts } from "pdf-lib";
import { qrMatrix, reporterUrl } from "./code";

export interface LabelMachine {
  name: string;
  serial: string | null;
  token: string;
}

export interface LabelText {
  /** Under the machine name, e.g. "Escanea para reportar un paro". */
  hint: string;
  orgName: string;
}

// US Letter (common in El Salvador), 2 × 3 labels of 3.75 × 3.33 in with dashed cut lines.
const PAGE = { width: 612, height: 792 };
const MARGIN = 36;
const COLS = 2;
const ROWS = 3;
const LABEL = { width: (PAGE.width - 2 * MARGIN) / COLS, height: (PAGE.height - 2 * MARGIN) / ROWS };
const QR_SIZE = 156; // points, including the 4-module quiet zone (about 5.5 cm)
const QUIET = 4;
const INK = rgb(0.1, 0.1, 0.1);
const GREY = rgb(0.4, 0.4, 0.4);

/** Text the standard PDF font can draw: anything outside WinAnsi becomes "?". */
function printable(font: PDFFont, text: string): string {
  const supported = new Set(font.getCharacterSet());
  return [...text.normalize("NFC")].map((ch) => (supported.has(ch.codePointAt(0)!) ? ch : "?")).join("");
}

/** Shrinks the font, then truncates with an ellipsis, until the text fits the width. */
function fit(font: PDFFont, text: string, maxWidth: number, size: number, minSize: number): { text: string; size: number } {
  let s = size;
  while (s > minSize && font.widthOfTextAtSize(text, s) > maxWidth) s -= 1;
  let t = text;
  while (t.length > 1 && font.widthOfTextAtSize(t, s) > maxWidth) t = t.slice(0, -2) + "…";
  return { text: t, size: s };
}

function centered(page: PDFPage, font: PDFFont, raw: string, cx: number, y: number, maxWidth: number, size: number, minSize: number, color = INK) {
  const { text, size: s } = fit(font, printable(font, raw), maxWidth, size, minSize);
  page.drawText(text, { x: cx - font.widthOfTextAtSize(text, s) / 2, y, size: s, font, color });
}

function drawLabel(page: PDFPage, fonts: { bold: PDFFont; regular: PDFFont }, m: LabelMachine, origin: string, text: LabelText, x: number, y: number) {
  const { width, height } = LABEL;
  page.drawRectangle({ x, y, width, height, borderColor: GREY, borderWidth: 0.5, borderDashArray: [4, 4] });

  const qr = qrMatrix(reporterUrl(origin, m.token));
  const unit = QR_SIZE / (qr.size + 2 * QUIET);
  const qx = x + (width - QR_SIZE) / 2;
  const qTop = y + height - 14;
  for (let row = 0; row < qr.size; row++) {
    for (let col = 0; col < qr.size; col++) {
      if (!qr.dark(row, col)) continue;
      let run = 1;
      while (col + run < qr.size && qr.dark(row, col + run)) run++;
      page.drawRectangle({
        x: qx + (QUIET + col) * unit,
        y: qTop - (QUIET + row + 1) * unit,
        // A hair of overlap so viewers don't show seams between modules.
        width: run * unit + 0.05,
        height: unit + 0.05,
        color: rgb(0, 0, 0),
      });
      col += run - 1;
    }
  }

  const cx = x + width / 2;
  const textWidth = width - 24;
  let line = qTop - QR_SIZE - 22;
  centered(page, fonts.bold, m.name, cx, line, textWidth, 22, 12);
  line -= 16;
  centered(page, fonts.regular, text.hint, cx, line, textWidth, 10, 7);
  line -= 13;
  centered(page, fonts.regular, [text.orgName, m.serial].filter(Boolean).join(" · "), cx, line, textWidth, 8, 6, GREY);
}

/** A printable PDF sheet of QR labels, six per page, one per machine. */
export async function labelSheet(machines: LabelMachine[], origin: string, text: LabelText): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Etiquetas QR · ${text.orgName}`);
  doc.setCreator("Bitácora");
  const fonts = { bold: await doc.embedFont(StandardFonts.HelveticaBold), regular: await doc.embedFont(StandardFonts.Helvetica) };

  const perPage = COLS * ROWS;
  for (let i = 0; i < machines.length; i++) {
    if (i % perPage === 0) doc.addPage([PAGE.width, PAGE.height]);
    const page = doc.getPage(doc.getPageCount() - 1);
    const slot = i % perPage;
    const col = slot % COLS;
    const row = Math.floor(slot / COLS);
    drawLabel(page, fonts, machines[i]!, origin, text, MARGIN + col * LABEL.width, PAGE.height - MARGIN - (row + 1) * LABEL.height);
  }
  if (machines.length === 0) doc.addPage([PAGE.width, PAGE.height]);
  return doc.save();
}
