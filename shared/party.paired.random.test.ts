import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { exploreOps, floorsExplored } from "#server/rooms/explore.ts";
import { wall } from "./discoveryTestutil.ts";
import { resolveDiceOp, type DiceOp } from "./dice/resolve.ts";
import { lineAudience } from "./logRings.ts";
import { ORDER_REVEALS, type GridShape, type LogEvent, type RoomState, type Scene, type Token, type Viewer } from "./model.ts";
import { canApply } from "./permissions.ts";
import { eventReach, ownsToken, projectState, stableStringify, type ProjectedState } from "./project.ts";
import { opSchema, type Op, type RestoreEntry } from "./protocol.ts";
import { applyOp, type Applied, type ApplyResult } from "./reducer.ts";
import { placedOnHex } from "./rules/footprint.ts";
import { gridOfShape } from "./rules/grid.ts";
import type { HexGrid } from "./rules/hex.ts";
import { DM, P1, P2, actor, chance, character, env, int, member, pick, randomDiceRoll, randomOp, rng, room, scene, token, trap } from "./testutil.ts";

/*
 * What the DM's party mark shows, held against rooms that show the same by
 * an older rule (docs/design/design-v1-prepared-party.md 6 and 11). Each run
 * takes one random room twice, with Thorn in the party a different way in
 * each, and drives both by the same ops, with the server's explore step
 * after every one:
 *
 * - PV1, mark equals a player: while no scene is per player, every viewer
 *   who owns no part of Thorn gets the same bytes whether Thorn is marked
 *   and nobody's or marked and Zed's. So each reader of the party counts the
 *   mark, and the mark shows nobody more than a player would. Two things
 *   stay out of the runs, since they are a player's and never the mark's: a
 *   Ready action's words, and Thorn's companions.
 * - PV1, on a played character: the mark changes nothing for anybody but
 *   itself, per-player scenes and Zed's own view included.
 * - PV2, mark equals shared sight: on per-player scenes with no fight, every
 *   viewer's sight, fog, floors and creatures are the same whether Thorn is
 *   marked or each of its tokens shares its sight with the party.
 * - PV3, the mark grants nothing owned: marking any character leaves every
 *   list of owners, and what they alone are given, as it was, and gives no
 *   line already written a reader outside its audience.
 */

const ZED: Viewer = { memberId: "zed", role: "player" };
const DISPLAY: Viewer = { memberId: "display:abcdefghijkl", role: "player" };
/** Everyone who owns no part of Thorn: two players of other characters, and the TV. */
const OTHERS = [P1, P2, DISPLAY];
const SERVER: Viewer = { memberId: "server", role: "dm" };
/** What the DM calls Thorn on some of its tokens, and what others show players in its name's place. */
const STRANGER = "A stranger";
const DISGUISE = { nameHidden: true, publicName: "Hooded figure" };
const SEEDS = 60;
const STEPS = 28;

type Kind = { shape: GridShape | null; floors: boolean; vision: boolean; perPlayer: boolean };

const SHAPES = [null, "hexRows", "hexColumns"] as const;

/** Every mix of grid, floors and sight by turns, so no seed count leaves one out. */
function kindOf(seed: number, sight: readonly ("none" | "party" | "perPlayer")[]): Kind {
  const at = sight[seed % sight.length]!;
  const rest = Math.floor(seed / sight.length);
  return { shape: SHAPES[rest % 3]!, floors: Math.floor(rest / 3) % 2 === 0, vision: at !== "none", perPlayer: at === "perPlayer" };
}

const floorIds = (state: RoomState) => Object.keys(state.scenes).filter((id) => id !== "s2");

/** Where a creature may stand: any cell, or on hexes the anchor of any hex, as the reducer keeps it. */
function spot(r: () => number, shape: GridShape | undefined, size: Token["size"] = "medium"): { x: number; y: number } {
  const at = { x: int(r, 1, 27), y: int(r, 1, 21) };
  return shape === undefined ? at : placedOnHex(gridOfShape(shape) as HexGrid, { size, x: 0, y: 0 }, { col: at.x, row: at.y });
}

