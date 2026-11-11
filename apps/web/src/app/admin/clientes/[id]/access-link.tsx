"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { Button, ErrorText } from "@/components/ui";
import type { LinkState } from "../../actions";

/** Makes a one-time sign-in link for someone who hasn't come in yet, to copy and send by hand. */
export function AccessLink({ action }: { action: (state: LinkState) => Promise<LinkState> }) {
  const t = useTranslations("backoffice.members");
  const [state, formAction, pending] = useActionState(action, {});
  const [copied, setCopied] = useState(false);
  return (
    <form action={formAction} className="space-y-2">
      <Button type="submit" small variant="secondary" disabled={pending}>
        {t("link")}
      </Button>
      <ErrorText>{state.error}</ErrorText>
      {state.link && (
        <div className="space-y-1.5">
          <div className="flex gap-2">
            <input
              readOnly
              value={state.link}
              aria-label={t("link")}
              onFocus={(e) => e.currentTarget.select()}
              className="min-h-11 w-full min-w-0 rounded-xl border border-border-strong/70 bg-surface-raised px-3 font-mono text-xs"
            />
            <Button
              type="button"
              small
              onClick={async () => {
                await navigator.clipboard.writeText(state.link!);
                setCopied(true);
              }}
            >
              {copied ? t("copied") : t("copy")}
            </Button>
          </div>
          <p className="text-xs text-muted">{t("linkHint")}</p>
        </div>
      )}
    </form>
  );
}
