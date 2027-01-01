import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { rng } from "#shared/testutil.ts";

/*
 * Two or three tabs of one browser on one room's DM link, with the server's
 * answers, its word of a changed access and the tabs' messages to each other
 * in any order, and some answers lost. The tabs replace the link, save it,
 * sign this device out, leave the room, come back and crash. Elsewhere a
 * co-DM replaces the link or deletes the room, this browser's sign-in is
 * renewed under requests on their way, and the database is restored.
 * Once all is quiet only the room's own link may be held, by the tab that
 * made it, and it may not be lost while this device is a DM.
 */

type Module = typeof import("./newDmLink.ts");
type Message = { room: string; revision?: number };
/** `told` is the newest revision another tab has told it of. */
type Tab = { mod: Module; here: boolean; dead: boolean; told: number; ask: { served: number; lost: boolean; gone: boolean } | null };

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
    for (const ear of ears.values())
      if (ear !== this)
        onTheWay.push(() => {
          const tab = ear.owner!;
          if (tab.dead) return;
          tab.told = Math.max(tab.told, data.revision ?? 0);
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
const nowhere = { addEventListener() {}, removeEventListener() {} };
Object.assign(globalThis, { BroadcastChannel: FakeChannel, window: nowhere, document: { ...nowhere, hidden: false } });

const { api, ApiError } = await import("../../lib/api.ts");
const settled = () => new Promise<void>((done) => setImmediate(done));
let loads = 0;
const load = async (n: number) => (await import(`./newDmLink.ts?random=${n}`)) as Module;

test("whatever the tabs, a co-DM and the server do, and in whatever order word of it comes, only the room's own link is kept, and never lost", async () => {
  const seen = { overlapped: 0, kept: 0, lostMade: 0, refusedOut: 0, waited: 0, signedOut: 0, renewed: 0, restored: 0, crashed: 0 };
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
    /** The newest link that any open tab was handed. */
    let handed = 0;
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

    const requests: { serve(): void; lose(): void; renewed: boolean }[] = [];
    const answers: (() => void)[] = [];
    const words: (() => void)[] = [];
    const take = (from: (() => void)[]) => from.splice(Math.floor(random() * from.length), 1)[0]!();
    const serve = () => requests.splice(Math.floor(random() * requests.length), 1)[0]!.serve();
    const no = () => new ApiError(403, "no", "no_access", null);
    /** One request: what the server makes of it, and its answer, which may be lost either way. */
    const request = <T>(make: () => T, loss: number, served?: (lost: boolean) => void) =>
      new Promise<T>((done, fail) => {
        const lost = chance(loss);
        const lose = () => fail(new ApiError(0, "unreachable", "network", null));
        requests.push({
          renewed: false,
          lose,
          serve() {
            if (this.renewed || !server.exists || !server.dm) return void answers.push(() => fail(no()));
            if (lost && chance(0.5)) return void answers.push(lose);
            const value = make();
            served?.(lost);
            answers.push(lost ? lose : () => done(value));
          },
        });
      });
    api.listDmDevices = () => request(() => ({ devices: [], invites: [], revision: server.revision }), sound ? 0 : 0.1);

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

    const press = (tab: Tab) => {
      const ask = { served: 0, lost: false, gone: false };
      tab.ask = ask;
      const replaced = () => {
        ask.served = ++server.revision;
        owed = null;
        tell();
        return { path: `/r/${room}#dm=${ask.served}`, revision: ask.served };
      };
      const ours = (made: { path: string; revision: number }) => {
        if (tab.dead) return made;
        handed = Math.max(handed, made.revision);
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

    const landAll = async () => {
      while (answers.length > 0 || onTheWay.length > 0 || words.length > 0) {
        for (const from of [answers, onTheWay, words]) if (from.length > 0) take(from);
        await settled();
      }
    };
    /** Everything under way comes to its end. */
    const quiet = async () => {
      while (requests.length > 0 || answers.length > 0 || onTheWay.length > 0 || words.length > 0) {
        if (requests.length > 0) serve();
        await landAll();
      }
    };
    /** Each tab once more, as often as it takes for one look to be answered. */
    const allLook = async () => {
      for (let again = 0; again < (sound ? 1 : 12); again++) {
        for (const tab of tabs) look(tab);
        await quiet();
      }
    };
    /** The server is down for longer than any word takes to come, and every page connects again after it. */
    const restore = async () => {
      do {
        answers.push(...requests.splice(0).map((one) => one.lose));
        await landAll();
      } while (requests.length > 0);
      if (server.revision === 1) return;
      server.revision = 1 + Math.floor(random() * (server.revision - 1));
      owed = null;
      handed = 0;
      for (const tab of tabs) tab.told = 0;
      seen.restored++;
      await allLook();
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
      // Another tab claims DM with a link, in this room or another. What went out before is refused.
      [3, () => (requests.length > 0 && seen.renewed++, requests.forEach((one) => (one.renewed = true)))],
      // A co-DM who was let in again signs this device out, or replaces the link, as the server's admin command may.
      [1, out],
      [1, () => (server.revision++, out())],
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
      await settled();
      for (const tab of tabs) {
        const link = tab.mod.newDmLinkOf(room);
        if (link?.at === "made") assert.ok(link.revision >= tab.told, `seed ${seed}: a tab shows a link it was told is replaced`);
      }
    }

    await quiet();
    const now = () => `seed ${seed}: ${JSON.stringify({ server, held: tabs.map((tab) => [tab.here, tab.mod.newDmLinkOf(room)]) })}`;
    assert.deepEqual(faults, [], now());
    for (const tab of tabs) {
      const link = tab.mod.newDmLinkOf(room);
      if (link?.at !== "made") continue;
      assert.ok(link.revision >= handed, `${now()}: kept beside a newer one`);
      if (sound && tab.here) assert.ok(server.dm && link.revision === server.revision, `${now()}: a page in the room keeps a dead link`);
    }

    await allLook();
    const holders = tabs.filter(unsaved);
    for (const tab of holders) {
      const link = tab.mod.newDmLinkOf(room)!;
      assert.ok(server.dm && link.at === "made" && link.revision === server.revision && link.path.endsWith(`=${server.revision}`), `${now()}: one still waits, or is dead`);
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
      if (link?.at !== "refused" || !tab.here || !server.dm || !tab.ask?.lost || tab.ask.served !== server.revision) continue;
      seen.lostMade++;
      assert.match(link.why, /the new one did not reach this page/, now());
    }
  }
  for (const [what, times] of Object.entries(seen)) assert.ok(times > 5, `${what}: ${JSON.stringify(seen)}`);
});
