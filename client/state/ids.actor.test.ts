// The server's request and reply types, which its cookie plugin adds, for the room's own files this test loads.
import type {} from "@fastify/cookie";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { describe, test, type TestContext } from "node:test";
import { ID_TIME_REFUSED, idKeyFromText, sealedTime, uuidv7, type IdKey } from "#shared/ids.ts";
import { ID_TIME } from "#shared/limits.ts";
import type { ClientMessage, ServerMessage } from "#shared/protocol.ts";
import { rng } from "#shared/testutil.ts";
import { DEVELOPMENT_ROOM_SECRET_KEY } from "../../server/config.ts";
import type { ActorOptions } from "../../server/rooms/actor.ts";
import { Connection } from "../../server/rooms/connection.ts";
import { RoomIdKeys } from "../../server/rooms/idKeys.ts";
import { IdTable } from "../../server/rooms/limitsTwinTesting.ts";
import { inF, make, move, numberingRoom, Room, T0 } from "../../server/rooms/numberingTesting.ts";
import { parseRoomState } from "../../server/rooms/stateSchema.ts";
import { STANDING_CLOCK } from "../../server/rooms/undoScopeTesting.ts";
import { unsavedChanges } from "../lib/chunkLoad.ts";
import { mintedOf } from "./ids.ts";
import { createRoomStore, IDS_AGAIN_MS, type RoomStore } from "./store.ts";
import { FakeClock, FakeOutbox } from "./testing.ts";
import { fakeSocket } from "../../server/rooms/socketTesting.ts";

/**
 * C17 through a page's own store and a room's actor: a DM's create made
 * before a change of ROOM_SECRET_KEY lands once after it, whether it was
 * still queued, written to a socket the room never read, or committed with
 * its answer lost (docs/design/design-v1-player-limits.md 3.4). The page
 * keeps its store across the room's restart, as a page does across a
 * deploy, and asks the room what it took as it reconnects.
 */

const MINUTE = 60_000;
type Case = "queued" | "written" | "unanswered";

/** A DM's page: its store, its clock, the frames it writes, and the room's frames it takes. */
class Page {
  readonly clock = new FakeClock();
  readonly outbox = new FakeOutbox();
  readonly store: RoomStore;
  conn: Connection | null = null;
  /** Frames from the room are dropped, as when the socket breaks before they arrive. */
  deaf = false;
  /** The refusals the page heard. */
  readonly refused: string[] = [];
  #snapshots = 0;
  readonly room: Room;

  constructor(room: Room) {
    this.room = room;
    this.store = createRoomStore({ roomId: "UNDOSCOPE", you: { memberId: "dm1", role: "dm" }, clock: this.clock, random: () => 0.5, clientId: "page-1" });
    this.store.setOutbox(this.outbox);
    this.outbox.open = false;
  }

  #keyText: string | undefined;

  /** The key the newest snapshot brought. */
  key(): IdKey {
    const key = this.#keyText === undefined ? null : idKeyFromText(this.#keyText);
    assert.ok(key, "the page holds a key");
    return key;
  }

