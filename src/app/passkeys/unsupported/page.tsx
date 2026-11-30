import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { Logo } from "@/components/Logo";
import { buttonClass, Card } from "@/components/ui";
import {
  PASSKEY_PROVIDER_KINDS,
  PASSKEY_PROVIDERS,
  PASSKEY_PROVIDERS_REVIEWED,
  type PasskeyProvider,
} from "@/config/passkey-providers";
import { getSessionUser } from "@/server/session";

const PRF_STYLE: Record<PasskeyProvider["prf"], string> = {
  // Partner colours are reserved for partners: status is told by the text, styled neutrally.
  yes: "border-ink text-ink",
  partial: "border-uncovered text-uncovered",
  "not-yet": "border-line text-muted",
};

/**
 * A device or manager without the PRF extension: explain, and recommend ones that work.
 * `?when=use` comes from signing in or unlocking with an existing passkey (nothing was saved or
 * removed); without it the person was creating a passkey, which wasn't saved.
 */
export default async function PasskeyUnsupportedPage({
  searchParams,
}: {
  searchParams: Promise<{ when?: string | string[] }>;
}) {
  const using = (await searchParams).when === "use";
  const t = await getTranslations("passkeys.unsupported");
  const tp = await getTranslations("passkeys.providers");
  const format = await getFormatter();
  const signedIn = (await getSessionUser()) !== null;
  const reviewed = format.dateTime(new Date(`${PASSKEY_PROVIDERS_REVIEWED}T12:00:00Z`), {
    dateStyle: "long",
  });

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col gap-6 px-4 py-10 sm:px-6">
      <Logo />
      <div>
        <h1 className="text-2xl font-bold">{t("title")}</h1>
        <p className="mt-2 text-muted">{t(using ? "introUse" : "intro")}</p>
        <p className="mt-2 text-muted">{t("choose")}</p>
      </div>

      {PASSKEY_PROVIDER_KINDS.map((kind) => {
        const providers = PASSKEY_PROVIDERS.filter((p) => p.kind === kind);
        if (!providers.length) return null;
        return (
          <Card key={kind} aria-labelledby={`group-${kind}`} className="p-4 sm:p-6">
            <h2 id={`group-${kind}`} className="text-lg font-bold">
              {t(`groups.${kind}`)}
            </h2>
            <ul className="mt-3 flex flex-col divide-y divide-line">
              {providers.map((p) => (
                <li key={p.id} className="flex flex-col gap-1 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <a
                      href={p.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={t("visit", { name: tp(`${p.id}.name`) })}
                      className={buttonClass.link}
                    >
                      {tp(`${p.id}.name`)}
                    </a>
                    <span
                      className={`rounded-full border px-3 py-1 text-sm font-semibold ${PRF_STYLE[p.prf]}`}
                    >
                      {t(`prf.${p.prf}`)}
                    </span>
                  </div>
                  <p className="text-sm text-muted">{tp(`${p.id}.note`)}</p>
                </li>
              ))}
            </ul>
          </Card>
        );
      })}

      <p className="text-sm text-muted">{t("lastReviewed", { date: reviewed })}</p>
      <Link
        href={!signedIn ? "/signin" : using ? "/unlock" : "/passkeys/setup"}
        className={`${buttonClass.primary} self-start`}
      >
        {t("tryAgain")}
      </Link>
    </main>
  );
}
