import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import {
  covers,
  DISMISSED_KEY,
  DismissalsSync,
  forgetRoomCards,
  isDismissed,
  MAX_DISMISS_KEYS,
  MAX_DISMISS_ROOMS,
  MAX_SHOWN_ENTRIES,
  MAX_SHOWN_IDS,
  mergeDismissals,
  mergeShown,
  OPEN,
  parseDismissals,
  parseShown,
  readDismissals,
  readShown,
  rekey,
  resultMark,
  SHOWN_KEY,
  storeShown,
  TURN_MARK,
  writeDismissals,
} from "./dismissals.ts";
import { Device, Tab } from "./dismissals.testutil.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { PreviewContext } = await import("../dm/previewContext.ts");
const { changeDismissals, useDismissed } = await import("./state.ts");

/*
 * The Dismissal contract: what a kept mark hides,
 * how two tabs' writes meet under the lock, what failing storage leaves,
 * the bounds, and that "view as a player" keeps nothing on the device.
 */

const DEATH = "c:thorn|7|deathSave";
const RECHARGE = "t:dragon|7|recharge:actions:fire-breath";
const REGEN = "t:troll|7|regeneration";
const TURN = "turn|ed|1";
const ROLLED = resultMark({ state: "done", total: 6, outcome: "ready" });
const STAYS = resultMark({ state: "done", total: 2, outcome: "used" });
const STABLE = resultMark({ state: "done", total: 20, outcome: "regain" });

/** A Map-backed storage, as lib/knownRooms.test.ts uses. */
function memoryStorage(data = new Map<string, string>()) {
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
}

describe("what a kept mark hides", () => {
  test("a result is a hash: no total or outcome in plain text, the same result the same mark, another a new one", () => {
    assert.equal(resultMark(undefined), OPEN);
    assert.match(ROLLED, /^[0-9a-f]{8}$/);
    assert.equal(ROLLED, resultMark({ state: "done", total: 6, outcome: "ready" }));
    assert.notEqual(ROLLED, STAYS);
    assert.notEqual(resultMark({ state: "skipped" }), resultMark({ state: "done" }));
  });

  test("Done on a settled death save hides that result, and only that one", () => {
    const kept = new Map([[DEATH, STABLE]]);
    assert.equal(isDismissed(kept, DEATH, STABLE), true);
    assert.equal(isDismissed(kept, DEATH, resultMark({ state: "done", total: 3, outcome: "failure" })), false);
  });

  test("Dismiss on an open death save hides it while open, and its result shows (D-261222-024)", () => {
    const kept = new Map([[DEATH, OPEN]]);
    assert.equal(isDismissed(kept, DEATH, OPEN), true);
    assert.equal(isDismissed(kept, DEATH, STABLE), false);
    assert.deepEqual(rekey(kept, [{ id: DEATH, mark: STABLE }]), [[DEATH, null]], "the key no longer covers it, so it goes");
  });

  test("Dismiss on an open recharge or Regeneration hides the result that settles it, and moves on to that result's mark (D-261222-026)", () => {
    for (const id of [RECHARGE, REGEN]) {
      const kept = new Map([[id, OPEN]]);
      assert.equal(isDismissed(kept, id, ROLLED), true, id);
      assert.deepEqual(rekey(kept, [{ id, mark: ROLLED }]), [[id, ROLLED]], id);
      // Then the DM's undo reopens the prompt: the advanced key does not cover it, so it shows, and the key goes.
      const advanced = new Map([[id, ROLLED]]);
      assert.equal(isDismissed(advanced, id, OPEN), false, id);
      assert.deepEqual(rekey(advanced, [{ id, mark: OPEN }]), [[id, null]], id);
    }
  });

  test("Done on a result, then an undo that reopens the prompt: the prompt shows, for every kind", () => {
    for (const id of [DEATH, RECHARGE, REGEN]) assert.equal(isDismissed(new Map([[id, ROLLED]]), id, OPEN), false, id);
  });

  test("the same result after an undo and a roll again shows, since the undo dropped the key", () => {
    let kept: Map<string, string> = new Map([[RECHARGE, ROLLED]]);
    for (const [id, mark] of rekey(kept, [{ id: RECHARGE, mark: OPEN }])) if (mark === null) kept.delete(id);
    assert.equal(isDismissed(kept, RECHARGE, ROLLED), false);
    kept = new Map([[DEATH, STABLE]]);
    for (const [id, mark] of rekey(kept, [{ id: DEATH, mark: OPEN }])) if (mark === null) kept.delete(id);
    assert.equal(isDismissed(kept, DEATH, STABLE), false);
  });

  test("the turn card keeps its one mark, and only a covering key hides a card", () => {
    assert.equal(isDismissed(new Map([[TURN, TURN_MARK]]), TURN, TURN_MARK), true);
    assert.equal(isDismissed(new Map(), TURN, TURN_MARK), false);
    assert.equal(covers(OPEN, ROLLED, "deathSave"), false);
    assert.equal(covers(OPEN, TURN_MARK, "turn"), false);
    assert.deepEqual(rekey(new Map([[TURN, TURN_MARK]]), [{ id: TURN, mark: TURN_MARK }]), []);
  });
});

