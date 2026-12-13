use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use chrono::Utc;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;

use crate::models::{
    ImportApplyResult, ImportPreviewResult, KeyfileMode, UnlockedVaultBundle, VaultEntry,
    VaultStatusInfo, VaultUiPrefs,
};
use crate::vault::crypto::{
    atomic_write_bytes, build_header_slots, create_new_vault_file, create_pin_seal_config,
    generate_keyfile_document, read_keyfile_secret, read_vault_header, seal_session_for_pin,
    unlock_vault_with_credentials, unlock_vault_with_dpapi_slot, unseal_pin_session,
    write_keyfile_to_path, write_vault_file, KdfParams, KvltHeader, PinSealedSession, VaultKey,
    VaultPayload,
};
use crate::vault::importer::{apply_imported_entries, preview_import_file};
use crate::vault::win_hello::{is_hello_available, request_hello_verification};

const CONFIG_FILE_NAME: &str = "vault_config.json";
const DEFAULT_VAULT_FILENAME: &str = "vault.onepass";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct VaultConfig {
    active_vault_path: Option<String>,
    #[serde(default)]
    last_keyfile_path: Option<String>,
    #[serde(default)]
    pin_failures: HashMap<String, u8>,
}

pub struct UnlockedVault {
    pub key: VaultKey,
    pub header: KvltHeader,
    pub payload: VaultPayload,
    pub last_activity: Instant,
}

pub struct VaultSession {
    pub active_path: Option<PathBuf>,
    pub unlocked: Option<UnlockedVault>,
    pub pin_locked: Option<PinSealedSession>,
}

impl Default for VaultSession {
    fn default() -> Self {
        Self {
            active_path: None,
            unlocked: None,
            pin_locked: None,
        }
    }
}

pub struct VaultState(pub Mutex<VaultSession>);

impl VaultState {
    pub fn new() -> Self {
        Self(Mutex::new(VaultSession::default()))
    }
}

pub fn default_vault_dir(app: &AppHandle) -> PathBuf {
    app.path()
        .app_local_data_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
}

fn config_path(app: &AppHandle) -> PathBuf {
    default_vault_dir(app).join(CONFIG_FILE_NAME)
}

fn load_config(app: &AppHandle) -> VaultConfig {
    let p = config_path(app);
    if let Ok(raw) = fs::read(&p) {
        if let Ok(cfg) = serde_json::from_slice::<VaultConfig>(&raw) {
            return cfg;
        }
    }
    VaultConfig::default()
}

fn save_config(app: &AppHandle, cfg: &VaultConfig) -> Result<(), String> {
    let p = config_path(app);
    let bytes = serde_json::to_vec_pretty(cfg)
        .map_err(|e| format!("Failed to serialize vault config: {e}"))?;
    atomic_write_bytes(&p, &bytes, false)
}

fn push_unique_path(list: &mut Vec<String>, candidate: &Path) {
    if !candidate.is_file() {
        return;
    }
    let cand_str = candidate.to_string_lossy().to_string();
    let cand_lower = cand_str.to_lowercase();
    if !list.iter().any(|existing| existing.to_lowercase() == cand_lower) {
        list.push(cand_str);
    }
}

fn scan_dir_for_ext(dir: &Path, target_ext: &str, out: &mut Vec<String>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut found: Vec<PathBuf> = entries
        .filter_map(|e| e.ok().map(|entry| entry.path()))
        .filter(|p| {
            p.is_file()
                && p.extension()
                    .and_then(|s| s.to_str())
                    .map(|ext| ext.eq_ignore_ascii_case(target_ext))
                    .unwrap_or(false)
        })
        .collect();
    found.sort();
    for p in found {
        push_unique_path(out, &p);
    }
}

fn collect_detected_files(
    app: &AppHandle,
    active_vault: Option<&Path>,
    cfg: &VaultConfig,
    keyfile_mode: &KeyfileMode,
) -> (Option<String>, Vec<String>, Vec<String>) {
    let def_dir = default_vault_dir(app);
    let mut detected_vaults: Vec<String> = Vec::new();
    let mut detected_keyfiles: Vec<String> = Vec::new();

    if let Some(vp) = active_vault {
        push_unique_path(&mut detected_vaults, vp);
        if let Some(parent) = vp.parent() {
            scan_dir_for_ext(parent, "onepass", &mut detected_vaults);
            scan_dir_for_ext(parent, "onx", &mut detected_vaults);
            scan_dir_for_ext(parent, "kvlt", &mut detected_vaults);
        }
    }
    scan_dir_for_ext(&def_dir, "onepass", &mut detected_vaults);
    scan_dir_for_ext(&def_dir, "onx", &mut detected_vaults);
    scan_dir_for_ext(&def_dir, "kvlt", &mut detected_vaults);

    if let Some(ref last_kf) = cfg.last_keyfile_path {
        let pb = PathBuf::from(last_kf.trim());
        push_unique_path(&mut detected_keyfiles, &pb);
    }
    if let Some(vp) = active_vault {
        if let Some(parent) = vp.parent() {
            scan_dir_for_ext(parent, "onekey", &mut detected_keyfiles);
            scan_dir_for_ext(parent, "onxkey", &mut detected_keyfiles);
        }
    }
    scan_dir_for_ext(&def_dir, "onekey", &mut detected_keyfiles);
    scan_dir_for_ext(&def_dir, "onxkey", &mut detected_keyfiles);

    let suggested_keyfile_path = if *keyfile_mode != KeyfileMode::None {
        detected_keyfiles.first().cloned()
    } else {
        None
    };

    (suggested_keyfile_path, detected_keyfiles, detected_vaults)
}

pub fn resolve_active_vault_path(app: &AppHandle, session: &mut VaultSession) -> Option<PathBuf> {
    if let Some(ref p) = session.active_path {
        if p.exists() {
            return Some(p.clone());
        }
    }
    let cfg = load_config(app);
    if let Some(path_str) = cfg.active_vault_path {
        let pb = PathBuf::from(path_str);
        if pb.exists() {
            session.active_path = Some(pb.clone());
            return Some(pb);
        }
    }
    let def_dir = default_vault_dir(app);
    let default_file = def_dir.join(DEFAULT_VAULT_FILENAME);
    if default_file.exists() {
        session.active_path = Some(default_file.clone());
        return Some(default_file);
    }
    let mut fallback_vaults = Vec::new();
    scan_dir_for_ext(&def_dir, "onepass", &mut fallback_vaults);
    scan_dir_for_ext(&def_dir, "onx", &mut fallback_vaults);
    scan_dir_for_ext(&def_dir, "kvlt", &mut fallback_vaults);
    if let Some(first) = fallback_vaults.first() {
        let pb = PathBuf::from(first);
        if pb.exists() {
            session.active_path = Some(pb.clone());
            return Some(pb);
        }
    }
    session.active_path = None;
    None
}