  /** Opens a socket to the room's actor as a page of this build does, takes its snapshot, and sends what the page has queued. */
  async open(): Promise<void> {
    const socket = fakeSocket((text: string) => this.#hear(JSON.parse(text) as ServerMessage));
    this.conn = new Connection(socket as never, { sessionId: "session-1", roomId: "UNDOSCOPE", memberId: "dm1", role: "dm" }, "203.0.113.20", { now: () => this.room.clock.now });
    this.room.actor.attach(this.conn);
    this.deaf = false;
    this.outbox.open = true;
    const seen = this.#snapshots;
    await this.room.actor.hello(this.conn, { ...this.store.prepareHello(), ackDetails: true, sealIds: true });
    await this.room.settle();
    assert.ok(this.#snapshots > seen, "a snapshot");
    await this.pump();
  }

  /** The socket breaks. */
  drop(): void {
    if (this.conn) this.room.actor.detach(this.conn);
    this.conn = null;
    this.outbox.open = false;
    this.store.setConnection("reconnecting");
  }

  /** Writes the page's frames to the room, as many rounds as its answers bring, a pending ids question asked again on its timer. */
  async pump(): Promise<void> {
    for (let round = 0; round < 50; round++) {
      const frames = this.outbox.sent.splice(0);
      if (frames.length === 0) {
        if (this.store.store.getState().idsSettling === 0 || !this.conn) return;
        this.tick(IDS_AGAIN_MS);
        continue;
      }
      for (const frame of frames) await this.#write(frame);
      await this.room.settle();
    }
    assert.fail("the page and the room never settled");
  }

  /** Both clocks move on together. */
  tick(ms: number): void {
    this.room.clock.now += ms;
    this.clock.advance(ms);
  }

  async #write(frame: ClientMessage): Promise<void> {
    const conn = this.conn;
    if (!conn) return;
    if (frame.t === "op") await this.room.actor.op(conn, frame.n, frame.op, frame.g, frame.groupScope);
    else if (frame.t === "ids") this.room.actor.ids(conn, frame);
    else if (frame.t === "time") this.#hear({ t: "time", k: frame.k, at: this.room.actor.serverTime() } as ServerMessage);
  }

  #hear(msg: ServerMessage): void {
    if (this.deaf) return;
    const s = this.store;
    switch (msg.t) {
      case "clock":
        s.receiveClock(msg.at);
        return;
      case "snapshot":
        this.#snapshots++;
        this.#keyText = msg.you.idKey;
        s.setConnection("open");
        s.applySnapshot(msg);
        return;
      case "ev":
        for (const r of msg.rejects ?? []) this.refused.push(`${r.code}: ${r.message ?? ""}`);
        s.applyEv(msg);
        return;
      case "refusals":
        s.keepRefusals(msg.rejects);
        return;
      case "ids":
        s.receiveIds(msg);
        return;
      case "retry":
        if (msg.n !== undefined) s.retryOps(msg.n);
        return;
      default:
        if ((msg as { t: string }).t === "history") s.applyHistory(msg as never);
        else if ((msg as { t: string }).t === "time") s.receiveTime((msg as unknown as { at: number }).at);
    }
  }
}

async function openRoom(t: TestContext, state = numberingRoom()): Promise<{ room: Room; opts: Partial<ActorOptions>; page: Page }> {
  // One options object, so a key change reaches the room's next load.
  const opts: Partial<ActorOptions> = { idGate: true, numberClock: STANDING_CLOCK, idSecret: DEVELOPMENT_ROOM_SECRET_KEY };
  const room = new Room(t, "A", state, opts);
  const table = new IdTable().attach(room);
  table.since = T0 - 120 * MINUTE;
  await room.load();
  const page = new Page(room);
  page.clock.t = T0;
  await page.open();
  return { room, opts, page };
}

/** The key the DM's page is sent under `secret`. */
function dmKey(secret: Buffer): IdKey {
  return new RoomIdKeys(secret, "UNDOSCOPE").member("dm1").key;
}

/**
 * A new secret whose key reads no id the page still has to send. One key in
 * 16,384 reads an id made under another by chance (shared/ids.ts sealedTime),
 * and the room then refuses it once, which has a test of its own below.
 */
function unrelatedSecret(page: Page): Buffer {
  const ids = page.store.store.getState().pending.flatMap((p) => mintedOf(p.op));
  for (;;) {
    const secret = randomBytes(32);
    if (ids.every((id) => sealedTime(dmKey(secret), id) === null)) return secret;
  }
}

/** The room restarts with a new ROOM_SECRET_KEY, as a deploy that changed it does, and the page reconnects. */
async function newSecret(room: Room, opts: Partial<ActorOptions>, page: Page, secret = unrelatedSecret(page)): Promise<void> {
  page.drop();
  opts.idSecret = secret;
  await room.restart(false);
  page.tick(5_000);
  await page.open();
}

/** The DM's create of `label`, made by the page as it is, then left `as` the case says before the key changes. */
async function createAcross(room: Room, opts: Partial<ActorOptions>, page: Page, label: string, as: Case, at = inF(1, 1)): Promise<{ made: string; told: Map<string, string>[] }> {
  const told: Map<string, string>[] = [];
  if (as === "queued") page.drop();
  const made = page.store.newId();
  page.store.dispatch(make(made, at, { name: label }) as never, { onRemint: (ids) => told.push(new Map(ids)) });
  if (as === "written") page.outbox.sent.splice(0);
  if (as === "unanswered") {
    page.deaf = true;
    await page.pump();
  }
  await newSecret(room, opts, page);
  return { made, told };
}

