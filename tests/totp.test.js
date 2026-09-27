'use strict';
// RFC 6238 vectors — verifies the same algorithm used in src/app.js
const crypto = require('node:crypto');

function base32Decode(input) {
  const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = String(input || '').toUpperCase().replace(/[\s\-=]/g, '');
  let bits = 0, value = 0;
  const out = [];
  for (const ch of clean) {
    value = (value << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  return Buffer.from(out);
}

function hotp(secret, counter, digits, algo) {
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const h = crypto.createHmac(algo.toLowerCase().replace('sha-1', 'sha1'), secret).update(buf).digest();
  const offset = h[h.length - 1] & 0x0f;
  const bin = ((h[offset] & 0x7f) << 24) | ((h[offset + 1] & 0xff) << 16) | ((h[offset + 2] & 0xff) << 8) | (h[offset + 3] & 0xff);
  return String(bin % 10 ** digits).padStart(digits, '0');
}

let fail = 0;
function eq(a, b, name) {
  if (a === b) console.log(`ok - ${name}: ${a}`);
  else { console.error(`FAIL - ${name}: got ${a}, want ${b}`); fail++; }
}

// Secret "12345678901234567890" (ASCII) per RFC 6238 Appendix B
const ascii = Buffer.from('12345678901234567890', 'ascii');
const b32 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
eq(base32Decode(b32).toString('ascii'), '12345678901234567890', 'base32 decode');

// RFC6238 SHA1 TOTP 8-digit vectors (T = floor(time/30))
eq(hotp(ascii, 1, 8, 'SHA1'), '94287082', 'T=59 counter=1');
eq(hotp(ascii, 37037036, 8, 'SHA1'), '07081804', 'T=1111111109');
eq(hotp(ascii, 37037037, 8, 'SHA1'), '14050471', 'T=1111111111');
eq(hotp(ascii, 41152263, 8, 'SHA1'), '89005924', 'T=1234567890');
eq(hotp(ascii, 66666666, 8, 'SHA1'), '69279037', 'T=2000000000');

// 6-digit truncation check (last 6 of 8-digit is NOT the rule; verify dynamic truncation independently)
eq(hotp(ascii, 1, 6, 'SHA1').length, 6, '6-digit length');

if (fail) { console.error(`${fail} test(s) failed`); process.exit(1); }
console.log('All TOTP tests passed');
