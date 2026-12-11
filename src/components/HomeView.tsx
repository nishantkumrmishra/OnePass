import { useMemo, useState } from "react";
import type {
  MainNavView,
  NewEntryType,
  VaultEntry,
  VaultUiPrefs,
} from "../types";
import { vaultClient, isTauriRuntime } from "../services/vaultClient";
import {
  analyzePasswordStrength,
  computeReusedPasswordIds,
  isCredentialEntry,
  scanVaultEntriesForBreaches,
} from "../utils/passwordSecurity";
import SiteFavicon from "./SiteFavicon";
import {
  FolderIcon,
  ForwardIcon,
  GenerateIcon,
  KeyIcon,
  PlusIcon,
  ShieldCheckIcon,
  UploadIcon,
} from "./WinIcons";

interface HomeViewProps {
  vaultPath: string;
  entries: VaultEntry[];
  vaultPrefs: VaultUiPrefs;
  onUpdateVaultPrefs: (next: VaultUiPrefs) => void;
  onUpdateEntriesAndPrefs: (
    nextEntries: VaultEntry[],
    nextPrefs: VaultUiPrefs,
  ) => void;
  onNavigate: (view: MainNavView) => void;
  onCreateEntry: (type?: NewEntryType) => void;
  onSelectEntry: (entryId: string) => void;
  onShowToast: (msg: string) => void;
}

