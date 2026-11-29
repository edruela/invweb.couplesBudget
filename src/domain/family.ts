/**
 * Family membership rules: at most two partners, the owner in slot A and one invited partner in
 * slot B. Pure functions; the database enforces the same limits with unique constraints.
 */

export type Role = "owner" | "partner";
export type Slot = "A" | "B";

export const MAX_PARTNERS = 2;
export const INVITE_TTL_DAYS = 7;

export const SUPPORTED_CURRENCIES = ["USD", "EUR", "GBP", "CAD", "MXN", "BRL"] as const;
export type Currency = (typeof SUPPORTED_CURRENCIES)[number];

export type FamilyRuleError =
  | "already_in_family"
  | "not_owner"
  | "family_full"
  | "invite_self"
  | "invite_not_found"
  | "invite_expired"
  | "invite_used"
  | "invite_wrong_email";

export type RuleResult = { ok: true } | { ok: false; error: FamilyRuleError };

const ok: RuleResult = { ok: true };
const fail = (error: FamilyRuleError): RuleResult => ({ ok: false, error });

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function nextFreeSlot(takenSlots: readonly Slot[]): Slot | null {
  if (!takenSlots.includes("A")) return "A";
  if (!takenSlots.includes("B")) return "B";
  return null;
}

export function canCreateFamily(input: { userHasFamily: boolean }): RuleResult {
  return input.userHasFamily ? fail("already_in_family") : ok;
}

export function canInvite(input: {
  role: Role;
  memberCount: number;
  inviterEmail: string;
  inviteeEmail: string;
}): RuleResult {
  if (input.role !== "owner") return fail("not_owner");
  if (input.memberCount >= MAX_PARTNERS) return fail("family_full");
  if (normalizeEmail(input.inviterEmail) === normalizeEmail(input.inviteeEmail)) {
    return fail("invite_self");
  }
  return ok;
}

export interface InviteSnapshot {
  email: string;
  expiresAt: Date;
  acceptedAt: Date | null;
}

/** Whether the signed-in user may accept this invite. */
export function canAcceptInvite(input: {
  invite: InviteSnapshot | null;
  now: Date;
  userEmail: string;
  userHasFamily: boolean;
  memberCount: number;
}): RuleResult {
  const { invite } = input;
  if (!invite) return fail("invite_not_found");
  if (invite.acceptedAt) return fail("invite_used");
  if (invite.expiresAt.getTime() <= input.now.getTime()) return fail("invite_expired");
  if (normalizeEmail(invite.email) !== normalizeEmail(input.userEmail)) {
    return fail("invite_wrong_email");
  }
  if (input.userHasFamily) return fail("already_in_family");
  if (input.memberCount >= MAX_PARTNERS) return fail("family_full");
  return ok;
}

export function inviteExpiry(now: Date): Date {
  return new Date(now.getTime() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000);
}
