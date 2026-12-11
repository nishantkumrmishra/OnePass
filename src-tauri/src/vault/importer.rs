use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::Read;
use std::path::Path;

use chrono::Utc;
use keepass::{Database, DatabaseKey};
use serde_json::Value;
use uuid::Uuid;

use crate::models::{
    CustomFieldItem, ImportApplyResult, ImportPreviewResult, VaultEntry,
};
use crate::vault::crypto::unlock_vault_with_credentials;

pub fn score_password_strength(pw: &str) -> (String, u8) {
    if pw.is_empty() {
        return ("Weak".to_string(), 0);
    }
    let len = pw.chars().count();
    let has_lower = pw.chars().any(|c| c.is_ascii_lowercase());
    let has_upper = pw.chars().any(|c| c.is_ascii_uppercase());
    let has_digit = pw.chars().any(|c| c.is_ascii_digit());
    let has_sym = pw.chars().any(|c| !c.is_alphanumeric());

    let mut score: i32 = 0;
    if len >= 8 {
        score += 20;
    }
    if len >= 12 {
        score += 20;
    }
    if len >= 16 {
        score += 15;
    }
    if has_lower {
        score += 10;
    }
    if has_upper {
        score += 10;
    }
    if has_digit {
        score += 12;
    }
    if has_sym {
        score += 13;
    }
    let pct = score.clamp(8, 100) as u8;
    let label = if pct >= 76 {
        "Strong"
    } else if pct >= 46 {
        "Fair"
    } else {
        "Weak"
    };
    (label.to_string(), pct)
}

fn extract_totp_secret(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    if trimmed.to_ascii_lowercase().starts_with("otpauth://") {
        if let Some(q_idx) = trimmed.find('?') {
            for pair in trimmed[q_idx + 1..].split('&') {
                if let Some((k, v)) = pair.split_once('=') {
                    if k.eq_ignore_ascii_case("secret") {
                        return v.trim().to_ascii_uppercase();
                    }
                }
            }
        }
    }
    trimmed
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect::<String>()
        .to_ascii_uppercase()
}

fn normalize_url(raw: &str) -> String {
    let s = raw.trim();
    if s.is_empty() {
        return String::new();
    }
    if s.contains("://") {
        s.to_string()
    } else if s.contains('.') {
        format!("https://{s}")
    } else {
        s.to_string()
    }
}

fn host_display_name(url: &str) -> String {
    let without_proto = url
        .trim()
        .strip_prefix("https://")
        .or_else(|| url.trim().strip_prefix("http://"))
        .unwrap_or(url.trim());
    let host = without_proto.split('/').next().unwrap_or(without_proto);
    host.strip_prefix("www.").unwrap_or(host).to_string()
}

fn make_entry(
    entry_type: &str,
    name: String,
    url: String,
    email: String,
    password: String,
    totp_raw: String,
    folder: Option<String>,
    notes: Vec<String>,
) -> VaultEntry {
    let now = Utc::now().to_rfc3339();
    let totp_secret = extract_totp_secret(&totp_raw);
    let has2fa = !totp_secret.is_empty();
    let (strength, strength_pct) = if entry_type == "password" {
        score_password_strength(&password)
    } else {
        ("Strong".to_string(), 92)
    };
    let status = if entry_type == "password" && strength == "Weak" && !password.is_empty() {
        "Weak".to_string()
    } else {
        "Clean".to_string()
    };

    let clean_name = if name.trim().is_empty() {
        let fallback = host_display_name(&url);
        if fallback.is_empty() {
            if email.is_empty() {
                "Imported Item".to_string()
            } else {
                email.clone()
            }
        } else {
            fallback
        }
    } else {
        name.trim().to_string()
    };

    VaultEntry {
        id: format!("imp-{}", Uuid::new_v4()),
        entry_type: entry_type.to_string(),
        name: clean_name,
        url: normalize_url(&url),
        folder: folder.filter(|f| !f.trim().is_empty() && f != "No folder"),
        email: email.trim().to_string(),
        password,
        strength,
        strength_pct,
        status,
        leaked: false,
        has2fa,
        totp: String::new(),
        totp_secret,
        notes: notes
            .into_iter()
            .map(|n| n.trim().to_string())
            .filter(|n| !n.is_empty())
            .collect(),
        created_at: Some(now.clone()),
        updated_at: Some(now.clone()),
        password_updated_at: Some(now),
        ..VaultEntry::default()
    }
}

