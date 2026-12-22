import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import { holds } from "#shared/propertyTestutil.ts";
import { applyChanges, DISMISSED_KEY, isDismissed, marksIn, MAX_DISMISS_KEYS, MAX_DISMISS_ROOMS, OPEN, parseDismissals, resultMark, TURN_MARK, type Marks } from "./dismissals.ts";
import { Device, Tab, type Mode } from "./dismissals.testutil.ts";

/*
 * Random sequences over one device's tabs of a room (dismissal.md 8): the
 * room's prompts settle, undo and roll again, a turn goes Next and back,
 * a tab dismisses or presses Done, reloads, opens or closes, hears another
 * tab's write or gets the lock, another member takes the device over, and
 * storage fails or fills. Each tab draws its cards after every change of
 * the room, as the page's effect does (alerts.ts useRekey). Invariants:
 *
 * - a card is hidden only by a kept key that covers what it shows,
 * - the stored set is every write's changes applied in lock order,
 * - hearing another tab's write never writes, so there is no loop and a
 *   drop holds,
 * - once every lock is granted and every write heard, every tab shows the
 *   cards the stored set (with its own unstored changes) hides, and a
 *   reload shows the same,
 * - a prompt an undo reopens shows, unless it was dismissed again or a tab
 *   that held its key closed before storing it,
 * - the bounds hold, and nothing throws.
 */

const KINDS = ["deathSave", "regeneration", "recharge:actions:breath"] as const;
type Kind = (typeof KINDS)[number];
const RESULTS = [resultMark({ state: "done", total: 20, outcome: "regain" }), resultMark({ state: "done", total: 2, outcome: "used" })];

type Step =
  | { t: "settle"; kind: number; result: number }
  | { t: "undo"; kind: number }
  | { t: "dismiss"; tab: number; kind: number }
  | { t: "turnDismiss"; tab: number }
  | { t: "newRow"; tab: number }
  | { t: "next" }
  | { t: "prev" }
  | { t: "reload"; tab: number }
  | { t: "newTab" }
  | { t: "close"; tab: number }
  | { t: "deliver"; tab: number }
  | { t: "grant"; i: number }
  | { t: "member" }
  | { t: "storage"; mode: Mode };

const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 4, arbitrary: fc.record({ t: fc.constant("settle" as const), kind: fc.nat(2), result: fc.nat(1) }) },
  { weight: 3, arbitrary: fc.record({ t: fc.constant("undo" as const), kind: fc.nat(2) }) },
  { weight: 4, arbitrary: fc.record({ t: fc.constant("dismiss" as const), tab: fc.nat(3), kind: fc.nat(2) }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant("turnDismiss" as const), tab: fc.nat(3) }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant("newRow" as const), tab: fc.nat(3) }) },
  { weight: 1, arbitrary: fc.constant({ t: "next" as const }) },
  { weight: 1, arbitrary: fc.constant({ t: "prev" as const }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant("reload" as const), tab: fc.nat(3) }) },
  { weight: 1, arbitrary: fc.constant({ t: "newTab" as const }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant("close" as const), tab: fc.nat(3) }) },
  { weight: 5, arbitrary: fc.record({ t: fc.constant("deliver" as const), tab: fc.nat(3) }) },
  { weight: 5, arbitrary: fc.record({ t: fc.constant("grant" as const), i: fc.nat(3) }) },
  { weight: 1, arbitrary: fc.constant({ t: "member" as const }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant("storage" as const), mode: fc.constantFrom<Mode>("ok", "ok", "throws", "full") }) },
);

class World {
  readonly device = new Device();
  readonly tabs: Tab[] = [];
  /** Each record's results by kind: a record keeps them through Next and Previous. */
  readonly results = new Map<number, Map<Kind, string>>();
  record = 1;
  member = "m1";
  /** What each tab's draw last saw, which its next draw changes only for a change of the room. */
  readonly seen = new Map<Tab, string>();
  /** Each tab's changes not yet stored, mirrored by card, and the stored set they lead to in lock order. */
  readonly log = new Map<Tab, Map<string, string | null>>();
  expected: { member: string; marks: Map<string, string> } | null = null;
  /** Tabs that read or heard while storage refused, which then keep their page's copy until a reload, as the contract says. */
  readonly blind = new Set<Tab>();
  /** Prompts an undo reopened that must show: by card id, false once dismissed again or once a tab closed with its key unstored. */
  readonly reopened = new Map<string, boolean>();

