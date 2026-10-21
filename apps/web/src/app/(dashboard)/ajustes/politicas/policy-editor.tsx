"use client";

import { type BillingResult, money, type Policy, PolicySchema, PRESETS, type Rates } from "@bitacora/billing";
import { useTranslations } from "next-intl";
import { type ReactNode, useActionState, useState } from "react";
import { BillTable, billLabels } from "@/components/bill-table";
import { Button, Card, Checkbox, ErrorText, Field, Notice, Select } from "@/components/ui";
import { centsToInput, parseDollars } from "@/lib/money";
import { REASON_CODES } from "@/lib/qr/types";
import { savePolicy } from "./actions";
import { nextMonday, previewSample } from "./preview";

const TIERS = ["hour", "day", "week", "month"] as const;
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

type RateText = Record<(typeof TIERS)[number], string>;

const rateText = (rates: Rates): RateText =>
  Object.fromEntries(TIERS.map((k) => [k, centsToInput(rates[k])])) as RateText;

function ratesFrom(text: RateText): Rates | null {
  const rates: Rates = {};
  for (const k of TIERS) {
    const cents = parseDollars(text[k]);
    if (cents === undefined) return null;
    if (cents) rates[k] = cents;
  }
  return rates;
}

/** A code no other extra uses. Codes never change once created: contract extras refer to them. */
function newExtraCode(extras: Policy["extras"]): string {
  const used = new Set(extras.map((x) => x.code));
  let n = extras.length + 1;
  while (used.has(`cargo_${n}`)) n++;
  return `cargo_${n}`;
}

// Where the first validation issue is, in the owner's words.
const SECTION_OF: Record<string, string> = {
  name: "name",
  rates: "rates",
  minimum: "minimum",
  billableWeekdays: "weekdays",
  usage: "usage",
  downtime: "downtime",
  extras: "extras",
  tax: "tax",
};

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <Card className="space-y-3">
      <div>
        <h2 className="text-base font-bold">{title}</h2>
        {hint && <p className="text-sm text-muted">{hint}</p>}
      </div>
      {children}
    </Card>
  );
}

const num = (v: number) => (Number.isFinite(v) ? v : "");

