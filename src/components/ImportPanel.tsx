import { useState } from "react";
import { vaultClient } from "../services/vaultClient";
import type {
  ImportConflictMode,
  ImportPreviewResult,
  VaultEntry,
} from "../types";
import CustomSelect from "./CustomSelect";
import {
  CheckIcon,
  CloseIcon,
  FolderIcon,
  KeyfileIcon,
  UploadIcon,
} from "./WinIcons";

const SUPPORTED_MANAGERS = [
  "Bitwarden (.json / .csv)",
  "1Password (.1pux / .csv)",
  "KeePass / KeePassXC (.kdbx / .xml)",
  "Chrome / Edge / Brave (.csv)",
  "Firefox / Safari (.csv)",
  "Proton Pass (.json / .zip)",
  "LastPass / Dashlane / NordPass",
  "OnePass (.onepass / .onx / .kvlt)",
];

interface ImportPanelProps {
  mode: "onboarding" | "settings";
  initialCount?: number;
  onQueueEntriesForOnboarding?: (entries: VaultEntry[], label: string) => void;
  onApplyToVault?: (
    entries: VaultEntry[],
    conflictMode: ImportConflictMode,
  ) => Promise<void>;
  onClose?: () => void;
  onShowToast: (msg: string) => void;
}

export default function ImportPanel({
  mode,
  onQueueEntriesForOnboarding,
  onApplyToVault,
  onClose,
  onShowToast,
}: ImportPanelProps) {
  const [filePath, setFilePath] = useState<string>("");
  const [sourcePassword, setSourcePassword] = useState<string>("");
  const [sourceKeyfile, setSourceKeyfile] = useState<string>("");
  const [conflictMode, setConflictMode] =
    useState<ImportConflictMode>("skip");
  const [loading, setLoading] = useState<boolean>(false);
  const [applying, setApplying] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [preview, setPreview] = useState<ImportPreviewResult | null>(null);

  const ext = filePath.split(".").pop()?.toLowerCase() ?? "";
  const isEncryptedContainer = ext === "kdbx" || ext === "kvlt" || ext === "onx" || ext === "onepass";

  const runPreview = async (
    targetPath: string,
    pw?: string,
    kf?: string,
  ) => {
    if (!targetPath) return;
    setLoading(true);
    setErrorMsg("");
    try {
      const res = await vaultClient.previewImport({
        filePath: targetPath,
        sourcePassword: pw || null,
        sourceKeyfile: kf || null,
      });
      setPreview(res);
      if (mode === "onboarding" && onQueueEntriesForOnboarding) {
        onQueueEntriesForOnboarding(res.entries, res.sourceLabel);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setPreview(null);
      setErrorMsg(msg);
    } finally {
      setLoading(false);
    }
  };

  const handlePickFile = async () => {
    const picked = await vaultClient.browseOpenFile({
      title: "Select password export or vault file",
      filterName: "Password Exports & Vaults",
      extensions: ["csv", "json", "kdbx", "1pux", "zip", "xml", "onepass", "onx", "kvlt", "txt"],
    });
    if (!picked) return;
    setFilePath(picked);
    setPreview(null);
    setErrorMsg("");
    const pickedExt = picked.split(".").pop()?.toLowerCase() ?? "";
    if (pickedExt !== "kdbx" && pickedExt !== "kvlt" && pickedExt !== "onx" && pickedExt !== "onepass") {
      await runPreview(picked);
    }
  };

  const handlePickSourceKeyfile = async () => {
    const picked = await vaultClient.browseOpenFile({
      title: "Select unlock keyfile (.onekey / .onxkey / .keyx / .key)",
      filterName: "Keyfiles",
      extensions: ["onekey", "onxkey", "keyx", "key", "xml", "bin"],
    });
    if (picked) {
      setSourceKeyfile(picked);
    }
  };

  const handleApplySettingsImport = async () => {
    if (!preview || preview.entries.length === 0 || !onApplyToVault) return;
    setApplying(true);
    setErrorMsg("");
    try {
      await onApplyToVault(preview.entries, conflictMode);
      onClose?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setApplying(false);
    }
  };

  const fileName = filePath.split(/[\\/]/).pop() || "";

  return (
    <div className="kv-import-panel">
      <div className="kv-import-badges" aria-label="Supported password managers">
        {SUPPORTED_MANAGERS.map((label) => (
          <span key={label} className="kv-import-chip">
            {label}
          </span>
        ))}
      </div>

      <div className="kv-import-file-row">
        <div className="kv-import-file-info">
          <span className="kv-field-label">Export or database file</span>
          <span className="mono-sm kv-truncate">
            {filePath ? fileName : "No file selected (.csv, .json, .kdbx, .1pux, .zip, .onepass)"}
          </span>
        </div>
        <button
          type="button"
          className="kv-head-btn kv-head-btn-secondary"
          onClick={() => void handlePickFile()}
        >
          <FolderIcon className="win-icon-sm" />
          <span>{filePath ? "Change File" : "Choose File"}</span>
        </button>
      </div>

      {isEncryptedContainer && (
        <div className="kv-import-decrypt-box">
          <div className="kv-form-2col">
            <label className="kv-input-group">
              <span className="kv-field-label">
                Source database password ({ext.toUpperCase()})
              </span>
              <input
                type="password"
                placeholder="Enter password to decrypt export"
                className="kv-input"
                value={sourcePassword}
                onChange={(e) => setSourcePassword(e.target.value)}
              />
            </label>
            <div className="kv-input-group">
              <span className="kv-field-label">Source keyfile (optional)</span>
              <div className="kv-input-action-row">
                <input
                  type="text"
                  readOnly
                  placeholder="Optional keyfile..."
                  className="kv-input kv-flex-1"
                  value={
                    sourceKeyfile
                      ? sourceKeyfile.split(/[\\/]/).pop() ?? sourceKeyfile
                      : ""
                  }
                />
                <button
                  type="button"
                  className="kv-head-btn kv-head-btn-secondary"
                  onClick={() => void handlePickSourceKeyfile()}
                >
                  <KeyfileIcon className="win-icon-sm" />
                </button>
                {sourceKeyfile && (
                  <button
                    type="button"
                    aria-label="Clear source keyfile"
                    className="kv-head-icon-btn"
                    onClick={() => setSourceKeyfile("")}
                  >
                    <CloseIcon className="win-icon-sm" />
                  </button>
                )}
              </div>
            </div>
          </div>
          <div className="kv-import-decrypt-actions">
            <button
              type="button"
              disabled={loading}
              className="kv-head-btn kv-head-btn-primary"
              onClick={() =>
                void runPreview(filePath, sourcePassword, sourceKeyfile)
              }
            >
              <UploadIcon className="win-icon-sm" />
              <span>{loading ? "Decrypting..." : "Decrypt & Preview"}</span>
            </button>
          </div>
        </div>
      )}

      {loading && !isEncryptedContainer && (
        <p className="card-desc">Scanning export file...</p>
      )}

      {errorMsg && (
        <div className="kv-inline-alert is-error" role="alert">
          {errorMsg}
        </div>
      )}

      {preview && (
        <div className="kv-import-summary">
          <div className="kv-import-summary-head">
            <div>
              <strong className="kv-import-source">{preview.sourceLabel}</strong>
              <p className="card-desc">
                Ready to import <strong>{preview.totalParsed}</strong> entries
              </p>
            </div>
            <span className="kv-pill-blue">
              <CheckIcon className="win-icon-sm" /> Detected
            </span>
          </div>

          <div className="kv-import-stats">
            <span>{preview.passwordCount} Logins</span>
            <span>{preview.cardCount} Cards</span>
            <span>{preview.noteCount} Notes</span>
            <span>{preview.identityCount} Identities</span>
            <span>{preview.totpCount} w/ 2FA TOTP</span>
          </div>

          {preview.warnings.length > 0 && (
            <p className="kv-field-error">{preview.warnings[0]}</p>
          )}

          {mode === "settings" && (
            <div className="kv-import-footer">
              <div className="kv-input-group kv-flex-1">
                <span className="kv-field-label">Duplicate entries</span>
                <CustomSelect<ImportConflictMode>
                  ariaLabel="Duplicate entries handling"
                  value={conflictMode}
                  options={[
                    { value: "skip", label: "Skip matching entries" },
                    { value: "keep_both", label: "Keep both copies" },
                    { value: "overwrite", label: "Overwrite existing" },
                  ]}
                  onChange={setConflictMode}
                />
              </div>
              <div className="kv-foot-actions">
                <button
                  type="button"
                  disabled={applying || preview.entries.length === 0}
                  className="kv-head-btn kv-head-btn-primary"
                  onClick={() => void handleApplySettingsImport()}
                >
                  {applying
                    ? "Encrypting & Saving..."
                    : `Import ${preview.totalParsed} Entries`}
                </button>
                {onClose && (
                  <button
                    type="button"
                    className="kv-head-btn kv-head-btn-secondary"
                    onClick={onClose}
                  >
                    Cancel
                  </button>
                )}
              </div>
            </div>
          )}

          {mode === "onboarding" && (
            <p className="kv-input-hint">
              Queued {preview.totalParsed} items — they will be encrypted directly into your new .onepass vault when you finish setup.
            </p>
          )}
        </div>
      )}

      {!preview && !loading && !errorMsg && (
        <p className="kv-input-hint">
          Your file is parsed locally in Rust and encrypted straight into your vault — nothing leaves this PC.
        </p>
      )}

      {mode === "onboarding" && preview && (
        <div className="kv-import-clear-row">
          <button
            type="button"
            className="kv-link-btn"
            onClick={() => {
              setFilePath("");
              setPreview(null);
              onQueueEntriesForOnboarding?.([], "");
              onShowToast("Queued import cleared");
            }}
          >
            Clear queued import
          </button>
        </div>
      )}
    </div>
  );
}
