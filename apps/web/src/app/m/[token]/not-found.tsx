import { getTranslations } from "next-intl/server";

export default async function UnknownLabel() {
  const t = await getTranslations("qr");
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-3 px-4 py-10">
      <p className="text-2xl font-bold text-accent">Bitácora</p>
      <p>{t("notFound")}</p>
    </main>
  );
}