/**
 * A tower or a single scene with walls, a lamp, the DM's fog and light, and
 * on it Thorn, whom nobody plays yet, with one to three tokens, some under
 * another name or with their name hidden, the
 * characters of two players, one nobody plays, an ally the DM lets lend its
 * sight, monsters, some hidden, and traps that go off for the party, for
 * the others and for anyone.
 */
function partyRoom(r: () => number, kind: Kind): RoomState {
  const over: Partial<Scene> = {
    bounds: { w: 30, h: 24 },
    fogEnabled: kind.vision || chance(r, 0.6),
    ...(kind.shape ? { gridShape: kind.shape } : {}),
    ...(kind.vision ? { vision: { on: true, light: pick(r, ["bright", "dim", "dark", "dark"] as const), ...(kind.perPlayer ? { perPlayer: true } : {}) } } : {}),
  };
  const floor = (id: string, level: number, name: string) => scene(id, { ...over, name: "Tower", floor: { of: "s1", level, name, height: 10 } });
  const state = room({
    members: { dm1: member("dm1", "dm"), p1: member("p1"), p2: member("p2"), zed: member("zed") },
    scenes: kind.floors ? { s1: floor("s1", 0, "Ground floor"), up: floor("up", 1, "Upper floor"), attic: floor("attic", 2, "Attic"), s2: scene("s2", { ...over, order: 1 }) } : { s1: scene("s1", over), s2: scene("s2", { ...over, order: 1 }) },
  });
  const settings = state.meta.settings;
  settings.playersSeeOrder = pick(r, ORDER_REVEALS);
  settings.pcHpVisibleToParty = chance(r, 0.5);
  settings.playersMoveAny = pick(r, ["none", "all"] as const);
  const sees = () => actor({ senses: chance(r, 0.6) ? "Darkvision 60 ft." : "", dmNotes: "the DM's plan" });
  state.characters.thorn = character("thorn", { name: "Thorn", ownerIds: [], actor: sees(), level: 3 });
  state.characters.ana = character("ana", { name: "Ana's", ownerIds: ["p1"], actor: sees() });
  state.characters.ben = character("ben", { name: "Ben's", ownerIds: ["p2"], actor: sees() });
  state.characters.npc = character("npc", { name: "Captain", ownerIds: [], actor: sees() });
  const floors = floorIds(state);
  const place = (id: string, over: Partial<Token>) => {
    state.tokens[id] = token(id, { sceneId: pick(r, floors), ...spot(r, kind.shape ?? undefined), ...over });
  };
  const light = () => (chance(r, 0.5) ? { light: { bright: 10, dim: 10 } } : {});
  for (let i = 0; i < int(r, 1, 3); i++) {
    place(`thorn-${i}`, { name: chance(r, 0.7) ? "Thorn" : STRANGER, kind: chance(r, 0.8) ? "pc" : "npc", actor: { ref: "thorn" }, ...light(), ...(chance(r, 0.15) ? { visibility: "dm" as const } : {}), ...(chance(r, 0.15) ? DISGUISE : {}) });
  }
  place("ana", { name: "Ana's", kind: "pc", sceneId: "s1", actor: { ref: "ana" }, ...light() });
  place("ben", { name: "Ben's", kind: "pc", sceneId: "s1", actor: { ref: "ben" }, ...light() });
  place("captain", { name: "Captain", kind: "npc", actor: { ref: "npc" } });
  if (chance(r, 0.5)) place("ally", { name: "Guide", kind: "npc", disposition: "ally", partyVision: true, actor: { inline: sees() } });
  for (let i = 0; i < int(r, 3, 6); i++) place(`mon-${i}`, { name: "Goblin", kind: "monster", ...(chance(r, 0.2) ? { visibility: "dm" as const } : {}) });
  for (const [i, sceneId] of floors.entries()) {
    // Two long walls with a gap in each, in pieces a free wall may have (MAX_FREE_WALL_CELLS).
    const [x, y] = [int(r, 6, 16), int(r, 6, 16)];
    for (const from of [0, 6, 16]) wall(state, `w${i}${from}`, [x, from], [x, from + 6], { kind: "wall" }, sceneId);
    for (const from of [4, 10, 22]) wall(state, `v${i}${from}`, [from, y], [from + 6, y], { kind: "wall" }, sceneId);
    if (chance(r, 0.5)) state.lights[`lamp${i}`] = { id: `lamp${i}`, rev: 0, sceneId, x: int(r, 2, 27), y: int(r, 2, 21), bright: 15, dim: 15, on: true, walls: true };
  }
  return state;
}

