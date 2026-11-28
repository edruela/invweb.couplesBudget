import { getRequestConfig } from "next-intl/server";
import { getFamilyLanguage } from "@/server/families";
import { getSessionUser } from "@/server/session";
import { DEFAULT_LOCALE, isSupportedLocale } from "./config";

// The language is a family setting, so both partners always see the same one.
export default getRequestConfig(async () => {
  const user = await getSessionUser().catch(() => null);
  const language = user ? await getFamilyLanguage(user.id) : null;
  const locale = language && isSupportedLocale(language) ? language : DEFAULT_LOCALE;
  return {
    locale,
    messages: (await import(`../../messages/${locale}.json`)).default,
  };
});
