import type { EntryStrength, VaultEntry, VaultUiPrefs } from "../types";
import { analyzePasswordStrength } from "./passwordSecurity";

export interface SiteSuggestion {
  name: string;
  url: string;
  source: "learned" | "vault" | "catalog";
}

export interface SiteSuggestionResult {
  suggestions: SiteSuggestion[];
  topPrefixMatch: SiteSuggestion | null;
  inlineRemainder: string | null;
  autoUrl: string | null;
}

export interface EmailSuggestionResult {
  primaryCompletion: string | null;
  inlineRemainder: string | null;
  chips: string[];
}

export const KNOWN_SITES: ReadonlyArray<{ name: string; url: string }> = [
  { name: "Google", url: "https://www.google.com" },
  { name: "Gmail", url: "https://mail.google.com" },
  { name: "Google Drive", url: "https://drive.google.com" },
  { name: "YouTube", url: "https://www.youtube.com" },
  { name: "GitHub", url: "https://github.com" },
  { name: "GitLab", url: "https://gitlab.com" },
  { name: "Bitbucket", url: "https://bitbucket.org" },
  { name: "Amazon", url: "https://www.amazon.com" },
  { name: "AWS Console", url: "https://console.aws.amazon.com" },
  { name: "Microsoft", url: "https://account.microsoft.com" },
  { name: "Outlook", url: "https://outlook.live.com" },
  { name: "Apple", url: "https://appleid.apple.com" },
  { name: "iCloud", url: "https://www.icloud.com" },
  { name: "Netflix", url: "https://www.netflix.com" },
  { name: "Instagram", url: "https://www.instagram.com" },
  { name: "Facebook", url: "https://www.facebook.com" },
  { name: "LinkedIn", url: "https://www.linkedin.com" },
  { name: "X", url: "https://x.com" },
  { name: "Reddit", url: "https://www.reddit.com" },
  { name: "Discord", url: "https://discord.com" },
  { name: "Spotify", url: "https://open.spotify.com" },
  { name: "ChatGPT", url: "https://chatgpt.com" },
  { name: "OpenAI", url: "https://platform.openai.com" },
  { name: "Claude", url: "https://claude.ai" },
  { name: "Cloudflare", url: "https://dash.cloudflare.com" },
  { name: "Vercel", url: "https://vercel.com" },
  { name: "Netlify", url: "https://app.netlify.com" },
  { name: "Figma", url: "https://www.figma.com" },
  { name: "Proton Mail", url: "https://account.proton.me" },
  { name: "Steam", url: "https://store.steampowered.com" },
  { name: "PayPal", url: "https://www.paypal.com" },
  { name: "Stripe", url: "https://dashboard.stripe.com" },
  { name: "Notion", url: "https://www.notion.so" },
  { name: "Slack", url: "https://slack.com" },
  { name: "Zoom", url: "https://zoom.us" },
  { name: "Dropbox", url: "https://www.dropbox.com" },
  { name: "Canva", url: "https://www.canva.com" },
  { name: "Adobe", url: "https://account.adobe.com" },
  { name: "Flipkart", url: "https://www.flipkart.com" },
  { name: "Zomato", url: "https://www.zomato.com" },
  { name: "Swiggy", url: "https://www.swiggy.com" },
  { name: "Paytm", url: "https://paytm.com" },
  { name: "PhonePe", url: "https://www.phonepe.com" },
  { name: "Zerodha", url: "https://kite.zerodha.com" },
  { name: "HDFC Bank", url: "https://netbanking.hdfcbank.com" },
  { name: "ICICI Bank", url: "https://www.icicibank.com" },
  { name: "SBI", url: "https://www.onlinesbi.sbi" },
  { name: "IRCTC", url: "https://www.irctc.co.in" },
  { name: "npm", url: "https://www.npmjs.com" },
  { name: "Docker", url: "https://hub.docker.com" },
  { name: "DigitalOcean", url: "https://cloud.digitalocean.com" },
];