/** Traps along the ground a walk crosses, for the runs that read who sets them off. */
function layTraps(r: () => number, state: RoomState): void {
  let n = 0;
  for (const who of ["party", "others", "any"] as const) {
    const id = `trap-${who}`;
    const shape = state.scenes.s1!.gridShape;
    state.traps[id] = trap(id, { sceneId: "s1", name: who, zone: { cells: [{ x: int(r, 2, 18), y: 1 + 7 * n++, w: 8, h: 6 }] }, ...(shape ? { grid: shape } : {}), rig: { ...trap(id).rig!, who, on: ["enter"], stops: chance(r, 0.5), message: "A click underfoot." } });
  }
}

/** One act by the DM on what the mark could change: Thorn's tokens above all, floors, sight, the fight and the log. */
function deed(r: () => number, state: RoomState, n: number): Op {
  const mine = Object.values(state.tokens).filter((t) => "ref" in t.actor && t.actor.ref === "thorn");
  const all = Object.values(state.tokens);
  const any = () => (mine.length > 0 && chance(r, 0.6) ? pick(r, mine) : pick(r, all));
  const floors = floorIds(state);
  const target = () => (chance(r, 0.3) ? { characterId: "thorn" } : { tokenId: any().id });
  const shape = state.scenes.s1!.gridShape;
  const encounter = state.encounter;
  switch (int(r, 0, 24)) {
    case 0:
    case 1:
    case 2:
    case 3: {
      const t = any();
      return { t: "token.move", tokenId: t.id, ...spot(r, shape, t.size) };
    }
    case 4: {
      // A group's walk, so one creature's reading of a trap stands beside another's.
      const moving = [...new Map([any(), any(), any()].map((t) => [t.id, t])).values()];
      return { t: "token.moveMany", moves: moving.filter((t) => t.sceneId === moving[0]!.sceneId).map((t) => ({ tokenId: t.id, ...spot(r, shape, t.size) })) };
    }
    case 5:
    case 6:
      return { t: "token.update", tokenId: any().id, patch: { sceneId: pick(r, [...floors, "s2"]), ...spot(r, shape) } };
    case 7:
      return { t: "token.update", tokenId: any().id, patch: { visibility: pick(r, ["all", "all", "dm"] as const) } };
    case 8:
      return { t: "token.update", tokenId: any().id, patch: { light: chance(r, 0.7) ? { bright: 15, dim: 15 } : null } };
    case 9:
      return { t: "token.create", token: { id: `thorn-n${n}`, sceneId: pick(r, floors), kind: "pc", name: "Thorn", size: "medium", ...spot(r, shape), actor: { ref: "thorn" } } };
    case 10:
      return { t: "actor.hp", target: target(), change: { kind: pick(r, ["damage", "heal"] as const), amount: int(r, 1, 9) } };
    case 11:
      return { t: "actor.effect.add", target: target(), effect: { id: `fx${n}`, key: pick(r, ["poisoned", "blinded", "unconscious", "prone"] as const) } };
    case 12:
      return { t: "view.blackout", blackout: chance(r, 0.3) };
    case 13:
      return { t: "room.setPlayerScene", sceneId: pick(r, [...floors, "s1", "s2"]) };
    case 14:
      return floors.length > 1 ? { t: "floor.open", sceneId: pick(r, floors), open: chance(r, 0.5) } : { t: "log.chat", text: "hi" };
    case 15:
      return { t: "fog.live", sceneId: pick(r, floors), ops: [{ id: `fog${n}`, mode: pick(r, ["reveal", "hide"] as const), shape: { kind: "rect", x: int(r, 0, 20), y: int(r, 0, 16), w: int(r, 1, 9), h: int(r, 1, 9) } }] };
    case 16:
      return { t: "room.update", settings: { playersSeeOrder: pick(r, ORDER_REVEALS) } };
    case 17:
      return randomDiceRoll(r, state, DM);
    case 18:
      return { t: "roll.ask", request: { id: `ask${n}`, test: { kind: "save", choices: [{ ability: "dex" }] }, dcShown: true, resultShown: true, targets: [{ tokenId: any().id }] } };
    case 19:
      return { t: "log.whisper", to: [pick(r, ["p1", "p2", "zed"])], text: "the DM's plan" };
    case 20:
      return { t: "token.update", tokenId: any().id, patch: pick(r, [{ name: STRANGER }, { name: "Thorn" }, DISGUISE, { nameHidden: false }]) };
    default:
      if (!encounter) return { t: "encounter.start", entries: all.filter(() => chance(r, 0.7)).map((t) => ({ id: `row-${n}-${t.id}`, tokenId: t.id, value: int(r, 1, 20) })) };
      return chance(r, 0.9) ? { t: "encounter.next" } : { t: "encounter.end" };
  }
}

