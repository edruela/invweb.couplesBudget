import { getTranslations } from "next-intl/server";

/** The four budget steps at the top of each step page. */
export async function StepNav({ current }: { current: 1 | 2 | 3 | 4 }) {
  const t = await getTranslations("stepNav");
  return (
    <nav aria-label={t("label")}>
      <ol className="flex flex-wrap gap-2 text-sm">
        {([1, 2, 3, 4] as const).map((step) => (
          <li
            key={step}
            aria-current={step === current ? "step" : undefined}
            className={`rounded-full px-3 py-1.5 font-semibold ${
              step === current ? "bg-partner-a text-white" : "bg-[#EAEDF2] text-muted"
            }`}
          >
            {t(String(step) as "1")}
          </li>
        ))}
      </ol>
    </nav>
  );
}
