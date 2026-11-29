/** Languages the family can choose. Only English is enabled for now. */
export const SUPPORTED_LOCALES = ["en"] as const;
export const UPCOMING_LOCALES = ["es", "fr", "it"] as const;
export const DEFAULT_LOCALE = "en";

export type Locale = (typeof SUPPORTED_LOCALES)[number];

export function isSupportedLocale(value: string): value is Locale {
  return (SUPPORTED_LOCALES as readonly string[]).includes(value);
}
