import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Badge, LinkButton, PageTitle, RowLink } from "@/components/ui";
import { formatPhone } from "@/lib/phone";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Clientes" };

export default async function CustomersPage() {
  const m = await requireMembership();
  const t = await getTranslations("customers");
  const tc = await getTranslations("contracts");
  const supabase = await createClient();
  const { data: customers } = await supabase
    .from("customers")
    .select("id, name, phone_whatsapp, tax_id, contracts(status)")
    .eq("org_id", m.orgId)
    .order("name");

  return (
    <>
      <PageTitle
        back={{ href: "/contratos", label: tc("title") }}
        action={<LinkButton href="/clientes/nuevo" variant="primary">{t("new")}</LinkButton>}
      >
        {t("title")}
      </PageTitle>
      {!customers?.length && <p className="text-muted">{t("empty")}</p>}
      <ul className="space-y-2">
        {customers?.map((c) => {
          const active = c.contracts.filter((x) => x.status === "active").length;
          return (
            <li key={c.id}>
              <RowLink href={`/clientes/${c.id}`}>
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{c.name}</p>
                    <p className="truncate text-sm text-muted">
                      {[formatPhone(c.phone_whatsapp), c.tax_id].filter(Boolean).join(" · ") || "—"}
                    </p>
                  </div>
                  {active > 0 && <Badge tone="good">{tc("active", { count: active })}</Badge>}
                </div>
              </RowLink>
            </li>
          );
        })}
      </ul>
    </>
  );
}
