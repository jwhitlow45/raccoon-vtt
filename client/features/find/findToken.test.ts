import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Character, RoomState, Token } from "#shared/model.ts";
import { character, reveal, room, scene, token } from "#shared/testutil.ts";
import { viewToScreen, type Camera, type Insets, type Size } from "../../lib/camera.ts";
import { heightsStand, isometric, standScale, TOP_DOWN, toView, viewBox } from "../../lib/view.ts";
import { windowCover } from "../../canvas/barDock.ts";
import { clearMap, fitScale, frameCamera } from "../../canvas/clearMap.ts";
import { sheetCover } from "../../canvas/covers.ts";
import { FIND_ROOM_CELLS, findable, findOnBoard, findRect, findTokenCamera, nextOwnToken, tokenTarget } from "./findToken.ts";
import { frameRect } from "../outliner/rows.ts";
import { boardPickFor, drawnAt, DrawnHeightsMemo, type BoardPick, flatPick, groundIn, ringCenter, tokenBase } from "../../canvas/boardPick.ts";
import { raised, world } from "../movement/testing.ts";

const LEFT_CLEAR = { top: 56, right: 0, bottom: 64, left: 0 };
/** A map with room enough for anything a find frames. */
const ROOMY = { viewport: { width: 800, height: 600 }, clear: LEFT_CLEAR, clearFor: () => LEFT_CLEAR, ui: 1 };

function view(tokens: Token[], characters: Character[] = [], scenes = [scene("s1"), scene("s2")]) {
  return {
    tokens: Object.fromEntries(tokens.map((t) => [t.id, t])),
    characters: Object.fromEntries(characters.map((c) => [c.id, c])),
    scenes: Object.fromEntries(scenes.map((s) => [s.id, s])),
  };
}

function presses(v: ReturnType<typeof view>, count: number, memberId = "p1", sceneId = "s1"): (string | null)[] {
  const found: (string | null)[] = [];
  let lastId: string | null = null;
  for (let i = 0; i < count; i++) {
    const next = nextOwnToken({ view: v, sceneId, memberId, lastId });
    found.push(next?.id ?? null);
    lastId = next?.id ?? lastId;
  }
  return found;
}

