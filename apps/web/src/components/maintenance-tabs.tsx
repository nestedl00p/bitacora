import { getTranslations } from "next-intl/server";
import Link from "next/link";

/** Sub-sections of Mantenimiento: machines, parts, payments and (owners) costs. */
export async function MaintenanceTabs({ current, owner }: { current: "machines" | "parts" | "payments" | "costs"; owner: boolean }) {
  const t = await getTranslations("maintenance.tabs");
  const tabs = [
    { key: "machines", href: "/mantenimiento" },
    { key: "parts", href: "/mantenimiento/repuestos" },
    { key: "payments", href: "/mantenimiento/pagos" },
    ...(owner ? [{ key: "costs", href: "/mantenimiento/costos" }] : []),
  ] as const;
  return (
    <nav className="-mt-2 mb-5 flex gap-1 rounded-xl bg-neutral-soft p-1">
      {tabs.map((tab) => (
        <Link
          key={tab.key}
          href={tab.href}
          aria-current={current === tab.key ? "page" : undefined}
          className={`flex min-h-10 flex-1 items-center justify-center rounded-lg px-3 text-sm font-semibold ${
            current === tab.key ? "bg-surface text-foreground shadow-sm" : "text-muted hover:text-foreground"
          }`}
        >
          {t(tab.key)}
        </Link>
      ))}
    </nav>
  );
}
