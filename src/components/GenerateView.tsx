import { useEffect, useRef, useState } from "react";
import type { GeneratorConfig, GeneratorHistoryItem } from "../types";
import {
  ChevronDownIcon,
  CopyIcon,
  HistoryIcon,
  RefreshIcon,
  TrashIcon,
} from "./WinIcons";

interface GenerateViewProps {
  config: GeneratorConfig;
  generated: string;
  history: GeneratorHistoryItem[];
  onChangeConfig: (next: GeneratorConfig) => void;
  onRegenerate: () => void;
  onRecordHistory: (value: string) => void;
  onClearHistory: () => void;
  onShowToast: (msg: string) => void;
}

export default function GenerateView({
  config,
  generated,
  history,
  onChangeConfig,
  onRegenerate,
  onRecordHistory,
  onClearHistory,
  onShowToast,
}: GenerateViewProps) {
  const [copied, setCopied] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [lengthDraft, setLengthDraft] = useState<string>(String(config.length));
  const [minNumbersDraft, setMinNumbersDraft] = useState<string>(
    String(config.minNumbers),
  );
  const [minSpecialDraft, setMinSpecialDraft] = useState<string>(
    String(config.minSpecial),
  );
  const viewRef = useRef<HTMLElement>(null);

  useEffect(() => {
    setLengthDraft(String(config.length));
  }, [config.length]);

  useEffect(() => {
    setMinNumbersDraft(String(config.minNumbers));
  }, [config.minNumbers]);

  useEffect(() => {
    setMinSpecialDraft(String(config.minSpecial));
  }, [config.minSpecial]);

  useEffect(() => {
    if (!historyOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setHistoryOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [historyOpen]);

  const toggleHistoryOpen = () => {
    setHistoryOpen((prev) => {
      const next = !prev;
      if (next) {
        viewRef.current?.closest(".shell-main")?.scrollTo({ top: 0 });
      }
      return next;
    });
  };

  const fillPct = ((config.length - 20) / (128 - 20)) * 100;

  const toggleOption = (key: "symbols" | "upper" | "lower" | "numbers") => {
    const next = { ...config, [key]: !config[key] };
    if (!next.symbols && !next.upper && !next.lower && !next.numbers) {
      return;
    }
    onChangeConfig(next);
  };

  const handleCopy = (val = generated, shouldRecord = true) => {
    if (shouldRecord) {
      onRecordHistory(val);
    }
    if (navigator.clipboard) {
      navigator.clipboard.writeText(val).catch(() => {});
    }
    if (val === generated) setCopied(true);
    onShowToast("Copied to clipboard");
    window.setTimeout(() => setCopied(false), 1200);
  };

  const renderColoredOutput = (text: string) => {
    return Array.from(text).map((ch, idx) => {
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
  };

  const commitLengthDraft = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setLengthDraft(String(config.length));
      return;
    }
    const parsed = Number(trimmed);
    if (Number.isNaN(parsed)) {
      setLengthDraft(String(config.length));
      return;
    }
    const clamped = Math.max(20, Math.min(128, Math.round(parsed)));
    setLengthDraft(String(clamped));
    if (clamped !== config.length) {
      onChangeConfig({ ...config, length: clamped });
    }
  };

  const commitMinDraft = (
    key: "minNumbers" | "minSpecial",
    raw: string,
    setDraft: (v: string) => void,
  ) => {
    const current = config[key];
    const trimmed = raw.trim();
    if (!trimmed) {
      const fallback = 0;
      setDraft("0");
      if (current !== fallback) {
        onChangeConfig({ ...config, [key]: fallback });
      }
      return;
    }
    const parsed = Number(trimmed);
    if (Number.isNaN(parsed)) {
      setDraft(String(current));
      return;
    }
    const clamped = Math.max(0, Math.min(16, Math.round(parsed)));
    setDraft(String(clamped));
    if (clamped !== current) {
      onChangeConfig({ ...config, [key]: clamped });
    }
  };

  return (
    <section
      ref={viewRef}
      className={`shell-view kv-gen-view ${historyOpen ? "is-history-open" : ""}`}
    >
      <header className="view-header">
        <div>
          <h2 className="view-title">Generate</h2>
          <p className="view-subtitle">
            Choose password length and character sets.
          </p>
        </div>
      </header>

      <div className="kv-gen-body">
        {/* Generated Output Card (with color-coded character classes) */}
        <div className="fluent-card kv-gen-output-card">
          <div className="kv-gen-output-text">
            {renderColoredOutput(generated)}
          </div>
          <div className="kv-gen-output-actions">
            <button
              type="button"
              aria-label="Regenerate"
              title="Regenerate"
              className="kv-icon-square-btn"
              onClick={() => {
                setCopied(false);
                onRegenerate();
              }}
            >
              <RefreshIcon />
            </button>
            <button
              type="button"
              className="primary-btn compact-btn"
              onClick={() => handleCopy(generated, true)}
            >
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </div>

        <div className="fluent-card kv-gen-slider-card">
          <div className="kv-gen-slider-head">
            <div>
              <label htmlFor="gen-length-pole" className="card-title">
                Length
              </label>
              <p className="card-desc">Value must be between 20 and 128.</p>
            </div>
            <input
              type="number"
              min={20}
              max={128}
              aria-label="Password length number"
              className="kv-length-input"
              value={lengthDraft}
              onChange={(e) => {
                const raw = e.target.value;
                setLengthDraft(raw);
                const parsed = Number(raw);
                if (
                  raw.trim() !== "" &&
                  !Number.isNaN(parsed) &&
                  parsed >= 20 &&
                  parsed <= 128
                ) {
                  onChangeConfig({
                    ...config,
                    length: Math.round(parsed),
                  });
                }
              }}
              onBlur={(e) => commitLengthDraft(e.target.value)}
            />
          </div>

          <div className="kv-pole-wrap">
            <div className="kv-pole-track">
              <div className="kv-pole-fill" style={{ width: `${fillPct}%` }} />
            </div>
            <input
              id="gen-length-pole"
              type="range"
              min={20}
              max={128}
              value={config.length}
              onChange={(e) =>
                onChangeConfig({ ...config, length: Number(e.target.value) })
              }
              className="kv-pole-input"
            />
          </div>

          <div className="kv-pole-markers mono-sm">
            <span>20</span>
            <span>64</span>
            <span>128</span>
          </div>
        </div>

        <div className="kv-char-grid">
          <label className="fluent-card kv-char-card">
            <div>
              <div className="kv-char-title">Capital Letters</div>
              <div className="mono-sm">A–Z</div>
            </div>
            <input
              type="checkbox"
              checked={config.upper}
              onChange={() => toggleOption("upper")}
              className="kv-checkbox"
            />
          </label>

          <label className="fluent-card kv-char-card">
            <div>
              <div className="kv-char-title">Small Letters</div>
              <div className="mono-sm">a–z</div>
            </div>
            <input
              type="checkbox"
              checked={config.lower}
              onChange={() => toggleOption("lower")}
              className="kv-checkbox"
            />
          </label>

          <label className="fluent-card kv-char-card">
            <div>
              <div className="kv-char-title">Numbers</div>
              <div className="mono-sm">0–9</div>
            </div>
            <input
              type="checkbox"
              checked={config.numbers}
              onChange={() => toggleOption("numbers")}
              className="kv-checkbox"
            />
          </label>

          <label className="fluent-card kv-char-card">
            <div>
              <div className="kv-char-title">Symbols</div>
              <div className="mono-sm">!@#$%^&amp;*</div>
            </div>
            <input
              type="checkbox"
              checked={config.symbols}
              onChange={() => toggleOption("symbols")}
              className="kv-checkbox"
            />
          </label>
        </div>

        <div className="fluent-card kv-gen-extra-card">
          <div className="kv-form-2col">
            <label className="kv-input-group">
              <span className="kv-field-label">Minimum numbers</span>
              <input
                type="number"
                min={0}
                max={16}
                className="kv-input"
                value={minNumbersDraft}
                disabled={!config.numbers}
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
                    onChangeConfig({
                      ...config,
                      minNumbers: Math.round(parsed),
                    });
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
            <label className="kv-input-group">
              <span className="kv-field-label">Minimum special</span>
              <input
                type="number"
                min={0}
                max={16}
                className="kv-input"
                value={minSpecialDraft}
                disabled={!config.symbols}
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
                    onChangeConfig({
                      ...config,
                      minSpecial: Math.round(parsed),
                    });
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

          <label className="kv-check-row">
            <input
              type="checkbox"
              checked={config.avoidAmbiguous}
              onChange={(e) =>
                onChangeConfig({
                  ...config,
                  avoidAmbiguous: e.target.checked,
                })
              }
              className="kv-checkbox"
            />
            <span>Avoid ambiguous characters (0, O, 1, l, I)</span>
          </label>
        </div>

        {/* Generator History Row / Expandable Panel */}
        <div
          className={`fluent-card kv-gen-history-card ${historyOpen ? "is-open" : ""}`}
        >
          <button
            type="button"
            className="kv-gen-history-trigger"
            onClick={toggleHistoryOpen}
            aria-expanded={historyOpen}
          >
            <span className="kv-gen-history-left">
              <HistoryIcon />
              <span>Generator history</span>
              <span className="kv-pill-blue">{history.length}</span>
            </span>
            <ChevronDownIcon
              className={`win-icon-sm kv-history-chevron ${
                historyOpen ? "is-open" : ""
              }`}
            />
          </button>

          {historyOpen && (
            <div className="kv-gen-history-list">
              {history.length === 0 ? (
                <div className="kv-label-muted kv-gen-history-empty">
                  No generated values yet.
                </div>
              ) : (
                <>
                  <div className="kv-gen-history-toolbar">
                    <span className="kv-label-muted">
                      Session history (cleared when locked)
                    </span>
                    <button
                      type="button"
                      className="kv-link-btn kv-link-error"
                      onClick={onClearHistory}
                    >
                      <TrashIcon /> Clear
                    </button>
                  </div>
                  <div className="kv-gen-history-items">
                    {history.map((item) => (
                      <div key={item.id} className="kv-gen-history-row">
                        <div className="kv-field-copy kv-flex-1">
                          <div className="kv-field-val kv-truncate">
                            {renderColoredOutput(item.value)}
                          </div>
                          <div className="kv-label-muted">{item.createdAt}</div>
                        </div>
                        <button
                          type="button"
                          className="kv-row-action-btn"
                          onClick={() => handleCopy(item.value, false)}
                        >
                          <CopyIcon /> Copy
                        </button>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