fn format_kdf_summary(kdf: &KdfParams) -> String {
    format!(
        "Argon2id · {} MiB · {} iter + XChaCha20-Poly1305",
        kdf.m_cost_kib / 1024,
        kdf.t_cost
    )
}

fn build_status(app: &AppHandle, session: &mut VaultSession) -> VaultStatusInfo {
    let def_dir = default_vault_dir(app).to_string_lossy().to_string();
    let hello_avail = is_hello_available();
    let cfg = load_config(app);

    if let Some(ref unlocked) = session.unlocked {
        let active_pb = session.active_path.clone();
        let path_str = active_pb.as_ref().map(|p| p.to_string_lossy().to_string());
        let (suggested_keyfile_path, detected_keyfiles, detected_vaults) = collect_detected_files(
            app,
            active_pb.as_deref(),
            &cfg,
            &unlocked.header.keyfile_mode,
        );
        return VaultStatusInfo {
            state: "unlocked".to_string(),
            vault_path: path_str,
            vault_name: Some(unlocked.header.vault_name.clone()),
            default_vault_dir: def_dir,
            keyfile_mode: unlocked.header.keyfile_mode.clone(),
            suggested_keyfile_path,
            detected_keyfiles,
            detected_vaults,
            has_quick_unlock: unlocked.header.slots.hello_dpapi.is_some(),
            has_pin_unlock: false,
            has_pin_configured: unlocked.payload.prefs.pin_seal.is_some(),
            hello_available: hello_avail,
            entry_count: Some(unlocked.payload.entries.len()),
            updated_at: Some(unlocked.header.updated_at.clone()),
            kdf_summary: Some(format_kdf_summary(&unlocked.header.kdf)),
        };
    }

    if let Some(ref sealed_pin) = session.pin_locked {
        let active_pb = session.active_path.clone();
        let path_str = active_pb.as_ref().map(|p| p.to_string_lossy().to_string());
        let hdr_opt = active_pb.as_deref().and_then(|p| read_vault_header(p).ok());
        let km = hdr_opt
            .as_ref()
            .map(|h| h.keyfile_mode.clone())
            .unwrap_or(KeyfileMode::None);
        let (suggested_keyfile_path, detected_keyfiles, detected_vaults) =
            collect_detected_files(app, active_pb.as_deref(), &cfg, &km);
        let pin_ready = sealed_pin.attempts_left > 0;
        return VaultStatusInfo {
            state: if pin_ready {
                "pin_locked".to_string()
            } else {
                "locked".to_string()
            },
            vault_path: path_str,
            vault_name: hdr_opt.as_ref().map(|h| h.vault_name.clone()),
            default_vault_dir: def_dir,
            keyfile_mode: km,
            suggested_keyfile_path,
            detected_keyfiles,
            detected_vaults,
            has_quick_unlock: hdr_opt
                .as_ref()
                .map(|h| h.slots.hello_dpapi.is_some())
                .unwrap_or(false),
            has_pin_unlock: pin_ready,
            has_pin_configured: pin_ready,
            hello_available: hello_avail,
            entry_count: None,
            updated_at: hdr_opt.as_ref().map(|h| h.updated_at.clone()),
            kdf_summary: hdr_opt.as_ref().map(|h| format_kdf_summary(&h.kdf)),
        };
    }

    if let Some(active_path) = resolve_active_vault_path(app, session) {
        match read_vault_header(&active_path) {
            Ok(hdr) => {
                let (suggested_keyfile_path, detected_keyfiles, detected_vaults) =
                    collect_detected_files(app, Some(&active_path), &cfg, &hdr.keyfile_mode);
                VaultStatusInfo {
                    state: "locked".to_string(),
                    vault_path: Some(active_path.to_string_lossy().to_string()),
                    vault_name: Some(hdr.vault_name),
                    default_vault_dir: def_dir,
                    keyfile_mode: hdr.keyfile_mode,
                    suggested_keyfile_path,
                    detected_keyfiles,
                    detected_vaults,
                    has_quick_unlock: hdr.slots.hello_dpapi.is_some(),
                    has_pin_unlock: false,
                    has_pin_configured: false,
                    hello_available: hello_avail,
                    entry_count: None,
                    updated_at: Some(hdr.updated_at),
                    kdf_summary: Some(format_kdf_summary(&hdr.kdf)),
                }
            }
            Err(_) => {
                let (suggested_keyfile_path, detected_keyfiles, detected_vaults) =
                    collect_detected_files(app, Some(&active_path), &cfg, &KeyfileMode::None);
                VaultStatusInfo {
                    state: "locked".to_string(),
                    vault_path: Some(active_path.to_string_lossy().to_string()),
                    vault_name: active_path
                        .file_stem()
                        .and_then(|s| s.to_str())
                        .map(|s| s.to_string()),
                    default_vault_dir: def_dir,
                    keyfile_mode: KeyfileMode::None,
                    suggested_keyfile_path,
                    detected_keyfiles,
                    detected_vaults,
                    has_quick_unlock: false,
                    has_pin_unlock: false,
                    has_pin_configured: false,
                    hello_available: hello_avail,
                    entry_count: None,
                    updated_at: None,
                    kdf_summary: None,
                }
            }
        }
    } else {
        let (suggested_keyfile_path, detected_keyfiles, detected_vaults) =
            collect_detected_files(app, None, &cfg, &KeyfileMode::None);
        VaultStatusInfo {
            state: "needs_setup".to_string(),
            vault_path: None,
            vault_name: None,
            default_vault_dir: def_dir,
            keyfile_mode: KeyfileMode::None,
            suggested_keyfile_path,
            detected_keyfiles,
            detected_vaults,
            has_quick_unlock: false,
            has_pin_unlock: false,
            has_pin_configured: false,
            hello_available: hello_avail,
            entry_count: None,
            updated_at: None,
            kdf_summary: None,
        }
    }
}