describe("find my token", () => {
  test("finds nothing when the player owns no token on the scene", () => {
    const v = view([token("t1"), token("t2", { ownerIds: ["p2"] }), token("t3", { ownerIds: ["p1"], sceneId: "s2" })]);
    assert.equal(nextOwnToken({ view: v, sceneId: "s1", memberId: "p1", lastId: null }), null);
  });

  test("finds the one token again on every press", () => {
    const v = view([token("t1", { ownerIds: ["p1"], kind: "pc" }), token("t2")]);
    assert.deepEqual(presses(v, 3), ["t1", "t1", "t1"]);
  });

  test("cycles through several, the character first, then creatures, then objects", () => {
    const v = view([
      token("a-marker", { ownerIds: ["p1"], kind: "object" }),
      token("b-familiar", { ownerIds: ["p1"], kind: "npc" }),
      token("c-hero", { ownerIds: ["p1"], kind: "pc" }),
      token("d-wolf", { ownerIds: ["p1"], kind: "monster" }),
      token("e-goblin"),
    ]);
    assert.deepEqual(presses(v, 5), ["c-hero", "b-familiar", "d-wolf", "a-marker", "c-hero"]);
  });

  test("cycles across the floors of one scene, and never reaches another scene", () => {
    const floors = [scene("s1", { floor: { level: 0, name: "Ground floor" } }), scene("s1up", { floor: { level: 1, name: "Upper floor" } }), scene("s2")];
    const v = view([token("a", { ownerIds: ["p1"], sceneId: "s1" }), token("b", { ownerIds: ["p1"], sceneId: "s1up" }), token("c", { ownerIds: ["p1"], sceneId: "s2" })], [], floors);
    assert.deepEqual(presses(v, 3), ["a", "b", "a"]);
    assert.deepEqual(presses(v, 3, "p1", "s1up"), ["a", "b", "a"]);
  });

  test("counts a token owned through its character", () => {
    const v = view([token("t1", { kind: "pc", actor: { ref: "c1" } })], [character("c1", { ownerIds: ["p1"] })]);
    assert.equal(nextOwnToken({ view: v, sceneId: "s1", memberId: "p1", lastId: null })?.id, "t1");
    assert.equal(nextOwnToken({ view: v, sceneId: "s1", memberId: "p2", lastId: null }), null);
  });

  test("starts over when the token found last is gone", () => {
    const v = view([token("t1", { ownerIds: ["p1"] }), token("t2", { ownerIds: ["p1"] })]);
    assert.equal(nextOwnToken({ view: v, sceneId: "s1", memberId: "p1", lastId: "deleted" })?.id, "t1");
  });

  test("fits the token with room around it", () => {
    assert.deepEqual(findRect({ x: 10, y: 6, size: "large" }), {
      x: 10 - FIND_ROOM_CELLS,
      y: 6 - FIND_ROOM_CELLS,
      width: 2 + FIND_ROOM_CELLS * 2,
      height: 2 + FIND_ROOM_CELLS * 2,
    });
  });

  test("fits a nudged token's drawn box (docs/design/design-v1-snap-off.md 6.2)", () => {
    assert.deepEqual(findRect({ x: 10, y: 6, size: "medium", nudge: { x: 3, y: -1 } }), {
      x: 10.375 - FIND_ROOM_CELLS,
      y: 5.875 - FIND_ROOM_CELLS,
      width: 1 + FIND_ROOM_CELLS * 2,
      height: 1 + FIND_ROOM_CELLS * 2,
    });
  });

  /** The map a find frames in, with a cover over it, at an interface size of 1. */
  const mapUnder = (viewport: Size, bars: Insets, ...covers: Parameters<typeof clearMap>[2]) => ({ viewport, clearFor: (shows: Size) => clearMap(viewport, bars, covers, 1, shows) as Insets, ui: 1 });
  const PHONE = { width: 390, height: 844 };
  const BARS = { top: 52, right: 0, bottom: 60, left: 0 };

  test("zooms in until a cell is easy to see and centers the token between the bars", () => {
    const cam = findTokenCamera(mapUnder(PHONE, BARS), flatPick({ x: 0, y: 0, scale: 12 }), token("t1", { x: 10, y: 6 }));
    assert.equal(cam.scale, 33, "not the 114 px a fit to three cells would give");
    assert.equal(10.5 * cam.scale + cam.x, 195);
    assert.equal(6.5 * cam.scale + cam.y, 52 + (844 - 52 - 60) / 2);
  });

  test("keeps a closer zoom, unless the token and its room no longer fit", () => {
    const medium = token("t1", { x: 10, y: 6 });
    assert.equal(findTokenCamera(mapUnder(PHONE, BARS), flatPick({ x: 0, y: 0, scale: 70 }), medium).scale, 70);
    assert.equal(findTokenCamera(mapUnder(PHONE, BARS), flatPick({ x: 0, y: 0, scale: 200 }), medium).scale, 130, "three cells across 390 px");
    const huge = token("t2", { x: 10, y: 6, size: "gargantuan" });
    assert.equal(findTokenCamera(mapUnder(PHONE, BARS), flatPick({ x: 0, y: 0, scale: 200 }), huge).scale, 65, "six cells across it");
  });

  test("a larger interface asks for larger cells", () => {
    const map = { ...mapUnder({ width: 1440, height: 900 }, BARS), ui: 2 };
    assert.equal(findTokenCamera(map, flatPick({ x: 0, y: 0, scale: 12 }), token("t1", { x: 10, y: 6 })).scale, 66);
  });

  test("centers above a phone's open sheet, at the same zoom", () => {
    const sheet = sheetCover(390, { left: 0, top: 380, width: 390, height: 404 });
    const cam = findTokenCamera(mapUnder(PHONE, BARS, sheet), flatPick({ x: 0, y: 0, scale: 12 }), token("t1", { x: 10, y: 6 }));
    assert.equal(cam.scale, 33);
    assert.equal(6.5 * cam.scale + cam.y, 52 + (380 - 52) / 2);
  });

  test("lands clear of the docked token window", () => {
    const window = windowCover({ box: { left: 608, top: 300, width: 304, height: 432 }, laneLeft: 600, freeRight: 912 }, 1);
    const cam = findTokenCamera(mapUnder({ width: 920, height: 800 }, BARS, window), flatPick({ x: 0, y: 0, scale: 40 }), token("t1", { x: 30, y: 6 }));
    assert.equal(cam.scale, 40);
    assert.equal(30.5 * cam.scale + cam.x, 300);
  });

  test("a small phone's sheet that leaves less than the least worth framing in still shows it in the middle of that", () => {
    // 320 px by 568 px in a fight: 92 px between the turn band and the sheet.
    const viewport = { width: 320, height: 568 };
    const bars = { ...BARS, top: 96 };
    const map = mapUnder(viewport, bars, sheetCover(320, { left: 0, top: 188, width: 320, height: 320 }));
    const found = (scale: number, t: Token) => findTokenCamera(map, flatPick({ x: 0, y: 0, scale }), t);
    const cam = found(12, token("t1", { x: 10, y: 6 }));
    assert.equal(cam.scale, 33, "the room round it gives way, not the size it is easy to see at");
    assert.equal(10.5 * cam.scale + cam.x, 160);
    assert.equal(6.5 * cam.scale + cam.y, 96 + 92 / 2);
    assert.equal(found(200, token("t1", { x: 10, y: 6 })).scale, 33, "and it never fills the strip");
    const huge = found(33, token("t2", { x: 10, y: 6, size: "gargantuan" }));
    assert.equal(huge.scale, 92 / 4, "a larger one shows whole");
    assert.equal(8 * huge.scale + huge.y, 96 + 92 / 2);
  });

  test("a sheet that leaves less than one cell easy to see is framed under, between the bars", () => {
    const viewport = { width: 390, height: 300 };
    const under = (top: number) => findTokenCamera(mapUnder(viewport, BARS, sheetCover(390, { left: 0, top, width: 390, height: 240 - top })), flatPick({ x: 0, y: 0, scale: 12 }), token("t1", { x: 10, y: 6 }));
    const middle = (cam: Camera) => 6.5 * cam.scale + cam.y;
    assert.equal(middle(under(84)), 52 + (300 - 52 - 60) / 2, "32 px");
    assert.equal(middle(under(85)), 52 + 33 / 2, "33 px");
  });
});

