import "server-only";
import NextAuth from "next-auth";
import Nodemailer from "next-auth/providers/nodemailer";
import { getTranslations } from "next-intl/server";
import { db } from "@/lib/db";
import { normalizeSignInEmail } from "@/lib/sign-in-email";
import { encryptedPrismaAdapter } from "@/server/auth-adapter";
import { sendMail } from "@/server/mailer";

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: encryptedPrismaAdapter(db),
  session: { strategy: "database" },
  providers: [
    Nodemailer({
      // Only used when EMAIL_SERVER is set; the placeholder satisfies the provider's check.
      server: process.env.EMAIL_SERVER || "smtp://localhost:25",
      from: process.env.EMAIL_FROM,
      // Also covers a direct POST to /api/auth/signin/nodemailer, which skips the form.
      normalizeIdentifier: normalizeSignInEmail,
      async sendVerificationRequest({ identifier, url }) {
        const t = await getTranslations("email.signIn");
        await sendMail({
          kind: "signin",
          to: identifier,
          subject: t("subject"),
          text: t("text", { url }),
          link: url,
        });
      },
    }),
  ],
  callbacks: {
    // Expose the user id: every service derives the family from it.
    session({ session, user }) {
      return { ...session, user: { ...session.user, id: user.id } };
    },
  },
  pages: {
    signIn: "/signin",
    verifyRequest: "/signin/check-email",
    error: "/signin",
  },
});
