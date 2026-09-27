'use strict';
/* Drive the packaged Keyring.app over CDP: unlock with a known PIN and
   verify v2 store decryption against a copy of the real vault.
   Run: node tools/pkg-e2e.js /tmp/keyring-pkg-e2e [pin]
   The dir must contain auth-store.enc (v2) + vault.key; this writes vault-auth.json.
*/
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const appBin = path.join(__dirname, '..', 'dist', 'mac-arm64', 'Keyring.app', 'Contents', 'MacOS', 'Keyring');
const userData = process.argv[2];
const pin = process.argv[3] || '2468';
const PORT = 9233;

if (!userData || !fs.existsSync(path.join(userData, 'auth-store.enc'))) {
  console.error('usage: node tools/pkg-e2e.js <userDataDir with v2 store> [pin]');
  process.exit(2);
}

const salt = crypto.randomBytes(16);
fs.writeFileSync(path.join(userData, 'vault-auth.json'), JSON.stringify({
  hash: crypto.scryptSync(pin, salt, 32).toString('hex'),
  salt: salt.toString('hex'),
  attempts: 0
}));

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function getPageTarget() {
  for (let i = 0; i < 150; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page');
      if (page && page.webSocketDebuggerUrl) return page;
    } catch { /* not up yet */ }
    await sleep(100);
  }
  throw new Error('CDP target never appeared');
}

function makeRpc(ws) {
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    }
  });
  return (method, params = {}) => new Promise((resolve, reject) => {
    const i = ++id;
    pending.set(i, { resolve, reject });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
}

async function main() {
  const child = spawn(appBin, [`--remote-debugging-port=${PORT}`], {
    env: {
      ...process.env,
      KEYRING_USER_DATA: userData,
      KEYRING_NO_TOUCHID: '1',
      KEYRING_NO_VIBRANCY: '1'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });

  const kill = () => { try { child.kill('SIGKILL'); } catch { /* already gone */ } };

  try {
    const page = await getPageTarget();
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => {
      ws.addEventListener('open', res, { once: true });
      ws.addEventListener('error', rej, { once: true });
    });
    const call = makeRpc(ws);

    const ev = async (expression) => {
      const r = await call('Runtime.evaluate', {
        expression, awaitPromise: true, returnByValue: true
      });
      if (r.exceptionDetails) {
        throw new Error(JSON.stringify(r.exceptionDetails.exception || r.exceptionDetails));
      }
      return r.result && r.result.value;
    };

    const ready = await ev(`(async () => {
      for (let i = 0; i < 100; i++) {
        if (document.readyState === 'complete' && document.querySelector('#lockOverlay')) break;
        await new Promise(r => setTimeout(r, 100));
      }
      return {
        title: document.title,
        lockVisible: !document.querySelector('#lockOverlay').hidden,
        camBtn: !!document.querySelector('#camBtn'),
        decodeQR: typeof window.auth.decodeQR === 'function'
      };
    })()`);
    console.log('ready:', JSON.stringify(ready));

    const unlock = await ev(`(async () => {
      const deadline = Date.now() + 10000;
      document.querySelector('#pinInput').value = ${JSON.stringify(pin)};
      document.querySelector('#pinForm').requestSubmit();
      while (Date.now() < deadline) {
        if (document.querySelector('#lockOverlay').hidden) return 'unlocked';
        await new Promise(r => setTimeout(r, 100));
      }
      const err = document.querySelector('#lockError');
      return 'timeout: ' + (err && !err.hidden ? err.textContent : '(no error shown)');
    })()`);
    console.log('unlock:', unlock);
    if (unlock !== 'unlocked') throw new Error('unlock failed: ' + unlock);

    const load = await ev(`window.auth.loadAccounts()`);
    console.log('loadAccounts:', JSON.stringify(load));
    if (!load || !load.ok) throw new Error('store-load failed: ' + JSON.stringify(load));
    const issuers = (load.accounts || []).map((a) => a.issuer);
    console.log('accounts:', issuers.join(', ') || '(none)');
    if (!issuers.includes('Truth Social')) throw new Error('expected Truth Social in store');

    const save = await ev(`window.auth.saveAccounts(${JSON.stringify(load.accounts)})`);
    console.log('saveAccounts:', JSON.stringify(save));
    if (!save || !save.ok) throw new Error('store-save failed');

    const status = await ev(`window.auth.vaultStatus()`);
    console.log('vaultStatus:', JSON.stringify(status));

    console.log('PKG_E2E_PASS');
    ws.close();
    kill();
    process.exit(0);
  } catch (e) {
    console.error('PKG_E2E_FAIL', e && e.message ? e.message : e);
    if (log) console.error('--- app log ---\n' + log);
    kill();
    process.exit(1);
  }
}

main();
