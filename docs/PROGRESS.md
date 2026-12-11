# OnePass — Architecture, Design & Progress Log

> Living engineering roadmap, UI design notes, and progress log for **OnePass** (`Tauri 2 + Rust + React 19 + TypeScript`).
> Overview & setup: **[`README.md`](../README.md)** · GitHub Pages: **[`index.html`](./index.html)** · Visual captures: **[`docs/assets/`](./assets/)**
> Scope: Desktop-first encrypted local vault (browser extension & passkey integration planned for a future milestone).

---

## Visual Design & Layout Showcase

OnePass uses a consistent Windows 11 Fluent card hierarchy across the unlocked workspace and pre-unlock authentication screens:

| Security Overview (Home) | Password Generator |
| :---: | :---: |
| ![Security Overview](./assets/home-overview-light.png) | ![Password Generator](./assets/generator-light.png) |

| Passwords Workspace (Light) | Passwords Workspace (Dark) |
| :---: | :---: |
| ![Passwords Workspace — Light](./assets/passwords-light.png) | ![Passwords Workspace — Dark](./assets/passwords-dark.png) |

### Settings (Dark Mode)
![Settings — Dark](./assets/settings-dark.png)

### Overall UI / UX Design Principles
1. **Layered Fluent Hierarchy**: Soft `--surface` stage (`#f9f9f9` light / `#18181b` dark) with elevated `.fluent-card` panels (`--surface-lowest` / `--surface-low`, `1px solid var(--outline-variant)`, `--shadow-sm`) across Home, Lock Screen, and Vault Setup.
2. **Focus Without Clutter**:
   - Titlebar shows only a subtle padlock status indicator (`Unlocked` / `Locked` / `Setup`); the quick theme toggle appears only while locked or in setup so the unlocked bar stays clean.
   - Unlocking lands cleanly on Home (`Security Overview`). Empty vaults present an inline onboarding card (`Create Password`, `Generate Password`, `Import Passwords`) rather than empty metrics.
   - Passwords workspace keeps Login + TOTP (2FA) unified with custom user-created folders, a compact `+ New` menu, icon-only credential `Show`/`Copy` buttons, and `Tab` ghost-text autocomplete.
   - Generator view focuses purely on cryptographically random password generation, persists its rule configuration with the vault, preserves generation history without tab-switch regeneration bugs, and shares the same rules with the Passwords entry editor.
3. **Unified Branding & Universal Navigation**:
   - Top-left Fluent badge icon and Windows `.ico` / `.png` application icons share one unified OnePass lock mark.
   - Global navigation supports mouse Back/Forward buttons, `Alt + Left / Right`, `Ctrl + 1 / 2 / 3`, `Ctrl + K / F`, `Ctrl + N`, `Ctrl + L`, `Ctrl + B`, `Ctrl + ,`, and `Esc`.
4. **Live Theme & Shape Customization**: Users can toggle Light / Dark / System themes and Rounded (Windows 11) / Sharp (Windows 10) corners during onboarding or anytime in Settings / Sidebar.

---

## Current Status Overview

| Phase | Area | Status | Notes |
| :--- | :--- | :--- | :--- |
| **Phase 1** | Desktop UI / UX Shell | **Completed** | Custom frameless titlebar, collapsible sidebar (`196px` / `64px`), dark/light/system themes, rounded/sharp corners, Home Security Overview, master-detail vault, live TOTP + upcoming codes, Settings UI |
| **Phase 2** | Encrypted Vault Engine (Rust) | **Completed** | Argon2id + XChaCha20-Poly1305 `.onepass` vault, `.onekey` keyfile, `zeroize` memory wiping, atomic disk saves (`crypto.rs`, `manager.rs`) |
| **Phase 3** | Register Wizard & Lock Screen | **Completed** | 5-step `OnboardingView` (Welcome, Appearance, Location, Security, Import) & `LockScreen` (Master Password, `.onekey` auto-suggestion, Windows Hello, Pen-Drive vault switch) |
| **Phase 4** | Vault Storage, Pen-Drive Backup & Multi-Manager Importer | **Completed** | Move vault path, Pen-Drive `.onepass` backup/switch, universal importer (`.kdbx`, `.1pux`, `.json`, `.csv`, `.xml`, `.onepass`) in Setup & Settings (`importer.rs`) |
| **Phase 5** | Windows System Tray & Auto-Lock | **Completed** | "Show hidden icons" tray icon + menu, close-to-tray, idle timeout auto-lock zeroization (`lib.rs`) |
| **Phase 6** | UI Polish, Synced Generator & Universal Navigation | **Completed** | Unified `.fluent-card` Lock & Setup screens, empty-vault Home onboarding card, synced CSPRNG Generator (`passwordGenerator.ts`), icon-only credential controls, frosted Fluent toasts, unified app icon, and universal mouse/keyboard navigation |
| **Phase 7** | GitHub Pages, Portable & NSIS Release (`v0.1.0-beta.1`) | **Completed** | Static showcase site in `docs/`, Windows portable executable + NSIS setup installer builds |
| **Future** | Browser Extension & WebAuthn Passkeys | **Planned** | Native messaging host, browser autofill sync with local `.onepass`, and FIDO2/Passkey extension bridge |

