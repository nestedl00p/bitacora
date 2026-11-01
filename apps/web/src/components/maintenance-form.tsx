"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { InspectionFields } from "./inspection-fields";
import { Button, Checkbox, ErrorText, Field, Select, TextArea } from "./ui";

type Action = (state: { error?: string; ok?: boolean }, form: FormData) => Promise<{ error?: string; ok?: boolean }>;

export interface PartOption {
  id: string;
  name: string;
  unit: string;
  onHand: number;
}

export interface StopOption {
  id: string;
  label: string;
  open: boolean;
}

/** Records a service (resets its schedule) or a repair, with its cost, the parts used from stock and the inspection report. */
export function MaintenanceForm({
  action,
  schedules,
  parts,
  stops,
  defaultAt,
  defaultHours,
  defaultScheduleId,
  kits = {},
}: {
  action: Action;
  schedules: { id: string; name: string }[];
  /** The service due next (the biggest of the ladder due at that hour). */
  defaultScheduleId?: string;
  /** Per level, the parts its service changes (with the levels it includes): they fill the form. */
  kits?: Record<string, { partId: string; quantity: number }[]>;
  parts: PartOption[];
  /** Recent stops of the machine a repair may have fixed. */
  stops: StopOption[];
  defaultAt: string;
  defaultHours: string;
}) {
  const t = useTranslations("maintenance");
  const tc = useTranslations("common");
  const [state, formAction, pending] = useActionState(action, {});
  const [kind, setKind] = useState<"service" | "repair">(schedules.length ? "service" : "repair");
  const [down, setDown] = useState(false);
  const [stop, setStop] = useState(stops.find((s) => s.open)?.id ?? "");
  const [scheduleId, setScheduleId] = useState(schedules.some((s) => s.id === defaultScheduleId) ? defaultScheduleId! : (schedules[0]?.id ?? ""));
  const byId = new Map(parts.map((p) => [p.id, p]));
  // A level's list as form rows: the parts in stock, at most what's on hand.
  const fromKit = (id: string, startKey: number) =>
    (kits[id] ?? []).flatMap((k, i) => {
      const p = byId.get(k.partId);
      return p && p.onHand > 0 ? [{ key: startKey + i, partId: k.partId, qty: String(Math.min(k.quantity, p.onHand)) }] : [];
    });
  const [rows, setRows] = useState<{ key: number; partId: string; qty: string }[]>(() => (kind === "service" ? fromKit(scheduleId, 0) : []));
  const [nextKey, setNextKey] = useState(1000);
  const refill = (id: string) => {
    setRows(fromKit(id, nextKey));
    setNextKey(nextKey + 1000);
  };
  const inStock = parts.filter((p) => p.onHand > 0);
  const stopOpen = stops.find((s) => s.id === stop)?.open ?? false;
  const kit = kind === "service" ? (kits[scheduleId] ?? []) : [];
  const levelName = schedules.find((s) => s.id === scheduleId)?.name ?? "";
  const missing = kit.filter((k) => (byId.get(k.partId)?.onHand ?? 0) < k.quantity);
  const notUsed = kit.filter((k) => (byId.get(k.partId)?.onHand ?? 0) > 0 && !rows.some((r) => r.partId === k.partId));

  return (
    <form action={formAction} className="space-y-3">
      <fieldset className="flex gap-2">
        <legend className="sr-only">{t("kind")}</legend>
        {(["service", "repair"] as const).map((k) => (
          <label
            key={k}
            className={`flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-xl border-2 px-3 text-sm font-semibold ${
              kind === k ? "border-accent bg-accent-soft text-accent" : "border-border text-muted"
            } ${k === "service" && !schedules.length ? "pointer-events-none opacity-50" : ""}`}
          >
            <input
              type="radio"
              name="kind"
              value={k}
              checked={kind === k}
              onChange={() => {
                setKind(k);
                // A service starts from its level's list; a repair from nothing.
                if (k === "service") refill(scheduleId);
                else setRows([]);
              }}
              disabled={k === "service" && !schedules.length}
              className="sr-only"
            />
            {t(`kinds.${k}`)}
          </label>
        ))}
      </fieldset>

      {kind === "service" && (
        <Select
          label={t("schedule")}
          name="scheduleId"
          required
          value={scheduleId}
          onChange={(e) => {
            setScheduleId(e.target.value);
            refill(e.target.value);
          }}
          hint={schedules.length > 1 ? t("ladderHint") : undefined}
        >
          {schedules.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
      )}
      {kind === "repair" && stops.length > 0 && (
        <>
          <Select label={t("fixedStop")} name="downtimeId" value={stop} onChange={(e) => setStop(e.target.value)}>
            <option value="">{t("noStop")}</option>
            {stops.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </Select>
          {stopOpen && <Checkbox label={t("closeStop")} name="closeStop" defaultChecked />}
        </>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={kind === "repair" ? t("repairedAt") : t("performedAt")} name="performedAt" type="datetime-local" required defaultValue={defaultAt} />
        <Field label={t("hourMeter")} name="hourMeter" inputMode="decimal" required defaultValue={defaultHours} />
      </div>
      <Field label={t("cost")} name="cost" inputMode="decimal" required hint={t("costHint")} />

      <div className="space-y-2">
        <p className="text-sm font-semibold">{t("partsUsed")}</p>
        {kit.length > 0 && <p className="text-xs text-muted">{t("fromLevel", { name: levelName, count: kit.length })}</p>}
        {missing.length > 0 && (
          <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">
            {t("missingStock", {
              parts: missing
                .map((k) => {
                  const p = byId.get(k.partId);
                  return t("missingLine", { name: p?.name ?? "?", need: `${k.quantity} ${p?.unit ?? ""}`.trim(), have: p?.onHand ?? 0 });
                })
                .join(", "),
            })}
          </p>
        )}
        {notUsed.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
            <span>{t("notUsed", { parts: notUsed.map((k) => byId.get(k.partId)?.name ?? "?").join(", ") })}</span>
            <Button type="button" small variant="secondary" onClick={() => refill(scheduleId)}>
              {t("resetToList")}
            </Button>
          </div>
        )}
        {rows.map((row) => (
          <div key={row.key} className="grid grid-cols-[1fr_6rem_auto] items-end gap-2 sm:grid-cols-[1fr_7rem_auto]">
            <div className="col-span-3 min-w-0 sm:col-span-1">
              <Select
                label={t("part")}
                name="partId"
                required
                value={row.partId}
                onChange={(e) => setRows(rows.map((r) => (r.key === row.key ? { ...r, partId: e.target.value } : r)))}
              >
                <option value="" disabled>
                  {t("choosePart")}
                </option>
                {inStock.map((p) => (
                  <option key={p.id} value={p.id}>
                    {t("partOption", { name: p.name, stock: p.onHand, unit: p.unit })}
                  </option>
                ))}
              </Select>
            </div>
            <div className="col-span-2 sm:col-span-1">
              <Field label={t("quantity")} name="partQty" inputMode="decimal" required defaultValue={row.qty} />
            </div>
            <Button type="button" small variant="secondary" onClick={() => setRows(rows.filter((r) => r.key !== row.key))}>
              {tc("remove")}
            </Button>
          </div>
        ))}
        {inStock.length > 0 ? (
          <Button
            type="button"
            small
            variant="secondary"
            onClick={() => {
              setRows([...rows, { key: nextKey, partId: "", qty: "1" }]);
              setNextKey(nextKey + 1);
            }}
          >
            {t("addPart")}
          </Button>
        ) : (
          <p className="text-sm text-muted">{t("noStock")}</p>
        )}
      </div>

      <InspectionFields />

      <TextArea label={tc("optional", { label: t("notes") })} name="notes" maxLength={1000} />
      {kind === "service" && (
        <>
          <Checkbox label={t("alsoDowntime")} checked={down} onChange={(e) => setDown(e.target.checked)} />
          {down && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t("downFrom")} name="downFrom" type="datetime-local" required={down} max={defaultAt} />
              <Field label={t("downTo")} name="downTo" type="datetime-local" required={down} defaultValue={defaultAt} />
            </div>
          )}
        </>
      )}
      <ErrorText>{state.error}</ErrorText>
      {state.ok && <p className="text-sm text-muted">{kind === "repair" ? t("repairSaved") : t("saved")}</p>}
      <Button type="submit" small disabled={pending}>
        {pending ? tc("saving") : kind === "repair" ? t("recordRepair") : t("record")}
      </Button>
    </form>
  );
}
