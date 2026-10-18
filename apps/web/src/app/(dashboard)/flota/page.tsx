import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Badge, LinkButton, PageTitle, RowLink } from "@/components/ui";
import { requestTime, requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Flota" };

const TONE = { available: "good", rented: "info", down: "bad", retired: "neutral" } as const;

export default async function FleetPage({ searchParams }: { searchParams: Promise<{ retiradas?: string }> }) {
  const showRetired = (await searchParams).retiradas === "1";
  const m = await requireMembership();
  const t = await getTranslations("fleet");
  const supabase = await createClient();
  const { data: all } = await supabase
    .from("machines")
    .select("id, name, serial, status, machine_categories(name), contract_machines(on_rent_at, off_rent_at, contracts(status, customers(name)))")
    .eq("org_id", m.orgId)
    .order("name");
  const retiredCount = all?.filter((x) => x.status === "retired").length ?? 0;
  const machines = all?.filter((x) => showRetired || x.status !== "retired");
  const now = requestTime();
  const isOnRentNow = (cm: { on_rent_at: string; off_rent_at: string | null }) =>
    Date.parse(cm.on_rent_at) <= now && (cm.off_rent_at === null || Date.parse(cm.off_rent_at) > now);

  return (
    <>
      <PageTitle
        action={
          <>
            <LinkButton href="/flota/categorias">{t("categories")}</LinkButton>
            {!!machines?.length && (
              <LinkButton href="/flota/etiquetas" prefetch={false} target="_blank">
                {t("labelsPdf")}
              </LinkButton>
            )}
            <LinkButton href="/flota/nueva" variant="primary">
              {t("add")}
            </LinkButton>
          </>
        }
      >
        {t("title")}
      </PageTitle>
      {!machines?.length && <p className="text-muted">{t("empty")}</p>}
      <ul className="space-y-2">
        {machines?.map((machine) => {
          const onRent = machine.contract_machines.find((cm) => isOnRentNow(cm) && cm.contracts?.status === "active");
          return (
            <li key={machine.id}>
              <RowLink href={`/flota/${machine.id}`}>
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-base font-semibold">{machine.name}</p>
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
                </div>
              </RowLink>
            </li>
          );
        })}
      </ul>
      {retiredCount > 0 && !showRetired && (
        <Link href="/flota?retiradas=1" className="mt-4 inline-flex min-h-10 items-center text-sm font-medium text-muted underline hover:text-foreground">
          {t("showRetired", { count: retiredCount })}
        </Link>
      )}
    </>
  );
}
