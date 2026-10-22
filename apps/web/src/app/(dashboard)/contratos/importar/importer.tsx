"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState, useTransition } from "react";
import { Badge, Button, Card, Checkbox, ErrorText, LinkButton, Notice, Select } from "@/components/ui";
import { type Cell, type DateOrder, FIELDS, type Field, guessMapping, type Mapping, planImport, REQUIRED_FIELDS } from "@/lib/import/schedule";
import { formatDate, formatEndDate } from "@/lib/format";
import { importSchedule, type ImportResult, type SuggestResult, suggestMapping } from "./actions";

interface Sheet {
  name: string;
  headers: string[];
  rows: Cell[][];
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Excel date cells carry the wall-clock time in their UTC fields; keep it as an ISO wall string. */
function dateCell(d: Date): string {
  const date = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  return d.getUTCHours() || d.getUTCMinutes() ? `${date}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` : date;
}

async function readFile(file: File): Promise<Sheet> {
  let rows: Cell[][];
  if (/\.csv$|\.txt$/i.test(file.name)) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let text = new TextDecoder("utf-8").decode(bytes);
    // Excel on Windows often saves CSV in Windows-1252; UTF-8 decoding then shows U+FFFD.
    if (text.includes("�")) text = new TextDecoder("windows-1252").decode(bytes);
    const Papa = (await import("papaparse")).default;
    const parsed = Papa.parse<string[]>(text.replace(/^﻿/, ""), { skipEmptyLines: "greedy" });
    rows = parsed.data;
  } else {
    const { readSheet } = await import("read-excel-file/browser");
    const data = await readSheet(file);
    rows = data.map((r) => r.map((c) => (c instanceof Date ? dateCell(c) : (c as Cell))));
  }
  const width = Math.max(0, ...rows.map((r) => r.length));
  const [header = [], ...body] = rows;
  return {
    name: file.name,
    headers: Array.from({ length: width }, (_, i) => String(header[i] ?? "").trim() || `#${i + 1}`),
    rows: body,
  };
}

