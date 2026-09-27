# Keyring (macOS desktop)

A Google Authenticator–style 2FA app that runs on your MacBook. Offline TOTP codes, QR import/export (image or camera), encrypted local vault — locked behind Touch ID or PIN.

## Run

```bash
npm install
npm start
```

On first launch, create a PIN. Every later open asks for Touch ID (or PIN).

## Features

- 30s TOTP codes (SHA1 / SHA256 / SHA512, 6–8 digits, custom period) — RFC 6238
- Add via manual secret, `otpauth://` link, QR screenshot drag-and-drop, or camera scan
- Click any card to copy the code; countdown ring + segmented progress
- Search, edit, delete, QR export per account (for phone transfer)
- Menu bar (tray) icon: show/hide, lock now, quit — left click toggles the window
- Lock on open: Touch ID or PIN; **all records are deleted after 6 failed attempts**
- Theme: follows the system (light/dark), with a manual light/dark toggle in the title bar
- Encrypted vault: AES-256-GCM with a local key (`vault.key`, mode 600) → `~/Library/Application Support/Keyring/auth-store.enc` (legacy Keychain-encrypted stores migrate automatically on first read)
- Backup: export / import JSON
- Works fully offline

## Build a Mac app (.dmg)

```bash
npm run dist:mac
# output in dist/  (app: Keyring.app, custom launcher icon included)
```

Regenerate icons after design changes:

```bash
npm run icons
```

## Tests

```bash
npm run test:totp   # RFC 6238 vectors
```

## Security notes

- Export JSON is **plain secrets** — store it somewhere safe (encrypted USB / password manager).
- Deleting an account here does not disable 2FA on the service — migrate first.
- The vault re-locks whenever the window is hidden or closed; 6 failed Touch ID/PIN attempts erase all stored records (the PIN itself is kept).
