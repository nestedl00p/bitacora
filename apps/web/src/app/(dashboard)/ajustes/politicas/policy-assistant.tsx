"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { Button, Card, ErrorText, TextArea } from "@/components/ui";
import { proposePolicy } from "./actions";

/** "Describe how you bill": the policy assistant drafts a policy that opens in the editor below. */
export function PolicyAssistant() {
  const t = useTranslations("agents.policy");
  const [state, action, pending] = useActionState(proposePolicy, {});
  return (
    <Card className="space-y-3">
      <div>
        <h2 className="text-base font-bold">{t("title")}</h2>
        <p className="text-sm text-muted">{t("hint")}</p>
      </div>
      <form action={action} className="space-y-3">
        <TextArea label={t("title")} name="description" placeholder={t("placeholder")} rows={4} minLength={5} maxLength={3000} required />
        <Button type="submit" variant="secondary" small disabled={pending}>
          {pending ? t("working") : t("submit")}
        </Button>
        <ErrorText>{state.error}</ErrorText>
      </form>
      {state.text && <p className="whitespace-pre-wrap rounded-xl bg-neutral-soft px-3.5 py-2.5 text-sm">{state.text}</p>}
      {state.proposalId && (
        <Link
          href={`/ajustes/politicas/nueva?propuesta=${state.proposalId}`}
          className="inline-flex min-h-11 items-center rounded-xl bg-accent px-4 text-sm font-semibold text-accent-foreground hover:bg-accent-hover"
        >
          {t("open")}
        </Link>
      )}
    </Card>
  );
}
