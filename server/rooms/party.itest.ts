import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { uuidv7 } from "#shared/ids.ts";
import { OP_VERSION, PARTY_SNAPSHOT_VERSION, SNAPSHOT_VERSION } from "#shared/migrate.ts";
import type { RoomState } from "#shared/model.ts";
import { applyChanges, stableStringify, type ProjectedState } from "#shared/project.ts";
import type { Change, Op, ServerMessage } from "#shared/protocol.ts";
import { formatDisplayCode } from "../auth/displaySessions.ts";
import { Connection } from "./connection.ts";
import { buildSnapshot } from "./fanout.ts";
import { startEngine, type Engine, type Socket, type TestClient } from "./testing.ts";

/**
 * A character the DM puts in the party before a player plays it, over real
 * sockets (docs/design/design-v1-prepared-party.md 5 and 6): what the DM, two
 * players and a table display are sent as the mark goes on and off, through
 * Hidden, a blackout, a floor nobody reached, a player taking the character,
 * a restart and a room stored before the mark. After every step each socket's
 * view, its snapshot with every `ev` since folded in, is what a fresh
 * snapshot of the committed room gives it.
 */

const actor = () => ({ hp: { cur: 12, max: 12, temp: 0 }, life: "alive", ac: 14, speeds: { walk: 30 }, initBonus: 2, passivePerception: 12, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "The lost heir." });

type Seat = { name: string; socket: Socket; view: ProjectedState; memberId: string; role: "dm" | "player"; display: boolean; sceneId: string | null };

let connections = 0;

/** Each connection is a client of its own, since the server takes a client's op numbers once. */
async function seat(name: string, socket: Socket, role: "dm" | "player", display = false, sceneId: string | null = null): Promise<Seat> {
  const snap = await socket.snapshot(`${name}-${++connections}`, undefined, sceneId ?? undefined, OP_VERSION);
  return { name, socket, view: snap.state as ProjectedState, memberId: snap.you.memberId, role, display, sceneId };
}

const silent = { readyState: 1, OPEN: 1, CONNECTING: 0, send: () => undefined, close: () => undefined, terminate: () => undefined };

/** What a fresh snapshot of the committed room gives the seat. */
function fresh(state: RoomState, s: Seat, roomId: string): ProjectedState {
  const conn = new Connection(silent as never, { sessionId: "oracle", roomId, memberId: s.memberId, role: s.role, ...(s.display ? { display: true } : {}) }, "203.0.113.9");
  conn.sceneId = s.sceneId;
  return JSON.parse(JSON.stringify(buildSnapshot(state, 0, conn, 0).message.state)) as ProjectedState;
}

class Table {
  readonly roomId: string;
  readonly scene: string;
  readonly marker = uuidv7();
  readonly thorn = uuidv7();
  readonly #t: Engine;
  readonly #clients: { dm: TestClient; ana: TestClient; bree: TestClient; tv: TestClient };
  dm!: Seat;
  ana!: Seat;
  bree!: Seat;
  tv!: Seat;
  #x = 15;

  private constructor(t: Engine, roomId: string, scene: string, clients: { dm: TestClient; ana: TestClient; bree: TestClient; tv: TestClient }) {
    this.#t = t;
    this.roomId = roomId;
    this.scene = scene;
    this.#clients = clients;
  }

