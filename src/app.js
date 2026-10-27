'use strict';
/* Authenticator Desktop — renderer
   - TOTP (RFC 6238) via WebCrypto, offline
   - Encrypted persistence via Electron safeStorage (Keychain on macOS)
   - otpauth:// import/export, QR image import, QR export
*/

const $ = (s) => document.querySelector(s);
const listEl = $('#list');
const emptyState = $('#emptyState');
const searchInput = $('#searchInput');
const secondsLeftEl = $('#secondsLeft');
const ringFg = $('#ringFg');
const toastEl = $('#toast');

let accounts = []; // {id, issuer, account, secret, digits, period, algorithm}
let codes = new Map(); // id -> current code string
let toastTimer = null;
let codesHidden = false;

const EYE_ICONS = {
  off: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 5.1A9.9 9.9 0 0 1 12 5c5.5 0 9 4.5 10 7a13.2 13.2 0 0 1-2.5 3.8"/><path d="M6.4 6.7C4.3 8.1 3 10.2 3 12c0 2.5 4.5 7 9 7a9.8 9.8 0 0 0 4.3-1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>',
  open: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>'
};

function applyHideButton() {
  const btn = $('#hideBtn');
  if (!btn) return;
  btn.innerHTML = codesHidden ? EYE_ICONS.open : EYE_ICONS.off;
  btn.title = codesHidden ? 'Show codes — verify with Touch ID or PIN' : 'Hide codes';
  btn.setAttribute('aria-label', codesHidden ? 'Show codes' : 'Hide codes');
  btn.classList.toggle('active', codesHidden);
}

// ---------- card action icons ----------
const QR_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="3.5" width="7" height="7" rx="1"/><rect x="13.5" y="3.5" width="7" height="7" rx="1"/><rect x="3.5" y="13.5" width="7" height="7" rx="1"/><path d="M13.5 13.5h3v3h-3zM19.5 13.5h1v1h-1zM16.5 16.5h1v1h-1zM13.5 19.5h1v1h-1zM18.5 18.5h2v2h-2z"/></svg>';
const PENCIL_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19z"/><path d="M14.5 6.5l3 3"/></svg>';
const TRASH_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/><path d="M6.5 7l1 12a1.5 1.5 0 0 0 1.5 1.4h6a1.5 1.5 0 0 0 1.5-1.4l1-12"/><path d="M10 11v6M14 11v6"/></svg>';
const COPY_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';

function setCodesHidden(hidden) {
  codesHidden = !!hidden;
  applyHideButton();
  render();
}

const hasBridge = !!(window.auth && window.auth.loadAccounts);
const memFallback = { data: [] };

function toast(msg) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toastEl.hidden = true), 2200);
}

// ---------- theme (system default, light/dark overrides) ----------
const THEME_KEY = 'keyring-theme';
const THEME_ORDER = ['system', 'light', 'dark'];
const THEME_ICONS = {
  system: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="3" y="4.5" width="18" height="12.5" rx="2"/><path d="M9 20.5h6M12 17v3.5"/></svg>',
  light: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.3 5.3l1.7 1.7M17 17l1.7 1.7M18.7 5.3L17 7M7 17l-1.7 1.7"/></svg>',
  dark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M20.5 14.2A8.5 8.5 0 1 1 9.8 3.5a7 7 0 0 0 10.7 10.7z"/></svg>'
};
let themePref = 'system';

function currentThemePref() {
  try {
    const t = localStorage.getItem(THEME_KEY);
    return THEME_ORDER.includes(t) ? t : 'system';
  } catch {
    return 'system';
  }
}

function applyTheme(pref, { persist = true } = {}) {
  themePref = THEME_ORDER.includes(pref) ? pref : 'system';
  if (themePref === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = themePref;
  if (persist) {
    try {
      if (themePref === 'system') localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, themePref);
    } catch { /* ignore */ }
  }
  const btn = $('#themeBtn');
  if (btn) {
    btn.innerHTML = THEME_ICONS[themePref];
    const name = themePref[0].toUpperCase() + themePref.slice(1);
    btn.title = `Theme: ${name} — click to change`;
    btn.setAttribute('aria-label', `Theme: ${name}. Click to change.`);
  }
  if (hasBridge && window.auth.setTheme) window.auth.setTheme(themePref);
  if (typeof syncThemeSeg === 'function') syncThemeSeg();
}

$('#themeBtn').onclick = () => {
  const i = THEME_ORDER.indexOf(themePref);
  applyTheme(THEME_ORDER[(i + 1) % THEME_ORDER.length]);
};

