import { getTranslations } from "next-intl/server";
import { PageSkeleton } from "@/components/ui";

// The dashboard's loading screen doesn't reappear when moving between Mantenimiento's own
// sub-tabs (the segment above them stays mounted), so they get their own.
export default async function Loading() {
  const t = await getTranslations("common");
  return <PageSkeleton label={t("loading")} />;
}