function named(room: Room, label: string): string[] {
  return Object.values(room.state.tokens).filter((tok) => tok.name === label).map((tok) => tok.id);
}

describe("C17 through a page's store and the room's actor", () => {
  for (const as of ["queued", "written", "unanswered"] as const) {
    test(`a create ${as} before a change of ROOM_SECRET_KEY lands once after it`, async (t) => {
      const { room, opts, page } = await openRoom(t);
      const before = page.key();
      const { made, told } = await createAcross(room, opts, page, "Goblin 1", as);
      const ids = named(room, "Goblin 1");
      assert.equal(ids.length, 1, "one Goblin");
      assert.deepEqual(page.store.store.getState().pending, [], "nothing left to send");
      if (as === "unanswered") {
        assert.deepEqual(ids, [made], "the room took it before the change, under the id it was made under");
        assert.deepEqual(told, []);
      } else {
        assert.notEqual(ids[0], made);
        assert.equal(sealedTime(before, ids[0]!), null, "not under the old key");
        assert.notEqual(sealedTime(page.key(), ids[0]!), null, "made again under the new key");
        assert.deepEqual(told, [new Map([[made, ids[0]!]])], "its sender is told");
      }
      assert.ok(page.store.store.getState().view?.tokens[ids[0]!], "the page holds it");
      assert.deepEqual(page.refused, [], "made again before it went, so never refused");
    });
  }

  test("a create written before the change, whose id the new key reads by chance, is refused once, made again and lands once, and nobody is told", async (t) => {
    const { room, opts, page } = await openRoom(t);
    const secret = randomBytes(32);
    const next = dmKey(secret);
    // About 16,384 draws. A time read by chance is any in 48 bits, so nearly always centuries ahead, where the page cannot tell the id is dead.
    let made = page.store.newId();
    while ((sealedTime(next, made) ?? 0) <= room.clock.now + ID_TIME.aheadMs + MINUTE) made = page.store.newId();
    page.store.dispatch(make(made, inF(1, 1), { name: "Goblin 1" }) as never);
    page.outbox.sent.splice(0);
    await newSecret(room, opts, page, secret);
    assert.deepEqual(page.refused, [`invalid: ${ID_TIME_REFUSED}`]);
    const ids = named(room, "Goblin 1");
    assert.equal(ids.length, 1, "one Goblin");
    assert.notEqual(ids[0], made);
    assert.ok(page.store.store.getState().view?.tokens[ids[0]!], "the page holds it");
    assert.deepEqual(page.store.store.getState().pending, [], "nothing left to send");
    assert.deepEqual(page.store.store.getState().toasts, [], "no words for a refusal the page answered itself");
  });

  test("seeded runs: creates and their moves, queued, written or unanswered across key changes and restarts, each land once", async (t) => {
    let landed = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const r = rng(seed);
      const { room, opts, page } = await openRoom(t);
      const labels: string[] = [];
      for (let step = 0; step < 10; step++) {
        const roll = r();
        const label = `Goblin ${seed}.${step}`;
        if (roll < 0.45) {
          const as = (["queued", "written", "unanswered"] as const)[Math.floor(r() * 3)]!;
          await createAcross(room, opts, page, label, as, inF(Math.floor(r() * 4), Math.floor(r() * 3)));
          labels.push(label);
        } else if (roll < 0.7) {
          // A create and a move of it in one batch, the create's id a version 7 one made before the page held a key, as
          // a page's first ids are, after a restart that changed the key or kept it.
          page.drop();
          const made = uuidv7(room.clock.now);
          if (r() < 0.5) opts.idSecret = randomBytes(32);
          await room.restart(r() < 0.5);
          page.tick(5_000);
          await page.open();
          page.store.dispatchMany([{ op: make(made, inF(0, 0), { name: label }) as never }, { op: move(made, inF(2, 2)) as never }]);
          await page.pump();
          labels.push(label);
          const [id] = named(room, label);
          assert.deepEqual(room.state.tokens[id!] && { x: room.state.tokens[id!]!.x, y: room.state.tokens[id!]!.y }, inF(2, 2), `seed ${seed} step ${step}: the move found its create`);
        } else if (roll < 0.85) {
          page.store.dispatch(make(page.store.newId(), inF(3, 2), { name: label }) as never);
          await page.pump();
          labels.push(label);
        } else {
          page.drop();
          await room.restart(r() < 0.5);
          page.tick(MINUTE);
          await page.open();
        }
        page.tick(Math.floor(r() * 3) * MINUTE);
      }
      for (const label of labels) assert.equal(named(room, label).length, 1, `seed ${seed}: ${label} landed once`);
      assert.deepEqual(page.store.store.getState().pending, [], `seed ${seed}: nothing left to send`);
      assert.deepEqual(page.refused, [], `seed ${seed}: nothing refused`);
      landed += labels.length;
    }
    assert.ok(landed > 30, `${landed} creates`);
  });
});


