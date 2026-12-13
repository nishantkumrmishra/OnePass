import { useEffect, useMemo, useState } from "react";
import { generatePasswordFromConfig } from "../../shared/passwordGenerator";
import {
  deriveActiveTabSite,
  getEmailSuggestion,
  getSiteNameSuggestion,
  getUrlSuggestion,
} from "../../shared/suggestions";
import type {
  CardNetwork,
  EntryType,
  ExtensionEntry,
  GeneratorConfig,
  UriMatchMode,
} from "../../shared/types";
import { deriveSiteName, extractHostname, isHttpUrl } from "../../shared/uriMatch";
import { EyeIcon, ShieldIcon, TrashIcon } from "../icons";
import { ConfirmDeleteModal } from "./ConfirmDeleteModal";
import { CustomSelect } from "./CustomSelect";

interface AddEditViewProps {
  initialEntry: ExtensionEntry | null;
  initialType: EntryType;
  activeUrl: string;
  allEntries: ExtensionEntry[];
  folders: string[];
  genConfig: GeneratorConfig;
  defaultUriMatch: Exclude<UriMatchMode, "default">;
  onCancel: () => void;
  onSave: (
    entry: Omit<ExtensionEntry, "id" | "updatedAt" | "createdAt"> & {
      id?: string;
    },
  ) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
  onAddFolder: (folder: string) => Promise<void>;
}

function GhostInput({
  id,
  value,
  placeholder,
  remainder,
  mono = false,
  required = false,
  onChange,
  onAccept,
}: {
  id?: string;
  value: string;
  placeholder: string;
  remainder: string | null;
  mono?: boolean;
  required?: boolean;
  onChange: (value: string) => void;
  onAccept: () => void;
}) {
  return (
    <div className={`ghost-box ${mono ? "is-mono" : ""}`}>
      <div className="ghost-input-wrap">
        {remainder && (
          <div className="ghost-layer" aria-hidden="true">
            <span className="ghost-mirror">{value}</span>
            <span className="ghost-rest">{remainder}</span>
          </div>
        )}
        <input
          id={id}
          type="text"
          className="ghost-input"
          placeholder={placeholder}
          value={value}
          required={required}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (!remainder) return;
            if (e.key === "Tab" && !e.shiftKey) {
              e.preventDefault();
              onAccept();
            } else if (
              e.key === "ArrowRight" &&
              e.currentTarget.selectionStart === value.length &&
              e.currentTarget.selectionEnd === value.length
            ) {
              e.preventDefault();
              onAccept();
            }
          }}
        />
      </div>
      {remainder && (
        <button
          type="button"
          tabIndex={-1}
          className="ghost-tab-hint"
          title="Press Tab to complete"
          onClick={onAccept}
        >
          Tab
        </button>
      )}
    </div>
  );
}

const ENTRY_TABS: Array<{ id: EntryType; label: string; addTitle: string }> = [
  { id: "password", label: "Password", addTitle: "Password" },
  { id: "totp", label: "2FA / TOTP", addTitle: "2FA Login" },
  { id: "card", label: "Card", addTitle: "Card" },
  { id: "note", label: "Note", addTitle: "Note" },
  { id: "key", label: "SSH Key", addTitle: "SSH Key" },
  { id: "about", label: "Identity", addTitle: "Identity" },
  { id: "passkey", label: "Passkey", addTitle: "Passkey" },
];

