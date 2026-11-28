import { redirect } from "next/navigation";
import { findFamilyContext } from "@/server/tenant";
import { requireSessionUser } from "@/server/session";

export default async function HomePage() {
  const user = await requireSessionUser();
  redirect((await findFamilyContext(user.id)) ? "/dashboard" : "/onboarding");
}
