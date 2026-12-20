/**
 * Generates `assets/icon.ico` (16, 32, 48, 64, 256 px PNG-in-ICO) matching the app's brand palette:
 * dark obsidian rounded square (#0b0f16), terracotta coral play emblem (#e8604c -> #ff8a70),
 * and gold audio-download bar (#f5b952).
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const ROOT = path.resolve(import.meta.dir, "..");
const OUTPUT_PATH = path.join(ROOT, "assets", "icon.ico");
const SIZES = [16, 32, 48, 64, 256] as const;

type RGBA = readonly [number, number, number, number];

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function roundedBoxSdf(x: number, y: number, halfW: number, halfH: number, radius: number): number {
  const dx = Math.abs(x) - (halfW - radius);
  const dy = Math.abs(y) - (halfH - radius);
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - radius;
}

function pointInTriangle(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): boolean {
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

/** Evaluates the icon design in normalized coordinates u, v in [-1, 1]. */
function sampleIcon(u: number, v: number): RGBA {
  const bgDist = roundedBoxSdf(u, v, 0.92, 0.92, 0.24);
  if (bgDist > 0) return [0, 0, 0, 0];

  // Subtle top-to-bottom obsidian card gradient (#141c2c -> #0b0f16)
  const bgT = (v + 1) * 0.5;
  let r = mix(0x16, 0x0b, bgT);
  let g = mix(0x1f, 0x0f, bgT);
  let b = mix(0x30, 0x16, bgT);

  // Subtle inner border ring (#2c3a57)
  if (bgDist > -0.055) {
    r = 0x2c;
    g = 0x3a;
    b = 0x57;
  }

  // Terracotta coral play triangle (slightly shifted up to leave room for the gold audio/download bar)
  const inPlay = pointInTriangle(u, v, -0.34, -0.52, -0.34, 0.24, 0.44, -0.14);
  if (inPlay) {
    const grad = Math.min(1, Math.max(0, (u + 0.34) / 0.78));
    r = mix(0xe8, 0xff, grad);
    g = mix(0x60, 0x8a, grad);
    b = mix(0x4c, 0x70, grad);
  }

  // Gold equalizer / download tray bar along the bottom (#f5b952)
  const barDist = roundedBoxSdf(u, v - 0.54, 0.48, 0.08, 0.05);
  if (barDist <= 0) {
    r = 0xf5;
    g = 0xb9;
    b = 0x52;
  }

  return [Math.round(r), Math.round(g), Math.round(b), 255];
}

function renderRgba(size: number): Uint8Array {
  const data = new Uint8Array(size * size * 4);
  const sub = 4; // 4x4 supersampling for crisp anti-aliasing at every size
  const invSamples = 1 / (sub * sub);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < sub; sy += 1) {
        for (let sx = 0; sx < sub; sx += 1) {
          const u = ((x + (sx + 0.5) / sub) / size) * 2 - 1;
          const v = ((y + (sy + 0.5) / sub) / size) * 2 - 1;
          const [sr, sg, sb, sa] = sampleIcon(u, v);
          r += sr * (sa / 255);
          g += sg * (sa / 255);
          b += sb * (sa / 255);
          a += sa;
        }
      }
      const alpha = a * invSamples;
      const idx = (y * size + x) * 4;
      if (alpha > 0) {
        const scale = 255 / alpha;
        data[idx] = Math.min(255, Math.round(r * invSamples * scale));
        data[idx + 1] = Math.min(255, Math.round(g * invSamples * scale));
        data[idx + 2] = Math.min(255, Math.round(b * invSamples * scale));
        data[idx + 3] = Math.min(255, Math.round(alpha));
      }
    }
  }
  return data;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, payload: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + payload.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, payload.length, false);
  for (let i = 0; i < 4; i += 1) chunk[4 + i] = type.charCodeAt(i);
  chunk.set(payload, 8);
  view.setUint32(8 + payload.length, crc32(chunk.subarray(4, 8 + payload.length)), false);
  return chunk;
}

function encodePng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; // filter type: None
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    pngChunk("IEND", new Uint8Array(0)),
  ];
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function encodeIco(
  frames: readonly { readonly size: number; readonly png: Uint8Array }[],
): Uint8Array {
  const headerSize = 6 + frames.length * 16;
  const totalSize = headerSize + frames.reduce((sum, frame) => sum + frame.png.length, 0);
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);

  view.setUint16(0, 0, true); // reserved
  view.setUint16(2, 1, true); // type = ICO
  view.setUint16(4, frames.length, true);

  let dataOffset = headerSize;
  frames.forEach((frame, index) => {
    const entryOffset = 6 + index * 16;
    out[entryOffset] = frame.size >= 256 ? 0 : frame.size;
    out[entryOffset + 1] = frame.size >= 256 ? 0 : frame.size;
    out[entryOffset + 2] = 0; // color palette
    out[entryOffset + 3] = 0; // reserved
    view.setUint16(entryOffset + 4, 1, true); // color planes
    view.setUint16(entryOffset + 6, 32, true); // bits per pixel
    view.setUint32(entryOffset + 8, frame.png.length, true);
    view.setUint32(entryOffset + 12, dataOffset, true);
    out.set(frame.png, dataOffset);
    dataOffset += frame.png.length;
  });

  return out;
}

const frames = SIZES.map((size) => ({ size, png: encodePng(size, size, renderRgba(size)) }));
fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
fs.writeFileSync(OUTPUT_PATH, encodeIco(frames));
console.log(
  `Generated ${path.relative(ROOT, OUTPUT_PATH)} (${(fs.statSync(OUTPUT_PATH).size / 1024).toFixed(1)} KB, sizes: ${SIZES.join("/")})`,
);
