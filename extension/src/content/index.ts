import { getApi, sendRuntimeMessage } from "../shared/browserApi";
import { generatePasswordFromConfig } from "../shared/passwordGenerator";
import type { TabCommand } from "../shared/protocol";
import { computeTotpCode } from "../shared/totp";
import type { ExtensionEntry, PendingSave } from "../shared/types";

interface QueryLoginsResponse {
  unlocked: boolean;
  inlineFieldMenu: boolean;
  autofillOnPageLoad: boolean;
  matches: ExtensionEntry[];
}

const DECORATED_ATTR = "data-onepass-bound";
const OVERLAY_HOST_ID = "onepass-extension-overlay-host";
const BANNER_HOST_ID = "onepass-extension-banner-host";
const LAST_USER_STORAGE_KEY = "__onepass_last_user";

let activeField: HTMLInputElement | null = null;
let cachedMatches: ExtensionEntry[] = [];
let cachedUnlocked = true;
let inlineEnabled = true;
let autoFilledOnce = false;

const fieldBadges = new Map<HTMLInputElement, HTMLElement>();

function isElementVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  const style = window.getComputedStyle(el);
  if (
    style.display === "none" ||
    style.visibility === "hidden" ||
    Number(style.opacity) === 0
  ) {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 24 && rect.height > 14;
}

function setNativeInputValue(
  el: HTMLInputElement | HTMLSelectElement,
  value: string,
): void {
  const proto =
    el instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
  if (descriptor?.set) {
    descriptor.set.call(el, value);
  } else {
    el.value = value;
  }
  el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  el.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
}

function getFieldHint(el: HTMLElement): string {
  const id = el.getAttribute("id") || "";
  const labelText = id
    ? document.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent ?? ""
    : "";
  return [
    el.getAttribute("autocomplete") ?? "",
    el.getAttribute("name") ?? "",
    id,
    el.getAttribute("placeholder") ?? "",
    el.getAttribute("aria-label") ?? "",
    labelText,
  ]
    .join(" ")
    .toLowerCase();
}

function isPasswordField(input: HTMLInputElement): boolean {
  const type = (input.type || "").toLowerCase();
  const ac = (input.autocomplete || "").toLowerCase();
  return (
    type === "password" ||
    ac === "current-password" ||
    ac === "new-password"
  );
}

function isNewPasswordField(input: HTMLInputElement): boolean {
  const ac = (input.autocomplete || "").toLowerCase();
  const hint = getFieldHint(input);
  return (
    ac === "new-password" ||
    /new.?pass|confirm|repeat|signup|register|create/i.test(hint)
  );
}

function isUsernameField(input: HTMLInputElement): boolean {
  if (input.disabled || input.readOnly) return false;
  const type = (input.type || "text").toLowerCase();
  if (!["text", "email", "tel"].includes(type)) return false;
  const ac = (input.autocomplete || "").toLowerCase();
  if (ac === "username" || ac === "email") return true;
  if (isTotpField(input)) return false;
  return /(user|email|e-mail|login|account|identifier|phone|mobile)/i.test(
    getFieldHint(input),
  );
}

function isTotpField(input: HTMLInputElement): boolean {
  const ac = (input.autocomplete || "").toLowerCase();
  if (ac === "one-time-code") return true;
  return /(otp|totp|2fa|mfa|verification.?code|auth.?code|passcode|token)/i.test(
    getFieldHint(input),
  );
}

function findVisibleInputs(): HTMLInputElement[] {
  return Array.from(document.querySelectorAll("input")).filter((el) =>
    isElementVisible(el),
  );
}

function findUsernameForPassword(
  pwInput: HTMLInputElement,
  allInputs: HTMLInputElement[],
): HTMLInputElement | null {
  const form = pwInput.form;
  const scoped = form
    ? allInputs.filter((i) => i.form === form)
    : allInputs;
  const idx = scoped.indexOf(pwInput);
  const candidates = idx > 0 ? scoped.slice(0, idx).reverse() : scoped;

  const exact = candidates.find((i) => !isPasswordField(i) && isUsernameField(i));
  if (exact) return exact;

  return (
    candidates.find((i) => {
      const t = (i.type || "text").toLowerCase();
      return !isPasswordField(i) && !isTotpField(i) && (t === "text" || t === "email");
    }) ?? null
  );
}

