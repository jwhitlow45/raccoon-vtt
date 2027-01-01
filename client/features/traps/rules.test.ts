import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { LIMITS } from "#shared/limits.ts";
import { CHUNK_CELLS, type BuildChunk, type Trap, type TrapRig } from "#shared/model.ts";
import { clientOpSchema } from "#shared/protocol.ts";
import { encodeHeights } from "#shared/rules/heights.ts";
import { pitOpen } from "#shared/rules/traps.ts";
import { floorBelow } from "#shared/rules/floorLinks.ts";
import { applyOp } from "#shared/reducer.ts";
import { LEVEL_BANDS, TRAP_PRESET_IDS, trapPreset } from "#shared/srd/traps.ts";
import { actor, DM, env, room, token } from "#shared/testutil.ts";
import { DECOR_MIN_PX } from "../../lib/tokenView.ts";
import { TOP_DOWN } from "../../lib/view.ts";
import { topDownTool } from "../view/choice.ts";
import { shownView } from "../view/store.ts";
import { BADGE_PX } from "./badge.ts";
import { TRAP_ICON_PATH } from "./icon.ts";
import {
  afterSummary,
  A_PIT,
  floorWord,
  INTO_GROUP,
  intoHelp,
  intoOf,
  intoPatch,
  opensPitPatch,
  noFloorUnder,
  alsoSummary,
  cleanLine,
  crossedTraps,
  crossesText,
  warnsOf,
  disarmFill,
  findSummary,
  GROUP_SAVE_HELD,
  newTrapInput,
  noteSummary,
  openedLine,
  presetLine,
  readSummary,
  rectBetween,
  saveSummary,
  searchFill,
  START_ALARM,
  START_BLANK,
  tapRect,
  tokensOn,
  trapAt,
  trapBadgeAt,
  trapNameShown,
  triggerSummary,
  wireBetween,
  wireEnd,
  withRect,
} from "./rules.ts";
import { SQUARES } from "#shared/rules/grid.ts";

const BOUNDS = { w: 30, h: 30 };

/** A chunk at 0,0 with the ground painted at the cells given, in feet. */
function ground(cells: Record<string, number>): Record<string, BuildChunk> {
  const feet = new Array(CHUNK_CELLS * CHUNK_CELLS).fill(0);
  for (const [key, v] of Object.entries(cells)) {
    const [x, y] = key.split(",").map(Number) as [number, number];
    feet[y * CHUNK_CELLS + x] = v;
  }
  return { "s1:0,0": { sceneId: "s1", cx: 0, cy: 0, rev: 1, cells: {}, edges: { "6,5,w": { kind: "door", state: "closed", secret: false, discovered: false } }, heights: encodeHeights(feet) } };
}

const valid = (trap: unknown) => clientOpSchema.safeParse({ t: "trap.create", trap });

