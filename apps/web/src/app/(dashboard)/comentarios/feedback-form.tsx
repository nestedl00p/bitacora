"use client";

import { useTranslations } from "next-intl";
import { useActionState, useEffect, useRef } from "react";
import { Button, ErrorText, Field, Notice, TextArea } from "@/components/ui";
import { FEEDBACK_KINDS } from "@/lib/feedback";
import { sendFeedback } from "./actions";

/**
 * The feedback form. The app's version and the phone come from the link that opened the page
 * (or the browser) and are sent along without the tester typing them.
 */
export function FeedbackForm({ screen, appVersion, device }: { screen?: string; appVersion?: string; device?: string }) {
  const t = useTranslations("feedback");
  const ref = useRef<HTMLFormElement>(null);
  const [state, action, pending] = useActionState(sendFeedback, {});
  useEffect(() => {
    if (state.ok) ref.current?.reset();
  }, [state]);
  return (
    <form ref={ref} action={action} className="space-y-4">
      <fieldset>
        <legend className="mb-1.5 text-sm font-semibold">{t("kind")}</legend>
        <div className="grid grid-cols-3 gap-2">
          {FEEDBACK_KINDS.map((kind, i) => (
            <label
              key={kind}
              className="flex min-h-12 cursor-pointer items-center justify-center rounded-xl border-2 border-border-strong/60 bg-surface px-2 text-center text-sm font-semibold has-checked:border-accent has-checked:bg-accent-soft has-checked:text-accent has-focus-visible:ring-4 has-focus-visible:ring-accent/20"
            >
              <input type="radio" name="kind" value={kind} defaultChecked={i === 0} className="sr-only" required />
              {t(`kinds.${kind}`)}
            </label>
          ))}
        </div>
      </fieldset>
      <TextArea label={t("message")} name="message" rows={5} maxLength={4000} placeholder={t("messagePlaceholder")} required />
      <Field label={t("screen")} name="screen" maxLength={120} defaultValue={screen} placeholder={t("screenPlaceholder")} />
      {appVersion && <input type="hidden" name="app_version" value={appVersion} />}
      {device && <input type="hidden" name="device" value={device} />}
      <ErrorText>{state.error}</ErrorText>
      {state.ok && <Notice tone="good">{t("sent")}</Notice>}
      <Button type="submit" disabled={pending}>
        {pending ? t("sending") : t("send")}
      </Button>
    </form>
  );
}
