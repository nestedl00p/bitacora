"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useActionState, useEffect, useRef } from "react";
import { Button, ErrorText } from "./ui";

type Action = (state: { error?: string; ok?: boolean }, form: FormData) => Promise<{ error?: string; ok?: boolean }>;

/** A form for a server action with its fields as children: shows the error, or "saved" and (optionally) clears itself. */
export function ActionForm({
  action,
  submitLabel,
  children,
  reset = false,
  variant = "primary",
}: {
  action: Action;
  submitLabel: string;
  children: ReactNode;
  /** Clear the fields after a successful save (for "add" forms). */
  reset?: boolean;
  variant?: "primary" | "secondary";
}) {
  const tc = useTranslations("common");
  const ref = useRef<HTMLFormElement>(null);
  const [state, formAction, pending] = useActionState(action, {});
  useEffect(() => {
    if (state.ok && reset) ref.current?.reset();
  }, [state, reset]);
  return (
    <form ref={ref} action={formAction} className="space-y-3">
      {children}
      <ErrorText>{state.error}</ErrorText>
      {state.ok && <p className="text-sm text-muted">{tc("saved")}</p>}
      <Button type="submit" small variant={variant} disabled={pending}>
        {pending ? tc("saving") : submitLabel}
      </Button>
    </form>
  );
}
