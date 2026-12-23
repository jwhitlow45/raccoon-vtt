import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { describe, test } from "node:test";
import { lineAudience } from "./logRings.ts";
import type { RoomState, Viewer } from "./model.ts";
import { canApply, DICE_IN_FIGHT, REST_IN_FIGHT } from "./permissions.ts";
import { opSchema, type Op } from "./protocol.ts";
import { hash128, holdsCharacter, projectStateForOp, stableStringify, type ProjectedState } from "./project.ts";
import { readEntity } from "./keys.ts";
import { guardHash } from "./reducer/tx.ts";
import { asPlayerCopy } from "./rankTestutil.ts";
import { storedFogOff } from "./secretDoorTestutil.ts";
import { applyOp, type Env } from "./reducer.ts";
import { seenWhole } from "./rules/path.ts";
import { DOOR_COVER_OP_VERSION, NUMBERING_OP_VERSION, WALK_TRIM_OP_VERSION } from "./migrate.ts";
import { DM, P1, P2, env, randomOp, randomState, rng } from "./testutil.ts";

/**
 * Square scenes are byte for byte as before hex grids
 * (docs/design/design-v1-hex-grids.md section 10): random rooms, every scene of
 * them on squares, go through random ops, and every permission decision,
 * every state the reducer leaves, every answer it gives, every viewer's
 * projection and the undo of each step hash as they did on the build
 * before hex grids. The fixture holds those hashes, one per seed, beside
 * a hash of the inputs.
 *
 * The inputs come from testutil.ts's generators. When those change, the
 * inputs' hash no longer matches and the test says so: write the fixture
 * again on the parent of the change that moved the generators, with
 * HEX_GOLDEN=write, so it records what the code did before.
 */

const FIXTURE = new URL("./hex.golden.fixture.json", import.meta.url);
const SEEDS = 120;
const OPS = 40;
const deps = { canUseAsset: () => true };
const VIEWS: readonly [Viewer, string][] = [
  [DM, "s1"],
  [P1, "s1"],
  [P2, "s2"],
];

/*
 * Map discovery's collections hold nothing on these rooms, and so say
 * nothing the build before held. The played marks a move of the players
 * writes are bookkeeping no build before wrote, so they are left out with
 * their keys (docs/design/design-v1-map-discovery.md 5.5).
 */
const DISCOVERY = ["memory", "memoryBy", "memoryShared"] as const;

function stored(state: RoomState): string {
  const room = { ...state } as Record<string, unknown>;
  delete room.playedScenes;
  room.log = withReminders(state, state.log);
  if (state.reminded) room.reminded = remindedBefore(state, state.reminded);
  for (const field of DISCOVERY) if (Object.keys((room[field] as object | undefined) ?? {}).length === 0) delete room[field];
  return stableStringify(room);
}

/*
 * What map discovery changed in a player's copy of a scene with fog on, by
 * design, left out of its hash: the chunks they hold and the scene copy's
 * automatic walls rule (docs/design/design-v1-map-discovery.md 5.2), the route
 * corners of a private leg on a scene with vision (decision 12), and which
 * area reminders there they read (onFoggedArea). Legs seen whole keep their
 * corners. Scenes with fog off stay byte for byte, and so does everything
 * else on those with it, but for square scenes with automatic walls, whose
 * copies are cut from held ground since D-261110-530: those are read with
 * their chunks and rule as the stored build gave them (storedFogOff).
 */
/**
 * A viewer's projection as the fixture hashes it: a player's in the form this build sends it (rankTestutil.ts), a
 * creature's companion link read as stored, as the build before change format 65 read it (companionByCopy).
 */
function copyOf(state: RoomState, viewer: Viewer, sceneId: string): ProjectedState {
  const view = asNumberedBefore(state, viewer, projectStateForOp(state, viewer, { sceneId }, { opVersion: WALK_TRIM_OP_VERSION - 1 }));
  return viewer.role === "dm" ? view : storedFogOff(state, asPlayerCopy(view));
}