/** Whether an op would change who owns what, or do what only a player's creature may show: neither is the mark's to match. */
function leftOut(op: Op): boolean {
  const text = JSON.stringify(op);
  return text.includes('"ownerIds":') || text.includes('"companion') || text.includes('"readied"') || text.includes('"party":') || op.t.startsWith("companionBlock.") || (op.t === "character.delete" && op.characterId === "thorn");
}

const deps = { canUseAsset: () => true };
const run = (state: RoomState, op: Op, who: Viewer, seq: number): ApplyResult => applyOp(state, op, who, env(seq));

/** The server's explore step, as the actor runs it after a batch. */
function explored(state: RoomState, seq: number): RoomState {
  let next = state;
  for (const op of exploreOps(state, floorsExplored(state))) {
    const r = run(next, op, SERVER, seq);
    assert.ok(r.ok, r.ok ? "" : `sys.explore: ${r.message}`);
    next = r.state;
  }
  return next;
}

type Pair = [RoomState, RoomState];

/** The only answers that may differ between a room where Zed plays Thorn and one where nobody does: a roll asked of it. */
const asksOwners = (op: Op) => op.t.startsWith("roll.") || op.t.startsWith("cast.");

/**
 * Drives both rooms by the same ops and checks after each. An op's answer
 * must be the same in both, and `differs` names the ops whose answer the
 * twins' difference may change, which then go to neither.
 */
