import { db } from "@/lib/db";
import { createFamily } from "@/server/families";
import { acceptInvite, createInvite } from "@/server/invites";

/** Creates users and families for database tests, and cleans them all up afterwards. */
export function testWorld(prefix: string) {
  const run = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const userIds: string[] = [];

  const emailOf = (who: string) => `${who}-${run}@world.test`;

  async function newUser(who: string) {
    const user = await db.user.create({ data: { email: emailOf(who) } });
    userIds.push(user.id);
    return user.id;
  }

  /** A family with both partners joined. Returns [owner, partner] user ids. */
  async function couple(familyName = "Rivera family", year = 2027) {
    const owner = await newUser(`owner-${userIds.length}`);
    const partnerWho = `partner-${userIds.length}`;
    const partner = await newUser(partnerWho);
    await createFamily(owner, { familyName, yourName: "Daniel", currency: "USD", year });
    const { token } = await createInvite(owner, { email: emailOf(partnerWho) });
    await acceptInvite(partner, { token, yourName: "Maria" });
    const { familyId } = await db.membership.findUniqueOrThrow({ where: { userId: owner } });
    const budgetYear = await db.budgetYear.findFirstOrThrow({ where: { familyId } });
    return { owner, partner, familyId, budgetYearId: budgetYear.id };
  }

  async function cleanup() {
    await db.family.deleteMany({ where: { memberships: { some: { userId: { in: userIds } } } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  }

  return { emailOf, newUser, couple, cleanup };
}
