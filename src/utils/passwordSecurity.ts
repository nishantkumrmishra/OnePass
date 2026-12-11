import { invoke } from "@tauri-apps/api/core";
import { ZxcvbnFactory } from "@zxcvbn-ts/core";
import * as zxcvbnCommon from "@zxcvbn-ts/language-common";
import * as zxcvbnEn from "@zxcvbn-ts/language-en";
import type { EntryStrength, VaultEntry } from "../types";

export interface PasswordStrengthAnalysis {
  strength: EntryStrength;
  strengthPct: number;
  score: 0 | 1 | 2 | 3 | 4;
  crackTime: string;
  warning: string;
  suggestion: string;
}

export interface BreachCheckResult {
  leaked: boolean;
  count: number;
}

const zxcvbn = new ZxcvbnFactory({
  translations: zxcvbnEn.translations,
  graphs: zxcvbnCommon.adjacencyGraphs,
  dictionary: {
    ...zxcvbnCommon.dictionary,
    ...zxcvbnEn.dictionary,
  },
});

function extractUserContextTokens(contextInputs: string[]): string[] {
  const tokens = new Set<string>();
  for (const raw of contextInputs) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    tokens.add(trimmed);
    const cleaned = trimmed
      .replace(/^https?:\/\//i, "")
      .replace(/^www\./i, "");
    for (const part of cleaned.split(/[\s@./:_-]+/)) {
      if (part.length >= 3) {
        tokens.add(part);
      }
    }
  }
  return Array.from(tokens).slice(0, 12);
}

export function analyzePasswordStrength(
  password: string,
  contextInputs: string[] = [],
): PasswordStrengthAnalysis {
  if (!password) {
    return {
      strength: "Weak",
      strengthPct: 0,
      score: 0,
      crackTime: "instant",
      warning: "Enter a password to evaluate strength",
      suggestion: "",
    };
  }

  const userInputs = extractUserContextTokens(contextInputs);
  const res = zxcvbn.check(password, userInputs);
  const score = res.score;
  const fastSeconds = res.crackTimes.offlineFastHashingXPerSecond.seconds;

  let strength: EntryStrength;
  let strengthPct: number;

  if (score <= 1 || fastSeconds < 60) {
    strength = "Weak";
    strengthPct =
      score === 0
        ? Math.max(12, Math.min(25, Math.round(res.guessesLog10 * 4)))
        : Math.max(28, Math.min(44, Math.round(20 + res.guessesLog10 * 3)));
  } else if (score === 2 || fastSeconds < 3600) {
    strength = "Fair";
    strengthPct = Math.max(
      50,
      Math.min(68, Math.round(40 + res.guessesLog10 * 3.2)),
    );
  } else {
    strength = "Strong";
    strengthPct =
      score === 3
        ? Math.max(76, Math.min(89, Math.round(52 + res.guessesLog10 * 3.4)))
        : Math.max(92, Math.min(100, Math.round(68 + res.guessesLog10 * 2.2)));
  }

  return {
    strength,
    strengthPct,
    score,
    crackTime: res.crackTimes.offlineFastHashingXPerSecond.display,
    warning: res.feedback.warning ?? "",
    suggestion: res.feedback.suggestions[0] ?? "",
  };
}

export function isCredentialEntry(entry: VaultEntry): boolean {
  return (
    entry.entryType === "password" ||
    entry.entryType === "totp" ||
    entry.entryType === "passkey"
  );
}

export function computeReusedPasswordIds(entries: VaultEntry[]): Set<string> {
  const groups = new Map<string, string[]>();
  for (const entry of entries) {
    if (!isCredentialEntry(entry) || !entry.password) continue;
    const list = groups.get(entry.password);
    if (list) list.push(entry.id);
    else groups.set(entry.password, [entry.id]);
  }
  const reused = new Set<string>();
  for (const ids of groups.values()) {
    if (ids.length > 1) {
      for (const id of ids) reused.add(id);
    }
  }
  return reused;
}

