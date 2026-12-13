import { Component, type ReactNode, useCallback, useEffect, useState } from "react";
import { getApi, queryActiveTab, sendRuntimeMessage } from "../shared/browserApi";
import { DEFAULT_GENERATOR_CONFIG } from "../shared/passwordGenerator";
import type { ExtensionStatePayload } from "../shared/protocol";
import type {
  EntryType,
  ExtensionEntry,
  ExtensionPrefs,
  GeneratorConfig,
  PendingSave,
  ThemePreference,
  VaultStatus,
} from "../shared/types";
import { extractHostname, isHttpUrl } from "../shared/uriMatch";
import { AddEditView } from "./components/AddEditView";
import { GenerateView } from "./components/GenerateView";
import { PasswordsView } from "./components/PasswordsView";
import { SettingsView } from "./components/SettingsView";
import { StatusView } from "./components/StatusView";
import { UnlockView } from "./components/UnlockView";
import { ViewDetailsView } from "./components/ViewDetailsView";
import {
  ExternalLinkIcon,
  LockIcon,
  NavGenerateIcon,
  NavPasswordsIcon,
  NavSettingsIcon,
  NavStatusIcon,
  ShieldIcon,
} from "./icons";

type MainTab = "passwords" | "status" | "generate" | "settings";
type SubRoute =
  | { kind: "none" }
  | { kind: "view"; entry: ExtensionEntry }
  | { kind: "add"; entryType: EntryType; initialEntry: ExtensionEntry | null };

function applyTheme(pref: ThemePreference): "light" | "dark" {
  const prefersDark =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-color-scheme: dark)").matches;
  const resolved =
    pref === "system" ? (prefersDark ? "dark" : "light") : pref;
  document.documentElement.setAttribute("data-theme", resolved);
  return resolved;
}

class PopupErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="app-shell" style={{ padding: 20, gap: 12 }}>
          <div style={{ fontWeight: 700, fontSize: 15, color: "var(--error)" }}>
            OnePass encountered a display error
          </div>
          <div className="muted" style={{ wordBreak: "break-word" }}>
            {this.state.error.message}
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => window.location.reload()}
          >
            Reload Extension View
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  return (
    <PopupErrorBoundary>
      <AppContent />
    </PopupErrorBoundary>
  );
}

