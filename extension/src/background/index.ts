import {
  getApi,
  getOpenWindowCount,
  queryActiveTab,
  sendNativeRequest,
  sendTabMessage,
  sessionClear,
  sessionGet,
  sessionSet,
  setBadgeBackgroundColor,
  setBadgeText,
  storageGet,
  storageSet,
} from "../shared/browserApi";
import {
  assertPasskeyCredential,
  createPasskeyCredential,
  resolveAndValidateRpId,
} from "../shared/fido2";
import {
  DEFAULT_GENERATOR_CONFIG,
  generatePasswordFromConfig,
  normalizeGeneratorConfig,
} from "../shared/passwordGenerator";
import { scanEntriesForBreaches } from "../shared/passwordSecurity";
import type {
  ExtensionStatePayload,
  ExtMessage,
  NativeHostRequest,
  NativeHostResponse,
} from "../shared/protocol";
import type {
  AutoLockTimeout,
  ExtensionEntry,
  ExtensionPrefs,
  GeneratorConfig,
  PendingSave,
  VaultStatus,
} from "../shared/types";
import {
  deriveSiteName,
  extractHostname,
  isDomainBlocked,
  isHttpUrl,
  matchEntryToUrl,
} from "../shared/uriMatch";
import {
  aesGcmDecryptString,
  aesGcmEncryptString,
  type EncryptedVaultBlob,
  generateRawDataKeyB64,
  unwrapDataKeyWithSecret,
  type WrappedDataKey,
  wrapDataKeyWithSecret,
} from "../shared/vaultCrypto";

const STORAGE_KEYS = {
  prefs: "onepass_prefs",
  genConfig: "onepass_gen_config",
  localEntries: "onepass_local_entries",
  localVaultEnc: "onepass_local_vault_enc",
  localKeyPinWrapped: "onepass_local_key_pin",
  localKeyMasterWrapped: "onepass_local_key_master",
  localKeyDefault: "onepass_local_key_default",
  localUnlocked: "onepass_local_unlocked",
  pendingSave: "onepass_pending_save",
  pendingUpserts: "onepass_pending_upserts",
  pendingDeletes: "onepass_pending_deletes",
  knownDesktopIds: "onepass_known_desktop_ids",
  pinHash: "onepass_pin_hash",
  masterHash: "onepass_master_hash",
} as const;

const SESSION_KEYS = {
  dataKey: "onepass_session_data_key",
} as const;

const AUTO_LOCK_ALARM = "onepass_auto_lock";
const DESKTOP_SYNC_ALARM = "onepass_desktop_sync";
const PREFS_SCHEMA_VERSION = 2;

const DEFAULT_PREFS: ExtensionPrefs = {
  prefsSchemaVersion: PREFS_SCHEMA_VERSION,
  theme: "system",
  defaultUriMatch: "base",
  autofillOnPageLoad: false,
  inlineFieldMenu: true,
  showSavePrompt: true,
  enablePasskeys: true,
  autoLockTimeout: "15m",
  clearClipboardSeconds: 30,
  bridgeMode: "auto",
  blockedDomains: [],
  customFolders: ["Personal", "Development"],
  desktopSyncPath: "~/OnePass/vault.onepass",
};