describe("one tab", () => {
  test("Done, then a reload: the card stays away", () => {
    const device = new Device();
    const tab = new Tab(device);
    tab.sync.change([[DEATH, STABLE]]);
    assert.equal(tab.sync.marks.get(DEATH), STABLE, "memory at once");
    assert.equal(device.data.get(DISMISSED_KEY), undefined, "the write waits for the lock");
    device.settle();
    tab.reload();
    assert.equal(isDismissed(tab.sync.marks, DEATH, STABLE), true);
  });

  test("another member on the same device reads none of the first one's, and its write starts the room afresh", () => {
    const device = new Device();
    const tab = new Tab(device);
    tab.sync.change([[DEATH, STABLE]]);
    device.settle();
    tab.reload("m2");
    assert.equal(tab.sync.marks.size, 0, "their cards show");
    tab.sync.change([[RECHARGE, OPEN]]);
    device.settle();
    tab.reload("m2");
    assert.deepEqual([...tab.sync.marks], [[RECHARGE, OPEN]]);
    tab.reload("m1");
    assert.equal(tab.sync.marks.size, 0);
  });

  test("storage that throws on read and write: dismissals work until the reload, and nothing throws", () => {
    const device = new Device();
    device.mode = "throws";
    const tab = new Tab(device, { locks: false });
    tab.sync.change([[DEATH, STABLE]]);
    tab.sync.heard();
    assert.equal(isDismissed(tab.sync.marks, DEATH, STABLE), true);
    tab.reload();
    assert.equal(tab.sync.marks.size, 0);
    assert.doesNotThrow(() => new DismissalsSync({ room: "r", member: "m", storage: null, locks: null }).change([[DEATH, OPEN]]));
  });

  test("storage full: the oldest other room's entry goes and the write is kept, then a write that still does not fit stays in memory", () => {
    const storage = memoryStorage();
    let stored = parseDismissals(null);
    for (const room of ["R1", "R2", "R3"]) stored = mergeDismissals(stored, room, "m1", [[`${room}|x|deathSave`, OPEN]], 1);
    writeDismissals(storage, stored, null);
    const full = storage.data.get(DISMISSED_KEY)!.length;
    // Room R3 is the newest, R1 the oldest: a write for R2 that grows the set past the limit drops R1.
    const tight = { getItem: storage.getItem, setItem: (k: string, v: string) => (v.length > full ? (() => { throw new Error("full"); })() : storage.setItem(k, v)) };
    const next = mergeDismissals(parseDismissals(storage.getItem(DISMISSED_KEY)), "R2", "m1", [[DEATH, STABLE]], 2);
    assert.equal(writeDismissals(tight, next, "R2"), true);
    const rooms = parseDismissals(storage.getItem(DISMISSED_KEY)).rooms.map((r) => r.room);
    assert.deepEqual(rooms, ["R2", "R3"]);
    assert.equal(readDismissals(storage, "R2", "m1").get(DEATH), STABLE);
    // Nothing else to drop: the write is refused and the page keeps it.
    const device = new Device();
    device.capacity = 10;
    const tab = new Tab(device, { locks: false });
    tab.sync.change([[DEATH, STABLE]]);
    assert.equal(device.data.get(DISMISSED_KEY), undefined);
    assert.deepEqual([...tab.sync.waiting], [[DEATH, STABLE]], "the change waits, so a storage event keeps it (R5-01)");
    tab.sync.heard();
    assert.equal(isDismissed(tab.sync.marks, DEATH, STABLE), true);
  });

  test("bounds: 8 rooms, 32 keys and 64 shown ids each, oldest out, and a key over 160 characters in memory only", () => {
    let stored = parseDismissals(null);
    for (let i = 0; i < MAX_DISMISS_ROOMS + 1; i++) stored = mergeDismissals(stored, `R${i}`, "m1", [[`c:a|${i}|deathSave`, OPEN]], i);
    assert.deepEqual(stored.rooms.map((r) => r.room), ["R8", "R7", "R6", "R5", "R4", "R3", "R2", "R1"], "R0, the oldest, is out");
    for (let i = 0; i < MAX_DISMISS_KEYS + 1; i++) stored = mergeDismissals(stored, "R8", "m1", [[`c:k|${i}|deathSave`, OPEN]], 100 + i);
    const keys = stored.rooms[0]!.keys;
    assert.equal(keys.length, MAX_DISMISS_KEYS);
    assert.equal(keys.includes("c:a|8|deathSave#open"), false, "the oldest key is out");
    assert.equal(keys.at(-1), `c:k|${MAX_DISMISS_KEYS}|deathSave#open`);
    let shown = parseShown(null);
    for (let i = 0; i < MAX_SHOWN_ENTRIES + 1; i++) shown = mergeShown(shown, `R${i}|dm|m1`, 5, ["a|b"]);
    assert.equal(shown.entries.length, MAX_SHOWN_ENTRIES);
    assert.equal(shown.entries.some((e) => e.key === "R0|dm|m1"), false);
    shown = mergeShown(shown, "R8|dm|m1", 5, Array.from({ length: MAX_SHOWN_IDS + 1 }, (_, i) => `m|${i}`));
    assert.equal(shown.entries[0]!.ids.length, MAX_SHOWN_IDS);
    assert.equal(shown.entries[0]!.ids.includes("a|b"), false, "the oldest ids are out");
    const long = `c:${"x".repeat(200)}|7|deathSave`;
    const device = new Device();
    const tab = new Tab(device);
    tab.sync.change([[long, OPEN], [DEATH, OPEN]]);
    device.settle();
    assert.equal(device.data.get(DISMISSED_KEY)!.includes("xxxx"), false, "never stored");
    assert.equal(isDismissed(tab.sync.marks, long, OPEN), true, "kept for the page");
    tab.sync.heard();
    assert.equal(isDismissed(tab.sync.marks, long, OPEN), true, "a storage event keeps it (R5-01)");
  });

  test("anything stored badly reads as nothing, and never throws", () => {
    for (const raw of ["", "{", "null", "[]", '{"rooms":5}', '{"rooms":[{"room":1}]}', '{"rooms":[{"room":"R","member":"m","keys":["nohash", 5, "a#"]}]}']) {
      assert.equal(readDismissals(memoryStorage(new Map([[DISMISSED_KEY, raw]])), "R", "m").size, 0, raw);
      assert.equal(parseShown(raw).entries.length, 0, raw);
    }
  });
});

