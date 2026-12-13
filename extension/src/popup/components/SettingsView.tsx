import { useRef, useState } from "react";
import { isFirefoxTarget, sendRuntimeMessage } from "../../shared/browserApi";
import type {
  AutoLockTimeout,
  BridgeMode,
  ExtensionEntry,
  ExtensionPrefs,
  ThemePreference,
  VaultStatus,
} from "../../shared/types";
import {
  ArrowLeftIcon,
  CheckCircleIcon,
  ChevronRightIcon,
  FolderIcon,
  InfoIcon,
  LockIcon,
  MoonIcon,
} from "../icons";
import { CustomSelect } from "./CustomSelect";

type SettingsSection =
  | "menu"
  | "security"
  | "autofill"
  | "vault"
  | "appearance"
  | "about";

interface SettingsViewProps {
  status: VaultStatus;
  prefs: ExtensionPrefs;
  entries: ExtensionEntry[];
  onSubViewChange?: (active: boolean) => void;
  onSavePrefs: (patch: Partial<ExtensionPrefs>) => Promise<void>;
  onResetSettings: () => Promise<void>;
  onLock: () => Promise<void>;
  onImportEntries: (entries: ExtensionEntry[]) => Promise<void>;
  onRefreshStatus: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export function SettingsView({
  status,
  prefs,
  entries,
  onSubViewChange,
  onSavePrefs,
  onResetSettings,
  onLock,
  onImportEntries,
  onRefreshStatus,
  onNotify,
}: SettingsViewProps) {
  const [section, setSection] = useState<SettingsSection>("menu");
  const [syncText, setSyncText] = useState(prefs.desktopSyncPath);
  const [syncBtnLabel, setSyncBtnLabel] = useState("Sync All");
  const [nativeStatusMsg, setNativeStatusMsg] = useState("");
  const [newPin, setNewPin] = useState("");
  const [newMasterPw, setNewMasterPw] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const openSection = (next: SettingsSection) => {
    setSection(next);
    onSubViewChange?.(next !== "menu");
  };

  const handleSync = async () => {
    const res = await sendRuntimeMessage<{
      ok: boolean;
      message?: string;
      error?: string;
    }>({ type: "SYNC_NOW" });
    if (res.ok) {
      setSyncBtnLabel("Synced");
      setSyncText(res.message || `Synced with Desktop (${prefs.desktopSyncPath})`);
      await onRefreshStatus();
      window.setTimeout(() => setSyncBtnLabel("Sync All"), 1600);
    } else {
      onNotify(res.error || "Sync unavailable");
    }
  };

  const handleTestNative = async () => {
    const res = await sendRuntimeMessage<{ ok: boolean; error?: string }>({
      type: "PING_NATIVE",
    });
    setNativeStatusMsg(
      res.ok
        ? "OnePass Desktop host connected."
        : res.error || "Desktop host not registered yet.",
    );
  };

  const handleSaveAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPin.trim() && !newMasterPw.trim()) {
      onNotify("Enter a PIN or password first");
      return;
    }
    await sendRuntimeMessage({
      type: "SET_AUTH_SECRETS",
      pin: newPin.trim() || undefined,
      masterPassword: newMasterPw.trim() || undefined,
    });
    setNewPin("");
    setNewMasterPw("");
    await onRefreshStatus();
    onNotify("Security lock updated");
  };

  const handleExportJson = () => {
    const payload = {
      app: "OnePass Extension",
      exportedAt: new Date().toISOString(),
      entries,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `onepass-extension-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify(`Exported ${entries.length} items`);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const raw = await file.text();
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.entries)
          ? parsed.entries
          : [];
      if (list.length === 0) {
        onNotify("No entries found in backup file");
        return;
      }
      await onImportEntries(list as ExtensionEntry[]);
    } catch {
      onNotify("Invalid JSON backup file");
    } finally {
      e.target.value = "";
    }
  };

  const renderBackHeader = (title: string, subtitle?: string) => (
    <div style={{ display: "flex", flexDirection: "column", gap: 2, paddingBottom: 4 }}>
      <h2 style={{ fontSize: 17, fontWeight: 600 }}>{title}</h2>
      {subtitle && (
        <div className="muted" style={{ fontSize: 12.5 }}>
          {subtitle}
        </div>
      )}
    </div>
  );

  if (section === "menu") {
    const groups: Array<
      Array<{
        id: Exclude<SettingsSection, "menu">;
        label: string;
        desc: string;
        icon: React.ReactNode;
      }>
    > = [
      [
        {
          id: "security",
          label: "Security & lock",
          desc: "Auto-lock timer, clipboard clear & PIN",
          icon: <LockIcon size={16} />,
        },
        {
          id: "autofill",
          label: "Autofill",
          desc: "Passkeys, inline menus & save prompts",
          icon: <CheckCircleIcon size={16} />,
        },
        {
          id: "vault",
          label: "Vault & sync",
          desc: "Desktop bridge, JSON backup & restore",
          icon: <FolderIcon />,
        },
      ],
      [
        {
          id: "appearance",
          label: "Appearance",
          desc: "Light, dark or system color theme",
          icon: <MoonIcon size={16} />,
        },
        {
          id: "about",
          label: "About",
          desc: "Version, encryption & reset defaults",
          icon: <InfoIcon size={16} />,
        },
      ],
    ];

    return (
      <main className="main-scroll with-nav" style={{ gap: 14 }}>
        <h1 style={{ fontSize: 17, fontWeight: 600 }}>Settings</h1>

        {groups.map((group, gIdx) => (
          <div key={gIdx} className="fluent-list-group">
            {group.map((item) => (
              <button
                key={item.id}
                type="button"
                className="fluent-list-row settings-group-row"
                onClick={() => openSection(item.id)}
              >
                <span className="settings-menu-left">
                  <span className="settings-menu-icon">{item.icon}</span>
                  <span style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 600 }}>
                      {item.label}
                    </div>
                    <div className="muted truncate" style={{ fontSize: 12 }}>
                      {item.desc}
                    </div>
                  </span>
                </span>
                <span
                  style={{
                    color: "var(--on-surface-variant)",
                    display: "inline-flex",
                  }}
                >
                  <ChevronRightIcon size={15} />
                </span>
              </button>
            ))}
          </div>
        ))}

        <div className="fluent-list-group">
          <button
            type="button"
            className="fluent-list-row settings-group-row settings-lock-row"
            onClick={() => void onLock()}
          >
            <span className="settings-menu-left">
              <span className="settings-menu-icon is-accent">
                <LockIcon size={16} />
              </span>
              <span style={{ minWidth: 0 }}>
                <div style={{ fontSize: 14, fontWeight: 600, color: "var(--primary)" }}>
                  Lock Vault Now
                </div>
                <div className="muted" style={{ fontSize: 12 }}>
                  Require PIN or master password to reopen
                </div>
              </span>
            </span>
            <span
              style={{
                color: "var(--primary)",
                display: "inline-flex",
              }}
            >
              <ChevronRightIcon size={15} />
            </span>
          </button>
        </div>
      </main>
    );
  }

  return (
    <>
      <main className="main-scroll with-nav" style={{ gap: 14 }}>
      {section === "security" && (
        <>
          {renderBackHeader(
            "Security & lock",
            "Control timeout behavior and local extension unlock secrets.",
          )}

          <div className="fluent-list-group">
            <div className="fluent-list-row">
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                  Auto-lock timeout
                </div>
                <div className="muted">Lock vault after inactivity</div>
              </div>
              <CustomSelect
                ariaLabel="Auto-lock timeout"
                menuAlign="right"
                value={prefs.autoLockTimeout}
                options={[
                  { value: "immediately", label: "Immediately" },
                  { value: "1m", label: "1 min" },
                  { value: "5m", label: "5 min" },
                  { value: "10m", label: "10 min" },
                  { value: "15m", label: "15 min" },
                  { value: "close", label: "On browser close" },
                  { value: "never", label: "Never" },
                ]}
                onChange={(val) =>
                  void onSavePrefs({ autoLockTimeout: val as AutoLockTimeout })
                }
              />
            </div>

            <div className="fluent-list-row">
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                  Clear clipboard
                </div>
                <div className="muted">Clear copied passwords automatically</div>
              </div>
              <CustomSelect
                ariaLabel="Clear clipboard"
                menuAlign="right"
                value={String(prefs.clearClipboardSeconds)}
                options={[
                  { value: "30", label: "30 sec" },
                  { value: "60", label: "60 sec" },
                  { value: "300", label: "5 min" },
                  { value: "0", label: "Off" },
                ]}
                onChange={(val) =>
                  void onSavePrefs({
                    clearClipboardSeconds: Number(
                      val,
                    ) as ExtensionPrefs["clearClipboardSeconds"],
                  })
                }
              />
            </div>
          </div>

          <form
            className="fluent-card"
            style={{ display: "flex", flexDirection: "column", gap: 10 }}
            onSubmit={handleSaveAuth}
          >
            <div style={{ fontSize: 13.5, fontWeight: 600 }}>
              Optional Lock PIN &amp; Password
            </div>
            <div className="muted">
              {status.pinEnabled ? "Session PIN active" : "PIN not set"} ·{" "}
              {status.hasMasterPassword
                ? "Master password set"
                : "AES-256-GCM + RAM session lock"}
            </div>
            <div className="grid-2">
              <label className="field">
                <span className="field-label">6-Digit PIN</span>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  className="input mono-input"
                  placeholder="••••••"
                  value={newPin}
                  onChange={(e) =>
                    setNewPin(e.target.value.replace(/\D/g, ""))
                  }
                />
              </label>
              <label className="field">
                <span className="field-label">Master Password</span>
                <input
                  type="password"
                  className="input mono-input"
                  placeholder="Optional"
                  value={newMasterPw}
                  onChange={(e) => setNewMasterPw(e.target.value)}
                />
              </label>
            </div>
            <div className="row-between">
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  await sendRuntimeMessage({
                    type: "SET_AUTH_SECRETS",
                    clearPin: true,
                    clearMasterPassword: true,
                  });
                  await onRefreshStatus();
                  onNotify("Cleared PIN & lock password");
                }}
              >
                Clear Lock
              </button>
              <button type="submit" className="btn btn-primary btn-sm">
                Save Lock
              </button>
            </div>
          </form>
        </>
      )}

      {section === "autofill" && (
        <>
          {renderBackHeader(
            "Autofill",
            "Configure how OnePass detects and fills credentials in your browser.",
          )}

          <div className="fluent-list-group">
            <label className="fluent-list-row" style={{ cursor: "pointer" }}>
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                  Passkeys (WebAuthn)
                </div>
                <div className="muted">
                  Save and sign in with passkeys on websites
                </div>
              </div>
              <input
                type="checkbox"
                className="kv-checkbox"
                checked={prefs.enablePasskeys}
                onChange={(e) =>
                  void onSavePrefs({ enablePasskeys: e.target.checked })
                }
              />
            </label>

            <label className="fluent-list-row" style={{ cursor: "pointer" }}>
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                  Inline autofill
                </div>
                <div className="muted">Show OnePass menu in login fields</div>
              </div>
              <input
                type="checkbox"
                className="kv-checkbox"
                checked={prefs.inlineFieldMenu}
                onChange={(e) =>
                  void onSavePrefs({ inlineFieldMenu: e.target.checked })
                }
              />
            </label>

            <label className="fluent-list-row" style={{ cursor: "pointer" }}>
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                  Save login prompt
                </div>
                <div className="muted">Offer to save new/changed logins</div>
              </div>
              <input
                type="checkbox"
                className="kv-checkbox"
                checked={prefs.showSavePrompt}
                onChange={(e) =>
                  void onSavePrefs({ showSavePrompt: e.target.checked })
                }
              />
            </label>

            <label className="fluent-list-row" style={{ cursor: "pointer" }}>
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                  Autofill on page load
                </div>
                <div className="muted">
                  Auto-fill when 1 exact login matches
                </div>
              </div>
              <input
                type="checkbox"
                className="kv-checkbox"
                checked={prefs.autofillOnPageLoad}
                onChange={(e) =>
                  void onSavePrefs({ autofillOnPageLoad: e.target.checked })
                }
              />
            </label>

            <div className="fluent-list-row">
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                  Default URI match
                </div>
                <div className="muted">How websites match saved logins</div>
              </div>
              <CustomSelect
                ariaLabel="Default URI match"
                menuAlign="right"
                menuPlacement="up"
                value={prefs.defaultUriMatch}
                options={[
                  { value: "base", label: "Base Domain" },
                  { value: "host", label: "Host + Port" },
                  { value: "startsWith", label: "Starts With" },
                  { value: "exact", label: "Exact URL" },
                ]}
                onChange={(val) =>
                  void onSavePrefs({
                    defaultUriMatch: val as ExtensionPrefs["defaultUriMatch"],
                  })
                }
              />
            </div>
          </div>
        </>
      )}

      {section === "vault" && (
        <>
          {renderBackHeader(
            "Vault & sync",
            "Configure desktop bridge integration and JSON vault backups.",
          )}

          <div className="fluent-list-group">
            <div className="fluent-list-row">
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                  Sync to main directory
                </div>
                <div className="mono muted truncate" style={{ fontSize: 11.5 }}>
                  {syncText}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-secondary-accent btn-sm"
                style={{ flexShrink: 0 }}
                onClick={() => void handleSync()}
              >
                {syncBtnLabel}
              </button>
            </div>

            <div className="fluent-list-row">
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                  Sync &amp; storage mode
                </div>
                <div className="muted" style={{ fontSize: 11.5 }}>
                  {prefs.bridgeMode === "auto"
                    ? status.nativeConnected
                      ? "Smart Sync · Connected to Desktop"
                      : `Smart Sync · Standalone${status.pendingSyncCount ? ` (${status.pendingSyncCount} queued)` : ""}`
                    : prefs.bridgeMode === "native"
                      ? "Desktop Host Only (com.onepass.vault)"
                      : "Browser Only (Standalone)"}
                </div>
              </div>
              <CustomSelect
                ariaLabel="Sync and storage mode"
                menuAlign="right"
                value={prefs.bridgeMode}
                options={[
                  { value: "auto", label: "Smart Sync" },
                  { value: "native", label: "Desktop Only" },
                  { value: "local", label: "Browser Only" },
                ]}
                onChange={(val) =>
                  void onSavePrefs({ bridgeMode: val as BridgeMode })
                }
              />
            </div>

            <div className="fluent-list-row">
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                  Desktop native host
                </div>
                <div className="muted truncate" style={{ fontSize: 11.5 }}>
                  {nativeStatusMsg || "com.onepass.vault"}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void handleTestNative()}
              >
                Test
              </button>
            </div>
          </div>

          <div
            className="fluent-card"
            style={{ display: "flex", flexDirection: "column", gap: 10 }}
          >
            <div style={{ fontSize: 13.5, fontWeight: 600 }}>
              Vault backup ({entries.length} items)
            </div>
            <div className="muted">
              Export or import your browser entries as JSON.
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              style={{ display: "none" }}
              onChange={(e) => void handleImportFile(e)}
            />
            <div className="grid-2">
              <button
                type="button"
                className="btn"
                onClick={() => fileInputRef.current?.click()}
              >
                Import JSON
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleExportJson}
              >
                Export Backup
              </button>
            </div>
          </div>
        </>
      )}

      {section === "appearance" && (
        <>
          {renderBackHeader(
            "Appearance",
            "Customize how OnePass looks in Chrome and Firefox.",
          )}

          <div className="fluent-list-group">
            <div className="fluent-list-row">
              <div>
                <div style={{ fontSize: 14, fontWeight: 600 }}>Color theme</div>
                <div className="muted">Choose Light, Dark, or match System</div>
              </div>
              <div className="seg-track three" style={{ width: "auto" }}>
                {(["light", "dark", "system"] as ThemePreference[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className={`seg-tab ${prefs.theme === mode ? "active" : ""}`}
                    style={{ padding: "5px 11px", textTransform: "capitalize" }}
                    onClick={() => void onSavePrefs({ theme: mode })}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            </div>

            <div className="fluent-list-row">
              <div>
                <div style={{ fontSize: 14, fontWeight: 600 }}>Typography</div>
                <div className="muted">Manrope geometric sans-serif throughout UI</div>
              </div>
              <span className="status-chip clean">Manrope</span>
            </div>

            <div className="fluent-list-row">
              <div>
                <div style={{ fontSize: 14, fontWeight: 600 }}>Extension layout</div>
                <div className="muted">Popup canvas & detaching window support</div>
              </div>
              <span className="muted mono" style={{ fontSize: 12 }}>460 × 600</span>
            </div>
          </div>
        </>
      )}

      {section === "about" && (
        <>
          {renderBackHeader(
            "About",
            "Local extension runtime, desktop protocol & preferences.",
          )}

          <div className="fluent-list-group">
            <div className="fluent-list-row">
              <div>
                <div style={{ fontSize: 14, fontWeight: 600 }}>
                  OnePass Extension ({isFirefoxTarget ? "Firefox" : "Chrome"})
                </div>
                <div className="muted">
                  Local encrypted vault · Zero cloud sync
                </div>
              </div>
              <span className="mono muted" style={{ fontSize: 12.5 }}>
                v0.1.0
              </span>
            </div>

            <div className="fluent-list-row">
              <div>
                <div style={{ fontSize: 14, fontWeight: 600 }}>
                  Desktop bridge
                </div>
                <div className="muted">
                  Native messaging host identifier
                </div>
              </div>
              <span className="mono muted" style={{ fontSize: 12 }}>
                com.onepass.vault
              </span>
            </div>

            <div className="fluent-list-row">
              <div>
                <div style={{ fontSize: 14, fontWeight: 600 }}>
                  Session cache cipher
                </div>
                <div className="muted">
                  Volatile session key + AES-GCM cache
                </div>
              </div>
              <span className="status-chip clean">AES-256-GCM</span>
            </div>
          </div>

          <button
            type="button"
            className="btn"
            style={{ color: "var(--error)", width: "100%", padding: "11px 14px" }}
            onClick={() => void onResetSettings()}
          >
            Reset Settings to Defaults
          </button>
        </>
      )}
      </main>

      <footer className="subview-footer">
        <div className="subview-footer-left">
          <button
            type="button"
            className="btn"
            style={{ padding: "8px 14px" }}
            onClick={() => openSection("menu")}
          >
            <ArrowLeftIcon size={14} />
            <span>Back</span>
          </button>
        </div>

        {section === "security" && (
          <button
            type="button"
            className="btn btn-secondary-accent"
            style={{ padding: "8px 14px" }}
            onClick={() => void onLock()}
          >
            Lock Vault
          </button>
        )}
        {section === "vault" && (
          <button
            type="button"
            className="btn btn-secondary-accent"
            style={{ padding: "8px 14px" }}
            onClick={() => void handleSync()}
          >
            {syncBtnLabel}
          </button>
        )}
        {(section === "autofill" || section === "appearance" || section === "about") && (
          <span className="muted" style={{ fontSize: 12 }}>
            Saved automatically
          </span>
        )}
      </footer>
    </>
  );
}
