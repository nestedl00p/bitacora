"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { BillingTermsFields } from "@/components/billing-terms-fields";
import { Button, Card, Checkbox, ErrorText, Field, Select, TextArea } from "@/components/ui";
import type { BillingTerms } from "@/lib/billing/period";
import { createContract } from "./actions";

const TIERS = ["hour", "day", "week", "month"] as const;

interface Line {
  key: number;
  machineId: string;
  onRent: string;
  rates: Partial<Record<(typeof TIERS)[number], string>>;
  showRates: boolean;
}

const NEW = "__new";

export function ContractForm({
  customers,
  machines,
  policies,
  defaultPolicyId,
  defaultStart,
  defaultCustomerId,
  orgTerms,
}: {
  customers: { id: string; name: string }[];
  machines: { id: string; name: string; status: string; category: string | null }[];
  policies: { id: string; name: string }[];
  defaultPolicyId: string | null;
  defaultStart: string;
  defaultCustomerId?: string;
  /** The org's cadence and payment terms, which the contract keeps unless changed here. */
  orgTerms: BillingTerms;
}) {
  const t = useTranslations("contracts");
  const tf = useTranslations("fleet");
  const tc = useTranslations("common");
  const [state, action, pending] = useActionState(createContract, {});
  const [customer, setCustomer] = useState(defaultCustomerId ?? (customers.length ? "" : NEW));
  const [lines, setLines] = useState<Line[]>([{ key: 0, machineId: "", onRent: "", rates: {}, showRates: false }]);

  const update = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const payload = lines
    .filter((l) => l.machineId)
    .map((l) => ({ machineId: l.machineId, onRent: l.onRent || undefined, rates: l.rates }));

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="machines" value={JSON.stringify(payload)} />
      <Card className="space-y-4">
        <Select
          label={t("customer")}
          name={customer === NEW ? undefined : "customerId"}
          value={customer}
          onChange={(e) => setCustomer(e.target.value)}
          required
        >
          <option value="" disabled>
            {t("pickCustomer")}
          </option>
          {customers.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
          <option value={NEW}>{t("newCustomer")}</option>
        </Select>
        {customer === NEW && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("newCustomerName")} name="newCustomerName" required maxLength={160} />
            <Field label={tc("optional", { label: t("newCustomerPhone") })} name="newCustomerPhone" type="tel" inputMode="tel" />
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("start")} name="start" type="datetime-local" required defaultValue={defaultStart} />
          <Field label={tc("optional", { label: t("end") })} name="end" type="datetime-local" hint={t("endHint")} />
        </div>
        <Select label={t("policy")} name="policyId" defaultValue={defaultPolicyId ?? ""}>
          {policies.map((p) => (
            <option key={p.id} value={p.id}>
              {p.id === defaultPolicyId ? t("policyDefault", { name: p.name }) : p.name}
            </option>
          ))}
        </Select>
      </Card>

      <Card className="space-y-4">
        <h2 className="text-base font-bold">{t("machines")}</h2>
        {lines.map((l, i) => (
          <div key={l.key} className="space-y-3 border-b border-border pb-4 last:border-0 last:pb-0">
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <Select label={`${t("machine")} ${lines.length > 1 ? i + 1 : ""}`} value={l.machineId} onChange={(e) => update(l.key, { machineId: e.target.value })}>
                  <option value="">{t("pickMachine")}</option>
                  {machines.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                      {m.category ? ` · ${m.category}` : ""}
                      {m.status !== "available" ? ` (${tf(`status.${m.status}`)})` : ""}
                    </option>
                  ))}
                </Select>
              </div>
              {lines.length > 1 && (
                <Button type="button" small variant="secondary" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                  {tc("remove")}
                </Button>
              )}
            </div>
            <Field
              label={tc("optional", { label: t("onRent") })}
              type="datetime-local"
              value={l.onRent}
              onChange={(e) => update(l.key, { onRent: e.target.value })}
              hint={t("onRentHint")}
            />
            <Checkbox label={t("rates")} checked={l.showRates} onChange={(e) => update(l.key, { showRates: e.target.checked, rates: {} })} />
            {l.showRates && (
              <>
                <p className="text-sm text-muted">{t("ratesHint")}</p>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {TIERS.map((k) => (
                    <Field
                      key={k}
                      label={t(`rate.${k}`)}
                      inputMode="decimal"
                      value={l.rates[k] ?? ""}
                      onChange={(e) => update(l.key, { rates: { ...l.rates, [k]: e.target.value } })}
                    />
                  ))}
                </div>
              </>
            )}
          </div>
        ))}
        <Button
          type="button"
          small
          variant="secondary"
          onClick={() => setLines((ls) => [...ls, { key: Math.max(...ls.map((x) => x.key)) + 1, machineId: "", onRent: "", rates: {}, showRates: false }])}
        >
          {t("addMachine")}
        </Button>
      </Card>

      <Card className="space-y-4">
        <BillingTermsFields value={{}} orgDefault={orgTerms} />
        <Field label={tc("optional", { label: t("reference") })} name="reference" maxLength={40} />
        <TextArea label={tc("optional", { label: t("notes") })} name="notes" maxLength={2000} />
        <div>
          <Checkbox name="sign" label={t("sign")} defaultChecked />
          <p className="text-sm text-muted">{t("signHint")}</p>
        </div>
      </Card>

      <ErrorText>{state.error}</ErrorText>
      <Button type="submit" disabled={pending}>
        {pending ? tc("saving") : t("create")}
      </Button>
    </form>
  );
}
