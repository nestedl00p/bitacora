import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ctaPrimary, ctaSecondary, SiteFooter, SiteHeader } from "@/components/site";
import { MAINTENANCE_ONLY } from "@/lib/modules";
import { getUser } from "@/lib/session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("landing");
  return { description: t(MAINTENANCE_ONLY ? "metaDescriptionMaintenance" : "metaDescription") };
}

/** In maintenance-only mode the billing features aren't shipped, so they aren't offered here. */
const FEATURES = [
  { key: "qr", icon: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2zM14 18h1M18 14h2" },
  { key: "readings", icon: "M4 8h3l2-3h6l2 3h3v11H4zM12 16.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" },
  { key: "maintenance", icon: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3 2" },
  { key: "attention", icon: "M12 9v4m0 4h.01M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" },
  { key: "billing", icon: "M8 3h8l4 4v14H4V3h4m0 6h8M8 13h8M8 17h5", billing: true },
  { key: "whatsapp", icon: "M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12ZM9 12l2 2 4-4", billing: true },
  { key: "costs", icon: "M4 4v16h16M8 16v-4M12 16V8M16 16v-6" },
  { key: "payments", icon: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3" },
  { key: "assistants", icon: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z", billing: true },
] as const;

const STEPS = ["fleet", "labels", "report"] as const;
const FIELD = ["offline", "contrast", "history", "isolation"] as const;

function Icon({ d, className = "size-6" }: { d: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

export default async function Home() {
  // Signed-in users go straight to work; the landing page is for visitors.
  if (await getUser()) redirect(MAINTENANCE_ONLY ? "/mantenimiento" : "/flota");

  const t = await getTranslations("landing");
  const features = FEATURES.filter((f) => !(MAINTENANCE_ONLY && "billing" in f));

  return (
    <div className="flex min-h-dvh flex-col">
      <SiteHeader />
      <main className="flex-1">
        {/* Hero */}
        <section className="mx-auto grid max-w-6xl items-center gap-12 px-4 pb-20 pt-10 sm:px-6 md:pt-16 lg:grid-cols-[1.15fr_1fr] lg:gap-16 lg:pb-28 lg:pt-20">
          <div>
            <p className="inline-flex items-center gap-2 rounded-full bg-accent-soft px-3 py-1.5 text-sm font-semibold text-accent">
              <span aria-hidden className="size-1.5 rounded-full bg-accent" />
              {t("eyebrow")}
            </p>
            <h1 className="mt-5 text-4xl font-black leading-[1.05] tracking-tight sm:text-5xl lg:text-6xl">{t(MAINTENANCE_ONLY ? "titleMaintenance" : "title")}</h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-muted">{t(MAINTENANCE_ONLY ? "subtitleMaintenance" : "subtitle")}</p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Link href="/login?mode=signup" className={ctaPrimary}>
                {t("cta")}
              </Link>
              <Link href="/login" className={ctaSecondary}>
                {t("ctaSecondary")}
              </Link>
            </div>
            <p className="mt-5 text-sm text-muted">{t("heroNote")}</p>
          </div>
          <HeroMock t={t} />
        </section>

        {/* Features */}
        <section className="border-y border-border bg-surface">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:py-24">
            <div className="max-w-2xl">
              <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">{t("featuresTitle")}</h2>
              <p className="mt-3 text-lg text-muted">{t("featuresIntro")}</p>
            </div>
            <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {features.map((f) => (
                <li key={f.key} className="rounded-2xl border border-border bg-surface-raised p-5">
                  <span className="flex size-11 items-center justify-center rounded-xl bg-accent-soft text-accent">
                    <Icon d={f.icon} />
                  </span>
                  <h3 className="mt-4 text-lg font-bold">{t(`features.${f.key}.title`)}</h3>
                  <p className="mt-1.5 leading-relaxed text-muted">{t(`features.${f.key}.body`)}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* How it starts */}
        <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:py-24">
          <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">{t("stepsTitle")}</h2>
          <ol className="mt-10 grid gap-8 md:grid-cols-3 md:gap-6">
            {STEPS.map((step, i) => (
              <li key={step} className="relative md:pr-6">
                <span className="flex size-10 items-center justify-center rounded-full bg-foreground text-lg font-black text-background">{i + 1}</span>
                <h3 className="mt-4 text-lg font-bold">{t(`steps.${step}.title`)}</h3>
                <p className="mt-1.5 leading-relaxed text-muted">
                  {t(step === "report" && MAINTENANCE_ONLY ? "steps.report.bodyMaintenance" : `steps.${step}.body`)}
                </p>
              </li>
            ))}
          </ol>
        </section>

        {/* Built for the yard */}
        <section className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="grid gap-8 rounded-3xl border border-border bg-surface p-6 shadow-card sm:p-10 lg:grid-cols-2 lg:gap-12">
            <div>
              <h2 className="text-3xl font-bold tracking-tight">{t("fieldTitle")}</h2>
              <p className="mt-3 text-lg text-muted">{t("fieldIntro")}</p>
            </div>
            <ul className="space-y-4">
              {FIELD.map((item) => (
                <li key={item} className="flex gap-3">
                  <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-good-soft text-good">
                    <Icon d="M20 6 9 17l-5-5" className="size-4" />
                  </span>
                  <span className="font-medium leading-relaxed">{t(`field.${item}`)}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Final call to action */}
        <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:py-24">
          <div className="flex flex-col items-start gap-6 rounded-3xl bg-accent p-8 text-accent-foreground sm:p-12 md:flex-row md:items-center md:justify-between">
            <div>
              <h2 className="text-3xl font-black tracking-tight sm:text-4xl">{t("finalTitle")}</h2>
              <p className="mt-2 text-lg opacity-90">{t("finalBody")}</p>
            </div>
            <Link
              href="/login?mode=signup"
              className="inline-flex min-h-12 shrink-0 items-center justify-center rounded-xl bg-surface px-6 text-base font-semibold text-foreground hover:bg-surface-raised active:scale-[0.98]"
            >
              {t("cta")}
            </Link>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}

/** A drawing of the QR reporter on a phone and the Atención list, built from the app's own tokens. */
function HeroMock({ t }: { t: Awaited<ReturnType<typeof getTranslations<"landing">>> }) {
  const items = [
    { title: t("mock.item1"), detail: t("mock.item1Detail"), dot: "bg-warn" },
    { title: t("mock.item2"), detail: t("mock.item2Detail"), dot: "bg-bad-strong" },
    { title: t("mock.item3"), detail: t("mock.item3Detail"), dot: "bg-info" },
  ];
  return (
    <div role="img" aria-label={t("mock.label")} className="relative mx-auto w-full max-w-md select-none lg:max-w-none">
      <div aria-hidden className="absolute inset-x-6 bottom-4 top-12 -z-10 rounded-[3rem] bg-accent-soft blur-2xl" />

      {/* Phone */}
      <div className="mx-auto w-72 rounded-[2.5rem] border border-border-strong bg-surface p-2 shadow-2xl sm:mr-auto sm:ml-4 lg:ml-0">
        <div className="rounded-[2rem] bg-background px-4 pb-5 pt-3">
          <div className="mx-auto mb-4 h-1.5 w-16 rounded-full bg-border-strong/60" />
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">{t("mock.org")}</p>
          <p className="mt-1 text-2xl font-black tracking-tight">{t("mock.machine")}</p>
          <p className="text-xs text-muted">{t("mock.category")}</p>
          <div className="mt-3 flex items-center gap-2.5 rounded-xl border-2 border-good bg-good-soft px-3 py-2">
            <span className="size-2.5 shrink-0 rounded-full bg-good-strong" />
            <span>
              <span className="block text-sm font-bold text-good">{t("mock.status")}</span>
              <span className="block text-xs">{t("mock.meter")}</span>
            </span>
          </div>
          <div className="mt-3 space-y-2.5 text-center text-sm font-bold">
            <div className="rounded-xl bg-accent py-4 text-accent-foreground shadow-card">{t("mock.reading")}</div>
            <div className="rounded-xl bg-bad-strong py-4 text-white shadow-card">{t("mock.down")}</div>
            <div className="rounded-xl border-2 border-good/60 bg-surface py-4 text-good">{t("mock.up")}</div>
          </div>
        </div>
      </div>

      {/* Atención: tucked under the phone's bottom edge, clear of its buttons */}
      <div className="relative mx-auto mt-5 w-full max-w-xs rounded-2xl border border-border bg-surface p-4 shadow-xl sm:mr-0 sm:-mt-7 sm:w-72">
        <p className="flex items-center gap-2 text-sm font-bold">
          <Icon d="M12 9v4m0 4h.01M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" className="size-4 text-accent" />
          {t("mock.attention")}
          <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-bad-strong px-1.5 text-[11px] font-bold text-white">{items.length}</span>
        </p>
        <ul className="mt-3 divide-y divide-border">
          {items.map((item) => (
            <li key={item.title} className="flex items-start gap-2.5 py-2.5 first:pt-0 last:pb-0">
              <span className={`mt-1.5 size-2 shrink-0 rounded-full ${item.dot}`} />
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{item.title}</span>
                <span className="block truncate text-xs text-muted">{item.detail}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