// ---------- Base32 ----------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Decode(input) {
  const clean = String(input || '').toUpperCase().replace(/[\s\-=]/g, '');
  if (!clean) throw new Error('Secret is empty');
  if (!/^[A-Z2-7]+$/.test(clean)) throw new Error('Secret must be Base32 (A–Z, 2–7)');
  let bits = 0, value = 0;
  const out = [];
  for (const ch of clean) {
    value = (value << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

// ---------- TOTP ----------
function counterBuffer(counter) {
  const buf = new ArrayBuffer(8);
  const view = new DataView(buf);
  // counter can exceed 32 bits in theory; split high/low
  const hi = Math.floor(counter / 0x100000000);
  const lo = counter >>> 0;
  view.setUint32(0, hi);
  view.setUint32(4, lo);
  return buf;
}

const HASH_MAP = { SHA1: 'SHA-1', SHA256: 'SHA-256', SHA512: 'SHA-512' };

async function hotp(secretBytes, counter, digits, algorithm) {
  const algo = HASH_MAP[(algorithm || 'SHA1').toUpperCase()] || 'SHA-1';
  const key = await crypto.subtle.importKey('raw', secretBytes, { name: 'HMAC', hash: algo }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, counterBuffer(counter)));
  const offset = sig[sig.length - 1] & 0x0f;
  const bin =
    ((sig[offset] & 0x7f) << 24) |
    ((sig[offset + 1] & 0xff) << 16) |
    ((sig[offset + 2] & 0xff) << 8) |
    (sig[offset + 3] & 0xff);
  const mod = 10 ** digits;
  return String(bin % mod).padStart(digits, '0');
}

async function totpFor(acct, nowMs = Date.now()) {
  const period = acct.period || 30;
  const counter = Math.floor(nowMs / 1000 / period);
  const secretBytes = base32Decode(acct.secret);
  return hotp(secretBytes, counter, acct.digits || 6, acct.algorithm || 'SHA1');
}

function secondsRemaining(period = 30, nowMs = Date.now()) {
  const elapsed = Math.floor(nowMs / 1000) % period;
  return period - elapsed;
}

// ---------- otpauth URIs ----------
function parseOtpauthUri(uri) {
  const u = new URL(String(uri).trim());
  if (u.protocol !== 'otpauth:') throw new Error('Not an otpauth:// link');
  const type = u.hostname.toLowerCase(); // totp | hotp
  if (type !== 'totp') throw new Error(`Only totp is supported (got ${type})`);
  const label = decodeURIComponent(u.pathname.replace(/^\//, ''));
  let issuer = u.searchParams.get('issuer') || '';
  let account = label;
  if (label.includes(':')) {
    const [lIssuer, ...rest] = label.split(':');
    if (!issuer) issuer = lIssuer;
    account = rest.join(':');
  }
  const secret = (u.searchParams.get('secret') || '').replace(/\s/g, '');
  if (!secret) throw new Error('URI is missing secret=');
  base32Decode(secret); // validate
  return {
    id: crypto.randomUUID(),
    issuer: issuer || 'Unknown',
    account: account || '',
    secret,
    digits: parseInt(u.searchParams.get('digits') || '6', 10),
    period: parseInt(u.searchParams.get('period') || '30', 10),
    algorithm: (u.searchParams.get('algorithm') || 'SHA1').toUpperCase()
  };
}

function toOtpauthUri(a) {
  const label = encodeURIComponent(`${a.issuer || 'Unknown'}:${a.account || ''}`);
  const p = new URLSearchParams({
    secret: String(a.secret).replace(/\s/g, ''),
    issuer: a.issuer || 'Unknown',
    algorithm: (a.algorithm || 'SHA1').toUpperCase(),
    digits: String(a.digits || 6),
    period: String(a.period || 30)
  });
  return `otpauth://totp/${label}?${p.toString()}`;
}

// ---------- persistence ----------
async function loadAccounts() {
  if (hasBridge) {
    const res = await window.auth.loadAccounts();
    if (!res.ok) throw new Error(res.error || 'Load failed');
    return res.accounts || [];
  }
  try {
    return JSON.parse(localStorage.getItem('auth-accounts') || '[]');
  } catch {
    return memFallback.data;
  }
}

let saveTimer = null;
async function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      if (hasBridge) {
        const res = await window.auth.saveAccounts(accounts);
        if (!res.ok) throw new Error(res.error);
      } else {
        localStorage.setItem('auth-accounts', JSON.stringify(accounts));
      }
    } catch (e) {
      toast('Save failed: ' + e.message);
    }
  }, 150);
}

// ---------- rendering ----------
function avatarColor(issuer) {
  const palette = [
    ['#2563eb', '#5b21b6'], ['#047857', '#0e7490'], ['#b45309', '#9f1239'],
    ['#a21caf', '#6d28d9'], ['#0f766e', '#1d4ed8'], ['#c2410c', '#a16207']
  ];
  let h = 0;
  for (const c of String(issuer || '?')) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return palette[h % palette.length];
}

function formatCode(code) {
  if (code.length === 6) return `<span>${code.slice(0, 3)}</span><span class="sep"> </span><span>${code.slice(3)}</span>`;
  if (code.length === 8) return `<span>${code.slice(0, 4)}</span><span class="sep"> </span><span>${code.slice(4)}</span>`;
  return `<span>${code}</span>`;
}

function filteredAccounts() {
  const q = searchInput.value.trim().toLowerCase();
  if (!q) return accounts;
  return accounts.filter(
    (a) => `${a.issuer} ${a.account}`.toLowerCase().includes(q)
  );
}

function ringHtml(rem, period) {
  const C = 2 * Math.PI * 17; // r=17 in a 42 viewBox
  const frac = Math.max(0, Math.min(1, rem / period));
  const low = rem <= 7 ? ' low' : '';
  return `<div class="row-ring${low}"><svg viewBox="0 0 42 42" aria-hidden="true"><circle class="rr-bg" cx="21" cy="21" r="17"/><circle class="rr-fg" cx="21" cy="21" r="17" stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="${(C * (1 - frac)).toFixed(1)}"/></svg><span>${rem}</span></div>`;
}

