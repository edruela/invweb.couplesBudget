import { addExpense, getBoard } from "@/server/board";
import { jsonRoute, readJson } from "@/server/http";

/** Adds a manual expense, taken at once when added in a bucket lane. */
export async function POST(request: Request) {
  const body = await readJson(request);
  return jsonRoute(async (userId) => {
    await addExpense(userId, body);
    return getBoard(userId);
  });
}
