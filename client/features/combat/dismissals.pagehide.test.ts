import assert from "node:assert/strict";
import { test } from "node:test";
import { DISMISSED_KEY, DismissalsSync, OPEN, readDismissals } from "./dismissals.ts";

/*
 * Its own file, since the page's hide listener is hooked once per page
 * load: a Done pressed just before a reload, whose lock never came, is
 * written as the page hides.
 */

test("a write still waiting for its lock is written as the page hides, once", () => {
  const hides: (() => void)[] = [];
  const before = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { addEventListener: (type: string, run: () => void) => type === "pagehide" && hides.push(run) } });
  try {
    const data = new Map<string, string>();
    let writes = 0;
    const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => (writes++, void data.set(k, v)) };
    const granted: (() => void)[] = [];
    const sync = new DismissalsSync({ room: "R", member: "m", storage, locks: { request: (_n, run) => (granted.push(run), new Promise(() => {})) } });
    sync.change([["c:x|1|deathSave", OPEN]]);
    assert.equal(data.get(DISMISSED_KEY), undefined, "the write waits for the lock");
    assert.equal(hides.length, 1);
    hides[0]!();
    assert.equal(readDismissals(storage, "R", "m").get("c:x|1|deathSave"), OPEN);
    for (const run of granted) run();
    assert.equal(writes, 1, "a lock granted after runs nothing twice");
  } finally {
    if (before) Object.defineProperty(globalThis, "window", before);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
