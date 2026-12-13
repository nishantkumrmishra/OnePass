use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::Path;

use argon2::{Algorithm, Argon2, Params, Version};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use chrono::Utc;
use rand::rngs::OsRng;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use zeroize::{Zeroize, ZeroizeOnDrop};

use crate::models::{KeyfileMode, PinSealConfig, VaultEntry, VaultUiPrefs};
use crate::vault::win_hello::{dpapi_protect, dpapi_unprotect};

pub const KVLT_MAGIC: &[u8; 8] = b"KVLT\x01\x00\x00\x00";
pub const KVLT_VERSION: u32 = 1;
pub const ONEKEY_FORMAT: &str = "onepass-keyfile-v1";
pub const LEGACY_ONXKEY_FORMAT: &str = "onxpass-keyfile-v1";

#[derive(Clone, Zeroize, ZeroizeOnDrop)]
pub struct VaultKey(pub [u8; 32]);

#[derive(Zeroize, ZeroizeOnDrop)]
struct DerivedKek([u8; 32]);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KdfParams {
    pub algorithm: String,
    pub m_cost_kib: u32,
    pub t_cost: u32,
    pub p_cost: u32,
    pub salt_b64: String,
}

impl Default for KdfParams {
    fn default() -> Self {
        let mut salt = [0u8; 32];
        OsRng.fill_bytes(&mut salt);
        Self {
            algorithm: "argon2id".to_string(),
            m_cost_kib: 65_536, // 64 MiB
            t_cost: 3,
            p_cost: 1,
            salt_b64: B64.encode(salt),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WrappedKeySlot {
    pub nonce_b64: String,
    pub ciphertext_b64: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct KeySlots {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password: Option<WrappedKeySlot>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub composite: Option<WrappedKeySlot>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub keyfile_only: Option<WrappedKeySlot>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hello_dpapi: Option<String>,
    #[serde(default, skip_serializing)]
    pub pin_dpapi: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KvltHeader {
    pub version: u32,
    pub vault_id: String,
    pub vault_name: String,
    pub created_at: String,
    pub updated_at: String,
    pub kdf: KdfParams,
    pub keyfile_mode: KeyfileMode,
    pub slots: KeySlots,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VaultPayload {
    pub entries: Vec<VaultEntry>,
    pub prefs: VaultUiPrefs,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnekeyDocument {
    pub format: String,
    pub key_id: String,
    pub created_at: String,
    pub secret_b64: String,
    pub checksum_blake3: String,
}

impl VaultKey {
    pub fn generate() -> Self {
        let mut raw = [0u8; 32];
        OsRng.fill_bytes(&mut raw);
        Self(raw)
    }
}

pub fn generate_keyfile_document() -> Result<(OnekeyDocument, Vec<u8>), String> {
    let mut secret = [0u8; 64];
    OsRng.fill_bytes(&mut secret);
    let checksum = blake3::hash(&secret).to_hex().to_string();
    let doc = OnekeyDocument {
        format: ONEKEY_FORMAT.to_string(),
        key_id: Uuid::new_v4().to_string(),
        created_at: Utc::now().to_rfc3339(),
        secret_b64: B64.encode(secret),
        checksum_blake3: checksum,
    };
    let secret_vec = secret.to_vec();
    secret.zeroize();
    Ok((doc, secret_vec))
}

pub fn write_keyfile_to_path(path: &Path, doc: &OnekeyDocument) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to create folder: {e}"))?;
    }
    let json = serde_json::to_vec_pretty(doc)
        .map_err(|e| format!("Failed to serialize keyfile: {e}"))?;
    atomic_write_bytes(path, &json, false)
}

pub fn read_keyfile_secret(path: &Path) -> Result<Vec<u8>, String> {
    let raw = fs::read(path).map_err(|e| format!("Failed to read keyfile '{}': {e}", path.display()))?;
    if let Ok(doc) = serde_json::from_slice::<OnekeyDocument>(&raw) {
        if doc.format != ONEKEY_FORMAT && doc.format != LEGACY_ONXKEY_FORMAT {
            return Err("Unsupported keyfile format version".to_string());
        }
        let secret = B64
            .decode(doc.secret_b64.trim())
            .map_err(|_| "Corrupted secret encoding in keyfile".to_string())?;
        let actual_hash = blake3::hash(&secret).to_hex().to_string();
        if actual_hash != doc.checksum_blake3 {
            return Err("Keyfile checksum mismatch — file may be corrupted".to_string());
        }
        return Ok(secret);
    }

    // Fallback: allow arbitrary external keyfile bytes hashed via BLAKE3
    if raw.is_empty() {
        return Err("Keyfile cannot be empty".to_string());
    }
    Ok(blake3::hash(&raw).as_bytes().to_vec())
}

fn derive_password_kek(password: &str, kdf: &KdfParams) -> Result<DerivedKek, String> {
    if password.is_empty() {
        return Err("Master password cannot be empty".to_string());
    }
    let salt = B64
        .decode(kdf.salt_b64.trim())
        .map_err(|_| "Invalid KDF salt in vault header".to_string())?;
    let params = Params::new(kdf.m_cost_kib, kdf.t_cost, kdf.p_cost, Some(32))
        .map_err(|e| format!("Invalid Argon2id parameters: {e}"))?;
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut out = [0u8; 32];
    argon2
        .hash_password_into(password.as_bytes(), &salt, &mut out)
        .map_err(|e| format!("Argon2id key derivation failed: {e}"))?;
    Ok(DerivedKek(out))
}

fn derive_composite_kek(pw_kek: &DerivedKek, keyfile_secret: &[u8]) -> DerivedKek {
    let mut hasher = blake3::Hasher::new();
    hasher.update(b"KVLT-COMPOSITE-V1");
    hasher.update(&pw_kek.0);
    hasher.update(keyfile_secret);
    let digest = hasher.finalize();
    DerivedKek(*digest.as_bytes())
}

fn derive_keyfile_only_kek(keyfile_secret: &[u8]) -> DerivedKek {
    let mut hasher = blake3::Hasher::new();
    hasher.update(b"KVLT-KEYFILE-ONLY-V1");
    hasher.update(keyfile_secret);
    let digest = hasher.finalize();
    DerivedKek(*digest.as_bytes())
}

fn wrap_vault_key(kek: &DerivedKek, vault_key: &VaultKey) -> Result<WrappedKeySlot, String> {
    let cipher = XChaCha20Poly1305::new((&kek.0).into());
    let mut nonce_bytes = [0u8; 24];
    OsRng.fill_bytes(&mut nonce_bytes);
    let nonce = XNonce::from_slice(&nonce_bytes);
    let ct = cipher
        .encrypt(
            nonce,
            Payload {
                msg: &vault_key.0,
                aad: b"KVLT-KEY-SLOT-V1",
            },
        )
        .map_err(|_| "Failed to wrap vault key".to_string())?;
    Ok(WrappedKeySlot {
        nonce_b64: B64.encode(nonce_bytes),
        ciphertext_b64: B64.encode(ct),
    })
}

fn unwrap_vault_key(kek: &DerivedKek, slot: &WrappedKeySlot) -> Result<VaultKey, String> {
    let nonce_vec = B64
        .decode(slot.nonce_b64.trim())
        .map_err(|_| "Corrupted key slot nonce".to_string())?;
    if nonce_vec.len() != 24 {
        return Err("Invalid key slot nonce length".to_string());
    }
    let ct = B64
        .decode(slot.ciphertext_b64.trim())
        .map_err(|_| "Corrupted key slot ciphertext".to_string())?;
    let cipher = XChaCha20Poly1305::new((&kek.0).into());
    let nonce = XNonce::from_slice(&nonce_vec);
    let mut pt = cipher
        .decrypt(
            nonce,
            Payload {
                msg: ct.as_slice(),
                aad: b"KVLT-KEY-SLOT-V1",
            },
        )
        .map_err(|_| "Invalid credentials — could not unlock vault".to_string())?;
    if pt.len() != 32 {
        pt.zeroize();
        return Err("Decrypted vault key has invalid length".to_string());
    }
    let mut raw = [0u8; 32];
    raw.copy_from_slice(&pt);
    pt.zeroize();
    Ok(VaultKey(raw))
}

pub fn build_header_slots(
    vault_key: &VaultKey,
    kdf: &KdfParams,
    password: &str,
    keyfile_mode: &KeyfileMode,
    keyfile_secret: Option<&[u8]>,
    enable_hello_dpapi: bool,
) -> Result<KeySlots, String> {
    let pw_kek = derive_password_kek(password, kdf)?;
    let mut slots = KeySlots::default();

    match keyfile_mode {
        KeyfileMode::None => {
            slots.password = Some(wrap_vault_key(&pw_kek, vault_key)?);
        }
        KeyfileMode::Composite => {
            let secret = keyfile_secret.ok_or_else(|| {
                "Composite keyfile mode requires a .onekey / .onxkey secret".to_string()
            })?;
            let comp_kek = derive_composite_kek(&pw_kek, secret);
            slots.composite = Some(wrap_vault_key(&comp_kek, vault_key)?);
        }
        KeyfileMode::Standalone => {
            let secret = keyfile_secret.ok_or_else(|| {
                "Keyfile recovery mode requires a .onekey / .onxkey secret".to_string()
            })?;
            slots.password = Some(wrap_vault_key(&pw_kek, vault_key)?);
            let kf_kek = derive_keyfile_only_kek(secret);
            slots.keyfile_only = Some(wrap_vault_key(&kf_kek, vault_key)?);
        }
    }

    if enable_hello_dpapi {
        let sealed = dpapi_protect(&vault_key.0)?;
        slots.hello_dpapi = Some(B64.encode(sealed));
    }

    Ok(slots)
}

pub fn create_new_vault_file(
    path: &Path,
    vault_name: &str,
    password: &str,
    keyfile_mode: KeyfileMode,
    keyfile_secret: Option<&[u8]>,
    enable_hello_dpapi: bool,
    payload: &VaultPayload,
) -> Result<(VaultKey, KvltHeader), String> {
    let vault_key = VaultKey::generate();
    let kdf = KdfParams::default();
    let slots = build_header_slots(
        &vault_key,
        &kdf,
        password,
        &keyfile_mode,
        keyfile_secret,
        enable_hello_dpapi,
    )?;

    let now = Utc::now().to_rfc3339();
    let header = KvltHeader {
        version: KVLT_VERSION,
        vault_id: Uuid::new_v4().to_string(),
        vault_name: vault_name.to_string(),
        created_at: now.clone(),
        updated_at: now,
        kdf,
        keyfile_mode,
        slots,
    };

    write_vault_file(path, &vault_key, &header, payload)?;
    Ok((vault_key, header))
}

pub fn write_vault_file(
    path: &Path,
    vault_key: &VaultKey,
    header: &KvltHeader,
    payload: &VaultPayload,
) -> Result<(), String> {
    let header_bytes = serde_json::to_vec(header)
        .map_err(|e| format!("Failed to serialize vault header: {e}"))?;
    if header_bytes.len() > 1_048_576 {
        return Err("Vault header exceeds maximum size".to_string());
    }

    let mut payload_bytes = serde_json::to_vec(payload)
        .map_err(|e| format!("Failed to serialize vault payload: {e}"))?;

    let cipher = XChaCha20Poly1305::new((&vault_key.0).into());
    let mut nonce_bytes = [0u8; 24];
    OsRng.fill_bytes(&mut nonce_bytes);
    let nonce = XNonce::from_slice(&nonce_bytes);

    let ciphertext = cipher
        .encrypt(
            nonce,
            Payload {
                msg: payload_bytes.as_slice(),
                aad: header_bytes.as_slice(),
            },
        )
        .map_err(|_| "Failed to encrypt vault payload".to_string())?;
    payload_bytes.zeroize();

    let mut out = Vec::with_capacity(8 + 4 + header_bytes.len() + 24 + ciphertext.len());
    out.extend_from_slice(KVLT_MAGIC);
    out.extend_from_slice(&(header_bytes.len() as u32).to_le_bytes());
    out.extend_from_slice(&header_bytes);
    out.extend_from_slice(&nonce_bytes);
    out.extend_from_slice(&ciphertext);

    atomic_write_bytes(path, &out, true)
}

pub fn read_vault_header(path: &Path) -> Result<KvltHeader, String> {
    let raw = fs::read(path).map_err(|e| format!("Cannot read vault '{}': {e}", path.display()))?;
    let (header, _, _, _) = split_kvlt_bytes(&raw)?;
    Ok(header)
}

pub fn unlock_vault_with_credentials(
    path: &Path,
    password: Option<&str>,
    keyfile_path: Option<&Path>,
) -> Result<(VaultKey, KvltHeader, VaultPayload), String> {
    let raw = fs::read(path).map_err(|e| format!("Cannot read vault '{}': {e}", path.display()))?;
    let (header, header_bytes, nonce_bytes, ciphertext) = split_kvlt_bytes(&raw)?;

    let keyfile_secret = match keyfile_path {
        Some(p) => Some(read_keyfile_secret(p)?),
        None => None,
    };

    let vault_key = match header.keyfile_mode {
        KeyfileMode::Composite => {
            let pw = password.filter(|s| !s.is_empty()).ok_or_else(|| {
                "Master password is required".to_string()
            })?;
            let secret = keyfile_secret.as_deref().ok_or_else(|| {
                "This vault requires your .onekey keyfile in addition to the master password"
                    .to_string()
            })?;
            let slot = header
                .slots
                .composite
                .as_ref()
                .ok_or_else(|| "Vault header is missing composite key slot".to_string())?;
            let pw_kek = derive_password_kek(pw, &header.kdf)?;
            let comp_kek = derive_composite_kek(&pw_kek, secret);
            unwrap_vault_key(&comp_kek, slot)?
        }
        KeyfileMode::None => {
            let pw = password.filter(|s| !s.is_empty()).ok_or_else(|| {
                "Master password is required".to_string()
            })?;
            let slot = header
                .slots
                .password
                .as_ref()
                .ok_or_else(|| "Vault header is missing password slot".to_string())?;
            let pw_kek = derive_password_kek(pw, &header.kdf)?;
            unwrap_vault_key(&pw_kek, slot)?
        }
        KeyfileMode::Standalone => {
            if let Some(secret) = keyfile_secret.as_deref() {
                if let Some(slot) = header.slots.keyfile_only.as_ref() {
                    let kf_kek = derive_keyfile_only_kek(secret);
                    if let Ok(vk) = unwrap_vault_key(&kf_kek, slot) {
                        vk
                    } else if let Some(pw) = password.filter(|s| !s.is_empty()) {
                        let pw_slot = header
                            .slots
                            .password
                            .as_ref()
                            .ok_or_else(|| "Invalid keyfile or password".to_string())?;
                        let pw_kek = derive_password_kek(pw, &header.kdf)?;
                        unwrap_vault_key(&pw_kek, pw_slot)?
                    } else {
                        return Err("Provided keyfile did not match this vault".to_string());
                    }
                } else {
                    return Err("Keyfile slot not present in vault".to_string());
                }
            } else {
                let pw = password.filter(|s| !s.is_empty()).ok_or_else(|| {
                    "Enter your master password or select your .onekey keyfile".to_string()
                })?;
                let slot = header
                    .slots
                    .password
                    .as_ref()
                    .ok_or_else(|| "Vault header is missing password slot".to_string())?;
                let pw_kek = derive_password_kek(pw, &header.kdf)?;
                unwrap_vault_key(&pw_kek, slot)?
            }
        }
    };

    let payload = decrypt_payload(&vault_key, &header_bytes, &nonce_bytes, &ciphertext)?;
    Ok((vault_key, header, payload))
}

pub fn unlock_vault_with_dpapi_slot(
    path: &Path,
) -> Result<(VaultKey, KvltHeader, VaultPayload), String> {
    let raw = fs::read(path).map_err(|e| format!("Cannot read vault '{}': {e}", path.display()))?;
    let (header, header_bytes, nonce_bytes, ciphertext) = split_kvlt_bytes(&raw)?;
    let sealed_b64 = header
        .slots
        .hello_dpapi
        .as_ref()
        .ok_or_else(|| "Windows Hello quick-unlock is not enabled for this vault".to_string())?;
    let sealed = B64
        .decode(sealed_b64.trim())
        .map_err(|_| "Corrupted quick-unlock slot".to_string())?;
    let mut raw_key = dpapi_unprotect(&sealed)?;
    if raw_key.len() != 32 {
        raw_key.zeroize();
        return Err("Invalid sealed key length".to_string());
    }
    let mut arr = [0u8; 32];
    arr.copy_from_slice(&raw_key);
    raw_key.zeroize();
    let vault_key = VaultKey(arr);
    let payload = decrypt_payload(&vault_key, &header_bytes, &nonce_bytes, &ciphertext)?;
    Ok((vault_key, header, payload))
}

#[derive(Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
#[serde(rename_all = "camelCase")]
struct SealedRamPayload {
    vault_key_b64: String,
    #[zeroize(skip)]
    header: KvltHeader,
    #[zeroize(skip)]
    payload: VaultPayload,
}

#[derive(Zeroize, ZeroizeOnDrop)]
pub struct PinSealedSession {
    ephemeral_pub: [u8; 32],
    ram_session_nonce: [u8; 32],
    sealed_nonce: [u8; 24],
    sealed_ciphertext: Vec<u8>,
    pub pin_salt_b64: String,
    pub enc_priv_nonce_b64: String,
    pub enc_priv_b64: String,
    pub pub_key_b64: String,
    pub attempts_left: u8,
}

// Constant-time RFC 7748 Curve25519 (X25519) over GF(2^255 - 19)
mod x25519_rfc7748 {
    use zeroize::Zeroize;

    type Gf = [i64; 16];

    const GF_121665: Gf = [0xdb41, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

    fn car25519(o: &mut Gf) {
        for i in 0..16 {
            o[i] += 1 << 16;
            let c = o[i] >> 16;
            if i < 15 {
                o[i + 1] += c - 1;
            } else {
                o[0] += 38 * (c - 1);
            }
            o[i] -= c << 16;
        }
    }

    fn sel25519(p: &mut Gf, q: &mut Gf, b: i64) {
        let c = !(b - 1);
        for i in 0..16 {
            let t = c & (p[i] ^ q[i]);
            p[i] ^= t;
            q[i] ^= t;
        }
    }

    fn unpack25519(o: &mut Gf, n: &[u8; 32]) {
        for i in 0..16 {
            o[i] = (n[2 * i] as i64) + ((n[2 * i + 1] as i64) << 8);
        }
        o[15] &= 0x7fff;
    }

    fn pack25519(o: &mut [u8; 32], n: &Gf) {
        let mut t = *n;
        car25519(&mut t);
        car25519(&mut t);
        car25519(&mut t);
        let mut m = [0i64; 16];
        for _ in 0..2 {
            m[0] = t[0] - 0xffed;
            for i in 1..15 {
                m[i] = t[i] - 0xffff - ((m[i - 1] >> 16) & 1);
                m[i - 1] &= 0xffff;
            }
            m[15] = t[15] - 0x7fff - ((m[14] >> 16) & 1);
            let b = (m[15] >> 16) & 1;
            m[14] &= 0xffff;
            sel25519(&mut t, &mut m, 1 - b);
        }
        for i in 0..16 {
            o[2 * i] = (t[i] & 0xff) as u8;
            o[2 * i + 1] = (t[i] >> 8) as u8;
        }
    }

    fn add(o: &mut Gf, a: &Gf, b: &Gf) {
        for i in 0..16 {
            o[i] = a[i] + b[i];
        }
    }

    fn sub(o: &mut Gf, a: &Gf, b: &Gf) {
        for i in 0..16 {
            o[i] = a[i] - b[i];
        }
    }

    fn mul(o: &mut Gf, a: &Gf, b: &Gf) {
        let mut t = [0i64; 31];
        for i in 0..16 {
            for j in 0..16 {
                t[i + j] += a[i] * b[j];
            }
        }
        for i in 0..15 {
            t[i] += 38 * t[i + 16];
        }
        o.copy_from_slice(&t[0..16]);
        car25519(o);
        car25519(o);
    }

    fn sq(o: &mut Gf, a: &Gf) {
        mul(o, a, a);
    }

    fn inv25519(o: &mut Gf, i: &Gf) {
        let mut c = *i;
        let mut tmp = [0i64; 16];
        for a in (0..=253).rev() {
            sq(&mut tmp, &c);
            c = tmp;
            if a != 2 && a != 4 {
                mul(&mut tmp, &c, i);
                c = tmp;
            }
        }
        *o = c;
    }

    pub fn scalarmult(n: &[u8; 32], p: &[u8; 32]) -> [u8; 32] {
        let mut z = *n;
        z[31] = (n[31] & 127) | 64;
        z[0] &= 248;

        let mut x = [0i64; 16];
        unpack25519(&mut x, p);

        let mut a = [0i64; 16];
        let mut b = x;
        let mut c = [0i64; 16];
        let mut d = [0i64; 16];
        let mut e = [0i64; 16];
        let mut f = [0i64; 16];
        a[0] = 1;
        d[0] = 1;

        for i in (0..=254).rev() {
            let r = ((z[i >> 3] >> (i & 7)) & 1) as i64;
            sel25519(&mut a, &mut b, r);
            sel25519(&mut c, &mut d, r);
            add(&mut e, &a, &c);
            let a_copy = a;
            sub(&mut a, &a_copy, &c);
            add(&mut c, &b, &d);
            let b_copy = b;
            sub(&mut b, &b_copy, &d);
            sq(&mut d, &e);
            sq(&mut f, &a);
            let a_copy2 = a;
            mul(&mut a, &c, &a_copy2);
            mul(&mut c, &b, &e);
            add(&mut e, &a, &c);
            let a_copy3 = a;
            sub(&mut a, &a_copy3, &c);
            sq(&mut b, &a);
            sub(&mut c, &d, &f);
            mul(&mut a, &c, &GF_121665);
            let a_copy4 = a;
            add(&mut a, &a_copy4, &d);
            let c_copy = c;
            mul(&mut c, &c_copy, &a);
            mul(&mut a, &d, &f);
            mul(&mut d, &b, &x);
            sq(&mut b, &e);
            sel25519(&mut a, &mut b, r);
            sel25519(&mut c, &mut d, r);
        }

        let mut inv_c = [0i64; 16];
        inv25519(&mut inv_c, &c);
        mul(&mut f, &a, &inv_c);
        let mut out = [0u8; 32];
        pack25519(&mut out, &f);
        z.zeroize();
        out
    }

    pub fn public_from_secret(sk: &[u8; 32]) -> [u8; 32] {
        let mut base = [0u8; 32];
        base[0] = 9;
        scalarmult(sk, &base)
    }
}

pub fn create_pin_seal_config(pin: &str) -> Result<PinSealConfig, String> {
    let clean = pin.trim();
    if clean.len() < 4 || clean.len() > 12 {
        return Err("PIN must be between 4 and 12 characters".to_string());
    }

    let mut priv_key = [0u8; 32];
    OsRng.fill_bytes(&mut priv_key);
    let pub_key = x25519_rfc7748::public_from_secret(&priv_key);

    let mut salt = [0u8; 32];
    OsRng.fill_bytes(&mut salt);
    let kdf = KdfParams {
        algorithm: "argon2id".to_string(),
        m_cost_kib: 65_536,
        t_cost: 3,
        p_cost: 1,
        salt_b64: B64.encode(salt),
    };
    let pin_kek = derive_password_kek(clean, &kdf)?;

    let mut nonce_bytes = [0u8; 24];
    OsRng.fill_bytes(&mut nonce_bytes);
    let cipher = XChaCha20Poly1305::new((&pin_kek.0).into());
    let ct = cipher
        .encrypt(
            XNonce::from_slice(&nonce_bytes),
            Payload {
                msg: &priv_key,
                aad: b"KVLT-PIN-PRIV-V1",
            },
        )
        .map_err(|_| "Failed to encrypt PIN private key".to_string())?;
    priv_key.zeroize();

    Ok(PinSealConfig {
        pub_key_b64: B64.encode(pub_key),
        enc_priv_b64: B64.encode(ct),
        enc_priv_nonce_b64: B64.encode(nonce_bytes),
        pin_salt_b64: kdf.salt_b64,
    })
}

fn derive_ram_pin_key(shared: &[u8; 32], ram_nonce: &[u8; 32]) -> [u8; 32] {
    let mut hasher = blake3::Hasher::new();
    hasher.update(b"KVLT-RAM-PIN-SEAL-V1");
    hasher.update(shared);
    hasher.update(ram_nonce);
    *hasher.finalize().as_bytes()
}

pub fn seal_session_for_pin(
    pin_seal: &PinSealConfig,
    vault_key: &VaultKey,
    header: &KvltHeader,
    payload: &VaultPayload,
) -> Result<PinSealedSession, String> {
    let pub_vec = B64
        .decode(pin_seal.pub_key_b64.trim())
        .map_err(|_| "Invalid PIN public key".to_string())?;
    if pub_vec.len() != 32 {
        return Err("Invalid PIN public key length".to_string());
    }
    let mut pin_pub = [0u8; 32];
    pin_pub.copy_from_slice(&pub_vec);

    let mut ephem_sk = [0u8; 32];
    OsRng.fill_bytes(&mut ephem_sk);
    let ephem_pub = x25519_rfc7748::public_from_secret(&ephem_sk);
    let mut shared = x25519_rfc7748::scalarmult(&ephem_sk, &pin_pub);
    ephem_sk.zeroize();

    let mut ram_session_nonce = [0u8; 32];
    OsRng.fill_bytes(&mut ram_session_nonce);
    let mut seal_key = derive_ram_pin_key(&shared, &ram_session_nonce);
    shared.zeroize();

    let mut sealed_nonce = [0u8; 24];
    OsRng.fill_bytes(&mut sealed_nonce);

    let record = SealedRamPayload {
        vault_key_b64: B64.encode(vault_key.0),
        header: header.clone(),
        payload: payload.clone(),
    };
    let mut pt = serde_json::to_vec(&record)
        .map_err(|e| format!("Failed to serialize RAM session: {e}"))?;
    let cipher = XChaCha20Poly1305::new((&seal_key).into());
    seal_key.zeroize();
    let ct = cipher
        .encrypt(
            XNonce::from_slice(&sealed_nonce),
            Payload {
                msg: pt.as_slice(),
                aad: &ram_session_nonce,
            },
        )
        .map_err(|_| "Failed to encrypt RAM session".to_string())?;
    pt.zeroize();

    Ok(PinSealedSession {
        ephemeral_pub: ephem_pub,
        ram_session_nonce,
        sealed_nonce,
        sealed_ciphertext: ct,
        pin_salt_b64: pin_seal.pin_salt_b64.clone(),
        enc_priv_nonce_b64: pin_seal.enc_priv_nonce_b64.clone(),
        enc_priv_b64: pin_seal.enc_priv_b64.clone(),
        pub_key_b64: pin_seal.pub_key_b64.clone(),
        attempts_left: 5,
    })
}

pub fn unseal_pin_session(
    sealed: &PinSealedSession,
    pin: &str,
) -> Result<(VaultKey, KvltHeader, VaultPayload), String> {
    let clean = pin.trim();
    if clean.is_empty() {
        return Err("Enter your Quick PIN".to_string());
    }
    let pin_kdf = KdfParams {
        algorithm: "argon2id".to_string(),
        m_cost_kib: 65_536,
        t_cost: 3,
        p_cost: 1,
        salt_b64: sealed.pin_salt_b64.clone(),
    };
    let pin_kek = derive_password_kek(clean, &pin_kdf)?;
    let nonce_vec = B64
        .decode(sealed.enc_priv_nonce_b64.trim())
        .map_err(|_| "Corrupted PIN nonce".to_string())?;
    if nonce_vec.len() != 24 {
        return Err("Invalid PIN nonce length".to_string());
    }
    let enc_priv = B64
        .decode(sealed.enc_priv_b64.trim())
        .map_err(|_| "Corrupted PIN key".to_string())?;
    let cipher_priv = XChaCha20Poly1305::new((&pin_kek.0).into());
    let mut priv_pt = cipher_priv
        .decrypt(
            XNonce::from_slice(&nonce_vec),
            Payload {
                msg: enc_priv.as_slice(),
                aad: b"KVLT-PIN-PRIV-V1",
            },
        )
        .map_err(|_| "Incorrect Quick PIN".to_string())?;
    if priv_pt.len() != 32 {
        priv_pt.zeroize();
        return Err("Invalid PIN key length".to_string());
    }
    let mut pin_priv = [0u8; 32];
    pin_priv.copy_from_slice(&priv_pt);
    priv_pt.zeroize();

    let mut shared = x25519_rfc7748::scalarmult(&pin_priv, &sealed.ephemeral_pub);
    pin_priv.zeroize();
    let mut seal_key = derive_ram_pin_key(&shared, &sealed.ram_session_nonce);
    shared.zeroize();

    let cipher_ram = XChaCha20Poly1305::new((&seal_key).into());
    seal_key.zeroize();
    let mut pt = cipher_ram
        .decrypt(
            XNonce::from_slice(&sealed.sealed_nonce),
            Payload {
                msg: sealed.sealed_ciphertext.as_slice(),
                aad: &sealed.ram_session_nonce,
            },
        )
        .map_err(|_| "Failed to unseal RAM session".to_string())?;
    let record: SealedRamPayload = serde_json::from_slice(&pt)
        .map_err(|_| "Corrupted sealed RAM session".to_string())?;
    pt.zeroize();

    let vk_bytes = B64
        .decode(record.vault_key_b64.trim())
        .map_err(|_| "Invalid vault key in RAM session".to_string())?;
    if vk_bytes.len() != 32 {
        return Err("Invalid vault key length in RAM session".to_string());
    }
    let mut vk_arr = [0u8; 32];
    vk_arr.copy_from_slice(&vk_bytes);
    Ok((
        VaultKey(vk_arr),
        record.header.clone(),
        record.payload.clone(),
    ))
}

fn decrypt_payload(
    vault_key: &VaultKey,
    header_bytes: &[u8],
    nonce_bytes: &[u8; 24],
    ciphertext: &[u8],
) -> Result<VaultPayload, String> {
    let cipher = XChaCha20Poly1305::new((&vault_key.0).into());
    let nonce = XNonce::from_slice(nonce_bytes);
    let mut plaintext = cipher
        .decrypt(
            nonce,
            Payload {
                msg: ciphertext,
                aad: header_bytes,
            },
        )
        .map_err(|_| "Vault authentication failed — wrong key or corrupted file".to_string())?;

    let payload: VaultPayload = serde_json::from_slice(&plaintext)
        .map_err(|e| format!("Decrypted vault JSON is invalid: {e}"))?;
    plaintext.zeroize();
    Ok(payload)
}

fn split_kvlt_bytes(raw: &[u8]) -> Result<(KvltHeader, Vec<u8>, [u8; 24], Vec<u8>), String> {
    if raw.len() < 8 + 4 + 24 + 16 {
        return Err("File is too small to be a valid OnePass (.onepass / .onx / .kvlt) vault".to_string());
    }
    if &raw[0..8] != KVLT_MAGIC {
        return Err("Invalid file format: not a valid OnePass (.onepass / .onx / .kvlt) vault".to_string());
    }
    let len_bytes: [u8; 4] = raw[8..12].try_into().unwrap();
    let header_len = u32::from_le_bytes(len_bytes) as usize;
    let header_end = 12 + header_len;
    if header_end + 24 + 16 > raw.len() {
        return Err("Vault header length is corrupted".to_string());
    }
    let header_bytes = raw[12..header_end].to_vec();
    let header: KvltHeader = serde_json::from_slice(&header_bytes)
        .map_err(|e| format!("Invalid vault header metadata: {e}"))?;
    if header.version != KVLT_VERSION {
        return Err(format!("Unsupported vault version {}", header.version));
    }
    let mut nonce_bytes = [0u8; 24];
    nonce_bytes.copy_from_slice(&raw[header_end..header_end + 24]);
    let ciphertext = raw[header_end + 24..].to_vec();
    Ok((header, header_bytes, nonce_bytes, ciphertext))
}

pub fn atomic_write_bytes(path: &Path, bytes: &[u8], rotate_bak: bool) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to create directory: {e}"))?;
    }
    let file_name = path
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| "Invalid destination file path".to_string())?;
    let tmp_path = path.with_file_name(format!("{file_name}.tmp"));
    let bak_path = path.with_file_name(format!("{file_name}.bak"));

    {
        let mut f = OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .open(&tmp_path)
            .map_err(|e| format!("Failed to open temp file: {e}"))?;
        f.write_all(bytes)
            .map_err(|e| format!("Failed to write file bytes: {e}"))?;
        f.sync_all()
            .map_err(|e| format!("Failed to flush file to disk: {e}"))?;
    }

    if rotate_bak && path.exists() {
        let _ = fs::copy(path, &bak_path);
    }

    if path.exists() {
        // Windows fs::rename replaces atomically when destination exists only in some cases;
        // remove after .bak safety copy or rename over.
        let _ = fs::remove_file(path);
    }
    fs::rename(&tmp_path, path).map_err(|e| format!("Failed to finalize vault file: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_path(name: &str) -> std::path::PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!("kvlt_test_{nanos}_{name}"))
    }

    fn fast_test_payload() -> VaultPayload {
        VaultPayload {
            entries: vec![VaultEntry {
                id: "e-1".to_string(),
                entry_type: "password".to_string(),
                name: "GitHub".to_string(),
                url: "https://github.com".to_string(),
                email: "dev@example.com".to_string(),
                password: "SuperSecret!123".to_string(),
                ..VaultEntry::default()
            }],
            prefs: VaultUiPrefs::default(),
        }
    }

    #[test]
    fn password_vault_roundtrip_and_tamper_detection() {
        let path = temp_path("pw.kvlt");
        let payload = fast_test_payload();
        let (_key, _hdr) = create_new_vault_file(
            &path,
            "Personal",
            "CorrectHorseBatteryStaple!",
            KeyfileMode::None,
            None,
            false,
            &payload,
        )
        .expect("create vault");

        // Wrong password fails
        assert!(unlock_vault_with_credentials(&path, Some("wrong-pw"), None).is_err());

        // Correct password succeeds
        let (_k, _h, unlocked) =
            unlock_vault_with_credentials(&path, Some("CorrectHorseBatteryStaple!"), None)
                .expect("unlock vault");
        assert_eq!(unlocked.entries.len(), 1);
        assert_eq!(unlocked.entries[0].password, "SuperSecret!123");

        // Tampering ciphertext fails AEAD authentication
        let mut bytes = fs::read(&path).unwrap();
        let last = bytes.len() - 1;
        bytes[last] ^= 0xFF;
        fs::write(&path, bytes).unwrap();
        assert!(unlock_vault_with_credentials(&path, Some("CorrectHorseBatteryStaple!"), None).is_err());

        let _ = fs::remove_file(&path);
        let _ = fs::remove_file(path.with_file_name("pw.kvlt.bak"));
    }

    #[test]
    fn composite_keyfile_requires_both_password_and_onekey() {
        let vault_path = temp_path("comp.kvlt");
        let keyfile_path = temp_path("unlock.onekey");
        let (doc, secret) = generate_keyfile_document().unwrap();
        write_keyfile_to_path(&keyfile_path, &doc).unwrap();

        let payload = fast_test_payload();
        create_new_vault_file(
            &vault_path,
            "2FA Vault",
            "MyMasterPw99!",
            KeyfileMode::Composite,
            Some(&secret),
            false,
            &payload,
        )
        .expect("create composite vault");

        // Password alone fails
        assert!(unlock_vault_with_credentials(&vault_path, Some("MyMasterPw99!"), None).is_err());
        // Keyfile alone fails
        assert!(unlock_vault_with_credentials(&vault_path, None, Some(&keyfile_path)).is_err());
        // Both succeed
        let (_k, _h, unlocked) = unlock_vault_with_credentials(
            &vault_path,
            Some("MyMasterPw99!"),
            Some(&keyfile_path),
        )
        .expect("unlock composite");
        assert_eq!(unlocked.entries[0].name, "GitHub");

        let _ = fs::remove_file(&vault_path);
        let _ = fs::remove_file(&keyfile_path);
    }

    #[test]
    fn standalone_keyfile_unlocks_without_password() {
        let vault_path = temp_path("standalone.kvlt");
        let keyfile_path = temp_path("recovery.onekey");
        let (doc, secret) = generate_keyfile_document().unwrap();
        write_keyfile_to_path(&keyfile_path, &doc).unwrap();

        create_new_vault_file(
            &vault_path,
            "Recovery Vault",
            "MyMasterPw99!",
            KeyfileMode::Standalone,
            Some(&secret),
            false,
            &fast_test_payload(),
        )
        .expect("create standalone vault");

        // Can unlock with password only
        assert!(unlock_vault_with_credentials(&vault_path, Some("MyMasterPw99!"), None).is_ok());
        // Can ALSO unlock with .onekey only
        assert!(unlock_vault_with_credentials(&vault_path, None, Some(&keyfile_path)).is_ok());

        let _ = fs::remove_file(&vault_path);
        let _ = fs::remove_file(&keyfile_path);
    }

    #[test]
    fn learned_prefs_and_folders_roundtrip() {
        let vault_path = temp_path("learned.kvlt");
        let mut payload = fast_test_payload();
        payload.prefs.custom_folders = vec!["Banking".to_string(), "Travel".to_string()];
        payload
            .prefs
            .learned_sites
            .insert("google".to_string(), "https://www.google.in".to_string());
        payload.prefs.learned_emails = vec!["user@gmail.com".to_string()];

        create_new_vault_file(
            &vault_path,
            "Learned Vault",
            "MyMasterPw99!",
            KeyfileMode::None,
            None,
            false,
            &payload,
        )
        .expect("create vault with learned prefs");

        let (_k, _h, unlocked) =
            unlock_vault_with_credentials(&vault_path, Some("MyMasterPw99!"), None)
                .expect("unlock vault");
        assert_eq!(unlocked.prefs.custom_folders, vec!["Banking", "Travel"]);
        assert_eq!(
            unlocked.prefs.learned_sites.get("google").map(String::as_str),
            Some("https://www.google.in")
        );
        assert_eq!(unlocked.prefs.learned_emails, vec!["user@gmail.com"]);

        let _ = fs::remove_file(&vault_path);
        let _ = fs::remove_file(vault_path.with_file_name("learned.kvlt.bak"));
    }

    fn hex_to_32(hex: &str) -> [u8; 32] {
        let mut out = [0u8; 32];
        for i in 0..32 {
            out[i] = u8::from_str_radix(&hex[2 * i..2 * i + 2], 16).unwrap();
        }
        out
    }

    #[test]
    fn x25519_matches_rfc7748_vectors() {
        let alice_sk = hex_to_32("77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a");
        let alice_expected_pk = hex_to_32("8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a");
        let bob_sk = hex_to_32("5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb");
        let bob_expected_pk = hex_to_32("de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f");
        let expected_shared = hex_to_32("4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742");

        let alice_pk = x25519_rfc7748::public_from_secret(&alice_sk);
        let bob_pk = x25519_rfc7748::public_from_secret(&bob_sk);
        assert_eq!(alice_pk, alice_expected_pk);
        assert_eq!(bob_pk, bob_expected_pk);
        assert_eq!(x25519_rfc7748::scalarmult(&alice_sk, &bob_pk), expected_shared);
        assert_eq!(x25519_rfc7748::scalarmult(&bob_sk, &alice_pk), expected_shared);
    }

    #[test]
    fn ram_pin_seal_roundtrip_and_wrong_pin_rejection() {
        let vk = VaultKey::generate();
        let hdr = KvltHeader {
            version: KVLT_VERSION,
            vault_id: "test-pin-seal".to_string(),
            vault_name: "PIN Seal Vault".to_string(),
            created_at: Utc::now().to_rfc3339(),
            updated_at: Utc::now().to_rfc3339(),
            kdf: KdfParams::default(),
            keyfile_mode: KeyfileMode::None,
            slots: KeySlots::default(),
        };
        let payload = fast_test_payload();
        let seal_cfg = create_pin_seal_config("482915").unwrap();
        let sealed = seal_session_for_pin(&seal_cfg, &vk, &hdr, &payload).unwrap();

        assert!(unseal_pin_session(&sealed, "000000").is_err());
        let (vk2, hdr2, payload2) = unseal_pin_session(&sealed, "482915").unwrap();
        assert_eq!(vk2.0, vk.0);
        assert_eq!(hdr2.vault_id, hdr.vault_id);
        assert_eq!(payload2.prefs.vault_path, payload.prefs.vault_path);
    }
}
