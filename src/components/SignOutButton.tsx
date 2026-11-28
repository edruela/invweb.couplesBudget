import { getTranslations } from "next-intl/server";
import { signOut } from "@/auth";

export async function SignOutButton() {
  const t = await getTranslations("nav");
  async function doSignOut() {
    "use server";
    await signOut({ redirectTo: "/signin" });
  }
  return (
    <form action={doSignOut}>
      <button
        type="submit"
        className="min-h-11 rounded-lg px-3 text-sm font-semibold text-ink hover:bg-canvas focus-visible:outline-2 focus-visible:outline-partner-a"
      >
        {t("signOut")}
      </button>
    </form>
  );
}
