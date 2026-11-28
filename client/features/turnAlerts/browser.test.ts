import assert from "node:assert/strict";
import { test } from "node:test";

/*
 * The page's controller as browser.ts binds it: each call holds the
 * browser's one turn alerts lock, so the tabs of a browser take turns with
 * its subscription (TURNALERTB-SOL-01).
 */

test("each call of the page's controller holds the browser's turn alerts lock", async () => {
  const asked: string[] = [];
  const locks = {
    request: (name: string, work: () => Promise<unknown>) => {
      asked.push(name);
      return work();
    },
  };
  const real = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { locks } });
  try {
    const { turnAlerts } = await import("./browser.ts");
    await turnAlerts().sync("ROOM0001");
    await turnAlerts().forget("ROOM0001");
    assert.deepEqual(asked, ["raccoon.turnAlerts", "raccoon.turnAlerts"]);
  } finally {
    if (real) Object.defineProperty(globalThis, "navigator", real);
  }
});
