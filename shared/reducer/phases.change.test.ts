import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { LIMITS } from "../limits.ts";
import type { LightLevel, MapPhase, RoomState, Scene, SceneMap } from "../model.ts";
import { clientOpSchema, type Op, type PhaseChange } from "../protocol.ts";
import { applyOp, type Applied } from "../reducer.ts";
import { apply, DM, env, int, pick, refused, rng, room, scene } from "../testutil.ts";
import { CHANGED_SINCE } from "./misc.ts";
import { GRID_DOES_NOT_FIT, gridFits, NOT_SAME_SHAPE, PHASE_WORDS } from "./phases.ts";

/** A change to a list of map phases, an image and a grid that say what they are about (docs/design/design-v1-two-at-once.md 2). */

const MAP: SceneMap = { assetId: "img-day", widthPx: 1000, heightPx: 800, cellPx: 50, originPx: { x: 10, y: 0 } };
const phase = (id: string, widthPx = 1000, more: Partial<MapPhase> = {}): MapPhase => ({ id, name: id, assetId: `img-${id}`, widthPx, heightPx: widthPx * 0.8, ...more });

/** A room whose map has these phases, the first showing, or no list yet. */
function map(...phases: MapPhase[]): RoomState {
  const plain = room({ scenes: { s1: scene("s1", { map: MAP, vision: { on: true, light: "bright" } }), s2: scene("s2", { order: 1 }) } });
  return phases.length === 0 ? plain : apply(plain, { t: "scene.update", sceneId: "s1", patch: { phases } });
}
const change = (phase: PhaseChange): Op => ({ t: "scene.update", sceneId: "s1", patch: { phase } });
const add = (id: string, widthPx?: number) => change({ add: phase(id, widthPx) });
const named = (id: string, name: string) => change({ id, set: { name } });
const lit = (id: string, light: LightLevel | null) => change({ id, set: { light } });
const swap = (upper: string, lower: string) => change({ swap: [upper, lower] });
const remove = (id: string, to: string | null = null) => change({ id, remove: true, to });
const show = (phaseId: string): Op => ({ t: "scene.setPhase", sceneId: "s1", phaseId });
const image = (phaseId: string | undefined, assetId: string, widthPx = 1000, heightPx = widthPx * 0.8): Op => ({ t: "scene.setMap", sceneId: "s1", map: { ...MAP, assetId, widthPx, heightPx }, ...(phaseId === undefined ? {} : { phaseId }) });
const lined = (cellPx: number, widthPx: number, heightPx = widthPx * 0.8, x = 0): Op => ({ t: "scene.setGrid", sceneId: "s1", cellPx, originPx: { x, y: 0 }, of: { widthPx, heightPx } });

const s1 = (state: RoomState): Scene => state.scenes.s1!;
const ids = (state: RoomState) => s1(state).phases?.map((p) => p.id).join(" ");
const of = (state: RoomState, id: string) => s1(state).phases!.find((p) => p.id === id)!;
/** Squares across the map, whatever image shows. */
const across = (state: RoomState) => Math.round((s1(state).map!.widthPx / s1(state).map!.cellPx) * 1e6) / 1e6;
const all = (state: RoomState, ...ops: Op[]) => ops.reduce((s, op) => apply(s, op), state);
function run(state: RoomState, op: Op, seq = 1): Applied {
  const r = applyOp(state, op, DM, env(seq));
  assert.ok(r.ok, r.ok ? "" : r.message);
  return r;
}
const told = (state: RoomState, op: Op) => {
  const r = refused(state, op);
  assert.equal(r.code, "invalid", "a page says nothing of a thing that is gone");
  return r.message;
};
const undone = (state: RoomState, done: Applied): Op => ({ t: "sys.restore", entries: done.inverse!, from: "undo", ops: [1] }) as Op;

