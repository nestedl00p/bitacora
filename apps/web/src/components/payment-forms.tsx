"use client";

import { useTranslations } from "next-intl";
import { type ChangeEvent, useActionState, useEffect, useRef, useState } from "react";
import { shrinkPhoto } from "@/lib/qr/photo";
import { Button, ErrorText, Field, Select, TextArea } from "./ui";

type Action = (state: { error?: string; ok?: boolean }, form: FormData) => Promise<{ error?: string; ok?: boolean }>;

export interface HolderOption {
  /** "user:<id>" or "name:<text>". */
  value: string;
  label: string;
}

export interface PaidForGroup {
  label: string;
  options: { value: string; label: string }[];
}

const SOURCES = ["company_account", "cash", "personal", "other"] as const;

/** Who holds the money: a member, a name already used, or a new name. */
function HolderFields({ holders, value, label }: { holders: HolderOption[]; value?: string; label: string }) {
  const t = useTranslations("payments");
  const named = value?.startsWith("name:");
  const [choice, setChoice] = useState(named ? "name" : (value ?? holders[0]?.value ?? "name"));
  return (
    <>
      <Select label={label} name="holder" value={choice.startsWith("name:") ? "name" : choice} onChange={(e) => setChoice(e.target.value)}>
        {holders
          .filter((h) => h.value.startsWith("user:"))
          .map((h) => (
            <option key={h.value} value={h.value}>
              {h.label}
            </option>
          ))}
        <option value="name">{t("otherPerson")}</option>
      </Select>
      {(choice === "name" || choice.startsWith("name:")) && (
        <Field
          label={t("holderName")}
          name="holderName"
          required
          maxLength={120}
          list="holder-names"
          defaultValue={named ? value!.slice(5) : ""}
          hint={t("holderNameHint")}
        />
      )}
      <datalist id="holder-names">
        {holders
          .filter((h) => h.value.startsWith("name:"))
          .map((h) => (
            <option key={h.value} value={h.label} />
          ))}
      </datalist>
    </>
  );
}

function SourceFields({ values }: { values?: { source?: string; account?: string; transactionRef?: string } }) {
  const t = useTranslations("payments");
  const tc = useTranslations("common");
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <Select label={t("source")} name="source" required defaultValue={values?.source ?? "company_account"}>
        {SOURCES.map((s) => (
          <option key={s} value={s}>
            {t(`sources.${s}`)}
          </option>
        ))}
      </Select>
      <Field label={tc("optional", { label: t("account") })} name="account" maxLength={120} defaultValue={values?.account} hint={t("accountHint")} />
      <Field label={tc("optional", { label: t("transactionRef") })} name="transactionRef" maxLength={80} defaultValue={values?.transactionRef} />
    </div>
  );
}

/**
 * Swaps a chosen receipt photo for a smaller JPEG before the form is sent: phone photos are
 * often several MB and the upload limit is 4 MB. PDFs go as they are.
 */
async function shrinkReceipt(e: ChangeEvent<HTMLInputElement>) {
  const input = e.currentTarget;
  const file = input.files?.[0];
  if (!file || !file.type.startsWith("image/")) return;
  const small = await shrinkPhoto(file);
  if (!small || small === file || typeof DataTransfer === "undefined") return;
  const files = new DataTransfer();
  files.items.add(new File([small], "comprobante.jpg", { type: "image/jpeg" }));
  input.files = files.files;
}

function useResetOnSave(state: { ok?: boolean }, reset: boolean) {
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.ok && reset) ref.current?.reset();
  }, [state, reset]);
  return ref;
}

export function TransferForm({
  action,
  holders,
  defaultAt,
  values,
  submitLabel,
}: {
  action: Action;
  holders: HolderOption[];
  defaultAt: string;
  values?: { sentAt: string; amount: string; holder: string; source: string; account: string; transactionRef: string; notes: string };
  submitLabel: string;
}) {
  const t = useTranslations("payments");
  const tc = useTranslations("common");
  const [state, formAction, pending] = useActionState(action, {});
  const ref = useResetOnSave(state, !values);
  return (
    <form ref={ref} action={formAction} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("sentAt")} name="sentAt" type="datetime-local" required max={defaultAt} defaultValue={values?.sentAt ?? defaultAt} />
        <Field label={t("amount")} name="amount" inputMode="decimal" required defaultValue={values?.amount} />
      </div>
      <HolderFields holders={holders} value={values?.holder} label={t("holder")} />
      <SourceFields values={values} />
      <TextArea label={tc("optional", { label: t("notes") })} name="notes" maxLength={1000} defaultValue={values?.notes} />
      <ErrorText>{state.error}</ErrorText>
      {state.ok && <p className="text-sm text-muted">{tc("saved")}</p>}
      <Button type="submit" small disabled={pending}>
        {pending ? tc("saving") : submitLabel}
      </Button>
    </form>
  );
}

