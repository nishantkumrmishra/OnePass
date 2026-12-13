import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import GenerateView from "./components/GenerateView";
import HomeView from "./components/HomeView";
import LockScreen from "./components/LockScreen";
import OnboardingView from "./components/OnboardingView";
import PasswordsView from "./components/PasswordsView";
import SettingsView from "./components/SettingsView";
import TitleBar from "./components/TitleBar";
import {
  CheckIcon,
  CloseIcon,
  GenerateIcon,
  HomeIcon,
  KeyIcon,
  MoonIcon,
  SettingsIcon,
  ShieldCheckIcon,
  SidebarCollapseIcon,
  SunIcon,
} from "./components/WinIcons";
import { NAV_ITEMS } from "./config/appConfig";
import {
  DEFAULT_VAULT_PREFS,
  INITIAL_VAULT_ENTRIES,
} from "./data/mockVaultData";
import { isTauriRuntime, vaultClient } from "./services/vaultClient";
import {
  createGeneratorHistoryItem,
  DEFAULT_GENERATOR_CONFIG,
  generatePasswordFromConfig,
  normalizeGeneratorConfig,
} from "./utils/passwordGenerator";
import type {
  AppSettings,
  GeneratorConfig,
  GeneratorHistoryItem,
  MainNavView,
  NewEntryType,
  NavIconId,
  UnlockedVaultBundle,
  VaultEntry,
  VaultSessionState,
  VaultStatusInfo,
  VaultUiPrefs,
} from "./types";

const DEFAULT_SETTINGS: AppSettings = {
  theme: "light",
  cornerStyle: "rounded",
  alwaysOnTop: false,
  sidebarDefaultCollapsed: false,
};

