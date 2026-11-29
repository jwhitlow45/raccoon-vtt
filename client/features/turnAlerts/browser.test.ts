import assert from "node:assert/strict";
import { test } from "node:test";
import type { JournalEntry } from "./subscription.ts";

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
    // Node has no IndexedDB, so the store is blocked, and these two still go through the page's turn.
    await turnAlerts().reconcile();
    await turnAlerts().dropIfOff();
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

/** localStorage as the journal uses it, which a test can make throw, as a private mode's full or refused storage does. */
function fakeStorage() {
  const items = new Map<string, string>();
  const state = { throws: false };
  const guard = () => {
    if (state.throws) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
  };
  return {
    items,
    state,
    getItem: (key: string) => (guard(), items.get(key) ?? null),
    setItem: (key: string, value: string) => (guard(), void items.set(key, value)),
    removeItem: (key: string) => (guard(), void items.delete(key)),
  };
}

const leave = (id: string, roomId: string): JournalEntry => ({ id, kind: "leave", roomId });

test("the journal's entries round-trip through storage, so another tab's journal over it loads them, and remove takes only the ids it is given", async () => {
  const { storageJournal } = await import("./browser.ts");
  const storage = fakeStorage();
  const a = storageJournal(storage);
  a.add(leave("l1", "ROOM0001"));
  a.add({ id: "o1", kind: "off" });
  const b = storageJournal(storage);
  assert.deepEqual(b.load(), [leave("l1", "ROOM0001"), { id: "o1", kind: "off" }]);
  b.add(leave("l2", "ROOM0002"));
  assert.deepEqual(a.load(), [leave("l1", "ROOM0001"), { id: "o1", kind: "off" }, leave("l2", "ROOM0002")]);
  b.remove(["o1"]);
  assert.deepEqual(storageJournal(storage).load(), [leave("l1", "ROOM0001"), leave("l2", "ROOM0002")]);
  b.remove(["l1", "l2"]);
  assert.equal(storage.items.size, 0, "an empty journal leaves nothing in storage");
  // What another tab wrote and what does not parse are both read safely.
  storage.items.set("raccoon.turnAlerts.journal", "not json");
  assert.deepEqual(storageJournal(storage).load(), []);
});

test("an entry another tab's journal committed and removed does not come back from this tab's own copy, so it is never committed twice", async () => {
  const { storageJournal } = await import("./browser.ts");
  const storage = fakeStorage();
  const failedTab = storageJournal(storage);
  const healthyTab = storageJournal(storage);
  failedTab.add({ id: "o1", kind: "off" });
  assert.deepEqual(healthyTab.load(), [{ id: "o1", kind: "off" }]);
  healthyTab.remove(["o1"]);
  assert.deepEqual(failedTab.load(), [], "the Off was committed by the healthy tab, and a second commit would undo an On made since");
});

test("a storage that throws keeps the journal's entries in this page's memory, and remove still takes them", async () => {
  const { storageJournal } = await import("./browser.ts");
  const storage = fakeStorage();
  storage.state.throws = true;
  const journal = storageJournal(storage);
  journal.add(leave("l1", "ROOM0001"));
  journal.add({ id: "o1", kind: "off" });
  assert.deepEqual(journal.load(), [leave("l1", "ROOM0001"), { id: "o1", kind: "off" }]);
  journal.remove(["l1"]);
  assert.deepEqual(journal.load(), [{ id: "o1", kind: "off" }]);
  assert.deepEqual(storageJournal(null).load(), [], "no storage at all");
  const none = storageJournal(null);
  none.add({ id: "o2", kind: "off" });
  assert.deepEqual(none.load(), [{ id: "o2", kind: "off" }]);
});
