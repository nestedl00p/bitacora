"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import type { FuelUnit } from "@/lib/fuel";
import { Button, ErrorText, Field, TextArea } from "./ui";

type Action = (state: { error?: string; ok?: boolean }, form: FormData) => Promise<{ error?: string; ok?: boolean }>;

export function FuelForm({
  action,
  submitLabel,
  maxAt,
  unit,
  values,
}: {
  action: Action;
  submitLabel: string;
  maxAt: string;
  /** The org's fuel unit: the amount is typed in it. */
  unit: FuelUnit;
  values?: { filledAt?: string; amount?: string; hourMeter?: string; cost?: string; notes?: string };
}) {
  const t = useTranslations("fuel");
  const tc = useTranslations("common");
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t(unit === "gal" ? "gallons" : "liters")} name="amount" inputMode="decimal" required defaultValue={values?.amount} />
        <Field label={t("filledAt")} name="filledAt" type="datetime-local" required max={maxAt} defaultValue={values?.filledAt} />
        <Field label={tc("optional", { label: t("hourMeter") })} name="hourMeter" inputMode="decimal" defaultValue={values?.hourMeter} hint={t("hourMeterHint")} />
        <Field label={tc("optional", { label: t("cost") })} name="cost" inputMode="decimal" defaultValue={values?.cost} hint={t("costHint")} />
      </div>
      <TextArea label={tc("optional", { label: t("notes") })} name="notes" maxLength={1000} defaultValue={values?.notes} />
      <ErrorText>{state.error}</ErrorText>
      {state.ok && <p className="text-sm text-muted">{tc("saved")}</p>}
      <Button type="submit" small disabled={pending}>
        {pending ? tc("saving") : submitLabel}
      </Button>
    </form>
  );
}
