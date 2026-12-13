import { useEffect, useState } from "react";
import { APP_CONFIG } from "../config/appConfig";
import { isTauriRuntime, vaultClient } from "../services/vaultClient";
import type {
  AppSettings,
  BrowserBridgeStatus,
  CornerStyle,
  ImportConflictMode,
  KeyfileMode,
  ThemePreference,
  VaultEntry,
  VaultStatusInfo,
  VaultUiPrefs,
} from "../types";
import CustomSelect from "./CustomSelect";
import ImportPanel from "./ImportPanel";
import {
  CloseIcon,
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  FolderIcon,
  KeyfileIcon,
  PlusIcon,
  UploadIcon,
  VaultLockIcon,
} from "./WinIcons";

type SettingsTabId =
  | "vault"
  | "security"
  | "autofill"
  | "appearance"
  | "shortcuts"
  | "about";

interface SettingsViewProps {
  settings: AppSettings;
  vaultPrefs: VaultUiPrefs;
  vaultStatus: VaultStatusInfo | null;
  onUpdateSettings: (next: AppSettings) => Promise<void>;
  onUpdateVaultPrefs: (next: VaultUiPrefs) => void;
  onLockVault: () => void;
  onVaultMoved: (path: string) => void;
  onSwitchedVault: (status: VaultStatusInfo) => void;
  onImportedEntries: (entries: VaultEntry[], msg: string) => void;
  onUpdatedStatus: (status: VaultStatusInfo) => void;
  onShowToast: (msg: string) => void;
}

const SECTION_TABS: { id: SettingsTabId; label: string }[] = [
  { id: "vault", label: "Vault" },
  { id: "security", label: "Security" },
  { id: "autofill", label: "Autofill" },
  { id: "appearance", label: "Appearance" },
  { id: "shortcuts", label: "Shortcuts" },
  { id: "about", label: "About" },
];

const KEYBOARD_SHORTCUTS = [
  {
    keys: "Mouse Back / Forward · Alt + ← / →",
    action: "Navigate back / forward in view history",
  },
  { keys: "Ctrl + K / Ctrl + F", action: "Focus vault quick-jump search bar" },
  { keys: "Ctrl + 1 / 2 / 3", action: "Switch to Home, Passwords, or Generate" },
  { keys: "Ctrl + N", action: "Create a new password entry" },
  { keys: "Ctrl + L", action: "Lock vault immediately" },
  { keys: "Ctrl + B", action: "Collapse or expand left sidebar" },
  { keys: "Ctrl + ,", action: "Open Settings view" },
  { keys: "Esc", action: "Dismiss active menu, modal, or search popover" },
];

