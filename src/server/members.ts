import "server-only";
import type { Role, Slot } from "@/domain/family";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { identity } from "./crypto";

export interface Member {
  slot: Slot;
  role: Role;
  user: { id: string; name: string | null; email: string };
}

/** The family's partners with their names and emails decrypted (app key). */
export async function familyMembers(
  familyId: string,
  client: typeof db | Prisma.TransactionClient = db,
): Promise<Member[]> {
  const rows = await client.membership.findMany({
    where: { familyId },
    orderBy: { slot: "asc" },
    select: {
      slot: true,
      role: true,
      user: { select: { id: true, nameEnc: true, emailEnc: true } },
    },
  });
  const ids = await identity();
  return rows.map((m) => {
    const { id, name, email } = ids.user(m.user);
    return { slot: m.slot, role: m.role, user: { id, name, email } };
  });
}

export const displayName = (user: { name: string | null; email: string }) =>
  user.name ?? user.email;