function makeRequestId(): string {
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(`onepass_ext_v1:${input}`);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function normalizeEntry(raw: Partial<ExtensionEntry>): ExtensionEntry {
  return {
    id: raw.id || `ext_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    entryType: raw.entryType ?? "password",
    name: raw.name ?? "",
    url: raw.url ?? "",
    additionalUrls: Array.isArray(raw.additionalUrls)
      ? raw.additionalUrls.filter((u) => typeof u === "string" && u.trim())
      : undefined,
    uriMatch: raw.uriMatch ?? "default",
    folder: raw.folder || undefined,
    favorite: Boolean(raw.favorite),
    email: raw.email ?? "",
    password: raw.password ?? "",
    has2fa: Boolean(raw.totpSecret?.trim() || raw.has2fa),
    totpSecret: raw.totpSecret?.trim() || undefined,
    leaked: Boolean(raw.leaked),
    cardNetwork: raw.cardNetwork,
    cardHolder: raw.cardHolder,
    cardNumber: raw.cardNumber,
    cardExpMonth: raw.cardExpMonth,
    cardExpYear: raw.cardExpYear,
    cardCvv: raw.cardCvv,
    cardPin: raw.cardPin,
    noteContent: raw.noteContent,
    keyValue: raw.keyValue,
    passkey: raw.passkey,
    phone: raw.phone,
    address: raw.address,
    city: raw.city,
    postalCode: raw.postalCode,
    country: raw.country,
    createdAt: raw.createdAt || new Date().toISOString(),
    updatedAt: raw.updatedAt || new Date().toISOString(),
  };
}

async function getPrefs(): Promise<ExtensionPrefs> {
  const data = await storageGet<Record<string, unknown>>(STORAGE_KEYS.prefs);
  const raw = (data[STORAGE_KEYS.prefs] ?? {}) as Partial<ExtensionPrefs>;
  const needsUpgrade = (raw.prefsSchemaVersion ?? 1) < PREFS_SCHEMA_VERSION;
  const resolvedBridge =
    needsUpgrade && (!raw.bridgeMode || raw.bridgeMode === "local")
      ? "auto"
      : raw.bridgeMode ?? DEFAULT_PREFS.bridgeMode;

  const merged: ExtensionPrefs = {
    ...DEFAULT_PREFS,
    ...raw,
    prefsSchemaVersion: PREFS_SCHEMA_VERSION,
    bridgeMode: resolvedBridge,
    blockedDomains: Array.isArray(raw.blockedDomains)
      ? raw.blockedDomains
      : DEFAULT_PREFS.blockedDomains,
    customFolders: Array.isArray(raw.customFolders)
      ? raw.customFolders.filter((f): f is string => typeof f === "string")
      : DEFAULT_PREFS.customFolders,
  };

  if (needsUpgrade && data[STORAGE_KEYS.prefs]) {
    await storageSet({ [STORAGE_KEYS.prefs]: merged });
  }
  return merged;
}

async function getGeneratorConfig(): Promise<GeneratorConfig> {
  const data = await storageGet<Record<string, unknown>>(STORAGE_KEYS.genConfig);
  return normalizeGeneratorConfig(
    (data[STORAGE_KEYS.genConfig] as Partial<GeneratorConfig>) ??
      DEFAULT_GENERATOR_CONFIG,
  );
}

async function ensureActiveSessionKey(): Promise<string> {
  const sess = await sessionGet<Record<string, unknown>>(SESSION_KEYS.dataKey);
  if (typeof sess[SESSION_KEYS.dataKey] === "string" && sess[SESSION_KEYS.dataKey]) {
    return sess[SESSION_KEYS.dataKey] as string;
  }
  const disk = await storageGet<Record<string, unknown>>([
    STORAGE_KEYS.localKeyDefault,
    STORAGE_KEYS.localKeyPinWrapped,
    STORAGE_KEYS.localKeyMasterWrapped,
  ]);
  if (typeof disk[STORAGE_KEYS.localKeyDefault] === "string" && disk[STORAGE_KEYS.localKeyDefault]) {
    const k = disk[STORAGE_KEYS.localKeyDefault] as string;
    await sessionSet({ [SESSION_KEYS.dataKey]: k });
    return k;
  }
  const fresh = generateRawDataKeyB64();
  await sessionSet({ [SESSION_KEYS.dataKey]: fresh });
  if (!disk[STORAGE_KEYS.localKeyPinWrapped] && !disk[STORAGE_KEYS.localKeyMasterWrapped]) {
    await storageSet({ [STORAGE_KEYS.localKeyDefault]: fresh });
  }
  return fresh;
}

async function getLocalEntries(): Promise<ExtensionEntry[]> {
  const data = await storageGet<Record<string, unknown>>([
    STORAGE_KEYS.localEntries,
    STORAGE_KEYS.localVaultEnc,
    STORAGE_KEYS.localKeyDefault,
    STORAGE_KEYS.pinHash,
    STORAGE_KEYS.masterHash,
  ]);

  // Migrate any legacy plaintext entries into AES-256-GCM storage immediately
  const legacyRaw = data[STORAGE_KEYS.localEntries];
  if (Array.isArray(legacyRaw)) {
    const normalized = legacyRaw.map((item) =>
      normalizeEntry(item as Partial<ExtensionEntry>),
    );
    await setLocalEntries(normalized);
    await storageSet({ [STORAGE_KEYS.localEntries]: null });
    return normalized;
  }

  const encBlob = data[STORAGE_KEYS.localVaultEnc] as
    | EncryptedVaultBlob
    | undefined
    | null;
  if (!encBlob || !encBlob.ctB64 || !encBlob.ivB64) {
    return [];
  }

  const sess = await sessionGet<Record<string, unknown>>(SESSION_KEYS.dataKey);
  let rawKey =
    typeof sess[SESSION_KEYS.dataKey] === "string"
      ? (sess[SESSION_KEYS.dataKey] as string)
      : "";

  if (!rawKey) {
    const hasSecret =
      typeof data[STORAGE_KEYS.pinHash] === "string" ||
      typeof data[STORAGE_KEYS.masterHash] === "string";
    if (
      !hasSecret &&
      typeof data[STORAGE_KEYS.localKeyDefault] === "string" &&
      data[STORAGE_KEYS.localKeyDefault]
    ) {
      rawKey = data[STORAGE_KEYS.localKeyDefault] as string;
      await sessionSet({ [SESSION_KEYS.dataKey]: rawKey });
    } else {
      return [];
    }
  }

  try {
    const json = await aesGcmDecryptString(encBlob, rawKey);
    const parsed = JSON.parse(json) as Partial<ExtensionEntry>[];
    return Array.isArray(parsed) ? parsed.map((item) => normalizeEntry(item)) : [];
  } catch {
    return [];
  }
}

async function setLocalEntries(entries: ExtensionEntry[]): Promise<void> {
  const normalized = entries.map((e) => normalizeEntry(e));
  const rawKey = await ensureActiveSessionKey();
  const encBlob = await aesGcmEncryptString(JSON.stringify(normalized), rawKey);
  await storageSet({
    [STORAGE_KEYS.localVaultEnc]: encBlob,
    [STORAGE_KEYS.localEntries]: null,
  });
}

interface SyncQueueState {
  pendingUpserts: string[];
  pendingDeletes: string[];
  knownDesktopIds: string[];
}

async function getSyncQueue(): Promise<SyncQueueState> {
  const data = await storageGet<Record<string, unknown>>([
    STORAGE_KEYS.pendingUpserts,
    STORAGE_KEYS.pendingDeletes,
    STORAGE_KEYS.knownDesktopIds,
  ]);
  const asList = (v: unknown) =>
    Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : [];
  return {
    pendingUpserts: asList(data[STORAGE_KEYS.pendingUpserts]),
    pendingDeletes: asList(data[STORAGE_KEYS.pendingDeletes]),
    knownDesktopIds: asList(data[STORAGE_KEYS.knownDesktopIds]),
  };
}

async function saveSyncQueue(queue: SyncQueueState): Promise<void> {
  await storageSet({
    [STORAGE_KEYS.pendingUpserts]: Array.from(new Set(queue.pendingUpserts)),
    [STORAGE_KEYS.pendingDeletes]: Array.from(new Set(queue.pendingDeletes)),
    [STORAGE_KEYS.knownDesktopIds]: Array.from(new Set(queue.knownDesktopIds)),
  });
}

function isOfflineNativeError(err: unknown): boolean {
  const msg = (
    err instanceof Error ? err.message : typeof err === "string" ? err : ""
  ).toLowerCase();
  return (
    msg.includes("desktop_offline") ||
    msg.includes("specified native messaging host not found") ||
    msg.includes("not found") ||
    msg.includes("not registered") ||
    msg.includes("exited") ||
    msg.includes("disconnected") ||
    msg.includes("forbidden")
  );
}

function entrySyncSignature(entry: ExtensionEntry): string {
  if (entry.entryType === "passkey" && entry.passkey?.credentialId) {
    return `passkey:${entry.passkey.credentialId}`;
  }
  const host = extractHostname(entry.url || "");
  return `${entry.entryType}|${host}|${entry.name.trim().toLowerCase()}|${entry.email.trim().toLowerCase()}|${entry.password}|${entry.totpSecret ?? ""}|${entry.cardNumber ?? ""}`;
}

async function getAuthMeta(): Promise<{
  pinHash: string | null;
  masterHash: string | null;
  unlocked: boolean;
}> {
  const [data, sess] = await Promise.all([
    storageGet<Record<string, unknown>>([
      STORAGE_KEYS.pinHash,
      STORAGE_KEYS.masterHash,
      STORAGE_KEYS.localUnlocked,
      STORAGE_KEYS.localVaultEnc,
    ]),
    sessionGet<Record<string, unknown>>(SESSION_KEYS.dataKey),
  ]);
  const pinHash =
    typeof data[STORAGE_KEYS.pinHash] === "string"
      ? (data[STORAGE_KEYS.pinHash] as string)
      : null;
  const masterHash =
    typeof data[STORAGE_KEYS.masterHash] === "string"
      ? (data[STORAGE_KEYS.masterHash] as string)
      : null;
  const hasLockSecret = Boolean(pinHash || masterHash);
  const hasSessionKey =
    typeof sess[SESSION_KEYS.dataKey] === "string" &&
    Boolean(sess[SESSION_KEYS.dataKey]);
  const hasEncVault = Boolean(data[STORAGE_KEYS.localVaultEnc]);

  const unlocked =
    data[STORAGE_KEYS.localUnlocked] !== false &&
    (!hasLockSecret || !hasEncVault || hasSessionKey);

  return {
    pinHash,
    masterHash,
    unlocked,
  };
}

async function lockExtensionSession(prefs: ExtensionPrefs): Promise<void> {
  await sessionClear();
  await storageSet({ [STORAGE_KEYS.localUnlocked]: false });
  if (prefs.bridgeMode === "native" || prefs.bridgeMode === "auto") {
    await callNative({ id: makeRequestId(), action: "lock" }).catch(() => null);
  }
  await refreshActiveTabBadge();
}

async function scheduleAutoLock(timeout: AutoLockTimeout): Promise<void> {
  const api = getApi();
  if (!api.alarms) return;
  try {
    await api.alarms.clear(AUTO_LOCK_ALARM);
    const mins: number | null =
      timeout === "immediately"
        ? 0.25
        : timeout === "1m"
          ? 1
          : timeout === "5m"
            ? 5
            : timeout === "10m"
              ? 10
              : timeout === "15m"
                ? 15
                : null;
    if (mins !== null) {
      api.alarms.create(AUTO_LOCK_ALARM, { delayInMinutes: mins });
    }
  } catch {
    /* ignore */
  }
}

async function getPendingSave(): Promise<PendingSave | null> {
  const data = await storageGet<Record<string, unknown>>(
    STORAGE_KEYS.pendingSave,
  );
  const item = data[STORAGE_KEYS.pendingSave] as PendingSave | null | undefined;
  if (!item) return null;
  if (Date.now() - item.capturedAt > 10 * 60 * 1000) {
    await storageSet({ [STORAGE_KEYS.pendingSave]: null });
    return null;
  }
  return item;
}

async function callNative(req: NativeHostRequest): Promise<NativeHostResponse> {
  return sendNativeRequest<NativeHostResponse>(req);
}

interface DesktopProbeResult {
  online: boolean;
  status?: VaultStatus;
  error?: string;
}

async function probeDesktopStatus(): Promise<DesktopProbeResult> {
  try {
    const resp = await callNative({ id: makeRequestId(), action: "status" });
    if (resp?.ok && resp.status) {
      return { online: true, status: resp.status };
    }
    return {
      online: false,
      error: resp?.error || "Desktop host returned an error.",
    };
  } catch (err) {
    return {
      online: false,
      error:
        err instanceof Error
          ? err.message
          : "OnePass Desktop host unavailable.",
    };
  }
}

let activeReconcilePromise: Promise<DesktopProbeResult & { synced?: boolean }> | null =
  null;

async function reconcileAutoVault(
  prefs: ExtensionPrefs,
): Promise<DesktopProbeResult & { synced?: boolean }> {
  if (activeReconcilePromise) {
    return activeReconcilePromise;
  }
  activeReconcilePromise = (async () => {
    const probe = await probeDesktopStatus();
    if (!probe.online || !probe.status) {
      return probe;
    }
    if (!probe.status.vaultExists || !probe.status.unlocked) {
      return probe;
    }

    const listResp = await callNative({
      id: makeRequestId(),
      action: "list_entries",
    });
    if (!listResp?.ok || !Array.isArray(listResp.entries)) {
      return probe;
    }

    const desktopEntries = listResp.entries.map((e) => normalizeEntry(e));
    const desktopById = new Map<string, ExtensionEntry>(
      desktopEntries.map((e) => [e.id, e]),
    );
    const desktopSigs = new Set<string>(
      desktopEntries.map((e) => entrySyncSignature(e)),
    );

    const [localEntries, queue] = await Promise.all([
      getLocalEntries(),
      getSyncQueue(),
    ]);
    const pendingUpsertSet = new Set(queue.pendingUpserts);
    const pendingDeleteSet = new Set(queue.pendingDeletes);
    const knownDesktopSet = new Set(queue.knownDesktopIds);

    // 1. Flush offline deletions to Desktop
    const remainingDeletes: string[] = [];
    for (const delId of pendingDeleteSet) {
      if (pendingUpsertSet.has(delId)) continue;
      if (desktopById.has(delId)) {
        const delResp = await callNative({
          id: makeRequestId(),
          action: "delete_entry",
          entryId: delId,
        }).catch(() => null);
        if (delResp?.ok) {
          desktopById.delete(delId);
        } else {
          remainingDeletes.push(delId);
        }
      }
    }

    // 2. Push locally created or edited offline items to Desktop
    const remainingUpserts: string[] = [];
    for (const localEntry of localEntries) {
      const hasPendingEdit = pendingUpsertSet.has(localEntry.id);
      const isUnsyncedStandalone =
        !desktopById.has(localEntry.id) &&
        !knownDesktopSet.has(localEntry.id) &&
        !desktopSigs.has(entrySyncSignature(localEntry));

      if (!hasPendingEdit && !isUnsyncedStandalone) {
        continue;
      }

      if (hasPendingEdit && desktopById.has(localEntry.id)) {
        const deskEntry = desktopById.get(localEntry.id)!;
        const localTs = Date.parse(localEntry.updatedAt || "") || 0;
        const deskTs = Date.parse(deskEntry.updatedAt || "") || 0;
        if (deskTs > localTs) {
          continue;
        }
      }

      const saveResp = await callNative({
        id: makeRequestId(),
        action: "save_entry",
        entry: localEntry,
      }).catch(() => null);
      if (saveResp?.ok && saveResp.entry) {
        const norm = normalizeEntry(saveResp.entry);
        desktopById.set(norm.id, norm);
        desktopSigs.add(entrySyncSignature(norm));
      } else {
        remainingUpserts.push(localEntry.id);
      }
    }

    // 3. Mirror merged Desktop vault back into AES-256-GCM encrypted cache
    const mergedEntries = Array.from(desktopById.values());
    await setLocalEntries(mergedEntries);
    await storageSet({
      [STORAGE_KEYS.localUnlocked]: true,
      [STORAGE_KEYS.prefs]: {
        ...prefs,
        lastSyncedAt: new Date().toISOString(),
      },
    });
    await saveSyncQueue({
      pendingUpserts: remainingUpserts,
      pendingDeletes: remainingDeletes,
      knownDesktopIds: mergedEntries.map((e) => e.id),
    });

    return {
      online: true,
      synced: true,
      status: {
        ...probe.status,
        entryCount: mergedEntries.length,
        pendingSyncCount: remainingUpserts.length + remainingDeletes.length,
      },
    };
  })().finally(() => {
    activeReconcilePromise = null;
  });
  return activeReconcilePromise;
}

async function getVaultStatus(prefs: ExtensionPrefs): Promise<VaultStatus> {
  const [auth, entries, queue] = await Promise.all([
    getAuthMeta(),
    getLocalEntries(),
    getSyncQueue(),
  ]);
  const pendingSyncCount =
    queue.pendingUpserts.length + queue.pendingDeletes.length;

  if (prefs.bridgeMode === "native") {
    const probe = await probeDesktopStatus();
    if (probe.online && probe.status) {
      return {
        ...probe.status,
        mode: "native",
        nativeConnected: true,
        pendingSyncCount: 0,
      };
    }
    return {
      mode: "native",
      nativeConnected: false,
      unlocked: false,
      vaultName: "OnePass Vault",
      entryCount: 0,
      pinEnabled: Boolean(auth.pinHash),
      hasMasterPassword: true,
      lastError:
        probe.error ||
        "OnePass Desktop is offline or Native Messaging Host is not registered.",
    };
  }

  if (prefs.bridgeMode === "auto") {
    const syncedProbe = await reconcileAutoVault(prefs);
    if (
      syncedProbe.online &&
      syncedProbe.status &&
      syncedProbe.status.vaultExists !== false
    ) {
      return {
        ...syncedProbe.status,
        mode: "auto",
        nativeConnected: true,
        pendingSyncCount: syncedProbe.status.pendingSyncCount ?? 0,
      };
    }
    return {
      mode: "auto",
      nativeConnected: false,
      unlocked: auth.unlocked,
      vaultExists: false,
      vaultName: "Standalone Vault",
      entryCount: entries.length,
      pinEnabled: Boolean(auth.pinHash),
      hasMasterPassword: Boolean(auth.masterHash),
      pendingSyncCount,
      lastError:
        syncedProbe.error && !isOfflineNativeError(syncedProbe.error)
          ? syncedProbe.error
          : undefined,
    };
  }

  return {
    mode: "local",
    nativeConnected: false,
    unlocked: auth.unlocked,
    vaultName: "Browser Vault",
    entryCount: entries.length,
    pinEnabled: Boolean(auth.pinHash),
    hasMasterPassword: Boolean(auth.masterHash),
    pendingSyncCount,
  };
}

async function getAllEntries(prefs: ExtensionPrefs): Promise<ExtensionEntry[]> {
  if (prefs.bridgeMode === "native") {
    try {
      const resp = await callNative({
        id: makeRequestId(),
        action: "list_entries",
      });
      return resp?.ok && Array.isArray(resp.entries)
        ? resp.entries.map((e) => normalizeEntry(e))
        : [];
    } catch {
      return [];
    }
  }

  if (prefs.bridgeMode === "auto") {
    const syncedProbe = await reconcileAutoVault(prefs);
    if (
      syncedProbe.online &&
      syncedProbe.status &&
      syncedProbe.status.vaultExists !== false
    ) {
      if (!syncedProbe.status.unlocked) return [];
      return getLocalEntries();
    }
  }

  const auth = await getAuthMeta();
  if (!auth.unlocked) return [];
  return getLocalEntries();
}

async function queryMatchingLogins(
  url: string,
  prefs: ExtensionPrefs,
): Promise<ExtensionEntry[]> {
  if (!isHttpUrl(url) || isDomainBlocked(url, prefs.blockedDomains)) {
    return [];
  }

  if (prefs.bridgeMode === "native") {
    try {
      const resp = await callNative({
        id: makeRequestId(),
        action: "query_logins",
        url,
      });
      return resp?.ok && Array.isArray(resp.entries)
        ? resp.entries.map((e) => normalizeEntry(e))
        : [];
    } catch {
      return [];
    }
  }

  const entries = await getAllEntries(prefs);
  return entries
    .filter((entry) => matchEntryToUrl(entry, url, prefs.defaultUriMatch))
    .sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)));
}

async function updateBadgeForTab(tabId?: number, url?: string): Promise<void> {
  if (tabId === undefined) return;
  const prefs = await getPrefs();
  const status = await getVaultStatus(prefs);

  if (!status.unlocked) {
    await setBadgeBackgroundColor("#52525b", tabId);
    await setBadgeText("!", tabId);
    return;
  }

  if (!url || !isHttpUrl(url)) {
    await setBadgeText("", tabId);
    return;
  }

  const matches = await queryMatchingLogins(url, prefs);
  if (matches.length > 0) {
    await setBadgeBackgroundColor("#175ddc", tabId);
    await setBadgeText(String(matches.length), tabId);
  } else {
    await setBadgeText("", tabId);
  }
}

async function refreshActiveTabBadge(): Promise<void> {
  const tab = await queryActiveTab();
  if (tab?.id !== undefined) {
    await updateBadgeForTab(tab.id, tab.url);
  }
}

async function saveEntry(
  input: Omit<ExtensionEntry, "id" | "updatedAt" | "createdAt"> & { id?: string },
  prefs: ExtensionPrefs,
): Promise<ExtensionEntry> {
  if (prefs.bridgeMode === "native") {
    const resp = await callNative({
      id: makeRequestId(),
      action: "save_entry",
      entry: input,
    });
    if (!resp?.ok || !resp.entry) {
      throw new Error(resp?.error || "Failed to save entry to OnePass Desktop.");
    }
    await refreshActiveTabBadge();
    return normalizeEntry(resp.entry);
  }

  const entries = await getLocalEntries();
  const now = new Date().toISOString();
  const existingIdx = input.id
    ? entries.findIndex((e) => e.id === input.id)
    : -1;

  let localSaved: ExtensionEntry;
  if (existingIdx >= 0) {
    localSaved = normalizeEntry({
      ...entries[existingIdx],
      ...input,
      id: entries[existingIdx].id,
      createdAt: entries[existingIdx].createdAt || now,
      updatedAt: now,
    });
    entries[existingIdx] = localSaved;
  } else {
    localSaved = normalizeEntry({
      ...input,
      createdAt: now,
      updatedAt: now,
    });
    entries.unshift(localSaved);
  }

  await setLocalEntries(entries);

  if (prefs.bridgeMode === "auto") {
    const queue = await getSyncQueue();
    try {
      const resp = await callNative({
        id: makeRequestId(),
        action: "save_entry",
        entry: localSaved,
      });
      if (resp?.ok && resp.entry) {
        const canonical = normalizeEntry(resp.entry);
        const refreshed = entries.map((item) =>
          item.id === localSaved.id ? canonical : item,
        );
        await setLocalEntries(refreshed);
        await saveSyncQueue({
          pendingUpserts: queue.pendingUpserts.filter(
            (id) => id !== localSaved.id && id !== canonical.id,
          ),
          pendingDeletes: queue.pendingDeletes.filter(
            (id) => id !== localSaved.id && id !== canonical.id,
          ),
          knownDesktopIds: [...queue.knownDesktopIds, canonical.id],
        });
        await refreshActiveTabBadge();
        return canonical;
      }
    } catch {
      /* Queue offline change until Desktop comes online */
    }
    await saveSyncQueue({
      pendingUpserts: [...queue.pendingUpserts, localSaved.id],
      pendingDeletes: queue.pendingDeletes.filter((id) => id !== localSaved.id),
      knownDesktopIds: queue.knownDesktopIds,
    });
  }

  await refreshActiveTabBadge();
  return localSaved;
}

async function deleteEntry(id: string, prefs: ExtensionPrefs): Promise<void> {
  if (prefs.bridgeMode === "native") {
    const resp = await callNative({
      id: makeRequestId(),
      action: "delete_entry",
      entryId: id,
    });
    if (!resp?.ok) {
      throw new Error(resp?.error || "Failed to delete entry.");
    }
    await refreshActiveTabBadge();
    return;
  }

  const entries = await getLocalEntries();
  const next = entries.filter((e) => e.id !== id);
  await setLocalEntries(next);

  if (prefs.bridgeMode === "auto") {
    const queue = await getSyncQueue();
    let deletedOnDesktop = false;
    try {
      const resp = await callNative({
        id: makeRequestId(),
        action: "delete_entry",
        entryId: id,
      });
      deletedOnDesktop = Boolean(resp?.ok);
    } catch {
      deletedOnDesktop = false;
    }
    await saveSyncQueue({
      pendingUpserts: queue.pendingUpserts.filter((pid) => pid !== id),
      pendingDeletes: deletedOnDesktop
        ? queue.pendingDeletes.filter((pid) => pid !== id)
        : queue.knownDesktopIds.includes(id)
          ? [...queue.pendingDeletes, id]
          : queue.pendingDeletes,
      knownDesktopIds: deletedOnDesktop
        ? queue.knownDesktopIds.filter((kid) => kid !== id)
        : queue.knownDesktopIds,
    });
  }

  await refreshActiveTabBadge();
}

async function handleMessage(
  msg: ExtMessage,
  sender: chrome.runtime.MessageSender,
): Promise<unknown> {
  const prefs = await getPrefs();

  switch (msg.type) {
    case "GET_STATE": {
      const activeTab = msg.url ? null : await queryActiveTab();
      const targetUrl = msg.url ?? activeTab?.url ?? "";
      const [status, generatorConfig, matches, pendingSave] = await Promise.all([
        getVaultStatus(prefs),
        getGeneratorConfig(),
        queryMatchingLogins(targetUrl, prefs),
        getPendingSave(),
      ]);
      if (status.unlocked) {
        void scheduleAutoLock(prefs.autoLockTimeout);
      }
      const payload: ExtensionStatePayload = {
        status,
        prefs,
        generatorConfig,
        matches,
        pendingSave,
      };
      return payload;
    }

    case "QUERY_LOGINS": {
      const targetUrl = msg.url || sender.tab?.url || "";
      const [status, matches] = await Promise.all([
        getVaultStatus(prefs),
        queryMatchingLogins(targetUrl, prefs),
      ]);
      return {
        unlocked: status.unlocked,
        inlineFieldMenu: prefs.inlineFieldMenu,
        autofillOnPageLoad: prefs.autofillOnPageLoad,
        matches,
      };
    }

    case "GET_ALL_ENTRIES": {
      const entries = await getAllEntries(prefs);
      return { entries };
    }

    case "SAVE_ENTRY": {
      const saved = await saveEntry(msg.entry, prefs);
      return { ok: true, entry: saved };
    }

    case "DELETE_ENTRY": {
      await deleteEntry(msg.id, prefs);
      return { ok: true };
    }

    case "TOGGLE_FAVORITE": {
      const entries = await getAllEntries(prefs);
      const target = entries.find((e) => e.id === msg.id);
      if (target) {
        await saveEntry(
          {
            ...target,
            favorite: !target.favorite,
          },
          prefs,
        );
      }
      return { ok: true };
    }

    case "ADD_FOLDER": {
      const clean = msg.folder.trim();
      if (!clean) return { ok: false };
      if (!prefs.customFolders.some((f) => f.toLowerCase() === clean.toLowerCase())) {
        const nextPrefs: ExtensionPrefs = {
          ...prefs,
          customFolders: [...prefs.customFolders, clean],
        };
        await storageSet({ [STORAGE_KEYS.prefs]: nextPrefs });
      }
      return { ok: true };
    }

    case "DELETE_FOLDER": {
      const target = msg.folder.trim().toLowerCase();
      if (!target) return { ok: false };
      const nextPrefs: ExtensionPrefs = {
        ...prefs,
        customFolders: prefs.customFolders.filter(
          (f) => f.toLowerCase() !== target,
        ),
      };
      await storageSet({ [STORAGE_KEYS.prefs]: nextPrefs });

      const entries = await getAllEntries(nextPrefs);
      const affected = entries.filter(
        (e) => (e.folder ?? "").trim().toLowerCase() === target,
      );
      for (const entry of affected) {
        await saveEntry({ ...entry, folder: undefined }, nextPrefs);
      }
      await refreshActiveTabBadge();
      return { ok: true };
    }

    case "LOCK_VAULT": {
      await lockExtensionSession(prefs);
      return { ok: true };
    }

    case "UNLOCK_VAULT": {
      const unlockLocalWithSecret = async (
        mode: "pin" | "password",
        secret: string,
      ): Promise<string | null> => {
        const auth = await getAuthMeta();
        if (mode === "pin" && auth.pinHash) {
          const candidate = await sha256Hex(secret);
          if (candidate !== auth.pinHash) {
            return "Incorrect PIN.";
          }
        } else if (mode === "password" && auth.masterHash) {
          const candidate = await sha256Hex(secret);
          if (candidate !== auth.masterHash) {
            return "Incorrect master password.";
          }
        }
        const wrapData = await storageGet<Record<string, unknown>>([
          STORAGE_KEYS.localKeyPinWrapped,
          STORAGE_KEYS.localKeyMasterWrapped,
        ]);
        const wrapped =
          (mode === "pin"
            ? wrapData[STORAGE_KEYS.localKeyPinWrapped]
            : wrapData[STORAGE_KEYS.localKeyMasterWrapped]) as
            | WrappedDataKey
            | undefined;
        if (wrapped && secret) {
          try {
            const rawKey = await unwrapDataKeyWithSecret(wrapped, secret);
            await sessionSet({ [SESSION_KEYS.dataKey]: rawKey });
          } catch {
            return mode === "pin" ? "Incorrect PIN." : "Incorrect password.";
          }
        } else {
          await ensureActiveSessionKey();
        }
        await storageSet({ [STORAGE_KEYS.localUnlocked]: true });
        await scheduleAutoLock(prefs.autoLockTimeout);
        return null;
      };

      if (prefs.bridgeMode === "native") {
        const resp = await callNative({
          id: makeRequestId(),
          action: "unlock",
          masterPassword: msg.mode === "password" ? msg.secret : undefined,
          pin: msg.mode === "pin" ? msg.secret : undefined,
        });
        if (!resp?.ok) {
          return { ok: false, error: resp?.error || "Unlock failed." };
        }
      } else if (prefs.bridgeMode === "auto") {
        const probe = await probeDesktopStatus();
        if (probe.online && probe.status?.vaultExists !== false) {
          const resp = await callNative({
            id: makeRequestId(),
            action: "unlock",
            masterPassword: msg.mode === "password" ? msg.secret : undefined,
            pin: msg.mode === "pin" ? msg.secret : undefined,
          });
          if (!resp?.ok) {
            return { ok: false, error: resp?.error || "Unlock failed." };
          }
          await ensureActiveSessionKey();
          await reconcileAutoVault(prefs);
        } else {
          const err = await unlockLocalWithSecret(msg.mode, msg.secret ?? "");
          if (err) return { ok: false, error: err };
        }
      } else {
        const err = await unlockLocalWithSecret(msg.mode, msg.secret ?? "");
        if (err) return { ok: false, error: err };
      }
      await refreshActiveTabBadge();
      return { ok: true };
    }

    case "SET_AUTH_SECRETS": {
      const existingEntries = await getLocalEntries();
      const rawKey = await ensureActiveSessionKey();
      const auth = await getAuthMeta();
      const updates: Record<string, unknown> = {};

      let hasPin = Boolean(auth.pinHash);
      let hasMaster = Boolean(auth.masterHash);

      if (msg.clearPin) {
        updates[STORAGE_KEYS.pinHash] = null;
        updates[STORAGE_KEYS.localKeyPinWrapped] = null;
        hasPin = false;
      } else if (msg.pin && msg.pin.trim().length > 0) {
        const cleanPin = msg.pin.trim();
        updates[STORAGE_KEYS.pinHash] = await sha256Hex(cleanPin);
        updates[STORAGE_KEYS.localKeyPinWrapped] = await wrapDataKeyWithSecret(
          rawKey,
          cleanPin,
        );
        hasPin = true;
      }

      if (msg.clearMasterPassword) {
        updates[STORAGE_KEYS.masterHash] = null;
        updates[STORAGE_KEYS.localKeyMasterWrapped] = null;
        hasMaster = false;
      } else if (msg.masterPassword && msg.masterPassword.trim().length > 0) {
        updates[STORAGE_KEYS.masterHash] = await sha256Hex(msg.masterPassword);
        updates[STORAGE_KEYS.localKeyMasterWrapped] = await wrapDataKeyWithSecret(
          rawKey,
          msg.masterPassword,
        );
        hasMaster = true;
      }

      updates[STORAGE_KEYS.localKeyDefault] =
        hasPin || hasMaster ? null : rawKey;
      await storageSet(updates);
      await setLocalEntries(existingEntries);
      return { ok: true };
    }

    case "PING_NATIVE": {
      try {
        const resp = await callNative({ id: makeRequestId(), action: "status" });
        return {
          ok: Boolean(resp?.ok),
          status: resp?.status,
          error: resp?.error,
        };
      } catch (err) {
        return {
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : "OnePass Desktop Native Messaging Host not found.",
        };
      }
    }

    case "SYNC_NOW": {
      if (prefs.bridgeMode === "auto") {
        const synced = await reconcileAutoVault(prefs);
        if (synced.online && synced.synced && synced.status) {
          return {
            ok: true,
            count: synced.status.entryCount,
            message: `Synced ${synced.status.entryCount} items with OnePass Desktop`,
          };
        }
        if (synced.online && synced.status && !synced.status.unlocked) {
          return {
            ok: false,
            error: "OnePass Desktop is locked. Unlock it to sync.",
          };
        }
        const entries = await getLocalEntries();
        return {
          ok: true,
          count: entries.length,
          message: `Desktop offline — ${entries.length} items ready standalone`,
        };
      }
      if (prefs.bridgeMode === "native") {
        try {
          const resp = await callNative({ id: makeRequestId(), action: "list_entries" });
          if (resp?.ok) {
            const nextPrefs: ExtensionPrefs = {
              ...prefs,
              lastSyncedAt: new Date().toISOString(),
            };
            await storageSet({ [STORAGE_KEYS.prefs]: nextPrefs });
            return {
              ok: true,
              count: resp.entries?.length ?? 0,
              message: `Synced ${resp.entries?.length ?? 0} items with ${prefs.desktopSyncPath}`,
            };
          }
          return { ok: false, error: resp?.error || "Desktop host sync failed." };
        } catch (err) {
          return {
            ok: false,
            error:
              err instanceof Error
                ? err.message
                : "Desktop host not registered. Switch to Smart Sync or Browser Only.",
          };
        }
      }
      const entries = await getLocalEntries();
      const nextPrefs: ExtensionPrefs = {
        ...prefs,
        lastSyncedAt: new Date().toISOString(),
      };
      await storageSet({ [STORAGE_KEYS.prefs]: nextPrefs });
      return {
        ok: true,
        count: entries.length,
        message: `Local snapshot verified (${entries.length} items)`,
      };
    }

    case "SAVE_PREFS": {
      const next: ExtensionPrefs = { ...prefs, ...msg.prefs };
      await storageSet({ [STORAGE_KEYS.prefs]: next });
      await scheduleAutoLock(next.autoLockTimeout);
      await refreshActiveTabBadge();
      return { ok: true, prefs: next };
    }

    case "RESET_SETTINGS": {
      await storageSet({
        [STORAGE_KEYS.prefs]: DEFAULT_PREFS,
        [STORAGE_KEYS.genConfig]: DEFAULT_GENERATOR_CONFIG,
      });
      await scheduleAutoLock(DEFAULT_PREFS.autoLockTimeout);
      return { ok: true, prefs: DEFAULT_PREFS };
    }

    case "IMPORT_ENTRIES": {
      const current = await getLocalEntries();
      const incoming = msg.entries.map((e) => normalizeEntry(e));
      const merged = [...incoming, ...current];
      await setLocalEntries(merged);
      if (prefs.bridgeMode !== "local") {
        const queue = await getSyncQueue();
        await saveSyncQueue({
          ...queue,
          pendingUpserts: [
            ...queue.pendingUpserts,
            ...incoming.map((e) => e.id),
          ],
        });
        await reconcileAutoVault(prefs);
      }
      await refreshActiveTabBadge();
      return { ok: true, imported: incoming.length };
    }

    case "SCAN_BREACHES": {
      const entries = await getAllEntries(prefs);
      const { entries: scanned, leakedCount } =
        await scanEntriesForBreaches(entries);
      if (prefs.bridgeMode !== "native") {
        await setLocalEntries(scanned);
      }
      const nextPrefs: ExtensionPrefs = {
        ...prefs,
        lastBreachScanAt: new Date().toISOString(),
      };
      await storageSet({ [STORAGE_KEYS.prefs]: nextPrefs });
      return {
        ok: true,
        leakedCount,
        scannedCount: scanned.length,
        lastBreachScanAt: nextPrefs.lastBreachScanAt,
      };
    }

    case "SAVE_GENERATOR_CONFIG": {
      const normalized = normalizeGeneratorConfig(msg.config);
      await storageSet({ [STORAGE_KEYS.genConfig]: normalized });
      return { ok: true, config: normalized };
    }

    case "CAPTURE_PENDING_SAVE": {
      if (!prefs.showSavePrompt || !isHttpUrl(msg.url)) {
        return { ok: false };
      }
      if (isDomainBlocked(msg.url, prefs.blockedDomains)) {
        return { ok: false };
      }

      const existing = await queryMatchingLogins(msg.url, prefs);
      const exactMatch = existing.find(
        (e) =>
          e.email.toLowerCase() === msg.email.toLowerCase() &&
          e.password === msg.password,
      );
      if (exactMatch) {
        return { ok: false, reason: "already_saved" };
      }

      const sameUser = existing.find(
        (e) => e.email.toLowerCase() === msg.email.toLowerCase(),
      );

      const pending: PendingSave = {
        id: `pending_${Date.now()}`,
        url: msg.url,
        origin: extractHostname(msg.url),
        name: sameUser?.name || deriveSiteName(msg.url),
        email: msg.email,
        password: msg.password,
        existingEntryId: sameUser?.id,
        capturedAt: Date.now(),
      };
      await storageSet({ [STORAGE_KEYS.pendingSave]: pending });

      if (sender.tab?.id !== undefined) {
        await sendTabMessage(sender.tab.id, {
          type: "SHOW_SAVE_BANNER",
          pending,
        });
      }
      return { ok: true, pending };
    }

    case "GET_PENDING_SAVE": {
      const pending = await getPendingSave();
      if (!pending) return { pending: null };
      const host = extractHostname(msg.url);
      if (host && pending.origin && host !== pending.origin && !host.endsWith(`.${pending.origin}`) && !pending.origin.endsWith(`.${host}`)) {
        return { pending: null };
      }
      return { pending };
    }

    case "DISMISS_PENDING_SAVE": {
      await storageSet({ [STORAGE_KEYS.pendingSave]: null });
      return { ok: true };
    }

    case "COMMIT_PENDING_SAVE": {
      const pending = await getPendingSave();
      if (!pending || pending.id !== msg.id) {
        return { ok: false, error: "Pending login expired." };
      }
      const existingList = pending.existingEntryId
        ? await getAllEntries(prefs)
        : [];
      const sameHost = existingList.find((e) => e.id === pending.existingEntryId);
      const entry = await saveEntry(
        {
          id: pending.existingEntryId,
          entryType: sameHost?.entryType ?? "password",
          name: msg.name?.trim() || pending.name,
          url: pending.url,
          email: pending.email,
          password: pending.password,
          has2fa: sameHost?.has2fa ?? false,
          totpSecret: sameHost?.totpSecret,
        },
        prefs,
      );
      await storageSet({ [STORAGE_KEYS.pendingSave]: null });
      return { ok: true, entry };
    }

    case "AUTOFILL_ACTIVE_TAB": {
      const targetTabId =
        msg.tabId !== undefined ? msg.tabId : (await queryActiveTab())?.id;
      if (targetTabId === undefined) return { ok: false };
      await sendTabMessage(targetTabId, {
        type: "AUTOFILL_ENTRY",
        entry: msg.entry,
      });
      return { ok: true };
    }

    case "FILL_GENERATED_PASSWORD": {
      const targetTabId =
        msg.tabId !== undefined ? msg.tabId : (await queryActiveTab())?.id;
      if (targetTabId === undefined) return { ok: false };
      await sendTabMessage(targetTabId, {
        type: "FILL_PASSWORD",
        password: msg.password,
      });
      return { ok: true };
    }

    case "SCHEDULE_CLIPBOARD_CLEAR": {
      const api = getApi();
      if (prefs.clearClipboardSeconds > 0 && api.alarms) {
        api.alarms.create("onepass_clear_clipboard", {
          delayInMinutes: Math.max(0.5, prefs.clearClipboardSeconds / 60),
        });
      }
      return { ok: true };
    }

    case "FIDO2_GET_PREFS": {
      const status = await getVaultStatus(prefs);
      return {
        enablePasskeys: prefs.enablePasskeys,
        unlocked: status.unlocked,
      };
    }

    case "FIDO2_CREATE_CREDENTIAL": {
      const status = await getVaultStatus(prefs);
      if (!status.unlocked) {
        return { ok: false, error: "Vault is locked." };
      }
      const entries = await getAllEntries(prefs);
      const excludeIds = new Set(
        (msg.request.excludeCredentials ?? []).map((c) => c.id),
      );
      const rpId = resolveAndValidateRpId(msg.request.rp?.id, msg.origin);
      const duplicate = entries.find(
        (e) =>
          e.entryType === "passkey" &&
          e.passkey &&
          e.passkey.rpId.toLowerCase() === rpId &&
          excludeIds.has(e.passkey.credentialId),
      );
      if (duplicate) {
        return {
          ok: false,
          error:
            "InvalidStateError: A passkey for this account already exists in OnePass.",
        };
      }

      const { result, stored } = await createPasskeyCredential(
        msg.request,
        msg.origin,
        msg.sameOriginWithAncestors,
      );

      await saveEntry(
        {
          entryType: "passkey",
          name: stored.rpName || stored.rpId,
          url: msg.origin,
          email: stored.userName || stored.userDisplayName,
          password: "",
          has2fa: false,
          passkey: stored,
        },
        prefs,
      );

      return { ok: true, result };
    }

    case "FIDO2_QUERY_PASSKEYS": {
      const status = await getVaultStatus(prefs);
      if (!status.unlocked) {
        return { unlocked: false, rpId: "", entries: [] };
      }
      let rpId = "";
      try {
        rpId = resolveAndValidateRpId(msg.request.rpId, msg.origin);
      } catch {
        return { unlocked: true, rpId: "", entries: [] };
      }

      const entries = await getAllEntries(prefs);
      const allowedIds = new Set(
        (msg.request.allowedCredentials ?? []).map((c) => c.id),
      );
      const matches = entries.filter((e) => {
        if (e.entryType !== "passkey" || !e.passkey) return false;
        if (e.passkey.rpId.toLowerCase() !== rpId) return false;
        if (allowedIds.size > 0 && !allowedIds.has(e.passkey.credentialId)) {
          return false;
        }
        return true;
      });
      return { unlocked: true, rpId, entries: matches };
    }

    case "FIDO2_ASSERT_CREDENTIAL": {
      const status = await getVaultStatus(prefs);
      if (!status.unlocked) {
        return { ok: false, error: "Vault is locked." };
      }
      const entries = await getAllEntries(prefs);
      const idx = entries.findIndex(
        (e) =>
          e.entryType === "passkey" &&
          e.passkey?.credentialId === msg.credentialId,
      );
      if (idx < 0 || !entries[idx].passkey) {
        return { ok: false, error: "Passkey not found." };
      }

      const { result, nextCounter } = await assertPasskeyCredential(
        entries[idx].passkey!,
        msg.request,
        msg.origin,
        msg.sameOriginWithAncestors,
      );

      await saveEntry(
        {
          ...entries[idx],
          passkey: {
            ...entries[idx].passkey!,
            counter: nextCounter,
          },
        },
        prefs,
      );

      return { ok: true, result };
    }

    default:
      return { ok: false, error: "Unknown message type" };
  }
}

function registerListeners(): void {
  const api = getApi();

  try {
    api.alarms?.create(DESKTOP_SYNC_ALARM, { periodInMinutes: 1 });
  } catch {
    /* ignore */
  }

  api.runtime.onStartup?.addListener(() => {
    void getPrefs().then(async (p) => {
      if (p.autoLockTimeout === "close" || p.autoLockTimeout === "immediately") {
        await lockExtensionSession(p);
      } else if (p.bridgeMode === "auto") {
        await reconcileAutoVault(p);
      }
      await refreshActiveTabBadge();
    });
  });

  api.windows?.onRemoved?.addListener(() => {
    void (async () => {
      const openCount = await getOpenWindowCount();
      if (openCount === 0) {
        const p = await getPrefs();
        if (
          p.autoLockTimeout === "close" ||
          p.autoLockTimeout === "immediately"
        ) {
          await lockExtensionSession(p);
        }
      }
    })();
  });

  api.runtime.onInstalled.addListener(() => {
    try {
      api.contextMenus?.removeAll(() => {
        api.contextMenus?.create({
          id: "onepass-autofill",
          title: "OnePass: Autofill matching login",
          contexts: ["editable", "page"],
        });
        api.contextMenus?.create({
          id: "onepass-generate",
          title: "OnePass: Generate strong password",
          contexts: ["editable"],
        });
      });
    } catch {
      /* contextMenus optional */
    }
    void getPrefs().then(async (p) => {
      if (p.bridgeMode === "auto") {
        await reconcileAutoVault(p);
      }
      await refreshActiveTabBadge();
    });
  });

  api.alarms?.onAlarm.addListener((alarm) => {
    if (alarm.name === AUTO_LOCK_ALARM) {
      void getPrefs().then((p) => lockExtensionSession(p));
    } else if (alarm.name === DESKTOP_SYNC_ALARM) {
      void getPrefs().then(async (p) => {
        if (p.bridgeMode === "auto") {
          const res = await reconcileAutoVault(p);
          if (res.synced) {
            await refreshActiveTabBadge();
          }
        }
      });
    }
  });

  api.contextMenus?.onClicked.addListener(async (info, tab) => {
    if (tab?.id === undefined || !tab.url) return;
    const prefs = await getPrefs();

    if (info.menuItemId === "onepass-autofill") {
      const matches = await queryMatchingLogins(tab.url, prefs);
      if (matches[0]) {
        await sendTabMessage(tab.id, {
          type: "AUTOFILL_ENTRY",
          entry: matches[0],
        });
      }
    } else if (info.menuItemId === "onepass-generate") {
      const cfg = await getGeneratorConfig();
      const pw = generatePasswordFromConfig(cfg);
      await sendTabMessage(tab.id, {
        type: "FILL_PASSWORD",
        password: pw,
      });
    }
  });

  api.tabs.onActivated.addListener(async ({ tabId }) => {
    try {
      const tab = await api.tabs.get(tabId);
      await updateBadgeForTab(tabId, tab?.url);
    } catch {
      /* ignore */
    }
  });

  api.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.url || changeInfo.status === "complete") {
      void updateBadgeForTab(tabId, changeInfo.url ?? tab.url);
    }
  });

  api.runtime.onMessage.addListener((message, sender, sendResponse) => {
    handleMessage(message as ExtMessage, sender)
      .then((res) => sendResponse(res))
      .catch((err) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    return true;
  });
}

registerListeners();
