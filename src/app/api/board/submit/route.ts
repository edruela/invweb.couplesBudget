import { revalidatePath } from "next/cache";
import { getBoard, submitBoard } from "@/server/board";
import { jsonRoute } from "@/server/http";

/** Submits the partner's board. When both have submitted, the joint review starts. */
export async function POST() {
  return jsonRoute(async (userId) => {
    await submitBoard(userId);
    revalidatePath("/", "layout");
    return getBoard(userId);
  });
}
