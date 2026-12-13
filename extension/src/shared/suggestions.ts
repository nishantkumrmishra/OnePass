import type { ExtensionEntry } from "./types";
import { deriveSiteName, extractHostname, getBaseDomain, isHttpUrl } from "./uriMatch";

export interface KnownSiteItem {
  name: string;
  url: string;
}

export const KNOWN_SITES: ReadonlyArray<KnownSiteItem> = [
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

function buildSitePool(entries: ExtensionEntry[]): KnownSiteItem[] {
  const byKey = new Map<string, KnownSiteItem>();
  for (const e of entries) {
    const cleanName = e.name.trim();
    const cleanUrl = e.url.trim();
    if (!cleanName || !cleanUrl) continue;
    const normalized = /^https?:\/\//i.test(cleanUrl)
      ? cleanUrl
      : `https://${cleanUrl}`;
    const key = cleanName.toLowerCase();
    if (!byKey.has(key)) {
      byKey.set(key, { name: cleanName, url: normalized });
    }
  }
  for (const k of KNOWN_SITES) {
    const key = k.name.toLowerCase();
    if (!byKey.has(key)) {
      byKey.set(key, k);
    }
  }
  return Array.from(byKey.values());
}

export function deriveActiveTabSite(
  rawUrl: string,
  entries: ExtensionEntry[] = [],
): { name: string; url: string } | null {
  if (!isHttpUrl(rawUrl)) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  const base = getBaseDomain(host);

  const exactHostEntry = entries.find(
    (e) => e.url && extractHostname(e.url) === host && e.name.trim(),
  );
  if (exactHostEntry) {
    return { name: exactHostEntry.name.trim(), url: parsed.origin };
  }

  const exactKnown = KNOWN_SITES.find((s) => extractHostname(s.url) === host);
  if (exactKnown) {
    return { name: exactKnown.name, url: parsed.origin };
  }

  const baseKnown = KNOWN_SITES.find(
    (s) => getBaseDomain(extractHostname(s.url)) === base,
  );
  return {
    name: baseKnown?.name ?? deriveSiteName(rawUrl),
    url: parsed.origin,
  };
}

function deriveFallbackSiteUrl(siteName: string): string {
  const trimmed = siteName.trim().toLowerCase();
  if (trimmed.length < 2 || trimmed.includes(" ")) return "";
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(trimmed)) {
    return trimmed.startsWith("www.") ? `https://${trimmed}` : `https://www.${trimmed}`;
  }
  const slug = trimmed.replace(/[^a-z0-9-]/g, "");
  if (slug.length < 2) return "";
  return `https://www.${slug}.com`;
}

export interface InlineSiteSuggestion {
  topMatch: KnownSiteItem | null;
  inlineRemainder: string | null;
  autoUrl: string | null;
}

export function getSiteNameSuggestion(
  rawQuery: string,
  entries: ExtensionEntry[],
): InlineSiteSuggestion {
  const pool = buildSitePool(entries);
  const q = rawQuery.trim().toLowerCase();
  if (!q) {
    return { topMatch: null, inlineRemainder: null, autoUrl: null };
  }

  const exact = pool.find((s) => s.name.toLowerCase() === q) ?? null;

  let topMatch: KnownSiteItem | null = null;
  if (!rawQuery.endsWith(" ")) {
    topMatch =
      pool.find(
        (s) =>
          s.name.toLowerCase().startsWith(q) && s.name.length > rawQuery.length,
      ) ?? null;

    if (!topMatch) {
      topMatch =
        pool.find((s) => {
          const hostNoWww = extractHostname(s.url).replace(/^www\./, "");
          return hostNoWww.startsWith(q) && hostNoWww.length > q.length;
        }) ?? null;
    }
  }

  let inlineRemainder: string | null = null;
  if (topMatch) {
    if (topMatch.name.toLowerCase().startsWith(q)) {
      inlineRemainder = topMatch.name.slice(rawQuery.length);
    } else {
      const hostNoWww = extractHostname(topMatch.url).replace(/^www\./, "");
      if (hostNoWww.startsWith(q)) {
        inlineRemainder = hostNoWww.slice(q.length);
      }
    }
  }

  let autoUrl: string | null = null;
  if (exact) {
    autoUrl = exact.url;
  } else if (q.length >= 2 && topMatch) {
    autoUrl = topMatch.url;
  } else if (q.length >= 3) {
    autoUrl = deriveFallbackSiteUrl(rawQuery) || null;
  }

  return { topMatch, inlineRemainder, autoUrl };
}