pub fn lock_session_now(app: &AppHandle, state: &VaultState) -> VaultStatusInfo {
    let mut guard = state.0.lock().unwrap();
    if let Some(unlocked) = guard.unlocked.take() {
        let allow_pin_seal = unlocked.payload.prefs.timeout_action != "logout";
        if allow_pin_seal {
            if let Some(ref seal_cfg) = unlocked.payload.prefs.pin_seal {
                if let Ok(sealed) = seal_session_for_pin(
                    seal_cfg,
                    &unlocked.key,
                    &unlocked.header,
                    &unlocked.payload,
                ) {
                    guard.pin_locked = Some(sealed);
                }
            }
        }
    }
    let status = build_status(app, &mut guard);
    drop(guard);
    let _ = app.emit("vault-locked", &status);
    status
}

pub fn full_lock_session_now(app: &AppHandle, state: &VaultState) -> VaultStatusInfo {
    let mut guard = state.0.lock().unwrap();
    guard.unlocked = None;
    guard.pin_locked = None;
    let status = build_status(app, &mut guard);
    drop(guard);
    let _ = app.emit("vault-locked", &status);
    status
}

pub fn check_auto_lock_tick(app: &AppHandle) {
    let state = app.state::<VaultState>();
    let should_lock = {
        let guard = state.0.lock().unwrap();
        if let Some(ref unlocked) = guard.unlocked {
            let secs: Option<u64> = match unlocked.payload.prefs.auto_lock_timeout.as_str() {
                "1m" => Some(60),
                "5m" => Some(5 * 60),
                "10m" => Some(10 * 60),
                "15m" => Some(15 * 60),
                _ => None,
            };
            if let Some(limit) = secs {
                unlocked.last_activity.elapsed() >= Duration::from_secs(limit)
            } else {
                false
            }
        } else {
            false
        }
    };
    if should_lock {
        let _ = lock_session_now(app, &state);
    }
}

pub fn should_run_in_tray(app: &AppHandle) -> (bool, bool) {
    let state = app.state::<VaultState>();
    let guard = state.0.lock().unwrap();
    if let Some(ref unlocked) = guard.unlocked {
        let run_in_tray = unlocked.payload.prefs.run_in_tray;
        let lock_on_min = unlocked.payload.prefs.auto_lock_timeout == "minimize";
        (run_in_tray, lock_on_min)
    } else {
        // When locked or in setup, allow tray if configured in settings/default
        (true, false)
    }
}

#[tauri::command]
pub fn vault_get_status(app: AppHandle, state: State<'_, VaultState>) -> VaultStatusInfo {
    let mut guard = state.0.lock().unwrap();
    build_status(&app, &mut guard)
}

#[tauri::command]
pub async fn vault_browse_folder(
    app: AppHandle,
    title: Option<String>,
) -> Result<Option<String>, String> {
    let mut builder = app.dialog().file();
    if let Some(t) = title {
        builder = builder.set_title(t);
    }
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    builder.pick_folder(move |folder| {
        let _ = tx.send(folder.and_then(|f| f.into_path().ok()));
    });
    let picked = tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .map_err(|e| e.to_string())?;
    Ok(picked.map(|p| p.to_string_lossy().to_string()))
}

#[tauri::command]
pub async fn vault_browse_open_file(
    app: AppHandle,
    title: Option<String>,
    filter_name: Option<String>,
    extensions: Option<Vec<String>>,
) -> Result<Option<String>, String> {
    let mut builder = app.dialog().file();
    if let Some(t) = title {
        builder = builder.set_title(t);
    }
    if let Some(exts) = extensions {
        let refs: Vec<&str> = exts.iter().map(|s| s.as_str()).collect();
        builder = builder.add_filter(filter_name.as_deref().unwrap_or("Files"), &refs);
    }
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    builder.pick_file(move |file| {
        let _ = tx.send(file.and_then(|f| f.into_path().ok()));
    });
    let picked = tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .map_err(|e| e.to_string())?;
    Ok(picked.map(|p| p.to_string_lossy().to_string()))
}

