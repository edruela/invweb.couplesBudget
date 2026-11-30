// Copies the README screenshots the landing page uses from docs/images/ to src/assets/landing/.
// The page imports them from there, so they are bundled into .next/static: the runtime image
// copies neither public/ nor docs/. Runs at the end of `npm run docs:screenshots`.
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";

const FROM = "docs/images";
const TO = "src/assets/landing";
const FILES = [
  "walkthrough.gif",
  "02-import-preview.png",
  "04-commitment.png",
  "05-board.png",
  "07-review.png",
  "08-final.png",
];

const missing = FILES.filter((f) => !existsSync(path.join(FROM, f)));
if (missing.length) {
  console.error(`Missing in ${FROM}: ${missing.join(", ")}. Run npm run docs:screenshots first.`);
  process.exit(1);
}
mkdirSync(TO, { recursive: true });
for (const f of FILES) copyFileSync(path.join(FROM, f), path.join(TO, f));
console.log(`Copied ${FILES.length} images to ${TO}`);
