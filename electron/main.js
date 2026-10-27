const { app, BrowserWindow, ipcMain, safeStorage, shell, Tray, Menu, nativeTheme, systemPreferences, nativeImage, session, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const PRODUCT = 'Keyring';
const MAX_ATTEMPTS = 6;
const DARK_BG = '#0a1730';
const LIGHT_BG = '#eef3fd';

// Stable identity + data location, same for dev and packaged builds
// (KEYRING_USER_DATA / KEYRING_NO_TOUCHID are test-only overrides)
app.setName(PRODUCT);
const USER_DATA_DIR = process.env.KEYRING_USER_DATA || path.join(app.getPath('appData'), PRODUCT);
app.setPath('userData', USER_DATA_DIR);

const STORE_FILE = path.join(USER_DATA_DIR, 'auth-store.enc');
const KEY_FILE = path.join(USER_DATA_DIR, 'vault.key');
const AUTH_FILE = path.join(USER_DATA_DIR, 'vault-auth.json');
const SETTINGS_FILE = path.join(USER_DATA_DIR, 'settings.json');

let mainWindow = null;
let tray = null;
let vaultUnlocked = false;
let isQuitting = false;
let lockIdleTimer = null;

// ---------- app settings ----------
const SETTINGS_DEFAULTS = {
  lockIdleMin: 5,        // minutes hidden before auto-lock; 0 = never
  clipboardClearSec: 15, // seconds before copied codes are wiped; 0 = off
  openAtLogin: false,
  mode: 'advanced'       // 'simple' | 'advanced'
};
let appSettings = null;

// ---------- clipboard auto-clear ----------
// Runs here, not in the renderer: Chromium refuses navigator.clipboard while
// the window is unfocused, which is exactly when the timer fires (the user has
// switched apps to paste).
let clipboardClearTimer = null;
let clipboardCopied = null;

function clearCopiedSecret() {
  clearTimeout(clipboardClearTimer);
  clipboardClearTimer = null;
  // Leave the clipboard alone if the user has copied something else since.
  if (clipboardCopied !== null && clipboard.readText() === clipboardCopied) clipboard.clear();
  clipboardCopied = null;
}

function copySecret(text) {
  clearTimeout(clipboardClearTimer);
  clipboardClearTimer = null;
  clipboard.writeText(text);
  clipboardCopied = text;
  const sec = Number(loadSettings().clipboardClearSec) || 0;
  if (sec > 0) clipboardClearTimer = setTimeout(clearCopiedSecret, sec * 1000);
  else clipboardCopied = null;
}

function loadSettings() {
  if (appSettings) return appSettings;
  try {
    appSettings = { ...SETTINGS_DEFAULTS, ...JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) };
  } catch {
    appSettings = { ...SETTINGS_DEFAULTS };
  }
  return appSettings;
}

function saveSettings(patch) {
  const prev = loadSettings();
  const next = { ...prev, ...patch };
  appSettings = next;
  try {
    fs.mkdirSync(USER_DATA_DIR, { recursive: true });
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(next, null, 2));
  } catch (err) {
    console.error('settings save failed', err);
  }
  if (patch && 'openAtLogin' in patch) applyLoginItem(!!patch.openAtLogin !== !!prev.openAtLogin);
  if (patch && 'lockIdleMin' in patch && lockIdleTimer) {
    cancelIdleLock();
    if (vaultUnlocked) scheduleIdleLock();
  }
  return next;
}

function lockIdleMs() {
  // Test override wins over settings
  if (process.env.KEYRING_LOCK_IDLE_MS !== undefined) {
    return parseInt(process.env.KEYRING_LOCK_IDLE_MS, 10);
  }
  const min = Number(loadSettings().lockIdleMin);
  return Number.isFinite(min) && min > 0 ? min * 60000 : 0;
}

function applyLoginItem(changed = false) {
  const open = !!loadSettings().openAtLogin;
  // Dev/ununsigned Electron can't touch login items — only poke it when
  // needed (enabled in settings, or the user just toggled the switch).
  if (!open && !changed) return;
  try {
    app.setLoginItemSettings({
      openAtLogin: open,
      path: process.execPath
    });
  } catch (err) {
    console.error('setLoginItemSettings failed', err);
  }
}

