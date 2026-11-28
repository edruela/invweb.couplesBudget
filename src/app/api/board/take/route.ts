import { getBoard, takeExpense } from "@/server/board";
import { jsonRoute, readJson } from "@/server/http";

/** Takes an expense. 409 `expense_taken` when the other partner got there first. */
export async function POST(request: Request) {
  const body = await readJson(request);
  return jsonRoute(async (userId) => {
    await takeExpense(userId, body);
    return getBoard(userId);
  });
}