export function PolicyEditor({
  policyId,
  proposalId = null,
  initial,
  nextVersion,
  timezone,
  today,
  holidays,
  readOnly,
}: {
  policyId: string | null;
  /** The policy assistant's proposal this editor was opened with; saving marks it applied. */
  proposalId?: string | null;
  initial: Policy;
  nextVersion: number;
  timezone: string;
  today: string;
  holidays: string[];
  readOnly: boolean;
}) {
  const t = useTranslations("policies");
  const tk = useTranslations("contracts");
  const tb = useTranslations("contracts.bill");
  const tc = useTranslations("common");
  const weekdayNames = t.raw("weekdayNames") as string[];

  const [policy, setPolicy] = useState<Policy>(initial);
  const [rates, setRates] = useState<RateText>(rateText(initial.rates));
  const [sample, setSample] = useState({ days: 10, downtimeDays: 2, hoursPerDay: 8 });
  const [state, action, pending] = useActionState(savePolicy, {});

  const set = <K extends keyof Policy>(key: K, value: Policy[K]) => setPolicy((p) => ({ ...p, [key]: value }));
  const setDowntime = (patch: Partial<Policy["downtime"]>) => setPolicy((p) => ({ ...p, downtime: { ...p.downtime, ...patch } }));

  const parsedRates = ratesFrom(rates);
  const candidate = parsedRates ? { ...policy, rates: parsedRates } : null;
  const validation = candidate ? PolicySchema.safeParse(candidate) : null;
  const valid = validation?.success ? validation.data : null;

  // One machine through the engine takes well under a millisecond, so it simply runs every render.
  const start = nextMonday(today);
  let preview: BillingResult | null = null;
  if (valid) {
    try {
      preview = previewSample(valid, { start, ...sample, timezone, holidays });
    } catch {
      preview = null;
    }
  }

  function applyPreset(id: string) {
    const preset = PRESETS.find((p) => p.id === id)!;
    const current = parsedRates ?? {};
    // Keep the owner's prices for the tiers the preset uses; take the preset's sample otherwise.
    const presetRates = Object.fromEntries(
      Object.entries(preset.policy.rates).map(([k, v]) => [k, current[k as keyof Rates] ?? v]),
    ) as Rates;
    const kept = PolicySchema.safeParse({
      ...preset.policy,
      name: policy.name || preset.name_es,
      rates: presetRates,
      extras: policy.extras,
      tax: policy.tax,
      billableWeekdays: policy.billableWeekdays,
      downtime: policy.downtime,
    });
    // If the owner's own settings don't validate yet, take the preset as it is.
    const next = kept.success ? kept.data : PolicySchema.parse({ ...preset.policy, name: policy.name || preset.name_es });
    setPolicy(next);
    setRates(rateText(next.rates));
  }

  const toggleWeekday = (d: number) =>
    set("billableWeekdays", policy.billableWeekdays.includes(d) ? policy.billableWeekdays.filter((x) => x !== d) : [...policy.billableWeekdays, d].sort());

  const toggleReason = (code: string, credited: boolean) => {
    const others = (list: string[]) => list.filter((r) => r !== code);
    setDowntime({
      creditedReasons: credited ? [...others(policy.downtime.creditedReasons), code] : others(policy.downtime.creditedReasons),
      nonCreditedReasons: credited ? others(policy.downtime.nonCreditedReasons) : [...others(policy.downtime.nonCreditedReasons), code],
    });
  };

  const setExtra = (i: number, patch: Partial<Policy["extras"][number]>) =>
    set("extras", policy.extras.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  return (
    <form action={action} className="space-y-4 pb-20">
      {policyId && <input type="hidden" name="policyId" value={policyId} />}
      {proposalId && <input type="hidden" name="proposal" value={proposalId} />}
      <input type="hidden" name="config" value={valid ? JSON.stringify(valid) : ""} />
      {readOnly && <Notice tone="info">{t("readOnly")}</Notice>}

      <fieldset disabled={readOnly} className="space-y-4">
        <Section title={t("presets")} hint={t("presetsHint")}>
          <div className="grid gap-2 sm:grid-cols-2">
            {PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p.id)}
                className="min-h-16 rounded-xl border-2 border-border p-3.5 text-left hover:border-accent hover:bg-accent-soft/40 active:scale-[0.99]"
              >
                <p className="font-semibold">{p.name_es}</p>
                <p className="text-sm text-muted">{p.description_es}</p>
              </button>
            ))}
          </div>
        </Section>

        <Card>
          <Field label={t("name")} value={policy.name} onChange={(e) => set("name", e.target.value)} required maxLength={80} />
        </Card>

        <Section title={t("rates")} hint={t("ratesHint")}>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {TIERS.map((k) => (
              <Field
                key={k}
                label={tk(`rate.${k}`)}
                inputMode="decimal"
                value={rates[k]}
                onChange={(e) => setRates((r) => ({ ...r, [k]: e.target.value }))}
                aria-invalid={parseDollars(rates[k]) === undefined}
              />
            ))}
          </div>
          <Checkbox label={t("cascade")} checked={policy.cascade} onChange={(e) => set("cascade", e.target.checked)} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              label={t("monthDefinition")}
              value={policy.monthDefinition}
              onChange={(e) => set("monthDefinition", e.target.value as Policy["monthDefinition"])}
            >
              <option value="28days">{t("month28")}</option>
              <option value="calendar">{t("monthCalendar")}</option>
            </Select>
            <Select label={t("rounding")} value={policy.rounding} onChange={(e) => set("rounding", e.target.value as Policy["rounding"])}>
              {(["prorate", "half_day_up", "full_day_up", "nearest_hour"] as const).map((r) => (
                <option key={r} value={r}>
                  {t(`roundingOptions.${r}`)}
                </option>
              ))}
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field
              label={t("minimum")}
              type="number"
              min={0}
              step="any"
              value={num(policy.minimum.value)}
              onChange={(e) => set("minimum", { ...policy.minimum, value: e.target.valueAsNumber })}
            />
            <Select
              label={t("minimumUnitLabel")}
              value={policy.minimum.unit}
              onChange={(e) => set("minimum", { ...policy.minimum, unit: e.target.value as "hour" | "day" })}
            >
              <option value="day">{t("minimumUnit.day")}</option>
              <option value="hour">{t("minimumUnit.hour")}</option>
            </Select>
          </div>
        </Section>

        <Section title={t("weekdays")} hint={t("weekdaysHint")}>
          <div className="flex flex-wrap gap-2">
            {WEEK_ORDER.map((d) => {
              const on = policy.billableWeekdays.includes(d);
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggleWeekday(d)}
                  className={`min-h-11 min-w-11 rounded-xl border-2 px-3 text-sm font-semibold ${on ? "border-accent bg-accent-soft text-accent" : "border-border text-muted hover:border-border-strong"}`}
                >
                  {weekdayNames[d]}
                </button>
              );
            })}
          </div>
        </Section>

        <Section title={t("usage")}>
          <Checkbox
            label={t("usageOn")}
            checked={policy.usage !== null}
            onChange={(e) =>
              set("usage", e.target.checked ? { hoursPerDay: 8, hoursPerWeek: 40, hoursPerMonth: 160, overtimeMultiplier: 1.5 } : null)
            }
          />
          {policy.usage && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {(["hoursPerDay", "hoursPerWeek", "hoursPerMonth", "overtimeMultiplier"] as const).map((k) => (
                <Field
                  key={k}
                  label={t(k)}
                  type="number"
                  min={k === "overtimeMultiplier" ? 1 : 0}
                  step="any"
                  value={num(policy.usage![k])}
                  onChange={(e) => set("usage", { ...policy.usage!, [k]: e.target.valueAsNumber })}
                />
              ))}
            </div>
          )}
        </Section>

        <Section title={t("downtime")}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label={t("graceHours")}
              type="number"
              min={0}
              step="any"
              value={num(policy.downtime.graceHours)}
              onChange={(e) => setDowntime({ graceHours: e.target.valueAsNumber })}
            />
            <Select
              label={t("graceMode")}
              value={policy.downtime.graceMode}
              onChange={(e) => setDowntime({ graceMode: e.target.value as Policy["downtime"]["graceMode"] })}
            >
              <option value="threshold">{t("graceModes.threshold")}</option>
              <option value="deductible">{t("graceModes.deductible")}</option>
            </Select>
          </div>
          <div>
            <p className="text-sm font-semibold">{t("reasonsCredited")}</p>
            {REASON_CODES.map((r) => (
              <Checkbox
                key={r}
                label={t(`reasons.${r}`)}
                checked={policy.downtime.creditedReasons.includes(r)}
                onChange={(e) => toggleReason(r, e.target.checked)}
              />
            ))}
          </div>
          <Checkbox
            label={t("requireConfirmation")}
            checked={policy.downtime.requireCustomerConfirmation}
            onChange={(e) => setDowntime({ requireCustomerConfirmation: e.target.checked })}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label={t("replyWindowHours")}
              type="number"
              min={1}
              step="any"
              value={num(policy.downtime.replyWindowHours)}
              onChange={(e) => setDowntime({ replyWindowHours: e.target.valueAsNumber })}
            />
            <Select
              label={t("noReply")}
              value={policy.downtime.noReply}
              onChange={(e) => setDowntime({ noReply: e.target.value as Policy["downtime"]["noReply"] })}
            >
              <option value="remind">{t("noReplyOptions.remind")}</option>
              <option value="auto_confirm">{t("noReplyOptions.auto_confirm")}</option>
            </Select>
          </div>
          <p className="text-xs text-muted">{t("noReplyHint")}</p>
        </Section>

        <Section title={t("extras")}>
          {policy.extras.length === 0 && <p className="text-sm text-muted">{t("extrasEmpty")}</p>}
          {policy.extras.map((x, i) => (
            <div key={x.code} className="grid grid-cols-[1fr_auto] gap-2 border-b border-border pb-3 sm:grid-cols-[2fr_1fr_1fr_auto] sm:items-end">
              <Field label={t("extraLabel")} value={x.label} onChange={(e) => setExtra(i, { label: e.target.value })} />
              <div className="row-span-2 self-end sm:row-span-1 sm:order-last">
                <Button type="button" small variant="secondary" onClick={() => set("extras", policy.extras.filter((_, j) => j !== i))}>
                  {tc("remove")}
                </Button>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:contents">
                <Select label={tk("extras.unit")} value={x.unit} onChange={(e) => setExtra(i, { unit: e.target.value as typeof x.unit })}>
                  {(["flat", "per_day", "per_unit"] as const).map((u) => (
                    <option key={u} value={u}>
                      {tk(`extras.units.${u}`)}
                    </option>
                  ))}
                </Select>
                <Field
                  label={t("extraPrice")}
                  inputMode="decimal"
                  defaultValue={centsToInput(x.priceCents)}
                  onChange={(e) => setExtra(i, { priceCents: parseDollars(e.target.value) ?? Number.NaN })}
                />
              </div>
            </div>
          ))}
          <Button
            type="button"
            small
            variant="secondary"
            onClick={() => set("extras", [...policy.extras, { code: newExtraCode(policy.extras), label: "", unit: "flat", priceCents: 0 }])}
          >
            {t("addExtra")}
          </Button>
        </Section>

        <Section title={t("tax")}>
          <Field
            label={t("taxRate")}
            type="number"
            min={0}
            max={100}
            step="any"
            value={num(policy.tax.ratePct)}
            onChange={(e) => set("tax", { ...policy.tax, ratePct: e.target.valueAsNumber })}
          />
          <Checkbox
            label={t("pricesIncludeTax")}
            checked={policy.tax.pricesIncludeTax}
            onChange={(e) => set("tax", { ...policy.tax, pricesIncludeTax: e.target.checked })}
          />
        </Section>
      </fieldset>

      <Card id="preview" className="scroll-mt-4 space-y-3 border-l-4 border-accent">
        <h2 className="text-base font-bold">{t("preview")}</h2>
        <p className="text-sm text-muted">
          {t("previewSample", { start: start.split("-").reverse().join("/"), days: sample.days, downtimeDays: sample.downtimeDays })}
        </p>
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              ["days", t("previewDays"), 1, 120],
              ["downtimeDays", t("previewDowntime"), 0, 60],
              ["hoursPerDay", t("previewHours"), 0, 24],
            ] as const
          ).map(([k, label, min, max]) => (
            <Field
              key={k}
              label={label}
              type="number"
              min={min}
              max={max}
              value={sample[k]}
              onChange={(e) => {
                const v = e.target.valueAsNumber;
                if (Number.isFinite(v)) setSample((s) => ({ ...s, [k]: Math.min(max, Math.max(min, Math.round(v))) }));
              }}
            />
          ))}
        </div>
        {!preview && <Notice>{t("previewInvalid")}</Notice>}
        {preview && <BillTable result={preview} labels={billLabels(tb, preview)} />}
      </Card>

      {!valid && (
        <ErrorText>
          {tc("invalid")} ({t(SECTION_OF[String(validation?.success === false ? validation.error.issues[0]?.path[0] : "rates")] ?? "name")})
        </ErrorText>
      )}
      <ErrorText>{state.error}</ErrorText>
      {!readOnly && (
        <div className="space-y-2">
          {policyId && <p className="text-sm text-muted">{t("versionNote", { next: nextVersion })}</p>}
          <Button type="submit" disabled={pending || !valid}>
            {pending ? tc("saving") : policyId ? t("save") : t("create")}
          </Button>
        </div>
      )}

      {preview && (
        <a
          href="#preview"
          className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-10 mx-auto flex max-w-3xl items-center justify-between border-t-2 border-border bg-surface/95 px-4 py-2.5 text-sm backdrop-blur md:bottom-0"
        >
          <span className="font-semibold text-muted">{t("preview")}</span>
          <span className="text-lg font-bold tabular-nums">{money(preview.totalCents)}</span>
        </a>
      )}
    </form>
  );
}
