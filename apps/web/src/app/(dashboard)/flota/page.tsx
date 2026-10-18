import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Badge, LinkButton, PageTitle, RowLink } from "@/components/ui";
import { formatHours } from "@/lib/format";
import { loadMachineDue } from "@/lib/maintenance-data";
import { requestTime, requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Flota" };

const TONE = { available: "good", rented: "info", down: "bad", retired: "neutral" } as const;

export default async function FleetPage({ searchParams }: { searchParams: Promise<{ retiradas?: string }> }) {
  const showRetired = (await searchParams).retiradas === "1";
  const m = await requireMembership();
  const t = await getTranslations("fleet");
  const tm = await getTranslations("maintenance");
  const all = await loadMachineDue(await createClient(), m.orgId, m.timezone, requestTime());
  const retiredCount = all.filter((x) => x.status === "retired").length;
  const machines = all.filter((x) => showRetired || x.status !== "retired");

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
          const due = machine.primary;
          return (
            <li key={machine.id}>
              <RowLink href={`/flota/${machine.id}`}>
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-base font-semibold">{machine.name}</p>
                    <p className="truncate text-sm text-muted">{[machine.categoryName, machine.serial].filter(Boolean).join(" · ")}</p>
                    {machine.onRentCustomer && (
                      <p className="truncate text-sm">
                        {t("customer")}: {machine.onRentCustomer}
                      </p>
                    )}
                    {machine.hourMeter !== null && (
                      <p className="text-sm text-muted">
                        {t("hourMeter", { hours: formatHours(machine.hourMeter) })}
                        {due && due.status !== "ok" && ` · ${due.remaining <= 0 ? t("dueOverdue", { hours: formatHours(-due.remaining) }) : t("dueSoon", { hours: formatHours(due.remaining) })}`}
                        {due && due.status === "ok" && ` · ${t("dueIn", { hours: formatHours(due.remaining) })}`}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <Badge tone={TONE[machine.status]}>{t(`status.${machine.status}`)}</Badge>
                    {due && due.status !== "ok" && (
                      <Badge tone={due.status === "overdue" ? "bad" : "warn"}>{tm(`status.${due.status}`)}</Badge>
                    )}
                  </div>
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
