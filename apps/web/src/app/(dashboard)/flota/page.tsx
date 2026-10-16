import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Badge, Card, PageTitle } from "@/components/ui";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Flota" };

const TONE = { available: "good", rented: "neutral", down: "bad", retired: "neutral" } as const;

export default async function FleetPage() {
  const m = await requireMembership();
  const t = await getTranslations("fleet");
  const supabase = await createClient();
  const { data: machines } = await supabase
    .from("machines")
    .select("id, name, serial, status, machine_categories(name), contract_machines(on_rent_at, off_rent_at, contracts(status, customers(name)))")
    .eq("org_id", m.orgId)
    .order("name");
  const now = Date.now();
  const isOnRentNow = (cm: { on_rent_at: string; off_rent_at: string | null }) =>
    Date.parse(cm.on_rent_at) <= now && (cm.off_rent_at === null || Date.parse(cm.off_rent_at) > now);

  return (
    <>
      <PageTitle>{t("title")}</PageTitle>
      {!machines?.length && <p className="text-muted">{t("empty")}</p>}
      <ul className="space-y-2">
        {machines?.map((machine) => {
          const onRent = machine.contract_machines.find((cm) => isOnRentNow(cm) && cm.contracts?.status === "active");
          return (
            <li key={machine.id}>
              <Card className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium">{machine.name}</p>
                  <p className="truncate text-sm text-muted">
                    {[machine.machine_categories?.name, machine.serial].filter(Boolean).join(" · ")}
                  </p>
                  {onRent?.contracts?.customers && (
                    <p className="truncate text-sm">
                      {t("customer")}: {onRent.contracts.customers.name}
                    </p>
                  )}
                </div>
                <Badge tone={TONE[machine.status]}>{t(`status.${machine.status}`)}</Badge>
              </Card>
            </li>
          );
        })}
      </ul>
    </>
  );
}
