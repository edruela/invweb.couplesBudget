import { getFormatter, getTranslations } from "next-intl/server";
import { Avatar, Card } from "@/components/ui";
import { UPCOMING_LOCALES, SUPPORTED_LOCALES } from "@/i18n/config";
import { currencyOptions } from "@/server/currency";
import { getFamilySettings } from "@/server/families";
import { requireUnlockedActor } from "@/server/session";
import { InviteSection } from "./InviteSection";
import { PasskeysSection } from "./PasskeysSection";
import { SettingsForm } from "./SettingsForm";

export default async function SettingsPage() {
  const actor = await requireUnlockedActor("/settings");
  const settings = await getFamilySettings(actor);
  const t = await getTranslations("settings");
  const tc = await getTranslations("common");
  const format = await getFormatter();
  const canInvite = settings.myRole === "owner" && settings.members.length < 2;

  return (
    <>
      <div>
        <h1 className="text-2xl font-bold sm:text-3xl">{t("title")}</h1>
        <p className="mt-2 text-muted">{t("intro")}</p>
      </div>

      <Card aria-labelledby="general-h" className="max-w-2xl">
        <h2 id="general-h" className="text-lg font-bold">
          {t("general")}
        </h2>
        <SettingsForm
          name={settings.name}
          currency={settings.currency}
          language={settings.language}
          currencies={currencyOptions(settings.language)}
          languages={SUPPORTED_LOCALES.map((code) => ({ code, label: t(`languages.${code}`) }))}
          upcoming={UPCOMING_LOCALES.map((code) => ({
            code,
            label: t("comingSoon", { language: t(`languages.${code}`) }),
          }))}
        />
      </Card>

      <Card id="partners" aria-labelledby="partners-h" className="max-w-2xl scroll-mt-6">
        <h2 id="partners-h" className="text-lg font-bold">
          {t("partnersTitle")}
        </h2>
        <p className="mt-1 text-sm text-muted">{t("partnersIntro")}</p>
        <ul className="mt-4 flex flex-col divide-y divide-line">
          {settings.members.map((m) => (
            <li key={m.slot} className="flex flex-wrap items-center gap-3 py-3">
              <Avatar name={m.name} slot={m.slot} />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="font-semibold">
                  {m.isMe ? tc("you", { name: m.name }) : m.name}
                </span>
                <span className="truncate text-sm text-muted">{m.email}</span>
              </div>
              <span className="text-sm text-muted">
                {m.role === "owner" ? t("roleOwner") : t("rolePartner")}
              </span>
            </li>
          ))}
        </ul>
        {settings.members.length < 2 &&
          (canInvite ? (
            <InviteSection
              openInvite={
                settings.openInvite
                  ? {
                      email: settings.openInvite.email,
                      expires: format.dateTime(settings.openInvite.expiresAt, {
                        dateStyle: "long",
                      }),
                    }
                  : null
              }
            />
          ) : (
            <p className="mt-4 text-sm text-muted">{t("inviteOwnerOnly")}</p>
          ))}
      </Card>

      <PasskeysSection userId={actor.userId} />
    </>
  );
}
