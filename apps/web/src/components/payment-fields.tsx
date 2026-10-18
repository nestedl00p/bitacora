import { getTranslations } from "next-intl/server";
import { Field, Select } from "./ui";

const METHODS = ["transfer", "cash", "check", "card", "other"] as const;

/** Amount, method, date and reference inputs for recording a payment (inside an ActionButton form). */
export async function PaymentFields({ defaultAmount, today }: { defaultAmount?: string; today: string }) {
  const t = await getTranslations("billing.payments");
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label={t("amount")} name="amount" inputMode="decimal" required defaultValue={defaultAmount} placeholder="0.00" />
      <Select label={t("method")} name="method" defaultValue="transfer">
        {METHODS.map((k) => (
          <option key={k} value={k}>
            {t(`methods.${k}`)}
          </option>
        ))}
      </Select>
      <Field label={t("date")} name="date" type="date" required defaultValue={today} max={today} />
      <Field label={t("reference")} name="reference" maxLength={120} hint={t("referenceHint")} />
    </div>
  );
}
