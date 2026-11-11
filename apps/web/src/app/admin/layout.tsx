import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Brand } from "@/components/ui";
import { requireAdmin } from "@/lib/admin";
import { signOut } from "../login/actions";
import { AdminNav } from "./admin-nav";

export const metadata: Metadata = { title: { default: "Backoffice", template: "%s · Backoffice" }, robots: { index: false } };

/** The backoffice shell. Each page and action checks requireAdmin() again: a layout isn't a gate. */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const admin = await requireAdmin();
  const t = await getTranslations("backoffice");
  const ta = await getTranslations("auth");
  return (
    <div className="min-h-dvh pb-10">
      <header className="border-b-2 border-border bg-surface">
        <div className="h-1 bg-foreground" aria-hidden />
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <Brand size="sm" />
            <span className="rounded-md bg-foreground px-2 py-0.5 text-xs font-bold uppercase tracking-wider text-background">{t("badge")}</span>
          </div>
          <div className="flex min-w-0 items-center gap-1">
            <span className="hidden truncate text-sm text-muted sm:block">{admin.email}</span>
            <form action={signOut}>
              <button className="min-h-10 rounded-lg px-3 text-sm font-semibold text-muted hover:bg-neutral-soft hover:text-foreground">{ta("signOut")}</button>
            </form>
          </div>
        </div>
        <div className="mx-auto max-w-5xl px-3 pb-3">
          <AdminNav />
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">{children}</main>
    </div>
  );
}
