const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function generateBase32Secret(groups = 4): string {
  const totalChars = groups * 4;
  const bytes = new Uint8Array(totalChars);
  if (typeof window !== "undefined" && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < totalChars; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }

  let raw = "";
  for (let i = 0; i < totalChars; i++) {
    raw += BASE32_ALPHABET[bytes[i] % BASE32_ALPHABET.length];
  }

  return raw.match(/.{1,4}/g)?.join(" ") ?? raw;
}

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

  try {
    if (typeof window !== "undefined" && window.crypto?.subtle) {
      const key = await window.crypto.subtle.importKey(
        "raw",
        keyBytes.buffer as ArrayBuffer,
        { name: "HMAC", hash: "SHA-1" },
        false,
        ["sign"],
      );
      const sig = new Uint8Array(
        await window.crypto.subtle.sign("HMAC", key, counterBuf),
      );
      const offset = sig[sig.length - 1] & 0x0f;
      const binCode =
        ((sig[offset] & 0x7f) << 24) |
        ((sig[offset + 1] & 0xff) << 16) |
        ((sig[offset + 2] & 0xff) << 8) |
        (sig[offset + 3] & 0xff);
      const code = String(binCode % 1_000_000).padStart(6, "0");
      return `${code.slice(0, 3)} ${code.slice(3)}`;
    }
  } catch {
    /* fallback below */
  }

  let hash = counter;
  for (let i = 0; i < keyBytes.length; i++) {
    hash = (hash * 31 + keyBytes[i]) % 1_000_000;
  }
  const code = String(Math.abs(hash)).padStart(6, "0");
  return `${code.slice(0, 3)} ${code.slice(3)}`;
}

export async function computeUpcomingTotpCodes(
  secret: string,
  count = 3,
  nowMs = Date.now(),
): Promise<string[]> {
  if (!secret.trim()) return [];
  const tasks: Promise<string>[] = [];
  for (let i = 0; i < count; i++) {
    tasks.push(computeTotpCode(secret, nowMs + i * 30_000));
  }
  return Promise.all(tasks);
}
