import { useEffect, useMemo, useRef, useState } from "react";
import { NEW_ENTRY_TYPES } from "../data/mockVaultData";
import {
  buildLearnedPrefs,
  estimatePasswordStrength,
  getEmailSuggestions,
  getSiteSuggestions,
  normalizeSiteUrl,
} from "../utils/vaultSuggestions";
import {
  analyzePasswordStrength,
  checkPasswordBreach,
  computeReusedPasswordIds,
  isCredentialEntry,
} from "../utils/passwordSecurity";
import type {
  CardNetwork,
  CustomFieldItem,
  CustomFieldType,
  NewEntryType,
  UriMatchMode,
  VaultEntry,
  VaultUiPrefs,
} from "../types";
import {
  computeTotpCode,
  computeUpcomingTotpCodes,
  getTotpRemainingSeconds,
} from "../utils/totp";
import CustomSelect from "./CustomSelect";
import SiteFavicon from "./SiteFavicon";
import {
  ArrowDownSmallIcon,
  ArrowUpSmallIcon,
  BackIcon,
  CardIcon,
  ChevronDownIcon,
  CloseIcon,
  CopyIcon,
  ExternalLinkIcon,
  EyeIcon,
  FolderIcon,
  GlobeIcon,
  HistoryIcon,
  IdentityIcon,
  KeyIcon,
  MoreDotsIcon,
  NoteIcon,
  PlusIcon,
  RefreshIcon,
  StarIcon,
  TrashIcon,
} from "./WinIcons";

type DetailMode = "inspect" | "edit" | "new";

interface PasswordsViewProps {
  vaultPath: string;
  entries: VaultEntry[];
  selectedId: string;
  searchQuery: string;
  vaultPrefs: VaultUiPrefs;
  pendingNewEntryType?: NewEntryType | null;
  onConsumePendingNewEntry?: () => void;
  onSelectId: (id: string) => void;
  onUpdateEntries: (next: VaultEntry[]) => void;
  onUpdateVaultPrefs: (next: VaultUiPrefs) => void;
  onUpdateEntriesAndPrefs: (
    nextEntries: VaultEntry[],
    nextPrefs: VaultUiPrefs,
  ) => void;
  onGeneratePassword: () => string;
  onRestoreSampleEntries: () => void;
  onShowToast: (msg: string) => void;
}

interface ContextMenuState {
  x: number;
  y: number;
  entryId: string;
}

const CARD_NETWORKS: CardNetwork[] = ["RuPay", "Mastercard", "Visa", "Amex"];

const CARD_EXP_MONTHS: { value: string; label: string }[] = [
  { value: "", label: "- Select -" },
  { value: "01", label: "01 - January" },
  { value: "02", label: "02 - February" },
  { value: "03", label: "03 - March" },
  { value: "04", label: "04 - April" },
  { value: "05", label: "05 - May" },
  { value: "06", label: "06 - June" },
  { value: "07", label: "07 - July" },
  { value: "08", label: "08 - August" },
  { value: "09", label: "09 - September" },
  { value: "10", label: "10 - October" },
  { value: "11", label: "11 - November" },
  { value: "12", label: "12 - December" },
];

const CUSTOM_FIELD_HINTS: Record<CustomFieldType, string> = {
  text: "Use text fields for data like security questions",
  hidden: "Use hidden fields to mask sensitive values like PINs or tokens",
  checkbox: "Use checkbox fields for boolean options or acknowledgements",
  linked: "Use linked fields to bind to username or password autofill",
};


function randomQuickUsername(): string {
  const words = ["ember", "delta", "orbit", "cedar", "prism", "cobalt"];
  const w = words[Math.floor(Math.random() * words.length)];
  const n = Math.floor(Math.random() * 900 + 100);
  return `${w}_${n}@proton.me`;
}