// ---------- store (v2: AES-256-GCM + local key; portable across app identities) ----------
function getStorePath() {
  return STORE_FILE;
}

function readStoreRaw() {
  try {
    if (!fs.existsSync(STORE_FILE)) return null;
    return fs.readFileSync(STORE_FILE);
  } catch {
    return null;
  }
}

function loadKey() {
  try {
    const k = fs.readFileSync(KEY_FILE);
    if (k.length === 32) return k;
  } catch { /* create below */ }
  const k = crypto.randomBytes(32);
  fs.mkdirSync(USER_DATA_DIR, { recursive: true });
  fs.writeFileSync(KEY_FILE, k, { mode: 0o600 });
  return k;
}

function encryptToV2(accounts) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', loadKey(), iv);
  const ct = Buffer.concat([cipher.update(JSON.stringify(accounts || []), 'utf8'), cipher.final()]);
  const payload = Buffer.concat([iv, cipher.getAuthTag(), ct]);
  fs.mkdirSync(USER_DATA_DIR, { recursive: true });
  fs.writeFileSync(STORE_FILE, 'v2:' + payload.toString('base64'));
}

function decryptV2(raw) {
  const payload = Buffer.from(String(raw).slice(3), 'base64');
  if (payload.length < 29) throw new Error('vault data truncated');
  const iv = payload.subarray(0, 12);
  const tag = payload.subarray(12, 28);
  const ct = payload.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', loadKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
}

// Legacy stores were encrypted with safeStorage, whose keychain key is scoped to
// the app name (and code identity). Try current name, then historical names.
function decryptLegacy(raw) {
  const head = raw.subarray(0, 3).toString('latin1');
  if (head !== 'v10' && head !== 'v11') return raw.toString('utf8');
  const restore = app.getName();
  try {
    try {
      return safeStorage.decryptString(raw);
    } catch { /* try historical names */ }
    for (const name of ['authenticator-desktop', 'Authenticator']) {
      if (name === restore) continue;
      try {
        app.setName(name);
        return safeStorage.decryptString(raw);
      } catch { /* next */ }
      finally {
        app.setName(restore);
      }
    }
  } finally {
    app.setName(restore);
  }
  throw new Error('Could not decrypt vault (old Keychain key unavailable)');
}

function loadStoreAccounts() {
  const raw = readStoreRaw();
  if (!raw) return [];
  if (raw.subarray(0, 3).toString('latin1') === 'v2:') {
    return JSON.parse(decryptV2(raw));
  }
  const accounts = JSON.parse(decryptLegacy(raw));
  encryptToV2(accounts); // one-time upgrade to portable format
  console.log('store upgraded to v2 (AES-256-GCM)');
  return accounts;
}

function migrateStore() {
  if (process.env.KEYRING_USER_DATA) return;
  if (fs.existsSync(STORE_FILE)) return;
  const candidates = [
    path.join(app.getPath('appData'), 'Authenticator', 'auth-store.enc'),
    path.join(app.getPath('appData'), 'authenticator-desktop', 'auth-store.enc')
  ];
  for (const src of candidates) {
    if (!fs.existsSync(src)) continue;
    try {
      fs.mkdirSync(USER_DATA_DIR, { recursive: true });
      fs.copyFileSync(src, STORE_FILE);
      console.log(`migrated store from ${src}`);
      return;
    } catch (err) {
      console.error('store migration failed', err);
    }
  }
}

// ---------- vault (PIN + Touch ID) ----------
function readAuth() {
  try {
    return JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8'));
  } catch {
    return null;
  }
}

function writeAuth(obj) {
  fs.mkdirSync(USER_DATA_DIR, { recursive: true });
  fs.writeFileSync(AUTH_FILE, JSON.stringify(obj));
}

function isPinSet() {
  const a = readAuth();
  return !!(a && a.hash);
}

function hashPin(pin, saltHex) {
  return crypto.scryptSync(String(pin), Buffer.from(saltHex, 'hex'), 32).toString('hex');
}

