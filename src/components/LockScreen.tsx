import { useEffect, useState } from "react";
import { vaultClient } from "../services/vaultClient";
import type { UnlockedVaultBundle, VaultStatusInfo } from "../types";
import {
  CloseIcon,
  EyeIcon,
  FolderIcon,
  ShieldCheckIcon,
  VaultLockIcon,
} from "./WinIcons";

interface LockScreenProps {
  status: VaultStatusInfo;
  onUnlocked: (bundle: UnlockedVaultBundle) => void;
  onSwitchedVault: (nextStatus: VaultStatusInfo) => void;
  onRequestNewVault: () => void;
  onShowToast: (msg: string) => void;
}

export default function LockScreen({
  status,
  onUnlocked,
  onSwitchedVault,
  onRequestNewVault,
  onShowToast,
}: LockScreenProps) {
  const [password, setPassword] = useState<string>("");
  const [pin, setPin] = useState<string>("");
  const [unlockMode, setUnlockMode] = useState<"pin" | "password">(() =>
    status.hasPinUnlock ? "pin" : "password",
  );
  const [showPw, setShowPw] = useState<boolean>(false);
  const [capsLockOn, setCapsLockOn] = useState<boolean>(false);
  const [keyfilePath, setKeyfilePath] = useState<string>(
    () => status.suggestedKeyfilePath ?? "",
  );
  const [userClearedKeyfile, setUserClearedKeyfile] = useState<boolean>(false);
  const [unlocking, setUnlocking] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>("");

  const needsKeyfile = status.keyfileMode === "composite";
  const supportsKeyfile =
    status.keyfileMode === "composite" || status.keyfileMode === "standalone";

  useEffect(() => {
    setUserClearedKeyfile(false);
    setKeyfilePath(status.suggestedKeyfilePath ?? "");
    setPin("");
    setUnlockMode(status.hasPinUnlock ? "pin" : "password");
  }, [status.vaultPath, status.hasPinUnlock]);

  useEffect(() => {
    if (!userClearedKeyfile && !keyfilePath && status.suggestedKeyfilePath) {
      setKeyfilePath(status.suggestedKeyfilePath);
    }
  }, [status.suggestedKeyfilePath, userClearedKeyfile, keyfilePath]);

  const handleBrowseKeyfile = async () => {
    const picked = await vaultClient.browseOpenFile({
      title: "Select your .onekey Unlock Keyfile",
      filterName: "OnePass Keyfile",
      extensions: ["onekey", "onxkey", "key", "bin"],
    });
    if (picked) {
      setUserClearedKeyfile(false);
      setKeyfilePath(picked);
      setErrorMsg("");
    }
  };

  const handleUnlock = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (unlockMode === "pin" && status.hasPinUnlock) {
      if (pin.trim().length < 4) {
        setErrorMsg("Enter your Quick PIN (4-12 characters).");
        return;
      }
      setUnlocking(true);
      setErrorMsg("");
      try {
        const bundle = await vaultClient.unlockWithPin(pin);
        setPin("");
        onUnlocked(bundle);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        setUnlocking(false);
      }
      return;
    }

    if (status.keyfileMode !== "standalone" && !password) {
      setErrorMsg("Enter your master password.");
      return;
    }
    if (needsKeyfile && !keyfilePath) {
      setErrorMsg("This vault requires your .onekey keyfile to unlock.");
      return;
    }

    setUnlocking(true);
    setErrorMsg("");
    try {
      const bundle = await vaultClient.unlockVault(
        password || null,
        keyfilePath || null,
      );
      setPassword("");
      onUnlocked(bundle);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setUnlocking(false);
    }
  };

  const handleUnlockHello = async () => {
    setUnlocking(true);
    setErrorMsg("");
    try {
      const bundle = await vaultClient.unlockWithHello();
      onUnlocked(bundle);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setUnlocking(false);
    }
  };

  const handleSelectVaultPath = async (vaultPath: string) => {
    setErrorMsg("");
    try {
      const nextStatus = await vaultClient.switchVaultPath(vaultPath);
      setPassword("");
      setUserClearedKeyfile(false);
      setKeyfilePath(nextStatus.suggestedKeyfilePath ?? "");
      onSwitchedVault(nextStatus);
      onShowToast("Switched active vault");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleOpenAnotherVault = async () => {
    setErrorMsg("");
    try {
      const picked = await vaultClient.browseOpenFile({
        title: "Open OnePass (.onepass / .onx / .kvlt) Vault from PC or Pen Drive",
        filterName: "OnePass Encrypted Vault",
        extensions: ["onepass", "onx", "kvlt"],
      });
      if (!picked) return;
      await handleSelectVaultPath(picked);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const fileNameOnly =
    status.vaultPath?.split(/[\\/]/).pop() || "vault.onepass";
  const keyfileNameOnly = keyfilePath.split(/[\\/]/).pop() || "";
  const isSavedKeyfile =
    Boolean(keyfilePath) && status.suggestedKeyfilePath === keyfilePath;

  return (
    <div className="kv-auth-stage">
      <form
        className="fluent-card kv-lock-fluent"
        onSubmit={(e) => void handleUnlock(e)}
      >
        <div className="kv-auth-hero">
          <div className="kv-storage-icon kv-auth-icon-tile">
            <VaultLockIcon />
          </div>
          <h2 className="view-title">
            {status.vaultName || "OnePass"} is Locked
          </h2>
          <div className="kv-lock-meta-row" title={status.vaultPath ?? ""}>
            <span className="mono-sm">{fileNameOnly}</span>
            <span className="kv-pill-blue">Argon2id · XChaCha20</span>
          </div>
        </div>

        {status.detectedVaults.length > 1 && (
          <div className="kv-vault-switch-row">
            {status.detectedVaults.map((vp) => {
              const label = vp.split(/[\\/]/).pop() || vp;
              const isActive =
                vp.toLowerCase() === (status.vaultPath ?? "").toLowerCase();
              return (
                <button
                  key={vp}
                  type="button"
                  title={vp}
                  disabled={isActive}
                  className={`kv-suggest-chip ${isActive ? "is-active" : ""}`}
                  onClick={() => void handleSelectVaultPath(vp)}
                >
                  <FolderIcon className="win-icon-sm" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        )}

        {status.hasPinUnlock && (
          <div className="kv-gen-mode-bar" role="tablist" aria-label="Unlock method">
            <button
              type="button"
              role="tab"
              aria-selected={unlockMode === "pin"}
              className={`kv-gen-mode-btn ${unlockMode === "pin" ? "is-active" : ""}`}
              onClick={() => {
                setUnlockMode("pin");
                setErrorMsg("");
              }}
            >
              Quick PIN
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={unlockMode === "password"}
              className={`kv-gen-mode-btn ${unlockMode === "password" ? "is-active" : ""}`}
              onClick={() => {
                setUnlockMode("password");
                setErrorMsg("");
              }}
            >
              Master Password
            </button>
          </div>
        )}

        <div className="kv-lock-fields">
          {unlockMode === "pin" && status.hasPinUnlock ? (
            <div className="kv-input-group">
              <div className="kv-field-row-between">
                <label htmlFor="lock-pin-input" className="kv-field-label">
                  Session PIN (RAM Sealed)
                </label>
                <span className="kv-field-label">Max 5 attempts</span>
              </div>
              <div className="kv-input-wrap kv-input-wrap-lg">
                <input
                  id="lock-pin-input"
                  type={showPw ? "text" : "password"}
                  inputMode="numeric"
                  maxLength={12}
                  autoFocus
                  placeholder="Enter Quick PIN"
                  className="kv-input-bare kv-input-mono"
                  value={pin}
                  onChange={(e) => {
                    setPin(e.target.value);
                    if (errorMsg) setErrorMsg("");
                  }}
                />
                <button
                  type="button"
                  className="kv-input-inside-btn"
                  aria-label={showPw ? "Hide PIN" : "Show PIN"}
                  onClick={() => setShowPw((s) => !s)}
                >
                  <EyeIcon off={showPw} />
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="kv-input-group">
                <div className="kv-field-row-between">
                  <label htmlFor="lock-master-pw" className="kv-field-label">
                    Master Password
                  </label>
                  {capsLockOn && (
                    <span className="kv-field-error">Caps Lock is on</span>
                  )}
                </div>
                <div className="kv-input-wrap kv-input-wrap-lg">
                  <input
                    id="lock-master-pw"
                    type={showPw ? "text" : "password"}
                    autoFocus
                    placeholder={
                      status.keyfileMode === "standalone"
                        ? "Password (or unlock with .onekey)"
                        : "Enter master password"
                    }
                    className="kv-input-bare kv-input-mono"
                    value={password}
                    onKeyUp={(e) => setCapsLockOn(e.getModifierState("CapsLock"))}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (errorMsg) setErrorMsg("");
                    }}
                  />
                  <button
                    type="button"
                    className="kv-input-inside-btn"
                    aria-label={showPw ? "Hide password" : "Show password"}
                    onClick={() => setShowPw((s) => !s)}
                  >
                    <EyeIcon off={showPw} />
                  </button>
                </div>
              </div>

              {supportsKeyfile && (
                <div className="kv-input-group">
                  <div className="kv-field-row-between">
                    <span className="kv-field-label">Keyfile (.onekey)</span>
                    <button
                      type="button"
                      className="kv-link-btn is-accent"
                      onClick={() => void handleBrowseKeyfile()}
                    >
                      Browse
                    </button>
                  </div>

                  {keyfilePath ? (
                    <div className="kv-keyfile-pill is-framed" title={keyfilePath}>
                      <div className="kv-keyfile-pill-main">
                        <span className="kv-dot-blue" aria-hidden="true" />
                        <span className="kv-keyfile-name">{keyfileNameOnly}</span>
                        <span className="kv-keyfile-tag">
                          {isSavedKeyfile ? "Saved" : "Selected"}
                        </span>
                      </div>
                      <button
                        type="button"
                        aria-label="Clear keyfile"
                        className="kv-keyfile-clear"
                        onClick={() => {
                          setUserClearedKeyfile(true);
                          setKeyfilePath("");
                        }}
                      >
                        <CloseIcon className="win-icon-sm" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="kv-keyfile-pill is-empty"
                        onClick={() => void handleBrowseKeyfile()}
                      >
                        <span className="kv-keyfile-placeholder">
                          {needsKeyfile
                            ? "Select your .onekey file (required)"
                            : "Optional — click to select .onekey file"}
                        </span>
                      </button>

                      {status.detectedKeyfiles.length > 0 && (
                        <div className="kv-suggest-chips">
                          {status.detectedKeyfiles.map((kf) => {
                            const label = kf.split(/[\\/]/).pop() || kf;
                            return (
                              <button
                                key={kf}
                                type="button"
                                title={kf}
                                className="kv-suggest-chip"
                                onClick={() => {
                                  setUserClearedKeyfile(false);
                                  setKeyfilePath(kf);
                                  if (errorMsg) setErrorMsg("");
                                }}
                              >
                                <span>Use {label}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {errorMsg && (
          <div className="kv-inline-alert is-error" role="alert">
            {errorMsg}
          </div>
        )}

        <div className="kv-lock-actions">
          <button
            type="submit"
            disabled={unlocking}
            className="primary-btn kv-btn-full"
          >
            {unlocking ? "Decrypting Vault..." : "Unlock Vault"}
          </button>

          {status.hasQuickUnlock && status.helloAvailable && (
            <button
              type="button"
              disabled={unlocking}
              className="kv-head-btn kv-head-btn-secondary kv-btn-full"
              onClick={() => void handleUnlockHello()}
            >
              <ShieldCheckIcon className="win-icon-sm" />
              <span>Unlock with Windows Hello</span>
            </button>
          )}
        </div>

        <div className="kv-lock-footer-links">
          <button
            type="button"
            className="kv-link-btn is-muted"
            onClick={() => void handleOpenAnotherVault()}
          >
            <FolderIcon className="win-icon-sm" />
            <span>Open .onepass (Pen Drive)</span>
          </button>
          <button
            type="button"
            className="kv-link-btn is-muted"
            onClick={onRequestNewVault}
          >
            Create new vault
          </button>
        </div>
      </form>
    </div>
  );
}
