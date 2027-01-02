import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { MapPhase, MapVideo, Scene } from "#shared/model.ts";
import { clientOpSchema, type PhaseChange } from "#shared/protocol.ts";
import { FIRST_PHASE_NAME, phasesOf } from "#shared/reducer/phases.ts";
import { applyOp } from "#shared/reducer.ts";
import { DM, env, room } from "#shared/testutil.ts";
import {
  activePhaseId,
  addPhase,
  canAddPhase,
  cleanPhaseName,
  movePhase,
  NOT_SAME_SHAPE,
  phasePickedFor,
  phaseProblem,
  referenceGrid,
  removingSwitchesTo,
  removePhase,
  renamePhase,
  TOO_SMALL,
} from "./rules.ts";

const MAP = { assetId: "day", widthPx: 3000, heightPx: 2000, cellPx: 100, originPx: { x: 50, y: 25 } };

function scene(extra: Partial<Scene> = {}): Scene {
  return {
    id: "s1",
    rev: 1,
    name: "Crypt",
    order: 0,
    bounds: { w: 30, h: 20 },
    map: MAP,
    grid: { show: true, color: "#ffffff", opacity: 0.25, lineWidth: 1 },
    background: "#000000",
    fogEnabled: true,
    wallsVersion: 0,
    ...extra,
  };
}

function ids(prefix: string): () => string {
  let n = 0;
  return () => `${prefix}${++n}`;
}

const DAY: MapPhase = { id: "p-day", name: "Day", assetId: "day", widthPx: 3000, heightPx: 2000 };
const NIGHT: MapPhase = { id: "p-night", name: "Night", assetId: "night", widthPx: 1500, heightPx: 1000 };
const FIRE: MapPhase = { id: "p-fire", name: "On fire", assetId: "fire", widthPx: 6000, heightPx: 4000 };
const GRID = { refWidthPx: 3000, refHeightPx: 2000, cellPx: 100, originPx: { x: 50, y: 25 } };
const phased = (phases: MapPhase[], phaseId = phases[0]!.id) => scene({ phases, phaseId, phaseGrid: GRID });

const update = (phase: PhaseChange) => ({ t: "scene.update", sceneId: "s1", patch: { phase } }) as const;

/** The list after an edit, which has to be one the protocol takes, as the room makes it. */
function after(s: Scene, edit: PhaseChange | { problem: string } | null): MapPhase[] {
  assert.ok(edit && !("problem" in edit), JSON.stringify(edit));
  const parsed = clientOpSchema.safeParse(update(edit));
  assert.ok(parsed.success, parsed.success ? "" : parsed.error.message);
  const result = applyOp({ ...room(), scenes: { ...room().scenes, s1: s } }, update(edit), DM, env(1));
  assert.ok(result.ok, result.ok ? "" : result.message);
  return result.state.scenes.s1!.phases!;
}

describe("the phase list a scene shows", () => {
  test("a map with no phases shows its current image as the one phase, called Day, under the id the room will give it", () => {
    assert.deepEqual(phasesOf(scene()), [{ id: "s1", name: FIRST_PHASE_NAME, assetId: "day", widthPx: 3000, heightPx: 2000 }]);
    assert.equal(activePhaseId(scene(), phasesOf(scene())), "s1");
  });

  test("a scene with no map has no phases, and a stored list is shown as stored", () => {
    assert.deepEqual(phasesOf(scene({ map: undefined })), []);
    const s = phased([DAY, NIGHT], NIGHT.id);
    assert.deepEqual(phasesOf(s), [DAY, NIGHT]);
    assert.equal(activePhaseId(s, phasesOf(s)), NIGHT.id);
  });

  test("the grid reference is the stored one, or the current map's own", () => {
    assert.deepEqual(referenceGrid(scene()), GRID);
    const stored = { refWidthPx: 1000, refHeightPx: 500, cellPx: 10, originPx: { x: 0, y: 0 } };
    assert.deepEqual(referenceGrid(scene({ phaseGrid: stored })), stored);
    assert.equal(referenceGrid(scene({ map: undefined })), null);
  });
});

