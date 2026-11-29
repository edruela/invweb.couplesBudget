import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Logo } from "@/components/Logo";
import { SignOutButton } from "@/components/SignOutButton";
import { buttonClass } from "@/components/ui";
import { safeCallbackUrl } from "@/lib/safe-redirect";
import { hasPasskey } from "@/server/passkeys/webauthn";
import { requireSessionUser } from "@/server/session";
import { PasskeySetup } from "./PasskeySetup";

/**
 * Create a passkey: after a magic-link sign-in (`?device=1`: a first sign-up, or a device
 * without the passkey), whenever a signed-in user has none, or to add one from settings
 * (`?add=1`).
 */
export default async function PasskeySetupPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; add?: string; device?: string }>;
}) {
  const { next: rawNext, add, device } = await searchParams;
  const next = safeCallbackUrl(rawNext);
  const flags = `${add === "1" ? "&add=1" : ""}${device === "1" ? "&device=1" : ""}`;
  const user = await requireSessionUser(`/passkeys/setup?next=${encodeURIComponent(next)}${flags}`);
  const existing = await hasPasskey(user.id);
  if (existing && !flags) redirect(next);
  const t = await getTranslations("passkeys.setup");

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-10">
      <div className="flex items-center justify-between gap-3">
        <Logo />
        <SignOutButton />
      </div>
      <h1 className="mt-8 text-2xl font-bold">{existing ? t("addTitle") : t("title")}</h1>
      <p className="mt-2 text-muted">{t("intro")}</p>
      <p className="mt-4 text-sm text-muted">{t("signedInAs", { email: user.email })}</p>
      <PasskeySetup next={next} />
      {existing && (
        <Link href={next} className={`${buttonClass.secondary} mt-3`}>
          {t("skip")}
        </Link>
      )}
    </main>
  );
}