describe("an op taken back, through a page's store and the room's actor", () => {
  test("changes no line of an imported log, whatever its id, and settles its number", async (t) => {
    const ids = ["0:0", "0:1", "00:0", "000:000000", "1:0", "7:999999"];
    const log = ids.map((id) => ({ id, at: new Date(T0).toISOString(), kind: "chat", from: "dm1", text: `Line ${id}` }));
    const file = parseRoomState(JSON.parse(JSON.stringify({ ...numberingRoom(), log })), T0);
    assert.ok(file.ok, file.ok ? "" : file.message);
    assert.deepEqual(file.state.log.map((l) => l.id), ids, "an import takes every one of them");
    for (const as of ["queued", "written", "blocked"] as const) {
      const { room, page } = await openRoom(t, structuredClone(file.state));
      const before = structuredClone(room.state.log);
      for (const id of ids) {
        if (as === "queued") page.drop();
        if (as === "blocked") page.outbox.open = false;
        const n = page.store.dispatch({ t: "log.revise", id, kind: "chat", text: "Never sent" } as never, { quiet: true })!;
        if (as === "written") {
          page.outbox.sent.splice(0);
          page.drop();
        }
        page.store.takeBack(n);
        if (as === "blocked") {
          page.outbox.open = true;
          page.store.flushOutbox();
          await page.pump();
        } else await page.open();
        assert.deepEqual(room.state.log, before, `${as}, ${id}`);
        const { pending, toasts } = page.store.store.getState();
        assert.deepEqual([pending, toasts, unsavedChanges(page.store.store.getState())], [[], [], 0]);
      }
      const at = inF(4, 4);
      page.store.dispatch(move("a", at) as never);
      await page.pump();
      assert.deepEqual([room.state.tokens.a!.x, room.state.tokens.a!.y], [at.x, at.y], "every number settled, so the next one lands");
      assert.deepEqual(room.logged, []);
    }
  });

  test("changes nothing, and the ones before and after it land, be they queued or lost with their socket", async (t) => {
    for (const as of ["queued", "written"] as const) {
      for (const taken of [0, 1, 2]) {
        const { room, page } = await openRoom(t);
        const at = (id: string) => [room.state.tokens[id]!.x, room.state.tokens[id]!.y];
        const before = at("b");
        if (as === "queued") page.drop();
        const others = ["a", "a", "a"].map((id, i) => move(id, inF(1 + i, 2)));
        others[taken] = move("b", inF(5, 5));
        const ns = others.map((op) => page.store.dispatch(op as never)!);
        if (as === "written") {
          page.outbox.sent.splice(0);
          page.drop();
        }
        page.store.takeBack(ns[taken]!);
        await page.open();
        const last = inF(1 + (taken === 2 ? 1 : 2), 2);
        assert.deepEqual([at("a"), at("b")], [[last.x, last.y], before], `${as}, number ${taken}`);
        assert.deepEqual([page.store.store.getState().pending, page.store.store.getState().toasts], [[], []]);
        const next = inF(4, 4);
        page.store.dispatch(move("a", next) as never);
        await page.pump();
        assert.deepEqual(at("a"), [next.x, next.y]);
      }
    }
  });
});