function drive(seed: number, r: () => number, pair: Pair, rules: { op?: (op: Op) => Op; skip?: (op: Op) => boolean; differs?: (op: Op) => boolean; steps?: number }, check: (where: string, pair: Pair, last: Applied | null) => void): void {
  let [a, b] = pair.map((s) => explored(s, 1)) as Pair;
  const undo: [RestoreEntry[], RestoreEntry[]][] = [];
  check(`seed ${seed}, at the start`, [a, b], null);
  for (let n = 1; n <= (rules.steps ?? STEPS); n++) {
    const who = chance(r, 0.85) ? DM : pick(r, [P1, P2]);
    const back = who === DM && undo.length > 0 && chance(r, 0.08) ? undo.pop()! : null;
    const op = back ? null : who === DM && chance(r, 0.75) ? deed(r, a, n) : randomOp(r, a, who);
    if (op && (leftOut(op) || rules.skip?.(op) || !opSchema.safeParse(op).success)) continue;
    const opFor = (i: 0 | 1): Op => (back ? { t: "sys.restore", from: "undo", entries: back[i], deps: true } : i === 1 && rules.op ? rules.op(op!) : op!);
    const where = `seed ${seed}, step ${n}, ${opFor(0).t} by ${who.memberId}`;
    if (who !== DM) {
      const [permitA, permitB] = [canApply(op!, who, a, deps), canApply(opFor(1), who, b, deps)];
      if (stableStringify(permitA) !== stableStringify(permitB)) {
        assert.ok(rules.differs?.(op!), `${where}: ${permitA.ok ? "permitted" : permitA.message} in one room, ${permitB.ok ? "permitted" : permitB.message} in the other`);
        continue;
      }
      if (!permitA.ok) continue;
    }
    const ra = run(a, opFor(0), who, n + 1);
    const rb = run(b, opFor(1), who, n + 1);
    if (ra.ok !== rb.ok) {
      assert.ok(op !== null && rules.differs?.(op), `${where}: ${ra.ok ? "taken" : ra.message} in one room, ${rb.ok ? "taken" : rb.message} in the other`);
      continue;
    }
    if (!ra.ok || !rb.ok) continue;
    if (!back && ra.inverse && rb.inverse) undo.push([ra.inverse, rb.inverse]);
    [a, b] = [explored(ra.state, n + 1), explored(rb.state, n + 1)];
    check(where, [a, b], ra);
  }
}

const viewOf = (state: RoomState, viewer: Viewer): ProjectedState => projectState(state, viewer, { sceneId: viewer.role === "dm" ? "s1" : null });

function same(a: unknown, b: unknown, where: string): void {
  // The text first: a deep comparison of two whole views is slow, and is wanted only to say what differs.
  if (stableStringify(a) !== stableStringify(b)) assert.deepEqual(a, b, where);
}

/** Two rooms from one, with Thorn as each function leaves it. */
function twins(base: RoomState, a: (s: RoomState) => void, b: (s: RoomState) => void): Pair {
  const out: Pair = [structuredClone(base), structuredClone(base)];
  a(out[0]);
  b(out[1]);
  return out;
}

const mark = (s: RoomState) => void (s.characters.thorn!.party = true);
const giveZed = (s: RoomState) => void (s.characters.thorn!.ownerIds = ["zed"]);

