import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { uuidv7 } from "#shared/ids.ts";
import type { RoomState, Viewer } from "#shared/model.ts";
import { applyChanges, perPlayerScene, type ProjectedState } from "#shared/project.ts";
import { PREVIEW_IDS, type Change, type EphEvent, type Op, type PreviewAudience, type ServerMessage } from "#shared/protocol.ts";
import { chance, int, member, pick, randomOp, randomState, scene } from "#shared/testutil.ts";
import { RoomActor } from "./actor.ts";
import { SnapshotBudget } from "./budgets.ts";
import { Connection } from "./connection.ts";
import type { RoomGateway } from "./gateway.ts";
import { ScopeClient, scopeActor, scopeFixture, STANDING_CLOCK, UndoScopeDb, until } from "./undoScopeTesting.ts";

/*
 * Twin rooms for held previews (docs/design/design-v1-per-player-vision.md
 * 7.2): P1 drags their creature and Bree watches it, while the DM works
 * in the room and, in one twin only, on a scene no player holds. Each
 * twin's sockets read one fake clock, so a frame goes stale alike in both.
 */

/** The scene no player holds, whose changes one twin alone makes. */
export const VAULT = "vault";

/** The fixture both twins load, with the vault: built once, so both hold the same ids. */
export function previewRoom() {
  const f = scopeFixture();
  f.state.scenes[VAULT] = scene(VAULT, { order: 9, fogEnabled: false });
  return f;
}

export type PreviewFixture = ReturnType<typeof previewRoom>;

export type PreviewTwin = {
  dm: ScopeClient;
  p1: ScopeClient;
  bree: ScopeClient;
  clock: { now: number };
  /** P1's frame, as their device sends it. */
  frame: (e: EphEvent) => void;
  /** The DM's op, answered. */
  dmOp: (op: Op) => Promise<void>;
  /** The room's sweep of previews past their age, which the twins run by hand. */
  sweep: () => void;
  state: () => RoomState;
  /** What Bree and the DM were sent through the ephemeral channel so far. */
  seen: () => { bree: unknown[]; dm: unknown[] };
};

export async function previewTwin(t: TestContext, f: PreviewFixture): Promise<PreviewTwin> {
  const clock = { now: 1_000_000 };
  const now = () => clock.now;
  // The room reads the sockets' clock too, so a batch's close moment, which judges a held preview's age, is on it.
  const h = await scopeActor(t, structuredClone(f.state), { now, previewSweepMs: null });
  const dm = await h.connect(f.dm, "dm", now);
  const p1 = await h.connect(f.player, "player", now);
  const bree = await h.connect(f.unrelated, "player", now);
  const eph = (client: ScopeClient) => client.sent.flatMap((m) => (m.t === "eph" ? [m.e] : []));
  return {
    dm,
    p1,
    bree,
    clock,
    frame: (e) => h.actor.ephemeral(p1.conn, { sceneId: f.sceneId, e }),
    dmOp: async (op) => {
      const ev = await dm.send(op);
      assert.equal(ev.rejects?.length ?? 0, 0, `${op.t}: ${JSON.stringify(ev.rejects)}`);
    },
    sweep: () => h.actor.sweepPreviews(),
    state: () => h.actor.committed.state,
    seen: () => ({ bree: eph(bree), dm: eph(dm) }),
  };
}

/*
 * The DM's previews of the party and the TV
 * (docs/design/design-v1-audience-previews.md): a random room with a real
 * table display, two players and the DM in it, and the previews opened on
 * the DM's grant, as ws.ts opens them.
 */

/** A player on the roster who owns nothing and whom no random act names. */
export const NEWCOMER: Viewer = { memberId: "newcomer", role: "player" };

/** A random room, on two floors more often than not, with vision, per-player sight and a character in the party by turns. */
export function audienceRoom(r: () => number): RoomState {
  const state = randomState(r);
  state.members[NEWCOMER.memberId] = member(NEWCOMER.memberId);
  const ground = state.scenes.s1!;
  if (chance(r, 0.7)) ground.vision = { on: true, light: pick(r, ["bright", "dim", "dark"] as const), ...(chance(r, 0.5) ? { perPlayer: true as const } : {}) };
  if (chance(r, 0.7)) {
    ground.floor = { of: "s1", level: 0, name: "Ground floor", height: 10 };
    const { vision, gridShape, fogEnabled, bounds, name } = ground;
    state.scenes.up = scene("up", { name, bounds, fogEnabled, ...(vision ? { vision } : {}), ...(gridShape ? { gridShape } : {}), order: ground.order, floor: { of: "s1", level: 1, name: "Upper floor", height: 10 } });
    for (const token of Object.values(state.tokens)) if (token.sceneId === "s1" && token.companion === undefined && token.attached === undefined && chance(r, 0.4)) token.sceneId = "up";
    const reached = chance(r, 0.5) ? ["s1", "up"] : ["s1"];
    state.openFloors = Object.fromEntries(reached.map((sceneId) => [sceneId, { sceneId, rev: 0 }]));
  }
  for (const character of Object.values(state.characters)) if (chance(r, 0.4)) character.party = true;
  return state;
}

