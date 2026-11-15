//! Keyring — Rust/Tauri desktop TOTP authenticator for macOS.
//!
//! Drop-in compatible with the Electron build: same data folder
//! (~/Library/Application Support/Keyring), same encrypted vault format,
//! same PIN file and settings file.

mod auth;
mod qr;
mod settings;
mod touchid;
mod vault;

use serde_json::{json, Map, Value};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};

#[cfg(target_os = "macos")]
use tauri::ActivationPolicy;

pub const PRODUCT: &str = "Keyring";
pub const MAX_ATTEMPTS: i64 = 6;

pub struct AppState {
    pub user_data: PathBuf,
    pub store_file: PathBuf,
    pub key_file: PathBuf,
    pub auth_file: PathBuf,
    pub settings_file: PathBuf,
    pub vault_unlocked: Mutex<bool>,
    pub clipboard: Mutex<Option<(String, u64)>>,
    pub idle_gen: AtomicU64,
    pub quitting: AtomicBool,
    pub toggle_item: Mutex<Option<MenuItem<tauri::Wry>>>,
}

fn user_data_dir() -> PathBuf {
    if let Ok(dir) = std::env::var("KEYRING_USER_DATA") {
        if !dir.is_empty() {
            return PathBuf::from(dir);
        }
    }

    #[cfg(target_os = "macos")]
    {
        let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
        PathBuf::from(home)
            .join("Library/Application Support")
            .join(PRODUCT)
    }

    #[cfg(target_os = "windows")]
    {
        let appdata = std::env::var("APPDATA").unwrap_or_else(|_| ".".to_string());
        PathBuf::from(appdata).join(PRODUCT)
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
        PathBuf::from(home).join(".local/share").join(PRODUCT)
    }
}

fn make_state() -> AppState {
    let dir = user_data_dir();
    AppState {
        store_file: dir.join("auth-store.enc"),
        key_file: dir.join("vault.key"),
        auth_file: dir.join("vault-auth.json"),
        settings_file: dir.join("settings.json"),
        user_data: dir,
        vault_unlocked: Mutex::new(false),
        clipboard: Mutex::new(None),
        idle_gen: AtomicU64::new(0),
        quitting: AtomicBool::new(false),
        toggle_item: Mutex::new(None),
    }
}

// ---------------------------------------------------------------- helpers

fn is_unlocked(state: &AppState) -> bool {
    *state.vault_unlocked.lock().unwrap()
}

fn unlock_vault(state: &AppState) {
    *state.vault_unlocked.lock().unwrap() = true;
    auth::reset_failures(&state.auth_file);
}

fn lock_vault(app: &AppHandle, state: &AppState, reason: &str) {
    *state.vault_unlocked.lock().unwrap() = false;
    cancel_idle(state);
    let _ = app.emit("vault-locked", reason);
}

fn status_obj(app: &AppHandle, state: &AppState) -> Value {
    let auth = auth::read(&state.auth_file);
    let attempts = auth.as_ref().map(|a| a.attempts).unwrap_or(0);
    let visible = app
        .get_webview_window("main")
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);
    json!({
        "pinSet": auth::is_pin_set(&state.auth_file),
        "attempts": attempts,
        "attemptsLeft": MAX_ATTEMPTS - attempts,
        "touchId": touchid::available(),
        "unlocked": is_unlocked(state),
        "windowVisible": visible
    })
}

fn with_status(app: &AppHandle, state: &AppState, mut result: Value) -> Value {
    let status = status_obj(app, state);
    if let (Value::Object(out), Value::Object(st)) = (&mut result, status) {
        for (key, value) in st {
            out.insert(key, value);
        }
    }
    result
}

fn clamp_number(value: &Value, fallback: f64, max: f64) -> f64 {
    let n = value.as_f64().unwrap_or(fallback);
    if n.is_finite() && n >= 0.0 {
        n.min(max)
    } else {
        fallback
    }
}

// ---------------------------------------------------------------- tray

fn set_toggle_label(state: &AppState, visible: bool) {
    if let Some(item) = state.toggle_item.lock().unwrap().as_ref() {
        let verb = if visible { "Hide" } else { "Show" };
        let _ = item.set_text(format!("{verb} {PRODUCT}"));
    }
}

