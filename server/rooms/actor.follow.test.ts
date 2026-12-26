import assert from "node:assert/strict";
import { describe, test, type TestContext } from "node:test";
import { uuidv7 } from "#shared/ids.ts";
import { createInitialState } from "#shared/initial.ts";
import type { Member, RoomState } from "#shared/model.ts";
import type { EphEvent, Op, ServerMessage } from "#shared/protocol.ts";
import { member, scene, token } from "#shared/testutil.ts";
import { RoomActor, type ActorDeps } from "./actor.ts";
import { SnapshotBudget } from "./budgets.ts";
import { Connection } from "./connection.ts";
import type { RoomGateway } from "./gateway.ts";
import { STANDING_CLOCK, StoredRoomDb, until } from "./undoScopeTesting.ts";

/*
 * A player who arrives while Follow me is on (design 7.6): the room keeps
 * the last focus a DM's device sent on a floor players see, and sends it to
 * that player's socket alone, after its first snapshot, through the checks a
 * live one passes.
 *
 * The table: Tower, where the players are, with its Ground floor and a
 * closed Roof, and a Vault no player is on. Ana has a hidden creature on the
 * Roof, so she holds it. Bree owns nothing, so she holds what is open.
 */

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
/** Room for every snapshot a test asks for. */
const NO_LIMIT = { sessionCount: 1e9, sessionBytes: 1e15, ipCount: 1e9, ipBytes: 1e15 };

type Floor = "ground" | "roof" | "vault";
type Focus = { sceneId: string; x: number };

function tower() {
  const dm = member(uuidv7(), "dm");
  const otherDm = member(uuidv7(), "dm");
  const ana = member(uuidv7());
  const bree = member(uuidv7());
  const state: RoomState = createInitialState({ roomName: "Follow", dm });
  for (const m of [otherDm, ana, bree]) state.members[m.id] = m;
  const ground = state.meta.playerSceneId!;
  const main = state.scenes[ground]!;
  state.scenes[ground] = { ...main, floor: { of: ground, level: 0, name: "Ground floor", height: 10 } };
  state.scenes.roof = scene("roof", { name: main.name, floor: { of: ground, level: 1, name: "Roof", height: 10 } });
  state.scenes.vault = scene("vault", { order: 9 });
  state.tokens.scout = token("scout", { sceneId: "roof", kind: "pc", ownerIds: [ana.id], visibility: "dm", x: 4, y: 4 });
  state.meta.view = { follow: true, blackout: false };
  const id = (floor: Floor) => (floor === "ground" ? ground : floor);
  return { state, dm, otherDm, ana, bree, id };
}

type Seat = { conn: Connection; sent: ServerMessage[]; clientId: string; n: number };
type SeatOptions = { session?: string; clientId?: string; as?: "display" | { previewOf: Member } };

/** A room on the standing number clock, where a frame routes as it arrives, or on a clock of the test's own (`now`), where one waits for its tick. */
async function table(t: TestContext, opts: { budget?: SnapshotBudget; now?: () => number } = {}) {
  const f = tower();
  const db = new StoredRoomDb(f.state);
  const now = opts.now;
  const deps: ActorDeps = {
    pool: db.pool(),
    info: { roomId: "FOLLOWME", pinned: false, createdIp: null, readOnly: false },
    log: quiet,
    budget: opts.budget ?? new SnapshotBudget(NO_LIMIT, now),
    gateway: {} as RoomGateway,
    options: { batchMs: now ? 20 : 1, snapshotIdleMs: 60_000, grantRecheckMs: 60_000, standingClock: true, ...(now ? { now, numberClock: null, previewSweepMs: null } : { numberClock: STANDING_CLOCK }) },
  };
  const actor = await RoomActor.load(deps);
  assert.ok(actor);
  const stop = async () => {
    t.mock.timers.reset();
    db.beforeCommit = undefined;
    await actor.shutdown({ code: 1012, snapshot: false });
  };
  t.after(stop);

  const seat = (who: Member, o: SeatOptions = {}): Seat => {
    const sent: ServerMessage[] = [];
    const socket = { readyState: 1, OPEN: 1, CONNECTING: 0, send: (text: string) => sent.push(JSON.parse(text) as ServerMessage), close() {}, terminate() {} };
    const as = o.as === "display" ? { display: true } : o.as ? { previewOf: o.as.previewOf.id } : {};
    const grant = { sessionId: o.session ?? uuidv7(), roomId: "FOLLOWME", memberId: who.id, role: who.kind === "dm" ? ("dm" as const) : ("player" as const), ...as };
    const conn = new Connection(socket as never, grant, "203.0.113.7", now ? { now } : {});
    actor.attach(conn);
    return { conn, sent, clientId: o.clientId ?? "page", n: 0 };
  };
  const hello = (s: Seat) => actor.hello(s.conn, { clientId: s.clientId, resumeFrom: 1 });
  /** A socket opened and answered with its snapshot. What follows a snapshot is sent in the same turn, so it is here too. */
  const arrive = async (who: Member, o: SeatOptions = {}): Promise<Seat> => {
    const s = seat(who, o);
    await hello(s);
    await until(() => s.sent.find((m) => m.t === "snapshot"), "snapshot");
    return s;
  };
  /** The socket layer's close, as ws.ts runs it. */
  const close = (s: Seat): void => {
    s.conn.closed = true;
    s.conn.clearTimers();
    actor.detach(s.conn);
  };
  /** An op, once the room has taken it. */
  const run = async (s: Seat, op: Op): Promise<void> => {
    const n = ++s.n;
    await actor.op(s.conn, n, op);
    const ev = await until(() => s.sent.find((m): m is Extract<ServerMessage, { t: "ev" }> => m.t === "ev" && (m.acks?.includes(n) === true || m.rejects?.some((r) => r.n === n) === true)), `an answer to ${op.t}`);
    assert.deepEqual(ev.rejects ?? [], [], op.t);
  };
  const look = (s: Seat, floor: Floor, x: number): void => actor.ephemeral(s.conn, { sceneId: f.id(floor), e: focusAt(x) });
  return { ...f, actor, db, stop, seat, hello, arrive, close, run, look };
}

