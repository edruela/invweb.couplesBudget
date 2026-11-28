/**
 * Pulls the drawn text out of a PDF made by src/server/final-pdf.ts, for tests: inflates each
 * content stream and decodes the hex strings of its text operators (WinAnsi, close to Latin-1).
 * Returns one entry per drawn piece of text.
 */
import { inflateSync } from "node:zlib";

export function pdfText(bytes: Uint8Array): string[] {
  const raw = Buffer.from(bytes).toString("latin1");
  const texts: string[] = [];
  const streamPattern = /stream\r?\n/g;
  let match: RegExpExecArray | null;
  while ((match = streamPattern.exec(raw))) {
    const start = match.index + match[0].length;
    const end = raw.indexOf("endstream", start);
    if (end < 0) break;
    const data = Buffer.from(raw.slice(start, end), "latin1");
    let content: string;
    try {
      content = inflateSync(data).toString("latin1");
    } catch {
      content = data.toString("latin1");
    }
    for (const m of content.matchAll(/<([0-9A-Fa-f]*)>\s*Tj/g)) {
      texts.push(Buffer.from(m[1]!, "hex").toString("latin1"));
    }
    streamPattern.lastIndex = end + "endstream".length;
  }
  return texts;
}