#[tauri::command]
pub async fn vault_browse_save_file(
    app: AppHandle,
    title: Option<String>,
    default_name: Option<String>,
    filter_name: Option<String>,
    extensions: Option<Vec<String>>,
) -> Result<Option<String>, String> {
    let mut builder = app.dialog().file();
    if let Some(t) = title {
        builder = builder.set_title(t);
    }
    if let Some(name) = default_name {
        builder = builder.set_file_name(name);
    }
    if let Some(exts) = extensions {
        let refs: Vec<&str> = exts.iter().map(|s| s.as_str()).collect();
        builder = builder.add_filter(filter_name.as_deref().unwrap_or("Files"), &refs);
    }
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    builder.save_file(move |file| {
        let _ = tx.send(file.and_then(|f| f.into_path().ok()));
    });
    let picked = tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .map_err(|e| e.to_string())?;
    Ok(picked.map(|p| p.to_string_lossy().to_string()))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateVaultRequest {
    pub vault_name: String,
    pub target_dir: Option<String>,
    pub password: String,
    pub keyfile_mode: KeyfileMode,
    pub keyfile_save_path: Option<String>,
    pub enable_hello: bool,
    pub initial_entries: Option<Vec<VaultEntry>>,
}

#[tauri::command]
pub async fn vault_create(
    app: AppHandle,
    state: State<'_, VaultState>,
    request: CreateVaultRequest,
) -> Result<UnlockedVaultBundle, String> {
    let dir = match request.target_dir.as_deref().map(str::trim) {
        Some(s) if !s.is_empty() => PathBuf::from(s),
        _ => default_vault_dir(&app),
    };
    let mut file_stem = request
        .vault_name
        .trim()
        .chars()
        .map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect::<String>();
    if file_stem.is_empty() {
        file_stem = "vault".to_string();
    }
    let vault_file_name = if file_stem.eq_ignore_ascii_case("onepass") || file_stem.eq_ignore_ascii_case("onxpass") || file_stem.eq_ignore_ascii_case("keyvault") || file_stem.eq_ignore_ascii_case("personal") {
        DEFAULT_VAULT_FILENAME.to_string()
    } else {
        format!("{file_stem}.onepass")
    };
    let vault_path = dir.join(vault_file_name);

    let (keyfile_secret, saved_keyfile_path) = if request.keyfile_mode != KeyfileMode::None {
        let (doc, secret) = generate_keyfile_document()?;
        let kf_path = match request.keyfile_save_path.as_deref().map(str::trim) {
            Some(s) if !s.is_empty() => PathBuf::from(s),
            _ => dir.join("OnePass.onekey"),
        };
        write_keyfile_to_path(&kf_path, &doc)?;
        (Some(secret), Some(kf_path.to_string_lossy().to_string()))
    } else {
        (None, None)
    };

    let mut prefs = VaultUiPrefs::default();
    prefs.vault_path = vault_path.to_string_lossy().to_string();
    prefs.unlock_biometrics = request.enable_hello;

    let payload = VaultPayload {
        entries: request.initial_entries.unwrap_or_default(),
        prefs: prefs.clone(),
    };

    let vpath_clone = vault_path.clone();
    let vname = if request.vault_name.trim().is_empty() {
        "My OnePass".to_string()
    } else {
        request.vault_name.trim().to_string()
    };
    let pw = request.password.clone();
    let kf_mode = request.keyfile_mode.clone();
    let enable_hello = request.enable_hello;
    let payload_clone = payload.clone();

    let (vault_key, header) = tauri::async_runtime::spawn_blocking(move || {
        create_new_vault_file(
            &vpath_clone,
            &vname,
            &pw,
            kf_mode,
            keyfile_secret.as_deref(),
            enable_hello,
            &payload_clone,
        )
    })
    .await
    .map_err(|e| e.to_string())??;

    save_config(
        &app,
        &VaultConfig {
            active_vault_path: Some(vault_path.to_string_lossy().to_string()),
            last_keyfile_path: saved_keyfile_path,
            pin_failures: HashMap::new(),
        },
    )?;

    let mut guard = state.0.lock().unwrap();
    guard.active_path = Some(vault_path);
    guard.pin_locked = None;
    guard.unlocked = Some(UnlockedVault {
        key: vault_key,
        header,
        payload: payload.clone(),
        last_activity: Instant::now(),
    });
    let status = build_status(&app, &mut guard);
    Ok(UnlockedVaultBundle {
        status,
        entries: payload.entries,
        prefs: payload.prefs,
    })
}

#[tauri::command]
pub async fn vault_unlock(
    app: AppHandle,
    state: State<'_, VaultState>,
    password: Option<String>,
    keyfile_path: Option<String>,
) -> Result<UnlockedVaultBundle, String> {
    let vault_path = {
        let mut guard = state.0.lock().unwrap();
        resolve_active_vault_path(&app, &mut guard)
            .ok_or_else(|| "No active vault found. Create or open a .onepass / .onx / .kvlt vault first.".to_string())?
    };

    let kf_pb = keyfile_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from);
    let kf_pb_for_cfg = kf_pb.clone();
    let vp_clone = vault_path.clone();

    let (vault_key, header, mut payload) = tauri::async_runtime::spawn_blocking(move || {
        unlock_vault_with_credentials(&vp_clone, password.as_deref(), kf_pb.as_deref())
    })
    .await
    .map_err(|e| e.to_string())??;

    let mut cfg = load_config(&app);
    cfg.active_vault_path = Some(vault_path.to_string_lossy().to_string());
    if let Some(kf) = kf_pb_for_cfg {
        cfg.last_keyfile_path = Some(kf.to_string_lossy().to_string());
    }
    cfg.pin_failures.remove(&header.vault_id);
    let _ = save_config(&app, &cfg);

    payload.prefs.vault_path = vault_path.to_string_lossy().to_string();

    let mut guard = state.0.lock().unwrap();
    guard.active_path = Some(vault_path);
    guard.pin_locked = None;
    guard.unlocked = Some(UnlockedVault {
        key: vault_key,
        header,
        payload: payload.clone(),
        last_activity: Instant::now(),
    });
    let status = build_status(&app, &mut guard);
    Ok(UnlockedVaultBundle {
        status,
        entries: payload.entries,
        prefs: payload.prefs,
    })
}

fn unlock_pin_core(app: &AppHandle, pin: &str) -> Result<(PathBuf, VaultKey, KvltHeader, VaultPayload), String> {
    let state = app.state::<VaultState>();
    let mut guard = state.0.lock().unwrap();
    let active_path = guard
        .active_path
        .clone()
        .ok_or_else(|| "No active vault found.".to_string())?;
    let sealed = guard
        .pin_locked
        .as_mut()
        .ok_or_else(|| "Master Password is required to unlock your account.".to_string())?;

    if sealed.attempts_left == 0 {
        guard.pin_locked = None;
        return Err("Session PIN locked after 5 failed attempts. Enter your Master Password.".to_string());
    }

    match unseal_pin_session(sealed, pin) {
        Ok((vk, hdr, payload)) => {
            guard.pin_locked = None;
            Ok((active_path, vk, hdr, payload))
        }
        Err(err) => {
            sealed.attempts_left = sealed.attempts_left.saturating_sub(1);
            let remaining = sealed.attempts_left;
            if remaining == 0 {
                guard.pin_locked = None;
                drop(guard);
                let _ = app.emit("vault-locked", &sync_get_status(app));
                return Err("Incorrect PIN. Session wiped after 5 attempts — enter your Master Password.".to_string());
            }
            Err(format!("{err} ({remaining} attempt{} left)", if remaining == 1 { "" } else { "s" }))
        }
    }
}

fn commit_unlocked_session(
    app: &AppHandle,
    vault_path: PathBuf,
    vault_key: VaultKey,
    header: KvltHeader,
    mut payload: VaultPayload,
    emit_unlock_event: bool,
) -> UnlockedVaultBundle {
    payload.prefs.vault_path = vault_path.to_string_lossy().to_string();
    let state = app.state::<VaultState>();
    let mut guard = state.0.lock().unwrap();
    guard.active_path = Some(vault_path);
    guard.pin_locked = None;
    guard.unlocked = Some(UnlockedVault {
        key: vault_key,
        header,
        payload: payload.clone(),
        last_activity: Instant::now(),
    });
    let status = build_status(app, &mut guard);
    drop(guard);
    if emit_unlock_event {
        let _ = app.emit("vault-unlocked", ());
    }
    UnlockedVaultBundle {
        status,
        entries: payload.entries,
        prefs: payload.prefs,
    }
}

pub fn sync_get_status(app: &AppHandle) -> VaultStatusInfo {
    let state = app.state::<VaultState>();
    let mut guard = state.0.lock().unwrap();
    build_status(app, &mut guard)
}

pub fn sync_lock(app: &AppHandle) -> VaultStatusInfo {
    let state = app.state::<VaultState>();
    lock_session_now(app, &state)
}

