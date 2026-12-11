import { useMemo, useState } from "react";
import { vaultClient } from "../services/vaultClient";
import type {
  AppSettings,
  CornerStyle,
  KeyfileMode,
  ThemePreference,
  UnlockedVaultBundle,
  VaultEntry,
  VaultStatusInfo,
} from "../types";
import CustomSelect from "./CustomSelect";
import ImportPanel from "./ImportPanel";
import {
  BackIcon,
  EyeIcon,
  FolderIcon,
  ForwardIcon,
  UploadIcon,
  VaultLockIcon,
} from "./WinIcons";

interface OnboardingViewProps {
  status: VaultStatusInfo;
  settings: AppSettings;
  canReturnToLogin?: boolean;
  onBackToLogin?: () => void;
  onUpdateSettings: (next: AppSettings) => Promise<void>;
  onCreatedVault: (bundle: UnlockedVaultBundle) => void;
  onOpenedExistingVault: (nextStatus: VaultStatusInfo) => void;
  onShowToast: (msg: string) => void;
}

const STEPS = [
  {
    id: 1,
    label: "Appearance",
    title: "Create Your OnePass Vault",
    subtitle: "Pick your theme & window geometry",
  },
  {
    id: 2,
    label: "Location",
    title: "Choose Vault Location",
    subtitle: "Save on C: drive, custom folder, or Pen Drive",
  },
  {
    id: 3,
    label: "Security",
    title: "Secure Your Vault",
    subtitle: "Set your master password & .onekey keyfile",
  },
  {
    id: 4,
    label: "Import",
    title: "Import Passwords",
    subtitle: "Optional — import from another manager or skip",
  },
] as const;

function evalPasswordStrength(pw: string): {
  label: string;
  pct: number;
  isWeak: boolean;
} {
  if (!pw) return { label: "Empty", pct: 0, isWeak: true };
  let score = 0;
  if (pw.length >= 8) score += 20;
  if (pw.length >= 12) score += 25;
  if (pw.length >= 16) score += 15;
  if (/[a-z]/.test(pw)) score += 10;
  if (/[A-Z]/.test(pw)) score += 10;
  if (/[0-9]/.test(pw)) score += 10;
  if (/[^a-zA-Z0-9]/.test(pw)) score += 10;
  const pct = Math.min(100, Math.max(10, score));
  if (pct >= 76) return { label: "Strong", pct, isWeak: false };
  if (pct >= 46) return { label: "Fair", pct, isWeak: false };
  return { label: "Weak", pct, isWeak: true };
}

