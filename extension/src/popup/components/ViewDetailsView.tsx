import { useEffect, useMemo, useState } from "react";
import { getApi } from "../../shared/browserApi";
import {
  computeReusedPasswordIds,
  getEntryStatusBadge,
} from "../../shared/passwordSecurity";
import {
  computeUpcomingTotpCodes,
  getTotpRemainingSeconds,
} from "../../shared/totp";
import type { ExtensionEntry } from "../../shared/types";
import { extractHostname, parseUrlSafe } from "../../shared/uriMatch";
import {
  ArrowLeftIcon,
  CopyIcon,
  DotsIcon,
  ExternalLinkIcon,
  EyeIcon,
  ShieldIcon,
  StarIcon,
  TrashIcon,
} from "../icons";
import { ConfirmDeleteModal } from "./ConfirmDeleteModal";
import { SiteFavicon } from "./SiteFavicon";

interface ViewDetailsViewProps {
  entry: ExtensionEntry;
  allEntries: ExtensionEntry[];
  onBack: () => void;
  onEdit: (entry: ExtensionEntry) => void;
  onDelete: (id: string) => Promise<void>;
  onToggleFavorite: (id: string) => Promise<void>;
  onAutofill: (entry: ExtensionEntry) => void;
  onCopy: (value: string, label: string, isSecret?: boolean) => Promise<void>;
}

const RING_CIRCUMFERENCE = 87.96;

