import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ActionButton } from "@/components/action-button";
import { ContractRow } from "@/components/contract-row";
import { PageTitle, SectionTitle } from "@/components/ui";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { deleteCustomer } from "../actions";
import { CustomerForm } from "../customer-form";

export const metadata: Metadata = { title: "Cliente" };

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const m = await requireMembership();
  const t = await getTranslations("customers");
  const tc = await getTranslations("common");
  const supabase = await createClient();
  const { data: customer } = await supabase
    .from("customers")
    .select(
      "id, name, phone_whatsapp, tax_id, email, notes, contracts(id, status, start_at, end_at, reference, policy_snapshot, customers(name), contract_machines(machines(name)))",
    )
    .eq("id", id)
    .eq("org_id", m.orgId)
    .order("start_at", { referencedTable: "contracts", ascending: false })
    .maybeSingle();
  if (!customer) notFound();
  const { data: balances } = customer.contracts.length
    ? await supabase.from("contract_balances").select("contract_id, balance_cents").in("contract_id", customer.contracts.map((c) => c.id))
    : { data: [] };
  const balance = new Map((balances ?? []).map((b) => [b.contract_id!, b.balance_cents ?? 0]));

  return (
    <>
      <PageTitle back={{ href: "/clientes", label: t("title") }}>{customer.name}</PageTitle>
      <div className="space-y-6">
        <CustomerForm customer={customer} />

        <section>
          <SectionTitle>{t("contracts")}</SectionTitle>
          {customer.contracts.length === 0 && <p className="text-sm text-muted">{t("noContracts")}</p>}
          <ul className="space-y-2">
            {customer.contracts.map((c) => (
              <li key={c.id}>
                <ContractRow contract={c} timezone={m.timezone} balanceCents={balance.get(c.id)} />
              </li>
            ))}
          </ul>
        </section>

        {m.role === "owner" && customer.contracts.length === 0 && (
          <ActionButton action={deleteCustomer.bind(null, customer.id)} label={tc("delete")} variant="danger" confirm={tc("confirmDelete")} />
        )}
      </div>
    </>
  );
}
