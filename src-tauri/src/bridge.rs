use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::models::{KeyfileMode, VaultEntry, VaultStatusInfo};
use crate::vault::manager::{
    sync_delete_entry, sync_full_lock, sync_get_status, sync_list_entries, sync_lock,
    sync_save_entry, sync_unlock_with_hello, sync_unlock_with_password, sync_unlock_with_pin,
};

const NMH_HOST_NAME: &str = "com.onepass.vault";
const PIPE_NAME_WIN: &str = r"\\.\pipe\OnePassVaultBridge";
const DEFAULT_CHROME_EXT_ID: &str = "nennccfeckglaigpjlgdgccjckpgckcb";
const FIREFOX_EXT_ID: &str = "onepass-vault@nishantkumrmishra.github.io";
const MAX_FRAME_BYTES: usize = 16 * 1024 * 1024;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeVaultStatus {
    pub mode: String,
    pub native_connected: bool,
    pub unlocked: bool,
    pub vault_exists: bool,
    pub vault_name: String,
    pub entry_count: usize,
    pub pin_enabled: bool,
    pub hello_enabled: bool,
    pub has_master_password: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct NativeRequest {
    id: String,
    action: String,
    #[serde(default)]
    master_password: Option<String>,
    #[serde(default)]
    pin: Option<String>,
    #[serde(default)]
    url: Option<String>,
    #[serde(default)]
    entry: Option<serde_json::Value>,
    #[serde(default)]
    entry_id: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct NativeResponse {
    id: String,
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    status: Option<BridgeVaultStatus>,
    #[serde(skip_serializing_if = "Option::is_none")]
    entries: Option<Vec<VaultEntry>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    entry: Option<VaultEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserBridgeStatus {
    pub installed: bool,
    pub chrome_registered: bool,
    pub edge_registered: bool,
    pub firefox_registered: bool,
    pub nmh_binary_found: bool,
    pub nmh_binary_path: String,
    pub chrome_manifest_path: String,
    pub firefox_manifest_path: String,
    pub allowed_origins: Vec<String>,
}

fn to_bridge_status(info: VaultStatusInfo) -> BridgeVaultStatus {
    let unlocked = info.state == "unlocked";
    let vault_exists = info.state != "needs_setup";
    let has_master = vault_exists && info.keyfile_mode != KeyfileMode::Standalone;
    BridgeVaultStatus {
        mode: "native".to_string(),
        native_connected: true,
        unlocked,
        vault_exists,
        vault_name: info.vault_name.unwrap_or_else(|| "OnePass Vault".to_string()),
        entry_count: info.entry_count.unwrap_or(0),
        pin_enabled: info.has_pin_unlock,
        hello_enabled: info.has_quick_unlock && info.hello_available,
        has_master_password: has_master,
        last_error: None,
    }
}

fn extract_host(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let after_scheme = trimmed
        .split_once("://")
        .map(|(_, rest)| rest)
        .unwrap_or(trimmed);
    let authority = after_scheme.split(['/', '?', '#']).next().unwrap_or("");
    let host_port = authority.rsplit_once('@').map(|(_, h)| h).unwrap_or(authority);
    let host = if host_port.starts_with('[') {
        host_port
            .trim_start_matches('[')
            .split(']')
            .next()
            .unwrap_or("")
    } else {
        host_port.split(':').next().unwrap_or("")
    };
    host.trim().to_ascii_lowercase()
}

fn base_domain(host: &str) -> String {
    let clean = host.trim().to_ascii_lowercase();
    let parts: Vec<&str> = clean.split('.').filter(|p| !p.is_empty()).collect();
    if parts.len() <= 2 {
        return clean;
    }
    let last2 = format!("{}.{}", parts[parts.len() - 2], parts[parts.len() - 1]);
    let sld_set = ["co.uk", "org.uk", "com.au", "co.in", "net.in", "org.in", "co.jp"];
    if sld_set.contains(&last2.as_str()) && parts.len() >= 3 {
        format!("{}.{}", parts[parts.len() - 3], last2)
    } else {
        last2
    }
}

fn normalize_url_cmp(raw: &str) -> String {
    let trimmed = raw.trim().to_ascii_lowercase();
    if trimmed.is_empty() {
        return String::new();
    }
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.trim_end_matches('/').to_string()
    } else {
        format!("https://{}", trimmed.trim_end_matches('/'))
    }
}

fn uri_matches(candidate: &str, current_url: &str, mode: Option<&str>) -> bool {
    let match_mode = mode.unwrap_or("base");
    if match_mode == "never" {
        return false;
    }
    let cand = candidate.trim();
    if cand.is_empty() {
        return false;
    }
    match match_mode {
        "exact" => normalize_url_cmp(cand) == normalize_url_cmp(current_url),
        "startsWith" => normalize_url_cmp(current_url).starts_with(&normalize_url_cmp(cand)),
        "host" => {
            let h1 = extract_host(cand);
            let h2 = extract_host(current_url);
            !h1.is_empty() && h1 == h2
        }
        _ => {
            let h1 = extract_host(cand);
            let h2 = extract_host(current_url);
            if h1.is_empty() || h2.is_empty() {
                return false;
            }
            if h1 == h2 {
                return true;
            }
            let b1 = base_domain(&h1);
            let b2 = base_domain(&h2);
            !b1.is_empty() && b1 == b2
        }
    }
}

fn entry_matches_url(entry: &VaultEntry, url: &str) -> bool {
    let mode = entry.uri_match.as_deref();
    if mode == Some("never") {
        return false;
    }
    if uri_matches(&entry.url, url, mode) {
        return true;
    }
    if let Some(ref extra) = entry.additional_urls {
        for alt in extra {
            if uri_matches(alt, url, mode) {
                return true;
            }
        }
    }
    false
}

fn dispatch_request(app: &AppHandle, req: NativeRequest) -> NativeResponse {
    let id = req.id.clone();
    match req.action.as_str() {
        "status" => NativeResponse {
            id,
            ok: true,
            error: None,
            status: Some(to_bridge_status(sync_get_status(app))),
            entries: None,
            entry: None,
        },
        "unlock" => {
            let res = if let Some(pin) = req.pin.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                sync_unlock_with_pin(app, pin)
            } else if let Some(pw) = req.master_password.as_deref().filter(|s| !s.is_empty()) {
                sync_unlock_with_password(app, pw)
            } else {
                sync_unlock_with_hello(app)
            };
            match res {
                Ok(status) => NativeResponse {
                    id,
                    ok: true,
                    error: None,
                    status: Some(to_bridge_status(status)),
                    entries: None,
                    entry: None,
                },
                Err(err) => NativeResponse {
                    id,
                    ok: false,
                    error: Some(err),
                    status: Some(to_bridge_status(sync_get_status(app))),
                    entries: None,
                    entry: None,
                },
            }
        }
        "unlock_hello" => match sync_unlock_with_hello(app) {
            Ok(status) => NativeResponse {
                id,
                ok: true,
                error: None,
                status: Some(to_bridge_status(status)),
                entries: None,
                entry: None,
            },
            Err(err) => NativeResponse {
                id,
                ok: false,
                error: Some(err),
                status: Some(to_bridge_status(sync_get_status(app))),
                entries: None,
                entry: None,
            },
        },
        "lock" => NativeResponse {
            id,
            ok: true,
            error: None,
            status: Some(to_bridge_status(sync_lock(app))),
            entries: None,
            entry: None,
        },
        "full_lock" => NativeResponse {
            id,
            ok: true,
            error: None,
            status: Some(to_bridge_status(sync_full_lock(app))),
            entries: None,
            entry: None,
        },
        "list_entries" => match sync_list_entries(app) {
            Ok(entries) => NativeResponse {
                id,
                ok: true,
                error: None,
                status: Some(to_bridge_status(sync_get_status(app))),
                entries: Some(entries),
                entry: None,
            },
            Err(err) => NativeResponse {
                id,
                ok: false,
                error: Some(err),
                status: None,
                entries: None,
                entry: None,
            },
        },
        "query_logins" => {
            let target_url = req.url.unwrap_or_default();
            match sync_list_entries(app) {
                Ok(entries) => {
                    let filtered = entries
                        .into_iter()
                        .filter(|e| entry_matches_url(e, &target_url))
                        .collect();
                    NativeResponse {
                        id,
                        ok: true,
                        error: None,
                        status: None,
                        entries: Some(filtered),
                        entry: None,
                    }
                }
                Err(err) => NativeResponse {
                    id,
                    ok: false,
                    error: Some(err),
                    status: None,
                    entries: None,
                    entry: None,
                },
            }
        }
        "save_entry" => {
            let parsed = req
                .entry
                .ok_or_else(|| "Missing entry payload".to_string())
                .and_then(|val| serde_json::from_value::<VaultEntry>(val).map_err(|e| e.to_string()));
            match parsed.and_then(|entry| sync_save_entry(app, entry)) {
                Ok(saved) => NativeResponse {
                    id,
                    ok: true,
                    error: None,
                    status: Some(to_bridge_status(sync_get_status(app))),
                    entries: None,
                    entry: Some(saved),
                },
                Err(err) => NativeResponse {
                    id,
                    ok: false,
                    error: Some(err),
                    status: None,
                    entries: None,
                    entry: None,
                },
            }
        }
        "delete_entry" => {
            let entry_id = req.entry_id.unwrap_or_default();
            match sync_delete_entry(app, &entry_id) {
                Ok(()) => NativeResponse {
                    id,
                    ok: true,
                    error: None,
                    status: Some(to_bridge_status(sync_get_status(app))),
                    entries: None,
                    entry: None,
                },
                Err(err) => NativeResponse {
                    id,
                    ok: false,
                    error: Some(err),
                    status: None,
                    entries: None,
                    entry: None,
                },
            }
        }
        other => NativeResponse {
            id,
            ok: false,
            error: Some(format!("Unsupported bridge action: {other}")),
            status: None,
            entries: None,
            entry: None,
        },
    }
}

fn handle_raw_frame(app: &AppHandle, raw: &[u8]) -> String {
    match serde_json::from_slice::<NativeRequest>(raw) {
        Ok(req) => {
            let resp = dispatch_request(app, req);
            serde_json::to_string(&resp).unwrap_or_else(|e| {
                format!(r#"{{"id":"","ok":false,"error":"Serialization error: {}"}}"#, e)
            })
        }
        Err(err) => serde_json::to_string(&NativeResponse {
            id: String::new(),
            ok: false,
            error: Some(format!("Invalid bridge request: {err}")),
            status: None,
            entries: None,
            entry: None,
        })
        .unwrap_or_else(|_| r#"{"id":"","ok":false,"error":"Invalid bridge request"}"#.to_string()),
    }
}

#[cfg(target_os = "windows")]
mod win_pipe {
    use super::*;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{CloseHandle, ERROR_PIPE_CONNECTED, GetLastError, HANDLE, INVALID_HANDLE_VALUE};
    use windows::Win32::Storage::FileSystem::{FlushFileBuffers, PIPE_ACCESS_DUPLEX, ReadFile, WriteFile};
    use windows::Win32::System::Pipes::{
        ConnectNamedPipe, CreateNamedPipeW, DisconnectNamedPipe, PIPE_READMODE_BYTE,
        PIPE_REJECT_REMOTE_CLIENTS, PIPE_TYPE_BYTE, PIPE_WAIT,
    };

    fn read_exact_handle(handle: HANDLE, buf: &mut [u8]) -> Result<bool, String> {
        let mut offset = 0;
        while offset < buf.len() {
            let mut read: u32 = 0;
            let res = unsafe { ReadFile(handle, Some(&mut buf[offset..]), Some(&mut read), None) };
            if let Err(err) = res {
                if offset == 0 {
                    return Ok(false);
                }
                return Err(format!("ReadFile failed: {err}"));
            }
            if read == 0 {
                if offset == 0 {
                    return Ok(false);
                }
                return Err("Unexpected EOF while reading bridge frame".to_string());
            }
            offset += read as usize;
        }
        Ok(true)
    }

    fn write_all_handle(handle: HANDLE, buf: &[u8]) -> Result<(), String> {
        let mut offset = 0;
        while offset < buf.len() {
            let mut written: u32 = 0;
            unsafe { WriteFile(handle, Some(&buf[offset..]), Some(&mut written), None) }
                .map_err(|e| format!("WriteFile failed: {e}"))?;
            if written == 0 {
                return Err("WriteFile wrote 0 bytes".to_string());
            }
            offset += written as usize;
        }
        Ok(())
    }

    fn handle_pipe_client(app: &AppHandle, handle: HANDLE) {
        let mut len_buf = [0u8; 4];
        loop {
            match read_exact_handle(handle, &mut len_buf) {
                Ok(true) => {}
                Ok(false) | Err(_) => break,
            }
            let len = u32::from_le_bytes(len_buf) as usize;
            if len == 0 || len > MAX_FRAME_BYTES {
                break;
            }
            let mut payload = vec![0u8; len];
            match read_exact_handle(handle, &mut payload) {
                Ok(true) => {}
                Ok(false) | Err(_) => break,
            }
            let reply = handle_raw_frame(app, &payload);
            let reply_bytes = reply.as_bytes();
            if reply_bytes.len() > MAX_FRAME_BYTES {
                break;
            }
            let out_len = (reply_bytes.len() as u32).to_le_bytes();
            if write_all_handle(handle, &out_len).is_err()
                || write_all_handle(handle, reply_bytes).is_err()
            {
                break;
            }
            let _ = unsafe { FlushFileBuffers(handle) };
        }
        unsafe {
            let _ = DisconnectNamedPipe(handle);
            let _ = CloseHandle(handle);
        }
    }

    pub fn spawn_server(app: AppHandle) {
        std::thread::spawn(move || {
            let pipe_utf16: Vec<u16> = PIPE_NAME_WIN
                .encode_utf16()
                .chain(std::iter::once(0))
                .collect();
            loop {
                let handle = unsafe {
                    CreateNamedPipeW(
                        PCWSTR(pipe_utf16.as_ptr()),
                        PIPE_ACCESS_DUPLEX,
                        PIPE_TYPE_BYTE
                            | PIPE_READMODE_BYTE
                            | PIPE_WAIT
                            | PIPE_REJECT_REMOTE_CLIENTS,
                        16,
                        65536,
                        65536,
                        0,
                        None,
                    )
                };
                if handle == INVALID_HANDLE_VALUE {
                    std::thread::sleep(std::time::Duration::from_millis(500));
                    continue;
                }
                let connect_res = unsafe { ConnectNamedPipe(handle, None) };
                let connected = match connect_res {
                    Ok(()) => true,
                    Err(_) => unsafe { GetLastError() == ERROR_PIPE_CONNECTED },
                };
                if connected {
                    let app_clone = app.clone();
                    let raw_handle = handle.0 as usize;
                    std::thread::spawn(move || {
                        handle_pipe_client(&app_clone, HANDLE(raw_handle as *mut _));
                    });
                } else {
                    unsafe {
                        let _ = CloseHandle(handle);
                    }
                }
            }
        });
    }
}

pub fn start_pipe_server(app: AppHandle) {
    #[cfg(target_os = "windows")]
    win_pipe::spawn_server(app);
    #[cfg(not(target_os = "windows"))]
    let _ = app;
}

fn bridge_dir(app: &AppHandle) -> PathBuf {
    app.path()
        .app_local_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("OnePass"))
        .join("bridge")
}

fn locate_nmh_binary() -> PathBuf {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let sibling = dir.join("onepass-nmh.exe");
            if sibling.exists() {
                return sibling;
            }
            return sibling;
        }
    }
    PathBuf::from("onepass-nmh.exe")
}