/** One act of the DM's on what tells an audience's view from the DM's: a blackout, the floors, the players' scene, Hidden, fog, sight and the party mark. */
function reveal(r: () => number, state: RoomState, n: number): Op {
  const scenes = Object.keys(state.scenes);
  const tokenId = pick(r, [...Object.keys(state.tokens), "missing-token"]);
  switch (int(r, 0, 9)) {
    case 0:
      return { t: "view.blackout", blackout: chance(r, 0.3) };
    case 1:
      return { t: "floor.open", sceneId: pick(r, scenes), open: chance(r, 0.6) };
    case 2:
      return { t: "room.setPlayerScene", sceneId: pick(r, scenes) };
    case 3:
    case 4:
      return { t: "character.update", characterId: pick(r, Object.keys(state.characters)), patch: { party: chance(r, 0.6) } };
    case 5:
      return { t: "token.update", tokenId, patch: { visibility: pick(r, ["all", "dm"] as const) } };
    case 6:
      return { t: "token.update", tokenId, patch: { sceneId: pick(r, scenes), x: int(r, 1, 18), y: int(r, 1, 18) } };
    case 7:
      return { t: "scene.update", sceneId: pick(r, scenes), patch: { vision: { on: true, light: pick(r, ["bright", "dim", "dark"] as const), perPlayer: chance(r, 0.6) } } } as Op;
    case 8:
      return { t: "scene.update", sceneId: pick(r, scenes), patch: { fogEnabled: chance(r, 0.6) } };
    default:
      return { t: "fog.live", sceneId: pick(r, scenes), ops: [{ id: `fog-${n}`, mode: pick(r, ["reveal", "hide"] as const), shape: { kind: "rect", x: int(r, 0, 12), y: int(r, 0, 12), w: int(r, 1, 9), h: int(r, 1, 9) } }] };
  }
}

/** A live frame from the DM's device or a player's, its camera for displays among them. */
function live(r: () => number, state: RoomState): { sceneId: string; e: EphEvent } {
  const token = pick(r, [undefined, ...Object.values(state.tokens)]);
  const sceneId = token?.sceneId ?? pick(r, Object.keys(state.scenes));
  const [x, y] = [int(r, 1, 18), int(r, 1, 18)];
  const e: EphEvent[] = [
    { k: "ping", x, y },
    { k: "focus", x, y, zoom: 1, ...(chance(r, 0.75) ? { players: true as const } : {}) },
    { k: "view", x, y, w: 20, h: 12 },
    { k: "laser", x, y, on: chance(r, 0.7) },
    { k: "ruler", id: "r1", points: [{ x: x + 0.5, y: y + 0.5, ...(token ? { tokenId: token.id } : {}) }, { x: x + 3.5, y: y + 0.5 }] },
    ...(token ? [{ k: pick(r, ["dragStart", "dragMove", "dragEnd"] as const), tokenId: token.id, x, y } satisfies EphEvent] : []),
  ];
  return { sceneId, e: pick(r, e) };
}

/** A socket that sends nothing, with what its page would hold: its snapshot, and every `ev` since folded in. */
export class Watcher {
  readonly conn: Connection;
  readonly sent: readonly ServerMessage[];
  #read = 0;
  view: ProjectedState;

  constructor(conn: Connection, sent: readonly ServerMessage[]) {
    this.conn = conn;
    this.sent = sent;
    this.view = sent.find((m) => m.t === "snapshot")!.state as ProjectedState;
    this.#read = sent.length;
  }

  /** What it was sent since the last read, folded into its view: every frame but who is online, which follows when each socket opened. */
  read(): ServerMessage[] {
    const frames = this.sent.slice(this.#read).filter((m) => m.t !== "presence");
    this.#read = this.sent.length;
    for (const m of frames) if (m.t === "ev") this.view = applyChanges(this.view, m.changes as Change[]);
    return frames;
  }
}

/** Whether a frame is a DM's camera, which goes to real displays alone. */
export const isCamera = (m: ServerMessage): boolean => m.t === "eph" && m.e.k === "view";

/** Whether a frame takes players to a place, which a player's page is sent and a display beside the DM's own camera is not always (ephemeral.ts `focus`). */
export const isPlace = (m: ServerMessage): boolean => m.t === "eph" && m.e.k === "focus";

export class AudienceTable {
  readonly actor: RoomActor;
  readonly db: UndoScopeDb;
  dm!: ScopeClient;
  p1!: ScopeClient;
  p2!: ScopeClient;

