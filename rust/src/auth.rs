//! PIN storage and failed-attempt policy.
//! Compatible with the Electron build: scrypt(N=16384, r=8, p=1, len=32),
//! hex salt + hex hash in `vault-auth.json`.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use subtle::ConstantTimeEq;

use crate::MAX_ATTEMPTS;

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct Auth {
    #[serde(default)]
    pub salt: String,
    #[serde(default)]
    pub hash: String,
    #[serde(default)]
    pub attempts: i64,
}

pub fn read(path: &Path) -> Option<Auth> {
    let data = fs::read(path).ok()?;
    serde_json::from_slice(&data).ok()
}

pub fn write(path: &Path, auth: &Auth) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    let json = serde_json::to_string(auth).map_err(|e| e.to_string())?;
    fs::write(path, json).map_err(|e| e.to_string())
}

pub fn is_pin_set(path: &Path) -> bool {
    read(path)
        .map(|a| !a.hash.is_empty() && !a.salt.is_empty())
        .unwrap_or(false)
}

fn hash_pin(pin: &str, salt_hex: &str) -> Result<String, String> {
    let salt = hex::decode(salt_hex).map_err(|_| "invalid salt".to_string())?;
    let params = scrypt::Params::new(14, 8, 1, 32).map_err(|e| e.to_string())?;
    let mut out = [0u8; 32];
    scrypt::scrypt(pin.as_bytes(), &salt, &params, &mut out).map_err(|e| e.to_string())?;
    Ok(hex::encode(out))
}

pub fn verify(path: &Path, pin: &str) -> bool {
    let Some(auth) = read(path) else {
        return false;
    };
    if auth.hash.is_empty() || auth.salt.is_empty() {
        return false;
    }
    let Ok(expected) = hex::decode(&auth.hash) else {
        return false;
    };
    let Ok(actual_hex) = hash_pin(pin, &auth.salt) else {
        return false;
    };
    let Ok(actual) = hex::decode(actual_hex) else {
        return false;
    };
    expected.len() == actual.len() && bool::from(expected.ct_eq(&actual))
}

pub fn setup(path: &Path, pin: &str) -> Result<(), String> {
    let mut salt = [0u8; 16];
    use aes_gcm::aead::rand_core::RngCore;
    aes_gcm::aead::OsRng.fill_bytes(&mut salt);
    let salt_hex = hex::encode(salt);
    let hash = hash_pin(pin, &salt_hex)?;
    write(
        path,
        &Auth {
            salt: salt_hex,
            hash,
            attempts: 0,
        },
    )
}

pub fn reset_failures(path: &Path) {
    if let Some(mut auth) = read(path) {
        if auth.attempts != 0 {
            auth.attempts = 0;
            let _ = write(path, &auth);
        }
    }
}

/// Returns (attempts left, wiped).
pub fn record_failure(auth_file: &Path, store_file: &Path) -> (i64, bool) {
    let mut auth = read(auth_file).unwrap_or_default();
    auth.attempts += 1;
    let mut wiped = false;
    if auth.attempts >= MAX_ATTEMPTS {
        let _ = fs::remove_file(store_file);
        let bak = format!("{}.bak", store_file.display());
        let _ = fs::remove_file(bak);
        auth.attempts = 0;
        wiped = true;
        eprintln!("keyring: records erased after repeated failed unlock attempts");
    }
    let _ = write(auth_file, &auth);
    (MAX_ATTEMPTS - auth.attempts, wiped)
}