describe("whether there is one to find", () => {
  const YOU = { memberId: "p1", role: "player" } as const;
  const own = () => room({ tokens: { mine: token("mine", { ownerIds: ["p1"] }), other: token("other") } });
  const offered = (view: RoomState | null, over: Partial<Parameters<typeof findable>[0]> = {}) => findable({ view, sceneId: "s1", you: YOU, ...over });

  test("yes with a token of theirs on the scene, on any floor of it they hold", () => {
    assert.equal(offered(own()), true);
    const floors = room({ scenes: { s1: scene("s1", { floor: { level: 0, name: "Ground floor" } }), up: scene("up", { floor: { level: 1, name: "Upper floor" } }) }, tokens: { mine: token("mine", { ownerIds: ["p1"], sceneId: "up" }) } });
    assert.equal(offered(floors), true);
  });

  test("no with none of theirs there", () => {
    assert.equal(offered(room({ tokens: { other: token("other", { ownerIds: ["p2"] }) } })), false);
    assert.equal(offered(room({ scenes: { s1: scene("s1"), s2: scene("s2") }, tokens: { mine: token("mine", { ownerIds: ["p1"], sceneId: "s2" }) } })), false);
    assert.equal(offered(own(), { you: { memberId: "p2", role: "player" } }), false);
  });

  test("no while the map draws no scene, where the camera has nothing to move over", () => {
    assert.equal(offered(null), false);
    assert.equal(offered(own(), { sceneId: null }), false);
    assert.equal(offered(own(), { you: null }), false);
    const dark = own();
    dark.meta.view!.blackout = true;
    assert.equal(offered(dark), false, "the DM paused the game");
    const broken = own();
    broken.scenes.s1!.bounds = { w: 0, h: 0 };
    assert.equal(offered(broken), false, "the scene is not read yet");
  });
});