function fillTotpInputs(allInputs: HTMLInputElement[], rawCode: string): boolean {
  const code = rawCode.replace(/\s+/g, "");
  const otpInputs = allInputs.filter(isTotpField);
  if (otpInputs.length === 0) return false;

  // Handle multi-box 6-digit OTP inputs (maxLength === 1)
  const singleBoxGroup = otpInputs.filter((el) => el.maxLength === 1);
  if (singleBoxGroup.length >= 6) {
    for (let i = 0; i < Math.min(code.length, singleBoxGroup.length); i++) {
      setNativeInputValue(singleBoxGroup[i], code[i]);
    }
    return true;
  }

  setNativeInputValue(otpInputs[0], code);
  return true;
}

function autofillCard(entry: ExtensionEntry): void {
  const inputs = findVisibleInputs();
  const selects = Array.from(document.querySelectorAll("select")).filter((s) =>
    isElementVisible(s),
  );

  for (const input of inputs) {
    const hint = getFieldHint(input);
    if (entry.cardNumber && /(cc-number|card.?num|cardnumber|pan)/i.test(hint)) {
      setNativeInputValue(input, entry.cardNumber);
    } else if (
      entry.cardHolder &&
      /(cc-name|card.?holder|name.?on.?card)/i.test(hint)
    ) {
      setNativeInputValue(input, entry.cardHolder);
    } else if (
      entry.cardCvv &&
      /(cc-csc|cvv|cvc|security.?code|csc)/i.test(hint)
    ) {
      setNativeInputValue(input, entry.cardCvv);
    } else if (
      entry.cardExpMonth &&
      entry.cardExpYear &&
      /(cc-exp|expir|mm\s*\/\s*yy)/i.test(hint) &&
      !/(month|year)/i.test(hint)
    ) {
      const yy = entry.cardExpYear.slice(-2);
      setNativeInputValue(input, `${entry.cardExpMonth.padStart(2, "0")}/${yy}`);
    } else if (entry.cardExpMonth && /(cc-exp-month|exp.?month)/i.test(hint)) {
      setNativeInputValue(input, entry.cardExpMonth);
    } else if (entry.cardExpYear && /(cc-exp-year|exp.?year)/i.test(hint)) {
      setNativeInputValue(input, entry.cardExpYear);
    }
  }

  for (const sel of selects) {
    const hint = getFieldHint(sel);
    if (entry.cardExpMonth && /(cc-exp-month|month)/i.test(hint)) {
      const m = entry.cardExpMonth.replace(/^0+/, "");
      const match = Array.from(sel.options).find(
        (o) =>
          o.value.replace(/^0+/, "") === m ||
          o.textContent?.trim().replace(/^0+/, "") === m,
      );
      if (match) setNativeInputValue(sel, match.value);
    } else if (entry.cardExpYear && /(cc-exp-year|year)/i.test(hint)) {
      const y4 = entry.cardExpYear;
      const y2 = y4.slice(-2);
      const match = Array.from(sel.options).find(
        (o) => o.value === y4 || o.value === y2 || o.textContent?.includes(y4),
      );
      if (match) setNativeInputValue(sel, match.value);
    }
  }
}

function autofillIdentity(entry: ExtensionEntry): void {
  const inputs = findVisibleInputs();
  for (const input of inputs) {
    const hint = getFieldHint(input);
    if (entry.name && /(full.?name|^name$|your.?name)/i.test(hint)) {
      setNativeInputValue(input, entry.name);
    } else if (entry.email && /(email|e-mail)/i.test(hint)) {
      setNativeInputValue(input, entry.email);
    } else if (entry.phone && /(phone|tel|mobile)/i.test(hint)) {
      setNativeInputValue(input, entry.phone);
    } else if (entry.address && /(address|street|line1)/i.test(hint)) {
      setNativeInputValue(input, entry.address);
    } else if (entry.city && /(city|locality|town)/i.test(hint)) {
      setNativeInputValue(input, entry.city);
    } else if (entry.postalCode && /(postal|zip|pin.?code)/i.test(hint)) {
      setNativeInputValue(input, entry.postalCode);
    } else if (entry.country && /(country)/i.test(hint)) {
      setNativeInputValue(input, entry.country);
    }
  }
}

