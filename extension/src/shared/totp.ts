const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function extractTotpSecret(input: string): string {
  const trimmed = input.trim();
  if (/^otpauth:\/\//i.test(trimmed)) {
    const qIdx = trimmed.indexOf("?");
    if (qIdx >= 0) {
      const params = new URLSearchParams(trimmed.slice(qIdx + 1));
      const sec = params.get("secret");
      if (sec) return sec.trim();
    }
  }
  return trimmed;
}

function decodeBase32(input: string): Uint8Array {
  const rawSecret = extractTotpSecret(input);
  const clean = rawSecret.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = "";
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx >= 0) {
      bits += idx.toString(2).padStart(5, "0");
    }
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return new Uint8Array(bytes);
}

export function getTotpRemainingSeconds(nowMs = Date.now()): number {
  const sec = Math.floor(nowMs / 1000);
  return 30 - (sec % 30);
}

export async function computeTotpCode(
  secret: string,
  nowMs = Date.now(),
): Promise<string> {
  const keyBytes = decodeBase32(secret);
  if (keyBytes.length === 0) return "000 000";

  const counter = Math.floor(nowMs / 1000 / 30);
  const counterBuf = new ArrayBuffer(8);
  const view = new DataView(counterBuf);
  view.setUint32(0, Math.floor(counter / 0x100000000), false);
  view.setUint32(4, counter >>> 0, false);

  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("WebCrypto SubtleCrypto is unavailable for TOTP.");
  }

  const key = await subtle.importKey(
    "raw",
    keyBytes.buffer as ArrayBuffer,
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );
  const sig = new Uint8Array(await subtle.sign("HMAC", key, counterBuf));
  const offset = sig[sig.length - 1] & 0x0f;
  const binCode =
    ((sig[offset] & 0x7f) << 24) |
    ((sig[offset + 1] & 0xff) << 16) |
    ((sig[offset + 2] & 0xff) << 8) |
    (sig[offset + 3] & 0xff);
  const code = String(binCode % 1_000_000).padStart(6, "0");
  return `${code.slice(0, 3)} ${code.slice(3)}`;
}

/**
 * Computes [previous, current, next] 6-digit TOTP codes, matching OnePass Desktop.
 */
export async function computeUpcomingTotpCodes(
  secret: string,
  nowMs = Date.now(),
): Promise<[string, string, string]> {
  if (!secret.trim()) return ["000 000", "000 000", "000 000"];
  const [prev, curr, next] = await Promise.all([
    computeTotpCode(secret, nowMs - 30_000),
    computeTotpCode(secret, nowMs),
    computeTotpCode(secret, nowMs + 30_000),
  ]);
  return [prev, curr, next];
}
