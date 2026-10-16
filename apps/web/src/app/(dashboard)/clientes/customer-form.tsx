"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { Button, Card, ErrorText, Field, TextArea } from "@/components/ui";
import { formatPhone } from "@/lib/phone";
import { saveCustomer } from "./actions";

export interface CustomerValues {
  id: string;
  name: string;
  phone_whatsapp: string | null;
  tax_id: string | null;
  email: string | null;
  notes: string | null;
}

export function CustomerForm({ customer }: { customer?: CustomerValues }) {
  const t = useTranslations("customers");
  const tc = useTranslations("common");
  const [state, action, pending] = useActionState(saveCustomer, {});
  return (
    <Card>
      <form action={action} className="space-y-4">
        {customer && <input type="hidden" name="id" value={customer.id} />}
        <Field label={t("name")} name="name" required maxLength={160} defaultValue={customer?.name} autoComplete="organization" />
        <Field
          label={tc("optional", { label: t("phone") })}
          name="phone"
          type="tel"
          inputMode="tel"
          hint={t("phoneHint")}
          defaultValue={formatPhone(customer?.phone_whatsapp)}
        />
        <Field label={tc("optional", { label: t("taxId") })} name="taxId" maxLength={40} defaultValue={customer?.tax_id ?? ""} />
        <Field label={tc("optional", { label: t("email") })} name="email" type="email" defaultValue={customer?.email ?? ""} />
        <TextArea label={tc("optional", { label: t("notes") })} name="notes" maxLength={2000} defaultValue={customer?.notes ?? ""} />
        <ErrorText>{state.error}</ErrorText>
        <Button type="submit" disabled={pending}>
          {pending ? tc("saving") : tc("save")}
        </Button>
      </form>
    </Card>
  );
}