async function autofillEntry(entry: ExtensionEntry): Promise<void> {
  if (entry.entryType === "card") {
    autofillCard(entry);
    return;
  }
  if (entry.entryType === "about") {
    autofillIdentity(entry);
    return;
  }

  const allInputs = findVisibleInputs();
  const pwInputs = allInputs.filter(isPasswordField);

  if (pwInputs.length > 0) {
    const primaryPw = pwInputs[0];
    const userField = findUsernameForPassword(primaryPw, allInputs);
    if (userField && entry.email) {
      setNativeInputValue(userField, entry.email);
    }
    if (entry.password) {
      setNativeInputValue(primaryPw, entry.password);
    }
  } else {
    const userField =
      (activeField && !isPasswordField(activeField) && !isTotpField(activeField)
        ? activeField
        : null) ??
      allInputs.find(isUsernameField) ??
      null;
    if (userField && entry.email) {
      setNativeInputValue(userField, entry.email);
    }
  }

  if (entry.totpSecret) {
    const code = await computeTotpCode(entry.totpSecret);
    fillTotpInputs(allInputs, code);
  }
}

function fillPasswordValue(password: string): void {
  const allInputs = findVisibleInputs();
  const pwInputs = allInputs.filter(isPasswordField);
  if (activeField && isPasswordField(activeField)) {
    setNativeInputValue(activeField, password);
    const nextIdx = pwInputs.indexOf(activeField) + 1;
    if (pwInputs[nextIdx] && isNewPasswordField(pwInputs[nextIdx])) {
      setNativeInputValue(pwInputs[nextIdx], password);
    }
    return;
  }
  if (pwInputs[0]) {
    setNativeInputValue(pwInputs[0], password);
    if (pwInputs[1] && isNewPasswordField(pwInputs[1])) {
      setNativeInputValue(pwInputs[1], password);
    }
  } else if (activeField) {
    setNativeInputValue(activeField, password);
  }
}

function removeOverlay(): void {
  document.getElementById(OVERLAY_HOST_ID)?.remove();
}

function showInlineMenu(target: HTMLInputElement): void {
  if (!inlineEnabled) return;
  removeOverlay();

  const rect = target.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return;

  const host = document.createElement("div");
  host.id = OVERLAY_HOST_ID;
  host.style.position = "fixed";
  host.style.zIndex = "2147483647";
  host.style.top = `${Math.min(window.innerHeight - 240, rect.bottom + 6)}px`;
  host.style.left = `${Math.max(8, Math.min(window.innerWidth - 292, rect.left))}px`;

  const shadow = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = `
    :host { all: initial; }
    .card {
      width: 280px;
      background: #ffffff;
      color: #18181b;
      border: 1px solid #e4e4e7;
      border-radius: 10px;
      box-shadow: 0 12px 28px rgba(15, 23, 42, 0.16);
      font-family: "Manrope", "Segoe UI Variable", "Segoe UI", system-ui, sans-serif;
      overflow: hidden;
    }
    @media (prefers-color-scheme: dark) {
      .card {
        background: #202024;
        color: #f4f4f5;
        border-color: #323238;
      }
      .item:hover { background: #2c2c32 !important; }
      .sub { color: #a1a1aa !important; }
      .hdr { border-bottom-color: #323238 !important; }
      .btn-gen { border-top-color: #323238 !important; color: #60a5fa !important; }
    }
    .hdr {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 8px 12px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.03em;
      color: #175ddc;
      border-bottom: 1px solid #e4e4e7;
    }
    .list { max-height: 180px; overflow-y: auto; }
    .item {
      display: flex;
      flex-direction: column;
      gap: 2px;
      width: 100%;
      text-align: left;
      border: none;
      background: transparent;
      color: inherit;
      padding: 8px 12px;
      cursor: pointer;
    }
    .item:hover { background: #f4f4f5; }
    .title { font-size: 13px; font-weight: 600; }
    .sub { font-size: 11px; color: #52525b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .empty { padding: 10px 12px; font-size: 12px; color: #71717a; }
    .btn-gen {
      display: block;
      width: 100%;
      text-align: left;
      border: none;
      border-top: 1px solid #e4e4e7;
      background: transparent;
      color: #1248b0;
      font-size: 12px;
      font-weight: 600;
      padding: 9px 12px;
      cursor: pointer;
    }
    .btn-gen:hover { background: rgba(23, 93, 220, 0.08); }
  `;

  const card = document.createElement("div");
  card.className = "card";

  const hdr = document.createElement("div");
  hdr.className = "hdr";
  hdr.textContent = "ONEPASS VAULT";
  card.appendChild(hdr);

  const list = document.createElement("div");
  list.className = "list";

  if (!cachedUnlocked) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "Vault is locked. Open the OnePass extension to unlock.";
    list.appendChild(empty);
  } else if (cachedMatches.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "No saved logins for this site yet.";
    list.appendChild(empty);
  } else {
    for (const entry of cachedMatches) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "item";

      const title = document.createElement("span");
      title.className = "title";
      title.textContent = entry.name || "Saved Login";

      const sub = document.createElement("span");
      sub.className = "sub";
      sub.textContent = entry.email || entry.url;

      btn.append(title, sub);
      btn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        void autofillEntry(entry);
        removeOverlay();
      });
      list.appendChild(btn);
    }
  }
  card.appendChild(list);

  if (isPasswordField(target)) {
    const genBtn = document.createElement("button");
    genBtn.type = "button";
    genBtn.className = "btn-gen";
    genBtn.textContent = "+ Generate & fill strong password";
    genBtn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      const pw = generatePasswordFromConfig();
      fillPasswordValue(pw);
      removeOverlay();
    });
    card.appendChild(genBtn);
  }

  shadow.append(style, card);
  document.documentElement.appendChild(host);
}

