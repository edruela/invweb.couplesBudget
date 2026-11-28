import "server-only";
import { NextResponse } from "next/server";
import { ServiceError, type ServiceErrorCode } from "./errors";
import type { Actor } from "./crypto";
import { getActor } from "./session";

const STATUS: Partial<Record<ServiceErrorCode, number>> = {
  invalid_input: 400,
  wrong_lane: 400,
  not_member: 403,
  not_your_expense: 403,
  expense_not_found: 404,
  no_budget_year: 404,
  // Someone (or something) got there first: the client refreshes and shows the new state.
  expense_taken: 409,
  duplicate_expense: 409,
  board_closed: 409,
  board_locked: 409,
  commitment_required: 409,
  budget_not_approved: 409,
  // The session is signed in but the family key isn't unlocked on this device: unlock and retry.
  family_locked: 423,
  wrong_passphrase: 400,
  unlock_locked: 429,
  passphrase_too_weak: 400,
};

/** HTTP status for an expected failure. A card taken first by the partner is a 409. */
export function httpStatusFor(code: ServiceErrorCode): number {
  return STATUS[code] ?? 400;
}

export interface ApiError {
  error: ServiceErrorCode | "unauthorized" | "unexpected";
  fields?: Record<string, string>;
}

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Runs a JSON route for the signed-in user. Unauthenticated requests get 401; expected failures
 * get their status and code; anything else is a 500 without details.
 */
export async function jsonRoute(run: (actor: Actor) => Promise<unknown>) {
  const actor = await getActor();
  if (!actor) {
    return NextResponse.json<ApiError>(
      { error: "unauthorized" },
      { status: 401, headers: NO_STORE },
    );
  }
  try {
    return NextResponse.json(await run(actor), { headers: NO_STORE });
  } catch (error) {
    if (error instanceof ServiceError) {
      return NextResponse.json<ApiError>(
        { error: error.code, fields: error.fields },
        { status: httpStatusFor(error.code), headers: NO_STORE },
      );
    }
    console.error(error);
    return NextResponse.json<ApiError>({ error: "unexpected" }, { status: 500, headers: NO_STORE });
  }
}

/** The request body as JSON, or undefined when it isn't JSON (validation then rejects it). */
export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}
