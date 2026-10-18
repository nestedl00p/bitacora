import { getTranslations } from "next-intl/server";
import { Brand, Notice } from "@/components/ui";

export default async function UnknownLabel() {
  const t = await getTranslations("qr");
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-5 px-4 py-10">
      <Brand size="md" />
      <Notice tone="bad">{t("notFound")}</Notice>
    </main>
  );
}
