export type ThemePreference = "dark" | "light" | "system";

export type EntryType =
  | "password"
  | "passkey"
  | "totp"
  | "card"
  | "note"
  | "key"
  | "about";

export interface PasskeyCredentialData {
  credentialId: string;
  rpId: string;
  rpName: string;
  userHandle: string;
  userName: string;
  userDisplayName: string;
  publicKeySpki: string;
  privateKeyJwk: JsonWebKey;
  counter: number;
  transports: string[];
  createdAt: string;
}

export type CardNetwork = "Visa" | "Mastercard" | "RuPay" | "Amex";

export type EntryStrength = "Strong" | "Fair" | "Weak";

export type UriMatchMode =
  | "default"
  | "base"
  | "host"
  | "startsWith"
  | "exact"
  | "never";

export interface GeneratorConfig {
  length: number;
  upper: boolean;
  lower: boolean;
  numbers: boolean;
  symbols: boolean;
  avoidAmbiguous: boolean;
  minNumbers: number;
  minSpecial: number;
}

export interface GeneratorHistoryItem {
  id: string;
  value: string;
  createdAt: string;
}

export interface ExtensionEntry {
  id: string;
  entryType: EntryType;
  name: string;
  url: string;
  additionalUrls?: string[];
  uriMatch?: UriMatchMode;
  folder?: string;
  favorite?: boolean;
  email: string;
  password: string;
  has2fa: boolean;
  totpSecret?: string;
  leaked?: boolean;
  leakCount?: number;
  // Card
  cardNetwork?: CardNetwork;
  cardHolder?: string;
  cardNumber?: string;
  cardExpMonth?: string;
  cardExpYear?: string;
  cardCvv?: string;
  cardPin?: string;
  // Note & Key
  noteContent?: string;
  keyValue?: string;
  // Passkey
  passkey?: PasskeyCredentialData;
  // Identity
  phone?: string;
  address?: string;
  city?: string;
  postalCode?: string;
  country?: string;
  createdAt?: string;
  updatedAt?: string;
}

export type BridgeMode = "auto" | "native" | "local";
export type AutoLockTimeout =
  | "immediately"
  | "1m"
  | "5m"
  | "10m"
  | "15m"
  | "close"
  | "never";

export interface ExtensionPrefs {
  prefsSchemaVersion?: number;
  theme: ThemePreference;
  defaultUriMatch: Exclude<UriMatchMode, "default">;
  autofillOnPageLoad: boolean;
  inlineFieldMenu: boolean;
  showSavePrompt: boolean;
  enablePasskeys: boolean;
  autoLockTimeout: AutoLockTimeout;
  clearClipboardSeconds: 0 | 30 | 60 | 300;
  bridgeMode: BridgeMode;
  blockedDomains: string[];
  customFolders: string[];
  desktopSyncPath: string;
  lastSyncedAt?: string;
  lastBreachScanAt?: string;
}

export interface VaultStatus {
  mode: BridgeMode;
  nativeConnected: boolean;
  unlocked: boolean;
  vaultExists?: boolean;
  vaultName: string;
  entryCount: number;
  pinEnabled: boolean;
  hasMasterPassword: boolean;
  pendingSyncCount?: number;
  lastError?: string;
}

export interface PendingSave {
  id: string;
  url: string;
  origin: string;
  name: string;
  email: string;
  password: string;
  existingEntryId?: string;
  capturedAt: number;
}