function positionFieldBadge(input: HTMLInputElement, badge: HTMLElement): void {
  if (!inlineEnabled || !isElementVisible(input)) {
    badge.style.display = "none";
    return;
  }
  const rect = input.getBoundingClientRect();
  if (rect.width < 60 || rect.height < 18) {
    badge.style.display = "none";
    return;
  }
  badge.style.display = "block";
  badge.style.top = `${Math.round(rect.top + (rect.height - 20) / 2)}px`;
  badge.style.left = `${Math.round(rect.right - 26)}px`;
}

function syncAllFieldBadges(): void {
  for (const [input, badge] of fieldBadges.entries()) {
    if (!input.isConnected) {
      badge.remove();
      fieldBadges.delete(input);
      continue;
    }
    positionFieldBadge(input, badge);
  }
}

function attachFieldBadge(input: HTMLInputElement): void {
  if (fieldBadges.has(input)) return;
  const host = document.createElement("div");
  host.style.position = "fixed";
  host.style.zIndex = "2147483645";
  host.style.width = "20px";
  host.style.height = "20px";

  const shadow = host.attachShadow({ mode: "open" });
  const btn = document.createElement("button");
  btn.type = "button";
  btn.title = "OnePass Autofill";
  btn.style.cssText = [
    "all: initial",
    "width: 20px",
    "height: 20px",
    "border-radius: 5px",
    "background: #175ddc",
    "color: #ffffff",
    "display: flex",
    "align-items: center",
    "justify-content: center",
    "cursor: pointer",
    "opacity: 0.88",
    "box-shadow: 0 1px 3px rgba(0,0,0,0.22)",
  ].join(";");
  btn.innerHTML = `<svg width="12" height="12" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 2.5 4 5v4.5c0 3.8 2.5 7 6 7.8 3.5-.8 6-4 6-7.8V5l-6-2.5Z"></path><circle cx="10" cy="9.5" r="2"></circle></svg>`;

  btn.addEventListener("mousedown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    activeField = input;
    input.focus();
    void refreshMatches().then(() => showInlineMenu(input));
  });

  shadow.appendChild(btn);
  document.documentElement.appendChild(host);
  fieldBadges.set(input, host);
  positionFieldBadge(input, host);
}