fn toggle_window(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let visible = window.is_visible().unwrap_or(false);
    let state = app.state::<AppState>();
    if visible {
        let _ = window.hide();
        schedule_idle_lock(app);
    } else {
        let _ = window.show();
        let _ = window.set_focus();
        cancel_idle(&state);
        let _ = app.emit("window-shown", ());
    }
    set_toggle_label(&state, !visible);
}

fn quit_app(app: &AppHandle) {
    let state = app.state::<AppState>();
    state.quitting.store(true, Ordering::SeqCst);

    // Never leave a copied one-time code behind after quitting.
    let pending = state.clipboard.lock().unwrap().take();
    if let Some((text, _)) = pending {
        use tauri_plugin_clipboard_manager::ClipboardExt;
        let same = app
            .clipboard()
            .read_text()
            .map(|current| current == text)
            .unwrap_or(false);
        if same {
            let _ = app.clipboard().clear();
        }
    }
    app.exit(0);
}

fn build_tray(app: &mut tauri::App) -> tauri::Result<()> {
    let toggle = MenuItem::with_id(app, "toggle", format!("Hide {PRODUCT}"), true, None::<&str>)?;
    let lock = MenuItem::with_id(app, "lock", "Lock Now", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", format!("Quit {PRODUCT}"), true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&toggle, &lock, &separator, &quit])?;

    let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/tray-16.png"))?;

    TrayIconBuilder::with_id("main-tray")
        .icon(icon)
        .icon_as_template(true)
        .tooltip(PRODUCT)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "toggle" => toggle_window(app),
            "lock" => {
                let state = app.state::<AppState>();
                lock_vault(app, &state, "manual");
            }
            "quit" => quit_app(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_window(tray.app_handle());
            }
        })
        .build(app)?;

    *app.state::<AppState>().toggle_item.lock().unwrap() = Some(toggle);
    Ok(())
}

// ---------------------------------------------------------------- idle lock

fn lock_idle_ms(state: &AppState) -> u64 {
    if let Ok(raw) = std::env::var("KEYRING_LOCK_IDLE_MS") {
        if let Ok(ms) = raw.parse::<u64>() {
            return ms;
        }
    }
    let current = settings::load(&state.settings_file);
    let minutes = current
        .get("lockIdleMin")
        .and_then(|v| v.as_f64())
        .unwrap_or(5.0);
    if minutes > 0.0 {
        (minutes * 60_000.0) as u64
    } else {
        0
    }
}

fn cancel_idle(state: &AppState) {
    state.idle_gen.fetch_add(1, Ordering::SeqCst);
}

fn schedule_idle_lock(app: &AppHandle) {
    let state = app.state::<AppState>();
    if !is_unlocked(&state) {
        return;
    }
    let ms = lock_idle_ms(&state);
    if ms == 0 {
        return;
    }
    let generation = state.idle_gen.fetch_add(1, Ordering::SeqCst) + 1;
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(ms)).await;
        let state = app.state::<AppState>();
        if state.idle_gen.load(Ordering::SeqCst) == generation && is_unlocked(&state) {
            *state.vault_unlocked.lock().unwrap() = false;
            let _ = app.emit("vault-locked", "idle");
        }
    });
}

// ---------------------------------------------------------------- commands

#[tauri::command]
fn store_load(state: State<'_, AppState>) -> Value {
    if !is_unlocked(&state) {
        return json!({"ok": false, "locked": true});
    }
    match vault::load_accounts(&state) {
        Ok(accounts) => json!({"ok": true, "accounts": accounts}),
        Err(error) => {
            eprintln!("keyring: store-load failed: {error}");
            json!({"ok": false, "error": error})
        }
    }
}

#[tauri::command]
fn store_save(state: State<'_, AppState>, accounts: Value) -> Value {
    if !is_unlocked(&state) {
        return json!({"ok": false, "locked": true});
    }
    match vault::encrypt(&state.store_file, &state.key_file, &accounts) {
        Ok(()) => json!({"ok": true}),
        Err(error) => json!({"ok": false, "error": error}),
    }
}

