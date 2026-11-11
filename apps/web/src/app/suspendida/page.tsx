import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { Brand, Button, Card } from "@/components/ui";
import { requireUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { signOut } from "../login/actions";

export const metadata: Metadata = { title: "Acceso en pausa" };

/** Where the dashboard sends someone whose company was suspended from the backoffice. */
export default async function SuspendedPage() {
  const user = await requireUser();
  const supabase = await createClient();
  const { data } = await supabase.from("org_members").select("orgs(name, suspended_at)").eq("user_id", user.id);
  // Restored in the meantime (or never suspended): back to work.
  if (!data?.length || data.some((m) => !m.orgs?.suspended_at)) redirect("/flota");
  const t = await getTranslations("suspended");
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-5 px-4 py-10">
      <Brand size="sm" />
      <Card className="space-y-3">
        <h1 className="text-xl font-bold tracking-tight">{t("title")}</h1>
        <p className="text-sm text-muted">{t("body", { org: data[0]!.orgs!.name })}</p>
        <form action={signOut}>
          <Button type="submit" variant="secondary">
            {t("signOut")}
          </Button>
        </form>
      </Card>
    </main>
  );
}
