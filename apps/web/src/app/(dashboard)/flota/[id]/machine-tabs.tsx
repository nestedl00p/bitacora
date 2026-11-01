import Link from "next/link";
import { useTranslations } from "next-intl";
import { machineHref, SECTIONS, type Section } from "./data";

const KEYS = {
  resumen: "summary",
  mantenimiento: "maintenance",
  paros: "downtime",
  combustible: "fuel",
  lecturas: "readings",
  maquina: "machine",
} as const satisfies Record<Section, string>;

/**
 * The machine page's tabs. Six don't fit a phone, so the bar scrolls sideways. A dot marks a tab
 * with something to act on: a stop still open, readings waiting for review.
 */
export function MachineTabs({ id, current, marks }: { id: string; current: Section; marks: Partial<Record<Section, "bad" | "warn">> }) {
  const t = useTranslations("fleet.sections");
  return (
    <nav className="-mx-4 mb-5 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <div className="flex w-max min-w-full gap-1 rounded-xl bg-neutral-soft p-1">
        {SECTIONS.map((section) => (
          <Link
            key={section}
            href={machineHref(id, section)}
            scroll={false}
            aria-current={current === section ? "page" : undefined}
            className={`flex min-h-10 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-sm font-semibold ${
              current === section ? "bg-surface text-foreground shadow-sm" : "text-muted hover:text-foreground"
            }`}
          >
            {t(KEYS[section])}
            {marks[section] && <span aria-hidden className={`size-2 rounded-full ${marks[section] === "bad" ? "bg-bad" : "bg-warn"}`} />}
          </Link>
        ))}
      </div>
    </nav>
  );
}