pub fn preview_import_file(
    path: &Path,
    source_password: Option<&str>,
    source_keyfile: Option<&Path>,
) -> Result<ImportPreviewResult, String> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    let mut warnings = Vec::new();
    let (detected_format, source_label, entries) = match ext.as_str() {
        "onepass" | "onx" | "kvlt" => {
            let (_k, hdr, payload) =
                unlock_vault_with_credentials(path, source_password, source_keyfile)?;
            (
                ext.clone(),
                format!("OnePass (.{ext} — {})", hdr.vault_name),
                payload.entries,
            )
        }
        "kdbx" => {
            let entries = parse_kdbx(path, source_password, source_keyfile)?;
            (
                "kdbx".to_string(),
                "KeePass / KeePassXC (.kdbx)".to_string(),
                entries,
            )
        }
        "1pux" => {
            let entries = parse_1pux(path, &mut warnings)?;
            (
                "1pux".to_string(),
                "1Password Archive (.1pux)".to_string(),
                entries,
            )
        }
        "zip" => parse_zip_archive(path, &mut warnings)?,
        "json" => {
            let text = fs::read_to_string(path)
                .map_err(|e| format!("Failed to read JSON file: {e}"))?;
            parse_json_export(&text, &mut warnings)?
        }
        "xml" => {
            let text = fs::read_to_string(path)
                .map_err(|e| format!("Failed to read XML file: {e}"))?;
            let entries = parse_keepass_xml(&text);
            (
                "keepass-xml".to_string(),
                "KeePass 2 XML (.xml)".to_string(),
                entries,
            )
        }
        "csv" | "txt" => {
            let text = fs::read_to_string(path)
                .map_err(|e| format!("Failed to read CSV file: {e}"))?;
            parse_csv_export(&text, &mut warnings)?
        }
        _ => {
            // Try reading as UTF-8 CSV or JSON fallback
            let text = fs::read_to_string(path).map_err(|_| {
                format!(
                    "Unsupported file extension '.{ext}'. Supported: .onepass, .onx, .kvlt, .kdbx, .1pux, .zip, .json, .csv, .xml"
                )
            })?;
            if text.trim_start().starts_with('{') || text.trim_start().starts_with('[') {
                parse_json_export(&text, &mut warnings)?
            } else {
                parse_csv_export(&text, &mut warnings)?
            }
        }
    };

    if entries.is_empty() {
        warnings.push("No importable entries were found in the selected file.".to_string());
    }

    let password_count = entries
        .iter()
        .filter(|e| e.entry_type == "password" || e.entry_type == "passkey" || e.entry_type == "totp")
        .count();
    let card_count = entries.iter().filter(|e| e.entry_type == "card").count();
    let note_count = entries.iter().filter(|e| e.entry_type == "note").count();
    let identity_count = entries.iter().filter(|e| e.entry_type == "about").count();
    let totp_count = entries.iter().filter(|e| e.has2fa || !e.totp_secret.is_empty()).count();

    Ok(ImportPreviewResult {
        detected_format,
        source_label,
        total_parsed: entries.len(),
        password_count,
        card_count,
        note_count,
        identity_count,
        totp_count,
        entries,
        warnings,
    })
}

pub fn apply_imported_entries(
    existing: &[VaultEntry],
    incoming: Vec<VaultEntry>,
    conflict_mode: &str,
) -> ImportApplyResult {
    let mut result = existing.to_vec();
    let mut added = 0usize;
    let mut skipped = 0usize;
    let mut updated = 0usize;

    let fingerprint = |e: &VaultEntry| -> String {
        format!(
            "{}|{}|{}",
            e.entry_type.to_ascii_lowercase(),
            e.name.trim().to_ascii_lowercase(),
            e.email.trim().to_ascii_lowercase()
        )
    };

    for mut item in incoming {
        if item.id.is_empty() {
            item.id = format!("imp-{}", Uuid::new_v4());
        }
        let fp = fingerprint(&item);
        if let Some(pos) = result.iter().position(|e| fingerprint(e) == fp) {
            match conflict_mode {
                "overwrite" => {
                    item.id = result[pos].id.clone();
                    result[pos] = item;
                    updated += 1;
                }
                "keep_both" => {
                    item.id = format!("imp-{}", Uuid::new_v4());
                    result.push(item);
                    added += 1;
                }
                _ => {
                    skipped += 1;
                }
            }
        } else {
            if result.iter().any(|e| e.id == item.id) {
                item.id = format!("imp-{}", Uuid::new_v4());
            }
            result.push(item);
            added += 1;
        }
    }

    ImportApplyResult {
        added,
        skipped,
        updated,
        entries: result,
    }
}

