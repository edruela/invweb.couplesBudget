import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Logo } from "@/components/Logo";

export default async function CheckEmailPage() {
  const t = await getTranslations("checkEmail");
  const showDevHint = process.env.NODE_ENV !== "production" && !process.env.EMAIL_SERVER;

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-10">
      <Logo />
      <h1 className="mt-8 text-2xl font-bold">{t("title")}</h1>
      <p className="mt-2 text-muted">{t("body")}</p>
      {showDevHint && (
        <p className="mt-4 rounded-lg bg-white p-3 text-sm text-muted">{t("devHint")}</p>
      )}
      <Link
        href="/signin"
        className="mt-6 inline-flex min-h-11 items-center font-semibold text-partner-a underline hover:text-partner-a-dark"
      >
        {t("back")}
      </Link>
    </main>
  );
}