const STORAGE_KEYS = {
  settings: "app_shell_settings_v1",
  sidebarCollapsed: "app_shell_sidebar_collapsed_v1",
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export default function App() {
  const isTauri = isTauriRuntime();

  const [settings, setSettings] = useState<AppSettings>(() => ({
    ...DEFAULT_SETTINGS,
    ...readJson<Partial<AppSettings>>(STORAGE_KEYS.settings, {}),
  }));
  const [systemDark, setSystemDark] = useState<boolean>(() =>
    window.matchMedia("(prefers-color-scheme: dark)").matches,
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() =>
    readJson<boolean>(
      STORAGE_KEYS.sidebarCollapsed,
      readJson<Partial<AppSettings>>(STORAGE_KEYS.settings, {})
        .sidebarDefaultCollapsed ?? false,
    ),
  );

  // Vault Session State
  const [vaultState, setVaultState] = useState<VaultSessionState>(() =>
    isTauri ? "loading" : "unlocked",
  );
  const [vaultStatus, setVaultStatus] = useState<VaultStatusInfo | null>(null);

  // Navigation History Stack
  const [navHistory, setNavHistory] = useState<MainNavView[]>(["home"]);
  const [navIndex, setNavIndex] = useState<number>(0);
  const activeNav: MainNavView = navHistory[navIndex] ?? "home";
  const [topSearchQuery, setTopSearchQuery] = useState<string>("");
  const [pendingNewEntryType, setPendingNewEntryType] =
    useState<NewEntryType | null>(null);
  const [toastState, setToastState] = useState<{
    id: number;
    msg: string;
    tone: "success" | "warning" | "info";
  } | null>(null);

  // Vault Data State (backed by Rust encrypted .onepass in Tauri)
  const [entries, setEntries] = useState<VaultEntry[]>(() =>
    isTauri ? [] : INITIAL_VAULT_ENTRIES,
  );
  const [selectedEntryId, setSelectedEntryId] = useState<string>(() =>
    isTauri ? "" : INITIAL_VAULT_ENTRIES[0].id,
  );
  const [vaultPrefs, setVaultPrefs] =
    useState<VaultUiPrefs>(DEFAULT_VAULT_PREFS);
  const vaultPrefsRef = useRef<VaultUiPrefs>(DEFAULT_VAULT_PREFS);
  const genPrefsSaveTimerRef = useRef<number | null>(null);
  const [generatedPassword, setGeneratedPassword] = useState<string>(() =>
    generatePasswordFromConfig(DEFAULT_GENERATOR_CONFIG),
  );
  const [generatorHistory, setGeneratorHistory] = useState<
    GeneratorHistoryItem[]
  >([]);
  const generatorConfig = normalizeGeneratorConfig(vaultPrefs.generatorConfig);

  const toastTimerRef = useRef<number | null>(null);
  const toastIdRef = useRef<number>(0);
  const dismissToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToastState(null);
  }, []);
  const showToast = useCallback((msg: string) => {
    const lower = msg.toLowerCase();
    const tone: "success" | "warning" | "info" =
      /(failed|cannot|unable|offline|error|exposed|empty)/.test(lower)
        ? "warning"
        : /(copied|saved|updated|moved|restored|added|locked|no breaches)/.test(
              lower,
            )
          ? "success"
          : "info";
    toastIdRef.current += 1;
    setToastState({ id: toastIdRef.current, msg, tone });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToastState(null);
    }, 2600);
  }, []);

  const resolvedTheme: "dark" | "light" =
    settings.theme === "system"
      ? systemDark
        ? "dark"
        : "light"
      : settings.theme;

  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", listener);
    return () => mq.removeEventListener("change", listener);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
    document.documentElement.classList.toggle("dark", resolvedTheme === "dark");
    document.documentElement.dataset.corners = settings.cornerStyle;
    document.documentElement.dataset.density = vaultPrefs.compactMode
      ? "compact"
      : "default";
    document.documentElement.dataset.animations = vaultPrefs.showAnimations
      ? "on"
      : "off";
  }, [
    resolvedTheme,
    settings.cornerStyle,
    vaultPrefs.compactMode,
    vaultPrefs.showAnimations,
  ]);

  const applyUnlockedBundle = useCallback((bundle: UnlockedVaultBundle) => {
    const nextGenConfig = normalizeGeneratorConfig(bundle.prefs.generatorConfig);
    vaultPrefsRef.current = bundle.prefs;
    setVaultStatus(bundle.status);
    setEntries(bundle.entries);
    setSelectedEntryId(bundle.entries[0]?.id ?? "");
    setVaultPrefs(bundle.prefs);
    setGeneratedPassword(generatePasswordFromConfig(nextGenConfig));
    setGeneratorHistory([]);
    setVaultState("unlocked");
    setNavHistory(["home"]);
    setNavIndex(0);
  }, []);

  // Load Settings + Vault Status on Mount
  useEffect(() => {
    if (!isTauri) return;
    invoke<AppSettings>("get_settings")
      .then((loaded) => {
        const merged = { ...DEFAULT_SETTINGS, ...loaded };
        setSettings(merged);
        if (
          window.localStorage.getItem(STORAGE_KEYS.sidebarCollapsed) === null
        ) {
          setSidebarCollapsed(merged.sidebarDefaultCollapsed);
        }
      })
      .catch(() => {});

    vaultClient
      .getStatus()
      .then(async (st) => {
        setVaultStatus(st);
        if (st.state === "unlocked") {
          const bundle = await vaultClient.getBundle();
          applyUnlockedBundle(bundle);
        } else {
          setVaultState(st.state);
        }
      })
      .catch(() => {
        setVaultState("needs_setup");
      });
  }, [isTauri, applyUnlockedBundle]);

  // Listen to backend auto-lock / tray lock / extension bridge events
  useEffect(() => {
    if (!isTauri) return;
    const unlisteners: Array<() => void> = [];
    listen<VaultStatusInfo>("vault-locked", (event) => {
      if (genPrefsSaveTimerRef.current !== null) {
        window.clearTimeout(genPrefsSaveTimerRef.current);
        genPrefsSaveTimerRef.current = null;
      }
      setVaultStatus(event.payload);
      setEntries([]);
      setSelectedEntryId("");
      setTopSearchQuery("");
      setGeneratorHistory([]);
      setGeneratedPassword("");
      setVaultState(event.payload.state);
    })
      .then((fn) => {
        unlisteners.push(fn);
      })
      .catch(() => {});

    listen("vault-unlocked", () => {
      void vaultClient
        .getBundle()
        .then(applyUnlockedBundle)
        .catch(() => {});
    })
      .then((fn) => {
        unlisteners.push(fn);
      })
      .catch(() => {});

    listen("vault-entries-updated", () => {
      void vaultClient
        .getBundle()
        .then((bundle) => {
          setVaultStatus(bundle.status);
          setEntries(bundle.entries);
          setVaultPrefs(bundle.prefs);
          vaultPrefsRef.current = bundle.prefs;
        })
        .catch(() => {});
    })
      .then((fn) => {
        unlisteners.push(fn);
      })
      .catch(() => {});

    return () => {
      unlisteners.forEach((fn) => fn());
    };
  }, [isTauri, applyUnlockedBundle]);

  // Track user activity to keep auto-lock timer fresh while active
  useEffect(() => {
    if (!isTauri || vaultState !== "unlocked") return;
    let lastPing = 0;
    const ping = () => {
      const now = Date.now();
      if (now - lastPing > 10_000) {
        lastPing = now;
        void vaultClient.touchActivity().catch(() => {});
      }
    };
    window.addEventListener("pointerdown", ping, { passive: true });
    window.addEventListener("keydown", ping, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", ping);
      window.removeEventListener("keydown", ping);
    };
  }, [isTauri, vaultState]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEYS.sidebarCollapsed,
        JSON.stringify(sidebarCollapsed),
      );
    } catch {
      /* ignore */
    }
  }, [sidebarCollapsed]);

  const persistSettings = useCallback(
    async (next: AppSettings) => {
      setSettings(next);
      try {
        window.localStorage.setItem(
          STORAGE_KEYS.settings,
          JSON.stringify(next),
        );
      } catch {
        /* ignore */
      }
      if (!isTauri) return;
      try {
        const saved = await invoke<AppSettings>("save_settings", {
          newSettings: next,
        });
        setSettings({ ...DEFAULT_SETTINGS, ...saved });
      } catch {
        /* ignore */
      }
    },
    [isTauri],
  );

  const handleUpdateEntries = useCallback(
    (nextEntries: VaultEntry[]) => {
      setEntries(nextEntries);
      if (!isTauri || vaultState !== "unlocked") return;
      void vaultClient
        .saveEntries(nextEntries)
        .then((st) => setVaultStatus(st))
        .catch((err) =>
          showToast(
            err instanceof Error ? err.message : "Failed to save vault",
          ),
        );
    },
    [isTauri, vaultState, showToast],
  );

  const handleUpdateVaultPrefs = useCallback(
    (nextPrefs: VaultUiPrefs) => {
      if (genPrefsSaveTimerRef.current !== null) {
        window.clearTimeout(genPrefsSaveTimerRef.current);
        genPrefsSaveTimerRef.current = null;
      }
      vaultPrefsRef.current = nextPrefs;
      setVaultPrefs(nextPrefs);
      if (!isTauri || vaultState !== "unlocked") return;
      void vaultClient
        .savePrefs(nextPrefs)
        .then((st) => setVaultStatus(st))
        .catch((err) =>
          showToast(
            err instanceof Error ? err.message : "Failed to save preferences",
          ),
        );
    },
    [isTauri, vaultState, showToast],
  );

  const handleUpdateEntriesAndPrefs = useCallback(
    (nextEntries: VaultEntry[], nextPrefs: VaultUiPrefs) => {
      if (genPrefsSaveTimerRef.current !== null) {
        window.clearTimeout(genPrefsSaveTimerRef.current);
        genPrefsSaveTimerRef.current = null;
      }
      vaultPrefsRef.current = nextPrefs;
      setEntries(nextEntries);
      setVaultPrefs(nextPrefs);
      if (!isTauri || vaultState !== "unlocked") return;
      void vaultClient
        .saveEntriesAndPrefs(nextEntries, nextPrefs)
        .then((st) => setVaultStatus(st))
        .catch((err) =>
          showToast(
            err instanceof Error ? err.message : "Failed to save vault",
          ),
        );
    },
    [isTauri, vaultState, showToast],
  );

  const recordGeneratorHistory = useCallback((value: string) => {
    if (!value) return;
    setGeneratorHistory((prev) => {
      if (prev[0]?.value === value) return prev;
      return [createGeneratorHistoryItem(value), ...prev].slice(0, 20);
    });
  }, []);

  const handleChangeGeneratorConfig = useCallback(
    (nextConfig: GeneratorConfig) => {
      const normalized = normalizeGeneratorConfig(nextConfig);
      const nextPrefs: VaultUiPrefs = {
        ...vaultPrefsRef.current,
        generatorConfig: normalized,
      };
      vaultPrefsRef.current = nextPrefs;
      setVaultPrefs(nextPrefs);
      setGeneratedPassword(generatePasswordFromConfig(normalized));
      if (!isTauri || vaultState !== "unlocked") return;
      if (genPrefsSaveTimerRef.current !== null) {
        window.clearTimeout(genPrefsSaveTimerRef.current);
      }
      genPrefsSaveTimerRef.current = window.setTimeout(() => {
        genPrefsSaveTimerRef.current = null;
        void vaultClient
          .savePrefs(vaultPrefsRef.current)
          .then((st) => setVaultStatus(st))
          .catch(() => {});
      }, 250);
    },
    [isTauri, vaultState],
  );

  const handleRegeneratePreview = useCallback(() => {
    const next = generatePasswordFromConfig(
      vaultPrefsRef.current.generatorConfig,
    );
    setGeneratedPassword(next);
    recordGeneratorHistory(next);
  }, [recordGeneratorHistory]);

  const handleGeneratePasswordForEntry = useCallback(() => {
    const next = generatePasswordFromConfig(
      vaultPrefsRef.current.generatorConfig,
    );
    recordGeneratorHistory(next);
    return next;
  }, [recordGeneratorHistory]);

  const handleLockVault = useCallback(async () => {
    if (!isTauri) {
      showToast("Lock is active in the OnePass desktop app");
      return;
    }
    if (genPrefsSaveTimerRef.current !== null) {
      window.clearTimeout(genPrefsSaveTimerRef.current);
      genPrefsSaveTimerRef.current = null;
    }
    const nextSt = await vaultClient.lockVault();
    setVaultStatus(nextSt);
    setEntries([]);
    setSelectedEntryId("");
    setTopSearchQuery("");
    setGeneratorHistory([]);
    setGeneratedPassword("");
    setVaultState("locked");
    showToast("Vault locked & keys wiped from memory");
  }, [isTauri, showToast]);

  const navigateTo = useCallback(
    (nextView: MainNavView) => {
      setNavHistory((prev) => {
        const cur = prev[navIndex] ?? "home";
        if (cur === nextView) return prev;
        const head = prev.slice(0, navIndex + 1);
        const updated = [...head, nextView].slice(-30);
        setNavIndex(updated.length - 1);
        return updated;
      });
    },
    [navIndex],
  );

  const handleSelectEntryAndOpenPasswords = useCallback(
    (entryId: string) => {
      setSelectedEntryId(entryId);
      navigateTo("passwords");
    },
    [navigateTo],
  );

  const handleCreateEntryFromHome = useCallback(
    (type: NewEntryType = "password") => {
      setPendingNewEntryType(type);
      navigateTo("passwords");
    },
    [navigateTo],
  );

  const canGoBack = navIndex > 0;
  const canGoForward = navIndex < navHistory.length - 1;

  const handleBack = useCallback(() => {
    setNavIndex((i) => Math.max(0, i - 1));
  }, []);

  const handleForward = useCallback(() => {
    setNavIndex((i) => Math.min(navHistory.length - 1, i + 1));
  }, [navHistory.length]);

  const handleToggleThemeQuick = useCallback(() => {
    const nextTheme = resolvedTheme === "dark" ? "light" : "dark";
    void persistSettings({ ...settings, theme: nextTheme });
    showToast(
      nextTheme === "dark" ? "Switched to Dark Mode" : "Switched to Light Mode",
    );
  }, [resolvedTheme, settings, persistSettings, showToast]);

  useEffect(() => {
    if (vaultState !== "unlocked") return;

    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const keyLower = e.key.toLowerCase();

      // Universal Back / Forward navigation (works anywhere, including inside inputs)
      if (
        e.key === "BrowserBack" ||
        (e.altKey && !mod && e.key === "ArrowLeft")
      ) {
        e.preventDefault();
        if (canGoBack) handleBack();
        return;
      }
      if (
        e.key === "BrowserForward" ||
        (e.altKey && !mod && e.key === "ArrowRight")
      ) {
        e.preventDefault();
        if (canGoForward) handleForward();
        return;
      }

      if (mod && !e.altKey && !e.shiftKey) {
        if (keyLower === "b") {
          e.preventDefault();
          setSidebarCollapsed((c) => !c);
          return;
        }
        if (e.key === ",") {
          e.preventDefault();
          navigateTo("settings");
          return;
        }
        if (e.key === "1") {
          e.preventDefault();
          navigateTo("home");
          return;
        }
        if (e.key === "2") {
          e.preventDefault();
          navigateTo("passwords");
          return;
        }
        if (e.key === "3") {
          e.preventDefault();
          navigateTo("security");
          return;
        }
        if (e.key === "4") {
          e.preventDefault();
          navigateTo("generate");
          return;
        }
        if (keyLower === "n") {
          e.preventDefault();
          handleCreateEntryFromHome("password");
          return;
        }
        if (keyLower === "l") {
          e.preventDefault();
          void handleLockVault();
          return;
        }
      }
    };

    // Universal Mouse Back (button 3 / XButton1) & Forward (button 4 / XButton2)
    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 3) {
        e.preventDefault();
        e.stopPropagation();
        if (canGoBack) handleBack();
      } else if (e.button === 4) {
        e.preventDefault();
        e.stopPropagation();
        if (canGoForward) handleForward();
      }
    };

    const suppressMouseNavDefault = (e: MouseEvent) => {
      if (e.button === 3 || e.button === 4) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    window.addEventListener("keydown", onKeyDown, { capture: true });
    window.addEventListener("mousedown", onMouseDown, { capture: true });
    window.addEventListener("mouseup", suppressMouseNavDefault, {
      capture: true,
    });
    window.addEventListener("auxclick", suppressMouseNavDefault, {
      capture: true,
    });
    return () => {
      window.removeEventListener("keydown", onKeyDown, { capture: true });
      window.removeEventListener("mousedown", onMouseDown, { capture: true });
      window.removeEventListener("mouseup", suppressMouseNavDefault, {
        capture: true,
      });
      window.removeEventListener("auxclick", suppressMouseNavDefault, {
        capture: true,
      });
    };
  }, [
    vaultState,
    canGoBack,
    canGoForward,
    handleBack,
    handleForward,
    navigateTo,
    handleCreateEntryFromHome,
    handleLockVault,
  ]);

  const renderNavIcon = (icon: NavIconId) => {
    switch (icon) {
      case "home":
        return <HomeIcon className="nav-icon" />;
      case "passwords":
        return <KeyIcon className="nav-icon" />;
      case "security":
        return <ShieldCheckIcon className="nav-icon" />;
      case "generate":
        return <GenerateIcon className="nav-icon" />;
    }
  };

  return (
    <div className="app-shell">
      <TitleBar
        vaultState={vaultState}
        resolvedTheme={resolvedTheme}
        onToggleTheme={handleToggleThemeQuick}
        activeNav={activeNav}
        searchQuery={topSearchQuery}
        entries={entries}
        onSearchQueryChange={setTopSearchQuery}
        onNavigate={navigateTo}
        onSelectEntry={handleSelectEntryAndOpenPasswords}
        onLockVault={() => void handleLockVault()}
        canGoBack={canGoBack}
        canGoForward={canGoForward}
        onBack={handleBack}
        onForward={handleForward}
      />

      {vaultState === "loading" && (
        <div className="kv-auth-stage">
          <div className="kv-lock-clean kv-loading-clean">
            <p className="kv-lock-meta-line">Initializing OnePass...</p>
          </div>
        </div>
      )}

      {vaultState === "needs_setup" && vaultStatus && (
        <OnboardingView
          status={vaultStatus}
          settings={settings}
          canReturnToLogin={
            Boolean(vaultStatus.vaultPath) ||
            vaultStatus.detectedVaults.length > 0
          }
          onBackToLogin={() => {
            if (vaultStatus.vaultPath) {
              setVaultState("locked");
            } else if (vaultStatus.detectedVaults[0]) {
              void vaultClient
                .switchVaultPath(vaultStatus.detectedVaults[0])
                .then((nextSt) => {
                  setVaultStatus(nextSt);
                  setVaultState("locked");
                })
                .catch((err) => {
                  showToast(
                    err instanceof Error ? err.message : "Could not open vault",
                  );
                });
            }
          }}
          onUpdateSettings={persistSettings}
          onCreatedVault={applyUnlockedBundle}
          onOpenedExistingVault={(nextSt) => {
            setVaultStatus(nextSt);
            setVaultState("locked");
          }}
          onShowToast={showToast}
        />
      )}

      {(vaultState === "locked" || vaultState === "pin_locked") && vaultStatus && (
        <LockScreen
          status={vaultStatus}
          onUnlocked={applyUnlockedBundle}
          onSwitchedVault={(nextSt) => {
            setVaultStatus(nextSt);
            setVaultState(nextSt.state);
          }}
          onRequestNewVault={() => setVaultState("needs_setup")}
          onShowToast={showToast}
        />
      )}

      {vaultState === "unlocked" && (
        <div className="shell-body">
          <aside
            className={`shell-sidebar ${sidebarCollapsed ? "is-collapsed" : ""}`}
            aria-label="Primary navigation"
          >
            <nav className="sidebar-nav-group">
              {NAV_ITEMS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  title={item.label}
                  aria-current={activeNav === item.id ? "page" : undefined}
                  className={`sidebar-nav-btn ${
                    activeNav === item.id ? "is-active" : ""
                  }`}
                  onClick={() => navigateTo(item.id)}
                >
                  <span className="nav-indicator" aria-hidden="true" />
                  {renderNavIcon(item.icon)}
                  {!sidebarCollapsed && (
                    <span className="sidebar-label">{item.label}</span>
                  )}
                </button>
              ))}
            </nav>

            {/* Bottom Utility Controls: Collapse -> Dark Mode -> Settings */}
            <div className="sidebar-bottom-group">
              <button
                type="button"
                title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
                aria-label={
                  sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"
                }
                aria-expanded={!sidebarCollapsed}
                className="sidebar-nav-btn"
                onClick={() => setSidebarCollapsed((c) => !c)}
              >
                <span className="nav-indicator" aria-hidden="true" />
                <SidebarCollapseIcon
                  className={`nav-icon collapse-svg ${
                    sidebarCollapsed ? "is-rotated" : ""
                  }`}
                />
                {!sidebarCollapsed && (
                  <span className="sidebar-label">Collapse</span>
                )}
              </button>

              <button
                type="button"
                title={
                  resolvedTheme === "dark"
                    ? "Switch to Light Mode"
                    : "Switch to Dark Mode"
                }
                aria-label="Toggle color theme"
                className="sidebar-nav-btn"
                onClick={handleToggleThemeQuick}
              >
                <span className="nav-indicator" aria-hidden="true" />
                {resolvedTheme === "dark" ? (
                  <SunIcon className="nav-icon" />
                ) : (
                  <MoonIcon className="nav-icon" />
                )}
                {!sidebarCollapsed && (
                  <span className="sidebar-label">
                    {resolvedTheme === "dark" ? "Light Mode" : "Dark Mode"}
                  </span>
                )}
              </button>

              <button
                type="button"
                title="Settings"
                aria-current={activeNav === "settings" ? "page" : undefined}
                className={`sidebar-nav-btn ${
                  activeNav === "settings" ? "is-active" : ""
                }`}
                onClick={() => navigateTo("settings")}
              >
                <span className="nav-indicator" aria-hidden="true" />
                <SettingsIcon className="nav-icon" />
                {!sidebarCollapsed && (
                  <span className="sidebar-label">Settings</span>
                )}
              </button>
            </div>
          </aside>

          <main className="shell-main">
            {activeNav === "home" && (
              <HomeView
                vaultPath={vaultPrefs.vaultPath}
                entries={entries}
                vaultPrefs={vaultPrefs}
                onUpdateVaultPrefs={handleUpdateVaultPrefs}
                onUpdateEntriesAndPrefs={handleUpdateEntriesAndPrefs}
                onNavigate={navigateTo}
                onCreateEntry={handleCreateEntryFromHome}
                onSelectEntry={handleSelectEntryAndOpenPasswords}
                onShowToast={showToast}
              />
            )}

            {activeNav === "passwords" && (
              <PasswordsView
                vaultPath={vaultPrefs.vaultPath}
                entries={entries}
                selectedId={selectedEntryId}
                searchQuery={topSearchQuery}
                vaultPrefs={vaultPrefs}
                pendingNewEntryType={pendingNewEntryType}
                onConsumePendingNewEntry={() => setPendingNewEntryType(null)}
                onSelectId={setSelectedEntryId}
                onUpdateEntries={handleUpdateEntries}
                onUpdateVaultPrefs={handleUpdateVaultPrefs}
                onUpdateEntriesAndPrefs={handleUpdateEntriesAndPrefs}
                onGeneratePassword={handleGeneratePasswordForEntry}
                onRestoreSampleEntries={() => {
                  handleUpdateEntries(INITIAL_VAULT_ENTRIES);
                  setSelectedEntryId(INITIAL_VAULT_ENTRIES[0].id);
                  showToast("Sample vault entries restored");
                }}
                onShowToast={showToast}
              />
            )}

            {activeNav === "security" && (
              <section className="shell-view" aria-label="Security" />
            )}

            {activeNav === "generate" && (
              <GenerateView
                config={generatorConfig}
                generated={
                  generatedPassword ||
                  generatePasswordFromConfig(generatorConfig)
                }
                history={generatorHistory}
                onChangeConfig={handleChangeGeneratorConfig}
                onRegenerate={handleRegeneratePreview}
                onRecordHistory={recordGeneratorHistory}
                onClearHistory={() => setGeneratorHistory([])}
                onShowToast={showToast}
              />
            )}

            {activeNav === "settings" && (
              <SettingsView
                settings={settings}
                vaultPrefs={vaultPrefs}
                vaultStatus={vaultStatus}
                onUpdateSettings={persistSettings}
                onUpdateVaultPrefs={handleUpdateVaultPrefs}
                onLockVault={() => void handleLockVault()}
                onVaultMoved={(nextPath) => {
                  setVaultPrefs((p) => ({ ...p, vaultPath: nextPath }));
                }}
                onSwitchedVault={(nextSt) => {
                  setVaultStatus(nextSt);
                  setEntries([]);
                  setSelectedEntryId("");
                  setGeneratorHistory([]);
                  setGeneratedPassword("");
                  setVaultState(nextSt.state);
                }}
                onImportedEntries={(nextEntries, msg) => {
                  setEntries(nextEntries);
                  if (!selectedEntryId && nextEntries[0]) {
                    setSelectedEntryId(nextEntries[0].id);
                  }
                  showToast(msg);
                }}
                onUpdatedStatus={setVaultStatus}
                onShowToast={showToast}
              />
            )}
          </main>
        </div>
      )}

      {toastState && (
        <div
          key={toastState.id}
          className={`shell-toast is-${toastState.tone}`}
          role="status"
          aria-live="polite"
        >
          <span className="shell-toast-badge" aria-hidden="true">
            {toastState.tone === "success" ? (
              <CheckIcon className="shell-toast-svg" />
            ) : toastState.tone === "warning" ? (
              <svg
                width="13"
                height="13"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="shell-toast-svg"
              >
                <path d="M10 6.5v4.5M10 14h.01" />
              </svg>
            ) : (
              <svg
                width="13"
                height="13"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="shell-toast-svg"
              >
                <path d="M10 9.5v4.5M10 6h.01" />
              </svg>
            )}
          </span>
          <span className="shell-toast-text">{toastState.msg}</span>
          <button
            type="button"
            className="shell-toast-close"
            aria-label="Dismiss notification"
            onClick={dismissToast}
          >
            <CloseIcon className="shell-toast-close-svg" />
          </button>
        </div>
      )}
    </div>
  );
}
