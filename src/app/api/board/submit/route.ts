import { revalidatePath } from "next/cache";
import { getBoard, submitBoard } from "@/server/board";
import { jsonRoute } from "@/server/http";

/** Submits the partner's board. When both have submitted, the joint review starts. */
export async function POST() {
  return jsonRoute(async (actor) => {
    await submitBoard(actor);
    revalidatePath("/", "layout");
    return getBoard(actor);
  });
}