describe("which images can be a phase", () => {
  test("the same shape at any size fits, within a pixel of rounding", () => {
    assert.equal(phaseProblem(GRID, { widthPx: 1500, heightPx: 1000 }), null);
    assert.equal(phaseProblem(GRID, { widthPx: 8192, heightPx: 5461 }), null);
    assert.equal(phaseProblem(GRID, { widthPx: 1501, heightPx: 1001 }), null);
  });

  test("another shape is refused, in the design's words", () => {
    assert.equal(phaseProblem(GRID, { widthPx: 1500, heightPx: 1002 }), NOT_SAME_SHAPE);
    assert.equal(phaseProblem(GRID, { widthPx: 2000, heightPx: 2000 }), NOT_SAME_SHAPE);
    assert.equal(NOT_SAME_SHAPE, "This image is not the same shape as the map, so the grid would not line up.");
  });

  test("an image whose squares would be under a pixel is refused", () => {
    // 100 px squares on 3000 px are under 1 px on a 29 px copy.
    assert.equal(phaseProblem(GRID, { widthPx: 29, heightPx: 19 }), TOO_SMALL);
    assert.equal(phaseProblem(GRID, { widthPx: 30, heightPx: 20 }), null);
    assert.equal(TOO_SMALL, "This image is too small for the map's grid.");
  });
});

describe("editing the list", () => {
  test("a scene's first new phase keeps the current image first, so the map does not change", () => {
    const edit = addPhase(scene(), { assetId: "night", widthPx: 1500, heightPx: 1000, name: "crypt night" }, ids("new-"));
    assert.deepEqual(after(scene(), edit), [
      { id: "s1", name: "Day", assetId: "day", widthPx: 3000, heightPx: 2000 },
      { id: "new-1", name: "crypt night", assetId: "night", widthPx: 1500, heightPx: 1000 },
    ]);
  });

  test("two DMs who each add the first phase to a map with none end with one Day and both phases", () => {
    const fire = { assetId: "fire", widthPx: 6000, heightPx: 4000, name: "On fire" };
    const snow = { assetId: "snow", widthPx: 1500, heightPx: 1000, name: "Snow" };
    const [a, b] = [addPhase(scene(), fire, ids("a")), addPhase(scene(), snow, ids("b"))];
    for (const [first, second, names] of [[a, b, ["Day", "On fire", "Snow"]], [b, a, ["Day", "Snow", "On fire"]]] as const) {
      const once = phased(after(scene(), first));
      assert.deepEqual(after(once, second).map((p) => p.name), names);
    }
  });

  test("later phases go at the end, and a list at the limit takes no more", () => {
    const edit = addPhase(phased([DAY, NIGHT]), { assetId: "fire", widthPx: 6000, heightPx: 4000, name: "On fire" }, ids("n"));
    assert.deepEqual(
      after(phased([DAY, NIGHT]), edit).map((p) => p.name),
      ["Day", "Night", "On fire"],
    );
    const eight = Array.from({ length: 8 }, (_, i) => ({ ...DAY, id: `p${i}`, name: `P${i}` }));
    assert.equal(canAddPhase(eight), false);
    assert.equal(canAddPhase(eight.slice(1)), true);
    assert.deepEqual(addPhase(phased(eight), { assetId: "x", widthPx: 3000, heightPx: 2000, name: "x" }, ids("n")), { problem: "A map can have at most 8 phases." });
  });

  test("an image of another shape, or too small, is refused before anything is sent", () => {
    assert.deepEqual(addPhase(phased([DAY]), { assetId: "sq", widthPx: 2000, heightPx: 2000, name: "sq" }, ids("n")), { problem: NOT_SAME_SHAPE });
    assert.deepEqual(addPhase(scene(), { assetId: "tiny", widthPx: 15, heightPx: 10, name: "tiny" }, ids("n")), { problem: TOO_SMALL });
    assert.deepEqual(addPhase(scene({ map: undefined }), { assetId: "x", widthPx: 15, heightPx: 10, name: "x" }, ids("n")), { problem: "Add a map image first." });
  });

  test("the reference stays the stored one, not the image showing now", () => {
    // Showing a half-size phase, a full-size image still fits the stored reference.
    const s = scene({ map: { ...MAP, assetId: "night", widthPx: 1500, heightPx: 1000, cellPx: 50 }, phases: [DAY, NIGHT], phaseId: NIGHT.id, phaseGrid: GRID });
    assert.ok("add" in addPhase(s, { assetId: "fire", widthPx: 6000, heightPx: 4000, name: "fire" }, ids("n")));
  });

  test("a name goes alone, for the implicit first phase too, and one that does not change sends nothing", () => {
    assert.deepEqual(after(scene(), renamePhase(scene(), "s1", "Dawn")), [{ id: "s1", name: "Dawn", assetId: "day", widthPx: 3000, heightPx: 2000 }]);
    assert.equal(renamePhase(scene(), "s1", "  Day "), null);
    assert.deepEqual(renamePhase(phased([DAY, NIGHT]), NIGHT.id, "Midnight"), { id: NIGHT.id, set: { name: "Midnight" } });
  });

  test("a name for a phase that is gone goes to the room, which says so", () => {
    assert.deepEqual(renamePhase(phased([DAY]), NIGHT.id, "Midnight"), { id: NIGHT.id, set: { name: "Midnight" } });
    assert.equal(renamePhase(phased([DAY]), NIGHT.id, "  "), null, "no name was typed");
  });

  test("names lose control and text direction characters, are cut to the protocol's length, and are never empty", () => {
    assert.equal(cleanPhaseName("  On\u0007 fire\u202e ", "x"), "On  fire");
    assert.equal(cleanPhaseName(`${"x".repeat(79)}\ud83d\ude00`, "x"), "x".repeat(79), "a cut never leaves half an emoji");
    assert.equal(cleanPhaseName("   ", "Phase 2"), "Phase 2");
    assert.equal(cleanPhaseName("a".repeat(100), "x").length, 80);
    assert.equal(after(phased([DAY, NIGHT]), renamePhase(phased([DAY, NIGHT]), NIGHT.id, "Night\u2028two"))[1]!.name, "Night two");
  });

  test("moving a phase swaps it with its neighbor and does nothing past either end", () => {
    const s = phased([DAY, NIGHT, FIRE]);
    assert.deepEqual(after(s, movePhase(s, FIRE.id, -1)), [DAY, FIRE, NIGHT]);
    assert.deepEqual(after(s, movePhase(s, DAY.id, 1)), [NIGHT, DAY, FIRE]);
    assert.deepEqual([movePhase(s, NIGHT.id, -1), movePhase(s, NIGHT.id, 1)], [{ swap: [DAY.id, NIGHT.id] }, { swap: [NIGHT.id, FIRE.id] }], "the upper one first");
    assert.equal(movePhase(s, DAY.id, -1), null);
    assert.equal(movePhase(s, FIRE.id, 1), null);
    assert.equal(movePhase(s, "gone", 1), null);
  });

  test("removing takes one phase out, but never the last one, which is the map itself", () => {
    const s = phased([DAY, NIGHT, FIRE], NIGHT.id);
    assert.deepEqual(after(s, removePhase(s, NIGHT.id)), [DAY, FIRE]);
    assert.deepEqual(removePhase(s, NIGHT.id), { id: NIGHT.id, remove: true, to: DAY.id }, "the one the question named");
    assert.deepEqual(removePhase(s, DAY.id), { id: DAY.id, remove: true, to: null }, "it does not show, so nothing switches");
    assert.equal(removePhase(phased([DAY]), DAY.id), null);
    assert.equal(removePhase(scene(), "s1"), null);
    assert.equal(removePhase(phased([DAY, NIGHT]), "gone"), null);
  });

  test("removing the phase showing says which phase the map switches to, and removing another says nothing of it", () => {
    const list = [DAY, NIGHT, FIRE];
    assert.equal(removingSwitchesTo(list, DAY.id, true), NIGHT);
    assert.equal(removingSwitchesTo(list, NIGHT.id, true), DAY);
    assert.equal(removingSwitchesTo(list, FIRE.id, false), undefined);
  });
});