  /** A dark scene with Thorn's character, which nobody plays, and a marker every seat holds, for syncing. */
  static async open(t: Engine, vision: { perPlayer?: true } = {}): Promise<Table> {
    const [dm, ana, bree, tv] = [t.client(), t.client(), t.client(), t.client()];
    const { roomId } = await dm.createRoom("A prepared party");
    await ana.join(roomId, "Ana");
    await bree.join(roomId, "Bree");
    const code = await dm.post(`/api/rooms/${roomId}/display/code`);
    assert.equal((await tv.post("/api/display/redeem", { code: formatDisplayCode(code.json<{ code: string }>().code) })).statusCode, 200);
    const first = await t.connect(roomId, dm);
    const scene = ((await first.snapshot("setup")).state as ProjectedState).meta.playerSceneId!;
    const table = new Table(t, roomId, scene, { dm, ana, bree, tv });
    for (const op of [
      { t: "scene.update", sceneId: scene, patch: { fogEnabled: true, vision: { on: true, light: "dark", ...vision } } },
      { t: "token.create", token: { id: table.marker, sceneId: scene, kind: "object", name: "Marker", size: "medium", x: 15, y: 18, fogExempt: true, actor: { inline: actor() } } },
      { t: "character.create", character: { id: table.thorn, name: "Thorn", size: "medium", ownerIds: [], actor: actor() } },
    ] as Op[]) await first.apply(op);
    first.close();
    await table.seats();
    return table;
  }

