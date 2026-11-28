import { ServiceError, type ServiceErrorCode } from "./errors";

export type ActionState =
  | { status: "idle" }
  | { status: "ok"; message?: string }
  | {
      status: "error";
      error: ServiceErrorCode | "unexpected";
      fields?: Record<string, string>;
    };

export const idle: ActionState = { status: "idle" };

/** Runs a service call and turns expected failures into a state the form can show. */
export async function toActionState(
  run: () => Promise<unknown>,
  message?: string,
): Promise<ActionState> {
  try {
    await run();
    return { status: "ok", message };
  } catch (error) {
    if (error instanceof ServiceError) {
      return { status: "error", error: error.code, fields: error.fields };
    }
    console.error(error);
    return { status: "error", error: "unexpected" };
  }
}
