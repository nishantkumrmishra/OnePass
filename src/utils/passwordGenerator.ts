import type { GeneratorConfig, GeneratorHistoryItem } from "../types";

export const DEFAULT_GENERATOR_CONFIG: GeneratorConfig = {
  length: 36,
  upper: true,
  lower: true,
  numbers: true,
  symbols: true,
  avoidAmbiguous: false,
  minNumbers: 4,
  minSpecial: 4,
};

const SYM_POOL = "!@#$%^&*()-_=+[]{}";
const UPPER_POOL = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const LOWER_POOL = "abcdefghijklmnopqrstuvwxyz";
const NUM_POOL = "0123456789";

function stripAmbiguous(chars: string): string {
  return chars.replace(/[0Oo1lI]/g, "");
}

function secureRandomInt(max: number): number {
  if (max <= 1) return 0;
  const cryptoApi =
    typeof globalThis !== "undefined" ? globalThis.crypto : undefined;
  if (cryptoApi?.getRandomValues) {
    const buf = new Uint32Array(1);
    const limit = Math.floor(0x100000000 / max) * max;
    while (true) {
      cryptoApi.getRandomValues(buf);
      if (buf[0] < limit) {
        return buf[0] % max;
      }
    }
  }
  return Math.floor(Math.random() * max);
}

function pickRandom(pool: string): string {
  return pool[secureRandomInt(pool.length)];
}

export function normalizeGeneratorConfig(
  raw?: Partial<GeneratorConfig> | null,
): GeneratorConfig {
  const merged: GeneratorConfig = {
    length:
      typeof raw?.length === "number" && Number.isFinite(raw.length)
        ? Math.max(20, Math.min(128, Math.round(raw.length)))
        : DEFAULT_GENERATOR_CONFIG.length,
    upper: raw?.upper ?? DEFAULT_GENERATOR_CONFIG.upper,
    lower: raw?.lower ?? DEFAULT_GENERATOR_CONFIG.lower,
    numbers: raw?.numbers ?? DEFAULT_GENERATOR_CONFIG.numbers,
    symbols: raw?.symbols ?? DEFAULT_GENERATOR_CONFIG.symbols,
    avoidAmbiguous:
      raw?.avoidAmbiguous ?? DEFAULT_GENERATOR_CONFIG.avoidAmbiguous,
    minNumbers:
      typeof raw?.minNumbers === "number" && Number.isFinite(raw.minNumbers)
        ? Math.max(0, Math.min(16, Math.round(raw.minNumbers)))
        : DEFAULT_GENERATOR_CONFIG.minNumbers,
    minSpecial:
      typeof raw?.minSpecial === "number" && Number.isFinite(raw.minSpecial)
        ? Math.max(0, Math.min(16, Math.round(raw.minSpecial)))
        : DEFAULT_GENERATOR_CONFIG.minSpecial,
  };

  if (!merged.upper && !merged.lower && !merged.numbers && !merged.symbols) {
    merged.lower = true;
  }

  return merged;
}

export function generatePasswordFromConfig(
  rawConfig?: Partial<GeneratorConfig> | null,
): string {
  const opts = normalizeGeneratorConfig(rawConfig);

  let upperPool = UPPER_POOL;
  let lowerPool = LOWER_POOL;
  let numPool = NUM_POOL;
  const symPool = SYM_POOL;

  if (opts.avoidAmbiguous) {
    upperPool = stripAmbiguous(upperPool);
    lowerPool = stripAmbiguous(lowerPool);
    numPool = stripAmbiguous(numPool);
  }

  let pool = "";
  if (opts.symbols) pool += symPool;
  if (opts.upper) pool += upperPool;
  if (opts.lower) pool += lowerPool;
  if (opts.numbers) pool += numPool;
  if (!pool) pool = lowerPool;

  const chars: string[] = [];

  if (opts.numbers) {
    const count = Math.min(opts.minNumbers, opts.length);
    for (let i = 0; i < count; i++) chars.push(pickRandom(numPool));
  }
  if (opts.symbols) {
    const count = Math.min(
      opts.minSpecial,
      Math.max(0, opts.length - chars.length),
    );
    for (let i = 0; i < count; i++) chars.push(pickRandom(symPool));
  }

  while (chars.length < opts.length) {
    chars.push(pickRandom(pool));
  }

  // Cryptographically uniform Fisher-Yates shuffle
  for (let i = chars.length - 1; i > 0; i--) {
    const j = secureRandomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }

  return chars.join("");
}

export function createGeneratorHistoryItem(
  value: string,
): GeneratorHistoryItem {
  return {
    id: `gen_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    value,
    createdAt: new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }),
  };
}
