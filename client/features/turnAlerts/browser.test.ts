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

test("a room where this device is signed out, has no grant or is the DM answers gone, so it leaves the enrolled list", async () => {
  const { routeFailure } = await import("./browser.ts");
  const { ApiError } = await import("../../lib/api.ts");
  for (const [status, code] of [
    [401, "no_session"],
    [403, "no_access"],
    [403, "not_a_player"],
  ] as const) {
    assert.equal(routeFailure(new ApiError(status, "", code, null)), "gone", code);
  }
  assert.equal(routeFailure(new ApiError(429, "", "rate_limited", null)), "other");
  assert.equal(routeFailure(new ApiError(404, "", "turn_alerts_off", null)), "off");
});

test("the server's 409 for an older store epoch answers epoch, carrying the session's epoch for the resend", async () => {
  const { routeError } = await import("./browser.ts");
  const { ApiError } = await import("../../lib/api.ts");
  const refused = routeError(new ApiError(409, "", "turn_alerts_epoch", null, { epoch: "00000000aabcdefgh" }));
  assert.equal(refused.why, "epoch");
  assert.equal(refused.epoch, "00000000aabcdefgh");
  const other = routeError(new ApiError(409, "", undefined, null, { error: "conflict", epoch: "00000000aabcdefgh" }));
  assert.equal(other.why, "other");
  assert.equal(other.epoch, undefined);
});