describe("drawing a trap's zone (docs/design/design-v1-traps.md 4.1)", () => {
  test("squares snap to whole cells, stay on the scene and stop at 20 a side from where the drag began", () => {
    assert.deepEqual(rectBetween(SQUARES, { x: 2.4, y: 3.9 }, { x: 4.1, y: 3.2 }, BOUNDS), { x: 2, y: 3, w: 3, h: 1 });
    assert.deepEqual(rectBetween(SQUARES, { x: 5.5, y: 5.5 }, { x: 1.2, y: 0.4 }, BOUNDS), { x: 1, y: 0, w: 5, h: 6 }, "dragged up and left");
    assert.deepEqual(rectBetween(SQUARES, { x: 28.5, y: 1 }, { x: 40, y: -3 }, BOUNDS), { x: 28, y: 0, w: 2, h: 2 }, "kept on the scene");
    assert.deepEqual(rectBetween(SQUARES, { x: 25.5, y: 0.5 }, { x: 0, y: 0.5 }, BOUNDS), { x: 6, y: 0, w: LIMITS.trapRectSide, h: 1 }, "20 cells from the start");
    assert.deepEqual(rectBetween(SQUARES, { x: 3.3, y: 3.3 }, { x: 3.3, y: 3.3 }, BOUNDS), { x: 3, y: 3, w: 1, h: 1 }, "a tap is one square");
  });

  test("a tap places a new trap at its preset's size, and one square from Blank, kept on the scene", () => {
    assert.deepEqual(tapRect(SQUARES, { x: 3.3, y: 3.3 }, "hidden-pit", "1-4", BOUNDS), { x: 3, y: 3, w: 2, h: 2 }, "the SRD's 2 x 2 pit");
    assert.deepEqual(tapRect(SQUARES, { x: 3.3, y: 3.3 }, "collapsing-roof", "1-4", BOUNDS), { x: 3, y: 3, w: 1, h: 1 });
    assert.deepEqual(tapRect(SQUARES, { x: 3.3, y: 3.3 }, START_BLANK, "1-4", BOUNDS), { x: 3, y: 3, w: 1, h: 1 });
    assert.deepEqual(tapRect(SQUARES, { x: 29.5, y: 29.5 }, "hidden-pit", "1-4", BOUNDS), { x: 28, y: 28, w: 2, h: 2 }, "at the scene's corner");
  });

  test("a wire's ends land on cell corners and edge midpoints, never a cell's center", () => {
    for (let i = 0; i < 400; i++) {
      const p = { x: (i * 7.3) % 30, y: (i * 3.7) % 30 };
      const [x, y] = wireEnd(SQUARES, p, BOUNDS);
      assert.ok(Number.isInteger(x * 2) && Number.isInteger(y * 2), `${x},${y} on the half lattice`);
      assert.ok(Number.isInteger(x) || Number.isInteger(y), `${x},${y} is no cell's center`);
      assert.ok(Math.hypot(x - p.x, y - p.y) <= 0.5 + 1e-9, "the nearest such spot");
    }
    assert.deepEqual(wireEnd(SQUARES, { x: 2.5, y: 2.5 }, BOUNDS).length, 2);
    assert.deepEqual(wireEnd(SQUARES, { x: 2.1, y: 2.4 }, BOUNDS), [2, 2.5]);
  });

  test("a wire is half a cell to 20 cells long: shorter is none, longer stops at 20", () => {
    assert.equal(wireBetween(SQUARES, [3, 3], { x: 3.1, y: 3.1 }, BOUNDS), null);
    assert.deepEqual(wireBetween(SQUARES, [3, 3], { x: 3.6, y: 3 }, BOUNDS), { a: [3, 3], b: [3.5, 3] });
    const long = wireBetween(SQUARES, [0, 5], { x: 29, y: 5 }, BOUNDS)!;
    assert.deepEqual(long.b, [20, 5]);
    const slant = wireBetween(SQUARES, [0, 0], { x: 25, y: 25 }, BOUNDS)!;
    const length = Math.hypot(slant.b[0], slant.b[1]);
    assert.ok(length <= LIMITS.trapWireMax && length > LIMITS.trapWireMax - 1, `${length}`);
    assert.ok(valid({ id: "w", sceneId: "s1", name: "Wire", zone: { wire: slant }, rig: { on: [], who: "party", floor: false, resets: "never", stops: true, foundOnSpring: true, hits: "trigger", actions: [], find: [], notice: false } }).success);
  });

  test("squares add up to 8 rectangles and 400 cells", () => {
    let rects = [{ x: 0, y: 0, w: 20, h: 10 }];
    const full = withRect(SQUARES, rects, { x: 0, y: 10, w: 20, h: 10 });
    assert.ok(full.ok);
    assert.equal(withRect(SQUARES, full.ok ? full.rects : [], { x: 20, y: 0, w: 1, h: 1 }).ok, false, "401 cells");
    assert.ok(withRect(SQUARES, rects, { x: 0, y: 0, w: 2, h: 2 }).ok, "cells two rectangles share count once");
    rects = Array.from({ length: LIMITS.trapRects }, (_, i) => ({ x: i, y: 0, w: 1, h: 1 }));
    const nine = withRect(SQUARES, rects, { x: 9, y: 9, w: 1, h: 1 });
    assert.equal(nine.ok, false);
  });
});

describe("a trap's name on the map (LP13-TR-9)", () => {
  test("shows only at a zoom where a Medium creature's name shows, so a zoomed-out map keeps its badges alone", () => {
    assert.equal(trapNameShown(DECOR_MIN_PX), true);
    assert.equal(trapNameShown(40), true);
    assert.equal(trapNameShown(DECOR_MIN_PX - 0.5), false, "a phone held sideways at the fitted zoom of a 36 x 24 crypt");
    assert.equal(trapNameShown(6), false);
  });
});

