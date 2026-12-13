import { getApi, sendRuntimeMessage } from "../shared/browserApi";
import type {
  Fido2CreateRequest,
  Fido2CreateResult,
  Fido2GetRequest,
  Fido2GetResult,
} from "../shared/fido2";
import type { ExtensionEntry } from "../shared/types";

const CHANNEL_SENDER = "onepass-webauthn-page";
const CHANNEL_TARGET = "onepass-webauthn-content";
const PROMPT_HOST_ID = "onepass-passkey-prompt-host";

const MsgType = {
  CreateRequest: 0,
  CreateResponse: 1,
  GetRequest: 2,
  GetResponse: 3,
  ErrorResponse: 4,
} as const;

interface BridgeError {
  name?: string;
  message?: string;
  fallbackRequested?: boolean;
}

interface PrefsCheckResponse {
  enablePasskeys: boolean;
  unlocked: boolean;
}

interface QueryPasskeysResponse {
  unlocked: boolean;
  rpId: string;
  entries: ExtensionEntry[];
}

function injectPageScript(): void {
  const api = getApi();
  if (!api?.runtime?.getURL) return;
  const parent = document.head || document.documentElement;
  if (!parent) return;

  const script = document.createElement("script");
  script.src = api.runtime.getURL("fido2-page.js");
  script.async = false;
  script.onload = () => script.remove();
  script.onerror = () => script.remove();
  parent.appendChild(script);
}

function isWebAuthnPolicyAllowed(
  feature: "publickey-credentials-create" | "publickey-credentials-get",
): boolean {
  try {
    const doc = document as Document & {
      permissionsPolicy?: { allowsFeature: (name: string) => boolean };
      featurePolicy?: { allowsFeature: (name: string) => boolean };
    };
    const policy = doc.permissionsPolicy ?? doc.featurePolicy;
    if (policy && typeof policy.allowsFeature === "function") {
      return policy.allowsFeature(feature);
    }
  } catch {
    /* ignore */
  }
  return true;
}

function showPasskeyPrompt(opts: {
  title: string;
  subtitle: string;
  items?: Array<{ id: string; title: string; subtitle: string }>;
  primaryLabel?: string;
  showFallback: boolean;
}): Promise<
  | { action: "primary"; selectedId?: string }
  | { action: "fallback" }
  | { action: "cancel" }
