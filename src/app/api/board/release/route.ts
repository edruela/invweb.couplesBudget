import { getBoard, releaseExpense } from "@/server/board";
import { jsonRoute, readJson } from "@/server/http";

/** Returns one of the partner's own expenses to the backlog. */
export async function POST(request: Request) {
  const body = await readJson(request);
  return jsonRoute(async (userId) => {
    await releaseExpense(userId, body);
    return getBoard(userId);
  });
}
