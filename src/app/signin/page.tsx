import { redirect } from "next/navigation";
import { AuthError } from "next-auth";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { auth, signIn } from "@/auth";
import { safeCallbackUrl } from "@/server/session";
import { Logo } from "@/components/Logo";
import { PasskeySignIn } from "./PasskeySignIn";

const emailSchema = z.object({ email: z.email().trim().toLowerCase() });

async function requestLink(formData: FormData) {
  "use server";
  const callbackUrl = safeCallbackUrl(formData.get("callbackUrl"));
  const back = callbackUrl === "/" ? "" : `&callbackUrl=${encodeURIComponent(callbackUrl)}`;
  const parsed = emailSchema.safeParse({ email: formData.get("email") });
  if (!parsed.success) redirect(`/signin?error=invalid${back}`);
  try {
    // A magic link is for a first sign-up or a device without the passkey: create one there.
    const redirectTo = `/passkeys/setup?device=1&next=${encodeURIComponent(callbackUrl)}`;
    await signIn("nodemailer", { email: parsed.data.email, redirectTo });
  } catch (error) {
    // signIn redirects by throwing; only handle real auth failures here.
    if (error instanceof AuthError) redirect(`/signin?error=send${back}`);
    throw error;
  }
}

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; callbackUrl?: string; signedOut?: string }>;
}) {
  const { error, callbackUrl: rawCallback, signedOut } = await searchParams;
  const callbackUrl = safeCallbackUrl(rawCallback);
  if ((await auth())?.user) redirect(callbackUrl);
  const t = await getTranslations("signIn");
  const tp = await getTranslations("passkeys.signIn");

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-10">
      <Logo />
      <h1 className="mt-8 text-2xl font-bold">{t("title")}</h1>
      {signedOut ? (
        <p role="status" className="mt-2 font-medium text-partner-b">
          {t("signedOut")}
        </p>
      ) : (
        <p className="mt-2 text-muted">{t("intro")}</p>
      )}
      <PasskeySignIn next={callbackUrl} autofill={!signedOut} />
      <h2 className="mt-8 text-lg font-bold">{tp("emailTitle")}</h2>
      <p className="mt-1 text-sm text-muted">{tp("emailHint")}</p>
      <form action={requestLink} className="mt-4 flex flex-col gap-3" noValidate>
        <input type="hidden" name="callbackUrl" value={callbackUrl} />
        <label htmlFor="email" className="text-sm font-semibold">
          {t("emailLabel")}
        </label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email webauthn"
          required
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "signin-error" : undefined}
          className="min-h-11 rounded-lg border border-line bg-white px-3 text-base focus-visible:outline-2 focus-visible:outline-partner-a"
        />
        {error && (
          <p id="signin-error" role="alert" className="text-sm text-over">
            {error === "invalid" ? t("invalidEmail") : t("error")}
          </p>
        )}
        <button
          type="submit"
          className="min-h-11 rounded-lg border border-[#CBD2DB] bg-white px-4 font-semibold text-ink hover:bg-canvas focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-partner-a"
        >
          {t("submit")}
        </button>
      </form>
    </main>
  );
}
