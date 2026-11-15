# TODO

Keyring is a Rust/Tauri menu bar TOTP authenticator: encrypted local vault (AES-256-GCM),
Touch ID / PIN lock, tray app, offline codes. v1.0.0 was originally shipped with Electron;
the app has since been rewritten in Rust (`rust/`), and the Electron code is gone.

## Done

- [x] TOTP (RFC 6238) with SHA1/SHA256/SHA512, 6–8 digits, custom period
- [x] Encrypted vault `v2:` (AES-256-GCM + local `vault.key`), atomic settings, 6-attempt wipe
- [x] Touch ID unlock and re-auth via LocalAuthentication; PIN via scrypt
- [x] Menu bar tray (show/hide, lock now, quit), close-to-tray, idle auto-lock
- [x] Clipboard auto-clear (main process, survives focus loss; also on quit)
- [x] QR import from images, QR export, `otpauth://` import/export, JSON backup
- [x] Themes (light/dark/system), Simple/Advanced modes, launch at login
- [x] Rust rewrite replaces Electron; same vault/settings formats and data folder
- [x] Windows (`.exe`/NSIS) and Linux (`.deb`) build targets wired (not yet built)
- [x] GitHub Actions workflow builds all three platforms on tags / manual dispatch

## To do

- [ ] Import de-duplication (or merge prompt) — re-importing a backup duplicates accounts
- [ ] Camera QR scanning (currently unsupported; use image files or paste the URI)
- [ ] Code signing + notarization for public macOS distribution (ad-hoc signed today)
- [ ] Verify/test Windows and Linux bundles on real machines
- [ ] Optional: migrate legacy `v10`/`v11` Keychain vaults without the Electron build
