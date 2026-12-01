import type { StaticImageData } from "next/image";
import { StaticImage } from "@/components/StaticImage";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import importPreview from "@/assets/landing/02-import-preview.png";
import commitment from "@/assets/landing/04-commitment.png";
import board from "@/assets/landing/05-board.png";
import review from "@/assets/landing/07-review.png";
import finalBudget from "@/assets/landing/08-final.png";
import walkthrough from "@/assets/landing/walkthrough.gif";
import { Logo } from "@/components/Logo";
import { buttonClass, Card } from "@/components/ui";
import { LICENSE_URL, SOURCE_URL, SPONSOR_URL } from "@/config/project";
import { WalkthroughPlayer } from "./WalkthroughPlayer";

const STEPS: { key: "import" | "commit" | "board" | "review"; image: StaticImageData }[] = [
  { key: "import", image: importPreview },
  { key: "commit", image: commitment },
  { key: "board", image: board },
  { key: "review", image: review },
];

const REASONS = ["private", "encrypted", "free"] as const;
const QUESTIONS = ["cost", "need", "data", "alone"] as const;

const external = { target: "_blank", rel: "noopener noreferrer" } as const;

/** The public home page for signed-out visitors (docs/superpowers/specs/2026-11-30-landing-page-design.md). */
export async function LandingPage() {
  const t = await getTranslations("landing");

  return (
    <>
      <header className="border-b border-line bg-white">
        <nav
          aria-label={t("nav.label")}
          className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-2 sm:px-6"
        >
          <Logo />
          <Link href="/signin" className={buttonClass.link}>
            {t("nav.signIn")}
          </Link>
        </nav>
      </header>

      <main>
        <section className="mx-auto flex max-w-6xl flex-col gap-10 px-4 pt-12 pb-16 sm:px-6 lg:pt-20">
          <div className="mx-auto flex max-w-2xl flex-col items-center gap-5 text-center">
            <h1 className="text-3xl font-bold tracking-tight text-balance sm:text-5xl">
              {t("hero.title")}
            </h1>
            <p className="text-lg text-pretty text-muted">{t("hero.lead")}</p>
            <div className="flex flex-wrap justify-center gap-3">
              <Link href="/signin" className={buttonClass.primary}>
                {t("hero.start")}
              </Link>
              <a href="#how-it-works" className={buttonClass.secondary}>
                {t("hero.how")}
              </a>
            </div>
            <p className="text-sm text-muted">{t("hero.note")}</p>
          </div>
          <div className="mx-auto w-full max-w-4xl">
            <WalkthroughPlayer
              poster={finalBudget}
              gif={walkthrough}
              posterAlt={t("walkthrough.posterAlt")}
              gifAlt={t("walkthrough.gifAlt")}
              playLabel={t("walkthrough.play")}
              pauseLabel={t("walkthrough.pause")}
            />
          </div>
        </section>

        <section
          id="how-it-works"
          aria-labelledby="how-title"
          className="scroll-mt-4 border-y border-line bg-white"
        >
          <div className="mx-auto flex max-w-6xl flex-col gap-10 px-4 py-16 sm:px-6">
            <div className="flex flex-col gap-2 text-center">
              <h2 id="how-title" className="text-2xl font-bold sm:text-3xl">
                {t("how.title")}
              </h2>
              <p className="text-muted">{t("how.intro")}</p>
            </div>
            <ol className="flex flex-col gap-12">
              {STEPS.map(({ key, image }, i) => (
                <li
                  key={key}
                  className="grid items-center gap-6 md:grid-cols-2 md:gap-10 md:even:[&>div:first-child]:order-2"
                >
                  <div className="flex flex-col gap-2">
                    <span className="flex size-9 items-center justify-center rounded-full bg-canvas font-bold text-ink">
                      {i + 1}
                    </span>
                    <h3 className="text-xl font-bold">{t(`how.steps.${key}.title`)}</h3>
                    <p className="text-muted">{t(`how.steps.${key}.body`)}</p>
                  </div>
                  <div className="overflow-hidden rounded-2xl border border-line shadow-sm">
                    <StaticImage
                      src={image}
                      alt={t(`how.steps.${key}.alt`)}
                      unoptimized
                      className="h-auto w-full"
                      sizes="(min-width: 768px) 50vw, 100vw"
                    />
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section aria-labelledby="why-title" className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <h2 id="why-title" className="text-center text-2xl font-bold sm:text-3xl">
            {t("why.title")}
          </h2>
          <ul className="mt-8 grid gap-4 md:grid-cols-3">
            {REASONS.map((key) => (
              <li key={key}>
                <Card className="h-full">
                  <h3 className="text-lg font-bold">{t(`why.${key}.title`)}</h3>
                  <p className="mt-2 text-muted">{t(`why.${key}.body`)}</p>
                </Card>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="faq-title" className="border-y border-line bg-white">
          <div className="mx-auto max-w-3xl px-4 py-16 sm:px-6">
            <h2 id="faq-title" className="text-center text-2xl font-bold sm:text-3xl">
              {t("faq.title")}
            </h2>
            <div className="mt-8 flex flex-col divide-y divide-line rounded-2xl border border-line">
              {QUESTIONS.map((key) => (
                <details key={key} className="group px-4 sm:px-6">
                  <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-4 py-3 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-partner-a">
                    {t(`faq.${key}.q`)}
                    <span aria-hidden="true" className="text-muted group-open:rotate-45">
                      +
                    </span>
                  </summary>
                  <div className="pb-4 text-muted">
                    <p>{t(`faq.${key}.a`)}</p>
                    {key === "need" && (
                      <a href="/import-template" className={buttonClass.link}>
                        {t("faq.template")}
                      </a>
                    )}
                  </div>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section
          aria-labelledby="support-title"
          className="mx-auto flex max-w-3xl flex-col items-center gap-3 px-4 py-16 text-center sm:px-6"
        >
          <h2 id="support-title" className="text-2xl font-bold">
            {t("support.title")}
          </h2>
          <p className="text-muted">{t("support.body")}</p>
          <a href={SPONSOR_URL} {...external} className={buttonClass.secondary}>
            {t("support.sponsor")}
          </a>
        </section>
      </main>

      <footer className="border-t border-line bg-white">
        <nav
          aria-label={t("footer.label")}
          className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-4 sm:px-6"
        >
          <Logo />
          <ul className="flex flex-wrap gap-x-6">
            <li>
              <a href={SOURCE_URL} {...external} className={buttonClass.link}>
                {t("footer.source")}
              </a>
            </li>
            <li>
              <a href={LICENSE_URL} {...external} className={buttonClass.link}>
                {t("footer.license")}
              </a>
            </li>
            <li>
              <a href={SPONSOR_URL} {...external} className={buttonClass.link}>
                {t("footer.sponsor")}
              </a>
            </li>
            <li>
              <Link href="/signin" className={buttonClass.link}>
                {t("footer.signIn")}
              </Link>
            </li>
          </ul>
        </nav>
      </footer>
    </>
  );
}
