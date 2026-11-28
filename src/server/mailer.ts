import "server-only";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createTransport } from "nodemailer";

export type MailKind = "signin" | "invite";

export interface Mail {
  kind: MailKind;
  to: string;
  subject: string;
  text: string;
  /** The link the email carries. Printed (and saved for tests) when no mail server is set. */
  link: string;
}

/**
 * Sends an email through EMAIL_SERVER. Without it (local development and tests) the link is
 * printed to the console, and also written to AUTH_DEV_LINK_DIR/<kind>-<email>.txt when set.
 */
export async function sendMail(mail: Mail): Promise<void> {
  const server = process.env.EMAIL_SERVER || undefined;
  const devDir = process.env.AUTH_DEV_LINK_DIR || undefined;

  if (server) {
    const result = await createTransport(server).sendMail({
      to: mail.to,
      from: process.env.EMAIL_FROM,
      subject: mail.subject,
      text: mail.text,
    });
    const failed = [...(result.rejected ?? []), ...(result.pending ?? [])].filter(Boolean);
    if (failed.length) throw new Error(`Email could not be sent to ${failed.join(", ")}`);
    return;
  }

  if (process.env.NODE_ENV === "production" && !devDir) {
    throw new Error("EMAIL_SERVER is not configured");
  }

  console.info(`\n[mail] ${mail.kind} link for ${mail.to}:\n${mail.link}\n`);
  if (devDir) {
    await mkdir(devDir, { recursive: true });
    await writeFile(
      path.join(devDir, `${mail.kind}-${encodeURIComponent(mail.to)}.txt`),
      mail.link,
      "utf8",
    );
  }
}
