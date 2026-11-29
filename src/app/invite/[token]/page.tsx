import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { signOut } from "@/auth";
import { Logo } from "@/components/Logo";
import { buttonClass } from "@/components/ui";
import { getInvitePreview } from "@/server/invites";
import { passkeySetupPath } from "@/server/passkeys/guards";
import { clearUnlockCookie } from "@/server/passkeys/session-cookies";
import { hasPasskey } from "@/server/passkeys/webauthn";
import { getSessionUser } from "@/server/session";
import { AcceptInviteForm } from "./AcceptInviteForm";

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const path = `/invite/${encodeURIComponent(token)}`;
  const user = await getSessionUser();
  // Passkeys are required: a signed-in user without one creates it first, then comes back.
  if (user && !(await hasPasskey(user.id))) redirect(passkeySetupPath(path));
  const preview = await getInvitePreview(token, user?.id ?? null);
  const t = await getTranslations("invite");
  const te = await getTranslations("errors");

  async function switchAccount() {
    "use server";
    await clearUnlockCookie();
    await signOut({ redirectTo: `/signin?callbackUrl=${encodeURIComponent(path)}` });
  }

  let body: React.ReactNode;
  if (preview.status === "invite_not_found") {
    body = (
      <>
        <h1 className="mt-8 text-2xl font-bold">{t("notFoundTitle")}</h1>
        <p className="mt-2 text-muted">{te("invite_not_found")}</p>
      </>
    );
  } else {
    const intro = (
      <>
        <h1 className="mt-8 text-2xl font-bold">
          {/* The family name is encrypted with the family key, which the invitee only gets with
              the passphrase, so the invite names the person who sent it. */}
          {t("titleByInviter", { inviter: preview.inviterName })}
        </h1>
        <p className="mt-2 text-muted">{t("body", { inviter: preview.inviterName })}</p>
      </>
    );
    if (preview.status === "ok" && user) {
      body = (
        <>
          {intro}
          <AcceptInviteForm
            token={token}
            defaultName={preview.userName}
            inviter={preview.inviterName}
          />
        </>
      );
    } else if (preview.status === "ok") {
      body = (
        <>
          {intro}
          <p className="mt-2 text-muted">{t("forEmail", { email: preview.invitedEmail })}</p>
          <Link
            href={`/signin?callbackUrl=${encodeURIComponent(path)}`}
            className={`${buttonClass.primary} mt-6 self-start`}
          >
            {t("signInToAccept")}
          </Link>
        </>
      );
    } else {
      body = (
        <>
          {intro}
          <p role="alert" className="mt-4 font-medium text-over">
            {te(preview.status)}
          </p>
          {preview.status === "invite_wrong_email" && user && (
            <form action={switchAccount} className="mt-4 flex flex-col items-start gap-2">
              <p className="text-muted">
                {t("forEmail", { email: preview.invitedEmail })}{" "}
                {t("signedInAs", { email: user.email })}
              </p>
              <button type="submit" className={buttonClass.secondary}>
                {t("useOtherAccount")}
              </button>
            </form>
          )}
          {preview.status === "already_in_family" && (
            <Link href="/dashboard" className={`${buttonClass.link} mt-4`}>
              {t("toDashboard")}
            </Link>
          )}
        </>
      );
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-6 py-10">
      <Logo />
      {body}
    </main>
  );
}
