"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";

const ITEMS = [
  { href: "/flota", key: "fleet", icon: "M3 17h2l2-6h10l2 6h2M7 17a2 2 0 1 0 4 0M13 17a2 2 0 1 0 4 0M9 11V7h5l2 4" },
  { href: "/mantenimiento", key: "maintenance", icon: "M14 6l4 4-8 8H6v-4l8-8zm1-3 3 3M4 20h4" },
  { href: "/atencion", key: "attention", icon: "M12 9v4m0 4h.01M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" },
  { href: "/contratos", key: "contracts", icon: "M8 3h8l4 4v14H4V3h4m0 6h8M8 13h8M8 17h5" },
  { href: "/cobros", key: "billing", icon: "M3 7h18v10H3zM3 11h18M7 15h3" },
  { href: "/ajustes", key: "settings", icon: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM4 12h2m12 0h2M12 4v2m0 12v2M6.3 6.3l1.4 1.4m8.6 8.6 1.4 1.4m0-11.4-1.4 1.4m-8.6 8.6-1.4 1.4" },
] as const;

/** Hidden in maintenance-only mode (see lib/modules). */
const BILLING_KEYS: readonly string[] = ["contracts", "billing"];

/** Bottom tab bar on phones, a row of tabs under the header on wider screens. */
export function Nav({
  badges = {},
  maintenanceOnly = false,
}: {
  badges?: Partial<Record<(typeof ITEMS)[number]["key"], number>>;
  maintenanceOnly?: boolean;
}) {
  const t = useTranslations("nav");
  const pathname = usePathname();
  const items = maintenanceOnly ? ITEMS.filter((item) => !BILLING_KEYS.includes(item.key)) : ITEMS;
  return (
    <nav className="fixed inset-x-0 bottom-0 z-10 border-t-2 border-border bg-surface pb-[env(safe-area-inset-bottom)] md:static md:border-t-0 md:bg-transparent md:pb-0">
      <ul className="mx-auto flex max-w-3xl justify-around md:justify-start md:gap-1">
        {items.map((item) => {
          const active = pathname.startsWith(item.href) || (item.href === "/contratos" && pathname.startsWith("/clientes"));
          const count = badges[item.key];
          return (
            <li key={item.href} className="min-w-0 flex-1 md:flex-none">
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`relative flex min-h-16 flex-col items-center justify-center gap-1 px-1 py-2 text-[11px] font-semibold leading-none md:min-h-11 md:flex-row md:gap-2 md:rounded-xl md:px-3.5 md:text-sm ${
                  active ? "text-accent md:bg-accent md:text-accent-foreground" : "text-muted hover:text-foreground md:hover:bg-neutral-soft"
                }`}
              >
                <span className={`relative flex h-8 w-14 items-center justify-center rounded-full md:h-auto md:w-auto md:rounded-none ${active ? "bg-accent-soft md:bg-transparent" : ""}`}>
                  <svg
                    viewBox="0 0 24 24"
                    className="size-6 md:size-4"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={active ? 2.4 : 2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden
                  >
                    <path d={item.icon} />
                  </svg>
                  {!!count && (
                    <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-bad-strong px-1 text-[10px] font-bold text-white md:static md:ml-1.5">
                      {count > 99 ? "99+" : count}
                    </span>
                  )}
                </span>
                <span className="truncate">{t(item.key)}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