describe("the trap under a tap", () => {
  const traps = [
    { id: "a", sceneId: "s1", zone: { cells: [{ x: 2, y: 2, w: 2, h: 2 }] } },
    { id: "b", sceneId: "s1", zone: { cells: [{ x: 3, y: 3, w: 2, h: 2 }] } },
    { id: "w", sceneId: "s1", zone: { wire: { a: [10, 2] as [number, number], b: [10, 8] as [number, number] } } },
    { id: "d", sceneId: "s1", zone: { door: { edge: "6,5,w" } } },
  ] satisfies Pick<Trap, "id" | "sceneId" | "zone">[];
  const chunks = ground({});

  test("squares that hold the point, a wire or door within the slop, the nearest first and then the last made", () => {
    assert.equal(trapAt(SQUARES, traps, chunks, { x: 2.5, y: 2.5 }, 0.3, 50)?.id, "a");
    assert.equal(trapAt(SQUARES, traps, chunks, { x: 3.5, y: 3.5 }, 0.3, 50)?.id, "b", "overlapping squares: the later id");
    assert.equal(trapAt(SQUARES, traps, chunks, { x: 10.2, y: 5 }, 0.3, 50)?.id, "w");
    assert.equal(trapAt(SQUARES, traps, chunks, { x: 10.5, y: 5 }, 0.3, 50), null);
    assert.equal(trapAt(SQUARES, traps, chunks, { x: 6.1, y: 5.5 }, 0.3, 50)?.id, "d");
    assert.equal(trapAt(SQUARES, traps, ground({}), { x: 0.5, y: 0.5 }, 0.3, 50), null);
  });

  test("on squares smaller than the badge, a press anywhere on the badge or the eye beside it takes its trap", () => {
    const one = [{ id: "one", sceneId: "s1", zone: { cells: [{ x: 5, y: 5, w: 1, h: 1 }] } }] satisfies Pick<Trap, "id" | "sceneId" | "zone">[];
    for (const scale of [6, 9, 12, 16]) {
      const mid = trapBadgeAt(SQUARES, one[0]!, chunks, scale)!;
      assert.ok(mid.x >= 5 + (scale <= 12 ? 1 : 0), `at ${scale} px a square the badge's middle lies ${mid.x - 5} squares in`);
      const r = BADGE_PX / 2 / scale;
      for (const [dx, dy] of [[0, 0], [0.9, 0], [-0.9, 0], [0, 0.9], [0, -0.9]] as const) assert.equal(trapAt(SQUARES, one, chunks, { x: mid.x + dx * r, y: mid.y + dy * r }, 0.3, scale)?.id, "one", `${scale} px, ${dx}, ${dy}`);
      assert.equal(trapAt(SQUARES, one, chunks, { x: mid.x + 1.5 * r, y: mid.y }, 0.3, scale), null, "past the badge");
      const eye = { x: mid.x + 1.5 * r, y: mid.y - 0.85 * r };
      assert.equal(trapAt(SQUARES, [{ ...one[0]!, found: true }], chunks, eye, 0.3, scale)?.id, "one", "the eye of a found trap");
    }
  });

  test("a badge over another trap's squares takes the press, and of two badges the nearer one", () => {
    const row = [
      { id: "z", sceneId: "s1", zone: { cells: [{ x: 5, y: 5, w: 1, h: 1 }] } },
      { id: "a", sceneId: "s1", zone: { cells: [{ x: 6, y: 6, w: 4, h: 4 }] } },
    ] satisfies Pick<Trap, "id" | "sceneId" | "zone">[];
    const scale = 12;
    const z = trapBadgeAt(SQUARES, row[0]!, chunks, scale)!;
    const a = trapBadgeAt(SQUARES, row[1]!, chunks, scale)!;
    assert.ok(z.x >= 6 && z.y >= 6, "the small trap's badge has its middle on the big trap's squares");
    assert.equal(trapAt(SQUARES, row, chunks, z, 0.3, scale)?.id, "z");
    assert.equal(trapAt(SQUARES, row, chunks, a, 0.3, scale)?.id, "a");
    assert.equal(trapAt(SQUARES, row, chunks, { x: 9.5, y: 9.5 }, 0.3, scale)?.id, "a", "its squares still take a press off every badge");
  });

  test("a press in the empty corner beside a badge and its eye is for the trap that shows there", () => {
    const wire = { id: "w", sceneId: "s1", zone: { wire: { a: [6, 2], b: [6, 8] } }, found: true } satisfies Pick<Trap, "id" | "sceneId" | "zone" | "found">;
    const plate = { id: "p", sceneId: "s1", zone: { cells: [{ x: 0, y: 0, w: 12, h: 12 }] }, found: false } satisfies Pick<Trap, "id" | "sceneId" | "zone" | "found">;
    for (const scale of [20, 50]) {
      const at = trapBadgeAt(SQUARES, wire, chunks, scale)!;
      const r = BADGE_PX / 2 / scale;
      const tap = (dx: number, dy: number) => trapAt(SQUARES, [wire, plate], chunks, { x: at.x + dx * r, y: at.y + dy * r }, 0, scale)?.id;
      // Top left, and under the eye: both inside the box that holds the disc and the eye.
      for (const [dx, dy] of [[-0.9, -1.2], [1.6, 0.6], [-0.9, 0.9]] as const) assert.equal(tap(dx, dy), "p", `${scale} px, ${dx}, ${dy}`);
      for (const [dx, dy] of [[-0.9, 0], [0.7, 0.7], [1.6, -0.85]] as const) assert.equal(tap(dx, dy), "w", `${scale} px, ${dx}, ${dy}`);
    }
  });

  test("is read on flat cells, since the board shows Top-down while the Trap tool is out, whatever view was picked", () => {
    for (const turn of [0, 1, 2, 3] as const) {
      const stored = { pick: "isometric" as const, turns: [["s1", turn]] as [string, typeof turn][] };
      const board = (tool: string) => shownView({ stored, sceneId: "s1", suggested: "isometric", forcedTopDown: topDownTool(tool) !== null, ready: true });
      assert.equal(board("select").kind, "isometric");
      assert.equal(board("trap"), TOP_DOWN);
    }
  });

  test("Set it off with none selected takes the creatures on its squares, and none for a wire", () => {
    const tokens = {
      t1: token("t1", { x: 2, y: 2 }),
      t2: token("t2", { x: 4, y: 2 }),
      t3: token("t3", { x: 3, y: 3, sceneId: "s2" }),
      chest: token("chest", { kind: "object", x: 2, y: 2 }),
      dead: token("dead", { x: 2, y: 2, actor: { inline: actor({ life: "dead" }) } }),
    };
    assert.deepEqual(tokensOn(SQUARES, traps[0]!, { tokens, characters: {} }), ["t1"], "never an object or the dead");
    assert.deepEqual(tokensOn(SQUARES, traps[2]!, { tokens, characters: {} }), []);
  });
});

