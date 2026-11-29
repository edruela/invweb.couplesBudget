import { getBoard } from "@/server/board";
import { jsonRoute } from "@/server/http";

export const dynamic = "force-dynamic";

/** The signed-in partner's board. Polled every few seconds for near real-time updates. */
export async function GET() {
  return jsonRoute((userId) => getBoard(userId));
}
