// Accuracy test for the dashboard photo reader. See ../README.md.
//   npm run eval -w @bitacora/photo-reader -- --model claude-haiku-5-5 --effort medium
import Anthropic from "@anthropic-ai/sdk";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import sharp from "sharp";
import { DEFAULT_MODEL, type Effort, type ReadResult, readDashboardPhoto } from "../src/index";
import { parseLabels } from "./labels";
import { type Outcome, score } from "./score";

// Proposed bar for turning the check on: most photos read, almost no confident wrong reads.
const MIN_CORRECT = 0.9;
const MAX_WRONG = 0.02;

// USD per million input/output tokens (Claude API, Oct 2026).
const PRICES: Record<string, [number, number]> = {
  "claude-haiku-5-5": [0.1, 0.5],
  "claude-sonnet-5-5": [2, 10],
  "claude-opus-5-5": [4, 20],
};

const here = fileURLToPath(new URL(".", import.meta.url));
const { values: args } = parseArgs({
  options: {
    model: { type: "string", default: DEFAULT_MODEL },
    effort: { type: "string", default: "medium" },
    limit: { type: "string" },
    concurrency: { type: "string", default: "4" },
  },
});

if (!existsSync(join(here, "labels.csv"))) throw new Error("No eval/labels.csv yet: copy eval/labels.example.csv and add your photos (see README)");
const labels = parseLabels(readFileSync(join(here, "labels.csv"), "utf8")).slice(0, args.limit ? Number(args.limit) : undefined);
if (labels.length === 0) throw new Error("labels.csv has no rows");

// Same treatment as the QR page's shrinkPhoto: upright, at most 1600 px, JPEG quality 80.
async function load(file: string) {
  const jpeg = await sharp(join(here, "photos", file))
    .rotate()
    .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 80 })
    .toBuffer();
  return { data: jpeg.toString("base64"), mediaType: "image/jpeg" as const };
}

const client = new Anthropic();
type Row = { file: string; expected: number | null; result: ReadResult | null; outcome: Outcome; error?: string };
const rows: Row[] = new Array(labels.length);

let next = 0;
async function worker() {
  while (next < labels.length) {
    const i = next++;
    const label = labels[i]!;
    try {
      const result = await readDashboardPhoto(client, await load(label.file), { model: args.model, effort: args.effort as Effort });
      rows[i] = { file: label.file, expected: label.hourMeter, result, outcome: score(label.hourMeter, result.reading) };
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      rows[i] = { file: label.file, expected: label.hourMeter, result: null, outcome: "unreadable", error };
    }
    process.stdout.write(`\r${rows.filter(Boolean).length}/${labels.length}`);
  }
}
await Promise.all(Array.from({ length: Number(args.concurrency) }, worker));
process.stdout.write("\n\n");

const count = (o: Outcome) => rows.filter((r) => r.outcome === o).length;
const pct = (n: number) => `${((100 * n) / rows.length).toFixed(1)}%`;
const tokensIn = rows.reduce((s, r) => s + (r.result?.usage.input_tokens ?? 0), 0);
const tokensOut = rows.reduce((s, r) => s + (r.result?.usage.output_tokens ?? 0), 0);
const price = PRICES[args.model];
const cost = price ? (tokensIn * price[0] + tokensOut * price[1]) / 1e6 : null;

for (const r of rows.filter((r) => r.outcome !== "correct")) {
  const got = r.error ?? (r.result?.reading ? `${r.result.reading.hourMeter} (${r.result.reading.confidence}) ${r.result.reading.notes}` : r.result?.status);
  console.log(`${r.outcome.padEnd(10)} ${r.file}: expected ${r.expected ?? "unreadable"}, got ${got}`);
}

const correct = count("correct") / rows.length;
const wrong = count("wrong") / rows.length;
console.log(`
Model       ${args.model} (effort ${args.effort})
Photos      ${rows.length}
Correct     ${count("correct")} (${pct(count("correct"))})   bar ≥ ${MIN_CORRECT * 100}%
Wrong       ${count("wrong")} (${pct(count("wrong"))})   bar ≤ ${MAX_WRONG * 100}%
Unreadable  ${count("unreadable")} (${pct(count("unreadable"))})
Errors      ${rows.filter((r) => r.error).length}
Tokens      ${tokensIn} in / ${tokensOut} out
Cost        ${cost === null ? "unknown model price" : `$${cost.toFixed(4)} total, $${(cost / rows.length).toFixed(5)} per photo, ~$${((cost / rows.length) * 1000).toFixed(2)} per 1,000 photos`}
Result      ${correct >= MIN_CORRECT && wrong <= MAX_WRONG ? "PASS" : "FAIL"}`);

const csvCell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
const out = [
  "file,expected,read,confidence,outcome,warning_lights,fuel_pct,notes,status,error",
  ...rows.map((r) => {
    const x = r.result?.reading;
    return [r.file, r.expected, x?.hourMeter, x?.confidence, r.outcome, x?.warningLights.join("; "), x?.fuelLevelPct, x?.notes, r.result?.status, r.error]
      .map(csvCell)
      .join(",");
  }),
].join("\n");
mkdirSync(join(here, "results"), { recursive: true });
const path = join(here, "results", `${new Date().toISOString().replace(/[:.]/g, "-")}-${args.model}-${args.effort}.csv`);
writeFileSync(path, out + "\n");
console.log(`\nDetails     ${path}`);
