'use strict';
/* Probe: try to decrypt a store with the current (dev) Electron identity.
   Run: KEYRING_USER_DATA=/tmp/ks-probe KEYRING_NO_TOUCHID=1 ./node_modules/.bin/electron tools/probe-load.js
*/
const { app, BrowserWindow } = require('electron');
require('../electron/main.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  let win = null;
  for (let i = 0; i < 100 && !win; i++) {
    win = BrowserWindow.getAllWindows()[0] || null;
    if (!win) await sleep(50);
  }
  const run = (c) => win.webContents.executeJavaScript(c, true);
  for (let i = 0; i < 100; i++) {
    try { if ((await run('document.readyState')) === 'complete') break; } catch { /* retry */ }
    await sleep(50);
  }
  await sleep(400);
  try {
    const st = await run('window.auth.vaultStatus()');
    if (!st.pinSet) {
      const s = await run('window.auth.vaultSetupPin("2468")');
      console.log('setup:', JSON.stringify(s));
    } else {
      const v = await run('window.auth.vaultVerifyPin("2468")');
      console.log('verify:', JSON.stringify(v));
    }
    const r = await run('window.auth.loadAccounts()');
    console.log('loadAccounts:', JSON.stringify(r));
    const enc = await run('window.auth.encryptionAvailable()');
    console.log('encryptionAvailable:', JSON.stringify(enc));
    app.exit(r.ok ? 0 : 1);
  } catch (err) {
    console.error('PROBE_FAIL', err);
    app.exit(1);
  }
});
