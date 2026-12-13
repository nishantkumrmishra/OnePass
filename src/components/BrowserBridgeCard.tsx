import { useEffect, useState } from "react";
import { isTauriRuntime, vaultClient } from "../services/vaultClient";
import type { BrowserBridgeStatus, MainNavView, VaultUiPrefs } from "../types";
import { CloseIcon, GlobeIcon } from "./WinIcons";

interface BrowserBridgeCardProps {
  vaultPrefs: VaultUiPrefs;
  onUpdateVaultPrefs: (next: VaultUiPrefs) => void;
  onNavigate: (view: MainNavView) => void;
  onShowToast: (msg: string) => void;
}

export default function BrowserBridgeCard({
  vaultPrefs,
  onUpdateVaultPrefs,
  onNavigate,
  onShowToast,
}: BrowserBridgeCardProps) {
  const isTauri = isTauriRuntime();
  const [status, setStatus] = useState<BrowserBridgeStatus | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isTauri) return;
    let active = true;
    vaultClient
      .getBrowserBridgeStatus()
      .then((res) => {
        if (active) setStatus(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isTauri]);

  if (vaultPrefs.showExtensionPrompt === false) {
    return null;
  }

  const paired = Boolean(status?.installed);
  const handleEnableBridge = async () => {
    if (!isTauri) {
      onNavigate("settings");
      onShowToast("Browser bridge is available in OnePass Desktop");
      return;
    }
    setBusy(true);
    try {
      const next = await vaultClient.installBrowserBridge();
      setStatus(next);
      onShowToast("Browser extension bridge enabled for Chrome, Edge & Firefox");
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDismiss = () => {
    onUpdateVaultPrefs({ ...vaultPrefs, showExtensionPrompt: false });
  };

  if (paired) {
    const browsers = [
      status?.chromeRegistered && "Chrome",
      status?.edgeRegistered && "Edge",
      status?.firefoxRegistered && "Firefox",
    ]
      .filter(Boolean)
      .join(" · ");

    return (
      <div className="fluent-card kv-bridge-card kv-bridge-paired">
        <div className="kv-storage-left">
          <div className="kv-storage-icon">
            <GlobeIcon />
          </div>
          <div className="kv-storage-copy">
            <div className="kv-storage-title-row">
              <span className="card-title">Browser Extension</span>
              <span className="kv-pill-success">Connected</span>
            </div>
            <div className="kv-label-muted">
              Native sync ready{browsers ? ` (${browsers})` : ""}. Unlocking Desktop
              or the extension unlocks both surfaces.
            </div>
          </div>
        </div>
        <div className="kv-bridge-actions">
          <button
            type="button"
            className="shell-pill-secondary kv-rect-btn"
            onClick={() => onNavigate("settings")}
          >
            Manage
          </button>
          <button
            type="button"
            className="kv-bridge-dismiss"
            aria-label="Hide browser extension status"
            title="Hide from Overview (re-enable in Settings → Autofill)"
            onClick={handleDismiss}
          >
            <CloseIcon className="win-icon-sm" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="fluent-card kv-bridge-card">
      <div className="kv-storage-left">
        <div className="kv-storage-icon">
          <GlobeIcon />
        </div>
        <div className="kv-storage-copy">
          <div className="kv-storage-title-row">
            <span className="card-title">Browser Extension</span>
            <span className="kv-badge-neutral">Not paired</span>
          </div>
          <div className="kv-label-muted">
            Autofill logins, 2FA codes, cards, and passkeys in Chrome, Edge &
            Firefox directly from this encrypted vault.
          </div>
        </div>
      </div>
      <div className="kv-bridge-actions">
        <button
          type="button"
          className="shell-pill-secondary kv-rect-btn"
          disabled={busy}
          onClick={() => void handleEnableBridge()}
        >
          {busy ? "Connecting..." : "Enable Browser Bridge"}
        </button>
        <button
          type="button"
          className="shell-pill-secondary kv-rect-btn"
          onClick={() => onNavigate("settings")}
        >
          Extension Setup
        </button>
        <button
          type="button"
          className="kv-bridge-dismiss"
          aria-label="Dismiss browser extension card"
          title="Dismiss (re-enable anytime in Settings → Autofill)"
          onClick={handleDismiss}
        >
          <CloseIcon className="win-icon-sm" />
        </button>
      </div>
    </div>
  );
}
