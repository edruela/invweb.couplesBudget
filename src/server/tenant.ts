import "server-only";
import type { Role, Slot } from "@/domain/family";
import { db } from "@/lib/db";
import { ServiceError } from "./errors";

/**
 * The only way to get a familyId: derived from the signed-in user's membership, never from
 * client input. Every service that reads or writes family data starts here.
 */
export interface FamilyContext {
  userId: string;
  familyId: string;
  role: Role;
  slot: Slot;
}

export async function findFamilyContext(userId: string): Promise<FamilyContext | null> {
  const membership = await db.membership.findUnique({
    where: { userId },
    select: { familyId: true, role: true, slot: true },
  });
  return membership ? { userId, ...membership } : null;
}

export async function requireFamilyContext(userId: string): Promise<FamilyContext> {
  const ctx = await findFamilyContext(userId);
  if (!ctx) throw new ServiceError("not_member");
  return ctx;
}

/** The family's current budget year: the latest one. */
export async function currentBudgetYear(ctx: FamilyContext) {
  return db.budgetYear.findFirst({
    where: { familyId: ctx.familyId },
    orderBy: { year: "desc" },
  });
}
