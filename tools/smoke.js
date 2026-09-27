'use strict';
/* Smoke test: boots the real app, inspects the renderer, exits.
   Run: ./node_modules/.bin/electron tools/smoke.js --enable-logging
*/
const { app, BrowserWindow } = require('electron');

require('../electron/main.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  let win = null;
  const consoleErrors = [];
  for (let i = 0; i < 100 && !win; i++) {
    win = BrowserWindow.getAllWindows()[0] || null;
    if (!win) await sleep(50);
  }
  if (!win) {
    console.error('SMOKE_FAIL no window');
    app.exit(1);
    return;
  }
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 3) consoleErrors.push(message); // 3 = error, 2 = warning
  });
  win.webContents.on('preload-error', (_e, preloadPath, error) => {
    consoleErrors.push(`preload-error: ${error}`);
  });

  for (let i = 0; i < 100; i++) {
    try {
      const ready = await win.webContents.executeJavaScript('document.readyState');
      if (ready === 'complete') break;
    } catch { /* not ready yet */ }
    await sleep(50);
  }

  await sleep(600); // let boot() settle (theme, vault status, lock show)

  try {
    const diag = await win.webContents.executeJavaScript(`(async () => ({
      title: document.title,
      heading: document.querySelector('.app-title') && document.querySelector('.app-title').textContent,
      lockVisible: !document.getElementById('lockOverlay').hidden,
      setupVisible: !document.getElementById('lockSetup').hidden,
      promptVisible: !document.getElementById('lockPrompt').hidden,
      themePref: document.documentElement.dataset.theme || 'system',
      themeBtnHasIcon: document.getElementById('themeBtn').innerHTML.includes('svg'),
      fontHasInter: getComputedStyle(document.body).fontFamily.includes('Inter'),
      interLoaded: document.fonts.check('13px Inter'),
      storeRefusedWhileLocked: await (async () => {
        const r = await window.auth.loadAccounts();
        return r.ok === false && r.locked === true;
      })(),
      status: await window.auth.vaultStatus()
    }))()`);
    diag.rendererErrors = consoleErrors;
    console.log('SMOKE ' + JSON.stringify(diag, null, 2));
    const pass =
      diag.title === 'Keyring' &&
      diag.lockVisible === true &&
      diag.setupVisible === true &&
      diag.themeBtnHasIcon === true &&
      diag.fontHasInter === true &&
      diag.storeRefusedWhileLocked === true &&
      diag.status.pinSet === false &&
      diag.rendererErrors.length === 0;
    app.exit(pass ? 0 : 1);
  } catch (err) {
    console.error('SMOKE_FAIL ' + err);
    app.exit(1);
  }
});
