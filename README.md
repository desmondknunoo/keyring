# Keyring

A Google Authenticator–style desktop TOTP authenticator. Offline codes, QR import/export, encrypted local vault — locked behind Touch ID or PIN. Built in **Rust with Tauri**.

Currently targeting macOS first (Touch ID, menu bar), with Windows (.exe) and Linux (.deb) build targets wired for cross-platform releases.

## Run

```bash
npm install              # repo tooling (logos only)
cd rust && npm install   # Tauri CLI
npm run dev              # from the repo root, or: cd rust && npm run dev
```

On first launch, create a PIN. Every later open asks for Touch ID (or PIN).

## Features

- 30s TOTP codes (SHA1 / SHA256 / SHA512, 6–8 digits, custom period) — RFC 6238, computed in the web UI via WebCrypto
- Add via manual secret, `otpauth://` link, or QR screenshot drag-and-drop
- Blue design system (dark/light): header with search + countdown ring + Add, account cards with per-row countdown ring and Copy / QR / Edit / Delete actions, click any card to copy
- Hide codes (eye button) — revealing them again requires Touch ID or PIN
- Settings is a full view with sidebar (Accounts / Settings / About): interface mode (Simple / Advanced), auto-lock timer, clipboard auto-clear, launch at login, theme (Light / Dark / System segmented control), Backup & Import/Export, storage path, Lock now
- Menu bar (tray) icon: show/hide, lock now, quit — left click toggles the window
- Lock on open: Touch ID (LocalAuthentication) or PIN; **all records are deleted after 6 failed attempts**
- Auto-lock: hiding the window starts an idle timer (default 5 minutes); closing hides to the tray without locking
- Encrypted vault: AES-256-GCM with a local key (`vault.key`, mode 600) → `~/Library/Application Support/Keyring/auth-store.enc`
- Backup: export / import JSON
- Works fully offline

## Architecture

| Piece | Where |
|---|---|
| Rust backend (vault, PIN, Touch ID, tray, clipboard, QR, settings) | `rust/src/` |
| Web UI (HTML/CSS/JS, shared across platforms) | `src/` |
| Bridge exposing `window.auth` to the UI | `src/keyring-bridge.js` |

`src/keyring-bridge.js` maps the UI's `window.auth` calls to Tauri commands, so the
frontend stays a plain static bundle served by the webview.

## Build

```bash
# macOS — Keyring.app + .dmg
npm run build:mac

# Windows — .exe installer (NSIS), run on Windows
npm run build:win

# Linux — .deb, run on Linux
npm run build:linux
```

Outputs land in `rust/target/release/bundle/` (`macos/`, `dmg/`, `nsis/`, `deb/`).
Cross-platform bundles must be built on their target OS (or in CI — see
`.github/workflows/build.yml`). The macOS build is ad-hoc signed; notarization
needs `APPLE_ID` / `APPLE_PASSWORD` / `APPLE_TEAM_ID` in the environment.

Regenerate platform icons (including `.ico` for Windows) after replacing the
artwork (source: a 1024px PNG at `build/icon-1024.png`):

```bash
npm run icons
```

## Tests

```bash
npm run test:totp    # RFC 6238 vectors
npm run selftest     # decrypts the real vault and prints a summary
```

Additional Rust self-test switches (used by CI): `KEYRING_SELFTEST_WRITE=1`
(vault write round-trip), `KEYRING_SELFTEST_AUTH=1` (PIN setup/verify),
`KEYRING_UI_SELFTEST=1` (boots the bundled UI, exits when the bridge is live).

## Data & compatibility

- Vault: `~/Library/Application Support/Keyring/auth-store.enc` (`v2:` + base64 of iv ‖ tag ‖ ciphertext)
- Key: `vault.key` (32 bytes, mode 600)
- PIN: `vault-auth.json` (scrypt N=16384, r=8, p=1)
- Settings: `settings.json`

On Windows/Linux the same files live under `%APPDATA%\Keyring` and
`~/.local/share/Keyring` respectively. Old macOS Keychain vaults (`v10`/`v11`)
are not readable by this build — they must be upgraded with a pre-Rust build.

## Security notes

- Export JSON is **plain secrets** — store it somewhere safe (encrypted USB / password manager).
- Deleting an account here does not disable 2FA on the service — migrate first.
- The vault auto-locks after the window has been hidden for the configured idle time (default 5 min), or immediately via tray → Lock Now or About → Lock now; 6 failed Touch ID/PIN attempts erase all stored records (the PIN itself is kept).

## Known issues

- Camera QR scanning is not implemented — use QR image files or paste the `otpauth://` URI instead.
- Import appends without de-duplicating, so re-importing the same file creates duplicate accounts.