export function AddEditView({
  initialEntry,
  initialType,
  activeUrl,
  allEntries,
  folders,
  genConfig,
  defaultUriMatch,
  onCancel,
  onSave,
  onDelete,
  onAddFolder,
}: AddEditViewProps) {
  const isEditing = Boolean(initialEntry?.id);
  const initialTabSite = !isEditing
    ? deriveActiveTabSite(activeUrl, allEntries)
    : null;

  const entryType: EntryType = initialEntry?.entryType ?? initialType;
  const [name, setName] = useState(
    initialEntry?.name ?? initialTabSite?.name ?? "",
  );
  const [folder, setFolder] = useState(initialEntry?.folder ?? "");
  const [email, setEmail] = useState(initialEntry?.email ?? "");
  const [password, setPassword] = useState(initialEntry?.password ?? "");
  const [totpSecret, setTotpSecret] = useState(initialEntry?.totpSecret ?? "");
  const [url, setUrl] = useState(
    initialEntry?.url ?? initialTabSite?.url ?? "https://",
  );
  const [nameManuallyEdited, setNameManuallyEdited] = useState(isEditing);
  const [urlManuallyEdited, setUrlManuallyEdited] = useState(isEditing);
  const [additionalUrls, setAdditionalUrls] = useState<string[]>(
    initialEntry?.additionalUrls ?? [],
  );
  const [uriMatch, setUriMatch] = useState<UriMatchMode>(
    initialEntry?.uriMatch ?? "default",
  );

  // Card
  const [cardNetwork, setCardNetwork] = useState<CardNetwork>(
    initialEntry?.cardNetwork ?? "Visa",
  );
  const [cardHolder, setCardHolder] = useState(initialEntry?.cardHolder ?? "");
  const [cardNumber, setCardNumber] = useState(initialEntry?.cardNumber ?? "");
  const [cardExpMonth, setCardExpMonth] = useState(
    initialEntry?.cardExpMonth ?? "",
  );
  const [cardExpYear, setCardExpYear] = useState(
    initialEntry?.cardExpYear ?? "",
  );
  const [cardCvv, setCardCvv] = useState(initialEntry?.cardCvv ?? "");
  const [cardPin, setCardPin] = useState(initialEntry?.cardPin ?? "");

  // Note & Key
  const [noteContent, setNoteContent] = useState(
    initialEntry?.noteContent ?? "",
  );
  const [keyValue, setKeyValue] = useState(initialEntry?.keyValue ?? "");

  // Identity
  const [phone, setPhone] = useState(initialEntry?.phone ?? "");
  const [address, setAddress] = useState(initialEntry?.address ?? "");
  const [city, setCity] = useState(initialEntry?.city ?? "");
  const [postalCode, setPostalCode] = useState(initialEntry?.postalCode ?? "");
  const [country, setCountry] = useState(initialEntry?.country ?? "");

  const [showPw, setShowPw] = useState(false);
  const [showTotp, setShowTotp] = useState(false);
  const [addingFolder, setAddingFolder] = useState(false);
  const [newFolder, setNewFolder] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    if (isEditing) return;
    const site = deriveActiveTabSite(activeUrl, allEntries);
    if (!site) return;
    if (!nameManuallyEdited && !name.trim()) {
      setName(site.name);
    }
    if (!urlManuallyEdited && (!url.trim() || url.trim() === "https://")) {
      setUrl(site.url);
    }
  }, [
    activeUrl,
    allEntries,
    isEditing,
    nameManuallyEdited,
    urlManuallyEdited,
    name,
    url,
  ]);

  const siteSuggestion = useMemo(
    () => getSiteNameSuggestion(name, allEntries),
    [name, allEntries],
  );
  const emailSuggestion = useMemo(
    () => getEmailSuggestion(email, allEntries),
    [email, allEntries],
  );
  const urlSuggestion = useMemo(
    () => getUrlSuggestion(url, allEntries),
    [url, allEntries],
  );

  const tabMeta = ENTRY_TABS.find((t) => t.id === entryType) ?? ENTRY_TABS[0];
  const heading = `${isEditing ? "Edit" : "Add"} ${tabMeta.addTitle}`;
  const activeHost =
    (isHttpUrl(url) ? extractHostname(url) : "") ||
    (isHttpUrl(activeUrl) ? extractHostname(activeUrl) : "") ||
    "Vault";

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setErrorMsg("");

    const resolvedName = name.trim() || deriveSiteName(url);
    if (!resolvedName || (resolvedName === "Website" && !name.trim() && !extractHostname(url))) {
      setErrorMsg("Please enter an Item name or a valid Website URL.");
      return;
    }

    setSaving(true);
    try {
      await onSave({
        id: initialEntry?.id,
        entryType,
        name: resolvedName,
        folder: folder || undefined,
        favorite: initialEntry?.favorite ?? false,
        email: email.trim(),
        password,
        totpSecret: totpSecret.trim() || undefined,
        has2fa: Boolean(totpSecret.trim()),
        url: url.trim(),
        additionalUrls: additionalUrls.filter((u) => u.trim().length > 0),
        uriMatch,
        cardNetwork,
        cardHolder,
        cardNumber,
        cardExpMonth,
        cardExpYear,
        cardCvv,
        cardPin,
        noteContent,
        keyValue,
        passkey: initialEntry?.passkey,
        phone,
        address,
        city,
        postalCode,
        country,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save item.");
    } finally {
      setSaving(false);
    }
  };

  const handleCreateFolder = async () => {
    const clean = newFolder.trim();
    if (!clean) return;
    await onAddFolder(clean);
    setFolder(clean);
    setNewFolder("");
    setAddingFolder(false);
  };

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand-row" style={{ minWidth: 0 }}>
          <span className="brand-badge sm">
            <ShieldIcon size={12} />
          </span>
          <h1 className="subview-title">{heading}</h1>
        </div>

        <span className="pill-badge" title={activeHost}>
          <span className="pill-dot" />
          <span>{activeHost}</span>
        </span>
      </header>

      <main className="main-scroll with-nav" style={{ padding: "14px 16px 76px", gap: 12 }}>
        {errorMsg && (
          <div
            style={{
              padding: "9px 12px",
              borderRadius: 8,
              background: "var(--error-container)",
              color: "var(--on-error-container)",
              fontSize: 12.5,
            }}
          >
            {errorMsg}
          </div>
        )}

        {/* Form Card */}
        <form
          id="add-edit-form"
          className="fluent-card"
          style={{ display: "flex", flexDirection: "column", gap: 13, padding: "15px 16px" }}
          onSubmit={handleSave}
          noValidate
        >
          {/* Item Name + Folder */}
          <div className="grid-2">
            <label className="field">
              <span className="field-label">Item name *</span>
              <GhostInput
                placeholder="e.g. Google"
                value={name}
                remainder={siteSuggestion.inlineRemainder}
                required
                onChange={(val) => {
                  setNameManuallyEdited(true);
                  setName(val);
                  if (!urlManuallyEdited) {
                    const nextMatch = getSiteNameSuggestion(val, allEntries);
                    setUrl(
                      val.trim() ? nextMatch.autoUrl ?? "https://" : "https://",
                    );
                  }
                }}
                onAccept={() => {
                  if (!siteSuggestion.topMatch) return;
                  setNameManuallyEdited(true);
                  setName(siteSuggestion.topMatch.name);
                  if (!urlManuallyEdited || !url.trim() || url === "https://") {
                    setUrl(siteSuggestion.topMatch.url);
                  }
                }}
              />
            </label>

            <div className="field">
              <span className="field-label">My folders</span>
              {addingFolder ? (
                <div style={{ display: "flex", gap: 4 }}>
                  <input
                    type="text"
                    className="input"
                    placeholder="Folder..."
                    value={newFolder}
                    onChange={(e) => setNewFolder(e.target.value)}
                    autoFocus
                  />
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => void handleCreateFolder()}
                  >
                    Add
                  </button>
                </div>
              ) : (
                <div style={{ display: "flex", gap: 4, minWidth: 0 }}>
                  <CustomSelect
                    ariaLabel="Select folder"
                    className="is-full"
                    value={folder}
                    options={[
                      { value: "", label: "No folder" },
                      ...folders.map((f) => ({ value: f, label: f })),
                    ]}
                    onChange={setFolder}
                  />
                  <button
                    type="button"
                    className="icon-square-btn"
                    style={{ height: 35, width: 35 }}
                    aria-label="Add folder"
                    onClick={() => setAddingFolder(true)}
                  >
                    +
                  </button>
                </div>
              )}
            </div>
          </div>

          {(entryType === "password" || entryType === "totp") && (
            <>
              <label className="field">
                <span className="field-label">Username / Email</span>
                <GhostInput
                  placeholder="name@example.com"
                  value={email}
                  remainder={emailSuggestion?.inlineRemainder ?? null}
                  onChange={setEmail}
                  onAccept={() => {
                    if (emailSuggestion) {
                      setEmail(emailSuggestion.completedEmail);
                    }
                  }}
                />
              </label>

              <div className="field">
                <label htmlFor="add-pw-input" className="field-label">
                  Password
                </label>
                <div style={{ display: "flex", gap: 6 }}>
                  <div className="input-eye-wrap" style={{ flex: 1 }}>
                    <input
                      id="add-pw-input"
                      type={showPw ? "text" : "password"}
                      className="input mono-input"
                      placeholder="Enter or generate password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                    <button
                      type="button"
                      className="input-eye-btn"
                      aria-label="Show or hide password"
                      onClick={() => setShowPw((v) => !v)}
                    >
                      <EyeIcon size={15} off={showPw} />
                    </button>
                  </div>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setPassword(generatePasswordFromConfig(genConfig));
                      setShowPw(true);
                    }}
                  >
                    Generate
                  </button>
                </div>
              </div>

              <div className="field">
                <label htmlFor="add-totp-input" className="field-label">
                  Authenticator key (TOTP / 2FA)
                </label>
                <div className="input-eye-wrap">
                  <input
                    id="add-totp-input"
                    type={showTotp ? "text" : "password"}
                    className="input mono-input"
                    placeholder="JBSW Y3DP EHPK 3PXP"
                    value={totpSecret}
                    onChange={(e) => setTotpSecret(e.target.value)}
                  />
                  <button
                    type="button"
                    className="input-eye-btn"
                    aria-label="Show or hide key"
                    onClick={() => setShowTotp((v) => !v)}
                  >
                    <EyeIcon size={15} off={showTotp} />
                  </button>
                </div>
              </div>

              <div className="field">
                <label htmlFor="add-url-input" className="field-label">
                  Website (URI)
                </label>
                <GhostInput
                  id="add-url-input"
                  mono
                  placeholder="https://example.com"
                  value={url}
                  remainder={urlSuggestion?.inlineRemainder ?? null}
                  onChange={(val) => {
                    setUrlManuallyEdited(true);
                    setUrl(val);
                  }}
                  onAccept={() => {
                    if (!urlSuggestion) return;
                    setUrlManuallyEdited(true);
                    setUrl(urlSuggestion.completedUrl);
                    if (!nameManuallyEdited && !name.trim() && urlSuggestion.siteName) {
                      setName(urlSuggestion.siteName);
                    }
                  }}
                />
                {additionalUrls.map((extra, idx) => (
                  <div key={idx} style={{ display: "flex", gap: 6, marginTop: 4 }}>
                    <input
                      type="text"
                      className="input mono-input"
                      placeholder="https://accounts.example.com"
                      value={extra}
                      onChange={(e) => {
                        const next = [...additionalUrls];
                        next[idx] = e.target.value;
                        setAdditionalUrls(next);
                      }}
                    />
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        setAdditionalUrls(
                          additionalUrls.filter((_, i) => i !== idx),
                        )
                      }
                    >
                      ×
                    </button>
                  </div>
                ))}
                <div className="row-between" style={{ paddingTop: 2 }}>
                  <button
                    type="button"
                    onClick={() => setAdditionalUrls([...additionalUrls, ""])}
                    style={{
                      border: "none",
                      background: "transparent",
                      color: "var(--primary)",
                      fontFamily: "inherit",
                      fontSize: 12,
                      cursor: "pointer",
                    }}
                  >
                    + Add website
                  </button>
                  <CustomSelect
                    ariaLabel="URI match mode"
                    menuAlign="right"
                    menuPlacement="up"
                    value={uriMatch}
                    options={[
                      { value: "default", label: `Default (${defaultUriMatch})` },
                      { value: "base", label: "Base Domain" },
                      { value: "host", label: "Host + Port" },
                      { value: "startsWith", label: "Starts With" },
                      { value: "exact", label: "Exact URL" },
                      { value: "never", label: "Never Autofill" },
                    ]}
                    onChange={setUriMatch}
                  />
                </div>
              </div>
            </>
          )}

          {entryType === "card" && (
            <>
              <div className="grid-2">
                <label className="field">
                  <span className="field-label">Network</span>
                  <CustomSelect
                    ariaLabel="Card network"
                    className="is-full"
                    value={cardNetwork}
                    options={[
                      { value: "Visa", label: "Visa" },
                      { value: "Mastercard", label: "Mastercard" },
                      { value: "RuPay", label: "RuPay" },
                      { value: "Amex", label: "Amex" },
                    ]}
                    onChange={setCardNetwork}
                  />
                </label>
                <label className="field">
                  <span className="field-label">Cardholder</span>
                  <input
                    type="text"
                    className="input"
                    placeholder="Full name"
                    value={cardHolder}
                    onChange={(e) => setCardHolder(e.target.value)}
                  />
                </label>
              </div>
              <label className="field">
                <span className="field-label">Card Number</span>
                <input
                  type="text"
                  className="input mono-input"
                  placeholder="4532 •••• •••• 8810"
                  value={cardNumber}
                  onChange={(e) => setCardNumber(e.target.value)}
                />
              </label>
              <div className="grid-2">
                <div style={{ display: "flex", gap: 6 }}>
                  <label className="field" style={{ flex: 1 }}>
                    <span className="field-label">MM</span>
                    <input
                      type="text"
                      className="input mono-input"
                      maxLength={2}
                      placeholder="08"
                      value={cardExpMonth}
                      onChange={(e) => setCardExpMonth(e.target.value)}
                    />
                  </label>
                  <label className="field" style={{ flex: 1 }}>
                    <span className="field-label">YYYY</span>
                    <input
                      type="text"
                      className="input mono-input"
                      maxLength={4}
                      placeholder="2029"
                      value={cardExpYear}
                      onChange={(e) => setCardExpYear(e.target.value)}
                    />
                  </label>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <label className="field" style={{ flex: 1 }}>
                    <span className="field-label">CVV</span>
                    <input
                      type="password"
                      className="input mono-input"
                      maxLength={4}
                      value={cardCvv}
                      onChange={(e) => setCardCvv(e.target.value)}
                    />
                  </label>
                  <label className="field" style={{ flex: 1 }}>
                    <span className="field-label">PIN</span>
                    <input
                      type="password"
                      className="input mono-input"
                      maxLength={6}
                      value={cardPin}
                      onChange={(e) => setCardPin(e.target.value)}
                    />
                  </label>
                </div>
              </div>
            </>
          )}

          {entryType === "note" && (
            <label className="field">
              <span className="field-label">Note Content</span>
              <textarea
                rows={5}
                className="textarea"
                placeholder="Write private text or recovery codes..."
                value={noteContent}
                onChange={(e) => setNoteContent(e.target.value)}
              />
            </label>
          )}

          {entryType === "key" && (
            <label className="field">
              <span className="field-label">Public / Private SSH Key</span>
              <textarea
                rows={5}
                className="textarea mono"
                style={{ fontSize: 11.5 }}
                placeholder="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5..."
                value={keyValue}
                onChange={(e) => setKeyValue(e.target.value)}
              />
            </label>
          )}

          {entryType === "about" && (
            <>
              <div className="grid-2">
                <label className="field">
                  <span className="field-label">Email</span>
                  <input
                    type="email"
                    className="input"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </label>
                <label className="field">
                  <span className="field-label">Phone</span>
                  <input
                    type="tel"
                    className="input"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                  />
                </label>
              </div>
              <label className="field">
                <span className="field-label">Address</span>
                <input
                  type="text"
                  className="input"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                />
              </label>
              <div className="grid-2">
                <label className="field">
                  <span className="field-label">City</span>
                  <input
                    type="text"
                    className="input"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                  />
                </label>
                <label className="field">
                  <span className="field-label">Postal Code</span>
                  <input
                    type="text"
                    className="input"
                    value={postalCode}
                    onChange={(e) => setPostalCode(e.target.value)}
                  />
                </label>
              </div>
              <label className="field">
                <span className="field-label">Country</span>
                <input
                  type="text"
                  className="input"
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                />
              </label>
            </>
          )}

          {entryType === "passkey" && (
            <div className="muted" style={{ fontSize: 12.5 }}>
              Passkey cryptographic keys are managed automatically by WebAuthn.
              You can update its display name or folder here.
            </div>
          )}
        </form>
      </main>

      <footer className="subview-footer">
        <div className="subview-footer-left">
          <button
            type="submit"
            form="add-edit-form"
            className="btn btn-primary"
            style={{ padding: "8px 18px" }}
            disabled={saving}
          >
            {saving ? "Saving..." : "Save"}
          </button>
          <button
            type="button"
            className="btn"
            style={{ padding: "8px 14px" }}
            onClick={onCancel}
          >
            Cancel
          </button>
        </div>

        {isEditing && initialEntry?.id && onDelete && (
          <button
            type="button"
            className="btn-trash"
            aria-label="Delete item"
            title="Delete item"
            onClick={() => setConfirmDeleteOpen(true)}
          >
            <TrashIcon size={16} />
          </button>
        )}
      </footer>

      {initialEntry?.id && onDelete && (
        <ConfirmDeleteModal
          open={confirmDeleteOpen}
          itemName={initialEntry.name || "Untitled"}
          busy={deleting}
          onCancel={() => setConfirmDeleteOpen(false)}
          onConfirm={async () => {
            setDeleting(true);
            try {
              await onDelete(initialEntry.id);
              setConfirmDeleteOpen(false);
            } finally {
              setDeleting(false);
            }
          }}
        />
      )}
    </div>
  );
}
