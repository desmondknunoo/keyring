'use strict';
/* Vault flow test: PIN setup → unlock → hide stays unlocked → idle lock →
   6 failed attempts → wipe.
   Run: KEYRING_USER_DATA=/tmp/keyring-vault-test KEYRING_NO_TOUCHID=1 \
        ./node_modules/.bin/electron tools/smoke-vault.js
*/
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const TEST_DIR = process.env.KEYRING_USER_DATA;
if (!TEST_DIR) {
  console.error('SMOKE_VAULT_FAIL KEYRING_USER_DATA must be set');
  process.exit(1);
}
// Must be set before main.js loads: idle-lock after 300ms hidden.
process.env.KEYRING_LOCK_IDLE_MS = process.env.KEYRING_LOCK_IDLE_MS || '300';
fs.rmSync(TEST_DIR, { recursive: true, force: true });
fs.mkdirSync(TEST_DIR, { recursive: true });
const STORE = path.join(TEST_DIR, 'auth-store.enc');

require('../electron/main.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, cond, detail) {
  results.push({ name, ok: !!cond, detail });
  console.log(`${cond ? 'ok  ' : 'FAIL'} - ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`);
}

app.whenReady().then(async () => {
  let win = null;
  for (let i = 0; i < 100 && !win; i++) {
    win = BrowserWindow.getAllWindows()[0] || null;
    if (!win) await sleep(50);
  }
  if (!win) {
    console.error('SMOKE_VAULT_FAIL no window');
    app.exit(1);
    return;
  }
  const run = (code) => win.webContents.executeJavaScript(code, true);
  for (let i = 0; i < 100; i++) {
    try {
      if ((await run('document.readyState')) === 'complete') break;
    } catch { /* retry */ }
    await sleep(50);
  }
  await sleep(500);

  try {
    // 1. first run: setup pane, store locked
    let s = await run('window.auth.vaultStatus()');
    check('first run: no PIN, 6 attempts left', !s.pinSet && s.attemptsLeft === 6, s);
    let r = await run('window.auth.loadAccounts()');
    check('locked store refuses load', r.ok === false && r.locked === true, r);
    let lockShown = await run('!document.getElementById("lockOverlay").hidden && !document.getElementById("lockSetup").hidden');
    check('setup pane visible on first run', lockShown);

    // 2. create PIN → unlocked
    r = await run('window.auth.vaultSetupPin("2468")');
    check('PIN setup ok', r.ok === true && r.unlocked === true, r);
    // enterApp() normally hides the lock screen; this test calls the IPC directly
    await run('document.getElementById("lockOverlay").hidden = true');
    r = await run('window.auth.loadAccounts()');
    check('store loads after setup', r.ok === true && Array.isArray(r.accounts), r);

    // 3. save + load roundtrip
    r = await run(`window.auth.saveAccounts([{ id: "t1", issuer: "Smoke", account: "a@b.c", secret: "JBSWY3DPEHPK3PXP", digits: 6, period: 30, algorithm: "SHA1" }])`);
    check('save while unlocked', r.ok === true, r);
    check('store file exists', fs.existsSync(STORE));
    r = await run('window.auth.loadAccounts()');
    check('roundtrip returns 1 account', r.ok === true && r.accounts.length === 1 && r.accounts[0].issuer === 'Smoke', r);

    // 4. quick hide/show → stays unlocked (close-to-tray must not lock)
    win.hide();
    await sleep(100);
    win.show();
    await sleep(300);
    r = await run('window.auth.loadAccounts()');
    check('quick hide/show stays unlocked', r.ok === true, r);
    lockShown = await run('!document.getElementById("lockOverlay").hidden');
    check('no lock screen after quick hide/show', !lockShown);

    // 5. hide long enough → idle lock + renderer shows lock
    win.hide();
    await sleep(800);
    r = await run('window.auth.loadAccounts()');
    check('idle lock after hide timeout', r.ok === false && r.locked === true, r);
    lockShown = await run('!document.getElementById("lockOverlay").hidden');
    check('lock screen shown after idle', lockShown);

    // 6. window visible again (user reopens) → still locked until PIN
    win.show();
    await sleep(300);
    r = await run('window.auth.loadAccounts()');
    check('still locked after re-show', r.ok === false && r.locked === true, r);

    // 6. six wrong PINs → wipe on the 6th
    const wipes = [];
    for (let i = 1; i <= 6; i++) {
      r = await run('window.auth.vaultVerifyPin("0000")');
      wipes.push({ i, ok: r.ok, wiped: r.wiped, attemptsLeft: r.attemptsLeft });
      const expectedLeft = i < 6 ? 6 - i : 6; // 6th failure wipes + resets the counter
      check(`wrong PIN ${i} rejected (attemptsLeft=${r.attemptsLeft})`, r.ok === false && r.attemptsLeft === expectedLeft, r);
    }
    check('6th failure wipes records', wipes[5].wiped === true, wipes[5]);
    check('store file deleted after wipe', !fs.existsSync(STORE));

    // 7. correct PIN still works, vault empty
    r = await run('window.auth.vaultVerifyPin("2468")');
    check('correct PIN unlocks after wipe', r.ok === true && r.attempts === 0, r);
    r = await run('window.auth.loadAccounts()');
    check('vault empty after wipe', r.ok === true && r.accounts.length === 0, r);

    const failed = results.filter((x) => !x.ok);
    console.log(failed.length ? `SMOKE_VAULT ${failed.length} FAILED` : 'SMOKE_VAULT all passed');
    app.exit(failed.length ? 1 : 0);
  } catch (err) {
    console.error('SMOKE_VAULT_FAIL ' + err);
    app.exit(1);
  }
});