function seenBy(state: RoomState, viewer: Viewer, view: ProjectedState): string {
  if (viewer.role === "dm") {
    // Retained undo ids are derived view metadata absent from the historical build.
    // Compare all stored meta fields. Dedicated log tests cover undo retention.
    const { hpUndoLogIds: _undo, ...meta } = view.meta;
    // So are the creatures the DM's rows stand for (D-261128-044), and those the DM's trap and fall cards name away (D-261128-037).
    const encounter = view.encounter && { ...view.encounter, entries: view.encounter.entries.map(({ creature: _creature, ...row }) => row) };
    const traps = Object.fromEntries(Object.entries(view.traps).map(([id, { away: _away, ...trap }]) => [id, trap]));
    const falls = view.falls && { falls: Object.fromEntries(Object.entries(view.falls).map(([id, { away: _away, ...card }]) => [id, card])) };
    return stableStringify({ ...view, meta, encounter, traps, ...falls, log: withReminders(state, view.log) });
  }
  const fogged = (sceneId: string) => state.scenes[sceneId]?.fogEnabled === true;
  const out = { ...view, log: view.log.filter((line) => !onFoggedArea(state, line)) } as Record<string, unknown>;
  out.buildChunks = Object.fromEntries(Object.entries(view.buildChunks).filter(([, chunk]) => !fogged(chunk.sceneId)));
  out.scenes = Object.fromEntries(
    Object.entries(view.scenes).map(([id, scene]) => {
      if (!fogged(id)) return [id, scene];
      const { autoWalls: _autoWalls, ...rest } = scene as Record<string, unknown>;
      return [id, rest];
    }),
  );
  out.tokens = Object.fromEntries(
    Object.entries(view.tokens).map(([id, token]) => {
      const path = token.path;
      if (!path || !fogged(token.sceneId) || state.scenes[token.sceneId]?.vision?.on !== true) return [id, token];
      const real = state.tokens[id]?.path?.stops;
      return [id, { ...token, path: { ...path, stops: path.stops.map((stop, k) => (real && seenWhole(real, k, true) ? stop : (({ via: _via, ...rest }) => rest)(stop))) } }];
    }),
  );
  // The historical build sent a caster the player cannot see as null. Now the copy leaves it out, as it leaves out a deleted one.
  out.templates = Object.fromEntries(
    Object.entries(view.templates).map(([id, template]) => [id, template.casterId === undefined && state.templates[id]?.casterId !== undefined ? { ...template, casterId: null } : template]),
  );
  return stableStringify(out);
}

/*
 * A player's refusal of an op on a scene with fog on, in words the touch
 * rule may change by design (docs/design/design-v1-map-discovery.md 6, decision
 * 11): what stopped a move, a resize or a placement, its code kept, and a
 * door's answers but the DM's own, words and code: reach is now judged
 * before whether the door is still there, and a door on ground the player
 * does not hold is gone to them before its opener, reach or lock is asked
 * (rule 1). Every other refusal stays, and so does every refusal of an op
 * on a scene with fog off.
 */
const TOUCH_WORDS = new Set(["A wall is in the way.", "A ledge is in the way.", "Something blocks the way.", "a wall is in the way", "a ledge is in the way", "something blocks the way", "No room to grow here.", "no room to grow here", "it only squeezes where an opening is too narrow for it"]);
const DOOR_WORDS = new Set(["that is not here", "Too far from the door.", "Something blocks the way.", "Choose who opens the door.", "It's locked."]);

function touchBlind(state: RoomState, who: Viewer, op: Op, code: string, message: string): string {
  const said = lacksCharacter(state, who, op) && code === "gone" ? "forbidden: that is not yours" : `${code}: ${message}`;
  const sceneId = opScene(state, op);
  if (who.role === "dm" || sceneId === null || state.scenes[sceneId]?.fogEnabled !== true) return said;
  // Gone, too far and the opener's question trade codes as well as words, so neither is kept.
  if (op.t === "door.set") return DOOR_WORDS.has(message) ? "a door's answer" : said;
  return TOUCH_WORDS.has(message) ? `${code}: stopped` : said;
}

