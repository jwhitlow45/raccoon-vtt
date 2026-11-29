import assert from "node:assert/strict";
import { test } from "node:test";
import { blockedStore, draw, emptyState, indexedDbStore, newEpoch, recordsOf, stateOf, StoreUnavailable, type IntentState, type StoreStatus } from "./store.ts";
import { sharedStore } from "./storeTesting.ts";

/*
 * The store in IndexedDB (store.ts) through the fake IndexedDB every tab of
 * a browser shares (storeTesting.ts): how it opens, how it fails closed, and
 * what it never does, which is to queue or replay a write.
 */

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const held = () => {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => (release = resolve));
  return { promise, release };
};
const unavailable = (status: StoreStatus) => (err: unknown) => err instanceof StoreUnavailable && err.status === status;
const tapOn = (s: IntentState) => void (s.switch = { on: true, seq: draw(s), tap: "t1", done: true });

/** An IndexedDB whose first `failures` opens error, and whose later ones give a connection that only opens, as a test of the open needs. */
function erroringFactory(failures: number) {
  const counted = { opens: 0 };
  const factory = {
    open() {
      const attempt = ++counted.opens;
      const req = { result: null as unknown, error: null as unknown, onsuccess: null as (() => void) | null, onerror: null as (() => void) | null, onupgradeneeded: null as (() => void) | null, onblocked: null as (() => void) | null };
      queueMicrotask(() => {
        if (attempt <= failures) return req.onerror?.();
        req.result = { close: () => undefined, onclose: null, onversionchange: null };
        req.onsuccess?.();
      });
      return req;
    },
  };
  return { counted, factory: factory as unknown as IDBFactory };
}

test("epochs compare as text in the order they were made, and one made above another's passes it whatever the clock reads", () => {
  const a = newEpoch(undefined, 1_764_360_000_000);
  const b = newEpoch(undefined, 1_764_360_000_001);
  assert.ok(a < b);
  assert.match(a, /^[0-9a-z]{9}[0-9a-z]{8}$/);
  // A clock stepped back a day: the epoch made above the server's still passes it.
  const mended = newEpoch(b, 1_764_273_600_000);
  assert.ok(mended > b);
  assert.notEqual(newEpoch(undefined, 5), newEpoch(undefined, 5), "two in one millisecond still differ");
});

test("a state survives its records, its fresh flag included, and records that do not parse are skipped", () => {
  const s = emptyState("e1");
  s.switch = { on: true, seq: draw(s), tap: "t1", done: true };
  s.rooms.set("ROOM0001", { open: true, seq: draw(s), row: "https://fcm.googleapis.com/fcm/send/x" });
  s.rooms.set("ROOM0002", { open: false, seq: draw(s), row: "" });
  s.endpoint = { stored: "https://fcm.googleapis.com/fcm/send/x", adopted: "https://fcm.googleapis.com/fcm/send/x", gen: draw(s) };
  s.dropped = ["https://fcm.googleapis.com/fcm/send/old"];
  const records = (state: IntentState) => [...recordsOf(state)].map(([key, value]) => ({ key, value: JSON.parse(value) as unknown }));
  assert.deepEqual(stateOf(records(s), () => "never"), s);
  const fresh = emptyState("e2", true);
  assert.deepEqual(stateOf(records(fresh), () => "never"), fresh);
  const broken = [...records(s), { key: "room:BAD", value: { open: "yes" } }, { key: "switch", value: null }];
  const read = stateOf(broken, () => "never");
  assert.equal(read.rooms.has("BAD"), false);
  assert.equal(read.switch, null);
});

test("an object store with no meta record reads as a fresh store under a new epoch, as one whose records the browser cleared", () => {
  const state = stateOf([{ key: "switch", value: { on: true, seq: 4, tap: "t", done: true } }], () => "made");
  assert.deepEqual(state, emptyState("made", true));
  assert.deepEqual(stateOf([], () => "empty"), emptyState("empty", true));
});

test("a store opens loading and then ready, and its listeners hear the change", async () => {
  const db = sharedStore();
  const store = db.tab();
  const seen: StoreStatus[] = [];
  store.watch((now) => void seen.push(now));
  assert.equal(store.status(), "loading");
  assert.equal(await store.settled(), "ready");
  assert.equal(store.status(), "ready");
  assert.deepEqual(seen, ["ready"]);
  await store.update(tapOn);
  assert.equal(db.now().switch?.on, true);
});

test("nothing begins while the store loads: a write asked for then is refused at once and none waits for the open, and a read waits for it", async () => {
  const db = sharedStore();
  const opening = held();
  const store = db.tab({ opened: opening.promise });
  await assert.rejects(store.update(tapOn), unavailable("loading"));
  assert.equal(db.pending(), 0, "nothing queued");
  const read = store.read();
  opening.release();
  assert.equal(await store.settled(), "ready");
  assert.equal((await read).switch, null);
  await tick();
  assert.equal(db.now().switch, null, "the refused write never lands");
});

