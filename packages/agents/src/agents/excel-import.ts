import { z } from "zod";
import { SONNET } from "../names";
import type { StructuredSpec } from "../runtime";

// Excel import: looks at an uploaded schedule's headers and first rows and proposes which
// column holds which field, the date order, and rows that look wrong. The importer pre-fills
// its mapping with the proposal; the owner still checks the preview and imports. One call.

export interface ImportField {
  key: string;
  label: string;
  required: boolean;
}

export const ImportProposalSchema = z.object({
  mapping: z.array(z.object({ field: z.string(), column: z.number().int().nullable() })).describe("One entry per field; column is the 0-based column index, or null"),
  dateOrder: z.enum(["dmy", "mdy"]).describe("dmy for 21/10/2026, mdy for 10/21/2026"),
  layout: z.enum(["one_row_per_rental", "calendar_grid", "other"]),
  flaggedRows: z.array(z.object({ row: z.number().int(), reason: z.string() })).describe("1-based data row numbers (header excluded) that look wrong, in Spanish"),
  notes: z.string().describe("In Spanish, 1–3 sentences for the owner: what you saw and anything to check"),
});
export type ImportProposal = z.infer<typeof ImportProposalSchema>;

export const EXCEL_IMPORT_SYSTEM = `Revisas hojas de cálculo con las que una empresa de alquiler de maquinaria pesada en El Salvador llevaba sus alquileres, para importarlas a Bitácora. Recibes los encabezados y las primeras filas, y la lista de campos que el importador entiende.

Propón:
- mapping: para cada campo, el índice (desde 0) de la columna que lo contiene, o null. Una columna se usa para un solo campo. Usa el contenido, no solo el nombre del encabezado: una columna "Precio" con montos de $100–$300 es tarifa diaria; con $2,000+ probablemente mensual. Fechas de entrega/salida = inicio; devolución/retorno = fin. Teléfonos de 8 dígitos (7xxx-xxxx) = teléfono del cliente. NIT/NRC/DUI = identificación fiscal.
- dateOrder: "dmy" si ves días > 12 en la primera posición o el formato salvadoreño habitual (21/10/2026); "mdy" solo si hay meses > 12 en la segunda posición.
- layout: "one_row_per_rental" si cada fila es una máquina alquilada a un cliente; "calendar_grid" si las columnas son días y las celdas marcan ocupación (el importador no las entiende: dilo en notes); "other" si no es un registro de alquileres.
- flaggedRows: filas de datos (1 = la primera después del encabezado) con problemas visibles: fin antes del inicio, sin cliente o sin máquina, tarifa no numérica, fecha ilegible, fila de totales o subtítulos.
- notes: qué viste y qué debe revisar el dueño, en español.

No inventes columnas que no existen. Los campos requeridos sin columna clara quedan en null y lo dices en notes.`;

export const excelImport: StructuredSpec = { name: "excel_import", model: SONNET, effort: "low", system: EXCEL_IMPORT_SYSTEM, maxTokens: 4000 };

const cell = (v: unknown) => (v === null || v === undefined ? "" : String(v).replace(/\s+/g, " ").slice(0, 60));

export function excelImportInput(o: { fields: ImportField[]; headers: string[]; rows: unknown[][] }): string {
  const fields = o.fields.map((f) => `- ${f.key}: ${f.label}${f.required ? " (requerido)" : ""}`).join("\n");
  const headers = o.headers.map((h, i) => `${i}: ${cell(h) || "(vacío)"}`).join(" | ");
  const rows = o.rows.slice(0, 25).map((r, i) => `${i + 1}: ${o.headers.map((_, c) => cell(r[c])).join(" | ")}`).join("\n");
  return `Campos del importador:\n${fields}\n\nEncabezados (índice: nombre):\n${headers}\n\nPrimeras filas (${Math.min(o.rows.length, 25)} de ${o.rows.length}):\n${rows}`;
}

/** The proposal as a field → column mapping the importer can use; bad indexes and reused columns are dropped. */
export function proposalMapping(p: ImportProposal, fields: ImportField[], columns: number): Record<string, number | null> {
  const out: Record<string, number | null> = Object.fromEntries(fields.map((f) => [f.key, null]));
  const used = new Set<number>();
  for (const { field, column } of p.mapping) {
    if (!(field in out) || column === null || column < 0 || column >= columns || used.has(column)) continue;
    out[field] = column;
    used.add(column);
  }
  return out;
}