/** Whether a player's op names a character their copy lacks, or a row by that character's page, which answers as an id nobody has, where the build before said whose it is. */
function lacksCharacter(state: RoomState, who: Viewer, op: Op): boolean {
  // A roll's answer that names no roll was gone before it named a creature.
  if (op.t === "roll.answer") return false;
  const target = op.t === "companionBlock.create" ? op.block : "target" in op ? op.target : op;
  const companion = op.t === "token.create" ? op.token.companion : undefined;
  const row = "entryId" in op ? pageRow(state, op.entryId) : undefined;
  const id = companion ? companion.of : row ? row.characterId : typeof target === "object" && "characterId" in target ? target.characterId : undefined;
  const character = id === undefined ? undefined : state.characters[id];
  return character !== undefined && !holdsCharacter(state, who, character);
}

/** The row that stands for a character by its page alone, if the id names one. */
const pageRow = (state: RoomState, entryId: string | undefined) => state.encounter?.entries.find((e) => e.id === entryId && e.tokenId === undefined);

/** Whether a player's effect counts the turns of such a row their copy lacks, which the build before took, with nothing else wrong with the op. */
function countsUnheld(state: RoomState, who: Viewer, op: Op, code: string): boolean {
  if (who.role === "dm" || code !== "gone" || op.t !== "actor.effect.add") return false;
  const { duration, ...effect } = op.effect;
  if (!canApply({ ...op, effect }, who, state, deps).ok) return false;
  const row = duration !== undefined && duration.mode !== "span" && "entryId" in duration.of ? pageRow(state, duration.of.entryId) : undefined;
  const character = row?.characterId === undefined ? undefined : state.characters[row.characterId];
  return character !== undefined && !holdsCharacter(state, who, character);
}

/** A second row for a creature, which the build before took (one row a creature, D-261128-041, 045). */
function oneRowRefused(op: Op, message: string): boolean {
  return (op.t === "encounter.start" || op.t === "encounter.add") && / is already in the fight(, so no one was added\. Press again to add the rest)?\.$/.test(message);
}

/** A player's rest, or a Hit Point Die they spend, while their copy holds a fight, which the build before let through (D-261222-320). It is the last check, so nothing else was wrong with the op. */
function restWaits(state: RoomState, who: Viewer, op: Op, code: string, message: string): boolean {
  if (who.role === "dm" || !state.encounter || code !== "forbidden") return false;
  if (op.t === "actor.rest") return message === REST_IN_FIGHT;
  const spends = op.t === "actor.hitDieRoll" || (op.t === "actor.use" && op.use.kind === "hitDie" && !op.back);
  return spends && message === DICE_IN_FIGHT;
}

/** The scene an op the touch rule judges acts on, or null for one it never judges. */
function opScene(state: RoomState, op: Op): string | null {
  const of = (tokenId: string | undefined) => (tokenId === undefined ? null : (state.tokens[tokenId]?.sceneId ?? null));
  switch (op.t) {
    case "token.move":
    case "token.update":
    case "token.attach":
    case "token.detach":
      return of(op.tokenId);
    case "token.moveMany":
      return of(op.moves[0]?.tokenId);
    case "token.create":
      return op.token.sceneId;
    case "door.set":
      return op.sceneId;
    case "sys.restore": {
      const entry = op.entries.find((e) => e.key.startsWith("token:"));
      return entry ? of(entry.key.slice("token:".length)) : null;
    }
    default:
      return null;
  }
}

/*
 * An area's reminder about a creature on a scene with fog on, or one no
 * longer in the room: map discovery reads its rays against each player's
 * live ground (docs/design/design-v1-map-discovery.md decision 13), so whom it is
 * for may change by design, and with that how many copies are written (one
 * for those who saw it, one for the DM alone) and the numbers they take.
 * Such lines are kept as the reminders they give, each once, without ids
 * or audience (withReminders), and a player's copy leaves them out, since
 * there whether they hold one is whom it is for.
 */
function onFoggedArea(state: RoomState, line: RoomState["log"][number]): boolean {
  return line.data?.type === "area" && foggedCreature(state, line.data.tokenId);
}

