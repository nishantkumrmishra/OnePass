use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use tauri_plugin_store::StoreExt;

const STORE_FILE: &str = "settings.json";
const SETTINGS_KEY: &str = "app_settings";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ThemePreference {
    Dark,
    Light,
    System,
}

impl Default for ThemePreference {
    fn default() -> Self {
        Self::Light
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum CornerStyle {
    Rounded,
    Sharp,
}

impl Default for CornerStyle {
    fn default() -> Self {
        Self::Rounded
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default)]
    pub theme: ThemePreference,
    #[serde(default)]
    pub corner_style: CornerStyle,
    #[serde(default)]
    pub always_on_top: bool,
    #[serde(default)]
    pub sidebar_default_collapsed: bool,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: ThemePreference::Light,
            corner_style: CornerStyle::Rounded,
            always_on_top: false,
            sidebar_default_collapsed: false,
        }
    }
}

pub fn load_settings(app: &AppHandle) -> AppSettings {
    let Ok(store) = app.store(STORE_FILE) else {
        return AppSettings::default();
    };
    let Some(val) = store.get(SETTINGS_KEY) else {
        return AppSettings::default();
    };
    serde_json::from_value::<AppSettings>(val).unwrap_or_default()
}

pub fn save_settings(app: &AppHandle, settings: &AppSettings) -> Result<(), String> {
    let store = app.store(STORE_FILE).map_err(|e| e.to_string())?;
    let val = serde_json::to_value(settings).map_err(|e| e.to_string())?;
    store.set(SETTINGS_KEY, val);
    store.save().map_err(|e| e.to_string())?;
    Ok(())
}
