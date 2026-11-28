"use server";

/**
 * Server actions for the encryption flows: create a family or join one with the family
 * passphrase (adding the caller's passkey wrap), unlock a new device with the passphrase,
 * remove a passkey, and sign out (which also locks). See docs/encryption.md, "Flows".
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { signOut } from "@/auth";
import { newPassphraseFieldProblems, newPassphraseInput } from "@/domain/passphrase";
import { safeCallbackUrl } from "@/lib/safe-redirect";
import {
  acceptInvite,
  addPasskeyWrap,
  createFamily,
  unlockWithPasskey,
  unlockWithPassphrase,
} from "@/server/passkeys/data-layer";
import { errorCode } from "@/server/passkeys/errors";
import { assertSignedInUser, unlockAttempts, unlockCurrentSession } from "@/server/passkeys/flows";
import { clearUnlockCookie } from "@/server/passkeys/session-cookies";
import { removePasskey } from "@/server/passkeys/webauthn";
import { requireSessionUser } from "@/server/session";
import { findFamilyContext } from "@/server/tenant";
import type { UnlockFormState } from "./unlock-state";

type Failure = Extract<UnlockFormState, { status: "error" }>;

function readAssertion(form: FormData): unknown {
  try {
    return JSON.parse(String(form.get("assertion") ?? ""));
  } catch {
    return null;
  }
}

/** Passphrase + confirmation + "I understand" checkbox, checked before anything else. */
function newPassphraseFailure(form: FormData): Failure | null {
  const fields = newPassphraseFieldProblems(newPassphraseInput(form));
  return fields ? { status: "error", error: "invalid_input", fields } : null;
}

/** Turns an expected failure into form state; wrong passphrases also report attempts left. */
async function failure(error: unknown, userId: string): Promise<Failure> {
  const code = errorCode(error);
  if (!code) {
    console.error(error);
    return { status: "error", error: "unexpected" };
  }
  const fields = (error as { fields?: Record<string, string> }).fields;
  if (code === "wrong_passphrase" || code === "unlock_locked") {
    const attempts = await unlockAttempts(userId);
    return {
      status: "error",
      error: attempts.lockedUntil ? "unlock_locked" : code,
      attemptsLeft: attempts.attemptsLeft,
      lockedUntil: attempts.lockedUntil?.toISOString(),
    };
  }
  return { status: "error", error: code, fields };
}

/** Onboarding: createFamily → addPasskeyWrap → storeSessionUnlock → cookie → /dashboard. */
export async function createFamilyUnlockedAction(
  _: UnlockFormState,
  form: FormData,
): Promise<UnlockFormState> {
  const user = await requireSessionUser("/onboarding");
  const invalid = newPassphraseFailure(form);
  if (invalid) return invalid;
  try {
    const assertion = await assertSignedInUser(readAssertion(form));
    const { familyId, familyKey } = await createFamily(
      { userId: user.id, familyKey: null },
      {
        familyName: form.get("familyName"),
        yourName: form.get("yourName"),
        currency: form.get("currency"),
        year: form.get("year"),
        passphrase: form.get("passphrase"),
      },
    );
    await addPasskeyWrap({ ...assertion, familyId, userId: user.id, familyKey });
    await unlockCurrentSession({ familyId, familyKey });
  } catch (error) {
    return failure(error, user.id);
  }
  redirect("/dashboard");
}

/** Invite: acceptInvite (passphrase) → addPasskeyWrap for this credential → unlock → /dashboard. */
export async function acceptInviteUnlockedAction(
  _: UnlockFormState,
  form: FormData,
): Promise<UnlockFormState> {
  const token = String(form.get("token") ?? "");
  const user = await requireSessionUser(`/invite/${encodeURIComponent(token)}`);
  if (!String(form.get("passphrase") ?? "")) {
    return { status: "error", error: "invalid_input", fields: { passphrase: "required" } };
  }
  try {
    const assertion = await assertSignedInUser(readAssertion(form));
    const { familyId, familyKey } = await acceptInvite(
      { userId: user.id, familyKey: null },
      { token, yourName: form.get("yourName"), passphrase: form.get("passphrase") },
    );
    await addPasskeyWrap({ ...assertion, familyId, userId: user.id, familyKey });
    await unlockCurrentSession({ familyId, familyKey });
  } catch (error) {
    return failure(error, user.id);
  }
  redirect("/dashboard");
}

/**
 * A device whose passkey has no wrap for the family yet: the passphrase unlocks once, and a
 * wrap is added for this credential so the passkey alone works from now on.
 */
export async function unlockWithPassphraseAction(
  _: UnlockFormState,
  form: FormData,
): Promise<UnlockFormState> {
  const next = safeCallbackUrl(form.get("next"));
  const user = await requireSessionUser(`/unlock?next=${encodeURIComponent(next)}`);
  const passphrase = String(form.get("passphrase") ?? "");
  if (!passphrase) {
    return { status: "error", error: "invalid_input", fields: { passphrase: "required" } };
  }
  try {
    const ctx = await findFamilyContext(user.id);
    if (!ctx) return { status: "error", error: "not_member" };
    const assertion = await assertSignedInUser(readAssertion(form));
    // Another tab may have added the wrap meanwhile: then the passkey is enough.
    const viaPasskey = await unlockWithPasskey(assertion);
    if (viaPasskey) {
      await unlockCurrentSession(viaPasskey);
    } else {
      const familyKey = await unlockWithPassphrase({
        userId: user.id,
        familyId: ctx.familyId,
        passphrase,
      });
      await addPasskeyWrap({ ...assertion, familyId: ctx.familyId, userId: user.id, familyKey });
      await unlockCurrentSession({ familyId: ctx.familyId, familyKey });
    }
  } catch (error) {
    return failure(error, user.id);
  }
  redirect(next === "/" ? "/dashboard" : next);
}

export async function removePasskeyAction(
  _: UnlockFormState,
  form: FormData,
): Promise<UnlockFormState> {
  const user = await requireSessionUser("/settings");
  try {
    await removePasskey(user.id, String(form.get("passkeyId") ?? ""));
  } catch (error) {
    return failure(error, user.id);
  }
  revalidatePath("/settings");
  return { status: "ok" };
}

/** Signs out and clears cb_unlock (the session row, with its unlockWrapped, is deleted). */
export async function signOutAction(form: FormData): Promise<void> {
  await clearUnlockCookie();
  await signOut({ redirectTo: safeCallbackUrl(form.get("redirectTo") ?? "/signin") });
}