describe("two tabs", () => {
  test("two tabs dismiss different cards: both stay dismissed after reloading both", () => {
    const device = new Device();
    const [a, b] = [new Tab(device), new Tab(device)];
    a.sync.change([[DEATH, STABLE]]);
    b.sync.change([[RECHARGE, OPEN]]);
    device.settle();
    for (const t of [a, b]) {
      assert.deepEqual(new Map(t.sync.marks), new Map([[DEATH, STABLE], [RECHARGE, OPEN]]), "the other tab's heard");
      t.reload();
      assert.deepEqual(new Map(t.sync.marks), new Map([[DEATH, STABLE], [RECHARGE, OPEN]]));
    }
  });

  test("both read, then both write under the lock, in either order: both keys are kept", () => {
    for (const order of [[0, 0], [1, 0]]) {
      const device = new Device();
      const [a, b] = [new Tab(device), new Tab(device)];
      a.sync.change([[DEATH, STABLE]]);
      b.sync.change([[RECHARGE, OPEN]]);
      for (const i of order) device.grant(i);
      const stored = readDismissals(device.storageFor(a), a.room, a.member);
      assert.deepEqual(new Map(stored), new Map([[DEATH, STABLE], [RECHARGE, OPEN]]), String(order));
    }
  });

  test("without locks, two tabs writing at once lose at most one dismissal, with no error", () => {
    const storage = memoryStorage();
    const before = parseDismissals(storage.getItem(DISMISSED_KEY));
    // Both read before either writes, as two tabs with no lock can.
    const a = mergeDismissals(before, "R", "m", [[DEATH, STABLE]], 1);
    const b = mergeDismissals(before, "R", "m", [[RECHARGE, OPEN]], 1);
    assert.equal(writeDismissals(storage, a, "R"), true);
    assert.equal(writeDismissals(storage, b, "R"), true);
    assert.deepEqual([...readDismissals(storage, "R", "m").keys()], [RECHARGE], "one lost, and that card shows again once");
    // One after the other, as they nearly always run, nothing is lost.
    const device = new Device();
    const [x, y] = [new Tab(device, { locks: false }), new Tab(device, { locks: false })];
    x.sync.change([[DEATH, STABLE]]);
    y.sync.change([[RECHARGE, OPEN]]);
    assert.equal(readDismissals(device.storageFor(x), x.room, x.member).size, 2);
  });

  test("tab A advances a recharge's open key, tab B still holds open, then an undo reopens the prompt: it shows in both, and no write follows the storage events", () => {
    const device = new Device();
    const [a, b] = [new Tab(device), new Tab(device)];
    a.sync.change([[RECHARGE, OPEN]]);
    device.settle();
    assert.equal(b.sync.marks.get(RECHARGE), OPEN);
    // The DM rolls: A draws the result first, advances and stores.
    a.sync.change(rekey(a.sync.marks, [{ id: RECHARGE, mark: ROLLED }]));
    device.grant();
    // The undo lands before B drew the result or heard A: B's open key covers the reopened prompt, so B changes nothing, and A drops.
    assert.deepEqual(rekey(b.sync.marks, [{ id: RECHARGE, mark: OPEN }]), []);
    a.sync.change(rekey(a.sync.marks, [{ id: RECHARGE, mark: OPEN }]));
    device.grant();
    const writes = [a.writes, b.writes, a.requests, b.requests];
    a.deliver();
    b.deliver();
    assert.deepEqual([a.writes, b.writes, a.requests, b.requests], writes, "hearing writes nothing");
    for (const t of [a, b]) assert.equal(isDismissed(t.sync.marks, RECHARGE, OPEN), false, "the prompt shows");
  });

  test("tab A closes before storing its move past an open recharge key, and B hears the open key later: B still shows the prompt an undo reopens, writing nothing for what it heard", () => {
    const device = new Device();
    const [a, b] = [new Tab(device), new Tab(device)];
    for (const t of [a, b]) t.sync.draw([{ id: RECHARGE, mark: OPEN }]);
    a.sync.change([[RECHARGE, OPEN]]);
    device.grant();
    // The DM rolls: A moves its key on, and closes before the lock is its.
    for (const t of [a, b]) t.sync.draw([{ id: RECHARGE, mark: ROLLED }]);
    a.close();
    const writes = [b.writes, b.requests];
    b.deliver();
    assert.deepEqual([b.writes, b.requests], writes);
    assert.equal(isDismissed(b.sync.marks, RECHARGE, ROLLED), true, "the result stays away");
    b.sync.draw([{ id: RECHARGE, mark: OPEN }]);
    assert.equal(isDismissed(b.sync.marks, RECHARGE, OPEN), false, "the reopened prompt shows");
    device.settle();
    assert.equal(readDismissals(device.storageFor(b), b.room, b.member).has(RECHARGE), false, "and the open key left in storage goes");
  });

  test("tab A's new Opportunity Attacks row brings the turn card back: it shows in both tabs and after a reload, and no write follows the storage events", () => {
    const device = new Device();
    const [a, b] = [new Tab(device), new Tab(device)];
    b.sync.change([[TURN, TURN_MARK]]);
    device.settle();
    assert.equal(isDismissed(a.sync.marks, TURN, TURN_MARK), true);
    a.sync.change([[TURN, null]]);
    device.grant();
    const writes = [a.writes, b.writes, b.requests];
    b.deliver();
    assert.deepEqual([a.writes, b.writes, b.requests], writes);
    for (const t of [a, b]) {
      assert.equal(isDismissed(t.sync.marks, TURN, TURN_MARK), false);
      t.reload();
      assert.equal(isDismissed(t.sync.marks, TURN, TURN_MARK), false);
    }
  });

  test("Forget in one tab while another holds keys: the room's entry stays gone", () => {
    const device = new Device();
    const [a, b] = [new Tab(device), new Tab(device)];
    a.sync.change([[DEATH, STABLE]]);
    device.settle();
    // B starts a write, then Forget runs before the lock is B's.
    b.sync.change([[RECHARGE, OPEN]]);
    // Home, in a third tab, runs Forget.
    const home = new Tab(device, { room: "HOME2345" });
    forgetRoomCards(a.room, device.storageFor(home), device.locksFor(home, {}));
    assert.equal(parseDismissals(device.data.get(DISMISSED_KEY) ?? null).rooms.length, 0, "gone at once");
    device.settle();
    assert.equal(parseDismissals(device.data.get(DISMISSED_KEY) ?? null).rooms.length, 0, "and after B's write, by the locked second pass");
    for (const t of [a, b]) assert.equal(t.sync.marks.size, 0, "both tabs heard it");
  });
});

