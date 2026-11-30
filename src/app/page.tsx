import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import board from "@/assets/landing/05-board.png";
import { findFamilyContext } from "@/server/tenant";
import { getSessionUser } from "@/server/session";
import { LandingPage } from "./landing/LandingPage";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("landing.meta");
  const title = t("title");
  const description = t("description");
  return {
    // Absolute Open Graph URLs: the public address (AUTH_URL), or the local one in development.
    metadataBase: new URL(process.env.AUTH_URL ?? "http://localhost:3000"),
    title,
    description,
    openGraph: {
      title,
      description,
      type: "website",
      images: [{ url: board.src, width: board.width, height: board.height }],
    },
  };
}

/** Signed out: the landing page. Signed in: the dashboard, or onboarding before joining a family. */
export default async function HomePage() {
  const user = await getSessionUser();
  if (!user) return <LandingPage />;
  redirect((await findFamilyContext(user.id)) ? "/dashboard" : "/onboarding");
}
