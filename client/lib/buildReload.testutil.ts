/** A browser tab as the page's own reload reads it (buildReload.ts): what it kept across reloads, the scripts of the page it shows, and what is pressed on it. */

import type { Presses } from "./presses.ts";

export type TabStorage = { getItem(key: string): string | null; setItem(key: string, value: string): void };

export function memoryStorage(overrides: Partial<TabStorage> = {}): TabStorage & { kept: Map<string, string> } {
  const kept = new Map<string, string>();
  return {
    kept,
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => void kept.set(key, value),
    ...overrides,
  };
}

export function useStorage(storage: TabStorage | undefined): void {
  Object.defineProperty(globalThis, "sessionStorage", { value: storage, configurable: true, writable: true });
}

/** The page the tab shows loads these module scripts, by path. */
export function useScripts(...paths: string[]): void {
  const origin = "https://table.example";
  Object.defineProperty(globalThis, "location", { value: { href: `${origin}/r/K7QH2MXA` }, configurable: true, writable: true });
  Object.defineProperty(globalThis, "document", {
    value: { querySelectorAll: (selector: string) => (selector === 'script[type="module"][src]' ? paths.map((path) => ({ src: `${origin}${path}` })) : []) },
    configurable: true,
    writable: true,
  });
}

/** Presses made by hand, whose lift is over at once. */
export function handPresses(): Presses & { press(): void; lift(): void } {
  let down = false;
  const watching = new Set<() => void>();
  return {
    down: () => down,
    watch(lifted) {
      watching.add(lifted);
      return () => void watching.delete(lifted);
    },
    press: () => void (down = true),
    lift() {
      down = false;
      for (const lifted of watching) lifted();
    },
  };
}

export function leaveTab(): void {
  for (const name of ["sessionStorage", "location", "document"]) Reflect.deleteProperty(globalThis, name);
}
