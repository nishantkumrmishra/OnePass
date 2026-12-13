import { invoke } from "@tauri-apps/api/core";
import type {
  BrowserBridgeStatus,
  CreateVaultRequest,
  ImportApplyResult,
  ImportConflictMode,
  ImportPreviewResult,
  KeyfileMode,
  UnlockedVaultBundle,
  VaultEntry,
  VaultStatusInfo,
  VaultUiPrefs,
} from "../types";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export const vaultClient = {
  getStatus(): Promise<VaultStatusInfo> {
    return invoke<VaultStatusInfo>("vault_get_status");
  },

  browseFolder(title?: string): Promise<string | null> {
    return invoke<string | null>("vault_browse_folder", { title: title ?? null });
  },

  browseOpenFile(options?: {
    title?: string;
    filterName?: string;
    extensions?: string[];
  }): Promise<string | null> {
    return invoke<string | null>("vault_browse_open_file", {
      title: options?.title ?? null,
      filterName: options?.filterName ?? null,
      extensions: options?.extensions ?? null,
    });
  },

  browseSaveFile(options?: {
    title?: string;
    defaultName?: string;
    filterName?: string;
    extensions?: string[];
  }): Promise<string | null> {
    return invoke<string | null>("vault_browse_save_file", {
      title: options?.title ?? null,
      defaultName: options?.defaultName ?? null,
      filterName: options?.filterName ?? null,
      extensions: options?.extensions ?? null,
    });
  },

  createVault(request: CreateVaultRequest): Promise<UnlockedVaultBundle> {
    return invoke<UnlockedVaultBundle>("vault_create", { request });
  },

  unlockVault(
    password?: string | null,
    keyfilePath?: string | null,
  ): Promise<UnlockedVaultBundle> {
    return invoke<UnlockedVaultBundle>("vault_unlock", {
      password: password ?? null,
      keyfilePath: keyfilePath ?? null,
    });
  },

  unlockWithHello(): Promise<UnlockedVaultBundle> {
    return invoke<UnlockedVaultBundle>("vault_unlock_hello");
  },

  unlockWithPin(pin: string): Promise<UnlockedVaultBundle> {
    return invoke<UnlockedVaultBundle>("vault_unlock_pin", { pin });
  },

  setPin(pin: string): Promise<VaultStatusInfo> {
    return invoke<VaultStatusInfo>("vault_set_pin", { pin });
  },

  clearPin(): Promise<VaultStatusInfo> {
    return invoke<VaultStatusInfo>("vault_clear_pin");
  },

  lockVault(): Promise<VaultStatusInfo> {
    return invoke<VaultStatusInfo>("vault_lock");
  },

  fullLockVault(): Promise<VaultStatusInfo> {
    return invoke<VaultStatusInfo>("vault_full_lock");
  },

  getBundle(): Promise<UnlockedVaultBundle> {
    return invoke<UnlockedVaultBundle>("vault_get_bundle");
  },

  saveEntries(entries: VaultEntry[]): Promise<VaultStatusInfo> {
    return invoke<VaultStatusInfo>("vault_save_entries", { entries });
  },

  savePrefs(prefs: VaultUiPrefs): Promise<VaultStatusInfo> {
    return invoke<VaultStatusInfo>("vault_save_prefs", { prefs });
  },

  saveEntriesAndPrefs(
    entries: VaultEntry[],
    prefs: VaultUiPrefs,
  ): Promise<VaultStatusInfo> {
    return invoke<VaultStatusInfo>("vault_save_entries_and_prefs", {
      entries,
      prefs,
    });
  },

  switchVaultPath(vaultPath: string): Promise<VaultStatusInfo> {
    return invoke<VaultStatusInfo>("vault_switch_path", { vaultPath });
  },

  moveVaultLocation(
    targetDir: string,
    deleteOld: boolean,
  ): Promise<UnlockedVaultBundle> {
    return invoke<UnlockedVaultBundle>("vault_move_location", {
      targetDir,
      deleteOld,
    });
  },

  backupVaultToPath(destinationPath: string): Promise<string> {
    return invoke<string>("vault_backup_to_path", { destinationPath });
  },

  renameAndMigrateVault(
    newVaultName: string,
    convertToOnepass: boolean,
  ): Promise<UnlockedVaultBundle> {
    return invoke<UnlockedVaultBundle>("vault_rename_and_migrate", {
      newVaultName,
      convertToOnepass,
    });
  },

  changeMasterSecurity(params: {
    newPassword: string;
    keyfileMode: KeyfileMode;
    existingKeyfilePath?: string | null;
    newKeyfileSavePath?: string | null;
    enableHello: boolean;
  }): Promise<VaultStatusInfo> {
    return invoke<VaultStatusInfo>("vault_change_master_security", {
      newPassword: params.newPassword,
      keyfileMode: params.keyfileMode,
      existingKeyfilePath: params.existingKeyfilePath ?? null,
      newKeyfileSavePath: params.newKeyfileSavePath ?? null,
      enableHello: params.enableHello,
    });
  },

  previewImport(params: {
    filePath: string;
    sourcePassword?: string | null;
    sourceKeyfile?: string | null;
  }): Promise<ImportPreviewResult> {
    return invoke<ImportPreviewResult>("vault_preview_import", {
      filePath: params.filePath,
      sourcePassword: params.sourcePassword ?? null,
      sourceKeyfile: params.sourceKeyfile ?? null,
    });
  },

  applyImport(
    incomingEntries: VaultEntry[],
    conflictMode: ImportConflictMode,
  ): Promise<ImportApplyResult> {
    return invoke<ImportApplyResult>("vault_apply_import", {
      incomingEntries,
      conflictMode,
    });
  },

  touchActivity(): Promise<void> {
    return invoke<void>("vault_touch_activity");
  },

  checkHelloAvailable(): Promise<boolean> {
    return invoke<boolean>("vault_check_hello_available");
  },

  getBrowserBridgeStatus(): Promise<BrowserBridgeStatus> {
    return invoke<BrowserBridgeStatus>("browser_bridge_status");
  },

  installBrowserBridge(
    customExtensionId?: string | null,
  ): Promise<BrowserBridgeStatus> {
    return invoke<BrowserBridgeStatus>("install_browser_bridge", {
      customExtensionId: customExtensionId ?? null,
    });
  },

  uninstallBrowserBridge(): Promise<BrowserBridgeStatus> {
    return invoke<BrowserBridgeStatus>("uninstall_browser_bridge");
  },
};