const focusAt = (x: number): Extract<EphEvent, { k: "focus" }> => ({ k: "focus", x, y: 2, zoom: 1.5 });
/** The focus frames a socket was sent, in order. */
const got = (s: Seat): Focus[] => s.sent.flatMap((m) => (m.t === "eph" && m.e.k === "focus" ? [{ sceneId: m.sceneId, x: m.e.x }] : []));
const xs = (s: Seat): number[] => got(s).map((g) => g.x);

describe("a player who arrives while Follow me is on", () => {
  test("gets the DM's last focus once, whole, after its first snapshot, and nothing after a later one", async (t) => {
    const r = await table(t);
    const dm = await r.arrive(r.dm);
    r.look(dm, "ground", 5);
    r.look(dm, "ground", 7);
    const bree = await r.arrive(r.bree);
    assert.deepEqual(bree.sent.filter((m) => m.t === "eph"), [{ t: "eph", from: r.dm.id, sceneId: r.id("ground"), e: focusAt(7) }], "the newest alone, as a live one comes");
    const kinds = bree.sent.map((m) => m.t);
    assert.deepEqual(kinds.slice(kinds.indexOf("snapshot")), ["snapshot", "history", "presence", "eph"], "after the snapshot and what goes with it");
    // Her socket asks again, as after a resync, and her map stays where she put it.
    bree.sent.length = 0;
    r.actor.scene(bree.conn);
    await r.hello(bree);
    await until(() => bree.sent.find((m) => m.t === "snapshot"), "a second snapshot");
    assert.deepEqual(got(bree), []);
  });

  test("the first snapshot alone counts, though it had no focus to follow it", async (t) => {
    const r = await table(t);
    const bree = await r.arrive(r.bree);
    const dm = await r.arrive(r.dm);
    r.look(dm, "ground", 5);
    assert.deepEqual(xs(bree), [5], "live");
    r.actor.scene(bree.conn);
    await r.hello(bree);
    await until(() => (bree.sent.filter((m) => m.t === "snapshot").length === 2 ? true : undefined), "a second snapshot");
    assert.deepEqual(xs(bree), [5]);
  });

  test("only a player's own device is caught up: not a table display, a View as preview or another DM, and nobody already here hears of it", async (t) => {
    const r = await table(t);
    const dm = await r.arrive(r.dm);
    const ana = await r.arrive(r.ana);
    const wall = await r.arrive(member(uuidv7()), { as: "display" });
    const view = await r.arrive(r.dm, { as: { previewOf: r.bree } });
    r.look(dm, "ground", 5);
    const here = [dm, ana, wall, view];
    assert.deepEqual(here.map(xs), [[], [5], [5], [5]], "each is sent it live, but the DM who sent it");
    for (const s of here) s.sent.length = 0;
    const late = {
      bree: await r.arrive(r.bree),
      second: await r.arrive(r.ana),
      wall: await r.arrive(member(uuidv7()), { as: "display" }),
      view: await r.arrive(r.dm, { as: { previewOf: r.bree } }),
      sameDm: await r.arrive(r.dm),
      otherDm: await r.arrive(r.otherDm),
    };
    assert.deepEqual(Object.fromEntries(Object.entries(late).map(([name, s]) => [name, xs(s)])), { bree: [5], second: [5], wall: [], view: [], sameDm: [], otherDm: [] });
    assert.deepEqual(here.map(xs), [[], [], [], []], "an arrival moves nobody else's map, her own other device's included");
  });

  test("a new socket that says hello while the player's old one is open gets it", async (t) => {
    const r = await table(t);
    const dm = await r.arrive(r.dm);
    r.look(dm, "ground", 5);
    const session = uuidv7();
    const old = await r.arrive(r.bree, { session });
    const next = await r.arrive(r.bree, { session });
    assert.equal(old.conn.closed, true, "the new socket took its place");
    assert.deepEqual([xs(old), xs(next)], [[5], [5]]);
  });

  test("a snapshot that waits for the budget is followed by it, and the wait is not", async (t) => {
    const r = await table(t, { budget: new SnapshotBudget({ windowMs: 250, sessionCount: 1 }) });
    const dm = await r.arrive(r.dm);
    r.look(dm, "ground", 5);
    const session = uuidv7();
    await r.arrive(r.bree, { session, clientId: "a" });
    const late = r.seat(r.bree, { session, clientId: "b" });
    await r.hello(late);
    await until(() => late.sent.find((m) => m.t === "wait"), "a wait");
    assert.deepEqual(xs(late), []);
    await until(() => late.sent.find((m) => m.t === "snapshot"), "the snapshot");
    const kinds = late.sent.map((m) => m.t);
    assert.ok(kinds.indexOf("wait") < kinds.indexOf("snapshot") && kinds.indexOf("snapshot") < kinds.indexOf("eph"), kinds.join(","));
    assert.deepEqual(xs(late), [5]);
  });
});