describe("the drag label's warning (4.5)", () => {
  const pit = { id: "pit", name: "Hidden Pit", sceneId: "s1", zone: { cells: [{ x: 4, y: 0, w: 2, h: 2 }] } };
  const wire = { id: "wire", name: "Falling Net", sceneId: "s1", zone: { wire: { a: [8, 0] as [number, number], b: [8, 3] as [number, number] } } };
  const one = { w: 1, h: 1 };

  test("a walk crosses squares its footprint touches past its start and wires its middle crosses, in the order it meets them", () => {
    assert.deepEqual(crossedTraps(SQUARES, [wire, pit], one, [{ x: 0, y: 0 }, { x: 10, y: 0 }]).map((t) => t.id), ["pit", "wire"]);
    assert.deepEqual(crossedTraps(SQUARES, [pit], one, [{ x: 0, y: 2 }, { x: 10, y: 2 }]), [], "beside the squares");
    assert.deepEqual(crossedTraps(SQUARES, [pit], { w: 2, h: 2 }, [{ x: 0, y: 2.5 }, { x: 10, y: 2.5 }]), [], "a Large token passing under");
    assert.deepEqual(crossedTraps(SQUARES, [pit], { w: 2, h: 2 }, [{ x: 0, y: 1 }, { x: 10, y: 1 }]).map((t) => t.id), ["pit"], "its footprint's top half over the squares");
    assert.deepEqual(crossedTraps(SQUARES, [wire], one, [{ x: 0, y: 0 }, { x: 7, y: 0 }]), [], "stopping short of the wire");
    assert.deepEqual(crossedTraps(SQUARES, [wire], one, [{ x: 7.5, y: 1 }, { x: 9, y: 1 }]), [], "starting with its middle on the wire's line");
    assert.deepEqual(crossedTraps(SQUARES, [wire], one, [{ x: 7, y: 4 }, { x: 9, y: 4 }]), [], "past the wire's end");
    assert.deepEqual(crossedTraps(SQUARES, [pit, wire], one, [{ x: 0, y: 5 }, { x: 4, y: 5 }, { x: 4, y: 0 }]).map((t) => t.id), ["pit"], "through a corner");
    assert.deepEqual(crossedTraps(SQUARES, [pit], one, [{ x: 4, y: 0 }]), [], "no walk");
  });

  test("players are warned of found traps not disarmed, the DM of armed ones", () => {
    assert.equal(warnsOf({ ...pit }, "player"), true, "a player's view holds only found traps");
    assert.equal(warnsOf({ ...pit, disarmed: true }, "player"), false);
    assert.equal(warnsOf({ ...pit, state: "armed" }, "dm"), true);
    assert.equal(warnsOf({ ...pit, state: "sprung" }, "dm"), false);
    assert.equal(crossesText([]), null);
    assert.equal(crossesText(["Hidden Pit"]), "Crosses Hidden Pit");
    assert.equal(crossesText(["Hidden Pit", "Falling Net"]), "Crosses Hidden Pit and Falling Net");
    assert.equal(crossesText(["A", "B", "C"]), "Crosses A and 2 more");
  });
});