describe("the client's verdict matches the reducer's", () => {
  test("for every size around the reference, the change the panel would send applies exactly when the panel allows it", () => {
    const base = { ...room(), scenes: { ...room().scenes, s1: scene() } };
    const sizes: [number, number][] = [];
    for (const w of [20, 29, 30, 31, 1500, 1501, 2999, 3000, 6000, 16_384]) {
      const h = (w * 2000) / 3000;
      for (const dh of [-2, -1, -0.5, 0, 0.5, 1, 2]) sizes.push([w, Math.max(1, Math.round(h + dh))]);
    }
    for (const [widthPx, heightPx] of sizes) {
      const edit = addPhase(scene(), { assetId: "next", widthPx, heightPx, name: "Next" }, ids("n"));
      const sent: PhaseChange = "add" in edit ? edit : { add: { id: "n1", name: "Next", assetId: "next", widthPx, heightPx } };
      const result = applyOp(base, update(sent), DM, env(1));
      assert.equal(result.ok, "add" in edit, `${widthPx} x ${heightPx}: the panel said ${"problem" in edit ? edit.problem : "yes"}`);
      if (!result.ok && "problem" in edit) assert.equal(result.message, edit.problem);
    }
  });
});

describe("an animated map's phases keep their videos (docs/design/design-v1-animated-maps.md 9.1)", () => {
  const facts = { widthPx: 1920, heightPx: 1280, container: "webm" as const, video: "vp09.00.40.08", fps: 30, durationMs: 42_000, kbps: 4000 };
  const DAY_VIDEO = { assetId: "day-loop", ...facts };
  const NIGHT_VIDEO = { assetId: "night-loop", ...facts };
  const animated = () => scene({ map: { ...MAP, video: DAY_VIDEO } });

  test("a map with no list yet shows its video on its one phase, so the first edit stores it", () => {
    assert.deepEqual(phasesOf(animated())[0]?.video, DAY_VIDEO);
    assert.deepEqual(after(animated(), renamePhase(animated(), "s1", "Torchlit"))[0]?.video, DAY_VIDEO);
  });

  test("a new phase from a video carries it, and the first phase keeps its own", () => {
    const edit = addPhase(animated(), { assetId: "night", widthPx: 1500, heightPx: 1000, name: "Night loop", video: NIGHT_VIDEO }, ids("n"));
    const list = after(animated(), edit);
    assert.deepEqual(
      list.map((p) => p.video?.assetId),
      ["day-loop", "night-loop"],
    );
    // A still phase added beside them has no video.
    const two = scene({ phases: list, phaseId: "s1", phaseGrid: GRID });
    const still = addPhase(two, { assetId: "fire", widthPx: 6000, heightPx: 4000, name: "Fire" }, ids("f"));
    assert.equal(after(two, still)[2]?.video, undefined);
  });

  test("rename, move and remove keep every video where it was", () => {
    const list: MapPhase[] = [
      { ...DAY, video: DAY_VIDEO },
      { ...NIGHT, video: NIGHT_VIDEO },
      FIRE,
    ];
    const s = phased(list);
    assert.deepEqual(
      after(s, renamePhase(s, NIGHT.id, "Moonlit")).map((p) => p.video?.assetId),
      ["day-loop", "night-loop", undefined],
    );
    assert.deepEqual(
      after(s, movePhase(s, NIGHT.id, -1)).map((p) => [p.id, p.video?.assetId]),
      [
        [NIGHT.id, "night-loop"],
        [DAY.id, "day-loop"],
        [FIRE.id, undefined],
      ],
    );
    assert.deepEqual(
      after(s, removePhase(s, DAY.id)).map((p) => p.video?.assetId),
      ["night-loop", undefined],
    );
  });
});