pub fn sync_full_lock(app: &AppHandle) -> VaultStatusInfo {
    let state = app.state::<VaultState>();
    full_lock_session_now(app, &state)
}

pub fn sync_unlock_with_password(app: &AppHandle, password: &str) -> Result<VaultStatusInfo, String> {
    let vault_path = {
        let state = app.state::<VaultState>();
        let mut guard = state.0.lock().unwrap();
        resolve_active_vault_path(app, &mut guard)
            .ok_or_else(|| "No active vault found. Create or open a vault in OnePass Desktop first.".to_string())?
    };
    let mut cfg = load_config(app);
    let kf_pb = cfg
        .last_keyfile_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from);
    let pw_opt = if password.is_empty() { None } else { Some(password) };
    let (vault_key, header, payload) =
        unlock_vault_with_credentials(&vault_path, pw_opt, kf_pb.as_deref())?;
    cfg.active_vault_path = Some(vault_path.to_string_lossy().to_string());
    cfg.pin_failures.remove(&header.vault_id);
    let _ = save_config(app, &cfg);
    Ok(commit_unlocked_session(app, vault_path, vault_key, header, payload, true).status)
}

pub fn sync_unlock_with_pin(app: &AppHandle, pin: &str) -> Result<VaultStatusInfo, String> {
    let (vault_path, vault_key, header, payload) = unlock_pin_core(app, pin)?;
    Ok(commit_unlocked_session(app, vault_path, vault_key, header, payload, true).status)
}

pub fn sync_unlock_with_hello(app: &AppHandle) -> Result<VaultStatusInfo, String> {
    let vault_path = {
        let state = app.state::<VaultState>();
        let mut guard = state.0.lock().unwrap();
        resolve_active_vault_path(app, &mut guard)
            .ok_or_else(|| "No active vault found.".to_string())?
    };
    request_hello_verification("Unlock your OnePass encrypted password vault")?;
    let (vault_key, header, payload) = unlock_vault_with_dpapi_slot(&vault_path)?;
    let mut cfg = load_config(app);
    cfg.pin_failures.remove(&header.vault_id);
    let _ = save_config(app, &cfg);
    Ok(commit_unlocked_session(app, vault_path, vault_key, header, payload, true).status)
}

pub fn sync_list_entries(app: &AppHandle) -> Result<Vec<VaultEntry>, String> {
    let state = app.state::<VaultState>();
    let mut guard = state.0.lock().unwrap();
    let unlocked = guard
        .unlocked
        .as_mut()
        .ok_or_else(|| "Vault is locked".to_string())?;
    unlocked.last_activity = Instant::now();
    Ok(unlocked.payload.entries.clone())
}

pub fn sync_save_entry(app: &AppHandle, mut entry: VaultEntry) -> Result<VaultEntry, String> {
    let state = app.state::<VaultState>();
    let mut guard = state.0.lock().unwrap();
    let path = guard
        .active_path
        .clone()
        .ok_or_else(|| "No active vault path".to_string())?;
    let unlocked = guard
        .unlocked
        .as_mut()
        .ok_or_else(|| "Vault is locked".to_string())?;
    unlocked.last_activity = Instant::now();

    let now = Utc::now().to_rfc3339();
    if entry.id.trim().is_empty() {
        entry.id = uuid::Uuid::new_v4().to_string();
    }
    entry.updated_at = Some(now.clone());

    if let Some(pos) = unlocked
        .payload
        .entries
        .iter()
        .position(|item| item.id == entry.id)
    {
        if entry.created_at.as_deref().unwrap_or("").is_empty() {
            entry.created_at = unlocked.payload.entries[pos]
                .created_at
                .clone()
                .or_else(|| Some(now));
        }
        unlocked.payload.entries[pos] = entry.clone();
    } else {
        if entry.created_at.as_deref().unwrap_or("").is_empty() {
            entry.created_at = Some(now);
        }
        unlocked.payload.entries.push(entry.clone());
    }

    unlocked.header.updated_at = Utc::now().to_rfc3339();
    write_vault_file(&path, &unlocked.key, &unlocked.header, &unlocked.payload)?;
    drop(guard);
    let _ = app.emit("vault-entries-updated", ());
    Ok(entry)
}

pub fn sync_delete_entry(app: &AppHandle, entry_id: &str) -> Result<(), String> {
    let state = app.state::<VaultState>();
    let mut guard = state.0.lock().unwrap();
    let path = guard
        .active_path
        .clone()
        .ok_or_else(|| "No active vault path".to_string())?;
    let unlocked = guard
        .unlocked
        .as_mut()
        .ok_or_else(|| "Vault is locked".to_string())?;
    unlocked.last_activity = Instant::now();

    let prev_len = unlocked.payload.entries.len();
    unlocked.payload.entries.retain(|item| item.id != entry_id);
    if unlocked.payload.entries.len() == prev_len {
        return Err("Entry not found".to_string());
    }
    unlocked.header.updated_at = Utc::now().to_rfc3339();
    write_vault_file(&path, &unlocked.key, &unlocked.header, &unlocked.payload)?;
    drop(guard);
    let _ = app.emit("vault-entries-updated", ());
    Ok(())
}

#[tauri::command]
pub async fn vault_unlock_hello(
    app: AppHandle,
    state: State<'_, VaultState>,
) -> Result<UnlockedVaultBundle, String> {
    let vault_path = {
        let mut guard = state.0.lock().unwrap();
        resolve_active_vault_path(&app, &mut guard)
            .ok_or_else(|| "No active vault found.".to_string())?
    };

    let vp_clone = vault_path.clone();
    let (vault_key, header, mut payload) = tauri::async_runtime::spawn_blocking(move || {
        request_hello_verification("Unlock your OnePass encrypted password vault")?;
        unlock_vault_with_dpapi_slot(&vp_clone)
    })
    .await
    .map_err(|e| e.to_string())??;

    let mut cfg = load_config(&app);
    cfg.pin_failures.remove(&header.vault_id);
    let _ = save_config(&app, &cfg);

    payload.prefs.vault_path = vault_path.to_string_lossy().to_string();

    let mut guard = state.0.lock().unwrap();
    guard.active_path = Some(vault_path);
    guard.pin_locked = None;
    guard.unlocked = Some(UnlockedVault {
        key: vault_key,
        header,
        payload: payload.clone(),
        last_activity: Instant::now(),
    });
    let status = build_status(&app, &mut guard);
    Ok(UnlockedVaultBundle {
        status,
        entries: payload.entries,
        prefs: payload.prefs,
    })
}