export default function OnboardingView({
  status,
  settings,
  canReturnToLogin = false,
  onBackToLogin,
  onUpdateSettings,
  onCreatedVault,
  onOpenedExistingVault,
  onShowToast,
}: OnboardingViewProps) {
  const [step, setStep] = useState<number>(1);
  const [vaultName, setVaultName] = useState<string>("My OnePass");
  const [targetDir, setTargetDir] = useState<string>(status.defaultVaultDir);
  const [password, setPassword] = useState<string>("");
  const [confirmPassword, setConfirmPassword] = useState<string>("");
  const [showPw, setShowPw] = useState<boolean>(false);
  const [keyfileMode, setKeyfileMode] = useState<KeyfileMode>("none");
  const [keyfileSavePath, setKeyfileSavePath] = useState<string>("");
  const [enableHello, setEnableHello] = useState<boolean>(false);
  const [queuedEntries, setQueuedEntries] = useState<VaultEntry[]>([]);
  const [queuedSourceLabel, setQueuedSourceLabel] = useState<string>("");
  const [creating, setCreating] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>("");

  const pwStrength = useMemo(() => evalPasswordStrength(password), [password]);
  const currentStepMeta = STEPS[step - 1] ?? STEPS[0];

  const resolvedVaultFilePreview = useMemo(() => {
    const cleanStem = vaultName.trim().replace(/[^a-zA-Z0-9_-]/g, "_");
    const fname =
      !cleanStem ||
      cleanStem.toLowerCase() === "onepass" ||
      cleanStem.toLowerCase() === "onxpass" ||
      cleanStem.toLowerCase() === "keyvault" ||
      cleanStem.toLowerCase() === "personal"
        ? "vault.onepass"
        : `${cleanStem}.onepass`;
    const sep = targetDir.includes("\\") ? "\\" : "/";
    return `${targetDir.replace(/[\\/]+$/, "")}${sep}${fname}`;
  }, [vaultName, targetDir]);

  const resolvedKeyfilePreview = useMemo(() => {
    if (keyfileSavePath.trim()) return keyfileSavePath;
    const sep = targetDir.includes("\\") ? "\\" : "/";
    return `${targetDir.replace(/[\\/]+$/, "")}${sep}OnePass.onekey`;
  }, [keyfileSavePath, targetDir]);

  const handleOpenDetectedVault = async (vaultPath: string) => {
    setErrorMsg("");
    try {
      const nextStatus = await vaultClient.switchVaultPath(vaultPath);
      onOpenedExistingVault(nextStatus);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleOpenExistingVault = async () => {
    setErrorMsg("");
    try {
      const picked = await vaultClient.browseOpenFile({
        title: "Open Existing OnePass (.onepass / .onx / .kvlt) File",
        filterName: "OnePass Encrypted Vault",
        extensions: ["onepass", "onx", "kvlt"],
      });
      if (!picked) return;
      await handleOpenDetectedVault(picked);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleBrowseVaultDir = async () => {
    const picked = await vaultClient.browseFolder(
      "Choose folder to save your encrypted .onepass vault",
    );
    if (picked) {
      setTargetDir(picked);
    }
  };

  const handleBrowseKeyfileSave = async () => {
    const picked = await vaultClient.browseSaveFile({
      title: "Save .onekey Unlock Keyfile (e.g. Pen Drive or local folder)",
      defaultName: "OnePass.onekey",
      filterName: "OnePass Keyfile",
      extensions: ["onekey", "onxkey"],
    });
    if (picked) {
      setKeyfileSavePath(picked);
    }
  };

  const handleNext = () => {
    setErrorMsg("");
    if (step === 2 && !vaultName.trim()) {
      setErrorMsg("Please enter a name for your vault.");
      return;
    }
    if (step === 3) {
      if (password.length < 6) {
        setErrorMsg("Master password should be at least 6 characters.");
        return;
      }
      if (password !== confirmPassword) {
        setErrorMsg("Master passwords do not match.");
        return;
      }
    }
    setStep((s) => Math.min(4, s + 1));
  };

  const handleFinishCreate = async () => {
    if (password.length < 6 || password !== confirmPassword) {
      setStep(3);
      setErrorMsg("Please confirm a valid master password.");
      return;
    }
    setCreating(true);
    setErrorMsg("");
    try {
      const bundle = await vaultClient.createVault({
        vaultName: vaultName.trim() || "My OnePass",
        targetDir: targetDir.trim() || null,
        password,
        keyfileMode,
        keyfileSavePath:
          keyfileMode === "none" ? null : resolvedKeyfilePreview,
        enableHello,
        initialEntries: queuedEntries,
      });
      onShowToast(
        keyfileMode !== "none"
          ? "Encrypted vault & .onekey file created"
          : "Encrypted .onepass vault created",
      );
      onCreatedVault(bundle);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="kv-auth-stage">
      <div className="fluent-card kv-register-fluent">
        <div className="kv-reg-top">
          <div className="kv-reg-top-row">
            <span className="kv-reg-step-text">
              <strong>{currentStepMeta.label}</strong>
            </span>
            <span className="kv-reg-step-text">Step {step} of 4</span>
          </div>
          <div className="kv-reg-progress" aria-label="Registration steps">
            {STEPS.map((st) => {
              const isDone = step > st.id;
              const isActive = step === st.id;
              return (
                <button
                  key={st.id}
                  type="button"
                  title={st.label}
                  aria-label={`Step ${st.id}: ${st.label}`}
                  disabled={!isDone}
                  className={`kv-reg-bar ${isActive ? "is-active" : ""} ${
                    isDone ? "is-done" : ""
                  }`}
                  onClick={() => {
                    if (isDone) {
                      setErrorMsg("");
                      setStep(st.id);
                    }
                  }}
                />
              );
            })}
          </div>
        </div>

        <div className="kv-auth-hero">
          <div className="kv-storage-icon kv-auth-icon-tile">
            <VaultLockIcon />
          </div>
          <h2 className="view-title">{currentStepMeta.title}</h2>
          <div className="kv-lock-meta-row">
            <span className="kv-lock-meta-line">{currentStepMeta.subtitle}</span>
            <span className="kv-pill-blue">Argon2id · XChaCha20</span>
          </div>
        </div>

        {step === 1 && (
          <div className="kv-lock-fields">
            <div className="kv-pref-section">
              <span className="kv-field-label">Color Theme</span>
              <div className="kv-option-pills">
                {(
                  [
                    { id: "light", label: "Light" },
                    { id: "dark", label: "Dark" },
                    { id: "system", label: "System" },
                  ] as { id: ThemePreference; label: string }[]
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`kv-option-tile ${
                      settings.theme === opt.id ? "is-selected" : ""
                    }`}
                    onClick={() =>
                      void onUpdateSettings({ ...settings, theme: opt.id })
                    }
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="kv-pref-section">
              <span className="kv-field-label">Window Corner Shape</span>
              <div className="kv-option-pills">
                {(
                  [
                    { id: "rounded", label: "Windows 11 Rounded" },
                    { id: "sharp", label: "Windows 10 Sharp" },
                  ] as { id: CornerStyle; label: string }[]
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`kv-option-tile ${
                      settings.cornerStyle === opt.id ? "is-selected" : ""
                    }`}
                    onClick={() =>
                      void onUpdateSettings({
                        ...settings,
                        cornerStyle: opt.id,
                      })
                    }
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="kv-check-row">
              <input
                type="checkbox"
                className="kv-checkbox"
                checked={settings.sidebarDefaultCollapsed}
                onChange={(e) =>
                  void onUpdateSettings({
                    ...settings,
                    sidebarDefaultCollapsed: e.target.checked,
                  })
                }
              />
              <span>Start with compact icon-only sidebar</span>
            </label>
          </div>
        )}

        {step === 2 && (
          <div className="kv-lock-fields">
            <div className="kv-input-group">
              <label htmlFor="ob-vault-name" className="kv-field-label">
                Vault Name
              </label>
              <div className="kv-input-wrap kv-input-wrap-lg">
                <input
                  id="ob-vault-name"
                  type="text"
                  autoFocus
                  className="kv-input-bare"
                  value={vaultName}
                  onChange={(e) => setVaultName(e.target.value)}
                  placeholder="My OnePass"
                />
              </div>
            </div>

            <div className="kv-input-group">
              <div className="kv-field-row-between">
                <span className="kv-field-label">Storage Folder</span>
                <div className="kv-inline-links-right">
                  {status.defaultVaultDir &&
                    targetDir !== status.defaultVaultDir && (
                      <button
                        type="button"
                        className="kv-link-btn is-muted"
                        onClick={() => setTargetDir(status.defaultVaultDir)}
                      >
                        Use default
                      </button>
                    )}
                  <button
                    type="button"
                    className="kv-link-btn is-accent"
                    onClick={() => void handleBrowseVaultDir()}
                  >
                    Browse
                  </button>
                </div>
              </div>
              <div className="kv-input-wrap kv-input-wrap-lg">
                <input
                  type="text"
                  className="kv-input-bare kv-input-mono"
                  value={targetDir}
                  onChange={(e) => setTargetDir(e.target.value)}
                />
              </div>
            </div>

            <div className="kv-keyfile-pill" title={resolvedVaultFilePreview}>
              <div className="kv-keyfile-pill-main">
                <span className="kv-dot-blue" aria-hidden="true" />
                <span className="kv-keyfile-name">
                  {resolvedVaultFilePreview}
                </span>
              </div>
              <span className="kv-keyfile-tag">Vault file</span>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="kv-lock-fields">
            <div className="kv-input-group">
              <label htmlFor="ob-pw" className="kv-field-label">
                Master Password
              </label>
              <div className="kv-input-wrap kv-input-wrap-lg">
                <input
                  id="ob-pw"
                  type={showPw ? "text" : "password"}
                  autoFocus
                  placeholder="Create strong master password"
                  className="kv-input-bare kv-input-mono"
                  value={password}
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

            <div className="kv-input-group">
              <label htmlFor="ob-pw-confirm" className="kv-field-label">
                Confirm Password
              </label>
              <div className="kv-input-wrap kv-input-wrap-lg">
                <input
                  id="ob-pw-confirm"
                  type={showPw ? "text" : "password"}
                  placeholder="Re-enter master password"
                  className="kv-input-bare kv-input-mono"
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    if (errorMsg) setErrorMsg("");
                  }}
                />
              </div>
            </div>

            {password.length > 0 && (
              <div className="kv-strength-row">
                <div className="kv-strength-track">
                  <div
                    className={`kv-strength-fill ${
                      pwStrength.isWeak ? "is-weak" : ""
                    }`}
                    style={{ width: `${pwStrength.pct}%` }}
                  />
                </div>
                <span className="kv-field-label">
                  {pwStrength.label} ({password.length} chars)
                </span>
              </div>
            )}

            <div className="kv-input-group">
              <label htmlFor="ob-keyfile-mode" className="kv-field-label">
                Keyfile Protection (.onekey)
              </label>
              <CustomSelect<KeyfileMode>
                id="ob-keyfile-mode"
                ariaLabel="Keyfile Protection (.onekey)"
                className="kv-select-full"
                value={keyfileMode}
                options={[
                  {
                    value: "none",
                    label: "Password Only",
                    hint: "Standard",
                  },
                  {
                    value: "composite",
                    label: "Password + .onekey",
                    hint: "2FA · Both required",
                  },
                  {
                    value: "standalone",
                    label: "Password or .onekey",
                    hint: "Recovery · Either unlocks",
                  },
                ]}
                onChange={setKeyfileMode}
              />
            </div>

            {keyfileMode !== "none" && (
              <div className="kv-input-group">
                <div className="kv-field-row-between">
                  <span className="kv-field-label">Save .onekey file to</span>
                  <button
                    type="button"
                    className="kv-link-btn is-accent"
                    onClick={() => void handleBrowseKeyfileSave()}
                  >
                    Browse
                  </button>
                </div>
                <div className="kv-keyfile-pill" title={resolvedKeyfilePreview}>
                  <div className="kv-keyfile-pill-main">
                    <span className="kv-dot-blue" aria-hidden="true" />
                    <span className="kv-keyfile-name">
                      {resolvedKeyfilePreview}
                    </span>
                  </div>
                </div>
              </div>
            )}

            <label className="kv-check-row">
              <input
                type="checkbox"
                className="kv-checkbox"
                disabled={!status.helloAvailable}
                checked={enableHello}
                onChange={(e) => setEnableHello(e.target.checked)}
              />
              <span>
                Enable Windows Hello quick unlock{" "}
                {!status.helloAvailable && "(not configured on this PC)"}
              </span>
            </label>
          </div>
        )}

        {step === 4 && (
          <div className="kv-lock-fields">
            <ImportPanel
              mode="onboarding"
              onQueueEntriesForOnboarding={(entries, label) => {
                setQueuedEntries(entries);
                setQueuedSourceLabel(label);
              }}
              onShowToast={onShowToast}
            />

            {queuedEntries.length > 0 && (
              <div className="kv-inline-alert is-ok">
                Queued {queuedEntries.length} items from {queuedSourceLabel}.
              </div>
            )}
          </div>
        )}

        {errorMsg && (
          <div className="kv-inline-alert is-error" role="alert">
            {errorMsg}
          </div>
        )}

        <div className="kv-reg-actions-row">
          {step > 1 && (
            <button
              type="button"
              className="shell-pill-secondary kv-rect-btn kv-btn-back"
              onClick={() => {
                setErrorMsg("");
                setStep((s) => Math.max(1, s - 1));
              }}
            >
              <BackIcon className="win-icon-sm" />
              <span>Back</span>
            </button>
          )}

          {step < 4 ? (
            <button
              type="button"
              className="primary-btn kv-btn-flex"
              onClick={handleNext}
            >
              <span>Continue</span>
              <ForwardIcon className="win-icon-sm" />
            </button>
          ) : (
            <button
              type="button"
              disabled={creating}
              className="primary-btn kv-btn-flex"
              onClick={() => void handleFinishCreate()}
            >
              <UploadIcon className="win-icon-sm" />
              <span>
                {creating
                  ? "Encrypting Vault..."
                  : queuedEntries.length > 0
                    ? `Create Vault & Import ${queuedEntries.length} Items`
                    : "Skip & Create Vault"}
              </span>
            </button>
          )}
        </div>

        <div className="kv-lock-footer-links">
          <button
            type="button"
            className="kv-link-btn is-muted"
            onClick={() => void handleOpenExistingVault()}
          >
            <FolderIcon className="win-icon-sm" />
            <span>Open .onepass (Pen Drive)</span>
          </button>

          {!canReturnToLogin && status.detectedVaults.length > 0 ? (
            <button
              type="button"
              className="kv-link-btn is-accent"
              onClick={() =>
                void handleOpenDetectedVault(status.detectedVaults[0])
              }
            >
              Unlock existing vault
            </button>
          ) : canReturnToLogin && onBackToLogin ? (
            <button
              type="button"
              className="kv-link-btn is-muted"
              onClick={onBackToLogin}
            >
              Back to login
            </button>
          ) : (
            <span />
          )}
        </div>
      </div>
    </div>
  );
}
