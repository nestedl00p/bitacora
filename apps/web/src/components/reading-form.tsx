"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { READING_KINDS } from "@/lib/qr/types";
import { Button, ErrorText, Field, Select, TextArea } from "./ui";

type Action = (state: { error?: string; ok?: boolean }, form: FormData) => Promise<{ error?: string; ok?: boolean }>;

export function ReadingForm({
  action,
  submitLabel,
  maxAt,
  values,
}: {
  action: Action;
  submitLabel: string;
  maxAt: string;
  values?: { kind?: string; hourMeter?: string; at?: string; notes?: string };
}) {
  const t = useTranslations("readings");
  const tq = useTranslations("qr.readingKinds");
  const tc = useTranslations("common");
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="space-y-3">
      <Select label={t("kind")} name="kind" required defaultValue={values?.kind ?? "manual"}>
        {READING_KINDS.map((k) => (
          <option key={k} value={k}>
            {tq(k)}
          </option>
        ))}
      </Select>
      <Field label={t("hourMeter")} name="hourMeter" inputMode="decimal" required defaultValue={values?.hourMeter} />
      <Field label={t("at")} name="at" type="datetime-local" required max={maxAt} defaultValue={values?.at} />
      <TextArea label={tc("optional", { label: t("notes") })} name="notes" maxLength={1000} defaultValue={values?.notes} />
      <ErrorText>{state.error}</ErrorText>
      {state.ok && <p className="text-sm text-muted">{tc("saved")}</p>}
      <Button type="submit" small disabled={pending}>
        {pending ? tc("saving") : submitLabel}
      </Button>
    </form>
  );
}
