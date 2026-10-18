import { type BillingResult, money } from "@bitacora/billing";
import { PDFDocument, type PDFFont, type PDFPage, rgb, StandardFonts } from "pdf-lib";
import { printable, wrap } from "../pdf";

// The billing summary a customer or the accountant receives for one run. It is not a tax
// document: the official invoice (DTE) is issued outside the app, and the PDF says so.

export interface RunDocument {
  orgName: string;
  status: "draft" | "issued" | "void";
  number: number | null;
  customer: string;
  taxId: string | null;
  contractRef: string | null;
  /** Already formatted for display ("1 oct 2026 – 31 oct 2026"). */
  period: string;
  issuedOn: string | null;
  dueOn: string | null;
  result: BillingResult;
  taxLabel: string;
  /** Issued runs only. */
  payments: { date: string; method: string; reference: string | null; amountCents: number }[];
  paidCents: number;
  outstandingCents: number;
  voidReason: string | null;
}

const PAGE = { width: 612, height: 792 }; // US Letter
const MARGIN = 48;
const WIDTH = PAGE.width - 2 * MARGIN;
const AMOUNT_COL = 96;
const INK = rgb(0.1, 0.1, 0.1);
const GREY = rgb(0.42, 0.42, 0.42);
const RULE = rgb(0.8, 0.8, 0.8);
const GOOD = rgb(0.09, 0.4, 0.2);
const BAD = rgb(0.7, 0.1, 0.1);

interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
}

/** Draws top-down, adding pages as needed. */
class Writer {
  page: PDFPage;
  y = PAGE.height - MARGIN;
  constructor(
    private doc: PDFDocument,
    readonly fonts: Fonts,
  ) {
    this.page = doc.addPage([PAGE.width, PAGE.height]);
  }

  need(height: number) {
    if (this.y - height >= MARGIN + 24) return;
    this.page = this.doc.addPage([PAGE.width, PAGE.height]);
    this.y = PAGE.height - MARGIN;
  }

  text(raw: string, x: number, opts: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb>; right?: boolean } = {}) {
    const font = opts.bold ? this.fonts.bold : this.fonts.regular;
    const size = opts.size ?? 10;
    const text = printable(font, raw);
    const at = opts.right ? x - font.widthOfTextAtSize(text, size) : x;
    this.page.drawText(text, { x: at, y: this.y, size, font, color: opts.color ?? INK });
  }

  rule(thickness = 0.5, color = RULE) {
    this.page.drawLine({ start: { x: MARGIN, y: this.y }, end: { x: PAGE.width - MARGIN, y: this.y }, thickness, color });
  }
}

const TITLE = { draft: "BORRADOR DE COBRO", issued: "RESUMEN DE COBRO", void: "COBRO ANULADO" } as const;

export async function runPdf(d: RunDocument): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const title = d.number ? `${TITLE[d.status]} N.º ${d.number}` : TITLE[d.status];
  doc.setTitle(`${title} · ${d.customer}`);
  doc.setAuthor(d.orgName);
  doc.setCreator("Bitácora");
  const fonts = { regular: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold) };
  const w = new Writer(doc, fonts);
  const right = PAGE.width - MARGIN;

  // Header: the business, then what this document is.
  w.text(d.orgName, MARGIN, { size: 16, bold: true });
  w.y -= 22;
  w.text(title, MARGIN, { size: 12, bold: true, color: d.status === "void" ? BAD : INK });
  w.y -= 10;
  w.rule(1.5, INK);
  w.y -= 18;

  const facts: [string, string | null][] = [
    ["Cliente", d.customer],
    ["NIT / NRC", d.taxId],
    ["Contrato", d.contractRef],
    ["Periodo", d.period],
    ["Emitido", d.issuedOn],
    ["Vence", d.dueOn],
  ];
  for (const [label, value] of facts) {
    if (!value) continue;
    w.text(label, MARGIN, { color: GREY });
    w.text(value, MARGIN + 80, { bold: label === "Cliente" });
    w.y -= 15;
  }
  if (d.status === "void" && d.voidReason) {
    w.text("Anulado", MARGIN, { color: BAD });
    for (const [i, line] of wrap(fonts.regular, d.voidReason, 10, WIDTH - 80).entries()) {
      if (i) w.y -= 13;
      w.text(line, MARGIN + 80, { color: BAD });
    }
    w.y -= 15;
  }

  // Lines.
  w.y -= 8;
  w.text("Detalle", MARGIN, { bold: true });
  w.text("Importe", right, { bold: true, right: true });
  w.y -= 6;
  w.rule();
  w.y -= 14;
  if (d.result.lines.length === 0) {
    w.text("Nada que cobrar en este periodo.", MARGIN, { color: GREY });
    w.y -= 16;
  }
  for (const l of d.result.lines) {
    const lines = wrap(fonts.regular, l.explanation_es, 10, WIDTH - AMOUNT_COL - 8);
    w.need(lines.length * 13 + 6);
    const muted = l.amountCents === 0;
    for (const [i, text] of lines.entries()) {
      if (i) w.y -= 13;
      w.text(text, MARGIN, { color: muted ? GREY : INK });
      if (i === 0) w.text(money(l.amountCents), right, { color: l.amountCents < 0 ? GOOD : muted ? GREY : INK, right: true });
    }
    w.y -= 7;
    w.rule(0.25);
    w.y -= 13;
  }

  // Totals.
  w.need(70);
  w.y -= 2;
  const totals: [string, number, boolean][] = [
    ["Subtotal", d.result.subtotalCents, false],
    [d.taxLabel, d.result.taxCents, false],
    ["Total", d.result.totalCents, true],
  ];
  for (const [label, cents, strong] of totals) {
    if (strong) {
      w.y -= 4;
      w.page.drawLine({ start: { x: right - 220, y: w.y + 12 }, end: { x: right, y: w.y + 12 }, thickness: 1.2, color: INK });
    }
    w.text(label, right - 220, { bold: strong, size: strong ? 12 : 10, color: strong ? INK : GREY });
    w.text(money(cents), right, { bold: strong, size: strong ? 12 : 10, right: true });
    w.y -= strong ? 20 : 15;
  }

  // Payments and what is still owed.
  if (d.status === "issued") {
    w.y -= 8;
    w.need(40 + d.payments.length * 15);
    w.text("Pagos recibidos", MARGIN, { bold: true });
    w.y -= 6;
    w.rule();
    w.y -= 14;
    if (d.payments.length === 0) {
      w.text("Ninguno todavía.", MARGIN, { color: GREY });
      w.y -= 15;
    }
    for (const p of d.payments) {
      w.text([p.date, p.method, p.reference].filter(Boolean).join(" · "), MARGIN);
      w.text(money(p.amountCents), right, { right: true });
      w.y -= 15;
    }
    if (d.paidCents !== d.payments.reduce((s, p) => s + p.amountCents, 0)) {
      w.text("Incluye saldo a favor de pagos anteriores del contrato.", MARGIN, { color: GREY, size: 9 });
      w.y -= 15;
    }
    w.y -= 4;
    w.text("Saldo pendiente", right - 220, { bold: true, size: 12 });
    w.text(money(d.outstandingCents), right, { bold: true, size: 12, right: true, color: d.outstandingCents > 0 ? BAD : GOOD });
    w.y -= 20;
  }

  // Footer on every page.
  for (const page of doc.getPages()) {
    const note = printable(fonts.regular, "Este resumen no es un documento tributario electrónico (DTE). Generado con Bitácora.");
    page.drawText(note, { x: MARGIN, y: MARGIN - 18, size: 8, font: fonts.regular, color: GREY });
  }
  return doc.save();
}