describe("a new trap (4.1, Appendix A)", () => {
  const squares = { cells: [{ x: 2, y: 2, w: 2, h: 2 }] };
  const chunks = ground({ "2,2": 5, "3,3": 5 });

  test("Blank goes off for party creatures stepping onto it, stops them and hits them, and nothing more", () => {
    const t = newTrapInput({ grid: SQUARES, id: "t1", sceneId: "s1", start: START_BLANK, band: "1-4", zone: squares, chunks });
    assert.equal(t.name, "Trap");
    assert.deepEqual(t.rig.on, ["enter"]);
    assert.equal(t.rig.stops, true);
    assert.equal(t.rig.hits, "trigger");
    assert.ok(valid(t).success);
  });

  test("Alarm is the DM's alone: it never stops a creature, never marks itself found and arms again", () => {
    const t = newTrapInput({ grid: SQUARES, id: "t1", sceneId: "s1", start: START_ALARM, band: "1-4", zone: { wire: { a: [1, 1], b: [4, 1] } }, chunks });
    assert.equal(t.name, "Alarm");
    assert.equal(t.rig.stops, false);
    assert.equal(t.rig.foundOnSpring, false);
    assert.equal(t.rig.resets, "nextTurn");
    assert.equal(t.rig.message, undefined);
    assert.deepEqual(t.rig.on, [], "a wire goes off when crossed");
    assert.ok(valid(t).success);
  });

  test("Hidden Pit opens under the lid's highest ground less its depth, stopping at -100 ft", () => {
    const low = newTrapInput({ grid: SQUARES, id: "p1", sceneId: "s1", start: "hidden-pit", band: "1-4", zone: squares, chunks });
    assert.deepEqual(low.rig.pit, { floor: -5 }, "5 ft ground, a 10 ft pit");
    assert.ok(valid(low).success);
    const deep = newTrapInput({ grid: SQUARES, id: "p2", sceneId: "s1", start: "hidden-pit", band: "17-20", zone: squares, chunks });
    assert.deepEqual(deep.rig.pit, { floor: -100 });
    assert.equal(presetLine(low.rig), "From Hidden Pit, levels 1–4");
    assert.equal(presetLine(deep.rig), "From Hidden Pit, levels 17–20");
    assert.equal(presetLine({ ...deep.rig, damage: [{ formula: "1d4", type: "bludgeoning" }] }), "From Hidden Pit", "changed past any level");
    assert.equal(presetLine({ ...deep.rig, preset: undefined }), null);
  });

  test("a preset's squares to draw start on its own squares, or the cells under a wire, and its cone at the zone's middle", () => {
    const roof = newTrapInput({ grid: SQUARES, id: "r", sceneId: "s1", start: "collapsing-roof", band: "1-4", zone: { wire: { a: [2, 2.5], b: [6, 2.5] } }, chunks });
    assert.deepEqual(roof.rig.hits, { cells: [{ x: 2, y: 2, w: 4, h: 1 }] });
    assert.ok(valid(roof).success);
    const darts = newTrapInput({ grid: SQUARES, id: "d", sceneId: "s1", start: "poisoned-darts", band: "1-4", zone: squares, chunks });
    assert.deepEqual(darts.rig.hits, { cells: squares.cells });
    const statue = newTrapInput({ grid: SQUARES, id: "f", sceneId: "s1", start: "fire-casting-statue", band: "5-10", zone: { cells: [{ x: 3, y: 3, w: 1, h: 1 }] }, chunks });
    assert.deepEqual(statue.rig.hits, { area: { shape: "cone", size: 30, origin: { x: 3.5, y: 3.5, z: 5 }, yaw: 0, includeOrigin: false } });
    assert.ok(valid(statue).success);
  });

  test("a preset drawn as another kind of zone drops what only squares can do", () => {
    const pitDoor = newTrapInput({ grid: SQUARES, id: "x", sceneId: "s1", start: "hidden-pit", band: "1-4", zone: { door: { edge: "6,5,w" } }, chunks });
    assert.deepEqual(pitDoor.rig.on, []);
    assert.equal(pitDoor.rig.pit, undefined);
    assert.ok(valid(pitDoor).success);
    const needleSquares = newTrapInput({ grid: SQUARES, id: "y", sceneId: "s1", start: "poisoned-needle", band: "1-4", zone: squares, chunks });
    assert.deepEqual(needleSquares.rig.on, ["enter"]);
    assert.ok(valid(needleSquares).success);
  });

  test("every preset at every level makes a trap the server takes, on every kind of zone", () => {
    const zones = [squares, { wire: { a: [1, 1] as [number, number], b: [5, 1] as [number, number] } }, { door: { edge: "6,5,w" } }];
    const state = room({ buildChunks: chunks });
    for (const start of [START_BLANK, START_ALARM, ...TRAP_PRESET_IDS]) {
      for (const band of LEVEL_BANDS) {
        for (const zone of zones) {
          const trap = newTrapInput({ grid: SQUARES, id: "t", sceneId: "s1", start, band, zone, chunks });
          const res = valid(trap);
          assert.ok(res.success, `${start} ${band} ${JSON.stringify(zone)}: ${res.success ? "" : res.error.message}`);
          const applied = applyOp(state, { t: "trap.create", trap }, DM, env(1));
          assert.ok(applied.ok, `${start} ${band} ${JSON.stringify(zone)}: ${applied.ok ? "" : applied.message}`);
        }
      }
    }
  });
});

