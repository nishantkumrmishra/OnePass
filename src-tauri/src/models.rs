use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomFieldItem {
    pub id: String,
    #[serde(rename = "type")]
    pub field_type: String,
    pub label: String,
    #[serde(default)]
    pub value: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub checked: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PasswordHistoryItem {
    pub password: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VaultEntry {
    #[serde(default)]
    pub id: String,
    #[serde(default = "default_entry_type")]
    pub entry_type: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub additional_urls: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub uri_match: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub autofill_on_load: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub favorite: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reprompt_master: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub custom_fields: Option<Vec<CustomFieldItem>>,
    #[serde(default)]
    pub email: String,
    #[serde(default)]
    pub password: String,
    #[serde(default = "default_strength")]
    pub strength: String,
    #[serde(default)]
    pub strength_pct: u8,
    #[serde(default = "default_status")]
    pub status: String,
    #[serde(default)]
    pub leaked: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub leak_count: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub leak_checked_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reused: Option<bool>,
    #[serde(default)]
    pub has2fa: bool,
    #[serde(default)]
    pub totp: String,
    #[serde(default)]
    pub totp_secret: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub passkey_device: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub passkey: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub card_network: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub card_holder: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub card_number: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub card_expiry: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub card_exp_month: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub card_exp_year: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub card_cvv: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub card_pin: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note_content: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub key_value: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub phone: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub address: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub city: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub postal_code: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub country: Option<String>,
    #[serde(default)]
    pub notes: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub created_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password_updated_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password_history: Option<Vec<PasswordHistoryItem>>,
}

fn default_entry_type() -> String {
    "password".to_string()
}

fn default_strength() -> String {
    "Fair".to_string()
}

fn default_status() -> String {
    "Clean".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PinSealConfig {
    pub pub_key_b64: String,
    pub enc_priv_b64: String,
    pub enc_priv_nonce_b64: String,
    pub pin_salt_b64: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultUiPrefs {
    #[serde(default)]
    pub vault_path: String,
    #[serde(default = "default_true")]
    pub run_in_tray: bool,
    #[serde(default = "default_true")]
    pub offline_leak_monitoring: bool,
    #[serde(default = "default_auto_lock")]
    pub auto_lock_timeout: String,
    #[serde(default = "default_timeout_action")]
    pub timeout_action: String,
    #[serde(default = "default_clipboard")]
    pub clear_clipboard: String,
    #[serde(default)]
    pub unlock_biometrics: bool,
    #[serde(default)]
    pub unlock_pin: bool,
    #[serde(default = "default_true")]
    pub require_master_on_restart: bool,
    #[serde(default = "default_fingerprint")]
    pub fingerprint_phrase: String,
    #[serde(default = "default_true")]
    pub autofill_suggestions: bool,
    #[serde(default = "default_true")]
    pub autofill_identities: bool,
    #[serde(default = "default_true")]
    pub autofill_cards: bool,
    #[serde(default)]
    pub autofill_ssh_keys: bool,
    #[serde(default)]
    pub autofill_on_page_load: bool,
    #[serde(default = "default_true")]
    pub copy_totp_automatically: bool,
    #[serde(default = "default_uri_match")]
    pub default_uri_match: String,
    #[serde(default)]
    pub blocked_domains: Vec<String>,
    #[serde(default)]
    pub compact_mode: bool,
    #[serde(default = "default_true")]
    pub show_animations: bool,
    #[serde(default = "default_true")]
    pub show_website_icons: bool,
    #[serde(default = "default_true")]
    pub show_quick_copy_in_list: bool,
    #[serde(default = "default_true")]
    pub show_at_risk_notifications: bool,
    #[serde(default)]
    pub custom_folders: Vec<String>,
    #[serde(default)]
    pub learned_sites: HashMap<String, String>,
    #[serde(default)]
    pub learned_emails: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_backup_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_breach_scan_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub generator_config: Option<GeneratorConfig>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pin_seal: Option<PinSealConfig>,
    #[serde(default = "default_true")]
    pub show_extension_prompt: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneratorConfig {
    #[serde(default = "default_gen_length")]
    pub length: u8,
    #[serde(default = "default_true")]
    pub upper: bool,
    #[serde(default = "default_true")]
    pub lower: bool,
    #[serde(default = "default_true")]
    pub numbers: bool,
    #[serde(default = "default_true")]
    pub symbols: bool,
    #[serde(default)]
    pub avoid_ambiguous: bool,
    #[serde(default = "default_gen_min")]
    pub min_numbers: u8,
    #[serde(default = "default_gen_min")]
    pub min_special: u8,
}

fn default_gen_length() -> u8 {
    36
}
fn default_gen_min() -> u8 {
    4
}

fn default_true() -> bool {
    true
}
fn default_auto_lock() -> String {
    "15m".to_string()
}
fn default_timeout_action() -> String {
    "lock".to_string()
}
fn default_clipboard() -> String {
    "30s".to_string()
}
fn default_fingerprint() -> String {
    "amber-falcon-cinder-lotus".to_string()
}
fn default_uri_match() -> String {
    "base".to_string()
}

impl Default for VaultUiPrefs {
    fn default() -> Self {
        Self {
            vault_path: String::new(),
            run_in_tray: true,
            offline_leak_monitoring: true,
            auto_lock_timeout: default_auto_lock(),
            timeout_action: default_timeout_action(),
            clear_clipboard: default_clipboard(),
            unlock_biometrics: false,
            unlock_pin: false,
            require_master_on_restart: true,
            fingerprint_phrase: default_fingerprint(),
            autofill_suggestions: true,
            autofill_identities: true,
            autofill_cards: true,
            autofill_ssh_keys: false,
            autofill_on_page_load: false,
            copy_totp_automatically: true,
            default_uri_match: default_uri_match(),
            blocked_domains: vec!["localhost".to_string(), "127.0.0.1".to_string()],
            compact_mode: false,
            show_animations: true,
            show_website_icons: true,
            show_quick_copy_in_list: true,
            show_at_risk_notifications: true,
            custom_folders: Vec::new(),
            learned_sites: HashMap::new(),
            learned_emails: Vec::new(),
            last_backup_at: None,
            last_breach_scan_at: None,
            generator_config: None,
            pin_seal: None,
            show_extension_prompt: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum KeyfileMode {
    None,
    Composite,
    Standalone,
}

impl Default for KeyfileMode {
    fn default() -> Self {
        Self::None
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultStatusInfo {
    pub state: String, // "needs_setup" | "locked" | "unlocked"
    pub vault_path: Option<String>,
    pub vault_name: Option<String>,
    pub default_vault_dir: String,
    pub keyfile_mode: KeyfileMode,
    pub suggested_keyfile_path: Option<String>,
    pub detected_keyfiles: Vec<String>,
    pub detected_vaults: Vec<String>,
    pub has_quick_unlock: bool,
    pub has_pin_unlock: bool,
    #[serde(default)]
    pub has_pin_configured: bool,
    pub hello_available: bool,
    pub entry_count: Option<usize>,
    pub updated_at: Option<String>,
    pub kdf_summary: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnlockedVaultBundle {
    pub status: VaultStatusInfo,
    pub entries: Vec<VaultEntry>,
    pub prefs: VaultUiPrefs,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPreviewResult {
    pub detected_format: String,
    pub source_label: String,
    pub total_parsed: usize,
    pub password_count: usize,
    pub card_count: usize,
    pub note_count: usize,
    pub identity_count: usize,
    pub totp_count: usize,
    pub entries: Vec<VaultEntry>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportApplyResult {
    pub added: usize,
    pub skipped: usize,
    pub updated: usize,
    pub entries: Vec<VaultEntry>,
}