describe("what an arrival is never told", () => {
  test("a closed floor: a DM who looks at one replaces nothing, and even a player who holds it lands where the others were sent", async (t) => {
    const r = await table(t);
    const dm = await r.arrive(r.dm);
    const ana = await r.arrive(r.ana);
    const bree = await r.arrive(r.bree);
    r.look(dm, "ground", 5);
    r.look(dm, "roof", 6);
    assert.deepEqual([xs(ana), xs(bree)], [[5, 6], [5]], "live, the Roof reaches Ana, who holds it, alone");
    assert.deepEqual(got(await r.arrive(r.bree)), [{ sceneId: r.id("ground"), x: 5 }]);
    assert.deepEqual(got(await r.arrive(r.ana)), [{ sceneId: r.id("ground"), x: 5 }]);
  });

  test("a floor that closed since: a player who no longer holds it is sent nothing, and one who does is", async (t) => {
    const r = await table(t);
    const dm = await r.arrive(r.dm);
    await r.run(dm, { t: "floor.open", sceneId: "roof", open: true });
    r.look(dm, "roof", 6);
    assert.deepEqual(got(await r.arrive(r.bree)), [{ sceneId: "roof", x: 6 }], "open to all");
    await r.run(dm, { t: "floor.open", sceneId: "roof", open: false });
    assert.deepEqual(xs(await r.arrive(r.bree)), []);
    assert.deepEqual(xs(await r.arrive(r.ana)), [6]);
    // Still kept, so it stands for everyone again once the floor is open.
    await r.run(dm, { t: "floor.open", sceneId: "roof", open: true });
    assert.deepEqual(xs(await r.arrive(r.bree)), [6]);
  });

  test("anything behind a blackout, and nothing a DM looked at in the dark is kept for after it", async (t) => {
    const r = await table(t);
    const dm = await r.arrive(r.dm);
    r.look(dm, "ground", 5);
    await r.run(dm, { t: "view.blackout", blackout: true });
    assert.deepEqual(xs(await r.arrive(r.bree)), []);
    r.look(dm, "ground", 8);
    assert.deepEqual(xs(await r.arrive(r.ana)), []);
    await r.run(dm, { t: "view.blackout", blackout: false });
    assert.deepEqual(xs(await r.arrive(r.bree)), [5], "the last one players were sent");
  });

  test("a scene players are not on, now or since the focus", async (t) => {
    const r = await table(t);
    const dm = await r.arrive(r.dm);
    r.look(dm, "vault", 9);
    assert.deepEqual(xs(await r.arrive(r.bree)), [], "never on it");
    r.look(dm, "ground", 5);
    r.look(dm, "vault", 9);
    assert.deepEqual(xs(await r.arrive(r.bree)), [5], "it replaced nothing");
    await r.run(dm, { t: "room.setPlayerScene", sceneId: "vault" });
    assert.deepEqual(xs(await r.arrive(r.bree)), [], "the players moved away, and the Vault's was never kept");
    await r.run(dm, { t: "room.setPlayerScene", sceneId: r.id("ground") });
    assert.deepEqual(xs(await r.arrive(r.bree)), [], "and back, with no new one");
    r.look(dm, "ground", 6);
    assert.deepEqual(xs(await r.arrive(r.bree)), [6]);
  });

  test("a floor deleted since, though an undo brings it back", async (t) => {
    const r = await table(t);
    const dm = await r.arrive(r.dm);
    await r.run(dm, { t: "floor.open", sceneId: "roof", open: true });
    r.look(dm, "roof", 6);
    await r.run(dm, { t: "token.delete", tokenId: "scout" });
    await r.run(dm, { t: "scene.delete", sceneId: "roof" });
    assert.deepEqual(xs(await r.arrive(r.bree)), []);
    const head = await until(() => {
      const m = dm.sent.findLast((x) => (x as { t: string }).t === "history") as unknown as { watermark: number; setup?: { undo: { head: { id: string } | null } } } | undefined;
      return m && m.watermark >= dm.n ? (m.setup?.undo.head?.id ?? undefined) : undefined;
    }, "the deletion's step");
    await r.run(dm, { t: "undo", head, scope: "setup" } as unknown as Op);
    assert.ok(r.actor.committed.state.scenes.roof, "the Roof is back");
    await r.run(dm, { t: "floor.open", sceneId: "roof", open: true });
    assert.deepEqual(xs(await r.arrive(r.bree)), []);
  });

  test("anything with Follow me off, or since it was off", async (t) => {
    const r = await table(t);
    const dm = await r.arrive(r.dm);
    r.look(dm, "ground", 5);
    await r.run(dm, { t: "view.follow", follow: false });
    assert.deepEqual(xs(await r.arrive(r.bree)), []);
    // Bring everyone here moves who is here, once, and Follow me on after it keeps nothing from before.
    r.look(dm, "ground", 6);
    assert.deepEqual(xs(await r.arrive(r.bree)), []);
    r.look(dm, "ground", 6);
    await r.run(dm, { t: "view.follow", follow: true });
    assert.deepEqual(xs(await r.arrive(r.bree)), []);
    r.look(dm, "ground", 7);
    assert.deepEqual(xs(await r.arrive(r.bree)), [7]);
  });

  test("a focus a player's page sends, which moves nobody live either", async (t) => {
    const r = await table(t);
    const dm = await r.arrive(r.dm);
    const ana = await r.arrive(r.ana);
    r.look(dm, "ground", 5);
    r.look(ana, "ground", 99);
    assert.deepEqual(xs(await r.arrive(r.bree)), [5]);
  });
});

