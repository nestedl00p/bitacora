import { getTranslations } from "next-intl/server";
import { PageSkeleton } from "@/components/ui";

// Shown the moment a tab is tapped, while the server loads the page. Without it the old page
// stays on screen with no sign of life until the new one arrives, which on a phone is seconds.
export default async function Loading() {
  const t = await getTranslations("common");
  return <PageSkeleton label={t("loading")} />;
}