#[tauri::command]
fn store_path(state: State<'_, AppState>) -> Value {
    json!({"path": state.store_file.to_string_lossy()})
}

#[tauri::command]
fn encryption_available() -> Value {
    json!({"available": true})
}

#[tauri::command]
fn vault_status(app: AppHandle, state: State<'_, AppState>) -> Value {
    status_obj(&app, &state)
}

#[tauri::command]
fn vault_lock(app: AppHandle, state: State<'_, AppState>) -> Value {
    lock_vault(&app, &state, "manual");
    with_status(&app, &state, json!({"ok": true}))
}

#[tauri::command]
fn vault_setup_pin(app: AppHandle, state: State<'_, AppState>, pin: String) -> Value {
    if !(4..=8).contains(&pin.len()) || !pin.chars().all(|c| c.is_ascii_digit()) {
        return with_status(
            &app,
            &state,
            json!({"ok": false, "error": "PIN must be 4–8 digits"}),
        );
    }
    if let Err(error) = auth::setup(&state.auth_file, &pin) {
        return with_status(&app, &state, json!({"ok": false, "error": error}));
    }
    unlock_vault(&state);
    with_status(&app, &state, json!({"ok": true}))
}

#[tauri::command]
fn vault_verify_pin(app: AppHandle, state: State<'_, AppState>, pin: String) -> Value {
    if is_unlocked(&state) {
        return with_status(&app, &state, json!({"ok": true}));
    }
    if !auth::is_pin_set(&state.auth_file) {
        return with_status(
            &app,
            &state,
            json!({"ok": false, "error": "PIN not set up"}),
        );
    }
    if auth::verify(&state.auth_file, &pin) {
        unlock_vault(&state);
        return with_status(&app, &state, json!({"ok": true}));
    }
    let (attempts_left, wiped) = auth::record_failure(&state.auth_file, &state.store_file);
    with_status(
        &app,
        &state,
        json!({"ok": false, "wiped": wiped, "attemptsLeft": attempts_left, "error": "Incorrect PIN"}),
    )
}

#[tauri::command]
async fn vault_touchid(app: AppHandle) -> Value {
    let state = app.state::<AppState>();
    if is_unlocked(&state) {
        return with_status(&app, &state, json!({"ok": true}));
    }
    if !auth::is_pin_set(&state.auth_file) || !touchid::available() {
        return with_status(&app, &state, json!({"ok": false, "cancelled": true}));
    }

    let outcome = tauri::async_runtime::spawn_blocking(|| touchid::prompt("Unlock Keyring")).await;
    let state = app.state::<AppState>();
    match outcome {
        Ok(Ok(())) => {
            unlock_vault(&state);
            with_status(&app, &state, json!({"ok": true}))
        }
        Ok(Err(touchid::TouchError::Cancelled)) => {
            with_status(&app, &state, json!({"ok": false, "cancelled": true}))
        }
        Ok(Err(touchid::TouchError::Failed(message))) => {
            let (attempts_left, wiped) =
                auth::record_failure(&state.auth_file, &state.store_file);
            with_status(
                &app,
                &state,
                json!({"ok": false, "cancelled": false, "wiped": wiped,
                       "attemptsLeft": attempts_left, "error": message}),
            )
        }
        Err(error) => with_status(
            &app,
            &state,
            json!({"ok": false, "cancelled": false, "error": error.to_string()}),
        ),
    }
}

#[tauri::command]
async fn vault_reauth_touchid(app: AppHandle) -> Value {
    let state = app.state::<AppState>();
    if !is_unlocked(&state) {
        return with_status(&app, &state, json!({"ok": false, "locked": true}));
    }
    if !touchid::available() {
        return with_status(&app, &state, json!({"ok": false, "cancelled": true}));
    }
    let outcome =
        tauri::async_runtime::spawn_blocking(|| touchid::prompt("Show codes in Keyring")).await;
    let state = app.state::<AppState>();
    match outcome {
        Ok(Ok(())) => with_status(&app, &state, json!({"ok": true})),
        Ok(Err(touchid::TouchError::Cancelled)) => {
            with_status(&app, &state, json!({"ok": false, "cancelled": true}))
        }
        Ok(Err(touchid::TouchError::Failed(message))) => with_status(
            &app,
            &state,
            json!({"ok": false, "cancelled": false, "error": message}),
        ),
        Err(error) => with_status(
            &app,
            &state,
            json!({"ok": false, "cancelled": false, "error": error.to_string()}),
        ),
    }
}