describe("a focus for the players' screens alone, from a DM's device that shows the displays its own view", () => {
  const marked = (x: number): EphEvent => ({ ...focusAt(x), players: true });
  const ephs = (s: Seat) => s.sent.flatMap((m) => (m.t === "eph" ? [m.e] : []));

  test("reaches every player, live and as they arrive, without the mark, and no display, which gets that device's view", async (t) => {
    const r = await table(t);
    const [dm, ana, wall] = [await r.arrive(r.dm), await r.arrive(r.ana), await r.arrive(member(uuidv7()), { as: "display" })];
    const view: EphEvent = { k: "view", x: 7, y: 2, w: 20, h: 10 };
    for (const e of [marked(7), view]) r.actor.ephemeral(dm.conn, { sceneId: r.id("ground"), e });
    assert.deepEqual(ephs(ana), [focusAt(7)]);
    assert.deepEqual(ephs(wall), [view]);
    assert.deepEqual(ephs(await r.arrive(r.bree)), [focusAt(7)]);
  });

  test("a page from before the mark, or a device without a view for the displays, still moves both", async (t) => {
    const r = await table(t);
    const [dm, ana, wall] = [await r.arrive(r.dm), await r.arrive(r.ana), await r.arrive(member(uuidv7()), { as: "display" })];
    r.look(dm, "ground", 5);
    assert.deepEqual([xs(ana), xs(wall)], [[5], [5]]);
  });

  test("a player's page that sends the mark moves nobody, live or later, and keeps nothing from a display", async (t) => {
    const r = await table(t);
    const [dm, ana, bree, wall] = [await r.arrive(r.dm), await r.arrive(r.ana), await r.arrive(r.bree), await r.arrive(member(uuidv7()), { as: "display" })];
    r.actor.ephemeral(ana.conn, { sceneId: r.id("ground"), e: marked(99) });
    assert.deepEqual([dm, ana, bree, wall].map(ephs), [[], [], [], []]);
    r.look(dm, "ground", 5);
    assert.deepEqual([xs(bree), xs(wall)], [[5], [5]]);
  });
});