export function ViewDetailsView({
  entry,
  allEntries,
  onBack,
  onEdit,
  onDelete,
  onToggleFavorite,
  onAutofill,
  onCopy,
}: ViewDetailsViewProps) {
  const [showPw, setShowPw] = useState(false);
  const [showCvv, setShowCvv] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const [totpCodes, setTotpCodes] = useState<[string, string, string]>([
    "••• •••",
    "••• •••",
    "••• •••",
  ]);
  const [totpSec, setTotpSec] = useState(getTotpRemainingSeconds());

  const reusedIds = useMemo(
    () => computeReusedPasswordIds(allEntries),
    [allEntries],
  );
  const badge = getEntryStatusBadge(entry, reusedIds);

  useEffect(() => {
    if (!entry.totpSecret) return;
    let active = true;
    const tick = async () => {
      try {
        const codes = await computeUpcomingTotpCodes(entry.totpSecret!);
        if (active) {
          setTotpCodes(codes);
          setTotpSec(getTotpRemainingSeconds());
        }
      } catch {
        /* ignore invalid base32 */
      }
    };
    void tick();
    const timer = window.setInterval(() => void tick(), 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [entry.totpSecret]);

  const flashCopy = async (val: string, label: string, isSecret = false) => {
    await onCopy(val, label, isSecret);
    setCopyStatus(`${label} copied`);
    window.setTimeout(() => setCopyStatus(""), 1200);
  };

  const openExternal = () => {
    const parsed = parseUrlSafe(entry.url);
    if (!parsed) return;
    const api = getApi();
    if (api.tabs?.create) {
      void api.tabs.create({ url: parsed.href });
    } else {
      window.open(parsed.href, "_blank", "noopener,noreferrer");
    }
  };

  const ringOffset = (RING_CIRCUMFERENCE * (1 - totpSec / 30)).toFixed(1);
  const displayHost = extractHostname(entry.url) || entry.url;
  const formattedEdited = entry.updatedAt
    ? new Date(entry.updatedAt).toLocaleString([], {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })
    : "Just now";

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand-row" style={{ minWidth: 0 }}>
          <span className="brand-badge sm">
            <ShieldIcon size={12} />
          </span>
          <span className="subview-title">
            {entry.entryType === "password" || entry.entryType === "totp"
              ? "Password Details"
              : "Item Details"}
          </span>
        </div>

        <span
          style={{
            fontSize: 12,
            color: "var(--primary)",
            opacity: copyStatus ? 1 : 0,
            transition: "opacity 150ms",
          }}
        >
          {copyStatus || "Copied"}
        </span>
      </header>

      <main className="main-scroll with-nav" style={{ gap: 10 }}>
        {/* Entry Header */}
        <div className="row-between" style={{ paddingBottom: 6 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              minWidth: 0,
            }}
          >
            <SiteFavicon
              name={entry.name}
              url={entry.url}
              entryType={entry.entryType}
              size="lg"
            />
            <div style={{ minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <h1
                  className="truncate"
                  style={{ fontSize: 17, fontWeight: 600 }}
                >
                  {entry.name || "Untitled"}
                </h1>
                <span className={`status-chip ${badge.tone}`}>
                  {badge.label}
                </span>
              </div>
              <div className="mono muted truncate" style={{ fontSize: 11.5 }}>
                {displayHost || entry.folder || entry.entryType}
              </div>
            </div>
          </div>

          <div
            style={{
              position: "relative",
              display: "flex",
              alignItems: "center",
              gap: 6,
              flexShrink: 0,
            }}
          >
            <button
              type="button"
              className={`icon-square-btn light ${entry.favorite ? "active-star" : ""}`}
              aria-label="Favorite item"
              onClick={() => void onToggleFavorite(entry.id)}
            >
              <StarIcon size={15} filled={Boolean(entry.favorite)} />
            </button>
            <button
              type="button"
              className="icon-square-btn light"
              aria-label="More options"
              onClick={() => setMoreOpen((v) => !v)}
            >
              <DotsIcon size={15} />
            </button>

            {moreOpen && (
              <div
                className="fab-menu"
                style={{
                  position: "absolute",
                  top: 38,
                  right: 0,
                  bottom: "auto",
                  width: 175,
                }}
              >
                {(entry.entryType === "password" ||
                  entry.entryType === "totp" ||
                  entry.entryType === "card" ||
                  entry.entryType === "about") && (
                  <button
                    type="button"
                    className="fab-menu-item"
                    onClick={() => {
                      setMoreOpen(false);
                      onAutofill(entry);
                    }}
                  >
                    <span className="fab-menu-indicator" aria-hidden="true" />
                    <span>Autofill on tab</span>
                  </button>
                )}
                {entry.folder && (
                  <div className="fab-menu-label">Folder: {entry.folder}</div>
                )}
                <button
                  type="button"
                  className="fab-menu-item"
                  onClick={() => {
                    setMoreOpen(false);
                    onEdit(entry);
                  }}
                >
                  <span className="fab-menu-indicator" aria-hidden="true" />
                  <span>Edit item</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Username Card */}
        {entry.email && (
          <div className="fluent-card row-between" style={{ padding: "11px 14px" }}>
            <div style={{ minWidth: 0 }}>
              <div className="muted" style={{ fontSize: 11.5 }}>
                Username
              </div>
              <div className="truncate" style={{ fontSize: 13 }}>
                {entry.email}
              </div>
            </div>
            <button
              type="button"
              className="icon-square-btn low"
              aria-label="Copy username"
              onClick={() => void flashCopy(entry.email, "Username")}
            >
              <CopyIcon size={14} />
            </button>
          </div>
        )}

        {/* Password Card */}
        {entry.password && (
          <div className="fluent-card row-between" style={{ padding: "11px 14px" }}>
            <div style={{ minWidth: 0 }}>
              <div className="muted" style={{ fontSize: 11.5 }}>
                Password
              </div>
              <div
                className="mono truncate"
                style={{ fontSize: 13, letterSpacing: showPw ? "0" : "0.08em" }}
              >
                {showPw ? entry.password : "•".repeat(Math.min(20, entry.password.length))}
              </div>
            </div>
            <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
              <button
                type="button"
                className="icon-square-btn low"
                aria-label="Show or hide password"
                onClick={() => setShowPw((v) => !v)}
              >
                <EyeIcon size={15} off={showPw} />
              </button>
              <button
                type="button"
                className="icon-square-btn low"
                aria-label="Copy password"
                onClick={() => void flashCopy(entry.password, "Password", true)}
              >
                <CopyIcon size={14} />
              </button>
            </div>
          </div>
        )}

        {/* TOTP Authenticator Card (3 consecutive codes + circular timer) */}
        {entry.totpSecret && (
          <div className="fluent-card row-between" style={{ padding: "11px 14px" }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                minWidth: 0,
              }}
            >
              <div
                style={{
                  position: "relative",
                  width: 36,
                  height: 36,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <svg
                  width="36"
                  height="36"
                  viewBox="0 0 36 36"
                  style={{ transform: "rotate(-90deg)" }}
                >
                  <circle
                    cx="18"
                    cy="18"
                    r="14"
                    fill="none"
                    stroke="var(--surface-highest)"
                    strokeWidth="2.6"
                  />
                  <circle
                    cx="18"
                    cy="18"
                    r="14"
                    fill="none"
                    stroke="var(--primary)"
                    strokeWidth="2.6"
                    strokeLinecap="round"
                    strokeDasharray={RING_CIRCUMFERENCE}
                    strokeDashoffset={ringOffset}
                  />
                </svg>
                <span
                  className="mono"
                  style={{
                    position: "absolute",
                    fontSize: 11,
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  {totpSec}
                </span>
              </div>

              <div style={{ minWidth: 0 }}>
                <div className="muted" style={{ fontSize: 11.5 }}>
                  TOTP Authenticator
                </div>
                <div
                  className="mono"
                  style={{
                    fontSize: 12.5,
                    display: "flex",
                    alignItems: "center",
                    gap: 5,
                    flexWrap: "wrap",
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  <span className="muted">{totpCodes[0]}</span>
                  <span style={{ color: "var(--outline)" }}>/</span>
                  <span style={{ fontWeight: 700, color: "var(--primary)" }}>
                    {totpCodes[1]}
                  </span>
                  <span style={{ color: "var(--outline)" }}>/</span>
                  <span className="muted">{totpCodes[2]}</span>
                </div>
              </div>
            </div>

            <button
              type="button"
              className="icon-square-btn low"
              aria-label="Copy TOTP code"
              onClick={() =>
                void flashCopy(totpCodes[1].replace(/\s+/g, ""), "TOTP")
              }
            >
              <CopyIcon size={14} />
            </button>
          </div>
        )}

        {/* Passkey Details */}
        {entry.entryType === "passkey" && entry.passkey && (
          <div
            className="fluent-card"
            style={{ display: "flex", flexDirection: "column", gap: 8 }}
          >
            <div className="muted" style={{ fontSize: 11.5 }}>
              WebAuthn Passkey (ES256 · FIDO2)
            </div>
            <div className="row-between">
              <span className="muted">Relying Party</span>
              <span className="mono">{entry.passkey.rpId}</span>
            </div>
            <div className="row-between">
              <span className="muted">Account</span>
              <span>{entry.passkey.userDisplayName || entry.passkey.userName}</span>
            </div>
            <div className="row-between">
              <span className="muted">Sign Count</span>
              <span className="mono">{entry.passkey.counter}</span>
            </div>
            <div className="row-between">
              <span className="muted">Credential ID</span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() =>
                  void flashCopy(entry.passkey!.credentialId, "Credential ID")
                }
              >
                Copy ID
              </button>
            </div>
          </div>
        )}

        {/* Card Details */}
        {entry.entryType === "card" && (
          <div className="fluent-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {entry.cardNumber && (
              <div className="row-between">
                <div>
                  <div className="muted" style={{ fontSize: 11.5 }}>
                    Card Number ({entry.cardNetwork || "Card"})
                  </div>
                  <div className="mono">{entry.cardNumber}</div>
                </div>
                <button
                  type="button"
                  className="icon-square-btn low"
                  onClick={() =>
                    void flashCopy(entry.cardNumber!, "Card number", true)
                  }
                >
                  <CopyIcon size={14} />
                </button>
              </div>
            )}
            <div className="row-between">
              <div>
                <div className="muted" style={{ fontSize: 11.5 }}>
                  Cardholder / Expiry
                </div>
                <div>
                  {entry.cardHolder || "—"}{" "}
                  {entry.cardExpMonth && entry.cardExpYear
                    ? `· ${entry.cardExpMonth}/${entry.cardExpYear}`
                    : ""}
                </div>
              </div>
              {entry.cardCvv && (
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span className="mono">
                    CVV: {showCvv ? entry.cardCvv : "•••"}
                  </span>
                  <button
                    type="button"
                    className="icon-square-btn low"
                    onClick={() => setShowCvv((v) => !v)}
                  >
                    <EyeIcon size={14} off={showCvv} />
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Secure Note */}
        {entry.entryType === "note" && entry.noteContent && (
          <div className="fluent-card">
            <div className="row-between" style={{ marginBottom: 6 }}>
              <span className="muted" style={{ fontSize: 11.5 }}>
                Secure Note
              </span>
              <button
                type="button"
                className="icon-square-btn low"
                onClick={() => void flashCopy(entry.noteContent!, "Note", true)}
              >
                <CopyIcon size={14} />
              </button>
            </div>
            <div style={{ whiteSpace: "pre-wrap", fontSize: 12.5 }}>
              {entry.noteContent}
            </div>
          </div>
        )}

        {/* SSH Key */}
        {entry.entryType === "key" && entry.keyValue && (
          <div className="fluent-card">
            <div className="row-between" style={{ marginBottom: 6 }}>
              <span className="muted" style={{ fontSize: 11.5 }}>
                SSH Key
              </span>
              <button
                type="button"
                className="icon-square-btn low"
                onClick={() => void flashCopy(entry.keyValue!, "SSH Key", true)}
              >
                <CopyIcon size={14} />
              </button>
            </div>
            <div
              className="mono"
              style={{ fontSize: 11.5, wordBreak: "break-all" }}
            >
              {entry.keyValue}
            </div>
          </div>
        )}

        {/* Identity */}
        {entry.entryType === "about" && (
          <div className="fluent-card" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div className="muted" style={{ fontSize: 11.5 }}>
              Identity Profile
            </div>
            {entry.phone && <div>Phone: {entry.phone}</div>}
            {entry.address && <div>Address: {entry.address}</div>}
            {(entry.city || entry.postalCode || entry.country) && (
              <div>
                {[entry.city, entry.postalCode, entry.country]
                  .filter(Boolean)
                  .join(", ")}
              </div>
            )}
          </div>
        )}

        {/* Website Card */}
        {entry.url && (
          <div className="fluent-card row-between" style={{ padding: "11px 14px" }}>
            <div style={{ minWidth: 0 }}>
              <div className="muted" style={{ fontSize: 11.5 }}>
                Website
              </div>
              <div className="mono truncate" style={{ fontSize: 12 }}>
                {entry.url}
              </div>
            </div>
            <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
              <button
                type="button"
                className="icon-square-btn low"
                aria-label="Open website in new tab"
                onClick={openExternal}
              >
                <ExternalLinkIcon size={14} />
              </button>
              <button
                type="button"
                className="icon-square-btn low"
                aria-label="Copy website"
                onClick={() => void flashCopy(entry.url, "Website")}
              >
                <CopyIcon size={14} />
              </button>
            </div>
          </div>
        )}

        {/* Item History Card */}
        <div
          className="fluent-card"
          style={{
            padding: "11px 14px",
            display: "flex",
            flexDirection: "column",
            gap: 2,
          }}
        >
          <div className="muted" style={{ fontSize: 11.5 }}>
            Item history
          </div>
          <div style={{ fontSize: 12.5 }}>Last edited</div>
          <div className="mono muted" style={{ fontSize: 11.5 }}>
            {formattedEdited}
          </div>
        </div>
      </main>

      <footer className="subview-footer">
        <div className="subview-footer-left">
          <button
            type="button"
            className="btn"
            style={{ padding: "8px 12px" }}
            onClick={onBack}
          >
            <ArrowLeftIcon size={14} />
            <span>Back</span>
          </button>
          {(entry.entryType === "password" ||
            entry.entryType === "totp" ||
            entry.entryType === "card" ||
            entry.entryType === "about") && (
            <button
              type="button"
              className="btn btn-secondary-accent"
              style={{ padding: "8px 13px" }}
              onClick={() => onAutofill(entry)}
            >
              Autofill
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            style={{ padding: "8px 16px" }}
            onClick={() => onEdit(entry)}
          >
            Edit
          </button>
        </div>

        <button
          type="button"
          className="btn-trash"
          aria-label="Delete item"
          onClick={() => setConfirmDeleteOpen(true)}
        >
          <TrashIcon size={16} />
        </button>
      </footer>

      <ConfirmDeleteModal
        open={confirmDeleteOpen}
        itemName={entry.name || "Untitled"}
        busy={deleting}
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={async () => {
          setDeleting(true);
          try {
            await onDelete(entry.id);
            setConfirmDeleteOpen(false);
          } finally {
            setDeleting(false);
          }
        }}
      />
    </div>
  );
}
