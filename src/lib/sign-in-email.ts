import { z } from "zod";

const signInEmail = z.email().max(254);

/**
 * Normalises the email a sign-in link is sent to, for every path into Auth.js (the sign-in
 * form and a direct POST to /api/auth/signin/nodemailer). Like Auth.js's default it applies
 * NFKC (so a look-alike "@" becomes a real one), lowercases and trims; then it accepts only
 * one valid address of at most 254 characters, so nodemailer never gets a list or free text.
 */
export function normalizeSignInEmail(identifier: unknown): string {
  const email =
    typeof identifier === "string" ? identifier.normalize("NFKC").toLowerCase().trim() : "";
  if (!signInEmail.safeParse(email).success) throw new Error("Invalid email address.");
  return email;
}