function AppContent() {
  const [tab, setTab] = useState<MainTab>("passwords");
  const [subRoute, setSubRoute] = useState<SubRoute>({ kind: "none" });
  const [statusInSub, setStatusInSub] = useState(false);
  const [settingsInSub, setSettingsInSub] = useState(false);
  const [activeUrl, setActiveUrl] = useState("");
  const [sourceTabId, setSourceTabId] = useState<number | undefined>(undefined);
  const [isFullTab] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get("mode") === "tab";
  });
  const [status, setStatus] = useState<VaultStatus | null>(null);
  const [prefs, setPrefs] = useState<ExtensionPrefs | null>(null);
  const [genConfig, setGenConfig] = useState<GeneratorConfig>(
    DEFAULT_GENERATOR_CONFIG,
  );
  const [matches, setMatches] = useState<ExtensionEntry[]>([]);
  const [allEntries, setAllEntries] = useState<ExtensionEntry[]>([]);
  const [pendingSave, setPendingSave] = useState<PendingSave | null>(null);
  const [toast, setToast] = useState("");

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? "" : curr));
    }, 1800);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("full-tab", isFullTab);
  }, [isFullTab]);

  const refreshState = useCallback(async (knownUrl?: string) => {
    let pageUrl = knownUrl;
    if (pageUrl === undefined) {
      const params = new URLSearchParams(window.location.search);
      const paramUrl = params.get("sourceUrl");
      const paramTabId = params.get("sourceTabId");
      if (paramTabId && /^\d+$/.test(paramTabId)) {
        setSourceTabId(Number(paramTabId));
      }
      if (isFullTab && paramUrl) {
        pageUrl = paramUrl;
        setActiveUrl(pageUrl);
      } else {
        const currentTab = await queryActiveTab();
        pageUrl = currentTab?.url ?? "";
        setActiveUrl(pageUrl);
        if (currentTab?.id !== undefined) {
          setSourceTabId(currentTab.id);
        }
      }
    }

    const state = await sendRuntimeMessage<ExtensionStatePayload>({
      type: "GET_STATE",
      url: pageUrl,
    });
    setStatus(state.status);
    setPrefs(state.prefs);
    setGenConfig(state.generatorConfig);
    setMatches(state.matches);
    setPendingSave(state.pendingSave);
    applyTheme(state.prefs.theme);

    if (state.status.unlocked) {
      const listResp = await sendRuntimeMessage<{ entries: ExtensionEntry[] }>({
        type: "GET_ALL_ENTRIES",
      });
      const list = listResp.entries ?? [];
      setAllEntries(list);
      setSubRoute((curr) => {
        if (curr.kind !== "view") return curr;
        const fresh = list.find((e) => e.id === curr.entry.id);
        return fresh ? { kind: "view", entry: fresh } : { kind: "none" };
      });
    } else {
      setAllEntries([]);
      setSubRoute({ kind: "none" });
    }
  }, [isFullTab]);

  useEffect(() => {
    void refreshState();
  }, [refreshState]);

  const handleCopy = useCallback(
    async (value: string, label: string, isSecret = false) => {
      await navigator.clipboard.writeText(value);
      if (isSecret) {
        void sendRuntimeMessage({ type: "SCHEDULE_CLIPBOARD_CLEAR" });
      }
      showToast(`${label} copied`);
    },
    [showToast],
  );

  const handleAutofill = useCallback(
    async (entry: ExtensionEntry) => {
      await sendRuntimeMessage({
        type: "AUTOFILL_ACTIVE_TAB",
        entry,
        tabId: sourceTabId,
      });
      showToast(`Autofilled ${entry.name}`);
      if (!isFullTab) {
        window.close();
      }
    },
    [showToast, sourceTabId, isFullTab],
  );

  const openInNewWindow = useCallback(async () => {
    const api = getApi();
    const urlObj = new URL(api.runtime.getURL("popup.html"));
    urlObj.searchParams.set("mode", "tab");
    if (activeUrl && isHttpUrl(activeUrl)) {
      urlObj.searchParams.set("sourceUrl", activeUrl);
    }
    if (sourceTabId !== undefined) {
      urlObj.searchParams.set("sourceTabId", String(sourceTabId));
    }
    const targetUrl = urlObj.toString();
    if (api.windows?.create) {
      await api.windows.create({
        url: targetUrl,
        type: "popup",
        width: 476,
        height: 650,
        focused: true,
      });
    } else {
      await api.tabs.create({ url: targetUrl });
    }
    if (!isFullTab) {
      window.close();
    }
  }, [activeUrl, sourceTabId, isFullTab]);

  const handleSavePrefs = async (patch: Partial<ExtensionPrefs>) => {
    const resp = await sendRuntimeMessage<{
      ok: boolean;
      prefs: ExtensionPrefs;
    }>({
      type: "SAVE_PREFS",
      prefs: patch,
    });
    if (resp?.prefs) {
      setPrefs(resp.prefs);
      applyTheme(resp.prefs.theme);
      await refreshState(activeUrl);
    }
  };

  if (!status || !prefs) {
    return (
      <div className="app-shell">
        <div
          style={{
            flex: 1,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "var(--on-surface-variant)",
          }}
        >
          Loading OnePass...
        </div>
      </div>
    );
  }

  if (!status.unlocked) {
    return (
      <UnlockView
        status={status}
        theme={prefs.theme}
        isFullTab={isFullTab}
        onToggleTheme={() => {
          const curr = applyTheme(prefs.theme);
          void handleSavePrefs({ theme: curr === "dark" ? "light" : "dark" });
        }}
        onOpenNewTab={() => void openInNewWindow()}
        onUnlock={async (mode, secret) => {
          const resp = await sendRuntimeMessage<{
            ok: boolean;
            error?: string;
          }>({
            type: "UNLOCK_VAULT",
            mode,
            secret,
          });
          if (!resp.ok) return resp.error || "Unable to unlock vault.";
          await refreshState(activeUrl);
          return null;
        }}
      />
    );
  }

  if (subRoute.kind === "add") {
    return (
      <AddEditView
        initialEntry={subRoute.initialEntry}
        initialType={subRoute.entryType}
        activeUrl={activeUrl}
        allEntries={allEntries}
        folders={prefs.customFolders}
        genConfig={genConfig}
        defaultUriMatch={prefs.defaultUriMatch}
        onCancel={() => {
          if (subRoute.initialEntry) {
            setSubRoute({ kind: "view", entry: subRoute.initialEntry });
          } else {
            setSubRoute({ kind: "none" });
          }
        }}
        onAddFolder={async (folder) => {
          await sendRuntimeMessage({ type: "ADD_FOLDER", folder });
          await refreshState(activeUrl);
        }}
        onSave={async (entry) => {
          const resp = await sendRuntimeMessage<{
            ok: boolean;
            entry?: ExtensionEntry;
            error?: string;
          }>({
            type: "SAVE_ENTRY",
            entry,
          });
          if (!resp?.ok || !resp.entry) {
            throw new Error(
              resp?.error || "Unable to save item. Check vault connection.",
            );
          }
          await refreshState(activeUrl);
          setSubRoute({ kind: "view", entry: resp.entry });
          showToast("Entry saved to OnePass");
        }}
        onDelete={
          subRoute.initialEntry?.id
            ? async (id) => {
                await sendRuntimeMessage({ type: "DELETE_ENTRY", id });
                setSubRoute({ kind: "none" });
                await refreshState(activeUrl);
                showToast("Item deleted");
              }
            : undefined
        }
      />
    );
  }

  const isRealSite = isHttpUrl(activeUrl);
  const activeHost = isRealSite ? extractHostname(activeUrl) : "";

  const renderBottomNav = () => (
    <nav aria-label="Extension navigation" className="bottom-nav">
      <button
        type="button"
        aria-current={tab === "passwords" ? "page" : undefined}
        className={`bottom-nav-btn ${tab === "passwords" ? "active" : ""}`}
        onClick={() => {
          setSubRoute({ kind: "none" });
          setTab("passwords");
        }}
      >
        <NavPasswordsIcon active={tab === "passwords"} />
        <span>Passwords</span>
      </button>

      <button
        type="button"
        aria-current={tab === "generate" ? "page" : undefined}
        className={`bottom-nav-btn ${tab === "generate" ? "active" : ""}`}
        onClick={() => {
          setSubRoute({ kind: "none" });
          setTab("generate");
        }}
      >
        <NavGenerateIcon active={tab === "generate"} />
        <span>Generate</span>
      </button>

      <button
        type="button"
        aria-current={tab === "status" ? "page" : undefined}
        className={`bottom-nav-btn ${tab === "status" ? "active" : ""}`}
        onClick={() => {
          setSubRoute({ kind: "none" });
          setTab("status");
        }}
      >
        <NavStatusIcon active={tab === "status"} />
        <span>Status</span>
      </button>

      <button
        type="button"
        aria-current={tab === "settings" ? "page" : undefined}
        className={`bottom-nav-btn ${tab === "settings" ? "active" : ""}`}
        onClick={() => {
          setSubRoute({ kind: "none" });
          setTab("settings");
        }}
      >
        <NavSettingsIcon active={tab === "settings"} />
        <span>Settings</span>
      </button>
    </nav>
  );

  if (subRoute.kind === "view") {
    return (
      <div className="app-shell">
        <ViewDetailsView
          entry={subRoute.entry}
          allEntries={allEntries}
          onBack={() => setSubRoute({ kind: "none" })}
          onEdit={(entry) =>
            setSubRoute({
              kind: "add",
              entryType: entry.entryType,
              initialEntry: entry,
            })
          }
          onDelete={async (id) => {
            await sendRuntimeMessage({ type: "DELETE_ENTRY", id });
            setSubRoute({ kind: "none" });
            await refreshState(activeUrl);
            showToast("Item deleted");
          }}
          onToggleFavorite={async (id) => {
            await sendRuntimeMessage({ type: "TOGGLE_FAVORITE", id });
            await refreshState(activeUrl);
          }}
          onAutofill={(entry) => void handleAutofill(entry)}
          onCopy={handleCopy}
        />
        {toast && <div className="toast-pill">{toast}</div>}
      </div>
    );
  }

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand-row">
          <span className="brand-badge">
            <ShieldIcon size={15} />
          </span>
          <span className="brand-name">OnePass</span>
        </div>

        <div className="header-right">
          <span
            className="pill-badge"
            title={
              status.nativeConnected
                ? "Synced with OnePass Desktop"
                : status.pendingSyncCount
                  ? `Standalone (${status.pendingSyncCount} waiting for Desktop sync)`
                  : activeHost || "Standalone Browser Cache"
            }
          >
            <span className="pill-dot" />
            <span>
              {activeHost ||
                (status.nativeConnected ? "Desktop Sync" : "Standalone")}
            </span>
          </span>
          <button
            type="button"
            className="icon-square-btn"
            aria-label="Lock extension"
            title="Lock vault"
            onClick={async () => {
              await sendRuntimeMessage({ type: "LOCK_VAULT" });
              await refreshState(activeUrl);
            }}
          >
            <LockIcon size={14} />
          </button>
          {!isFullTab && (
            <button
              type="button"
              className="icon-square-btn"
              aria-label="Pop out in new window"
              title="Pop out in new window"
              onClick={() => void openInNewWindow()}
            >
              <ExternalLinkIcon size={14} />
            </button>
          )}
        </div>
      </header>

      {tab === "passwords" && (
        <PasswordsView
          activeUrl={activeUrl}
          matches={matches}
          entries={allEntries}
          folders={prefs.customFolders}
          pendingSave={pendingSave}
          onAutofill={(entry) => void handleAutofill(entry)}
          onOpenEntry={(entry) => setSubRoute({ kind: "view", entry })}
          onEditEntry={(entry) =>
            setSubRoute({
              kind: "add",
              entryType: entry.entryType,
              initialEntry: entry,
            })
          }
          onCreateEntry={(entryType) =>
            setSubRoute({ kind: "add", entryType, initialEntry: null })
          }
          onToggleFavorite={async (id) => {
            await sendRuntimeMessage({ type: "TOGGLE_FAVORITE", id });
            await refreshState(activeUrl);
          }}
          onCloneEntry={async (entry) => {
            const { id: _oldId, createdAt: _c, updatedAt: _u, ...rest } = entry;
            const resp = await sendRuntimeMessage<{
              ok: boolean;
              entry?: ExtensionEntry;
              error?: string;
            }>({
              type: "SAVE_ENTRY",
              entry: {
                ...rest,
                name: `${entry.name || "Untitled"} (Copy)`,
                favorite: false,
              },
            });
            if (!resp?.ok) {
              showToast(resp?.error || "Unable to duplicate item");
              return;
            }
            await refreshState(activeUrl);
            showToast("Item duplicated");
          }}
          onDeleteEntry={async (id) => {
            await sendRuntimeMessage({ type: "DELETE_ENTRY", id });
            await refreshState(activeUrl);
            showToast("Item deleted");
          }}
          onCreateFolder={async (folder) => {
            await sendRuntimeMessage({ type: "ADD_FOLDER", folder });
            await refreshState(activeUrl);
            showToast(`Folder "${folder}" created`);
          }}
          onDeleteFolder={async (folder) => {
            await sendRuntimeMessage({ type: "DELETE_FOLDER", folder });
            await refreshState(activeUrl);
            showToast(`Folder "${folder}" deleted`);
          }}
          onCommitPending={async (id) => {
            await sendRuntimeMessage({ type: "COMMIT_PENDING_SAVE", id });
            await refreshState(activeUrl);
            showToast("Saved login");
          }}
          onDismissPending={async (id) => {
            await sendRuntimeMessage({ type: "DISMISS_PENDING_SAVE", id });
            await refreshState(activeUrl);
          }}
          onCopy={handleCopy}
        />
      )}

      {tab === "status" && (
        <StatusView
          entries={allEntries}
          lastBreachScanAt={prefs.lastBreachScanAt}
          onSubViewChange={setStatusInSub}
          onOpenEntry={(entry) => setSubRoute({ kind: "view", entry })}
          onGoToAdd={() =>
            setSubRoute({
              kind: "add",
              entryType: "password",
              initialEntry: null,
            })
          }
          onScanBreaches={async () => {
            const resp = await sendRuntimeMessage<{
              ok: boolean;
              leakedCount?: number;
              error?: string;
            }>({ type: "SCAN_BREACHES" });
            if (!resp?.ok) {
              throw new Error(resp?.error || "Breach scan failed.");
            }
            await refreshState(activeUrl);
            const leaked = resp.leakedCount ?? 0;
            showToast(
              leaked === 0
                ? "Breach scan complete: 0 leaks found"
                : `Found ${leaked} breached password${leaked === 1 ? "" : "s"}`,
            );
            return { leakedCount: leaked };
          }}
        />
      )}

      {tab === "generate" && (
        <GenerateView
          config={genConfig}
          onSaveConfig={async (next) => {
            setGenConfig(next);
            await sendRuntimeMessage({
              type: "SAVE_GENERATOR_CONFIG",
              config: next,
            });
          }}
          onCopy={handleCopy}
        />
      )}

      {tab === "settings" && (
        <SettingsView
          status={status}
          prefs={prefs}
          entries={allEntries}
          onSubViewChange={setSettingsInSub}
          onSavePrefs={handleSavePrefs}
          onResetSettings={async () => {
            await sendRuntimeMessage({ type: "RESET_SETTINGS" });
            await refreshState(activeUrl);
            showToast("Settings reset to defaults");
          }}
          onLock={async () => {
            await sendRuntimeMessage({ type: "LOCK_VAULT" });
            await refreshState(activeUrl);
          }}
          onImportEntries={async (incoming) => {
            const resp = await sendRuntimeMessage<{
              ok: boolean;
              imported?: number;
            }>({ type: "IMPORT_ENTRIES", entries: incoming });
            await refreshState(activeUrl);
            showToast(`Imported ${resp.imported ?? incoming.length} items`);
          }}
          onRefreshStatus={() => refreshState(activeUrl)}
          onNotify={showToast}
        />
      )}

      {toast && <div className="toast-pill">{toast}</div>}
      {!(
        (tab === "status" && statusInSub) ||
        (tab === "settings" && settingsInSub)
      ) && renderBottomNav()}
    </div>
  );
}