export default function HomeView({
  vaultPath,
  entries,
  vaultPrefs,
  onUpdateVaultPrefs,
  onUpdateEntriesAndPrefs,
  onNavigate,
  onCreateEntry,
  onSelectEntry,
  onShowToast,
}: HomeViewProps) {
  const [backingUp, setBackingUp] = useState(false);
  const [scanningBreaches, setScanningBreaches] = useState(false);
  const [breachError, setBreachError] = useState("");

  const audit = useMemo(() => {
    const pwEntries = entries.filter(isCredentialEntry);
    const totalPw = Math.max(1, pwEntries.length);

    const strengthById = new Map<
      string,
      ReturnType<typeof analyzePasswordStrength>
    >();
    for (const e of pwEntries) {
      strengthById.set(
        e.id,
        analyzePasswordStrength(e.password, [e.name, e.email, e.url]),
      );
    }

    const reusedIds = computeReusedPasswordIds(entries);

    const leakedList = pwEntries.filter((e) => e.leaked);
    const weakList = pwEntries.filter((e) => {
      if (!e.password) return false;
      const live = strengthById.get(e.id);
      return (live?.strength ?? e.strength) === "Weak";
    });
    const reusedList = pwEntries.filter((e) => reusedIds.has(e.id));
    const missing2faList = pwEntries.filter(
      (e) => e.entryType === "password" && !e.has2fa,
    );

    const strongCount = pwEntries.filter(
      (e) => (strengthById.get(e.id)?.strength ?? e.strength) === "Strong",
    ).length;
    const fairCount = pwEntries.filter(
      (e) => (strengthById.get(e.id)?.strength ?? e.strength) === "Fair",
    ).length;
    const weakCount = weakList.length;

    const atRiskIds = new Set([
      ...leakedList.map((e) => e.id),
      ...weakList.map((e) => e.id),
      ...reusedList.map((e) => e.id),
    ]);
    const atRiskCount = atRiskIds.size;

    const healthPct =
      pwEntries.length === 0
        ? 100
        : Math.max(
            0,
            Math.round(
              ((pwEntries.length - atRiskCount) / pwEntries.length) * 100,
            ),
          );

    const avgStrengthPct =
      pwEntries.length === 0
        ? 100
        : Math.round(
            pwEntries.reduce(
              (acc, e) =>
                acc + (strengthById.get(e.id)?.strengthPct ?? e.strengthPct),
              0,
            ) / totalPw,
          );

    const totpCoveragePct =
      pwEntries.length === 0
        ? 0
        : Math.round(
            (pwEntries.filter((e) => e.has2fa).length / totalPw) * 100,
          );

    const uncheckedCount = pwEntries.filter(
      (e) => Boolean(e.password) && !e.leakCheckedAt,
    ).length;

    return {
      leakedList,
      weakList,
      reusedList,
      missing2faList,
      strongCount,
      fairCount,
      weakCount,
      atRiskCount,
      healthPct,
      avgStrengthPct,
      totpCoveragePct,
      totalPw: pwEntries.length,
      uncheckedCount,
    };
  }, [entries]);

  const handleBackup = async () => {
    if (backingUp) return;
    if (!isTauriRuntime()) {
      const now = new Date().toLocaleString([], {
        month: "short",
        day: "2-digit",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
      onUpdateVaultPrefs({ ...vaultPrefs, lastBackupAt: now });
      onShowToast("Vault backup timestamp recorded");
      return;
    }

    setBackingUp(true);
    try {
      const dest = await vaultClient.browseSaveFile({
        title: "Save Encrypted OnePass Vault Backup",
        defaultName: "OnePass-Backup.onepass",
        filterName: "OnePass Vault",
        extensions: ["onepass"],
      });
      if (!dest) return;
      await vaultClient.backupVaultToPath(dest);
      const now = new Date().toLocaleString([], {
        month: "short",
        day: "2-digit",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
      onUpdateVaultPrefs({ ...vaultPrefs, lastBackupAt: now });
      onShowToast("Encrypted vault backup saved");
    } catch (err) {
      onShowToast(
        err instanceof Error ? err.message : "Failed to save vault backup",
      );
    } finally {
      setBackingUp(false);
    }
  };

  const handleScanBreaches = async () => {
    if (scanningBreaches) return;
    if (audit.totalPw === 0) {
      onShowToast("Add password entries before running a breach check");
      return;
    }
    setScanningBreaches(true);
    setBreachError("");
    try {
      const result = await scanVaultEntriesForBreaches(entries);
      onUpdateEntriesAndPrefs(result.updatedEntries, {
        ...vaultPrefs,
        lastBreachScanAt: result.scannedAt,
      });
      if (result.leakedCount > 0) {
        onShowToast(
          `Found ${result.leakedCount} breached password${result.leakedCount > 1 ? "s" : ""}`,
        );
      } else {
        onShowToast(
          `Checked ${result.checkedCount} password${result.checkedCount === 1 ? "" : "s"} — no breaches found`,
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Unable to check breaches (offline)";
      setBreachError(msg);
      onShowToast("Offline or unable to reach breach service");
    } finally {
      setScanningBreaches(false);
    }
  };

  // Semi-open 240deg Vault Health Gauge geometry
  const radius = 32;
  const circumference = 2 * Math.PI * radius;
  const arcSpan = circumference * 0.72;
  const healthArc = (Math.min(100, audit.healthPct) / 100) * arcSpan;

  const priorityCards: {
    key: string;
    entry: VaultEntry;
    badge: string;
    badgeClass: string;
  }[] = [];
  const usedIds = new Set<string>();

  if (audit.leakedList[0]) {
    const e = audit.leakedList[0];
    usedIds.add(e.id);
    priorityCards.push({
      key: `leaked-${e.id}`,
      entry: e,
      badge: e.leakCount ? `Leaked (${e.leakCount.toLocaleString()}×)` : "Leaked",
      badgeClass: "kv-badge-error",
    });
  }
  const weakCandidate = audit.weakList.find((e) => !usedIds.has(e.id));
  if (weakCandidate) {
    usedIds.add(weakCandidate.id);
    priorityCards.push({
      key: `weak-${weakCandidate.id}`,
      entry: weakCandidate,
      badge: "Weak",
      badgeClass: "kv-badge-error",
    });
  }
  const reusedCandidate = audit.reusedList.find((e) => !usedIds.has(e.id));
  if (reusedCandidate) {
    usedIds.add(reusedCandidate.id);
    priorityCards.push({
      key: `reused-${reusedCandidate.id}`,
      entry: reusedCandidate,
      badge: "Reused",
      badgeClass: "kv-badge-neutral",
    });
  }
  if (priorityCards.length < 3) {
    const missing2faCandidate = audit.missing2faList.find(
      (e) => !usedIds.has(e.id),
    );
    if (missing2faCandidate) {
      priorityCards.push({
        key: `no2fa-${missing2faCandidate.id}`,
        entry: missing2faCandidate,
        badge: "No 2FA",
        badgeClass: "kv-pill-blue",
      });
    }
  }

  return (
    <section className="shell-view kv-home-view">
      <header className="view-header">
        <div>
          <h2 className="view-title">Security Overview</h2>
          <p className="view-subtitle">
            Local encryption, offline strength scoring, and anonymous breach
            checks.
          </p>
        </div>
        <div className="kv-header-actions">
          {audit.totalPw > 0 && (
            <button
              type="button"
              className="primary-btn compact-btn"
              disabled={scanningBreaches}
              onClick={() => void handleScanBreaches()}
            >
              {scanningBreaches ? "Checking..." : "Check Breaches"}
            </button>
          )}
          <button
            type="button"
            className="shell-pill-secondary kv-rect-btn"
            disabled={backingUp}
            onClick={() => void handleBackup()}
          >
            {backingUp ? "Backing Up..." : "Back Up Vault"}
          </button>
        </div>
      </header>

      {/* Compact Vault Location Bar */}
      <div className="fluent-card kv-storage-card">
        <div className="kv-storage-left">
          <div className="kv-storage-icon">
            <FolderIcon />
          </div>
          <div className="kv-storage-copy">
            <div className="kv-storage-title-row">
              <span className="card-title">Home Directory Vault</span>
              <span className="kv-pill-blue">Argon2id · XChaCha20</span>
            </div>
            <div className="mono-sm kv-truncate">
              {vaultPath} · {entries.length}{" "}
              {entries.length === 1 ? "entry" : "entries"} ·{" "}
              {vaultPrefs.lastBackupAt
                ? `Backed up ${vaultPrefs.lastBackupAt}`
                : "No local backup yet"}
            </div>
          </div>
        </div>
        <button
          type="button"
          className="shell-pill-secondary kv-rect-btn"
          onClick={() => onNavigate("settings")}
        >
          Change Path
        </button>
      </div>

      {audit.totalPw === 0 ? (
        /* Focused Empty-Vault Onboarding Prompt */
        <div className="kv-home-empty-stack">
          <article className="fluent-card kv-home-empty-hero">
            <div className="kv-home-empty-emblem" aria-hidden="true">
              <ShieldCheckIcon className="kv-home-empty-svg" />
            </div>
            <div className="kv-home-empty-copy">
              <h3 className="card-title">
                {entries.length === 0
                  ? "Your vault is ready — create your first password"
                  : "Add a login to enable security monitoring"}
              </h3>
              <p className="card-desc">
                {entries.length === 0
                  ? "Store website logins, 2FA authenticator keys, cards, or secure notes locally. Strength scoring and k-anonymity breach checks activate automatically."
                  : `You have ${entries.length} saved vault item${entries.length === 1 ? "" : "s"} and no logins yet. Add a login to audit password strength, reuse, and breaches.`}
              </p>
              <div className="kv-home-empty-actions">
                <button
                  type="button"
                  className="primary-btn compact-btn kv-home-cta-btn"
                  onClick={() => onCreateEntry("password")}
                >
                  <PlusIcon />
                  <span>Create Password</span>
                </button>
                <button
                  type="button"
                  className="shell-pill-secondary kv-rect-btn kv-home-cta-btn"
                  onClick={() => onNavigate("generate")}
                >
                  <GenerateIcon className="win-icon-sm" />
                  <span>Generate Password</span>
                </button>
                <button
                  type="button"
                  className="shell-pill-secondary kv-rect-btn kv-home-cta-btn"
                  onClick={() => onNavigate("settings")}
                >
                  <UploadIcon className="win-icon-sm" />
                  <span>Import Passwords</span>
                </button>
              </div>
            </div>
          </article>

          <div className="kv-home-empty-pillars">
            <button
              type="button"
              className="fluent-card kv-home-pillar-card"
              onClick={() => onCreateEntry("password")}
            >
              <div className="kv-home-pillar-icon">
                <KeyIcon className="win-icon-sm" />
              </div>
              <div className="kv-home-pillar-copy">
                <strong>Offline Strength Audit</strong>
                <span>zxcvbn scoring runs locally in memory</span>
              </div>
            </button>

            <button
              type="button"
              className="fluent-card kv-home-pillar-card"
              onClick={() => onNavigate("passwords")}
            >
              <div className="kv-home-pillar-icon">
                <ShieldCheckIcon className="win-icon-sm" />
              </div>
              <div className="kv-home-pillar-copy">
                <strong>Anonymous Breach Check</strong>
                <span>Checks SHA-1 prefix only, never raw passwords</span>
              </div>
            </button>

            <button
              type="button"
              className="fluent-card kv-home-pillar-card"
              onClick={() => onNavigate("generate")}
            >
              <div className="kv-home-pillar-icon">
                <GenerateIcon className="win-icon-sm" />
              </div>
              <div className="kv-home-pillar-copy">
                <strong>Synced Password Generator</strong>
                <span>One rule set shared across the vault</span>
              </div>
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Vault Health Summary & Risks Identified */}
          {vaultPrefs.showAtRiskNotifications && (
            <div className="kv-health-hero-grid">
              <article className="fluent-card kv-health-gauge-card">
                <div className="kv-gauge-wrap">
                  <svg width="82" height="82" viewBox="0 0 82 82">
                    <circle
                      cx="41"
                      cy="41"
                      r={radius}
                      fill="none"
                      className="kv-gauge-track"
                      strokeWidth="6.5"
                      strokeLinecap="round"
                      strokeDasharray={`${arcSpan} ${circumference}`}
                      transform="rotate(140 41 41)"
                    />
                    <circle
                      cx="41"
                      cy="41"
                      r={radius}
                      fill="none"
                      className={
                        audit.atRiskCount > 0
                          ? "kv-gauge-fill is-risk"
                          : "kv-gauge-fill is-safe"
                      }
                      strokeWidth="6.5"
                      strokeLinecap="round"
                      strokeDasharray={`${Math.max(10, healthArc)} ${circumference}`}
                      transform="rotate(140 41 41)"
                    />
                  </svg>
                  <div className="kv-gauge-center">
                    <span
                      className={`kv-gauge-pct ${audit.atRiskCount > 0 ? "is-risk" : "is-safe"}`}
                    >
                      {audit.healthPct}%
                    </span>
                    <span className="kv-gauge-sub">
                      {audit.atRiskCount > 0 ? "health" : "healthy"}
                    </span>
                  </div>
                </div>

                <div className="kv-health-copy">
                  <h3 className="card-title">
                    {audit.atRiskCount === 0
                      ? "Your vault looks healthy"
                      : audit.healthPct < 75
                        ? "Your vault risk needs attention"
                        : "Low vault risk detected"}
                  </h3>
                  <p className="card-desc">
                    {`${audit.atRiskCount} of ${audit.totalPw} ${audit.totalPw === 1 ? "login needs" : "logins need"} fixing or password rotation.`}
                  </p>
                  {breachError ? (
                    <p className="kv-breach-note is-warn">{breachError}</p>
                  ) : (
                    <p className="kv-breach-note">
                      {audit.uncheckedCount > 0 && !vaultPrefs.lastBreachScanAt
                        ? "Anonymous breach scan not run yet"
                        : vaultPrefs.lastBreachScanAt
                          ? `Breach scan: ${vaultPrefs.lastBreachScanAt}${audit.uncheckedCount > 0 ? ` (${audit.uncheckedCount} new)` : ""}`
                          : "Anonymous k-anonymity check ready"}
                    </p>
                  )}
                </div>
              </article>

              <div className="fluent-card kv-risks-list-card">
                <button
                  type="button"
                  className="kv-risk-item"
                  onClick={() =>
                    audit.leakedList[0]
                      ? onSelectEntry(audit.leakedList[0].id)
                      : void handleScanBreaches()
                  }
                >
                  <span
                    className={`kv-risk-badge ${
                      audit.leakedList.length > 0 ? "is-error" : "is-ok"
                    }`}
                  >
                    {audit.leakedList.length}
                  </span>
                  <div className="kv-risk-copy">
                    <span className="kv-risk-title">
                      {audit.leakedList.length > 0
                        ? `${audit.leakedList.length} exposed password${audit.leakedList.length > 1 ? "s" : ""}`
                        : audit.uncheckedCount > 0 &&
                            !vaultPrefs.lastBreachScanAt
                          ? "Not scanned for breaches"
                          : "No exposed passwords"}
                    </span>
                    <span className="kv-risk-desc">
                      {audit.uncheckedCount > 0 && !vaultPrefs.lastBreachScanAt
                        ? "Click to run anonymous HIBP k-anonymity check"
                        : "Checked via SHA-1 prefix (never sends passwords)"}
                    </span>
                  </div>
                  <ForwardIcon className="win-icon-sm kv-risk-arrow" />
                </button>

                <button
                  type="button"
                  className="kv-risk-item"
                  onClick={() =>
                    audit.weakList[0]
                      ? onSelectEntry(audit.weakList[0].id)
                      : onNavigate("passwords")
                  }
                >
                  <span
                    className={`kv-risk-badge ${
                      audit.weakList.length > 0 ? "is-warn" : "is-ok"
                    }`}
                  >
                    {audit.weakList.length}
                  </span>
                  <div className="kv-risk-copy">
                    <span className="kv-risk-title">
                      {audit.weakList.length > 0
                        ? `${audit.weakList.length} weak password${audit.weakList.length > 1 ? "s" : ""}`
                        : "No weak passwords"}
                    </span>
                    <span className="kv-risk-desc">
                      {audit.weakList.length > 0
                        ? "Common words, patterns, or short passwords detected"
                        : "All passwords meet offline zxcvbn strength targets"}
                    </span>
                  </div>
                  <ForwardIcon className="win-icon-sm kv-risk-arrow" />
                </button>

                <button
                  type="button"
                  className="kv-risk-item"
                  onClick={() =>
                    audit.reusedList[0]
                      ? onSelectEntry(audit.reusedList[0].id)
                      : onNavigate("passwords")
                  }
                >
                  <span
                    className={`kv-risk-badge ${
                      audit.reusedList.length > 0 ? "is-info" : "is-ok"
                    }`}
                  >
                    {audit.reusedList.length}
                  </span>
                  <div className="kv-risk-copy">
                    <span className="kv-risk-title">
                      {audit.reusedList.length > 0
                        ? `${audit.reusedList.length} reused password${audit.reusedList.length > 1 ? "s" : ""}`
                        : "All passwords unique"}
                    </span>
                    <span className="kv-risk-desc">
                      Cross-vault duplicate password audit
                    </span>
                  </div>
                  <ForwardIcon className="win-icon-sm kv-risk-arrow" />
                </button>
              </div>
            </div>
          )}

          {/* 2x2 Security Status Bars */}
          <div className="kv-audit-grid">
            <article className="fluent-card kv-audit-card">
              <div className="kv-audit-top">
                <div>
                  <h3 className="card-title">Password Strength</h3>
                  <p className="card-desc">
                    {audit.strongCount} strong · {audit.fairCount} fair ·{" "}
                    {audit.weakCount} weak
                  </p>
                </div>
                <span className="kv-stat-num kv-stat-primary">
                  {audit.avgStrengthPct}%
                </span>
              </div>
              <div className="kv-bar-track">
                <div
                  className="kv-bar-seg kv-seg-primary"
                  style={{
                    width: `${Math.round((audit.strongCount / Math.max(1, audit.totalPw)) * 100)}%`,
                  }}
                />
                <div
                  className="kv-bar-seg kv-seg-neutral"
                  style={{
                    width: `${Math.round((audit.fairCount / Math.max(1, audit.totalPw)) * 100)}%`,
                  }}
                />
                <div
                  className="kv-bar-seg kv-seg-error"
                  style={{
                    width: `${Math.round((audit.weakCount / Math.max(1, audit.totalPw)) * 100)}%`,
                  }}
                />
              </div>
              <div className="kv-audit-foot">
                <span className="kv-label-muted">
                  Offline zxcvbn entropy scoring
                </span>
                <button
                  type="button"
                  className="kv-link-btn"
                  onClick={() =>
                    audit.weakList[0]
                      ? onSelectEntry(audit.weakList[0].id)
                      : onNavigate("passwords")
                  }
                >
                  Review weak ({audit.weakCount})
                </button>
              </div>
            </article>

            <article className="fluent-card kv-audit-card">
              <div className="kv-audit-top">
                <div>
                  <h3 className="card-title">2FA Coverage</h3>
                  <p className="card-desc">
                    {audit.totalPw - audit.missing2faList.length} with TOTP ·{" "}
                    {audit.missing2faList.length} missing
                  </p>
                </div>
                <span className="kv-stat-num kv-stat-primary">
                  {audit.totpCoveragePct}%
                </span>
              </div>
              <div className="kv-bar-track">
                <div
                  className="kv-bar-seg kv-seg-primary"
                  style={{ width: `${audit.totpCoveragePct}%` }}
                />
              </div>
              <div className="kv-audit-foot">
                <span className="kv-label-muted">
                  {audit.missing2faList.length} login
                  {audit.missing2faList.length === 1 ? "" : "s"} missing 2FA
                </span>
                <button
                  type="button"
                  className="kv-link-btn"
                  onClick={() =>
                    audit.missing2faList[0]
                      ? onSelectEntry(audit.missing2faList[0].id)
                      : onNavigate("passwords")
                  }
                >
                  Add TOTP
                </button>
              </div>
            </article>
          </div>

          {/* Recommended Actions */}
          <section className="kv-actions-section">
            <div className="kv-actions-head">
              <h3 className="card-title">Recommended Actions</h3>
              <span className="kv-label-muted">
                {priorityCards.length > 0 ? "Priority items" : "All clear"}
              </span>
            </div>
            {priorityCards.length > 0 ? (
              <div className="kv-priority-grid">
                {priorityCards.map((card) => (
                  <button
                    key={card.key}
                    type="button"
                    className="fluent-card kv-priority-card"
                    onClick={() => onSelectEntry(card.entry.id)}
                  >
                    <div className="kv-entry-left">
                      <SiteFavicon
                        name={card.entry.name}
                        url={card.entry.url}
                        entryType={card.entry.entryType}
                        size="sm"
                      />
                      <div className="kv-priority-copy">
                        <strong>{card.entry.name}</strong>
                        <span>{card.entry.email}</span>
                      </div>
                    </div>
                    <span className={card.badgeClass}>{card.badge}</span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="fluent-card kv-priority-empty">
                <ShieldCheckIcon className="kv-priority-empty-icon" />
                <div className="kv-priority-copy">
                  <strong>No security actions needed</strong>
                  <span>
                    {audit.uncheckedCount > 0 && !vaultPrefs.lastBreachScanAt
                      ? "Your saved passwords pass offline strength, reuse, and 2FA checks. Run Check Breaches to verify against known leaks."
                      : "All saved logins pass strength, uniqueness, 2FA, and breach checks."}
                  </span>
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </section>
  );
}