describe("one change to a map's phases", () => {
  const three = map(phase("day"), phase("night"), phase("fire"));

  test("changes of two DMs to different things both stay, whichever comes first", () => {
    for (const ops of [[lit("night", "dark"), named("day", "Noon")], [named("day", "Noon"), lit("night", "dark")]]) {
      const next = all(three, ...ops);
      assert.deepEqual([of(next, "day").name, of(next, "night").light, ids(next)], ["Noon", "dark", "day night fire"]);
    }
    const one = all(three, named("night", "Dusk"), lit("night", "dim"), named("night", "Midnight"));
    assert.deepEqual([of(one, "night").name, of(one, "night").light], ["Midnight", "dim"], "the newest name, and the light beside it");
  });

  test("a light given to the phase that shows lights the scene, and one taken away leaves the scene's as it is", () => {
    const dark = all(three, lit("day", "dark"));
    assert.equal(s1(dark).vision!.light, "dark");
    const without = all(dark, lit("day", null));
    assert.equal("light" in of(without, "day"), false);
    assert.equal(s1(without).vision!.light, "dark");
    assert.equal(s1(all(three, lit("night", "dark"))).vision!.light, "bright", "another phase's waits until it shows");
  });

  test("a phase another DM removed is said to be gone, and a light given before it goes with it", () => {
    assert.equal(told(all(three, remove("night")), lit("night", "dark")), PHASE_WORDS.gone);
    assert.equal(ids(all(three, lit("night", "dark"), remove("night"))), "day fire");
  });

  test("a map with no list has one phase, its image as Day under the scene's id, and both first changes meet there", () => {
    const both = all(map(), add("fire"), add("snow"));
    assert.deepEqual(s1(both).phases!.map((p) => [p.id, p.name, p.assetId]), [["s1", "Day", "img-day"], ["fire", "fire", "img-fire"], ["snow", "snow", "img-snow"]]);
    assert.deepEqual([s1(both).phaseId, s1(both).map], ["s1", MAP], "the map shows what it showed, on the grid it had");
    assert.deepEqual(s1(all(map(), named("s1", "Noon"), add("snow"))).phases!.map((p) => p.name), ["Noon", "snow"]);
    assert.deepEqual(s1(all(map(), add("snow"), named("s1", "Noon"))).phases!.map((p) => p.name), ["Noon", "snow"]);
    const animated = map();
    animated.scenes.s1 = { ...s1(animated), map: { ...MAP, video: { assetId: "v1" } as never } };
    assert.deepEqual(of(all(animated, add("fire")), "s1").video, { assetId: "v1" });
  });

  test("a light given to Day on a map with no list, or whose list an Undo just took away, reaches the scene", () => {
    const first = run(map(), add("fire"));
    const back = apply(first.state, undone(first.state, first));
    assert.equal(s1(back).phases, undefined);
    for (const state of [map(), back]) {
      const next = all(state, lit("s1", "dark"));
      assert.deepEqual([ids(next), of(next, "s1").light, s1(next).vision!.light], ["s1", "dark", "dark"]);
    }
  });

  test("two swaps that share no phase both stand, and of two that share one the second is told", () => {
    const four = map(phase("day"), phase("night"), phase("rain"), phase("fire"));
    assert.equal(ids(all(four, swap("day", "night"), swap("rain", "fire"))), "night day fire rain");
    for (const [first, second] of [[swap("night", "fire"), swap("day", "night")], [swap("day", "night"), swap("night", "fire")]] as const) assert.equal(told(all(three, first), second), PHASE_WORDS.moved);
    assert.equal(told(all(three, remove("day", "night")), swap("day", "night")), PHASE_WORDS.gone);
    assert.equal(told(all(three, remove("night")), swap("day", "night")), PHASE_WORDS.gone);
  });

  test("the same swap or the same removal from two DMs is done once, with nothing written and no step for the second", () => {
    for (const op of [swap("day", "night"), remove("night")]) {
      const first = all(three, op);
      const second = run(first, op);
      assert.deepEqual([second.touched, second.inverse], [[], null]);
      assert.equal(s1(second.state), s1(first));
    }
    const named = run(all(three, remove("night")), { t: "scene.update", sceneId: "s1", patch: { name: "Keep", phase: { id: "night", remove: true, to: null } } });
    assert.equal(s1(named.state).name, "Keep", "the rest of the patch still lands");
    assert.equal(s1(apply(map(), remove("x"))).phases, undefined, "and no list is made for it");
  });

  test("the last phase stays", () => {
    assert.equal(told(all(map(phase("day"), phase("night")), remove("day", "night")), remove("night")), PHASE_WORDS.last);
    assert.equal(told(map(), remove("s1")), PHASE_WORDS.last);
  });

  test("a removal that would switch the map to a phase its question did not name is told", () => {
    assert.equal(ids(all(three, remove("day", "night"))), "night fire");
    assert.equal(told(all(three, swap("night", "fire")), remove("day", "night")), PHASE_WORDS.switches, "Fire is first by now");
    assert.equal(told(all(three, show("night")), remove("night")), PHASE_WORDS.switches, "Night did not show as it was asked");
    assert.equal(s1(all(three, swap("night", "fire"))).phaseId, "day");
  });

  test("a removal that switches nothing lands, whatever its question named", () => {
    const fires = all(three, show("fire"), remove("day", "night"));
    assert.deepEqual([ids(fires), s1(fires).phaseId], ["night fire", "fire"]);
  });

  test("a full list, an id that is there and an image of another shape take no new phase", () => {
    const full = map(...Array.from({ length: LIMITS.phasesPerScene }, (_, i) => phase(`p${i}`)));
    assert.equal(told(full, add("more")), "A map can have at most 8 phases.");
    assert.equal(ids(all(full, remove("p7"), add("more")))!.split(" ").length, 8);
    assert.equal(told(three, add("night")), "that phase is in the list already");
    assert.equal(told(map(), add("s1")), "that phase is in the list already");
    assert.equal(told(three, change({ add: { ...phase("square"), heightPx: 1000 } })), NOT_SAME_SHAPE);
  });

  test("with the map image gone every change says so", () => {
    const gone = all(three, { t: "scene.setMap", sceneId: "s1", map: null });
    for (const op of [add("x"), named("day", "Noon"), lit("day", "dark"), swap("day", "night"), remove("day", "night"), image("day", "new"), lined(60, 1000)]) assert.equal(told(gone, op), PHASE_WORDS.noImage);
    const other = all(gone, { t: "scene.setMap", sceneId: "s1", map: { ...MAP, assetId: "img-cave" } });
    assert.equal(told(other, named("day", "Noon")), PHASE_WORDS.gone);
    const only = all(map(), named("s1", "Noon"), { t: "scene.setMap", sceneId: "s1", map: null }, { t: "scene.setMap", sceneId: "s1", map: { ...MAP, assetId: "img-cave" } }, named("s1", "Dusk"));
    assert.deepEqual([of(only, "s1").name, of(only, "s1").assetId], ["Dusk", "img-cave"]);
  });

  test("a change is a step of its own, which another DM's later change to the scene holds", () => {
    const first = run(three, lit("night", "dark"));
    assert.deepEqual(s1(apply(first.state, undone(first.state, first))).phases, s1(three).phases);
    const later = apply(first.state, named("day", "Noon"));
    assert.equal(refused(later, undone(first.state, first)).message, CHANGED_SINCE);
  });

  test("a copy of a scene whose first phase has that scene's id keeps the list, and changes work on it", () => {
    const copied = all(map(), add("fire"), { t: "scene.duplicate", sceneId: "s1", newSceneId: "s9", name: "Copy", include: { creatures: false, characters: false, fog: false, drawings: false } });
    assert.deepEqual(copied.scenes.s9!.phases!.map((p) => p.id), ["s1", "fire"]);
    const next = apply(copied, { t: "scene.update", sceneId: "s9", patch: { phase: { swap: ["s1", "fire"] } } });
    assert.deepEqual([next.scenes.s9!.phases!.map((p) => p.id), ids(next)], [["fire", "s1"], "s1 fire"]);
  });
});