---

## Detailed Architecture & Implementation Notes

### 1. Rust Cryptographic Engine (`src-tauri/src/vault/`)

#### Cryptographic Primitives
- **KDF**: **Argon2id** (`argon2` crate)
  - Baseline: `64 MiB` memory (`m_cost = 65536`), `3` iterations (`t_cost = 3`), `1` lane (`p_cost = 1`), 32-byte random salt (`OsRng`).
  - Parameters are stored in the `.onepass` file header so future devices stay compatible and parameters can be upgraded on password change.
- **AEAD Cipher**: **XChaCha20-Poly1305** (`chacha20poly1305` crate)
  - 256-bit `VaultKey` (random Data Encryption Key generated once via `OsRng`).
  - 24-byte random nonce per save + full file header authenticated as AAD (Associated Authenticated Data), guaranteeing confidentiality and tamper detection.
- **Memory Safety**: **Zeroization** (`zeroize` crate)
  - `VaultKey`, derived KEKs, and temporary plaintext buffers implement `ZeroizeOnDrop`. Locking or closing immediately wipes key material from RAM.
- **Key-Slot Architecture (Envelope Encryption)**:
  - **Slot 1 — Master Password**: `Argon2id(password, salt)` unwraps `VaultKey`.
  - **Slot 2 — `.onekey` Unlock Keyfile** (2 selectable modes):
    - *2FA Composite Mode*: `CompositeKEK = BLAKE3(Argon2id(password, salt) || onekey_64bytes)` — requires **both** password and `.onekey` file.
    - *Standalone Keyfile Slot*: Allows unlocking using the `.onekey` file directly if enabled by the user.
  - **Slot 3 — Windows Hello / Quick Unlock (Optional)**:
    - Seals a copy of `VaultKey` for Windows Hello quick unlock (`win_hello.rs`).

#### Custom File Formats
- **`.onepass`** (Encrypted Vault):
  - `[Magic "KVLT\x01"] + [Header JSON: version, vault_id, kdf_params, key_slots, created_at, updated_at] + [24B Nonce] + [XChaCha20-Poly1305 Ciphertext]`
- **`.onekey`** (Keyfile):
  - JSON/binary envelope containing `version`, `keyId`, `64-byte CSPRNG secret`, and `BLAKE3` integrity checksum.

#### Atomic Disk Writes (Anti-Corruption)
1. Write encrypted bytes to `<vault>.onepass.tmp`.
2. Call `sync_all()` to flush OS disk buffers.
3. Rotate existing `<vault>.onepass` -> `<vault>.onepass.bak` (when present).
4. Atomically rename `<vault>.onepass.tmp` -> `<vault>.onepass`.

---

### 2. First-Time Register / Onboarding Wizard (`src/components/OnboardingView.tsx`)

Shown automatically on first launch (when no configured `.onepass` vault is found) or when selecting **Create new vault** from the Lock Screen (with a **Back to login** button in the wizard header):

1. **Step 1 — Welcome**: **Create a New Encrypted Vault** or **Open Existing `.onepass` Vault**, plus quick-open chips for vaults detected on the PC.
2. **Step 2 — Appearance**: Live-applied **Theme** (`Light`, `Dark`, `System`), **Corner Shape** (`Windows 11 Rounded` vs `Windows 10 Sharp`), and compact sidebar preference.
3. **Step 3 — Location**: Vault Name + Storage Folder (`AppData\Local` default, any custom drive, or a Pen Drive) with live `.onepass` file path pill preview.
4. **Step 4 — Security**: Master Password + Confirm Password with live strength meter, `.onekey` protection mode (*Password Only*, *Password + `.onekey`*, *Password or `.onekey`*), `.onekey` save path picker, and optional Windows Hello toggle.
5. **Step 5 — Import**: Optional multi-manager password import (`ImportPanel.tsx`) before creating and unlocking the vault.

