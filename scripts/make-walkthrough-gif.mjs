// Builds docs/images/walkthrough.gif from the desktop screenshots that
// docs/screenshots/capture.spec.ts saves (run by `npm run docs:screenshots`).
// Pure JavaScript (pngjs + gifenc): no ffmpeg needed.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import gifenc from "gifenc";
import { PNG } from "pngjs";

const { GIFEncoder, quantize, applyPalette } = gifenc;

const DIR = "docs/images";
const WIDTH = 960; // frames are scaled down from 1280 px to keep the GIF small
const FRAME_MS = 2200;

// The journey, in order. The phone screenshot has another size, so it's not a frame.
const FRAMES = [
  "01-sign-in",
  "02-import-preview",
  "03-dashboard",
  "04-commitment",
  "05-board",
  "07-review",
  "08-final",
];

/** Area-average downscale of RGBA pixels (good enough for UI screenshots). */
function resize(src, sw, sh, dw) {
  const dh = Math.round((sh * dw) / sw);
  const out = new Uint8Array(dw * dh * 4);
  const fx = sw / dw;
  const fy = sh / dh;
  for (let y = 0; y < dh; y++) {
    const y0 = Math.floor(y * fy);
    const y1 = Math.max(y0 + 1, Math.floor((y + 1) * fy));
    for (let x = 0; x < dw; x++) {
      const x0 = Math.floor(x * fx);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * fx));
      const sum = [0, 0, 0, 0];
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          const i = (sy * sw + sx) * 4;
          for (let c = 0; c < 4; c++) sum[c] += src[i + c];
        }
      }
      const n = (y1 - y0) * (x1 - x0);
      const o = (y * dw + x) * 4;
      for (let c = 0; c < 4; c++) out[o + c] = Math.round(sum[c] / n);
    }
  }
  return { data: out, width: dw, height: dh };
}

const gif = GIFEncoder();
let size;
for (const name of FRAMES) {
  const png = PNG.sync.read(readFileSync(path.join(DIR, `${name}.png`)));
  const frame = resize(png.data, png.width, png.height, WIDTH);
  size ??= `${frame.width}x${frame.height}`;
  if (size !== `${frame.width}x${frame.height}`) {
    throw new Error(`${name}.png has another size than the first frame`);
  }
  const palette = quantize(frame.data, 256);
  const index = applyPalette(frame.data, palette);
  gif.writeFrame(index, frame.width, frame.height, { palette, delay: FRAME_MS });
}
gif.finish();
const out = path.join(DIR, "walkthrough.gif");
writeFileSync(out, gif.bytes());
console.log(
  `Wrote ${out} (${FRAMES.length} frames, ${size}, ${Math.round(gif.bytes().length / 1024)} KB)`,
);
