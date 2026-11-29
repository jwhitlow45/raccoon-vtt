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
  assert.equal(routeFailure(new ApiError(429, "", "rate_limited", null)), "busy");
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

test("the server's 429 answers busy, carrying its Retry-After for the timer (LP67-LEAVE-1, BUCKET-2)", async () => {
  const { routeError } = await import("./browser.ts");
  const { ApiError } = await import("../../lib/api.ts");
  const busy = routeError(new ApiError(429, "", "rate_limited", 120_000));
  assert.equal(busy.why, "busy");
  assert.equal(busy.retryAfterMs, 120_000);
  assert.equal(routeError(new ApiError(503, "", undefined, 30_000)).retryAfterMs, null, "only a 429's wait is the timer's");
});

/** localStorage as the journal uses it, which a test can make throw, as a private mode's full or refused storage does. */
function fakeStorage() {
  const items = new Map<string, string>();
  /** `between` runs once, at the next write, before it lands, as another tab's write landing between this tab's read and its write. */
  const state = { throws: false, between: null as (() => void) | null };
  const guard = () => {
    if (state.throws) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
  };
  const interleave = () => {
    const run = state.between;
    state.between = null;
    run?.();
  };
  return {
    items,
    state,
    getItem: (key: string) => (guard(), items.get(key) ?? null),
    setItem: (key: string, value: string) => (guard(), interleave(), void items.set(key, value)),
    removeItem: (key: string) => (guard(), interleave(), void items.delete(key)),
    key: (i: number) => (guard(), [...items.keys()][i] ?? null),
    get length() {
      guard();
      return items.size;
    },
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
  // What does not parse, and a key that is not the entry's own, are both read safely.
  storage.items.set("raccoon.turnAlerts.journal.bad", "not json");
  storage.items.set("raccoon.turnAlerts.journal.x", JSON.stringify(leave("y", "ROOM0003")));
  assert.deepEqual(storageJournal(storage).load(), []);
});

/*
 * Two tabs' journals over one localStorage, where another tab's write lands
 * between this tab's read and its own write (TURNALERTB-SOL-15, SEC-05): no
 * write may drop an entry it did not commit.
 */
test("two tabs' journals adding at once keep both entries", async () => {
  const { storageJournal } = await import("./browser.ts");
  const storage = fakeStorage();
  const a = storageJournal(storage);
  const b = storageJournal(storage);
  storage.state.between = () => b.add(leave("l2", "ROOM0002"));
  a.add(leave("l1", "ROOM0001"));
  const fresh = storageJournal(storage).load().map((e) => e.id).sort();
  assert.deepEqual(fresh, ["l1", "l2"]);
});

