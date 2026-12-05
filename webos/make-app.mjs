// Assembles the webOS app folder (webos/app) from the web build (web/dist).
// Run `npm run build` in ../web first, then: node make-app.mjs
// Package it with LG's CLI:  ares-package app -o out   (see README.md)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, '..', 'web', 'dist');
const out = path.join(here, 'app');
if (!fs.existsSync(path.join(dist, 'index.html'))) throw new Error('web/dist not found: run "npm run build" in ../web');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const f of fs.readdirSync(dist)) fs.copyFileSync(path.join(dist, f), path.join(out, f));

/* ---------- minimal PNG writer (RGBA) ---------- */
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const t = Buffer.from(type); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, crc]); };
function png(w, h, px) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; px.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/* ---------- the Aurora mark: purple→blue gradient with a white "A" ---------- */
const inPoly = (x, y, p) => { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > y) !== (p[j][1] > y) && x < ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c; return c; };
const outer = [[0.5, 0.2], [0.78, 0.8], [0.66, 0.8], [0.595, 0.64], [0.405, 0.64], [0.34, 0.8], [0.22, 0.8]];
const hole = [[0.5, 0.36], [0.56, 0.54], [0.44, 0.54]];
function icon(size, rounded) {
  const px = Buffer.alloc(size * size * 4), ss = 3;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
      const u = (x + (sx + 0.5) / ss) / size, v = (y + (sy + 0.5) / ss) / size;
      const rad = rounded ? 0.22 : 0, cx = Math.min(Math.max(u, rad), 1 - rad), cy = Math.min(Math.max(v, rad), 1 - rad);
      if ((u - cx) ** 2 + (v - cy) ** 2 > rad * rad) continue;               // outside the rounded square
      const t = (u + v) / 2;
      let cr = 42 + (11 - 42) * t, cg = 26 + (74 - 26) * t, cb = 94 + (102 - 94) * t;
      if (inPoly(u, v, outer) && !inPoly(u, v, hole)) { cr = cg = cb = 255; }
      r += cr; g += cg; b += cb; a += 255;
    }
    const n = ss * ss, o = (y * size + x) * 4;
    px[o] = Math.round(r / n); px[o + 1] = Math.round(g / n); px[o + 2] = Math.round(b / n); px[o + 3] = Math.round(a / n);
  }
  return png(size, size, px);
}
fs.writeFileSync(path.join(out, 'icon.png'), icon(80, true));
fs.writeFileSync(path.join(out, 'largeIcon.png'), icon(130, true));

// Launch splash: deep gradient 1920x1080 (shown while the app starts).
{
  const w = 1920, h = 1080, px = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4, d1 = Math.hypot(x - w * 0.2, y - h * 0.3) / w, d2 = Math.hypot(x - w * 0.8, y - h * 0.7) / w;
    const p = Math.max(0, 1 - d1 * 2.2) * 0.45, q = Math.max(0, 1 - d2 * 2.2) * 0.38;
    px[o] = Math.min(255, 4 + p * 124); px[o + 1] = Math.min(255, 4 + p * 92 + q * 170); px[o + 2] = Math.min(255, 8 + p * 255 + q * 255); px[o + 3] = 255;
  }
  fs.writeFileSync(path.join(out, 'splash.png'), png(w, h, px));
}

/* ---------- appinfo.json ---------- */
const appinfo = {
  id: 'tv.aurora.app',
  version: '1.0.0',
  vendor: 'Aurora',
  type: 'web',
  main: 'index.html',
  title: 'Aurora',
  icon: 'icon.png',
  largeIcon: 'largeIcon.png',
  bgImage: 'splash.png',
  resolution: '1920x1080',
  disableBackHistoryAPI: true,
  uiRevision: 2,
  requiredACG: [],
};
fs.writeFileSync(path.join(out, 'appinfo.json'), JSON.stringify(appinfo, null, 2));
console.log('webOS app folder ready:', out, '\n ', fs.readdirSync(out).join(', '));
