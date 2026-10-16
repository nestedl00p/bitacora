"use client";

import { type ReactNode, useActionState } from "react";
import { Button, ErrorText } from "./ui";

interface State {
  error?: string;
  ok?: boolean;
}

/**
 * A one-button form for a server action, with an optional confirmation prompt and the
 * action's error shown underneath. Extra inputs (dates, hidden ids) go in `children`.
 */
export function ActionButton({
  action,
  label,
  pendingLabel,
  confirm,
  variant = "secondary",
  small = true,
  children,
  className = "",
}: {
  action: (state: State, form: FormData) => Promise<State>;
  label: ReactNode;
  pendingLabel?: ReactNode;
  confirm?: string;
  variant?: "primary" | "secondary" | "danger";
  small?: boolean;
  children?: ReactNode;
  className?: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form
      action={formAction}
      className={`space-y-2 ${className}`}
      onSubmit={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault();
      }}
    >
      {children}
      <Button type="submit" variant={variant} small={small} disabled={pending}>
        {pending && pendingLabel ? pendingLabel : label}
      </Button>
      <ErrorText>{state.error}</ErrorText>
    </form>
  );
}
