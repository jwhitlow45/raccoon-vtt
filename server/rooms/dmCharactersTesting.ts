import assert from "node:assert/strict";
import { characterToken, duplicateToken } from "../../client/features/tokens/factory.ts";
import { wall } from "#shared/discoveryTestutil.ts";
import { resolveDiceOp, type DiceOp } from "#shared/dice/resolve.ts";
import { copyEffectId } from "#shared/copyIds.ts";
import { keys, readEntity, type EntityKey } from "#shared/keys.ts";
import { describeEvent } from "#shared/logText.ts";
import { ORDER_REVEALS, type Actor, type Character, type Effect, type LogEntry, type RoomState, type Token, type Viewer } from "#shared/model.ts";
import { canApply } from "#shared/permissions.ts";
import { allKeys, projectArchivedLog, projectState, stableStringify, visibleAssetIds, type ProjectedState, type ProjectedToken } from "#shared/project.ts";
import { opSchema, type ActorTarget, type Change, type EntryInput, type HpChange, type Op, type ServerMessage } from "#shared/protocol.ts";
import { applyOp } from "#shared/reducer.ts";
import { hpLabel } from "#shared/rules/hp.ts";
import { DM, P1, P2, actor, chance, character, env, imageRef, int, member, pick, rng, room, scene, token } from "#shared/testutil.ts";
import type { HistoryScope } from "#shared/undoContract.ts";
import { renderLogExport } from "../http/logExport.ts";
import { playerView } from "../http/playerView.ts";
import { Connection } from "./connection.ts";
import { farAnswer } from "./copyTwinsTesting.ts";
import { exploreOps, floorsExplored } from "./explore.ts";
import { exportableState } from "./exportRoom.ts";
import { buildSnapshot, publishBatch } from "./fanout.ts";
import { captureView, viewNames } from "./logHistory.ts";
import { meetOps } from "./meet.ts";
import { remapState } from "./remap.ts";
import { rideEndOps } from "./rideEnd.ts";
import { UndoStacks } from "./undo.ts";
import { UndoTable } from "./undoTesting.ts";

/*
 * Twin rooms apart only in what players are not told about a character, for
 * dmCharacters.paired.random.test.ts. The rule, as the tests read it,
 * is written here from the design and never imported from the app: a
 * character is the party's when the DM marked it or a member owns it, and
 * any other is the DM's own, whose tokens read to players as any creature
 * on the map does. A token of the party's that hides its name is a stranger.
 *
 * Each pair takes the same seeded actions, each as the room's own ops, and
 * every device's frames, Log and answers are compared after each.
 */

// Who is at the table --------------------------------------------------------

/** Plays Thorn and Pike, in the open and under a hood. */
export const P3: Viewer = { memberId: "p3", role: "player" };
/** Is lent a token of the DM's own character. */
export const ZED: Viewer = { memberId: "zed", role: "player" };
const TV: Viewer = { memberId: "display:abcdefghijkl", role: "player" };
const SERVER: Viewer = { memberId: "server", role: "dm" };

type Seat = { name: string; viewer: Viewer; display?: true; previewBy?: string };
/** Whose frames twins compare: none of them plays the character or the stranger. P2 plays Morgan, whom the stranger acts on. */
const WATCHERS: readonly Seat[] = [
  { name: "P1", viewer: P1 },
  { name: "P2", viewer: P2 },
  { name: "the TV", viewer: TV, display: true },
  { name: "the DM's view as P1", viewer: P1, previewBy: "dm1" },
];
const OWNERS: readonly Seat[] = [
  { name: "Zed", viewer: ZED },
  { name: "P3", viewer: P3 },
];

// The rule, written from the design -----------------------------------------

/** The page's names of the DM's own character, in the two rooms. No token is ever given one, so a player who reads one read the page. */
const PAGE_NAMES = ["Korvath the Spy", "Quillon of Vey"] as const;
const PAGE_WORDS = /korvath|quillon/i;
const KOR = "kor";

const refOf = (t: Token | undefined): string | undefined => (t && "ref" in t.actor ? t.actor.ref : undefined);
const plays = (state: RoomState, characterId: string): Token[] => Object.values(state.tokens).filter((t) => refOf(t) === characterId);

function partys(state: RoomState, c: Character): boolean {
  return c.party === true || c.ownerIds.some((id) => state.members[id] !== undefined);
}

function covered(state: RoomState, t: Token): boolean {
  const c = state.characters[refOf(t) ?? ""];
  return c !== undefined && (t.nameHidden === true || !partys(state, c));
}

const stranger = (state: RoomState, t: Token): boolean => t.nameHidden === true && covered(state, t) && partys(state, state.characters[refOf(t)!]!);

/** Whether a viewer plays the token: its own owners do, and its character's. */
const playsToken = (state: RoomState, who: Viewer, t: Token): boolean => t.ownerIds.includes(who.memberId) || (state.characters[refOf(t) ?? ""]?.ownerIds.includes(who.memberId) ?? false);
/** Whether a viewer plays the character, by its page or by a token lent to them. */
const playsCharacter = (state: RoomState, who: Viewer, c: Character): boolean => c.ownerIds.includes(who.memberId) || plays(state, c.id).some((t) => t.ownerIds.includes(who.memberId));

/** The scenes players are on: every floor of the one the DM shows them. */
function playersFloors(state: RoomState): Set<string> {
  const start = state.meta.playerSceneId;
  if (start === null) return new Set();
  const main = state.scenes[start]?.floor?.of ?? start;
  return new Set(Object.values(state.scenes).filter((s) => s.id === main || s.floor?.of === main).map((s) => s.id));
}

// One room and its devices ---------------------------------------------------

/** One thing a member sends, as part of a gesture where it has a group, or the DM's undo or redo of what they did last. */
export type Move = { who: Viewer; op: Op; group?: string } | { undo: HistoryScope } | { redo: HistoryScope };

type Device = Seat & { conn: Connection; inbox: ServerMessage[]; fold: Map<EntityKey, string> };

const copyKeys = (state: ProjectedState): Map<EntityKey, string> => {
  const out = new Map<EntityKey, string>();
  for (const key of allKeys(state as unknown as RoomState)) {
    const value = readEntity(state as unknown as RoomState, key);
    if (value !== null && !(Array.isArray(value) && value.length === 0)) out.set(key, stableStringify(value));
  }
  return out;
};

/**
 * A room as the server runs it, without sockets or storage: its ops, the
 * server's own steps after each batch, the undo stacks, the stored op log,
 * the archive of the Log, and every device's frames from the real fan-out.
 */
export class Desk {
  table: UndoTable;
  devices: Device[] = [];
  /** Every line the room ever wrote, as the archive keeps them. */
  archive: LogEntry[] = [];
  #archived = new Set<string>();
  #stored: { state: string; from: number };

  constructor(state: RoomState) {
    this.table = new UndoTable(state);
    this.#stored = { state: JSON.stringify(state), from: 0 };
    this.step(100, []);
    this.connect();
  }

  get state(): RoomState {
    return this.table.state;
  }

  /** Opens every device afresh, as a first load and a reconnect do. */
  connect(): void {
    this.devices = [...WATCHERS, ...OWNERS].map((seat) => {
      const inbox: ServerMessage[] = [];
      const socket = { readyState: 1, OPEN: 1, CONNECTING: 0, send: (text: string) => inbox.push(JSON.parse(text) as ServerMessage), close: () => undefined, terminate: () => undefined };
      const { memberId, role } = seat.viewer;
      const grant = seat.previewBy === undefined ? { memberId, role } : { memberId: seat.previewBy, role: "dm" as const, previewOf: memberId };
      const conn = new Connection(socket as never, { sessionId: `s-${seat.name}`, roomId: "TWINS000", ...grant, ...(seat.display ? { display: true } : {}) }, "203.0.113.7");
      const { message, held } = buildSnapshot(this.state, this.table.seq, conn, 0);
      conn.held = held;
      conn.send(message as ServerMessage);
      return { ...seat, conn, inbox, fold: copyKeys(message.state as ProjectedState) };
    });
  }

  /** Every device's frames since the last call, each folded into what the device holds. */
  frames(): Map<string, string[]> {
    return new Map(
      this.devices.map((d) => {
        const frames = d.inbox.splice(0);
        for (const f of frames) {
          if (f.t !== "ev") continue;
          for (const c of f.changes as Change[]) {
            if ("deleted" in c) d.fold.delete(c.key as EntityKey);
            else d.fold.set(c.key as EntityKey, stableStringify(c.value));
          }
        }
        return [d.name, frames.map((f) => stableStringify(f))];
      }),
    );
  }

