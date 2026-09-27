'use strict';
/* One-time migration: legacy safeStorage (v10) store -> v2 AES-256-GCM.
   The Keychain service name is bound from app.name at process start —
   set it BEFORE any safeStorage call (package.json name or env override).
   Run: npx electron tools/migrate-store.js [userDataDir]
   Force name: KEYRING_LEGACY_NAME=authenticator-desktop npx electron tools/migrate-store.js
*/
const { app, safeStorage } = require('electron');

// Keychain service binds from app.name at the FIRST safeStorage call —
// set it before anything else. The v10 store was written under
// "authenticator-desktop Safe Storage".
app.setName(process.env.KEYRING_LEGACY_NAME || 'authenticator-desktop');

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function decryptV2(raw, key) {
  const payload = Buffer.from(String(raw).slice(3), 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', key, payload.subarray(0, 12));
  d.setAuthTag(payload.subarray(12, 28));
  return Buffer.concat([d.update(payload.subarray(28)), d.final()]).toString('utf8');
}

app.whenReady().then(() => {
  try {
    const dir = process.argv[2] || path.join(app.getPath('appData'), 'Keyring');
    const store = path.join(dir, 'auth-store.enc');
    const keyFile = path.join(dir, 'vault.key');
    if (!fs.existsSync(store)) {
      console.log('MIGRATE_SKIP no store at', store);
      app.exit(0);
      return;
    }
    const raw = fs.readFileSync(store);
    const head = raw.subarray(0, 3).toString('latin1');

    if (head === 'v2:') {
      const accounts = JSON.parse(decryptV2(raw, fs.readFileSync(keyFile)));
      console.log('MIGRATE_OK already v2 —', accounts.length, 'account(s)');
      app.exit(0);
      return;
    }

    let json;
    if (head === 'v10' || head === 'v11') {
      try {
        json = safeStorage.decryptString(raw);
      } catch (e) {
        console.error('MIGRATE_FAIL decrypt under name=' + JSON.stringify(app.getName()) + ':',
          String((e && e.message) || e));
        app.exit(2);
        return;
      }
    } else {
      json = raw.toString('utf8');
    }
    const accounts = JSON.parse(json);

    fs.copyFileSync(store, store + '.bak');
    let key;
    if (fs.existsSync(keyFile) && fs.statSync(keyFile).length === 32) {
      key = fs.readFileSync(keyFile);
    } else {
      key = crypto.randomBytes(32);
      fs.writeFileSync(keyFile, key, { mode: 0o600 });
    }
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ct = Buffer.concat([cipher.update(JSON.stringify(accounts), 'utf8'), cipher.final()]);
    const payload = Buffer.concat([iv, cipher.getAuthTag(), ct]);
    fs.writeFileSync(store, 'v2:' + payload.toString('base64'));

    console.log('MIGRATE_OK', accounts.length, 'account(s):',
      accounts.map((a) => a.issuer).join(', ') || '(none)');
    app.exit(0);
  } catch (e) {
    console.error('MIGRATE_FAIL', e);
    app.exit(1);
  }
});
