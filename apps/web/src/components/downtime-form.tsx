"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { REASON_CODES } from "@/lib/qr/types";
import { Button, ErrorText, Field, Select, TextArea } from "./ui";

type Action = (state: { error?: string; ok?: boolean }, form: FormData) => Promise<{ error?: string; ok?: boolean }>;

export interface DowntimeValues {
  startedAt: string;
  endedAt: string;
  reason: string;
  notes: string;
  customerStatus: "pending" | "confirmed" | "disputed";
}

/** Log a downtime event from the dashboard, or edit one. Times are org-local datetime-local values. */
export function DowntimeForm({
  action,
  values,
  canConfirm,
  submitLabel,
  maxAt,
}: {
  action: Action;
  values: Partial<DowntimeValues>;
  /** Owners may set the customer's confirmation (when editing). */
  canConfirm?: boolean;
  submitLabel: string;
  /** Now, as a datetime-local value: events can't be in the future. */
  maxAt: string;
}) {
  const t = useTranslations("downtime");
  const tc = useTranslations("common");
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("startedAt")} name="startedAt" type="datetime-local" required max={maxAt} defaultValue={values.startedAt} />
        <Field
          label={tc("optional", { label: t("endedAt") })}
          name="endedAt"
          type="datetime-local"
          max={maxAt}
          defaultValue={values.endedAt}
          hint={t("endedAtHint")}
        />
      </div>
      <Select label={t("reason")} name="reason" required defaultValue={values.reason ?? ""}>
        <option value="" disabled>
          {t("pickReason")}
        </option>
        {REASON_CODES.map((code) => (
          <option key={code} value={code}>
            {t(`reasons.${code}`)}
          </option>
        ))}
      </Select>
      <TextArea label={tc("optional", { label: t("notes") })} name="notes" maxLength={1000} defaultValue={values.notes} />
      {canConfirm && (
        <Select label={t("confirmation")} name="customerStatus" defaultValue={values.customerStatus} hint={t("confirmationHint")}>
          {(["pending", "confirmed", "disputed"] as const).map((s) => (
            <option key={s} value={s}>
              {t(`customerStatus.${s}`)}
            </option>
          ))}
        </Select>
      )}
      <ErrorText>{state.error}</ErrorText>
      {state.ok && <p className="text-sm text-muted">{tc("saved")}</p>}
      <Button type="submit" small disabled={pending}>
        {pending ? tc("saving") : submitLabel}
      </Button>
    </form>
  );
}
