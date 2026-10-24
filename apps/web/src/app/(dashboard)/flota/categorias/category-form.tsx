"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { Button, ErrorText, Field, Select } from "@/components/ui";
import { saveCategory } from "../actions";

export function CategoryForm({
  category,
  policies,
  disabled,
}: {
  category?: { id: string; name: string; default_policy_id: string | null };
  /** Null in maintenance-only mode: the policy is left as it is. */
  policies: { id: string; name: string }[] | null;
  disabled: boolean;
}) {
  const t = useTranslations("categories");
  const tc = useTranslations("common");
  const [state, action, pending] = useActionState(saveCategory, {});
  return (
    <form action={action} className="space-y-3">
      {category && <input type="hidden" name="id" value={category.id} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("name")} name="name" required maxLength={80} defaultValue={category?.name} disabled={disabled} />
        {policies ? (
          <Select label={t("policy")} name="policyId" defaultValue={category?.default_policy_id ?? ""} disabled={disabled}>
            <option value="">{t("contractPolicy")}</option>
            {policies.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        ) : (
          category?.default_policy_id && <input type="hidden" name="policyId" value={category.default_policy_id} />
        )}
      </div>
      <ErrorText>{state.error}</ErrorText>
      {state.ok && !category && <p className="text-sm text-muted">{tc("saved")}</p>}
      {!disabled && (
        <Button type="submit" small variant={category ? "secondary" : "primary"} disabled={pending}>
          {category ? tc("save") : tc("add")}
        </Button>
      )}
    </form>
  );
}
