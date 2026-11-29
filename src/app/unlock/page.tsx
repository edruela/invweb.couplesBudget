import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Logo } from "@/components/Logo";
import { SignOutButton } from "@/components/SignOutButton";
import { safeCallbackUrl } from "@/lib/safe-redirect";
import { readSessionUnlock } from "@/server/passkeys/data-layer";
import { unlockAttempts } from "@/server/passkeys/flows";
import { requirePasskeyUser } from "@/server/passkeys/guards";
import { currentSessionToken, readUnlockCookie } from "@/server/passkeys/session-cookies";
import { newestCredentialId, wrappedCredentialIds } from "@/server/passkeys/webauthn";
import { findFamilyContext } from "@/server/tenant";
import { UnlockClient } from "./UnlockClient";

/**
 * Signed in, but this session can't read the family budget yet. Passkey first (one tap); a
 * passkey that has never unlocked this family (a new device) needs the passphrase once.
 */
export default async function UnlockPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next: rawNext } = await searchParams;
  const safeNext = safeCallbackUrl(rawNext);
  const next = safeNext === "/" || safeNext.startsWith("/unlock") ? "/dashboard" : safeNext;
  const user = await requirePasskeyUser(`/unlock?next=${encodeURIComponent(next)}`);
  const ctx = await findFamilyContext(user.id);
  if (!ctx) redirect("/onboarding");

  const [sessionToken, cookieValue] = await Promise.all([
    currentSessionToken(),
    readUnlockCookie(),
  ]);
  if (sessionToken && cookieValue && (await readSessionUnlock({ sessionToken, cookieValue }))) {
    redirect(next);
  }

  const [wrapped, newest, attempts] = await Promise.all([
    wrappedCredentialIds(user.id),
    newestCredentialId(user.id),
    unlockAttempts(user.id),
  ]);
  const newDevice = newest !== null && !wrapped.includes(newest);
  const t = await getTranslations("unlock");

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-10">
      <div className="flex items-center justify-between gap-3">
        <Logo />
        <SignOutButton />
      </div>
      <h1 className="mt-8 text-2xl font-bold">{t("title")}</h1>
      <UnlockClient
        next={next}
        // The newest passkey (usually just created on this device) hasn't unlocked the family
        // yet: ask for the passphrase straight away, and finish with that passkey.
        initialMode={newDevice ? "passphrase" : "passkey"}
        credentialId={newDevice ? newest : undefined}
        lockedUntil={attempts.lockedUntil?.toISOString()}
      />
    </main>
  );
}