describe("the pane's lines and its asks for rolls", () => {
  const rig = (over: Partial<TrapRig>): TrapRig => ({ on: ["enter"], who: "party", floor: true, resets: "never", stops: true, foundOnSpring: true, hits: "trigger", actions: [], find: [], notice: false, ...over });

  test("what sets it off and what it does read as one line each", () => {
    assert.equal(triggerSummary({ zone: { cells: [{ x: 0, y: 0, w: 1, h: 1 }] }, rig: rig({ on: ["enter", "turnStart"] }) }), "Steps onto it or starts its turn on it, by party creatures, on the floor");
    assert.equal(triggerSummary({ zone: { wire: { a: [0, 0], b: [1, 0] } }, rig: rig({ on: [], who: "any", floor: false, minSize: "small" }) }), "Crossed, by any creature, Small or larger");
    assert.equal(saveSummary(rig({ save: { ability: "dex", dc: 13, onPass: "half" }, damage: [{ formula: "2d10", type: "bludgeoning" }] })), "Dexterity save, DC 13, 2d10 Bludgeoning, half on a pass");
    assert.equal(saveSummary(rig({ damage: [{ formula: "1d6", type: "bludgeoning" }] })), "No save, 1d6 Bludgeoning");
    assert.equal(saveSummary(rig({})), "None");
  });

  test("a pit reads its depth until it opens, and then Opened with its floor, its depth no longer read from the ground", () => {
    const cells = [{ x: 2, y: 2, w: 2, h: 1 }];
    const shut = ground({});
    const open = ground({ "2,2": -10, "3,2": -10 });
    assert.equal(pitOpen(shut, "s1", cells, { floor: -10 }), false);
    assert.equal(pitOpen(open, "s1", cells, { floor: -10 }), true);
    assert.equal(pitOpen(ground({ "2,2": -10 }), "s1", cells, { floor: -10 }), false, "one square still shut");
    assert.equal(afterSummary(rig({}), 10), "Goes off once, stops the creature, opens a 10 ft pit");
    assert.equal(afterSummary(rig({}), null, true), "Goes off once, stops the creature, its pit is open");
    assert.equal(openedLine({ floor: -10 }), "Opened: its floor is at \u221210 ft.", "a true minus");
    assert.equal(openedLine({ floor: 5 }), "Opened: its floor is at 5 ft.");
  });

  test("one wording per idea: the switch's words, uses, and None for every empty summary (docs/design/design-v1-look-pass-2.md D22)", () => {
    assert.equal(afterSummary(rig({ resets: "nextTurn", stops: false, usesLeft: 3 }), null), "Arms again at the start of the next turn, 3 uses left");
    assert.equal(afterSummary(rig({ stops: false, usesLeft: 0 }), null), "Goes off once, no uses left");
    assert.equal(findSummary(rig({})), "None");
    assert.equal(readSummary(rig({})), "None");
    assert.equal(readSummary(rig({ sound: "click" })), "Only a click");
    assert.equal(readSummary(rig({ message: "The floor gives way!", sound: "crash" })), "The floor gives way!");
    assert.equal(alsoSummary(rig({})), "None");
    assert.equal(alsoSummary(rig({ actions: [{ door: { edge: "h:1:1" }, state: "locked" }] })), "1 thing");
    assert.equal(noteSummary(rig({})), "None");
    assert.equal(noteSummary(rig({ note: "Roll 2d6 a dart\nThen check" })), "Roll 2d6 a dart");
    assert.equal(saveSummary(rig({})), "None");
  });

  test("a toast's Save and damage held back by an open group save says where to go, in short sentences (D26)", () => {
    assert.equal(GROUP_SAVE_HELD, "A group save is already open. Use Save and damage on the trap's card, which asks before replacing it.");
    for (const sentence of GROUP_SAVE_HELD.split(". ")) assert.ok(sentence.split(" ").length <= 20, sentence);
  });

  test("the summaries keep Who's long words, which the choice shortens to one word each", () => {
    const squares = { cells: [{ x: 0, y: 0, w: 1, h: 1 }] };
    assert.equal(triggerSummary({ zone: squares, rig: rig({ who: "party", floor: false }) }), "Steps onto it, by party creatures");
    assert.equal(triggerSummary({ zone: squares, rig: rig({ who: "others", floor: false }) }), "Steps onto it, by other creatures");
    assert.equal(triggerSummary({ zone: squares, rig: rig({ who: "any", floor: false }) }), "Steps onto it, by any creature");
  });

  test("Ask to search fills its first check and DC with the note Search, never the trap's name, and Ask to disarm its disarm check", () => {
    const statue = rig({
      find: [
        { ability: "wis", skill: "perception", dc: 15, what: "the plate" },
        { ability: "int", skill: "investigation", dc: 15 },
      ],
      disarm: { text: "Wedge the plate", check: { ability: "dex", skill: "sleight-of-hand", dc: 15 } },
    });
    assert.deepEqual(searchFill(statue), {
      test: {
        kind: "check",
        choices: [
          { ability: "wis", skill: "perception" },
          { ability: "int", skill: "investigation" },
        ],
      },
      dc: 15,
      note: "Search",
    });
    assert.deepEqual(disarmFill(statue), { test: { kind: "check", choices: [{ ability: "dex", skill: "sleight-of-hand" }] }, dc: 15, note: "Disarm" });
    assert.equal(searchFill(rig({})), null);
    assert.equal(disarmFill(rig({ disarm: { text: "No check needed" } })), null);
    const twoDcs = searchFill(rig({ find: [{ ability: "wis", skill: "perception", dc: 15 }, { ability: "wis", skill: "perception", dc: 10, what: "the glyph" }] }));
    assert.deepEqual(twoDcs?.test.choices, [{ ability: "wis", skill: "perception" }], "a second check at another DC is not a choice of this one");
  });

  test("a line is trimmed and cut without splitting a character, empty is none", () => {
    assert.equal(cleanLine("  The floor gives way!  ", 200), "The floor gives way!");
    assert.equal(cleanLine("   ", 200), null);
    assert.equal(cleanLine(`${"a".repeat(79)}\u{1F600}`, 80), "a".repeat(79));
  });
});

test("the trap icon is the wolf trap game-icons.net ships, unchanged", () => {
  const svg = readFileSync(new URL("../../../public/game-icons/82d94881/lorc/wolf-trap.svg", import.meta.url), "utf8");
  assert.equal(svg.match(/<path d="([^"]+)"/)?.[1], TRAP_ICON_PATH);
});