  /** Takes the moves as one batch numbered from `base`, a null one leaving its number unused, and gives each one's answer. */
  step(base: number, moves: readonly (Move | null)[]): string[] {
    const before = this.table.state;
    const touched = new Set<EntityKey>();
    let global = false;
    const play = (seq: number, take: () => string): string => {
      this.table.seq = seq - 1;
      this.table.last = null;
      const answer = take();
      const last = this.table.last as UndoTable["last"];
      if (last) {
        for (const key of last.applied.touched) touched.add(key);
        global ||= last.applied.global;
      }
      return answer;
    };
    const answers = moves.map((m, i) => (m === null ? "nothing sent" : play(base + i, () => this.#take(m, base + i))));
    let at = base + 50;
    const server = (ops: readonly Op[]) => {
      for (const op of ops) assert.equal(play(at++, () => this.table.play(SERVER, op)), "ok", op.t);
    };
    server(exploreOps(this.state, floorsExplored(this.state)));
    server(rideEndOps(this.state));
    server(meetOps(before, this.state, [...touched]));
    this.table.seq = base + 99;
    for (const line of this.state.log) {
      if (this.#archived.has(line.id)) continue;
      this.#archived.add(line.id);
      this.archive.push(line);
    }
    publishBatch({ pub: this.table.seq, before, after: this.state, touched: touched as never, global, acks: new Map(), rejects: new Map(), restored: new Map() }, this.devices.map((d) => d.conn), () => undefined);
    return answers;
  }

  #take(m: Move, seq: number): string {
    if ("undo" in m) return this.table.undo(DM, m.undo);
    if ("redo" in m) return this.table.redo(DM, m.redo);
    const asked = answerOf(this.state, m, seq);
    if (asked.op === null) return asked.said;
    return this.table.play(m.who, asked.op);
  }

  depths(): Record<HistoryScope, number> {
    return { play: this.table.stacks.depth("dm1", "play").undo, setup: this.table.stacks.depth("dm1", "setup").undo };
  }

  /** The room loaded again from what was stored, and every device on a new socket. */
  restart(snapshot: boolean): void {
    let state = JSON.parse(this.#stored.state) as RoomState;
    for (const { op, who, seq } of this.table.played.slice(this.#stored.from)) {
      const r = applyOp(state, JSON.parse(JSON.stringify(op)) as Op, who, env(seq));
      assert.ok(r.ok, `the stored ${op.t} replays`);
      state = r.state;
    }
    assert.equal(stableStringify(state), stableStringify(JSON.parse(JSON.stringify(this.state))), "the stored ops give the room again");
    this.table.state = JSON.parse(JSON.stringify(state)) as RoomState;
    this.table.stacks = new UndoStacks();
    if (snapshot) this.#stored = { state: JSON.stringify(state), from: this.table.played.length };
    this.connect();
  }

  /** What a member's Log pages and exported Log hold, each line by `read`, and the lines `held` on their open page as their copy names them now. */
  log(who: Viewer, held: ReadonlyMap<string, LogEntry>, read: (line: LogEntry) => LogEntry | null): { entries: LogEntry[]; file: string; open: string } {
    const names = viewNames(captureView({ state: this.state, through: this.table.seq }, "TWINS000", who));
    const entries = projectArchivedLog(this.state, this.archive, who, { sceneId: null }).flatMap((line) => read(line) ?? []);
    const open = [...held.values()].map((line) => (line.data ? describeEvent(line.data, names) : (line.text ?? ""))).join("\n");
    return { entries, file: renderLogExport({ roomName: "Twins", names, me: who.memberId, tz: "UTC", entries }), open };
  }

  /**
   * The room as an import of its export makes it, its members under their
   * own ids and everything else under new ones, which twins number alike
   * whatever one of them holds besides.
   */
  importIt(): void {
    let n = 0;
    const memberIds = new Map(Object.keys(this.state.members).map((id) => [id, id]));
    const file = JSON.parse(JSON.stringify(exportableState(this.state, DM))) as RoomState;
    const state = remapState(file, { assets: new Map(), memberIds, newId: () => `zz${String(++n).padStart(6, "0")}` });
    this.table.state = state;
    this.archive = [...state.log];
    this.connect();
  }
}

/**
 * A text with the ids an import made numbered in the order the text names
 * them. Conditions go without theirs, which a copy makes anew for a token
 * that plays a character.
 */
function byPlace(text: string): string {
  if (!/zz\d{6}/.test(text)) return text;
  const at = new Map<string, number>();
  return text.replace(/\\?"id\\?":\\?"[^"\\]*\\?",(?=\\?"key)/g, "").replace(/zz\d{6}/g, (id) => {
    if (!at.has(id)) at.set(id, at.size);
    return `new-${at.get(id)}`;
  });
}

/** The refusal the room gives, or the op as the server stores it with its dice drawn. */
export function answerOf(state: RoomState, m: { who: Viewer; op: Op }, seq: number): { said: string; op: Op | null } {
  const { who, op } = m;
  const parsed = opSchema.safeParse(op);
  if (who === SERVER) return { said: "ok", op };
  assert.ok(parsed.success, `${op.t} is an op a page can send: ${parsed.error?.issues[0]?.path.join(".")} ${parsed.error?.issues[0]?.message}`);
  const allowed = canApply(op, who, state, { canUseAsset: () => true });
  if (!allowed.ok) return { said: `${allowed.code}: ${allowed.message}`, op: null };
  let stored = op;
  if (op.t === "dice.roll" || op.t === "actor.deathRoll" || op.t === "actor.hitDieRoll") {
    const draw = rng(seq);
    const resolved = resolveDiceOp(op as DiceOp, state, { draw: (sides) => int(draw, 1, sides), batch: `batch${seq}`.padEnd(16, "0") });
    if (!resolved.ok) return { said: `${resolved.code}: ${resolved.message}`, op: null };
    stored = resolved.op;
  }
  if (who.role === "player") {
    const said = farAnswer(state, stored, who, seq).said;
    if (said !== "taken") return { said, op: null };
  }
  return { said: "ok", op: stored };
}

// The rooms ------------------------------------------------------------------

/**
 * What a pair is apart in. The character is the DM's own in the first
 * three, and in the others a token that hides its name plays one of the party.
 */
export const TWINS = {
  page: "the DM's own character has another name, picture, size, notes and HP past what its token shows",
  absent: "the DM's own character, whose tokens nobody has seen, is there in one room alone",
  inline: "a token plays the DM's own character, or carries the same creature itself",
  which: "a stranger plays Thorn or Pike",
  plain: "a stranger plays Thorn, or is a creature of its own",
} as const;
export type TwinKind = keyof typeof TWINS;

const disguised = (kind: TwinKind | "one", seed: number): boolean => kind === "which" || kind === "plain" || (kind === "one" && Math.floor(seed / 4) % 2 === 1);

/** Where a creature stands in the open, and where the wall and its door, the fog or the dark keep it from players. */
const near = (r: () => number) => ({ x: int(r, 3, 12), y: int(r, 3, 19) });
const far = (r: () => number) => ({ x: int(r, 19, 27), y: int(r, 3, 19) });
const DOOR = { cx: 1, cy: 0, id: "door00000000" };

const korsActor = (): Actor => actor({ hp: { cur: 33, max: 40, temp: 0 }, ac: 15, initScore: 2, legendary: { actionsMax: 3, actionsUsed: 0, resistMax: 2, resistUsed: 0 }, notes: "Korvath sells the harbor plans.", dmNotes: "Korvath reports to the duke." });

/** The op number that a stamped character's lines count from, about twenty steps into a run. */
const LINES_FROM = 2_200;

/** The names a token of the character goes by at the table: never the page's. */
const ALIASES = ["Harbor master", "Dock guard", "Hired sword"];
const HOODS = ["Hooded figure", "Cloaked woman"];

/**
 * Two players' heroes in the open with a goblin and an owl, Thorn and Pike
 * whom one player plays, a character nobody plays, and the DM's own. A wall
 * with a door cuts the map in two. `mask` is the token the twins differ in.
 */
function tableRoom(r: () => number, kind: TwinKind | "one", seed: number): RoomState {
  const sight = (["open", "fog", "party", "perPlayer"] as const)[seed % 4]!;
  const over = {
    bounds: { w: 30, h: 24 },
    fogEnabled: sight !== "open",
    ...(sight === "party" || sight === "perPlayer" ? { vision: { on: true, light: "bright" as const, ...(sight === "perPlayer" ? { perPlayer: true as const } : {}) } } : {}),
  };
  const state = room({
    members: { dm1: member("dm1", "dm"), p1: member("p1"), p2: member("p2"), p3: member("p3"), zed: member("zed") },
    scenes: {
      s1: scene("s1", { ...over, name: "Harbor", floor: { of: "s1", level: 0, name: "Ground floor", height: 10 } }),
      up: scene("up", { ...over, name: "Harbor", floor: { of: "s1", level: 1, name: "Upper floor", height: 10 } }),
      s2: scene("s2", { ...over, order: 1 }),
    },
  });
  const settings = state.meta.settings;
  settings.playersSeeOrder = pick(r, ORDER_REVEALS);
  settings.pcHpVisibleToParty = chance(r, 0.6);
  settings.monstersDieAtZero = chance(r, 0.5);
  settings.monsterInitScore = chance(r, 0.5);
  settings.revealHiddenOnTurn = chance(r, 0.3);
  const hero = () => actor({ hp: { cur: 24, max: 30, temp: 0 }, initScore: 2, dmNotes: "the DM's plan" });
  state.characters.ana = character("ana", { name: "Ana", ownerIds: ["p1"], actor: hero() });
  state.characters.morgan = character("morgan", { name: "Morgan", ownerIds: ["p2"], actor: hero() });
  state.characters.thorn = character("thorn", { name: "Thorn", ownerIds: ["p3"], actor: hero(), defaultImage: imageRef("face-of-thorn"), classes: [{ id: "fighter", level: 5 }] });
  state.characters.pike = character("pike", { name: "Pike", ownerIds: ["p3"], actor: hero(), defaultImage: imageRef("face-of-pike"), classes: [{ id: "fighter", level: 5 }] });
  // In some rooms the DM runs both, and the party's mark alone makes them the party's.
  if (disguised(kind, seed) && chance(r, 0.3)) for (const id of ["thorn", "pike"]) state.characters[id] = { ...state.characters[id]!, ownerIds: [], party: true };
  state.characters.sage = character("sage", { name: "Sage", ownerIds: [], actor: hero(), party: true });
  // In some rooms the characters took the upgrade, which leaves on each the line up to which its lines are its players' and the DM's.
  if (!["page", "absent", "inline"].includes(kind) && chance(r, 0.4)) for (const id of ["thorn", "pike", "sage"]) state.characters[id]!.linesFrom = LINES_FROM;
  const stamped = kind === "one" && chance(r, 0.4) ? { linesFrom: LINES_FROM } : {};
  state.characters[KOR] = character(KOR, { name: PAGE_NAMES[0], ownerIds: [], actor: korsActor(), defaultImage: imageRef("face-of-korvath"), classes: [{ id: "fighter", level: 5 }], ...stamped });
  for (const [i, sceneId] of ["s1", "up"].entries()) {
    for (const [a, b] of [[0, 8], [14, 20], [20, 24]] as const) wall(state, `w${i}${a}`, [16, a], [16, b], { kind: "wall" }, sceneId);
    for (const [a, b] of [[8, 10], [12, 14]] as const) wall(state, `w${i}${a}`, [16, a], [16, b], { kind: "wall" }, sceneId);
  }
  wall(state, DOOR.id, [16, 10], [16, 12], { kind: "door", state: "closed", secret: false, discovered: true }, "s1");
  const put = (id: string, over: Partial<Token>) => void (state.tokens[id] = token(id, { ...near(r), ...over }));
  put("ana", { kind: "pc", name: "Ana", actor: { ref: "ana" } });
  put("morgan", { kind: "pc", name: "Morgan", actor: { ref: "morgan" } });
  // Raider and Sage stand between Pike and Thorn wherever a tie goes by name.
  put("gob", { kind: "monster", name: "Raider" });
  put("sage", { kind: "pc", name: "Sage", actor: { ref: "sage" } });
  put("owl", { kind: "npc", name: "Owl", ownerIds: disguised(kind, seed) ? state.characters.thorn.ownerIds : ["p1"], companion: { of: disguised(kind, seed) ? "thorn" : "ana", turn: "shared" } });
  let seq = 1;
  const dm = (op: Op) => {
    const done = applyOp(state, op, DM, env(seq++));
    assert.ok(done.ok, done.ok ? "" : `${op.t}: ${done.message}`);
    Object.assign(state, done.state);
  };
  if (sight === "fog") for (const sceneId of ["s1", "up"]) dm({ t: "fog.live", sceneId, ops: [{ id: `f-${sceneId}`, mode: "reveal", shape: { kind: "rect", x: 0, y: 0, w: 16, h: 24 } }] });
  if (chance(r, 0.6)) for (const id of ["thorn", "pike"]) for (const m of placed(r, state, id, `${id}-open`, { at: near(r) })) dm(m);
  const at = () => (chance(r, 0.6) ? near(r) : far(r));
  if (disguised(kind, seed)) {
    for (const op of placed(r, state, "thorn", "mask", { at: at(), hood: HOODS[0]!, sight: kind === "plain" })) dm(op);
    if (kind === "one" && state.characters.thorn.ownerIds.length === 0) dm({ t: "token.update", tokenId: "mask", patch: { ownerIds: ["zed"] } });
    if (chance(r, 0.4)) for (const op of placed(r, state, KOR, "boss", { at: at(), alias: ALIASES[0]! })) dm(op);
  } else {
    if (chance(r, 0.85)) for (const op of placed(r, state, KOR, "mask", { at: at(), alias: ALIASES[0]!, unseen: kind === "absent" })) dm(op);
    if (chance(r, 0.4)) for (const op of placed(r, state, "thorn", "hood", { at: at(), hood: HOODS[0]! })) dm(op);
    if (chance(r, 0.4)) dm({ t: "token.updateMany", tokenIds: ["mask"].filter((id) => state.tokens[id]), patch: { ownerIds: ["zed"] } } as Op);
  }
  return state;
}

/** The ops a DM places a token of a character with, from the app's own factory, then names it, hides it or its name, and gives it a kind. */
function placed(r: () => number, state: RoomState, characterId: string, id: string, how: { at: { x: number; y: number }; alias?: string; hood?: string; unseen?: boolean; sight?: boolean }): Op[] {
  const made = characterToken(state, state.characters[characterId]!, { id, sceneId: how.unseen && chance(r, 0.4) ? "s2" : "s1", at: how.at });
  if (how.alias !== undefined) {
    // The page's own name and picture never go on the map here, so any that a player reads come from the page.
    made.name = how.alias;
    made.image = imageRef("face-on-the-map");
    made.kind = pick(r, ["pc", "pc", "npc", "monster"] as const);
    if (how.unseen && made.sceneId === "s1") made.visibility = "dm";
  }
  const out: Op[] = [{ t: "token.create", token: made }];
  if (how.hood !== undefined) out.push({ t: "token.update", tokenId: id, patch: { nameHidden: true, publicName: how.hood, image: imageRef("face-in-a-hood"), ...(how.sight ? { partyVision: true } : {}) } });
  // A character's own setting goes to words as the name is hidden, and a creature's stays, so a pair of the two is given one.
  if ((how.alias ?? how.hood) !== undefined && (how.sight || chance(r, 0.6))) out.push({ t: "token.update", tokenId: id, patch: { hpVisibility: pick(r, ["hidden", "label", "bar", "exact"] as const) } });
  return out;
}

/** What a creature of its own carries where a token plays the character. The record of its turn is the server's to make. */
function carried(c: Character): Actor {
  const { turnRecord: _made, ...its } = structuredClone(c.actor);
  return its;
}

export const asInline = (state: RoomState, t: Token, over: Partial<Token> = {}): Token => ({ ...t, ...over, kind: t.kind === "pc" ? "npc" : t.kind, actor: { inline: carried(state.characters[refOf(t)!]!) } });

/** A creature that `plain` makes without a score, since a hero whom a player plays joins a fight without one. `scored` gives it one where nobody plays the hero. */
function unscored(t: Token): Token {
  if (!("inline" in t.actor)) return t;
  const { initScore: _score, ...inline } = t.actor.inline;
  return { ...t, actor: { inline } };
}

/**
 * A row for the stranger's twin: with the page's score, as monsters join,
 * where the DM runs the hero or made its token an NPC or a monster, and
 * else as sent, for its player's roll.
 */
const scored = (a: RoomState, e: EntryInput): EntryInput => {
  if (!e.tokenId?.startsWith("mask") || e.value != null || !a.meta.settings.monsterInitScore) return e;
  const { ownerIds, actor: its } = a.characters.thorn!;
  const waits = a.tokens[e.tokenId]?.kind === "pc" && ownerIds.some((id) => a.members[id]?.kind === "player");
  return waits || its.initScore === undefined ? e : { ...e, value: its.initScore };
};

/** The second room of a pair, from the first. */
function twinOf(kind: TwinKind, a: RoomState): RoomState {
  const b = structuredClone(a);
  switch (kind) {
    case "page": {
      const own = b.characters[KOR]!;
      b.characters[KOR] = { ...own, name: PAGE_NAMES[1], size: "large", defaultImage: imageRef("face-of-quillon"), actor: { ...own.actor, notes: "Quillon keeps the light.", dmNotes: "Quillon is a ghost." } };
      if (hpApart(a)) b.characters[KOR]!.actor.hp = { cur: 90, max: 90, temp: 0 };
      return b;
    }
    case "absent":
      delete b.characters[KOR];
      for (const t of plays(a, KOR)) delete b.tokens[t.id];
      return b;
    case "inline":
      for (const t of plays(a, KOR)) b.tokens[t.id] = asInline(a, t);
      delete b.characters[KOR];
      return b;
    case "which":
      b.tokens.mask = { ...b.tokens.mask!, name: "Pike", actor: { ref: "pike" } };
      return b;
    case "plain":
      // Always shown, as the stranger is, and both share their sight with everyone.
      b.tokens.mask = unscored(asInline(a, b.tokens.mask!, { name: "Cultist", fogExempt: true, partyVision: true }));
      return b;
  }
}

/** Whether every token of the DM's own character shows its HP in words or not at all, so the pages' numbers may differ. */
const hpApart = (state: RoomState): boolean => plays(state, KOR).every((t) => t.hpVisibility === "label" || t.hpVisibility === "hidden");

// The actions ----------------------------------------------------------------

export type Ctx = {
  r: () => number;
  kind: TwinKind | "one";
  /** The first room, whose creatures the actions are drawn from. */
  s: RoomState;
  /** Whose token `mask` is: the DM's own character, or Thorn. */
  hero: string;
  /** Whether that token's HP must stay out of the numbers. */
  apart: boolean;
  n: number;
};
type Act = (c: Ctx) => Move[] | null;

const dm = (op: Op): Move => ({ who: DM, op });
const masks = (c: Ctx) => Object.values(c.s.tokens).filter((t) => t.id.startsWith("mask"));
const mask = (c: Ctx): Token | undefined => pick(c.r, masks(c));
const twinsOnly = (c: Ctx) => c.kind !== "one";
const onMask = (make: (t: Token, c: Ctx) => Op | null): Act => (c) => {
  const t = mask(c);
  const op = t && make(t, c);
  return op ? [dm(op)] : null;
};
/** The same on the character's page. On the party's, Thorn and Pike take it together, so whichever a stranger plays has it too. */
const onPage = (make: (target: ActorTarget, c: Ctx, i: number) => Op): Act => (c) => (c.hero === KOR ? (c.s.characters[KOR] ? [dm(make({ characterId: KOR }, c, 0))] : null) : ["thorn", "pike"].map((characterId, i) => dm(make({ characterId }, c, i))));
const both = (make: (target: ActorTarget, c: Ctx, i: number) => Op): Record<"token" | "page", Act> => ({ token: onMask((t, c) => make({ tokenId: t.id }, c, 0)), page: onPage(make) });
const other = (c: Ctx): ActorTarget => pick(c.r, [{ characterId: "ana" }, { characterId: "morgan" }, { tokenId: "gob" }, { tokenId: "owl" }, { tokenId: "morgan" }, { characterId: "thorn" }]);
const seeded = <T>(c: Ctx, make: (r: () => number) => T): T => make(rng(c.n * 7919 + 13));

/** The first row in the fight of a token of the stranger's. */
const strangersRow = (state: RoomState): EntryInput | undefined => state.encounter?.entries.find((e) => e.tokenId?.startsWith("mask"));

/**
 * Whether an initiative roll is one act in both rooms of a stranger's pair:
 * a total fills a row of the character, whichever token it was rolled from,
 * so with rows of the hero in the open and in disguise it is one hero's row
 * in one room and another's, or no hero's, in the other. `one` has them all.
 */
function rollsAlike(c: Ctx, from?: Token): boolean {
  if (c.kind !== "which" && c.kind !== "plain") return true;
  const rows = c.s.encounter?.entries ?? [];
  if (from && rows.some((e) => e.tokenId === from.id)) return true;
  const open = rows.some((e) => /^(thorn|pike)/.test(e.tokenId ?? e.characterId ?? ""));
  return !open && (!from || c.kind === "which" || !strangersRow(c.s));
}

const hits = both((target, c) => ({ t: "actor.hp", target, change: seeded(c, (r): HpChange => (chance(r, 0.75) ? { kind: "damage", amount: chance(r, 0.25) ? 60 : int(r, 2, 14), ...(chance(r, 0.2) ? { crit: true } : {}) } : pick(r, [{ kind: "heal", amount: int(r, 1, 12) }, { kind: "temp", amount: int(r, 1, 6) }]))) }));
const conditions = both((target, c, i) => ({ t: "actor.effect.add", target, effect: { id: `fx${c.n}-${i}`, key: seeded(c, (r) => pick(r, ["poisoned", "prone", "restrained"] as const)) } }));
const holds = both((target, c, i) => ({ t: "actor.effect.add", target, effect: { id: `fx${c.n}-${i}`, key: "concentrating", spell: "Bless" } }));
const readies = both((target, c, i) => ({ t: "actor.effect.add", target, effect: { id: `fx${c.n}-${i}`, key: "readied", label: "when the bell rings" } }));
const lives = both((target, c) => ({ t: "actor.life", target, life: seeded(c, (r) => pick(r, ["alive", "dying", "stable", "dead"] as const)) }));
const deaths = both((target, c) => ({ t: "actor.deathSave", target, ok: seeded(c, (r) => int(r, 0, 2)), fail: c.n % 3 }));
const rests = both((target, c) => ({ t: "actor.rest", target, ...(c.n % 2 ? { kind: "long" as const } : { kind: "short" as const, heal: 1 + (c.n % 7) }) }));
const uses = both((target, c) => ({ t: "actor.use", target, use: c.n % 2 ? { kind: "legendary", cost: 1 } : { kind: "resist" } }));
const dice = both((target, c, i) => ({ t: "actor.hitDieRoll", tag: `die${c.n}-${i}`, target, die: 10, con: 1 }));
const rolled = (creature: ActorTarget, c: Ctx, initiative: boolean): Op => ({ t: "dice.roll", tag: `roll${c.n}`, to: "all", rolls: [{ formula: "1d20+3", creature, ...(initiative ? { label: "Initiative", initiative: true as const } : { label: "Stealth" }) }] });
const rolls: Record<"token" | "page", Act> = {
  token: onMask((t, c) => {
    // One room has open tokens of the hero as well.
    const from = c.kind === "one" && c.s.tokens["thorn-open"] && chance(c.r, 0.25) ? "thorn-open" : t.id;
    return rolled({ tokenId: from }, c, c.n % 2 === 0 && rollsAlike(c, t));
  }),
  page: (c) => {
    const initiative = c.n % 2 === 0 && rollsAlike(c);
    // The roll for a stranger's row is one hero's alone, and the twin's own hero rolls for it there.
    if (initiative && c.hero !== KOR && c.kind !== "one" && strangersRow(c.s)) return [dm(rolled({ characterId: c.hero }, c, true))];
    return onPage((creature) => rolled(creature, c, initiative))(c);
  },
};
/** The DM asks the creature and Ana for a saving throw. */
const asks = both((target, c, i) => ({ t: "roll.ask", request: { id: `ask${c.n}-${i}`, test: { kind: "save", choices: [{ ability: "dex" }] }, dcShown: false, resultShown: true, targets: [target, { characterId: "ana" }] } }));
const secrets = both((creature, c) => ({ t: "dice.roll", tag: `roll${c.n}`, to: "dm", rolls: [{ formula: "1d20+3", label: "Stealth", creature }] }));

/**
 * Whom an effect set through the character's token or page counts: itself,
 * its row, someone else's, or a companion. `charmed` is kept for what counts
 * the character's turns. A creature of its own has no page for another's
 * effect to count.
 */
function counted(c: Ctx, onto: ActorTarget, self: boolean): Op | null {
  const t = mask(c);
  const rows = c.s.encounter?.entries ?? [];
  const its = [...(t ? [...masks(c).map((one) => ({ tokenId: one.id })), ...rows.filter((e) => e.tokenId === t.id).map((e) => ({ entryId: e.id }))] : []), ...(c.s.characters[c.hero] && (c.kind !== "inline" || (t && self)) ? [{ characterId: c.hero }] : [])];
  const others = [{ tokenId: "ana" }, { characterId: "morgan" }, { tokenId: "gob" }, ...(c.s.tokens["thorn-open"] && c.hero === KOR ? [{ tokenId: "thorn-open" }] : []), ...rows.filter((e) => e.tokenId === "gob" || e.tokenId === "ana").map((e) => ({ entryId: e.id }))];
  // Players read that a condition waits for a creature they don't see, so a room without the creature has none like it.
  const own = c.kind === "absent" ? self : !self || chance(c.r, 0.6);
  if (c.kind === "absent" && !self) return { t: "actor.effect.add", target: onto, effect: { id: `fx${c.n}`, key: "frightened", duration: { mode: "turnEnd", of: pick(c.r, [{ tokenId: "ana" }, { tokenId: "gob" }]) } } };
  if (own && its.length === 0) return null;
  const of = pick(c.r, own ? its : others);
  const mode = pick(c.r, ["turnStart", "turnEnd", "rounds"] as const);
  return { t: "actor.effect.add", target: onto, effect: { id: `fx${c.n}`, key: own ? "charmed" : "frightened", duration: mode === "rounds" ? { mode, rounds: int(c.r, 2, 3), of } : { mode, of } } };
}

const inFight = (c: Ctx) => c.s.encounter?.entries ?? [];
/** A row for a token, some without a value yet and some hidden by the DM. The app names the token's character beside it, and the schema lets a row name none or another. */
const row = (id: string, c: Ctx) => {
  const characterId = chance(c.r, 0.6) ? refOf(c.s.tokens[id]!) : c.kind === "one" && chance(c.r, 0.25) ? pick(c.r, ["thorn", "sage", KOR].filter((one) => c.s.characters[one])) : undefined;
  return { id: `row-${id}`, tokenId: id, value: chance(c.r, 0.2) ? null : int(c.r, 1, 2), ...(characterId !== undefined ? { characterId } : {}), ...(chance(c.r, 0.12) ? { hidden: true } : {}) };
};
const patchMask = (patch: (t: Token, c: Ctx) => Partial<Token> | null): Act => onMask((t, c) => {
  const p = patch(t, c);
  return p ? ({ t: "token.update", tokenId: t.id, patch: p } as Op) : null;
});
const patchPage = (patch: (c: Ctx) => object): Act => (c) => (c.s.characters[c.hero] ? [dm({ t: "character.update", characterId: c.hero, patch: patch(c) } as Op)] : null);

/**
 * Everything the pairs do, by name. An action gives null where the room has
 * nothing to do it with.
 */
export const ACTIONS: Record<string, Act> = {
  "HP by token": hits.token,
  "HP by page": hits.page,
  "condition by token": conditions.token,
  "condition by page": conditions.page,
  "condition taken off": (c) => {
    const held = Object.values(c.s.tokens).flatMap((t) => (("inline" in t.actor ? t.actor.inline : c.s.characters[t.actor.ref]?.actor)?.effects ?? []).map((e) => ({ target: { tokenId: t.id }, effectId: e.id })));
    return held.length > 0 ? [dm({ t: "actor.effect.remove", ...pick(c.r, held) })] : null;
  },
  "condition on it until a turn": (c) => {
    const t = mask(c);
    const op = t && counted(c, chance(c.r, 0.7) || c.hero !== KOR ? { tokenId: t.id } : { characterId: KOR }, true);
    return op ? [dm(op)] : null;
  },
  "condition by it on another until a turn": (c) => {
    const op = counted(c, other(c), false);
    return op ? [dm(op)] : null;
  },
  "concentration by token": holds.token,
  "concentration by page": holds.page,
  "Ready by token": readies.token,
  "Ready by page": readies.page,
  "life by token": lives.token,
  "life by page": lives.page,
  "death save by token": deaths.token,
  "death save by page": deaths.page,
  "rest by token": rests.token,
  "rest by page": rests.page,
  "use by token": uses.token,
  "use by page": uses.page,
  "Hit Point Die by token": dice.token,
  "Hit Point Die by page": dice.page,
  "roll by token": rolls.token,
  "roll by page": rolls.page,
  "asked to save by token": asks.token,
  "asked to save by page": asks.page,
  "asked for a total": (c) => {
    const ask = Object.values(c.s.rolls).at(-1);
    const target = ask && pick(c.r, ask.targets);
    if (!target) return null;
    const of = target.tokenId !== undefined ? { tokenId: target.tokenId } : { characterId: target.characterId! };
    return [{ who: target.characterId === "ana" && chance(c.r, 0.5) ? P1 : DM, op: { t: "roll.answer", rollId: ask.id, target: of, total: int(c.r, 1, 20) } }];
  },
  "HP on two of its tokens at once": (c) => {
    const its = masks(c).slice(0, 2);
    // Two creatures of their own have a line each.
    if (its.length < 2 || c.kind === "plain") return null;
    const change: HpChange = { kind: chance(c.r, 0.6) ? "damage" : "heal", amount: int(c.r, 1, 9) };
    return its.map((t) => ({ who: DM, op: { t: "actor.hp", target: { tokenId: t.id }, change }, group: `gesture${c.n}` }));
  },
  "secret roll by token": secrets.token,
  "secret roll by page": secrets.page,
  "hit that cites its roll": (c) => {
    // A Hit Point Die is its character's, whichever token it was rolled on, and no hit comes from one.
    // A roll by the page while no token of it is in view names none, and neither does a hit that cites it.
    const line = c.s.log.findLast((l) => l.data?.type === "dice" && l.data.rolls.some((x) => x.hitDie === undefined && (x.tokenId?.startsWith("mask") || (c.kind !== "inline" && x.characterId === c.hero))));
    return line ? [dm({ t: "actor.hp", target: pick(c.r, [{ tokenId: "ana" }, { characterId: "morgan" }, { tokenId: "gob" }]), change: { kind: "damage", amount: 1 }, roll: line.id })] : null;
  },
  start: (c) => {
    if (c.s.encounter) return null;
    // One row a character, whichever of its tokens.
    const its = chance(c.r, 0.65) ? [mask(c)?.id ?? "mask"] : ["thorn-open", "pike-open"];
    return [dm({ t: "encounter.start", entries: ["ana", "morgan", "gob", "sage", ...its].filter((id) => c.s.tokens[id]).sort(() => c.r() - 0.5).map((id) => row(id, c)) })];
  },
  next: (c) => (inFight(c).length > 0 ? [dm({ t: "encounter.next" })] : null),
  previous: (c) => (inFight(c).length > 0 ? [dm({ t: "encounter.prev" })] : null),
  "add by token": (c) => {
    const t = mask(c);
    return t && c.s.encounter && !inFight(c).some((e) => e.id === `row-${t.id}`) ? [dm({ t: "encounter.add", entries: [row(t.id, c)] })] : null;
  },
  // A row by the page alone stands for its token to the DM and is no row at all to players, so a token's own creature has nothing like it.
  "add by page": (c) => (c.s.encounter && c.kind !== "inline" && c.s.characters[c.hero] ? [dm({ t: "encounter.add", entries: [{ id: `row-${c.hero}`, characterId: c.hero, value: 3 }] })] : null),
  "remove a row": (c) => (inFight(c).length > 1 ? [dm({ t: "encounter.remove", entryIds: [pick(c.r, inFight(c)).id] })] : null),
  "hide a row or show it": (c) => {
    const one = pick(c.r, inFight(c));
    return one ? [dm({ t: "encounter.update", entryId: one.id, patch: { hidden: !one.hidden } })] : null;
  },
  reorder: (c) => (inFight(c).length > 1 ? [dm({ t: "encounter.reorder", entryIds: inFight(c).map((e) => e.id).sort(() => c.r() - 0.5) })] : null),
  end: (c) => (c.s.encounter ? [dm({ t: "encounter.end" })] : null),
  "move into view": onMask((t, c) => ({ t: "token.move", tokenId: t.id, ...near(c.r) })),
  "move out of view": onMask((t, c) => ({ t: "token.move", tokenId: t.id, ...far(c.r) })),
  door: (c) => [dm({ t: "door.set", sceneId: "s1", door: DOOR, state: chance(c.r, 0.6) ? "open" : "closed" })],
  fog: (c) => (c.s.scenes.s1!.fogEnabled ? [dm({ t: "fog.live", sceneId: "s1", ops: [{ id: `fog${c.n}`, mode: chance(c.r, 0.5) ? "reveal" : "hide", shape: { kind: "rect", x: int(c.r, 0, 20), y: 0, w: 9, h: 24 } }] })] : null),
  floor: patchMask((t, c) => ({ sceneId: t.sceneId === "s1" ? pick(c.r, ["up", "s2"]) : "s1", ...near(c.r) })),
  "another's floor": (c) => [dm({ t: "token.update", tokenId: pick(c.r, ["ana", "morgan"]), patch: { sceneId: chance(c.r, 0.3) ? "up" : "s1", ...near(c.r) } })],
  blackout: (c) => [dm({ t: "view.blackout", blackout: !c.s.meta.view.blackout })],
  "players' scene": (c) => [dm({ t: "room.setPlayerScene", sceneId: c.s.meta.playerSceneId === "s1" ? "s2" : "s1" })],
  "hide the token": patchMask((t) => (t.visibility === "all" ? { visibility: "dm" } : null)),
  "show the token": patchMask((t) => (t.visibility === "dm" ? { visibility: "all" } : null)),
  "hide its name": patchMask((t, c) => (t.nameHidden ? null : { nameHidden: true, ...(chance(c.r, 0.6) ? { publicName: pick(c.r, HOODS) } : {}) })),
  // A stranger whose name is shown is Thorn or Pike by name, which is no twin of the other.
  "show its name": patchMask((t, c) => (t.nameHidden && (c.hero === KOR || !twinsOnly(c)) ? { nameHidden: false } : null)),
  "rename the token": patchMask((t, c) => (t.nameHidden && chance(c.r, 0.5) ? { publicName: pick(c.r, HOODS) } : c.hero === KOR ? { name: pick(c.r, [...ALIASES, "Raider"]) } : null)),
  "rename the page": patchPage((c) => ({ name: c.hero === KOR ? `${PAGE_NAMES[0]} ${c.n}` : `Thorn ${c.n}` })),
  "the page's size": patchPage((c) => ({ size: pick(c.r, ["small", "medium", "large"] as const) })),
  "the page's picture": patchPage((c) => ({ defaultImage: imageRef(`face-${c.n}-of-${c.hero}`) })),
  "the page's notes": patchPage((c) => ({ actor: { notes: `Note ${c.n}`, dmNotes: `Plan ${c.n}` } })),
  "the token's kind": patchMask((_t, c) => ({ kind: pick(c.r, ["pc", "npc", "monster"] as const) })),
  "the token's size": patchMask((_t, c) => ({ size: pick(c.r, ["small", "medium", "large"] as const) })),
  "the token's picture": patchMask((_t, c) => ({ image: imageRef(`face-${c.n}-on-the-map`) })),
  "Players see HP as": patchMask((_t, c) => ({ hpVisibility: pick(c.r, c.apart ? (["hidden", "label"] as const) : (["hidden", "label", "bar", "exact"] as const)) })),
  "place a token": (c) => {
    const its = c.s.characters[c.hero];
    if (!its || (c.kind === "inline" ? masks(c).length > 0 || its.actor.effects.length > 0 : masks(c).length > 2)) return null;
    const how = c.hero === KOR ? { alias: pick(c.r, ALIASES), unseen: c.kind === "absent" } : { hood: HOODS[1]!, sight: c.kind === "plain" };
    const ops = placed(c.r, c.s, c.hero, `mask-${c.n}`, { at: chance(c.r, 0.6) ? near(c.r) : far(c.r), ...how });
    return ops.filter((op) => !(c.apart && op.t === "token.update" && op.patch.hpVisibility !== undefined)).map((op) => dm(op.t === "token.create" && c.apart ? { ...op, token: { ...op.token, hpVisibility: "label" } } : op));
  },
  "duplicate the token": (c) => {
    const t = mask(c);
    return t && c.kind !== "inline" && masks(c).length < 3 ? [dm({ t: "token.create", token: { ...duplicateToken(t, { id: `mask-${c.n}`, at: chance(c.r, 0.6) ? near(c.r) : far(c.r), chunks: {} }), ...(c.kind === "plain" ? { partyVision: true as const } : {}) } })] : null;
  },
  "delete the token": onMask((t) => ({ t: "token.delete", tokenId: t.id })),
  "delete its scene": (c) => (c.s.scenes.s2 && masks(c).some((t) => t.sceneId === "s2") && c.s.meta.playerSceneId !== "s2" ? [dm({ t: "scene.delete", sceneId: "s2" })] : null),
  "delete the character": (c) => (c.hero === KOR && c.s.characters[KOR] ? [dm({ t: "character.delete", characterId: KOR })] : null),
  "lend the token": patchMask((t, c) => (t.ownerIds.length === 0 && (c.hero === KOR || !twinsOnly(c)) && c.s.members.zed ? { ownerIds: ["zed"] } : null)),
  "take the token back": patchMask((t) => (t.ownerIds.includes("zed") ? { ownerIds: [] } : null)),
  "mark or unmark": (c) => {
    // A pair whose character is the DM's own keeps it so: once it is the party's, the rooms are apart by its name.
    // Thorn and Pike are marked together, since a token of either may lend its sight by the mark.
    const ids = pick(c.r, [["sage"], ...(c.kind === "one" ? [[KOR], [KOR], ["thorn"]] : [["thorn", "pike"]])]).filter((id) => c.s.characters[id]);
    return ids.length > 0 ? ids.map((characterId) => dm({ t: "character.update", characterId, patch: { party: !c.s.characters[ids[0]!]!.party } })) : null;
  },
  "a player on the page": (c) => {
    const id = pick(c.r, ["sage", ...(c.kind === "one" ? [KOR, KOR] : [])]);
    const had = c.s.characters[id]?.ownerIds;
    return had ? [dm({ t: "character.update", characterId: id, patch: { ownerIds: had.length > 0 ? [] : [pick(c.r, ["zed", "p2"])].filter((m) => c.s.members[m]) } })] : null;
  },
  "a player leaves": (c) => {
    const id = pick(c.r, ["zed", ...(c.n > 20 ? ["p3"] : [])]);
    return c.s.members[id] ? [{ who: SERVER, op: { t: "sys.memberRemove", memberId: id } }] : null;
  },
  "a player joins": (c) => {
    const id = pick(c.r, ["zed", "p3", "p9"]);
    const { rev: _rev, ...joins } = member(id);
    return c.s.members[id] ? null : [{ who: SERVER, op: { t: "sys.memberJoin", member: joins } }];
  },
  "a player made a DM, or back": (c) => {
    const id = pick(c.r, ["zed", "p3"]);
    const m = c.s.members[id];
    return m ? [{ who: SERVER, op: { t: "sys.memberSetKind", memberId: id, kind: m.kind === "dm" ? "player" : "dm" } }] : null;
  },
  "party HP shown or not": (c) => [dm({ t: "room.update", settings: { pcHpVisibleToParty: !c.s.meta.settings.pcHpVisibleToParty } })],
  "a player walks": (c) => [{ who: P1, op: { t: "token.move", tokenId: "ana", ...near(c.r) } }],
  "a player asks about it": (c) => {
    const t = mask(c)?.id ?? "mask";
    return PROBES.filter(() => chance(c.r, 0.5)).map((make) => ({ who: pick(c.r, [P1, P2]), op: make({ character: c.hero === KOR ? KOR : t, token: t }, `new${c.n}`) }));
  },
  "its player acts": (c) => {
    const t = mask(c);
    // A stranger that is a creature of its own has no player.
    if (!t || c.kind === "plain") return null;
    const who = c.hero === KOR ? ZED : P3;
    if (!playsToken(c.s, who, t) || c.s.members[who.memberId]?.kind !== "player") return null;
    if (c.s.encounter && !inFight(c).some((e) => e.id === `row-${t.id}`) && chance(c.r, 0.4)) return [{ who, op: { t: "encounter.add", entries: [{ id: `row-${t.id}`, tokenId: t.id }] } }];
    return [{ who, op: chance(c.r, 0.5) ? { t: "actor.hp", target: { tokenId: t.id }, change: { kind: "damage", amount: int(c.r, 1, 6) } } : rolled(c.kind === "one" && c.hero !== KOR && chance(c.r, 0.5) ? { characterId: c.hero } : { tokenId: t.id }, c, chance(c.r, 0.5) && rollsAlike(c, t)) }];
  },
};

/** What a player's page can ask of a character or a token by its id, whatever the player was ever told of it. */
const PROBES: ReadonlyArray<(of: { character: string; token: string }, id: string) => Op> = [
  ({ character: characterId }) => ({ t: "character.update", characterId, patch: { name: "Mine" } }),
  ({ character: characterId }) => ({ t: "character.delete", characterId }),
  ({ character: characterId }, id) => ({ t: "encounter.add", entries: [{ id, characterId }] }),
  ({ character: characterId }) => ({ t: "actor.hp", target: { characterId }, change: { kind: "damage", amount: 3 } }),
  ({ character: characterId }) => ({ t: "actor.rest", target: { characterId }, kind: "long" }),
  ({ character: characterId }) => ({ t: "actor.use", target: { characterId }, use: { kind: "resist" } }),
  ({ character: characterId }, id) => ({ t: "actor.effect.add", target: { characterId }, effect: { id, key: "prone" } }),
  ({ character: characterId }) => ({ t: "actor.effect.remove", target: { characterId }, effectId: "fx1-0" }),
  ({ character: characterId }, id) => ({ t: "actor.effect.add", target: { characterId: "ana" }, effect: { id, key: "charmed", duration: { mode: "turnEnd", of: { characterId } } } }),
  ({ character: characterId }, id) => ({ t: "dice.roll", tag: id, to: "all", rolls: [{ formula: "1d20", creature: { characterId } }] }),
  ({ character: characterId }, id) => ({ t: "actor.deathRoll", tag: id, target: { characterId } }),
  ({ character: characterId }, id) => ({ t: "actor.hitDieRoll", tag: id, target: { characterId }, die: 10, con: 1 }),
  ({ character: ref }, id) => ({ t: "token.create", token: { id, sceneId: "s1", kind: "pc", name: "Mine", size: "medium", x: 5, y: 5, actor: { ref } } }),
  ({ character: of }, id) => ({ t: "token.create", token: { id, sceneId: "s1", kind: "npc", name: "Mine", size: "small", x: 5, y: 5, ownerIds: ["p1"], companion: { of, turn: "shared" }, actor: { inline: actor({ dmNotes: "" }) } } }),
  ({ token: tokenId }) => ({ t: "token.update", tokenId, patch: { name: "Mine" } }),
  ({ token: tokenId }) => ({ t: "token.delete", tokenId }),
  ({ token: tokenId }) => ({ t: "actor.hp", target: { tokenId }, change: { kind: "damage", amount: 3 } }),
  ({ token: tokenId }, id) => ({ t: "encounter.add", entries: [{ id, tokenId }] }),
  ({ token: tokenId }, id) => ({ t: "actor.effect.add", target: { characterId: "ana" }, effect: { id, key: "charmed", duration: { mode: "turnEnd", of: { tokenId } } } }),
  ({ token: tokenId }, id) => ({ t: "dice.roll", tag: id, to: "all", rolls: [{ formula: "1d20", creature: { tokenId } }] }),
];

// The second room's share of each action --------------------------------------

/** The second room's moves, one for each of the first's, null where only the first has something to do. */
function mapped(kind: TwinKind, moves: readonly Move[], a: RoomState, b: RoomState): (Move | null)[] {
  return moves.map((m) => {
    if (!("op" in m)) return m;
    // Where the token isn't there, nobody plays it.
    if (m.who.role === "player") return kind === "absent" && m.who === ZED ? null : m;
    const op = mappedOp(kind, m.op, a, b);
    return op && { ...m, op };
  });
}

/** Rows as the second room takes them, whose stranger plays `characterId`, or no character. */
const rowsWith = (entries: readonly EntryInput[], characterId?: string): EntryInput[] =>
  entries.map((e) => {
    if (e.characterId === undefined || !e.tokenId?.startsWith("mask")) return e;
    const { characterId: _its, ...bare } = e;
    return characterId === undefined ? bare : { ...bare, characterId };
  });

/** Whether the DM rolls initiative by the hero's page where its row is the stranger's. */
const forStrangersRow = (op: Op, state: RoomState): boolean => op.t === "dice.roll" && op.rolls.some((x) => x.initiative && x.creature && "characterId" in x.creature) && strangersRow(state) !== undefined;

function mappedOp(kind: TwinKind, op: Op, a: RoomState, b: RoomState): Op | null {
  const its = (id: string | undefined) => id !== undefined && (id === KOR || id === `row-${KOR}` || id.startsWith("mask") || id.startsWith("row-mask"));
  switch (kind) {
    case "page":
      if (op.t === "character.update" && op.characterId === KOR) return { ...op, patch: JSON.parse(JSON.stringify(op.patch).replaceAll(PAGE_NAMES[0], PAGE_NAMES[1]).replaceAll("face-", "another-").replaceAll('"medium"', '"small"')) as never };
      return op;
    case "absent": {
      if (op.t === "encounter.start" || op.t === "encounter.add") {
        const entries = op.entries.filter((e) => !its(e.id));
        return op.t === "encounter.add" && entries.length === 0 ? null : { ...op, entries };
      }
      if (op.t === "encounter.reorder") return { ...op, entryIds: op.entryIds.filter((id) => !its(id)) };
      if (op.t === "roll.ask") return { ...op, request: { ...op.request, targets: op.request.targets.filter((t) => !its("tokenId" in t ? t.tokenId : t.characterId)) } };
      if (op.t === "encounter.remove") return its(op.entryIds[0]) ? null : op;
      if (op.t === "actor.hp" && op.roll !== undefined && !b.log.some((l) => l.id === op.roll && l.data?.type === "dice" && l.data.to === "all")) {
        const { roll: _roll, ...bare } = op;
        return its("tokenId" in op.target ? op.target.tokenId : op.target.characterId) ? null : bare;
      }
      return JSON.stringify(op).match(/"(kor|mask[^"]*|row-mask[^"]*)"/) ? null : op;
    }
    case "inline": {
      const token = plays(a, KOR)[0]?.id;
      if (op.t === "character.update" && op.characterId === KOR) return null;
      if (op.t === "character.delete" && op.characterId === KOR) return token === undefined ? null : { t: "token.delete", tokenId: token };
      if (op.t === "token.create" && op.token.id.startsWith("mask")) return { ...op, token: { ...op.token, kind: op.token.kind === "pc" ? "npc" : op.token.kind, actor: { inline: carried(a.characters[KOR]!) } } };
      if (op.t === "token.update" && op.tokenId.startsWith("mask") && op.patch.kind === "pc") return { ...op, patch: { ...op.patch, kind: "npc" } };
      if (op.t === "encounter.start" || op.t === "encounter.add") return { ...op, entries: rowsWith(op.entries) };
      const text = JSON.stringify(op);
      if (!text.includes(`"characterId":"${KOR}"`)) return op;
      return token === undefined ? null : (JSON.parse(text.replaceAll(`"characterId":"${KOR}"`, `"tokenId":"${token}"`)) as Op);
    }
    case "which":
      if (forStrangersRow(op, a)) return JSON.parse(JSON.stringify(op).replace('"characterId":"thorn"', '"characterId":"pike"')) as Op;
      if (op.t === "encounter.start" || op.t === "encounter.add") return { ...op, entries: rowsWith(op.entries, "pike") };
      return op.t === "token.create" && op.token.id.startsWith("mask") ? { ...op, token: { ...op.token, name: "Pike", actor: { ref: "pike" } } } : op;
    case "plain":
      if (forStrangersRow(op, a)) return JSON.parse(JSON.stringify(op).replace('"characterId":"thorn"', `"tokenId":"${strangersRow(a)!.tokenId}"`)) as Op;
      if (op.t === "encounter.start" || op.t === "encounter.add") return { ...op, entries: rowsWith(op.entries.map((e) => scored(a, e))) };
      return op.t === "token.create" && op.token.id.startsWith("mask") ? { ...op, token: unscored({ ...op.token, name: "Cultist", kind: op.token.kind === "pc" ? "npc" : op.token.kind, fogExempt: true, partyVision: true, actor: { inline: carried(a.characters.thorn!) } } as Token) } : op.t === "token.update" && op.tokenId.startsWith("mask") && op.patch.kind === "pc" ? { ...op, patch: { ...op.patch, kind: "npc" } } : op;
  }
}

const shownName = (t: Token): string => (t.nameHidden ? (t.publicName ?? "Unknown creature") : t.name);
const actorIn = (state: RoomState, t: Token): Actor | undefined => ("inline" in t.actor ? t.actor.inline : state.characters[t.actor.ref]?.actor);
/** A creature's HP, life and conditions, less those that count a stranger's turns, which may run in one room and wait in the other. */
const vitals = (x: Actor | undefined) => x && stableStringify([x.hp, x.life, x.deathSaves, x.effects.filter((e) => e.key !== "charmed").map((e) => [e.id, e.key]), x.legendary]);

/** Why these two rooms are no pair of the kind any longer, or null. */
export function parted(kind: TwinKind, a: RoomState, b: RoomState): string | null {
  const own = a.characters[KOR];
  if (kind !== "which" && kind !== "plain" ? own && partys(a, own) : ["thorn", "pike"].some((id) => !partys(a, a.characters[id]!))) return "the character changed sides";
  switch (kind) {
    case "page": {
      const [x, y] = [own?.actor, b.characters[KOR]?.actor];
      return x && y && (hpLabel(x) !== hpLabel(y) || x.life !== y.life || (x.hp.max === y.hp.max && x.hp.cur !== y.hp.cur)) ? "what its token shows differs" : null;
    }
    case "absent": {
      const active = a.encounter?.activeEntryId;
      if (active === `row-${KOR}` || active?.startsWith("row-mask")) return "it is its turn";
      for (const { viewer } of WATCHERS) if (plays(a, KOR).some((t) => projectState(a, viewer, { sceneId: null }).tokens[t.id])) return "its token is in view";
      return null;
    }
    case "inline":
    case "which":
    case "plain":
      // A player character's token takes no number beside another of its shown name, as a creature's does, nor shows one it has, and older rooms hold such tokens.
      if (Object.values(a.tokens).some((t) => t.id.startsWith("mask") && t.number !== b.tokens[t.id]?.number)) return "the table numbers one of them alone";
      if (kind !== "which" && Object.values(a.tokens).some((t) => t.id.startsWith("mask") && t.kind === "pc" && t.number !== undefined)) return "the table numbers one of them alone";
      if (kind !== "which" && Object.values(a.tokens).some((t) => t.id.startsWith("mask") && t.kind === "pc" && Object.values(a.tokens).some((o) => o.id !== t.id && (o.sceneId === "s2") === (t.sceneId === "s2") && shownName(o) === shownName(t)))) return "the table numbers one of them alone";
      if (Object.keys(a.tokens).length !== Object.keys(b.tokens).length) return "a token stands in one room alone";
      // Whoever is down lends no sight, and whoever is dead is passed over in a fight, so Thorn's or Pike's open token and own row tell of it.
      for (const id of ["thorn", "pike"]) {
        const [here, there] = [a, b].map((state) => state.characters[id]?.actor).map((x) => (x?.life === "dead" ? "dead" : x?.life === "alive" && !x.effects.some((e) => e.key === "unconscious") ? "up" : "down"));
        const open = a.tokens[`${id}-open`];
        if (here !== there && ((open && a.scenes[open.sceneId]?.vision?.on) || a.encounter?.entries.some((e) => e.id === `row-${id}` || e.id === `row-${id}-open`))) return "a hero is down in one room alone";
      }
      // At 0 HP a creature may die where a party's character goes down. The DM's own does as a creature, so there it is no reason to end.
      return kind !== "inline" && Object.values(a.tokens).some((t) => t.id.startsWith("mask") && vitals(actorIn(a, t)) !== vitals(actorIn(b, b.tokens[t.id]!))) ? "the token's own numbers differ" : null;
  }
}

// What the twins may differ in -------------------------------------------------

/*
 * The page and absent pairs differ in nothing at all, and the inline pair
 * only where a room is no pair any longer (`parted`). A stranger's pairs may
 * differ in the classes below and in nothing wider, since one character has
 * one set of HP, one mark and one place in the order of turns, wherever its
 * tokens stand:
 *
 * - The entry: the HP, life and conditions of Thorn's and Pike's own entries
 *   and open tokens, and the lines about those. They go blank beside a
 *   stranger, and a hit on the stranger is a hit on its character.
 * - An undo's correction: it tells whoever read HP that it was put back, so
 *   it goes with the entry. `uncorrected` holds each room to it by itself.
 * - The count: whose turn, and whether it counts, for any effect that counts
 *   a turn of that character, on any bearer. A blessing cast before the hood
 *   went up still runs out on time. Every such effect here is `charmed`.
 * - The end of a condition (`plain`): what a turn or a fight's end does to a
 *   condition is told of the character, whose own line it is. No second line
 *   names the stranger.
 * - A hero who is down: their open token lends no sight, and once they are
 *   dead their own row is passed over. A run ends there (`parted`).
 * - At 0 HP (`plain`): a party's character goes down and makes death saves
 *   where a creature may die at once. A run ends there too.
 * - Its player's roll (`plain`): where monsters use Initiative scores, a hero
 *   whom a player plays joins a fight without one and waits for the roll.
 *   Its twin has no score to join with (`unscored`), so the order itself is
 *   compared as anywhere.
 * - The mark: a token lends its sight while its character is in the party,
 *   so the DM marks Thorn and Pike together here.
 * - Always shown with its sight and floor (`plain`): a stranger is, so its
 *   twin is made so.
 */
const ABOUT_ITS_HEALTH = new Set(["hp", "effect", "concentration", "life", "deathSave", "use"]);
/** Thorn, Pike and their open tokens, by id, which an import makes anew. */
export const heroesOf = (state: RoomState): Set<string> => {
  const own = Object.values(state.characters).filter((c) => /^(Thorn|Pike)/.test(c.name)).map((c) => c.id);
  return new Set([...own, ...Object.values(state.tokens).filter((t) => own.includes(refOf(t)!) && !t.nameHidden).map((t) => t.id)]);
};

/** An entity of a player's copy without what a stranger's twins may differ in, by the classes above. Null for a line that goes whole. */
function common(kind: TwinKind, heroes: ReadonlySet<string>, key: string, value: unknown): unknown {
  if ((kind !== "which" && kind !== "plain") || value === null || typeof value !== "object") return value;
  if (key.startsWith("log:")) {
    const line = value as LogEntry;
    const data = line.data as { type: string; tokenId?: string; characterId?: string; key?: string; action?: string } | undefined;
    if (!data) return line;
    if (ABOUT_ITS_HEALTH.has(data.type) && (heroes.has(data.characterId!) || heroes.has(data.tokenId!))) return null;
    if (data.type === "effect" && data.key === "charmed") return null;
    if (kind === "plain" && data.type === "effect" && (data.action === "pause" || data.action === "expire") && data.tokenId !== undefined && !heroes.has(data.tokenId)) return null;
    if (data.type === "correction") return null;
    if (data.type === "rest" && (heroes.has(data.characterId!) || heroes.has(data.tokenId!))) {
      const { amount: _amount, left: _left, label: _label, ...rest } = data as Record<string, unknown>;
      return { ...line, data: rest };
    }
    return line;
  }
  if (!key.startsWith("character:") && !key.startsWith("token:")) return value;
  const out = structuredClone(value) as { actor: { inline?: Partial<Actor> } & Partial<Actor> };
  const held = key.startsWith("token:") ? out.actor.inline : out.actor;
  if (!held) return out;
  if (key.startsWith("character:") && heroes.has(key.slice("character:".length))) for (const field of ["hp", "hpLabel", "hpBar", "life", "effects", "deathSaves"]) delete (held as Record<string, unknown>)[field];
  else held.effects = held.effects?.filter((e) => e.key !== "charmed");
  return out;
}

/**
 * A frame as the first room words the conditions of its token: under ids of
 * that token's own. A creature in the token's place (`carries`) has them
 * under the ids they were made with, so there each is given its own here.
 */
function underItsIds(text: string, carries: boolean): string {
  if (!text.includes('"effects":[{')) return text;
  const f = JSON.parse(text) as { state?: ProjectedState; changes?: Change[] };
  const sent = [...Object.values(f.state?.tokens ?? {}), ...(f.changes ?? []).flatMap((c) => (c.key.startsWith("token:") && !("deleted" in c) ? [c.value as ProjectedToken] : []))];
  for (const { id, actor: its } of carries ? sent : []) {
    if (id.startsWith("mask") && "inline" in its) its.inline.effects = its.inline.effects?.map((e) => ({ ...e, id: copyEffectId(id, e.id) }));
  }
  return stableStringify(f);
}

/** A device's frames as the twins must share them: each change without what may differ, and none that only that made. */
export class Reading {
  #held = new Map<string, Map<string, string>>();
  /** By reader and op number, the lines of that op the reader was told, in the order told. */
  #told = new Map<string, string[]>();
  /** By reader, their undo steps as last sent. */
  #steps = new Map<string, string>();
  readonly #kind: TwinKind;
  readonly #carries: boolean;
  heroes: ReadonlySet<string> = new Set();

  /** `second` for the frames of a pair's second room. */
  constructor(kind: TwinKind, second: boolean) {
    this.#kind = kind;
    this.#carries = second;
  }

  read(device: string, sent: readonly string[]): string[] {
    const frames = this.#kind === "inline" || this.#kind === "plain" ? sent.map((text) => underItsIds(text, this.#carries)) : sent;
    if (this.#kind !== "which" && this.#kind !== "plain") return [...frames];
    // What ops on Thorn's page and on Pike's changed, together: the stranger's change comes with either one's frame.
    const changed = new Map<string, unknown>();
    const texts = frames.flatMap((text) => {
      const f = JSON.parse(text) as { t: string; seq?: unknown; state?: ProjectedState; changes?: Change[] };
      if (f.t === "snapshot") {
        const held = new Map<string, string>();
        for (const [key, value] of copyKeys(f.state!)) {
          const kept = this.#kept(device, key, JSON.parse(value));
          if (kept !== null) held.set(this.#key(device, key), stableStringify(kept));
        }
        this.#held.set(device, held);
        return [stableStringify([...held].sort())];
      }
      if (f.t === "history") {
        // A player's own undo steps go after every frame, so they go once more after one that only what may differ made.
        const { seq: _seq, ...steps } = f as typeof f & { seq: number };
        const now = stableStringify(steps);
        if (this.#steps.get(device) === now) return [];
        this.#steps.set(device, now);
        return [now];
      }
      const held = this.#held.get(device);
      // What comes ahead of the first snapshot changes no copy yet.
      if (!held) return [text];
      for (const c of f.changes ?? []) {
        const now = "deleted" in c ? null : this.#kept(device, c.key, c.value);
        const next = now === null ? undefined : stableStringify(now);
        const key = this.#key(device, c.key, now !== null);
        if (held.get(key) === next) continue;
        if (next === undefined) held.delete(key);
        else held.set(key, next);
        changed.set(key, now === null ? { key, deleted: true } : { key, value: now });
      }
      const { changes: _changes, seq: _seq, ...rest } = f;
      return Object.keys(rest).some((k) => k !== "t" && k !== "at") ? [stableStringify(rest)] : [];
    });
    return changed.size === 0 ? texts : [...texts, stableStringify({ changes: [...changed].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, change]) => change) })];
  }

  line(reader: string, entry: LogEntry): LogEntry | null {
    return this.#kind === "which" || this.#kind === "plain" ? (this.#kept(reader, `log:${entry.id}`, entry) as LogEntry | null) : entry;
  }

  #kept(reader: string, key: string, value: unknown): unknown {
    const kept = common(this.#kind, this.heroes, key, value);
    return key.startsWith("log:") && kept !== null ? { ...(kept as LogEntry), id: this.#key(reader, key).slice("log:".length) } : kept;
  }

  /** A line's key by its place among the lines of its op that the reader was told, since one that waited in one room alone takes a number too. */
  #key(reader: string, key: string, tell = true): string {
    const [, op, at] = key.match(/^log:(\d+):(\d+)$/) ?? [];
    if (op === undefined) return key;
    const where = `${reader} ${op}`;
    const told = this.#told.get(where) ?? [];
    this.#told.set(where, told);
    if (!told.includes(at!) && tell) told.push(at!);
    return `log:${op}:${told.includes(at!) ? `n${told.indexOf(at!)}` : at}`;
  }
}

// What holds in one room -----------------------------------------------------

const rank = (x: { hp?: unknown; hpBar?: unknown; hpLabel?: unknown } | undefined): number => (x?.hp !== undefined ? 3 : x?.hpBar !== undefined ? 2 : x?.hpLabel !== undefined ? 1 : 0);
const RANKS = ["none", "words", "a bar", "numbers"];

/** Whether a viewer reads a party's character by its name alone: a stranger of it stands in the players' scene, and they hold no open token of it. */
const nameAlone = (state: RoomState, tokens: Record<string, unknown>, c: Character): boolean => {
  const [its, floors] = [plays(state, c.id), playersFloors(state)];
  return its.some((t) => t.nameHidden && t.visibility === "all" && floors.has(t.sceneId)) && !its.some((t) => !t.nameHidden && tokens[t.id] !== undefined);
};

/** What a device's fresh copy says that the rule does not let it say, in words. */
function untold(state: RoomState, seat: Seat, copy: ProjectedState): string[] {
  const out: string[] = [];
  const who = seat.viewer;
  for (const c of Object.values(state.characters)) {
    const shown = copy.characters[c.id];
    const its = playsCharacter(state, who, c);
    if ((shown !== undefined) !== (its || partys(state, c))) out.push(`${c.id} is ${shown ? "an entry" : "missing"}`);
    if (!shown || its) continue;
    if (!partys(state, c)) continue;
    if (shown.name !== c.name) out.push(`${c.id} reads "${shown.name}"`);
    if (stableStringify(shown.defaultImage) !== stableStringify(c.defaultImage)) out.push(`${c.id} has another picture`);
    const blank = nameAlone(state, copy.tokens, c);
    const said = rank(shown.actor);
    const wanted = blank ? 0 : state.meta.settings.pcHpVisibleToParty ? 3 : 1;
    if (said !== wanted) out.push(`${c.id}'s HP reads as ${RANKS[said]}, not ${RANKS[wanted]}`);
    if (blank && (shown.actor.life !== "alive" || (shown.actor.effects ?? []).length > 0)) out.push(`${c.id}'s conditions show beside a stranger`);
  }
  // A Ready trigger is read by its creature's own players, and by the table where a player plays it in the open.
  const reads = (c: Character): boolean => playsCharacter(state, who, c) || [c, ...plays(state, c.id).filter((t) => !covered(state, t))].some((x) => x.ownerIds.some((id) => state.members[id]?.kind === "player"));
  const triggers = (x: { effects?: unknown } | undefined) => ((x?.effects ?? []) as Effect[]).some((e) => e.key === "readied" && e.label !== undefined);
  for (const c of Object.values(state.characters)) if (copy.characters[c.id] && triggers(copy.characters[c.id]!.actor as Actor) && !reads(c)) out.push(`${c.id}'s trigger shows`);
  const pictures = visibleAssetIds(state, who, { sceneId: null });
  for (const c of Object.values(state.characters)) {
    const face = c.defaultImage && "assetId" in c.defaultImage ? c.defaultImage.assetId : undefined;
    if (face === undefined || partys(state, c) || playsCharacter(state, who, c)) continue;
    if (pictures.has(face) && !Object.values(copy.tokens).some((t) => stableStringify(t.image ?? null).includes(face))) out.push(`may fetch ${c.id}'s picture`);
  }
  const hides = (t: Token | undefined) => t !== undefined && t.nameHidden && !playsToken(state, who, t);
  for (const t of Object.values(state.tokens)) {
    const shown = copy.tokens[t.id] as ProjectedToken | undefined;
    if (!shown || !covered(state, t) || playsToken(state, who, t)) continue;
    if (!("inline" in shown.actor)) out.push(`${t.id} links to ${shown.actor.ref}`);
    else {
      const wanted = { hidden: 0, label: 1, bar: 2, exact: 3 }[t.hpVisibility];
      if (rank(shown.actor.inline) !== wanted) out.push(`${t.id}'s HP reads as ${RANKS[rank(shown.actor.inline)]}, not ${RANKS[wanted]}`);
    }
    if (shown.kind === "pc") out.push(`${t.id} is a player character`);
    if (stranger(state, t) && shown.party) out.push(`the stranger ${t.id} is the party's`);
    if ("inline" in shown.actor && triggers(shown.actor.inline as Actor) && !t.ownerIds.some((id) => state.members[id]?.kind === "player")) out.push(`${t.id}'s trigger shows`);
  }
  for (const e of copy.encounter?.entries ?? []) {
    const t = e.tokenId === undefined ? undefined : state.tokens[e.tokenId];
    if (t && covered(state, t) && !playsToken(state, who, t) && e.characterId !== undefined) out.push(`the row ${e.id} names ${e.characterId}`);
    if (t && e.characterId !== undefined && e.characterId !== refOf(t)) out.push(`the row ${e.id} names ${e.characterId}, whom its token doesn't play`);
    if (!t && e.characterId !== undefined && !copy.characters[e.characterId]) out.push(`the row ${e.id} names ${e.characterId}, whom the copy lacks`);
  }
  for (const line of copy.log) {
    const d = (line.data ?? {}) as { tokenId?: string; characterId?: string };
    const t = d.tokenId === undefined ? undefined : state.tokens[d.tokenId];
    if (t && covered(state, t) && !playsToken(state, who, t) && d.characterId !== undefined) out.push("a line joins a token to its character");
    if (d.characterId !== undefined && !copy.characters[d.characterId]) out.push(`a line names ${d.characterId}, whom the copy lacks`);
    if (t && covered(state, t) && !playsToken(state, who, t) && !copy.tokens[t.id]) out.push(`a line tells of ${t.id}, whom the copy lacks`);
    const c = d.tokenId === undefined && d.characterId !== undefined ? state.characters[d.characterId] : undefined;
    if (c?.linesFrom !== undefined && opOf(`log:${line.id}`) <= c.linesFrom && !playsCharacter(state, who, c)) out.push(`a line from before ${c.id}'s stamp names it`);
  }
  const bearers: [string, Token | undefined, readonly Effect[]][] = [
    ...Object.values(copy.characters).map((c): [string, undefined, readonly Effect[]] => [c.id, undefined, (c.actor.effects ?? []) as Effect[]]),
    ...Object.values(copy.tokens).flatMap((t): [string, Token, readonly Effect[]][] => ("inline" in t.actor ? [[t.id, state.tokens[t.id]!, (t.actor.inline.effects ?? []) as Effect[]]] : [])),
  ];
  for (const [bearer, bears, effects] of bearers) {
    for (const e of effects) {
      const of = e.duration?.anchor;
      if (!of) continue;
      // The page of one of the DM's own is, on a token of it, that token.
      const own = bears && !playsToken(state, who, bears) ? state.characters[refOf(bears) ?? ""] : undefined;
      const stored = own && !partys(state, own) && !playsCharacter(state, who, own) ? own.actor.effects.find((x) => x.id === e.id)?.duration?.anchor : undefined;
      if (stored && "characterId" in stored && stored.characterId === own!.id && !("tokenId" in of && of.tokenId === bears!.id)) out.push(`an effect on ${bearer} doesn't count its own turn`);
      const row = "entryId" in of ? state.encounter?.entries.find((x) => x.id === of.entryId) : undefined;
      const tokenId = "tokenId" in of ? of.tokenId : row?.tokenId;
      const characterId = "characterId" in of ? of.characterId : row?.characterId;
      if ("entryId" in of && !row) continue;
      const held = "entryId" in of ? copy.encounter?.entries.some((x) => x.id === of.entryId) : tokenId !== undefined ? copy.tokens[tokenId] !== undefined : copy.characters[characterId!] !== undefined;
      if (!held) {
        out.push(`an effect on ${bearer} counts ${tokenId ?? characterId}'s turn, whom the copy lacks`);
        continue;
      }
      const t = tokenId === undefined ? undefined : state.tokens[tokenId];
      const its = t ? playsToken(state, who, t) : characterId !== undefined && state.characters[characterId] !== undefined && playsCharacter(state, who, state.characters[characterId]);
      const double = bears && t && bears.id !== t.id && !playsToken(state, who, bears) && covered(state, bears) && refOf(bears) === refOf(t);
      if (!its && double) out.push(`an effect joins ${bearer} to its character's other token ${t.id}`);
      if (!its && (hides(bears) || hides(t)) && !(bears && t && bears.id === t.id)) out.push(`an effect joins ${bearer} to ${tokenId ?? characterId}`);
    }
  }
  return out;
}

/**
 * Where an initiative roll of this step names its creature another way than
 * the row that takes the total: one that shows the hero for the roll and a
 * stranger for its place, or the other way round, tells that the two are
 * one. A player's roll names no token by a row the DM hides from them.
 */
function namedAsItsRow(state: RoomState, moves: readonly (Move | null)[], at: number, seats: readonly Seat[], frames: Map<string, string[]>, say: (device: string, what: string) => void): void {
  const move = moves.find((m) => m && "op" in m && m.op.t === "dice.roll" && m.op.rolls.some((x) => x.initiative));
  if (!move || !("op" in move) || move.op.t !== "dice.roll") return;
  const { who, op } = move;
  const asked = op.rolls[0]!.creature!;
  const rowsOf = (of: (e: { tokenId?: string; characterId?: string }) => boolean) => (state.encounter?.entries ?? []).filter(of);
  for (const seat of seats) {
    for (const line of linesTold(frames, seat.name)) {
      const data = (line.value as LogEntry).data;
      if (Math.floor(opOf(line.key) / 100) * 100 !== at || data?.type !== "dice") continue;
      for (const { tokenId, characterId, initiative } of data.rolls) {
        const t = tokenId === undefined ? undefined : state.tokens[tokenId];
        const c = state.characters[(t ? refOf(t) : characterId) ?? ""];
        if (!initiative || !c) continue;
        if (who.role !== "dm") {
          const its = rowsOf((e) => e.tokenId === tokenId);
          if (t && !("tokenId" in asked && asked.tokenId === t.id) && its.every((e) => e.hidden)) say(seat.name, `an initiative roll names ${t.id}${its.length > 0 ? ", whose row the DM hides" : ", which has no row"}`);
          continue;
        }
        if ((t && playsToken(state, seat.viewer, t)) || playsCharacter(state, seat.viewer, c)) continue;
        // The token's own row, else the first of its character's: by the character a row names, and for a page's roll by the token's too.
        const rows = rowsOf((e) => e.characterId === c.id || ("characterId" in asked && refOf(state.tokens[e.tokenId ?? ""]) === c.id));
        const takes = rowsOf((e) => "tokenId" in asked && e.tokenId === asked.tokenId)[0] ?? rows[0];
        if (!takes || takes.tokenId === tokenId) continue;
        const by = takes.tokenId === undefined ? undefined : state.tokens[takes.tokenId];
        // A row by the page of the DM's own is no row to players.
        const shown = by && covered(state, by) ? by.id : partys(state, c) ? c.id : undefined;
        const named = t && covered(state, t) ? t.id : c.id;
        if (shown !== undefined && shown !== named) say(seat.name, `an initiative roll for ${shown}'s row names ${named}`);
      }
    }
  }
}

/** The ids a value holds, but those of places, pictures and whose turn a condition counts, which more than one thing may name. */
function idsIn(value: unknown, out: Set<string> = new Set()): Set<string> {
  if (value === null || typeof value !== "object") return out;
  for (const [key, x] of Object.entries(value)) {
    if (typeof x !== "string") key === "anchor" || idsIn(x, out);
    else if ((key === "id" || key.endsWith("Id")) && key !== "sceneId" && key !== "assetId") out.add(x);
  }
  return out;
}

/** The automatic Unconscious, whose id is the same on every creature. */
const ON_EVERY_CREATURE = "unconscious@0";

/**
 * Where the ids in a covered token's copy tell more than the token: a
 * condition under another id than the token's own for it, which stays
 * through every change and is the same for every reader, or an id that
 * stands anywhere else in what the device holds, was sent or reads in the
 * Log.
 */
function sharedIds(state: RoomState, who: Viewer, copy: ProjectedState, held: ReadonlyMap<EntityKey, string>, sent: readonly string[], log: string): string[] {
  const out: string[] = [];
  for (const t of Object.values(state.tokens)) {
    const shown = copy.tokens[t.id];
    if (!shown || !covered(state, t) || playsToken(state, who, t) || !("inline" in shown.actor)) continue;
    const own = new Set([ON_EVERY_CREATURE, ...actorIn(state, t)!.effects.map((e) => copyEffectId(t.id, e.id))]);
    for (const e of (shown.actor.inline.effects ?? []) as Effect[]) if (!own.has(e.id)) out.push(`${t.id}'s ${e.key} has an id that is not that token's own`);
    const key = keys.token(t.id);
    for (const id of idsIn(shown)) {
      if (id === t.id || id === ON_EVERY_CREATURE) continue;
      const text = `"${id}"`;
      for (const [other, value] of held) if (other !== key && value.includes(text)) out.push(`${t.id}'s copy shares an id with ${other}`);
      if (log.includes(text)) out.push(`${t.id}'s copy shares an id with the Log`);
      for (const frame of sent) {
        if (!frame.includes(text)) continue;
        for (const c of (JSON.parse(frame) as { changes?: Change[] }).changes ?? []) if (c.key !== key && JSON.stringify(c).includes(text)) out.push(`${t.id}'s copy shares an id with a change to ${c.key}`);
      }
    }
  }
  return out;
}

// A run ----------------------------------------------------------------------

/** One place where a room says more than it may: a pair whose devices differ, or a copy against the rule. */
export type Finding = { kind: TwinKind | "one"; seed: number; step: number; action: string; device: string; what: string };

/** What the runs met, so a test can tell that they tested something. */
export type Met = { actions: Record<string, number>; inView: Record<string, number>; outOfView: Record<string, number>; steps: number; endings: Record<string, number> };
export const nothingMet = (): Met => ({ actions: Object.fromEntries([...Object.keys(ACTIONS), ...ROOM_ACTIONS].map((name) => [name, 0])), inView: {}, outOfView: {}, steps: 0, endings: {} });

/** Counts where the pair's token stands for a player who holds `shown`: in view, or what keeps it out. */
export function meets(met: Met, kind: TwinKind | "one", state: RoomState, shown: ReadonlySet<string>): void {
  const its = Object.values(state.tokens).filter((t) => t.id.startsWith("mask"));
  if (its.length === 0) return;
  if (its.some((t) => shown.has(`token:${t.id}`))) {
    met.inView[kind] = (met.inView[kind] ?? 0) + 1;
    return;
  }
  for (const t of its) {
    const why = `${kind}: ${t.visibility === "dm" ? "hidden by the DM" : t.sceneId === "s2" || t.sceneId !== state.meta.playerSceneId ? "on another map" : "behind a wall, the fog or the dark"}`;
    met.outOfView[why] = (met.outOfView[why] ?? 0) + 1;
  }
}

/** What a run does besides the ops: the DM's undo and redo, a reconnect, a restart from storage, and an export with its import, which ends it. */
const ROOM_ACTIONS = ["undo", "redo", "reconnect", "restart", "export and import"];

/** Where two values part, by path, the first few. */
function apart(a: unknown, b: unknown, path = "", out: string[] = []): string[] {
  if (out.length >= 4 || stableStringify(a ?? null) === stableStringify(b ?? null)) return out;
  if (a && b && typeof a === "object" && typeof b === "object" && Array.isArray(a) === Array.isArray(b)) {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) apart((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], path === "" ? key : `${path}.${key}`, out);
    return out;
  }
  if (typeof a === "string" && typeof b === "string" && a.startsWith("{") && b.startsWith("{")) return apart(JSON.parse(a), JSON.parse(b), path, out);
  const short = (x: unknown) => (x === undefined ? "nothing" : (stableStringify(x) ?? "").slice(0, 160));
  out.push(`${path}: ${short(a)} | ${short(b)}`);
  return out;
}

const parsed = (frames: readonly string[]) => frames.map((f) => {
  const m = JSON.parse(f) as { t?: string; changes?: Change[] };
  return m.changes ? Object.fromEntries(m.changes.map((c) => [c.key, "deleted" in c ? "deleted" : c.value])) : m;
});

/** What the DM did, as each room's undo takes it back: the histories it went to, once for each entry, latest last, and the rooms on both sides of it. */
type Step = { undo: HistoryScope[][]; raises: Raises; before: RoomState[]; after: RoomState[] };

/** Whether a step may give a player a creature's HP in more detail: by its setting, or by its owners, its standing or the party's own setting. */
type Raises = "a setting" | "a standing" | null;
const raisesHp = (moves: readonly Move[]): Raises => {
  const text = JSON.stringify(moves);
  return /"hpVisibility"|"token\.create"/.test(text) ? "a setting" : /"ownerIds"|"party"|"pcHpVisibleToParty"|"sys\.member/.test(text) ? "a standing" : null;
};

/** A pair of rooms, or a room alone, with whose token `mask` is and the source the run's actions are drawn from. */
export function roomsOf(kind: TwinKind | "one", seed: number): { r: () => number; rooms: RoomState[]; hero: string; apart: boolean } {
  const r = rng(seed * 31 + 7);
  const a = tableRoom(r, kind, seed);
  return { r, rooms: kind === "one" ? [a] : [a, twinOf(kind, a)], hero: disguised(kind, seed) ? "thorn" : KOR, apart: kind === "page" && hpApart(a) };
}

/** An action as each room takes it, or null where the first has nothing to do it with, the DM is refused, or the rooms would be no pair of the kind after it. */
export function movesOf(c: Ctx, action: string, states: readonly RoomState[], at: number): (Move | null)[][] | null {
  const { kind } = c;
  const drawn = ACTIONS[action]!(c);
  if (!drawn || drawn.length === 0) return null;
  const moves = kind === "absent" ? passed(states[0]!, drawn, at) : drawn;
  const lists: (Move | null)[][] = [moves];
  if (kind !== "one") lists.push(moves === drawn ? mapped(kind, moves, states[0]!, states[1]!) : action === "previous" ? [moves[0]!, ...moves.slice(1).map(() => null)] : [...moves.slice(1).map(() => null), moves.at(-1)!]);
  const after = states.map((state, i) => tried(state, lists[i]!, at));
  if (after.some((state) => state === null)) return null;
  // Whoever leaves takes nobody out of the party, which the run says after the step.
  if (kind !== "one" && action !== "a player leaves" && parted(kind, after[0]!, after[1]!)) return null;
  return lists;
}

/** Called after each step a run takes, for looking into one by its seed. */
export const trace: { at: ((step: number, action: string, moves: readonly (readonly (Move | null)[])[], states: readonly RoomState[]) => void) | null } = { at: null };

export function play(kind: TwinKind | "one", seed: number, steps: number, met: Met, found: (f: Finding) => void): void {
  const { r, rooms, hero, apart: numbersApart } = roomsOf(kind, seed);
  const desks = rooms.map((state) => new Desk(state));
  const [a, b] = [desks[0]!, desks[1]];
  const readings = desks.map((_, i) => new Reading(kind as TwinKind, i === 1));
  const done: Step[] = [];
  const taken: Step[] = [];
  const held = new Map<string, Map<string, LogEntry>>([["P1", new Map()], ["P2", new Map()]]);
  const exact = desks.map(() => new Map<string, number>());
  /** Who ever played the DM's own character in this run. */
  const played = new Set<string>();
  let earlier = desks.map((d) => d.state);
  const names = Object.keys(met.actions);
  const tries = new Map(names.map((name) => [name, 0]));
  let step = 0;
  let action = "the opening";
  let lately = action;
  const say = (device: string, what: string) => found({ kind, seed, step, action, device, what });
  const end = (why: string) => void (met.endings[why] = (met.endings[why] ?? 0) + 1);

  /** Compares and checks what every device was sent, and what it can read, after a step. `back` holds the rooms an undo or a redo went back to. */
  const check = (frames: Map<string, string[]>[], raises: Raises, back?: readonly RoomState[]) => {
    desks.forEach((d, i) => (readings[i]!.heroes = heroesOf(d.state)));
    if (b) {
      for (const { name } of WATCHERS) {
        const [x, y] = readings.map((reading, i) => reading.read(name, frames[i]!.get(name)!).map(byPlace));
        if (stableStringify(x) !== stableStringify(y)) for (const what of apart(parsed(x!), parsed(y!))) say(name, `frames ${what}`);
      }
      const start = a.state.meta.playerSceneId ?? "s1";
      // The file shows the floors as they are once a blackout ends, when a token of the character may be in view.
      if (a.state.scenes[start] && !(kind === "absent" && a.state.meta.view.blackout) && stableStringify(playerView(a.state, start)) !== stableStringify(playerView(b.state, start))) say("the DM", "the player view file");
    }
    const entries = desks.map(() => new Map<string, string>());
    for (const seat of WATCHERS.slice(0, 2)) {
      const lines = held.get(seat.name)!;
      const logs = desks.map((d, i) => d.log(seat.viewer, lines, (line) => (kind === "one" ? line : readings[i]!.line(`${seat.name}'s Log`, line))));
      for (const line of logs[0]!.entries) lines.set(line.id, line);
      desks.forEach(({ state }, i) => {
        for (const { data } of logs[i]!.entries) {
          const row = data?.type === "turn" ? state.encounter?.entries.find((e) => e.id === data.entryId) : undefined;
          const its = row?.tokenId === undefined && row?.characterId !== undefined ? state.characters[row.characterId] : undefined;
          if (its && !partys(state, its) && !playsCharacter(state, seat.viewer, its)) say(`${seat.name}'s Log`, `tells of the turn of ${its.id}'s own row`);
        }
      });
      const [x, y] = logs;
      if (y) {
        for (const what of apart(JSON.parse(byPlace(stableStringify(x!.entries))), JSON.parse(byPlace(stableStringify(y.entries))))) say(seat.name, `Log page ${what}`);
        for (const part of ["file", "open"] as const) if (x![part] !== y[part]) say(seat.name, `${part === "file" ? "exported Log" : "a page of the Log already open"}: ${apart(x![part].split("\n"), y[part].split("\n")).join("; ")}`);
      }
      logs.forEach((log, i) => {
        frames[i]!.set(`${seat.name}'s Log`, [log.file, log.open]);
        entries[i]!.set(seat.name, JSON.stringify(log.entries));
      });
    }
    desks.forEach((d, i) => {
      const { state } = d;
      const own = state.characters[KOR];
      for (const seat of d.devices) {
        const copy = projectState(state, seat.viewer, { sceneId: null });
        const fresh = copyKeys(copy);
        for (const key of new Set([...fresh.keys(), ...seat.fold.keys()])) if (fresh.get(key) !== seat.fold.get(key)) say(seat.name, `holds a stale ${key}: ${apart(JSON.parse(seat.fold.get(key) ?? "null"), JSON.parse(fresh.get(key) ?? "null")).join("; ")}`);
        for (const what of untold(state, seat, copy)) say(seat.name, what);
        for (const what of sharedIds(state, seat.viewer, copy, fresh, frames[i]!.get(seat.name) ?? [], entries[i]!.get(seat.name) ?? "")) say(seat.name, what);
        if (own && playsCharacter(state, seat.viewer, own)) played.add(seat.name);
        if (own && !partys(state, own) && !playsCharacter(state, seat.viewer, own)) {
          // Whoever played the character keeps the words they were told then on a page still open.
          const log = frames[i]!.get(`${seat.name}'s Log`) ?? [];
          for (const text of [...(frames[i]!.get(seat.name) ?? []), ...(played.has(seat.name) ? log.slice(0, 1) : log)]) {
            const at = text.search(PAGE_WORDS);
            if (at >= 0) say(seat.name, `reads the page: ...${text.slice(Math.max(0, at - 60), at + 30)}`);
          }
        }
        for (const t of Object.values(copy.tokens)) {
          const stored = state.tokens[t.id]!;
          const c = state.characters[refOf(stored) ?? ""];
          const at = `${seat.name} ${t.id}`;
          if (playsToken(state, seat.viewer, stored) || (c && !covered(state, stored))) {
            exact[i]!.delete(at);
            continue;
          }
          const now = rank("inline" in t.actor ? t.actor.inline : copy.characters[t.actor.ref]?.actor);
          const old = earlier[i]!.tokens[t.id];
          // A setting that starts to count, as the token's name is hidden or its character leaves the party, shows no more than words.
          // One that counted where an undo goes back to is the DM's own pick.
          const once = back?.[i]!.tokens[t.id];
          const picked = once !== undefined && covered(back![i]!, once) && once.hpVisibility === stored.hpVisibility;
          const counted = old !== undefined ? covered(earlier[i]!, old) : once === undefined || covered(back![i]!, once);
          const starts = c !== undefined && !counted && !picked;
          const was = starts ? 1 : raises || picked ? now : (exact[i]!.get(at) ?? now);
          if (now > Math.max(was, 1) && !(starts && raises === "a setting")) say(seat.name, `${t.id}'s HP went from ${starts ? "the party's to" : `${RANKS[was]} to`} ${RANKS[now]}`);
          exact[i]!.set(at, now);
        }
        if (raises) for (const at of exact[i]!.keys()) if (at.startsWith(`${seat.name} `) && !copy.tokens[at.slice(seat.name.length + 1)]) exact[i]!.delete(at);
      }
    });
    earlier = desks.map((d) => d.state);
  };

  check(desks.map((d) => d.frames()), "a setting");
  for (step = 1; step <= steps; step++) {
    // The least tried of a few in this run, so a seed gives the same run alone as among others.
    action = [pick(r, names), pick(r, names), pick(r, names)].sort((x, y) => tries.get(x)! - tries.get(y)!)[0]!;
    // Some steps come more often where they fit, such as a hit after its roll or
    // once its creature is in view, a save or a die after HP, a total after its
    // ask, and an undo or a redo after what it takes back, above all a creature
    // whose turns are counted.
    const last = lately;
    if (taken.length > 0 && chance(r, 0.4)) action = "redo";
    else if ((last.includes("roll by") && chance(r, 0.3)) || (/^(move into view|show the token|floor)/.test(last) && chance(r, 0.3))) action = "hit that cites its roll";
    else if (/^(HP|life) by/.test(last) && chance(r, 0.4)) action = `${a.state.characters[hero]?.actor.life === "dying" ? "death save" : "Hit Point Die"} by ${pick(r, ["token", "page"])}`;
    else if (last.startsWith("asked to save") && chance(r, 0.6)) action = "asked for a total";
    else if (last === "lend the token" && chance(r, 0.6)) action = pick(r, ["its player acts", "take the token back"]);
    else if (last.startsWith("condition by it") && chance(r, 0.15)) action = "delete the character";
    else if (last.startsWith("delete") && chance(r, 0.6)) action = "undo";
    else if (/^(HP|condition|life|hide|show|lend|mark)/.test(last) && chance(r, 0.2)) action = "undo";
    else if (!a.state.encounter && chance(r, 0.12)) action = "start";
    else if (a.state.encounter && chance(r, 0.04)) action = "roll by token";
    else if (chance(r, 0.05)) action = "condition on it until a turn";
    lately = action;
    tries.set(action, tries.get(action)! + 1);
    const c: Ctx = { r, kind, s: a.state, hero, apart: numbersApart, n: step };
    const at = (step + 2) * 100;
    if (action === "export and import") {
      if (step < steps * 0.7) continue;
      met.actions[action]!++;
      for (const d of desks) d.importIt();
      check(desks.map((d) => d.frames()), "a setting");
      end("imported");
      return;
    }
    if (action === "reconnect" || action === "restart") {
      met.actions[action]!++;
      const snapshot = chance(r, 0.5);
      if (action === "restart") done.length = taken.length = 0;
      for (const d of desks) if (action === "restart") d.restart(snapshot);
        else d.connect();
      check(desks.map((d) => d.frames()), null);
      continue;
    }
    if (action === "undo" || action === "redo") {
      const back = action === "undo" ? done : taken;
      // Play and Setup have an Undo each, so a step may go back past later ones of the other's.
      const behind = action === "undo" && chance(r, 0.25) ? back.findLastIndex((one, i) => i < back.length - 1 && back.slice(i + 1).every((later) => later.undo.every((scopes, room) => scopes.every((scope) => !one.undo[room]!.includes(scope))))) : -1;
      const last = back.splice(behind, 1)[0];
      if (!last) continue;
      met.actions[action]!++;
      const folds = desks.map((d) => d.devices.slice(0, 2).map((seat) => new Map(seat.fold)));
      const most = Math.max(...last.undo.map((scopes) => scopes.length));
      const answers = desks.map((d, i) => {
        const list = [...last.undo[i]!.map((scope): Move => (action === "undo" ? { undo: scope } : { redo: scope })), ...Array<null>(most - last.undo[i]!.length).fill(null)];
        return d.step(at, action === "undo" ? list.reverse() : list);
      });
      trace.at?.(step, action, last.undo.map(() => []), desks.map((d) => d.state));
      const ok = answers.map((list) => list.every((x) => x === "ok" || x === "nothing sent"));
      if (ok.every((x) => x)) (action === "undo" ? taken : done).push(last);
      else {
        for (const d of desks) d.table.stacks = new UndoStacks();
        done.length = taken.length = 0;
      }
      const why = b && kind !== "one" ? (ok[0] !== ok[1] || (!ok[0] && answers.some((list) => list.includes("ok"))) ? "an undo refused in one room" : parted(kind, a.state, b.state)) : null;
      if (why) return end(why);
      const frames = desks.map((d) => d.frames());
      desks.forEach((d, i) => uncorrected(d.state, at, d.devices.slice(0, 2), folds[i]!, frames[i]!, say));
      check(frames, last.raises, action === "undo" ? last.before : last.after);
      continue;
    }
    const lists = movesOf(c, action, desks.map((d) => d.state), at);
    if (!lists) continue;
    const moves = lists[0] as Move[];
    met.actions[action]!++;
    met.steps++;
    const before = desks.map((d) => d.depths());
    const states = desks.map((d) => d.state);
    if (action === "a player asks about it" && hero === KOR) for (const what of tells(a.state, moves, at)) say("P1 or P2", what);
    const answers = desks.map((d, i) => d.step(at, lists[i]!));
    trace.at?.(step, action, lists, desks.map((d) => d.state));
    // A stranger's own player knows whose it is, and a borrower the name on the page.
    if (b) moves.forEach((m, i) => {
      if ("op" in m && kind === "page" && m.who === ZED) answers[1]![i] = answers[1]![i]!.replaceAll(PAGE_NAMES[1], PAGE_NAMES[0]);
      if ("op" in m && m.who.role === "player" && !(kind === "which" && m.who === P3) && lists[1]![i] !== null && answers[0]![i] !== answers[1]![i]) say(m.who.memberId, `${m.op.t} is answered "${answers[0]![i]}" | "${answers[1]![i]}"`);
    });
    const grew = desks.map((d) => d.depths());
    const undo = desks.map((_, i) => (["play", "setup"] as const).flatMap((scope) => Array<HistoryScope>(Math.max(0, grew[i]![scope] - before[i]![scope])).fill(scope)));
    if (undo.some((scopes) => scopes.length > 0)) {
      done.push({ undo, raises: raisesHp(moves), before: states, after: desks.map((d) => d.state) });
      taken.length = 0;
    }
    for (const [i, d] of desks.entries()) for (const c of Object.values(d.state.characters)) {
      const was = states[i]!.characters[c.id];
      if (action === "a player leaves" && was && partys(states[i]!, was) && !partys(d.state, c)) say("everyone", `${c.id} left the party with its player`);
    }
    const why = kind === "one" ? null : parted(kind, a.state, b!.state);
    if (why) return end(why);
    const frames = desks.map((d) => d.frames());
    desks.forEach((d, i) => toldOfIts(d.state, lists[i]!, at, frames[i]!, say));
    desks.forEach((d, i) => namedAsItsRow(d.state, lists[i]!, at, d.devices, frames[i]!, say));
    desks.forEach((d, i) => toldByPage(d.state, at, frames[i]!, say));
    check(frames, raisesHp(moves));
    meets(met, kind, a.state, new Set(a.devices[0]!.fold.keys()));
  }
  end("all its steps");
}

/**
 * Says where the DM's undo changed the HP, life or conditions a player reads
 * on a token and told them of no correction, as they are told for any
 * creature, or told them of one when nothing they hold changed.
 */
function uncorrected(state: RoomState, at: number, seats: readonly Device[], folds: readonly Map<EntityKey, string>[], frames: Map<string, string[]>, say: (device: string, what: string) => void): void {
  for (const [i, seat] of seats.entries()) {
    // A line that waited for its creature to be seen comes with its own op's number, so only this batch's count.
    const told = linesTold(frames, seat.name).some((c) => Math.floor(opOf(c.key) / 100) * 100 === at && (c.value as LogEntry).data?.type === "correction");
    const changed = [...seat.fold.keys()].filter((key) => /^(token|character):/.test(key) && folds[i]!.get(key) !== seat.fold.get(key));
    const hurt = changed.filter((key) => {
      if (!folds[i]!.has(key)) return false;
      const [was, now] = [folds[i]!.get(key)!, seat.fold.get(key)!].map((text) => (JSON.parse(text) as { actor: { inline?: Partial<Actor> } }).actor.inline);
      return was && now && (["hp", "life"] as const).some((field) => was[field] !== undefined && now[field] !== undefined && stableStringify(was[field]) !== stableStringify(now[field]));
    });
    const its = hurt.map((key) => state.tokens[key.slice("token:".length)]).find((t) => t && covered(state, t));
    if (its && !told) say(seat.name, `isn't told that ${its.id} was put back`);
    if (told && changed.length === 0) say(seat.name, "is told of a correction to nothing they hold");
  }
}

/** The lines of the Log a device was sent in these frames. */
const linesTold = (frames: Map<string, string[]>, device: string): (Change & { value: unknown })[] =>
  frames.get(device)!.flatMap((f) => ((JSON.parse(f) as { changes?: Change[] }).changes ?? []).flatMap((c) => (c.key.startsWith("log:") && !("deleted" in c) ? [c as Change & { value: unknown }] : [])));
/** The number of the op a line is from. */
const opOf = (key: string): number => Number(key.split(":")[1]);

/**
 * Says where a line tells a player of the HP, life or conditions of a
 * character that they read by its name alone as the op ends, or names a
 * character as the source of a hit where no token in their copy says it
 * plays that character.
 */
function toldByPage(state: RoomState, at: number, frames: Map<string, string[]>, say: (device: string, what: string) => void): void {
  for (const { name, viewer } of WATCHERS) {
    const { tokens } = projectState(state, viewer, { sceneId: null });
    for (const line of linesTold(frames, name)) {
      const data = (line.value as LogEntry).data as { type: string; tokenId?: string; characterId?: string; left?: unknown; label?: string; source?: { creatures?: ActorTarget[] } } | undefined;
      if (opOf(line.key) >= at) for (const ref of data?.source?.creatures ?? []) {
        const from = "characterId" in ref ? state.characters[ref.characterId] : undefined;
        if (from && !playsCharacter(state, viewer, from) && !(partys(state, from) && plays(state, from.id).some((t) => !t.nameHidden && tokens[t.id]))) say(name, `is told that a hit came from ${from.id}`);
      }
      const c = data?.tokenId === undefined && data?.characterId !== undefined ? state.characters[data.characterId] : undefined;
      if (!c || opOf(line.key) < at || playsCharacter(state, viewer, c) || !nameAlone(state, tokens, c)) continue;
      if (ABOUT_ITS_HEALTH.has(data!.type) || (data!.type === "rest" && (data!.left !== undefined || data!.label !== undefined))) say(name, `is told of ${c.id}'s ${data!.type} while its entry is blank`);
    }
  }
}

/** Says where a line about what was done to a token that doesn't tell whom it plays names that character or a token that does. */
function toldOfIts(state: RoomState, moves: readonly (Move | null)[], at: number, frames: Map<string, string[]>, say: (device: string, what: string) => void): void {
  for (const [i, m] of moves.entries()) {
    const id = JSON.stringify(m).match(/"(?:target|creature)":\{"tokenId":"([^"]+)"\}/)?.[1];
    const t = id === undefined ? undefined : state.tokens[id];
    // An initiative roll goes by the row that takes its total (`namedAsItsRow`).
    if (!t || !covered(state, t) || JSON.stringify(m).includes('"initiative":true')) continue;
    const its = [refOf(t)!, ...plays(state, refOf(t)!).filter((o) => o.id !== t.id && !o.nameHidden).map((o) => o.id)];
    for (const { name, viewer } of WATCHERS) {
      if (playsToken(state, viewer, t)) continue;
      for (const line of linesTold(frames, name)) if (opOf(line.key) === at + i && its.some((one) => JSON.stringify(line).includes(`"${one}"`))) say(name, `is told of ${t.id} by its character: ${JSON.stringify(line).slice(0, 300)}`);
    }
  }
}

/** The rooms' states with the moves taken, or null where the DM's own is refused, which then goes to neither. */
function tried(state: RoomState, moves: readonly (Move | null)[], at: number): RoomState | null {
  let next = state;
  for (const [i, m] of moves.entries()) {
    if (m === null || !("op" in m)) continue;
    const { op } = answerOf(next, m, at + i);
    const r = op && applyOp(next, op, m.who, env(at + i));
    if (r?.ok) next = r.state;
    else if (m.who.role === "dm") return null;
  }
  return next;
}

/** A Next or Previous carried on past every row of a creature nobody has seen, in one batch, so no device waits on its turn. */
function passed(state: RoomState, moves: Move[], at: number): Move[] {
  const only = moves[0]!;
  if (moves.length !== 1 || !("op" in only) || (only.op.t !== "encounter.next" && only.op.t !== "encounter.prev")) return moves;
  const out = [only];
  for (let i = 0; i < 4; i++) {
    const active = tried(state, out, at)?.encounter?.activeEntryId;
    if (active !== `row-${KOR}` && !active?.startsWith("row-mask")) break;
    out.push(only);
  }
  return out;
}

/** The asks of players whose answer tells a character or a token their copy lacks from one that never was. */
function tells(state: RoomState, moves: readonly Move[], at: number): string[] {
  return moves.flatMap((m) => {
    if (!("op" in m)) return [];
    const copy = projectState(state, m.who, { sceneId: null });
    const text = JSON.stringify(m.op);
    const id = text.match(/"(kor|mask[^"]*)"/)?.[1];
    const own = state.characters[KOR];
    if (id === undefined || copy.tokens[id] || (id === KOR && (!own || partys(state, own) || playsCharacter(state, m.who, own)))) return [];
    const [said, nobody] = [m.op, JSON.parse(text.replaceAll(`"${id}"`, '"ghost"')) as Op].map((op) => answerOf(state, { who: m.who, op }, at).said);
    return said === nobody ? [] : [`${m.op.t} on ${id === KOR ? "the character" : "its token"} is answered "${said}", and on nothing "${nobody}"`];
  });
}
