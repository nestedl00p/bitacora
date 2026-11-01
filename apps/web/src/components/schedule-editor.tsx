import { getTranslations } from "next-intl/server";
import { removeLevelPart, saveLevelPart, saveSchedule } from "@/app/(dashboard)/mantenimiento/actions";
import { ActionButton } from "./action-button";
import { ActionForm } from "./action-form";
import { Checkbox, Field, Select } from "./ui";

export interface ScheduleRow {
  id: string;
  name: string;
  interval_hours: number;
  due_soon_hours: number;
  active: boolean;
}

export interface LevelPartRow {
  id: string;
  schedule_id: string;
  quantity: number;
  parts: { name: string; unit: string } | null;
}

/**
 * A category's or a machine's service ladder: one row per level with its parts list, plus a new
 * level. Owners edit.
 */
export async function ScheduleEditor({
  schedules,
  categoryId,
  machineId,
  readOnly,
  levelParts = [],
  parts = [],
}: {
  schedules: ScheduleRow[];
  categoryId: string | null;
  machineId?: string;
  readOnly: boolean;
  /** The parts lists of these levels. */
  levelParts?: LevelPartRow[];
  /** Parts that can go on a list. */
  parts?: { id: string; name: string; unit: string }[];
}) {
  const t = await getTranslations("maintenance");
  const tc = await getTranslations("common");
  const sorted = [...schedules].sort((a, b) => Number(a.interval_hours) - Number(b.interval_hours));
  const listOf = (scheduleId: string) => levelParts.filter((p) => p.schedule_id === scheduleId).sort((a, b) => (a.parts?.name ?? "").localeCompare(b.parts?.name ?? ""));

  const list = (s: ScheduleRow) => {
    const items = listOf(s.id);
    return (
      <div className="space-y-2">
        <p className="text-xs font-bold uppercase tracking-wider text-muted">{t("levelParts")}</p>
        {!items.length && <p className="text-sm text-muted">{t("levelPartsEmpty")}</p>}
        {items.length > 0 && (
          <ul className="divide-y divide-border text-sm">
            {items.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 py-1.5">
                <span>
                  {p.parts?.name}
                  <span className="text-muted">
                    {" · "}
                    {Number(p.quantity)} {p.parts?.unit}
                  </span>
                </span>
                {!readOnly && <ActionButton action={removeLevelPart.bind(null, p.id)} label={tc("remove")} />}
              </li>
            ))}
          </ul>
        )}
        {!readOnly &&
          (parts.length ? (
            <ActionForm action={saveLevelPart.bind(null, s.id)} submitLabel={t("addLevelPart")} variant="secondary" reset>
              <div className="grid grid-cols-[1fr_6rem] gap-2 sm:grid-cols-[1fr_7rem]">
                <Select label={t("part")} name="partId" required defaultValue="">
                  <option value="" disabled>
                    {t("choosePart")}
                  </option>
                  {parts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.unit})
                    </option>
                  ))}
                </Select>
                <Field label={t("quantity")} name="quantity" inputMode="decimal" required defaultValue="1" />
              </div>
              <p className="text-xs text-muted">{t("levelPartsSameHint")}</p>
            </ActionForm>
          ) : (
            <p className="text-sm text-muted">{t("levelPartsNoParts")}</p>
          ))}
      </div>
    );
  };

  if (readOnly) {
    return (
      <ul className="divide-y divide-border text-sm">
        {sorted.map((s) => (
          <li key={s.id} className="space-y-2 py-2.5">
            <div className={`flex justify-between gap-3 ${s.active ? "" : "text-muted line-through"}`}>
              <span className="font-semibold">{s.name}</span>
              <span className="text-muted">{t("everyHours", { hours: Number(s.interval_hours) })}</span>
            </div>
            {s.active && list(s)}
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
      <p className="text-sm text-muted">{t("levelPartsHint")}</p>
      <ul className="space-y-3">
        {sorted.map((s) => (
          <li key={`${s.id}-${s.interval_hours}-${s.active}`} className="space-y-3 rounded-xl border border-border p-3">
            <ActionForm action={saveSchedule.bind(null, categoryId)} submitLabel={tc("save")} variant="secondary">
              {fields(s)}
            </ActionForm>
            <div className="border-t border-border pt-3">{list(s)}</div>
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