export interface ExpenseValues {
  paidAt: string;
  amount: string;
  paidWith: "fund" | "direct";
  holder?: string;
  source?: string;
  account?: string;
  transactionRef?: string;
  supplier: string;
  ccfNumber: string;
  supplierTaxId: string;
  paidFor: string;
  notes: string;
}

export function ExpenseForm({
  action,
  holders,
  paidFor,
  defaultAt,
  values,
  submitLabel,
  defaultHolder,
}: {
  action: Action;
  holders: HolderOption[];
  paidFor: PaidForGroup[];
  defaultAt: string;
  values?: Partial<ExpenseValues>;
  submitLabel: string;
  /** The signed-in member, for staff paying with money they received. */
  defaultHolder?: string;
}) {
  const t = useTranslations("payments");
  const tc = useTranslations("common");
  const [state, formAction, pending] = useActionState(action, {});
  const editing = values?.amount !== undefined;
  const ref = useResetOnSave(state, !editing);
  const [paidWith, setPaidWith] = useState<"fund" | "direct">(values?.paidWith ?? "fund");
  return (
    <form ref={ref} action={formAction} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("paidAt")} name="paidAt" type="datetime-local" required max={defaultAt} defaultValue={values?.paidAt ?? defaultAt} />
        <Field label={t("amount")} name="amount" inputMode="decimal" required defaultValue={values?.amount} />
      </div>
      <Select label={t("paidFor")} name="paidFor" required defaultValue={values?.paidFor ?? "general"}>
        <option value="general">{t("general")}</option>
        {paidFor.map((g) => (
          <optgroup key={g.label} label={g.label}>
            {g.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </optgroup>
        ))}
      </Select>

      <fieldset className="flex gap-2">
        <legend className="mb-1.5 text-sm font-semibold">{t("paidWith")}</legend>
        {(["fund", "direct"] as const).map((k) => (
          <label
            key={k}
            className={`flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-xl border-2 px-3 text-center text-sm font-semibold ${
              paidWith === k ? "border-accent bg-accent-soft text-accent" : "border-border text-muted"
            }`}
          >
            <input type="radio" name="paidWith" value={k} checked={paidWith === k} onChange={() => setPaidWith(k)} className="sr-only" />
            {t(`paidWithOptions.${k}`)}
          </label>
        ))}
      </fieldset>
      {paidWith === "fund" ? (
        <HolderFields holders={holders} value={values?.holder ?? defaultHolder} label={t("payer")} />
      ) : (
        <SourceFields values={values} />
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={tc("optional", { label: t("supplier") })} name="supplier" maxLength={120} defaultValue={values?.supplier} />
        <Field label={tc("optional", { label: t("ccfNumber") })} name="ccfNumber" maxLength={40} defaultValue={values?.ccfNumber} hint={t("ccfHint")} />
        <Field label={tc("optional", { label: t("supplierTaxId") })} name="supplierTaxId" maxLength={40} defaultValue={values?.supplierTaxId} />
      </div>
      <label className="block space-y-1.5">
        <span className="block text-sm font-semibold">{editing ? t("replaceReceipt") : tc("optional", { label: t("receipt") })}</span>
        <input
          type="file"
          name="receipt"
          accept="image/*,application/pdf"
          onChange={(e) => void shrinkReceipt(e)}
          capture="environment"
          className="block w-full text-sm file:mr-3 file:min-h-11 file:rounded-xl file:border-2 file:border-border-strong/60 file:bg-surface file:px-4 file:font-semibold file:text-foreground"
        />
      </label>
      <TextArea label={tc("optional", { label: t("notes") })} name="notes" maxLength={1000} defaultValue={values?.notes} />
      <ErrorText>{state.error}</ErrorText>
      {state.ok && <p className="text-sm text-muted">{tc("saved")}</p>}
      <Button type="submit" small disabled={pending}>
        {pending ? tc("saving") : submitLabel}
      </Button>
    </form>
  );
}
