import { getTranslations } from "next-intl/server";
import { beginRegistration } from "@/server/passkeys/flows";
import { passkeyRoute } from "@/server/passkeys/http";

/** Options for creating a passkey (signed in). Sets the single-use challenge cookie. */
export async function POST(request: Request) {
  return passkeyRoute(request, async () => {
    const t = await getTranslations("common");
    return { options: await beginRegistration(t("appName")) };
  });
}
