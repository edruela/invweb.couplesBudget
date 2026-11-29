import { getTranslations } from "next-intl/server";
import { signOutAction } from "@/app/actions/unlock";

/** Signs out and locks: the session (with its unlockWrapped) goes, and so does cb_unlock. */
export async function SignOutButton() {
  const t = await getTranslations("nav");
  return (
    <form action={signOutAction}>
      <input type="hidden" name="redirectTo" value="/signin?signedOut=1" />
      <button
        type="submit"
        className="min-h-11 rounded-lg px-3 text-sm font-semibold text-ink hover:bg-canvas focus-visible:outline-2 focus-visible:outline-partner-a"
      >
        {t("signOut")}
      </button>
    </form>
  );
}
