export type ThemePreference = "dark" | "light" | "system";
export type CornerStyle = "rounded" | "sharp";

export type MainNavView = "home" | "passwords" | "security" | "generate" | "settings";
export type NavIconId = "home" | "passwords" | "security" | "generate";

export interface NavItemMeta {
  id: MainNavView;
  label: string;
  subtitle: string;
  icon: NavIconId;
  keywords: string;
}

export interface AppSettings {
  theme: ThemePreference;
  cornerStyle: CornerStyle;
  alwaysOnTop: boolean;
  sidebarDefaultCollapsed: boolean;
}

export type NewEntryType =
  | "password"
  | "passkey"
  | "totp"
  | "card"
  | "note"
  | "key"
  | "about";

export type CardNetwork = "RuPay" | "Mastercard" | "Visa" | "Amex";

export type EntryStrength = "Strong" | "Fair" | "Weak";

export type CustomFieldType = "text" | "hidden" | "checkbox" | "linked";

export interface CustomFieldItem {
  id: string;
  type: CustomFieldType;
  label: string;
  value: string;
  checked?: boolean;
}

export interface PasswordHistoryItem {
  password: string;
  updatedAt: string;
}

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

export type UriMatchMode =
  | "default"
  | "base"
  | "host"
  | "startsWith"
  | "exact"
  | "never";

export interface VaultEntry {
  id: string;
  entryType: NewEntryType;
  name: string;
  url: string;
  additionalUrls?: string[];
  uriMatch?: UriMatchMode;
  autofillOnLoad?: "default" | "yes" | "no";
  folder?: string;
  favorite?: boolean;
  repromptMaster?: boolean;
  customFields?: CustomFieldItem[];
  email: string;
  password: string;
  strength: EntryStrength;
  strengthPct: number;
  status: string;
  leaked: boolean;
  leakCount?: number;
  leakCheckedAt?: string;
  reused?: boolean;
  has2fa: boolean;
  totp: string;
  totpSecret: string;
  passkeyDevice?: string;
  cardNetwork?: CardNetwork;
  cardHolder?: string;
  cardNumber?: string;
  cardExpiry?: string;
  cardExpMonth?: string;
  cardExpYear?: string;
  cardCvv?: string;
  cardPin?: string;
  noteContent?: string;
  keyValue?: string;
  phone?: string;
  address?: string;
  city?: string;
  postalCode?: string;
  country?: string;
  notes: string[];
  createdAt?: string;
  updatedAt?: string;
  passwordUpdatedAt?: string;
  passwordHistory?: PasswordHistoryItem[];
}

export interface VaultUiPrefs {
  vaultPath: string;
  runInTray: boolean;
  offlineLeakMonitoring: boolean;
  autoLockTimeout: "1m" | "5m" | "10m" | "15m" | "minimize" | "never";
  timeoutAction: "lock" | "logout";
  clearClipboard: "30s" | "60s" | "5m" | "off";
  unlockBiometrics: boolean;
  unlockPin: boolean;
  requireMasterOnRestart: boolean;
  fingerprintPhrase: string;
  autofillSuggestions: boolean;
  autofillIdentities: boolean;
  autofillCards: boolean;
  autofillSshKeys: boolean;
  autofillOnPageLoad: boolean;
  copyTotpAutomatically: boolean;
  defaultUriMatch: "base" | "host" | "startsWith" | "exact" | "never";
  blockedDomains: string[];
  compactMode: boolean;
  showAnimations: boolean;
  showWebsiteIcons: boolean;
  showQuickCopyInList: boolean;
  showAtRiskNotifications: boolean;
  customFolders?: string[];
  learnedSites?: Record<string, string>;
  learnedEmails?: string[];
  lastBackupAt?: string;
  lastBreachScanAt?: string;
  generatorConfig?: GeneratorConfig;
  pinSeal?: {
    pubKeyB64: string;
    encPrivB64: string;
    encPrivNonceB64: string;
    pinSaltB64: string;
  } | null;
  showExtensionPrompt?: boolean;
}

export type VaultSessionState =
  | "loading"
  | "needs_setup"
  | "locked"
  | "pin_locked"
  | "unlocked";
export type KeyfileMode = "none" | "composite" | "standalone";
export type ImportConflictMode = "skip" | "keep_both" | "overwrite";

export interface VaultStatusInfo {
  state: Exclude<VaultSessionState, "loading">;
  vaultPath: string | null;
  vaultName: string | null;
  defaultVaultDir: string;
  keyfileMode: KeyfileMode;
  suggestedKeyfilePath: string | null;
  detectedKeyfiles: string[];
  detectedVaults: string[];
  hasQuickUnlock: boolean;
  hasPinUnlock: boolean;
  hasPinConfigured?: boolean;
  helloAvailable: boolean;
  entryCount: number | null;
  updatedAt: string | null;
  kdfSummary: string | null;
}

export interface UnlockedVaultBundle {
  status: VaultStatusInfo;
  entries: VaultEntry[];
  prefs: VaultUiPrefs;
}

export interface CreateVaultRequest {
  vaultName: string;
  targetDir?: string | null;
  password: string;
  keyfileMode: KeyfileMode;
  keyfileSavePath?: string | null;
  enableHello: boolean;
  initialEntries?: VaultEntry[];
}

export interface ImportPreviewResult {
  detectedFormat: string;
  sourceLabel: string;
  totalParsed: number;
  passwordCount: number;
  cardCount: number;
  noteCount: number;
  identityCount: number;
  totp_count?: number;
  totpCount: number;
  entries: VaultEntry[];
  warnings: string[];
}

export interface ImportApplyResult {
  added: number;
  skipped: number;
  updated: number;
  entries: VaultEntry[];
}

export interface BrowserBridgeStatus {
  installed: boolean;
  chromeRegistered: boolean;
  edgeRegistered: boolean;
  firefoxRegistered: boolean;
  nmhBinaryFound: boolean;
  nmhBinaryPath: string;
  chromeManifestPath: string;
  firefoxManifestPath: string;
  allowedOrigins: string[];
}