> {
  document.getElementById(PROMPT_HOST_ID)?.remove();

  return new Promise((resolve) => {
    const host = document.createElement("div");
    host.id = PROMPT_HOST_ID;
    host.style.position = "fixed";
    host.style.top = "16px";
    host.style.right = "16px";
    host.style.zIndex = "2147483647";

    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = `
      :host { all: initial; }
      .card {
        width: 328px;
        background: #ffffff;
        color: #18181b;
        border: 1px solid #e4e4e7;
        border-radius: 12px;
        padding: 16px;
        box-shadow: 0 14px 34px rgba(15, 23, 42, 0.2);
        font-family: "Manrope", "Segoe UI Variable", "Segoe UI", system-ui, sans-serif;
      }
      @media (prefers-color-scheme: dark) {
        .card {
          background: #202024;
          color: #f4f4f5;
          border-color: #3f3f46;
        }
        .sub { color: #a1a1aa !important; }
        .item {
          background: #27272a !important;
          border-color: #3f3f46 !important;
          color: #f4f4f5 !important;
        }
        .item:hover { background: #2e2e33 !important; }
        .btn-sec {
          background: #27272a !important;
          color: #e4e4e7 !important;
          border-color: #3f3f46 !important;
        }
      }
      .hdr {
        display: flex;
        align-items: center;
        gap: 8px;
        margin-bottom: 8px;
      }
      .badge {
        width: 24px;
        height: 24px;
        border-radius: 6px;
        background: #175ddc;
        color: #ffffff;
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 12px;
        font-weight: 700;
        flex-shrink: 0;
      }
      .title { font-size: 14px; font-weight: 700; }
      .sub { font-size: 12px; color: #52525b; margin-bottom: 12px; word-break: break-word; }
      .list { display: flex; flex-direction: column; gap: 6px; margin-bottom: 12px; max-height: 180px; overflow-y: auto; }
      .item {
        width: 100%;
        text-align: left;
        border: 1px solid #e4e4e7;
        background: #f4f4f5;
        color: #18181b;
        border-radius: 8px;
        padding: 9px 11px;
        cursor: pointer;
        font-family: inherit;
      }
      .item:hover { border-color: #175ddc; }
      .item-t { font-size: 13px; font-weight: 600; }
      .item-s { font-size: 11.5px; color: #71717a; }
      .actions { display: flex; flex-direction: column; gap: 6px; }
      .btn-row { display: flex; gap: 8px; justify-content: flex-end; }
      button.act {
        border-radius: 8px;
        font-family: inherit;
        font-size: 12.5px;
        font-weight: 600;
        padding: 8px 12px;
        cursor: pointer;
        border: 1px solid transparent;
      }
      .btn-pri {
        background: #175ddc;
        color: #ffffff;
        flex: 1;
      }
      .btn-sec {
        background: #f4f4f5;
        color: #18181b;
        border-color: #e4e4e7;
      }
    `;

    const card = document.createElement("div");
    card.className = "card";

    const hdr = document.createElement("div");
    hdr.className = "hdr";
    const badge = document.createElement("div");
    badge.className = "badge";
    badge.textContent = "O";
    const titleEl = document.createElement("div");
    titleEl.className = "title";
    titleEl.textContent = opts.title;
    hdr.append(badge, titleEl);

    const subEl = document.createElement("div");
    subEl.className = "sub";
    subEl.textContent = opts.subtitle;

    card.append(hdr, subEl);

    const finish = (
      res:
        | { action: "primary"; selectedId?: string }
        | { action: "fallback" }
        | { action: "cancel" },
    ) => {
      host.remove();
      resolve(res);
    };

    if (opts.items && opts.items.length > 0) {
      const list = document.createElement("div");
      list.className = "list";
      for (const it of opts.items) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "item";
        const t = document.createElement("div");
        t.className = "item-t";
        t.textContent = it.title;
        const s = document.createElement("div");
        s.className = "item-s";
        s.textContent = it.subtitle;
        btn.append(t, s);
        btn.addEventListener("click", () =>
          finish({ action: "primary", selectedId: it.id }),
        );
        list.appendChild(btn);
      }
      card.appendChild(list);
    }

    const actions = document.createElement("div");
    actions.className = "actions";

    const row = document.createElement("div");
    row.className = "btn-row";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "act btn-sec";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", () => finish({ action: "cancel" }));
    row.appendChild(cancelBtn);

    if (opts.primaryLabel) {
      const priBtn = document.createElement("button");
      priBtn.type = "button";
      priBtn.className = "act btn-pri";
      priBtn.textContent = opts.primaryLabel;
      priBtn.addEventListener("click", () => finish({ action: "primary" }));
      row.appendChild(priBtn);
    }

    actions.appendChild(row);

    if (opts.showFallback) {
      const fbBtn = document.createElement("button");
      fbBtn.type = "button";
      fbBtn.className = "act btn-sec";
      fbBtn.textContent = "Use device / hardware key instead";
      fbBtn.addEventListener("click", () => finish({ action: "fallback" }));
      actions.appendChild(fbBtn);
    }

    card.appendChild(actions);
    shadow.append(style, card);
    (document.body || document.documentElement).appendChild(host);
  });
}

async function handleCreateRequest(
  req: Fido2CreateRequest,
): Promise<Fido2CreateResult> {
  if (!isWebAuthnPolicyAllowed("publickey-credentials-create")) {
    throw {
      name: "NotAllowedError",
      message:
        "The 'publickey-credentials-create' feature is not enabled in this document.",
    } satisfies BridgeError;
  }

  const prefs = await sendRuntimeMessage<PrefsCheckResponse>({
    type: "FIDO2_GET_PREFS",
  });

  if (!prefs.enablePasskeys) {
    throw { fallbackRequested: true } satisfies BridgeError;
  }

  const rpLabel = req.rp?.name || req.rp?.id || window.location.hostname;
  const userLabel = req.user?.displayName || req.user?.name || "Account";

  if (!prefs.unlocked) {
    const choice = await showPasskeyPrompt({
      title: "OnePass Vault is locked",
      subtitle: `Unlock the OnePass extension to save a passkey for ${rpLabel} (${userLabel}), or use your device key.`,
      showFallback: Boolean(req.fallbackSupported),
    });
    if (choice.action === "fallback") {
      throw { fallbackRequested: true } satisfies BridgeError;
    }
    throw {
      name: "NotAllowedError",
      message: "Passkey creation cancelled while vault is locked.",
    } satisfies BridgeError;
  }

  const choice = await showPasskeyPrompt({
    title: "Save Passkey in OnePass?",
    subtitle: `${rpLabel} · ${userLabel}`,
    primaryLabel: "Save Passkey",
    showFallback: Boolean(req.fallbackSupported),
  });

  if (choice.action === "fallback") {
    throw { fallbackRequested: true } satisfies BridgeError;
  }
  if (choice.action !== "primary") {
    throw {
      name: "NotAllowedError",
      message: "User cancelled passkey creation.",
    } satisfies BridgeError;
  }

  const resp = await sendRuntimeMessage<{
    ok: boolean;
    result?: Fido2CreateResult;
    error?: string;
  }>({
    type: "FIDO2_CREATE_CREDENTIAL",
    request: req,
    origin: window.location.origin,
    sameOriginWithAncestors: window.self === window.top,
  });

  if (!resp.ok || !resp.result) {
    throw {
      name: resp.error?.startsWith("InvalidStateError")
        ? "InvalidStateError"
        : "NotAllowedError",
      message: resp.error || "Failed to create passkey.",
    } satisfies BridgeError;
  }

  return resp.result;
}

