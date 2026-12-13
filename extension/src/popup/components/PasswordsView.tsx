import { useEffect, useMemo, useRef, useState } from "react";
import { getApi } from "../../shared/browserApi";
import {
  computeReusedPasswordIds,
  getEntryStatusBadge,
} from "../../shared/passwordSecurity";
import { computeTotpCode } from "../../shared/totp";
import type {
  EntryType,
  ExtensionEntry,
  PendingSave,
} from "../../shared/types";
import { extractHostname, isHttpUrl, parseUrlSafe } from "../../shared/uriMatch";
import {
  CardIcon,
  ClockIcon,
  CopyIcon,
  EditIcon,
  ExternalLinkIcon,
  EyeIcon,
  FilterIcon,
  FolderIcon,
  GlobeIcon,
  IdentityIcon,
  KeyIcon,
  NoteIcon,
  PlusIcon,
  SearchIcon,
  StarIcon,
  TrashIcon,
  UserIcon,
  VerticalDotsIcon,
} from "../icons";
import { ConfirmDeleteModal } from "./ConfirmDeleteModal";
import { SiteFavicon } from "./SiteFavicon";

type ListFilter = "all" | "fav" | "leaked" | "weak";

interface RowMenuState {
  entry: ExtensionEntry;
  key: string;
  top?: number;
  bottom?: number;
  right: number;
}

interface PasswordsViewProps {
  activeUrl: string;
  matches: ExtensionEntry[];
  entries: ExtensionEntry[];
  folders: string[];
  pendingSave: PendingSave | null;
  onAutofill: (entry: ExtensionEntry) => void;
  onOpenEntry: (entry: ExtensionEntry) => void;
  onEditEntry: (entry: ExtensionEntry) => void;
  onCreateEntry: (entryType: EntryType) => void;
  onToggleFavorite: (id: string) => Promise<void>;
  onCloneEntry: (entry: ExtensionEntry) => Promise<void>;
  onDeleteEntry: (id: string) => Promise<void>;
  onCreateFolder: (folder: string) => Promise<void>;
  onDeleteFolder: (folder: string) => Promise<void>;
  onCommitPending: (id: string) => Promise<void>;
  onDismissPending: (id: string) => Promise<void>;
  onCopy: (value: string, label: string, isSecret?: boolean) => Promise<void>;
}

