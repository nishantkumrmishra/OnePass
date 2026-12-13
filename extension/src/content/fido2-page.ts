/**
 * OnePass FIDO2 / WebAuthn Page-World Interceptor (MAIN world).
 * Mirrors Bitwarden's fido2-page-script architecture: intercepts
 * navigator.credentials.create/get, converts binary buffers to base64url,
 * bridges over MessageChannel to the isolated content script, and falls back
 * cleanly to the browser's native WebAuthn when requested.
 */

const CHANNEL_SENDER = "onepass-webauthn-page";
const CHANNEL_TARGET = "onepass-webauthn-content";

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

function bufferToBase64Url(src: BufferSource): string {
  const bytes =
    src instanceof ArrayBuffer
      ? new Uint8Array(src)
      : new Uint8Array(src.buffer, src.byteOffset, src.byteLength);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToArrayBuffer(str: string): ArrayBuffer {
  const padded =
    str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes.buffer;
}

function rehydrateError(err: unknown): Error {
  if (err && typeof err === "object" && "name" in err && "message" in err) {
    const e = err as BridgeError;
    if (e.name && typeof DOMException !== "undefined") {
      return new DOMException(e.message || "WebAuthn operation failed.", e.name);
    }
    return new Error(e.message || "WebAuthn operation failed.");
  }
  if (err instanceof Error) return err;
  return new Error(String(err || "WebAuthn operation failed."));
}

function sendBridgeRequest<T>(
  type: number,
  data: unknown,
  signal?: AbortSignal,
): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("The operation was aborted.", "AbortError"));
      return;
    }

    const channel = new MessageChannel();
    const requestId = `${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

    const cleanup = () => {
      channel.port1.onmessage = null;
      channel.port1.close();
      signal?.removeEventListener("abort", onAbort);
    };

    const onAbort = () => {
      cleanup();
      reject(new DOMException("The operation was aborted.", "AbortError"));
    };

    signal?.addEventListener("abort", onAbort, { once: true });

    channel.port1.onmessage = (event) => {
      cleanup();
      const payload = event.data as {
        type: number;
        result?: T;
        error?: BridgeError;
      };
      if (payload?.type === MsgType.ErrorResponse || payload?.error) {
        reject(payload.error ?? { message: "WebAuthn error" });
        return;
      }
      resolve(payload.result as T);
    };

    window.postMessage(
      {
        sender: CHANNEL_SENDER,
        target: CHANNEL_TARGET,
        requestId,
        type,
        data,
      },
      window.location.origin,
      [channel.port2],
    );
  });
}

function mapCreateOptions(
  options: CredentialCreationOptions,
  fallbackSupported: boolean,
) {
  const pk = options.publicKey!;
  return {
    attestation: pk.attestation,
    authenticatorSelection: {
      requireResidentKey: pk.authenticatorSelection?.requireResidentKey,
      residentKey: pk.authenticatorSelection?.residentKey,
      userVerification: pk.authenticatorSelection?.userVerification,
    },
    challenge: bufferToBase64Url(pk.challenge),
    excludeCredentials: pk.excludeCredentials?.map((c) => ({
      id: bufferToBase64Url(c.id),
      type: c.type,
      transports: c.transports,
    })),
    extensions: {
      credProps: pk.extensions?.credProps,
    },
    pubKeyCredParams: (pk.pubKeyCredParams ?? [])
      .map((p) => ({ alg: Number(p.alg), type: p.type }))
      .filter((p) => !Number.isNaN(p.alg)),
    rp: {
      id: pk.rp.id,
      name: pk.rp.name,
    },
    user: {
      id: bufferToBase64Url(pk.user.id),
      name: pk.user.name,
      displayName: pk.user.displayName,
    },
    timeout: pk.timeout,
    fallbackSupported,
  };
}

function mapCreateResult(res: {
  credentialId: string;
  clientDataJSON: string;
  attestationObject: string;
  authData: string;
  publicKey: string;
  publicKeyAlgorithm: number;
  transports: string[];
  extensions: { credProps?: { rk: boolean } };
}): PublicKeyCredential {
  const response = {
    clientDataJSON: base64UrlToArrayBuffer(res.clientDataJSON),
    attestationObject: base64UrlToArrayBuffer(res.attestationObject),
    getAuthenticatorData() {
      return base64UrlToArrayBuffer(res.authData);
    },
    getPublicKey() {
      return base64UrlToArrayBuffer(res.publicKey);
    },
    getPublicKeyAlgorithm() {
      return res.publicKeyAlgorithm;
    },
    getTransports() {
      return res.transports;
    },
  };

  const cred = {
    id: res.credentialId,
    rawId: base64UrlToArrayBuffer(res.credentialId),
    type: "public-key" as const,
    authenticatorAttachment: "platform" as AuthenticatorAttachment,
    response,
    getClientExtensionResults: () => ({
      credProps: res.extensions?.credProps,
    }),
    toJSON: () => ({
      id: res.credentialId,
      rawId: res.credentialId,
      type: "public-key",
      authenticatorAttachment: "platform",
      response: {
        clientDataJSON: res.clientDataJSON,
        attestationObject: res.attestationObject,
        authenticatorData: res.authData,
        publicKey: res.publicKey,
        publicKeyAlgorithm: res.publicKeyAlgorithm,
        transports: res.transports,
      },
      clientExtensionResults: {
        credProps: res.extensions?.credProps,
      },
    }),
  };

  if (typeof AuthenticatorAttestationResponse !== "undefined") {
    Object.setPrototypeOf(response, AuthenticatorAttestationResponse.prototype);
  }
  if (typeof PublicKeyCredential !== "undefined") {
    Object.setPrototypeOf(cred, PublicKeyCredential.prototype);
  }
  return cred as unknown as PublicKeyCredential;
}

function mapGetOptions(
  options: CredentialRequestOptions,
  fallbackSupported: boolean,
) {
  const pk = options.publicKey!;
  return {
    challenge: bufferToBase64Url(pk.challenge),
    rpId: pk.rpId,
    allowedCredentials: (pk.allowCredentials ?? []).map((c) => ({
      id: bufferToBase64Url(c.id),
      transports: c.transports ? Array.from(c.transports) : [],
    })),
    userVerification: pk.userVerification,
    timeout: pk.timeout,
    mediation: options.mediation,
    fallbackSupported,
  };
}

function mapGetResult(res: {
  credentialId: string;
  authenticatorData: string;
  clientDataJSON: string;
  signature: string;
  userHandle: string;
}): PublicKeyCredential {
  const response = {
    authenticatorData: base64UrlToArrayBuffer(res.authenticatorData),
    clientDataJSON: base64UrlToArrayBuffer(res.clientDataJSON),
    signature: base64UrlToArrayBuffer(res.signature),
    userHandle: res.userHandle
      ? base64UrlToArrayBuffer(res.userHandle)
      : null,
  };

  const cred = {
    id: res.credentialId,
    rawId: base64UrlToArrayBuffer(res.credentialId),
    type: "public-key" as const,
    authenticatorAttachment: "platform" as AuthenticatorAttachment,
    response,
    getClientExtensionResults: () => ({}),
    toJSON: () => ({
      id: res.credentialId,
      rawId: res.credentialId,
      type: "public-key",
      authenticatorAttachment: "platform",
      response: {
        authenticatorData: res.authenticatorData,
        clientDataJSON: res.clientDataJSON,
        signature: res.signature,
        userHandle: res.userHandle || undefined,
      },
      clientExtensionResults: {},
    }),
  };

  if (typeof AuthenticatorAssertionResponse !== "undefined") {
    Object.setPrototypeOf(response, AuthenticatorAssertionResponse.prototype);
  }
  if (typeof PublicKeyCredential !== "undefined") {
    Object.setPrototypeOf(cred, PublicKeyCredential.prototype);
  }
  return cred as unknown as PublicKeyCredential;
}

function installWebAuthnInterceptor(): void {
  const win = window as unknown as {
    __onepassWebauthnInstalled?: boolean;
  };
  if (win.__onepassWebauthnInstalled) return;
  if (!navigator.credentials) return;
  win.__onepassWebauthnInstalled = true;

  const nativeSupported = typeof PublicKeyCredential !== "undefined";
  const nativeCreate = navigator.credentials.create?.bind(navigator.credentials);
  const nativeGet = navigator.credentials.get?.bind(navigator.credentials);

  const waitForFocus = async () => {
    if (document.hasFocus()) return;
    await new Promise<void>((resolve) => {
      const done = () => resolve();
      window.addEventListener("focus", done, { once: true });
      window.setTimeout(done, 1200);
    });
  };

  navigator.credentials.create = async function (
    options?: CredentialCreationOptions,
  ): Promise<Credential | null> {
    if (!options?.publicKey) {
      return nativeCreate ? nativeCreate(options) : null;
    }

    try {
      const mapped = mapCreateOptions(options, nativeSupported && Boolean(nativeCreate));
      const res = await sendBridgeRequest<Parameters<typeof mapCreateResult>[0]>(
        MsgType.CreateRequest,
        mapped,
        options.signal,
      );
      return mapCreateResult(res);
    } catch (err) {
      if (
        nativeCreate &&
        err &&
        typeof err === "object" &&
        "fallbackRequested" in err &&
        (err as BridgeError).fallbackRequested
      ) {
        await waitForFocus();
        return nativeCreate(options);
      }
      throw rehydrateError(err);
    }
  };

  navigator.credentials.get = async function (
    options?: CredentialRequestOptions,
  ): Promise<Credential | null> {
    if (!options?.publicKey) {
      return nativeGet ? nativeGet(options) : null;
    }

    const fallbackSupported = nativeSupported && Boolean(nativeGet);

    if (options.mediation === "conditional" && fallbackSupported && nativeGet) {
      const ac1 = new AbortController();
      const ac2 = new AbortController();
      const forwardAbort = () => {
        ac1.abort();
        ac2.abort();
      };
      options.signal?.addEventListener("abort", forwardAbort, { once: true });

      try {
        const result = await Promise.race([
          sendBridgeRequest<Parameters<typeof mapGetResult>[0]>(
            MsgType.GetRequest,
            mapGetOptions(options, true),
            ac1.signal,
          ).then(mapGetResult),
          nativeGet({ ...options, signal: ac2.signal }),
        ]);
        return result ?? null;
      } finally {
        options.signal?.removeEventListener("abort", forwardAbort);
        ac1.abort();
        ac2.abort();
      }
    }

    try {
      const res = await sendBridgeRequest<Parameters<typeof mapGetResult>[0]>(
        MsgType.GetRequest,
        mapGetOptions(options, fallbackSupported),
        options.signal,
      );
      return mapGetResult(res);
    } catch (err) {
      if (
        nativeGet &&
        err &&
        typeof err === "object" &&
        "fallbackRequested" in err &&
        (err as BridgeError).fallbackRequested
      ) {
        await waitForFocus();
        return nativeGet(options);
      }
      throw rehydrateError(err);
    }
  };

  if (typeof PublicKeyCredential !== "undefined") {
    PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = async () =>
      true;
    if ("isConditionalMediationAvailable" in PublicKeyCredential) {
      PublicKeyCredential.isConditionalMediationAvailable = async () => true;
    }
  }
}

installWebAuthnInterceptor();
