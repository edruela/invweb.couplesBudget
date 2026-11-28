import { fileRoute, finalPdf } from "@/server/final-export";

export const dynamic = "force-dynamic";

/** The approved budget as PDF. 401 signed out, 403 outsider, 409 until it's approved. */
export async function GET() {
  return fileRoute((userId) => finalPdf(userId));
}
