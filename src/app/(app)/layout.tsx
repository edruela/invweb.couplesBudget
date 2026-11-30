import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Logo } from "@/components/Logo";
import { SignOutButton } from "@/components/SignOutButton";
import { getShellInfo } from "@/server/families";
import { requireUnlockedActor } from "@/server/session";
import { MainNav } from "./MainNav";

/** App shell for family members with an unlocked session. */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // Signed in, in a family and unlocked on this device; otherwise sign-in, onboarding or unlock,
  // coming back afterwards to the page that was asked for (set by src/proxy.ts).
  const actor = await requireUnlockedActor();
  const { user } = actor;
  const shell = await getShellInfo(actor);
  if (!shell) redirect("/onboarding");
  const t = await getTranslations();

  return (
    <>
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Link
            href="/dashboard"
            className="rounded-lg focus-visible:outline-2 focus-visible:outline-partner-a"
          >
            <Logo />
          </Link>
          <MainNav />
          <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
            <span>
              {shell.year
                ? t("common.familyYear", { family: shell.familyName, year: shell.year })
                : shell.familyName}
            </span>
            <span className="font-semibold text-ink">{user.name ?? user.email}</span>
            <SignOutButton />
          </div>
        </div>
      </header>
      <main className="mx-auto flex max-w-7xl flex-col gap-8 px-4 py-8 sm:px-6">{children}</main>
    </>
  );
}