function showSaveBanner(pending: PendingSave): void {
  document.getElementById(BANNER_HOST_ID)?.remove();

  const host = document.createElement("div");
  host.id = BANNER_HOST_ID;
  host.style.position = "fixed";
  host.style.top = "16px";
  host.style.right = "16px";
  host.style.zIndex = "2147483647";

  const shadow = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = `
    :host { all: initial; }
    .banner {
      width: 310px;
      background: #ffffff;
      color: #18181b;
      border: 1px solid #e4e4e7;
      border-radius: 12px;
      padding: 14px;
      box-shadow: 0 12px 28px rgba(15, 23, 42, 0.18);
      font-family: "Manrope", "Segoe UI Variable", "Segoe UI", system-ui, sans-serif;
    }
    @media (prefers-color-scheme: dark) {
      .banner {
        background: #202024;
        color: #f4f4f5;
        border-color: #323238;
      }
      .sub { color: #a1a1aa !important; }
      .btn-secondary {
        background: #27272a !important;
        color: #e4e4f7 !important;
        border-color: #3f3f46 !important;
      }
    }
    .title { font-size: 13px; font-weight: 700; margin-bottom: 4px; }
    .sub { font-size: 12px; color: #52525b; margin-bottom: 12px; word-break: break-all; }
    .actions { display: flex; gap: 8px; justify-content: flex-end; }
    button {
      border-radius: 8px;
      font-size: 12px;
      font-weight: 600;
      padding: 7px 12px;
      cursor: pointer;
    }
    .btn-secondary {
      background: #f4f4f5;
      color: #18181b;
      border: 1px solid #e4e4e7;
    }
    .btn-primary {
      background: #175ddc;
      color: #ffffff;
      border: 1px solid #1248b0;
    }
  `;

  const banner = document.createElement("div");
  banner.className = "banner";

  const title = document.createElement("div");
  title.className = "title";
  title.textContent = pending.existingEntryId
    ? `Update login for ${pending.name}?`
    : `Save login for ${pending.name}?`;

  const sub = document.createElement("div");
  sub.className = "sub";
  sub.textContent = `${pending.email} · ${pending.origin}`;

  const actions = document.createElement("div");
  actions.className = "actions";

  const dismissBtn = document.createElement("button");
  dismissBtn.type = "button";
  dismissBtn.className = "btn-secondary";
  dismissBtn.textContent = "Not now";
  dismissBtn.addEventListener("click", () => {
    void sendRuntimeMessage({ type: "DISMISS_PENDING_SAVE", id: pending.id });
    host.remove();
  });

  const saveBtn = document.createElement("button");
  saveBtn.type = "button";
  saveBtn.className = "btn-primary";
  saveBtn.textContent = pending.existingEntryId ? "Update" : "Save";
  saveBtn.addEventListener("click", () => {
    void sendRuntimeMessage({ type: "COMMIT_PENDING_SAVE", id: pending.id });
    host.remove();
  });

  actions.append(dismissBtn, saveBtn);
  banner.append(title, sub, actions);
  shadow.append(style, banner);
  document.documentElement.appendChild(host);
}

function rememberUsername(val: string): void {
  const clean = val.trim();
  if (!clean) return;
  try {
    sessionStorage.setItem(LAST_USER_STORAGE_KEY, clean);
  } catch {
    /* ignore */
  }
}

function readRememberedUsername(): string {
  try {
    return sessionStorage.getItem(LAST_USER_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

function captureCredentialsFromPage(scopedForm?: HTMLFormElement | null): void {
  const allInputs = findVisibleInputs();
  const scoped = scopedForm
    ? allInputs.filter((i) => i.form === scopedForm)
    : allInputs;

  const pw = scoped.find((i) => isPasswordField(i) && i.value.trim().length > 0);
  if (!pw) {
    // Step 1 of multi-step login (e.g. username before Next)
    const userOnly = scoped.find(
      (i) => isUsernameField(i) && i.value.trim().length > 0,
    );
    if (userOnly) rememberUsername(userOnly.value);
    return;
  }

  const user = findUsernameForPassword(pw, scoped);
  const emailVal = user?.value.trim() || readRememberedUsername();
  if (!emailVal) return;

  rememberUsername(emailVal);
  void sendRuntimeMessage({
    type: "CAPTURE_PENDING_SAVE",
    url: window.location.href,
    email: emailVal,
    password: pw.value,
  });
}

function bindField(input: HTMLInputElement): void {
  if (input.hasAttribute(DECORATED_ATTR)) return;
  if (!isPasswordField(input) && !isUsernameField(input) && !isTotpField(input)) {
    return;
  }
  input.setAttribute(DECORATED_ATTR, "1");
  attachFieldBadge(input);

  input.addEventListener("focus", () => {
    activeField = input;
    void refreshMatches().then(() => {
      if (document.activeElement === input) {
        showInlineMenu(input);
      }
    });
  });

  if (isUsernameField(input)) {
    input.addEventListener("input", () => rememberUsername(input.value));
    input.addEventListener("change", () => rememberUsername(input.value));
  }

  if (isPasswordField(input)) {
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        captureCredentialsFromPage(input.form);
      }
    });
  }

  input.addEventListener("blur", () => {
    if (isUsernameField(input)) rememberUsername(input.value);
    setTimeout(() => {
      const overlay = document.getElementById(OVERLAY_HOST_ID);
      if (document.activeElement !== input && !overlay?.matches(":hover")) {
        removeOverlay();
      }
    }, 120);
  });

  const form = input.form;
  if (form && !form.hasAttribute(DECORATED_ATTR)) {
    form.setAttribute(DECORATED_ATTR, "1");
    form.addEventListener("submit", () => {
      captureCredentialsFromPage(form);
    });
  }
}