test("a picked image is for the phase that showed then, whichever shows by now, and for none once that is gone", () => {
  const list = { phases: [DAY, NIGHT], phaseGrid: GRID };
  const [none, day, night] = [scene(), scene({ ...list, phaseId: DAY.id }), scene({ ...list, phaseId: NIGHT.id })];
  assert.deepEqual([phasePickedFor(none, none), phasePickedFor(none, scene({ map: undefined }))], [undefined, undefined], "a map with no list");
  assert.deepEqual([phasePickedFor(day, day), phasePickedFor(day, night), phasePickedFor(night, day)], [DAY.id, DAY.id, NIGHT.id]);
  assert.deepEqual([phasePickedFor(day, none), phasePickedFor(night, scene({ ...list, phases: [DAY], phaseId: DAY.id }))], [null, null], "the list went, or the phase out of it");
  // The list that another DM's first change starts has the scene's id on its first phase.
  const first = { ...DAY, id: "s1" };
  const started = scene({ ...list, phases: [NIGHT, first], phaseId: NIGHT.id });
  assert.equal(phasePickedFor(none, started), "s1");
  assert.equal(phasePickedFor(scene({ map: undefined }), started), "s1", "picked before there was any image");
  assert.equal(phasePickedFor(none, scene({ ...list, phases: [NIGHT], phaseId: NIGHT.id })), null);
  // Undo takes that list away again, and leaves its image on the map.
  const startedDay = scene({ ...list, phases: [first, NIGHT], phaseId: "s1" });
  assert.deepEqual([phasePickedFor(startedDay, none), phasePickedFor(startedDay, scene({ map: undefined }))], [undefined, null]);
});

test("in a list that a page from before change format 80 started, a picked image is for the phase with the map's own", () => {
  const list = { phases: [DAY, NIGHT], phaseGrid: GRID };
  const none = scene();
  for (const phases of [[DAY, NIGHT], [NIGHT, DAY]]) for (const shows of phases) assert.equal(phasePickedFor(none, scene({ ...list, phases, phaseId: shows.id })), DAY.id);
  assert.equal(phasePickedFor(none, scene({ ...list, phases: [DAY, { ...NIGHT, assetId: DAY.assetId }], phaseId: DAY.id })), null, "either may be the one");
  // Two animated phases on one still, and the still alone beside them: each is known by what it plays.
  const plays = (assetId: string) => ({ video: { assetId } as MapVideo });
  const onOneStill = [{ ...DAY, ...plays("calm") }, { ...NIGHT, assetId: DAY.assetId, ...plays("storm") }, { ...FIRE, assetId: DAY.assetId }];
  for (const mine of onOneStill) {
    const own = scene({ map: { ...none.map!, ...(mine.video ? { video: mine.video } : null) } });
    assert.equal(phasePickedFor(own, scene({ ...list, phases: onOneStill, phaseId: DAY.id })), mine.id, mine.name);
  }
});