  async seats(): Promise<void> {
    const { dm, ana, bree, tv } = this.#clients;
    this.dm = await seat("dm", await this.#t.connect(this.roomId, dm), "dm", false, this.scene);
    this.ana = await seat("ana", await this.#t.connect(this.roomId, ana), "player");
    this.bree = await seat("bree", await this.#t.connect(this.roomId, bree), "player");
    this.tv = await seat("tv", await this.#t.connectDisplay(this.roomId, tv), "player", true);
  }

  get players(): Seat[] {
    return [this.ana, this.bree, this.tv];
  }

  state(): Promise<RoomState> {
    return this.#t.manager.acquire(this.roomId).then((a) => a.read((s) => s));
  }

  /** Applies the DM's op, moves the marker, folds every seat's events up to that move, and holds each view to a fresh snapshot. */
  async apply(op: Op, when: string): Promise<void> {
    const answered = await this.dm.socket.apply(op);
    assert.deepEqual(answered.rejects ?? [], [], when);
    // A blackout withholds the marker too, so its seats are read once the scene is back.
    if (op.t === "view.blackout" && op.blackout) return;
    await this.sync(when);
  }

  async sync(when: string): Promise<void> {
    this.#x = this.#x === 15 ? 16 : 15;
    await this.dm.socket.apply({ t: "token.move", tokenId: this.marker, x: this.#x, y: 18 });
    const moved = (m: ServerMessage) => m.t === "ev" && m.changes.some((c) => c.key === `token:${this.marker}` && "value" in c && (c.value as { x?: number } | null)?.x === this.#x);
    for (const s of [this.ana, this.bree, this.tv]) {
      for (;;) {
        const msg = s.socket.received.shift() ?? (await s.socket.next("ev"));
        if (msg.t === "ev") s.view = applyChanges(s.view, msg.changes as Change[]);
        if (moved(msg)) break;
      }
    }
    const state = await this.state();
    for (const s of this.players) assert.equal(stableStringify(s.view), stableStringify(fresh(state, s, this.roomId)), `${when}: ${s.name}'s view is a fresh snapshot`);
  }

  mark(party: boolean): Promise<void> {
    return this.apply({ t: "character.update", characterId: this.thorn, patch: { party } }, party ? "marked" : "unmarked");
  }

  async place(over: Record<string, unknown> = {}): Promise<string> {
    const id = uuidv7();
    await this.apply({ t: "token.create", token: { id, sceneId: this.scene, kind: "pc", name: "Thorn", size: "medium", x: 4, y: 5, actor: { ref: this.thorn }, light: { bright: 10, dim: 10 }, visibility: "all", ...over } } as Op, "placed");
    return id;
  }

  /** Whom of the players and the TV a token reaches, and who sees any ground. */
  holds(tokenId: string): boolean[] {
    return this.players.map((s) => tokenId in s.view.tokens);
  }
  sees(): boolean[] {
    return this.players.map((s) => Object.keys(s.view.sight ?? {}).length > 0);
  }
}

const ALL = [true, true, true];
const NONE = [false, false, false];

describe("a prepared party over the wire", () => {
  let t: Engine;
  before(async () => {
    t = await startEngine({ rooms: { idleUnloadMs: 60_000 } });
  });
  after(() => t.close());

  test("the mark shows the character and what its torch lights to players and the TV, and Hidden, a blackout and unmarking each take it back", async () => {
    const table = await Table.open(t);
    const token = await table.place();
    assert.deepEqual([table.holds(token), table.sees()], [NONE, NONE], "before the mark nobody sees it");

    await table.mark(true);
    assert.deepEqual([table.holds(token), table.sees()], [ALL, ALL]);
    for (const s of table.players) {
      assert.deepEqual([s.view.tokens[token]!.party, s.view.tokens[token]!.aboveFog, s.view.characters[table.thorn]!.party], [true, true, true], s.name);
      const text = JSON.stringify(s.view);
      assert.ok(!text.includes("The lost heir.") && !text.includes("dmNotes"), `${s.name} gets nothing of the DM's`);
      assert.equal(s.view.characters[table.thorn]!.ownerIds, undefined);
    }
    // Players get what they explored as fog that is open to them.
    const explored = table.players.map((s) => stableStringify(s.view.fogTiles));
    assert.ok(Object.keys(table.tv.view.fogTiles).length > 0, "what it sees is explored");

    await table.apply({ t: "token.update", tokenId: token, patch: { visibility: "dm" } }, "hidden");
    assert.deepEqual([table.holds(token), table.sees()], [NONE, NONE]);
    await table.apply({ t: "token.update", tokenId: token, patch: { visibility: "all" } }, "shown");
    assert.deepEqual([table.holds(token), table.sees()], [ALL, ALL]);

    await table.apply({ t: "view.blackout", blackout: true }, "blackout");
    const dark = await table.state();
    for (const s of table.players) assert.deepEqual(Object.keys(fresh(dark, s, table.roomId).tokens), [], `${s.name} gets no token behind a blackout`);
    await table.apply({ t: "view.blackout", blackout: false }, "back from the blackout");
    assert.deepEqual(table.holds(token), ALL);

    await table.mark(false);
    assert.deepEqual([table.holds(token), table.sees()], [NONE, NONE]);
    for (const [i, s] of table.players.entries()) {
      assert.equal(stableStringify(s.view.fogTiles), explored[i], `${s.name} keeps the ground it explored`);
      assert.equal(s.view.characters[table.thorn], undefined, `${s.name} holds nothing of a character that is the DM's own`);
    }
  });

  test("the mark opens the floor the character stands on, and the TV follows it there", async () => {
    const table = await Table.open(t);
    const upper = uuidv7();
    await table.apply({ t: "scene.create", scene: { id: upper, name: "Tower", bounds: { w: 30, h: 20 } }, floor: { beside: table.scene, side: "above" } } as Op, "a floor above");
    await table.place({ sceneId: upper });
    const holds = () => table.players.map((s) => upper in s.view.scenes);
    assert.deepEqual(holds(), NONE);
    await table.mark(true);
    assert.deepEqual(holds(), ALL);
    assert.deepEqual(table.tv.view.meta.partyFloors, [upper]);
    await table.mark(false);
    assert.deepEqual(holds(), ALL, "a reached floor stays reached");
    assert.equal(table.tv.view.meta.partyFloors, undefined);
  });

  test("where each player sees alone it lends to everyone until a player takes it, and again once they give it back", async () => {
    const table = await Table.open(t, { perPlayer: true });
    const token = await table.place();
    await table.mark(true);
    assert.deepEqual([table.holds(token), table.sees()], [ALL, ALL], "nobody plays it");
    const give = (ownerIds: string[]) => table.apply({ t: "character.update", characterId: table.thorn, patch: { ownerIds } }, `given to ${ownerIds.length}`);
    await give([table.ana.memberId]);
    assert.deepEqual([table.holds(token), table.sees()], [ALL, [true, false, false]], "Ana plays it");
    await table.apply({ t: "token.update", tokenId: token, patch: { partyVision: true } }, "shares its sight");
    assert.deepEqual(table.sees(), ALL, "the TV is lit again");
    await table.apply({ t: "token.update", tokenId: token, patch: { partyVision: false } }, "shares no more");
    // Ana's own edits keep the mark, which the DM set.
    const renamed = await table.ana.socket.apply({ t: "character.update", characterId: table.thorn, patch: { name: "Thorn the Bold" } });
    assert.deepEqual(renamed.rejects ?? [], []);
    await give([]);
    assert.deepEqual(table.sees(), ALL, "in the party with no player again");
    assert.equal((await table.state()).characters[table.thorn]!.party, true);
  });

  test("a player can't put a character in the party, by an edit of their own or a new one", async () => {
    const table = await Table.open(t);
    await table.apply({ t: "character.update", characterId: table.thorn, patch: { ownerIds: [table.ana.memberId] } }, "Ana's");
    const own = { id: uuidv7(), name: "Fern", size: "medium", ownerIds: [table.ana.memberId], actor: { ...actor(), dmNotes: "" }, party: true };
    for (const op of [{ t: "character.update", characterId: table.thorn, patch: { party: true } }, { t: "character.update", characterId: table.thorn, patch: { party: false } }, { t: "character.create", character: own }]) {
      const refused = await table.ana.socket.apply(op);
      assert.deepEqual(refused.rejects?.map((r) => r.message), ["Only the DM puts a character in the party."], op.t);
    }
    assert.equal("party" in (await table.state()).characters[table.thorn]!, false);
  });

  test("a restart that replays the stored ops brings back the mark, the floor and every view", async () => {
    const table = await Table.open(t);
    const upper = uuidv7();
    await table.apply({ t: "scene.create", scene: { id: upper, name: "Tower", bounds: { w: 30, h: 20 } }, floor: { beside: table.scene, side: "above" } } as Op, "a floor above");
    // The snapshot is taken here, so the mark and the walk after it are the tail.
    await t.manager.unload(table.roomId, 1012, true);
    await table.seats();
    const token = await table.place();
    await table.mark(true);
    await table.apply({ t: "token.update", tokenId: token, patch: { sceneId: upper, x: 6, y: 6 } }, "upstairs");
    const live = await table.state();
    const views = table.players.map((s) => stableStringify(s.view));
    await t.manager.unload(table.roomId, 1012, false);
    await table.seats();
    assert.equal(stableStringify(await table.state()), stableStringify(live), "the replayed room");
    for (const [i, s] of table.players.entries()) assert.equal(stableStringify(s.view), views[i], `${s.name}'s view`);
    assert.ok(upper in table.tv.view.scenes && token in table.tv.view.tokens);
  });

  test("a room stored before the mark loads with nobody in the party, and stores at today's version", async () => {
    const table = await Table.open(t);
    const token = await table.place();
    await t.manager.unload(table.roomId, 1012, true);
    const stored = () => t.pool.query<{ schema_version: number; state: RoomState }>("select schema_version, state from room_snapshots where room_id = $1", [table.roomId]).then((r) => r.rows[0]!);
    assert.equal("party" in (await stored()).state.characters[table.thorn]!, false);
    await t.pool.query("update room_snapshots set schema_version = $2 where room_id = $1", [table.roomId, PARTY_SNAPSHOT_VERSION - 1]);
    await table.seats();
    assert.deepEqual(table.holds(token), NONE);
    await table.mark(true);
    assert.deepEqual(table.holds(token), ALL);
    await t.manager.unload(table.roomId, 1012, true);
    const now = await stored();
    assert.equal(now.schema_version, SNAPSHOT_VERSION);
    assert.equal(now.state.characters[table.thorn]!.party, true);
  });
});
