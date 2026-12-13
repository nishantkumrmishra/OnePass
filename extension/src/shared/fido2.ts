import type { PasskeyCredentialData } from "./types";

export interface Fido2CreateRequest {
  rp: { id?: string; name: string };
  user: { id: string; name: string; displayName: string };
  challenge: string;
  pubKeyCredParams: Array<{ type: string; alg: number }>;
  excludeCredentials?: Array<{ id: string; type: string; transports?: string[] }>;
  authenticatorSelection?: {
    requireResidentKey?: boolean;
    residentKey?: string;
    userVerification?: string;
  };
  attestation?: string;
  extensions?: { credProps?: boolean };
  timeout?: number;
  fallbackSupported?: boolean;
}

export interface Fido2GetRequest {
  challenge: string;
  rpId?: string;
  allowedCredentials: Array<{ id: string; transports?: string[] }>;
  userVerification?: string;
  timeout?: number;
  mediation?: string;
  fallbackSupported?: boolean;
}

export interface Fido2CreateResult {
  credentialId: string;
  clientDataJSON: string;
  attestationObject: string;
  authData: string;
  publicKey: string;
  publicKeyAlgorithm: number;
  transports: string[];
  extensions: { credProps?: { rk: boolean } };
}

export interface Fido2GetResult {
  credentialId: string;
  authenticatorData: string;
  clientDataJSON: string;
  signature: string;
  userHandle: string;
}

// Fixed 16-byte AAGUID identifying OnePass Software Authenticator
const ONEPASS_AAGUID = new Uint8Array([
  0x4f, 0x6e, 0x65, 0x50, 0x61, 0x73, 0x73, 0x56,
  0x61, 0x75, 0x6c, 0x74, 0x00, 0x01, 0x00, 0x00,
]);

export function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") +
    "===".slice((str.length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

function cborHead(majorType: number, value: number): Uint8Array {
  const prefix = majorType << 5;
  if (value < 24) return new Uint8Array([prefix | value]);
  if (value <= 0xff) return new Uint8Array([prefix | 24, value]);
  if (value <= 0xffff) {
    return new Uint8Array([prefix | 25, (value >> 8) & 0xff, value & 0xff]);
  }
  return new Uint8Array([
    prefix | 26,
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ]);
}

function cborInt(n: number): Uint8Array {
  if (n >= 0) return cborHead(0, n);
  return cborHead(1, -1 - n);
}

function cborBytes(bytes: Uint8Array): Uint8Array {
  return concatBytes(cborHead(2, bytes.length), bytes);
}

function cborText(str: string): Uint8Array {
  const encoded = new TextEncoder().encode(str);
  return concatBytes(cborHead(3, encoded.length), encoded);
}

function cborMap(entries: Array<[Uint8Array, Uint8Array]>): Uint8Array {
  return concatBytes(
    cborHead(5, entries.length),
    ...entries.flatMap(([k, v]) => [k, v]),
  );
}

/**
 * Converts WebCrypto raw ECDSA (IEEE P1363 r || s, 64 bytes) to ASN.1 DER
 * required by WebAuthn / FIDO2 Assertion responses.
 */
function rawEcdsaToDer(rawSig: Uint8Array): Uint8Array {
  const half = rawSig.length / 2;
  const encodeInt = (bytes: Uint8Array): Uint8Array => {
    let start = 0;
    while (start < bytes.length - 1 && bytes[start] === 0) {
      start++;
    }
    const trimmed = bytes.slice(start);
    const needsPad = (trimmed[0] & 0x80) !== 0;
    const body = needsPad ? concatBytes(new Uint8Array([0x00]), trimmed) : trimmed;
    return concatBytes(new Uint8Array([0x02, body.length]), body);
  };

  const rDer = encodeInt(rawSig.slice(0, half));
  const sDer = encodeInt(rawSig.slice(half));
  const seqBody = concatBytes(rDer, sDer);
  return concatBytes(new Uint8Array([0x30, seqBody.length]), seqBody);
}

export function resolveAndValidateRpId(
  requestedRpId: string | undefined,
  origin: string,
): string {
  const url = new URL(origin);
  if (
    url.protocol !== "https:" &&
    url.hostname !== "localhost" &&
    url.hostname !== "127.0.0.1"
  ) {
    throw new Error("WebAuthn requires a secure origin (HTTPS or localhost).");
  }
  const host = url.hostname.toLowerCase();
  const rpId = (requestedRpId || host).toLowerCase();

  if (rpId === host) return rpId;
  if (host.endsWith(`.${rpId}`) && rpId.includes(".")) {
    return rpId;
  }
  throw new Error(`SecurityError: RP ID "${rpId}" is invalid for origin "${host}".`);
}

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    bytes as BufferSource,
  );
  return new Uint8Array(digest);
}