function verifyPin(pin) {
  const a = readAuth();
  if (!a || !a.hash || !a.salt) return false;
  const expected = Buffer.from(a.hash, 'hex');
  const actual = Buffer.from(hashPin(pin, a.salt), 'hex');
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

function wipeRecords() {
  for (const f of [STORE_FILE, STORE_FILE + '.bak']) {
    try { fs.rmSync(f, { force: true }); } catch { /* ignore */ }
  }
  console.warn('vault: records erased after repeated failed unlock attempts');
}

function recordFailure() {
  const a = readAuth() || {};
  a.attempts = (a.attempts || 0) + 1;
  let wiped = false;
  if (a.attempts >= MAX_ATTEMPTS) {
    wipeRecords();
    a.attempts = 0;
    wiped = true;
  }
  writeAuth(a);
  return { attempts: a.attempts, attemptsLeft: MAX_ATTEMPTS - a.attempts, wiped };
}

function resetFailures() {
  const a = readAuth();
  if (a && a.attempts) {
    a.attempts = 0;
    writeAuth(a);
  }
}

function touchIdAvailable() {
  if (process.env.KEYRING_NO_TOUCHID) return false;
  try { return systemPreferences.canPromptTouchID(); } catch { return false; }
}

function vaultStatus() {
  const a = readAuth();
  const attempts = (a && a.attempts) || 0;
  return {
    pinSet: !!(a && a.hash),
    attempts,
    attemptsLeft: MAX_ATTEMPTS - attempts,
    touchId: touchIdAvailable(),
    unlocked: vaultUnlocked,
    windowVisible: !!(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible())
  };
}

function unlockVault() {
  vaultUnlocked = true;
  resetFailures();
}

function lockVault(reason) {
  vaultUnlocked = false;
  cancelIdleLock();
  for (const w of BrowserWindow.getAllWindows()) {
    try { w.webContents.send('vault-locked', reason || 'locked'); } catch { /* ignore */ }
  }
}

function scheduleIdleLock() {
  const ms = lockIdleMs();
  if (lockIdleTimer || !vaultUnlocked || !(ms > 0)) return;
  lockIdleTimer = setTimeout(() => {
    lockIdleTimer = null;
    lockVault('idle');
  }, ms);
}

function cancelIdleLock() {
  if (lockIdleTimer) {
    clearTimeout(lockIdleTimer);
    lockIdleTimer = null;
  }
}

function notifyWindowShown() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    try { mainWindow.webContents.send('window-shown'); } catch { /* ignore */ }
  }
}

// ---------- theme ----------
function applyWindowBackgrounds() {
  const bg = nativeTheme.shouldUseDarkColors ? DARK_BG : LIGHT_BG;
  for (const w of BrowserWindow.getAllWindows()) {
    try { w.setBackgroundColor(bg); } catch { /* ignore */ }
  }
}

// ---------- window / tray ----------
function createWindow() {
  const win = new BrowserWindow({
    width: 640,
    height: 800,
    minWidth: 440,
    minHeight: 640,
    title: PRODUCT,
    ...(process.env.KEYRING_NO_VIBRANCY ? {} : {
      vibrancy: 'sidebar',
      visualEffectState: 'active'
    }),
    trafficLightPosition: { x: 14, y: 14 },
    titleBarStyle: 'hiddenInset',
    backgroundColor: nativeTheme.shouldUseDarkColors ? DARK_BG : LIGHT_BG,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow = win;
  win.loadFile(path.join(__dirname, '../src/index.html'));

  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  // Close (red button / Cmd+W) hides to the menu bar instead of destroying the
  // window — the tray icon stays up until an explicit Quit. Hiding does NOT
  // lock: the vault only idle-locks after LOCK_IDLE_MS hidden (or Lock Now).
  win.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      if (!win.isDestroyed()) win.hide();
    }
  });

  // macOS 26 + Electron 33 can drop native hide/show events, so arm/cancel
  // the idle timer from an isVisible() poll as well as from events.
  win.on('hide', scheduleIdleLock);
  win.on('minimize', scheduleIdleLock);
  win.on('show', cancelIdleLock);
  win.on('restore', cancelIdleLock);
  win.on('focus', cancelIdleLock);
  const visPoll = setInterval(() => {
    if (win.isDestroyed()) {
      clearInterval(visPoll);
      return;
    }
    if (win.isVisible()) cancelIdleLock();
    else scheduleIdleLock();
  }, 250);
  win.on('closed', () => {
    clearInterval(visPoll);
    if (mainWindow === win) mainWindow = null;
    lockVault('closed');
  });
}

