import { useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { APP_CONFIG, NAV_ITEMS } from "../config/appConfig";
import type { MainNavView, VaultEntry, VaultSessionState } from "../types";
import {
  BackIcon,
  CloseIcon,
  ForwardIcon,
  MaximizeIcon,
  MinimizeIcon,
  MoonIcon,
  RestoreIcon,
  SearchIcon,
  SunIcon,
  VaultLockIcon,
  VaultUnlockIcon,
} from "./WinIcons";

export interface SearchJumpTarget {
  id: string;
  category: "Entry" | "Page" | "Setting";
  title: string;
  subtitle: string;
  onSelect: () => void;
}

interface TitleBarProps {
  vaultState?: VaultSessionState;
  resolvedTheme?: "dark" | "light";
  onToggleTheme?: () => void;
  activeNav: MainNavView;
  searchQuery: string;
  entries: VaultEntry[];
  onSearchQueryChange: (q: string) => void;
  onNavigate: (view: MainNavView) => void;
  onSelectEntry: (entryId: string) => void;
  onLockVault?: () => void;
  canGoBack: boolean;
  canGoForward: boolean;
  onBack: () => void;
  onForward: () => void;
}

export default function TitleBar({
  vaultState = "unlocked",
  resolvedTheme = "light",
  onToggleTheme,
  activeNav,
  searchQuery,
  entries,
  onSearchQueryChange,
  onNavigate,
  onSelectEntry,
  onLockVault,
  canGoBack,
  canGoForward,
  onBack,
  onForward,
}: TitleBarProps) {
  const [isMaximized, setIsMaximized] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const searchBoxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const isTauri = "__TAURI_INTERNALS__" in window;
  const isUnlocked = vaultState === "unlocked";

  useEffect(() => {
    if (!isTauri) return;
    const win = getCurrentWindow();
    win.isMaximized().then(setIsMaximized).catch(() => {});
  }, [isTauri]);

  useEffect(() => {
    setSearchOpen(false);
    setHighlightedIndex(-1);
  }, [activeNav, vaultState]);

  useEffect(() => {
    setHighlightedIndex(-1);
  }, [searchQuery]);

  useEffect(() => {
    if (!searchOpen) return;
    const onDown = (e: MouseEvent) => {
      if (
        searchBoxRef.current &&
        !searchBoxRef.current.contains(e.target as Node)
      ) {
        setSearchOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [searchOpen]);

  useEffect(() => {
    if (!isUnlocked) return;
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && (k === "k" || k === "f")) {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [isUnlocked]);

  const handleMinimize = () => {
    if (!isTauri) return;
    void getCurrentWindow().minimize();
  };

  const handleToggleMaximize = async () => {
    if (!isTauri) return;
    const win = getCurrentWindow();
    await win.toggleMaximize();
    setIsMaximized(await win.isMaximized());
  };

  const handleClose = () => {
    if (!isTauri) return;
    void getCurrentWindow().close();
  };

  const results = useMemo<SearchJumpTarget[]>(() => {
    if (!isUnlocked) return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];

    const items: SearchJumpTarget[] = [];

    for (const entry of entries) {
      const hay =
        `${entry.name} ${entry.email} ${entry.url} ${entry.status}`.toLowerCase();
      if (hay.includes(q)) {
        items.push({
          id: `entry:${entry.id}`,
          category: "Entry",
          title: entry.name,
          subtitle: entry.email || entry.url,
          onSelect: () => onSelectEntry(entry.id),
        });
      }
    }

    for (const page of NAV_ITEMS) {
      const hay = `${page.label} ${page.subtitle} ${page.keywords}`.toLowerCase();
      if (hay.includes(q)) {
        items.push({
          id: `page:${page.id}`,
          category: "Page",
          title: page.label,
          subtitle: page.subtitle,
          onSelect: () => onNavigate(page.id),
        });
      }
    }

    const settingKeywords =
      "settings vault path tray leak monitoring auto lock appearance theme dark light system corners rounded sharp sidebar always on top shortcuts about import backup";
    if (settingKeywords.includes(q) || "settings".includes(q)) {
      items.push({
        id: "view:settings",
        category: "Setting",
        title: "Settings",
        subtitle: "Vault path, backup, import, system tray, and appearance",
        onSelect: () => onNavigate("settings"),
      });
    }

    return items.slice(0, 7);
  }, [isUnlocked, searchQuery, entries, onNavigate, onSelectEntry]);

  const showQuickJumpPopover =
    isUnlocked &&
    searchOpen &&
    searchQuery.trim().length > 0 &&
    results.length > 0;

  return (
    <header className="titlebar" data-tauri-drag-region>
      <div className="titlebar-left" data-tauri-drag-region>
        <div className="titlebar-brand" data-tauri-drag-region>
          <span className="titlebar-brand-badge" data-tauri-drag-region>
            <VaultLockIcon />
          </span>
          <h1
            className="app-title"
            data-tauri-drag-region
            aria-label={APP_CONFIG.brandName}
          >
            {APP_CONFIG.brandName}
          </h1>
        </div>

        {isUnlocked && (
          <div className="history-nav-controls">
            <button
              type="button"
              className="history-nav-btn"
              aria-label="Back"
              title="Back (Alt + Left / Mouse Back)"
              disabled={!canGoBack}
              onClick={onBack}
            >
              <BackIcon className="win-icon-sm" />
            </button>
            <button
              type="button"
              className="history-nav-btn"
              aria-label="Forward"
              title="Forward (Alt + Right / Mouse Forward)"
              disabled={!canGoForward}
              onClick={onForward}
            >
              <ForwardIcon className="win-icon-sm" />
            </button>
          </div>
        )}
      </div>

      {isUnlocked ? (
        <div className="titlebar-search-wrap" ref={searchBoxRef}>
          <SearchIcon className="titlebar-search-icon" aria-hidden="true" />
          <label htmlFor="app-top-search" className="sr-only">
            {APP_CONFIG.searchPlaceholder}
          </label>
          <input
            ref={inputRef}
            id="app-top-search"
            name="shell-top-search"
            type="text"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            className="titlebar-search-input"
            placeholder={APP_CONFIG.searchPlaceholder}
            value={searchQuery}
            onFocus={() => setSearchOpen(true)}
            onChange={(e) => {
              onSearchQueryChange(e.target.value);
              setSearchOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setSearchOpen(false);
                setHighlightedIndex(-1);
                inputRef.current?.blur();
              } else if (
                showQuickJumpPopover &&
                results.length > 0 &&
                e.key === "ArrowDown"
              ) {
                e.preventDefault();
                setHighlightedIndex((prev) =>
                  prev < results.length - 1 ? prev + 1 : 0,
                );
              } else if (
                showQuickJumpPopover &&
                results.length > 0 &&
                e.key === "ArrowUp"
              ) {
                e.preventDefault();
                setHighlightedIndex((prev) =>
                  prev > 0 ? prev - 1 : results.length - 1,
                );
              } else if (e.key === "Enter") {
                e.preventDefault();
                const target =
                  highlightedIndex >= 0
                    ? results[highlightedIndex]
                    : results[0];
                if (target) {
                  target.onSelect();
                  setSearchOpen(false);
                  setHighlightedIndex(-1);
                }
              }
            }}
          />
          {searchQuery.length > 0 && (
            <button
              type="button"
              className="titlebar-search-clear"
              aria-label="Clear search"
              onClick={() => {
                onSearchQueryChange("");
                inputRef.current?.focus();
              }}
            >
              <CloseIcon className="win-icon-sm" />
            </button>
          )}
          {showQuickJumpPopover && (
            <div className="titlebar-search-popover" role="listbox">
              {results.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={highlightedIndex === idx}
                  className={`titlebar-search-item ${
                    highlightedIndex === idx ? "is-highlighted" : ""
                  }`}
                  onMouseEnter={() => setHighlightedIndex(idx)}
                  onClick={() => {
                    item.onSelect();
                    setSearchOpen(false);
                    setHighlightedIndex(-1);
                  }}
                >
                  <span className="search-item-badge">{item.category}</span>
                  <span className="search-item-copy">
                    <strong>{item.title}</strong>
                    <span>{item.subtitle}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div data-tauri-drag-region />
      )}

      <div className="titlebar-right" data-tauri-drag-region>
        {!isUnlocked && onToggleTheme && (
          <button
            type="button"
            className="titlebar-theme-btn"
            aria-label={
              resolvedTheme === "dark"
                ? "Switch to Light Mode"
                : "Switch to Dark Mode"
            }
            title={
              resolvedTheme === "dark"
                ? "Switch to Light Mode"
                : "Switch to Dark Mode"
            }
            onClick={onToggleTheme}
          >
            {resolvedTheme === "dark" ? (
              <SunIcon className="win-icon-sm" />
            ) : (
              <MoonIcon className="win-icon-sm" />
            )}
          </button>
        )}

        {isUnlocked && onLockVault ? (
          <button
            type="button"
            className="vault-status-chip is-clickable"
            title="Click to lock vault"
            onClick={onLockVault}
          >
            <VaultUnlockIcon className="win-icon-sm" />
            <span>Unlocked</span>
          </button>
        ) : (
          <span
            className={`vault-status-chip ${
              vaultState === "locked" || vaultState === "pin_locked" ? "is-locked" : ""
            }`}
          >
            {vaultState === "locked" ||
            vaultState === "pin_locked" ||
            vaultState === "needs_setup" ? (
              <VaultLockIcon className="win-icon-sm" />
            ) : (
              <VaultUnlockIcon className="win-icon-sm" />
            )}
            <span>
              {vaultState === "pin_locked"
                ? "PIN Locked"
                : vaultState === "locked"
                  ? "Locked"
                  : vaultState === "needs_setup"
                    ? "Setup"
                    : "Unlocked"}
            </span>
          </span>
        )}
        <div className="caption-controls">
          <button
            type="button"
            className="caption-btn"
            aria-label="Minimize window"
            onClick={handleMinimize}
          >
            <MinimizeIcon className="caption-icon" />
          </button>
          <button
            type="button"
            className="caption-btn"
            aria-label={isMaximized ? "Restore window" : "Maximize window"}
            onClick={handleToggleMaximize}
          >
            {isMaximized ? (
              <RestoreIcon className="caption-icon" />
            ) : (
              <MaximizeIcon className="caption-icon" />
            )}
          </button>
          <button
            type="button"
            className="caption-btn caption-close"
            aria-label="Close window"
            onClick={handleClose}
          >
            <CloseIcon className="caption-icon" />
          </button>
        </div>
      </div>
    </header>
  );
}