describe("a token as a move that keeps the zoom frames it", () => {
  const bounds = { w: 30, h: 20 };

  test("its drawn box with a cell of room round it, no room past the scene's edge", () => {
    const pick = flatPick({ x: 0, y: 0, scale: 40 });
    const at = (t: Token) => tokenTarget(pick, t, bounds);
    assert.deepEqual(at(token("t1", { x: 10, y: 6, size: "large", nudge: { x: 3, y: -1 } })), {
      body: { x: 10.375, y: 5.875, width: 2, height: 2 },
      grown: { x: 9.375, y: 4.875, width: 4, height: 4 },
      middle: { x: 11.375, y: 6.875 },
      cell: 1,
    });
    assert.deepEqual(at(token("t2", { x: 0, y: 19 })).grown, { x: 0, y: 18, width: 2, height: 2 }, "a corner has room on two sides");
  });

  test("a map fitted to its scene stays still for a token in its corner", () => {
    const viewport = { width: 1248, height: 848 };
    const camera = { x: 24, y: 24, scale: 40 };
    const corner = tokenTarget(flatPick(camera), token("t1", { x: 0, y: 0 }), bounds);
    const none = { top: 0, right: 0, bottom: 0, left: 0 };
    for (const how of ["shift", "showIfHidden"] as const) assert.equal(frameCamera(viewport, none, corner, camera, how), camera);
  });

  test("in Isometric, its ring's box at the height it draws at", () => {
    const state = world({ heights: raised(8, 8, 14, 14, 20) });
    for (const turn of [0, 1, 2, 3] as const) {
      const pick = boardPickFor({ room: state, scene: state.scenes.s1!, role: "dm", fog: false, view: isometric(turn), camera: { x: 0, y: 0, scale: 40 }, lowPower: false }, new DrawnHeightsMemo());
      const t = token("t1", { x: 10, y: 10, elevation: 20 });
      const { body, grown, middle } = tokenTarget(pick, t, bounds);
      const ring = ringCenter(pick, t);
      assert.deepEqual(viewToScreen(pick.camera, middle), ring);
      assert.ok(Math.abs((body.y + body.height / 2) * 40 - ring.y) < 1e-6 && Math.abs((body.x + body.width / 2) * 40 - ring.x) < 1e-6, `turn ${turn}`);
      assert.ok(Math.abs(body.y - grown.y - (grown.y + grown.height - body.y - body.height)) < 1e-9, `turn ${turn}: the room round it is as high up as it is`);
    }
  });
});