  readonly locks: boolean;

  constructor(locks: boolean) {
    this.locks = locks;
    this.newTab();
  }

  cards(): { id: string; mark: string }[] {
    const results = this.results.get(this.record) ?? new Map<Kind, string>();
    return [...KINDS.map((kind) => ({ id: `t:x|${this.record}|${kind}`, mark: results.get(kind) ?? OPEN })), { id: `turn|e${this.record}|1`, mark: TURN_MARK }];
  }

  shown(tab: Tab, marks: Marks = tab.sync.marks): string[] {
    return this.cards().filter((c) => !isDismissed(marks, c.id, c.mark)).map((c) => c.id);
  }

  newTab(): void {
    const tab = new Tab(this.device, { member: this.member, locks: this.locks });
    if (this.device.mode === "throws") this.blind.add(tab);
    this.watch(tab);
    this.tabs.push(tab);
    this.draw(tab);
  }

  /** Mirrors every change the tab's page makes, so the lock order's result can be checked. */
  watch(tab: Tab): void {
    const log = new Map<string, string | null>();
    this.log.set(tab, log);
    const sync = tab.sync;
    const change = sync.change.bind(sync);
    sync.change = (changes) => {
      for (const [id, mark] of changes) log.set(id, mark);
      change(changes);
    };
    // Without locks the write runs inside the change.
    if (!this.locks) {
      const inner = sync.change;
      sync.change = (changes) => {
        inner(changes);
        this.stored(tab);
      };
    }
  }

  /** After the tab held the lock: its mirrored changes are stored once its page no longer waits on them. */
  stored(tab: Tab): void {
    const log = this.log.get(tab)!;
    if (log.size === 0 || [...log.keys()].some((id) => tab.sync.waiting.has(id))) return;
    if (!this.expected || this.expected.member !== tab.member) this.expected = { member: tab.member, marks: new Map() };
    this.expected.marks = applyChanges(this.expected.marks, log);
    log.clear();
  }

  draw(tab: Tab): void {
    if (!tab.open) return;
    const cards = this.cards();
    const key = JSON.stringify(cards);
    if (this.seen.get(tab) === key) return;
    this.seen.set(tab, key);
    tab.sync.draw(cards);
  }

  drawAll(): void {
    for (const t of this.tabs) this.draw(t);
  }

  pick(i: number): Tab | null {
    const open = this.tabs.filter((t) => t.open);
    return open.length > 0 ? open[i % open.length]! : null;
  }

  reload(tab: Tab, member = tab.member): void {
    // The page's unstored writes go with it, so storage may still hold a key it had moved on or dropped.
    for (const id of this.log.get(tab)!.keys()) if (this.reopened.has(id)) this.reopened.set(id, false);
    tab.reload(member);
    if (this.device.mode === "throws") this.blind.add(tab);
    else this.blind.delete(tab);
    this.watch(tab);
    this.seen.delete(tab);
    this.draw(tab);
  }