describe("a map image for a phase, and a grid lined up on an image", () => {
  const two = map(phase("day"), phase("night", 500, { light: "dark" }));

  test("an image goes to the phase it was picked for, whichever one shows by then", () => {
    const next = all(two, show("night"), image("day", "img-new", 2000));
    assert.deepEqual([of(next, "day").assetId, of(next, "day").widthPx, s1(next).map!.assetId, s1(next).vision!.light], ["img-new", 2000, "img-night", "dark"]);
    const shown = all(two, image("day", "img-new", 2000));
    assert.deepEqual([s1(shown).map!.assetId, across(shown)], ["img-new", 20]);
    assert.equal(s1(all(two, show("night"), image(undefined, "img-new", 2000))).map!.assetId, "img-new", "one that names none goes to the phase that shows");
    assert.equal(told(all(two, show("night"), remove("day")), image("day", "img-new")), PHASE_WORDS.gone);
    assert.equal(told(two, image("day", "img-new", 1000, 1000)), NOT_SAME_SHAPE);
  });

  test("an image for the one phase of a map whose list is gone replaces the map's, on its grid", () => {
    const next = all(map(), { t: "scene.setMap", sceneId: "s1", map: { ...MAP, assetId: "img-new", widthPx: 2000, heightPx: 1600, cellPx: 7 }, phaseId: "s1" });
    assert.deepEqual([ids(next), s1(next).map!.assetId, s1(next).map!.cellPx], ["s1", "img-new", 100]);
    assert.equal(told(map(), image("day", "img-new")), PHASE_WORDS.gone);
  });

  test("a grid keeps the squares its DM saw, whichever phase shows by then and whatever image it has", () => {
    const grid = lined(40, 1000, 800, 20);
    for (const state of [all(two, grid), all(two, show("night"), grid), all(two, image("day", "img-new", 3000), grid), all(map(), image(undefined, "img-new", 2000), grid), all(map(), grid)]) {
      assert.equal(across(state), 25);
      assert.equal(s1(state).map!.originPx.x / s1(state).map!.widthPx, 0.02, "and the origin with them");
    }
    const old: Op = { t: "scene.setGrid", sceneId: "s1", cellPx: 40, originPx: { x: 20, y: 0 } };
    assert.equal(across(all(two, show("night"), old)), 12.5, "one that names no image goes by the one that shows");
    assert.equal(across(all(map(), image(undefined, "img-new", 2000), old)), 50);
  });

  test("sizes rounded to whole pixels count as one shape, and another shape is told, with the scene's size left alone", () => {
    const small: Op = { t: "scene.setMap", sceneId: "s1", map: { ...MAP, assetId: "img-small", widthPx: 101, heightPx: 67 } };
    assert.equal(across(all(map(), small, lined(150, 1500, 1000))), 10);
    const square: Op = { t: "scene.setMap", sceneId: "s1", map: { ...MAP, assetId: "img-square", heightPx: 1000 } };
    const withSize = { ...lined(40, 1000), bounds: { w: 25, h: 20 } } as Op;
    for (const state of [all(map(), square), all(map(), { t: "scene.setMap", sceneId: "s1", map: null }, square, add2("square"))]) {
      assert.equal(told(state, withSize), PHASE_WORDS.otherShape);
      assert.deepEqual(s1(state).bounds, { w: 40, h: 30 });
    }
  });

  test("a grid that comes out past a map's bounds on the image there now is told, so every stored grid imports", () => {
    const fine = lined(5, 1000);
    const tiny = all(map(), image(undefined, "img-tiny", 100));
    assert.equal(told(tiny, fine), PHASE_WORDS.gridMisfit);
    assert.ok(gridFits(s1(all(tiny, lined(10, 1000))).map!));
    assert.equal(told(all(two, image("day", "img-tiny", 100)), fine), GRID_DOES_NOT_FIT);
  });

  test("an image for a phase, a change to the phases and a size are single ops a page may send, a whole list and a change together are not", () => {
    for (const op of [image("day", "a"), { ...lined(40, 1000), bounds: { w: 25, h: 20 } }, swap("a", "b"), remove("a", "b"), lit("a", null)]) assert.ok(clientOpSchema.safeParse(op).success, JSON.stringify(op));
    for (const op of [{ t: "scene.update", sceneId: "s1", patch: { phases: [phase("a")], phase: { swap: ["a", "b"] } } }, change({ id: "a", set: {} }), swap("a", "a"), { t: "scene.setMap", sceneId: "s1", map: null, phaseId: "a" }]) assert.equal(clientOpSchema.safeParse(op).success, false, JSON.stringify(op));
  });
});

