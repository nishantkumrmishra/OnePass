import { useState } from "react";
import { isFirefoxTarget } from "../../shared/browserApi";
import type { ThemePreference, VaultStatus } from "../../shared/types";
import { ExternalLinkIcon, EyeIcon, MoonIcon, ShieldIcon } from "../icons";

interface UnlockViewProps {
  status: VaultStatus;
  theme: ThemePreference;
  isFullTab: boolean;
  onToggleTheme: () => void;
  onOpenNewTab: () => void;
  onUnlock: (mode: "pin" | "password", secret: string) => Promise<string | null>;
}

export function UnlockView({
  status,
  isFullTab,
  onToggleTheme,
  onOpenNewTab,
  onUnlock,
}: UnlockViewProps) {
  const [mode, setMode] = useState<"pin" | "password">(
    status.pinEnabled || !status.hasMasterPassword ? "pin" : "password",
  );
  const [pin, setPin] = useState("");
  const [masterPw, setMasterPw] = useState("");
  const [showPin, setShowPin] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const isPin = mode === "pin";
  const targetLabel = isFirefoxTarget ? "Firefox Extension" : "Chrome Extension";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const err = await onUnlock(mode, isPin ? pin : masterPw);
      if (err) setError(err);
    } finally {
      setSubmitting(false);
    }
  };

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
          <span className="pill-badge">
            <span className="pill-dot locked" />
            <span>Locked</span>
          </span>
          <button
            type="button"
            className="icon-square-btn"
            aria-label="Toggle dark or light mode"
            onClick={onToggleTheme}
          >
            <MoonIcon size={15} />
          </button>
          {!isFullTab && (
            <button
              type="button"
              className="icon-square-btn"
              title="Pop out in new window"
              aria-label="Pop out in new window"
              onClick={onOpenNewTab}
            >
              <ExternalLinkIcon size={14} />
            </button>
          )}
        </div>
      </header>

      <main
        className="main-scroll"
        style={{ justifyContent: "center", padding: "28px 24px" }}
      >
        <form
          onSubmit={handleSubmit}
          style={{ display: "flex", flexDirection: "column", gap: 22 }}
        >
          {/* Shield Identity */}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              textAlign: "center",
              gap: 10,
            }}
          >
            <div
              style={{
                width: 56,
                height: 56,
                borderRadius: 16,
                background: "var(--secondary-container)",
                color: "var(--on-secondary-container)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <ShieldIcon size={24} />
            </div>
            <div>
              <h1
                style={{
                  fontSize: 22,
                  lineHeight: "28px",
                  letterSpacing: "-0.3px",
                  fontWeight: 400,
                  marginBottom: 4,
                }}
              >
                Unlock OnePass
              </h1>
              <p className="mono muted" style={{ fontSize: 12 }}>
                {status.vaultName} · {targetLabel}
              </p>
            </div>
          </div>

          {/* PIN / Password Mode Switcher */}
          <div role="tablist" aria-label="Unlock method" className="seg-track">
            <button
              type="button"
              role="tab"
              aria-selected={isPin}
              className={`seg-tab ${isPin ? "active" : ""}`}
              onClick={() => {
                setMode("pin");
                setError("");
              }}
            >
              PIN
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={!isPin}
              className={`seg-tab ${!isPin ? "active" : ""}`}
              onClick={() => {
                setMode("password");
                setError("");
              }}
            >
              Password
            </button>
          </div>

          {/* PIN or Master Password Input */}
          {isPin ? (
            <div className="field">
              <div className="row-between">
                <label htmlFor="unlock-pin-input" className="field-label">
                  Enter 6-digit PIN
                </label>
                <span className="mono muted" style={{ fontSize: 11.5 }}>
                  {status.pinEnabled ? "Quick unlock" : "Tap Unlock (no PIN set)"}
                </span>
              </div>
              <div className="input-eye-wrap">
                <input
                  id="unlock-pin-input"
                  type={showPin ? "text" : "password"}
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="• • • • • •"
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                  className="input mono-input"
                  style={{
                    textAlign: "center",
                    fontSize: 15,
                    letterSpacing: "0.25em",
                    paddingTop: 11,
                    paddingBottom: 11,
                  }}
                  autoFocus
                />
                <button
                  type="button"
                  aria-label="Show or hide PIN"
                  className="input-eye-btn"
                  onClick={() => setShowPin((v) => !v)}
                >
                  <EyeIcon size={16} off={showPin} />
                </button>
              </div>
            </div>
          ) : (
            <div className="field">
              <div className="row-between">
                <label htmlFor="unlock-pw-input" className="field-label">
                  Master Password
                </label>
                {!status.hasMasterPassword && status.mode === "local" && (
                  <span className="mono muted" style={{ fontSize: 11 }}>
                    No password set yet
                  </span>
                )}
              </div>
              <div className="input-eye-wrap">
                <input
                  id="unlock-pw-input"
                  type={showPw ? "text" : "password"}
                  placeholder="Enter master password"
                  value={masterPw}
                  onChange={(e) => setMasterPw(e.target.value)}
                  className="input mono-input"
                  style={{ paddingTop: 10, paddingBottom: 10 }}
                  autoFocus
                />
                <button
                  type="button"
                  aria-label="Show or hide password"
                  className="input-eye-btn"
                  onClick={() => setShowPw((v) => !v)}
                >
                  <EyeIcon size={16} off={showPw} />
                </button>
              </div>
            </div>
          )}

          {error && (
            <div
              style={{
                padding: "8px 10px",
                borderRadius: 8,
                background: "var(--error-container)",
                color: "var(--on-error-container)",
                fontSize: 12,
              }}
            >
              {error}
            </div>
          )}

          {/* Primary Action */}
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={submitting}
              style={{ width: "100%", padding: "10px 14px", fontSize: 13 }}
            >
              {submitting ? "Unlocking..." : "Unlock Vault"}
            </button>

            <div className="row-between" style={{ paddingTop: 4 }}>
              <button
                type="button"
                onClick={() => {
                  setMode(isPin ? "password" : "pin");
                  setError("");
                }}
                style={{
                  border: "none",
                  background: "transparent",
                  color: "var(--primary)",
                  fontFamily: "inherit",
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                {isPin
                  ? "Use Master Password instead"
                  : "Use 6-digit PIN instead"}
              </button>
              <span className="mono muted" style={{ fontSize: 11.5 }}>
                {status.nativeConnected ? "Desktop Sync" : "Local · Offline"}
              </span>
            </div>
          </div>
        </form>
      </main>
    </div>
  );
}