export function PasswordsView({
  activeUrl,
  matches,
  entries,
  folders,
  pendingSave,
  onAutofill,
  onOpenEntry,
  onEditEntry,
  onCreateEntry,
  onToggleFavorite,
  onCloneEntry,
  onDeleteEntry,
  onCreateFolder,
  onDeleteFolder,
  onCommitPending,
  onDismissPending,
  onCopy,
}: PasswordsViewProps) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ListFilter>("all");
  const [folderFilter, setFolderFilter] = useState<string>("");
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [fabOpen, setFabOpen] = useState(false);
  const [rowMenu, setRowMenu] = useState<RowMenuState | null>(null);
  const [pendingDelete, setPendingDelete] = useState<ExtensionEntry | null>(
    null,
  );
  const [pendingDeleteFolder, setPendingDeleteFolder] = useState<string | null>(
    null,
  );
  const [deleting, setDeleting] = useState(false);
  const [filledId, setFilledId] = useState<string | null>(null);
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");

  const fabMenuRef = useRef<HTMLDivElement | null>(null);
  const fabBtnRef = useRef<HTMLButtonElement | null>(null);
  const filterWrapRef = useRef<HTMLDivElement | null>(null);
  const rowMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        fabOpen &&
        !fabMenuRef.current?.contains(target) &&
        !fabBtnRef.current?.contains(target)
      ) {
        setFabOpen(false);
      }
      if (filterMenuOpen && !filterWrapRef.current?.contains(target)) {
        setFilterMenuOpen(false);
      }
      if (rowMenu && !rowMenuRef.current?.contains(target)) {
        setRowMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setRowMenu(null);
        setFabOpen(false);
        setFilterMenuOpen(false);
      }
    };
    document.addEventListener("click", onDocClick);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("click", onDocClick);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [fabOpen, filterMenuOpen, rowMenu]);

  const reusedIds = useMemo(() => computeReusedPasswordIds(entries), [entries]);

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((e) => {
      const matchQ =
        !q ||
        e.name.toLowerCase().includes(q) ||
        e.email.toLowerCase().includes(q) ||
        e.url.toLowerCase().includes(q) ||
        (e.folder ?? "").toLowerCase().includes(q);
      if (!matchQ) return false;
      if (folderFilter && (e.folder ?? "") !== folderFilter) return false;
      if (filter === "fav") return Boolean(e.favorite);
      const badge = getEntryStatusBadge(e, reusedIds);
      if (filter === "leaked") return badge.label === "Leaked";
      if (filter === "weak") {
        return badge.label === "Weak" || badge.label === "Reused";
      }
      return true;
    });
  }, [entries, search, filter, folderFilter, reusedIds]);

  const isRealWebsite = isHttpUrl(activeUrl);
  const activeHost = isRealWebsite ? extractHostname(activeUrl) : "";
  const hasSuggestions = isRealWebsite && matches.length > 0;
  const activeFilterActive = filter !== "all" || folderFilter !== "";

  const openEntryUrl = (rawUrl: string) => {
    const parsed = parseUrlSafe(rawUrl);
    if (!parsed) return;
    const api = getApi();
    if (api.tabs?.create) {
      void api.tabs.create({ url: parsed.href });
    } else {
      window.open(parsed.href, "_blank", "noopener,noreferrer");
    }
  };

  const handleFolderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    await onCreateFolder(newFolderName.trim());
    setNewFolderName("");
    setFolderModalOpen(false);
  };

  const openRowMenu = (
    e: React.MouseEvent<HTMLButtonElement>,
    entry: ExtensionEntry,
    key: string,
  ) => {
    e.stopPropagation();
    if (rowMenu?.key === key) {
      setRowMenu(null);
      return;
    }
    setFabOpen(false);
    setFilterMenuOpen(false);
    const rect = e.currentTarget.getBoundingClientRect();
    const right = Math.max(12, window.innerWidth - rect.right);
    const openUp = rect.bottom + 250 > window.innerHeight - 62;
    setRowMenu({
      entry,
      key,
      top: openUp ? undefined : rect.bottom + 4,
      bottom: openUp ? window.innerHeight - rect.top + 4 : undefined,
      right,
    });
  };

  return (
    <>
      <main
        className="main-scroll with-nav"
        style={{ gap: 12 }}
        onScroll={() => {
          if (rowMenu) setRowMenu(null);
        }}
      >
        {/* Pending Save Banner */}
        {pendingSave && (
          <div className="fluent-card" style={{ borderColor: "var(--primary)" }}>
            <div style={{ fontWeight: 600, fontSize: 13 }}>
              {pendingSave.existingEntryId
                ? `Update login for ${pendingSave.name}?`
                : `Save captured login for ${pendingSave.name}?`}
            </div>
            <div className="muted truncate" style={{ margin: "2px 0 10px" }}>
              {pendingSave.email} · {pendingSave.origin}
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void onCommitPending(pendingSave.id)}
              >
                {pendingSave.existingEntryId ? "Update" : "Save"}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void onDismissPending(pendingSave.id)}
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Search + Filter Icon Toolbar (clean Bitwarden-style layout) */}
        <div className="search-toolbar" ref={filterWrapRef} style={{ position: "relative" }}>
          <div className="search-wrap">
            <span className="search-icon">
              <SearchIcon size={16} />
            </span>
            <input
              type="search"
              className="input search-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search vault..."
              aria-label="Search passwords"
            />
          </div>

          <button
            type="button"
            className="icon-square-btn"
            style={{
              height: 37,
              width: 37,
              ...(activeFilterActive
                ? {
                    background: "var(--secondary-container)",
                    color: "var(--on-secondary-container)",
                    borderColor: "var(--primary)",
                  }
                : {}),
            }}
            aria-label="Filter items"
            title="Filter items"
            onClick={(e) => {
              e.stopPropagation();
              setFilterMenuOpen((v) => !v);
            }}
          >
            <FilterIcon size={16} />
          </button>

          {filterMenuOpen && (
            <div
              className="fab-menu"
              style={{
                position: "absolute",
                top: 43,
                right: 0,
                bottom: "auto",
                width: 190,
              }}
            >
              {(
                [
                  ["all", "All items"],
                  ["fav", "Favorites"],
                  ["leaked", "Leaked"],
                  ["weak", "Weak / Reused"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className="fab-menu-item"
                  onClick={() => {
                    setFilter(id);
                    setFilterMenuOpen(false);
                  }}
                >
                  <span
                    className="fab-menu-indicator"
                    style={filter === id ? { opacity: 1 } : undefined}
                  />
                  <span style={filter === id ? { fontWeight: 600 } : undefined}>
                    {label}
                  </span>
                </button>
              ))}

              {folders.length > 0 && (
                <>
                  <div className="fab-menu-divider" />
                  <button
                    type="button"
                    className="fab-menu-item"
                    onClick={() => {
                      setFolderFilter("");
                      setFilterMenuOpen(false);
                    }}
                  >
                    <span
                      className="fab-menu-indicator"
                      style={!folderFilter ? { opacity: 1 } : undefined}
                    />
                    <span>All folders</span>
                  </button>
                  {folders.map((f) => (
                    <div key={f} className="filter-folder-row">
                      <button
                        type="button"
                        className="fab-menu-item"
                        style={{ flex: 1, minWidth: 0 }}
                        onClick={() => {
                          setFolderFilter(f);
                          setFilterMenuOpen(false);
                        }}
                      >
                        <span
                          className="fab-menu-indicator"
                          style={folderFilter === f ? { opacity: 1 } : undefined}
                        />
                        <span className="truncate">{f}</span>
                      </button>
                      <button
                        type="button"
                        className="row-action-btn folder-delete-btn"
                        title={`Delete folder ${f}`}
                        aria-label={`Delete folder ${f}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setFilterMenuOpen(false);
                          setPendingDeleteFolder(f);
                        }}
                      >
                        <TrashIcon size={13} />
                      </button>
                    </div>
                  ))}
                </>
              )}
            </div>
          )}
        </div>

        {/* Active filter pill only when filtered */}
        {activeFilterActive && (
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {filter !== "all" && (
              <button
                type="button"
                className="filter-pill active"
                onClick={() => setFilter("all")}
              >
                {filter === "fav"
                  ? "Favorites ×"
                  : filter === "leaked"
                    ? "Leaked ×"
                    : "Weak / Reused ×"}
              </button>
            )}
            {folderFilter && (
              <button
                type="button"
                className="filter-pill active"
                onClick={() => setFolderFilter("")}
              >
                {folderFilter} ×
              </button>
            )}
          </div>
        )}

        {/* Suggested for active website (shown ONLY when matches exist for real http/https tab) */}
        {hasSuggestions && (
          <section aria-label="Suggested for current tab">
            <div className="row-between" style={{ marginBottom: 6 }}>
              <span className="muted" style={{ fontSize: 12 }}>
                Autofill for {activeHost}
              </span>
              <span
                style={{ fontSize: 11.5, color: "var(--primary)", fontWeight: 500 }}
              >
                {matches.length} ready
              </span>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {matches.slice(0, 3).map((match) => (
                <div
                  key={match.id}
                  className="entry-row"
                  style={{ padding: "9px 11px" }}
                  onClick={() => onOpenEntry(match)}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      minWidth: 0,
                      flex: 1,
                    }}
                  >
                    <SiteFavicon
                      name={match.name}
                      url={match.url}
                      entryType={match.entryType}
                    />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 14, fontWeight: 600 }} className="truncate">
                        {match.name}
                      </div>
                      <div className="muted truncate" style={{ fontSize: 12 }}>
                        {match.email || match.url}
                      </div>
                    </div>
                  </div>
                  <div
                    className="row-actions"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        onAutofill(match);
                        setFilledId(match.id);
                        window.setTimeout(() => setFilledId(null), 1200);
                      }}
                    >
                      {filledId === match.id ? "Filled" : "Fill"}
                    </button>
                    <button
                      type="button"
                      className={`row-action-btn ${rowMenu?.key === `sug-${match.id}` ? "is-active" : ""}`}
                      title="More actions"
                      aria-label={`More actions for ${match.name}`}
                      aria-expanded={rowMenu?.key === `sug-${match.id}`}
                      onClick={(e) => openRowMenu(e, match, `sug-${match.id}`)}
                    >
                      <VerticalDotsIcon size={15} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* All Items Section */}
        <section>
          <div className="row-between" style={{ marginBottom: 6 }}>
            <span className="muted" style={{ fontSize: 12, fontWeight: 500 }}>
              All items
            </span>
            <span className="muted" style={{ fontSize: 12 }}>
              {filteredEntries.length}
            </span>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {filteredEntries.length === 0 ? (
              <div
                className="fluent-card"
                style={{ textAlign: "center", padding: "36px 18px", marginTop: 6 }}
              >
                <div style={{ fontWeight: 600, marginBottom: 4 }}>
                  {entries.length === 0
                    ? "Your OnePass vault is empty"
                    : "No matching items"}
                </div>
                <div className="muted" style={{ marginBottom: 12 }}>
                  {entries.length === 0
                    ? "Save your first login, card, or note using +."
                    : "Try clearing your search or filter."}
                </div>
                {entries.length === 0 && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => onCreateEntry("password")}
                  >
                    Add Password
                  </button>
                )}
              </div>
            ) : (
              filteredEntries.map((entry) => {
                const badge = getEntryStatusBadge(entry, reusedIds);
                const isAlert =
                  badge.tone === "danger" ||
                  badge.tone === "warn" ||
                  entry.entryType === "passkey";

                return (
                  <div
                    key={entry.id}
                    role="button"
                    tabIndex={0}
                    className="entry-row"
                    onClick={() => onOpenEntry(entry)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onOpenEntry(entry);
                      }
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 10,
                        minWidth: 0,
                        flex: 1,
                      }}
                    >
                      <SiteFavicon
                        name={entry.name}
                        url={entry.url}
                        entryType={entry.entryType}
                      />
                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 6,
                          }}
                        >
                          <span style={{ fontSize: 14, fontWeight: 600 }} className="truncate">
                            {entry.name || "Untitled"}
                          </span>
                          {isAlert && (
                            <span className={`status-chip ${badge.tone}`}>
                              {badge.label}
                            </span>
                          )}
                        </div>
                        <div className="muted truncate" style={{ fontSize: 12 }}>
                          {entry.email ||
                            entry.url ||
                            entry.cardNumber ||
                            entry.folder ||
                            "Vault item"}
                        </div>
                      </div>
                    </div>

                    {/* Quick One-Click Row Actions (Bitwarden style) */}
                    <div
                      className="row-actions"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {entry.url && (
                        <button
                          type="button"
                          className="row-action-btn"
                          title="Launch website"
                          aria-label={`Open ${entry.name} website`}
                          onClick={() => openEntryUrl(entry.url)}
                        >
                          <ExternalLinkIcon size={14} />
                        </button>
                      )}
                      {entry.email && (
                        <button
                          type="button"
                          className="row-action-btn"
                          title="Copy username"
                          aria-label={`Copy ${entry.name} username`}
                          onClick={() => void onCopy(entry.email, "Username")}
                        >
                          <UserIcon size={14} />
                        </button>
                      )}
                      {entry.password && (
                        <button
                          type="button"
                          className="row-action-btn"
                          title="Copy password"
                          aria-label={`Copy ${entry.name} password`}
                          onClick={() =>
                            void onCopy(entry.password, "Password", true)
                          }
                        >
                          <KeyIcon />
                        </button>
                      )}
                      {entry.totpSecret && (
                        <button
                          type="button"
                          className="row-action-btn"
                          title="Copy 2FA code"
                          aria-label={`Copy ${entry.name} 2FA code`}
                          onClick={async () => {
                            const code = await computeTotpCode(
                              entry.totpSecret!,
                            );
                            await onCopy(code.replace(/\s+/g, ""), "2FA code");
                          }}
                        >
                          <ClockIcon size={14} />
                        </button>
                      )}
                      <button
                        type="button"
                        className={`row-action-btn ${rowMenu?.key === `all-${entry.id}` ? "is-active" : ""}`}
                        title="More actions"
                        aria-label={`More actions for ${entry.name}`}
                        aria-expanded={rowMenu?.key === `all-${entry.id}`}
                        onClick={(e) => openRowMenu(e, entry, `all-${entry.id}`)}
                      >
                        <VerticalDotsIcon size={15} />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </main>

      {/* Row Three-Dots Action Menu */}
      {rowMenu && (
        <div
          ref={rowMenuRef}
          className="fab-menu row-ctx-menu"
          role="menu"
          aria-label={`Actions for ${rowMenu.entry.name || "item"}`}
          style={{
            top: rowMenu.top,
            bottom: rowMenu.bottom,
            right: rowMenu.right,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            role="menuitem"
            className="fab-menu-item"
            onClick={() => {
              const target = rowMenu.entry;
              setRowMenu(null);
              onOpenEntry(target);
            }}
          >
            <span className="fab-menu-indicator" aria-hidden="true" />
            <span className="fab-menu-icon"><EyeIcon size={15} /></span>
            <span>View details</span>
          </button>

          {isRealWebsite &&
            (rowMenu.entry.entryType === "password" ||
              rowMenu.entry.entryType === "card" ||
              rowMenu.entry.entryType === "about") && (
              <button
                type="button"
                role="menuitem"
                className="fab-menu-item"
                onClick={() => {
                  const target = rowMenu.entry;
                  setRowMenu(null);
                  onAutofill(target);
                }}
              >
                <span className="fab-menu-indicator" aria-hidden="true" />
                <KeyIcon className="fab-menu-icon" />
                <span>Autofill on tab</span>
              </button>
            )}

          <button
            type="button"
            role="menuitem"
            className="fab-menu-item"
            onClick={() => {
              const target = rowMenu.entry;
              setRowMenu(null);
              onEditEntry(target);
            }}
          >
            <span className="fab-menu-indicator" aria-hidden="true" />
            <span className="fab-menu-icon"><EditIcon size={15} /></span>
            <span>Edit</span>
          </button>

          {(rowMenu.entry.email ||
            rowMenu.entry.password ||
            rowMenu.entry.totpSecret ||
            rowMenu.entry.cardNumber ||
            rowMenu.entry.keyValue ||
            rowMenu.entry.noteContent ||
            rowMenu.entry.url) && <div className="fab-menu-divider" />}

          {rowMenu.entry.email && (
            <button
              type="button"
              role="menuitem"
              className="fab-menu-item"
              onClick={() => {
                const email = rowMenu.entry.email;
                setRowMenu(null);
                void onCopy(email, "Username");
              }}
            >
              <span className="fab-menu-indicator" aria-hidden="true" />
              <span className="fab-menu-icon"><UserIcon size={15} /></span>
              <span>Copy username</span>
            </button>
          )}

          {rowMenu.entry.password && (
            <button
              type="button"
              role="menuitem"
              className="fab-menu-item"
              onClick={() => {
                const pw = rowMenu.entry.password;
                setRowMenu(null);
                void onCopy(pw, "Password", true);
              }}
            >
              <span className="fab-menu-indicator" aria-hidden="true" />
              <span className="fab-menu-icon"><CopyIcon size={15} /></span>
              <span>Copy password</span>
            </button>
          )}

          {rowMenu.entry.totpSecret && (
            <button
              type="button"
              role="menuitem"
              className="fab-menu-item"
              onClick={() => {
                const secret = rowMenu.entry.totpSecret!;
                setRowMenu(null);
                void computeTotpCode(secret).then((code) =>
                  onCopy(code.replace(/\s+/g, ""), "2FA code"),
                );
              }}
            >
              <span className="fab-menu-indicator" aria-hidden="true" />
              <span className="fab-menu-icon"><ClockIcon size={15} /></span>
              <span>Copy 2FA code</span>
            </button>
          )}

          {rowMenu.entry.entryType === "card" && rowMenu.entry.cardNumber && (
            <button
              type="button"
              role="menuitem"
              className="fab-menu-item"
              onClick={() => {
                const num = rowMenu.entry.cardNumber!;
                setRowMenu(null);
                void onCopy(num, "Card number", true);
              }}
            >
              <span className="fab-menu-indicator" aria-hidden="true" />
              <span className="fab-menu-icon"><CopyIcon size={15} /></span>
              <span>Copy card number</span>
            </button>
          )}

          {rowMenu.entry.entryType === "key" && rowMenu.entry.keyValue && (
            <button
              type="button"
              role="menuitem"
              className="fab-menu-item"
              onClick={() => {
                const val = rowMenu.entry.keyValue!;
                setRowMenu(null);
                void onCopy(val, "Key", true);
              }}
            >
              <span className="fab-menu-indicator" aria-hidden="true" />
              <span className="fab-menu-icon"><CopyIcon size={15} /></span>
              <span>Copy key</span>
            </button>
          )}

          {rowMenu.entry.entryType === "note" && rowMenu.entry.noteContent && (
            <button
              type="button"
              role="menuitem"
              className="fab-menu-item"
              onClick={() => {
                const note = rowMenu.entry.noteContent!;
                setRowMenu(null);
                void onCopy(note, "Note", true);
              }}
            >
              <span className="fab-menu-indicator" aria-hidden="true" />
              <span className="fab-menu-icon"><CopyIcon size={15} /></span>
              <span>Copy note</span>
            </button>
          )}

          {rowMenu.entry.url && (
            <button
              type="button"
              role="menuitem"
              className="fab-menu-item"
              onClick={() => {
                const url = rowMenu.entry.url;
                setRowMenu(null);
                openEntryUrl(url);
              }}
            >
              <span className="fab-menu-indicator" aria-hidden="true" />
              <span className="fab-menu-icon"><ExternalLinkIcon size={15} /></span>
              <span>Launch website</span>
            </button>
          )}

          <div className="fab-menu-divider" />

          <button
            type="button"
            role="menuitem"
            className="fab-menu-item"
            onClick={() => {
              const target = rowMenu.entry;
              setRowMenu(null);
              void onToggleFavorite(target.id);
            }}
          >
            <span className="fab-menu-indicator" aria-hidden="true" />
            <span className="fab-menu-icon">
              <StarIcon size={15} filled={Boolean(rowMenu.entry.favorite)} />
            </span>
            <span>
              {rowMenu.entry.favorite ? "Remove favorite" : "Add to favorites"}
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            className="fab-menu-item"
            onClick={() => {
              const target = rowMenu.entry;
              setRowMenu(null);
              void onCloneEntry(target);
            }}
          >
            <span className="fab-menu-indicator" aria-hidden="true" />
            <span className="fab-menu-icon"><CopyIcon size={15} /></span>
            <span>Duplicate</span>
          </button>

          <div className="fab-menu-divider" />

          <button
            type="button"
            role="menuitem"
            className="fab-menu-item is-danger"
            onClick={() => {
              const target = rowMenu.entry;
              setRowMenu(null);
              setPendingDelete(target);
            }}
          >
            <span className="fab-menu-indicator" aria-hidden="true" />
            <span className="fab-menu-icon"><TrashIcon size={15} /></span>
            <span>Delete</span>
          </button>
        </div>
      )}

      <ConfirmDeleteModal
        open={Boolean(pendingDelete)}
        itemName={pendingDelete?.name || "Untitled"}
        busy={deleting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={async () => {
          if (!pendingDelete) return;
          setDeleting(true);
          try {
            await onDeleteEntry(pendingDelete.id);
            setPendingDelete(null);
          } finally {
            setDeleting(false);
          }
        }}
      />

      <ConfirmDeleteModal
        open={Boolean(pendingDeleteFolder)}
        itemName={pendingDeleteFolder || ""}
        description='Items in this folder will be moved back to "No folder".'
        busy={deleting}
        onCancel={() => setPendingDeleteFolder(null)}
        onConfirm={async () => {
          if (!pendingDeleteFolder) return;
          const target = pendingDeleteFolder;
          setDeleting(true);
          try {
            await onDeleteFolder(target);
            if (folderFilter.toLowerCase() === target.toLowerCase()) {
              setFolderFilter("");
            }
            setPendingDeleteFolder(null);
          } finally {
            setDeleting(false);
          }
        }}
      />

      {/* Upward Pop-up Menu matching OnePass Desktop + New menu */}
      {fabOpen && (
        <div
          ref={fabMenuRef}
          className="fab-menu"
          role="menu"
          aria-label="Create new entry"
        >
          <button
            type="button"
            role="menuitem"
            className="fab-menu-item"
            onClick={() => {
              setFabOpen(false);
              onCreateEntry("password");
            }}
          >
            <span className="fab-menu-indicator" aria-hidden="true" />
            <GlobeIcon className="fab-menu-icon" />
            <span>Login</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="fab-menu-item"
            onClick={() => {
              setFabOpen(false);
              onCreateEntry("card");
            }}
          >
            <span className="fab-menu-indicator" aria-hidden="true" />
            <CardIcon className="fab-menu-icon" />
            <span>Card</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="fab-menu-item"
            onClick={() => {
              setFabOpen(false);
              onCreateEntry("about");
            }}
          >
            <span className="fab-menu-indicator" aria-hidden="true" />
            <IdentityIcon className="fab-menu-icon" />
            <span>Identity</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="fab-menu-item"
            onClick={() => {
              setFabOpen(false);
              onCreateEntry("note");
            }}
          >
            <span className="fab-menu-indicator" aria-hidden="true" />
            <NoteIcon className="fab-menu-icon" />
            <span>Note</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="fab-menu-item"
            onClick={() => {
              setFabOpen(false);
              onCreateEntry("key");
            }}
          >
            <span className="fab-menu-indicator" aria-hidden="true" />
            <KeyIcon className="fab-menu-icon" />
            <span>SSH key</span>
          </button>

          <div className="fab-menu-divider" />

          <button
            type="button"
            role="menuitem"
            className="fab-menu-item"
            onClick={() => {
              setFabOpen(false);
              setFolderModalOpen(true);
            }}
          >
            <span className="fab-menu-indicator" aria-hidden="true" />
            <FolderIcon className="fab-menu-icon" />
            <span>New folder</span>
          </button>
        </div>
      )}

      {/* Squarish Rounded FAB */}
      <button
        ref={fabBtnRef}
        type="button"
        aria-label="Create new item"
        aria-expanded={fabOpen}
        className={`fab-btn ${fabOpen ? "open" : ""}`}
        onClick={(e) => {
          e.stopPropagation();
          setFabOpen((v) => !v);
        }}
      >
        <PlusIcon size={22} />
      </button>

      {/* Create Folder Modal */}
      {folderModalOpen && (
        <div
          className="modal-backdrop"
          onClick={() => setFolderModalOpen(false)}
        >
          <form
            className="modal-card"
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleFolderSubmit}
          >
            <div style={{ fontWeight: 600, fontSize: 15 }}>Create Folder</div>
            <input
              className="input"
              placeholder="e.g. Work, Finance, Social"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              autoFocus
              required
            />
            {folders.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <span className="muted" style={{ fontSize: 11.5 }}>
                  Existing folders
                </span>
                <div className="folder-chips-wrap">
                  {folders.map((f) => (
                    <span key={f} className="folder-chip">
                      <span>{f}</span>
                      <button
                        type="button"
                        className="folder-chip-remove"
                        aria-label={`Delete folder ${f}`}
                        title={`Delete folder ${f}`}
                        onClick={() => {
                          setFolderModalOpen(false);
                          setPendingDeleteFolder(f);
                        }}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            )}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setFolderModalOpen(false)}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary btn-sm">
                Create Folder
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