---

### 3. Lock Screen (`src/components/LockScreen.tsx`)

- Framed inside `.fluent-card` on the `.kv-auth-stage` canvas to match the Home Screen aesthetic.
- Displays vault padlock tile, vault name, active `.onepass` filename + `Argon2id · XChaCha20` badge, and quick switcher chips when multiple vaults are detected.
- **Master Password** field with visibility toggle and Caps Lock indicator.
- **`.onekey` Keyfile Slot** with clean saved-file pill (`OnePass.onekey · Saved`), quick-clear button, browse trigger, and auto-detected keyfile suggestions.
- Optional **Unlock with Windows Hello** button + footer links (**Open `.onepass` (Pen Drive)** & **Create new vault**).

---

### 4. Vault Workspace, Smart Suggestions & Password Generator

- **Custom Folders & Combined Entries (`PasswordsView.tsx`)**: Users start with empty folders and create custom categories dynamically; login entries combine Username, Password, and Authenticator Key (TOTP 2FA) in one streamlined form.
- **Smart Autofill Suggestions (`vaultSuggestions.ts`)**: As users type a website/item name (e.g., `goo`), OnePass suggests matching names and auto-fills `https://www.<site>.com` (preserving user edits) plus `Tab` ghost-text suggestions for previously used usernames/emails.
- **Synced Password Generator (`GenerateView.tsx`, `passwordGenerator.ts`)**: Password-only CSPRNG mode (`20-128` characters), character sets, minimum digits/symbols, ambiguous-character exclusion, persistent rule storage inside encrypted `VaultUiPrefs`, and clean recent generation history shared with the Add/Edit Password drawer.

---

### 5. Vault Location Management & Pen-Drive Backup (`Settings -> Vault`)

- **Change / Move Vault Location**: Browse a new destination on `C:\`, `D:\`, or external drive; safely copies & verifies decryption before updating the active path pointer.
- **Backup to Pen Drive / Folder**: One-click **Backup Vault (`.onepass`)** exporting a timestamped encrypted copy plus separate `.onekey` export so 2FA separation is preserved.
- **Open Vault File & Restore**: Switch active vault directly to a `.onepass` on removable storage or restore from `.onepass.bak`.

---

### 6. Universal Password Manager Importer (`src-tauri/src/vault/importer.rs`)

| Source / Manager | Supported Formats | Mapped Data |
| :--- | :--- | :--- |
| **Bitwarden / Vaultwarden** | `.json` (unencrypted & encrypted export), `.csv` | Logins, TOTP (`totp`), URIs, Folders, Cards, Identities, Secure Notes, Custom Fields, Favorites |
| **1Password** | `.1pux` (ZIP + `export.data`), `.csv` | Logins, TOTP, Cards, Notes, Identities, Tags/Folders |
| **KeePass / KeePassXC / KeePassDX** | `.kdbx` (password/keyfile), `.xml`, `.csv` | Groups/Folders, Logins, TOTP, Notes, Custom attributes |
| **Chromium Browsers (Chrome, Edge, Brave, Opera, Vivaldi)** | `.csv` | Name, URL, Username, Password, Note |
| **Firefox / Thunderbird** | `logins.csv` | URL, Username, Password, Timestamps |
| **Apple Passwords / Safari** | `.csv` | Title, URL, Username, Password, Notes, OTPAuth TOTP |
| **LastPass / Dashlane / NordPass / Proton Pass / Enpass / RoboForm** | `.csv`, `.json`, `.zip` | Auto-detected headers mapped to Login, Card, Note, Identity, TOTP |
| **OnePass Native** | `.onepass` (unlocked with source credentials) | Lossless restore or merge into current vault |
| **Custom CSV / JSON Mapper** | Any `.csv` or `.json` | Interactive column mapping for custom headers |

---

### 7. Windows System Tray & Auto-Lock (`src-tauri/src/lib.rs`)

- Tray icon stays accessible under Windows **"Show hidden icons"** when closed (`CloseRequested` hides window when `runInTray` is enabled).
- Tray menu: **Open OnePass**, **Lock Vault Now**, **Vault Status**, **Quit OnePass**.
- Auto-lock triggers (configurable in `Settings -> Security`): idle timeout, lock on minimize/close-to-tray, and memory zeroization on lock.