fn reg_key_paths() -> [(&'static str, &'static str); 3] {
    [
        (
            "chrome",
            r"HKCU\Software\Google\Chrome\NativeMessagingHosts\com.onepass.vault",
        ),
        (
            "edge",
            r"HKCU\Software\Microsoft\Edge\NativeMessagingHosts\com.onepass.vault",
        ),
        (
            "firefox",
            r"HKCU\Software\Mozilla\NativeMessagingHosts\com.onepass.vault",
        ),
    ]
}

#[cfg(target_os = "windows")]
fn read_hkcu_default_value(key_path: &str) -> Option<String> {
    use std::os::windows::process::CommandExt;
    let out = std::process::Command::new("reg")
        .args(["query", key_path, "/ve"])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    for line in text.lines() {
        if let Some(idx) = line.find("REG_SZ") {
            let val = line[idx + 6..].trim();
            if !val.is_empty() {
                return Some(val.to_string());
            }
        }
    }
    None
}

#[cfg(not(target_os = "windows"))]
fn read_hkcu_default_value(_key_path: &str) -> Option<String> {
    None
}

#[cfg(target_os = "windows")]
fn write_hkcu_default_value(key_path: &str, value: &Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let status = std::process::Command::new("reg")
        .args([
            "add",
            key_path,
            "/ve",
            "/t",
            "REG_SZ",
            "/d",
            &value.to_string_lossy(),
            "/f",
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .status()
        .map_err(|e| format!("Failed to invoke reg.exe: {e}"))?;
    if !status.success() {
        return Err(format!("Failed to write registry key {key_path}"));
    }
    Ok(())
}

#[cfg(target_os = "windows")]
fn delete_hkcu_key(key_path: &str) {
    use std::os::windows::process::CommandExt;
    let _ = std::process::Command::new("reg")
        .args(["delete", key_path, "/f"])
        .creation_flags(CREATE_NO_WINDOW)
        .status();
}

fn read_allowed_origins(manifest_path: &Path) -> Vec<String> {
    let Ok(raw) = fs::read_to_string(manifest_path) else {
        return vec![format!("chrome-extension://{DEFAULT_CHROME_EXT_ID}/")];
    };
    let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return vec![format!("chrome-extension://{DEFAULT_CHROME_EXT_ID}/")];
    };
    val.get("allowed_origins")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| item.as_str().map(str::to_string))
                .collect()
        })
        .filter(|v: &Vec<String>| !v.is_empty())
        .unwrap_or_else(|| vec![format!("chrome-extension://{DEFAULT_CHROME_EXT_ID}/")])
}

