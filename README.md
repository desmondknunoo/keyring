# Keyring (macOS desktop)

A Google Authenticator–style 2FA app that runs on your MacBook. Offline TOTP codes, QR import/export, encrypted local vault — locked behind Touch ID or PIN.

## Run

```bash
npm install
npm start
```

On first launch, create a PIN. Every later open asks for Touch ID (or PIN).

## Features

- 30s TOTP codes (SHA1 / SHA256 / SHA512, 6–8 digits, custom period) — RFC 6238
- Add via manual secret, `otpauth://` link, or QR screenshot drag-and-drop (camera scan is currently broken — see below)
- Blue design system (dark/light): header with search + countdown ring + Add, account cards with per-row countdown ring and Copy / QR / Edit / Delete actions, click any card to copy
- Hide codes (eye button) — revealing them again requires Touch ID or PIN
- Settings is a full view with sidebar (Accounts / Settings / About): interface mode (Simple / Advanced), auto-lock timer, clipboard auto-clear, launch at login, theme (Light / Dark / System segmented control), Backup & Import/Export, storage path, Lock now
- Menu bar (tray) icon: show/hide, lock now, quit — left click toggles the window
- Lock on open: Touch ID or PIN; **all records are deleted after 6 failed attempts**
- Auto-lock: hiding the window starts an idle timer (default 5 minutes); closing hides to the tray without locking
- Theme: follows the system by default, with a quick cycler in the toolbar and a segmented control in Settings
- Encrypted vault: AES-256-GCM with a local key (`vault.key`, mode 600) → `~/Library/Application Support/Keyring/auth-store.enc` (legacy Keychain-encrypted stores migrate automatically on first read)
- Backup: export / import JSON
- Works fully offline

## Known issues

- Camera QR scan attaches a stream but decodes zero frames on current macOS/Electron — deferred; use QR image files or paste the `otpauth://` URI instead.
- Import appends without de-duplicating, so re-importing the same file creates duplicate accounts.

## Build a Mac app (.dmg)

```bash
npm run dist:mac
# output in dist/  (app: Keyring.app, custom launcher icon included)
```

Regenerate the macOS icon after replacing the artwork (source: a 1024px PNG at `build/icon-1024.png`):

```bash
./tools/mk-icns.sh   # rebuilds build/icon.icns from build/icon-1024.png
```

Note: `tools/gen-icons.js` draws the legacy procedural keyhole icon — do not run `npm run icons` unless you intend to revert to it. The in-app logo is `src/logo.png`.

## Tests

```bash
npm run test:totp    # RFC 6238 vectors
npm run test:smoke   # boot/vault/hide-codes flows in real Electron windows
```

## Security notes

- Export JSON is **plain secrets** — store it somewhere safe (encrypted USB / password manager).
- Deleting an account here does not disable 2FA on the service — migrate first.
- The vault auto-locks after the window has been hidden for the configured idle time (default 5 min), or immediately via tray → Lock Now or About → Lock now; 6 failed Touch ID/PIN attempts erase all stored records (the PIN itself is kept).