function toggleWindow() {
  if (!mainWindow) {
    createWindow();
    return;
  }
  if (mainWindow.isVisible() && !mainWindow.isMinimized()) {
    mainWindow.hide();
  } else {
    mainWindow.show();
    mainWindow.focus();
    notifyWindowShown();
  }
}

function trayImage() {
  try {
    const p16 = path.join(__dirname, 'tray-16.png');
    const p32 = path.join(__dirname, 'tray-32.png');
    const img = nativeImage.createFromBuffer(fs.readFileSync(p16), { scaleFactor: 1 });
    img.addRepresentation({ scaleFactor: 2, buffer: fs.readFileSync(p32) });
    img.setTemplateImage(true);
    return img.isEmpty() ? null : img;
  } catch (err) {
    console.error('tray icon load failed', err);
    return null;
  }
}

function buildTrayMenu() {
  const visible = mainWindow && mainWindow.isVisible() && !mainWindow.isMinimized();
  return Menu.buildFromTemplate([
    { label: `${visible ? 'Hide' : 'Show'} ${PRODUCT}`, click: toggleWindow },
    { label: 'Lock Now', click: () => lockVault('manual') },
    { type: 'separator' },
    { label: `Quit ${PRODUCT}`, role: 'quit' }
  ]);
}

function createTray() {
  const img = trayImage();
  if (!img) {
    console.warn('menu bar icon unavailable');
    return;
  }
  tray = new Tray(img);
  tray.setToolTip(PRODUCT);
  tray.on('click', toggleWindow);
  tray.on('right-click', () => {
    if (tray) tray.popUpContextMenu(buildTrayMenu());
  });
}