#[tauri::command]
fn vault_reauth_pin(app: AppHandle, state: State<'_, AppState>, pin: String) -> Value {
    if !is_unlocked(&state) {
        return with_status(&app, &state, json!({"ok": false, "locked": true}));
    }
    if !auth::is_pin_set(&state.auth_file) {
        return with_status(
            &app,
            &state,
            json!({"ok": false, "error": "PIN not set up"}),
        );
    }
    if auth::verify(&state.auth_file, &pin) {
        auth::reset_failures(&state.auth_file);
        return with_status(&app, &state, json!({"ok": true}));
    }
    let (attempts_left, wiped) = auth::record_failure(&state.auth_file, &state.store_file);
    if wiped {
        lock_vault(&app, &state, "wiped");
    }
    with_status(
        &app,
        &state,
        json!({"ok": false, "wiped": wiped, "attemptsLeft": attempts_left, "error": "Incorrect PIN"}),
    )
}

#[tauri::command]
fn theme_set(app: AppHandle, pref: String) -> Value {
    let theme = match pref.as_str() {
        "light" => Some(tauri::Theme::Light),
        "dark" => Some(tauri::Theme::Dark),
        _ => None,
    };
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_theme(theme);
    }
    let normalized = match pref.as_str() {
        "light" | "dark" => pref.as_str(),
        _ => "system",
    };
    json!({"ok": true, "pref": normalized})
}

#[tauri::command]
fn clipboard_copy_secret(app: AppHandle, state: State<'_, AppState>, text: String) -> Value {
    use tauri_plugin_clipboard_manager::ClipboardExt;

    if text.is_empty() {
        return json!({"ok": false, "error": "Nothing to copy"});
    }
    if let Err(error) = app.clipboard().write_text(&text) {
        return json!({"ok": false, "error": error.to_string()});
    }

    let seconds = settings::load(&state.settings_file)
        .get("clipboardClearSec")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0) as u64;

    let mut guard = state.clipboard.lock().unwrap();
    let generation = guard.as_ref().map(|(_, gen)| *gen).unwrap_or(0) + 1;
    if seconds == 0 {
        *guard = None;
        return json!({"ok": true});
    }
    *guard = Some((text.clone(), generation));
    drop(guard);

    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(seconds)).await;
        let state = app.state::<AppState>();
        let should_clear = {
            let mut guard = state.clipboard.lock().unwrap();
            let matches = guard
                .as_ref()
                .map(|(copy, gen)| *gen == generation && *copy == text)
                .unwrap_or(false);
            if matches {
                *guard = None;
            }
            matches
        };
        if should_clear {
            let current = app.clipboard().read_text().unwrap_or_default();
            if current == text {
                let _ = app.clipboard().clear();
            }
        }
    });
    json!({"ok": true})
}

#[tauri::command]
fn settings_get(state: State<'_, AppState>) -> Value {
    json!({"ok": true, "settings": settings::load(&state.settings_file)})
}

#[tauri::command]
fn settings_set(app: AppHandle, state: State<'_, AppState>, patch: Value) -> Value {
    let before = settings::load(&state.settings_file);
    let mut allowed = Map::new();

    if let Some(value) = patch.get("lockIdleMin") {
        allowed.insert(
            "lockIdleMin".into(),
            json!(clamp_number(value, 5.0, 240.0)),
        );
    }
    if let Some(value) = patch.get("clipboardClearSec") {
        allowed.insert(
            "clipboardClearSec".into(),
            json!(clamp_number(value, 15.0, 300.0)),
        );
    }
    if let Some(value) = patch.get("openAtLogin") {
        allowed.insert("openAtLogin".into(), json!(value.as_bool().unwrap_or(false)));
    }
    if let Some(value) = patch.get("mode") {
        let mode = if value.as_str() == Some("simple") {
            "simple"
        } else {
            "advanced"
        };
        allowed.insert("mode".into(), json!(mode));
    }

    let next = match settings::update(&state.settings_file, allowed) {
        Ok(next) => next,
        Err(error) => return json!({"ok": false, "error": error}),
    };

    if before.get("openAtLogin") != next.get("openAtLogin") {
        use tauri_plugin_autostart::ManagerExt;
        let manager = app.autolaunch();
        let enabled = next
            .get("openAtLogin")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let _ = if enabled { manager.enable() } else { manager.disable() };
    }

    if before.get("lockIdleMin") != next.get("lockIdleMin") {
        cancel_idle(&state);
        if is_unlocked(&state) {
            schedule_idle_lock(&app);
        }
    }

    json!({"ok": true, "settings": next})
}

