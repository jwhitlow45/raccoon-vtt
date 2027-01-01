import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { rng } from "#shared/testutil.ts";

/*
 * Two or three tabs of one browser on one room's DM link, with the server's
 * answers, its word of a changed access and the tabs' messages to each other
 * in any order, and some answers lost. The tabs replace the link, save it,
 * sign this device out, leave the room, come back and crash. Elsewhere a
 * co-DM replaces the link or deletes the room, another tab's claim renews
 * this browser's sign-in, whose new cookie comes some time after the old one
 * ended, and the database is restored, with answers and messages from before
 * it still on their way.
 * Once all is quiet only the room's own link may be held, by the tab that
 * made it, and it may not be lost while this device is a DM. A tab that got
 * none says so, and never to replace a link that another tab was handed.
 * At every moment in between, a working link that a tab was handed and nobody
 * has saved can be read there.
 */

type Module = typeof import("./newDmLink.ts");
type Message = { room: string; revision?: number };
/** A replacement: the link the server made for it, whether the answer is lost, whether the DM gave it up, and whether the database still holds it. */
type Ask = { served: number; lost: boolean; gone: boolean; stands: boolean };
/** `told` is the newest revision another tab has told it of, of a link the database holds. */
type Tab = { mod: Module; here: boolean; dead: boolean; told: number; ask: Ask | null };

/** Messages on their way, each to one tab, until a test lets them land. */
const onTheWay: (() => void)[] = [];
/** The tab that runs, whose locks and channel go as it does. */
let running: Tab | null = null;
const inTab = <T>(tab: Tab, run: () => T): T => {
  running = tab;
  try {
    return run();
  } finally {
    running = null;
  }
};

/** Each module's own channel. A later round's tab takes the module over with it. */
const ears = new Map<Module, FakeChannel>();
class FakeChannel {
  onmessage: ((e: { data: Message }) => void) | null = null;
  owner = running;
  constructor() {
    ears.set(running!.mod, this);
  }
  postMessage(data: Message) {
    if (this.owner?.dead) return;
    assert.deepEqual(Object.keys(data).filter((key) => key !== "room" && key !== "revision"), [], "never the link");
    const ask = this.owner!.ask;
    for (const ear of ears.values())
      if (ear !== this)
        onTheWay.push(() => {
          const tab = ear.owner!;
          if (tab.dead) return;
          if (ask?.stands && ask.served === data.revision) tab.told = Math.max(tab.told, data.revision);
          ear.onmessage?.({ data });
        });
  }
}

type Lock = { name: string; shared: boolean; owner: Tab | null; run(): void };
/** The browser's locks: first come, first served, and a tab that goes leaves none behind. */
const locks = {
  held: [] as Lock[],
  waiting: [] as Lock[],
  free: (lock: Lock) => locks.held.every((other) => other.name !== lock.name || (other.shared && lock.shared)),
  next() {
    const lock = locks.waiting[0];
    if (!lock || !locks.free(lock)) return;
    locks.held.push(locks.waiting.shift()!);
    lock.run();
    locks.next();
  },
  request: (name: string, how: { mode?: string; ifAvailable?: boolean }, work: (lock: object | null) => unknown) =>
    new Promise((done, fail) => {
      const lock: Lock = {
        name,
        shared: how.mode === "shared",
        owner: running,
        run: () =>
          void Promise.resolve({})
            .then(work)
            .finally(() => {
              locks.held = locks.held.filter((other) => other !== lock);
              locks.next();
            })
            .then(done, fail),
      };
      if (how.ifAvailable && (locks.waiting.length > 0 || !locks.free(lock))) return void Promise.resolve(null).then(work).then(done, fail);
      locks.waiting.push(lock);
      locks.next();
    }),
  query: async () => ({ held: locks.held.map(({ name }) => ({ name })), pending: [] }),
  drop(tab: Tab) {
    locks.held = locks.held.filter((lock) => lock.owner !== tab);
    locks.waiting = locks.waiting.filter((lock) => lock.owner !== tab);
    locks.next();
  },
};
Object.defineProperty(globalThis, "navigator", { configurable: true, value: { locks } });
/** What the pages wait for by the clock, until a test lets it pass. */
const timers: (() => void)[] = [];
const nowhere = { addEventListener() {}, removeEventListener() {} };
Object.assign(globalThis, { BroadcastChannel: FakeChannel, window: nowhere, document: { ...nowhere, hidden: false } });