/** A phase as large and as square as the image of the test above. */
function add2(id: string): Op {
  return change({ add: { ...phase(id), heightPx: 1000 } });
}

describe("two changes made on one copy of a map, in both orders", () => {
  /** What each change is about, so two on one part leave the newest, the phases it is on and the phase it takes away. */
  type Made = { op: Op; part: string; on?: string[]; removes?: string; holds: (s: Scene, listed: readonly MapPhase[]) => boolean };
  const listOf = (s: Scene): readonly MapPhase[] => s.phases ?? [{ id: s.id, name: "Day", assetId: s.map!.assetId, widthPx: s.map!.widthPx, heightPx: s.map!.heightPx }];
  const shows = (s: Scene) => s.phaseId ?? s.id;
  let fresh = 0;

  function make(r: () => number, s: Scene): Made {
    const list = listOf(s);
    const at = (id: string) => (l: readonly MapPhase[]) => l.findIndex((p) => p.id === id);
    const id = pick(r, list).id;
    const its = (l: readonly MapPhase[]) => l.find((p) => p.id === id);
    const kind = pick(r, ["add", "name", "light", "image", "show", "grid", ...(list.length > 1 ? ["swap", "swap", "remove", "remove"] : [])]);
    const n = ++fresh;
    switch (kind) {
      case "add":
        return { op: add(`p${n}`, pick(r, [500, 1000])), part: `phase p${n}`, holds: (_s, l) => at(`p${n}`)(l) >= 0 };
      case "name":
        return { op: named(id, `n${n}`), part: `name ${id}`, on: [id], holds: (_s, l) => its(l)?.name === `n${n}` };
      case "light": {
        const light = pick(r, ["bright", "dim", "dark", null] as const);
        return { op: lit(id, light), part: `light ${id}`, on: [id], holds: (_s, l) => its(l) !== undefined && (its(l)!.light ?? null) === light };
      }
      case "image":
        return { op: image(id, `i${n}`, pick(r, [500, 1000, 2000])), part: `image ${id}`, on: [id], holds: (_s, l) => its(l)?.assetId === `i${n}` };
      case "show":
        // A page asks to show a phase only where there is a list, and never the one that shows.
        return s.phases && id !== shows(s) ? { op: show(id), part: "shows", on: [id], holds: (x) => shows(x) === id } : make(r, s);
      case "grid": {
        const squares = pick(r, [10, 20, 25, 40]);
        const x = int(r, 0, 9);
        const { widthPx, heightPx } = s.map!;
        return { op: lined(widthPx / squares, widthPx, heightPx, x), part: "grid", holds: (y) => Math.abs(y.map!.widthPx / y.map!.cellPx - squares) < 1e-6 && Math.abs(y.map!.originPx.x / y.map!.widthPx - x / widthPx) < 1e-9 };
      }
      case "swap": {
        const i = int(r, 0, list.length - 2);
        const [upper, lower] = [list[i]!.id, list[i + 1]!.id];
        return { op: swap(upper, lower), part: `order ${upper} ${lower}`, on: [upper, lower], holds: (_s, l) => at(upper)(l) >= 0 && at(upper)(l) === at(lower)(l) + 1 };
      }
      default: {
        const to = id === shows(s) ? list.find((p) => p.id !== id)!.id : null;
        // A removal from the map's own question switches the map to the phase it named, or leaves it.
        return { op: remove(id, to), part: `phase ${id}`, removes: id, holds: (_s, l) => at(id)(l) < 0 };
      }
    }
  }

  test("each change stays, gives way to a newer one of the same part, or its DM is told", () => {
    const words = new Set<string>(Object.values(PHASE_WORDS));
    const count = { both: 0, newest: 0, told: 0 };
    const seeds = Number(process.env.MODEL_SEEDS ?? 2_000);
    for (let seed = 1; seed <= seeds; seed++) {
      const r = rng(seed);
      let state = map();
      for (let i = int(r, 0, 6); i > 0; i--) {
        const next = applyOp(state, make(r, s1(state)).op, DM, env(1));
        if (next.ok) state = next.state;
      }
      const pair = [make(r, s1(state)), make(r, s1(state))];
      for (const [x, y] of [pair, [...pair].reverse()] as [Made, Made][]) {
        const say = () => JSON.stringify({ seed, x: x.op, y: y.op, list: listOf(s1(state)).map((p) => p.id), shows: shows(s1(state)) });
        const one = applyOp(state, x.op, DM, env(1));
        assert.ok(one.ok, `the first lands: ${say()}`);
        assert.ok(x.holds(s1(one.state), listOf(s1(one.state))), `and is there: ${say()}`);
        const two = applyOp(one.state, y.op, DM, env(2));
        if (!two.ok) {
          // Show a phase that is gone is refused as a race, in words a page keeps to itself, as it always was.
          assert.ok(two.code === "invalid" ? words.has(two.message) : y.part === "shows", `${two.message}: ${say()}`);
          count.told++;
          continue;
        }
        const [s, l] = [s1(two.state), listOf(s1(two.state))];
        // The scene stays one an import takes: its map the showing phase's, on a grid within bounds.
        assert.ok(gridFits(s.map!) && (!s.phases || l.find((p) => p.id === s.phaseId)?.assetId === s.map!.assetId), say());
        assert.ok(y.holds(s, l), `the second is there: ${say()}`);
        if (x.holds(s, l)) count.both++;
        else {
          assert.ok(x.part === y.part || (y.removes !== undefined && x.on?.includes(y.removes)), `the first was lost in silence: ${say()}`);
          count.newest++;
        }
      }
    }
    assert.ok(count.both > seeds && count.newest > seeds / 20 && count.told > seeds / 100, JSON.stringify(count));
    if (process.env.MODEL_SEEDS) console.log(JSON.stringify(count));
  });
});