async function handleGetRequest(req: Fido2GetRequest): Promise<Fido2GetResult> {
  if (!isWebAuthnPolicyAllowed("publickey-credentials-get")) {
    throw {
      name: "NotAllowedError",
      message:
        "The 'publickey-credentials-get' feature is not enabled in this document.",
    } satisfies BridgeError;
  }

  const prefs = await sendRuntimeMessage<PrefsCheckResponse>({
    type: "FIDO2_GET_PREFS",
  });

  if (!prefs.enablePasskeys) {
    throw { fallbackRequested: true } satisfies BridgeError;
  }

  const query = await sendRuntimeMessage<QueryPasskeysResponse>({
    type: "FIDO2_QUERY_PASSKEYS",
    request: req,
    origin: window.location.origin,
  });

  const entries = query.entries ?? [];

  if (!query.unlocked) {
    if (req.mediation === "conditional") {
      return new Promise(() => {
        /* let browser native conditional UI handle while locked */
      });
    }
    if (req.fallbackSupported) {
      throw { fallbackRequested: true } satisfies BridgeError;
    }
    throw {
      name: "NotAllowedError",
      message: "OnePass Vault is locked.",
    } satisfies BridgeError;
  }

  // If no passkeys saved in OnePass for this site, seamlessly fall back to native/hardware key
  if (entries.length === 0) {
    if (req.mediation === "conditional") {
      return new Promise(() => {
        /* keep pending so native conditional mediation can respond */
      });
    }
    if (req.fallbackSupported) {
      throw { fallbackRequested: true } satisfies BridgeError;
    }
    throw {
      name: "NotAllowedError",
      message: "No matching passkey found in OnePass.",
    } satisfies BridgeError;
  }

  const choice = await showPasskeyPrompt({
    title: "Sign in with OnePass Passkey",
    subtitle: `Choose a passkey for ${query.rpId || window.location.hostname}`,
    items: entries.map((e) => ({
      id: e.passkey!.credentialId,
      title: e.passkey!.userDisplayName || e.passkey!.userName || e.name,
      subtitle: `${e.passkey!.userName} · ${e.passkey!.rpId}`,
    })),
    showFallback: Boolean(req.fallbackSupported),
  });

  if (choice.action === "fallback") {
    throw { fallbackRequested: true } satisfies BridgeError;
  }
  if (choice.action !== "primary" || !choice.selectedId) {
    throw {
      name: "NotAllowedError",
      message: "User cancelled passkey sign-in.",
    } satisfies BridgeError;
  }

  const assertResp = await sendRuntimeMessage<{
    ok: boolean;
    result?: Fido2GetResult;
    error?: string;
  }>({
    type: "FIDO2_ASSERT_CREDENTIAL",
    credentialId: choice.selectedId,
    request: req,
    origin: window.location.origin,
    sameOriginWithAncestors: window.self === window.top,
  });

  if (!assertResp.ok || !assertResp.result) {
    throw {
      name: "NotAllowedError",
      message: assertResp.error || "Failed to verify passkey.",
    } satisfies BridgeError;
  }

  return assertResp.result;
}

function init(): void {
  injectPageScript();

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== window.location.origin) {
      return;
    }
    const msg = event.data as {
      sender?: string;
      target?: string;
      type?: number;
      data?: unknown;
    };
    if (msg?.sender !== CHANNEL_SENDER || msg?.target !== CHANNEL_TARGET) {
      return;
    }
    const port = event.ports?.[0];
    if (!port) return;

    if (msg.type === MsgType.CreateRequest) {
      handleCreateRequest(msg.data as Fido2CreateRequest)
        .then((result) => port.postMessage({ type: MsgType.CreateResponse, result }))
        .catch((error) => port.postMessage({ type: MsgType.ErrorResponse, error }));
    } else if (msg.type === MsgType.GetRequest) {
      handleGetRequest(msg.data as Fido2GetRequest)
        .then((result) => port.postMessage({ type: MsgType.GetResponse, result }))
        .catch((error) => port.postMessage({ type: MsgType.ErrorResponse, error }));
    }
  });
}

init();