function render() {
  const items = filteredAccounts();
  listEl.innerHTML = '';
  emptyState.classList.toggle('show', accounts.length === 0);

  for (const a of items) {
    const code = codesHidden ? '••••••' : (codes.get(a.id) || '••••••');
    const period = a.period || 30;
    const rem = secondsRemaining(period);
    const name = escapeHtml(a.issuer || 'Unknown');
    const el = document.createElement('div');
    el.className = 'card';
    el.innerHTML = `
      <div class="card-top">
        ${avatarHtml(a)}
        <div class="card-id">
          <div class="issuer">${name}</div>
          <div class="account">${escapeHtml(a.account || '')}</div>
        </div>
        <div class="card-actions">
          <button class="icon-btn sm" data-act="qr" title="Show QR" aria-label="Show QR for ${name}">${QR_ICON}</button>
          <button class="icon-btn sm" data-act="edit" title="Edit" aria-label="Edit ${name}">${PENCIL_ICON}</button>
          <button class="icon-btn sm danger" data-act="del" title="Delete" aria-label="Delete ${name}">${TRASH_ICON}</button>
        </div>
      </div>
      <div class="card-bottom">
        <div class="code">${formatCode(code)}</div>
        <div class="code-group">
          ${ringHtml(rem, period)}
          <button class="btn primary sm" data-act="copy" title="Copy code">${COPY_ICON}<span>Copy</span></button>
        </div>
      </div>`;
    el.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act]');
      const act = btn ? btn.dataset.act : 'copy';
      if (act === 'copy') copyCode(a);
      else if (act === 'qr') showQR(a);
      else if (act === 'edit') showEdit(a);
      else if (act === 'del') deleteAccount(a);
    });
    listEl.appendChild(el);
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------- account avatars (brand logos with monogram fallback) ----------
function normLogoKey(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function logoSlugFor(a) {
  const idx = window.KEYRING_LOGOS;
  if (!idx) return null;
  const issuer = (a && a.issuer) || '';
  const account = (a && a.account) || '';
  const raw = issuer || account;
  const direct = idx[normLogoKey(raw)];
  if (direct) return direct;
  // first word of issuer ("Facebook, Inc." → facebook)
  const word = String(raw).split(/[\s:(),./-]+/)[0];
  const byWord = idx[normLogoKey(word)];
  if (byWord) return byWord;
  // domain of account email ("you@github.com" → github)
  const at = String(account).lastIndexOf('@');
  if (at >= 0) {
    const domain = String(account).slice(at + 1).split('.')[0];
    const byDomain = idx[normLogoKey(domain)];
    if (byDomain) return byDomain;
  }
  return null;
}

function avatarHtml(a) {
  const slug = logoSlugFor(a);
  if (slug) {
    return `<div class="avatar logo" title="${escapeHtml(a.issuer || '')}"><img src="logos/${slug}.svg" alt="" /></div>`;
  }
  const [c1, c2] = avatarColor(a.issuer || a.account || '?');
  const letter = ((a.issuer || a.account || '?')[0] || '?').toUpperCase();
  return `<div class="avatar" style="background:linear-gradient(135deg,${c1},${c2})">${escapeHtml(letter)}</div>`;
}

async function refreshCodes() {
  const now = Date.now();
  await Promise.all(
    accounts.map(async (a) => {
      try {
        codes.set(a.id, await totpFor(a, now));
      } catch {
        codes.set(a.id, 'ERROR');
      }
    })
  );
  render();
  // header ring uses 30s default unless single period dominates; use min period
  const period = accounts.length ? Math.min(...accounts.map((a) => a.period || 30)) : 30;
  const rem = secondsRemaining(period, now);
  secondsLeftEl.textContent = rem;
  const C = 97.4;
  ringFg.style.strokeDashoffset = String(C * (1 - rem / period));
  ringFg.classList.toggle('low', rem <= 7);
}

// ---------- clipboard auto-clear ----------
let appSettings = { lockIdleMin: 5, clipboardClearSec: 15, openAtLogin: false, mode: 'advanced' };
let clipboardClearTimer = null;

async function loadAppSettings() {
  if (!hasBridge || !window.auth.settingsGet) return appSettings;
  try {
    const res = await window.auth.settingsGet();
    if (res && res.ok && res.settings) appSettings = { ...appSettings, ...res.settings };
  } catch { /* keep defaults */ }
  return appSettings;
}

function scheduleClipboardClear(copied) {
  const sec = Number(appSettings.clipboardClearSec) || 0;
  if (!(sec > 0)) return;
  clearTimeout(clipboardClearTimer);
  clipboardClearTimer = setTimeout(async () => {
    try {
      const now = await navigator.clipboard.readText();
      if (now === copied) await navigator.clipboard.writeText(' ');
    } catch { /* clipboard unavailable — leave it */ }
  }, sec * 1000);
}

// ---------- actions ----------
async function copyCode(a) {
  if (codesHidden) {
    toast('Codes are hidden — verify to show them');
    return;
  }
  const code = codes.get(a.id) || (await totpFor(a));
  const plain = code.replace(/\s/g, '');
  try {
    await navigator.clipboard.writeText(plain);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = plain;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  scheduleClipboardClear(plain);
  toast(`Copied ${plain}`);
}

function deleteAccount(a) {
  openSheet(`Delete ${a.issuer}?`, `
    <p class="muted">This removes <b>${escapeHtml(a.account || '')}</b> from this Mac. Make sure 2-step verification is disabled or moved first.</p>
    <div class="col">
      <button class="btn danger" id="confirmDel">Delete</button>
      <button class="btn" data-close-btn>Cancel</button>
    </div>`);
  $('#confirmDel').onclick = async () => {
    accounts = accounts.filter((x) => x.id !== a.id);
    codes.delete(a.id);
    await persist();
    closeSheets();
    refreshCodes();
    toast('Account deleted');
  };
  sheetOverlay.querySelector('[data-close-btn]').onclick = closeSheets;
}

async function showQR(a) {
  const uri = toOtpauthUri(a);
  openSheet(`${a.issuer} — QR`, `<div class="qr-wrap"><span class="muted">Generating…</span></div><div class="uri-box">${escapeHtml(uri)}</div>
    <div class="col"><button class="btn" data-close-btn>Done</button></div>`);
  sheetOverlay.querySelector('[data-close-btn]').onclick = closeSheets;
  if (hasBridge) {
    const res = await window.auth.generateQR(uri);
    const wrap = sheetOverlay.querySelector('.qr-wrap');
    if (res.ok) wrap.innerHTML = `<img alt="QR code" src="${res.dataUrl}" />`;
    else wrap.innerHTML = `<span class="muted">${escapeHtml(res.error)}</span>`;
  } else {
    sheetOverlay.querySelector('.qr-wrap').innerHTML = `<span class="muted">QR needs the desktop app (Electron) to render offline.</span>`;
  }
}

function showEdit(a) {
  openSheet(`Edit ${a.issuer}`, `
    <label>Issuer<input id="eIssuer" value="${escapeHtml(a.issuer || '')}" /></label>
    <label>Account<input id="eAccount" value="${escapeHtml(a.account || '')}" /></label>
    <label>Secret (Base32)<input id="eSecret" class="mono" value="${escapeHtml(a.secret || '')}" /></label>
    <div class="row2">
      <label>Digits<select id="eDigits">${[6, 7, 8].map((d) => `<option ${d === a.digits ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
      <label>Period<select id="ePeriod">${[30, 60].map((p) => `<option ${p === a.period ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
      <label>Algorithm<select id="eAlgo">${['SHA1', 'SHA256', 'SHA512'].map((x) => `<option ${x === (a.algorithm || 'SHA1') ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
    </div>
    <div class="error" id="editError" hidden></div>
    <div class="col">
      <button class="btn primary" id="editSave">Save</button>
      <button class="btn" data-close-btn>Cancel</button>
    </div>`);
  sheetOverlay.querySelector('[data-close-btn]').onclick = closeSheets;
  $('#editSave').onclick = async () => {
    const err = $('#editError');
    try {
      const secret = $('#eSecret').value.replace(/[\s\-]/g, '');
      base32Decode(secret);
      a.issuer = $('#eIssuer').value.trim() || 'Unknown';
      a.account = $('#eAccount').value.trim();
      a.secret = secret;
      a.digits = parseInt($('#eDigits').value, 10);
      a.period = parseInt($('#ePeriod').value, 10);
      a.algorithm = $('#eAlgo').value;
      await persist();
      closeSheets();
      refreshCodes();
      toast('Saved');
    } catch (e) {
      err.textContent = e.message;
      err.hidden = false;
    }
  };
}

// ---------- overlays ----------
const addOverlay = $('#addOverlay');
const sheetOverlay = $('#sheetOverlay');
const backupOverlay = $('#backupOverlay');
const reauthOverlay = $('#reauthOverlay');

function openOverlay(el) { el.hidden = false; }
function closeOverlay(el) { el.hidden = true; if (el === addOverlay && typeof stopCamera === 'function') stopCamera(); }
function closeSheets() { closeOverlay(sheetOverlay); }
function openSheet(title, html) {
  $('#sheetTitle').textContent = title;
  $('#sheetBody').innerHTML = html;
  openOverlay(sheetOverlay);
}

document.querySelectorAll('[data-close]').forEach((b) =>
  b.addEventListener('click', () => {
    closeOverlay(addOverlay);
    closeSheets();
    closeOverlay(backupOverlay);
    closeOverlay(reauthOverlay);
  })
);
[addOverlay, sheetOverlay, backupOverlay, reauthOverlay].forEach((el) =>
  el.addEventListener('click', (e) => {
    if (e.target === el) closeOverlay(el);
  })
);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!$('#viewSettings').hidden) {
      closeSettingsView();
      return;
    }
    closeOverlay(addOverlay);
    closeSheets();
    closeOverlay(backupOverlay);
    closeOverlay(reauthOverlay);
  }
});

// ---------- settings view (sidebar layout) ----------
const accountsView = $('#viewAccounts');
const settingsView = $('#viewSettings');

function setSettingsPane(pane) {
  const about = pane === 'about';
  $('#paneSettings').hidden = about;
  $('#paneAbout').hidden = !about;
  document.querySelectorAll('.nav-item').forEach((b) =>
    b.classList.toggle('active', b.dataset.nav === (about ? 'about' : 'settings')));
}

function openSettingsView(pane = 'settings') {
  fillSettingsForm();
  setSettingsPane(pane);
  accountsView.hidden = true;
  settingsView.hidden = false;
}

function closeSettingsView() {
  if (settingsView.hidden) return;
  settingsView.hidden = true;
  accountsView.hidden = false;
}

document.querySelectorAll('.nav-item').forEach((b) =>
  b.addEventListener('click', () => {
    if (b.dataset.nav === 'accounts') closeSettingsView();
    else openSettingsView(b.dataset.nav);
  })
);

// tabs
document.querySelectorAll('.tab').forEach((t) =>
  t.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((x) => x.classList.remove('active'));
    t.classList.add('active');
    document.querySelectorAll('.tabpane').forEach((p) => {
      p.hidden = p.dataset.pane !== t.dataset.tab;
    });
    if (t.dataset.tab !== 'qr' && typeof stopCamera === 'function') stopCamera();
  })
);

$('#addBtn').onclick = () => openOverlay(addOverlay);
$('#emptyAddBtn').onclick = () => openOverlay(addOverlay);
$('#exportBtn').onclick = () => openOverlay(backupOverlay);

// ---------- settings ----------
function syncThemeSeg() {
  document.querySelectorAll('#themeSeg button').forEach((b) =>
    b.classList.toggle('active', b.dataset.pref === themePref));
}

function fillSettingsForm() {
  $('#setLockIdle').value = String(appSettings.lockIdleMin);
  $('#setClipboardClear').value = String(appSettings.clipboardClearSec);
  $('#setOpenAtLogin').checked = !!appSettings.openAtLogin;
  syncThemeSeg();
  syncModeSeg();
}

async function persistSettings(patch) {
  const err = $('#settingsError');
  err.hidden = true;
  if (!hasBridge || !window.auth.settingsSet) return;
  try {
    const res = await window.auth.settingsSet(patch);
    if (res && res.ok) {
      appSettings = { ...appSettings, ...res.settings };
      fillSettingsForm();
      applyMode();
    } else {
      throw new Error((res && res.error) || 'Could not save settings');
    }
  } catch (e) {
    err.textContent = e.message;
    err.hidden = false;
  }
}

$('#settingsBtn').onclick = () => openSettingsView('settings');
document.querySelectorAll('#themeSeg button').forEach((b) =>
  b.addEventListener('click', () => applyTheme(b.dataset.pref)));

// ---------- interface mode (simple hides advanced controls) ----------
function syncModeSeg() {
  const mode = appSettings.mode === 'simple' ? 'simple' : 'advanced';
  document.querySelectorAll('#modeSeg button').forEach((b) =>
    b.classList.toggle('active', b.dataset.mode === mode));
}

function applyMode() {
  document.body.dataset.mode = appSettings.mode === 'simple' ? 'simple' : 'advanced';
  syncModeSeg();
}

document.querySelectorAll('#modeSeg button').forEach((b) =>
  b.addEventListener('click', () => persistSettings({ mode: b.dataset.mode })));
$('#setExportBtn').onclick = () => openOverlay(backupOverlay);
$('#setImportBtn').onclick = () => openOverlay(backupOverlay);
$('#lockNowBtn').onclick = async () => {
  if (!hasBridge || !window.auth.vaultLock) return toast('Browser preview — no vault');
  try {
    await window.auth.vaultLock();
  } catch {
    toast('Could not lock');
  }
};
$('#setLockIdle').onchange = (e) => persistSettings({ lockIdleMin: parseInt(e.target.value, 10) });
$('#setClipboardClear').onchange = (e) => persistSettings({ clipboardClearSec: parseInt(e.target.value, 10) });
$('#setOpenAtLogin').onchange = (e) => persistSettings({ openAtLogin: e.target.checked });
$('#copyAllBtn').onclick = async () => {
  if (codesHidden) {
    toast('Codes are hidden — verify to show them');
    return;
  }
  const items = filteredAccounts();
  if (!items.length) return toast('Nothing to copy');
  const lines = await Promise.all(items.map(async (a) => `${a.issuer} (${a.account}): ${await totpFor(a)}`));
  try {
    const text = lines.join('\n');
    await navigator.clipboard.writeText(text);
    scheduleClipboardClear(text);
    toast('Copied all visible codes');
  } catch {
    toast('Copy failed');
  }
};
searchInput.addEventListener('input', render);
$('#storePathBtn').onclick = async () => {
  if (!hasBridge) return toast('Browser preview — no file store');
  const { path } = await window.auth.storePath();
  try {
    await navigator.clipboard.writeText(path);
    toast('Storage path copied');
  } catch {
    toast(path);
  }
};

// manual add
$('#manualSave').onclick = async () => {
  const err = $('#manualError');
  err.hidden = true;
  try {
    const issuer = $('#fIssuer').value.trim() || 'Unknown';
    const account = $('#fAccount').value.trim();
    const secret = $('#fSecret').value.replace(/[\s\-]/g, '');
    if (!secret) throw new Error('Enter the secret from the service');
    base32Decode(secret);
    accounts.unshift({
      id: crypto.randomUUID(),
      issuer,
      account,
      secret,
      digits: parseInt($('#fDigits').value, 10),
      period: parseInt($('#fPeriod').value, 10),
      algorithm: $('#fAlgo').value
    });
    $('#fIssuer').value = $('#fAccount').value = $('#fSecret').value = '';
    await persist();
    closeOverlay(addOverlay);
    refreshCodes();
    toast('Account added');
  } catch (e) {
    err.textContent = e.message;
    err.hidden = false;
  }
};

// URI add
$('#uriSave').onclick = async () => {
  const err = $('#uriError');
  err.hidden = true;
  try {
    const acct = parseOtpauthUri($('#fUri').value);
    accounts.unshift(acct);
    $('#fUri').value = '';
    await persist();
    closeOverlay(addOverlay);
    refreshCodes();
    toast(`Added ${acct.issuer}`);
  } catch (e) {
    err.textContent = e.message;
    err.hidden = false;
  }
};

// QR image add
const dropZone = $('#dropZone');
const qrFile = $('#qrFile');

// ---------- camera QR scan ----------
const camBtn = $('#camBtn');
const camWrap = $('#camWrap');
const camVideo = $('#camVideo');
let camStream = null;
let camTimer = null;
let camBusy = false;

async function startCamera() {
  const err = $('#qrError');
  err.hidden = true;
  err.textContent = '';
  if (!hasBridge) {
    err.textContent = 'Camera scanning needs the desktop app — paste the otpauth:// URI instead.';
    err.hidden = false;
    return;
  }
  try {
    camStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false
    });
    camVideo.srcObject = camStream;
    // Unhide BEFORE play(): a display:none <video> never decodes frames
    // and play() hangs forever, which blocked the preview + scan loop.
    camWrap.hidden = false;
    camBtn.textContent = 'Stop camera';
    camVideo.play().catch(() => { /* scan loop tolerates paused/unready video */ });
    if (camTimer) clearInterval(camTimer);
    camTimer = setInterval(scanCameraFrame, 120);
  } catch (e) {
    err.textContent = 'Camera unavailable: ' + e.message;
    err.hidden = false;
    stopCamera();
  }
}

function stopCamera() {
  if (camTimer) { clearInterval(camTimer); camTimer = null; }
  if (camStream) {
    for (const t of camStream.getTracks()) t.stop();
    camStream = null;
  }
  camVideo.srcObject = null;
  camWrap.hidden = true;
  camBtn.textContent = 'Scan with camera';
  camBusy = false;
}

async function scanCameraFrame() {
  if (camBusy || !camStream || camVideo.readyState < 2) return;
  camBusy = true;
  try {
    const w = camVideo.videoWidth;
    const h = camVideo.videoHeight;
    if (!w || !h) return;
    const canvas = $('#qrCanvas');
    const scale = Math.min(1, 640 / Math.max(w, h));
    canvas.width = Math.max(1, Math.floor(w * scale));
    canvas.height = Math.max(1, Math.floor(h * scale));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(camVideo, 0, 0, canvas.width, canvas.height);
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const res = await window.auth.decodeQR({ data: Array.from(img.data), width: img.width, height: img.height });
    if (res.ok && res.text) {
      const acct = parseOtpauthUri(res.text);
      stopCamera();
      accounts.unshift(acct);
      await persist();
      closeOverlay(addOverlay);
      refreshCodes();
      toast(`Added ${acct.issuer}`);
    }
  } catch { /* no QR in frame — keep scanning */ }
  finally { camBusy = false; }
}

camBtn.onclick = () => {
  if (camStream) stopCamera();
  else startCamera();
};

// ---------- hide codes (reveal requires Touch ID / PIN) ----------
let reauthTouchBusy = false;

function revealCodes() {
  closeOverlay(reauthOverlay);
  setCodesHidden(false);
  toast('Codes shown');
}

async function openReauth() {
  setLockError($('#reauthError'), null);
  $('#reauthPin').value = '';
  openOverlay(reauthOverlay);
  let st = null;
  try { st = await window.auth.vaultStatus(); } catch { /* show PIN only */ }
  const canTouch = !!(st && st.touchId);
  $('#reauthTouchId').hidden = !canTouch;
  if (canTouch) setTimeout(() => doReauthTouchId({ auto: true }), 300);
  else setTimeout(() => $('#reauthPin').focus(), 60);
}

async function doReauthTouchId({ auto = false } = {}) {
  const btn = $('#reauthTouchId');
  if (!hasBridge || reauthTouchBusy || btn.hidden) return;
  reauthTouchBusy = true;
  const label = $('#reauthTouchIdLabel');
  const prev = label.textContent;
  label.textContent = 'Waiting for Touch ID…';
  btn.disabled = true;
  try {
    const res = await window.auth.reauthTouchId();
    if (res.ok) {
      revealCodes();
      return;
    }
    if (res.locked || res.wiped) {
      closeOverlay(reauthOverlay);
      return;
    }
    if (res.cancelled) {
      if (!auto) setLockError($('#reauthError'), 'Touch ID cancelled — enter your PIN.');
      return;
    }
    setLockError($('#reauthError'), res.error || 'Touch ID failed — enter your PIN.');
  } catch (e) {
    if (!auto) setLockError($('#reauthError'), e.message);
  } finally {
    reauthTouchBusy = false;
    btn.disabled = false;
    label.textContent = prev;
  }
}

$('#hideBtn').onclick = () => {
  if (!codesHidden) {
    setCodesHidden(true);
    toast('Codes hidden');
    return;
  }
  if (!hasBridge) {
    setCodesHidden(false);
    return;
  }
  openReauth();
};

$('#reauthTouchId').addEventListener('click', () => doReauthTouchId());

$('#reauthPinForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const pin = $('#reauthPin').value;
  setLockError($('#reauthError'), null);
  if (!/^\d{4,8}$/.test(pin)) {
    setLockError($('#reauthError'), 'Enter your 4–8 digit PIN.');
    return;
  }
  try {
    const res = await window.auth.reauthPin(pin);
    $('#reauthPin').value = '';
    if (res.ok) {
      revealCodes();
      return;
    }
    if (res.locked || res.wiped) {
      closeOverlay(reauthOverlay);
      return;
    }
    setLockError($('#reauthError'),
      `Incorrect PIN — ${res.attemptsLeft} attempt${res.attemptsLeft === 1 ? '' : 's'} left before all records are deleted.`);
    $('#reauthPin').focus();
  } catch (err) {
    setLockError($('#reauthError'), err.message);
  }
});

applyHideButton();

$('#pickFileBtn').onclick = (e) => {
  e.preventDefault();
  qrFile.click();
};
['dragover', 'dragenter'].forEach((ev) => dropZone.addEventListener(ev, (e) => {
  e.preventDefault();
  dropZone.classList.add('over');
}));
['dragleave', 'drop'].forEach((ev) => dropZone.addEventListener(ev, (e) => {
  e.preventDefault();
  dropZone.classList.remove('over');
}));
dropZone.addEventListener('drop', (e) => {
  const f = e.dataTransfer.files && e.dataTransfer.files[0];
  if (f) handleQRFile(f);
});
qrFile.addEventListener('change', () => {
  if (qrFile.files[0]) handleQRFile(qrFile.files[0]);
  qrFile.value = '';
});

async function handleQRFile(file) {
  const err = $('#qrError');
  err.hidden = true;
  try {
    if (!hasBridge) throw new Error('QR image import needs the desktop app — paste the otpauth:// URI instead.');
    const bmp = await createImageBitmap(file);
    const canvas = $('#qrCanvas');
    const scale = Math.min(1, 800 / Math.max(bmp.width, bmp.height));
    canvas.width = Math.floor(bmp.width * scale);
    canvas.height = Math.floor(bmp.height * scale);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const res = await window.auth.decodeQR({ data: Array.from(img.data), width: img.width, height: img.height });
    if (!res.ok) throw new Error(res.error);
    const acct = parseOtpauthUri(res.text);
    accounts.unshift(acct);
    await persist();
    closeOverlay(addOverlay);
    refreshCodes();
    toast(`Added ${acct.issuer}`);
  } catch (e) {
    err.textContent = e.message;
    err.hidden = false;
  }
}

// backup
$('#exportJsonBtn').onclick = () => {
  const blob = new Blob([JSON.stringify(accounts, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'authenticator-backup.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
$('#importJsonBtn').onclick = () => $('#importFile').click();
$('#importFile').addEventListener('change', async () => {
  const err = $('#backupError');
  err.hidden = true;
  try {
    const f = $('#importFile').files[0];
    if (!f) return;
    const arr = JSON.parse(await f.text());
    if (!Array.isArray(arr)) throw new Error('Invalid backup file');
    let n = 0;
    for (const item of arr) {
      if (!item.secret) continue;
      base32Decode(item.secret);
      accounts.push({
        id: item.id || crypto.randomUUID(),
        issuer: item.issuer || 'Unknown',
        account: item.account || '',
        secret: String(item.secret).replace(/\s/g, ''),
        digits: item.digits || 6,
        period: item.period || 30,
        algorithm: item.algorithm || 'SHA1'
      });
      n++;
    }
    await persist();
    closeOverlay(backupOverlay);
    refreshCodes();
    toast(`Imported ${n} account${n === 1 ? '' : 's'}`);
  } catch (e) {
    err.textContent = e.message;
    err.hidden = false;
  }
  $('#importFile').value = '';
});

// ---------- lock screen / vault ----------
const lockOverlay = $('#lockOverlay');
const lockPrompt = $('#lockPrompt');
const lockSetup = $('#lockSetup');
const lockError = $('#lockError');
const setupError = $('#setupError');
const lockHint = $('#lockHint');
const lockTitle = $('#lockTitle');
const lockSub = $('#lockSub');
const touchIdBtn = $('#touchIdBtn');
const touchIdLabel = $('#touchIdLabel');
let touchIdBusy = false;

function clearSensitiveView() {
  clearTimeout(saveTimer);
  saveTimer = null;
  accounts = [];
  codes.clear();
  searchInput.value = '';
  closeOverlay(addOverlay);
  closeSheets();
  closeOverlay(backupOverlay);
  closeOverlay(reauthOverlay);
  closeSettingsView();
  setCodesHidden(false);
  render();
}

function clearStaleLocal() {
  try { localStorage.removeItem('auth-accounts'); } catch { /* ignore */ }
}

function setLockError(el, msg) {
  if (msg) {
    el.textContent = msg;
    el.hidden = false;
  } else {
    el.textContent = '';
    el.hidden = true;
  }
}

function attemptsHint(st) {
  if (st && st.attempts > 0 && st.attemptsLeft > 0) {
    const left = st.attemptsLeft;
    return `${left} attempt${left === 1 ? '' : 's'} left before all records are deleted.`;
  }
  return 'All records are deleted after 6 failed attempts.';
}

function showLock(st) {
  const needSetup = !(st && st.pinSet);
  closeSettingsView();
  lockOverlay.hidden = false;
  clearSensitiveView();
  lockPrompt.hidden = needSetup;
  lockSetup.hidden = !needSetup;
  lockTitle.textContent = needSetup ? 'Set up Keyring' : 'Keyring is locked';
  lockSub.textContent = needSetup ? '' : 'Verify to open your codes.';
  setLockError(lockError, null);
  setLockError(setupError, null);
  lockHint.textContent = attemptsHint(st);
  if (needSetup) {
    setTimeout(() => $('#pinNew').focus(), 60);
    return;
  }
  if (st && st.touchId) {
    touchIdBtn.hidden = false;
    // Only auto-prompt while the window is actually on screen — prompting
    // while hidden to the menu bar feels like a phantom fingerprint request.
    if (st.windowVisible) {
      setTimeout(() => attemptTouchId({ auto: true }), 300);
    }
  } else {
    touchIdBtn.hidden = true;
  }
  setTimeout(() => $('#pinInput').focus(), 60);
}

function handleLockFailure(res, msg) {
  if (res.wiped) clearStaleLocal();
  lockHint.textContent = attemptsHint(res);
  setLockError(lockError, msg);
}

async function attemptTouchId({ auto = false } = {}) {
  if (!hasBridge || touchIdBusy || touchIdBtn.hidden) return;
  touchIdBusy = true;
  const prev = touchIdLabel.textContent;
  touchIdLabel.textContent = 'Waiting for Touch ID…';
  touchIdBtn.disabled = true;
  try {
    const res = await window.auth.vaultTouchId();
    if (res.ok) {
      await enterApp(res);
      return;
    }
    if (res.cancelled) {
      if (!auto) setLockError(lockError, 'Touch ID cancelled — enter your PIN.');
      return;
    }
    const msg = res.wiped
      ? 'Too many failed attempts — all records were deleted.'
      : `Touch ID failed — ${res.attemptsLeft} attempt${res.attemptsLeft === 1 ? '' : 's'} left before all records are deleted.`;
    handleLockFailure(res, msg);
  } catch (e) {
    if (!auto) setLockError(lockError, e.message);
  } finally {
    touchIdBusy = false;
    touchIdBtn.disabled = false;
    touchIdLabel.textContent = prev;
  }
}

async function enterApp(status) {
  lockOverlay.hidden = true;
  setLockError(lockError, null);
  setLockError(setupError, null);
  try {
    accounts = await loadAccounts();
  } catch (e) {
    toast('Could not load vault: ' + e.message);
    accounts = [];
  }
  await refreshCodes();
}

touchIdBtn.addEventListener('click', () => attemptTouchId());

$('#pinForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const pin = $('#pinInput').value;
  setLockError(lockError, null);
  if (!/^\d{4,8}$/.test(pin)) {
    setLockError(lockError, 'Enter your 4–8 digit PIN.');
    return;
  }
  try {
    const res = await window.auth.vaultVerifyPin(pin);
    $('#pinInput').value = '';
    if (res.ok) {
      await enterApp(res);
      return;
    }
    const msg = res.wiped
      ? 'Too many failed attempts — all records were deleted.'
      : `Incorrect PIN — ${res.attemptsLeft} attempt${res.attemptsLeft === 1 ? '' : 's'} left before all records are deleted.`;
    handleLockFailure(res, msg);
    $('#pinInput').focus();
  } catch (err) {
    setLockError(lockError, err.message);
  }
});

$('#pinCreate').addEventListener('click', async () => {
  const a = $('#pinNew').value;
  const b = $('#pinConfirm').value;
  setLockError(setupError, null);
  if (!/^\d{4,8}$/.test(a)) {
    setLockError(setupError, 'PIN must be 4–8 digits.');
    return;
  }
  if (a !== b) {
    setLockError(setupError, 'PINs do not match.');
    return;
  }
  try {
    const res = await window.auth.vaultSetupPin(a);
    if (!res.ok) {
      setLockError(setupError, res.error || 'Could not save PIN.');
      return;
    }
    $('#pinNew').value = $('#pinConfirm').value = '';
    await enterApp(res);
    toast('PIN created');
  } catch (err) {
    setLockError(setupError, err.message);
  }
});

// ---------- boot ----------
(async function boot() {
  applyTheme(currentThemePref(), { persist: false });
  await loadAppSettings();
  applyMode();

  if (!hasBridge) {
    $('#lockStatus').textContent = 'Browser preview — no vault';
    lockOverlay.hidden = true;
    try {
      accounts = await loadAccounts();
    } catch {
      accounts = [];
    }
    await refreshCodes();
    setInterval(refreshCodes, 1000);
    return;
  }

  window.auth.onVaultLocked(async () => {
    try {
      showLock(await window.auth.vaultStatus());
    } catch {
      showLock({ pinSet: true, attempts: 0, attemptsLeft: 6, touchId: false });
    }
  });

  // Reopened from the tray after an idle lock: auto-prompt now that it's visible.
  window.auth.onWindowShown(() => {
    if (lockOverlay.hidden || !lockSetup.hidden) return;
    window.auth.vaultStatus().then((s) => {
      if (s && !s.unlocked && s.touchId) attemptTouchId({ auto: true });
    }).catch(() => {});
  });

  let st = null;
  try {
    st = await window.auth.vaultStatus();
  } catch (e) {
    lockSub.textContent = 'Could not reach the vault — restart Keyring.';
  }

  if (st && st.unlocked) {
    await enterApp(st);
  } else {
    showLock(st || { pinSet: false, attempts: 0, attemptsLeft: 6, touchId: false });
  }

  setInterval(refreshCodes, 1000);
})();
