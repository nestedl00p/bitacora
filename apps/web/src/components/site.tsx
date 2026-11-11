import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { Brand } from "@/components/ui";
import { MAINTENANCE_ONLY } from "@/lib/modules";

/*
  Header and footer for the public pages (the landing page and the privacy policy), which are
  seen signed out and have no dashboard nav.
*/

export const ctaPrimary =
  "inline-flex min-h-12 items-center justify-center rounded-xl bg-accent px-6 text-base font-semibold text-accent-foreground hover:bg-accent-hover active:scale-[0.98]";
export const ctaSecondary =
  "inline-flex min-h-12 items-center justify-center rounded-xl border-2 border-border-strong/60 bg-surface px-6 text-base font-semibold text-foreground hover:border-foreground/60 hover:bg-surface-raised active:scale-[0.98]";

export async function SiteHeader() {
  const t = await getTranslations("landing");
  return (
    <header className="sticky top-0 z-10 border-b border-border bg-background/90 backdrop-blur supports-[backdrop-filter]:bg-background/75">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <Link href="/" className="rounded-xl" aria-label="Bitácora">
          <Brand size="md" />
        </Link>
        <nav className="flex items-center gap-1 sm:gap-2">
          <Link href="/login" className="inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-semibold text-foreground hover:bg-neutral-soft">
            {t("signIn")}
          </Link>
          <Link
            href="/login?mode=signup"
            className="hidden min-h-11 items-center rounded-xl bg-accent px-4 text-sm font-semibold text-accent-foreground hover:bg-accent-hover active:scale-[0.98] sm:inline-flex"
          >
            {t("signUp")}
          </Link>
        </nav>
      </div>
    </header>
  );
}

export async function SiteFooter() {
  const t = await getTranslations("landing");
  return (
    <footer className="border-t border-border bg-surface">
      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-10 sm:flex-row sm:items-end sm:justify-between sm:px-6">
        <div className="space-y-3">
          <Brand size="sm" />
          <p className="max-w-xs text-sm text-muted">{t(MAINTENANCE_ONLY ? "footerTaglineMaintenance" : "footerTagline")}</p>
        </div>
        <div className="space-y-2 sm:text-right">
          <nav className="-mx-2 flex flex-wrap gap-x-1 sm:justify-end">
            <Link href="/privacidad" className="inline-flex min-h-10 items-center rounded-lg px-2 text-sm font-semibold text-muted hover:text-foreground">
              {t("privacy")}
            </Link>
            <Link href="/login" className="inline-flex min-h-10 items-center rounded-lg px-2 text-sm font-semibold text-muted hover:text-foreground">
              {t("signIn")}
            </Link>
          </nav>
          <p className="text-sm text-muted">{t("rights", { year: new Date().getFullYear() })}</p>
        </div>
      </div>
    </footer>
  );
}
