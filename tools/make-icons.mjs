// ---------------------------------------------------------------------------
// tools/make-icons.mjs — generates the PWA / Add-to-Home-Screen icons with no
// dependencies (pure Node zlib PNG encoder + hand-drawn 64x64 pixel art).
//
//   node tools/make-icons.mjs
//
// Outputs to icons/: icon-192.png, icon-512.png, icon-maskable-192.png,
// icon-maskable-512.png, apple-touch-icon.png (180, opaque), favicon-32.png.
// ---------------------------------------------------------------------------
import zlib from 'node:zlib';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'icons');
const G = 64; // virtual pixel-art grid

const C = {
  sky0: [9, 12, 34],
  sky1: [16, 20, 58],
  sky2: [30, 28, 84],
  sky3: [74, 48, 108],
  building: [10, 12, 32],
  asphalt: [32, 39, 79],
  asphaltDark: [23, 28, 60],
  shadow: [14, 17, 42],
  line: [255, 243, 214],
  frame: [255, 176, 58],
  frameDark: [142, 59, 18],
  orange: [255, 138, 42],
  cyan: [39, 211, 230],
  outline: [10, 12, 32],
  cream: [255, 243, 214],
  creamShade: [230, 210, 166],
  dark: [20, 16, 42],
};

function makeCanvas() {
  return new Array(G * G).fill(null);
}

function px(buf, x, y, col) {
  x = Math.round(x);
  y = Math.round(y);
  if (x < 0 || y < 0 || x >= G || y >= G) return;
  buf[y * G + x] = col;
}

function rect(buf, x0, y0, w, h, col) {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) px(buf, x, y, col);
}

function frac(v) {
  return v - Math.floor(v);
}

/**
 * Draw the icon on the 64x64 grid.
 *   maskable: full-bleed safe-zone layout (no border, smaller ball, no corners)
 *   opaque:   square opaque image (Apple touch icon; iOS applies its own mask)
 */