export interface InlineUrlSuggestion {
  completedUrl: string;
  inlineRemainder: string | null;
  siteName?: string;
}

export function getUrlSuggestion(
  rawInput: string,
  entries: ExtensionEntry[],
): InlineUrlSuggestion | null {
  if (!rawInput || rawInput.endsWith(" ")) return null;
  const lower = rawInput.toLowerCase();
  if (lower === "https://" || lower === "http://") return null;

  const hasScheme = /^https?:\/\//i.test(rawInput);
  const typedBody = hasScheme ? rawInput.replace(/^https?:\/\//i, "") : rawInput;
  const typedLower = typedBody.toLowerCase();
  if (typedLower.length < 2 || typedLower.includes("/")) return null;

  const pool = buildSitePool(entries);
  for (const item of pool) {
    const fullHost = extractHostname(item.url);
    const bareHost = fullHost.replace(/^www\./, "");
    const candidateHost = typedLower.startsWith("www.") ? fullHost : bareHost;
    if (
      candidateHost.startsWith(typedLower) &&
      candidateHost.length > typedLower.length
    ) {
      return {
        completedUrl: item.url,
        inlineRemainder: candidateHost.slice(typedBody.length),
        siteName: item.name,
      };
    }
  }

  // Helpful `.com` completion when user types e.g. "google." or "mysite."
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)*\.$/i.test(typedLower)) {
    return {
      completedUrl: `${hasScheme ? rawInput.slice(0, rawInput.indexOf("://") + 3) : "https://"}${typedBody}com`,
      inlineRemainder: "com",
    };
  }

  return null;
}

export interface InlineEmailSuggestion {
  completedEmail: string;
  inlineRemainder: string;
}

export function getEmailSuggestion(
  rawEmail: string,
  entries: ExtensionEntry[],
): InlineEmailSuggestion | null {
  if (!rawEmail || rawEmail.endsWith(" ")) return null;
  const q = rawEmail.toLowerCase();

  const knownEmails: string[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const em = entry.email.trim();
    if (em && !seen.has(em.toLowerCase())) {
      seen.add(em.toLowerCase());
      knownEmails.push(em);
    }
  }

  const prefixMatch = knownEmails.find(
    (em) => em.toLowerCase().startsWith(q) && em.length > rawEmail.length,
  );
  if (prefixMatch) {
    return {
      completedEmail: prefixMatch,
      inlineRemainder: prefixMatch.slice(rawEmail.length),
    };
  }

  const atIdx = rawEmail.indexOf("@");
  if (atIdx > 0) {
    const local = rawEmail.slice(0, atIdx);
    const domQuery = rawEmail.slice(atIdx + 1).toLowerCase();
    const learnedDomains = knownEmails
      .map((em) => {
        const i = em.indexOf("@");
        return i > 0 ? em.slice(i + 1).toLowerCase() : "";
      })
      .filter(Boolean);
    const domains = Array.from(new Set([...learnedDomains, ...COMMON_EMAIL_DOMAINS]));
    const domMatch = domains.find(
      (d) => d.startsWith(domQuery) && d.length > domQuery.length,
    );
    if (domMatch) {
      return {
        completedEmail: `${local}@${domMatch}`,
        inlineRemainder: domMatch.slice(domQuery.length),
      };
    }
  }

  return null;
}
