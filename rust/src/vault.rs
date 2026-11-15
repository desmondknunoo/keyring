//! Encrypted account vault.
//!
//! Byte-compatible with the Electron build (v2 format):
//!   file:  "v2:" + base64( iv[12] || tag[16] || ciphertext )
//!   key:   32 random bytes in `vault.key` (mode 600)
//!   plain: JSON array of accounts

use aes_gcm::aead::rand_core::RngCore;
use aes_gcm::aead::{Aead, OsRng};
use aes_gcm::{Aes256Gcm, KeyInit, Nonce};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde_json::Value;
use std::fs;
use std::io::Write;
use std::path::Path;

use crate::AppState;

const IV_LEN: usize = 12;
const TAG_LEN: usize = 16;

fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut opts = fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts.open(path)?;
    file.write_all(bytes)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

pub fn load_key(key_file: &Path) -> Result<[u8; 32], String> {
    if let Ok(bytes) = fs::read(key_file) {
        if bytes.len() == 32 {
            let mut key = [0u8; 32];
            key.copy_from_slice(&bytes);
            return Ok(key);
        }
    }
    let mut key = [0u8; 32];
    OsRng.fill_bytes(&mut key);
    if let Some(dir) = key_file.parent() {
        let _ = fs::create_dir_all(dir);
    }
    write_private(key_file, &key).map_err(|e| format!("could not create vault key: {e}"))?;
    Ok(key)
}

fn cipher(key_file: &Path) -> Result<Aes256Gcm, String> {
    let key = load_key(key_file)?;
    Aes256Gcm::new_from_slice(&key).map_err(|e| e.to_string())
}

pub fn encrypt(store_file: &Path, key_file: &Path, accounts: &Value) -> Result<(), String> {
    let cipher = cipher(key_file)?;
    let mut iv = [0u8; IV_LEN];
    OsRng.fill_bytes(&mut iv);

    let plain = serde_json::to_vec(accounts).map_err(|e| e.to_string())?;
    let sealed = cipher
        .encrypt(Nonce::from_slice(&iv), plain.as_slice())
        .map_err(|_| "encryption failed".to_string())?;

    // aes-gcm returns ciphertext || tag; the on-disk format is iv || tag || ciphertext.
    let (body, tag) = sealed.split_at(sealed.len() - TAG_LEN);
    let mut payload = Vec::with_capacity(IV_LEN + TAG_LEN + body.len());
    payload.extend_from_slice(&iv);
    payload.extend_from_slice(tag);
    payload.extend_from_slice(body);

    if let Some(dir) = store_file.parent() {
        let _ = fs::create_dir_all(dir);
    }
    fs::write(store_file, format!("v2:{}", STANDARD.encode(payload)))
        .map_err(|e| format!("could not write vault: {e}"))
}

pub fn decrypt(store_file: &Path, key_file: &Path) -> Result<Value, String> {
    let raw = fs::read(store_file).map_err(|e| format!("could not read vault: {e}"))?;

    if raw.len() < 3 {
        return Err("vault data truncated".into());
    }

    let head = &raw[..3];
    if head == b"v2:" {
        let cipher = cipher(key_file)?;
        let payload = STANDARD
            .decode(&raw[3..])
            .map_err(|_| "vault data is not valid base64".to_string())?;
        if payload.len() < IV_LEN + TAG_LEN {
            return Err("vault data truncated".into());
        }
        let iv = &payload[..IV_LEN];
        let tag = &payload[IV_LEN..IV_LEN + TAG_LEN];
        let body = &payload[IV_LEN + TAG_LEN..];

        let mut sealed = Vec::with_capacity(body.len() + TAG_LEN);
        sealed.extend_from_slice(body);
        sealed.extend_from_slice(tag);

        let plain = cipher
            .decrypt(Nonce::from_slice(iv), sealed.as_slice())
            .map_err(|_| "Could not decrypt vault (wrong or missing vault.key)".to_string())?;
        return serde_json::from_slice(&plain).map_err(|e| format!("vault JSON is invalid: {e}"));
    }

    if head == b"v10" || head == b"v11" {
        return Err(
            "This vault still uses the old macOS Keychain format. Launch the Electron build once \
             to upgrade it, or remove the vault and add your accounts again."
                .to_string(),
        );
    }

    // Very old stores were plain JSON; adopt them and upgrade to v2.
    let accounts: Value =
        serde_json::from_slice(&raw).map_err(|e| format!("unrecognised vault format: {e}"))?;
    encrypt(store_file, key_file, &accounts)?;
    Ok(accounts)
}

pub fn load_accounts(state: &AppState) -> Result<Value, String> {
    if !state.store_file.exists() {
        return Ok(Value::Array(vec![]));
    }
    decrypt(&state.store_file, &state.key_file)
}

pub fn migrate_store(state: &AppState) {
    if std::env::var("KEYRING_USER_DATA").is_ok() || state.store_file.exists() {
        return;
    }
    let Some(base) = state.user_data.parent() else {
        return;
    };
    for name in ["Authenticator", "authenticator-desktop"] {
        let src = base.join(name).join("auth-store.enc");
        if !src.exists() {
            continue;
        }
        if fs::create_dir_all(&state.user_data).is_err() {
            continue;
        }
        if fs::copy(&src, &state.store_file).is_ok() {
            eprintln!("keyring: migrated store from {}", src.display());
            return;
        }
    }
}