describe("whose focus it is", () => {
  test("the newest of two DM devices' stands, and once its page is gone the other stands behind it, until it sends one of its own", async (t) => {
    const r = await table(t);
    const phone = await r.arrive(r.dm);
    const laptop = await r.arrive(r.otherDm);
    const by = (s: Seat) => s.sent.flatMap((m) => (m.t === "eph" && m.e.k === "focus" ? [m.from] : []));
    r.look(laptop, "ground", 5);
    assert.deepEqual(by(await r.arrive(r.bree)), [r.otherDm.id], "as the DM's who sent it, not the first page's");
    r.look(phone, "ground", 6);
    assert.deepEqual(xs(await r.arrive(r.bree)), [6]);
    // Closed by the room first, whose close event has not come yet.
    phone.conn.close(1011);
    const bree = await r.arrive(r.bree);
    assert.deepEqual(xs(bree), [6], "where the others were last sent, though that DM has left");
    assert.deepEqual(by(bree), [r.otherDm.id]);
    r.close(phone);
    assert.deepEqual(xs(await r.arrive(r.bree)), [6]);
    r.close(laptop);
    assert.deepEqual(xs(await r.arrive(r.bree)), [], "no DM's page is open");
    const back = await r.arrive(r.otherDm);
    assert.deepEqual(xs(await r.arrive(r.bree)), [6]);
    r.look(back, "ground", 7);
    assert.deepEqual(xs(await r.arrive(r.bree)), [7]);
  });

  test("a DM's page that reconnects stands behind its focus again, and so does that page reloaded, a client of its own, but no player's page nor a DM's view as one", async (t) => {
    const r = await table(t);
    const session = uuidv7();
    const page = await r.arrive(r.dm, { session, clientId: "page" });
    r.look(page, "ground", 5);
    r.close(page);
    assert.deepEqual(xs(await r.arrive(r.bree)), [], "while it is away");
    await r.arrive(r.dm, { session, as: { previewOf: r.ana } });
    assert.deepEqual(xs(await r.arrive(r.bree)), [], "its view as a player alone");
    const reloaded = await r.arrive(r.dm, { session, clientId: "reloaded" });
    assert.deepEqual(xs(await r.arrive(r.bree)), [5], "reloaded");
    reloaded.conn.role = "player";
    assert.deepEqual(xs(await r.arrive(r.bree)), [], "a page that is a player's now");
    await r.arrive(r.dm, { session, clientId: "page" });
    assert.deepEqual(xs(await r.arrive(r.bree)), [5], "the page itself");
  });

  test("a device that is a player's now stands behind nothing it sent as a DM's, and another DM's page still does", async (t) => {
    const r = await table(t);
    const dm = await r.arrive(r.dm);
    r.look(dm, "ground", 5);
    // As the actor's grant recheck changes a socket's role in place.
    dm.conn.role = "player";
    assert.deepEqual(xs(await r.arrive(r.bree)), []);
    await r.arrive(r.otherDm);
    assert.deepEqual(xs(await r.arrive(r.bree)), [5]);
  });
});

/*
 * On a clock that moves, a frame waits while a batch of its tick or an
 * earlier one commits, and routes by the room that batch leaves.
 */

const T0 = Date.parse("2026-12-22T20:00:00.000Z");
const TICK = 20;

async function flush(): Promise<void> {
  for (let i = 0; i < 40; i++) await new Promise((resolve) => setImmediate(resolve));
}

/** A table on the test's own clock and timers, whose commits wait while `gate` is shut. */
async function ticking(t: TestContext) {
  const clock = { now: T0 };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const r = await table(t, { now: () => clock.now });
  let shut: { promise: Promise<void>; open: () => void } | null = null;
  r.db.beforeCommit = async () => shut?.promise;
  const gate = {
    get shut() {
      return shut !== null;
    },
    close() {
      let open!: () => void;
      const promise = new Promise<void>((resolve) => (open = resolve));
      shut = { promise, open };
    },
    open() {
      shut?.open();
      shut = null;
    },
  };
  const to = async (at: number): Promise<void> => {
    const by = at - clock.now;
    assert.ok(by >= 0);
    clock.now = at;
    t.mock.timers.tick(by);
    await flush();
  };
  /** An op sent and handled, whose batch may not have closed. */
  const send = async (s: Seat, op: Op): Promise<void> => {
    void r.actor.op(s.conn, ++s.n, op);
    await flush();
  };
  /** A socket whose hello is handled, whose snapshot waits for its batch. */
  const come = async (who: Member, o: SeatOptions = {}): Promise<Seat> => {
    const s = r.seat(who, o);
    await r.hello(s);
    await flush();
    return s;
  };
  return { ...r, clock, gate, to, send, come };
}

