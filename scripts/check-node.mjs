// Stops early with a clear message when the active Node is older than the project needs.
import { readFileSync } from "node:fs";

const wanted = readFileSync(new URL("../.nvmrc", import.meta.url), "utf8").trim();
const [major, minor] = process.versions.node.split(".").map(Number);
const ok = major >= 24 || (major === 22 && minor >= 12);

if (!ok) {
  console.error(
    `\nThis project needs Node ${wanted} (22.12+ works too), but you're running ${process.version}.\n` +
      `Run \`nvm use\` in the project folder, then try again.\n`,
  );
  process.exit(1);
}