#[tauri::command]
pub async fn vault_unlock_pin(
    app: AppHandle,
    pin: String,
) -> Result<UnlockedVaultBundle, String> {
    let app_clone = app.clone();
    let (vault_path, vault_key, header, payload) = tauri::async_runtime::spawn_blocking(move || {
        unlock_pin_core(&app_clone, &pin)
    })
    .await
    .map_err(|e| e.to_string())??;

    Ok(commit_unlocked_session(&app, vault_path, vault_key, header, payload, false))
}

#[tauri::command]
pub async fn vault_set_pin(
    app: AppHandle,
    state: State<'_, VaultState>,
    pin: String,
) -> Result<VaultStatusInfo, String> {
    let (vault_key, mut header, mut payload, active_path) = {
        let guard = state.0.lock().unwrap();
        let active_path = guard
            .active_path
            .clone()
            .ok_or_else(|| "No active vault".to_string())?;
        let unlocked = guard
            .unlocked
            .as_ref()
            .ok_or_else(|| "Unlock with your Master Password before setting a Session PIN".to_string())?;
        (
            unlocked.key.clone(),
            unlocked.header.clone(),
            unlocked.payload.clone(),
            active_path,
        )
    };

    let pin_seal = tauri::async_runtime::spawn_blocking(move || create_pin_seal_config(&pin))
        .await
        .map_err(|e| e.to_string())??;

    header.slots.pin_dpapi = None;
    header.updated_at = Utc::now().to_rfc3339();
    payload.prefs.unlock_pin = true;
    payload.prefs.pin_seal = Some(pin_seal);

    write_vault_file(&active_path, &vault_key, &header, &payload)?;

    let mut cfg = load_config(&app);
    cfg.pin_failures.remove(&header.vault_id);
    let _ = save_config(&app, &cfg);

    let mut guard = state.0.lock().unwrap();
    if let Some(ref mut unlocked) = guard.unlocked {
        unlocked.header = header;
        unlocked.payload.prefs = payload.prefs;
        unlocked.last_activity = Instant::now();
    }
    Ok(build_status(&app, &mut guard))
}

#[tauri::command]
pub fn vault_clear_pin(
    app: AppHandle,
    state: State<'_, VaultState>,
) -> Result<VaultStatusInfo, String> {
    let mut guard = state.0.lock().unwrap();
    let active_path = guard
        .active_path
        .clone()
        .ok_or_else(|| "No active vault".to_string())?;
    guard.pin_locked = None;
    {
        let unlocked = guard
            .unlocked
            .as_mut()
            .ok_or_else(|| "Unlock the vault before removing Session PIN".to_string())?;
        unlocked.header.slots.pin_dpapi = None;
        unlocked.header.updated_at = Utc::now().to_rfc3339();
        unlocked.payload.prefs.unlock_pin = false;
        unlocked.payload.prefs.pin_seal = None;
        unlocked.last_activity = Instant::now();
        write_vault_file(&active_path, &unlocked.key, &unlocked.header, &unlocked.payload)?;
    }
    Ok(build_status(&app, &mut guard))
}

#[tauri::command]
pub fn vault_lock(app: AppHandle, state: State<'_, VaultState>) -> VaultStatusInfo {
    lock_session_now(&app, &state)
}

#[tauri::command]
pub fn vault_full_lock(app: AppHandle, state: State<'_, VaultState>) -> VaultStatusInfo {
    full_lock_session_now(&app, &state)
}

#[tauri::command]
pub fn vault_get_bundle(
    app: AppHandle,
    state: State<'_, VaultState>,
) -> Result<UnlockedVaultBundle, String> {
    let mut guard = state.0.lock().unwrap();
    let (entries, prefs) = {
        let unlocked = guard
            .unlocked
            .as_mut()
            .ok_or_else(|| "Vault is locked".to_string())?;
        unlocked.last_activity = Instant::now();
        (unlocked.payload.entries.clone(), unlocked.payload.prefs.clone())
    };
    let status = build_status(&app, &mut guard);
    Ok(UnlockedVaultBundle {
        status,
        entries,
        prefs,
    })
}

#[tauri::command]
pub fn vault_save_entries(
    app: AppHandle,
    state: State<'_, VaultState>,
    entries: Vec<VaultEntry>,
) -> Result<VaultStatusInfo, String> {
    let mut guard = state.0.lock().unwrap();
    let path = guard
        .active_path
        .clone()
        .ok_or_else(|| "No active vault path".to_string())?;
    {
        let unlocked = guard
            .unlocked
            .as_mut()
            .ok_or_else(|| "Vault is locked".to_string())?;
        unlocked.last_activity = Instant::now();
        unlocked.payload.entries = entries;
        unlocked.header.updated_at = Utc::now().to_rfc3339();
        write_vault_file(&path, &unlocked.key, &unlocked.header, &unlocked.payload)?;
    }
    Ok(build_status(&app, &mut guard))
}

#[tauri::command]
pub fn vault_save_prefs(
    app: AppHandle,
    state: State<'_, VaultState>,
    mut prefs: VaultUiPrefs,
) -> Result<VaultStatusInfo, String> {
    let mut guard = state.0.lock().unwrap();
    let path = guard
        .active_path
        .clone()
        .ok_or_else(|| "No active vault path".to_string())?;
    prefs.vault_path = path.to_string_lossy().to_string();
    {
        let unlocked = guard
            .unlocked
            .as_mut()
            .ok_or_else(|| "Vault is locked".to_string())?;
        unlocked.last_activity = Instant::now();
        unlocked.payload.prefs = prefs;
        unlocked.header.updated_at = Utc::now().to_rfc3339();
        write_vault_file(&path, &unlocked.key, &unlocked.header, &unlocked.payload)?;
    }
    Ok(build_status(&app, &mut guard))
}

#[tauri::command]
pub fn vault_save_entries_and_prefs(
    app: AppHandle,
    state: State<'_, VaultState>,
    entries: Vec<VaultEntry>,
    mut prefs: VaultUiPrefs,
) -> Result<VaultStatusInfo, String> {
    let mut guard = state.0.lock().unwrap();
    let path = guard
        .active_path
        .clone()
        .ok_or_else(|| "No active vault path".to_string())?;
    prefs.vault_path = path.to_string_lossy().to_string();
    {
        let unlocked = guard
            .unlocked
            .as_mut()
            .ok_or_else(|| "Vault is locked".to_string())?;
        unlocked.last_activity = Instant::now();
        unlocked.payload.entries = entries;
        unlocked.payload.prefs = prefs;
        unlocked.header.updated_at = Utc::now().to_rfc3339();
        write_vault_file(&path, &unlocked.key, &unlocked.header, &unlocked.payload)?;
    }
    Ok(build_status(&app, &mut guard))
}