function scanForms(): void {
  const inputs = findVisibleInputs();
  for (const input of inputs) {
    bindField(input);
  }
  syncAllFieldBadges();
}

async function refreshMatches(): Promise<void> {
  try {
    const resp = await sendRuntimeMessage<QueryLoginsResponse>({
      type: "QUERY_LOGINS",
      url: window.location.href,
    });
    if (!resp) return;
    cachedUnlocked = resp.unlocked;
    inlineEnabled = resp.inlineFieldMenu;
    cachedMatches = Array.isArray(resp.matches) ? resp.matches : [];
    syncAllFieldBadges();

    if (
      resp.autofillOnPageLoad &&
      !autoFilledOnce &&
      cachedUnlocked &&
      cachedMatches.length === 1 &&
      findVisibleInputs().some(isPasswordField)
    ) {
      autoFilledOnce = true;
      await autofillEntry(cachedMatches[0]);
    }
  } catch {
    /* ignore extension reload errors */
  }
}

function init(): void {
  const api = getApi();
  api.runtime.onMessage.addListener((rawMsg) => {
    const msg = rawMsg as TabCommand;
    if (msg.type === "AUTOFILL_ENTRY") {
      void autofillEntry(msg.entry);
    } else if (msg.type === "FILL_PASSWORD") {
      fillPasswordValue(msg.password);
    } else if (msg.type === "SHOW_SAVE_BANNER") {
      showSaveBanner(msg.pending);
    }
  });

  scanForms();
  void refreshMatches();

  // Re-show pending save banner if login navigated/reloaded before user clicked Save
  void sendRuntimeMessage<{ pending: PendingSave | null }>({
    type: "GET_PENDING_SAVE",
    url: window.location.href,
  })
    .then((resp) => {
      if (resp?.pending) showSaveBanner(resp.pending);
    })
    .catch(() => null);

  // Capture SPA button clicks that submit without a native <form> submit event
  document.addEventListener(
    "click",
    (e) => {
      const target = e.target as HTMLElement | null;
      const btn = target?.closest?.('button, input[type="submit"], [role="button"]');
      if (!btn) return;
      const label = (
        btn.textContent ||
        (btn as HTMLInputElement).value ||
        btn.getAttribute("aria-label") ||
        ""
      ).toLowerCase();
      if (/(sign.?in|log.?in|submit|continue|next|register|create|verify)/i.test(label)) {
        captureCredentialsFromPage(btn.closest("form"));
      }
    },
    true,
  );

  let badgeRaf = 0;
  const scheduleBadgeSync = () => {
    if (badgeRaf) return;
    badgeRaf = window.requestAnimationFrame(() => {
      badgeRaf = 0;
      syncAllFieldBadges();
    });
  };
  window.addEventListener("scroll", scheduleBadgeSync, true);
  window.addEventListener("resize", scheduleBadgeSync);

  let timer: number | undefined;
  const observer = new MutationObserver(() => {
    if (timer !== undefined) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      scanForms();
    }, 220);
  });

  if (document.documentElement) {
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
  }
}

init();
