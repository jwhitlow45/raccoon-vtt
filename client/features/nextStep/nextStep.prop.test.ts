import assert from "node:assert/strict";
import { test } from "node:test";
import type { RoomState, Token } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { floorsOf, sameScene } from "#shared/rules/floors.ts";
import { actor, apply, chance, character, deepClone, DM, int, P1, pick, rng, room, scene, token } from "#shared/testutil.ts";
import { sceneGate } from "../../lib/scene.ts";
import { labelsOf } from "../../state/labels.ts";
import { entryActor, hasStarted, isDefeated, ownCandidates, ownsEntry } from "../encounter/logic.ts";
import { nextOwnToken } from "../find/findToken.ts";
import { ownsCharacter, ownsToken } from "../tokens/access.ts";
import { nextStep, stepOf, type StepView } from "./nextStep.ts";

/*
 * P1's next step over random rooms, each read from the server's own
 * projection. Named invariants:
 * - FIND: the token kinds hold exactly while Find my token finds none, or
 *   finds no living character while one of theirs on the scene is dead, and
 *   only for a living character of theirs.
 * - JOIN: the fight has started. A creature asked into it is one Initiative
 *   offers on its floor, is not hidden or dead, and no row of the order is a
 *   living character of theirs. A lent one is asked only while no living character
 *   of theirs could join from any floor. The floor they look at changes
 *   nothing. With no living creature of theirs in the order, one is asked
 *   whenever Initiative offers one.
 * - BLACK: with no step before it, it holds exactly while the scene has fog
 *   and their copy holds no tile of it that is revealed or seen.
 * - PRIVATE: the step is the same whatever the DM hid of other creatures,
 *   whatever rows they hid, whatever another player keeps to themselves or
 *   alone has explored, and whatever the DM drafts or reveals elsewhere.
 *
 * What the page keeps away from the fight is joinAway.test.ts's.
 */

const SEEDS = Number(process.env.NEXT_STEP_SEEDS ?? 400);

function randomRoom(r: () => number): RoomState {
  const state = room();
  state.meta.settings.playersCreateCharacters = chance(r, 0.6);
  state.meta.playerSceneId = chance(r, 0.9) ? "s1" : null;
  if (chance(r, 0.4)) {
    state.scenes.s1 = scene("s1", { floor: { of: "s1", name: "Ground floor", level: 0 } as never });
    state.scenes.up = scene("up", { floor: { of: "s1", name: "Upper floor", level: 1 } as never });
  }
  for (const s of [state.scenes.s1!, ...(state.scenes.up ? [state.scenes.up] : [])]) {
    s.fogEnabled = chance(r, 0.8);
    if (chance(r, 0.7)) s.vision = { on: true, light: pick(r, ["bright", "dim", "dark", "dark"] as const), ...(chance(r, 0.4) ? { perPlayer: true as const } : {}) };
    if (chance(r, 0.2)) state.fogTiles[`${s.id}:0,0`] = revealed(s.id);
  }
  const places = Object.keys(state.scenes);
  const characters = ["ash", "bree", "kim"].filter(() => chance(r, 0.6));
  for (const id of characters) {
    const ownerIds = id === "kim" ? ["p2"] : chance(r, 0.8) ? ["p1"] : [];
    state.characters[id] = character(id, { name: id, ownerIds, actor: actor({ life: chance(r, 0.3) ? "dead" : "alive", notes: "mine" }) });
  }
  for (let i = 0; i < int(r, 0, 6); i++) {
    const id = `t${i}`;
    const ref = characters.length > 0 && chance(r, 0.5) ? pick(r, characters) : null;
    state.tokens[id] = token(id, {
      name: pick(r, ["Mule", "Goblin", "Owl"]),
      kind: ref ? "pc" : pick(r, ["pc", "npc", "monster", "object"] as const),
      sceneId: pick(r, places),
      x: 3 + 2 * i,
      visibility: chance(r, 0.25) ? "dm" : "all",
      ownerIds: chance(r, 0.3) ? ["p1"] : chance(r, 0.2) ? ["p2"] : [],
      actor: ref ? { ref } : { inline: actor({ life: chance(r, 0.3) ? "dead" : "alive" }) },
    });
  }
  if (!chance(r, 0.7)) return state;
  const entries = Object.keys(state.tokens).filter(() => chance(r, 0.35)).map((tokenId) => ({ id: `e-${tokenId}`, tokenId }));
  const prepared = apply(state, { t: "encounter.start", entries }, DM);
  return entries.length > 0 && chance(r, 0.85) ? apply(prepared, { t: "encounter.next" }, DM) : prepared;
}

