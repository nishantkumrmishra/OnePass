import type { EntryStrength, ExtensionEntry } from "./types";

export function isCredentialEntry(entry: ExtensionEntry): boolean {
  return entry.entryType === "password" || entry.entryType === "totp";
}

export function evaluatePasswordStrength(password: string): {
  strength: EntryStrength;
  pct: number;
} {
  if (!password) return { strength: "Weak", pct: 0 };

  let pool = 0;
  if (/[a-z]/.test(password)) pool += 26;
  if (/[A-Z]/.test(password)) pool += 26;
  if (/[0-9]/.test(password)) pool += 10;
  if (/[^a-zA-Z0-9]/.test(password)) pool += 32;

  const uniqueRatio = new Set(password).size / password.length;
  const entropy = password.length * Math.log2(Math.max(1, pool)) * Math.max(0.55, uniqueRatio);

  const hasCommonPattern =
    /^(password|123456|qwerty|admin|letmein|welcome)/i.test(password) ||
    /(.)\1{3,}/.test(password);

  if (hasCommonPattern || password.length < 10 || entropy < 48) {
    return {
      strength: "Weak",
      pct: Math.max(15, Math.min(44, Math.round((entropy / 80) * 100))),
    };
  }
  if (password.length < 14 || entropy < 72) {
    return {
      strength: "Fair",
      pct: Math.max(50, Math.min(72, Math.round((entropy / 96) * 100))),
    };
  }
  return {
    strength: "Strong",
    pct: Math.max(78, Math.min(100, Math.round((entropy / 112) * 100))),
  };
}

export function computeReusedPasswordIds(entries: ExtensionEntry[]): Set<string> {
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

export type EntryStatusBadge =
  | "Clean"
  | "Passkey"
  | "Leaked"
  | "Weak"
  | "Reused"
  | "Card"
  | "Note"
  | "SSH Key"
  | "Identity";

export function getEntryStatusBadge(
  entry: ExtensionEntry,
  reusedIds: Set<string>,
): { label: EntryStatusBadge; tone: "clean" | "danger" | "warn" | "neutral" } {
  if (entry.entryType === "passkey") return { label: "Passkey", tone: "clean" };
  if (entry.entryType === "card") return { label: "Card", tone: "neutral" };
  if (entry.entryType === "note") return { label: "Note", tone: "neutral" };
  if (entry.entryType === "key") return { label: "SSH Key", tone: "neutral" };
  if (entry.entryType === "about") return { label: "Identity", tone: "neutral" };

  if (entry.leaked) return { label: "Leaked", tone: "danger" };
  if (entry.password && evaluatePasswordStrength(entry.password).strength === "Weak") {
    return { label: "Weak", tone: "danger" };
  }
  if (reusedIds.has(entry.id)) return { label: "Reused", tone: "warn" };
  return { label: "Clean", tone: "clean" };
}

async function sha1HexUpper(input: string): Promise<string> {
  const buf = await globalThis.crypto.subtle.digest(
    "SHA-1",
    new TextEncoder().encode(input),
  );
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

async function fetchHibpRange(prefix: string): Promise<Map<string, number>> {
  const resp = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
    headers: { "Add-Padding": "true" },
  });
  if (!resp.ok) {
    throw new Error(`Breach service returned HTTP ${resp.status}`);
  }
  const body = await resp.text();
  const map = new Map<string, number>();
  for (const line of body.split(/\r?\n/)) {
    const sep = line.indexOf(":");
    if (sep <= 0) continue;
    const suffix = line.slice(0, sep).trim().toUpperCase();
    const count = Number.parseInt(line.slice(sep + 1).trim(), 10);
    if (suffix.length === 35 && Number.isFinite(count) && count > 0) {
      map.set(suffix, count);
    }
  }
  return map;
}

export async function scanEntriesForBreaches(
  entries: ExtensionEntry[],
): Promise<{ entries: ExtensionEntry[]; leakedCount: number }> {
  const rangeCache = new Map<string, Map<string, number>>();
  const updated: ExtensionEntry[] = [];
  let leakedCount = 0;

  for (const entry of entries) {
    if (!isCredentialEntry(entry) || !entry.password) {
      updated.push(entry);
      continue;
    }
    const fullHash = await sha1HexUpper(entry.password);
    const prefix = fullHash.slice(0, 5);
    const suffix = fullHash.slice(5);
    let range = rangeCache.get(prefix);
    if (!range) {
      range = await fetchHibpRange(prefix);
      rangeCache.set(prefix, range);
    }
    const count = range.get(suffix) ?? 0;
    const leaked = count > 0;
    if (leaked) leakedCount++;
    updated.push({ ...entry, leaked, leakCount: count });
  }

  return { entries: updated, leakedCount };
}
