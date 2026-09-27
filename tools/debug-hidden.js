'use strict';
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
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
  await sleep(500);

  const snap = async (label) => {
    const s = await run(`({
      hidden: document.getElementById('lockOverlay').hidden,
      display: getComputedStyle(document.getElementById('lockOverlay')).display,
      matchesHidden: document.getElementById('lockOverlay').matches('[hidden]')
    })`);
    console.log(label, JSON.stringify(s));
    return s;
  };

  await snap('initial');
  await run('document.getElementById("lockOverlay").hidden = true');
  await sleep(400);
  const after = await snap('after-hide');

  // force visibility + wait for real compositor frames
  win.show();
  win.focus();
  win.moveTop();
  await sleep(300);
  await run(`new Promise((resolve) => {
    let n = 0;
    const tick = () => (++n >= 4 ? resolve(true) : requestAnimationFrame(tick));
    requestAnimationFrame(tick);
    setTimeout(() => resolve(false), 2000);
  })`).then((r) => console.log('raf-completed', r));
  await sleep(300);
  await snap('after-paint');

  const img = await win.webContents.capturePage();
  const out = path.join(__dirname, '..', 'dist', 'shots', 'debug-hidden.png');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, img.toPNG());
  console.log('wrote ' + out);
  app.exit(after.display === 'none' ? 0 : 1);
});