const revealed = (sceneId: string) => ({ sceneId, tx: 0, ty: 0, rev: 0, bits: Buffer.alloc(512, 255).toString("base64") });

const look = (state: RoomState, sceneId: string | null) => projectState(state, P1, { sceneId: sceneId ?? "s1" }) as unknown as StepView;
const at = (state: RoomState) => state.meta.playerSceneId;

test("FIND and JOIN hold over random rooms", () => {
  const seen = new Set<string>();
  let lent = 0;
  let tookOver = 0;
  for (let seed = 1; seed <= SEEDS; seed++) {
    const state = randomRoom(rng(seed));
    const sceneId = at(state);
    const view = look(state, sceneId);
    const now = stepOf({ view, you: P1, sceneId }, false);
    const why = `seed ${seed}: ${JSON.stringify(now)}`;
    seen.add(now?.kind ?? "none");
    // The kinds before it are as they were with no map to see.
    const step = now?.kind === "black" ? null : now;
    if (step === null) {
      const tiles = { ...view.fogTiles, ...((view as { sight?: object }).sight ?? {}) };
      const black = sceneId !== null && view.scenes[sceneId]!.fogEnabled && !Object.keys(tiles).some((key) => key.startsWith(`${sceneId}:`));
      assert.equal(now !== null, black, why);
    }
    const mine = Object.values(view.characters).filter((c) => ownsCharacter("p1", c));
    const found = sceneId !== null && nextOwnToken({ view, sceneId, memberId: "p1", lastId: null }) !== null;
    const living = mine.some((c) => !isDefeated(c.actor));
    const theirs = (t: Token) => ("ref" in t.actor ? ownsCharacter("p1", view.characters[t.actor.ref]!) : t.kind === "pc" && ownsToken(view, "p1", t));
    const alive = (t: Token) => !isDefeated(entryActor(view, { tokenId: t.id }));
    const here = sceneId === null ? [] : Object.values(view.tokens).filter((t) => sameScene(view, t.sceneId, sceneId) && theirs(t));
    const over = living && here.length > 0 && !here.some(alive);
    if (over) tookOver++;
    if (found && !over) assert.ok(step === null || step.kind === "join", why);
    else if (mine.length === 0) assert.ok(step?.kind === "make" || step?.kind === "ask", why);
    else assert.equal(step?.kind === "place" || step?.kind === "dmPlaces", living && sceneId !== null, why);
    if (found && !over && view.encounter && hasStarted(view.encounter)) {
      const canJoin = floorsOf(view, sceneId!).some((floor) => ownCandidates(view, "p1", floor.id, labelsOf({ view, you: P1 })).some(alive));
      const isIn = view.encounter.entries.some((row) => ownsEntry(view, "p1", row) && !isDefeated(entryActor(view, row)));
      if (canJoin && !isIn) assert.equal(step?.kind, "join", why);
    }
    if (step?.kind !== "join") continue;
    const does = step.buttons[0]!.does;
    assert.equal(does.t, "join", why);
    const id = does.t === "join" ? does.tokenId : "";
    const labels = labelsOf({ view, you: P1 });
    assert.ok(hasStarted(view.encounter!), why);
    const offered = floorsOf(view, sceneId!).flatMap((floor) => ownCandidates(view, "p1", floor.id, labels));
    assert.ok(offered.some((t) => t.id === id), why);
    if (!theirs(view.tokens[id]!)) {
      lent++;
      assert.ok(!offered.some((t) => theirs(t) && alive(t)), why);
    }
    for (const floor of floorsOf(view, sceneId!)) assert.deepEqual(stepOf({ view, you: P1, sceneId: floor.id }, false), step, `${why} from ${floor.id}`);
    assert.notEqual(state.tokens[id]!.visibility, "dm", why);
    assert.ok(alive(view.tokens[id]!), why);
    for (const row of view.encounter!.entries) {
      const t = row.tokenId !== undefined ? view.tokens[row.tokenId] : undefined;
      assert.equal(t !== undefined && theirs(t) && alive(t), false, why);
    }
  }
  assert.deepEqual([...seen].sort(), ["ask", "black", "dmPlaces", "join", "make", "none", "place"], "the rooms reach every kind");
  assert.ok(lent > 0, "and a lent creature is asked in some");
  assert.ok(tookOver > 0, "and a dead character leaves a living one to place in some");
});

