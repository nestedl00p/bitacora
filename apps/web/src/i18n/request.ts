import { getRequestConfig } from "next-intl/server";

// Spanish-first; English can be added later as messages/en.json plus a per-org/user locale.
export default getRequestConfig(async () => {
  const locale = "es";
  return {
    locale,
    timeZone: "America/El_Salvador",
    messages: (await import(`../../messages/${locale}.json`)).default,
  };
});