#[tauri::command]
pub fn browser_bridge_status(app: AppHandle) -> BrowserBridgeStatus {
    let dir = bridge_dir(&app);
    let chrome_manifest = dir.join(format!("{NMH_HOST_NAME}.chrome.json"));
    let firefox_manifest = dir.join(format!("{NMH_HOST_NAME}.firefox.json"));
    let nmh_path = locate_nmh_binary();

    let mut chrome_registered = false;
    let mut edge_registered = false;
    let mut firefox_registered = false;

    for (browser, key) in reg_key_paths() {
        if let Some(reg_path) = read_hkcu_default_value(key) {
            let pb = PathBuf::from(reg_path);
            let matches_manifest = match browser {
                "firefox" => pb == firefox_manifest && firefox_manifest.exists(),
                _ => pb == chrome_manifest && chrome_manifest.exists(),
            };
            if matches_manifest {
                match browser {
                    "chrome" => chrome_registered = true,
                    "edge" => edge_registered = true,
                    "firefox" => firefox_registered = true,
                    _ => {}
                }
            }
        }
    }

    BrowserBridgeStatus {
        installed: (chrome_registered || edge_registered || firefox_registered) && nmh_path.exists(),
        chrome_registered,
        edge_registered,
        firefox_registered,
        nmh_binary_found: nmh_path.exists(),
        nmh_binary_path: nmh_path.to_string_lossy().to_string(),
        chrome_manifest_path: chrome_manifest.to_string_lossy().to_string(),
        firefox_manifest_path: firefox_manifest.to_string_lossy().to_string(),
        allowed_origins: read_allowed_origins(&chrome_manifest),
    }
}