fn parse_kdbx(
    path: &Path,
    password: Option<&str>,
    keyfile_path: Option<&Path>,
) -> Result<Vec<VaultEntry>, String> {
    let mut file = File::open(path).map_err(|e| format!("Cannot open .kdbx file: {e}"))?;
    let mut key = DatabaseKey::new();
    if let Some(pw) = password.filter(|s| !s.is_empty()) {
        key = key.with_password(pw);
    }
    if let Some(kf_path) = keyfile_path {
        let mut kf = File::open(kf_path)
            .map_err(|e| format!("Cannot open KeePass keyfile: {e}"))?;
        key = key
            .with_keyfile(&mut kf)
            .map_err(|e| format!("Invalid KeePass keyfile: {e}"))?;
    }

    let db = Database::open(&mut file, key)
        .map_err(|e| format!("Could not unlock .kdbx database (check password/keyfile): {e}"))?;

    let mut out = Vec::new();
    collect_keepass_group(&db.root, None, &mut out);
    Ok(out)
}

fn collect_keepass_group(
    group: &keepass::db::Group,
    parent_folder: Option<&str>,
    out: &mut Vec<VaultEntry>,
) {
    let current_folder = if group.name.eq_ignore_ascii_case("root") || group.name.trim().is_empty() {
        parent_folder.map(|s| s.to_string())
    } else if group.name.eq_ignore_ascii_case("Recycle Bin") || group.name.eq_ignore_ascii_case("Trash") {
        return;
    } else {
        Some(group.name.clone())
    };

    for entry in &group.entries {
        let title = entry.get_title().unwrap_or_default().to_string();
        let user = entry.get_username().unwrap_or_default().to_string();
        let pw = entry.get_password().unwrap_or_default().to_string();
        let url = entry.get_url().unwrap_or_default().to_string();
        let otp = entry
            .get_raw_otp_value()
            .or_else(|| entry.get("TOTP Seed"))
            .or_else(|| entry.get("TimeOtp-Secret-Base32"))
            .unwrap_or_default()
            .to_string();
        let notes_str = entry.get("Notes").unwrap_or_default();
        let notes: Vec<String> = notes_str.lines().map(|l| l.to_string()).collect();

        let kind = if pw.is_empty() && !otp.is_empty() {
            "totp"
        } else if pw.is_empty() && user.is_empty() && url.is_empty() && !notes.is_empty() {
            "note"
        } else {
            "password"
        };

        let mut item = make_entry(
            kind,
            title,
            url,
            user,
            pw,
            otp,
            current_folder.clone(),
            if kind == "note" { Vec::new() } else { notes.clone() },
        );
        if kind == "note" {
            item.note_content = Some(notes_str.to_string());
        }
        out.push(item);
    }

    for sub in &group.groups {
        collect_keepass_group(sub, current_folder.as_deref(), out);
    }
}

fn parse_1pux(path: &Path, warnings: &mut Vec<String>) -> Result<Vec<VaultEntry>, String> {
    let file = File::open(path).map_err(|e| format!("Failed to open .1pux file: {e}"))?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|e| format!("Invalid .1pux ZIP archive: {e}"))?;

    let mut data_json = String::new();
    for i in 0..archive.len() {
        let mut zf = archive.by_index(i).map_err(|e| e.to_string())?;
        if zf.name().ends_with("export.data") {
            zf.read_to_string(&mut data_json)
                .map_err(|e| format!("Failed to read export.data: {e}"))?;
            break;
        }
    }
    if data_json.is_empty() {
        return Err("Could not find export.data inside .1pux archive".to_string());
    }

    let root: Value =
        serde_json::from_str(&data_json).map_err(|e| format!("Invalid 1PUX JSON: {e}"))?;
    let mut out = Vec::new();

    if let Some(accounts) = root.get("accounts").and_then(|v| v.as_array()) {
        for acc in accounts {
            if let Some(vaults) = acc.get("vaults").and_then(|v| v.as_array()) {
                for v in vaults {
                    let folder = v
                        .pointer("/attrs/name")
                        .and_then(|x| x.as_str())
                        .map(|s| s.to_string());
                    if let Some(items) = v.get("items").and_then(|x| x.as_array()) {
                        for item in items {
                            if let Some(entry) = map_1pux_item(item, folder.clone()) {
                                out.push(entry);
                            }
                        }
                    }
                }
            }
        }
    }
    if out.is_empty() {
        warnings.push("1Password .1pux parsed cleanly but contained 0 supported items.".to_string());
    }
    Ok(out)
}

