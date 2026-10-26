import { getTranslations } from "next-intl/server";
import { saveSchedule } from "@/app/(dashboard)/mantenimiento/actions";
import { ActionForm } from "./action-form";
import { Checkbox, Field } from "./ui";

export interface ScheduleRow {
  id: string;
  name: string;
  interval_hours: number;
  due_soon_hours: number;
  active: boolean;
}

/** A category's or a machine's service ladder: one row per level, plus a new level. Owners edit. */
export async function ScheduleEditor({
  schedules,
  categoryId,
  machineId,
  readOnly,
}: {
  schedules: ScheduleRow[];
  categoryId: string | null;
  machineId?: string;
  readOnly: boolean;
}) {
  const t = await getTranslations("maintenance");
  const tc = await getTranslations("common");
  const sorted = [...schedules].sort((a, b) => Number(a.interval_hours) - Number(b.interval_hours));
  if (readOnly) {
    return (
      <ul className="divide-y divide-border text-sm">
        {sorted.map((s) => (
          <li key={s.id} className={`flex justify-between gap-3 py-2 ${s.active ? "" : "text-muted line-through"}`}>
            <span className="font-semibold">{s.name}</span>
            <span className="text-muted">{t("everyHours", { hours: Number(s.interval_hours) })}</span>
          </li>
        ))}
      </ul>
    );
  }
  const fields = (s?: ScheduleRow) => (
    <>
      {s && <input type="hidden" name="id" value={s.id} />}
      {machineId && <input type="hidden" name="machineId" value={machineId} />}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-[2fr_1fr_1fr]">
        <div className="col-span-2 sm:col-span-1">
          <Field label={t("scheduleName")} name="name" required maxLength={80} defaultValue={s?.name ?? ""} />
        </div>
        <Field label={t("interval")} name="intervalHours" inputMode="decimal" required defaultValue={s ? String(Number(s.interval_hours)) : ""} />
        <Field label={t("dueSoonHours")} name="dueSoonHours" inputMode="decimal" required defaultValue={s ? String(Number(s.due_soon_hours)) : "25"} />
      </div>
      {s && <Checkbox label={t("active")} name="active" defaultChecked={s.active} />}
    </>
  );
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">{t("ladderHint")}</p>
      <ul className="space-y-3">
        {sorted.map((s) => (
          <li key={`${s.id}-${s.interval_hours}-${s.active}`} className="rounded-xl border border-border p-3">
            <ActionForm action={saveSchedule.bind(null, categoryId)} submitLabel={tc("save")} variant="secondary">
              {fields(s)}
            </ActionForm>
          </li>
        ))}
        <li className="rounded-xl border border-dashed border-border-strong/60 p-3">
          <p className="mb-2 text-sm font-semibold">{t("newSchedule")}</p>
          <ActionForm action={saveSchedule.bind(null, categoryId)} submitLabel={tc("add")} reset>
            {fields()}
          </ActionForm>
        </li>
      </ul>
    </div>
  );
}