describe("the turn card's shown rows", () => {
  test("stored per room and viewer, merged by turn, and forgotten with the room", () => {
    const storage = memoryStorage();
    storeShown(storage, null, "R|dm|m1", 4, ["a|b"]);
    storeShown(storage, null, "R|dm|m1", 4, ["a|c"]);
    storeShown(storage, null, "Q|player|p1", 9, ["x|y"]);
    assert.deepEqual([...readShown(storage, "R|dm|m1")!.ids], ["a|b", "a|c"]);
    storeShown(storage, null, "R|dm|m1", 3, ["old|row"]);
    assert.equal(readShown(storage, "R|dm|m1")!.turn, 4, "an earlier turn's write leaves the later one");
    storeShown(storage, null, "R|dm|m1", 6, ["n|1"]);
    assert.deepEqual([...readShown(storage, "R|dm|m1")!.ids], ["n|1"], "a new turn starts afresh");
    forgetRoomCards("R", storage, null);
    assert.equal(readShown(storage, "R|dm|m1"), null);
    assert.ok(readShown(storage, "Q|player|p1"), "another room's stays");
    assert.equal(storage.getItem(SHOWN_KEY)!.includes("R|dm"), false);
  });
});

describe("the hook: before the first draw, and never in a preview", () => {
  function Probe() {
    const local = useDismissed();
    return createElement("p", null, [...local.dismissed].map(([id, mark]) => `${id}#${mark}`).join(","));
  }

  async function render(opts: { preview: boolean; member?: string }) {
    const storage = memoryStorage();
    storage.setItem(DISMISSED_KEY, JSON.stringify(mergeDismissals(parseDismissals(null), "R1", "m1", [[DEATH, STABLE]], 1)));
    const page = { window: { addEventListener() {}, removeEventListener() {} }, localStorage: storage };
    const before = Object.keys(page).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
    for (const [name, value] of Object.entries(page)) Object.defineProperty(globalThis, name, { configurable: true, value });
    try {
      const scope = new RoomScope();
      const store = createStore(() => ({ view: null, you: { memberId: opts.member ?? "m1", role: "player" }, roomId: "R1", connection: "open", local: {} }));
      const probe = createElement(Probe);
      const html = renderToStaticMarkup(
        createElement(RoomProvider, {
          store: store as never,
          actions: {} as never,
          ui: {} as never,
          children: createElement(RoomScopeProvider, { scope, children: opts.preview ? createElement(PreviewContext.Provider, { value: { kind: "member" as const, memberId: "m1", name: "Pat" }, children: probe }) : probe }),
        }),
      );
      const written = storage.data.get(DISMISSED_KEY);
      changeDismissals(scope, [[RECHARGE, OPEN]]);
      // Node's own Web Locks grant on a later turn.
      await new Promise((r) => setTimeout(r, 20));
      return { html, wrote: storage.data.get(DISMISSED_KEY) !== written };
    } finally {
      for (const [name, was] of before) {
        if (was) Object.defineProperty(globalThis, name, was);
        else Reflect.deleteProperty(globalThis, name);
      }
    }
  }

  test("the first render already reads what is stored, so a dismissed card never mounts", async () => {
    const page = await render({ preview: false });
    assert.match(page.html, new RegExp(`${DEATH.replace(/\|/g, "\\|")}#${STABLE}`));
    assert.equal(page.wrote, true, "a change is stored");
  });

  test("another member reads none", async () => {
    assert.match((await render({ preview: false, member: "m2" })).html, /<p><\/p>/);
  });

  test("view as a player neither reads nor writes", async () => {
    const page = await render({ preview: true });
    assert.match(page.html, /<p><\/p>/);
    assert.equal(page.wrote, false);
  });
});
