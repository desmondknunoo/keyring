'use strict';
/*
 * Tauri bridge — exposes the `window.auth` API that src/app.js expects.
 * The UI is a plain static bundle; this maps it onto Rust commands.
 */
(function () {
  var T = window.__TAURI__;
  if (!T || !T.core || typeof T.core.invoke !== 'function') return;

  var invoke = T.core.invoke;
  var event = T.event;

  window.auth = {
    loadAccounts: function () { return invoke('store_load'); },
    saveAccounts: function (accounts) { return invoke('store_save', { accounts: accounts }); },
    storePath: function () { return invoke('store_path'); },
    encryptionAvailable: function () { return invoke('encryption_available'); },

    vaultStatus: function () { return invoke('vault_status'); },
    vaultSetupPin: function (pin) { return invoke('vault_setup_pin', { pin: pin }); },
    vaultVerifyPin: function (pin) { return invoke('vault_verify_pin', { pin: pin }); },
    vaultTouchId: function () { return invoke('vault_touchid'); },
    vaultLock: function () { return invoke('vault_lock'); },
    reauthTouchId: function () { return invoke('vault_reauth_touchid'); },
    reauthPin: function (pin) { return invoke('vault_reauth_pin', { pin: pin }); },
    setTheme: function (pref) { return invoke('theme_set', { pref: pref }); },
    copySecret: function (text) { return invoke('clipboard_copy_secret', { text: text }); },
    settingsGet: function () { return invoke('settings_get'); },
    settingsSet: function (patch) { return invoke('settings_set', { patch: patch }); },

    onVaultLocked: function (cb) {
      event.listen('vault-locked', function (e) { cb(e.payload); });
    },
    onWindowShown: function (cb) {
      event.listen('window-shown', function () { cb(); });
    },

    generateQR: function (text) { return invoke('generate_qr', { text: text }); },
    decodeQR: function (image) {
      return invoke('decode_qr', {
        data: Array.from(image.data),
        width: image.width,
        height: image.height
      });
    }
  };

  // WKWebView does not honour -webkit-app-region; Tauri needs this attribute.
  document.addEventListener('DOMContentLoaded', function () {
    document.querySelectorAll('.titlebar').forEach(function (el) {
      el.setAttribute('data-tauri-drag-region', '');
    });
  });

  // Harmless readiness ping (used by KEYRING_UI_SELFTEST in CI).
  try { invoke('ui_ready'); } catch (e) { /* ignore */ }
})();