describe("a trapdoor's Into (docs/design/design-v1-floors.md phase 4, 4.6)", () => {
  const rig = (over: Partial<TrapRig>): TrapRig => ({ on: ["enter"], who: "party", floor: true, resets: "never", stops: true, foundOnSpring: true, hits: "trigger", actions: [], find: [], notice: false, ...over });
  const floor = (id: string, level: number, name: string) => ({ id, name: "Tower", order: 0, bounds: { w: 20, h: 20 }, floor: { of: "ground", level, name } });
  const view = { scenes: { ground: floor("ground", 0, "Ground floor"), upper: floor("upper", 1, "Upper floor"), cellar: floor("cellar", -1, "Cellar"), cave: { id: "cave", name: "Cave", order: 1, bounds: { w: 20, h: 20 } } } } as never;

  test("the floor just below, none on the lowest floor or a scene of one floor", () => {
    assert.equal(floorBelow(view, "upper")?.id, "ground");
    assert.equal(floorBelow(view, "ground")?.id, "cellar");
    assert.equal(floorBelow(view, "cellar"), undefined);
    assert.equal(floorBelow(view, "cave"), undefined);
    // The pane reads the reducer's own rule (FLR4-OPUS-4): by level, so a floor with no level just under it has none below, as the server refuses.
    const gap = { scenes: { ground: floor("ground", 0, "Ground floor"), attic: floor("attic", 2, "Attic") } } as never;
    assert.equal(floorBelow(gap, "attic"), undefined);
    assert.equal(floorWord(view, "cellar"), "Cellar");
    assert.equal(floorWord(view, "cave"), "Cave");
  });

  test("Into reads the rig, and each choice clears the other, a pit starting 10 ft deep", () => {
    assert.equal(intoOf(rig({})), null);
    assert.equal(intoOf(rig({ pit: { floor: -10 } })), "pit");
    assert.equal(intoOf(rig({ below: true })), "below");
    assert.deepEqual(intoPatch("below", 0), { pit: null, below: true });
    assert.deepEqual(intoPatch("pit", 5), { pit: { floor: -5 }, below: null });
    // The patches pass the protocol's one-or-the-other rule as the pane sends them.
    for (const choice of ["pit", "below"] as const) {
      const parsed = clientOpSchema.safeParse({ t: "trap.update", trapId: "t1", patch: { rig: intoPatch(choice, 0) } });
      assert.equal(parsed.success, true, choice);
    }
  });

  test("its words and its line in the Aftermath summary", () => {
    assert.equal(INTO_GROUP, "Into");
    assert.equal(A_PIT, "A pit");
    assert.equal(intoHelp("Ground floor"), "Creatures standing on it fall to Ground floor, onto the same squares.");
    assert.equal(noFloorUnder("Cellar"), "There is no floor below Cellar.");
    assert.equal(afterSummary(rig({ below: true }), null, false, "Ground floor"), "Goes off once, stops the creature, drops to Ground floor");
    assert.equal(afterSummary(rig({ below: true }), null, false, null), "Goes off once, stops the creature, drops to no floor");
    assert.equal(afterSummary(rig({}), null, false, "Ground floor"), "Goes off once, stops the creature", "no trapdoor, no floor named");
  });
});