#[tauri::command]
pub fn install_browser_bridge(
    app: AppHandle,
    custom_extension_id: Option<String>,
) -> Result<BrowserBridgeStatus, String> {
    let nmh_path = locate_nmh_binary();
    if !nmh_path.exists() {
        return Err(format!(
            "Native host binary not found at {}. Build OnePass with `--bins` to compile onepass-nmh.exe.",
            nmh_path.to_string_lossy()
        ));
    }

    let dir = bridge_dir(&app);
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create bridge directory: {e}"))?;
    let _ = fs::remove_file(dir.join("disabled.flag"));

    let chrome_manifest_path = dir.join(format!("{NMH_HOST_NAME}.chrome.json"));
    let firefox_manifest_path = dir.join(format!("{NMH_HOST_NAME}.firefox.json"));

    let mut origins = if chrome_manifest_path.exists() {
        read_allowed_origins(&chrome_manifest_path)
    } else {
        Vec::new()
    };
    let default_origin = format!("chrome-extension://{DEFAULT_CHROME_EXT_ID}/");
    if !origins.contains(&default_origin) {
        origins.insert(0, default_origin);
    }
    if let Some(custom_id) = custom_extension_id.as_deref() {
        let cleaned = custom_id
            .trim()
            .trim_start_matches("chrome-extension://")
            .trim_end_matches('/')
            .to_ascii_lowercase();
        if !cleaned.is_empty() {
            if cleaned.len() != 32 || !cleaned.chars().all(|c| ('a'..='p').contains(&c)) {
                return Err("Chrome extension ID must be 32 lowercase characters (a–p).".to_string());
            }
            let origin = format!("chrome-extension://{cleaned}/");
            if !origins.contains(&origin) {
                origins.push(origin);
            }
        }
    }

    let chrome_manifest = serde_json::json!({
        "name": NMH_HOST_NAME,
        "description": "OnePass Vault Desktop Native Messaging Host",
        "path": nmh_path.to_string_lossy(),
        "type": "stdio",
        "allowed_origins": origins,
    });
    let firefox_manifest = serde_json::json!({
        "name": NMH_HOST_NAME,
        "description": "OnePass Vault Desktop Native Messaging Host",
        "path": nmh_path.to_string_lossy(),
        "type": "stdio",
        "allowed_extensions": [FIREFOX_EXT_ID],
    });

    fs::write(
        &chrome_manifest_path,
        serde_json::to_string_pretty(&chrome_manifest).map_err(|e| e.to_string())?,
    )
    .map_err(|e| format!("Failed to write Chrome manifest: {e}"))?;

    fs::write(
        &firefox_manifest_path,
        serde_json::to_string_pretty(&firefox_manifest).map_err(|e| e.to_string())?,
    )
    .map_err(|e| format!("Failed to write Firefox manifest: {e}"))?;

    #[cfg(target_os = "windows")]
    {
        for (browser, key) in reg_key_paths() {
            let target_manifest = if browser == "firefox" {
                &firefox_manifest_path
            } else {
                &chrome_manifest_path
            };
            write_hkcu_default_value(key, target_manifest)?;
        }
    }

    Ok(browser_bridge_status(app))
}

#[tauri::command]
pub fn uninstall_browser_bridge(app: AppHandle) -> Result<BrowserBridgeStatus, String> {
    let dir = bridge_dir(&app);
    let _ = fs::create_dir_all(&dir);
    let _ = fs::write(dir.join("disabled.flag"), b"1");
    let _ = fs::remove_file(dir.join(format!("{NMH_HOST_NAME}.chrome.json")));
    let _ = fs::remove_file(dir.join(format!("{NMH_HOST_NAME}.firefox.json")));

    #[cfg(target_os = "windows")]
    {
        for (_, key) in reg_key_paths() {
            delete_hkcu_key(key);
        }
    }

    Ok(browser_bridge_status(app))
}

pub fn ensure_registered_on_startup(app: AppHandle) {
    std::thread::spawn(move || {
        let dir = bridge_dir(&app);
        if dir.join("disabled.flag").exists() {
            return;
        }
        let nmh_path = locate_nmh_binary();
        if !nmh_path.exists() {
            return;
        }
        let status = browser_bridge_status(app.clone());
        if !(status.chrome_registered && status.edge_registered && status.firefox_registered) {
            let _ = install_browser_bridge(app, None);
        }
    });
}
