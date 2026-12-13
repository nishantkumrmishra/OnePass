import { useMemo, useState } from "react";
import {
  computeReusedPasswordIds,
  evaluatePasswordStrength,
  getEntryStatusBadge,
  isCredentialEntry,
} from "../../shared/passwordSecurity";
import type { ExtensionEntry } from "../../shared/types";
import {
  ArrowLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  KeyIcon,
  RefreshIcon,
  ShieldIcon,
} from "../icons";
import { SiteFavicon } from "./SiteFavicon";

type AuditCategory = "leaked" | "weak" | "reused" | "missing2fa";

interface StatusViewProps {
  entries: ExtensionEntry[];
  lastBreachScanAt?: string;
  onSubViewChange?: (active: boolean) => void;
  onOpenEntry: (entry: ExtensionEntry) => void;
  onGoToAdd: () => void;
  onScanBreaches: () => Promise<{ leakedCount: number }>;
}

export function StatusView({
  entries,
  lastBreachScanAt,
  onSubViewChange,
  onOpenEntry,
  onGoToAdd,
  onScanBreaches,
}: StatusViewProps) {
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState("");
  const [section, setSection] = useState<"menu" | AuditCategory>("menu");

  const openSection = (next: "menu" | AuditCategory) => {
    setSection(next);
    onSubViewChange?.(next !== "menu");
  };

  const audit = useMemo(() => {
    const creds = entries.filter(isCredentialEntry);
    const reusedIds = computeReusedPasswordIds(entries);

    const leakedList: ExtensionEntry[] = [];
    const weakList: ExtensionEntry[] = [];
    const reusedList: ExtensionEntry[] = [];
    const missing2faList: ExtensionEntry[] = [];
    let with2fa = 0;

    for (const entry of creds) {
      if (entry.totpSecret || entry.has2fa) {
        with2fa++;
      } else {
        missing2faList.push(entry);
      }
      if (entry.leaked) {
        leakedList.push(entry);
      }
      const res = evaluatePasswordStrength(entry.password);
      if (res.strength === "Weak") {
        weakList.push(entry);
      }
      if (reusedIds.has(entry.id)) {
        reusedList.push(entry);
      }
    }

    const totalCreds = creds.length;
    const score =
      totalCreds === 0
        ? 100
        : Math.max(
            0,
            Math.min(
              100,
              Math.round(
                100 -
                  ((leakedList.length * 30 +
                    weakList.length * 18 +
                    reusedList.length * 10) /
                    Math.max(1, totalCreds)) *
                    2,
              ),
            ),
          );

    return {
      totalItems: entries.length,
      totalCreds,
      leakedList,
      weakList,
      reusedList,
      missing2faList,
      with2fa,
      coveragePct:
        totalCreds > 0 ? Math.round((with2fa / totalCreds) * 100) : 0,
      score,
      reusedIds,
    };
  }, [entries]);

  const handleScan = async () => {
    setScanError("");
    setScanning(true);
    try {
      await onScanBreaches();
    } catch (err) {
      setScanError(
        err instanceof Error ? err.message : "Breach scan failed (offline).",
      );
    } finally {
      setScanning(false);
    }
  };

  if (section !== "menu") {
    const meta: Record<
      AuditCategory,
      { title: string; list: ExtensionEntry[]; emptyText: string }
    > = {
      leaked: {
        title: "Leaked Passwords",
        list: audit.leakedList,
        emptyText: "No exposed passwords found in known data breaches.",
      },
      weak: {
        title: "Weak Passwords",
        list: audit.weakList,
        emptyText: "All saved logins meet strong password targets.",
      },
      reused: {
        title: "Reused Passwords",
        list: audit.reusedList,
        emptyText: "Every login uses a unique password.",
      },
      missing2fa: {
        title: "Missing 2FA",
        list: audit.missing2faList,
        emptyText: "All saved logins already have 2FA / TOTP configured.",
      },
    };
    const current = meta[section];

    return (
      <>
        <main className="main-scroll with-nav" style={{ gap: 14 }}>
          <div className="row-between">
            <h2 style={{ fontSize: 17, fontWeight: 600 }}>{current.title}</h2>
            <span className="status-chip clean">
              {current.list.length} {current.list.length === 1 ? "item" : "items"}
            </span>
          </div>

          {current.list.length === 0 ? (
            <div className="fluent-list-group">
              <div className="fluent-list-row">
                <div className="muted" style={{ fontSize: 13 }}>
                  {current.emptyText}
                </div>
              </div>
            </div>
          ) : (
            <div className="fluent-list-group">
              {current.list.map((entry) => {
                const badge = getEntryStatusBadge(entry, audit.reusedIds);
                return (
                  <button
                    key={entry.id}
                    type="button"
                    className="fluent-list-row settings-group-row"
                    onClick={() => onOpenEntry(entry)}
                  >
                    <span className="settings-menu-left">
                      <SiteFavicon
                        name={entry.name}
                        url={entry.url}
                        entryType={entry.entryType}
                        size="sm"
                      />
                      <span style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 14, fontWeight: 600 }} className="truncate">
                          {entry.name || "Untitled"}
                        </div>
                        <div className="muted truncate" style={{ fontSize: 12 }}>
                          {entry.email || entry.url}
                        </div>
                      </span>
                    </span>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <span className={`status-chip ${badge.tone}`}>{badge.label}</span>
                      <ChevronRightIcon size={14} />
                    </span>
                  </button>
                );
              })}
            </div>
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
          <span className="muted" style={{ fontSize: 12 }}>
            Security Audit
          </span>
        </footer>
      </>
    );
  }

  const checkRows: Array<{
    id: AuditCategory;
    label: string;
    desc: string;
    count: number;
    tone: "clean" | "warn" | "danger";
    icon: React.ReactNode;
  }> = [
    {
      id: "leaked",
      label: "Leaked passwords",
      desc: "Flagged by k-anonymity breach check",
      count: audit.leakedList.length,
      tone: audit.leakedList.length > 0 ? "danger" : "clean",
      icon: <ShieldIcon size={15} />,
    },
    {
      id: "weak",
      label: "Weak passwords",
      desc: "Easy-to-guess or short passwords",
      count: audit.weakList.length,
      tone: audit.weakList.length > 0 ? "danger" : "clean",
      icon: <KeyIcon />,
    },
    {
      id: "reused",
      label: "Reused passwords",
      desc: "Same password across multiple logins",
      count: audit.reusedList.length,
      tone: audit.reusedList.length > 0 ? "warn" : "clean",
      icon: <RefreshIcon size={14} />,
    },
    {
      id: "missing2fa",
      label: "Missing 2FA",
      desc: "Logins without authenticator TOTP",
      count: audit.missing2faList.length,
      tone: audit.missing2faList.length > 0 ? "warn" : "clean",
      icon: <ClockIcon size={15} />,
    },
  ];

  const scanSubtitle = scanError
    ? scanError
    : lastBreachScanAt
      ? `Last checked ${new Date(lastBreachScanAt).toLocaleString([], {
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        })}`
      : "SHA-1 k-anonymity check";

  return (
    <main className="main-scroll with-nav" style={{ gap: 14 }}>
      <div className="row-between">
        <h1 style={{ fontSize: 17, fontWeight: 600 }}>Status</h1>
        <span
          className={`status-chip ${
            audit.score >= 80 ? "clean" : audit.score >= 55 ? "warn" : "danger"
          }`}
          style={{ fontSize: 12, fontWeight: 600, padding: "4px 10px" }}
        >
          {audit.score}% Healthy
        </span>
      </div>

      {/* Group 1: Security Audit Rows */}
      <div className="fluent-list-group">
        {checkRows.map((row) => (
          <button
            key={row.id}
            type="button"
            className="fluent-list-row settings-group-row"
            onClick={() => openSection(row.id)}
          >
            <span className="settings-menu-left">
              <span className="settings-menu-icon">{row.icon}</span>
              <span style={{ minWidth: 0 }}>
                <div style={{ fontSize: 14, fontWeight: 600 }}>
                  {row.label}
                </div>
                <div className="muted truncate" style={{ fontSize: 12 }}>
                  {row.desc}
                </div>
              </span>
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <span className={`status-chip ${row.tone}`}>
                {row.count === 0 ? "0" : row.count}
              </span>
              <ChevronRightIcon size={14} />
            </span>
          </button>
        ))}
      </div>

      {/* Group 2: Vault Overview & Breach Check */}
      <div className="fluent-list-group">
        <div className="fluent-list-row settings-group-row">
          <div style={{ fontSize: 13, fontWeight: 500 }}>Total vault items</div>
          <div className="muted" style={{ fontSize: 12.5 }}>
            {audit.totalItems} items · {audit.totalCreds} logins
          </div>
        </div>

        <div className="fluent-list-row settings-group-row">
          <div style={{ fontSize: 13, fontWeight: 500 }}>2FA protection</div>
          <div className="muted" style={{ fontSize: 12.5 }}>
            {audit.totalCreds > 0
              ? `${audit.coveragePct}% (${audit.with2fa}/${audit.totalCreds})`
              : "TOTP ready"}
          </div>
        </div>

        <div className="fluent-list-row settings-group-row">
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 500 }}>Breach scan</div>
            <div
              className="muted truncate"
              style={{
                fontSize: 11.5,
                color: scanError ? "var(--error)" : undefined,
              }}
            >
              {scanSubtitle}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-secondary-accent btn-sm"
            style={{ flexShrink: 0 }}
            disabled={scanning || audit.totalCreds === 0}
            onClick={() => void handleScan()}
          >
            {scanning ? "Scanning..." : "Scan"}
          </button>
        </div>
      </div>

      {audit.totalCreds === 0 && (
        <div className="fluent-list-group">
          <button
            type="button"
            className="fluent-list-row settings-group-row settings-lock-row"
            onClick={onGoToAdd}
          >
            <span style={{ fontSize: 13, fontWeight: 500, color: "var(--primary)" }}>
              Add your first login to run audits
            </span>
            <ChevronRightIcon size={14} />
          </button>
        </div>
      )}
    </main>
  );
}