describe("a focus that waits for its tick", () => {
  test("an arrival whose snapshot commits before it gets the kept one, then the new one live", async (t) => {
    const r = await ticking(t);
    const dm = await r.come(r.dm);
    await r.to(T0 + 25);
    r.look(dm, "ground", 5);
    const bree = await r.come(r.bree);
    await r.send(dm, { t: "log.chat", text: "a write for the commit to wait on" });
    r.gate.close();
    await r.to(T0 + 45);
    r.look(dm, "ground", 6);
    await flush();
    assert.deepEqual(bree.sent.filter((m) => m.t === "snapshot" || m.t === "eph"), [], "both wait on the commit");
    r.gate.open();
    await flush();
    assert.deepEqual(bree.sent.filter((m) => m.t === "snapshot" || m.t === "eph").map((m) => m.t), ["snapshot", "eph", "eph"]);
    assert.deepEqual(xs(bree), [5, 6]);
  });

  test("it is kept by the room its tick leaves: not once that turned Follow me off, and once it turned it on", async (t) => {
    const r = await ticking(t);
    const dm = await r.come(r.dm);
    await r.to(T0 + 25);
    await r.send(dm, { t: "view.follow", follow: false });
    r.gate.close();
    await r.to(T0 + 45);
    r.look(dm, "ground", 5);
    r.gate.open();
    await flush();
    const first = await r.come(r.bree);
    await r.to(T0 + 65);
    assert.ok(first.sent.some((m) => m.t === "snapshot"));
    assert.deepEqual(xs(first), []);
    await r.send(dm, { t: "view.follow", follow: true });
    r.gate.close();
    await r.to(T0 + 85);
    r.look(dm, "ground", 6);
    r.gate.open();
    await flush();
    const second = await r.come(r.bree);
    await r.to(T0 + 105);
    assert.deepEqual(xs(second), [6]);
  });

  test("behind a clock set back it routes against an older room with Follow me on, and nobody who arrives in the newer one is sent it", async (t) => {
    const r = await ticking(t);
    const dm = await r.come(r.dm);
    await r.to(T0 + 1_005);
    await r.send(dm, { t: "view.follow", follow: false });
    await r.to(T0 + 1_045);
    assert.equal(r.actor.committed.state.meta.view.follow, false);
    const here = await r.come(r.ana);
    await r.to(T0 + 1_065);
    r.clock.now = T0 + 505;
    r.look(dm, "ground", 5);
    assert.deepEqual(xs(here), [5], "live, as the view of its moment has it");
    const bree = await r.come(r.bree);
    for (let i = 0; i < 60; i++) {
      r.clock.now += 1;
      t.mock.timers.tick(1);
      await flush();
    }
    assert.ok(bree.sent.some((m) => m.t === "snapshot"));
    assert.deepEqual(xs(bree), []);
  });
});

/** A small seeded generator, so a failing run names its seed. */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** A socket and what the model says of it: whether it is open, holds a snapshot now (`live`), ever had one (`arrived`), and each focus it should have been sent. */
type Place = { seat: Seat; kind: "dm" | "player" | "display" | "preview"; holdsRoof: boolean; device: string; open: boolean; live: boolean; arrived: boolean; want: number[] };
type Change = { follow: boolean } | { blackout: boolean } | { players: "tower" | "vault" } | { roof: boolean };

/** Weighted so Follow me is mostly on, and the lights too, or few arrivals would find a focus kept. */
const CHANGES: readonly Change[] = [
  { follow: false },
  ...Array.from({ length: 6 }, () => ({ follow: true })),
  { blackout: true },
  { blackout: true },
  ...Array.from({ length: 3 }, () => ({ blackout: false })),
  { players: "vault" },
  ...Array.from({ length: 3 }, () => ({ players: "tower" as const })),
  ...Array.from({ length: 3 }, () => ({ roof: true })),
  ...Array.from({ length: 3 }, () => ({ roof: false })),
];

/** What each socket should be sent, worked out from the design's words alone: what is kept, when it goes, and who gets it. */
class Model {
  follow = true;
  blackout = false;
  players: "tower" | "vault" = "tower";
  roof = false;
  kept: { device: string; floor: Floor; x: number } | null = null;
  /** Whether the DM's page that makes the changes is open. */
  host = true;
  /** Each device's open socket whose hello was handled. */
  readonly devices = new Map<string, Place>();
  readonly places: Place[] = [];
  readonly batches: { tick: number; changes: Change[]; asks: Place[] }[] = [];
  readonly waiting = new Map<Place, { a: number; floor: Floor; x: number }[]>();
  readonly seen = { caughtUp: 0, off: 0, dark: 0, closedFloor: 0, senderGone: 0, noDm: 0, waited: 0, replacedLive: 0 };

