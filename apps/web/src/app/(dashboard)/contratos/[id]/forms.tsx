"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { Button, ErrorText, Field, Select } from "@/components/ui";
import { centsToInput } from "@/lib/money";

type Action = (state: { error?: string; ok?: boolean }, form: FormData) => Promise<{ error?: string; ok?: boolean }>;

export function AddMachineForm({
  action,
  machines,
  onRent,
  defaultAt,
}: {
  action: Action;
  machines: { id: string; name: string; status: string }[];
  /** Rows currently on rent, which the new machine may replace. */
  onRent: { id: string; name: string }[];
  defaultAt: string;
}) {
  const t = useTranslations("contracts");
  const tf = useTranslations("fleet");
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="space-y-3">
      <Select label={t("machine")} name="machineId" required defaultValue="">
        <option value="" disabled>
          {t("pickMachine")}
        </option>
        {machines.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
            {m.status !== "available" ? ` (${tf(`status.${m.status}`)})` : ""}
          </option>
        ))}
      </Select>
      <Field label={t("onRent")} name="onRent" type="datetime-local" required defaultValue={defaultAt} />
      {onRent.length > 0 && (
        <Select label={t("detail.swap")} name="replaces" defaultValue="" hint={t("detail.swapHint")}>
          <option value="">{t("detail.swapNone")}</option>
          {onRent.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </Select>
      )}
      <ErrorText>{state.error}</ErrorText>
      <Button type="submit" small disabled={pending}>
        {t("detail.addMachine")}
      </Button>
    </form>
  );
}

export function ExtraForm({
  action,
  catalog,
  machines,
  defaultAt,
}: {
  action: Action;
  catalog: { code: string; label: string; unit: "flat" | "per_day" | "per_unit"; priceCents: number }[];
  machines: { id: string; name: string }[];
  defaultAt: string;
}) {
  const t = useTranslations("contracts.extras");
  const tc = useTranslations("common");
  const [state, formAction, pending] = useActionState(action, {});
  const [code, setCode] = useState(catalog[0]?.code ?? "");
  const item = catalog.find((c) => c.code === code);
  const [unit, setUnit] = useState<string>(item?.unit ?? "flat");

  return (
    <form action={formAction} className="space-y-3" key={code}>
      <Select
        label={t("from")}
        value={code}
        onChange={(e) => {
          setCode(e.target.value);
          setUnit(catalog.find((c) => c.code === e.target.value)?.unit ?? "flat");
        }}
      >
        {catalog.map((c) => (
          <option key={c.code} value={c.code}>
            {c.label}
          </option>
        ))}
        <option value="">{t("custom")}</option>
      </Select>
      <input type="hidden" name="code" value={code || "other"} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("label")} name="label" required maxLength={120} defaultValue={item?.label ?? ""} />
        <Select label={t("unit")} name="unit" value={unit} onChange={(e) => setUnit(e.target.value)}>
          {(["flat", "per_day", "per_unit"] as const).map((u) => (
            <option key={u} value={u}>
              {t(`units.${u}`)}
            </option>
          ))}
        </Select>
        <Field label={t("price")} name="price" inputMode="decimal" required defaultValue={centsToInput(item?.priceCents)} />
        {unit === "per_unit" && <Field label={t("quantity")} name="quantity" type="number" min={0} step="any" required defaultValue={1} />}
        {unit !== "per_day" && <Field label={t("date")} name="at" type="datetime-local" defaultValue={defaultAt} hint={t("dateHint")} />}
        {machines.length > 1 && (
          <Select label={t("machine")} name="machineId" defaultValue="">
            <option value="">{t("anyMachine")}</option>
            {machines.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </Select>
        )}
      </div>
      <ErrorText>{state.error}</ErrorText>
      {state.ok && <p className="text-sm text-muted">{tc("saved")}</p>}
      <Button type="submit" small disabled={pending}>
        {t("add")}
      </Button>
    </form>
  );
}