  private constructor(actor: RoomActor, db: UndoScopeDb) {
    this.actor = actor;
    this.db = db;
  }

  /** The room with the DM and its players seated. Its clock stands still, so two tables on one run of ops store and send the same times. */
  static async open(t: TestContext, state: RoomState): Promise<AudienceTable> {
    const db = new UndoScopeDb(structuredClone(state));
    const actor = await RoomActor.load({
      pool: db.pool(),
      info: { roomId: "UNDOSCOPE", pinned: false, createdIp: null, readOnly: false },
      log: { info() {}, warn() {}, error() {}, debug() {} },
      // Counts only: the runs open more previews in a moment than a DM's budget gives.
      budget: new SnapshotBudget({ ipCount: 100_000, sessionCount: 100_000 }),
      gateway: {} as RoomGateway,
      // The id gate is off, since the random ops' ids are not dated (createIds.ts).
      options: { batchMs: 1, retryBaseMs: 5, retryMaxMs: 20, snapshotIdleMs: 60_000, grantRecheckMs: 60_000, numberClock: STANDING_CLOCK, standingClock: true, previewSweepMs: null, idGate: false, now: () => Date.UTC(2026, 11, 1) },
    });
    assert.ok(actor);
    t.after(() => actor.shutdown({ code: 1012, snapshot: false }));
    const table = new AudienceTable(actor, db);
    const { members } = actor.committed.state;
    table.dm = await ScopeClient.open(actor, members.dm1!, "dm");
    table.p1 = await ScopeClient.open(actor, members.p1!, "player");
    table.p2 = await ScopeClient.open(actor, members.p2!, "player");
    return table;
  }

  get state(): RoomState {
    return this.actor.committed.state;
  }

  /** A real table display's socket, or a DM's preview of one audience. */
  async watch(as: PreviewAudience | "display"): Promise<Watcher> {
    const grant = as === "display" ? { memberId: "display:abcdefghijkl", role: "player" as const, display: true } : { memberId: "dm1", role: "dm" as const, previewOf: PREVIEW_IDS[as] };
    const sent: ServerMessage[] = [];
    const socket = { readyState: 1, OPEN: 1, CONNECTING: 0, send: (text: string) => sent.push(JSON.parse(text) as ServerMessage), close: () => undefined, terminate: () => undefined };
    const conn = new Connection(socket as never, { sessionId: uuidv7(), roomId: "UNDOSCOPE", ...grant }, "203.0.113.12");
    this.actor.attach(conn);
    await this.actor.hello(conn, { clientId: uuidv7(), resumeFrom: 1 });
    await until(() => (conn.closed || sent.some((m) => m.t === "snapshot") ? true : undefined), `the ${as} socket's snapshot`);
    assert.equal(conn.closedWith, null, `the room closed the ${as} socket`);
    return new Watcher(conn, sent);
  }

  /** One random act: an op of the DM's or a player's, or a live frame. Returns what it was, for a failure's words. */
  async act(r: () => number, n: number): Promise<string> {
    const who = chance(r, 0.8) ? this.dm : pick(r, [this.p1, this.p2]);
    const name = who === this.dm ? "the DM" : who === this.p1 ? "P1" : "P2";
    if (chance(r, 0.25)) {
      const frame = live(r, this.state);
      this.actor.ephemeral(who.conn, frame);
      return `${frame.e.k} from ${name}`;
    }
    const viewer: Viewer = { memberId: who.conn.memberId, role: who.conn.role };
    const op = who === this.dm && chance(r, 0.4) ? reveal(r, this.state, n) : randomOp(r, this.state, viewer);
    const ev = await who.send(op);
    return `${op.t} by ${name}, ${ev.rejects?.[0]?.message ?? "taken"}`;
  }
}

/** What of a run told the audiences' view from the DM's, so a run can say it met each. */
export function met(state: RoomState, view: ProjectedState): Record<"dark" | "floors" | "follows" | "alone" | "marked" | "hidden" | "sight" | "shown", boolean> {
  const at = state.meta.playerSceneId;
  return {
    dark: state.meta.view.blackout,
    floors: Object.keys(view.scenes).length > 1,
    follows: view.meta.partyFloors !== undefined,
    alone: at !== null && perPlayerScene(state.scenes[at]!) && state.scenes[at]!.vision?.on === true && !state.meta.view.blackout,
    marked: Object.values(view.characters).some((c) => c.party === true),
    hidden: Object.values(state.tokens).some((t) => t.sceneId === at && t.visibility === "dm"),
    sight: Object.keys(view.sight ?? {}).length > 0,
    shown: Object.keys(view.tokens).length > 0,
  };
}