test("PRIVATE: nothing the player does not hold changes their step", () => {
  let changed = 0;
  for (let seed = 1; seed <= SEEDS; seed++) {
    const r = rng(seed);
    const state = randomRoom(r);
    const other = deepClone(state);
    const mine = (id: string) => ownsToken(state, "p1", state.tokens[id]!);
    for (const [id, t] of Object.entries(other.tokens)) {
      if (mine(id) || t.visibility !== "dm") continue;
      if (chance(r, 0.4)) delete other.tokens[id];
      else Object.assign(t, { name: "Lich", x: int(r, 1, 30), ownerIds: chance(r, 0.5) ? ["p2"] : [] });
    }
    for (let i = 0; i < 2; i++) other.tokens[`h${i}`] = token(`h${i}`, { name: "Ambusher", kind: pick(r, ["pc", "monster"] as const), visibility: "dm", x: 20 + i, ownerIds: chance(r, 0.5) ? ["p2"] : [] });
    if (other.encounter) {
      other.encounter.entries = other.encounter.entries.filter((e) => state.tokens[e.tokenId!]!.visibility !== "dm" || mine(e.tokenId!));
      other.encounter.entries.push({ ...deepClone(other.encounter.entries[0] ?? { value: 1, tieOrder: 0, reactionUsed: false, inLair: false }), id: "hid", tokenId: "h0", hidden: true } as never);
    }
    // Not kim's life, which every player reads.
    if (other.characters.kim) other.characters.kim.actor = actor({ life: other.characters.kim.actor.life, hp: { cur: 1, max: 99, temp: 3 }, notes: "I am the traitor", dmNotes: "they are" });
    other.fogTiles["s2:0,0"] = revealed("s2");
    other.fogDrafts = { "s1:0,0": revealed("s1") } as never;
    for (const s of Object.values(other.scenes)) {
      if (s.vision?.perPlayer) other.exploredBy = { ...other.exploredBy, [`${s.id}:p2:0,0`]: { ...revealed(s.id), memberId: "p2" } as never };
      // The clock's own setting is the DM's, and the light it gives the player's.
      if (s.vision) s.vision = { ...s.vision, byClock: true };
    }
    if (JSON.stringify(other) !== JSON.stringify(state)) changed++;
    const of = (s: RoomState) => {
      const view = look(s, at(s));
      return nextStep({ view, memberId: "p1", role: "player", preview: false, gate: sceneGate({ view, sceneId: at(s), role: "player" }), labels: labelsOf({ view, you: P1 }), dismissed: new Set(), away: new Map() });
    };
    assert.deepEqual(of(other), of(state), `seed ${seed}`);
  }
  assert.equal(changed, SEEDS);
});
