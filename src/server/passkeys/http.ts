import "server-only";
import { NextResponse } from "next/server";
import { relyingParty } from "./config";
import { errorCode, PasskeyError, passkeyErrorStatus } from "./errors";

const NO_STORE = { "Cache-Control": "no-store" };

export interface PasskeyApiError {
  error: string;
}

/**
 * Runs a passkey JSON route. Only same-origin requests are accepted. Expected failures return
 * their code; anything else is a 500 without details. Request bodies are never logged: they
 * can carry PRF outputs.
 */
export async function passkeyRoute(request: Request, run: () => Promise<unknown>) {
  const origin = request.headers.get("origin");
  if (origin && origin !== relyingParty().origin) {
    return NextResponse.json<PasskeyApiError>(
      { error: "bad_origin" },
      { status: 403, headers: NO_STORE },
    );
  }
  try {
    return NextResponse.json(await run(), { headers: NO_STORE });
  } catch (error) {
    if (error instanceof PasskeyError) {
      return NextResponse.json<PasskeyApiError>(
        { error: error.code },
        { status: passkeyErrorStatus(error.code), headers: NO_STORE },
      );
    }
    const code = errorCode(error);
    if (code) {
      return NextResponse.json<PasskeyApiError>(
        { error: code },
        { status: 400, headers: NO_STORE },
      );
    }
    console.error(error);
    return NextResponse.json<PasskeyApiError>(
      { error: "unexpected" },
      { status: 500, headers: NO_STORE },
    );
  }
}

export async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await request.json();
    return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