const { api, ApiError } = await import("../../lib/api.ts");
Object.assign(globalThis, { setTimeout: (run: () => void) => timers.push(run) });
const settled = () => new Promise<void>((done) => setImmediate(done));
let loads = 0;
const load = async (n: number) => (await import(`./newDmLink.ts?random=${n}`)) as Module;

test("whatever the tabs, a co-DM and the server do, and in whatever order word of it comes, only the room's own link is kept, and never lost", async () => {
  const seen = { overlapped: 0, kept: 0, lostMade: 0, madeElsewhere: 0, refusedOut: 0, waited: 0, signedOut: 0, renewed: 0, restored: 0, late: 0, doubted: 0, crashed: 0 };
  const mods = await Promise.all([0, 1, 2].map(() => load(loads++)));
  for (let seed = 1; seed <= Number(process.env["DM_LINK_SEEDS"] ?? 600); seed++) {
    const random = rng(seed);
    const pick = <T>(from: readonly T[]) => from[Math.floor(random() * from.length)]!;
    const chance = (p: number) => random() < p;
    const room = `r${seed}`;
    /** In every second round each list is answered at once, so a page in the room needs no second look. */
    const sound = chance(0.5);
    const server = { exists: true, dm: true, revision: 1 };
    /** The newest link, while a tab that has been handed it still wants it. */
    let owed: { tab: Tab; revision: number } | null = null;
    /** The links that open tabs were handed and the database still holds. */
    const handed = new Set<number>();
    /** The numbers that two links of this round had, one of them before a restore. */
    const used = new Set<number>();
    let highest = 1;
    let restored = false;
    const nextLink = () => {
      if (++server.revision <= highest) used.add(server.revision);
      highest = Math.max(highest, server.revision);
      return server.revision;
    };
    /** Whether the browser still sends the sign-in that another tab's claim has ended. */
    let renewing = false;
    const faults: string[] = [];

    const open = (mod: Module): Tab => {
      const tab: Tab = { mod, here: true, dead: false, told: 0, ask: null };
      const ear = ears.get(mod);
      if (ear) ear.owner = tab;
      else inTab(tab, () => void mod.lookForDmLink(room));
      return tab;
    };
    const tabs = mods.slice(0, 2 + Math.floor(random() * 2)).map(open);
    const unsaved = (tab: Tab) => ["asked", "made"].includes(tab.mod.newDmLinkOf(room)?.at ?? "");

    const requests: { serve(): void; lose(): void; ended: boolean }[] = [];
    const answers: (() => void)[] = [];
    /** The answers of a replacement or a sign-out, which end with their connection as the server goes down, and how each does. */
    const ends = new Map<() => void, () => void>();
    const words: (() => void)[] = [];
    const take = (from: (() => void)[]) => from.splice(Math.floor(random() * from.length), 1)[0]!();
    const serve = () => requests.splice(Math.floor(random() * requests.length), 1)[0]!.serve();
    const no = () => new ApiError(403, "no", "no_access", null);
    const notSignedIn = () => new ApiError(401, "no", "no_session", null);
    /** One request: what the server makes of it, and its answer, which may be lost either way. */
    const request = <T>(make: () => T, loss: number, served?: (lost: boolean) => void, signedOut = no) =>
      new Promise<T>((done, fail) => {
        const lost = chance(loss);
        const lose = () => fail(new ApiError(0, "unreachable", "network", null));
        const answer = (land: () => void) => {
          if (signedOut === no) ends.set(land, lose);
          answers.push(land);
        };
        requests.push({
          ended: renewing,
          lose,
          serve() {
            if (this.ended) return answer(() => fail(signedOut()));
            if (!server.exists || !server.dm) return answer(() => fail(no()));
            if (lost && chance(0.5)) return answer(lose);
            const value = make();
            served?.(lost);
            answer(lost ? lose : () => done(value));
          },
        });
      });
    api.listDmDevices = () => request(() => ({ devices: [], invites: [], revision: server.revision }), sound ? 0 : 0.1, undefined, notSignedIn);

    /** What a tab does as its room page hears of a change or it comes to the front. The Members page is open where the room is. */
    const look = (tab: Tab) => {
      if (tab.dead) return;
      inTab(tab, () => {
        tab.mod.lookAtDmLinks();
        if (tab.here) void tab.mod.readDmDevices(room).catch(() => undefined);
      });
    };
    const tell = () => {
      for (const tab of tabs) if (tab.here) words.push(() => look(tab));
    };
    const out = () => {
      server.dm = false;
      owed = null;
      tell();
    };

    const asks: Ask[] = [];
    const press = (tab: Tab) => {
      const ask: Ask = { served: 0, lost: false, gone: false, stands: true };
      tab.ask = ask;
      asks.push(ask);
      const replaced = () => {
        ask.served = nextLink();
        owed = null;
        tell();
        return { path: `/r/${room}#dm=${ask.served}`, revision: ask.served };
      };
      const ours = (made: { path: string; revision: number }) => {
        if (tab.dead || !ask.stands) return made;
        handed.add(made.revision);
        if (!ask.gone && made.revision === server.revision && server.dm && server.exists) owed = { tab, revision: made.revision };
        return made;
      };
      // A tab that is gone by then sends nothing.
      const send = () => (tab.dead ? new Promise<never>(() => {}) : request(replaced, 0.25, (lost) => (ask.lost = lost)).then(ours));
      void inTab(tab, () => tab.mod.replaceDmLink(room, send, () => "error"));
    };
    const signOut = (tab: Tab) => {
      let went = false;
      const go = () => {
        went = true;
        return request(() => {
          // A browser ends the requests of a tab that closes, and its lock with them.
          if (tab.dead) return;
          for (const other of tabs) if (unsaved(other) && !other.ask!.gone && !other.ask!.lost && other.ask!.served === server.revision) faults.push("signed out under a new link");
          seen.signedOut++;
          out();
        }, 0.1);
      };
      void inTab(tab, () => tab.mod.signOutUnlessDmLink(room, go)).then(
        () => void (went || seen.refusedOut++),
        () => undefined,
      );
    };
    const save = (tab: Tab) => {
      tab.mod.forgetDmLink(room);
      if (tab.ask) tab.ask.gone = true;
      if (owed?.tab === tab) owed = null;
    };
    const crash = async (tab: Tab) => {
      seen.crashed++;
      tab.dead = true;
      locks.drop(tab);
      if (owed?.tab === tab) owed = null;
      const next = await load(loads++);
      ears.delete(tab.mod);
      mods[mods.indexOf(tab.mod)] = next;
      tabs[tabs.indexOf(tab)] = open(next);
    };

    /** Everything under way comes to its end, the new sign-in included. */
    const quiet = async () => {
      renewing = false;
      while (requests.length + answers.length + onTheWay.length + words.length + timers.length > 0) {
        if (requests.length > 0) serve();
        for (const from of [answers, onTheWay, words, timers]) if (from.length > 0) take(from);
        await settled();
      }
    };
    /** Each tab once more, as often as it takes for one look to be answered. */
    const allLook = async () => {
      for (let again = 0; again < (sound ? 1 : 12); again++) {
        for (const tab of tabs) look(tab);
        await quiet();
      }
    };
    /** The server is down for a while, which ends every request, and every page connects again and looks after it. A list or a word from before it may still come later. */
    const restore = async () => {
      if (server.revision === 1) return;
      for (const one of requests.splice(0)) one.lose();
      const lists: (() => void)[] = [];
      server.revision = 1 + Math.floor(random() * (server.revision - 1));
      owed = null;
      for (const made of handed) if (made > server.revision) handed.delete(made);
      for (const ask of asks) ask.stands &&= ask.served <= server.revision;
      for (const tab of tabs) tab.told = Math.min(tab.told, server.revision);
      seen.restored++;
      restored = true;
      for (const land of answers.splice(0)) ends.has(land) ? ends.get(land)!() : lists.push(land);
      const late = [[answers, lists], [onTheWay, onTheWay.splice(0)]] as const;
      for (const [, held] of late) seen.late += held.length;
      await allLook();
      for (const [from, held] of late) from.push(...held);
    };

    const all: [weight: number, act: (tab: Tab) => void | Promise<void>][] = [
      [30, () => void (requests.length > 0 && serve())],
      [20, () => void (answers.length > 0 && take(answers))],
      [15, () => void (onTheWay.length > 0 && take(onTheWay))],
      [15, () => void (words.length > 0 && take(words))],
      // A new link stands where the button was, until it is saved.
      [20, (tab) => void (tab.here && !unsaved(tab) && press(tab))],
      [8, (tab) => void (tab.here && signOut(tab))],
      [6, (tab) => void (tab.mod.newDmLinkOf(room)?.at === "made" && save(tab))],
      // Leave anyway, while the server makes it.
      [1, save],
      [6, (tab) => ((tab.here = !tab.here), tab.here ? look(tab) : undefined)],
      [3, look],
      [2, crash],
      [6, () => void (timers.length > 0 && take(timers))],
      // Another tab claims DM with a link, in this room or another. What went out before is refused, and what goes out before the new sign-in is in.
      [3, () => void (!sound && (seen.renewed++, (renewing = true), requests.forEach((one) => (one.ended = true))))],
      [5, () => void (renewing = false)],
      // A co-DM who was let in again signs this device out, or replaces the link, as the server's admin command may.
      [1, out],
      [1, () => (nextLink(), out())],
      [3, () => void (server.dm = server.exists)],
      [0.3, () => ((server.exists = false), out())],
      [0.7, restore],
    ];
    // In some rounds the tabs replace the link and nothing else happens, so many replacements meet.
    const acts = chance(0.3) ? all.slice(0, 5) : all;
    const weights = acts.reduce((sum, [weight]) => sum + weight, 0);
    for (let steps = 10 + Math.floor(random() * 60); steps > 0; steps--) {
      let at = random() * weights;
      await acts.find(([weight]) => (at -= weight) < 0)![1](pick(tabs));
      if (answers.length > 1) seen.overlapped++;
      if (locks.waiting.length > 0) seen.waited++;
      if (tabs.some((tab) => tab.mod.isDmLinkInDoubt(room))) seen.doubted++;
      await settled();
      for (const tab of tabs) {
        const link = tab.mod.newDmLinkOf(room);
        const due = owed as { tab: Tab; revision: number } | null;
        if (due?.tab === tab) assert.ok(link?.at === "made" && link.revision === due.revision, `seed ${seed}: a working link can't be read`);
        if (link?.at === "made" && !tab.mod.isDmLinkInDoubt(room)) assert.ok(link.revision >= tab.told, `seed ${seed}: a tab shows a link it was told is replaced`);
      }
    }

    await quiet();
    const now = () => `seed ${seed}: ${JSON.stringify({ server, held: tabs.map((tab) => [tab.here, tab.mod.newDmLinkOf(room)]) })}`;
    assert.deepEqual(faults, [], now());
    for (const tab of tabs) {
      const link = tab.mod.newDmLinkOf(room);
      if (sound && !restored) assert.ok(!tab.mod.isDmLinkInDoubt(room), `${now()}: a doubt that nobody looked into`);
      // Before any restore the newest number is the newest word.
      if (sound && tab.here && server.dm && highest === server.revision && !used.has(highest) && link?.at === "refused" && /That one is the room's now/.test(link.why)) assert.ok(handed.has(server.revision), `${now()}: an older word has the last say`);
      if (link?.at !== "made") continue;
      if (!tab.mod.isDmLinkInDoubt(room)) assert.ok(link.revision >= Math.max(0, ...handed), `${now()}: kept beside a newer one`);
      if (sound && tab.here) assert.ok(server.dm && link.revision === server.revision, `${now()}: a page in the room keeps a dead link`);
    }

    await allLook();
    const holders = tabs.filter(unsaved);
    for (const tab of holders) {
      const link = tab.mod.newDmLinkOf(room)!;
      assert.ok(server.dm && link.at === "made" && !tab.mod.isDmLinkInDoubt(room) && link.revision === server.revision && link.path.endsWith(`=${server.revision}`), `${now()}: one still waits, or is dead`);
    }
    assert.ok(holders.length <= 1, now());
    const due = owed as { tab: Tab } | null;
    if (due) {
      seen.kept++;
      assert.equal(holders[0], due.tab, `${now()}: the link is lost`);
    }
    assert.deepEqual(locks.held.filter((lock) => lock.name.endsWith(`.${room}`)).map((lock) => tabs.indexOf(lock.owner!)), holders.map((tab) => tabs.indexOf(tab)), `${now()}: the lock`);
    for (const tab of tabs) {
      const link = tab.mod.newDmLinkOf(room);
      // A restored server counts from before, and words that go by a number may then mean another link with it.
      if (link?.at !== "refused" || !server.dm || used.has(server.revision)) continue;
      if (tab.ask?.lost && tab.ask.served === server.revision) {
        seen.lostMade++;
        assert.match(link.why, /the new one did not reach this page/, now());
      }
      if (/did not reach this page/.test(link.why)) assert.ok(!handed.has(server.revision), `${now()}: says to replace a link that another tab was handed`);
      if (/That one is the room's now/.test(link.why)) {
        seen.madeElsewhere++;
        assert.ok(handed.has(server.revision), `${now()}: no tab was handed the room's link`);
      }
    }
  }
  for (const [what, times] of Object.entries(seen)) assert.ok(times > 5, `${what}: ${JSON.stringify(seen)}`);
});
