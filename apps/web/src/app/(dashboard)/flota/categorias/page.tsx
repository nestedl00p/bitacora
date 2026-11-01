import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { ScheduleEditor } from "@/components/schedule-editor";
import { Card, Disclosure, Notice, PageTitle, SectionTitle } from "@/components/ui";
import { MAINTENANCE_ONLY } from "@/lib/modules";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { CategoryForm } from "./category-form";

export const metadata: Metadata = { title: "Categorías" };

export default async function CategoriesPage() {
  const m = await requireMembership();
  const t = await getTranslations("categories");
  const tf = await getTranslations("fleet");
  const tc = await getTranslations("common");
  const supabase = await createClient();
  const tm = await getTranslations("maintenance");
  const [{ data: categories }, { data: policies }, { data: schedules }, { data: levelParts }, { data: parts }] = await Promise.all([
    supabase.from("machine_categories").select("id, name, default_policy_id, machines(count)").eq("org_id", m.orgId).order("name"),
    supabase.from("billing_policies").select("id, name").eq("org_id", m.orgId).order("name"),
    supabase.from("maintenance_schedules").select("id, name, interval_hours, due_soon_hours, active, category_id").eq("org_id", m.orgId).not("category_id", "is", null),
    supabase.from("schedule_parts").select("id, schedule_id, quantity, parts(name, unit)").eq("org_id", m.orgId),
    supabase.from("parts").select("id, name, unit").eq("org_id", m.orgId).eq("active", true).order("name"),
  ]);
  const readOnly = m.role !== "owner";

  return (
    <>
      <PageTitle back={{ href: "/flota", label: tf("title") }}>{t("title")}</PageTitle>
      <div className="space-y-4">
        <p className="text-sm text-muted">{t("intro")}</p>
        {readOnly && <Notice tone="info">{tc("ownerOnly")}</Notice>}
        {!categories?.length && <p className="text-muted">{t("empty")}</p>}
        {categories?.map((c) => (
          <Card key={c.id}>
            <p className="mb-2 text-sm text-muted">{t("machines", { count: c.machines[0]?.count ?? 0 })}</p>
            <CategoryForm key={`${c.name}-${c.default_policy_id}`} category={c} policies={MAINTENANCE_ONLY ? null : (policies ?? [])} disabled={readOnly} />
            <Disclosure summary={tm("schedules")} className="mt-3">
              <ScheduleEditor
                schedules={(schedules ?? []).filter((s) => s.category_id === c.id)}
                categoryId={c.id}
                readOnly={readOnly}
                levelParts={levelParts ?? []}
                parts={parts ?? []}
              />
            </Disclosure>
          </Card>
        ))}
        {!readOnly && (
          <Card>
            <SectionTitle>{t("new")}</SectionTitle>
            <CategoryForm policies={MAINTENANCE_ONLY ? null : (policies ?? [])} disabled={false} />
          </Card>
        )}
      </div>
    </>
  );
}