describe("Find my token on raised ground, in a pit and in the air (ISO34-ASTRA-2)", () => {
  const map = ROOMY;
  // A 20 ft platform over cells 8 to 13 each way, and a 10 ft pit over cells 2 to 5.
  const heights: Record<string, number> = {};
  for (let y = 8; y < 14; y++) for (let x = 8; x < 14; x++) heights[`${x},${y}`] = 20;
  for (let y = 2; y < 6; y++) for (let x = 2; x < 6; x++) heights[`${x},${y}`] = -10;
  const state = world({ heights });
  const cases = [
    { name: "on a 20 ft platform", t: token("t1", { x: 10, y: 10, elevation: 20 }), base: 4 },
    { name: "down in a 10 ft pit", t: token("t2", { x: 3, y: 3, elevation: -10 }), base: -2 },
    { name: "flying 30 ft over flat ground", t: token("t3", { x: 20, y: 4, elevation: 30 }), base: 6 },
    { name: "on the ground beside the 20 ft platform", t: token("t4", { x: 6, y: 10 }), base: 0 },
  ];
  for (const c of cases) {
    test(`its ring shows in the middle of the map left clear, and the room round it fits, ${c.name}, at every turn`, () => {
      for (const turn of [0, 1, 2, 3] as const) {
        const pick = boardPickFor({ room: state, scene: state.scenes.s1!, role: "dm", fog: false, view: isometric(turn), camera: { x: 0, y: 0, scale: 40 }, lowPower: false }, new DrawnHeightsMemo());
        const target = findRect(c.t);
        assert.equal(tokenBase(pick, c.t), c.base);
        const cam = findTokenCamera(map, pick, c.t);
        const ring = ringCenter({ ...pick, camera: cam }, c.t);
        assert.ok(Math.abs(ring.x - 400) < 1e-6 && Math.abs(ring.y - (56 + (600 - 120) / 2)) < 1e-6, `turn ${turn}: ${JSON.stringify(ring)}`);
        // The room's ground, every cell's top where it is raised, inside the map left clear.
        for (let y = target.y; y < target.y + target.height - 1e-9; y++) {
          for (let x = target.x; x < target.x + target.width - 1e-9; x++) {
            const z = Math.max(0, drawnAt(pick, { x: x + 0.01, y: y + 0.01 }));
            for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
              const at = viewToScreen(cam, toView(isometric(turn), { x: Math.min(x + dx, target.x + target.width), y: Math.min(y + dy, target.y + target.height) }, z));
              assert.ok(at.x >= -1e-6 && at.x <= 800 + 1e-6 && at.y >= 56 - 1e-6 && at.y <= 600 - 64 + 1e-6, `turn ${turn}, cell ${x},${y}: ${JSON.stringify(at)}`);
            }
          }
        }
      }
    });
  }

  test("a flier whose lift the zoom caps: its ring centers where it draws at the zoom found, from a close zoom (ISO34-ASTRA-13, OPUS-13)", () => {
    for (const feet of [100, 500, 1000]) {
      const t = token("roc", { x: 20, y: 4, elevation: feet });
      for (const turn of [0, 1, 2, 3] as const) {
        const pick = boardPickFor({ room: state, scene: state.scenes.s1!, role: "dm", fog: false, view: isometric(turn), camera: { x: 0, y: 0, scale: 80 }, lowPower: false, canvasHeight: 600 }, new DrawnHeightsMemo());
        const target = findRect(t);
        const cam = findTokenCamera(map, pick, t);
        const ring = ringCenter({ ...pick, camera: cam }, t);
        assert.ok(Math.abs(ring.x - 400) < 1e-6 && Math.abs(ring.y - (56 + (600 - 120) / 2)) < 1e-6, `${feet} ft, turn ${turn}: ${JSON.stringify([ring, cam.scale])}`);
        if (feet > 100) continue;
        // 100 ft fits with its ground at a zoom farther than the cap at 80 px would give, so the ground round it shows too.
        for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
          const at = viewToScreen(cam, toView(isometric(turn), { x: target.x + dx * target.width, y: target.y + dy * target.height }, 0));
          assert.ok(at.x >= -1e-6 && at.x <= 800 + 1e-6 && at.y >= 56 - 1e-6 && at.y <= 600 - 64 + 1e-6, `turn ${turn}: the room's corner ${JSON.stringify(at)}`);
        }
      }
    }
    // 1000 ft is capped even at the farthest zoom, so the second pass centers the capped ring there.
    const far = boardPickFor({ room: state, scene: state.scenes.s1!, role: "dm", fog: false, view: isometric(0), camera: { x: 0, y: 0, scale: 80 }, lowPower: false, canvasHeight: 600 }, new DrawnHeightsMemo());
    const high = token("roc", { x: 20, y: 4, elevation: 1000 });
    const cam = findTokenCamera(map, far, high);
    assert.ok(tokenBase({ ...far, camera: cam }, high) < 200, "its lift is capped at the zoom found");
  });

  test("Find reads the board rebuilt at the zoom it finds: a platform that comes to stand there or lies down there, Low power too, and a capped flier (ISO34-ASTRA-13)", () => {
    const cases = [
      { name: "on the 20 ft platform, from far out where it lies flat", t: token("t1", { x: 10, y: 10, elevation: 20 }), start: 10, lowPower: false, crosses: true },
      { name: "on the 20 ft platform in Low power, at a zoom flat only in Low power", t: token("t1", { x: 10, y: 10, elevation: 20 }), start: 20, lowPower: true, crosses: false },
      { name: "300 ft over the platform, from close in to where it lies flat", t: token("t5", { x: 10, y: 10, elevation: 300 }), start: 80, lowPower: false, crosses: true },
      { name: "100 ft over the platform in Low power, to a zoom flat only in Low power", t: token("t6", { x: 10, y: 10, elevation: 100 }), start: 80, lowPower: true, crosses: true },
      { name: "1000 ft over the platform, capped at the zoom found", t: token("t7", { x: 10, y: 10, elevation: 1000 }), start: 80, lowPower: false, crosses: true },
    ];
    for (const c of cases) {
      for (const turn of [0, 1, 2, 3] as const) {
        const board = (camera: Camera) => boardPickFor({ room: state, scene: state.scenes.s1!, role: "dm", fog: false, view: isometric(turn), camera, lowPower: c.lowPower, canvasHeight: 600 }, new DrawnHeightsMemo());
        const cam = findTokenCamera(map, board({ x: 0, y: 0, scale: c.start }), c.t);
        assert.equal(heightsStand(c.start, c.lowPower) !== heightsStand(cam.scale, c.lowPower), c.crosses, `${c.name}: the fit crosses the stand threshold (${cam.scale})`);
        // The board as it then draws, built at the zoom found.
        const shown = board(cam);
        const ring = ringCenter(shown, c.t);
        assert.ok(Math.abs(ring.x - 400) < 1e-6 && Math.abs(ring.y - 296) < 1e-6, `${c.name}, turn ${turn}: ${JSON.stringify([ring, cam.scale])}`);
        if (c.t.elevation > 20) continue;
        // The room round it fits as that board draws it, every cell's top where the platform stands.
        const target = findRect(c.t);
        for (let y = target.y; y < target.y + target.height - 1e-9; y++) {
          for (let x = target.x; x < target.x + target.width - 1e-9; x++) {
            const z = Math.max(0, drawnAt(shown, { x: x + 0.01, y: y + 0.01 }));
            for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
              const at = viewToScreen(cam, toView(isometric(turn), { x: Math.min(x + dx, target.x + target.width), y: Math.min(y + dy, target.y + target.height) }, z));
              assert.ok(at.x >= -1e-6 && at.x <= 800 + 1e-6 && at.y >= 56 - 1e-6 && at.y <= 600 - 64 + 1e-6, `${c.name}, turn ${turn}, cell ${x},${y}: ${JSON.stringify(at)}`);
            }
          }
        }
      }
    }
  });

  test("an outline row's box frames on the highest drawn ground under it", () => {
    const pick = boardPickFor({ room: state, scene: state.scenes.s1!, role: "dm", fog: false, view: isometric(0), camera: { x: 0, y: 0, scale: 40 }, lowPower: false }, new DrawnHeightsMemo());
    assert.equal(groundIn(pick, { x: 7.5, y: 9, width: 2, height: 1 }), 4);
    assert.equal(groundIn(pick, { x: 3, y: 3, width: 1, height: 1 }), -2);
    assert.equal(groundIn(flatPick({ x: 0, y: 0, scale: 40 }), { x: 7.5, y: 9, width: 2, height: 1 }), 0);
  });
});