function formatNowTimestamp(): string {
  return new Date().toLocaleString([], {
    month: "short",
    day: "2-digit",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function TotpClockRing({
  seconds,
  onClick,
}: {
  seconds: number;
  onClick?: () => void;
}) {
  const radius = 11.5;
  const circumference = 2 * Math.PI * radius;
  const strokeOffset = circumference * (1 - seconds / 30);

  return (
    <button
      type="button"
      className="kv-totp-clock"
      onClick={onClick}
      title={`${seconds}s remaining · Click to copy OTP`}
      aria-label={`${seconds} seconds remaining, click to copy OTP`}
    >
      <svg width="30" height="30" viewBox="0 0 30 30" className="kv-clock-svg">
        <defs>
          <linearGradient id="kv-clock-shade" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="var(--clock-shade-1)" />
            <stop offset="55%" stopColor="var(--clock-shade-2)" />
            <stop offset="100%" stopColor="var(--clock-shade-3)" />
          </linearGradient>
        </defs>

        <circle cx="15" cy="15" r="13.5" className="kv-clock-face" />

        <circle
          cx="15"
          cy="15"
          r={radius}
          fill="none"
          className="kv-clock-track"
          strokeWidth="2"
        />

        <circle
          cx="15"
          cy="15"
          r={radius}
          fill="none"
          stroke="url(#kv-clock-shade)"
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={strokeOffset}
          transform="rotate(-90 15 15)"
        />
      </svg>
      <span className="kv-clock-sec">{seconds}</span>
    </button>
  );
}

export default function PasswordsView({
  vaultPath: _vaultPath,
  entries,
  selectedId,
  searchQuery,
  vaultPrefs,
  pendingNewEntryType = null,
  onConsumePendingNewEntry,
  onSelectId,
  onUpdateEntries,
  onUpdateVaultPrefs,
  onUpdateEntriesAndPrefs,
  onGeneratePassword,
  onRestoreSampleEntries,
  onShowToast,
}: PasswordsViewProps) {
  const [mode, setMode] = useState<DetailMode>("inspect");
  const [listFilter, setListFilter] = useState<string>("All");
  const [showPassword, setShowPassword] = useState(false);
  const [revealedFieldIds, setRevealedFieldIds] = useState<Record<string, boolean>>({});
  const [totpSeconds, setTotpSeconds] = useState<number>(() =>
    getTotpRemainingSeconds(),
  );
  const [liveTotpCodes, setLiveTotpCodes] = useState<string[]>([
    "000 000",
    "000 000",
    "000 000",
  ]);
  const [editPreviewCodes, setEditPreviewCodes] = useState<string[]>([]);
  const [newPreviewCodes, setNewPreviewCodes] = useState<string[]>([]);
  const [inlineCopied, setInlineCopied] = useState(false);

  // + New dropdown menu & focus ref
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const newMenuRef = useRef<HTMLDivElement>(null);
  const siteNameInputRef = useRef<HTMLInputElement>(null);

  // Context Menu state (three-dots & right-click)
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);
  const ctxMenuRef = useRef<HTMLDivElement>(null);

  // Modals: Add Custom Field, Password History, Master Re-prompt
  const [addFieldModalOpen, setAddFieldModalOpen] = useState(false);
  const [addFieldTarget, setAddFieldTarget] = useState<"new" | "edit">("new");
  const [modalFieldType, setModalFieldType] = useState<CustomFieldType>("text");
  const [modalFieldLabel, setModalFieldLabel] = useState("");
  const [modalFieldTouched, setModalFieldTouched] = useState(false);

  const [createFolderModalOpen, setCreateFolderModalOpen] = useState(false);
  const [createFolderTarget, setCreateFolderTarget] = useState<
    "new" | "edit" | "filter"
  >("new");
  const [modalFolderName, setModalFolderName] = useState("");
  const [modalFolderTouched, setModalFolderTouched] = useState(false);

  const [newUrlManuallyEdited, setNewUrlManuallyEdited] = useState(false);
  const [editUrlManuallyEdited, setEditUrlManuallyEdited] = useState(false);

  const [pwHistoryOpen, setPwHistoryOpen] = useState(false);
  const [pwHistoryRevealed, setPwHistoryRevealed] = useState<Record<number, boolean>>({});
  const pwScrollRef = useRef<HTMLDivElement>(null);
  const [pwOverflow, setPwOverflow] = useState({ left: false, right: false });
  const entriesRef = useRef<VaultEntry[]>(entries);
  entriesRef.current = entries;

  const [repromptModal, setRepromptModal] = useState<{
    actionLabel: string;
    onConfirm: () => void;
  } | null>(null);
  const [repromptInput, setRepromptInput] = useState("");

  // Edit Form State
  const [editName, setEditName] = useState("");
  const [editFolder, setEditFolder] = useState("No folder");
  const [editFavorite, setEditFavorite] = useState(false);
  const [editUrl, setEditUrl] = useState("");
  const [editAdditionalUrls, setEditAdditionalUrls] = useState<string[]>([]);
  const [editUriMatch, setEditUriMatch] = useState<UriMatchMode>("default");
  const [editAutofillOnLoad, setEditAutofillOnLoad] = useState<
    "default" | "yes" | "no"
  >("default");
  const [editRepromptMaster, setEditRepromptMaster] = useState(false);
  const [editCustomFields, setEditCustomFields] = useState<CustomFieldItem[]>(
    [],
  );
  const [editEmail, setEditEmail] = useState("");
  const [editPassword, setEditPassword] = useState("");
  const [editShowPw, setEditShowPw] = useState(false);
  const [editTotpSecret, setEditTotpSecret] = useState("");
  const [editShowTotpSecret, setEditShowTotpSecret] = useState(false);
  const [editPasskeyDevice, setEditPasskeyDevice] = useState("");
  const [editCardNetwork, setEditCardNetwork] = useState<CardNetwork>("RuPay");
  const [editCardHolder, setEditCardHolder] = useState("");
  const [editCardNumber, setEditCardNumber] = useState("");
  const [editCardExpMonth, setEditCardExpMonth] = useState("");
  const [editCardExpYear, setEditCardExpYear] = useState("");
  const [editCardCvv, setEditCardCvv] = useState("");
  const [editCardPin, setEditCardPin] = useState("");
  const [editShowCardNumber, setEditShowCardNumber] = useState(false);
  const [editShowCardCvv, setEditShowCardCvv] = useState(false);
  const [editShowCardPin, setEditShowCardPin] = useState(false);
  const [editNoteContent, setEditNoteContent] = useState("");
  const [editKeyValue, setEditKeyValue] = useState("");
  const [editAboutPhone, setEditAboutPhone] = useState("");
  const [editAboutStreet, setEditAboutStreet] = useState("");
  const [editAboutCity, setEditAboutCity] = useState("");
  const [editAboutZip, setEditAboutZip] = useState("");
  const [editAboutCountry, setEditAboutCountry] = useState("");
  const [editNotes, setEditNotes] = useState<string[]>([]);

  // New Entry Form State
  const [newType, setNewType] = useState<NewEntryType>("password");
  const [newFolder, setNewFolder] = useState("No folder");
  const [newFavorite, setNewFavorite] = useState(false);
  const [newSiteName, setNewSiteName] = useState("");
  const [newSiteUrl, setNewSiteUrl] = useState("");
  const [newAdditionalUrls, setNewAdditionalUrls] = useState<string[]>([]);
  const [newUriMatch, setNewUriMatch] = useState<UriMatchMode>("default");
  const [newAutofillOnLoad, setNewAutofillOnLoad] = useState<
    "default" | "yes" | "no"
  >("default");
  const [newRepromptMaster, setNewRepromptMaster] = useState(false);
  const [newCustomFields, setNewCustomFields] = useState<CustomFieldItem[]>([]);
  const [newEmail, setNewEmail] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newShowPw, setNewShowPw] = useState(false);
  const [newTotpSecret, setNewTotpSecret] = useState("");
  const [newShowTotpSecret, setNewShowTotpSecret] = useState(false);
  const [newAuthNotes, setNewAuthNotes] = useState("");

  const [newCardNetwork, setNewCardNetwork] = useState<CardNetwork>("RuPay");
  const [newCardBank, setNewCardBank] = useState("");
  const [newCardHolder, setNewCardHolder] = useState("");
  const [newCardNumber, setNewCardNumber] = useState("");
  const [newCardExpMonth, setNewCardExpMonth] = useState("");
  const [newCardExpYear, setNewCardExpYear] = useState("");
  const [newCardCvv, setNewCardCvv] = useState("");
  const [newCardPin, setNewCardPin] = useState("");
  const [newCardShowNumber, setNewCardShowNumber] = useState(false);
  const [newCardShowCvv, setNewCardShowCvv] = useState(false);
  const [newCardShowPin, setNewCardShowPin] = useState(false);

  const [newNoteTitle, setNewNoteTitle] = useState("");
  const [newNoteContent, setNewNoteContent] = useState("");

  const [newKeyTitle, setNewKeyTitle] = useState("");
  const [newKeyValue, setNewKeyValue] = useState("");
  const [newKeyPassphrase, setNewKeyPassphrase] = useState("");
  const [newKeyShowPassphrase, setNewKeyShowPassphrase] = useState(false);

  const [newAboutName, setNewAboutName] = useState("");
  const [newAboutPhone, setNewAboutPhone] = useState("");
  const [newAboutStreet, setNewAboutStreet] = useState("");
  const [newAboutCity, setNewAboutCity] = useState("");
  const [newAboutZip, setNewAboutZip] = useState("");
  const [newAboutCountry, setNewAboutCountry] = useState("");

  const availableFolders = useMemo(() => {
    const out: string[] = ["No folder"];
    const seen = new Set<string>(["no folder"]);
    const pushFolder = (raw?: string) => {
      const name = (raw ?? "").trim();
      if (!name) return;
      const lower = name.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        out.push(name);
      }
    };
    for (const f of vaultPrefs.customFolders ?? []) pushFolder(f);
    for (const e of entries) pushFolder(e.folder);
    return out;
  }, [vaultPrefs.customFolders, entries]);

  const newSiteMatch = useMemo(
    () => getSiteSuggestions(newSiteName, vaultPrefs.learnedSites, entries),
    [newSiteName, vaultPrefs.learnedSites, entries],
  );

  const newEmailMatch = useMemo(
    () => getEmailSuggestions(newEmail, vaultPrefs.learnedEmails, entries),
    [newEmail, vaultPrefs.learnedEmails, entries],
  );

  const editSiteMatch = useMemo(
    () => getSiteSuggestions(editName, vaultPrefs.learnedSites, entries),
    [editName, vaultPrefs.learnedSites, entries],
  );

  const editEmailMatch = useMemo(
    () => getEmailSuggestions(editEmail, vaultPrefs.learnedEmails, entries),
    [editEmail, vaultPrefs.learnedEmails, entries],
  );

  // Filtered entries based on global search bar + folder/favorites chip
  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return entries.filter((e) => {
      if (listFilter === "Favorites" && !e.favorite) return false;
      if (
        listFilter !== "All" &&
        listFilter !== "Favorites" &&
        (e.folder || "No folder") !== listFilter
      ) {
        return false;
      }
      if (!q) return true;
      return `${e.name} ${e.email} ${e.url} ${e.status} ${e.entryType} ${e.folder ?? ""}`
        .toLowerCase()
        .includes(q);
    });
  }, [entries, searchQuery, listFilter]);

  const selectedEntry = useMemo(
    () =>
      entries.find((e) => e.id === selectedId) ?? filteredEntries[0] ?? null,
    [entries, filteredEntries, selectedId],
  );

  const reusedIds = useMemo(() => computeReusedPasswordIds(entries), [entries]);

  const newStrengthAnalysis = useMemo(
    () =>
      analyzePasswordStrength(newPassword, [
        newSiteName,
        newEmail,
        newSiteUrl,
      ]),
    [newPassword, newSiteName, newEmail, newSiteUrl],
  );

  const editStrengthAnalysis = useMemo(
    () =>
      analyzePasswordStrength(editPassword, [
        editName,
        editEmail,
        editUrl,
      ]),
    [editPassword, editName, editEmail, editUrl],
  );

  const selectedLiveStrength = useMemo(() => {
    if (!selectedEntry || !isCredentialEntry(selectedEntry)) return null;
    return analyzePasswordStrength(selectedEntry.password, [
      selectedEntry.name,
      selectedEntry.email,
      selectedEntry.url,
    ]);
  }, [selectedEntry]);

  // When vault is empty (or no entry can be inspected), show the Add Password form automatically
  const effectiveMode: DetailMode =
    entries.length === 0 || (!selectedEntry && mode !== "edit") ? "new" : mode;

  // Synced 30s TOTP Countdown & Real-Time + Upcoming 2 OTP Generation
  const timeSlice = Math.floor(Date.now() / 1000 / 30);

  useEffect(() => {
    const tick = () => {
      setTotpSeconds(getTotpRemainingSeconds());
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    const secret = selectedEntry?.totpSecret ?? "";
    if (!secret.trim()) {
      setLiveTotpCodes([]);
      return;
    }
    void computeUpcomingTotpCodes(secret, 3).then((codes) => {
      if (active) setLiveTotpCodes(codes);
    });
    return () => {
      active = false;
    };
  }, [selectedEntry?.id, selectedEntry?.totpSecret, timeSlice, totpSeconds]);

  useEffect(() => {
    let active = true;
    if (!editTotpSecret.trim()) {
      setEditPreviewCodes([]);
      return;
    }
    void computeUpcomingTotpCodes(editTotpSecret, 3).then((codes) => {
      if (active) setEditPreviewCodes(codes);
    });
    return () => {
      active = false;
    };
  }, [editTotpSecret, totpSeconds]);

  useEffect(() => {
    let active = true;
    if (!newTotpSecret.trim()) {
      setNewPreviewCodes([]);
      return;
    }
    void computeUpcomingTotpCodes(newTotpSecret, 3).then((codes) => {
      if (active) setNewPreviewCodes(codes);
    });
    return () => {
      active = false;
    };
  }, [newTotpSecret, totpSeconds]);

  useEffect(() => {
    if (!pendingNewEntryType) return;
    const normalizedType: NewEntryType =
      pendingNewEntryType === "totp" || pendingNewEntryType === "passkey"
        ? "password"
        : pendingNewEntryType;
    setNewType(normalizedType);
    setMode("new");
    onConsumePendingNewEntry?.();
    window.requestAnimationFrame(() => {
      siteNameInputRef.current?.focus();
    });
  }, [pendingNewEntryType, onConsumePendingNewEntry]);

  // Outside click handling for + New dropdown & Context menu
  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (ctxMenu && ctxMenuRef.current && !ctxMenuRef.current.contains(target)) {
        setCtxMenu(null);
      }
      if (
        newMenuOpen &&
        newMenuRef.current &&
        !newMenuRef.current.contains(target)
      ) {
        setNewMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setCtxMenu(null);
        setNewMenuOpen(false);
        setAddFieldModalOpen(false);
        setCreateFolderModalOpen(false);
        setPwHistoryOpen(false);
        setRepromptModal(null);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [ctxMenu, newMenuOpen]);

  const copyText = (text: string, msg: string) => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    setInlineCopied(true);
    onShowToast(msg);
    window.setTimeout(() => setInlineCopied(false), 1200);
  };

  const guardSensitive = (
    entry: VaultEntry | null,
    actionLabel: string,
    fn: () => void,
  ) => {
    if (entry?.repromptMaster) {
      setRepromptInput("");
      setRepromptModal({ actionLabel, onConfirm: fn });
    } else {
      fn();
    }
  };

  const toggleFavoriteForEntry = (entry: VaultEntry) => {
    const nextFav = !entry.favorite;
    onUpdateEntries(
      entries.map((e) => (e.id === entry.id ? { ...e, favorite: nextFav } : e)),
    );
    onShowToast(nextFav ? "Added to Favorites" : "Removed from Favorites");
  };

  const openEditForEntry = (entry: VaultEntry) => {
    onSelectId(entry.id);
    setEditName(entry.name);
    setEditFolder(entry.folder || "No folder");
    setEditFavorite(Boolean(entry.favorite));
    setEditUrl(entry.url);
    setEditAdditionalUrls(entry.additionalUrls ? [...entry.additionalUrls] : []);
    setEditUriMatch(entry.uriMatch ?? "default");
    setEditAutofillOnLoad(entry.autofillOnLoad ?? "default");
    setEditRepromptMaster(Boolean(entry.repromptMaster));
    setEditCustomFields(
      entry.customFields ? entry.customFields.map((f) => ({ ...f })) : [],
    );
    setEditEmail(entry.email);
    setEditPassword(entry.password);
    setEditShowPw(false);
    setEditTotpSecret(entry.totpSecret || "");
    setEditShowTotpSecret(false);
    setEditPasskeyDevice(entry.passkeyDevice || "");
    setEditCardNetwork(entry.cardNetwork ?? "RuPay");
    setEditCardHolder(entry.cardHolder ?? entry.email ?? "");
    setEditCardNumber(entry.cardNumber ?? entry.password ?? "");
    const expParts = (entry.cardExpiry ?? "").split("/");
    setEditCardExpMonth(entry.cardExpMonth ?? (expParts[0] || ""));
    setEditCardExpYear(
      entry.cardExpYear ??
        (expParts[1] ? (expParts[1].length === 2 ? `20${expParts[1]}` : expParts[1]) : ""),
    );
    setEditCardCvv(entry.cardCvv ?? "");
    setEditCardPin(entry.cardPin ?? "");
    setEditShowCardNumber(false);
    setEditShowCardCvv(false);
    setEditShowCardPin(false);
    setEditNoteContent(entry.noteContent ?? entry.notes.join("\n"));
    setEditKeyValue(entry.keyValue ?? "");
    setEditAboutPhone(entry.phone ?? entry.email ?? "");
    setEditAboutStreet(entry.address ?? "");
    setEditAboutCity(entry.city ?? "");
    setEditAboutZip(entry.postalCode ?? "");
    setEditAboutCountry(entry.country ?? "");
    setEditNotes(entry.notes ? [...entry.notes] : []);
    setEditUrlManuallyEdited(
      Boolean(entry.url && entry.url.trim() && entry.url !== "https://example.com"),
    );
    setMode("edit");
  };

  const openNewType = (type: NewEntryType = "password") => {
    const normalizedType: NewEntryType =
      type === "totp" || type === "passkey" ? "password" : type;
    setNewType(normalizedType);
    setMode("new");
    window.requestAnimationFrame(() => {
      siteNameInputRef.current?.focus();
    });
  };

  const resetNewForm = () => {
    setNewFolder("No folder");
    setNewFavorite(false);
    setNewSiteName("");
    setNewSiteUrl("");
    setNewAdditionalUrls([]);
    setNewUriMatch("default");
    setNewAutofillOnLoad("default");
    setNewRepromptMaster(false);
    setNewCustomFields([]);
    setNewEmail("");
    setNewPassword("");
    setNewShowPw(false);
    setNewTotpSecret("");
    setNewShowTotpSecret(false);
    setNewAuthNotes("");
    setNewCardNetwork("RuPay");
    setNewCardBank("");
    setNewCardHolder("");
    setNewCardNumber("");
    setNewCardExpMonth("");
    setNewCardExpYear("");
    setNewCardCvv("");
    setNewCardPin("");
    setNewCardShowNumber(false);
    setNewCardShowCvv(false);
    setNewCardShowPin(false);
    setNewNoteTitle("");
    setNewNoteContent("");
    setNewKeyTitle("");
    setNewKeyValue("");
    setNewKeyPassphrase("");
    setNewKeyShowPassphrase(false);
    setNewAboutName("");
    setNewAboutPhone("");
    setNewAboutStreet("");
    setNewAboutCity("");
    setNewAboutZip("");
    setNewAboutCountry("");
    setNewUrlManuallyEdited(false);
  };

  const handleSaveEdit = () => {
    if (!selectedEntry) return;
    const cleanedSecret = editTotpSecret.trim();
    const now = formatNowTimestamp();
    const isCard = selectedEntry.entryType === "card";
    const isNote = selectedEntry.entryType === "note";
    const isKey = selectedEntry.entryType === "key";
    const isAbout = selectedEntry.entryType === "about";

    const isCredential =
      selectedEntry.entryType === "password" ||
      selectedEntry.entryType === "totp" ||
      selectedEntry.entryType === "passkey";
    const nextPassword = isCard
      ? editCardNumber.trim() || selectedEntry.password
      : editPassword || selectedEntry.password;
    const pwChanged =
      isCredential &&
      Boolean(editPassword) &&
      editPassword !== selectedEntry.password;
    const finalName = editName.trim() || selectedEntry.name;
    const finalUrl = isCard
      ? `${editCardNetwork} Card`
      : isCredential
        ? normalizeSiteUrl(editUrl) || selectedEntry.url
        : editUrl.trim() || selectedEntry.url;
    const finalEmail = isCard
      ? editCardHolder.trim() || selectedEntry.email
      : isAbout
        ? editAboutPhone.trim() || selectedEntry.email
        : editEmail.trim() || selectedEntry.email;
    const strengthMeta = isCredential
      ? estimatePasswordStrength(nextPassword, [finalName, finalEmail, finalUrl])
      : null;
    const nextHistory = pwChanged
      ? [
          {
            password: selectedEntry.password,
            updatedAt: selectedEntry.passwordUpdatedAt || now,
          },
          ...(selectedEntry.passwordHistory ?? []),
        ].slice(0, 10)
      : selectedEntry.passwordHistory;

    const cardExpFormatted =
      editCardExpMonth && editCardExpYear.trim()
        ? `${editCardExpMonth}/${editCardExpYear.trim().slice(-2)}`
        : editCardExpMonth || editCardExpYear.trim() || selectedEntry.cardExpiry;

    const updated = entries.map((e) =>
      e.id === selectedEntry.id
        ? {
            ...e,
            name: finalName,
            folder: editFolder,
            favorite: editFavorite,
            url: finalUrl,
            additionalUrls: editAdditionalUrls.filter((u) => u.trim()),
            uriMatch: editUriMatch,
            autofillOnLoad: editAutofillOnLoad,
            repromptMaster: editRepromptMaster,
            customFields: editCustomFields,
            email: finalEmail,
            password: nextPassword,
            strength: strengthMeta ? strengthMeta.strength : e.strength,
            strengthPct: strengthMeta ? strengthMeta.strengthPct : e.strengthPct,
            totpSecret: cleanedSecret,
            has2fa: Boolean(cleanedSecret),
            passkeyDevice:
              e.entryType === "passkey" ? editPasskeyDevice.trim() : e.passkeyDevice,
            cardNetwork: isCard ? editCardNetwork : e.cardNetwork,
            cardHolder: isCard ? editCardHolder.trim() : e.cardHolder,
            cardNumber: isCard ? editCardNumber.trim() : e.cardNumber,
            cardExpiry: isCard ? cardExpFormatted : e.cardExpiry,
            cardExpMonth: isCard ? editCardExpMonth : e.cardExpMonth,
            cardExpYear: isCard ? editCardExpYear.trim() : e.cardExpYear,
            cardCvv: isCard ? editCardCvv.trim() : e.cardCvv,
            cardPin: isCard ? editCardPin.trim() : e.cardPin,
            leaked: pwChanged ? false : e.leaked,
            leakCount: pwChanged ? undefined : e.leakCount,
            leakCheckedAt: pwChanged ? undefined : e.leakCheckedAt,
            status: isCard
              ? editCardNetwork
              : isCredential && strengthMeta
                ? !pwChanged && e.leaked
                  ? "Leaked"
                  : strengthMeta.strength === "Weak"
                    ? "Weak"
                    : "Clean"
                : e.status,
            noteContent: isNote ? editNoteContent : e.noteContent,
            keyValue: isKey ? editKeyValue : e.keyValue,
            phone: isAbout ? editAboutPhone.trim() : e.phone,
            address: isAbout ? editAboutStreet.trim() : e.address,
            city: isAbout ? editAboutCity.trim() : e.city,
            postalCode: isAbout ? editAboutZip.trim() : e.postalCode,
            country: isAbout ? editAboutCountry.trim() : e.country,
            notes: isNote
              ? editNoteContent.trim()
                ? editNoteContent.split("\n").filter((l) => l.trim())
                : []
              : editNotes,
            updatedAt: now,
            passwordUpdatedAt: pwChanged ? now : e.passwordUpdatedAt,
            passwordHistory: nextHistory,
          }
        : e,
    );
    const nextPrefs = buildLearnedPrefs(vaultPrefs, {
      siteName: isCredential ? finalName : undefined,
      siteUrl: isCredential ? finalUrl : undefined,
      email: isCredential ? editEmail.trim() : undefined,
      folder: editFolder,
    });
    onUpdateEntriesAndPrefs(updated, nextPrefs);
    setMode("inspect");
    onShowToast("Entry updated & saved");

    if (pwChanged && vaultPrefs.offlineLeakMonitoring && nextPassword) {
      const targetId = selectedEntry.id;
      void checkPasswordBreach(nextPassword)
        .then((res) => {
          const checkedAt = formatNowTimestamp();
          const current = entriesRef.current.length ? entriesRef.current : updated;
          const patched = current.map((e) =>
            e.id === targetId && e.password === nextPassword
              ? {
                  ...e,
                  leaked: res.leaked,
                  leakCount: res.count,
                  leakCheckedAt: checkedAt,
                  status: res.leaked
                    ? "Leaked"
                    : strengthMeta?.strength === "Weak"
                      ? "Weak"
                      : "Clean",
                }
              : e,
          );
          onUpdateEntries(patched);
          if (res.leaked) {
            onShowToast(
              `Warning: Password found in ${res.count.toLocaleString()} breach records`,
            );
          }
        })
        .catch(() => {
          /* offline or unreachable; leave status as unchecked */
        });
    }
  };

  const handleSaveNew = () => {
    const id = `entry_${Date.now()}`;
    const now = formatNowTimestamp();
    let created: VaultEntry;

    const isCredentialNew =
      newType === "password" || newType === "passkey" || newType === "totp";
    if (isCredentialNew) {
      const title = newSiteName.trim() || "Untitled Login";
      const secret = newTotpSecret.trim();
      const effectivePassword = newPassword || onGeneratePassword();
      const resolvedUrl =
        normalizeSiteUrl(newSiteUrl) ||
        newSiteMatch.autoUrl ||
        "https://example.com";
      const emailVal = newEmail.trim() || "Saved credential";
      const strengthMeta = estimatePasswordStrength(effectivePassword, [
        title,
        emailVal,
        resolvedUrl,
      ]);
      created = {
        id,
        entryType: "password",
        name: title,
        folder: newFolder,
        favorite: newFavorite,
        url: resolvedUrl,
        additionalUrls: newAdditionalUrls.filter((u) => u.trim()),
        uriMatch: newUriMatch,
        autofillOnLoad: newAutofillOnLoad,
        repromptMaster: newRepromptMaster,
        customFields: newCustomFields,
        email: newEmail.trim() || "Saved credential",
        password: effectivePassword,
        strength: strengthMeta.strength,
        strengthPct: strengthMeta.strengthPct,
        status: strengthMeta.strength === "Weak" ? "Weak" : "Clean",
        leaked: false,
        has2fa: Boolean(secret),
        totp: newPreviewCodes[0] || "518 294",
        totpSecret: secret,
        notes: newAuthNotes.trim() ? [newAuthNotes.trim()] : [],
        createdAt: now,
        updatedAt: now,
        passwordUpdatedAt: now,
      };
    } else if (newType === "card") {
      const title = newCardBank.trim() || "Bank Card";
      const cardExpFormatted =
        newCardExpMonth && newCardExpYear.trim()
          ? `${newCardExpMonth}/${newCardExpYear.trim().slice(-2)}`
          : newCardExpMonth || newCardExpYear.trim() || "08/29";
      created = {
        id,
        entryType: "card",
        name: title,
        folder: newFolder,
        favorite: newFavorite,
        repromptMaster: newRepromptMaster,
        url: `${newCardNetwork} Card`,
        email: newCardHolder.trim() || `${newCardNetwork} Card`,
        password: newCardNumber.trim() || "6070 •••• •••• 4821",
        strength: "Strong",
        strengthPct: 100,
        status: newCardNetwork,
        leaked: false,
        has2fa: false,
        totp: "",
        totpSecret: "",
        cardNetwork: newCardNetwork,
        cardHolder: newCardHolder.trim() || "ARJUN VERMA",
        cardNumber: newCardNumber.trim() || "6070 •••• •••• 4821",
        cardExpiry: cardExpFormatted,
        cardExpMonth: newCardExpMonth,
        cardExpYear: newCardExpYear.trim(),
        cardCvv: newCardCvv.trim(),
        cardPin: newCardPin.trim(),
        customFields: newCustomFields,
        notes: newAuthNotes.trim() ? [newAuthNotes.trim()] : [],
        createdAt: now,
        updatedAt: now,
      };
    } else if (newType === "note") {
      const title = newNoteTitle.trim() || "Secure Note";
      created = {
        id,
        entryType: "note",
        name: title,
        folder: newFolder,
        favorite: newFavorite,
        repromptMaster: newRepromptMaster,
        url: "Encrypted note",
        email: "Encrypted note",
        password: "",
        strength: "Strong",
        strengthPct: 100,
        status: "Note",
        leaked: false,
        has2fa: false,
        totp: "",
        totpSecret: "",
        noteContent: newNoteContent.trim() || "Private note content",
        customFields: newCustomFields,
        notes: newNoteContent.trim() ? [newNoteContent.trim()] : [],
        createdAt: now,
        updatedAt: now,
      };
    } else if (newType === "key") {
      const title = newKeyTitle.trim() || "Secure Key";
      created = {
        id,
        entryType: "key",
        name: title,
        folder: newFolder,
        favorite: newFavorite,
        repromptMaster: newRepromptMaster,
        url: "SSH / API key",
        email: "SSH / API key",
        password: newKeyPassphrase || "",
        strength: "Strong",
        strengthPct: 95,
        status: "SSH / API",
        leaked: false,
        has2fa: false,
        totp: "",
        totpSecret: "",
        keyValue: newKeyValue.trim() || "ssh-ed25519 AAAA...",
        customFields: newCustomFields,
        notes: newAuthNotes.trim() ? [newAuthNotes.trim()] : [],
        createdAt: now,
        updatedAt: now,
      };
    } else {
      const title = newAboutName.trim() || "My Profile";
      created = {
        id,
        entryType: "about",
        name: title,
        folder: newFolder,
        favorite: newFavorite,
        repromptMaster: newRepromptMaster,
        url: "Personal address & info",
        email: newAboutPhone.trim() || "+91 98765 43210",
        password: "",
        strength: "Strong",
        strengthPct: 100,
        status: "Identity",
        leaked: false,
        has2fa: false,
        totp: "",
        totpSecret: "",
        phone: newAboutPhone.trim() || "+91 98765 43210",
        address: newAboutStreet.trim() || "42 Indiranagar 2nd Stage",
        city: newAboutCity.trim() || "Bengaluru",
        postalCode: newAboutZip.trim() || "560038",
        country: newAboutCountry.trim() || "India",
        customFields: newCustomFields,
        notes: newAuthNotes.trim() ? [newAuthNotes.trim()] : [],
        createdAt: now,
        updatedAt: now,
      };
    }

    const nextPrefs = buildLearnedPrefs(vaultPrefs, {
      siteName: isCredentialNew ? created.name : undefined,
      siteUrl: isCredentialNew ? created.url : undefined,
      email: isCredentialNew ? newEmail.trim() : undefined,
      folder: newFolder,
    });
    const nextList = [created, ...entries];
    onUpdateEntriesAndPrefs(nextList, nextPrefs);
    onSelectId(created.id);
    resetNewForm();
    setListFilter("All");
    setMode("inspect");
    onShowToast(`Saved "${created.name}" to vault`);

    if (isCredentialNew && vaultPrefs.offlineLeakMonitoring && created.password) {
      const targetId = created.id;
      const targetPw = created.password;
      void checkPasswordBreach(targetPw)
        .then((res) => {
          const checkedAt = formatNowTimestamp();
          const current = entriesRef.current.length ? entriesRef.current : nextList;
          const patched = current.map((e) =>
            e.id === targetId && e.password === targetPw
              ? {
                  ...e,
                  leaked: res.leaked,
                  leakCount: res.count,
                  leakCheckedAt: checkedAt,
                  status: res.leaked
                    ? "Leaked"
                    : e.strength === "Weak"
                      ? "Weak"
                      : "Clean",
                }
              : e,
          );
          onUpdateEntries(patched);
          if (res.leaked) {
            onShowToast(
              `Warning: "${created.name}" password appeared in ${res.count.toLocaleString()} breaches`,
            );
          }
        })
        .catch(() => {
          /* offline; keep leak status unchecked */
        });
    }
  };

  const handleDeleteEntry = (entryId: string) => {
    const next = entries.filter((e) => e.id !== entryId);
    onUpdateEntries(next);
    if (selectedId === entryId) {
      onSelectId(next[0]?.id ?? "");
      if (mode === "edit") {
        setMode(next.length === 0 ? "new" : "inspect");
      }
    }
    setCtxMenu(null);
    onShowToast("Entry removed");
  };

  const updatePwOverflow = () => {
    const el = pwScrollRef.current;
    if (!el) {
      setPwOverflow({ left: false, right: false });
      return;
    }
    const left = el.scrollLeft > 2;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setPwOverflow((prev) =>
      prev.left === left && prev.right === right ? prev : { left, right },
    );
  };

  useEffect(() => {
    if (!showPassword) {
      setPwOverflow({ left: false, right: false });
      return;
    }
    if (pwScrollRef.current) {
      pwScrollRef.current.scrollLeft = 0;
    }
    const raf = window.requestAnimationFrame(updatePwOverflow);
    window.addEventListener("resize", updatePwOverflow);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", updatePwOverflow);
    };
  }, [showPassword, selectedEntry?.id, selectedEntry?.password]);

  const openAddFieldModal = (target: "new" | "edit") => {
    setAddFieldTarget(target);
    setModalFieldType("text");
    setModalFieldLabel("");
    setModalFieldTouched(false);
    setAddFieldModalOpen(true);
  };

  const handleConfirmAddField = () => {
    setModalFieldTouched(true);
    const label = modalFieldLabel.trim();
    if (!label) return;
    const item: CustomFieldItem = {
      id: `cf_${Date.now()}`,
      type: modalFieldType,
      label,
      value: modalFieldType === "checkbox" ? "true" : "",
      checked: modalFieldType === "checkbox" ? false : undefined,
    };
    if (addFieldTarget === "edit") {
      setEditCustomFields((prev) => [...prev, item]);
    } else {
      setNewCustomFields((prev) => [...prev, item]);
    }
    setAddFieldModalOpen(false);
  };

  const openCreateFolderModal = (target: "new" | "edit" | "filter") => {
    setCreateFolderTarget(target);
    setModalFolderName("");
    setModalFolderTouched(false);
    setCreateFolderModalOpen(true);
  };

  const handleConfirmCreateFolder = () => {
    setModalFolderTouched(true);
    const trimmed = modalFolderName.trim();
    if (!trimmed) return;
    const existing = availableFolders.find(
      (f) => f.toLowerCase() === trimmed.toLowerCase(),
    );
    const chosenName = existing ?? trimmed;
    if (!existing) {
      const nextFolders = [...(vaultPrefs.customFolders ?? []), chosenName];
      onUpdateVaultPrefs({ ...vaultPrefs, customFolders: nextFolders });
    }
    if (createFolderTarget === "new") setNewFolder(chosenName);
    else if (createFolderTarget === "edit") setEditFolder(chosenName);
    else setListFilter(chosenName);
    setCreateFolderModalOpen(false);
    onShowToast(
      existing ? `Selected folder "${chosenName}"` : `Folder "${chosenName}" created`,
    );
  };

  const handleRemoveCustomFolder = (folderName: string) => {
    const nextFolders = (vaultPrefs.customFolders ?? []).filter(
      (f) => f.toLowerCase() !== folderName.toLowerCase(),
    );
    const nextEntries = entries.map((e) =>
      (e.folder || "No folder").toLowerCase() === folderName.toLowerCase()
        ? { ...e, folder: "No folder" }
        : e,
    );
    onUpdateEntriesAndPrefs(nextEntries, {
      ...vaultPrefs,
      customFolders: nextFolders,
    });
    if (newFolder.toLowerCase() === folderName.toLowerCase()) {
      setNewFolder("No folder");
    }
    if (editFolder.toLowerCase() === folderName.toLowerCase()) {
      setEditFolder("No folder");
    }
    if (listFilter.toLowerCase() === folderName.toLowerCase()) {
      setListFilter("All");
    }
    onShowToast(`Removed folder "${folderName}"`);
  };

  const activeNewTypeMeta =
    NEW_ENTRY_TYPES.find((t) => t.type === newType) ?? NEW_ENTRY_TYPES[0];
  const newFormPill =
    newType === "card" ? newCardNetwork : activeNewTypeMeta.pill;

  const openContextAt = (x: number, y: number, entryId: string) => {
    const clampedX = Math.min(x, window.innerWidth - 190);
    const clampedY = Math.min(y, window.innerHeight - 180);
    setCtxMenu({ x: Math.max(8, clampedX), y: Math.max(8, clampedY), entryId });
  };

  const currentOtp = liveTotpCodes[0] ?? "000 000";
  const nextOtp1 = liveTotpCodes[1] ?? "000 000";
  const nextOtp2 = liveTotpCodes[2] ?? "000 000";

  const filterChips = [
    "All",
    "Favorites",
    ...availableFolders.filter((f) => f !== "No folder"),
  ];

  return (
    <section className="shell-view kv-passwords-shell">
      {/* Header */}
      <header className="view-header kv-shrink-0">
        <div>
          <h2 className="view-title">Passwords</h2>
          <p className="view-subtitle">
            {effectiveMode === "edit"
              ? "Modify credentials, folders, and 2FA settings."
              : effectiveMode === "new"
                ? "Save a login, 2FA authenticator key, card, or note."
                : "Select an entry to inspect credentials and live TOTP codes."}
          </p>
        </div>

        <div className="kv-header-actions">
          {filteredEntries.length > 0 && (
            <span className="mono-chip">{filteredEntries.length} items</span>
          )}

          <div className="kv-new-dropdown-wrap" ref={newMenuRef}>
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={newMenuOpen}
              className="primary-btn compact-btn kv-new-trigger-btn"
              onClick={() => setNewMenuOpen((o) => !o)}
            >
              <PlusIcon />
              <span>New</span>
              <ChevronDownIcon
                className={`kv-new-chevron ${newMenuOpen ? "is-open" : ""}`}
              />
            </button>

            {newMenuOpen && (
              <div
                className="kv-new-menu"
                role="menu"
                aria-label="Create new entry"
              >
                <button
                  type="button"
                  role="menuitem"
                  className="kv-new-menu-item"
                  onClick={() => {
                    setNewMenuOpen(false);
                    openNewType("password");
                  }}
                >
                  <span className="kv-new-menu-indicator" aria-hidden="true" />
                  <GlobeIcon className="kv-new-menu-icon" />
                  <span>Login</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="kv-new-menu-item"
                  onClick={() => {
                    setNewMenuOpen(false);
                    openNewType("card");
                  }}
                >
                  <span className="kv-new-menu-indicator" aria-hidden="true" />
                  <CardIcon className="kv-new-menu-icon" />
                  <span>Card</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="kv-new-menu-item"
                  onClick={() => {
                    setNewMenuOpen(false);
                    openNewType("about");
                  }}
                >
                  <span className="kv-new-menu-indicator" aria-hidden="true" />
                  <IdentityIcon className="kv-new-menu-icon" />
                  <span>Identity</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="kv-new-menu-item"
                  onClick={() => {
                    setNewMenuOpen(false);
                    openNewType("note");
                  }}
                >
                  <span className="kv-new-menu-indicator" aria-hidden="true" />
                  <NoteIcon className="kv-new-menu-icon" />
                  <span>Note</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="kv-new-menu-item"
                  onClick={() => {
                    setNewMenuOpen(false);
                    openNewType("key");
                  }}
                >
                  <span className="kv-new-menu-indicator" aria-hidden="true" />
                  <KeyIcon className="kv-new-menu-icon" />
                  <span>SSH key</span>
                </button>

                <div className="kv-context-divider" />

                <button
                  type="button"
                  role="menuitem"
                  className="kv-new-menu-item"
                  onClick={() => {
                    setNewMenuOpen(false);
                    openCreateFolderModal("filter");
                  }}
                >
                  <span className="kv-new-menu-indicator" aria-hidden="true" />
                  <FolderIcon className="kv-new-menu-icon" />
                  <span>New folder</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Split 50/50 Master-Detail Grid */}
      <div className="kv-split-grid">
        {/* Left: Saved Password Entries (or 3 Fading Ghost Cards when empty) */}
        <div className="fluent-card kv-list-panel">
          <div className="kv-list-filter-bar" role="tablist" aria-label="Filter entries">
            {filterChips.map((chip) => (
              <button
                key={chip}
                type="button"
                role="tab"
                aria-selected={listFilter === chip}
                className={`kv-filter-chip ${listFilter === chip ? "is-active" : ""}`}
                onClick={() => setListFilter(chip)}
              >
                {chip === "Favorites" ? "★ Favorites" : chip}
              </button>
            ))}
          </div>

          <div className="kv-list-scroll">
            {filteredEntries.length === 0 ? (
              <div className="kv-empty-state">
                <div className="kv-ghost-card kv-ghost-1">
                  <span className="kv-ghost-avatar" />
                  <div className="kv-ghost-lines">
                    <span className="kv-ghost-line-lg" />
                    <span className="kv-ghost-line-sm" />
                  </div>
                </div>
                <div className="kv-ghost-card kv-ghost-2">
                  <span className="kv-ghost-avatar" />
                  <div className="kv-ghost-lines">
                    <span className="kv-ghost-line-md" />
                    <span className="kv-ghost-line-xs" />
                  </div>
                </div>
                <div className="kv-ghost-card kv-ghost-3">
                  <span className="kv-ghost-avatar" />
                  <div className="kv-ghost-lines">
                    <span className="kv-ghost-line-sm" />
                    <span className="kv-ghost-line-xs" />
                  </div>
                </div>
                <p className="kv-empty-hint">
                  {entries.length === 0 ? (
                    <>
                      No entries yet. Use <strong>+ New</strong> above to add
                      one.
                    </>
                  ) : (
                    <>
                      No entries match. Use <strong>+ New</strong> above to add
                      one.
                    </>
                  )}
                </p>
                {entries.length === 0 && (
                  <button
                    type="button"
                    className="kv-link-btn kv-empty-restore-link"
                    onClick={onRestoreSampleEntries}
                  >
                    Restore sample entries
                  </button>
                )}
              </div>
            ) : (
              filteredEntries.map((entry) => {
                const isActive =
                  selectedEntry?.id === entry.id && effectiveMode !== "new";
                const liveListStrength = isCredentialEntry(entry) && entry.password
                  ? analyzePasswordStrength(entry.password, [
                      entry.name,
                      entry.email,
                      entry.url,
                    ]).strength
                  : entry.strength;
                const isReused = reusedIds.has(entry.id);
                const displayStatus = isCredentialEntry(entry)
                  ? entry.leaked
                    ? "Leaked"
                    : liveListStrength === "Weak"
                      ? "Weak"
                      : isReused
                        ? "Reused"
                        : "Clean"
                  : entry.status;
                const isAlert = entry.leaked || liveListStrength === "Weak";
                return (
                  <div
                    key={entry.id}
                    role="button"
                    tabIndex={0}
                    className={`kv-entry-row ${isActive ? "is-active" : ""}`}
                    onClick={() => {
                      onSelectId(entry.id);
                      setShowPassword(false);
                      setRevealedFieldIds({});
                      if (effectiveMode === "new") setMode("inspect");
                      if (effectiveMode === "edit") openEditForEntry(entry);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onSelectId(entry.id);
                        setShowPassword(false);
                        setRevealedFieldIds({});
                        if (effectiveMode === "new") setMode("inspect");
                      }
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      onSelectId(entry.id);
                      openContextAt(e.clientX, e.clientY, entry.id);
                    }}
                  >
                    <div className="kv-entry-left">
                      {vaultPrefs.showWebsiteIcons && (
                        <SiteFavicon
                          name={entry.name}
                          url={entry.url}
                          entryType={entry.entryType}
                          size="sm"
                        />
                      )}
                      <div className="kv-entry-copy">
                        <div className="kv-entry-name-row">
                          <span className="kv-entry-name">{entry.name}</span>
                          {entry.favorite && (
                            <span className="kv-entry-star" title="Favorite">
                              <StarIcon filled />
                            </span>
                          )}
                        </div>
                        <div className="kv-entry-sub">{entry.email}</div>
                      </div>
                    </div>

                    <div className="kv-entry-right">
                      {vaultPrefs.showQuickCopyInList && entry.password && (
                        <button
                          type="button"
                          title="Quick copy password"
                          aria-label={`Copy password for ${entry.name}`}
                          className="kv-row-quick-copy"
                          onClick={(e) => {
                            e.stopPropagation();
                            guardSensitive(entry, "copy password", () =>
                              copyText(entry.password, "Password copied"),
                            );
                          }}
                        >
                          <CopyIcon />
                        </button>
                      )}
                      <span
                        className={`kv-entry-status ${
                          isAlert ? "is-alert" : ""
                        }`}
                      >
                        {effectiveMode === "edit"
                          ? isActive
                            ? "Editing"
                            : "Edit"
                          : displayStatus}
                      </span>
                      <button
                        type="button"
                        aria-label="More actions"
                        className="kv-row-more-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          const r = e.currentTarget.getBoundingClientRect();
                          openContextAt(r.left - 140, r.bottom + 4, entry.id);
                        }}
                      >
                        <MoreDotsIcon />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right Panel: Inspect | Edit | Add Password / New Entry */}
        <aside className="fluent-card kv-detail-panel">
          {/* MODE 1: INSPECT */}
          {effectiveMode === "inspect" && selectedEntry && (
            <div className="kv-detail-inner">
              {/* Sticky Detail Header */}
              <div className="kv-detail-head">
                  <div className="kv-detail-title-group">
                    {vaultPrefs.showWebsiteIcons && (
                      <SiteFavicon
                        name={selectedEntry.name}
                        url={selectedEntry.url}
                        entryType={selectedEntry.entryType}
                        size="lg"
                      />
                    )}
                    <div className="kv-entry-copy">
                      <div className="kv-detail-name-row">
                        <h3 className="card-title kv-truncate">
                          {selectedEntry.name}
                        </h3>
                        <span
                          className={
                            selectedEntry.leaked ||
                            (selectedLiveStrength?.strength ??
                              selectedEntry.strength) === "Weak"
                              ? "kv-badge-error"
                              : "kv-pill-blue"
                          }
                        >
                          {isCredentialEntry(selectedEntry)
                            ? selectedEntry.leaked
                              ? "Leaked"
                              : (selectedLiveStrength?.strength ??
                                    selectedEntry.strength) === "Weak"
                                ? "Weak"
                                : "Clean"
                            : selectedEntry.status}
                        </span>
                        {reusedIds.has(selectedEntry.id) && (
                          <span className="kv-badge-neutral">Reused</span>
                        )}
                        {selectedEntry.repromptMaster && (
                          <span className="kv-badge-neutral">Re-prompt</span>
                        )}
                      </div>
                      <div className="mono-sm kv-truncate">
                        {selectedEntry.url.replace(/^https?:\/\//, "")}
                        {selectedEntry.folder &&
                        selectedEntry.folder !== "No folder"
                          ? ` · ${selectedEntry.folder}`
                          : ""}
                      </div>
                    </div>
                  </div>

                  <div className="kv-detail-head-actions">
                    <button
                      type="button"
                      aria-label={
                        selectedEntry.favorite
                          ? "Remove from favorites"
                          : "Add to favorites"
                      }
                      title={
                        selectedEntry.favorite ? "Favorited" : "Add favorite"
                      }
                      className={`kv-head-icon-btn ${
                        selectedEntry.favorite ? "is-favorited" : ""
                      }`}
                      onClick={() => toggleFavoriteForEntry(selectedEntry)}
                    >
                      <StarIcon filled={Boolean(selectedEntry.favorite)} />
                    </button>
                    <button
                      type="button"
                      aria-label="Entry options"
                      className="kv-head-icon-btn"
                      onClick={(e) => {
                        const r = e.currentTarget.getBoundingClientRect();
                        openContextAt(
                          r.left - 140,
                          r.bottom + 4,
                          selectedEntry.id,
                        );
                      }}
                    >
                      <MoreDotsIcon />
                    </button>
                  </div>
              </div>

              <div className="kv-detail-body">
                {/* Email / Primary Identifier Row */}
                {selectedEntry.entryType !== "note" && (
                  <div className="kv-field-box">
                    <div className="kv-field-copy">
                      <div className="kv-field-label">
                        {selectedEntry.entryType === "card"
                          ? "Cardholder"
                          : selectedEntry.entryType === "about"
                            ? "Phone"
                            : selectedEntry.entryType === "key"
                              ? "Key Type"
                              : "Username"}
                      </div>
                      <div className="kv-field-val">{selectedEntry.email}</div>
                    </div>
                    <button
                      type="button"
                      className="kv-field-icon-btn"
                      title="Copy"
                      aria-label="Copy value"
                      onClick={() =>
                        copyText(selectedEntry.email, "Copied to clipboard")
                      }
                    >
                      <CopyIcon />
                    </button>
                  </div>
                )}

                {/* Password / Card Number Row */}
                {(selectedEntry.password ||
                  selectedEntry.entryType === "password") && (
                  <div className="kv-field-box">
                    <div className="kv-field-copy">
                      <div className="kv-field-label">
                        {selectedEntry.entryType === "card"
                          ? "Card Number"
                          : selectedEntry.entryType === "key"
                            ? "Passphrase"
                            : "Password"}
                      </div>
                      {showPassword ? (
                        <div
                          className={`kv-pw-scroll-wrap ${
                            pwOverflow.left ? "has-left" : ""
                          } ${pwOverflow.right ? "has-right" : ""}`}
                        >
                          <div
                            ref={pwScrollRef}
                            className="mono-sm kv-field-mono-val kv-pw-scroll"
                            onScroll={updatePwOverflow}
                            onWheel={(e) => {
                              const el = e.currentTarget;
                              if (
                                el.scrollWidth > el.clientWidth &&
                                Math.abs(e.deltaY) > Math.abs(e.deltaX)
                              ) {
                                e.preventDefault();
                                el.scrollLeft += e.deltaY;
                              }
                            }}
                          >
                            {selectedEntry.password}
                          </div>
                          {pwOverflow.right && (
                            <span className="kv-pw-ellipsis" aria-hidden="true">
                              …
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="mono-sm kv-field-mono-val">
                          ••••••••••••••••••••
                        </div>
                      )}
                    </div>
                    <div className="kv-inline-actions">
                      <button
                        type="button"
                        className="kv-field-icon-btn"
                        title={showPassword ? "Hide" : "Show"}
                        aria-label={showPassword ? "Hide password" : "Show password"}
                        onClick={() => {
                          if (showPassword) {
                            setShowPassword(false);
                          } else {
                            guardSensitive(
                              selectedEntry,
                              "reveal password",
                              () => setShowPassword(true),
                            );
                          }
                        }}
                      >
                        <EyeIcon off={showPassword} />
                      </button>
                      <button
                        type="button"
                        className="kv-field-icon-btn"
                        title="Copy"
                        aria-label="Copy password"
                        onClick={() =>
                          guardSensitive(
                            selectedEntry,
                            "copy password",
                            () =>
                              copyText(
                                selectedEntry.password,
                                "Password copied",
                              ),
                          )
                        }
                      >
                        <CopyIcon />
                      </button>
                    </div>
                  </div>
                )}

                {/* Passkey Device Row */}
                {selectedEntry.entryType === "passkey" &&
                  selectedEntry.passkeyDevice && (
                    <div className="kv-field-box">
                      <div className="kv-field-copy">
                        <div className="kv-field-label">Passkey Device</div>
                        <div className="kv-field-val">
                          {selectedEntry.passkeyDevice}
                        </div>
                      </div>
                    </div>
                  )}

                {/* Card Expiry / Brand / Security Code Rows */}
                {selectedEntry.entryType === "card" &&
                  selectedEntry.cardExpiry && (
                    <div className="kv-field-box">
                      <div className="kv-field-copy">
                        <div className="kv-field-label">Expiration</div>
                        <div className="kv-field-val mono-sm">
                          {selectedEntry.cardExpiry}
                          {selectedEntry.cardNetwork
                            ? ` · ${selectedEntry.cardNetwork}`
                            : ""}
                        </div>
                      </div>
                    </div>
                  )}

                {selectedEntry.entryType === "card" &&
                  selectedEntry.cardCvv && (
                    <div className="kv-field-box">
                      <div className="kv-field-copy">
                        <div className="kv-field-label">Security Code</div>
                        <div className="mono-sm kv-field-mono-val">
                          {revealedFieldIds["card_cvv"]
                            ? selectedEntry.cardCvv
                            : "•••"}
                        </div>
                      </div>
                      <div className="kv-inline-actions">
                        <button
                          type="button"
                          className="kv-field-icon-btn"
                          title={revealedFieldIds["card_cvv"] ? "Hide" : "Show"}
                          aria-label={revealedFieldIds["card_cvv"] ? "Hide security code" : "Show security code"}
                          onClick={() =>
                            setRevealedFieldIds((p) => ({
                              ...p,
                              card_cvv: !p.card_cvv,
                            }))
                          }
                        >
                          <EyeIcon off={Boolean(revealedFieldIds["card_cvv"])} />
                        </button>
                        <button
                          type="button"
                          className="kv-field-icon-btn"
                          title="Copy"
                          aria-label="Copy security code"
                          onClick={() =>
                            copyText(
                              selectedEntry.cardCvv || "",
                              "Security code copied",
                            )
                          }
                        >
                          <CopyIcon />
                        </button>
                      </div>
                    </div>
                  )}

                {selectedEntry.entryType === "card" &&
                  selectedEntry.cardPin && (
                    <div className="kv-field-box">
                      <div className="kv-field-copy">
                        <div className="kv-field-label">ATM PIN</div>
                        <div className="mono-sm kv-field-mono-val">
                          {revealedFieldIds["card_pin"]
                            ? selectedEntry.cardPin
                            : "••••"}
                        </div>
                      </div>
                      <div className="kv-inline-actions">
                        <button
                          type="button"
                          className="kv-field-icon-btn"
                          title={revealedFieldIds["card_pin"] ? "Hide" : "Show"}
                          aria-label={revealedFieldIds["card_pin"] ? "Hide ATM PIN" : "Show ATM PIN"}
                          onClick={() =>
                            setRevealedFieldIds((p) => ({
                              ...p,
                              card_pin: !p.card_pin,
                            }))
                          }
                        >
                          <EyeIcon off={Boolean(revealedFieldIds["card_pin"])} />
                        </button>
                        <button
                          type="button"
                          className="kv-field-icon-btn"
                          title="Copy"
                          aria-label="Copy ATM PIN"
                          onClick={() =>
                            copyText(
                              selectedEntry.cardPin || "",
                              "ATM PIN copied",
                            )
                          }
                        >
                          <CopyIcon />
                        </button>
                      </div>
                    </div>
                  )}

                {/* Secure Key Value Row */}
                {selectedEntry.entryType === "key" &&
                  selectedEntry.keyValue && (
                    <div className="kv-field-box">
                      <div className="kv-field-copy">
                        <div className="kv-field-label">Key Value</div>
                        <div className="mono-sm kv-field-val">
                          {selectedEntry.keyValue}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="kv-field-icon-btn"
                        title="Copy"
                        aria-label="Copy key value"
                        onClick={() =>
                          copyText(selectedEntry.keyValue || "", "Key copied")
                        }
                      >
                        <CopyIcon />
                      </button>
                    </div>
                  )}

                {/* About Me Address Row */}
                {selectedEntry.entryType === "about" &&
                  selectedEntry.address && (
                    <div className="kv-field-box">
                      <div className="kv-field-copy">
                        <div className="kv-field-label">Address</div>
                        <div className="kv-field-val">
                          {[
                            selectedEntry.address,
                            selectedEntry.city,
                            selectedEntry.postalCode,
                            selectedEntry.country,
                          ]
                            .filter(Boolean)
                            .join(", ")}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="kv-field-icon-btn"
                        title="Copy"
                        aria-label="Copy address"
                        onClick={() =>
                          copyText(
                            [
                              selectedEntry.address,
                              selectedEntry.city,
                              selectedEntry.postalCode,
                              selectedEntry.country,
                            ]
                              .filter(Boolean)
                              .join(", "),
                            "Address copied",
                          )
                        }
                      >
                        <CopyIcon />
                      </button>
                    </div>
                  )}

                {/* TOTP Row: Compact Clock + Seamless Slash-Separated Current & Upcoming 2 OTPs */}
                {(selectedEntry.entryType === "password" ||
                  selectedEntry.entryType === "totp") && (
                  <div className="kv-field-box">
                    {selectedEntry.totpSecret.trim() ? (
                      <div className="kv-totp-row-layout">
                        <div className="kv-totp-left">
                          <TotpClockRing
                            seconds={totpSeconds}
                            onClick={() =>
                              copyText(
                                currentOtp.replace(/\s+/g, ""),
                                `Copied OTP ${currentOtp}`,
                              )
                            }
                          />
                          <div className="kv-field-copy">
                            <div className="kv-field-label">
                              TOTP Authenticator
                            </div>
                            <div className="kv-totp-inline-codes">
                              <button
                                type="button"
                                className="kv-totp-code-btn"
                                title="Current OTP · Click to copy"
                                onClick={() =>
                                  copyText(
                                    currentOtp.replace(/\s+/g, ""),
                                    `Copied OTP ${currentOtp}`,
                                  )
                                }
                              >
                                {currentOtp}
                              </button>
                              <span
                                className="kv-totp-slash"
                                aria-hidden="true"
                              >
                                /
                              </span>
                              <button
                                type="button"
                                className="kv-totp-next-btn"
                                title="Next OTP (+30s) · Click to copy"
                                onClick={() =>
                                  copyText(
                                    nextOtp1.replace(/\s+/g, ""),
                                    `Copied next OTP ${nextOtp1}`,
                                  )
                                }
                              >
                                {nextOtp1}
                              </button>
                              <span
                                className="kv-totp-slash"
                                aria-hidden="true"
                              >
                                /
                              </span>
                              <button
                                type="button"
                                className="kv-totp-next-btn"
                                title="Upcoming OTP (+60s) · Click to copy"
                                onClick={() =>
                                  copyText(
                                    nextOtp2.replace(/\s+/g, ""),
                                    `Copied upcoming OTP ${nextOtp2}`,
                                  )
                                }
                              >
                                {nextOtp2}
                              </button>
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          className="kv-field-icon-btn"
                          title="Copy"
                          aria-label="Copy TOTP code"
                          onClick={() =>
                            copyText(
                              currentOtp.replace(/\s+/g, ""),
                              `Copied OTP ${currentOtp}`,
                            )
                          }
                        >
                          <CopyIcon />
                        </button>
                      </div>
                    ) : (
                      <div className="kv-totp-row-layout">
                        <div className="kv-field-copy">
                          <div className="kv-field-label">
                            TOTP Authenticator
                          </div>
                          <div className="kv-label-muted">
                            No 2FA key configured
                          </div>
                        </div>
                        <button
                          type="button"
                          className="kv-row-action-btn"
                          onClick={() => openEditForEntry(selectedEntry)}
                        >
                          Add Key
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Autofill / Website Row (with Launch + Copy) */}
                {(selectedEntry.entryType === "password" ||
                  selectedEntry.entryType === "totp" ||
                  selectedEntry.entryType === "passkey") && (
                  <div className="kv-field-box">
                    <div className="kv-field-copy">
                      <div className="kv-field-label">Website</div>
                      <div className="kv-field-val">
                        {selectedEntry.url.replace(/^https?:\/\//, "")}
                      </div>
                      {selectedEntry.additionalUrls?.map((u, idx) => (
                        <div key={idx} className="kv-label-muted kv-truncate">
                          {u.replace(/^https?:\/\//, "")}
                        </div>
                      ))}
                    </div>
                    <div className="kv-inline-actions">
                      <button
                        type="button"
                        title="Launch website"
                        aria-label="Launch website"
                        className="kv-field-icon-btn"
                        onClick={() =>
                          onShowToast(`Launch preview: ${selectedEntry.url}`)
                        }
                      >
                        <ExternalLinkIcon />
                      </button>
                      <button
                        type="button"
                        className="kv-field-icon-btn"
                        title="Copy"
                        aria-label="Copy website URL"
                        onClick={() =>
                          copyText(selectedEntry.url, "Website URL copied")
                        }
                      >
                        <CopyIcon />
                      </button>
                    </div>
                  </div>
                )}

                {/* Custom Fields Preview */}
                {selectedEntry.customFields &&
                  selectedEntry.customFields.length > 0 && (
                    <div className="kv-field-box kv-field-col">
                      <div className="kv-field-label">Custom Fields</div>
                      <div className="kv-custom-fields-preview">
                        {selectedEntry.customFields.map((cf) => {
                          const revealed = Boolean(revealedFieldIds[cf.id]);
                          return (
                            <div key={cf.id} className="kv-custom-field-row">
                              <div className="kv-field-copy">
                                <div className="kv-field-label">{cf.label}</div>
                                <div className="kv-field-val">
                                  {cf.type === "checkbox"
                                    ? cf.checked
                                      ? "Checked"
                                      : "Unchecked"
                                    : cf.type === "hidden" && !revealed
                                      ? "••••••••"
                                      : cf.value || "—"}
                                </div>
                              </div>
                              {cf.type !== "checkbox" && (
                                <div className="kv-inline-actions">
                                  {cf.type === "hidden" && (
                                    <button
                                      type="button"
                                      className="kv-field-icon-btn"
                                      title={revealed ? "Hide" : "Show"}
                                      aria-label={revealed ? `Hide ${cf.label}` : `Show ${cf.label}`}
                                      onClick={() =>
                                        setRevealedFieldIds((prev) => ({
                                          ...prev,
                                          [cf.id]: !prev[cf.id],
                                        }))
                                      }
                                    >
                                      <EyeIcon off={revealed} />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="kv-field-icon-btn"
                                    title="Copy"
                                    aria-label={`Copy ${cf.label}`}
                                    onClick={() =>
                                      copyText(
                                        cf.value,
                                        `${cf.label} copied`,
                                      )
                                    }
                                  >
                                    <CopyIcon />
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                {/* Notes Preview */}
                {(selectedEntry.notes.length > 0 ||
                  selectedEntry.noteContent) && (
                  <div className="kv-field-box kv-field-col">
                    <div className="kv-field-label">Notes</div>
                    <div className="kv-notes-preview">
                      {selectedEntry.notes.length > 0 ? (
                        selectedEntry.notes.map((n, idx) => (
                          <div key={idx} className="kv-note-preview-line">
                            {n}
                          </div>
                        ))
                      ) : (
                        <div className="kv-note-preview-line">
                          {selectedEntry.noteContent}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Item History Card */}
                {(selectedEntry.updatedAt ||
                  selectedEntry.createdAt ||
                  selectedEntry.passwordHistory?.length) && (
                  <div className="kv-field-box kv-field-col">
                    <div className="kv-field-label">Item history</div>
                    <div className="kv-history-meta-list">
                      {selectedEntry.updatedAt && (
                        <div className="kv-history-meta-row">
                          <span>Last edited</span>
                          <span className="kv-tabular">
                            {selectedEntry.updatedAt}
                          </span>
                        </div>
                      )}
                      {selectedEntry.createdAt && (
                        <div className="kv-history-meta-row">
                          <span>Created</span>
                          <span className="kv-tabular">
                            {selectedEntry.createdAt}
                          </span>
                        </div>
                      )}
                      {selectedEntry.passwordUpdatedAt && (
                        <div className="kv-history-meta-row">
                          <span>Password updated</span>
                          <span className="kv-tabular">
                            {selectedEntry.passwordUpdatedAt}
                          </span>
                        </div>
                      )}
                    </div>
                    {selectedEntry.passwordHistory &&
                      selectedEntry.passwordHistory.length > 0 && (
                        <button
                          type="button"
                          className="kv-history-open-btn"
                          onClick={() => {
                            setPwHistoryRevealed({});
                            setPwHistoryOpen(true);
                          }}
                        >
                          <HistoryIcon />
                          <span>
                            Password history (
                            {selectedEntry.passwordHistory.length})
                          </span>
                        </button>
                      )}
                  </div>
                )}
              </div>

              <div className="kv-detail-foot">
                <div className="kv-foot-actions">
                  <button
                    type="button"
                    className="kv-head-btn kv-head-btn-primary"
                    onClick={() =>
                      guardSensitive(selectedEntry, "edit entry", () =>
                        openEditForEntry(selectedEntry),
                      )
                    }
                  >
                    Edit
                  </button>
                  <span
                    className={`kv-copied-flag ${inlineCopied ? "is-visible" : ""}`}
                  >
                    Copied
                  </span>
                </div>
                <div className="kv-foot-right">
                  <button
                    type="button"
                    title="Delete entry"
                    aria-label="Delete entry"
                    className="kv-foot-danger-btn"
                    onClick={() => handleDeleteEntry(selectedEntry.id)}
                  >
                    <TrashIcon />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* MODE 2: EDIT ENTRY */}
          {effectiveMode === "edit" && selectedEntry && (
            <div className="kv-detail-inner">
              <div className="kv-detail-head">
                <div className="kv-detail-title-group">
                  <button
                    type="button"
                    title="Go back"
                    aria-label="Go back"
                    className="kv-back-icon-btn"
                    onClick={() => setMode("inspect")}
                  >
                    <BackIcon />
                  </button>
                  {vaultPrefs.showWebsiteIcons && (
                    <SiteFavicon
                      name={editName || selectedEntry.name}
                      url={editUrl || selectedEntry.url}
                      entryType={selectedEntry.entryType}
                      size="lg"
                    />
                  )}
                  <div className="kv-entry-copy">
                    <h3 className="card-title kv-truncate">
                      {selectedEntry.entryType === "card"
                        ? "Edit Card"
                        : selectedEntry.entryType === "note"
                          ? "Edit Secure Note"
                          : selectedEntry.entryType === "key"
                            ? "Edit Secure Key"
                            : selectedEntry.entryType === "about"
                              ? "Edit Identity"
                              : "Edit Password"}
                    </h3>
                    <p className="card-desc kv-truncate">
                      {selectedEntry.name}
                    </p>
                  </div>
                </div>
                <div className="kv-detail-head-actions">
                  <button
                    type="button"
                    aria-label="Toggle favorite"
                    title={editFavorite ? "Favorited" : "Add favorite"}
                    className={`kv-head-icon-btn ${
                      editFavorite ? "is-favorited" : ""
                    }`}
                    onClick={() => setEditFavorite((f) => !f)}
                  >
                    <StarIcon filled={editFavorite} />
                  </button>
                </div>
              </div>

              <div className="kv-detail-body">
                {/* Item details */}
                <div className="kv-form-2col">
                  <div className="kv-input-group">
                    <label htmlFor="edit-name-field" className="kv-field-label">
                      Item name <span className="kv-required-star">*</span>
                    </label>
                    <div className="kv-ghost-box">
                      <div className="kv-ghost-input-wrap">
                        {(selectedEntry.entryType === "password" ||
                          selectedEntry.entryType === "totp" ||
                          selectedEntry.entryType === "passkey") &&
                          editSiteMatch.inlineRemainder && (
                            <div className="kv-ghost-layer" aria-hidden="true">
                              <span className="kv-ghost-mirror">{editName}</span>
                              <span className="kv-ghost-rest">
                                {editSiteMatch.inlineRemainder}
                              </span>
                            </div>
                          )}
                        <input
                          id="edit-name-field"
                          type="text"
                          className="kv-ghost-input"
                          value={editName}
                          onChange={(e) => {
                            const val = e.target.value;
                            setEditName(val);
                            const isCred =
                              selectedEntry.entryType === "password" ||
                              selectedEntry.entryType === "totp" ||
                              selectedEntry.entryType === "passkey";
                            if (isCred && !editUrlManuallyEdited) {
                              const nextM = getSiteSuggestions(
                                val,
                                vaultPrefs.learnedSites,
                                entries,
                              );
                              setEditUrl(val.trim() ? nextM.autoUrl ?? "" : "");
                            }
                          }}
                          onKeyDown={(e) => {
                            const isCred =
                              selectedEntry.entryType === "password" ||
                              selectedEntry.entryType === "totp" ||
                              selectedEntry.entryType === "passkey";
                            if (
                              isCred &&
                              e.key === "Tab" &&
                              !e.shiftKey &&
                              editSiteMatch.topPrefixMatch &&
                              editSiteMatch.inlineRemainder
                            ) {
                              e.preventDefault();
                              const picked = editSiteMatch.topPrefixMatch;
                              setEditName(picked.name);
                              if (!editUrlManuallyEdited || !editUrl.trim()) {
                                setEditUrl(picked.url);
                              }
                            }
                          }}
                        />
                      </div>
                      {(selectedEntry.entryType === "password" ||
                        selectedEntry.entryType === "totp" ||
                        selectedEntry.entryType === "passkey") &&
                        editSiteMatch.topPrefixMatch &&
                        editSiteMatch.inlineRemainder && (
                          <button
                            type="button"
                            tabIndex={-1}
                            className="kv-tab-hint-btn"
                            title="Press Tab to complete"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              const picked = editSiteMatch.topPrefixMatch!;
                              setEditName(picked.name);
                              if (!editUrlManuallyEdited || !editUrl.trim()) {
                                setEditUrl(picked.url);
                              }
                            }}
                          >
                            Press Tab
                          </button>
                        )}
                    </div>
                  </div>
                  <div className="kv-input-group">
                    <span className="kv-field-label">My folders</span>
                    <div className="kv-folder-row">
                      <CustomSelect<string>
                        ariaLabel="My folders"
                        className="kv-flex-1"
                        value={editFolder}
                        options={availableFolders.map((f) => ({
                          value: f,
                          label: f,
                        }))}
                        onChange={setEditFolder}
                      />
                      <button
                        type="button"
                        className="kv-folder-add-btn"
                        title="Create new folder"
                        aria-label="Create new folder"
                        onClick={() => openCreateFolderModal("edit")}
                      >
                        <PlusIcon />
                      </button>
                    </div>
                  </div>
                </div>


                {(selectedEntry.entryType === "password" ||
                  selectedEntry.entryType === "totp" ||
                  selectedEntry.entryType === "passkey") && (
                  <>
                    <div className="kv-input-group">
                      <label
                        htmlFor="edit-email-field"
                        className="kv-field-label"
                      >
                        Username / Email
                      </label>
                      <div className="kv-input-wrap">
                        <div className="kv-ghost-input-wrap">
                          {editEmailMatch.inlineRemainder && (
                            <div className="kv-ghost-layer" aria-hidden="true">
                              <span className="kv-ghost-mirror">{editEmail}</span>
                              <span className="kv-ghost-rest">
                                {editEmailMatch.inlineRemainder}
                              </span>
                            </div>
                          )}
                          <input
                            id="edit-email-field"
                            type="text"
                            placeholder="name@example.com"
                            className="kv-ghost-input"
                            value={editEmail}
                            onChange={(e) => setEditEmail(e.target.value)}
                            onKeyDown={(e) => {
                              if (
                                e.key === "Tab" &&
                                !e.shiftKey &&
                                editEmailMatch.primaryCompletion &&
                                editEmailMatch.primaryCompletion.toLowerCase() !==
                                  editEmail.trim().toLowerCase()
                              ) {
                                e.preventDefault();
                                setEditEmail(editEmailMatch.primaryCompletion);
                              }
                            }}
                          />
                        </div>
                        {editEmailMatch.primaryCompletion &&
                          editEmailMatch.primaryCompletion.toLowerCase() !==
                            editEmail.trim().toLowerCase() && (
                            <button
                              type="button"
                              tabIndex={-1}
                              className="kv-tab-hint-btn"
                              title="Press Tab to insert email"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                setEditEmail(editEmailMatch.primaryCompletion!);
                              }}
                            >
                              Press Tab
                            </button>
                          )}
                        <button
                          type="button"
                          title="Generate username"
                          aria-label="Generate username"
                          className="kv-input-inside-btn"
                          onClick={() => setEditEmail(randomQuickUsername())}
                        >
                          <RefreshIcon />
                        </button>
                      </div>
                    </div>

                    <div className="kv-input-group">
                      <label
                        htmlFor="edit-pw-field"
                        className="kv-field-label"
                      >
                        Password
                      </label>
                      <div className="kv-input-action-row">
                        <div className="kv-input-wrap kv-flex-1">
                          <input
                            id="edit-pw-field"
                            type={editShowPw ? "text" : "password"}
                            className="kv-input-bare kv-input-mono"
                            value={editPassword}
                            onChange={(e) => setEditPassword(e.target.value)}
                          />
                          <button
                            type="button"
                            aria-label={
                              editShowPw ? "Hide password" : "Show password"
                            }
                            title={editShowPw ? "Hide" : "Show"}
                            className="kv-input-inside-btn"
                            onClick={() => setEditShowPw((s) => !s)}
                          >
                            <EyeIcon off={editShowPw} />
                          </button>
                        </div>
                        <button
                          type="button"
                          className="kv-head-btn kv-head-btn-tint"
                          onClick={() => {
                            setEditPassword(onGeneratePassword());
                            setEditShowPw(true);
                          }}
                        >
                          Generate
                        </button>
                      </div>
                      {editPassword.length > 0 && (
                        <>
                          <div className="kv-strength-row">
                            <div className="kv-strength-track">
                              <div
                                className={`kv-strength-fill ${
                                  editStrengthAnalysis.strength === "Weak"
                                    ? "is-weak"
                                    : editStrengthAnalysis.strength === "Fair"
                                      ? "is-fair"
                                      : ""
                                }`}
                                style={{
                                  width: `${editStrengthAnalysis.strengthPct}%`,
                                }}
                              />
                            </div>
                            <span className="kv-label-muted kv-tabular">
                              {editStrengthAnalysis.strength} ·{" "}
                              {editStrengthAnalysis.crackTime}
                            </span>
                          </div>
                          {(editStrengthAnalysis.warning ||
                            editStrengthAnalysis.strength !== "Strong") && (
                            <span
                              className={`kv-strength-hint ${
                                editStrengthAnalysis.strength === "Weak"
                                  ? "is-weak"
                                  : ""
                              }`}
                            >
                              {editStrengthAnalysis.warning ||
                                editStrengthAnalysis.suggestion}
                            </span>
                          )}
                        </>
                      )}
                    </div>

                    <div className="kv-input-group">
                      <div className="kv-field-row-between">
                        <label
                          htmlFor="edit-totp-field"
                          className="kv-field-label"
                        >
                          Authenticator key (TOTP / 2FA)
                        </label>
                        {editPreviewCodes.length > 0 && (
                          <span className="kv-totp-inline-preview">
                            {editPreviewCodes[0]} / {editPreviewCodes[1]} /{" "}
                            {editPreviewCodes[2]} · {totpSeconds}s
                          </span>
                        )}
                      </div>
                      <div className="kv-input-wrap">
                        <input
                          id="edit-totp-field"
                          type={editShowTotpSecret ? "text" : "password"}
                          placeholder="Paste secret key or otpauth:// URI from site"
                          className="kv-input-bare kv-input-mono"
                          value={editTotpSecret}
                          onChange={(e) => setEditTotpSecret(e.target.value)}
                        />
                        <button
                          type="button"
                          aria-label="Toggle authenticator key visibility"
                          className="kv-input-inside-btn"
                          onClick={() => setEditShowTotpSecret((s) => !s)}
                        >
                          <EyeIcon off={editShowTotpSecret} />
                        </button>
                      </div>
                    </div>

                    <div className="kv-input-group">
                      <label
                        htmlFor="edit-url-field"
                        className="kv-field-label"
                      >
                        Website (URI)
                      </label>
                      <input
                        id="edit-url-field"
                        type="url"
                        placeholder="https://www.example.com"
                        className="kv-input kv-input-mono"
                        value={editUrl}
                        onChange={(e) => {
                          setEditUrl(e.target.value);
                          setEditUrlManuallyEdited(
                            e.target.value.trim().length > 0,
                          );
                        }}
                      />
                      {editAdditionalUrls.map((extra, idx) => (
                        <div key={idx} className="kv-input-action-row">
                          <input
                            type="url"
                            placeholder="https://alt.example.com"
                            className="kv-input kv-input-mono kv-flex-1"
                            value={extra}
                            onChange={(e) => {
                              const val = e.target.value;
                              setEditAdditionalUrls((prev) =>
                                prev.map((u, i) => (i === idx ? val : u)),
                              );
                            }}
                          />
                          <button
                            type="button"
                            aria-label="Remove website"
                            className="kv-head-icon-btn"
                            onClick={() =>
                              setEditAdditionalUrls((prev) =>
                                prev.filter((_, i) => i !== idx),
                              )
                            }
                          >
                            <CloseIcon className="win-icon-sm" />
                          </button>
                        </div>
                      ))}
                      <button
                        type="button"
                        className="kv-inline-add-link"
                        onClick={() =>
                          setEditAdditionalUrls((prev) => [...prev, ""])
                        }
                      >
                        <PlusIcon /> <span>Add website</span>
                      </button>
                    </div>

                    <div className="kv-form-2col">
                      <div className="kv-input-group">
                        <span className="kv-field-label">
                          Autofill on page load?
                        </span>
                        <CustomSelect<"default" | "yes" | "no">
                          ariaLabel="Autofill on page load"
                          value={editAutofillOnLoad}
                          options={[
                            { value: "default", label: "Default (Yes)" },
                            { value: "yes", label: "Yes" },
                            { value: "no", label: "No" },
                          ]}
                          onChange={setEditAutofillOnLoad}
                        />
                      </div>
                      <div className="kv-input-group">
                        <span className="kv-field-label">
                          URI match detection
                        </span>
                        <CustomSelect<UriMatchMode>
                          ariaLabel="URI match detection"
                          value={editUriMatch}
                          options={[
                            { value: "default", label: "Default" },
                            { value: "base", label: "Base domain" },
                            { value: "host", label: "Host" },
                            { value: "startsWith", label: "Starts with" },
                            { value: "exact", label: "Exact" },
                            { value: "never", label: "Never" },
                          ]}
                          onChange={setEditUriMatch}
                        />
                      </div>
                    </div>
                  </>
                )}

                {selectedEntry.entryType === "card" && (
                  <>
                  <label className="kv-input-group">
                    <span className="kv-field-label">Cardholder name</span>
                    <input
                      type="text"
                      className="kv-input"
                      value={editCardHolder}
                      onChange={(e) => setEditCardHolder(e.target.value)}
                    />
                  </label>
                  <div className="kv-input-group">
                    <span className="kv-field-label">Number</span>
                    <div className="kv-input-wrap">
                      <input
                        type={editShowCardNumber ? "text" : "password"}
                        className="kv-input-bare kv-input-mono"
                        value={editCardNumber}
                        onChange={(e) => setEditCardNumber(e.target.value)}
                      />
                      <button
                        type="button"
                        aria-label="Toggle card number visibility"
                        className="kv-input-inside-btn"
                        onClick={() => setEditShowCardNumber((s) => !s)}
                      >
                        <EyeIcon off={editShowCardNumber} />
                      </button>
                    </div>
                  </div>
                  <div className="kv-input-group">
                    <span className="kv-field-label">Brand</span>
                    <CustomSelect<CardNetwork>
                      ariaLabel="Brand"
                      value={editCardNetwork}
                      options={CARD_NETWORKS.map((n) => ({
                        value: n,
                        label: n,
                      }))}
                      onChange={setEditCardNetwork}
                    />
                  </div>
                  <div className="kv-form-2col">
                    <div className="kv-input-group">
                      <span className="kv-field-label">
                        Expiration month
                      </span>
                      <CustomSelect<string>
                        ariaLabel="Expiration month"
                        value={editCardExpMonth}
                        options={CARD_EXP_MONTHS}
                        onChange={setEditCardExpMonth}
                      />
                    </div>
                    <label className="kv-input-group">
                      <span className="kv-field-label">
                        Expiration year
                      </span>
                      <input
                        type="text"
                        inputMode="numeric"
                        placeholder="2029"
                        className="kv-input kv-input-mono"
                        value={editCardExpYear}
                        onChange={(e) => setEditCardExpYear(e.target.value)}
                      />
                    </label>
                  </div>
                  <div className="kv-form-2col">
                    <div className="kv-input-group">
                      <span className="kv-field-label">Security code</span>
                      <div className="kv-input-wrap">
                        <input
                          type={editShowCardCvv ? "text" : "password"}
                          placeholder="•••"
                          className="kv-input-bare kv-input-mono"
                          value={editCardCvv}
                          onChange={(e) => setEditCardCvv(e.target.value)}
                        />
                        <button
                          type="button"
                          aria-label="Toggle security code visibility"
                          className="kv-input-inside-btn"
                          onClick={() => setEditShowCardCvv((s) => !s)}
                        >
                          <EyeIcon off={editShowCardCvv} />
                        </button>
                      </div>
                    </div>
                    <div className="kv-input-group">
                      <span className="kv-field-label">ATM PIN</span>
                      <div className="kv-input-wrap">
                        <input
                          type={editShowCardPin ? "text" : "password"}
                          placeholder="••••"
                          className="kv-input-bare kv-input-mono"
                          value={editCardPin}
                          onChange={(e) => setEditCardPin(e.target.value)}
                        />
                        <button
                          type="button"
                          aria-label="Toggle ATM PIN visibility"
                          className="kv-input-inside-btn"
                          onClick={() => setEditShowCardPin((s) => !s)}
                        >
                          <EyeIcon off={editShowCardPin} />
                        </button>
                      </div>
                    </div>
                  </div>
                  </>
                )}

                {selectedEntry.entryType === "note" && (
                  <label className="kv-input-group">
                    <span className="kv-field-label">Note content</span>
                    <textarea
                      rows={5}
                      className="kv-textarea"
                      value={editNoteContent}
                      onChange={(e) => setEditNoteContent(e.target.value)}
                    />
                  </label>
                )}

                {selectedEntry.entryType === "key" && (
                  <>
                  <label className="kv-input-group">
                    <span className="kv-field-label">
                      Public / Key Value
                    </span>
                    <textarea
                      rows={4}
                      className="kv-textarea kv-input-mono"
                      value={editKeyValue}
                      onChange={(e) => setEditKeyValue(e.target.value)}
                    />
                  </label>
                  <div className="kv-input-group">
                    <span className="kv-field-label">Passphrase</span>
                    <div className="kv-input-wrap">
                      <input
                        type={editShowPw ? "text" : "password"}
                        className="kv-input-bare kv-input-mono"
                        value={editPassword}
                        onChange={(e) => setEditPassword(e.target.value)}
                      />
                      <button
                        type="button"
                        aria-label="Toggle passphrase visibility"
                        className="kv-input-inside-btn"
                        onClick={() => setEditShowPw((s) => !s)}
                      >
                        <EyeIcon off={editShowPw} />
                      </button>
                    </div>
                  </div>
                  </>
                )}

                {selectedEntry.entryType === "about" && (
                  <>
                  <label className="kv-input-group">
                    <span className="kv-field-label">Phone Number</span>
                    <input
                      type="tel"
                      className="kv-input kv-input-mono"
                      value={editAboutPhone}
                      onChange={(e) => setEditAboutPhone(e.target.value)}
                    />
                  </label>
                  <label className="kv-input-group">
                    <span className="kv-field-label">Street Address</span>
                    <input
                      type="text"
                      className="kv-input"
                      value={editAboutStreet}
                      onChange={(e) => setEditAboutStreet(e.target.value)}
                    />
                  </label>
                  <div className="kv-form-3col">
                    <label className="kv-input-group">
                      <span className="kv-field-label">City</span>
                      <input
                        type="text"
                        className="kv-input"
                        value={editAboutCity}
                        onChange={(e) => setEditAboutCity(e.target.value)}
                      />
                    </label>
                    <label className="kv-input-group">
                      <span className="kv-field-label">PIN / ZIP</span>
                      <input
                        type="text"
                        className="kv-input kv-input-mono"
                        value={editAboutZip}
                        onChange={(e) => setEditAboutZip(e.target.value)}
                      />
                    </label>
                    <label className="kv-input-group">
                      <span className="kv-field-label">Country</span>
                      <input
                        type="text"
                        className="kv-input"
                        value={editAboutCountry}
                        onChange={(e) =>
                          setEditAboutCountry(e.target.value)
                        }
                      />
                    </label>
                  </div>
                  </>
                )}

                {selectedEntry.entryType !== "note" && (
                  <div className="kv-notes-section">
                    <div className="kv-notes-head">
                      <span className="kv-field-label">Notes</span>
                      <button
                        type="button"
                        className="kv-inline-add-link"
                        onClick={() => setEditNotes((n) => [...n, ""])}
                      >
                        <PlusIcon /> <span>Add note</span>
                      </button>
                    </div>

                    {editNotes.length > 0 && (
                      <div className="kv-notes-list">
                        {editNotes.map((note, idx) => (
                          <div key={idx} className="kv-note-card">
                            <input
                              type="text"
                              placeholder="Note line..."
                              className="kv-note-input"
                              value={note}
                              onChange={(e) => {
                                const val = e.target.value;
                                setEditNotes((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? val : item,
                                  ),
                                );
                              }}
                            />
                            <div className="kv-note-btns">
                              <button
                                type="button"
                                aria-label="Move note up"
                                disabled={idx === 0}
                                className="kv-note-icon-btn"
                                onClick={() => {
                                  if (idx === 0) return;
                                  setEditNotes((prev) => {
                                    const copy = [...prev];
                                    [copy[idx - 1], copy[idx]] = [
                                      copy[idx],
                                      copy[idx - 1],
                                    ];
                                    return copy;
                                  });
                                }}
                              >
                                <ArrowUpSmallIcon />
                              </button>
                              <button
                                type="button"
                                aria-label="Move note down"
                                disabled={idx === editNotes.length - 1}
                                className="kv-note-icon-btn"
                                onClick={() => {
                                  if (idx === editNotes.length - 1) return;
                                  setEditNotes((prev) => {
                                    const copy = [...prev];
                                    [copy[idx + 1], copy[idx]] = [
                                      copy[idx],
                                      copy[idx + 1],
                                    ];
                                    return copy;
                                  });
                                }}
                              >
                                <ArrowDownSmallIcon />
                              </button>
                              <button
                                type="button"
                                aria-label="Delete note"
                                className="kv-note-icon-btn is-danger"
                                onClick={() =>
                                  setEditNotes((prev) =>
                                    prev.filter((_, i) => i !== idx),
                                  )
                                }
                              >
                                <CloseIcon className="win-icon-sm" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {editCustomFields.length > 0 && (
                  <div className="kv-notes-list">
                    {editCustomFields.map((cf, idx) => (
                      <div key={cf.id} className="kv-note-card">
                        <span className="kv-pill-blue">{cf.type}</span>
                        {cf.type === "checkbox" ? (
                          <label className="kv-check-row kv-flex-1">
                            <input
                              type="checkbox"
                              className="kv-checkbox"
                              checked={Boolean(cf.checked)}
                              onChange={(e) => {
                                const chk = e.target.checked;
                                setEditCustomFields((prev) =>
                                  prev.map((item, i) =>
                                    i === idx
                                      ? { ...item, checked: chk }
                                      : item,
                                  ),
                                );
                              }}
                            />
                            <span>{cf.label}</span>
                          </label>
                        ) : (
                          <input
                            type={cf.type === "hidden" ? "password" : "text"}
                            placeholder={cf.label}
                            aria-label={cf.label}
                            className="kv-note-input"
                            value={cf.value}
                            onChange={(e) => {
                              const val = e.target.value;
                              setEditCustomFields((prev) =>
                                prev.map((item, i) =>
                                  i === idx
                                    ? { ...item, value: val }
                                    : item,
                                ),
                              );
                            }}
                          />
                        )}
                        <button
                          type="button"
                          aria-label="Remove custom field"
                          className="kv-note-icon-btn is-danger"
                          onClick={() =>
                            setEditCustomFields((prev) =>
                              prev.filter((_, i) => i !== idx),
                            )
                          }
                        >
                          <CloseIcon className="win-icon-sm" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="kv-additional-bar">
                  <label className="kv-check-row">
                    <input
                      type="checkbox"
                      className="kv-checkbox"
                      checked={editRepromptMaster}
                      onChange={(e) =>
                        setEditRepromptMaster(e.target.checked)
                      }
                    />
                    <span>Master password re-prompt</span>
                  </label>

                  <button
                    type="button"
                    className="kv-inline-add-link"
                    onClick={() => openAddFieldModal("edit")}
                  >
                    <PlusIcon /> <span>Add field</span>
                  </button>
                </div>
              </div>

              <div className="kv-detail-foot">
                <div className="kv-foot-actions">
                  <button
                    type="button"
                    className="kv-head-btn kv-head-btn-primary"
                    onClick={handleSaveEdit}
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    className="kv-head-btn kv-head-btn-secondary"
                    onClick={() => setMode("inspect")}
                  >
                    Cancel
                  </button>
                </div>
                <div className="kv-foot-right">
                  <button
                    type="button"
                    title="Delete entry"
                    aria-label="Delete entry"
                    className="kv-foot-danger-btn"
                    onClick={() => handleDeleteEntry(selectedEntry.id)}
                  >
                    <TrashIcon />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* MODE 3: ADD PASSWORD / NEW ENTRY (Scrollable Segmented Pill Bar + 7 Options) */}
          {effectiveMode === "new" && (
            <div className="kv-detail-inner">
              <div className="kv-detail-head">
                <div className="kv-detail-title-group">
                  {entries.length > 0 && (
                    <button
                      type="button"
                      title="Go back"
                      aria-label="Go back"
                      className="kv-back-icon-btn"
                      onClick={() => {
                        resetNewForm();
                        setMode("inspect");
                      }}
                    >
                      <BackIcon />
                    </button>
                  )}
                  <div className="kv-new-title-row">
                    <h3 className="card-title kv-truncate">
                      {activeNewTypeMeta.heading}
                    </h3>
                    <span className="kv-pill-blue">{newFormPill}</span>
                  </div>
                </div>
                <div className="kv-detail-head-actions">
                  <button
                    type="button"
                    aria-label={
                      newFavorite ? "Unfavorite item" : "Favorite item"
                    }
                    title="Favorite"
                    className={`kv-head-icon-btn ${
                      newFavorite ? "is-favorited" : ""
                    }`}
                    onClick={() => setNewFavorite((f) => !f)}
                  >
                    <StarIcon filled={newFavorite} />
                  </button>
                </div>
              </div>

              <div className="kv-detail-body">
                {/* Unified Section 1: Item details */}
                <div className="kv-form-2col">
                  <div className="kv-input-group">
                    <label htmlFor="new-item-name-input" className="kv-field-label">
                      Item name <span className="kv-required-star">*</span>
                    </label>
                    {newType === "password" ||
                    newType === "totp" ||
                    newType === "passkey" ? (
                      <div className="kv-ghost-box">
                        <div className="kv-ghost-input-wrap">
                          {newSiteMatch.inlineRemainder && (
                            <div className="kv-ghost-layer" aria-hidden="true">
                              <span className="kv-ghost-mirror">
                                {newSiteName}
                              </span>
                              <span className="kv-ghost-rest">
                                {newSiteMatch.inlineRemainder}
                              </span>
                            </div>
                          )}
                          <input
                            id="new-item-name-input"
                            ref={siteNameInputRef}
                            type="text"
                            placeholder="e.g. Google, GitHub"
                            className="kv-ghost-input"
                            value={newSiteName}
                            onChange={(e) => {
                              const val = e.target.value;
                              setNewSiteName(val);
                              if (!newUrlManuallyEdited) {
                                const nextM = getSiteSuggestions(
                                  val,
                                  vaultPrefs.learnedSites,
                                  entries,
                                );
                                setNewSiteUrl(
                                  val.trim() ? nextM.autoUrl ?? "" : "",
                                );
                              }
                            }}
                            onKeyDown={(e) => {
                              if (
                                e.key === "Tab" &&
                                !e.shiftKey &&
                                newSiteMatch.topPrefixMatch &&
                                newSiteMatch.inlineRemainder
                              ) {
                                e.preventDefault();
                                const picked = newSiteMatch.topPrefixMatch;
                                setNewSiteName(picked.name);
                                if (!newUrlManuallyEdited || !newSiteUrl.trim()) {
                                  setNewSiteUrl(picked.url);
                                }
                              }
                            }}
                          />
                        </div>
                        {newSiteMatch.topPrefixMatch &&
                          newSiteMatch.inlineRemainder && (
                            <button
                              type="button"
                              tabIndex={-1}
                              className="kv-tab-hint-btn"
                              title="Press Tab to complete site & URL"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                const picked = newSiteMatch.topPrefixMatch!;
                                setNewSiteName(picked.name);
                                if (!newUrlManuallyEdited || !newSiteUrl.trim()) {
                                  setNewSiteUrl(picked.url);
                                }
                              }}
                            >
                              Press Tab
                            </button>
                          )}
                      </div>
                    ) : (
                      <input
                        id="new-item-name-input"
                        ref={siteNameInputRef}
                        type="text"
                        placeholder={
                          newType === "card"
                            ? "e.g. SBI Debit RuPay"
                            : newType === "note"
                              ? "e.g. Wi-Fi & Router Admin"
                              : newType === "key"
                                ? "e.g. Production SSH Key"
                                : "e.g. Arjun Verma"
                        }
                        className="kv-input"
                        value={
                          newType === "card"
                            ? newCardBank
                            : newType === "note"
                              ? newNoteTitle
                              : newType === "key"
                                ? newKeyTitle
                                : newAboutName
                        }
                        onChange={(e) => {
                          const val = e.target.value;
                          if (newType === "card") setNewCardBank(val);
                          else if (newType === "note") setNewNoteTitle(val);
                          else if (newType === "key") setNewKeyTitle(val);
                          else setNewAboutName(val);
                        }}
                      />
                    )}
                  </div>

                  <div className="kv-input-group">
                    <span className="kv-field-label">My folders</span>
                    <div className="kv-folder-row">
                      <CustomSelect<string>
                        ariaLabel="My folders"
                        className="kv-flex-1"
                        value={newFolder}
                        options={availableFolders.map((f) => ({
                          value: f,
                          label: f,
                        }))}
                        onChange={setNewFolder}
                      />
                      <button
                        type="button"
                        className="kv-folder-add-btn"
                        title="Create new folder"
                        aria-label="Create new folder"
                        onClick={() => openCreateFolderModal("new")}
                      >
                        <PlusIcon />
                      </button>
                    </div>
                  </div>
                </div>


                {/* Section 2 & 3 for Auth Forms: Password / TOTP / Passkey */}
                {(newType === "password" ||
                  newType === "totp" ||
                  newType === "passkey") && (
                  <>
                    <div className="kv-input-group">
                      <label
                        htmlFor="new-email-input"
                        className="kv-field-label"
                      >
                        Username / Email
                      </label>
                      <div className="kv-input-wrap">
                        <div className="kv-ghost-input-wrap">
                          {newEmailMatch.inlineRemainder && (
                            <div className="kv-ghost-layer" aria-hidden="true">
                              <span className="kv-ghost-mirror">{newEmail}</span>
                              <span className="kv-ghost-rest">
                                {newEmailMatch.inlineRemainder}
                              </span>
                            </div>
                          )}
                          <input
                            id="new-email-input"
                            type="text"
                            placeholder="name@example.com"
                            className="kv-ghost-input"
                            value={newEmail}
                            onChange={(e) => setNewEmail(e.target.value)}
                            onKeyDown={(e) => {
                              if (
                                e.key === "Tab" &&
                                !e.shiftKey &&
                                newEmailMatch.primaryCompletion &&
                                newEmailMatch.primaryCompletion.toLowerCase() !==
                                  newEmail.trim().toLowerCase()
                              ) {
                                e.preventDefault();
                                setNewEmail(newEmailMatch.primaryCompletion);
                              }
                            }}
                          />
                        </div>
                        {newEmailMatch.primaryCompletion &&
                          newEmailMatch.primaryCompletion.toLowerCase() !==
                            newEmail.trim().toLowerCase() && (
                            <button
                              type="button"
                              tabIndex={-1}
                              className="kv-tab-hint-btn"
                              title="Press Tab to insert email"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                setNewEmail(newEmailMatch.primaryCompletion!);
                              }}
                            >
                              Press Tab
                            </button>
                          )}
                        <button
                          type="button"
                          title="Generate username"
                          aria-label="Generate username"
                          className="kv-input-inside-btn"
                          onClick={() => setNewEmail(randomQuickUsername())}
                        >
                          <RefreshIcon />
                        </button>
                      </div>
                    </div>

                    <div className="kv-input-group">
                      <label
                        htmlFor="new-pw-input"
                        className="kv-field-label"
                      >
                        Password
                      </label>
                      <div className="kv-input-action-row">
                        <div className="kv-input-wrap kv-flex-1">
                          <input
                            id="new-pw-input"
                            type={newShowPw ? "text" : "password"}
                            placeholder="Enter or generate password"
                            className="kv-input-bare kv-input-mono"
                            value={newPassword}
                            onChange={(e) => setNewPassword(e.target.value)}
                          />
                          <button
                            type="button"
                            aria-label={
                              newShowPw ? "Hide password" : "Show password"
                            }
                            title={newShowPw ? "Hide" : "Show"}
                            className="kv-input-inside-btn"
                            onClick={() => setNewShowPw((s) => !s)}
                          >
                            <EyeIcon off={newShowPw} />
                          </button>
                        </div>
                        <button
                          type="button"
                          className="kv-head-btn kv-head-btn-tint"
                          onClick={() => {
                            setNewPassword(onGeneratePassword());
                            setNewShowPw(true);
                          }}
                        >
                          Generate
                        </button>
                      </div>
                      {newPassword.length > 0 && (
                        <>
                          <div className="kv-strength-row">
                            <div className="kv-strength-track">
                              <div
                                className={`kv-strength-fill ${
                                  newStrengthAnalysis.strength === "Weak"
                                    ? "is-weak"
                                    : newStrengthAnalysis.strength === "Fair"
                                      ? "is-fair"
                                      : ""
                                }`}
                                style={{
                                  width: `${newStrengthAnalysis.strengthPct}%`,
                                }}
                              />
                            </div>
                            <span className="kv-label-muted kv-tabular">
                              {newStrengthAnalysis.strength} ·{" "}
                              {newStrengthAnalysis.crackTime}
                            </span>
                          </div>
                          {(newStrengthAnalysis.warning ||
                            newStrengthAnalysis.strength !== "Strong") && (
                            <span
                              className={`kv-strength-hint ${
                                newStrengthAnalysis.strength === "Weak"
                                  ? "is-weak"
                                  : ""
                              }`}
                            >
                              {newStrengthAnalysis.warning ||
                                newStrengthAnalysis.suggestion}
                            </span>
                          )}
                        </>
                      )}
                    </div>

                    <div className="kv-input-group">
                      <div className="kv-field-row-between">
                        <label
                          htmlFor="new-totp-input"
                          className="kv-field-label"
                        >
                          Authenticator key (TOTP / 2FA)
                        </label>
                        {newPreviewCodes.length > 0 && (
                          <span className="kv-totp-inline-preview">
                            {newPreviewCodes[0]} / {newPreviewCodes[1]} /{" "}
                            {newPreviewCodes[2]} · {totpSeconds}s
                          </span>
                        )}
                      </div>
                      <div className="kv-input-wrap">
                        <input
                          id="new-totp-input"
                          type={newShowTotpSecret ? "text" : "password"}
                          placeholder="Paste secret key or otpauth:// URI from site"
                          className="kv-input-bare kv-input-mono"
                          value={newTotpSecret}
                          onChange={(e) => setNewTotpSecret(e.target.value)}
                        />
                        <button
                          type="button"
                          aria-label="Toggle authenticator key visibility"
                          className="kv-input-inside-btn"
                          onClick={() => setNewShowTotpSecret((s) => !s)}
                        >
                          <EyeIcon off={newShowTotpSecret} />
                        </button>
                      </div>
                    </div>

                    <div className="kv-input-group">
                      <label
                        htmlFor="new-url-input"
                        className="kv-field-label"
                      >
                        Website (URI)
                      </label>
                      <input
                        id="new-url-input"
                        type="url"
                        placeholder="https://www.example.com"
                        className="kv-input kv-input-mono"
                        value={newSiteUrl}
                        onChange={(e) => {
                          setNewSiteUrl(e.target.value);
                          setNewUrlManuallyEdited(
                            e.target.value.trim().length > 0,
                          );
                        }}
                      />
                      {newAdditionalUrls.map((extra, idx) => (
                        <div key={idx} className="kv-input-action-row">
                          <input
                            type="url"
                            placeholder="https://alt.example.com"
                            className="kv-input kv-input-mono kv-flex-1"
                            value={extra}
                            onChange={(e) => {
                              const val = e.target.value;
                              setNewAdditionalUrls((prev) =>
                                prev.map((u, i) => (i === idx ? val : u)),
                              );
                            }}
                          />
                          <button
                            type="button"
                            aria-label="Remove website"
                            className="kv-head-icon-btn"
                            onClick={() =>
                              setNewAdditionalUrls((prev) =>
                                prev.filter((_, i) => i !== idx),
                              )
                            }
                          >
                            <CloseIcon className="win-icon-sm" />
                          </button>
                        </div>
                      ))}
                      <button
                        type="button"
                        className="kv-inline-add-link"
                        onClick={() =>
                          setNewAdditionalUrls((prev) => [...prev, ""])
                        }
                      >
                        <PlusIcon /> <span>Add website</span>
                      </button>
                    </div>

                    <div className="kv-form-2col">
                      <div className="kv-input-group">
                        <span className="kv-field-label">
                          Autofill on page load?
                        </span>
                        <CustomSelect<"default" | "yes" | "no">
                          ariaLabel="Autofill on page load"
                          value={newAutofillOnLoad}
                          options={[
                            { value: "default", label: "Default (Yes)" },
                            { value: "yes", label: "Yes" },
                            { value: "no", label: "No" },
                          ]}
                          onChange={setNewAutofillOnLoad}
                        />
                      </div>
                      <div className="kv-input-group">
                        <span className="kv-field-label">
                          URI match detection
                        </span>
                        <CustomSelect<UriMatchMode>
                          ariaLabel="URI match detection"
                          value={newUriMatch}
                          options={[
                            { value: "default", label: "Default" },
                            { value: "base", label: "Base domain" },
                            { value: "host", label: "Host" },
                            { value: "startsWith", label: "Starts with" },
                            { value: "exact", label: "Exact" },
                            { value: "never", label: "Never" },
                          ]}
                          onChange={setNewUriMatch}
                        />
                      </div>
                    </div>
                  </>
                )}

                {/* Form: ATM / Bank Card (Card Details Grouped Layout) */}
                {newType === "card" && (
                  <>
                  <label className="kv-input-group">
                    <span className="kv-field-label">Cardholder name</span>
                    <input
                      type="text"
                      placeholder="ARJUN VERMA"
                      className="kv-input"
                      value={newCardHolder}
                      onChange={(e) => setNewCardHolder(e.target.value)}
                    />
                  </label>

                  <div className="kv-input-group">
                    <span className="kv-field-label">Number</span>
                    <div className="kv-input-wrap">
                      <input
                        type={newCardShowNumber ? "text" : "password"}
                        placeholder="6070 •••• •••• 4821"
                        className="kv-input-bare kv-input-mono"
                        value={newCardNumber}
                        onChange={(e) => setNewCardNumber(e.target.value)}
                      />
                      <button
                        type="button"
                        aria-label={
                          newCardShowNumber
                            ? "Hide card number"
                            : "Show card number"
                        }
                        className="kv-input-inside-btn"
                        onClick={() => setNewCardShowNumber((s) => !s)}
                      >
                        <EyeIcon off={newCardShowNumber} />
                      </button>
                    </div>
                  </div>

                  <div className="kv-input-group">
                    <span className="kv-field-label">Brand</span>
                    <CustomSelect<CardNetwork>
                      ariaLabel="Brand"
                      value={newCardNetwork}
                      options={CARD_NETWORKS.map((net) => ({
                        value: net,
                        label: net,
                      }))}
                      onChange={setNewCardNetwork}
                    />
                  </div>

                  <div className="kv-form-2col">
                    <div className="kv-input-group">
                      <span className="kv-field-label">
                        Expiration month
                      </span>
                      <CustomSelect<string>
                        ariaLabel="Expiration month"
                        value={newCardExpMonth}
                        options={CARD_EXP_MONTHS}
                        onChange={setNewCardExpMonth}
                      />
                    </div>
                    <label className="kv-input-group">
                      <span className="kv-field-label">
                        Expiration year
                      </span>
                      <input
                        type="text"
                        inputMode="numeric"
                        placeholder="2029"
                        className="kv-input kv-input-mono"
                        value={newCardExpYear}
                        onChange={(e) => setNewCardExpYear(e.target.value)}
                      />
                    </label>
                  </div>

                  <div className="kv-form-2col">
                    <div className="kv-input-group">
                      <span className="kv-field-label">Security code</span>
                      <div className="kv-input-wrap">
                        <input
                          type={newCardShowCvv ? "text" : "password"}
                          placeholder="•••"
                          className="kv-input-bare kv-input-mono"
                          value={newCardCvv}
                          onChange={(e) => setNewCardCvv(e.target.value)}
                        />
                        <button
                          type="button"
                          aria-label={
                            newCardShowCvv
                              ? "Hide security code"
                              : "Show security code"
                          }
                          className="kv-input-inside-btn"
                          onClick={() => setNewCardShowCvv((s) => !s)}
                        >
                          <EyeIcon off={newCardShowCvv} />
                        </button>
                      </div>
                    </div>
                    <div className="kv-input-group">
                      <span className="kv-field-label">ATM PIN</span>
                      <div className="kv-input-wrap">
                        <input
                          type={newCardShowPin ? "text" : "password"}
                          placeholder="••••"
                          className="kv-input-bare kv-input-mono"
                          value={newCardPin}
                          onChange={(e) => setNewCardPin(e.target.value)}
                        />
                        <button
                          type="button"
                          aria-label={
                            newCardShowPin ? "Hide ATM PIN" : "Show ATM PIN"
                          }
                          className="kv-input-inside-btn"
                          onClick={() => setNewCardShowPin((s) => !s)}
                        >
                          <EyeIcon off={newCardShowPin} />
                        </button>
                      </div>
                    </div>
                  </div>
                  </>
                )}

                {/* Form: Secure Note */}
                {newType === "note" && (
                  <label className="kv-input-group">
                    <span className="kv-field-label">Note Content</span>
                    <textarea
                      rows={6}
                      placeholder="Write private text, recovery codes, or license keys..."
                      className="kv-textarea"
                      value={newNoteContent}
                      onChange={(e) => setNewNoteContent(e.target.value)}
                    />
                  </label>
                )}

                {/* Form: Secure Key */}
                {newType === "key" && (
                  <>
                  <label className="kv-input-group">
                    <span className="kv-field-label">
                      Public / Key Value
                    </span>
                    <textarea
                      rows={4}
                      placeholder="ssh-ed25519 AAAA... or API token"
                      className="kv-textarea kv-input-mono"
                      value={newKeyValue}
                      onChange={(e) => setNewKeyValue(e.target.value)}
                    />
                  </label>
                  <div className="kv-input-group">
                    <span className="kv-field-label">Passphrase</span>
                    <div className="kv-input-wrap">
                      <input
                        type={newKeyShowPassphrase ? "text" : "password"}
                        placeholder="Optional key passphrase"
                        className="kv-input-bare kv-input-mono"
                        value={newKeyPassphrase}
                        onChange={(e) =>
                          setNewKeyPassphrase(e.target.value)
                        }
                      />
                      <button
                        type="button"
                        aria-label="Toggle passphrase visibility"
                        className="kv-input-inside-btn"
                        onClick={() => setNewKeyShowPassphrase((s) => !s)}
                      >
                        <EyeIcon off={newKeyShowPassphrase} />
                      </button>
                    </div>
                  </div>
                  </>
                )}

                {/* Form: About Me / Address */}
                {newType === "about" && (
                  <>
                  <label className="kv-input-group">
                    <span className="kv-field-label">Phone Number</span>
                    <input
                      type="tel"
                      placeholder="+91 98765 43210"
                      className="kv-input kv-input-mono"
                      value={newAboutPhone}
                      onChange={(e) => setNewAboutPhone(e.target.value)}
                    />
                  </label>
                  <label className="kv-input-group">
                    <span className="kv-field-label">Street Address</span>
                    <input
                      type="text"
                      placeholder="42 Indiranagar 2nd Stage"
                      className="kv-input"
                      value={newAboutStreet}
                      onChange={(e) => setNewAboutStreet(e.target.value)}
                    />
                  </label>
                  <div className="kv-form-3col">
                    <label className="kv-input-group">
                      <span className="kv-field-label">City</span>
                      <input
                        type="text"
                        placeholder="Bengaluru"
                        className="kv-input"
                        value={newAboutCity}
                        onChange={(e) => setNewAboutCity(e.target.value)}
                      />
                    </label>
                    <label className="kv-input-group">
                      <span className="kv-field-label">PIN / ZIP</span>
                      <input
                        type="text"
                        placeholder="560038"
                        className="kv-input kv-input-mono"
                        value={newAboutZip}
                        onChange={(e) => setNewAboutZip(e.target.value)}
                      />
                    </label>
                    <label className="kv-input-group">
                      <span className="kv-field-label">Country</span>
                      <input
                        type="text"
                        placeholder="India"
                        className="kv-input"
                        value={newAboutCountry}
                        onChange={(e) => setNewAboutCountry(e.target.value)}
                      />
                    </label>
                  </div>
                  </>
                )}

                {/* Unified Section 4: Additional options */}
                {newType !== "note" && (
                  <label className="kv-input-group">
                    <span className="kv-field-label">Notes</span>
                    <textarea
                      rows={2}
                      placeholder="Optional recovery codes or notes..."
                      className="kv-textarea"
                      value={newAuthNotes}
                      onChange={(e) => setNewAuthNotes(e.target.value)}
                    />
                  </label>
                )}

                {newCustomFields.length > 0 && (
                  <div className="kv-notes-list">
                    {newCustomFields.map((cf, idx) => (
                      <div key={cf.id} className="kv-note-card">
                        <span className="kv-pill-blue">{cf.type}</span>
                        {cf.type === "checkbox" ? (
                          <label className="kv-check-row kv-flex-1">
                            <input
                              type="checkbox"
                              className="kv-checkbox"
                              checked={Boolean(cf.checked)}
                              onChange={(e) => {
                                const chk = e.target.checked;
                                setNewCustomFields((prev) =>
                                  prev.map((item, i) =>
                                    i === idx
                                      ? { ...item, checked: chk }
                                      : item,
                                  ),
                                );
                              }}
                            />
                            <span>{cf.label}</span>
                          </label>
                        ) : (
                          <input
                            type={cf.type === "hidden" ? "password" : "text"}
                            placeholder={cf.label}
                            aria-label={cf.label}
                            className="kv-note-input"
                            value={cf.value}
                            onChange={(e) => {
                              const val = e.target.value;
                              setNewCustomFields((prev) =>
                                prev.map((item, i) =>
                                  i === idx
                                    ? { ...item, value: val }
                                    : item,
                                ),
                              );
                            }}
                          />
                        )}
                        <button
                          type="button"
                          aria-label="Remove custom field"
                          className="kv-note-icon-btn is-danger"
                          onClick={() =>
                            setNewCustomFields((prev) =>
                              prev.filter((_, i) => i !== idx),
                            )
                          }
                        >
                          <CloseIcon className="win-icon-sm" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="kv-additional-bar">
                  <label className="kv-check-row">
                    <input
                      type="checkbox"
                      className="kv-checkbox"
                      checked={newRepromptMaster}
                      onChange={(e) => setNewRepromptMaster(e.target.checked)}
                    />
                    <span>Master password re-prompt</span>
                  </label>

                  <button
                    type="button"
                    className="kv-inline-add-link"
                    onClick={() => openAddFieldModal("new")}
                  >
                    <PlusIcon /> <span>Add field</span>
                  </button>
                </div>
              </div>

              {/* Sticky Add Footer: [Save] [Cancel] on left */}
              <div className="kv-detail-foot">
                <div className="kv-foot-actions">
                  <button
                    type="button"
                    className="kv-head-btn kv-head-btn-primary"
                    onClick={handleSaveNew}
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    className="kv-head-btn kv-head-btn-secondary"
                    onClick={() => {
                      resetNewForm();
                      if (entries.length > 0) {
                        setMode("inspect");
                      } else {
                        onShowToast("Form cleared");
                      }
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          )}
        </aside>
      </div>

      {/* Add Custom Field Modal */}
      {addFieldModalOpen && (
        <div
          className="kv-modal-backdrop"
          onClick={() => setAddFieldModalOpen(false)}
        >
          <div
            className="fluent-card kv-modal-card"
            role="dialog"
            aria-modal="true"
            aria-label="Add field"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="kv-modal-head">
              <h3 className="card-title">Add field</h3>
              <button
                type="button"
                aria-label="Close"
                className="kv-head-icon-btn"
                onClick={() => setAddFieldModalOpen(false)}
              >
                <CloseIcon className="win-icon-sm" />
              </button>
            </div>

            <div className="kv-input-group">
              <span className="kv-field-label">Field type</span>
              <CustomSelect<CustomFieldType>
                ariaLabel="Field type"
                value={modalFieldType}
                options={[
                  { value: "text", label: "Text" },
                  { value: "hidden", label: "Hidden" },
                  { value: "checkbox", label: "Checkbox" },
                  { value: "linked", label: "Linked" },
                ]}
                onChange={setModalFieldType}
              />
              <span className="kv-label-muted">
                {CUSTOM_FIELD_HINTS[modalFieldType]}
              </span>
            </div>

            <label className="kv-input-group">
              <span className="kv-field-label">
                Field label <span className="kv-required-star">*</span>
              </span>
              <input
                type="text"
                autoFocus
                placeholder="e.g. Security PIN"
                className={`kv-input ${
                  modalFieldTouched && !modalFieldLabel.trim()
                    ? "is-invalid"
                    : ""
                }`}
                value={modalFieldLabel}
                onChange={(e) => {
                  setModalFieldLabel(e.target.value);
                  setModalFieldTouched(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleConfirmAddField();
                  }
                }}
              />
              {modalFieldTouched && !modalFieldLabel.trim() && (
                <span className="kv-field-error">Input is required.</span>
              )}
            </label>

            <div className="kv-modal-actions">
              <button
                type="button"
                className="kv-head-btn kv-head-btn-primary"
                disabled={!modalFieldLabel.trim()}
                onClick={handleConfirmAddField}
              >
                Add
              </button>
              <button
                type="button"
                className="kv-head-btn kv-head-btn-secondary"
                onClick={() => setAddFieldModalOpen(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create / Manage Folder Modal */}
      {createFolderModalOpen && (
        <div
          className="kv-modal-backdrop"
          onClick={() => setCreateFolderModalOpen(false)}
        >
          <div
            className="fluent-card kv-modal-card"
            role="dialog"
            aria-modal="true"
            aria-label="Create folder"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="kv-modal-head">
              <h3 className="card-title">Create folder</h3>
              <button
                type="button"
                aria-label="Close"
                className="kv-head-icon-btn"
                onClick={() => setCreateFolderModalOpen(false)}
              >
                <CloseIcon className="win-icon-sm" />
              </button>
            </div>

            <label className="kv-input-group">
              <span className="kv-field-label">
                Folder name <span className="kv-required-star">*</span>
              </span>
              <input
                type="text"
                autoFocus
                placeholder="e.g. Banking, Social, Work"
                className={`kv-input ${
                  modalFolderTouched && !modalFolderName.trim()
                    ? "is-invalid"
                    : ""
                }`}
                value={modalFolderName}
                onChange={(e) => {
                  setModalFolderName(e.target.value);
                  setModalFolderTouched(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleConfirmCreateFolder();
                  }
                }}
              />
              {modalFolderTouched && !modalFolderName.trim() && (
                <span className="kv-field-error">Folder name is required.</span>
              )}
            </label>

            {(vaultPrefs.customFolders ?? []).length > 0 && (
              <div className="kv-suggest-row">
                <span className="kv-suggest-label">Your folders</span>
                <div className="kv-suggest-chips">
                  {(vaultPrefs.customFolders ?? []).map((f) => (
                    <span key={f} className="kv-suggest-chip">
                      <span>{f}</span>
                      <button
                        type="button"
                        className="kv-folder-chip-remove"
                        aria-label={`Remove folder ${f}`}
                        title={`Remove folder ${f}`}
                        onClick={() => handleRemoveCustomFolder(f)}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="kv-modal-actions">
              <button
                type="button"
                className="kv-head-btn kv-head-btn-primary"
                disabled={!modalFolderName.trim()}
                onClick={handleConfirmCreateFolder}
              >
                Create
              </button>
              <button
                type="button"
                className="kv-head-btn kv-head-btn-secondary"
                onClick={() => setCreateFolderModalOpen(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Password History Modal */}
      {pwHistoryOpen && selectedEntry && (
        <div
          className="kv-modal-backdrop"
          onClick={() => setPwHistoryOpen(false)}
        >
          <div
            className="fluent-card kv-modal-card"
            role="dialog"
            aria-modal="true"
            aria-label="Password history"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="kv-modal-head">
              <h3 className="card-title">
                Password history · {selectedEntry.name}
              </h3>
              <button
                type="button"
                aria-label="Close"
                className="kv-head-icon-btn"
                onClick={() => setPwHistoryOpen(false)}
              >
                <CloseIcon className="win-icon-sm" />
              </button>
            </div>

            <div className="kv-notes-list">
              {(selectedEntry.passwordHistory ?? []).map((item, idx) => {
                const shown = Boolean(pwHistoryRevealed[idx]);
                return (
                  <div key={idx} className="kv-field-box">
                    <div className="kv-field-copy">
                      <div className="kv-field-mono-val">
                        {shown ? item.password : "••••••••••••••••"}
                      </div>
                      <div className="kv-label-muted">{item.updatedAt}</div>
                    </div>
                    <div className="kv-inline-actions">
                      <button
                        type="button"
                        className="kv-field-icon-btn"
                        title={shown ? "Hide" : "Show"}
                        aria-label={shown ? "Hide password" : "Show password"}
                        onClick={() =>
                          setPwHistoryRevealed((p) => ({
                            ...p,
                            [idx]: !p[idx],
                          }))
                        }
                      >
                        <EyeIcon off={shown} />
                      </button>
                      <button
                        type="button"
                        className="kv-field-icon-btn"
                        title="Copy"
                        aria-label="Copy historical password"
                        onClick={() =>
                          copyText(item.password, "Historical password copied")
                        }
                      >
                        <CopyIcon />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Master Password Re-prompt Modal */}
      {repromptModal && (
        <div
          className="kv-modal-backdrop"
          onClick={() => setRepromptModal(null)}
        >
          <div
            className="fluent-card kv-modal-card"
            role="dialog"
            aria-modal="true"
            aria-label="Master password re-prompt"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="kv-modal-head">
              <h3 className="card-title">Master password re-prompt</h3>
              <button
                type="button"
                aria-label="Close"
                className="kv-head-icon-btn"
                onClick={() => setRepromptModal(null)}
              >
                <CloseIcon className="win-icon-sm" />
              </button>
            </div>
            <p className="card-desc">
              Confirm your master password to {repromptModal.actionLabel} for
              this protected entry.
            </p>
            <label className="kv-input-group">
              <span className="kv-field-label">Master password</span>
              <input
                type="password"
                autoFocus
                placeholder="Enter master password (any text in UI preview)"
                className="kv-input"
                value={repromptInput}
                onChange={(e) => setRepromptInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    const fn = repromptModal.onConfirm;
                    setRepromptModal(null);
                    fn();
                  }
                }}
              />
            </label>
            <div className="kv-modal-actions">
              <button
                type="button"
                className="kv-head-btn kv-head-btn-primary"
                onClick={() => {
                  const fn = repromptModal.onConfirm;
                  setRepromptModal(null);
                  fn();
                }}
              >
                Continue
              </button>
              <button
                type="button"
                className="kv-head-btn kv-head-btn-secondary"
                onClick={() => setRepromptModal(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Floating Context Menu (Three Dots & Right-Click) */}
      {ctxMenu && (
        <div
          ref={ctxMenuRef}
          className="kv-context-menu"
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          role="menu"
        >
          {(() => {
            const target = entries.find((e) => e.id === ctxMenu.entryId);
            if (!target) return null;
            return (
              <>
                <button
                  type="button"
                  role="menuitem"
                  className="kv-context-item"
                  onClick={() => {
                    copyText(target.email, "Email copied");
                    setCtxMenu(null);
                  }}
                >
                  Copy Username
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="kv-context-item"
                  onClick={() => {
                    setCtxMenu(null);
                    guardSensitive(target, "copy password", () =>
                      copyText(target.password, "Password copied"),
                    );
                  }}
                >
                  Copy Password
                </button>
                {target.totpSecret.trim() && (
                  <button
                    type="button"
                    role="menuitem"
                    className="kv-context-item"
                    onClick={() => {
                      void computeTotpCode(target.totpSecret).then((code) => {
                        copyText(code.replace(/\s+/g, ""), "TOTP code copied");
                      });
                      setCtxMenu(null);
                    }}
                  >
                    Copy TOTP Code
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  className="kv-context-item"
                  onClick={() => {
                    toggleFavoriteForEntry(target);
                    setCtxMenu(null);
                  }}
                >
                  {target.favorite ? "Unfavorite" : "Add to Favorites"}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="kv-context-item"
                  onClick={() => {
                    setCtxMenu(null);
                    guardSensitive(target, "edit entry", () =>
                      openEditForEntry(target),
                    );
                  }}
                >
                  Edit Entry
                </button>
                <div className="kv-context-divider" />
                <button
                  type="button"
                  role="menuitem"
                  className="kv-context-item is-danger"
                  onClick={() => handleDeleteEntry(target.id)}
                >
                  Delete Entry
                </button>
              </>
            );
          })()}
        </div>
      )}
    </section>
  );
}