#[tauri::command]
pub fn vault_switch_path(
    app: AppHandle,
    state: State<'_, VaultState>,
    vault_path: String,
) -> Result<VaultStatusInfo, String> {
    let pb = PathBuf::from(vault_path.trim());
    if !pb.exists() {
        return Err("Selected vault file does not exist".to_string());
    }
    // Validate header before switching
    let _hdr = read_vault_header(&pb)?;
    let prev_cfg = load_config(&app);
    let new_path_str = pb.to_string_lossy().to_string();
    let same_vault = prev_cfg
        .active_vault_path
        .as_deref()
        .map(|s| s.eq_ignore_ascii_case(&new_path_str))
        .unwrap_or(false);
    save_config(
        &app,
        &VaultConfig {
            active_vault_path: Some(new_path_str),
            last_keyfile_path: if same_vault {
                prev_cfg.last_keyfile_path
            } else {
                None
            },
            pin_failures: prev_cfg.pin_failures,
        },
    )?;
    let mut guard = state.0.lock().unwrap();
    guard.unlocked = None; // Always lock old session when switching vaults
    guard.pin_locked = None;
    guard.active_path = Some(pb);
    Ok(build_status(&app, &mut guard))
}

#[tauri::command]
pub fn vault_move_location(
    app: AppHandle,
    state: State<'_, VaultState>,
    target_dir: String,
    delete_old: bool,
) -> Result<UnlockedVaultBundle, String> {
    let mut guard = state.0.lock().unwrap();
    let old_path = guard
        .active_path
        .clone()
        .ok_or_else(|| "No active vault path".to_string())?;
    let file_name = old_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(DEFAULT_VAULT_FILENAME);
    let new_dir = PathBuf::from(target_dir.trim());
    let new_path = new_dir.join(file_name);

    if new_path == old_path {
        return Err("Destination folder is already the active vault location".to_string());
    }

    let (entries, prefs) = {
        let unlocked = guard
            .unlocked
            .as_mut()
            .ok_or_else(|| "Unlock the vault before moving its location".to_string())?;
        unlocked.last_activity = Instant::now();
        unlocked.payload.prefs.vault_path = new_path.to_string_lossy().to_string();
        unlocked.header.updated_at = Utc::now().to_rfc3339();
        write_vault_file(&new_path, &unlocked.key, &unlocked.header, &unlocked.payload)?;
        (unlocked.payload.entries.clone(), unlocked.payload.prefs.clone())
    };

    // Verify readability at destination
    let _ = read_vault_header(&new_path)?;

    let mut cfg = load_config(&app);
    cfg.active_vault_path = Some(new_path.to_string_lossy().to_string());
    save_config(&app, &cfg)?;

    if delete_old && old_path.exists() {
        let _ = fs::remove_file(&old_path);
        let old_bak = old_path.with_file_name(format!("{file_name}.bak"));
        if old_bak.exists() {
            let _ = fs::remove_file(old_bak);
        }
    }

    guard.active_path = Some(new_path);
    let status = build_status(&app, &mut guard);
    Ok(UnlockedVaultBundle {
        status,
        entries,
        prefs,
    })
}

#[tauri::command]
pub fn vault_backup_to_path(
    state: State<'_, VaultState>,
    destination_path: String,
) -> Result<String, String> {
    let mut guard = state.0.lock().unwrap();
    let active_path = guard
        .active_path
        .clone()
        .ok_or_else(|| "No active vault found".to_string())?;
    let dest = PathBuf::from(destination_path.trim());

    if let Some(ref mut unlocked) = guard.unlocked {
        unlocked.last_activity = Instant::now();
        write_vault_file(&dest, &unlocked.key, &unlocked.header, &unlocked.payload)?;
    } else {
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let raw = fs::read(&active_path).map_err(|e| e.to_string())?;
        atomic_write_bytes(&dest, &raw, false)?;
    }

    Ok(dest.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn vault_change_master_security(
    app: AppHandle,
    state: State<'_, VaultState>,
    new_password: String,
    keyfile_mode: KeyfileMode,
    existing_keyfile_path: Option<String>,
    new_keyfile_save_path: Option<String>,
    enable_hello: bool,
) -> Result<VaultStatusInfo, String> {
    if new_password.len() < 4 {
        return Err("Master password must be at least 4 characters".to_string());
    }

    let (keyfile_secret, used_keyfile_path): (Option<Vec<u8>>, Option<String>) = match keyfile_mode {
        KeyfileMode::None => (None, None),
        KeyfileMode::Composite | KeyfileMode::Standalone => {
            if let Some(save_p) = new_keyfile_save_path.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                let (doc, sec) = generate_keyfile_document()?;
                write_keyfile_to_path(Path::new(save_p), &doc)?;
                (Some(sec), Some(save_p.to_string()))
            } else if let Some(ext_p) = existing_keyfile_path.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                (Some(read_keyfile_secret(Path::new(ext_p))?), Some(ext_p.to_string()))
            } else {
                return Err("Please choose where to save your new .onekey file".to_string());
            }
        }
    };

    let (vault_key, mut header, mut payload, active_path) = {
        let guard = state.0.lock().unwrap();
        let active_path = guard
            .active_path
            .clone()
            .ok_or_else(|| "No active vault".to_string())?;
        let unlocked = guard
            .unlocked
            .as_ref()
            .ok_or_else(|| "Unlock the vault before updating master security".to_string())?;
        (
            unlocked.key.clone(),
            unlocked.header.clone(),
            unlocked.payload.clone(),
            active_path,
        )
    };

    let new_kdf = KdfParams::default();
    let slots = tauri::async_runtime::spawn_blocking({
        let vk = vault_key.clone();
        let kdf = new_kdf.clone();
        let pw = new_password.clone();
        let km = keyfile_mode.clone();
        let sec = keyfile_secret.clone();
        move || build_header_slots(&vk, &kdf, &pw, &km, sec.as_deref(), enable_hello)
    })
    .await
    .map_err(|e| e.to_string())??;

    header.kdf = new_kdf;
    header.keyfile_mode = keyfile_mode;
    header.slots = slots;
    header.slots.pin_dpapi = None;
    header.updated_at = Utc::now().to_rfc3339();
    payload.prefs.unlock_biometrics = enable_hello;

    write_vault_file(&active_path, &vault_key, &header, &payload)?;

    let mut cfg = load_config(&app);
    cfg.active_vault_path = Some(active_path.to_string_lossy().to_string());
    cfg.last_keyfile_path = used_keyfile_path;
    let _ = save_config(&app, &cfg);

    let mut guard = state.0.lock().unwrap();
    if let Some(ref mut unlocked) = guard.unlocked {
        unlocked.header = header;
        unlocked.payload.prefs = payload.prefs;
        unlocked.last_activity = Instant::now();
    }
    Ok(build_status(&app, &mut guard))
}