describe("Find my token in Isometric (docs/design/design-v1-isometric-view.md 4.2)", () => {
  test("the found token's middle shows in the middle of the map left clear, at every turn", () => {
    const viewport = { width: 390, height: 844 };
    const bars = { top: 56, right: 0, bottom: 64, left: 0 };
    const target = findRect(token("t1", { x: 12, y: 7 }));
    for (const turn of [0, 1, 2, 3] as const) {
      const pick = { ...flatPick({ x: 0, y: 0, scale: 12 }), view: isometric(turn) };
      const cam = findTokenCamera({ viewport, clearFor: () => bars, ui: 1 }, { ...pick, at: (camera) => ({ ...pick, camera }) }, token("t1", { x: 12, y: 7 }));
      const shown = viewToScreen(cam, toView(isometric(turn), { x: target.x + target.width / 2, y: target.y + target.height / 2 }));
      assert.ok(Math.abs(shown.x - 195) < 1e-9 && Math.abs(shown.y - (56 + (844 - 120) / 2)) < 1e-9, `turn ${turn}`);
      // The room around it fits as the board draws it, a diamond wider than the square it stands for.
      for (const c of [
        { x: target.x, y: target.y },
        { x: target.x + target.width, y: target.y },
        { x: target.x, y: target.y + target.height },
        { x: target.x + target.width, y: target.y + target.height },
      ]) {
        const at = viewToScreen(cam, toView(isometric(turn), c));
        assert.ok(at.x >= 0 && at.x <= 390 && at.y >= 56 && at.y <= 844 - 64, `turn ${turn}, corner ${c.x},${c.y}`);
      }
    }
  });
});