describe("PV1, the mark shows others what a player's character shows them", () => {
  test("marked and nobody's, or marked and Zed's, every other viewer gets the same bytes", () => {
    const met = { aboveFog: 0, rows: 0, floors: 0, sprung: 0, lines: 0, hidden: 0, renamed: 0, disguised: 0, nameAlone: 0 };
    for (let seed = 0; seed < SEEDS; seed++) {
      const r = rng(seed);
      const base = partyRoom(r, kindOf(seed, ["none", "party", "party"]));
      if (chance(r, 0.6)) layTraps(r, base);
      // A scene turned per player shows Thorn to everyone while nobody plays it and to Zed alone once Zed does (PV2).
      const perPlayer = (op: Op) => JSON.stringify(op).includes('"perPlayer":true');
      drive(seed, r, twins(base, mark, (s) => (mark(s), giveZed(s))), { differs: asksOwners, skip: perPlayer }, (where, [a, b]) => {
        for (const viewer of OTHERS) same(viewOf(a, viewer), viewOf(b, viewer), `${where}: ${viewer.memberId}'s view of Thorn, marked and nobody's, is not the one of Thorn played by Zed`);
        assert.deepEqual(Object.values(a.traps).map((t) => [t.id, t.state]), Object.values(b.traps).map((t) => [t.id, t.state]), `${where}: the traps Thorn set off`);
        assert.deepEqual(Object.keys(a.openFloors ?? {}).sort(), Object.keys(b.openFloors ?? {}).sort(), `${where}: the floors Thorn opened`);
        const tv = viewOf(a, DISPLAY);
        const thorns = Object.values(a.tokens).filter((t) => "ref" in t.actor && t.actor.ref === "thorn");
        met.aboveFog += thorns.filter((t) => tv.tokens[t.id]?.aboveFog).length;
        met.hidden += thorns.filter((t) => t.visibility === "dm" && tv.tokens[t.id] === undefined).length;
        // Thorn reads by its own name beside an open token of another and one in disguise, a creature of its own to all but
        // Thorn's players, and by its name alone while one in disguise is about and no open one is in sight.
        const thorn = tv.characters.thorn;
        if (thorn) assert.equal(thorn.name, "Thorn", where);
        met.renamed += thorns.some((t) => tv.tokens[t.id]?.name === STRANGER) ? 1 : 0;
        const masked = thorns.filter((t) => t.nameHidden && tv.tokens[t.id]);
        for (const t of masked) assert.ok("inline" in tv.tokens[t.id]!.actor && !JSON.stringify(tv.tokens[t.id]).includes('"thorn"'), `${where}: ${t.id} says who it is`);
        met.disguised += masked.length;
        met.nameAlone += thorn && !("hp" in thorn.actor) && !("hpLabel" in thorn.actor) ? 1 : 0;
        met.rows += (tv.encounter?.entries ?? []).filter((e) => thorns.some((t) => t.id === e.tokenId)).length;
        met.floors += tv.meta.partyFloors?.length ?? 0;
        met.sprung += a.traps["trap-party"]?.state === "sprung" ? 1 : 0;
        met.lines += viewOf(a, P1).log.filter((l) => l.data !== undefined && (("characterId" in l.data && l.data.characterId === "thorn") || ("tokenId" in l.data && l.data.tokenId?.startsWith("thorn")))).length;
      });
    }
    for (const [what, times] of Object.entries(met)) assert.ok(times > 20, `the runs met ${what} ${times} times`);
  });

  test("on a character Zed plays, the mark changes nothing but itself, for anybody", () => {
    for (let seed = 0; seed < SEEDS; seed++) {
      const r = rng(1000 + seed);
      const base = partyRoom(r, kindOf(seed, ["none", "party", "perPlayer"]));
      if (chance(r, 0.6)) layTraps(r, base);
      drive(seed, r, twins(base, (s) => (mark(s), giveZed(s)), giveZed), {}, (where, [a, b]) => {
        for (const viewer of [...OTHERS, ZED, DM]) {
          const view = viewOf(a, viewer);
          assert.equal(view.characters.thorn!.party, true, `${where}: ${viewer.memberId} reads the mark`);
          const { party: _party, ...thorn } = view.characters.thorn!;
          same({ ...view, characters: { ...view.characters, thorn } }, viewOf(b, viewer), `${where}: ${viewer.memberId}'s view of a played Thorn changed with the mark`);
        }
      });
    }
  });
});

describe("PV2, on a per-player scene the mark lends what shared sight lends", () => {
  /** What a viewer may see by, and what they are given for it. */
  const sightOf = (view: ProjectedState) => ({
    sight: view.sight,
    sightAll: view.sightAll,
    fog: view.fogTiles,
    fogAll: view.fogAll,
    floors: Object.keys(view.scenes).sort(),
    follows: view.meta.partyFloors,
    tokens: Object.values(view.tokens).map((t) => [t.id, t.aboveFog]).sort(),
  });
  const shares = (s: RoomState) => {
    for (const t of Object.values(s.tokens)) if ("ref" in t.actor && t.actor.ref === "thorn") t.partyVision = true;
  };

  test("every viewer's sight, fog, floors and creatures are the same", () => {
    let lit = 0;
    for (let seed = 0; seed < SEEDS; seed++) {
      const r = rng(2000 + seed);
      const base = partyRoom(r, kindOf(seed, ["perPlayer"]));
      drive(
        seed,
        r,
        twins(base, mark, shares),
        {
          // Thorn's tokens keep the one difference: each new one shares its sight, and none of them turns it on or off.
          op: (op) => (op.t === "token.create" && "ref" in op.token.actor && op.token.actor.ref === "thorn" ? { ...op, token: { ...op.token, partyVision: true } } : op),
          // No fight, no traps and no object token of Thorn, which shared sight and the mark do not treat alike (docs/design/design-v1-prepared-party.md 11, PV2).
          skip: (op) => op.t.startsWith("encounter.") || op.t.startsWith("trap.") || JSON.stringify(op).includes('"partyVision"') || JSON.stringify(op).includes('"kind":"object"') || (op.t === "token.create" && op.token.kind === "object"),
          // A player's op on Thorn by its page: the mark puts the page in their copy, shared sight does not.
          differs: (op) => JSON.stringify(op).includes('"characterId":"thorn"'),
        },
        (where, [a, b]) => {
          for (const viewer of [...OTHERS, ZED, DM]) same(sightOf(viewOf(a, viewer)), sightOf(viewOf(b, viewer)), `${where}: ${viewer.memberId} sees by the mark what shared sight does not lend`);
          lit += Object.keys(viewOf(a, DISPLAY).sight ?? {}).length > 0 ? 1 : 0;
        },
      );
    }
    assert.ok(lit > 100, `the TV saw by Thorn ${lit} times`);
  });
});

