"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { Button, Checkbox, ErrorText, Field, Select, TextArea } from "./ui";

type Action = (state: { error?: string; ok?: boolean }, form: FormData) => Promise<{ error?: string; ok?: boolean }>;

export function ServiceForm({
  action,
  schedules,
  defaultAt,
  defaultHours,
}: {
  action: Action;
  schedules: { id: string; name: string }[];
  defaultAt: string;
  defaultHours: string;
}) {
  const t = useTranslations("maintenance");
  const tc = useTranslations("common");
  const [state, formAction, pending] = useActionState(action, {});
  const [down, setDown] = useState(false);
  return (
    <form action={formAction} className="space-y-3">
      <Select label={t("schedule")} name="scheduleId" required defaultValue={schedules[0]?.id ?? ""}>
        {schedules.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </Select>
      <Field label={t("performedAt")} name="performedAt" type="datetime-local" required defaultValue={defaultAt} />
      <Field label={t("hourMeter")} name="hourMeter" inputMode="decimal" required defaultValue={defaultHours} />
      <Field label={tc("optional", { label: t("cost") })} name="cost" inputMode="decimal" />
      <TextArea label={tc("optional", { label: t("notes") })} name="notes" maxLength={1000} />
      <Checkbox label={t("alsoDowntime")} checked={down} onChange={(e) => setDown(e.target.checked)} />
      {down && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("downFrom")} name="downFrom" type="datetime-local" required={down} max={defaultAt} />
          <Field label={t("downTo")} name="downTo" type="datetime-local" required={down} defaultValue={defaultAt} />
        </div>
      )}
      <ErrorText>{state.error}</ErrorText>
      {state.ok && <p className="text-sm text-muted">{t("saved")}</p>}
      <Button type="submit" small disabled={pending}>
        {pending ? tc("saving") : t("record")}
      </Button>
    </form>
  );
}
