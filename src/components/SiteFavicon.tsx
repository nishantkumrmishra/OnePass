import type { NewEntryType } from "../types";

interface SiteFaviconProps {
  name: string;
  url?: string;
  entryType?: NewEntryType;
  size?: "sm" | "lg";
}

function getDomainKey(name: string, url = ""): string {
  const hay = `${name} ${url}`.toLowerCase();
  if (hay.includes("github")) return "github";
  if (hay.includes("aws") || hay.includes("amazon")) return "aws";
  if (hay.includes("figma")) return "figma";
  if (hay.includes("proton")) return "proton";
  if (hay.includes("cloudflare")) return "cloudflare";
  if (hay.includes("npm")) return "npm";
  if (hay.includes("google") || hay.includes("gmail")) return "google";
  if (hay.includes("microsoft") || hay.includes("outlook") || hay.includes("azure"))
    return "microsoft";
  if (hay.includes("apple") || hay.includes("icloud")) return "apple";
  if (hay.includes("discord")) return "discord";
  if (hay.includes("gitlab")) return "gitlab";
  if (hay.includes("stripe")) return "stripe";
  if (hay.includes("vercel")) return "vercel";
  return "generic";
}

export default function SiteFavicon({
  name,
  url = "",
  entryType = "password",
  size = "sm",
}: SiteFaviconProps) {
  const boxClass = size === "lg" ? "kv-favicon-box is-lg" : "kv-favicon-box";
  const iconDim = size === "lg" ? 22 : 18;

  if (entryType === "card") {
    return (
      <span className={boxClass} aria-hidden="true">
        <svg
          width={iconDim}
          height={iconDim}
          viewBox="0 0 20 20"
          fill="none"
          stroke="#175DDC"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <rect x="2.5" y="4.5" width="15" height="11" rx="2" />
          <path d="M2.5 8.2h15M6 12.2h3.5" />
        </svg>
      </span>
    );
  }

  if (entryType === "note") {
    return (
      <span className={boxClass} aria-hidden="true">
        <svg
          width={iconDim}
          height={iconDim}
          viewBox="0 0 20 20"
          fill="none"
          stroke="#D97706"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M5 3.5h7l3.5 3.5V16a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z" />
          <path d="M12 3.5V7h3.5M7 10.2h6M7 13.2h4" />
        </svg>
      </span>
    );
  }

  if (entryType === "key") {
    return (
      <span className={boxClass} aria-hidden="true">
        <svg
          width={iconDim}
          height={iconDim}
          viewBox="0 0 20 20"
          fill="none"
          stroke="#059669"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <rect x="3" y="4.5" width="14" height="11" rx="2" />
          <path d="m6.5 8.5 2.5 2-2.5 2M10.5 12.5h3" />
        </svg>
      </span>
    );
  }

  if (entryType === "about") {
    return (
      <span className={boxClass} aria-hidden="true">
        <svg
          width={iconDim}
          height={iconDim}
          viewBox="0 0 20 20"
          fill="none"
          stroke="#7C3AED"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="10" cy="7" r="3" />
          <path d="M4.5 16.2a5.5 5.5 0 0 1 11 0" />
        </svg>
      </span>
    );
  }

  const domain = getDomainKey(name, url);

  switch (domain) {
    case "github":
      return (
        <span className={boxClass} aria-hidden="true">
          <svg
            width={iconDim}
            height={iconDim}
            viewBox="0 0 24 24"
            fill="currentColor"
            className="kv-fav-github"
          >
            <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z" />
          </svg>
        </span>
      );

    case "aws":
      return (
        <span className={boxClass} aria-hidden="true">
          <svg width={iconDim} height={iconDim} viewBox="0 0 24 24" fill="none">
            <path
              d="M6.5 11.5 9 5.5h1.8l2.5 6h-1.6l-.5-1.3H8.6l-.5 1.3H6.5Zm2.5-2.6h1.7l-.85-2.2-.85 2.2Z"
              fill="currentColor"
            />
            <path
              d="M14 5.5h1.5l1 4.1 1-4.1h1.4l-1.7 6h-1.5L14 5.5Z"
              fill="currentColor"
            />
            <path
              d="M4.5 14.5c4.2 2.8 10.8 2.8 15 0"
              stroke="#FF9900"
              strokeWidth="2.1"
              strokeLinecap="round"
            />
            <path
              d="m17.8 13.4 2 .7-.6 2"
              stroke="#FF9900"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      );

    case "figma":
      return (
        <span className={boxClass} aria-hidden="true">
          <svg width={iconDim} height={iconDim} viewBox="0 0 24 24" fill="none">
            <path
              d="M9 3h3v6H9a3 3 0 0 1 0-6Z"
              fill="#F24E1E"
            />
            <path
              d="M12 3h3a3 3 0 0 1 0 6h-3V3Z"
              fill="#FF7262"
            />
            <path
              d="M12 9h3a3 3 0 1 1 0 6h-3V9Z"
              fill="#1ABCFE"
            />
            <path
              d="M9 9h3v6H9a3 3 0 0 1 0-6Z"
              fill="#A259FF"
            />
            <path
              d="M9 15h3v3a3 3 0 1 1-3-3Z"
              fill="#0ACF83"
            />
          </svg>
        </span>
      );

    case "proton":
      return (
        <span className={boxClass} aria-hidden="true">
          <svg width={iconDim} height={iconDim} viewBox="0 0 24 24" fill="none">
            <rect x="3.5" y="5.5" width="17" height="13" rx="2.5" fill="#6D4AFF" />
            <path
              d="m4.5 7 7.5 5.6L19.5 7"
              stroke="#FFFFFF"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      );

    case "cloudflare":
      return (
        <span className={boxClass} aria-hidden="true">
          <svg width={iconDim} height={iconDim} viewBox="0 0 24 24" fill="none">
            <path
              d="M17.2 16.8H7.1a3.4 3.4 0 0 1-.4-6.78 4.9 4.9 0 0 1 9.48-1.15A3.6 3.6 0 0 1 17.2 16.8Z"
              fill="#F38020"
            />
          </svg>
        </span>
      );

    case "npm":
      return (
        <span className={boxClass} aria-hidden="true">
          <svg width={iconDim} height={iconDim} viewBox="0 0 24 24" fill="none">
            <rect x="3" y="3" width="18" height="18" rx="3" fill="#CB3837" />
            <path
              d="M6.5 16.5v-9h11v9h-3v-6.5h-2.5v6.5h-5.5Z"
              fill="#FFFFFF"
            />
          </svg>
        </span>
      );

    case "google":
      return (
        <span className={boxClass} aria-hidden="true">
          <svg width={iconDim} height={iconDim} viewBox="0 0 24 24" fill="none">
            <path
              d="M21 12.2c0-.65-.06-1.28-.17-1.88H12v3.56h5.04a4.31 4.31 0 0 1-1.87 2.83v2.35h3.03c1.77-1.63 2.8-4.03 2.8-6.86Z"
              fill="#4285F4"
            />
            <path
              d="M12 21.3c2.53 0 4.65-.84 6.2-2.27l-3.03-2.35c-.84.56-1.91.9-3.17.9-2.44 0-4.5-1.65-5.24-3.86H3.63v2.42A9.3 9.3 0 0 0 12 21.3Z"
              fill="#34A853"
            />
            <path
              d="M6.76 13.72a5.58 5.58 0 0 1 0-3.44V7.86H3.63a9.3 9.3 0 0 0 0 8.28l3.13-2.42Z"
              fill="#FBBC05"
            />
            <path
              d="M12 6.42c1.38 0 2.61.47 3.59 1.4l2.69-2.69C16.64 3.61 14.52 2.7 12 2.7a9.3 9.3 0 0 0-8.37 5.16l3.13 2.42c.74-2.21 2.8-3.86 5.24-3.86Z"
              fill="#EA4335"
            />
          </svg>
        </span>
      );

    case "microsoft":
      return (
        <span className={boxClass} aria-hidden="true">
          <svg width={iconDim} height={iconDim} viewBox="0 0 24 24" fill="none">
            <rect x="3.5" y="3.5" width="7.8" height="7.8" fill="#F25022" />
            <rect x="12.7" y="3.5" width="7.8" height="7.8" fill="#7FBA00" />
            <rect x="3.5" y="12.7" width="7.8" height="7.8" fill="#00A4EF" />
            <rect x="12.7" y="12.7" width="7.8" height="7.8" fill="#FFB900" />
          </svg>
        </span>
      );

    case "discord":
      return (
        <span className={boxClass} aria-hidden="true">
          <svg width={iconDim} height={iconDim} viewBox="0 0 24 24" fill="#5865F2">
            <path d="M19.5 6.4a14.4 14.4 0 0 0-3.6-1.1l-.2.4a10.4 10.4 0 0 0-3.7 0l-.2-.4a14.4 14.4 0 0 0-3.6 1.1C5.9 9.8 5.3 13.1 5.6 16.4a14.6 14.6 0 0 0 4.4 2.2l.5-.8a9.2 9.2 0 0 1-1.5-.7l.4-.3a10.5 10.5 0 0 0 9.2 0l.4.3a9.2 9.2 0 0 1-1.5.7l.5.8a14.6 14.6 0 0 0 4.4-2.2c.4-3.8-.6-7.1-2.9-10ZM9.8 14.4c-.9 0-1.6-.8-1.6-1.8s.7-1.8 1.6-1.8 1.6.8 1.6 1.8-.7 1.8-1.6 1.8Zm4.4 0c-.9 0-1.6-.8-1.6-1.8s.7-1.8 1.6-1.8 1.6.8 1.6 1.8-.7 1.8-1.6 1.8Z" />
          </svg>
        </span>
      );

    default: {
      const letter = (name.trim()[0] || "W").toUpperCase();
      return (
        <span className={`${boxClass} is-fallback`} aria-hidden="true">
          {letter}
        </span>
      );
    }
  }
}
