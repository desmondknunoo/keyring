'use strict';
/* Screenshot harness: boots the app, seeds demo state, captures UI PNGs.
   Run: KEYRING_USER_DATA=/tmp/keyring-shot KEYRING_NO_TOUCHID=1 \
        ./node_modules/.bin/electron tools/screenshot.js
*/
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const TEST_DIR = process.env.KEYRING_USER_DATA || '/tmp/keyring-shot';
fs.rmSync(TEST_DIR, { recursive: true, force: true });
fs.mkdirSync(TEST_DIR, { recursive: true });

require('../electron/main.js');

const OUT = path.join(__dirname, '..', 'dist', 'shots');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const DEMO = [
  { id: '1', issuer: 'Google', account: 'you@gmail.com', secret: 'JBSWY3DPEHPK3PXP', digits: 6, period: 30, algorithm: 'SHA1' },
  { id: '2', issuer: 'GitHub', account: 'octocat', secret: 'KRSXG5CTMVRXEZLU', digits: 6, period: 30, algorithm: 'SHA1' },
  { id: '3', issuer: 'Apple', account: 'you@icloud.com', secret: 'MZXW6YTBOI======', digits: 6, period: 30, algorithm: 'SHA1' },
  { id: '4', issuer: 'Cloudflare', account: 'you@example.com', secret: 'NBSWY3DPEB3W64TMMQ', digits: 6, period: 30, algorithm: 'SHA1' }
];

app.whenReady().then(async () => {
  let win = null;
  for (let i = 0; i < 100 && !win; i++) {
    win = BrowserWindow.getAllWindows()[0] || null;
    if (!win) await sleep(50);
  }
  const run = (code) => win.webContents.executeJavaScript(code, true);

  for (let i = 0; i < 100; i++) {
    try {
      if ((await run('document.readyState')) === 'complete') break;
    } catch { /* retry */ }
    await sleep(50);
  }
  await sleep(700);

  async function shot(name) {
    win.show();
    win.focus();
    win.moveTop();
    await run(`new Promise((resolve) => {
      let n = 0;
      const tick = () => (++n >= 6 ? resolve(true) : requestAnimationFrame(tick));
      requestAnimationFrame(tick);
      setTimeout(() => resolve(false), 1500);
    })`);
    await sleep(250);
    const state = await run(`({
      lockHidden: document.getElementById('lockOverlay').hidden,
      lockTitle: document.getElementById('lockTitle').textContent,
      setupVisible: !document.getElementById('lockSetup').hidden,
      theme: document.documentElement.dataset.theme || 'system',
      cards: document.querySelectorAll('.card').length,
      toast: document.getElementById('toast').hidden ? null : document.getElementById('toast').textContent
    })`);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, name), img.toPNG());
    console.log('wrote dist/shots/' + name + ' :: ' + JSON.stringify(state));
  }

  try {
    // 1. first-run setup screen
    await shot('lock-setup.png');

    // 2. create PIN via the real UI flow, seed demo accounts, main view
    const setup = await run(`(async () => {
      document.getElementById('pinNew').value = '2468';
      document.getElementById('pinConfirm').value = '2468';
      document.getElementById('pinCreate').click();
      for (let i = 0; i < 60; i++) {
        if (document.getElementById('lockOverlay').hidden) return { unlocked: true };
        await new Promise(r => setTimeout(r, 50));
      }
      return { unlocked: false, err: document.getElementById('setupError').textContent };
    })()`);
    console.log('setup result: ' + JSON.stringify(setup));
    await run(`(async () => {
      accounts = ${JSON.stringify(DEMO)};
      await window.auth.saveAccounts(accounts);
      await refreshCodes();
      document.getElementById('searchInput').value = '';
      render();
    })()`);
    await sleep(300);
    await shot('main-dark.png');

    // 3. light mode
    await run(`(async () => {
      applyTheme('light');
      await new Promise(r => setTimeout(r, 150));
    })()`);
    await shot('main-light.png');

    // 4. lock prompt (Touch ID disabled in this harness → PIN pane)
    await run(`applyTheme('dark'); window.auth.vaultStatus().then(showLock)`);
    await sleep(700);
    await shot('lock-prompt.png');

    // 5. light lock prompt
    await run(`(async () => {
      applyTheme('light');
      showLock(await window.auth.vaultStatus());
      document.getElementById('touchIdBtn').hidden = true;
      document.getElementById('lockHint').textContent = '2 attempts left before all records are deleted.';
      document.getElementById('lockError').hidden = false;
      document.getElementById('lockError').textContent = 'Incorrect PIN — 2 attempts left before all records are deleted.';
    })()`);
    await shot('lock-prompt-light.png');

    app.exit(0);
  } catch (err) {
    console.error('SHOT_FAIL ' + err);
    app.exit(1);
  }
});