  onScene(floor: Floor): boolean {
    return (floor === "vault") === (this.players === "vault");
  }
  allSee(floor: Floor): boolean {
    return !this.blackout && this.onScene(floor) && (floor !== "roof" || this.roof);
  }
  holds(p: Place, floor: Floor): boolean {
    return this.allSee(floor) || (floor === "roof" && p.holdsRoof && !this.blackout && this.players === "tower");
  }
  batch(now: number) {
    const tick = (Math.floor(now / TICK) + 1) * TICK;
    let b = this.batches.find((x) => x.tick === tick);
    if (!b) this.batches.push((b = { tick, changes: [], asks: [] }));
    return b;
  }
  covered(a: number): boolean {
    return this.batches.every((b) => b.tick > a);
  }
  frame(from: Place, floor: Floor, x: number, now: number): void {
    if (!from.open || !from.live) return;
    const a = Math.floor(now / TICK) * TICK;
    const queue = this.waiting.get(from);
    if (queue === undefined && this.covered(a)) return this.route(from, floor, x);
    this.seen.waited++;
    this.waiting.set(from, [...(queue ?? []), { a, floor, x }]);
  }
  route(from: Place, floor: Floor, x: number): void {
    for (const p of this.places) if (p.open && p.live && p.kind !== "dm" && this.holds(p, floor)) p.want.push(x);
    if (this.follow && this.allSee(floor)) this.kept = { device: from.device, floor, x };
  }
  close(p: Place): void {
    p.open = false;
    p.live = false;
    if (this.devices.get(p.device) === p) this.devices.delete(p.device);
    this.waiting.delete(p);
  }
  /**
   * Every batch whose tick has passed lands, its changes first, then its
   * snapshots, then the frames that waited on it. With commits held, one
   * lands only up to the first that writes, since a batch of snapshots alone
   * writes nothing.
   */
  land(now: number, held: boolean): void {
    this.batches.sort((a, b) => a.tick - b.tick);
    while (this.batches[0] !== undefined && this.batches[0].tick <= now && !(held && this.batches[0].changes.length > 0)) {
      const b = this.batches[0];
      for (const c of b.changes) {
        if ("follow" in c) this.follow = c.follow;
        else if ("blackout" in c) this.blackout = c.blackout;
        else if ("players" in c) this.players = c.players;
        else this.roof = c.roof;
      }
      if (this.kept && (!this.follow || !this.onScene(this.kept.floor))) this.kept = null;
      for (const p of b.asks) if (p.open) this.answer(p);
      this.batches.shift();
      for (const [from, queue] of [...this.waiting]) {
        while (queue[0] !== undefined && this.covered(queue[0].a)) {
          const f = queue.shift()!;
          this.route(from, f.floor, f.x);
        }
        if (queue.length === 0) this.waiting.delete(from);
      }
    }
  }
  answer(p: Place): void {
    p.live = true;
    if (p.arrived) return;
    p.arrived = true;
    if (p.kind !== "player") return;
    if (this.kept === null) return void (this.follow || this.seen.off++);
    if (this.blackout) return void this.seen.dark++;
    if (!this.holds(p, this.kept.floor)) return void this.seen.closedFloor++;
    if (!this.host && ![...this.devices.values()].some((d) => d.kind === "dm")) return void this.seen.noDm++;
    if (!this.devices.has(this.kept.device)) this.seen.senderGone++;
    this.seen.caughtUp++;
    p.want.push(this.kept.x);
  }
}

