import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { Logo } from "@/components/Logo";
import { SignOutButton } from "@/components/SignOutButton";
import { currencyOptions } from "@/server/currency";
import { requirePasskeyUser } from "@/server/passkeys/guards";
import { findFamilyContext } from "@/server/tenant";
import { OnboardingForm } from "./OnboardingForm";

export default async function OnboardingPage() {
  const user = await requirePasskeyUser("/onboarding");
  if (await findFamilyContext(user.id)) redirect("/dashboard");
  const t = await getTranslations("onboarding");
  const thisYear = new Date().getFullYear();

  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-6 py-10">
      <div className="flex items-center justify-between gap-3">
        <Logo />
        <SignOutButton />
      </div>
      <h1 className="mt-8 text-2xl font-bold">{t("title")}</h1>
      <p className="mt-2 text-muted">{t("intro")}</p>
      <OnboardingForm
        defaultName={user.name ?? ""}
        currencies={currencyOptions(await getLocale())}
        years={[thisYear, thisYear + 1, thisYear + 2]}
        defaultYear={thisYear + 1}
      />
      <p className="mt-6 text-sm text-muted">{t("invitedHint")}</p>
    </main>
  );
}
