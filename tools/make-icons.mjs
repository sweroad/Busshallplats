// Ritar appikonerna som PNG utan beroenden: node tools/make-icons.mjs
// Samma motiv som icons/icon.svg (koordinater i en 512-ruta).

import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const BG = [0x0d, 0x15, 0x24];
const shapes = [
  // [typ, x, y, w, h, radie, färg]
  ['rect', 0, 0, 512, 512, 0, BG],
  ['rect', 56, 340, 400, 14, 7, [0xff, 0x3b, 0x5c]], // röda linjen
  ['rect', 136, 96, 240, 228, 40, [0xde, 0xe7, 0xf3]], // bussen
  ['rect', 160, 124, 192, 92, 14, [0x16, 0x23, 0x3a]], // vindrutan
  ['rect', 196, 104, 120, 10, 5, [0x19, 0xb5, 0xe6]], // linjeskylt
  ['circle', 180, 270, 0, 0, 18, [0xff, 0xd4, 0x3b]],
  ['circle', 332, 270, 0, 0, 18, [0xff, 0xd4, 0x3b]],
  ['rect', 152, 312, 48, 40, 10, [0xde, 0xe7, 0xf3]], // hjul/fötter
  ['rect', 312, 312, 48, 40, 10, [0xde, 0xe7, 0xf3]],
];

function inside(s, x, y) {
  const [type, sx, sy, w, h, r] = s;
  if (type === 'circle') return (x - sx) ** 2 + (y - sy) ** 2 <= r * r;
  if (x < sx || y < sy || x > sx + w || y > sy + h) return false;
  const cx = Math.min(Math.max(x, sx + r), sx + w - r);
  const cy = Math.min(Math.max(y, sy + r), sy + h - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

function render(size) {
  const ss = 4;
  const px = Buffer.alloc(size * size * 3);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0;
      for (let j = 0; j < ss; j++) {
        for (let i = 0; i < ss; i++) {
          const u = ((x + (i + 0.5) / ss) / size) * 512;
          const v = ((y + (j + 0.5) / ss) / size) * 512 - 32; // motivet centrerat
          let c = BG;
          for (const s of shapes) if (inside(s, u, v)) c = s[6];
          r += c[0]; g += c[1]; b += c[2];
        }
      }
      const o = (y * size + x) * 3;
      px[o] = r / ss / ss; px[o + 1] = g / ss / ss; px[o + 2] = b / ss / ss;
    }
  }
  return png(size, px);
}

function png(size, rgb) {
  const raw = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) rgb.copy(raw, y * (size * 3 + 1) + 1, y * size * 3, (y + 1) * size * 3);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function crc32(buf) {
  let c = ~0;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

const dir = new URL('../icons/', import.meta.url);
mkdirSync(dir, { recursive: true });
for (const [name, size] of [['apple-touch-icon.png', 180], ['icon-192.png', 192], ['icon-512.png', 512]]) {
  writeFileSync(new URL(name, dir), render(size));
}