describe("PV3, the mark grants nothing owned", () => {
  function openRoll(state: RoomState, tokenId: string): Op {
    const op = resolveDiceOp({ t: "dice.roll", tag: "tag1", to: "all", rolls: [{ formula: "1d20", label: "Stealth", creature: { tokenId } }] } as DiceOp, state, { draw: () => 7, batch: "AbCdEfGhIjKlMnOp" });
    assert.ok(op.ok);
    return op.op;
  }

  /** What a viewer is given as an owner, whatever they see: their characters and requests, whispers, pages and handouts. The marked character itself is what the mark gives (project.names.test.ts). */
  const owned = (view: ProjectedState, marked: string) => ({
    characters: Object.values(view.characters).filter((c) => c.id !== marked),
    rolls: view.rolls,
    casts: view.casts,
    journal: view.journal,
    handouts: view.handouts,
    whispers: view.log.filter((l) => l.kind === "whisper"),
    asked: view.log.filter((l) => l.data?.type === "roll" || l.data?.type === "cast"),
    companionBlocks: view.companionBlocks,
  });

  test("marking any character leaves owners, whispers, requests, rolls and sheets as they were, and widens no line", () => {
    let kept = 0;
    let marked = 0;
    for (let seed = 0; seed < SEEDS; seed++) {
      const r = rng(3000 + seed);
      const base = partyRoom(r, kindOf(seed, ["none", "party", "perPlayer"]));
      if (chance(r, 0.4)) base.characters.thorn!.ownerIds = ["zed"];
      // Thorn's familiar, whose link to its character reaches players only while one plays it, and a Ready action's words.
      base.tokens.owl = token("owl", { name: "Owl", kind: "npc", sceneId: "s1", ...spot(r, base.scenes.s1!.gridShape), ownerIds: [...base.characters.thorn!.ownerIds], companion: { of: "thorn", turn: "own" } });
      base.characters.thorn!.actor.effects = [{ id: "ready", key: "readied", label: "when the door opens" }];
      drive(seed, r, [base, base], { steps: 20 }, (where, [room]) => {
        const who = chance(r, 0.5) ? "thorn" : pick(r, Object.keys(room.characters));
        if (!room.characters[who] || room.characters[who].party) return;
        // An open roll for one of its tokens from before the mark, the DM's alone wherever nobody plays it and nobody saw it.
        const its = Object.values(room.tokens).find((t) => "ref" in t.actor && t.actor.ref === who);
        const rolled = its ? run(room, openRoll(room, its.id), DM, 89) : null;
        const s = rolled?.ok ? rolled.state : room;
        const r1 = run(s, { t: "character.update", characterId: who, patch: { party: true } }, DM, 90);
        assert.ok(r1.ok);
        const next = r1.state;
        marked++;
        assert.deepEqual(next.log, s.log, `${where}: marking writes no line and changes none`);
        if (its) kept += s.log.filter((l) => lineAudience(l) === "dm" && JSON.stringify(l.data).includes(`"${its.id}"`)).length;
        // Every reader of ownership, asked of a line that names the creature and no witness. The marked character's own HP
        // and life lines that name no token are the whole party's (project.ts creatureReach).
        const refs = [...Object.keys(s.tokens).map((tokenId) => ({ tokenId })), ...Object.keys(s.characters).map((characterId) => ({ characterId }))];
        for (const ref of refs) {
          for (const data of [{ type: "roll", ...ref }, { type: "hp", ...ref }, { type: "life", ...ref }, { type: "dice", rolls: [{ hidden: true, ...ref }] }] as unknown as LogEvent[]) {
            const shared = "characterId" in ref && ref.characterId === who && (data.type === "hp" || data.type === "life");
            assert.deepEqual(eventReach(next, data), shared ? "all" : eventReach(s, data), `${where}: a ${data.type} line of ${JSON.stringify(ref)} has new readers`);
          }
          const ask: Op = { t: "roll.ask", request: { id: "ask", test: { kind: "save", choices: [{ ability: "dex" }] }, dcShown: true, resultShown: true, targets: [ref] } };
          const [was, now] = [run(s, ask, DM, 91), run(next, ask, DM, 91)];
          assert.deepEqual(now.ok ? "taken" : now.message, was.ok ? "taken" : was.message, `${where}: a roll asked of ${JSON.stringify(ref)}`);
        }
        for (const viewer of [...OTHERS, ZED]) {
          const [was, now] = [viewOf(s, viewer), viewOf(next, viewer)];
          same(owned(now, who), owned(was, who), `${where}: ${viewer.memberId} got something of ${who}'s by the mark`);
          assert.ok(!stableStringify(now).includes("dmNotes"), `${where}: ${viewer.memberId} holds the DM's notes`);
          assert.equal(now.characters[who]!.party, true);
          // The mark puts one of the DM's own in every copy, as public as any of the party's, and an owner's as it was.
          const [page, before] = [now.characters[who]!, was.characters[who]];
          assert.deepEqual([page.ownerIds, page.stats, page.resources], [before?.ownerIds, before?.stats, before?.resources], `${where}: ${viewer.memberId} got ${who}'s own fields`);
          const partys = before !== undefined && was.characters[who]!.ownerIds === undefined;
          if (partys) same(before, (({ party: _party, ...c }) => c)(page), `${where}: ${viewer.memberId}'s copy of ${who}, which another player plays`);
          for (const t of Object.values(now.tokens)) {
            const before = was.tokens[t.id];
            assert.equal(t.ownerIds !== undefined, ownsToken(s, viewer, s.tokens[t.id]!), `${where}: ${viewer.memberId} reads ${t.id} as its owner does`);
            if (!before) continue;
            same([t.companion, t.number, t.ownerIds, t.notes], [before.companion, before.number, before.ownerIds, before.notes], `${where}: ${viewer.memberId}'s copy of ${t.id}`);
            // An open token of one that was the DM's own plays it from the mark on (projectPlayerToken).
            const stored = s.tokens[t.id]!;
            const opened = !partys && "ref" in stored.actor && stored.actor.ref === who && !stored.nameHidden;
            if (opened) assert.deepEqual(t.actor, stored.actor, where);
            else same(t.actor, before.actor, `${where}: ${viewer.memberId}'s copy of ${t.id}`);
          }
          const held = new Set(was.log.map((l) => l.id));
          for (const line of now.log) {
            if (held.has(line.id)) continue;
            // A creature the mark brings back into sight brings the lines this viewer read when they were written, as its turns: everyone's, or their own copy of a party line. No other.
            const stored = s.log.find((l) => l.id === line.id)!;
            assert.ok(lineAudience(stored) === "shared" || stored.to?.includes(viewer.memberId), `${where}: ${viewer.memberId} reads line ${line.id}, which was not written for them`);
          }
        }
      });
    }
    assert.ok(marked > 200 && kept > 200, `the runs marked ${marked} times, with ${kept} lines about the character that stay the DM's`);
  });
});