describe("a pit preset's falling damage at each Into choice: one drop deals it once (LP46A-TRAP-1, PUB46-SOL-01, D-261121-101)", () => {
  const preset = (id: string, band: (typeof LEVEL_BANDS)[number] = "1-4"): TrapRig => ({ ...trapPreset(id, band)!.rig, hits: "trigger", pit: { floor: -10 } });
  /** The rig after a patch, as the reducer merges it: null clears. */
  const merged = (rig: TrapRig, patch: Record<string, unknown>): TrapRig => {
    const out: Record<string, unknown> = { ...rig };
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) delete out[k];
      else out[k] = v;
    }
    return out as TrapRig;
  };
  const pick = (rig: TrapRig, choice: "pit" | "below") => merged(rig, intoPatch(choice, 0, rig));

  test("the floor below takes the falling part and the pit's words off an unchanged preset, at every level, and its other effects stay", () => {
    for (const band of LEVEL_BANDS) {
      const patch = intoPatch("below", 0, preset("hidden-pit", band));
      assert.deepEqual(patch, { pit: null, below: true, damage: null, note: null }, band);
      assert.equal(clientOpSchema.safeParse({ t: "trap.update", trapId: "t1", patch: { rig: patch } }).success, true);
      const door = pick(preset("hidden-pit", band), "below");
      assert.equal(door.message, "The floor gives way!");
      assert.deepEqual(door.find, preset("hidden-pit", band).find);
      assert.deepEqual(intoPatch("below", 0, preset("spiked-pit", band)).damage, trapPreset("spiked-pit", band)!.rig.damage!.slice(1), `${band}: the spikes stay`);
    }
  });

  test("A pit keeps the pit's falling damage and its words", () => {
    assert.deepEqual(intoPatch("pit", 5, preset("hidden-pit")), { pit: { floor: -5 }, below: null });
  });

  test("an edited damage or an edited note alone leaves the whole trap as the DM wrote it", () => {
    const added = { ...preset("hidden-pit"), damage: [{ formula: "1d6", type: "bludgeoning" as const }, { formula: "1d6", type: "bludgeoning" as const }] };
    assert.deepEqual(intoPatch("below", 0, added), { pit: null, below: true }, "Add damage before Into");
    const edited = { ...preset("hidden-pit"), damage: [{ formula: "3d6", type: "bludgeoning" as const }] };
    assert.deepEqual(intoPatch("below", 0, edited), { pit: null, below: true }, "a 3d6 edit at levels 1-4 is the DM's, whatever level lists 3d6");
    const noted = { ...preset("hidden-pit"), note: "Rusty hinges." };
    assert.deepEqual(intoPatch("below", 0, noted), { pit: null, below: true }, "a changed note alone keeps the 1d6 too");
  });

  test("3d6 with Rusty hinges at levels 1-4 keeps both (PUB46-SOL-01)", () => {
    const both = { ...preset("hidden-pit"), damage: [{ formula: "3d6", type: "bludgeoning" as const }], note: "Rusty hinges." };
    assert.deepEqual(intoPatch("below", 0, both), { pit: null, below: true });
  });

  test("a 3d6 edit survives the floor below, A pit and the floor below again (PUB46-SOL-01)", () => {
    const edited = { ...preset("hidden-pit"), damage: [{ formula: "3d6", type: "bludgeoning" as const }] };
    const again = pick(pick(pick(edited, "below"), "pit"), "below");
    assert.deepEqual(again.damage, [{ formula: "3d6", type: "bludgeoning" }]);
    assert.equal(again.note, preset("hidden-pit").note);
    assert.equal(again.below, true);
  });

  test("damage added after the choice is stored and kept, and presetLine still names a spiked pit's level", () => {
    const door = pick(preset("hidden-pit"), "below");
    assert.equal(door.damage, undefined);
    const after = { ...door, damage: [{ formula: "1d6", type: "bludgeoning" as const }] };
    assert.deepEqual(intoPatch("below", 0, after), { pit: null, below: true }, "choosing it again takes nothing the DM added");
    assert.equal(presetLine(door), "From Hidden Pit", "a plain pit's stripped trapdoor names no level");
    assert.equal(presetLine(pick(preset("spiked-pit", "5-10"), "below")), "From Spiked Pit, levels 5–10");
    assert.equal(presetLine({ ...preset("hidden-pit", "5-10"), below: true }), "From Hidden Pit, levels 5–10", "an old trapdoor keeps its stored damage");
  });

  test("back to a pit makes the 10 ft pit with the 10 ft drop's 1d6, whatever the level was (PUB46-SOL-03)", () => {
    for (const id of ["hidden-pit", "spiked-pit"]) {
      for (const band of LEVEL_BANDS) {
        const rest = trapPreset(id, band)!.rig.damage!.filter((d) => d.type !== "bludgeoning");
        const back = pick(pick(preset(id, band), "below"), "pit");
        assert.deepEqual(back.damage, [{ formula: "1d6", type: "bludgeoning" }, ...rest], `${id} ${band}`);
        assert.equal(back.note, preset(id).note, `${id} ${band}: the 10 ft pit's words`);
        const again = pick(back, "below");
        assert.deepEqual(again.damage ?? [], rest, `${id} ${band}: the floor below again leaves only its other parts (PUB46-SOL-04)`);
        assert.equal(again.note, undefined, `${id} ${band}`);
      }
    }
    const touched = { ...pick(pick(preset("spiked-pit", "11-16"), "below"), "pit"), note: "Mine." };
    assert.deepEqual(intoPatch("below", 0, touched), { pit: null, below: true }, "an edit to A pit's rig still keeps everything");
    const spiked = pick(pick(preset("spiked-pit", "11-16"), "below"), "pit");
    assert.deepEqual(spiked.damage, [{ formula: "1d6", type: "bludgeoning" }, { formula: "8d8", type: "piercing" }]);
    const own = { ...pick(preset("hidden-pit"), "below"), damage: [{ formula: "2d6", type: "bludgeoning" as const }], note: "Mine." };
    assert.deepEqual(intoPatch("pit", 0, own), { pit: { floor: -10 }, below: null }, "a Bludgeoning part the DM set stays alone");
    const blank = { ...preset("hidden-pit"), preset: undefined, damage: undefined };
    assert.equal(intoPatch("pit", 0, blank).damage, undefined, "no preset, nothing added");
    assert.equal(intoPatch("below", 0, { ...preset("collapsing-roof") }).damage, undefined, "a preset with no pit");
  });

  test("Opens a pit off then on makes the same 10 ft pit as A pit (PUB46-O-8)", () => {
    const door = pick(preset("hidden-pit", "17-20"), "below");
    const off = merged(door, opensPitPatch(false, 0, door));
    assert.deepEqual([off.pit, off.below], [undefined, undefined]);
    const on = merged(off, opensPitPatch(true, 0, off));
    assert.deepEqual(on.pit, { floor: -10 });
    assert.deepEqual(on.damage, [{ formula: "1d6", type: "bludgeoning" }]);
    assert.deepEqual(opensPitPatch(true, 0, off), intoPatch("pit", 0, off));
    const spikes = pick(preset("spiked-pit", "17-20"), "below");
    const spikedOn = merged(merged(spikes, opensPitPatch(false, 0, spikes)), opensPitPatch(true, 0, merged(spikes, opensPitPatch(false, 0, spikes))));
    assert.deepEqual(spikedOn.damage, [{ formula: "1d6", type: "bludgeoning" }, { formula: "13d8", type: "piercing" }]);
    assert.deepEqual(pick(spikedOn, "below").damage, [{ formula: "13d8", type: "piercing" }], "a spiked pit switched back on strips again");
  });
});
