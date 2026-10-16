import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

export function Card({ className = "", ...props }: ComponentProps<"div">) {
  return <div className={`rounded-xl border border-border bg-surface p-4 ${className}`} {...props} />;
}

export function PageTitle({ children, action, back }: { children: ReactNode; action?: ReactNode; back?: { href: string; label: string } }) {
  return (
    <div className="mb-4">
      {back && (
        <Link href={back.href} className="mb-1 inline-block text-sm text-muted hover:text-foreground">
          ← {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h1 className="min-w-0 text-xl font-semibold">{children}</h1>
        {action && <div className="flex shrink-0 flex-wrap justify-end gap-2">{action}</div>}
      </div>
    </div>
  );
}

const control =
  "w-full rounded-lg border border-border bg-surface px-3 py-2.5 outline-none focus:border-accent focus:ring-2 focus:ring-accent/30 disabled:opacity-60";

function Label({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-sm text-muted">{label}</span>
      {children}
      {hint && <span className="block text-xs text-muted">{hint}</span>}
    </label>
  );
}

export function Field({ label, hint, ...props }: { label: string; hint?: ReactNode } & ComponentProps<"input">) {
  return (
    <Label label={label} hint={hint}>
      <input className={control} {...props} />
    </Label>
  );
}

export function TextArea({ label, hint, ...props }: { label: string; hint?: ReactNode } & ComponentProps<"textarea">) {
  return (
    <Label label={label} hint={hint}>
      <textarea className={control} rows={2} {...props} />
    </Label>
  );
}

export function Select({ label, hint, children, ...props }: { label: string; hint?: ReactNode } & ComponentProps<"select">) {
  return (
    <Label label={label} hint={hint}>
      <select className={control} {...props}>
        {children}
      </select>
    </Label>
  );
}

export function Checkbox({ label, ...props }: { label: ReactNode } & Omit<ComponentProps<"input">, "type">) {
  return (
    <label className="flex items-center gap-2 py-1">
      <input type="checkbox" className="size-4 accent-[var(--accent)]" {...props} />
      <span>{label}</span>
    </label>
  );
}

const VARIANTS = {
  primary: "bg-accent text-accent-foreground",
  secondary: "border border-border bg-surface text-foreground hover:bg-background",
  danger: "border border-red-500/40 bg-surface text-red-700 hover:bg-red-500/10 dark:text-red-400",
} as const;
type Variant = keyof typeof VARIANTS;

const buttonClass = (variant: Variant, small: boolean, className: string) =>
  `inline-flex items-center justify-center rounded-lg font-medium disabled:opacity-60 ${
    small ? "px-3 py-1.5 text-sm" : "w-full px-4 py-2.5"
  } ${VARIANTS[variant]} ${className}`;

export function Button({
  className = "",
  variant = "primary",
  small = false,
  ...props
}: ComponentProps<"button"> & { variant?: Variant; small?: boolean }) {
  return <button className={buttonClass(variant, small, className)} {...props} />;
}

export function LinkButton({
  className = "",
  variant = "secondary",
  ...props
}: ComponentProps<typeof Link> & { variant?: Variant }) {
  return <Link className={buttonClass(variant, true, className)} {...props} />;
}

const TONES = {
  neutral: "bg-stone-500/10 text-muted",
  good: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  warn: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  bad: "bg-red-500/15 text-red-700 dark:text-red-400",
} as const;
export type Tone = keyof typeof TONES;

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`inline-flex shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${TONES[tone]}`}>{children}</span>;
}

export function ErrorText({ children }: { children?: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-400">
      {children}
    </p>
  );
}

export function Notice({ tone = "warn", children }: { tone?: "warn" | "info"; children: ReactNode }) {
  const cls = tone === "warn" ? "bg-amber-500/10 text-amber-800 dark:text-amber-300" : "bg-stone-500/10 text-muted";
  return <div className={`rounded-lg px-3 py-2 text-sm ${cls}`}>{children}</div>;
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-2 flex items-center justify-between gap-2">
      <h2 className="font-medium">{children}</h2>
      {action}
    </div>
  );
}

/** A tappable list row that links somewhere. */
export function RowLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="block rounded-xl border border-border bg-surface p-4 hover:border-accent/60">
      {children}
    </Link>
  );
}