  run(s: Step): void {
    const results = () => {
      let r = this.results.get(this.record);
      if (!r) this.results.set(this.record, (r = new Map()));
      return r;
    };
    switch (s.t) {
      case "settle": {
        const kind = KINDS[s.kind]!;
        if (!results().has(kind)) results().set(kind, RESULTS[s.result]!);
        this.drawAll();
        break;
      }
      case "undo": {
        const kind = KINDS[s.kind]!;
        if (results().delete(kind)) this.reopened.set(`t:x|${this.record}|${kind}`, true);
        this.drawAll();
        break;
      }
      case "dismiss": {
        const tab = this.pick(s.tab);
        const card = this.cards()[s.kind]!;
        if (!tab || !this.shown(tab).includes(card.id)) break;
        this.reopened.delete(card.id);
        tab.sync.change([[card.id, card.mark]]);
        break;
      }
      case "turnDismiss": {
        const tab = this.pick(s.tab);
        const card = this.cards()[3]!;
        if (tab && this.shown(tab).includes(card.id)) tab.sync.change([[card.id, TURN_MARK]]);
        break;
      }
      case "newRow": {
        // A row new to this tab brings its dismissed turn card back (alerts.ts returned).
        const tab = this.pick(s.tab);
        const id = this.cards()[3]!.id;
        if (tab && isDismissed(tab.sync.marks, id, TURN_MARK)) tab.sync.change([[id, null]]);
        break;
      }
      case "next":
        this.record++;
        this.drawAll();
        break;
      case "prev":
        if (this.record > 1) this.record--;
        this.drawAll();
        break;
      case "reload": {
        const tab = this.pick(s.tab);
        if (tab) this.reload(tab);
        break;
      }
      case "newTab":
        if (this.tabs.filter((t) => t.open).length < 4) this.newTab();
        break;
      case "close": {
        const tab = this.pick(s.tab);
        if (!tab || this.tabs.filter((t) => t.open).length < 2) break;
        for (const id of this.log.get(tab)!.keys()) if (this.reopened.has(id)) this.reopened.set(id, false);
        // A key it held open, not yet stored as moved on, may stay open in storage.
        tab.close();
        break;
      }
      case "deliver": {
        const tab = this.pick(s.tab);
        if (!tab) break;
        const before = this.tabs.map((t) => [t.writes, t.requests]);
        if (tab.events > 0 && this.device.mode === "throws") this.blind.add(tab);
        tab.deliver();
        this.draw(tab);
        assert.deepEqual(this.tabs.map((t) => [t.writes, t.requests]), before, "hearing another tab's write wrote nothing");
        break;
      }
      case "grant": {
        const tab = this.device.grant(s.i);
        if (tab) this.stored(tab);
        break;
      }
      case "member": {
        // The device continues as another member: every page loads again.
        this.member = this.member === "m1" ? "m2" : "m1";
        this.reopened.clear();
        for (const t of this.tabs) if (t.open) this.reload(t, this.member);
        break;
      }
      case "storage":
        this.device.mode = s.mode;
        break;
    }
  }

  check(): void {
    for (const t of this.tabs) {
      if (!t.open) continue;
      for (const id of this.shown(t)) assert.ok(!isDismissed(t.sync.marks, id, this.cards().find((c) => c.id === id)!.mark));
      for (const c of this.cards()) if (!this.shown(t).includes(c.id)) assert.ok(t.sync.marks.has(c.id), "hidden only by a kept key");
    }
    if (this.device.mode !== "throws") {
      const raw = this.device.data.get(DISMISSED_KEY) ?? null;
      if (raw) {
        const rooms = (JSON.parse(raw) as { rooms: { keys: string[] }[] }).rooms;
        assert.ok(rooms.length <= MAX_DISMISS_ROOMS && rooms.every((r) => r.keys.length <= MAX_DISMISS_KEYS), "bounds");
      }
      const stored = parseDismissals(raw);
      const entry = stored.rooms[0];
      const marks = entry ? marksIn(stored, entry.room, entry.member) : new Map();
      assert.deepEqual(marks, this.expected?.marks ?? new Map(), "the stored set is the changes applied in lock order");
    }
  }

  /** Every lock granted and every write heard, with storage working again. */
  quiet(): void {
    this.device.mode = "ok";
    for (let guard = 0; guard < 100 && (this.device.waiting > 0 || this.tabs.some((t) => t.open && t.events > 0)); guard++) {
      while (this.device.waiting > 0) {
        const tab = this.device.grant();
        if (tab) this.stored(tab);
      }
      for (const t of this.tabs) {
        t.deliver();
        this.draw(t);
      }
    }
    const stored = parseDismissals(this.device.data.get(DISMISSED_KEY) ?? null);
    for (const t of this.tabs) {
      if (!t.open || this.blind.has(t)) continue;
      const kept = applyChanges(marksIn(stored, t.room, t.member), t.sync.waiting);
      assert.deepEqual(this.shown(t), this.shown(t, kept), "the tab shows what is stored, with its own unstored changes");
      for (const [id, must] of this.reopened) {
        const card = this.cards().find((c) => c.id === id);
        if (must && card?.mark === OPEN) assert.ok(this.shown(t).includes(id), `the reopened ${id} shows`);
      }
      if (t.sync.waiting.size === 0) {
        const before = this.shown(t);
        this.reload(t);
        assert.deepEqual(this.shown(t), before, "a reload shows the same cards");
      }
    }
  }
}

describe("dismissals across tabs, results, undos, reloads and failing storage", () => {
  for (const locks of [true, false]) {
    test(locks ? "with Web Locks" : "without Web Locks, one tab at a time", () => {
      holds(
        fc.property(fc.array(step, { minLength: 1, maxLength: 60 }), (steps) => {
          const world = new World(locks);
          for (const s of steps) {
            world.run(s);
            world.check();
          }
          world.quiet();
          world.check();
        }),
        1500,
      );
    });
  }
});
