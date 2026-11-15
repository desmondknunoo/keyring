//! App settings — same file and keys as the Electron build.

use serde_json::{json, Map, Value};
use std::fs;
use std::path::Path;

pub fn defaults() -> Value {
    json!({
        "lockIdleMin": 5,
        "clipboardClearSec": 15,
        "openAtLogin": false,
        "mode": "advanced"
    })
}

pub fn load(path: &Path) -> Value {
    let mut base: Map<String, Value> = match fs::read(path)
        .ok()
        .and_then(|d| serde_json::from_slice::<Value>(&d).ok())
    {
        Some(Value::Object(map)) => map,
        _ => Map::new(),
    };
    if let Value::Object(def) = defaults() {
        for (key, value) in def {
            base.entry(key).or_insert(value);
        }
    }
    Value::Object(base)
}

/// Merge `patch` into the current settings and persist the result.
pub fn update(path: &Path, patch: Map<String, Value>) -> Result<Value, String> {
    let mut current = load(path);
    if let Value::Object(map) = &mut current {
        for (key, value) in patch {
            map.insert(key, value);
        }
    }
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    let pretty = serde_json::to_string_pretty(&current).map_err(|e| e.to_string())?;
    fs::write(path, pretty).map_err(|e| e.to_string())?;
    Ok(current)
}
