'use strict';
/* Hide-codes flow: mask codes → reauth (wrong PIN, right PIN) → 6 failed reauths wipe.
   Run: KEYRING_USER_DATA=/tmp/keyring-hide-test KEYRING_NO_TOUCHID=1 \
        ./node_modules/.bin/electron tools/smoke-hide.js
*/
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const TEST_DIR = process.env.KEYRING_USER_DATA;
if (!TEST_DIR) {
  console.error('SMOKE_HIDE_FAIL KEYRING_USER_DATA must be set');
  process.exit(1);
}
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
    console.error('SMOKE_HIDE_FAIL no window');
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
    // set up vault + one account, enter the unlocked UI
    let r = await run('window.auth.vaultSetupPin("2468")');
    check('PIN setup ok', r.ok === true, r);
    r = await run(`window.auth.saveAccounts([{ id: "t1", issuer: "HideTest", account: "a@b.c", secret: "JBSWY3DPEHPK3PXP", digits: 6, period: 30, algorithm: "SHA1" }])`);
    check('account saved', r.ok === true, r);
    await run('enterApp(window.auth.vaultStatus())');
    await sleep(400);

    let visible = await run(`(() => {
      const codes = [...document.querySelectorAll('.code')];
      return codes.length > 0 && codes.every(el => !el.textContent.includes('•'));
    })()`);
    check('codes visible after unlock', visible);

    // hide
    await run('document.getElementById("hideBtn").click()');
    await sleep(150);
    let masked = await run(`(() => {
      const codes = [...document.querySelectorAll('.code')];
      return codes.length > 0 && codes.every(el => el.textContent.includes('•'));
    })()`);
    check('codes masked after hide click', masked);
    let label = await run('document.getElementById("hideBtn").getAttribute("aria-label")');
    check('button flips to Show codes', label === 'Show codes', label);

    // copy blocked while hidden
    r = await run('typeof copyCode === "function" && (async () => { const before = document.getElementById("toast").hidden; await copyCode(accounts[0]); return !document.getElementById("toast").hidden && document.getElementById("toast").textContent.includes("hidden"); })()');
    check('copy blocked while hidden', r === true, r);

    // open reauth
    await run('document.getElementById("hideBtn").click()');
    await sleep(200);
    let overlayOpen = await run('!document.getElementById("reauthOverlay").hidden');
    check('reauth overlay opens', overlayOpen);

    // wrong PIN
    await run(`document.getElementById("reauthPin").value = "0000";
               document.getElementById("reauthPinForm").requestSubmit();`);
    await sleep(400);
    let err = await run(`(() => { const e = document.getElementById("reauthError");
      return e.hidden ? null : e.textContent; })()`);
    check('wrong reauth PIN shows error', !!err && err.includes('Incorrect PIN') && err.includes('5 attempt'), err);

    // correct PIN reveals
    await run(`document.getElementById("reauthPin").value = "2468";
               document.getElementById("reauthPinForm").requestSubmit();`);
    await sleep(400);
    let state = await run(`({
      overlayClosed: document.getElementById("reauthOverlay").hidden,
      codesVisible: [...document.querySelectorAll('.code')].every(el => !el.textContent.includes('•')),
      label: document.getElementById("hideBtn").getAttribute("aria-label")
    })`);
    check('correct PIN closes overlay', state.overlayClosed === true, state);
    check('codes revealed after reauth', state.codesVisible === true, state);
    check('button flips back to Hide codes', state.label === 'Hide codes', state);

    // 6 wrong reauth PINs → wipe + lock (attempts were reset by the success above)
    const wipes = [];
    for (let i = 1; i <= 6; i++) {
      await run('document.getElementById("hideBtn").click()'); // hide again
      await sleep(80);
      await run('document.getElementById("hideBtn").click()'); // open reauth
      await sleep(120);
      await run(`document.getElementById("reauthPin").value = "0000";
                 document.getElementById("reauthPinForm").requestSubmit();`);
      await sleep(350);
      r = await run('window.auth.vaultStatus()');
      wipes.push({ i, attempts: r.attempts, attemptsLeft: r.attemptsLeft, unlocked: r.unlocked });
      const expectedLeft = i < 6 ? 6 - i : 6;
      check(`reauth failure ${i} counted (attemptsLeft=${r.attemptsLeft})`,
        r.attemptsLeft === expectedLeft, r);
    }
    check('6th reauth failure wipes records', !fs.existsSync(STORE), wipes[5]);
    const lockedShown = await run('!document.getElementById("lockOverlay").hidden');
    check('lock screen shown after wipe', lockedShown);
    const overlayGone = await run('document.getElementById("reauthOverlay").hidden');
    check('reauth overlay closed after wipe', overlayGone);

    const failed = results.filter((x) => !x.ok);
    console.log(failed.length ? `SMOKE_HIDE ${failed.length} FAILED` : 'SMOKE_HIDE all passed');
    app.exit(failed.length ? 1 : 0);
  } catch (err) {
    console.error('SMOKE_HIDE_FAIL ' + err);
    app.exit(1);
  }
});
