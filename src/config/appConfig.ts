import type { NavItemMeta } from "../types";

export const APP_CONFIG = {
  brandPrefix: "One",
  brandAccent: "",
  brandSuffix: "Pass",
  brandName: "OnePass",
  version: "0.1.0",
  tagline: "Local-first Windows Fluent Password Manager UI",
  vaultPath: "~/OnePass/vault.onepass",
  vaultDir: "~/OnePass",
  searchPlaceholder: "Search saved passwords, emails, or sites...",
} as const;

export const NAV_ITEMS: NavItemMeta[] = [
  {
    id: "home",
    label: "Home",
    subtitle: "Local vault health, reuse audit, 2FA coverage, and backups.",
    icon: "home",
    keywords: "home overview security health leaked reused 2fa backup",
  },
  {
    id: "passwords",
    label: "Passwords",
    subtitle:
      "Click any entry to inspect on the right, or right-click for quick actions.",
    icon: "passwords",
    keywords:
      "passwords vault logins totp cards notes keys addresses entries",
  },
  {
    id: "security",
    label: "Security",
    subtitle: "",
    icon: "security",
    keywords: "security audit health",
  },
  {
    id: "generate",
    label: "Generate",
    subtitle:
      "Choose password length and character sets.",
    icon: "generate",
    keywords: "generate password generator symbols length random",
  },
];
