import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

/*
  The component kit. Sized for thumbs and sunlight: 48px controls, 44px small buttons, bold
  labels, and status colours from the tokens in globals.css (never raw palette classes).
*/

export function Card({ className = "", ...props }: ComponentProps<"div">) {
  return <div className={`rounded-2xl border border-border bg-surface p-4 shadow-card ${className}`} {...props} />;
}

export function PageTitle({ children, action, back }: { children: ReactNode; action?: ReactNode; back?: { href: string; label: string } }) {
  return (
    <div className="mb-5">
      {back && (
        <Link href={back.href} className="-ml-1 mb-1 inline-flex min-h-9 items-center gap-1 rounded-lg px-1 text-sm font-medium text-muted hover:text-foreground">
          <Chevron className="size-4 rotate-180" />
          {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h1 className="min-w-0 text-2xl font-bold tracking-tight">{children}</h1>
        {action && <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">{action}</div>}
      </div>
    </div>
  );
}

const control =
  "w-full min-h-12 rounded-xl border border-border-strong/70 bg-surface px-3.5 py-2.5 text-base outline-none placeholder:text-muted/70 focus:border-accent focus:ring-4 focus:ring-accent/20 aria-invalid:border-bad aria-invalid:ring-4 aria-invalid:ring-bad/15 disabled:opacity-60";

function Label({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="block text-sm font-semibold">{label}</span>
      {children}
      {hint && <span className="block text-xs leading-snug text-muted">{hint}</span>}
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
      <textarea className={`${control} min-h-20`} rows={2} {...props} />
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
    <label className="flex min-h-11 cursor-pointer items-center gap-3 py-1">
      <input type="checkbox" className="size-5 shrink-0 rounded accent-[var(--accent)]" {...props} />
      <span className="font-medium">{label}</span>
    </label>
  );
}

const VARIANTS = {
  primary: "bg-accent text-accent-foreground hover:bg-accent-hover",
  secondary: "border-2 border-border-strong/60 bg-surface text-foreground hover:border-foreground/60 hover:bg-surface-raised",
  danger: "border-2 border-bad/50 bg-surface text-bad hover:bg-bad-soft",
} as const;
type Variant = keyof typeof VARIANTS;

const buttonClass = (variant: Variant, small: boolean, className: string) =>
  `inline-flex items-center justify-center gap-2 rounded-xl font-semibold active:scale-[0.98] disabled:pointer-events-none disabled:opacity-60 ${
    small ? "min-h-11 px-4 text-sm" : "min-h-12 w-full px-5 text-base"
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
  neutral: "bg-neutral-soft text-muted",
  good: "bg-good-soft text-good",
  warn: "bg-warn-soft text-warn",
  bad: "bg-bad-soft text-bad",
  info: "bg-info-soft text-info",
} as const;
export type Tone = keyof typeof TONES;

/** A status pill. The dot gives the colour a second channel for colour-blind readers and bad light. */
export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${TONES[tone]}`}>
      <span aria-hidden className="size-1.5 rounded-full bg-current" />
      {children}
    </span>
  );
}

export function ErrorText({ children }: { children?: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="rounded-xl border-l-4 border-bad bg-bad-soft px-3.5 py-2.5 text-sm font-medium text-bad">
      {children}
    </p>
  );
}

const NOTICES = {
  warn: "border-warn bg-warn-soft text-warn",
  info: "border-info bg-info-soft text-info",
  good: "border-good bg-good-soft text-good",
  bad: "border-bad bg-bad-soft text-bad",
} as const;

export function Notice({ tone = "warn", children }: { tone?: keyof typeof NOTICES; children: ReactNode }) {
  return <div className={`rounded-xl border-l-4 px-3.5 py-2.5 text-sm font-medium ${NOTICES[tone]}`}>{children}</div>;
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-2.5 flex items-center justify-between gap-2">
      <h2 className="text-xs font-bold uppercase tracking-wider text-muted">{children}</h2>
      {action}
    </div>
  );
}

export function Chevron({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`shrink-0 ${className}`} fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}

/** A tappable list row that links somewhere. */
export function RowLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-4 shadow-card hover:border-border-strong active:scale-[0.995] active:bg-surface-raised"
    >
      <div className="min-w-0 flex-1">{children}</div>
      <Chevron className="size-5 text-muted/60" />
    </Link>
  );
}

/** A collapsed section (details/summary) with a big tap target and a chevron that turns when open. */
export function Disclosure({
  summary,
  children,
  className = "",
  open = false,
  id,
}: {
  summary: ReactNode;
  children: ReactNode;
  className?: string;
  open?: boolean;
  id?: string;
}) {
  return (
    <details id={id} open={open} className={`group rounded-2xl border border-border bg-surface shadow-card ${className}`}>
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-2xl px-4 py-3 font-semibold hover:bg-surface-raised [&::-webkit-details-marker]:hidden">
        {summary}
        <Chevron className="size-5 text-muted transition-transform group-open:rotate-90" />
      </summary>
      <div className="border-t border-border px-4 pb-4 pt-3">{children}</div>
    </details>
  );
}

/** Placeholder for a page whose data is still on its way: a title bar and a few rows. */
export function PageSkeleton({ label, rows = 4 }: { label: string; rows?: number }) {
  return (
    <div role="status" aria-label={label} className="animate-pulse">
      <div className="mb-5 h-8 w-1/2 rounded-lg bg-neutral-soft" />
      <ul className="space-y-2">
        {Array.from({ length: rows }, (_, i) => (
          <li key={i} className="h-24 rounded-2xl border border-border bg-surface shadow-card" />
        ))}
      </ul>
    </div>
  );
}

/** The brand mark: a tile with the first letter, next to the name. */
export function Brand({ size = "md", tagline }: { size?: "sm" | "md" | "lg"; tagline?: string }) {
  const tile = size === "lg" ? "size-14 rounded-2xl text-3xl" : size === "md" ? "size-10 rounded-xl text-xl" : "size-8 rounded-lg text-base";
  const name = size === "lg" ? "text-3xl" : size === "md" ? "text-lg" : "text-base";
  return (
    <div className="flex items-center gap-3">
      <span aria-hidden className={`flex shrink-0 items-center justify-center bg-accent font-black text-accent-foreground ${tile}`}>
        B
      </span>
      <span className="min-w-0">
        <span className={`block font-bold leading-tight tracking-tight ${name}`}>Bitácora</span>
        {tagline && <span className="block text-sm text-muted">{tagline}</span>}
      </span>
    </div>
  );
}
