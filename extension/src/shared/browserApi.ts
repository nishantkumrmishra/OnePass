/**
 * Cross-browser WebExtension API wrapper for Chrome (MV3) and Firefox (MV3).
 * Uses `browser` namespace when available (Firefox) and wraps `chrome` callbacks
 * cleanly when needed.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rawBrowser = (globalThis as any).browser ?? (globalThis as any).chrome;

export const NATIVE_HOST_NAME = "com.onepass.vault";

export const isFirefoxTarget =
  typeof __EXT_TARGET__ !== "undefined" && __EXT_TARGET__ === "firefox";

export function getApi(): typeof chrome {
  return rawBrowser as typeof chrome;
}

function isPromiseLike<T>(val: unknown): val is Promise<T> {
  return (
    val !== null &&
    (typeof val === "object" || typeof val === "function") &&
    typeof (val as { then?: unknown }).then === "function"
  );
}

export async function storageGet<T = Record<string, unknown>>(
  keys: string | string[] | Record<string, unknown>,
): Promise<T> {
  const api = getApi();
  return new Promise((resolve, reject) => {
    try {
      const res: unknown = api.storage.local.get(keys, (items) => {
        const err = api.runtime?.lastError;
        if (err) reject(new Error(err.message));
        else resolve(items as T);
      });
      if (isPromiseLike<T>(res)) {
        res.then(resolve, reject);
      }
    } catch (e) {
      reject(e);
    }
  });
}

export async function storageSet(items: Record<string, unknown>): Promise<void> {
  const api = getApi();
  return new Promise((resolve, reject) => {
    try {
      const res: unknown = api.storage.local.set(items, () => {
        const err = api.runtime?.lastError;
        if (err) reject(new Error(err.message));
        else resolve();
      });
      if (isPromiseLike<void>(res)) {
        res.then(resolve, reject);
      }
    } catch (e) {
      reject(e);
    }
  });
}

const ramSessionFallback = new Map<string, unknown>();

export async function sessionGet<T = Record<string, unknown>>(
  keys: string | string[],
): Promise<T> {
  const api = getApi();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sess = (api.storage as any)?.session;
  if (sess && typeof sess.get === "function") {
    return new Promise((resolve) => {
      try {
        const res: unknown = sess.get(keys, (items: Record<string, unknown>) => {
          if (api.runtime?.lastError) resolve({} as T);
          else resolve((items ?? {}) as T);
        });
        if (isPromiseLike<T>(res)) {
          res.then(resolve, () => resolve({} as T));
        }
      } catch {
        resolve({} as T);
      }
    });
  }
  const keyList = Array.isArray(keys) ? keys : [keys];
  const out: Record<string, unknown> = {};
  for (const k of keyList) {
    if (ramSessionFallback.has(k)) {
      out[k] = ramSessionFallback.get(k);
    }
  }
  return out as T;
}

export async function sessionSet(items: Record<string, unknown>): Promise<void> {
  const api = getApi();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sess = (api.storage as any)?.session;
  if (sess && typeof sess.set === "function") {
    return new Promise((resolve) => {
      try {
        const res: unknown = sess.set(items, () => resolve());
        if (isPromiseLike<void>(res)) {
          res.then(resolve, () => resolve());
        }
      } catch {
        resolve();
      }
    });
  }
  for (const [k, v] of Object.entries(items)) {
    ramSessionFallback.set(k, v);
  }
}

export async function sessionClear(): Promise<void> {
  ramSessionFallback.clear();
  const api = getApi();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sess = (api.storage as any)?.session;
  if (sess && typeof sess.clear === "function") {
    return new Promise((resolve) => {
      try {
        const res: unknown = sess.clear(() => resolve());
        if (isPromiseLike<void>(res)) {
          res.then(resolve, () => resolve());
        }
      } catch {
        resolve();
      }
    });
  }
}

export async function getOpenWindowCount(): Promise<number> {
  const api = getApi();
  if (!api.windows?.getAll) return 1;
  return new Promise((resolve) => {
    try {
      const res: unknown = api.windows.getAll({}, (wins) => {
        resolve(Array.isArray(wins) ? wins.length : 1);
      });
      if (isPromiseLike<chrome.windows.Window[]>(res)) {
        res.then(
          (wins) => resolve(Array.isArray(wins) ? wins.length : 1),
          () => resolve(1),
        );
      }
    } catch {
      resolve(1);
    }
  });
}

export async function queryActiveTab(): Promise<chrome.tabs.Tab | null> {
  const api = getApi();
  return new Promise((resolve) => {
    try {
      const res: unknown = api.tabs.query(
        { active: true, currentWindow: true },
        (tabs) => {
          resolve(tabs?.[0] ?? null);
        },
      );
      if (isPromiseLike<chrome.tabs.Tab[]>(res)) {
        res.then(
          (tabs) => resolve(tabs?.[0] ?? null),
          () => resolve(null),
        );
      }
    } catch {
      resolve(null);
    }
  });
}

export async function sendTabMessage<T = unknown>(
  tabId: number,
  message: unknown,
): Promise<T | null> {
  const api = getApi();
  return new Promise((resolve) => {
    try {
      const res: unknown = api.tabs.sendMessage(tabId, message, (resp) => {
        if (api.runtime?.lastError) {
          resolve(null);
          return;
        }
        resolve((resp as T) ?? null);
      });
      if (isPromiseLike<T>(res)) {
        res.then(
          (r) => resolve(r ?? null),
          () => resolve(null),
        );
      }
    } catch {
      resolve(null);
    }
  });
}

export async function sendRuntimeMessage<T = unknown>(
  message: unknown,
): Promise<T> {
  const api = getApi();
  return new Promise((resolve, reject) => {
    try {
      const res: unknown = api.runtime.sendMessage(message, (resp) => {
        const err = api.runtime?.lastError;
        if (err) reject(new Error(err.message));
        else resolve(resp as T);
      });
      if (isPromiseLike<T>(res)) {
        res.then(resolve, reject);
      }
    } catch (e) {
      reject(e);
    }
  });
}

export async function sendNativeRequest<T = unknown>(
  payload: object,
  hostName = NATIVE_HOST_NAME,
): Promise<T> {
  const api = getApi();
  if (!api.runtime?.sendNativeMessage) {
    throw new Error("Native messaging API is unavailable.");
  }
  return new Promise((resolve, reject) => {
    try {
      const res: unknown = api.runtime.sendNativeMessage(
        hostName,
        payload,
        (resp) => {
          const err = api.runtime?.lastError;
          if (err) reject(new Error(err.message));
          else resolve(resp as T);
        },
      );
      if (isPromiseLike<T>(res)) {
        res.then(resolve, reject);
      }
    } catch (e) {
      reject(e);
    }
  });
}

export async function setBadgeText(
  text: string,
  tabId?: number,
): Promise<void> {
  const api = getApi();
  const actionApi = api.action;
  if (!actionApi) return;
  try {
    await actionApi.setBadgeText(tabId !== undefined ? { text, tabId } : { text });
  } catch {
    /* ignore transient tab-closed errors */
  }
}

export async function setBadgeBackgroundColor(
  color: string,
  tabId?: number,
): Promise<void> {
  const api = getApi();
  const actionApi = api.action;
  if (!actionApi) return;
  try {
    await actionApi.setBadgeBackgroundColor(
      tabId !== undefined ? { color, tabId } : { color },
    );
  } catch {
    /* ignore */
  }
}
