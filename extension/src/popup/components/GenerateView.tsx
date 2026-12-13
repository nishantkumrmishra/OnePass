import { useCallback, useEffect, useState } from "react";
import { storageGet, storageSet } from "../../shared/browserApi";
import {
  createGeneratorHistoryItem,
  generatePasswordFromConfig,
} from "../../shared/passwordGenerator";
import type {
  GeneratorConfig,
  GeneratorHistoryItem,
} from "../../shared/types";
import {
  ChevronRightIcon,
  CloseIcon,
  CopyIcon,
  HistoryIcon,
  RefreshIcon,
} from "../icons";

const GEN_HISTORY_KEY = "onepass_gen_history";
const MAX_HISTORY_ITEMS = 25;

interface GenerateViewProps {
  config: GeneratorConfig;
  onSaveConfig: (next: GeneratorConfig) => Promise<void>;
  onCopy: (value: string, label: string, isSecret?: boolean) => Promise<void>;
}

function renderColoredOutput(value: string) {
  return Array.from(value).map((ch, idx) => {
    if (/[0-9]/.test(ch)) {
      return (
        <span key={idx} className="kv-gen-ch-num">
          {ch}
        </span>
      );
    }
    if (/[^A-Za-z0-9]/.test(ch)) {
      return (
        <span key={idx} className="kv-gen-ch-sym">
          {ch}
        </span>
      );
    }
    return <span key={idx}>{ch}</span>;
  });
}

function formatHistoryTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export function GenerateView({
  config,
  onSaveConfig,
  onCopy,
}: GenerateViewProps) {
  const [password, setPassword] = useState(() =>
    generatePasswordFromConfig(config),
  );
  const [history, setHistory] = useState<GeneratorHistoryItem[]>([]);
  const [copiedBtn, setCopiedBtn] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [minNumbersDraft, setMinNumbersDraft] = useState(
    String(config.minNumbers),
  );
  const [minSpecialDraft, setMinSpecialDraft] = useState(
    String(config.minSpecial),
  );

  useEffect(() => {
    void storageGet<Record<string, unknown>>(GEN_HISTORY_KEY)
      .then((res) => {
        const stored = res[GEN_HISTORY_KEY];
        if (Array.isArray(stored)) {
          setHistory(
            stored.filter(
              (item): item is GeneratorHistoryItem =>
                Boolean(item) &&
                typeof (item as GeneratorHistoryItem).value === "string",
            ),
          );
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    setMinNumbersDraft(String(config.minNumbers));
  }, [config.minNumbers]);

  useEffect(() => {
    setMinSpecialDraft(String(config.minSpecial));
  }, [config.minSpecial]);

  const recordHistory = useCallback((pwValue: string) => {
    setHistory((prev) => {
      if (prev[0]?.value === pwValue) return prev;
      const next = [
        createGeneratorHistoryItem(pwValue),
        ...prev.filter((item) => item.value !== pwValue),
      ].slice(0, MAX_HISTORY_ITEMS);
      void storageSet({ [GEN_HISTORY_KEY]: next }).catch(() => {});
      return next;
    });
  }, []);

  const clearHistory = () => {
    setHistory([]);
    void storageSet({ [GEN_HISTORY_KEY]: [] }).catch(() => {});
  };

  const fillPct = (((config.length - 20) / (128 - 20)) * 100).toFixed(1);

  const regenerate = (cfg: GeneratorConfig = config) => {
    const prevPw = password;
    const next = generatePasswordFromConfig(cfg);
    setPassword(next);
    setHistory((prev) => {
      let merged = prev;
      if (prevPw && merged[0]?.value !== prevPw) {
        merged = [
          createGeneratorHistoryItem(prevPw),
          ...merged.filter((item) => item.value !== prevPw),
        ];
      }
      if (merged[0]?.value !== next) {
        merged = [
          createGeneratorHistoryItem(next),
          ...merged.filter((item) => item.value !== next),
        ];
      }
      const trimmed = merged.slice(0, MAX_HISTORY_ITEMS);
      void storageSet({ [GEN_HISTORY_KEY]: trimmed }).catch(() => {});
      return trimmed;
    });
  };

  const updateCfg = async (patch: Partial<GeneratorConfig>) => {
    const next: GeneratorConfig = { ...config, ...patch };
    if (!next.upper && !next.lower && !next.numbers && !next.symbols) {
      next.lower = true;
    }
    regenerate(next);
    await onSaveConfig(next);
  };

  const commitMinDraft = (
    key: "minNumbers" | "minSpecial",
    raw: string,
    setDraft: (v: string) => void,
  ) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setDraft("0");
      if (config[key] !== 0) void updateCfg({ [key]: 0 });
      return;
    }
    const parsed = Number(trimmed);
    if (Number.isNaN(parsed)) {
      setDraft(String(config[key]));
      return;
    }
    const clamped = Math.max(0, Math.min(16, Math.round(parsed)));
    setDraft(String(clamped));
    if (clamped !== config[key]) {
      void updateCfg({ [key]: clamped });
    }
  };

  const handleCopy = async () => {
    recordHistory(password);
    await onCopy(password, "Generated password", true);
    setCopiedBtn(true);
    window.setTimeout(() => setCopiedBtn(false), 1100);
  };

  return (
    <>
      <main className="main-scroll with-nav" style={{ gap: 11 }}>
        {/* Compact Generated Password Card */}
        <section className="fluent-card">
          <div className="gen-output-row">
            <div className="gen-output-text mono">
              {renderColoredOutput(password)}
            </div>
            <div className="gen-output-actions">
              <button
                type="button"
                className="icon-square-btn"
                title="Regenerate"
                aria-label="Regenerate password"
                onClick={() => regenerate()}
              >
                <RefreshIcon size={15} />
              </button>
              <button
                type="button"
                className="icon-square-btn"
                title={copiedBtn ? "Copied" : "Copy password"}
                aria-label="Copy generated password"
                style={
                  copiedBtn
                    ? {
                        background: "var(--primary-container)",
                        borderColor: "var(--primary-container)",
                        color: "var(--on-primary-container)",
                      }
                    : undefined
                }
                onClick={() => void handleCopy()}
              >
                <CopyIcon size={14} />
              </button>
              <button
                type="button"
                className="icon-square-btn"
                title="Password history"
                aria-label="Open password history"
                onClick={() => setHistoryOpen(true)}
              >
                <HistoryIcon size={15} />
              </button>
            </div>
          </div>
        </section>

        {/* Length Pole */}
        <section
          className="fluent-card"
          style={{ display: "flex", flexDirection: "column", gap: 6 }}
        >
          <div className="row-between">
            <label
              htmlFor="gen-length-pole"
              style={{ fontSize: 13.5, fontWeight: 600 }}
            >
              Length
            </label>
            <span
              className="mono"
              style={{
                padding: "2px 10px",
                borderRadius: 6,
                background: "var(--primary-container)",
                color: "var(--on-primary-container)",
                fontSize: 12,
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {config.length}
            </span>
          </div>

          <div className="pole-wrap">
            <div className="pole-track">
              <div className="pole-fill" style={{ width: `${fillPct}%` }} />
            </div>
            <input
              id="gen-length-pole"
              type="range"
              min={20}
              max={128}
              value={config.length}
              onChange={(e) => void updateCfg({ length: Number(e.target.value) })}
              className="vault-pole"
            />
          </div>

          <div
            className="row-between mono muted"
            style={{ fontSize: 11.5, fontVariantNumeric: "tabular-nums" }}
          >
            <span>20</span>
            <span>64</span>
            <span>128</span>
          </div>
        </section>

        {/* Include Options Card */}
        <section
          aria-label="Password options"
          className="fluent-card"
          style={{ display: "flex", flexDirection: "column", gap: 11 }}
        >
          <div style={{ fontSize: 13.5, fontWeight: 500 }}>Include</div>

          <div className="kv-include-row">
            {(
              [
                ["upper", "A-Z"],
                ["lower", "a-z"],
                ["numbers", "0-9"],
                ["symbols", "!@#$%^&*"],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="kv-check-item">
                <input
                  type="checkbox"
                  className="kv-checkbox"
                  checked={config[key]}
                  onChange={(e) => void updateCfg({ [key]: e.target.checked })}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>

          <div className="grid-2" style={{ gap: 10 }}>
            <label className="field">
              <span className="field-label">Minimum numbers</span>
              <input
                type="number"
                min={0}
                max={16}
                disabled={!config.numbers}
                className="input mono-input"
                value={minNumbersDraft}
                onChange={(e) => {
                  const raw = e.target.value;
                  setMinNumbersDraft(raw);
                  const parsed = Number(raw);
                  if (
                    raw.trim() !== "" &&
                    !Number.isNaN(parsed) &&
                    parsed >= 0 &&
                    parsed <= 16
                  ) {
                    void updateCfg({ minNumbers: Math.round(parsed) });
                  }
                }}
                onBlur={(e) =>
                  commitMinDraft(
                    "minNumbers",
                    e.target.value,
                    setMinNumbersDraft,
                  )
                }
              />
            </label>

            <label className="field">
              <span className="field-label">Minimum special</span>
              <input
                type="number"
                min={0}
                max={16}
                disabled={!config.symbols}
                className="input mono-input"
                value={minSpecialDraft}
                onChange={(e) => {
                  const raw = e.target.value;
                  setMinSpecialDraft(raw);
                  const parsed = Number(raw);
                  if (
                    raw.trim() !== "" &&
                    !Number.isNaN(parsed) &&
                    parsed >= 0 &&
                    parsed <= 16
                  ) {
                    void updateCfg({ minSpecial: Math.round(parsed) });
                  }
                }}
                onBlur={(e) =>
                  commitMinDraft(
                    "minSpecial",
                    e.target.value,
                    setMinSpecialDraft,
                  )
                }
              />
            </label>
          </div>

          <label className="kv-check-item">
            <input
              type="checkbox"
              className="kv-checkbox"
              checked={config.avoidAmbiguous}
              onChange={(e) =>
                void updateCfg({ avoidAmbiguous: e.target.checked })
              }
            />
            <span>Avoid ambiguous characters</span>
          </label>
        </section>

        {/* Password History Row */}
        <section className="fluent-list-group">
          <button
            type="button"
            className="fluent-list-row settings-group-row"
            onClick={() => setHistoryOpen(true)}
          >
            <span className="settings-menu-left">
              <span className="settings-menu-icon">
                <HistoryIcon size={14} />
              </span>
              <span style={{ fontSize: 13.5, fontWeight: 500 }}>
                Password history
              </span>
            </span>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                color: "var(--on-surface-variant)",
                fontSize: 12,
              }}
            >
              <span>{history.length}</span>
              <ChevronRightIcon size={14} />
            </span>
          </button>
        </section>
      </main>

      {/* 80% Area Password History Modal */}
      {historyOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Password history"
          onClick={() => setHistoryOpen(false)}
        >
          <div
            className="modal-card history-modal-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="history-modal-head">
              <div>
                <div style={{ fontSize: 15, fontWeight: 600 }}>
                  Password History
                </div>
                <div className="muted" style={{ fontSize: 11.5 }}>
                  Last {MAX_HISTORY_ITEMS} generated passwords
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                {history.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={clearHistory}
                  >
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  className="icon-square-btn"
                  aria-label="Close history"
                  onClick={() => setHistoryOpen(false)}
                >
                  <CloseIcon size={15} />
                </button>
              </div>
            </div>

            <div className="history-modal-scroll">
              {history.length === 0 ? (
                <div
                  className="fluent-card"
                  style={{ textAlign: "center", padding: "26px 16px" }}
                >
                  <div style={{ fontWeight: 600, marginBottom: 4 }}>
                    No generated history yet
                  </div>
                  <div className="muted">
                    Click Refresh or Copy to save passwords here.
                  </div>
                </div>
              ) : (
                <div className="fluent-list-group">
                  {history.map((item) => (
                    <div
                      key={item.id}
                      className="fluent-list-row"
                      style={{ padding: "8px 12px" }}
                    >
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div
                          className="mono truncate"
                          style={{ fontSize: 12.5, lineHeight: 1.4 }}
                        >
                          {renderColoredOutput(item.value)}
                        </div>
                        <div className="muted" style={{ fontSize: 11 }}>
                          {formatHistoryTime(item.createdAt)}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="icon-square-btn"
                        title="Copy password"
                        aria-label="Copy password from history"
                        onClick={() => void onCopy(item.value, "Password", true)}
                      >
                        <CopyIcon size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
