"use server";

import { revalidatePath } from "next/cache";
import { ServiceError, type ServiceErrorCode } from "@/server/errors";
import {
  confirmImport,
  previewImport,
  type ImportPreview,
  type ImportResult,
} from "@/server/imports";
import { requireSessionUser } from "@/server/session";

type Result<T> = { ok: true; data: T } | { ok: false; error: ServiceErrorCode | "unexpected" };

async function run<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (error) {
    if (error instanceof ServiceError) return { ok: false, error: error.code };
    console.error(error);
    return { ok: false, error: "unexpected" };
  }
}

export async function previewImportAction(input: {
  fileName: string;
  text: string;
}): Promise<Result<ImportPreview>> {
  const user = await requireSessionUser();
  return run(() => previewImport(user.id, input));
}

export async function confirmImportAction(input: {
  fileName: string;
  text: string;
}): Promise<Result<ImportResult>> {
  const user = await requireSessionUser();
  const result = await run(() => confirmImport(user.id, input));
  if (result.ok) revalidatePath("/", "layout");
  return result;
}