export default function SettingsView({
  settings,
  vaultPrefs,
  vaultStatus,
  onUpdateSettings,
  onUpdateVaultPrefs,
  onLockVault,
  onVaultMoved,
  onSwitchedVault,
  onImportedEntries,
  onUpdatedStatus,
  onShowToast,
}: SettingsViewProps) {
  const [activeTab, setActiveTab] = useState<SettingsTabId>("vault");
  const [vaultNameDraft, setVaultNameDraft] = useState<string>(
    vaultStatus?.vaultName || "My OnePass",
  );
  const [migratingVault, setMigratingVault] = useState(false);

  useEffect(() => {
    if (vaultStatus?.vaultName) {
      setVaultNameDraft(vaultStatus.vaultName);
    }
  }, [vaultStatus?.vaultName]);
  const [newBlockedDomain, setNewBlockedDomain] = useState("");
  const [importModalOpen, setImportModalOpen] = useState(false);

  // Master Security Modal state
  const [secModalOpen, setSecModalOpen] = useState(false);
  const [newMasterPw, setNewMasterPw] = useState("");
  const [confirmMasterPw, setConfirmMasterPw] = useState("");
  const [showMasterPw, setShowMasterPw] = useState(false);
  const [nextKeyfileMode, setNextKeyfileMode] = useState<KeyfileMode>(
    vaultStatus?.keyfileMode ?? "none",
  );
  const [nextKeyfileSavePath, setNextKeyfileSavePath] = useState("");
  const [nextEnableHello, setNextEnableHello] = useState(
    vaultStatus?.hasQuickUnlock ?? false,
  );
  const [secSaving, setSecSaving] = useState(false);
  const [secError, setSecError] = useState("");

  // Quick PIN Modal state
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [pinInput, setPinInput] = useState("");
  const [pinConfirm, setPinConfirm] = useState("");
  const [pinSaving, setPinSaving] = useState(false);
  const [pinError, setPinError] = useState("");
  const [bridgeStatus, setBridgeStatus] = useState<BrowserBridgeStatus | null>(
    null,
  );
  const [customExtensionId, setCustomExtensionId] = useState("");
  const [bridgeBusy, setBridgeBusy] = useState(false);

  const refreshBridgeStatus = async () => {
    if (!isTauriRuntime()) return;
    try {
      const next = await vaultClient.getBrowserBridgeStatus();
      setBridgeStatus(next);
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    void refreshBridgeStatus();
  }, []);

  const handleInstallBridge = async () => {
    if (!isTauriRuntime()) {
      onShowToast("Browser bridge is available in OnePass Desktop");
      return;
    }
    setBridgeBusy(true);
    try {
      const next = await vaultClient.installBrowserBridge(
        customExtensionId.trim() || null,
      );
      setBridgeStatus(next);
      setCustomExtensionId("");
      onShowToast("Browser bridge registered for Chrome, Edge & Firefox");
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : String(err));
    } finally {
      setBridgeBusy(false);
    }
  };

  const handleUninstallBridge = async () => {
    if (!isTauriRuntime()) return;
    setBridgeBusy(true);
    try {
      const next = await vaultClient.uninstallBrowserBridge();
      setBridgeStatus(next);
      onShowToast("Browser extension bridge removed");
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : String(err));
    } finally {
      setBridgeBusy(false);
    }
  };

  const handleMoveVaultFolder = async () => {
    try {
      const targetDir = await vaultClient.browseFolder(
        "Choose new folder or Pen Drive to move your vault",
      );
      if (!targetDir) return;
      const bundle = await vaultClient.moveVaultLocation(targetDir, true);
      onVaultMoved(bundle.prefs.vaultPath);
      onUpdatedStatus(bundle.status);
      onShowToast(`Moved vault to ${bundle.prefs.vaultPath}`);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : String(err));
    }
  };

  const handleOpenOtherVault = async () => {
    try {
      const picked = await vaultClient.browseOpenFile({
        title: "Open Existing OnePass (.onepass / .onx / .kvlt) File",
        filterName: "OnePass Encrypted Vault",
        extensions: ["onepass", "onx", "kvlt"],
      });
      if (!picked) return;
      const nextStatus = await vaultClient.switchVaultPath(picked);
      onSwitchedVault(nextStatus);
      onShowToast("Switched active vault — please unlock");
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : String(err));
    }
  };

  const handleBackupToDrive = async () => {
    try {
      const dateStr = new Date().toISOString().slice(0, 10);
      const dest = await vaultClient.browseSaveFile({
        title: "Backup Encrypted Vault (.onepass) to Pen Drive or Folder",
        defaultName: `OnePass-Backup-${dateStr}.onepass`,
        filterName: "OnePass Encrypted Vault",
        extensions: ["onepass", "onx", "kvlt"],
      });
      if (!dest) return;
      const savedPath = await vaultClient.backupVaultToPath(dest);
      onShowToast(`Encrypted backup saved: ${savedPath.split(/[\\/]/).pop()}`);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : String(err));
    }
  };

  const handleApplySettingsImport = async (
    incoming: VaultEntry[],
    conflictMode: ImportConflictMode,
  ) => {
    const res = await vaultClient.applyImport(incoming, conflictMode);
    onImportedEntries(
      res.entries,
      `Imported ${res.added} added, ${res.updated} updated, ${res.skipped} skipped`,
    );
  };

  const openSecurityModal = () => {
    setNewMasterPw("");
    setConfirmMasterPw("");
    setShowMasterPw(false);
    setNextKeyfileMode(vaultStatus?.keyfileMode ?? "none");
    setNextKeyfileSavePath("");
    setNextEnableHello(vaultStatus?.hasQuickUnlock ?? false);
    setSecError("");
    setSecModalOpen(true);
  };

  const handlePickNewKeyfileSave = async () => {
    const picked = await vaultClient.browseSaveFile({
      title: "Save New .onekey Unlock Keyfile",
      defaultName: "OnePass.onekey",
      filterName: "OnePass Keyfile",
      extensions: ["onekey", "onxkey"],
    });
    if (picked) {
      setNextKeyfileSavePath(picked);
    }
  };

  const handleSaveMasterSecurity = async () => {
    if (newMasterPw.length < 6) {
      setSecError("Master password must be at least 6 characters.");
      return;
    }
    if (newMasterPw !== confirmMasterPw) {
      setSecError("Passwords do not match.");
      return;
    }
    if (nextKeyfileMode !== "none" && !nextKeyfileSavePath.trim()) {
      setSecError("Choose where to save your generated .onekey file.");
      return;
    }
    setSecSaving(true);
    setSecError("");
    try {
      const nextStatus = await vaultClient.changeMasterSecurity({
        newPassword: newMasterPw,
        keyfileMode: nextKeyfileMode,
        newKeyfileSavePath:
          nextKeyfileMode === "none" ? null : nextKeyfileSavePath,
        enableHello: nextEnableHello,
      });
      onUpdatedStatus(nextStatus);
      onUpdateVaultPrefs({ ...vaultPrefs, unlockBiometrics: nextEnableHello });
      setSecModalOpen(false);
      onShowToast("Master password & key slots updated");
    } catch (err) {
      setSecError(err instanceof Error ? err.message : String(err));
    } finally {
      setSecSaving(false);
    }
  };

  const isLegacyFormat =
    vaultPrefs.vaultPath.toLowerCase().endsWith(".kvlt") ||
    vaultPrefs.vaultPath.toLowerCase().endsWith(".onx") ||
    (vaultStatus?.vaultName ?? "").toLowerCase().includes("keyvault") ||
    (vaultStatus?.vaultName ?? "").toLowerCase().includes("onxpass");

  const handleRenameOrMigrate = async (convertToOnepass: boolean) => {
    const clean = vaultNameDraft.trim();
    const targetName =
      convertToOnepass && (clean.toLowerCase().includes("keyvault") || clean.toLowerCase().includes("onxpass"))
        ? "My OnePass"
        : clean;
    if (!targetName) {
      onShowToast("Vault name cannot be empty");
      return;
    }
    setMigratingVault(true);
    try {
      const bundle = await vaultClient.renameAndMigrateVault(
        targetName,
        convertToOnepass,
      );
      setVaultNameDraft(bundle.status.vaultName || targetName);
      onVaultMoved(bundle.prefs.vaultPath);
      onUpdatedStatus(bundle.status);
      onShowToast(
        convertToOnepass
          ? `Upgraded vault to ${bundle.prefs.vaultPath.split(/[\\/]/).pop()}`
          : `Renamed vault to ${targetName}`,
      );
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : String(err));
    } finally {
      setMigratingVault(false);
    }
  };

  const handleAddBlockedDomain = () => {
    const clean = newBlockedDomain.trim().toLowerCase();
    if (!clean) return;
    if (!vaultPrefs.blockedDomains.includes(clean)) {
      onUpdateVaultPrefs({
        ...vaultPrefs,
        blockedDomains: [...vaultPrefs.blockedDomains, clean],
      });
      onShowToast(`Added "${clean}" to blocked domains`);
    }
    setNewBlockedDomain("");
  };

  return (
    <section className="shell-view settings-view">
      <header className="view-header settings-view-header">
        <div>
          <h2 className="view-title">Settings</h2>
          <p className="view-subtitle">
            Manage your encrypted vault location, pen-drive backups, imports,
            security, and appearance.
          </p>
        </div>

        <div
          className="settings-segmented"
          role="tablist"
          aria-label="Settings sections"
        >
          {SECTION_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className={`settings-seg-btn ${activeTab === tab.id ? "is-active" : ""}`}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </header>

      <div className="settings-scroll-body">
        <div className="fluent-card settings-list-card" role="tabpanel">
        {/* VAULT TAB */}
        {activeTab === "vault" && (
          <>
            <div className="settings-row">
              <div className="settings-row-copy">
                <label htmlFor="kv-settings-vault-name" className="settings-row-title">
                  Vault Name &amp; File Format
                </label>
                <small className="settings-row-desc">
                  {isLegacyFormat
                    ? "Your vault is using legacy naming/extension. Convert it cleanly to OnePass (.onepass)."
                    : "Update the display name shown on your lock screen."}
                </small>
              </div>
              <div className="settings-row-control kv-foot-actions">
                <input
                  id="kv-settings-vault-name"
                  type="text"
                  className="kv-input"
                  value={vaultNameDraft}
                  onChange={(e) => setVaultNameDraft(e.target.value)}
                  placeholder="My OnePass"
                />
                <button
                  type="button"
                  disabled={migratingVault}
                  className="shell-pill-secondary kv-rect-btn"
                  onClick={() => void handleRenameOrMigrate(false)}
                >
                  Save Name
                </button>
                {isLegacyFormat && (
                  <button
                    type="button"
                    disabled={migratingVault}
                    className="kv-head-btn kv-head-btn-primary"
                    onClick={() => void handleRenameOrMigrate(true)}
                  >
                    Convert to .onepass
                  </button>
                )}
              </div>
            </div>

            <div className="settings-row">
              <div className="settings-row-copy">
                <span className="settings-row-title">
                  Encrypted Vault Location (.onepass)
                </span>
                <small className="mono-sm">{vaultPrefs.vaultPath}</small>
                {vaultStatus?.kdfSummary && (
                  <small className="settings-row-desc">
                    {vaultStatus.kdfSummary}
                  </small>
                )}
              </div>
              <div className="settings-row-control kv-foot-actions">
                <button
                  type="button"
                  className="shell-pill-secondary kv-rect-btn"
                  onClick={() => void handleMoveVaultFolder()}
                >
                  <FolderIcon className="win-icon-sm" /> Move Vault
                </button>
                <button
                  type="button"
                  className="shell-pill-secondary kv-rect-btn"
                  onClick={() => void handleOpenOtherVault()}
                >
                  Open .onepass
                </button>
              </div>
            </div>

            <div className="settings-row">
              <div className="settings-row-copy">
                <span className="settings-row-title">
                  Backup Vault to Pen Drive or Folder
                </span>
                <small className="settings-row-desc">
                  Save an encrypted copy of your .onepass vault to a USB pen drive
                  or backup directory.
                </small>
              </div>
              <div className="settings-row-control">
                <button
                  type="button"
                  className="shell-pill-secondary kv-rect-btn"
                  onClick={() => void handleBackupToDrive()}
                >
                  <DownloadIcon className="win-icon-sm" /> Backup .onepass
                </button>
              </div>
            </div>

            <div className="settings-row">
              <div className="settings-row-copy">
                <span className="settings-row-title">
                  Import from Other Password Managers
                </span>
                <small className="settings-row-desc">
                  Import .csv, .json, .kdbx, .1pux, .zip, .xml, .onepass, .onx, or .kvlt from
                  Bitwarden, 1Password, KeePass, Chrome, Edge, Firefox, and more.
                </small>
              </div>
              <div className="settings-row-control">
                <button
                  type="button"
                  className="kv-head-btn kv-head-btn-primary"
                  onClick={() => setImportModalOpen(true)}
                >
                  <UploadIcon className="win-icon-sm" /> Import Passwords
                </button>
              </div>
            </div>

            <label className="settings-row settings-row-clickable">
              <div className="settings-row-copy">
                <span className="settings-row-title">
                  Run in System Tray ("Show Hidden Icons")
                </span>
                <small className="settings-row-desc">
                  Keep OnePass minimized in the Windows notification area when
                  you close the window.
                </small>
              </div>
              <div className="settings-row-control">
                <input
                  type="checkbox"
                  className="fluent-switch"
                  checked={vaultPrefs.runInTray}
                  onChange={(e) =>
                    onUpdateVaultPrefs({
                      ...vaultPrefs,
                      runInTray: e.target.checked,
                    })
                  }
                />
              </div>
            </label>

            <label className="settings-row settings-row-clickable">
              <div className="settings-row-copy">
                <span className="settings-row-title">
                  Anonymous Breach Check (k-Anonymity)
                </span>
                <small className="settings-row-desc">
                  Check 5-char SHA-1 prefixes via Have I Been Pwned without sending passwords.
                </small>
              </div>
              <div className="settings-row-control">
                <input
                  type="checkbox"
                  className="fluent-switch"
                  checked={vaultPrefs.offlineLeakMonitoring}
                  onChange={(e) =>
                    onUpdateVaultPrefs({
                      ...vaultPrefs,
                      offlineLeakMonitoring: e.target.checked,
                    })
                  }
                />
              </div>
            </label>

            <div className="settings-row">
              <div className="settings-row-copy">
                <label
                  htmlFor="kv-settings-clipboard"
                  className="settings-row-title"
                >
                  Clear Clipboard After Copy
                </label>
                <small className="settings-row-desc">
                  Automatically wipe copied passwords and TOTP codes from
                  clipboard.
                </small>
              </div>
              <div className="settings-row-control">
                <CustomSelect<VaultUiPrefs["clearClipboard"]>
                  id="kv-settings-clipboard"
                  ariaLabel="Clear Clipboard After Copy"
                  value={vaultPrefs.clearClipboard}
                  options={[
                    { value: "30s", label: "After 30 seconds" },
                    { value: "60s", label: "After 60 seconds" },
                    { value: "5m", label: "After 5 minutes" },
                    { value: "off", label: "Never" },
                  ]}
                  onChange={(clearClipboard) =>
                    onUpdateVaultPrefs({ ...vaultPrefs, clearClipboard })
                  }
                  className="settings-row-select"
                />
              </div>
            </div>
          </>
        )}

        {/* SECURITY TAB */}
        {activeTab === "security" && (
          <>
            <div className="settings-row">
              <div className="settings-row-copy">
                <span className="settings-row-title">Vault Session</span>
                <small className="settings-row-desc">
                  Immediately lock and wipe decryption keys from memory.
                </small>
              </div>
              <div className="settings-row-control kv-foot-actions">
                <button
                  type="button"
                  className="shell-pill-secondary kv-rect-btn"
                  onClick={openSecurityModal}
                >
                  <KeyfileIcon className="win-icon-sm" /> Password & .onekey
                </button>
                <button
                  type="button"
                  className="kv-head-btn kv-head-btn-primary"
                  onClick={onLockVault}
                >
                  <VaultLockIcon /> Lock Vault
                </button>
              </div>
            </div>

            <div className="settings-row">
              <div className="settings-row-copy">
                <span className="settings-row-title">
                  Keyfile & Biometric Slot Status
                </span>
                <small className="settings-row-desc">
                  Mode:{" "}
                  <strong>
                    {vaultStatus?.keyfileMode === "composite"
                      ? "Password + .onekey (2FA)"
                      : vaultStatus?.keyfileMode === "standalone"
                        ? "Password or .onekey Recovery"
                        : "Master Password Only"}
                  </strong>
                  {" · "}
                  Windows Hello:{" "}
                  <strong>
                    {vaultStatus?.hasQuickUnlock ? "Enabled" : "Off"}
                  </strong>
                </small>
              </div>
              <div className="settings-row-control">
                <button
                  type="button"
                  className="shell-pill-secondary kv-rect-btn"
                  onClick={openSecurityModal}
                >
                  Configure
                </button>
              </div>
            </div>

            <div className="settings-row">
              <div className="settings-row-copy">
                <span className="settings-row-title">
                  Session PIN Lock (Two-Layer Encryption)
                </span>
                <small className="settings-row-desc">
                  Status:{" "}
                  <strong>
                    {(vaultStatus?.hasPinConfigured ?? vaultPrefs.unlockPin)
                      ? "Enabled"
                      : "Off"}
                  </strong>
                  {" · "}
                  Optional: Master Password opens on startup; PIN seals idle RAM (5 tries max).
                </small>
              </div>
              <div className="settings-row-control" style={{ display: "flex", gap: 8 }}>
                {(vaultStatus?.hasPinConfigured ?? vaultPrefs.unlockPin) && (
                  <button
                    type="button"
                    className="shell-pill-secondary kv-rect-btn"
                    onClick={async () => {
                      try {
                        const next = await vaultClient.clearPin();
                        onUpdatedStatus(next);
                        onUpdateVaultPrefs({
                          ...vaultPrefs,
                          unlockPin: false,
                          pinSeal: null,
                        });
                        onShowToast("Session PIN removed");
                      } catch (err) {
                        onShowToast(err instanceof Error ? err.message : String(err));
                      }
                    }}
                  >
                    Remove
                  </button>
                )}
                <button
                  type="button"
                  className="shell-pill-secondary kv-rect-btn"
                  onClick={() => {
                    setPinInput("");
                    setPinConfirm("");
                    setPinError("");
                    setPinModalOpen(true);
                  }}
                >
                  {(vaultStatus?.hasPinConfigured ?? vaultPrefs.unlockPin)
                    ? "Change PIN"
                    : "Set PIN"}
                </button>
              </div>
            </div>

            <div className="settings-row">
              <div className="settings-row-copy">
                <label
                  htmlFor="kv-settings-autolock"
                  className="settings-row-title"
                >
                  Session Timeout
                </label>
                <small className="settings-row-desc">
                  Lock automatically after inactivity or window minimize.
                </small>
              </div>
              <div className="settings-row-control">
                <CustomSelect<VaultUiPrefs["autoLockTimeout"]>
                  id="kv-settings-autolock"
                  ariaLabel="Session Timeout"
                  value={vaultPrefs.autoLockTimeout}
                  options={[
                    { value: "1m", label: "After 1 minute" },
                    { value: "5m", label: "After 5 minutes" },
                    { value: "10m", label: "After 10 minutes" },
                    { value: "15m", label: "After 15 minutes" },
                    { value: "minimize", label: "On window close to tray" },
                    { value: "never", label: "Never" },
                  ]}
                  onChange={(autoLockTimeout) =>
                    onUpdateVaultPrefs({ ...vaultPrefs, autoLockTimeout })
                  }
                  className="settings-row-select"
                />
              </div>
            </div>

            <div className="settings-row">
              <div className="settings-row-copy">
                <label
                  htmlFor="kv-settings-timeout-action"
                  className="settings-row-title"
                >
                  Timeout Action
                </label>
                <small className="settings-row-desc">
                  Choose whether session timeout locks or signs out of the vault.
                </small>
              </div>
              <div className="settings-row-control">
                <CustomSelect<VaultUiPrefs["timeoutAction"]>
                  id="kv-settings-timeout-action"
                  ariaLabel="Timeout Action"
                  value={vaultPrefs.timeoutAction}
                  options={[
                    { value: "lock", label: "Lock" },
                    { value: "logout", label: "Log out" },
                  ]}
                  onChange={(timeoutAction) =>
                    onUpdateVaultPrefs({ ...vaultPrefs, timeoutAction })
                  }
                  className="settings-row-select"
                />
              </div>
            </div>

            <div className="settings-row">
              <div className="settings-row-copy">
                <span className="settings-row-title">Fingerprint Phrase</span>
                <small className="mono-sm">
                  {vaultPrefs.fingerprintPhrase}
                </small>
              </div>
              <div className="settings-row-control">
                <button
                  type="button"
                  className="shell-pill-secondary kv-rect-btn"
                  onClick={() => {
                    navigator.clipboard
                      ?.writeText(vaultPrefs.fingerprintPhrase)
                      .catch(() => {});
                    onShowToast("Fingerprint phrase copied");
                  }}
                >
                  <CopyIcon /> Copy
                </button>
              </div>
            </div>
          </>
        )}

        {/* AUTOFILL TAB */}
        {activeTab === "autofill" && (
          <>
            <label className="settings-row settings-row-clickable">
              <div className="settings-row-copy">
                <span className="settings-row-title">
                  Show autofill suggestions on form fields
                </span>
                <small className="settings-row-desc">
                  Display vault matches directly inline on login, card, and
                  identity forms.
                </small>
              </div>
              <div className="settings-row-control">
                <input
                  type="checkbox"
                  className="fluent-switch"
                  checked={vaultPrefs.autofillSuggestions}
                  onChange={(e) =>
                    onUpdateVaultPrefs({
                      ...vaultPrefs,
                      autofillSuggestions: e.target.checked,
                    })
                  }
                />
              </div>
            </label>

            {vaultPrefs.autofillSuggestions && (
              <>
                <label className="settings-row settings-row-clickable settings-row-nested">
                  <div className="settings-row-copy">
                    <span className="settings-row-title">
                      Display identities as suggestions
                    </span>
                  </div>
                  <div className="settings-row-control">
                    <input
                      type="checkbox"
                      className="kv-checkbox"
                      checked={vaultPrefs.autofillIdentities}
                      onChange={(e) =>
                        onUpdateVaultPrefs({
                          ...vaultPrefs,
                          autofillIdentities: e.target.checked,
                        })
                      }
                    />
                  </div>
                </label>

                <label className="settings-row settings-row-clickable settings-row-nested">
                  <div className="settings-row-copy">
                    <span className="settings-row-title">
                      Display cards as suggestions
                    </span>
                  </div>
                  <div className="settings-row-control">
                    <input
                      type="checkbox"
                      className="kv-checkbox"
                      checked={vaultPrefs.autofillCards}
                      onChange={(e) =>
                        onUpdateVaultPrefs({
                          ...vaultPrefs,
                          autofillCards: e.target.checked,
                        })
                      }
                    />
                  </div>
                </label>

                <label className="settings-row settings-row-clickable settings-row-nested">
                  <div className="settings-row-copy">
                    <span className="settings-row-title">
                      Display SSH keys as suggestions
                    </span>
                  </div>
                  <div className="settings-row-control">
                    <input
                      type="checkbox"
                      className="kv-checkbox"
                      checked={vaultPrefs.autofillSshKeys}
                      onChange={(e) =>
                        onUpdateVaultPrefs({
                          ...vaultPrefs,
                          autofillSshKeys: e.target.checked,
                        })
                      }
                    />
                  </div>
                </label>
              </>
            )}

            <label className="settings-row settings-row-clickable">
              <div className="settings-row-copy">
                <span className="settings-row-title">Autofill on page load</span>
                <small className="settings-row-desc">
                  Automatically fill matched login credentials when a trusted
                  page loads.
                </small>
              </div>
              <div className="settings-row-control">
                <input
                  type="checkbox"
                  className="fluent-switch"
                  checked={vaultPrefs.autofillOnPageLoad}
                  onChange={(e) =>
                    onUpdateVaultPrefs({
                      ...vaultPrefs,
                      autofillOnPageLoad: e.target.checked,
                    })
                  }
                />
              </div>
            </label>

            <label className="settings-row settings-row-clickable">
              <div className="settings-row-copy">
                <span className="settings-row-title">
                  Copy TOTP automatically
                </span>
                <small className="settings-row-desc">
                  Copy current 6-digit verification code to clipboard when
                  auto-filling a login.
                </small>
              </div>
              <div className="settings-row-control">
                <input
                  type="checkbox"
                  className="fluent-switch"
                  checked={vaultPrefs.copyTotpAutomatically}
                  onChange={(e) =>
                    onUpdateVaultPrefs({
                      ...vaultPrefs,
                      copyTotpAutomatically: e.target.checked,
                    })
                  }
                />
              </div>
            </label>

            <div className="settings-row">
              <div className="settings-row-copy">
                <label
                  htmlFor="kv-settings-urimatch"
                  className="settings-row-title"
                >
                  Default URI match detection
                </label>
                <small className="settings-row-desc">
                  Determines how OnePass matches website URLs to saved logins.
                </small>
              </div>
              <div className="settings-row-control">
                <CustomSelect<VaultUiPrefs["defaultUriMatch"]>
                  id="kv-settings-urimatch"
                  ariaLabel="Default URI match detection"
                  value={vaultPrefs.defaultUriMatch}
                  options={[
                    { value: "base", label: "Base domain (recommended)" },
                    { value: "host", label: "Host" },
                    { value: "startsWith", label: "Starts with" },
                    { value: "exact", label: "Exact" },
                    { value: "never", label: "Never" },
                  ]}
                  onChange={(defaultUriMatch) =>
                    onUpdateVaultPrefs({ ...vaultPrefs, defaultUriMatch })
                  }
                  className="settings-row-select"
                />
              </div>
            </div>

            <div className="settings-row kv-blocked-row">
              <div className="settings-row-copy">
                <span className="settings-row-title">Blocked domains</span>
                <small className="settings-row-desc">
                  Never suggest or save credentials on these domains.
                </small>
                <div className="kv-blocked-chips">
                  {vaultPrefs.blockedDomains.map((dom) => (
                    <span key={dom} className="kv-blocked-chip">
                      <span>{dom}</span>
                      <button
                        type="button"
                        aria-label={`Remove ${dom}`}
                        className="kv-blocked-remove"
                        onClick={() =>
                          onUpdateVaultPrefs({
                            ...vaultPrefs,
                            blockedDomains: vaultPrefs.blockedDomains.filter(
                              (d) => d !== dom,
                            ),
                          })
                        }
                      >
                        <CloseIcon className="win-icon-sm" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
              <div className="kv-blocked-add">
                <input
                  type="text"
                  placeholder="example.com"
                  className="kv-input"
                  value={newBlockedDomain}
                  onChange={(e) => setNewBlockedDomain(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddBlockedDomain();
                    }
                  }}
                />
                <button
                  type="button"
                  className="shell-pill-secondary kv-rect-btn"
                  onClick={handleAddBlockedDomain}
                >
                  <PlusIcon /> Add
                </button>
              </div>
            </div>

            <div className="settings-section-divider" />

            <div className="settings-row">
              <div className="settings-row-copy">
                <span className="settings-row-title">
                  Browser Extension Bridge (Chrome, Edge &amp; Firefox)
                </span>
                <small className="settings-row-desc">
                  {bridgeStatus?.installed
                    ? `Paired via com.onepass.vault (${[
                        bridgeStatus.chromeRegistered && "Chrome",
                        bridgeStatus.edgeRegistered && "Edge",
                        bridgeStatus.firefoxRegistered && "Firefox",
                      ]
                        .filter(Boolean)
                        .join(", ")}). Unlocking either app syncs both.`
                    : "Register the local Native Messaging Host (HKCU) so the OnePass browser extension connects directly to this desktop vault."}
                </small>
                {bridgeStatus && !bridgeStatus.nmhBinaryFound && (
                  <small className="settings-row-desc kv-text-warn">
                    Native host executable missing:{" "}
                    <span className="mono-sm">{bridgeStatus.nmhBinaryPath}</span>
                  </small>
                )}
              </div>
              <div className="settings-row-control kv-foot-actions">
                <button
                  type="button"
                  className="kv-head-btn kv-head-btn-primary"
                  disabled={bridgeBusy}
                  onClick={() => void handleInstallBridge()}
                >
                  {bridgeBusy
                    ? "Working..."
                    : bridgeStatus?.installed
                      ? "Repair / Update Bridge"
                      : "Enable Bridge"}
                </button>
                {bridgeStatus?.installed && (
                  <button
                    type="button"
                    className="shell-pill-secondary kv-rect-btn"
                    disabled={bridgeBusy}
                    onClick={() => void handleUninstallBridge()}
                  >
                    Disconnect
                  </button>
                )}
              </div>
            </div>

            <div className="settings-row">
              <div className="settings-row-copy">
                <label
                  htmlFor="kv-custom-ext-id"
                  className="settings-row-title"
                >
                  Additional Chrome / Edge Extension ID (optional)
                </label>
                <small className="settings-row-desc">
                  Default unpacked ID is already trusted. Add a custom or store
                  32-character extension ID if loaded from another folder.
                </small>
              </div>
              <div className="kv-blocked-add">
                <input
                  id="kv-custom-ext-id"
                  type="text"
                  placeholder="32-character extension ID"
                  className="kv-input"
                  value={customExtensionId}
                  onChange={(e) => setCustomExtensionId(e.target.value)}
                />
                <button
                  type="button"
                  className="shell-pill-secondary kv-rect-btn"
                  disabled={bridgeBusy || !customExtensionId.trim()}
                  onClick={() => void handleInstallBridge()}
                >
                  Add ID
                </button>
              </div>
            </div>

            <label className="settings-row settings-row-clickable">
              <div className="settings-row-copy">
                <span className="settings-row-title">
                  Show Browser Extension card on Security Overview
                </span>
                <small className="settings-row-desc">
                  Display pairing and sync status quietly on the Home overview.
                </small>
              </div>
              <div className="settings-row-control">
                <input
                  type="checkbox"
                  className="fluent-switch"
                  checked={vaultPrefs.showExtensionPrompt !== false}
                  onChange={(e) =>
                    onUpdateVaultPrefs({
                      ...vaultPrefs,
                      showExtensionPrompt: e.target.checked,
                    })
                  }
                />
              </div>
            </label>
          </>
        )}

        {/* APPEARANCE TAB */}
        {activeTab === "appearance" && (
          <>
            <div className="settings-row">
              <div className="settings-row-copy">
                <label
                  htmlFor="shell-settings-theme"
                  className="settings-row-title"
                >
                  Color Theme
                </label>
                <small className="settings-row-desc">
                  Switch between Light Neutral, Dark Charcoal, or System
                  appearance.
                </small>
              </div>
              <div className="settings-row-control">
                <CustomSelect<ThemePreference>
                  id="shell-settings-theme"
                  ariaLabel="Color Theme"
                  value={settings.theme}
                  options={[
                    { value: "light", label: "Light (Neutral)" },
                    { value: "dark", label: "Dark (Charcoal)" },
                    { value: "system", label: "System Default" },
                  ]}
                  onChange={(theme) =>
                    void onUpdateSettings({ ...settings, theme })
                  }
                  className="settings-row-select"
                />
              </div>
            </div>

            <div className="settings-row">
              <div className="settings-row-copy">
                <label
                  htmlFor="shell-settings-corners"
                  className="settings-row-title"
                >
                  Window Corner Style
                </label>
                <small className="settings-row-desc">
                  Choose Windows 11 rounded corners or Windows 10 sharp
                  surfaces.
                </small>
              </div>
              <div className="settings-row-control">
                <CustomSelect<CornerStyle>
                  id="shell-settings-corners"
                  ariaLabel="Window Corner Style"
                  value={settings.cornerStyle}
                  options={[
                    { value: "rounded", label: "Windows 11 Rounded" },
                    { value: "sharp", label: "Windows 10 Sharp" },
                  ]}
                  onChange={(cornerStyle) =>
                    void onUpdateSettings({ ...settings, cornerStyle })
                  }
                  className="settings-row-select"
                />
              </div>
            </div>

            <label className="settings-row settings-row-clickable">
              <div className="settings-row-copy">
                <span className="settings-row-title">Compact mode</span>
                <small className="settings-row-desc">
                  Reduce vertical padding in lists and detail rows to show more
                  entries.
                </small>
              </div>
              <div className="settings-row-control">
                <input
                  type="checkbox"
                  className="fluent-switch"
                  checked={vaultPrefs.compactMode}
                  onChange={(e) =>
                    onUpdateVaultPrefs({
                      ...vaultPrefs,
                      compactMode: e.target.checked,
                    })
                  }
                />
              </div>
            </label>

            <label className="settings-row settings-row-clickable">
              <div className="settings-row-copy">
                <span className="settings-row-title">Show animations</span>
                <small className="settings-row-desc">
                  Enable smooth surface and hover transitions across views.
                </small>
              </div>
              <div className="settings-row-control">
                <input
                  type="checkbox"
                  className="fluent-switch"
                  checked={vaultPrefs.showAnimations}
                  onChange={(e) =>
                    onUpdateVaultPrefs({
                      ...vaultPrefs,
                      showAnimations: e.target.checked,
                    })
                  }
                />
              </div>
            </label>

            <label className="settings-row settings-row-clickable">
              <div className="settings-row-copy">
                <span className="settings-row-title">Show website icons</span>
                <small className="settings-row-desc">
                  Display site favicons and service marks beside vault entries.
                </small>
              </div>
              <div className="settings-row-control">
                <input
                  type="checkbox"
                  className="fluent-switch"
                  checked={vaultPrefs.showWebsiteIcons}
                  onChange={(e) =>
                    onUpdateVaultPrefs({
                      ...vaultPrefs,
                      showWebsiteIcons: e.target.checked,
                    })
                  }
                />
              </div>
            </label>

            <label className="settings-row settings-row-clickable">
              <div className="settings-row-copy">
                <span className="settings-row-title">
                  Show quick copy actions in vault
                </span>
                <small className="settings-row-desc">
                  Show a fast copy action on vault rows for one-click password
                  copy.
                </small>
              </div>
              <div className="settings-row-control">
                <input
                  type="checkbox"
                  className="fluent-switch"
                  checked={vaultPrefs.showQuickCopyInList}
                  onChange={(e) =>
                    onUpdateVaultPrefs({
                      ...vaultPrefs,
                      showQuickCopyInList: e.target.checked,
                    })
                  }
                />
              </div>
            </label>

            <label className="settings-row settings-row-clickable">
              <div className="settings-row-copy">
                <span className="settings-row-title">
                  Show at-risk password notifications
                </span>
                <small className="settings-row-desc">
                  Surface leaked, weak, and reused risk summaries on the Home
                  overview.
                </small>
              </div>
              <div className="settings-row-control">
                <input
                  type="checkbox"
                  className="fluent-switch"
                  checked={vaultPrefs.showAtRiskNotifications}
                  onChange={(e) =>
                    onUpdateVaultPrefs({
                      ...vaultPrefs,
                      showAtRiskNotifications: e.target.checked,
                    })
                  }
                />
              </div>
            </label>

            <label className="settings-row settings-row-clickable">
              <div className="settings-row-copy">
                <span className="settings-row-title">
                  Collapse Sidebar by Default
                </span>
                <small className="settings-row-desc">
                  Start {APP_CONFIG.brandName} in compact 64px icon-only rail
                  mode.
                </small>
              </div>
              <div className="settings-row-control">
                <input
                  type="checkbox"
                  className="fluent-switch"
                  checked={settings.sidebarDefaultCollapsed}
                  onChange={(e) =>
                    void onUpdateSettings({
                      ...settings,
                      sidebarDefaultCollapsed: e.target.checked,
                    })
                  }
                />
              </div>
            </label>

            <label className="settings-row settings-row-clickable">
              <div className="settings-row-copy">
                <span className="settings-row-title">
                  Always Keep Window on Top
                </span>
                <small className="settings-row-desc">
                  Pin {APP_CONFIG.brandName} above other desktop applications.
                </small>
              </div>
              <div className="settings-row-control">
                <input
                  type="checkbox"
                  className="fluent-switch"
                  checked={settings.alwaysOnTop}
                  onChange={(e) =>
                    void onUpdateSettings({
                      ...settings,
                      alwaysOnTop: e.target.checked,
                    })
                  }
                />
              </div>
            </label>
          </>
        )}

        {/* SHORTCUTS TAB */}
        {activeTab === "shortcuts" && (
          <>
            {KEYBOARD_SHORTCUTS.map((sc) => (
              <div key={sc.keys} className="settings-row">
                <div className="settings-row-copy">
                  <span className="settings-row-title">{sc.action}</span>
                </div>
                <div className="settings-row-control">
                  <span className="mono-chip">{sc.keys}</span>
                </div>
              </div>
            ))}
          </>
        )}

        {/* ABOUT TAB */}
        {activeTab === "about" && (
          <>
            <div className="settings-row">
              <div className="settings-row-copy">
                <span className="settings-row-title">Application Name</span>
                <small className="settings-row-desc">
                  {APP_CONFIG.tagline}
                </small>
              </div>
              <div className="settings-row-control">
                <span className="mono-chip">{APP_CONFIG.brandName}</span>
              </div>
            </div>

            <div className="settings-row">
              <div className="settings-row-copy">
                <span className="settings-row-title">Vault Crypto Engine</span>
                <small className="settings-row-desc">
                  Zero-knowledge encrypted vault container and keyfile format.
                </small>
              </div>
              <div className="settings-row-control">
                <span className="mono-chip">
                  Argon2id · XChaCha20-Poly1305 (.onepass / .onekey)
                </span>
              </div>
            </div>

            <div className="settings-row">
              <div className="settings-row-copy">
                <span className="settings-row-title">Version</span>
                <small className="settings-row-desc">
                  Built on Tauri 2 + Rust + React 19 + TypeScript.
                </small>
              </div>
              <div className="settings-row-control">
                <span className="mono-chip">v{APP_CONFIG.version}</span>
              </div>
            </div>
          </>
        )}
        </div>
      </div>

      {/* Import Passwords Modal */}
      {importModalOpen && (
        <div
          className="kv-modal-backdrop"
          onClick={() => setImportModalOpen(false)}
        >
          <div
            className="fluent-card kv-modal-card kv-modal-wide"
            role="dialog"
            aria-modal="true"
            aria-label="Import Passwords"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="kv-modal-head">
              <h3 className="card-title">Import Passwords</h3>
              <button
                type="button"
                aria-label="Close"
                className="kv-head-icon-btn"
                onClick={() => setImportModalOpen(false)}
              >
                <CloseIcon className="win-icon-sm" />
              </button>
            </div>
            <ImportPanel
              mode="settings"
              onApplyToVault={handleApplySettingsImport}
              onClose={() => setImportModalOpen(false)}
              onShowToast={onShowToast}
            />
          </div>
        </div>
      )}

      {/* Master Password & .onekey Security Modal */}
      {secModalOpen && (
        <div
          className="kv-modal-backdrop"
          onClick={() => setSecModalOpen(false)}
        >
          <div
            className="fluent-card kv-modal-card kv-modal-wide"
            role="dialog"
            aria-modal="true"
            aria-label="Update Master Password and Keyfile"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="kv-modal-head">
              <h3 className="card-title">Master Password & .onekey Protection</h3>
              <button
                type="button"
                aria-label="Close"
                className="kv-head-icon-btn"
                onClick={() => setSecModalOpen(false)}
              >
                <CloseIcon className="win-icon-sm" />
              </button>
            </div>

            <div className="kv-form-2col">
              <div className="kv-input-group">
                <label htmlFor="sec-new-pw" className="kv-field-label">
                  New Master Password
                </label>
                <div className="kv-input-wrap">
                  <input
                    id="sec-new-pw"
                    type={showMasterPw ? "text" : "password"}
                    className="kv-input-bare kv-input-mono"
                    value={newMasterPw}
                    onChange={(e) => setNewMasterPw(e.target.value)}
                  />
                  <button
                    type="button"
                    className="kv-input-inside-btn"
                    onClick={() => setShowMasterPw((s) => !s)}
                  >
                    <EyeIcon off={showMasterPw} />
                  </button>
                </div>
              </div>
              <label className="kv-input-group">
                <span className="kv-field-label">Confirm Password</span>
                <input
                  type={showMasterPw ? "text" : "password"}
                  className="kv-input kv-input-mono"
                  value={confirmMasterPw}
                  onChange={(e) => setConfirmMasterPw(e.target.value)}
                />
              </label>
            </div>

            <div className="kv-input-group">
              <span className="kv-field-label">.onekey Keyfile Mode</span>
              <CustomSelect<KeyfileMode>
                ariaLabel="Keyfile mode"
                value={nextKeyfileMode}
                options={[
                  { value: "none", label: "Password Only" },
                  {
                    value: "composite",
                    label: "Password + .onekey (2FA Composite)",
                  },
                  {
                    value: "standalone",
                    label: "Password or .onekey (Recovery)",
                  },
                ]}
                onChange={setNextKeyfileMode}
              />
            </div>

            {nextKeyfileMode !== "none" && (
              <div className="kv-input-group">
                <span className="kv-field-label">
                  Save generated .onekey file to (Pen Drive or folder)
                </span>
                <div className="kv-input-action-row">
                  <input
                    type="text"
                    readOnly
                    placeholder="Choose .onekey destination..."
                    className="kv-input kv-input-mono kv-flex-1"
                    value={nextKeyfileSavePath}
                  />
                  <button
                    type="button"
                    className="kv-head-btn kv-head-btn-secondary"
                    onClick={() => void handlePickNewKeyfileSave()}
                  >
                    <KeyfileIcon className="win-icon-sm" /> Browse
                  </button>
                </div>
              </div>
            )}

            <label className="kv-check-row">
              <input
                type="checkbox"
                className="kv-checkbox"
                disabled={!vaultStatus?.helloAvailable}
                checked={nextEnableHello}
                onChange={(e) => setNextEnableHello(e.target.checked)}
              />
              <span>
                Enable Windows Hello quick unlock{" "}
                {!vaultStatus?.helloAvailable && "(not configured on PC)"}
              </span>
            </label>

            {secError && (
              <div className="kv-inline-alert is-error">{secError}</div>
            )}

            <div className="kv-modal-actions">
              <button
                type="button"
                disabled={secSaving}
                className="kv-head-btn kv-head-btn-primary"
                onClick={() => void handleSaveMasterSecurity()}
              >
                {secSaving ? "Re-keying Vault..." : "Save Security Settings"}
              </button>
              <button
                type="button"
                className="kv-head-btn kv-head-btn-secondary"
                onClick={() => setSecModalOpen(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {pinModalOpen && (
        <div className="kv-modal-backdrop" onClick={() => setPinModalOpen(false)}>
          <div className="kv-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="kv-modal-head">
              <h3>
                {(vaultStatus?.hasPinConfigured ?? vaultPrefs.unlockPin)
                  ? "Change Session PIN"
                  : "Set Session PIN"}
              </h3>
              <button
                type="button"
                className="kv-icon-square-btn"
                onClick={() => setPinModalOpen(false)}
              >
                <CloseIcon className="win-icon-sm" />
              </button>
            </div>

            <p className="card-desc">
              Optional idle-lock PIN. Your Master Password still unlocks on startup; when locked in the tray or after timeout, RAM passwords are re-encrypted with this PIN (wiped after 5 wrong tries).
            </p>

            <div className="kv-input-group">
              <label className="kv-field-label">Quick PIN (4-12 digits)</label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={12}
                className="kv-input kv-input-mono"
                placeholder="Enter PIN (e.g. 6 digits)"
                value={pinInput}
                onChange={(e) => {
                  setPinInput(e.target.value);
                  setPinError("");
                }}
              />
            </div>

            <div className="kv-input-group">
              <label className="kv-field-label">Confirm PIN</label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={12}
                className="kv-input kv-input-mono"
                placeholder="Confirm PIN"
                value={pinConfirm}
                onChange={(e) => {
                  setPinConfirm(e.target.value);
                  setPinError("");
                }}
              />
            </div>

            {pinError && <div className="kv-inline-alert is-error">{pinError}</div>}

            <div className="kv-modal-actions">
              <button
                type="button"
                disabled={pinSaving}
                className="kv-head-btn kv-head-btn-primary"
                onClick={async () => {
                  if (pinInput.trim().length < 4) {
                    setPinError("PIN must be at least 4 characters.");
                    return;
                  }
                  if (pinInput !== pinConfirm) {
                    setPinError("PIN entries do not match.");
                    return;
                  }
                  setPinSaving(true);
                  setPinError("");
                  try {
                    const next = await vaultClient.setPin(pinInput.trim());
                    onUpdatedStatus(next);
                    onUpdateVaultPrefs({ ...vaultPrefs, unlockPin: true });
                    setPinModalOpen(false);
                    onShowToast("Quick PIN enabled");
                  } catch (err) {
                    setPinError(err instanceof Error ? err.message : String(err));
                  } finally {
                    setPinSaving(false);
                  }
                }}
              >
                {pinSaving ? "Saving PIN..." : "Save Quick PIN"}
              </button>
              <button
                type="button"
                className="kv-head-btn kv-head-btn-secondary"
                onClick={() => setPinModalOpen(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
