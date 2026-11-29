import { randomBytes } from "node:crypto";

let lastTime = 0;
let counter = 0;

/**
 * A new row id, generated in app code so it can go into an encrypted value's AAD before the row
 * is inserted (docs/encryption.md). Like Prisma's `cuid()`: 25 lowercase characters starting
 * with "c", and ids made later sort after earlier ones (time, then a per-process counter), so
 * "oldest first" with an id tie-break stays stable.
 */
export function newId(): string {
  const now = Date.now();
  if (now === lastTime) counter += 1;
  else {
    lastTime = now;
    counter = 0;
  }
  const time = now.toString(36).padStart(9, "0");
  const count = (counter % 36 ** 4).toString(36).padStart(4, "0");
  const random = Array.from(randomBytes(11), (b) => (b % 36).toString(36)).join("");
  return `c${time}${count}${random}`;
}
