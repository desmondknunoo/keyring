const { contextBridge, ipcRenderer } = require('electron');
const QRCode = require('qrcode');
const jsQR = require('jsqr');

contextBridge.exposeInMainWorld('auth', {
  loadAccounts: () => ipcRenderer.invoke('store-load'),
  saveAccounts: (accounts) => ipcRenderer.invoke('store-save', accounts),
  storePath: () => ipcRenderer.invoke('store-path'),
  encryptionAvailable: () => ipcRenderer.invoke('encryption-available'),

  vaultStatus: () => ipcRenderer.invoke('vault-status'),
  vaultSetupPin: (pin) => ipcRenderer.invoke('vault-setup-pin', pin),
  vaultVerifyPin: (pin) => ipcRenderer.invoke('vault-verify-pin', pin),
  vaultTouchId: () => ipcRenderer.invoke('vault-touchid'),
  vaultLock: () => ipcRenderer.invoke('vault-lock'),
  reauthTouchId: () => ipcRenderer.invoke('vault-reauth-touchid'),
  reauthPin: (pin) => ipcRenderer.invoke('vault-reauth-pin', pin),
  setTheme: (pref) => ipcRenderer.invoke('theme-set', pref),
  copySecret: (text) => ipcRenderer.invoke('clipboard-copy-secret', text),
  settingsGet: () => ipcRenderer.invoke('settings-get'),
  settingsSet: (patch) => ipcRenderer.invoke('settings-set', patch),
  onVaultLocked: (cb) => ipcRenderer.on('vault-locked', (_evt, reason) => cb(reason)),
  onWindowShown: (cb) => ipcRenderer.on('window-shown', () => cb()),

  generateQR: async (text) => {
    try {
      const dataUrl = await QRCode.toDataURL(text, {
        width: 240,
        margin: 1,
        color: { dark: '#000000', light: '#ffffff' }
      });
      return { ok: true, dataUrl };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  },

  // imageData: { data: number[]|Uint8ClampedArray, width, height }
  decodeQR: async ({ data, width, height }) => {
    try {
      const clamped = Uint8ClampedArray.from(data);
      const result = jsQR(clamped, width, height);
      if (!result) return { ok: false, error: 'No QR code found in image' };
      return { ok: true, text: result.data };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  }
});
