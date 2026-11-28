import { getTranslations } from "next-intl/server";

export async function Logo() {
  const t = await getTranslations("common");
  return (
    <span className="flex items-center gap-2.5 text-[17px] font-bold text-ink">
      <svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true">
        <circle cx="11" cy="14" r="8" stroke="#1D4ED8" strokeWidth="2.2" />
        <circle cx="17" cy="14" r="8" stroke="#15803D" strokeWidth="2.2" />
      </svg>
      {t("appName")}
    </span>
  );
}
