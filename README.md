# OnePass Vault

Local-first, encrypted Windows desktop password manager built with **Tauri 2 (Rust)**, **React 19**, and **TypeScript**, featuring a Windows 11 Fluent UI design system.

- **Project Website (GitHub Pages)**: [nishantkumrmishra.github.io/OnePass](https://nishantkumrmishra.github.io/OnePass/)
- **Privacy Policy**: [nishantkumrmishra.github.io/OnePass/privacy.html](https://nishantkumrmishra.github.io/OnePass/privacy.html)
- **Architecture & Progress Log**: [`docs/PROGRESS.md`](./docs/PROGRESS.md)
- **Visual Captures**: [`docs/assets/`](./docs/assets/)

---

## Visual Preview & Design System

OnePass follows a layered Windows 11 Fluent visual hierarchy: a soft neutral `--surface` canvas (`#f9f9f9` light / `#18181b` dark) paired with elevated `.fluent-card` panels, rounded storage tiles, status pills, and adaptive navigation.

### Security Overview (Home)
![OnePass Security Overview](./docs/assets/home-overview-light.png)

### Passwords Workspace — Light & Dark Modes
![OnePass Passwords Workspace in Light Mode](./docs/assets/passwords-light.png)

![OnePass Passwords Workspace in Dark Mode](./docs/assets/passwords-dark.png)

### Password Generator & Settings
![OnePass Password Generator](./docs/assets/generator-light.png)

![OnePass Settings in Dark Mode](./docs/assets/settings-dark.png)

### Design Highlights
- **Custom Frameless Titlebar ([`TitleBar.tsx`](./src/components/TitleBar.tsx))**: Drag region, Back/Forward history controls (supporting mouse Back/Forward side buttons and `Alt + Left/Right`), global search bar (`Ctrl + K` / `Ctrl + F`), live lock status chip (`Unlocked` / `Locked` / `Setup`), pre-login Light/Dark toggle, and native window controls.
- **Adaptive Collapsible Sidebar ([`App.tsx`](./src/App.tsx))**: Switches smoothly between a `196px` labeled navigation pane and a `64px` icon-only rail (`Home`, `Passwords`, `Generate`, plus `Collapse`, `Dark Mode`, `Settings`).
- **Home Landing & Empty-Vault Onboarding ([`HomeView.tsx`](./src/components/HomeView.tsx))**: Lands on Security Overview after unlock, displays a dedicated first-entry prompt when the vault is empty (`Create Password`, `Generate Password`, `Import Passwords`), and switches to offline strength, reuse, 2FA, and breach-audit cards once entries exist.
- **Focused Vault Workspace ([`PasswordsView.tsx`](./src/components/PasswordsView.tsx))**: Custom user-created folders, compact `+ New` menu (Logins, Cards, Identities, Notes, SSH keys, and Folders), icon-only credential Show/Copy buttons, combined Login + live TOTP (2FA) entries, and smart ghost-text `Tab` suggestions ([`vaultSuggestions.ts`](./src/utils/vaultSuggestions.ts)).
- **Synced Password Generator ([`GenerateView.tsx`](./src/components/GenerateView.tsx))**: CSPRNG password generation (`20-128` chars, character sets, minimum numbers/symbols, ambiguous-character filtering) whose configuration persists with the vault and powers inline `Generate` actions when creating or editing entries.
- **Theme, Corner Geometry & Notifications**: Light, Dark, and System themes, Windows 11 Rounded vs Windows 10 Sharp corner geometry, and Fluent bottom-right toast notifications.
- **Keyboard & Mouse Navigation**: Universal mouse Back/Forward buttons, `Alt + Left / Right`, `Ctrl + 1 / 2 / 3`, `Ctrl + K / F`, `Ctrl + N`, `Ctrl + L`, `Ctrl + B`, `Ctrl + ,`, and `Esc` (viewable under `Settings -> Shortcuts`).

---

## Security & Storage Architecture

- **Key Derivation**: **Argon2id** (`64 MiB` memory, `3` iterations, `1` lane, 32-byte random salt) via [`crypto.rs`](./src-tauri/src/vault/crypto.rs).
- **Authenticated Encryption**: **XChaCha20-Poly1305** with a random 256-bit `VaultKey`, 24-byte nonces, and header AAD authentication.
- **Memory Hygiene & Atomic Writes**: Sensitive buffers are wiped via `zeroize`; disk saves write to `.onepass.tmp`, flush via `sync_all()`, rotate `.onepass.bak`, and atomically rename to `.onepass`.
- **`.onekey` Keyfile & Windows Hello**: Supports *Password Only*, *Password + `.onekey` (2FA composite)*, *Password or `.onekey` (standalone)*, and optional Windows Hello quick unlock ([`win_hello.rs`](./src-tauri/src/vault/win_hello.rs)).
- **Portable Vaults & Importer**: Save vaults in Windows AppData or on a Pen Drive, create timestamped `.onepass` backups, and import from Bitwarden (`.json`/`.csv`), 1Password (`.1pux`/`.csv`), KeePass (`.kdbx`/`.xml`/`.csv`), browsers (Chrome/Edge/Firefox/Safari), and native `.onepass` ([`importer.rs`](./src-tauri/src/vault/importer.rs)).
- **System Tray & Auto-Lock**: Minimizes to the Windows *"Show hidden icons"* tray and automatically zeroizes keys on lock or idle timeout ([`lib.rs`](./src-tauri/src/lib.rs)).

---

## Repository Structure

```text
OnePass/
├── docs/                     # GitHub Pages site, privacy policy, log & captures
│   ├── assets/               # App screenshots & icon for README, docs & Pages
│   ├── index.html            # GitHub Pages landing site
│   ├── privacy.html          # Public Privacy Policy for Microsoft Store
│   └── PROGRESS.md           # Roadmap, crypto architecture & milestone log
├── public/                   # Frontend static icon asset
├── scripts/
│   └── build-msix.ps1        # Microsoft Store MSIX packaging script
├── store/
│   ├── Assets/               # Store tiles and scaled logo assets
│   └── AppxManifest.xml      # Partner Center MSIX manifest
├── src/                      # React 19 + TypeScript Fluent frontend
│   ├── components/           # Home, Passwords, Generate, Lock, Onboarding, Settings
│   ├── config/               # Navigation & app metadata (appConfig.ts)
│   ├── services/             # Tauri IPC vault client bridge
│   └── utils/                # Generator, TOTP & smart Tab suggestion helpers
└── src-tauri/                # Tauri 2 Rust backend (crypto, vault manager, importer, tray)
```

---

## Development & Build

```bash
# Install frontend dependencies
npm install

# Run web UI dev server (Vite)
npm run dev

# Build TypeScript + production bundle
npm run build

# Run full Tauri desktop app (Rust + React)
cargo tauri dev

# Build Windows portable binary + NSIS setup installer
cargo tauri build

# Build unsigned Microsoft Store MSIX package (store/dist/OnePassVault_0.1.0.0_x64.msix)
powershell -ExecutionPolicy Bypass -File .\scripts\build-msix.ps1
```

Release artifacts are written under `src-tauri/target/release/` (standalone portable binary and `bundle/nsis/` Windows installer) and `store/dist/` (MSIX package), and published on the [GitHub Releases](https://github.com/nishantkumrmishra/OnePass/releases) page.

See **[`docs/PROGRESS.md`](./docs/PROGRESS.md)** for complete progress tracking and technical design notes.
