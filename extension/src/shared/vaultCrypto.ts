export interface EncryptedVaultBlob {
  v: 1;
  ivB64: string;
  ctB64: string;
}

export interface WrappedDataKey {
  v: 1;
  saltB64: string;
  ivB64: string;
  ctB64: string;
}

function bytesToB64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const buf = new ArrayBuffer(bin.length);
  const out = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function generateRawDataKeyB64(): string {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return bytesToB64(bytes);
}

async function importAesKey(rawB64: string): Promise<CryptoKey> {
  return globalThis.crypto.subtle.importKey(
    "raw",
    b64ToBytes(rawB64),
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
}

async function derivePbkdf2Key(
  secret: string,
  salt: Uint8Array<ArrayBuffer>,
): Promise<CryptoKey> {
  const baseKey = await globalThis.crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return globalThis.crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations: 100_000,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function aesGcmEncryptString(
  plaintext: string,
  rawKeyB64: string,
): Promise<EncryptedVaultBlob> {
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(iv);
  const key = await importAesKey(rawKeyB64);
  const ctBuf = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(plaintext),
  );
  return {
    v: 1,
    ivB64: bytesToB64(iv),
    ctB64: bytesToB64(new Uint8Array(ctBuf)),
  };
}

export async function aesGcmDecryptString(
  blob: EncryptedVaultBlob,
  rawKeyB64: string,
): Promise<string> {
  const key = await importAesKey(rawKeyB64);
  const ptBuf = await globalThis.crypto.subtle.decrypt(
    { name: "AES-GCM", iv: b64ToBytes(blob.ivB64) },
    key,
    b64ToBytes(blob.ctB64),
  );
  return new TextDecoder().decode(ptBuf);
}

export async function wrapDataKeyWithSecret(
  rawDataKeyB64: string,
  secret: string,
): Promise<WrappedDataKey> {
  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(salt);
  globalThis.crypto.getRandomValues(iv);
  const wrappingKey = await derivePbkdf2Key(secret, salt);
  const ctBuf = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    wrappingKey,
    new TextEncoder().encode(rawDataKeyB64),
  );
  return {
    v: 1,
    saltB64: bytesToB64(salt),
    ivB64: bytesToB64(iv),
    ctB64: bytesToB64(new Uint8Array(ctBuf)),
  };
}

export async function unwrapDataKeyWithSecret(
  wrapped: WrappedDataKey,
  secret: string,
): Promise<string> {
  const wrappingKey = await derivePbkdf2Key(secret, b64ToBytes(wrapped.saltB64));
  const ptBuf = await globalThis.crypto.subtle.decrypt(
    { name: "AES-GCM", iv: b64ToBytes(wrapped.ivB64) },
    wrappingKey,
    b64ToBytes(wrapped.ctB64),
  );
  return new TextDecoder().decode(ptBuf);
}