const COMMON_EMAIL_DOMAINS = [
  "gmail.com",
  "outlook.com",
  "proton.me",
  "yahoo.com",
  "icloud.com",
  "hotmail.com",
];

const PLACEHOLDER_EMAILS = new Set([
  "saved credential",
  "encrypted note",
  "ssh / api key",
]);

export function normalizeSiteKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

export function normalizeSiteUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export function deriveFallbackSiteUrl(siteName: string): string {
  const trimmed = siteName.trim().toLowerCase();
  if (trimmed.length < 2) return "";
  if (trimmed.includes(" ")) return "";
  // If user already typed a domain like "google.in"
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(trimmed)) {
    return trimmed.startsWith("www.") ? `https://${trimmed}` : `https://www.${trimmed}`;
  }
  const slug = trimmed.replace(/[^a-z0-9-]/g, "");
  if (slug.length < 2) return "";
  return `https://www.${slug}.com`;
}

function titleCaseKey(key: string): string {
  return key
    .split(" ")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function subsequenceScore(query: string, target: string): number {
  if (!query || !target) return 0;
  let qi = 0;
  let consecutive = 0;
  let bestRun = 0;
  for (let ti = 0; ti < target.length && qi < query.length; ti++) {
    if (target[ti] === query[qi]) {
      qi++;
      consecutive++;
      if (consecutive > bestRun) bestRun = consecutive;
    } else {
      consecutive = 0;
    }
  }
  if (qi < query.length) return 0;
  return 20 + bestRun * 4 - (target.length - query.length) * 0.25;
}

export function getSiteSuggestions(
  rawQuery: string,
  learnedSites: Record<string, string> | undefined,
  entries: VaultEntry[],
): SiteSuggestionResult {
  const learnedMap = learnedSites ?? {};
  const byKey = new Map<string, SiteSuggestion>();

  // 1. Learned sites (highest priority for URL overrides)
  const knownNameByKey = new Map<string, string>();
  for (const k of KNOWN_SITES) {
    knownNameByKey.set(normalizeSiteKey(k.name), k.name);
  }
  for (const e of entries) {
    if (e.name.trim()) {
      knownNameByKey.set(normalizeSiteKey(e.name), e.name.trim());
    }
  }

  for (const [k, url] of Object.entries(learnedMap)) {
    const normKey = normalizeSiteKey(k);
    const cleanUrl = normalizeSiteUrl(url);
    if (!normKey || !cleanUrl) continue;
    byKey.set(normKey, {
      name: knownNameByKey.get(normKey) ?? titleCaseKey(normKey),
      url: cleanUrl,
      source: "learned",
    });
  }

  // 2. Existing vault credential entries (unless learned override exists)
  for (const e of entries) {
    if (
      e.entryType !== "password" &&
      e.entryType !== "totp" &&
      e.entryType !== "passkey"
    ) {
      continue;
    }
    const normKey = normalizeSiteKey(e.name);
    const cleanUrl = normalizeSiteUrl(e.url);
    if (!normKey || !cleanUrl || cleanUrl === "https://example.com") continue;
    if (!byKey.has(normKey)) {
      byKey.set(normKey, {
        name: e.name.trim(),
        url: cleanUrl,
        source: "vault",
      });
    }
  }

  // 3. Built-in popular catalog
  for (const item of KNOWN_SITES) {
    const normKey = normalizeSiteKey(item.name);
    if (!byKey.has(normKey)) {
      byKey.set(normKey, {
        name: item.name,
        url: item.url,
        source: "catalog",
      });
    }
  }

  const allSites = Array.from(byKey.values());
  const trimmed = rawQuery.trim();
  const q = trimmed.toLowerCase();

  if (!q) {
    const quick = allSites
      .filter((s) => s.source === "learned" || s.source === "vault")
      .slice(0, 5);
    return {
      suggestions: quick,
      topPrefixMatch: null,
      inlineRemainder: null,
      autoUrl: null,
    };
  }

  const exactMatch = byKey.get(normalizeSiteKey(trimmed)) ?? null;

  const scored: { item: SiteSuggestion; score: number }[] = [];
  for (const item of allSites) {
    const nameLower = item.name.toLowerCase();
    const urlLower = item.url.replace(/^https?:\/\/(www\.)?/, "").toLowerCase();
    const sourceBonus =
      item.source === "learned" ? 35 : item.source === "vault" ? 20 : 0;

    let matchScore = 0;
    if (nameLower === q) {
      matchScore = 200;
    } else if (nameLower.startsWith(q)) {
      matchScore = 140 - (nameLower.length - q.length) * 0.5;
    } else if (nameLower.split(/\s+/).some((w) => w.startsWith(q))) {
      matchScore = 105;
    } else if (nameLower.includes(q)) {
      matchScore = 80;
    } else if (urlLower.startsWith(q) || urlLower.includes(q)) {
      matchScore = 65;
    } else if (q.length >= 2) {
      matchScore = subsequenceScore(q, nameLower);
    }

    if (matchScore > 0) {
      scored.push({ item, score: matchScore + sourceBonus });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const suggestions = scored.slice(0, 5).map((s) => s.item);

  const topPrefixMatch =
    scored.find(
      ({ item }) =>
        item.name.toLowerCase().startsWith(q) &&
        item.name.length > rawQuery.length &&
        !rawQuery.endsWith(" "),
    )?.item ?? null;

  const inlineRemainder =
    topPrefixMatch && rawQuery.length >= 1
      ? topPrefixMatch.name.slice(rawQuery.length)
      : null;

  let autoUrl: string | null = null;
  if (exactMatch) {
    autoUrl = exactMatch.url;
  } else if (q.length >= 2 && topPrefixMatch) {
    autoUrl = topPrefixMatch.url;
  } else if (q.length >= 3) {
    const derived = deriveFallbackSiteUrl(rawQuery);
    autoUrl = derived || null;
  }

  return {
    suggestions,
    topPrefixMatch,
    inlineRemainder,
    autoUrl,
  };
}

export function getEmailSuggestions(
  rawQuery: string,
  learnedEmails: string[] | undefined,
  entries: VaultEntry[],
): EmailSuggestionResult {
  const seen = new Set<string>();
  const knownEmails: string[] = [];

  const pushEmail = (val: string) => {
    const trimmed = val.trim();
    if (!trimmed) return;
    const lower = trimmed.toLowerCase();
    if (PLACEHOLDER_EMAILS.has(lower)) return;
    if (!seen.has(lower)) {
      seen.add(lower);
      knownEmails.push(trimmed);
    }
  };

  for (const e of learnedEmails ?? []) pushEmail(e);
  for (const entry of entries) {
    if (
      entry.entryType === "password" ||
      entry.entryType === "totp" ||
      entry.entryType === "passkey"
    ) {
      pushEmail(entry.email);
    }
  }

  const query = rawQuery;
  const trimmed = query.trim();
  const q = trimmed.toLowerCase();

  if (!q) {
    return {
      primaryCompletion: knownEmails[0] ?? null,
      inlineRemainder: null,
      chips: knownEmails.slice(0, 5),
    };
  }

  const prefixMatches = knownEmails.filter(
    (email) =>
      email.toLowerCase().startsWith(q) && email.length > query.length,
  );

  const similarMatches = knownEmails.filter((email) => {
    const lower = email.toLowerCase();
    if (lower === q) return false;
    if (lower.startsWith(q)) return true;
    if (lower.includes(q)) return true;
    if (q.length >= 2 && subsequenceScore(q, lower) > 0) return true;
    return false;
  });

  // Domain suggestions when user types local@ or local@gm...
  const domainChips: string[] = [];
  let domainCompletion: string | null = null;
  let domainRemainder: string | null = null;

  const atIndex = query.indexOf("@");
  if (atIndex > 0) {
    const localPart = query.slice(0, atIndex);
    const domainPart = query.slice(atIndex + 1).toLowerCase();
    const learnedDomains = knownEmails
      .map((em) => {
        const i = em.indexOf("@");
        return i > 0 ? em.slice(i + 1).toLowerCase() : "";
      })
      .filter(Boolean);

    const allDomains = Array.from(
      new Set([...learnedDomains, ...COMMON_EMAIL_DOMAINS]),
    );
    const matchingDomains = allDomains.filter(
      (d) => d.startsWith(domainPart) && d.length > domainPart.length,
    );
    for (const d of matchingDomains.slice(0, 4)) {
      domainChips.push(`${localPart}@${d}`);
    }
    if (matchingDomains.length > 0 && prefixMatches.length === 0) {
      domainCompletion = `${localPart}@${matchingDomains[0]}`;
      domainRemainder = matchingDomains[0].slice(domainPart.length);
    }
  }

  let primaryCompletion: string | null = null;
  let inlineRemainder: string | null = null;

  if (prefixMatches.length > 0) {
    primaryCompletion = prefixMatches[0];
    inlineRemainder = prefixMatches[0].slice(query.length);
  } else if (domainCompletion && domainRemainder) {
    primaryCompletion = domainCompletion;
    inlineRemainder = domainRemainder;
  } else if (similarMatches.length > 0 && !trimmed.includes("@")) {
    // Allow Tab to accept the closest similar saved email when no prefix matched
    primaryCompletion = similarMatches[0];
  }

  const chips = Array.from(new Set([...similarMatches, ...domainChips])).slice(
    0,
    5,
  );

  return {
    primaryCompletion,
    inlineRemainder,
    chips,
  };
}

export function buildLearnedPrefs(
  prefs: VaultUiPrefs,
  params: {
    siteName?: string;
    siteUrl?: string;
    email?: string;
    folder?: string;
  },
): VaultUiPrefs {
  const nextLearnedSites = { ...(prefs.learnedSites ?? {}) };
  if (params.siteName && params.siteUrl) {
    const key = normalizeSiteKey(params.siteName);
    const url = normalizeSiteUrl(params.siteUrl);
    if (key && url && url !== "https://example.com") {
      nextLearnedSites[key] = url;
    }
  }

  const nextLearnedEmails = [...(prefs.learnedEmails ?? [])];
  if (params.email) {
    const emailTrim = params.email.trim();
    if (
      emailTrim &&
      !PLACEHOLDER_EMAILS.has(emailTrim.toLowerCase())
    ) {
      const filtered = nextLearnedEmails.filter(
        (existing) => existing.toLowerCase() !== emailTrim.toLowerCase(),
      );
      nextLearnedEmails.splice(0, nextLearnedEmails.length, emailTrim, ...filtered);
      if (nextLearnedEmails.length > 60) {
        nextLearnedEmails.length = 60;
      }
    }
  }

  const nextFolders = [...(prefs.customFolders ?? [])];
  if (params.folder) {
    const folderTrim = params.folder.trim();
    if (
      folderTrim &&
      folderTrim !== "No folder" &&
      !nextFolders.some((f) => f.toLowerCase() === folderTrim.toLowerCase())
    ) {
      nextFolders.push(folderTrim);
    }
  }

  return {
    ...prefs,
    customFolders: nextFolders,
    learnedSites: nextLearnedSites,
    learnedEmails: nextLearnedEmails,
  };
}

export function estimatePasswordStrength(
  password: string,
  contextInputs: string[] = [],
): {
  strength: EntryStrength;
  strengthPct: number;
} {
  if (!password) {
    return { strength: "Weak", strengthPct: 0 };
  }
  const analysis = analyzePasswordStrength(password, contextInputs);
  return { strength: analysis.strength, strengthPct: analysis.strengthPct };
}