function foggedCreature(state: RoomState, tokenId: string): boolean {
  const token = state.tokens[tokenId];
  return !token || state.scenes[token.sceneId]?.fogEnabled === true;
}

/* Lines with those reminders taken out and put after them as a sorted set of what each says, its marks of who saw it left out. */
function withReminders(state: RoomState, lines: readonly RoomState["log"][number][]): unknown[] {
  return [...lines.filter((line) => !onFoggedArea(state, line)), ...reminders(state, lines)];
}

function reminders(state: RoomState, lines: readonly RoomState["log"][number][]): string[] {
  const said = new Set<string>();
  for (const line of lines) {
    if (!onFoggedArea(state, line) || line.data?.type !== "area") continue;
    const { seen: _seen, seenBy: _seenBy, hidden: _hidden, ...data } = line.data;
    said.add(stableStringify({ at: line.at, kind: line.kind, data }));
  }
  return [...said].sort();
}

/*
 * The record of who read which reminders this turn, its pairs about such
 * creatures gathered from every audience into one, so it keeps which
 * reminders were given but not to whom.
 */
function remindedBefore(state: RoomState, reminded: NonNullable<RoomState["reminded"]>): unknown {
  const masked: Record<string, Record<string, number>> = {};
  const pairs = (p: Record<string, Record<string, number>> | undefined) => {
    if (!p) return undefined;
    const out: Record<string, Record<string, number>> = {};
    for (const [area, byToken] of Object.entries(p)) {
      for (const [tokenId, mask] of Object.entries(byToken)) {
        const into = foggedCreature(state, tokenId) ? masked : out;
        into[area] = { ...into[area], [tokenId]: (into[area]?.[tokenId] ?? 0) | mask };
      }
    }
    return Object.keys(out).length > 0 ? out : undefined;
  };
  const shared = pairs(reminded.shared);
  const players = Object.fromEntries(Object.entries(reminded.players ?? {}).flatMap(([id, p]) => (pairs(p) ? [[id, pairs(p)]] : [])));
  const dm = pairs(reminded.dm);
  return { shared, players: Object.keys(players).length > 0 ? players : undefined, dm, masked: Object.keys(masked).length > 0 ? masked : undefined };
}

/*
 * The keys a step touched, in its order, but the played marks and the log
 * keys of those reminders, before or after it: a copy for an audience may
 * now be written or not, or numbered for the DM at once rather than settled
 * there, so those keys differ by design. So do those of no line before or
 * after the step, numbers a reminder took and gave back as it settled.
 */
function touchedBefore(touched: readonly string[], before: RoomState, after: RoomState): string {
  const lines = [...before.log, ...after.log];
  const area = new Set(lines.filter((line) => onFoggedArea(after, line) || onFoggedArea(before, line)).map((line) => `log:${line.id}`));
  const held = new Set(lines.map((line) => `log:${line.id}`));
  return touched.filter((key) => !key.startsWith("played:") && !(key.startsWith("log:") && (area.has(key) || !held.has(key)))).join(",");
}

function answer(before: RoomState, result: ReturnType<typeof applyOp>): string[] {
  if (!result.ok) return [`refused ${result.code}: ${result.message}`];
  const out = [hash128(stored(result.state)), String(result.global), touchedBefore(result.touched, before, result.state)];
  for (const line of result.log) if (!onFoggedArea(result.state, line)) out.push(`${line.id} ${lineAudience(line)}`);
  out.push(...reminders(result.state, result.log));
  return out;
}

/**
 * Secret door covers came after this fixture (docs/design/design-v1-maps-vision.md 2.1), and only an edge op writes
 * one, so an edge op goes in as one stored just before them: it writes none, and the room reads as the build before.
 */
function beforeCovers(op: Op, at: Env): Env {
  return op.t === "build.edge" ? { ...at, opVersion: DOOR_COVER_OP_VERSION - 1 } : beforeNumbers(at);
}

/**
 * Creature numbers the table gives came after this fixture too
 * (shared/numbering.ts): from op version 60 a made creature takes no
 * number and an undo's guard leaves numbers out. So every op goes in as one
 * stored just before them, and the rooms number as the build before did.
 */
