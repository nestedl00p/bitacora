"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { Button, Card, ErrorText, Field, Select } from "@/components/ui";
import { saveMachine } from "./actions";

export function MachineForm({
  machine,
  categories,
}: {
  machine?: { id: string; name: string; serial: string | null; category_id: string | null };
  categories: { id: string; name: string }[];
}) {
  const t = useTranslations("fleet");
  const tc = useTranslations("common");
  const [state, action, pending] = useActionState(saveMachine, {});
  return (
    <Card>
      <form action={action} className="space-y-4">
        {machine && <input type="hidden" name="id" value={machine.id} />}
        <Field label={t("name")} name="name" required maxLength={80} defaultValue={machine?.name} hint={t("nameHint")} />
        <Field label={tc("optional", { label: t("serial") })} name="serial" maxLength={80} defaultValue={machine?.serial ?? ""} />
        <Select label={t("category")} name="categoryId" defaultValue={machine?.category_id ?? ""}>
          <option value="">{t("noCategory")}</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <ErrorText>{state.error}</ErrorText>
        <Button type="submit" disabled={pending}>
          {pending ? tc("saving") : tc("save")}
        </Button>
      </form>
    </Card>
  );
}
