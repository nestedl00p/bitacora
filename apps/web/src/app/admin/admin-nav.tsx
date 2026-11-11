"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";

const ITEMS = [
  { href: "/admin", key: "clients" },
  { href: "/admin/ia", key: "ai" },
  { href: "/flota", key: "app" },
] as const;

export function AdminNav() {
  const t = useTranslations("backoffice.nav");
  const pathname = usePathname();
  const isActive = (href: string) => (href === "/admin" ? pathname === "/admin" || pathname.startsWith("/admin/clientes") : pathname.startsWith(href));
  return (
    <nav aria-label={t("label")}>
      <ul className="flex flex-wrap gap-1">
        {ITEMS.map((item) => {
          const active = isActive(item.href);
          return (
            <li key={item.href} className={item.key === "app" ? "ml-auto" : ""}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-11 items-center rounded-xl px-3.5 text-sm font-semibold ${
                  active ? "bg-foreground text-background" : "text-muted hover:bg-neutral-soft hover:text-foreground"
                }`}
              >
                {t(item.key)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