test("an open that errors twice blocks the store for the page, one that errors once opens at the second try, and an open that throws counts as an error", async () => {
  const twice = erroringFactory(Infinity);
  const blocked = indexedDbStore(twice.factory);
  assert.equal(await blocked.settled(), "blocked");
  assert.equal(twice.counted.opens, 2);
  await assert.rejects(blocked.update(tapOn), unavailable("blocked"));
  await assert.rejects(blocked.read(), unavailable("blocked"));
  blocked.retry();
  assert.equal(blocked.status(), "blocked", "for the page's life");
  const once = erroringFactory(1);
  assert.equal(await indexedDbStore(once.factory).settled(), "ready");
  assert.equal(once.counted.opens, 2);
  const throwing = {
    open: () => {
      throw new DOMException("denied", "SecurityError");
    },
  } as unknown as IDBFactory;
  assert.equal(await indexedDbStore(throwing).settled(), "blocked");
  assert.equal(await sharedStore().tab({ blocked: true }).settled(), "blocked");
});

test("a store with no IndexedDB at all refuses every transaction and is blocked", async () => {
  const store = blockedStore();
  assert.equal(store.status(), "blocked");
  assert.equal(await store.settled(), "blocked");
  await assert.rejects(store.update(tapOn), unavailable("blocked"));
  await assert.rejects(store.read(), unavailable("blocked"));
});

test("an open that takes too long is failed, retry opens it again with the status left failed, and retry does nothing to a store that is not failed (LP67-FAILED-3)", async () => {
  const db = sharedStore();
  const opening = held();
  const store = db.tab({ opened: opening.promise, openTimeoutMs: 20 });
  assert.equal(await store.settled(), "failed");
  await assert.rejects(store.update(tapOn), unavailable("failed"));
  const seen: StoreStatus[] = [];
  store.watch((now) => void seen.push(now));
  const retried = store.retry();
  assert.equal(store.status(), "failed", "the failed line stays while it opens");
  assert.equal(await store.settled(), "failed", "nothing waits on the open to read the status");
  assert.equal(store.retry(), retried, "a second retry joins the open under way");
  opening.release();
  assert.equal(await retried, "ready");
  assert.deepEqual(seen, ["ready"], "never loading");
  await store.update(tapOn);
  assert.equal(db.now().switch?.on, true);
  assert.equal(await store.retry(), "ready");
});

test("a write whose transaction fails is refused and never replayed, and the store opens again, loading then ready", async () => {
  const db = sharedStore();
  const store = db.tab();
  await store.settled();
  const seen: StoreStatus[] = [];
  store.watch((now) => void seen.push(now));
  db.failNext(1);
  await assert.rejects(store.update(tapOn), (err: unknown) => err instanceof StoreUnavailable);
  assert.equal(await store.settled(), "ready");
  assert.deepEqual(seen, ["loading", "ready"]);
  await tick();
  assert.equal(db.pending(), 0);
  assert.equal(db.now().switch, null);
  assert.equal((await store.read()).switch, null, "not replayed after the reopen");
  // The next write, asked for once it opened, lands.
  await store.update(tapOn);
  assert.equal(db.now().switch?.on, true);
});

test("a read whose transaction fails is read once more once the store opens again, and only once", async () => {
  const db = sharedStore();
  const store = db.tab();
  await store.settled();
  await store.update(tapOn);
  db.failNext(1);
  assert.equal((await store.read()).switch?.on, true);
  db.failNext(2);
  await assert.rejects(store.read(), (err: unknown) => err instanceof StoreUnavailable);
  assert.equal(await store.settled(), "ready");
});

test("a change that throws is the caller's to hear, and the store stays ready with nothing written", async () => {
  const db = sharedStore();
  const store = db.tab();
  await store.settled();
  await assert.rejects(
    store.update((s) => {
      tapOn(s);
      throw new Error("no");
    }),
    /no/,
  );
  assert.equal(store.status(), "ready");
  assert.equal(db.now().switch, null);
});

test("a store IndexedDB made empty is fresh until a write clears it, and after an eviction the new store is fresh again under a new epoch", async () => {
  const db = sharedStore();
  const store = db.tab();
  await store.settled();
  assert.equal((await store.read()).fresh, true);
  await store.update((s) => {
    s.fresh = false;
    tapOn(s);
  });
  const before = await store.read();
  assert.equal(before.fresh, false);
  db.evict();
  assert.equal(store.status(), "loading", "the browser closed the connection");
  assert.equal(await store.settled(), "ready");
  const after = await store.read();
  assert.equal(after.fresh, true);
  assert.notEqual(after.epoch, before.epoch);
  assert.deepEqual([after.counter, after.switch], [0, null]);
});

test("a storage that stops answering after the store opened leaves it failed rather than blocked, and it opens again once storage answers", async () => {
  const db = sharedStore();
  const store = db.tab();
  await store.settled();
  db.breakAll();
  await assert.rejects(store.update(tapOn), (err: unknown) => err instanceof StoreUnavailable);
  assert.equal(await store.settled(), "failed");
  db.heal();
  assert.equal(await store.retry(), "ready");
  assert.equal(db.now().switch, null);
});