#[tauri::command]
pub async fn vault_preview_import(
    file_path: String,
    source_password: Option<String>,
    source_keyfile: Option<String>,
) -> Result<ImportPreviewResult, String> {
    let pb = PathBuf::from(file_path.trim());
    let kf_pb = source_keyfile
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from);
    tauri::async_runtime::spawn_blocking(move || {
        preview_import_file(&pb, source_password.as_deref(), kf_pb.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn vault_apply_import(
    state: State<'_, VaultState>,
    incoming_entries: Vec<VaultEntry>,
    conflict_mode: String,
) -> Result<ImportApplyResult, String> {
    let mut guard = state.0.lock().unwrap();
    let path = guard
        .active_path
        .clone()
        .ok_or_else(|| "No active vault".to_string())?;
    let unlocked = guard
        .unlocked
        .as_mut()
        .ok_or_else(|| "Unlock the vault before importing entries".to_string())?;
    unlocked.last_activity = Instant::now();

    let applied = apply_imported_entries(&unlocked.payload.entries, incoming_entries, &conflict_mode);
    unlocked.payload.entries = applied.entries.clone();
    unlocked.header.updated_at = Utc::now().to_rfc3339();
    write_vault_file(&path, &unlocked.key, &unlocked.header, &unlocked.payload)?;
    Ok(applied)
}

#[tauri::command]
pub fn vault_touch_activity(state: State<'_, VaultState>) {
    let mut guard = state.0.lock().unwrap();
    if let Some(ref mut unlocked) = guard.unlocked {
        unlocked.last_activity = Instant::now();
    }
}

#[tauri::command]
pub fn vault_check_hello_available() -> bool {
    is_hello_available()
}

#[tauri::command]
pub fn vault_rename_and_migrate(
    app: AppHandle,
    state: State<'_, VaultState>,
    new_vault_name: String,
    convert_to_onepass: bool,
) -> Result<UnlockedVaultBundle, String> {
    let clean_name = new_vault_name.trim().to_string();
    if clean_name.is_empty() {
        return Err("Vault name cannot be empty".to_string());
    }

    let mut guard = state.0.lock().unwrap();
    let old_path = guard
        .active_path
        .clone()
        .ok_or_else(|| "No active vault path".to_string())?;
    let parent_dir = old_path
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| default_vault_dir(&app));

    let current_ext = old_path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("onepass")
        .to_ascii_lowercase();
    let use_onepass = convert_to_onepass || current_ext == "onepass";

    let target_path = if convert_to_onepass {
        let mut stem = clean_name
            .chars()
            .map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
            .collect::<String>();
        if stem.is_empty() {
            stem = "vault".to_string();
        }
        let fname = if stem.eq_ignore_ascii_case("onepass") || stem.eq_ignore_ascii_case("onxpass") || stem.eq_ignore_ascii_case("keyvault") || stem.eq_ignore_ascii_case("personal") {
            DEFAULT_VAULT_FILENAME.to_string()
        } else {
            format!("{stem}.onepass")
        };
        parent_dir.join(fname)
    } else if use_onepass && current_ext != "onepass" {
        old_path.with_extension("onepass")
    } else {
        old_path.clone()
    };

    let (entries, prefs) = {
        let unlocked = guard
            .unlocked
            .as_mut()
            .ok_or_else(|| "Unlock the vault before renaming or migrating".to_string())?;
        unlocked.last_activity = Instant::now();
        unlocked.header.vault_name = clean_name;
        unlocked.header.updated_at = Utc::now().to_rfc3339();
        unlocked.payload.prefs.vault_path = target_path.to_string_lossy().to_string();
        write_vault_file(&target_path, &unlocked.key, &unlocked.header, &unlocked.payload)?;
        (unlocked.payload.entries.clone(), unlocked.payload.prefs.clone())
    };

    if target_path != old_path {
        let _ = read_vault_header(&target_path)?;
        if old_path.exists() {
            let _ = fs::remove_file(&old_path);
            if let Some(old_name) = old_path.file_name().and_then(|s| s.to_str()) {
                let old_bak = old_path.with_file_name(format!("{old_name}.bak"));
                if old_bak.exists() {
                    let _ = fs::remove_file(old_bak);
                }
            }
        }
    }

    let mut cfg = load_config(&app);
    cfg.active_vault_path = Some(target_path.to_string_lossy().to_string());

    if convert_to_onepass {
        if let Some(ref kf_str) = cfg.last_keyfile_path.clone() {
            let kf_path = PathBuf::from(kf_str.trim());
            let kf_ext = kf_path
                .extension()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            let same_dir = kf_path
                .parent()
                .map(|p| p.to_string_lossy().eq_ignore_ascii_case(&parent_dir.to_string_lossy()))
                .unwrap_or(false);
            if kf_path.is_file() && same_dir && kf_ext == "onxkey" {
                let target_kf = parent_dir.join("OnePass.onekey");
                if let Ok(raw_kf) = fs::read(&kf_path) {
                    if atomic_write_bytes(&target_kf, &raw_kf, false).is_ok()
                        && read_keyfile_secret(&target_kf).is_ok()
                    {
                        cfg.last_keyfile_path = Some(target_kf.to_string_lossy().to_string());
                        if target_kf != kf_path {
                            let _ = fs::remove_file(&kf_path);
                        }
                    }
                }
            }
        }
    }

    save_config(&app, &cfg)?;

    guard.active_path = Some(target_path);
    let status = build_status(&app, &mut guard);
    Ok(UnlockedVaultBundle {
        status,
        entries,
        prefs,
    })
}
