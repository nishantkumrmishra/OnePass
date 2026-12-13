import type {
  Fido2CreateRequest,
  Fido2GetRequest,
} from "./fido2";
import type {
  ExtensionEntry,
  ExtensionPrefs,
  GeneratorConfig,
  PendingSave,
  VaultStatus,
} from "./types";

export type ExtMessage =
  | { type: "GET_STATE"; url?: string }
  | { type: "QUERY_LOGINS"; url: string }
  | { type: "GET_ALL_ENTRIES" }
  | {
      type: "SAVE_ENTRY";
      entry: Omit<ExtensionEntry, "id" | "updatedAt" | "createdAt"> & {
        id?: string;
      };
    }
  | { type: "DELETE_ENTRY"; id: string }
  | { type: "TOGGLE_FAVORITE"; id: string }
  | { type: "ADD_FOLDER"; folder: string }
  | { type: "DELETE_FOLDER"; folder: string }
  | { type: "LOCK_VAULT" }
  | { type: "UNLOCK_VAULT"; mode: "pin" | "password"; secret?: string }
  | { type: "SET_AUTH_SECRETS"; pin?: string; masterPassword?: string; clearPin?: boolean; clearMasterPassword?: boolean }
  | { type: "PING_NATIVE" }
  | { type: "SYNC_NOW" }
  | { type: "SAVE_PREFS"; prefs: Partial<ExtensionPrefs> }
  | { type: "RESET_SETTINGS" }
  | { type: "IMPORT_ENTRIES"; entries: ExtensionEntry[] }
  | { type: "SCAN_BREACHES" }
  | { type: "SAVE_GENERATOR_CONFIG"; config: GeneratorConfig }
  | { type: "CAPTURE_PENDING_SAVE"; url: string; email: string; password: string }
  | { type: "GET_PENDING_SAVE"; url: string }
  | { type: "DISMISS_PENDING_SAVE"; id?: string }
  | { type: "COMMIT_PENDING_SAVE"; id: string; name?: string }
  | { type: "SCHEDULE_CLIPBOARD_CLEAR" }
  | { type: "AUTOFILL_ACTIVE_TAB"; entry: ExtensionEntry; tabId?: number }
  | { type: "FILL_GENERATED_PASSWORD"; password: string; tabId?: number }
  | { type: "FIDO2_GET_PREFS" }
  | {
      type: "FIDO2_QUERY_PASSKEYS";
      request: Fido2GetRequest;
      origin: string;
    }
  | {
      type: "FIDO2_CREATE_CREDENTIAL";
      request: Fido2CreateRequest;
      origin: string;
      sameOriginWithAncestors: boolean;
    }
  | {
      type: "FIDO2_ASSERT_CREDENTIAL";
      credentialId: string;
      request: Fido2GetRequest;
      origin: string;
      sameOriginWithAncestors: boolean;
    };

export type TabCommand =
  | { type: "AUTOFILL_ENTRY"; entry: ExtensionEntry }
  | { type: "FILL_PASSWORD"; password: string }
  | { type: "SHOW_SAVE_BANNER"; pending: PendingSave };

export type NativeHostRequest =
  | { id: string; action: "status" }
  | { id: string; action: "unlock"; masterPassword?: string; pin?: string }
  | { id: string; action: "lock" }
  | { id: string; action: "query_logins"; url: string }
  | { id: string; action: "list_entries" }
  | {
      id: string;
      action: "save_entry";
      entry: Omit<ExtensionEntry, "id" | "updatedAt" | "createdAt"> & {
        id?: string;
      };
    }
  | { id: string; action: "delete_entry"; entryId: string };

export interface NativeHostResponse {
  id: string;
  ok: boolean;
  error?: string;
  status?: VaultStatus;
  entries?: ExtensionEntry[];
  entry?: ExtensionEntry;
}

export interface ExtensionStatePayload {
  status: VaultStatus;
  prefs: ExtensionPrefs;
  generatorConfig: GeneratorConfig;
  matches: ExtensionEntry[];
  pendingSave: PendingSave | null;
}
