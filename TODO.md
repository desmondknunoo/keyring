# Keyring — To do

_Last updated: 2026-10-27_

macOS menu bar TOTP authenticator (Google Authenticator style) with an encrypted local vault behind Touch ID or PIN. Electron 33 with electron-builder; v1.0.0 committed on 2026-09-27, followed by a large redesign that is still uncommitted.

## Done
- RFC 6238 TOTP codes (SHA1/SHA256/SHA512, 6–8 digits, custom period) with test vectors (`npm run test:totp`)
- Add accounts by manual secret, `otpauth://` link or QR image drag-and-drop; per-account QR export
- AES-256-GCM vault in `~/Library/Application Support/Keyring/`, with migration from the legacy Keychain-encrypted store
- Touch ID / PIN lock; all records erased after 6 failed attempts
- Menu bar (tray) app with `LSUIElement` packaging; `.dmg` and `.zip` builds via `npm run dist:mac`
- JSON backup export and import
- Smoke tests for boot, vault and hide-codes flows in real Electron windows (`npm run test:smoke`)
- `develop`-branch workflow with a pre-commit hook blocking commits on `main`
- Redesign (Oct 2026): blue theme, account cards with per-row countdown and icon actions, Settings view with sidebar (interface mode, auto-lock timer, clipboard auto-clear, launch at login, theme), settings saved via `settings-get`/`settings-set` IPC, new app and tray icons
- 160 brand logos in `src/logos/` generated from simple-icons by `tools/gen-logos.js`, with a monogram fallback; aliases only map names of the same company, so a brand without an icon never shows another brand's logo

## To do
- [x] Review and commit the redesign on `develop` (2026-10-27)
- [x] Keep `ui/` (9.3 MB of mockup PNGs and a PSD) out of git: added to `.gitignore`
- [x] Fix wrong brand logos: catch-all rows in `tools/gen-logos.js` made Discord, Slack and Zoom show Telegram, WhatsApp show Facebook, GitLab show GitHub, Okta show Auth0 and more
- [x] Fix clipboard auto-clear: codes are now copied and wiped by the main process (`copySecret` in `electron/main.js`, `clipboard-copy-secret` IPC), so they are cleared after `clipboardClearSec` even when Keyring is in the background, and on quit. A later copy by the user is left alone (2026-10-27)
- [ ] Simple mode hides `.card-actions` (`src/styles.css`), leaving no way to edit, delete or export an account's QR in that mode; confirm this is intended
- [ ] Fix camera QR scanning: the stream attaches but decodes zero frames on current macOS/Electron (README Known issues)
- [ ] De-duplicate accounts on import; re-importing the same file creates duplicates (README Known issues)
- [x] Run `npm run test:totp` and `npm run test:smoke` against the redesign (all pass, 2026-10-27)
- [ ] Merge `develop` into `main` and push (AGENTS.md workflow); the redesign and both logo and clipboard fixes are on `develop`
- [ ] Set a real `appId` (currently `com.local.keyring`) and add code signing / notarization to the electron-builder config for distribution
- [ ] Publish a GitHub release with the `.dmg` (none exists yet)

## Notes
- `ui/` holds the design mockups locally and is git-ignored.
- Regenerate logos with `npm install` then `node tools/gen-logos.js`; it prints the brands simple-icons has no icon for.
- Remote: https://github.com/desmondknunoo/keyring; enable the hook after cloning with `git config core.hooksPath .githooks`.
- Do not run `npm run icons`: it regenerates the legacy keyhole icon over the new artwork.
