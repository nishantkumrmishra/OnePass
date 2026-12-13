mod bridge;
mod models;
mod settings;
mod vault;

use settings::{load_settings, save_settings as persist_settings, AppSettings};
use std::time::Duration;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, WindowEvent,
};
use vault::manager::{
    check_auto_lock_tick, full_lock_session_now, lock_session_now, should_run_in_tray,
    vault_apply_import, vault_backup_to_path, vault_browse_folder, vault_browse_open_file,
    vault_browse_save_file, vault_change_master_security, vault_check_hello_available,
    vault_clear_pin, vault_create, vault_full_lock, vault_get_bundle, vault_get_status, vault_lock,
    vault_move_location, vault_preview_import, vault_rename_and_migrate, vault_save_entries,
    vault_save_entries_and_prefs, vault_save_prefs, vault_set_pin, vault_switch_path,
    vault_touch_activity, vault_unlock, vault_unlock_hello, vault_unlock_pin, VaultState,
};

#[tauri::command]
fn get_settings(app: AppHandle) -> AppSettings {
    load_settings(&app)
}

#[tauri::command]
fn save_settings(app: AppHandle, new_settings: AppSettings) -> Result<AppSettings, String> {
    persist_settings(&app, &new_settings)?;
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_always_on_top(new_settings.always_on_top);
    }
    Ok(new_settings)
}

#[tauri::command]
fn set_always_on_top(app: AppHandle, enabled: bool) -> Result<(), String> {
    let mut cfg = load_settings(&app);
    cfg.always_on_top = enabled;
    persist_settings(&app, &cfg)?;
    if let Some(win) = app.get_webview_window("main") {
        win.set_always_on_top(enabled).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
async fn check_hibp_prefix(prefix: String) -> Result<String, String> {
    let clean = prefix.trim().to_ascii_uppercase();
    if clean.len() != 5 || !clean.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("Invalid SHA-1 k-anonymity prefix (expected 5 hex characters).".to_string());
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| format!("Failed to initialize HTTPS client: {e}"))?;

    let url = format!("https://api.pwnedpasswords.com/range/{clean}");
    let resp = client
        .get(&url)
        .header("Add-Padding", "true")
        .header("User-Agent", "OnePass-Desktop/0.1")
        .send()
        .await
        .map_err(|e| format!("Unable to reach breach service (offline or blocked): {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Breach service returned HTTP {}", resp.status()));
    }

    resp.text()
        .await
        .map_err(|e| format!("Failed to read breach response: {e}"))
}

fn show_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .manage(VaultState::new())
        .setup(|app| {
            let cfg = load_settings(app.handle());
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.set_always_on_top(cfg.always_on_top);
                #[cfg(target_os = "windows")]
                {
                    let _ = win.with_webview(|webview| unsafe {
                        if let Ok(core) = webview.controller().CoreWebView2() {
                            if let Ok(settings) = core.Settings() {
                                let _ = settings.SetAreDefaultContextMenusEnabled(false);
                                let _ = settings.SetAreDevToolsEnabled(false);
                                let _ = settings.SetIsStatusBarEnabled(false);
                                let _ = settings.SetIsZoomControlEnabled(false);
                            }
                        }
                    });
                }
            }

            // System Tray ("Show hidden icons")
            let open_item = MenuItem::with_id(app, "tray_open", "Open OnePass", true, None::<&str>)?;
            let lock_item = MenuItem::with_id(app, "tray_lock", "Lock Vault Now", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "tray_quit", "Quit OnePass", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open_item, &lock_item, &quit_item])?;

            let mut tray_builder = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("OnePass — Encrypted Password Manager")
                .show_menu_on_left_click(false)
                .on_menu_event(|app_handle, event| match event.id.as_ref() {
                    "tray_open" => {
                        show_main_window(app_handle);
                    }
                    "tray_lock" => {
                        let st = app_handle.state::<VaultState>();
                        let _ = lock_session_now(app_handle, &st);
                    }
                    "tray_quit" => {
                        let st = app_handle.state::<VaultState>();
                        let _ = full_lock_session_now(app_handle, &st);
                        app_handle.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            let _ = tray_builder.build(app)?;

            if std::env::args().any(|a| a == "--tray") {
                if let Some(win) = tauri::Manager::get_webview_window(app, "main") {
                    let _ = win.hide();
                }
            }

            bridge::start_pipe_server(app.handle().clone());
            bridge::ensure_registered_on_startup(app.handle().clone());

            // Background idle auto-lock monitor (checks every 10s so 1m/5m/10m/15m lock promptly)
            let handle = app.handle().clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(Duration::from_secs(10));
                check_auto_lock_tick(&handle);
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                let (run_in_tray, lock_on_min) = should_run_in_tray(app);
                if run_in_tray {
                    api.prevent_close();
                    if lock_on_min {
                        let st = app.state::<VaultState>();
                        let _ = lock_session_now(app, &st);
                    }
                    let _ = window.hide();
                } else {
                    let st = app.state::<VaultState>();
                    let _ = full_lock_session_now(app, &st);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_settings,
            save_settings,
            set_always_on_top,
            vault_get_status,
            vault_browse_folder,
            vault_browse_open_file,
            vault_browse_save_file,
            vault_create,
            vault_unlock,
            vault_unlock_hello,
            vault_unlock_pin,
            vault_set_pin,
            vault_clear_pin,
            vault_lock,
            vault_full_lock,
            vault_get_bundle,
            vault_save_entries,
            vault_save_prefs,
            vault_save_entries_and_prefs,
            vault_switch_path,
            vault_move_location,
            vault_rename_and_migrate,
            vault_backup_to_path,
            vault_change_master_security,
            vault_preview_import,
            vault_apply_import,
            vault_touch_activity,
            vault_check_hello_available,
            check_hibp_prefix,
            bridge::browser_bridge_status,
            bridge::install_browser_bridge,
            bridge::uninstall_browser_bridge,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
