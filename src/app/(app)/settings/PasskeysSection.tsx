import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { buttonClass, Card } from "@/components/ui";
import { listPasskeys } from "@/server/passkeys/webauthn";
import { RemovePasskeyButton } from "./RemovePasskeyButton";

/** This user's passkeys (only theirs, never the partner's), with remove for all but the last. */
export async function PasskeysSection({ userId }: { userId: string }) {
  const passkeys = await listPasskeys(userId);
  const t = await getTranslations("passkeys.settings");
  const format = await getFormatter();
  const date = (d: Date) => format.dateTime(d, { dateStyle: "medium" });
  const onlyOne = passkeys.length <= 1;

  return (
    <Card id="passkeys" aria-labelledby="passkeys-h" className="max-w-2xl scroll-mt-6">
      <h2 id="passkeys-h" className="text-lg font-bold">
        {t("title")}
      </h2>
      <p className="mt-1 text-sm text-muted">{t("intro")}</p>
      <ul className="mt-4 flex flex-col divide-y divide-line">
        {passkeys.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-3 py-3">
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="font-semibold">
                {p.deviceType === "multiDevice" ? t("synced") : t("deviceOnly")}
              </span>
              <span className="text-sm text-muted">
                {t("created", { date: date(p.createdAt) })}
              </span>
              <span className="text-sm text-muted">
                {p.lastUsedAt ? t("lastUsed", { date: date(p.lastUsedAt) }) : t("neverUsed")}
              </span>
            </div>
            {!onlyOne && (
              <RemovePasskeyButton
                passkeyId={p.id}
                label={t("removeLabel", { date: date(p.createdAt) })}
              />
            )}
          </li>
        ))}
      </ul>
      {onlyOne && <p className="mt-2 text-sm text-muted">{t("lastOne")}</p>}
      <Link
        href="/passkeys/setup?add=1&next=%2Fsettings%23passkeys"
        className={`${buttonClass.secondary} mt-4`}
      >
        {t("add")}
      </Link>
    </Card>
  );
}