describe("a fit never settles on a zoom its board does not fit at (ISO34-ASTRA-16)", () => {
  const map = ROOMY;

  /** Every corner of the room round the target, each cell's at its drawn ground on the board as it draws at the camera found, between the bars. */
  function roomFits(board: ReturnType<typeof boardPickFor>, cam: Camera, target: { x: number; y: number; width: number; height: number }, turn: 0 | 1 | 2 | 3, label: string) {
    for (let y = target.y; y < target.y + target.height - 1e-9; y++) {
      for (let x = target.x; x < target.x + target.width - 1e-9; x++) {
        const z = drawnAt(board, { x: x + 0.01, y: y + 0.01 });
        for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
          const at = viewToScreen(cam, toView(isometric(turn), { x: Math.min(x + dx, target.x + target.width), y: Math.min(y + dy, target.y + target.height) }, z));
          assert.ok(at.x >= -1e-6 && at.x <= 800 + 1e-6 && at.y >= 56 - 1e-6 && at.y <= 600 - 64 + 1e-6, `${label}, cell ${x},${y}: ${JSON.stringify(at)}`);
        }
      }
    }
  }

  const cases = [
    { name: "on a 100 ft platform, from close in", feet: 100, start: 80, lowPower: false },
    { name: "on a 100 ft platform, from far out", feet: 100, start: 10, lowPower: false },
    { name: "on a 40 ft platform in Low power, from close in", feet: 40, start: 80, lowPower: true },
    { name: "on a 40 ft platform in Low power, from far out", feet: 40, start: 10, lowPower: true },
  ];
  for (const c of cases) {
    test(`a token ${c.name}: the zoom found is one its board fits at, standing as the board the fit read, at every turn`, () => {
      const state = world({ heights: raised(8, 8, 14, 14, c.feet) });
      const t = token("t1", { x: 10, y: 10, elevation: c.feet });
      for (const turn of [0, 1, 2, 3] as const) {
        const board = (camera: Camera) => boardPickFor({ room: state, scene: state.scenes.s1!, role: "dm", fog: false, view: isometric(turn), camera, lowPower: c.lowPower, canvasHeight: 600 }, new DrawnHeightsMemo());
        const target = frameRect({ x: 10, y: 10, width: 1, height: 1 });
        // As an Outliner row is fitted (features/outliner/focus.ts), which has no readable zoom to stop at first.
        const middle = (pick: BoardPick) => tokenBase(pick, t);
        const cam = findOnBoard(map, target, board({ x: 0, y: 0, scale: c.start }), { fit: middle, at: middle }, (found) => fitScale(map.viewport, map.clear, found, 24));
        const shown = board(cam);
        const label = `${c.name}, turn ${turn}, scale ${cam.scale}`;
        // The platform standing needs a zoom where it lies flat, and lying flat fits at one where it stands: from either side the fit shows it flat, just under the threshold, and does not swing back.
        assert.equal(shown.src!.stand, false, label);
        assert.ok(cam.scale < standScale(c.lowPower) && cam.scale > standScale(c.lowPower) - 0.01, label);
        const ring = ringCenter(shown, t);
        assert.ok(Math.abs(ring.x - 400) < 1e-6 && Math.abs(ring.y - 296) < 1e-6, `${label}: ${JSON.stringify(ring)}`);
        roomFits(shown, cam, target, turn, label);
      }
    });
  }
});

describe("a player's Find reads only the ground that player has seen (ISO34-FV-5)", () => {
  const map = ROOMY;

  /** A room whose only difference from another is the ground under the player's fog: east of x = 12, which the find room round (10, 10) reaches. */
  function hidden(feet: number): RoomState {
    const state = world({ heights: raised(12, 6, 15, 15, feet) });
    state.scenes.s1 = { ...state.scenes.s1!, fogEnabled: true };
    reveal(state, "s1", { x: 0, y: 0, w: 12, h: 40 });
    return state;
  }

  test("two rooms differing only in a platform under a player's fog give that player's Find the same camera, from far out and from close in, and the DM's another", () => {
    // Its cell of room reaches the hidden column at 12.
    const t = token("t1", { x: 11, y: 10 });
    for (const turn of [0, 1, 2, 3] as const) {
      const find = (state: RoomState, role: "dm" | "player", scale: number) =>
        findTokenCamera(map, boardPickFor({ room: state, scene: state.scenes.s1!, role, fog: true, view: isometric(turn), camera: { x: 0, y: 0, scale }, lowPower: false, canvasHeight: 600 }, new DrawnHeightsMemo()), t);
      for (const from of [10, 80]) {
        const low = find(hidden(20), "player", from);
        assert.ok(heightsStand(low.scale, false), `turn ${turn}: heights stand at the zoom found (${low.scale})`);
        assert.deepEqual(low, find(hidden(60), "player", from), `turn ${turn}, from ${from}: the hidden platform moves nothing for the player`);
      }
      assert.notDeepEqual(find(hidden(60), "dm", 80), find(hidden(60), "player", 80), `turn ${turn}: the DM, who sees the platform, makes room for it`);
    }
  });
});

