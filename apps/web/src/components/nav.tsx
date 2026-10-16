"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";

const ITEMS = [
  { href: "/flota", key: "fleet", icon: "M3 17h2l2-6h10l2 6h2M7 17a2 2 0 1 0 4 0M13 17a2 2 0 1 0 4 0M9 11V7h5l2 4" },
  { href: "/atencion", key: "attention", icon: "M12 9v4m0 4h.01M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" },
  { href: "/contratos", key: "contracts", icon: "M8 3h8l4 4v14H4V3h4m0 6h8M8 13h8M8 17h5" },
  { href: "/cobros", key: "billing", icon: "M3 7h18v10H3zM3 11h18M7 15h3" },
  { href: "/ajustes", key: "settings", icon: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM4 12h2m12 0h2M12 4v2m0 12v2M6.3 6.3l1.4 1.4m8.6 8.6 1.4 1.4m0-11.4-1.4 1.4m-8.6 8.6-1.4 1.4" },
] as const;

/** Bottom tab bar on phones, top tabs on wider screens. */
export function Nav() {
  const t = useTranslations("nav");
  const pathname = usePathname();
  return (
    <nav className="fixed inset-x-0 bottom-0 z-10 border-t border-border bg-surface md:static md:border-t-0 md:bg-transparent">
      <ul className="mx-auto flex max-w-3xl justify-around md:justify-start md:gap-1">
        {ITEMS.map((item) => {
          const active = pathname.startsWith(item.href) || (item.href === "/contratos" && pathname.startsWith("/clientes"));
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`flex flex-col items-center gap-0.5 px-3 py-2 text-xs md:flex-row md:gap-2 md:rounded-lg md:text-sm ${
                  active ? "text-accent md:bg-accent/10" : "text-muted"
                }`}
              >
                <svg viewBox="0 0 24 24" className="size-5 md:size-4" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d={item.icon} />
                </svg>
                {t(item.key)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
