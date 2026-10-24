import { getTranslations } from "next-intl/server";
import { Checkbox, Field, Select, TextArea } from "./ui";

/** Fields of a part, for the new-part and edit forms. */
export async function PartFields({
  values,
}: {
  values?: { name: string; partNumber: string | null; unit: string; minStock: number; notes: string | null; active: boolean };
}) {
  const t = await getTranslations("parts");
  const tc = await getTranslations("common");
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("name")} name="name" required maxLength={120} defaultValue={values?.name} />
        <Field label={tc("optional", { label: t("partNumber") })} name="partNumber" maxLength={80} defaultValue={values?.partNumber ?? ""} />
        <Field label={t("unit")} name="unit" required maxLength={20} defaultValue={values?.unit ?? "pza"} hint={t("unitHint")} />
        <Field label={t("minStock")} name="minStock" inputMode="decimal" defaultValue={values ? String(values.minStock) : "0"} hint={t("minStockHint")} />
      </div>
      <TextArea label={tc("optional", { label: t("notes") })} name="notes" maxLength={1000} defaultValue={values?.notes ?? ""} />
      {values && <Checkbox label={t("active")} name="active" defaultChecked={values.active} />}
    </>
  );
}

/** Fields of a part order (its parts are added on the order's page). */
export async function OrderFields({
  machines,
  values,
}: {
  machines: { id: string; name: string }[];
  values?: { supplier: string | null; reference: string | null; machineId: string | null; expectedOn: string | null; notes: string | null };
}) {
  const t = await getTranslations("parts");
  const tc = await getTranslations("common");
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={tc("optional", { label: t("supplier") })} name="supplier" maxLength={120} defaultValue={values?.supplier ?? ""} />
        <Field label={tc("optional", { label: t("reference") })} name="reference" maxLength={80} defaultValue={values?.reference ?? ""} hint={t("referenceHint")} />
        <Select label={t("forMachine")} name="machineId" defaultValue={values?.machineId ?? ""}>
          <option value="">{t("forStock")}</option>
          {machines.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </Select>
        <Field label={tc("optional", { label: t("expectedOn") })} name="expectedOn" type="date" defaultValue={values?.expectedOn ?? ""} />
      </div>
      <TextArea label={tc("optional", { label: t("notes") })} name="notes" maxLength={1000} defaultValue={values?.notes ?? ""} />
    </>
  );
}