function beforeNumbers(at: Env): Env {
  return { ...at, opVersion: NUMBERING_OP_VERSION - 1 };
}

/** An HP line's undo, built as the server builds it, with its guards hashed as the build before hashed them, numbers included. */
function guardedBefore(op: Op, state: RoomState): Op {
  if (op.t !== "sys.restore") return op;
  const entries = op.entries.map((entry) => (entry.expectHash === undefined ? entry : { ...entry, expectHash: guardHash(entry.key, readEntity(state, entry.key), NUMBERING_OP_VERSION - 1) }));
  return { ...op, entries };
}

/**
 * A copy's numbers are the table's now, and these rooms met no creature, so
 * no copy carries one. Each copy is hashed with the numbers the build
 * before sent it: the stored number, but on a player's copy of a creature
 * they do not own, which carries no owners, none while its name is hidden.
 */
function asNumberedBefore(state: RoomState, viewer: Viewer, view: ProjectedState): ProjectedState {
  const tokens = Object.entries(view.tokens).map(([id, token]) => {
    const { number: _table, ...rest } = token;
    const real = state.tokens[id];
    const hidden = viewer.role === "player" && token.ownerIds === undefined && real?.nameHidden === true;
    const stored = hidden ? undefined : real?.number;
    return [id, stored === undefined ? rest : { ...rest, number: stored }];
  });
  return { ...view, tokens: Object.fromEntries(tokens) };
}

function run(seed: number): { input: string; output: string } {
  const r = rng(seed);
  let state: RoomState = randomState(r);
  const inputs: string[] = [stored(state)];
  const outputs: string[] = [];
  for (let i = 0; i < OPS; i++) {
    // Every fourth op is a player's, the two taking turns.
    const who = i % 4 === 3 ? (Math.floor(i / 4) % 2 === 0 ? P1 : P2) : DM;
    const op = guardedBefore(opSchema.parse(randomOp(r, state, who)), state);
    inputs.push(stableStringify(op));
    const decision = canApply(op, who, state, deps);
    outputs.push(decision.ok || oneRowRefused(op, decision.message) || restWaits(state, who, op, decision.code, decision.message) || countsUnheld(state, who, op, decision.code) ? "allowed" : touchBlind(state, who, op, decision.code, decision.message));
    const result = applyOp(state, op, who, beforeCovers(op, env(100 + i)));
    outputs.push(...answer(state, result));
    if (!result.ok) continue;
    const inverse = result.inverse;
    outputs.push(inverse === null ? "no undo" : hash128(stableStringify(inverse)));
    if (inverse !== null && i % 3 === 0) {
      // The step's undo, as the server builds it: through the same restore every undo and redo takes.
      const undo: Op = { t: "sys.restore", entries: inverse, from: "undo", deps: true };
      outputs.push(...answer(result.state, applyOp(result.state, undo, DM, beforeNumbers(env(1_000 + i)))));
    }
    state = result.state;
    for (const [viewer, sceneId] of VIEWS) outputs.push(hash128(seenBy(state, viewer, copyOf(state, viewer, sceneId))));
  }
  return { input: hash128(inputs.join("\n")), output: hash128(outputs.join("\n")) };
}

describe("square scenes as before hex grids", () => {
  test("random rooms and ops get the same decisions, states, answers, projections and undos", () => {
    const got = Array.from({ length: SEEDS }, (_, i) => run(i + 1));
    if (process.env.HEX_GOLDEN === "write") {
      writeFileSync(FIXTURE, `${JSON.stringify(got, null, 1)}\n`);
      return;
    }
    const want = JSON.parse(readFileSync(FIXTURE, "utf8")) as { input: string; output: string }[];
    assert.equal(want.length, SEEDS);
    for (const [i, w] of want.entries()) {
      assert.equal(got[i]!.input, w.input, `seed ${i + 1}: the generators changed, so the fixture compares other rooms (see the note above)`);
      assert.equal(got[i]!.output, w.output, `seed ${i + 1}: a square room changed`);
    }
  });
});