test("over random turns of Follow me, scenes, floors, blackouts, sockets and slow commits, every socket is sent the model's focus frames and no other", async (t) => {
  const totals = new Model().seen;
  for (let seed = 1; seed <= 40; seed++) {
    const rand = seeded(seed);
    const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)]!;
    const r = await ticking(t);
    const m = new Model();
    const sessions = new Map<string, string>();
    /** A socket for a device. The room closes a player's or a DM's older one as this one says hello. A display's or a preview's is closed first, since those never replace one another. */
    const open = async (device: string): Promise<void> => {
      const kind = device.startsWith("dm") ? "dm" : device.startsWith("display") ? "display" : device.startsWith("view") ? "preview" : "player";
      const who = kind === "display" ? member(uuidv7()) : kind === "preview" || device === "dm1" ? r.dm : device === "dm2" ? r.otherDm : device.startsWith("ana") ? r.ana : r.bree;
      const old = m.devices.get(device);
      if (old && (kind === "display" || kind === "preview")) {
        r.close(old.seat);
        m.close(old);
      }
      if (!sessions.has(device)) sessions.set(device, uuidv7());
      const seat = await r.come(who, { session: sessions.get(device)!, as: kind === "display" ? "display" : kind === "preview" ? { previewOf: device === "viewAna" ? r.ana : r.bree } : undefined });
      if (old?.open) {
        assert.equal(old.seat.conn.closed, true, `seed ${seed}: the older socket of ${device} is closed`);
        m.close(old);
        m.seen.replacedLive++;
      }
      const place: Place = { seat, kind, device, holdsRoof: device.startsWith("ana") || device === "viewAna", open: true, live: false, arrived: false, want: [] };
      m.places.push(place);
      m.devices.set(device, place);
      m.batch(r.clock.now).asks.push(place);
    };
    const check = (what: string): void => {
      for (const p of m.places) {
        const where = `seed ${seed}, ${what}: ${p.device}`;
        assert.deepEqual(xs(p.seat), p.want, where);
        const first = p.seat.sent.findIndex((x) => x.t === "eph");
        if (first >= 0) assert.ok(p.seat.sent.slice(0, first).some((x) => x.t === "snapshot"), `${where}: never before its snapshot`);
      }
    };
    r.clock.now += 5;
    let host = await r.come(r.dm);
    const hosts = [host];
    for (const device of ["dm1", "dm2", "ana1"]) await open(device);
    let at = r.clock.now;
    let x = 0;
    for (let step = 0; step < 90; step++) {
      const roll = rand();
      let what: string;
      if (roll < 0.2) {
        const device = pick(["dm1", "dm1", "dm2"]);
        const from = m.devices.get(device);
        const floor = pick<Floor>(["ground", "roof", "roof", "roof", "vault"]);
        what = `step ${step}, a focus on ${floor}`;
        if (from) {
          r.look(from.seat, floor, ++x);
          m.frame(from, floor, x, r.clock.now);
        } else await open(device);
      } else if (roll < 0.38) {
        const device = pick(["ana1", "ana2", "bree1", "bree2", "bree3", "bree4", "display1", "viewAna", "viewBree", "dm1", "dm2"]);
        what = `step ${step}, ${device} opens a socket`;
        await open(device);
      } else if (roll < 0.43) {
        const leaves = pick(["ana1", "bree1", "dm1", "dm2", "every DM", "every DM", "every DM", "every DM"]);
        const gone = leaves === "every DM" ? ["dm1", "dm2"] : [leaves];
        what = `step ${step}, ${leaves} closes`;
        for (const p of gone.flatMap((device) => m.devices.get(device) ?? [])) {
          r.close(p.seat);
          m.close(p);
        }
        if (leaves === "every DM" && m.host) {
          r.close(host);
          m.host = false;
        }
      } else if (roll < 0.46) {
        const p = pick(m.places.filter((q) => q.open && q.live && q.kind !== "dm"));
        what = `step ${step}, ${p?.device ?? "nobody"} asks for another snapshot`;
        if (p) {
          r.actor.scene(p.seat.conn);
          await r.hello(p.seat);
          await flush();
          p.live = false;
          m.batch(r.clock.now).asks.push(p);
        }
      } else if (roll < 0.62) {
        const change = pick(CHANGES);
        what = `step ${step}, ${JSON.stringify(change)}`;
        if (!m.host) {
          hosts.push((host = await r.come(r.dm)));
          m.host = true;
        }
        const op: Op =
          "follow" in change
            ? { t: "view.follow", follow: change.follow }
            : "blackout" in change
              ? { t: "view.blackout", blackout: change.blackout }
              : "players" in change
                ? { t: "room.setPlayerScene", sceneId: change.players === "vault" ? "vault" : r.id("ground") }
                : { t: "floor.open", sceneId: "roof", open: change.roof };
        await r.send(host, op);
        m.batch(r.clock.now).changes.push(change);
      } else if (roll < 0.67) {
        what = `step ${step}, commits ${r.gate.shut ? "land" : "wait"}`;
        if (r.gate.shut) {
          r.gate.open();
          await flush();
          m.land(r.clock.now, false);
        } else r.gate.close();
      } else {
        // Never onto a tick itself, which both sides of the boundary could claim.
        at += pick([1, 3, 7, 20, 27, 40]);
        if (at % TICK === 0) at++;
        what = `step ${step}, the clock moves`;
        await r.to(at);
        m.land(at, r.gate.shut);
      }
      check(what);
    }
    r.gate.open();
    m.land(at, false);
    await flush();
    check("at the end");
    assert.deepEqual(hosts.flatMap((h) => h.sent).flatMap((s) => (s.t === "ev" ? (s.rejects ?? []) : [])), [], `seed ${seed}: every change was taken`);
    for (const key of Object.keys(totals) as (keyof typeof totals)[]) totals[key] += m.seen[key];
    await r.stop();
  }
  for (const [what, n] of Object.entries(totals)) assert.ok(n >= 5, `the runs met ${what} ${n} times`);
});