function drawIcon({ maskable = false, opaque = false } = {}) {
  const b = makeCanvas();

  // ---- background: dusk sky bands → asphalt pitch -------------------------
  for (let y = 0; y < G; y++) {
    for (let x = 0; x < G; x++) {
      let col;
      if (y < 12) col = C.sky0;
      else if (y < 23) col = C.sky1;
      else if (y < 32) col = C.sky2;
      else if (y < 39) col = C.sky3;
      else if (y < 42) col = C.building;
      else if (y < 56) col = C.asphalt;
      else col = C.asphaltDark;
      // dithered band transitions for a pixel-art gradient
      if (y === 11 && frac(x * 0.5 + y * 0.5) < 0.5) col = C.sky1;
      if (y === 22 && frac(x * 0.5 + y * 0.5) < 0.5) col = C.sky2;
      if (y === 31 && frac(x * 0.5 + y * 0.5) < 0.5) col = C.sky3;
      if (y === 38 && (x + y) % 2 === 0) col = C.building;
      if (y === 41 && (x + y) % 2 === 0) col = C.asphalt;
      px(b, x, y, col);
    }
  }
  // far fence posts / skyline blocks along the horizon
  for (const [bx, bw, bh] of [[4, 7, 7], [15, 5, 10], [44, 6, 9], [53, 8, 6]]) {
    rect(b, bx, 41 - bh, bw, bh, C.building);
    rect(b, bx + 1, 41 - bh + 2, 1, 1, C.sky3);
    rect(b, bx + 3, 41 - bh + 4, 1, 1, C.frame);
  }
  // asphalt speckles
  for (const [sx, sy] of [[8, 48], [12, 55], [50, 47], [56, 54], [20, 60], [43, 60], [6, 61], [58, 49]]) {
    px(b, sx, sy, C.asphaltDark);
  }

  // ---- pitch markings ------------------------------------------------------
  if (!maskable) {
    for (let x = 7; x <= 56; x++) {
      if (x > 25 && x < 39) continue; // gap under the ball
      px(b, x, 51, C.line);
    }
    rect(b, 6, 50, 2, 3, C.line);
    rect(b, 56, 50, 2, 3, C.line);
    rect(b, 31, 51, 2, 1, C.orange);
    rect(b, 31, 47, 2, 5, C.frameDark);
  }

  // ---- ball ----------------------------------------------------------------
  const cx = 32;
  const cy = maskable ? 31 : 28;
  const r = maskable ? 12.5 : 15.5;
  // ground shadow
  for (let y = 0; y < G; y++) {
    for (let x = 0; x < G; x++) {
      const ddx = (x + 0.5 - (cx + 2)) / (r * 1.15);
      const ddy = (y + 0.5 - (cy + r + 2.5)) / 3.4;
      if (ddx * ddx + ddy * ddy <= 1) px(b, x, y, C.shadow);
    }
  }
  // patches (five dark spots around the centre pentagon)
  const patches = [];
  for (let i = 0; i < 5; i++) {
    const a = (-90 + i * 72) * (Math.PI / 180);
    patches.push([cx + Math.cos(a) * r * 0.64, cy + Math.sin(a) * r * 0.64]);
  }
  for (let y = 0; y < G; y++) {
    for (let x = 0; x < G; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const d = Math.hypot(dx, dy);
      if (d > r + 1.7) continue;
      if (d > r) {
        px(b, x, y, C.outline); // outline
        continue;
      }
      let col = dx + dy > r * 0.42 ? C.creamShade : C.cream;
      // centre pentagon (diamond-ish pixel pentagon)
      if (Math.abs(dx) <= 4.2 && Math.abs(dy) <= 3.6 && Math.abs(dx) * 0.75 + Math.abs(dy) <= 4.6) {
        col = C.dark;
      } else {
        for (const [pcx, pcy] of patches) {
          if (Math.abs(dx - (pcx - cx)) + Math.abs(dy - (pcy - cy)) <= 2.15) {
            col = C.dark;
            break;
          }
        }
      }
      px(b, x, y, col);
    }
  }
  // tiny highlight pixel
  px(b, cx - r * 0.42, cy - r * 0.48, [255, 255, 255]);
  px(b, cx - r * 0.42 + 1, cy - r * 0.48, [255, 255, 255]);

  // ---- frame + corner accents ---------------------------------------------
  if (!maskable) {
    rect(b, 2, 2, 60, 2, C.frame);
    rect(b, 2, 60, 60, 2, C.frameDark);
    rect(b, 2, 2, 2, 60, C.frame);
    rect(b, 60, 2, 2, 60, C.frameDark);
    rect(b, 4, 4, 56, 1, C.sky0);
    rect(b, 4, 4, 1, 56, C.sky0);
  }
  // team colours bar at the bottom (kept inside the maskable safe zone)
  if (maskable) {
    rect(b, 20, 50, 10, 3, C.orange);
    rect(b, 34, 50, 10, 3, C.cyan);
  } else {
    rect(b, 8, 6, 8, 2, C.orange);
    rect(b, 48, 6, 8, 2, C.cyan);
  }

  // ---- rounded transparent corners for "any" icons ------------------------
  if (!maskable && !opaque) {
    const rad = 9;
    for (let y = 0; y < G; y++) {
      for (let x = 0; x < G; x++) {
        const qx = Math.max(rad, Math.min(G - rad, x + 0.5));
        const qy = Math.max(rad, Math.min(G - rad, y + 0.5));
        if (Math.hypot(x + 0.5 - qx, y + 0.5 - qy) > rad) b[y * G + x] = null;
      }
    }
  }
  return b;
}

// ----------------------------------------------------------------- PNG output
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}

function encodePng(grid, size) {
  // Nearest-neighbour rasterisation of the 64x64 grid to size x size RGBA.
  const raw = Buffer.alloc(size * (1 + size * 4));
  let o = 0;
  for (let y = 0; y < size; y++) {
    raw[o++] = 0; // filter: none
    const gy = Math.min(G - 1, Math.floor((y * G) / size));
    for (let x = 0; x < size; x++) {
      const gx = Math.min(G - 1, Math.floor((x * G) / size));
      const col = grid[gy * G + gx];
      if (!col) {
        raw[o++] = 0;
        raw[o++] = 0;
        raw[o++] = 0;
        raw[o++] = 0;
      } else {
        raw[o++] = col[0];
        raw[o++] = col[1];
        raw[o++] = col[2];
        raw[o++] = 255;
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const any = drawIcon({});
  const opaque = drawIcon({ opaque: true });
  const maskable = drawIcon({ maskable: true });
  const jobs = [
    ['icon-192.png', any, 192],
    ['icon-512.png', any, 512],
    ['icon-maskable-192.png', maskable, 192],
    ['icon-maskable-512.png', maskable, 512],
    ['apple-touch-icon.png', opaque, 180],
    ['favicon-32.png', opaque, 32],
  ];
  for (const [name, grid, size] of jobs) {
    const png = encodePng(grid, size);
    await writeFile(join(OUT, name), png);
    console.log(`wrote icons/${name} (${size}x${size}, ${png.length} bytes)`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