#[tauri::command]
fn generate_qr(text: String) -> Value {
    match qr::generate(&text) {
        Ok(data_url) => json!({"ok": true, "dataUrl": data_url}),
        Err(error) => json!({"ok": false, "error": error}),
    }
}

#[tauri::command]
fn decode_qr(data: Vec<u8>, width: usize, height: usize) -> Value {
    match qr::decode(&data, width, height) {
        Ok(text) => json!({"ok": true, "text": text}),
        Err(error) => json!({"ok": false, "error": error}),
    }
}

#[tauri::command]
fn ui_ready(app: AppHandle) -> Value {
    // The bridge calls this once the web UI has booted. In selftest mode it is
    // also the signal that the frontend loaded successfully, then we exit.
    if std::env::var("KEYRING_UI_SELFTEST").is_ok() {
        println!("selftest: ui booted, bridge active");
        app.exit(0);
    }
    json!({"ok": true})
}

// ---------------------------------------------------------------- main

fn main() {
    // Diagnostic mode: decrypt the configured vault and print a summary, then
    // exit without starting the GUI (used by tooling and CI smoke checks).
    if std::env::var("KEYRING_SELFTEST").is_ok() {
        let state = make_state();

        if std::env::var("KEYRING_SELFTEST_WRITE").is_ok() {
            let accounts = vault::load_accounts(&state).unwrap_or(Value::Array(vec![]));
            vault::encrypt(&state.store_file, &state.key_file, &accounts).expect("save vault");
            let again = vault::load_accounts(&state).expect("reload vault");
            assert_eq!(accounts, again, "round-trip mismatch");
            println!("selftest: write round-trip ok");
        }

        if std::env::var("KEYRING_SELFTEST_AUTH").is_ok() {
            auth::setup(&state.auth_file, "1234").expect("set pin");
            assert!(auth::verify(&state.auth_file, "1234"), "pin should verify");
            assert!(!auth::verify(&state.auth_file, "9999"), "wrong pin must fail");
            println!("selftest: pin setup/verify ok");
        }

        match vault::load_accounts(&state) {
            Ok(Value::Array(items)) => println!("selftest: ok, {} accounts", items.len()),
            Ok(_) => println!("selftest: ok, non-array vault"),
            Err(error) => {
                eprintln!("selftest: failed: {error}");
                std::process::exit(1);
            }
        }
        return;
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .manage(make_state())
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(ActivationPolicy::Accessory);

            vault::migrate_store(&app.state::<AppState>());
            build_tray(app)?;
            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                let app = window.app_handle();
                let state = app.state::<AppState>();
                if !state.quitting.load(Ordering::SeqCst) {
                    api.prevent_close();
                    let _ = window.hide();
                    schedule_idle_lock(app);
                    set_toggle_label(&state, false);
                }
            }
            WindowEvent::Focused(true) => {
                cancel_idle(&window.app_handle().state::<AppState>());
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            store_load,
            store_save,
            store_path,
            encryption_available,
            vault_status,
            vault_lock,
            vault_setup_pin,
            vault_verify_pin,
            vault_touchid,
            vault_reauth_touchid,
            vault_reauth_pin,
            theme_set,
            clipboard_copy_secret,
            settings_get,
            settings_set,
            generate_qr,
            decode_qr,
            ui_ready
        ])
        .run(tauri::generate_context!())
        .expect("error while running Keyring");
}
