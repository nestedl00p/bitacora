import { useTranslations } from "next-intl";
import type { BillingTerms, Cadence } from "@/lib/billing/period";
import { Field, Select } from "./ui";

const CADENCES: Cadence[] = ["monthly", "semimonthly", "weekly", "contract_end"];

/**
 * Cadence and payment-terms inputs (inside an ActionButton form). With `orgDefault`, each can be
 * left as the org's (blank); without it, both are required. Works in server and client components.
 */
export function BillingTermsFields({ value, orgDefault }: { value: Partial<BillingTerms>; orgDefault?: BillingTerms }) {
  const t = useTranslations("billing");
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Select label={t("terms.cadence")} name="cadence" defaultValue={value.cadence ?? ""} required={!orgDefault}>
        {orgDefault && <option value="">{t("terms.orgDefault", { value: t(`cadence.${orgDefault.cadence}`) })}</option>}
        {CADENCES.map((c) => (
          <option key={c} value={c}>
            {t(`cadence.${c}`)}
          </option>
        ))}
      </Select>
      <Field
        label={t("terms.days")}
        name="terms"
        type="number"
        min={0}
        max={180}
        step={1}
        inputMode="numeric"
        required={!orgDefault}
        defaultValue={value.termsDays ?? ""}
        placeholder={orgDefault ? String(orgDefault.termsDays) : undefined}
        hint={t("terms.daysHint")}
      />
    </div>
  );
}
