#!/usr/bin/env node
'use strict';
/* Keyring icon generator — pure Node, no deps.
   Outputs: build/icon-1024.png, build/icon.png, electron/tray-16.png, electron/tray-32.png
   Run: node tools/gen-icons.js && tools/mk-icns.sh */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const BUILD = path.join(ROOT, 'build');
const ELECTRON = path.join(ROOT, 'electron');

// ---------- PNG (RGBA, no interlace) ----------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

function encodePng(w, h, rgba) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // RGBA
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

// ---------- geometry (design space = 1024) ----------
function sdCircle(px, py, cx, cy, r) {
  return Math.hypot(px - cx, py - cy) - r;
}

function sdCapsule(px, py, ax, ay, bx, by, r) {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t)) - r;
}

function sdKeyhole(gx, gy) {
  // circle + vertical capsule = classic keyhole, centered on 512
  return Math.min(
    sdCircle(gx, gy, 512, 425, 148),
    sdCapsule(gx, gy, 512, 425, 512, 655, 92)
  );
}

function sdRoundBox(px, py, half, radius) {
  const qx = Math.abs(px) - half + radius;
  const qy = Math.abs(py) - half + radius;
  const mx = Math.max(qx, 0), my = Math.max(qy, 0);
  return Math.min(Math.max(qx, qy), 0) + Math.hypot(mx, my) - radius;
}

// brand gradient #4f8cff → #7c3aed along 135°
function gradientAt(gx, gy) {
  const t = Math.max(0, Math.min(1, (gx + gy) / 2048));
  return [
    Math.round(79 + (124 - 79) * t),
    Math.round(140 + (58 - 140) * t),
    Math.round(255 + (237 - 255) * t)
  ];
}

function coverage(predicate, x, y, ss) {
  let n = 0;
  for (let sy = 0; sy < ss; sy++) {
    for (let sx = 0; sx < ss; sx++) {
      if (predicate(x + (sx + 0.5) / ss, y + (sy + 0.5) / ss)) n++;
    }
  }
  return n / (ss * ss);
}

// ---------- renderers ----------
function renderLauncherIcon(size, ss = 4) {
  const buf = Buffer.alloc(size * size * 4);
  const c = size / 2;
  const BOX_HALF = (412 / 1024) * size;   // 824px squircle in 1024 canvas
  const BOX_R = (185 / 1024) * size;
  const GLYPH_SCALE = 0.84;                // glyph scale inside the box

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const box = coverage(
        (sx, sy) => sdRoundBox(sx - c, sy - c, BOX_HALF, BOX_R) < 0,
        x, y, ss
      );
      const glyph = coverage(
        (sx, sy) => {
          const gx = 512 + ((sx / size) * 1024 - 512) / GLYPH_SCALE;
          const gy = 512 + ((sy / size) * 1024 - 512) / GLYPH_SCALE;
          return sdKeyhole(gx, gy) < 0;
        },
        x, y, ss
      );
      const i = (y * size + x) * 4;
      const a = box;
      const [r0, g0, b0] = gradientAt((x / size) * 1024, (y / size) * 1024);
      // glyph (white) blended over gradient, then whole tile by box coverage
      const gr = Math.round(r0 + (255 - r0) * glyph);
      const gg = Math.round(g0 + (255 - g0) * glyph);
      const gb = Math.round(b0 + (255 - b0) * glyph);
      buf[i] = Math.round(gr * a);
      buf[i + 1] = Math.round(gg * a);
      buf[i + 2] = Math.round(gb * a);
      buf[i + 3] = Math.round(a * 255);
    }
  }
  return encodePng(size, size, buf);
}

function renderTrayGlyph(size, ss = 16) {
  // Template icon: black keyhole, transparent bg, sized for a 16pt menu bar
  const buf = Buffer.alloc(size * size * 4);
  const GLYPH_SCALE = 1.75; // glyph spans ~12.5px of 16px

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const a = coverage(
        (sx, sy) => {
          const gx = 512 + ((sx / size) * 1024 - 512) / GLYPH_SCALE;
          const gy = 512 + ((sy / size) * 1024 - 512) / GLYPH_SCALE;
          return sdKeyhole(gx, gy) < 0;
        },
        x, y, ss
      );
      const i = (y * size + x) * 4;
      buf[i] = 0;
      buf[i + 1] = 0;
      buf[i + 2] = 0;
      buf[i + 3] = Math.round(a * 255);
    }
  }
  return encodePng(size, size, buf);
}

// ---------- main ----------
fs.mkdirSync(BUILD, { recursive: true });
fs.mkdirSync(ELECTRON, { recursive: true });

const icon1024 = renderLauncherIcon(1024, 4);
fs.writeFileSync(path.join(BUILD, 'icon-1024.png'), icon1024);
fs.writeFileSync(path.join(BUILD, 'icon.png'), icon1024);
fs.writeFileSync(path.join(ELECTRON, 'tray-16.png'), renderTrayGlyph(16, 16));
fs.writeFileSync(path.join(ELECTRON, 'tray-32.png'), renderTrayGlyph(32, 16));

console.log('wrote build/icon-1024.png, build/icon.png, electron/tray-16.png, electron/tray-32.png');
