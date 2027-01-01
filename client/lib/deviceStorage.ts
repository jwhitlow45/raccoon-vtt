/**
 * What this device keeps for itself in the browser's local storage. Any
 * access may fail, as in a private window or where site data is blocked,
 * and then only a convenience is lost: what was chosen lasts until the page
 * closes. Work that must tell a refused storage from an empty one goes to
 * storage itself (features/turnAlerts/browser.ts).
 */

/** The browser's local storage, or null where the page has none or the browser refuses it. */
export function deviceStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** The text kept under `key`, or null where there is none or it cannot be read. */
export function readKey(key: string): string | null {
  try {
    return deviceStorage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

/** Keeps `text` under `key`. Says whether storage took it. */
export function writeKey(key: string, text: string): boolean {
  const storage = deviceStorage();
  if (!storage) return false;
  try {
    storage.setItem(key, text);
    return true;
  } catch {
    return false;
  }
}

/** The object of named values kept under `key`: empty with no key yet, and null where it cannot be read or is no object. */
export function readRecord(storage: Pick<Storage, "getItem"> | null, key: string): Record<string, unknown> | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (raw === null) return {};
    const value: unknown = JSON.parse(raw);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Stores one on or off beside those already stored, so a name never set keeps following its start. A name not among `names` is dropped. */
export function writeSwitch(storage: Pick<Storage, "getItem" | "setItem"> | null, key: string, names: readonly string[], name: string, on: boolean): void {
  if (!storage) return;
  const from = readRecord(storage, key) ?? {};
  const next: Record<string, boolean> = {};
  for (const n of names) {
    const value = from[n];
    if (typeof value === "boolean") next[n] = value;
  }
  next[name] = on;
  try {
    storage.setItem(key, JSON.stringify(next));
  } catch {
    // Private mode or storage full: it lasts for this Room, which is all a blocked storage allows.
  }
}