export function Importer({
  policies,
  defaultPolicyId,
  timezone,
  assistant = false,
}: {
  policies: { id: string; name: string }[];
  defaultPolicyId: string | null;
  timezone: string;
  /** The import assistant is on: offer to suggest the mapping. */
  assistant?: boolean;
}) {
  const t = useTranslations("import");
  const ta = useTranslations("agents.import");
  const [suggestion, setSuggestion] = useState<SuggestResult | null>(null);
  const [suggesting, startSuggest] = useTransition();
  const tk = useTranslations("contracts");
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [mapping, setMapping] = useState<Mapping | null>(null);
  const [dateOrder, setDateOrder] = useState<DateOrder>("dmy");
  const [policyId, setPolicyId] = useState(defaultPolicyId);
  const [readError, setReadError] = useState<string | null>(null);
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [pending, startTransition] = useTransition();
  // Fixed when the file is read, so the preview and the server agree on what "already ended" means.
  const [now, setNow] = useState(() => new Date().toISOString());

  const plan = useMemo(
    () => (sheet && mapping ? planImport(sheet.rows, mapping, { dateOrder, timezone, now }) : null),
    [sheet, mapping, dateOrder, timezone, now],
  );
  const missing = mapping ? REQUIRED_FIELDS.filter((f) => mapping[f] === null) : [];
  const errorRows = plan?.rows.filter((r) => r.issues.some((i) => i.level === "error")).length ?? 0;
  const warningRows = plan?.rows.filter((r) => r.issues.length && r.issues.every((i) => i.level === "warning")).length ?? 0;

  function suggest() {
    if (!sheet) return;
    startSuggest(async () => {
      const r = await suggestMapping({ headers: sheet.headers, rows: sheet.rows.slice(0, 25) });
      setSuggestion(r);
      if ("mapping" in r) {
        setMapping(Object.fromEntries(FIELDS.map((f) => [f, r.mapping[f] ?? null])) as Mapping);
        setDateOrder(r.dateOrder);
      }
    });
  }

  async function onFile(file: File | undefined) {
    setResult(null);
    setReadError(null);
    setSheet(null);
    setSuggestion(null);
    if (!file) return;
    try {
      const s = await readFile(file);
      if (s.rows.length === 0) throw new Error(t("emptySheet"));
      setSheet(s);
      setMapping(guessMapping(s.headers));
      setNow(new Date().toISOString());
    } catch (e) {
      setReadError(t("readError", { message: e instanceof Error ? e.message : String(e) }));
    }
  }

  function submit() {
    if (!sheet || !mapping) return;
    startTransition(async () => {
      setResult(
        await importSchedule({ rows: sheet.rows, mapping, dateOrder, policyId, proposalId: suggestion && "proposalId" in suggestion ? suggestion.proposalId : null }),
      );
    });
  }

  if (result && "stats" in result) {
    const s = result.stats;
    return (
      <Card className="space-y-3 border-l-4 border-good">
        <h2 className="text-lg font-bold">{t("done")}</h2>
        <ul className="space-y-1 text-sm">
          <li>{t("result.contracts", { created: s.contracts_created, skipped: s.contracts_skipped })}</li>
          <li>{t("result.customers", { created: s.customers_created, matched: s.customers_matched })}</li>
          <li>{t("result.machines", { created: s.machines_created, matched: s.machines_matched })}</li>
          {s.categories_created > 0 && <li>{t("result.categories", { count: s.categories_created })}</li>}
        </ul>
        <div className="flex gap-2">
          <LinkButton href="/contratos" variant="primary">
            {t("goContracts")}
          </LinkButton>
          <Button type="button" small variant="secondary" onClick={() => (setResult(null), setSheet(null))}>
            {t("again")}
          </Button>
        </div>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <p className="text-sm text-muted">{t("intro")}</p>
        <label className="block space-y-1.5">
          <span className="block text-sm font-semibold">{t("file")}</span>
          <input
            type="file"
            accept=".xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            onChange={(e) => onFile(e.target.files?.[0])}
            className="block w-full text-sm file:mr-3 file:min-h-11 file:rounded-xl file:border-2 file:border-border-strong/60 file:bg-surface file:px-4 file:font-semibold file:text-foreground"
          />
        </label>
        <a href="/plantilla-importacion.csv" download className="inline-flex min-h-10 items-center text-sm font-semibold text-accent underline">
          {t("template")}
        </a>
        <ErrorText>{readError}</ErrorText>
      </Card>

      {sheet && mapping && (
        <>
          <Card className="space-y-3">
            <div>
              <h2 className="text-base font-bold">{t("mapping")}</h2>
              <p className="text-sm text-muted">{t("sheet", { name: sheet.name, count: sheet.rows.length })}</p>
              <p className="text-sm text-muted">{t("mappingHint")}</p>
            </div>
            {assistant && (
              <div className="space-y-2">
                <Button type="button" small variant="secondary" onClick={suggest} disabled={suggesting}>
                  {suggesting ? ta("working") : ta("suggest")}
                </Button>
                {suggestion && "error" in suggestion && <ErrorText>{suggestion.error}</ErrorText>}
                {suggestion && "mapping" in suggestion && (
                  <Notice tone={suggestion.layout === "calendar_grid" ? "warn" : "info"}>
                    <p>{suggestion.layout === "calendar_grid" ? ta("calendar") : ta("applied")}</p>
                    {suggestion.notes && <p className="mt-1 font-normal">{suggestion.notes}</p>}
                    {suggestion.flaggedRows.length > 0 && (
                      <p className="mt-1 font-normal">{ta("flagged", { rows: suggestion.flaggedRows.map((n) => n + 1).join(", ") })}</p>
                    )}
                  </Notice>
                )}
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              {FIELDS.map((f: Field) => (
                <Select
                  key={f}
                  label={REQUIRED_FIELDS.includes(f) ? t("required", { label: t(`fields.${f}`) }) : t(`fields.${f}`)}
                  value={mapping[f] ?? ""}
                  onChange={(e) => setMapping({ ...mapping, [f]: e.target.value === "" ? null : Number(e.target.value) })}
                >
                  <option value="">{t("notMapped")}</option>
                  {sheet.headers.map((h, i) => (
                    <option key={i} value={i}>
                      {h}
                    </option>
                  ))}
                </Select>
              ))}
            </div>
          </Card>

          <Card className="space-y-3">
            <h2 className="text-base font-bold">{t("options")}</h2>
            <Select label={t("dateOrder")} value={dateOrder} onChange={(e) => setDateOrder(e.target.value as DateOrder)}>
              <option value="dmy">{t("dmy")}</option>
              <option value="mdy">{t("mdy")}</option>
            </Select>
            <Select label={t("policy")} value={policyId ?? ""} onChange={(e) => setPolicyId(e.target.value || null)}>
              {policies.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.id === defaultPolicyId ? tk("policyDefault", { name: p.name }) : p.name}
                </option>
              ))}
            </Select>
            <p className="text-sm text-muted">{t("rules")}</p>
          </Card>

          {missing.length > 0 ? (
            <Notice>{missing.map((f) => t("required", { label: t(`fields.${f}`) })).join(" · ")}</Notice>
          ) : (
            plan && (
              <Card className="space-y-3">
                <h2 className="text-base font-bold">{t("preview")}</h2>
                <p className="font-medium">
                  {t("summary", {
                    contracts: plan.payload.contracts.length,
                    customers: plan.payload.customers.length,
                    machines: plan.payload.machines.length,
                  })}
                </p>
                {errorRows > 0 && <Notice>{t("rowsError", { count: errorRows })}</Notice>}
                {warningRows > 0 && <Notice tone="info">{t("rowsWarning", { count: warningRows })}</Notice>}
                {errorRows === 0 && warningRows === 0 && <p className="text-sm text-muted">{t("allGood")}</p>}
                <Checkbox label={t("onlyProblems")} checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} />
                <ul className="divide-y divide-border text-sm">
                  {plan.rows
                    .filter((r) => !onlyProblems || r.issues.length > 0)
                    .slice(0, 300)
                    .map((r) => {
                      const contract = r.contract === null ? null : plan.payload.contracts[r.contract]!;
                      const row = sheet.rows[r.rowNumber - 2]!;
                      const cell = (f: Field) => (mapping[f] === null ? "" : String(row[mapping[f]!] ?? ""));
                      return (
                        <li key={r.rowNumber} className="space-y-1 py-2">
                          <div className="flex items-start justify-between gap-2">
                            <p>
                              <span className="text-muted">{t("row", { row: r.rowNumber })}:</span> {cell("customer") || "—"} · {cell("machine") || "—"}
                            </p>
                            {contract ? (
                              <Badge tone={contract.status === "active" ? "good" : "neutral"}>
                                {t("contractN", { n: r.contract! + 1 })} · {tk(`statusBadge.${contract.status}`)}
                              </Badge>
                            ) : (
                              <Badge tone="bad">✕</Badge>
                            )}
                          </div>
                          {contract && (
                            <p className="text-muted">
                              {formatDate(contract.start_at, timezone)} – {contract.end_at ? formatEndDate(contract.end_at, timezone) : tk("openEnded")}
                              {contract.reference && ` · ${contract.reference}`}
                            </p>
                          )}
                          {r.issues.map((i, k) => (
                            <p key={k} className={`font-medium ${i.level === "error" ? "text-bad" : "text-warn"}`}>
                              {t(`issues.${i.code}`, { detail: i.detail ?? "" })}
                            </p>
                          ))}
                        </li>
                      );
                    })}
                </ul>
                {result && "error" in result && <ErrorText>{result.error}</ErrorText>}
                <Button type="button" onClick={submit} disabled={pending || plan.payload.contracts.length === 0}>
                  {plan.payload.contracts.length === 0 ? t("nothing") : t("submit", { count: plan.payload.contracts.length })}
                </Button>
              </Card>
            )
          )}
        </>
      )}
    </div>
  );
}
