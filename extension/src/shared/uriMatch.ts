import type { ExtensionEntry, UriMatchMode } from "./types";

const MULTI_PART_TLDS = new Set([
  "co.uk",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "co.in",
  "net.in",
  "org.in",
  "com.au",
  "net.au",
  "org.au",
  "co.jp",
  "ne.jp",
  "or.jp",
  "com.br",
  "com.mx",
  "co.nz",
  "co.za",
  "com.sg",
  "com.hk",
  "com.tw",
]);

export function isHttpUrl(raw?: string): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function parseUrlSafe(raw: string): URL | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return new URL(trimmed);
  } catch {
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) && trimmed.includes(".")) {
      try {
        return new URL(`https://${trimmed}`);
      } catch {
        return null;
      }
    }
    return null;
  }
}

export function extractHostname(raw: string): string {
  const u = parseUrlSafe(raw);
  return u ? u.hostname.toLowerCase() : "";
}

export function getBaseDomain(hostname: string): string {
  const clean = hostname.toLowerCase().replace(/\.$/, "");
  if (!clean) return "";
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(clean) || clean === "localhost") {
    return clean;
  }
  const parts = clean.split(".").filter(Boolean);
  if (parts.length <= 2) return clean;
  const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
  if (MULTI_PART_TLDS.has(lastTwo) && parts.length >= 3) {
    return `${parts[parts.length - 3]}.${lastTwo}`;
  }
  return lastTwo;
}

export function isDomainBlocked(
  pageUrl: string,
  blockedDomains: string[],
): boolean {
  const host = extractHostname(pageUrl);
  if (!host) return false;
  const base = getBaseDomain(host);
  return blockedDomains.some((d) => {
    const clean = d.trim().toLowerCase();
    if (!clean) return false;
    return host === clean || base === clean || host.endsWith(`.${clean}`);
  });
}

export function matchSingleUri(
  storedUri: string,
  pageUrl: string,
  mode: Exclude<UriMatchMode, "default">,
): boolean {
  if (mode === "never") return false;
  const page = parseUrlSafe(pageUrl);
  const stored = parseUrlSafe(storedUri);
  if (!page || !stored) return false;

  if (mode === "exact") {
    return stored.href.replace(/\/$/, "") === page.href.replace(/\/$/, "");
  }

  if (mode === "startsWith") {
    return page.href.startsWith(stored.href);
  }

  const pageHost = page.hostname.toLowerCase();
  const storedHost = stored.hostname.toLowerCase();

  if (mode === "host") {
    const pagePort = page.port || (page.protocol === "https:" ? "443" : "80");
    const storedPort =
      stored.port || (stored.protocol === "https:" ? "443" : "80");
    return pageHost === storedHost && pagePort === storedPort;
  }

  // "base" (default)
  const pageBase = getBaseDomain(pageHost);
  const storedBase = getBaseDomain(storedHost);
  if (!pageBase || !storedBase) return false;
  return pageBase === storedBase;
}

export function matchEntryToUrl(
  entry: ExtensionEntry,
  pageUrl: string,
  defaultMode: Exclude<UriMatchMode, "default">,
): boolean {
  if (entry.entryType !== "password" && entry.entryType !== "totp") {
    return false;
  }

  const effectiveMode: Exclude<UriMatchMode, "default"> =
    !entry.uriMatch || entry.uriMatch === "default"
      ? defaultMode
      : entry.uriMatch;

  if (effectiveMode === "never") return false;

  const uris = [entry.url, ...(entry.additionalUrls ?? [])].filter(
    (u) => typeof u === "string" && u.trim().length > 0,
  );
  return uris.some((uri) => matchSingleUri(uri, pageUrl, effectiveMode));
}

export function deriveSiteName(rawUrl: string): string {
  const host = extractHostname(rawUrl);
  if (!host) return "Website";
  const base = getBaseDomain(host);
  const label = base.split(".")[0] || host;
  return label.charAt(0).toUpperCase() + label.slice(1);
}