fn map_1pux_item(item: &Value, folder: Option<String>) -> Option<VaultEntry> {
    let category = item
        .get("categoryUuid")
        .and_then(|v| v.as_str())
        .unwrap_or("001");
    let title = item
        .pointer("/overview/title")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let url = item
        .pointer("/overview/url")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let favorite = item.get("favIndex").and_then(|v| v.as_i64()).unwrap_or(0) > 0;
    let notes_str = item
        .pointer("/details/notesPlain")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let notes: Vec<String> = notes_str.lines().map(|l| l.to_string()).collect();

    let mut username = String::new();
    let mut password = String::new();
    let mut totp = String::new();

    if let Some(fields) = item
        .pointer("/details/loginFields")
        .and_then(|v| v.as_array())
    {
        for f in fields {
            let designation = f.get("designation").and_then(|v| v.as_str()).unwrap_or("");
            let val = f.get("value").and_then(|v| v.as_str()).unwrap_or("");
            if designation == "username" && username.is_empty() {
                username = val.to_string();
            } else if designation == "password" && password.is_empty() {
                password = val.to_string();
            }
        }
    }

    if let Some(sections) = item.pointer("/details/sections").and_then(|v| v.as_array()) {
        for sec in sections {
            if let Some(fields) = sec.get("fields").and_then(|v| v.as_array()) {
                for f in fields {
                    let f_title = f.get("title").and_then(|v| v.as_str()).unwrap_or("");
                    if let Some(t) = f.pointer("/value/totp").and_then(|v| v.as_str()) {
                        totp = t.to_string();
                    } else if f_title.to_ascii_lowercase().contains("one-time")
                        || f_title.to_ascii_lowercase().contains("totp")
                    {
                        if let Some(s) = f.pointer("/value/string").and_then(|v| v.as_str()) {
                            totp = s.to_string();
                        }
                    }
                }
            }
        }
    }

    let mut entry = match category {
        "003" => {
            let mut e = make_entry("note", title, url, username, password, totp, folder, Vec::new());
            e.note_content = Some(notes_str.to_string());
            e
        }
        "002" => {
            let mut e = make_entry("card", title, url, username, password, totp, folder, notes);
            if let Some(sections) = item.pointer("/details/sections").and_then(|v| v.as_array()) {
                for sec in sections {
                    if let Some(fields) = sec.get("fields").and_then(|v| v.as_array()) {
                        for f in fields {
                            let id = f.get("id").and_then(|v| v.as_str()).unwrap_or("");
                            let val = f
                                .pointer("/value/string")
                                .or_else(|| f.pointer("/value/concealed"))
                                .or_else(|| f.pointer("/value/creditCardNumber"))
                                .and_then(|v| v.as_str())
                                .unwrap_or("");
                            match id {
                                "cardholder" => e.card_holder = Some(val.to_string()),
                                "ccnum" => e.card_number = Some(val.to_string()),
                                "cvv" => e.card_cvv = Some(val.to_string()),
                                "pin" => e.card_pin = Some(val.to_string()),
                                _ => {}
                            }
                        }
                    }
                }
            }
            e
        }
        _ => make_entry("password", title, url, username, password, totp, folder, notes),
    };
    entry.favorite = Some(favorite);
    Some(entry)
}

fn parse_zip_archive(
    path: &Path,
    warnings: &mut Vec<String>,
) -> Result<(String, String, Vec<VaultEntry>), String> {
    let file = File::open(path).map_err(|e| format!("Cannot open ZIP archive: {e}"))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("Invalid ZIP file: {e}"))?;

    for i in 0..archive.len() {
        let mut zf = archive.by_index(i).map_err(|e| e.to_string())?;
        let name = zf.name().to_ascii_lowercase();
        if name.ends_with(".json") {
            let mut txt = String::new();
            zf.read_to_string(&mut txt).map_err(|e| e.to_string())?;
            return parse_json_export(&txt, warnings);
        } else if name.ends_with(".csv") {
            let mut txt = String::new();
            zf.read_to_string(&mut txt).map_err(|e| e.to_string())?;
            return parse_csv_export(&txt, warnings);
        }
    }
    Err("ZIP archive does not contain a readable .json or .csv export".to_string())
}

