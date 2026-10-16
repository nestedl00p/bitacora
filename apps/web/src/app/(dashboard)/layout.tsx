import { getTranslations } from "next-intl/server";
import { Nav } from "@/components/nav";
import { requireMembership } from "@/lib/session";
import { signOut } from "../login/actions";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const m = await requireMembership();
  const t = await getTranslations("auth");
  return (
    <div className="min-h-dvh pb-20 md:pb-8">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="truncate font-semibold">{m.orgName}</p>
            <p className="text-xs text-muted">Bitácora · {m.plan.name}</p>
          </div>
          <form action={signOut}>
            <button className="text-sm text-muted hover:text-foreground">{t("signOut")}</button>
          </form>
        </div>
        <div className="mx-auto hidden max-w-3xl px-2 pb-2 md:block">
          <Nav />
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-5">{children}</main>
      <div className="md:hidden">
        <Nav />
      </div>
    </div>
  );
}