export async function createPasskeyCredential(
  request: Fido2CreateRequest,
  origin: string,
  sameOriginWithAncestors: boolean,
): Promise<{
  result: Fido2CreateResult;
  stored: PasskeyCredentialData;
}> {
  const rpId = resolveAndValidateRpId(request.rp?.id, origin);
  const supportsEs256 =
    !request.pubKeyCredParams?.length ||
    request.pubKeyCredParams.some((p) => p.type === "public-key" && p.alg === -7);

  if (!supportsEs256) {
    throw new Error("NotSupportedError: Only ES256 (-7) passkeys are supported.");
  }

  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );

  const [spkiBuf, privateJwk, publicJwk] = await Promise.all([
    globalThis.crypto.subtle.exportKey("spki", keyPair.publicKey),
    globalThis.crypto.subtle.exportKey("jwk", keyPair.privateKey),
    globalThis.crypto.subtle.exportKey("jwk", keyPair.publicKey),
  ]);

  const xBytes = fromBase64Url(publicJwk.x ?? "");
  const yBytes = fromBase64Url(publicJwk.y ?? "");

  // COSE_Key map (RFC 8152): 1:2 (EC2), 3:-7 (ES256), -1:1 (P-256), -2:x, -3:y
  const coseKey = cborMap([
    [cborInt(1), cborInt(2)],
    [cborInt(3), cborInt(-7)],
    [cborInt(-1), cborInt(1)],
    [cborInt(-2), cborBytes(xBytes)],
    [cborInt(-3), cborBytes(yBytes)],
  ]);

  const credIdBytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(credIdBytes);
  const credentialId = toBase64Url(credIdBytes);

  const rpIdHash = await sha256(new TextEncoder().encode(rpId));
  // Flags: UP(0x01) | UV(0x04) | BE(0x08) | BS(0x10) | AT(0x40) = 0x5d
  const flags = new Uint8Array([0x5d]);
  const signCount = new Uint8Array([0, 0, 0, 0]);
  const credLen = new Uint8Array([
    (credIdBytes.length >> 8) & 0xff,
    credIdBytes.length & 0xff,
  ]);

  const authData = concatBytes(
    rpIdHash,
    flags,
    signCount,
    ONEPASS_AAGUID,
    credLen,
    credIdBytes,
    coseKey,
  );

  const attestationObject = cborMap([
    [cborText("fmt"), cborText("none")],
    [cborText("attStmt"), cborMap([])],
    [cborText("authData"), cborBytes(authData)],
  ]);

  const clientDataObj = {
    type: "webauthn.create",
    challenge: request.challenge,
    origin,
    crossOrigin: !sameOriginWithAncestors,
  };
  const clientDataBytes = new TextEncoder().encode(JSON.stringify(clientDataObj));
  const transports = ["internal", "hybrid"];

  const stored: PasskeyCredentialData = {
    credentialId,
    rpId,
    rpName: request.rp?.name || rpId,
    userHandle: request.user.id,
    userName: request.user.name,
    userDisplayName: request.user.displayName || request.user.name,
    publicKeySpki: toBase64Url(new Uint8Array(spkiBuf)),
    privateKeyJwk: privateJwk,
    counter: 0,
    transports,
    createdAt: new Date().toISOString(),
  };

  const result: Fido2CreateResult = {
    credentialId,
    clientDataJSON: toBase64Url(clientDataBytes),
    attestationObject: toBase64Url(attestationObject),
    authData: toBase64Url(authData),
    publicKey: stored.publicKeySpki,
    publicKeyAlgorithm: -7,
    transports,
    extensions: request.extensions?.credProps ? { credProps: { rk: true } } : {},
  };

  return { result, stored };
}

export async function assertPasskeyCredential(
  passkey: PasskeyCredentialData,
  request: Fido2GetRequest,
  origin: string,
  sameOriginWithAncestors: boolean,
): Promise<{ result: Fido2GetResult; nextCounter: number }> {
  const rpId = resolveAndValidateRpId(request.rpId, origin);
  if (passkey.rpId.toLowerCase() !== rpId) {
    throw new Error("SecurityError: Passkey RP ID mismatch.");
  }

  const nextCounter = (passkey.counter ?? 0) + 1;
  const rpIdHash = await sha256(new TextEncoder().encode(rpId));
  // Flags: UP(0x01) | UV(0x04) | BE(0x08) | BS(0x10) = 0x1d
  const flags = new Uint8Array([0x1d]);
  const counterBytes = new Uint8Array([
    (nextCounter >>> 24) & 0xff,
    (nextCounter >>> 16) & 0xff,
    (nextCounter >>> 8) & 0xff,
    nextCounter & 0xff,
  ]);

  const authenticatorData = concatBytes(rpIdHash, flags, counterBytes);
  const clientDataObj = {
    type: "webauthn.get",
    challenge: request.challenge,
    origin,
    crossOrigin: !sameOriginWithAncestors,
  };
  const clientDataBytes = new TextEncoder().encode(JSON.stringify(clientDataObj));
  const clientDataHash = await sha256(clientDataBytes);

  const privateKey = await globalThis.crypto.subtle.importKey(
    "jwk",
    passkey.privateKeyJwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );

  const signedPayload = concatBytes(authenticatorData, clientDataHash);
  const rawSig = new Uint8Array(
    await globalThis.crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      privateKey,
      signedPayload as BufferSource,
    ),
  );
  const derSig = rawEcdsaToDer(rawSig);

  return {
    nextCounter,
    result: {
      credentialId: passkey.credentialId,
      authenticatorData: toBase64Url(authenticatorData),
      clientDataJSON: toBase64Url(clientDataBytes),
      signature: toBase64Url(derSig),
      userHandle: passkey.userHandle,
    },
  };
}