fn parse_json_export(
    text: &str,
    warnings: &mut Vec<String>,
) -> Result<(String, String, Vec<VaultEntry>), String> {
    let root: Value =
        serde_json::from_str(text).map_err(|e| format!("Invalid JSON export: {e}"))?;

    // 1. OnePass plain JSON array / object
    if let Ok(entries) = serde_json::from_value::<Vec<VaultEntry>>(root.clone()) {
        if !entries.is_empty() {
            return Ok((
                "onepass-json".to_string(),
                "OnePass JSON Export".to_string(),
                entries,
            ));
        }
    }

    // 2. Bitwarden / Vaultwarden JSON
    if root.get("items").and_then(|v| v.as_array()).is_some() {
        if root.get("encrypted").and_then(|v| v.as_bool()) == Some(true) {
            return Err(
                "This Bitwarden JSON is password-encrypted. Please export as unencrypted Bitwarden JSON or CSV."
                    .to_string(),
            );
        }
        let mut folder_map: HashMap<String, String> = HashMap::new();
        if let Some(folders) = root.get("folders").and_then(|v| v.as_array()) {
            for f in folders {
                if let (Some(id), Some(name)) = (
                    f.get("id").and_then(|v| v.as_str()),
                    f.get("name").and_then(|v| v.as_str()),
                ) {
                    folder_map.insert(id.to_string(), name.to_string());
                }
            }
        }
        let mut out = Vec::new();
        for item in root.get("items").and_then(|v| v.as_array()).unwrap() {
            let bw_type = item.get("type").and_then(|v| v.as_u64()).unwrap_or(1);
            let name = item
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let folder = item
                .get("folderId")
                .and_then(|v| v.as_str())
                .and_then(|id| folder_map.get(id).cloned());
            let favorite = item.get("favorite").and_then(|v| v.as_bool());
            let reprompt = item.get("reprompt").and_then(|v| v.as_u64()).unwrap_or(0) > 0;
            let notes_str = item
                .get("notes")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let notes: Vec<String> = notes_str.lines().map(|l| l.to_string()).collect();

            let mut entry = match bw_type {
                2 => {
                    let mut e = make_entry("note", name, String::new(), String::new(), String::new(), String::new(), folder, Vec::new());
                    e.note_content = Some(notes_str.to_string());
                    e
                }
                3 => {
                    let card = item.get("card").unwrap_or(&Value::Null);
                    let mut e = make_entry("card", name, String::new(), String::new(), String::new(), String::new(), folder, notes);
                    e.card_holder = card.get("cardholderName").and_then(|v| v.as_str()).map(|s| s.to_string());
                    e.card_number = card.get("number").and_then(|v| v.as_str()).map(|s| s.to_string());
                    e.card_network = card.get("brand").and_then(|v| v.as_str()).map(|s| s.to_string());
                    e.card_exp_month = card.get("expMonth").and_then(|v| v.as_str()).map(|s| s.to_string());
                    e.card_exp_year = card.get("expYear").and_then(|v| v.as_str()).map(|s| s.to_string());
                    e.card_cvv = card.get("code").and_then(|v| v.as_str()).map(|s| s.to_string());
                    e
                }
                4 => {
                    let id = item.get("identity").unwrap_or(&Value::Null);
                    let mut e = make_entry(
                        "about",
                        name,
                        String::new(),
                        id.get("email").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                        String::new(),
                        String::new(),
                        folder,
                        notes,
                    );
                    e.phone = id.get("phone").and_then(|v| v.as_str()).map(|s| s.to_string());
                    e.address = id.get("address1").and_then(|v| v.as_str()).map(|s| s.to_string());
                    e.city = id.get("city").and_then(|v| v.as_str()).map(|s| s.to_string());
                    e.postal_code = id.get("postalCode").and_then(|v| v.as_str()).map(|s| s.to_string());
                    e.country = id.get("country").and_then(|v| v.as_str()).map(|s| s.to_string());
                    e
                }
                _ => {
                    let login = item.get("login").unwrap_or(&Value::Null);
                    let username = login
                        .get("username")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let password = login
                        .get("password")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let totp = login
                        .get("totp")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let mut uris: Vec<String> = login
                        .get("uris")
                        .and_then(|v| v.as_array())
                        .map(|arr| {
                            arr.iter()
                                .filter_map(|u| u.get("uri").and_then(|s| s.as_str()))
                                .map(|s| s.to_string())
                                .collect()
                        })
                        .unwrap_or_default();
                    let primary_url = if !uris.is_empty() {
                        uris.remove(0)
                    } else {
                        String::new()
                    };
                    let mut e = make_entry(
                        "password",
                        name,
                        primary_url,
                        username,
                        password,
                        totp,
                        folder,
                        notes,
                    );
                    if !uris.is_empty() {
                        e.additional_urls = Some(uris);
                    }
                    e
                }
            };

            if let Some(fields) = item.get("fields").and_then(|v| v.as_array()) {
                let mapped: Vec<CustomFieldItem> = fields
                    .iter()
                    .filter_map(|f| {
                        let lbl = f.get("name").and_then(|v| v.as_str())?;
                        let val = f.get("value").and_then(|v| v.as_str()).unwrap_or("");
                        let ftype = match f.get("type").and_then(|v| v.as_u64()).unwrap_or(0) {
                            1 => "hidden",
                            2 => "checkbox",
                            3 => "linked",
                            _ => "text",
                        };
                        Some(CustomFieldItem {
                            id: format!("cf-{}", Uuid::new_v4()),
                            field_type: ftype.to_string(),
                            label: lbl.to_string(),
                            value: val.to_string(),
                            checked: if ftype == "checkbox" {
                                Some(val.eq_ignore_ascii_case("true"))
                            } else {
                                None
                            },
                        })
                    })
                    .collect();
                if !mapped.is_empty() {
                    entry.custom_fields = Some(mapped);
                }
            }
            entry.favorite = favorite;
            entry.reprompt_master = Some(reprompt);
            out.push(entry);
        }
        return Ok((
            "bitwarden-json".to_string(),
            "Bitwarden / Vaultwarden (.json)".to_string(),
            out,
        ));
    }

    // 3. Proton Pass JSON (`vaults` object)
    if let Some(vaults) = root.get("vaults").and_then(|v| v.as_object()) {
        if root.get("encrypted").and_then(|v| v.as_bool()) == Some(true) {
            return Err("Encrypted Proton Pass exports require exporting unencrypted JSON or CSV.".to_string());
        }
        let mut out = Vec::new();
        for (_vid, vobj) in vaults {
            let folder = vobj.get("name").and_then(|v| v.as_str()).map(|s| s.to_string());
            if let Some(items) = vobj.get("items").and_then(|v| v.as_array()) {
                for item in items {
                    let data = item.get("data").unwrap_or(item);
                    let meta = data.get("metadata").unwrap_or(&Value::Null);
                    let name = meta.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    let note = meta.get("note").and_then(|v| v.as_str()).unwrap_or("");
                    let content = data.get("content").unwrap_or(&Value::Null);
                    let item_type = data.get("type").and_then(|v| v.as_str()).unwrap_or("login");
                    let notes: Vec<String> = note.lines().map(|l| l.to_string()).collect();
                    let entry = match item_type {
                        "note" => {
                            let mut e = make_entry("note", name, String::new(), String::new(), String::new(), String::new(), folder.clone(), Vec::new());
                            e.note_content = Some(note.to_string());
                            e
                        }
                        _ => {
                            let username = content
                                .get("itemEmail")
                                .or_else(|| content.get("itemUsername"))
                                .or_else(|| content.get("username"))
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .to_string();
                            let password = content
                                .get("password")
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .to_string();
                            let totp = content
                                .get("totpUri")
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .to_string();
                            let url = content
                                .get("urls")
                                .and_then(|v| v.as_array())
                                .and_then(|a| a.first())
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .to_string();
                            make_entry("password", name, url, username, password, totp, folder.clone(), notes)
                        }
                    };
                    out.push(entry);
                }
            }
        }
        return Ok((
            "proton-pass-json".to_string(),
            "Proton Pass (.json)".to_string(),
            out,
        ));
    }

    // 4. Dashlane JSON (`AUTHENTIFIANT`) or generic array
    if let Some(arr) = root
        .get("AUTHENTIFIANT")
        .and_then(|v| v.as_array())
        .or_else(|| root.as_array())
    {
        let mut out = Vec::new();
        for obj in arr {
            let name = obj
                .get("title")
                .or_else(|| obj.get("name"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let url = obj
                .get("domain")
                .or_else(|| obj.get("url"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let user = obj
                .get("login")
                .or_else(|| obj.get("username"))
                .or_else(|| obj.get("email"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let pw = obj
                .get("password")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let totp = obj
                .get("otpSecret")
                .or_else(|| obj.get("totp"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let note = obj
                .get("note")
                .or_else(|| obj.get("notes"))
                .and_then(|v| v.as_str())
                .unwrap_or("");
            out.push(make_entry(
                "password",
                name,
                url,
                user,
                pw,
                totp,
                None,
                note.lines().map(|l| l.to_string()).collect(),
            ));
        }
        return Ok((
            "json".to_string(),
            "JSON Credential Export".to_string(),
            out,
        ));
    }

    warnings.push("JSON format was not recognized as Bitwarden, Proton Pass, Dashlane, or OnePass.".to_string());
    Err("Unrecognized JSON password export structure.".to_string())
}

fn parse_csv_export(
    text: &str,
    warnings: &mut Vec<String>,
) -> Result<(String, String, Vec<VaultEntry>), String> {
    let cleaned = text.trim_start_matches('\u{feff}');
    let mut rdr = csv::ReaderBuilder::new()
        .flexible(true)
        .from_reader(cleaned.as_bytes());

    let headers: Vec<String> = rdr
        .headers()
        .map_err(|e| format!("Failed to read CSV headers: {e}"))?
        .iter()
        .map(|h| h.trim().to_ascii_lowercase())
        .collect();

    if headers.is_empty() {
        return Err("CSV file contains no header columns.".to_string());
    }

    let header_set: HashSet<&str> = headers.iter().map(|s| s.as_str()).collect();
    let (format_id, source_label) = if header_set.contains("login_username") && header_set.contains("login_password") {
        ("bitwarden-csv", "Bitwarden / Vaultwarden (.csv)")
    } else if header_set.contains("httpRealm".to_ascii_lowercase().as_str()) || header_set.contains("formactionorigin") {
        ("firefox-csv", "Mozilla Firefox (logins.csv)")
    } else if header_set.contains("otpauth") && header_set.contains("title") {
        ("apple-csv", "Apple Passwords / Safari (.csv)")
    } else if header_set.contains("extra") && header_set.contains("grouping") {
        ("lastpass-csv", "LastPass (.csv)")
    } else if header_set.contains("cardholdername") || header_set.contains("expirationdate") {
        ("nordpass-csv", "NordPass (.csv)")
    } else if header_set.contains("name") && header_set.contains("url") && header_set.contains("username") {
        ("browser-csv", "Chrome / Edge / Brave Browser (.csv)")
    } else if header_set.contains("title") && header_set.contains("password") {
        ("password-manager-csv", "1Password / KeePassXC (.csv)")
    } else {
        ("generic-csv", "Generic Password CSV (.csv)")
    };

    let idx_of = |candidates: &[&str]| -> Option<usize> {
        for c in candidates {
            if let Some(pos) = headers.iter().position(|h| h == c) {
                return Some(pos);
            }
        }
        None
    };

    let i_name = idx_of(&["name", "title", "account", "service", "website"]);
    let i_url = idx_of(&["url", "login_uri", "uri", "website", "hostname", "domain"]);
    let i_user = idx_of(&["username", "login_username", "user", "email", "login"]);
    let i_pw = idx_of(&["password", "login_password", "pass", "secret"]);
    let i_totp = idx_of(&["login_totp", "totp", "otpauth", "otp", "2fa"]);
    let i_folder = idx_of(&["folder", "grouping", "group", "category", "tags"]);
    let i_notes = idx_of(&["notes", "note", "extra", "comment"]);
    let i_type = idx_of(&["type", "item_type"]);
    let i_fav = idx_of(&["favorite", "fav"]);

    let mut out = Vec::new();
    for rec_res in rdr.records() {
        let rec = match rec_res {
            Ok(r) => r,
            Err(_) => continue,
        };
        let get = |opt: Option<usize>| -> String {
            opt.and_then(|i| rec.get(i))
                .map(|s| s.trim().to_string())
                .unwrap_or_default()
        };

        let raw_type = get(i_type).to_ascii_lowercase();
        let name = get(i_name);
        let url = get(i_url);
        let user = get(i_user);
        let pw = get(i_pw);
        let totp = get(i_totp);
        let folder = {
            let f = get(i_folder);
            if f.is_empty() { None } else { Some(f) }
        };
        let notes_str = get(i_notes);
        let notes: Vec<String> = notes_str.lines().map(|l| l.to_string()).collect();

        if name.is_empty() && url.is_empty() && user.is_empty() && pw.is_empty() && notes_str.is_empty() {
            continue;
        }

        let kind = if raw_type == "note" || raw_type == "secure note" {
            "note"
        } else if raw_type == "card" || raw_type == "credit card" {
            "card"
        } else if pw.is_empty() && !totp.is_empty() {
            "totp"
        } else {
            "password"
        };

        let mut entry = make_entry(
            kind,
            name,
            url,
            user,
            pw,
            totp,
            folder,
            if kind == "note" { Vec::new() } else { notes },
        );
        if kind == "note" {
            entry.note_content = Some(notes_str);
        }
        let fav = get(i_fav);
        if fav == "1" || fav.eq_ignore_ascii_case("true") {
            entry.favorite = Some(true);
        }
        out.push(entry);
    }

    if out.is_empty() {
        warnings.push("CSV headers were found, but no credential rows matched.".to_string());
    }

    Ok((format_id.to_string(), source_label.to_string(), out))
}

fn parse_keepass_xml(text: &str) -> Vec<VaultEntry> {
    // Lightweight tag extractor for KeePass 2.x <Entry> XML blocks
    let mut out = Vec::new();
    for block in text.split("<Entry>").skip(1) {
        let Some(end_idx) = block.find("</Entry>") else {
            continue;
        };
        let chunk = &block[..end_idx];
        let mut title = String::new();
        let mut user = String::new();
        let mut pw = String::new();
        let mut url = String::new();
        let mut otp = String::new();
        let mut notes = String::new();

        for s_block in chunk.split("<String>").skip(1) {
            let k = extract_xml_tag(s_block, "Key");
            let v = extract_xml_tag(s_block, "Value");
            match k.as_str() {
                "Title" => title = v,
                "UserName" => user = v,
                "Password" => pw = v,
                "URL" => url = v,
                "Notes" => notes = v,
                "otp" | "TOTP Seed" => otp = v,
                _ => {}
            }
        }
        if !title.is_empty() || !user.is_empty() || !pw.is_empty() {
            out.push(make_entry(
                "password",
                title,
                url,
                user,
                pw,
                otp,
                None,
                notes.lines().map(|l| l.to_string()).collect(),
            ));
        }
    }
    out
}

fn extract_xml_tag(block: &str, tag: &str) -> String {
    let open = format!("<{tag}");
    let close = format!("</{tag}>");
    let Some(start) = block.find(&open) else {
        return String::new();
    };
    let rest = &block[start..];
    let Some(gt) = rest.find('>') else {
        return String::new();
    };
    let after = &rest[gt + 1..];
    let Some(end) = after.find(&close) else {
        return String::new();
    };
    after[..end]
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .trim()
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_chrome_csv_and_applies_conflicts() {
        let csv_data = "name,url,username,password,note\nGitHub,https://github.com,arjun@example.com,StrongPass!99,dev account\n";
        let mut warnings = Vec::new();
        let (fmt, _lbl, entries) = parse_csv_export(csv_data, &mut warnings).expect("parse csv");
        assert_eq!(fmt, "browser-csv");
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].name, "GitHub");
        assert_eq!(entries[0].email, "arjun@example.com");

        let res1 = apply_imported_entries(&[], entries.clone(), "skip");
        assert_eq!(res1.added, 1);
        let res2 = apply_imported_entries(&res1.entries, entries, "skip");
        assert_eq!(res2.skipped, 1);
        assert_eq!(res2.entries.len(), 1);
    }

    #[test]
    fn parses_bitwarden_json_export() {
        let bw = r#"{
          "encrypted": false,
          "folders": [{"id": "f1", "name": "Developer"}],
          "items": [{
            "type": 1,
            "folderId": "f1",
            "name": "Cloudflare",
            "favorite": true,
            "login": {
              "username": "ops@northstack.io",
              "password": "Cf!Password123",
              "totp": "otpauth://totp/Cloudflare:ops?secret=JBSWY3DPEHPK3PXP&issuer=Cloudflare",
              "uris": [{"uri": "https://dash.cloudflare.com"}]
            },
            "notes": "Primary DNS"
          }]
        }"#;
        let mut warnings = Vec::new();
        let (fmt, _lbl, entries) = parse_json_export(bw, &mut warnings).expect("parse bw json");
        assert_eq!(fmt, "bitwarden-json");
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].folder.as_deref(), Some("Developer"));
        assert_eq!(entries[0].totp_secret, "JBSWY3DPEHPK3PXP");
        assert!(entries[0].has2fa);
        assert_eq!(entries[0].favorite, Some(true));
    }
}