// ---------- app ----------
app.whenReady().then(() => {
  // Menu-bar-only (agent): no Dock icon, tray is the only presence.
  if (process.platform === 'darwin' && app.dock) app.dock.hide();
  migrateStore();
  nativeTheme.on('updated', applyWindowBackgrounds);

  ipcMain.handle('store-load', async () => {
    if (!vaultUnlocked) return { ok: false, locked: true };
    try {
      return { ok: true, accounts: loadStoreAccounts() };
    } catch (err) {
      console.error('store-load failed', err);
      return { ok: false, error: String((err && err.message) || err) };
    }
  });

  ipcMain.handle('store-save', async (_evt, accounts) => {
    if (!vaultUnlocked) return { ok: false, locked: true };
    try {
      encryptToV2(accounts);
      return { ok: true };
    } catch (err) {
      console.error('store-save failed', err);
      return { ok: false, error: String((err && err.message) || err) };
    }
  });

  ipcMain.handle('store-path', async () => ({ path: getStorePath() }));
  ipcMain.handle('encryption-available', async () => ({
    available: safeStorage.isEncryptionAvailable()
  }));

  ipcMain.handle('vault-status', async () => vaultStatus());

  ipcMain.handle('vault-lock', async () => {
    lockVault('manual');
    return { ok: true, ...vaultStatus() };
  });

  ipcMain.handle('clipboard-copy-secret', async (_evt, text) => {
    if (typeof text !== 'string' || !text) return { ok: false, error: 'Nothing to copy' };
    copySecret(text);
    return { ok: true };
  });

  ipcMain.handle('settings-get', async () => ({ ok: true, settings: loadSettings() }));
  ipcMain.handle('settings-set', async (_evt, patch) => {
    const p = patch && typeof patch === 'object' ? patch : {};
    const allowed = {};
    if (p.lockIdleMin !== undefined) {
      const n = Number(p.lockIdleMin);
      allowed.lockIdleMin = Number.isFinite(n) && n >= 0 ? Math.min(n, 240) : 5;
    }
    if (p.clipboardClearSec !== undefined) {
      const n = Number(p.clipboardClearSec);
      allowed.clipboardClearSec = Number.isFinite(n) && n >= 0 ? Math.min(n, 300) : 15;
    }
    if (p.openAtLogin !== undefined) allowed.openAtLogin = !!p.openAtLogin;
    if (p.mode !== undefined) allowed.mode = p.mode === 'simple' ? 'simple' : 'advanced';
    return { ok: true, settings: saveSettings(allowed) };
  });

  ipcMain.handle('vault-setup-pin', async (_evt, pin) => {
    const p = String(pin || '');
    if (!/^\d{4,8}$/.test(p)) return { ok: false, error: 'PIN must be 4–8 digits' };
    const salt = crypto.randomBytes(16).toString('hex');
    writeAuth({ salt, hash: hashPin(p, salt), attempts: 0 });
    unlockVault();
    return { ok: true, ...vaultStatus() };
  });

  ipcMain.handle('vault-verify-pin', async (_evt, pin) => {
    if (vaultUnlocked) return { ok: true, ...vaultStatus() };
    if (!isPinSet()) return { ok: false, error: 'PIN not set up', ...vaultStatus() };
    if (verifyPin(pin)) {
      unlockVault();
      return { ok: true, ...vaultStatus() };
    }
    const fail = recordFailure();
    return { ok: false, wiped: fail.wiped, error: 'Incorrect PIN', ...vaultStatus() };
  });

  ipcMain.handle('vault-touchid', async () => {
    if (vaultUnlocked) return { ok: true, ...vaultStatus() };
    if (!isPinSet() || !touchIdAvailable()) {
      return { ok: false, cancelled: true, ...vaultStatus() };
    }
    try {
      await systemPreferences.promptTouchID(`Unlock ${PRODUCT}`);
      unlockVault();
      return { ok: true, ...vaultStatus() };
    } catch (err) {
      const msg = String((err && err.message) || err);
      if (/cancel/i.test(msg)) {
        return { ok: false, cancelled: true, error: msg, ...vaultStatus() };
      }
      const fail = recordFailure();
      return { ok: false, cancelled: false, wiped: fail.wiped, error: msg, ...vaultStatus() };
    }
  });

  // Re-auth while unlocked: reveal hidden codes (does not re-unlock the vault)
  ipcMain.handle('vault-reauth-touchid', async () => {
    if (!vaultUnlocked) return { ok: false, locked: true, ...vaultStatus() };
    if (!touchIdAvailable()) return { ok: false, cancelled: true, ...vaultStatus() };
    try {
      await systemPreferences.promptTouchID(`Show codes in ${PRODUCT}`);
      return { ok: true, ...vaultStatus() };
    } catch (err) {
      const msg = String((err && err.message) || err);
      if (/cancel/i.test(msg)) {
        return { ok: false, cancelled: true, error: msg, ...vaultStatus() };
      }
      return { ok: false, cancelled: false, error: msg, ...vaultStatus() };
    }
  });

  ipcMain.handle('vault-reauth-pin', async (_evt, pin) => {
    if (!vaultUnlocked) return { ok: false, locked: true, ...vaultStatus() };
    if (!isPinSet()) return { ok: false, error: 'PIN not set up', ...vaultStatus() };
    if (verifyPin(pin)) {
      resetFailures();
      return { ok: true, ...vaultStatus() };
    }
    const fail = recordFailure();
    if (fail.wiped) lockVault('wiped');
    return { ok: false, wiped: fail.wiped, error: 'Incorrect PIN', ...vaultStatus() };
  });

  ipcMain.handle('theme-set', async (_evt, pref) => {
    nativeTheme.themeSource = ['system', 'light', 'dark'].includes(pref) ? pref : 'system';
    applyWindowBackgrounds();
    return { ok: true, pref: nativeTheme.themeSource };
  });

  // Allow camera (QR scanning), clipboard, fullscreen — single-user local app
  session.defaultSession.setPermissionCheckHandler(() => true);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(['media', 'media-key-system', 'clipboard-read', 'clipboard-sanitized-write',
        'fullscreen', 'pointerLock', 'open-external', 'display-capture'].includes(permission));
  });

  createWindow();
  applyWindowBackgrounds();
  createTray();
  applyLoginItem();

  app.on('before-quit', () => {
    isQuitting = true;
    // Don't leave a pending code on the clipboard after Keyring exits.
    if (clipboardClearTimer) clearCopiedSecret();
  });

  app.on('activate', () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      createWindow();
      return;
    }
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    notifyWindowShown();
  });
});

app.on('window-all-closed', () => {
  // Stay alive in the menu bar; only quit on non-macOS.
  if (process.platform !== 'darwin') app.quit();
});