test("an entry another tab adds while this tab removes what it committed is kept", async () => {
  const { storageJournal } = await import("./browser.ts");
  const storage = fakeStorage();
  const a = storageJournal(storage);
  const b = storageJournal(storage);
  a.add(leave("l1", "ROOM0001"));
  storage.state.between = () => b.add(leave("l2", "ROOM0002"));
  a.remove(["l1"]);
  assert.deepEqual(storageJournal(storage).load(), [leave("l2", "ROOM0002")]);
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

test("a storage that throws keeps the journal's entries in this page's memory and says the journal cannot be read, and remove still takes them", async () => {
  const { storageJournal } = await import("./browser.ts");
  const storage = fakeStorage();
  storage.state.throws = true;
  const journal = storageJournal(storage);
  journal.add(leave("l1", "ROOM0001"));
  journal.add({ id: "o1", kind: "off" });
  // Another tab's entries may be there, so unreadable is never read as none (TURNALERTB-SOL-16).
  assert.throws(() => journal.load());
  storage.state.throws = false;
  assert.deepEqual(journal.load(), [leave("l1", "ROOM0001"), { id: "o1", kind: "off" }]);
  journal.remove(["l1"]);
  assert.deepEqual(journal.load(), [{ id: "o1", kind: "off" }]);
  assert.deepEqual(storageJournal(null).load(), [], "no storage at all");
  const none = storageJournal(null);
  none.add({ id: "o2", kind: "off" });
  assert.deepEqual(none.load(), [{ id: "o2", kind: "off" }]);
});

test("a journal whose keys list but whose entry reads throw is unreadable, never one entry fewer (TURNALERTB-SOL-16)", async () => {
  const { storageJournal } = await import("./browser.ts");
  const storage = fakeStorage();
  storageJournal(storage).add({ id: "o1", kind: "off" });
  const reads = { ...storage, getItem: () => {
    throw new DOMException("The operation is insecure.", "SecurityError");
  } };
  Object.defineProperty(reads, "length", { get: () => storage.items.size });
  assert.throws(() => storageJournal(reads).load());
});

test("an entry this page removed is skipped in its later loads, though its key would not delete (TA-B-OPUS-25)", async () => {
  const { storageJournal } = await import("./browser.ts");
  const storage = fakeStorage();
  const journal = storageJournal(storage);
  journal.add({ id: "o1", kind: "off" });
  const stuck = { ...storage, removeItem: () => {
    throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
  } };
  Object.defineProperty(stuck, "length", { get: () => storage.items.size });
  const page = storageJournal(stuck);
  assert.deepEqual(page.load(), [{ id: "o1", kind: "off" }]);
  page.remove(["o1"]);
  assert.deepEqual(page.load(), [], "never committed twice by this page");
  assert.equal(storage.items.size, 1, "the key stays for other pages: the stated limit");
});

test("the revoke waits keep a key per room, which every tab reads, and remove takes only the rooms given (TA-B-OPUS-26)", async () => {
  const { storageWaits } = await import("./browser.ts");
  const storage = fakeStorage();
  const a = storageWaits(storage);
  a.add("ROOM0001");
  storage.state.between = () => storageWaits(storage).add("ROOM0002");
  a.add("ROOM0003");
  assert.deepEqual(storageWaits(storage).load().rooms.sort(), ["ROOM0001", "ROOM0002", "ROOM0003"]);
  a.remove(["ROOM0001", "ROOM0003"]);
  assert.deepEqual(storageWaits(storage).load(), { rooms: ["ROOM0002"], readable: true });
});

test("revoke waits localStorage cannot read come back as this page's own, marked unreadable, so the page counts more as possibly waiting (TURNALERTB-SOL-17)", async () => {
  const { storageWaits } = await import("./browser.ts");
  const storage = fakeStorage();
  storageWaits(storage).add("ROOM0001");
  const page = storageWaits(storage);
  storage.state.throws = true;
  page.add("ROOM0002");
  assert.deepEqual(page.load(), { rooms: ["ROOM0002"], readable: false }, "never a throw, and never read as all there is");
  storage.state.throws = false;
  assert.deepEqual(page.load().rooms.sort(), ["ROOM0001", "ROOM0002"]);
});

test("a revoke wait whose key will not delete keeps no other room's wait (TA-B-OPUS-27)", async () => {
  const { storageWaits } = await import("./browser.ts");
  const storage = fakeStorage();
  const stuck = "raccoon.turnAlerts.revokeWait.ROOM0001";
  const page = storageWaits({
    getItem: (key) => storage.getItem(key),
    setItem: (key, value) => storage.setItem(key, value),
    removeItem: (key) => {
      if (key === stuck) throw new DOMException("The operation is insecure.", "SecurityError");
      storage.removeItem(key);
    },
    key: (i) => storage.key(i),
    get length() {
      return storage.length;
    },
  });
  page.add("ROOM0001");
  page.add("ROOM0002");
  page.remove(["ROOM0001", "ROOM0002"]);
  assert.deepEqual(page.load(), { rooms: ["ROOM0001"], readable: true }, "the stuck key stays, and the notice with it");
});