// Pure-JS SHA-1 fallback in case WebCrypto subtle is unavailable in a non-secure context
function sha1FallbackHexUpper(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const words: number[] = [];
  for (let i = 0; i < bytes.length; i++) {
    words[i >> 2] |= bytes[i] << (24 - (i % 4) * 8);
  }
  const bitLen = bytes.length * 8;
  words[bytes.length >> 2] |= 0x80 << (24 - (bytes.length % 4) * 8);
  const totalWords = (((bytes.length + 8) >> 6) + 1) * 16;
  while (words.length < totalWords) words.push(0);
  words[totalWords - 2] = Math.floor(bitLen / 0x100000000);
  words[totalWords - 1] = bitLen >>> 0;

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;
  const w = new Array<number>(80);

  const rol = (n: number, bits: number) => (n << bits) | (n >>> (32 - bits));

  for (let i = 0; i < words.length; i += 16) {
    for (let j = 0; j < 16; j++) w[j] = words[i + j] | 0;
    for (let j = 16; j < 80; j++) {
      w[j] = rol(w[j - 3] ^ w[j - 8] ^ w[j - 14] ^ w[j - 16], 1);
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;

    for (let j = 0; j < 80; j++) {
      let f: number;
      let k: number;
      if (j < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (j < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (j < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }
      const temp = (rol(a, 5) + f + e + k + w[j]) | 0;
      e = d;
      d = c;
      c = rol(b, 30);
      b = a;
      a = temp;
    }

    h0 = (h0 + a) | 0;
    h1 = (h1 + b) | 0;
    h2 = (h2 + c) | 0;
    h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0;
  }

  return [h0, h1, h2, h3, h4]
    .map((n) => (n >>> 0).toString(16).padStart(8, "0"))
    .join("")
    .toUpperCase();
}

export async function sha1HexUpper(input: string): Promise<string> {
  if (typeof window !== "undefined" && window.crypto?.subtle) {
    const buf = await window.crypto.subtle.digest(
      "SHA-1",
      new TextEncoder().encode(input),
    );
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase();
  }
  return sha1FallbackHexUpper(input);
}

async function fetchHibpRange(prefix: string): Promise<Map<string, number>> {
  let body: string;
  const isTauri =
    typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  if (isTauri) {
    body = await invoke<string>("check_hibp_prefix", { prefix });
  } else {
    const resp = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
      headers: { "Add-Padding": "true" },
    });
    if (!resp.ok) {
      throw new Error(`Breach service returned HTTP ${resp.status}`);
    }
    body = await resp.text();
  }

  const map = new Map<string, number>();
  for (const line of body.split(/\r?\n/)) {
    const sep = line.indexOf(":");
    if (sep <= 0) continue;
    const suffix = line.slice(0, sep).trim().toUpperCase();
    const count = Number.parseInt(line.slice(sep + 1).trim(), 10);
    // HIBP Add-Padding adds fake ":0" rows; only positive counts are real breaches
    if (suffix.length === 35 && Number.isFinite(count) && count > 0) {
      map.set(suffix, count);
    }
  }
  return map;
}

export async function checkPasswordBreach(
  password: string,
  rangeCache?: Map<string, Map<string, number>>,
): Promise<BreachCheckResult> {
  if (!password) {
    return { leaked: false, count: 0 };
  }
  const fullHash = await sha1HexUpper(password);
  const prefix = fullHash.slice(0, 5);
  const suffix = fullHash.slice(5);

  let suffixMap = rangeCache?.get(prefix);
  if (!suffixMap) {
    suffixMap = await fetchHibpRange(prefix);
    rangeCache?.set(prefix, suffixMap);
  }
  const count = suffixMap.get(suffix) ?? 0;
  return { leaked: count > 0, count };
}

export async function scanVaultEntriesForBreaches(
  entries: VaultEntry[],
): Promise<{
  updatedEntries: VaultEntry[];
  checkedCount: number;
  leakedCount: number;
  scannedAt: string;
}> {
  const rangeCache = new Map<string, Map<string, number>>();
  const scannedAt = new Date().toLocaleString([], {
    month: "short",
    day: "2-digit",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

  let checkedCount = 0;
  let leakedCount = 0;
  const updatedEntries: VaultEntry[] = [];

  for (const entry of entries) {
    if (!isCredentialEntry(entry) || !entry.password) {
      updatedEntries.push(entry);
      continue;
    }

    const strengthMeta = analyzePasswordStrength(entry.password, [
      entry.name,
      entry.email,
      entry.url,
    ]);
    const breach = await checkPasswordBreach(entry.password, rangeCache);
    checkedCount += 1;
    if (breach.leaked) leakedCount += 1;

    updatedEntries.push({
      ...entry,
      strength: strengthMeta.strength,
      strengthPct: strengthMeta.strengthPct,
      leaked: breach.leaked,
      leakCount: breach.count,
      leakCheckedAt: scannedAt,
      status: breach.leaked
        ? "Leaked"
        : strengthMeta.strength === "Weak"
          ? "Weak"
          : "Clean",
    });
  }

  return {
    updatedEntries,
    checkedCount,
    leakedCount,
    scannedAt,
  };
}
