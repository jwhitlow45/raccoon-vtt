import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { CHUNK_CELLS, type BuildChunk, type InitEntry, type RoomState, type Token } from "#shared/model.ts";
import { encodeHeights } from "#shared/rules/heights.ts";
import { chance, character, entry, int, member, pick, rng, room, scene, token } from "#shared/testutil.ts";
import type { Camera, Insets, Size } from "../lib/camera.ts";
import type { ViewToken } from "../lib/scene.ts";
import { isometric, TOP_DOWN, type View } from "../lib/view.ts";
import { DrawnHeightsMemo, standsFor } from "./boardPick.ts";
import { firstBoard, firstSight, hasCome, openlyPartys, opensOn, type Opens } from "./firstSight.ts";
import { focusOnToken } from "./firstView.ts";
import { acrossFirst, fitUnder, holdViewStill, openFirst, openSceneCamera, opensForPlayers, refitted, SETTLE_MS, settleNow, stillWaits, type Board, type Fit, type Settle } from "./sceneCamera.ts";

/*
 * What a first view may read on a map whose view goes to the players
 * (canvas/firstSight.ts): nothing they do not know may move its camera.
 */

const PHONE: Size = { width: 390, height: 844 };
const DESK: Size = { width: 1080, height: 893 };

describe("the tokens a shared first view may read", () => {
  const state = room({
    members: { dm: member("dm", "dm"), pat: member("pat") },
    characters: { thorn: character("thorn", { ownerIds: ["pat"] }), marked: character("marked", { ownerIds: [], party: true }), villain: character("villain", { ownerIds: [] }) },
  });
  const inline = token("t").actor;
  const cases: [string, Partial<Token>, boolean][] = [
    ["a player's character", { actor: { ref: "thorn" } }, true],
    ["a character the DM put in the party", { actor: { ref: "marked" } }, true],
    ["a creature lent to a player", { actor: inline, ownerIds: ["pat"] }, true],
    ["a character the DM hid", { actor: { ref: "thorn" }, visibility: "dm" }, false],
    ["a character whose token hides its name", { actor: { ref: "thorn" }, nameHidden: true }, false],
    ["a lent creature that hides its name", { actor: inline, ownerIds: ["pat"], nameHidden: true }, false],
    ["the DM's own character, lent to a player", { actor: { ref: "villain" }, ownerIds: ["pat"] }, false],
    ["a monster", { actor: inline }, false],
    ["a creature the DM owns", { actor: inline, ownerIds: ["dm"] }, false],
  ];
  for (const [what, more, open] of cases) {
    test(`${what}: ${open ? "read" : "left out"}`, () => assert.equal(openlyPartys(state, token("t", more)), open));
  }
});

/** One chunk of a floor with every cell of a box raised, in feet. */
function hill(sceneId: string, at: { x: number; y: number }, feet: number): BuildChunk {
  const heights = new Array<number>(CHUNK_CELLS * CHUNK_CELLS).fill(0);
  for (let y = at.y; y < Math.min(CHUNK_CELLS, at.y + 4); y++) for (let x = at.x; x < Math.min(CHUNK_CELLS, at.x + 4); x++) heights[y * CHUNK_CELLS + x] = feet;
  return { sceneId, cx: 0, cy: 0, rev: 0, cells: {}, edges: {}, heights: encodeHeights(heights) };
}

const FLOORS = ["ground", "upper"] as const;

/** A page's canvas, a DM's unless told otherwise, with the opening, the refit, the switch of view and the opening anew run as Stage's effects run them. */
class Page {
  state: RoomState;
  shared: boolean;
  floor: string = "ground";
  view: View = TOP_DOWN;
  size: Size;
  bars: Insets = { top: 52, right: 0, bottom: 60, left: 0 };
  selected: string | null = null;
  readonly role: "dm" | "player";
  /** Whether a player under fog sees any ground. */
  ground = false;
  now = 0;
  readonly #cam = { current: null as Camera | null };
  readonly #fitted = { current: null as Fit | null };
  readonly #settle = { current: null as Settle | null };
  readonly #cameraScene = { current: null as string | null };
  readonly #viewSeen = { current: TOP_DOWN as View };
  readonly #heights = { own: new DrawnHeightsMemo(), shared: new DrawnHeightsMemo() };

  constructor(state: RoomState, shared: boolean, size: Size, view: View, role: "dm" | "player" = "dm") {
    this.role = role;
    this.state = state;
    this.shared = shared;
    this.size = size;
    this.view = view;
    this.commit();
  }

  get camera(): Camera {
    return this.#cam.current!;
  }

  get #scene() {
    return this.state.scenes[this.floor]!;
  }

  #sight() {
    const tokens = new Map(Object.values(this.state.tokens).filter((t) => t.sceneId === this.floor).map((t) => [t.id, t as ViewToken]));
    return firstSight({ shared: this.shared, room: this.state, scene: this.#scene, role: this.role, fog: this.#scene.fogEnabled, lowPower: false, tokens, heights: this.#heights });
  }

  #board(): Board {
    return firstBoard(this.#sight(), { size: this.size, bounds: this.#scene.bounds, bars: this.bars, view: this.view, ui: 1, held: null }, () => true);
  }

  #open(): Fit {
    this.#settle.current = { until: this.now + SETTLE_MS, shows: false, lineUntil: this.now + SETTLE_MS, opening: true };
    const { focus, waits } = opensOn(this.#sight(), this.#opens());
    return openFirst(this.#board(), null, focus, [], { shared: this.shared, waits });
  }

  #opens(): Opens {
    const { bounds } = this.#scene;
    return { ...this.state, role: this.role, scene: this.#scene, target: { x: 0, y: 0, width: bounds.w, height: bounds.h }, owns: (t) => "ref" in t.actor && t.actor.ref === "thorn", ground: this.ground };
  }

  /** The viewer's own pan. */
  pan(by: number) {
    this.#cam.current = { ...this.camera, x: this.camera.x + by };
  }

  #standing(): Fit | null {
    const cam = this.#cam.current;
    return cam && fitUnder(cam, this.#fitted.current, null);
  }

  /** One commit of the page, in Stage's order. */
  commit() {
    const shown = { current: this.view };
    const setCam = (c: Camera) => { this.#cam.current = c; };
    openSceneCamera({
      size: this.size, scene: this.#scene, shown, viewSeen: this.#viewSeen, cameraScene: this.#cameraScene, pendingCam: { current: null }, fitted: this.#fitted, cam: this.#cam, settle: this.#settle,
      groundUnder: () => 0, fit: () => this.#open(), setCam,
    });
    const sight = this.#sight();
    const selected = () => (this.#standing()?.first ? sight.tokens.get(this.selected ?? "") : undefined);
    holdViewStill({
      shown: this.view, viewSeen: this.#viewSeen, pendingCam: { current: null }, cam: this.#cam, size: { current: this.size }, fitted: this.#fitted, insets: this.bars,
      pick: (view, camera, s) => sight.pick(view, camera, s.height),
      selected,
      stands: (at, t) => standsFor(at, () => true)(t),
      refit: (_before, held, _leaving, now) => {
        const fit = this.#fitted.current;
        const t = now.selected ? selected() : undefined;
        return fit?.first ? acrossFirst({ ...fit, first: fit.first }, this.#board(), t ? focusOnToken(t) : null, now.turn ? held : null) : null;
      },
      setCam,
    });
    const standing = this.#standing();
    if (standing) {
      this.#settle.current = settleNow(standing, this.#board(), this.#settle.current, this.now, () => false);
      const next = refitted(standing, this.#board(), this.#settle.current, this.now, () => []);
      if (next) [this.#fitted.current, this.#cam.current] = [next, next.cam];
    }
    const now = this.#standing();
    if (opensForPlayers(now, this.shared) || (stillWaits(now, this.floor) && hasCome(this.#sight(), this.#opens()))) {
      this.#fitted.current = this.#open();
      this.#cam.current = this.#fitted.current.cam;
    }
  }
}

type R = ReturnType<typeof rng>;
const spot = (r: R) => ({ x: int(r, 0, 28), y: int(r, 0, 18) });

/** A party on two floors, as every player sees it, with a rider on a mount only the DM may hold. */
function table(r: R, fogEnabled: boolean): RoomState {
  const floor = (id: string, level: number) => scene(id, { name: "Keep", bounds: { w: 30, h: 20 }, fogEnabled, floor: { of: "ground", level, name: id } });
  const tokens: RoomState["tokens"] = {};
  for (let i = int(r, 0, 3); i > 0; i--) {
    const id = `party${i}`;
    tokens[id] = token(id, { ...spot(r), sceneId: pick(r, FLOORS), kind: "pc", elevation: pick(r, [0, 0, 20]), actor: { ref: "thorn" }, attached: { to: "mount", kind: "ride" } });
  }
  return room({
    members: { dm: member("dm", "dm"), pat: member("pat") },
    characters: { thorn: character("thorn", { ownerIds: ["pat"] }), villain: character("villain", { ownerIds: [] }) },
    scenes: { ground: floor("ground", 0), upper: floor("upper", 1) },
    buildChunks: fogEnabled ? {} : { "ground:0,0": hill("ground", spot(r), 20) },
    tokens,
    encounter: chance(r, 0.5) ? { rev: 0, round: 1, activeEntryId: "e1", entries: [entry("e1", { characterId: "thorn", tokenId: undefined })] } : null,
  });
}

/** Adds, moves or takes away what the players do not know: a hidden creature, a stranger, the mount under a rider, and ground under the fog. */
function secrets(r: R, state: RoomState): RoomState {
  const tokens: RoomState["tokens"] = {};
  const put = (id: string, more: Partial<Token>) => {
    if (chance(r, 0.6)) tokens[id] = token(id, { ...spot(r), sceneId: pick(r, FLOORS), elevation: pick(r, [0, 30, 60]), ...more });
  };
  const inline = token("t").actor;
  // Before the party's own, as a hidden twin of a character on the order can be.
  put("a-twin", { kind: "pc", actor: { ref: "thorn" }, visibility: "dm" });
  put("mount", { size: "large", visibility: "dm", actor: inline });
  put("lurker", { visibility: "dm", actor: inline });
  put("masked", { kind: "pc", actor: { ref: "thorn" }, nameHidden: true });
  put("lent", { actor: inline, ownerIds: ["pat"], nameHidden: true });
  put("spy", { kind: "pc", actor: { ref: "villain" }, ownerIds: ["pat"] });
  for (const [id, t] of Object.entries(state.tokens)) if (id.startsWith("party")) tokens[id] = t;
  const buildChunks = state.scenes.ground!.fogEnabled ? { "ground:0,0": hill("ground", spot(r), pick(r, [10, 40])), "upper:0,0": hill("upper", spot(r), 30) } : state.buildChunks;
  return { ...state, tokens, buildChunks };
}

test("nothing the players do not know moves a first view that goes out to them: opening, refit, turn, switch of view and of floor", () => {
  const seen = new Set<string>();
  for (let seed = 1; seed <= 1500; seed++) {
    const r = rng(seed);
    let plain = table(r, chance(r, 0.5));
    const start = secrets(r, plain);
    const size = pick(r, [PHONE, DESK]);
    const view = pick(r, [TOP_DOWN, isometric(0), isometric(2)]);
    // A page that opened before its view went anywhere may have opened on a secret, and opens anew as it does.
    const late = chance(r, 0.3);
    const known = new Page(plain, !late, size, view);
    const whole = new Page(start, !late, size, view);
    const both = (change: (dm: Page) => void) => {
      for (const dm of [known, whole]) {
        change(dm);
        dm.commit();
      }
    };
    if (late) both((dm) => { dm.shared = true; });
    assert.deepEqual(whole.camera, known.camera, `seed ${seed}: as it opens${late ? " to the players" : ""}`);
    for (let step = 1; step <= 8; step++) {
      const what = pick(r, ["secrets", "secrets", "party", "size", "bars", "view", "view", "floor", "select"] as const);
      const wait = pick(r, [16, 300, SETTLE_MS + 1]);
      const next = { size: pick(r, [PHONE, DESK, { width: 844, height: 390 }]), top: pick(r, [52, 88, 140]), view: pick(r, [TOP_DOWN, isometric(0), isometric(1), isometric(2)]), secret: pick(r, ["lurker", "masked", "lent", "mount"]) };
      const chosen = Object.keys(plain.tokens)[0] ?? null;
      const mine = chance(r, 0.5);
      if (what === "party") {
        const late = token("party9", { ...spot(r), sceneId: pick(r, FLOORS), kind: "pc", actor: { ref: "thorn" } });
        plain = { ...plain, tokens: chance(r, 0.7) ? { ...plain.tokens, party9: late } : {} };
        known.state = plain;
      }
      if (what === "secrets" || what === "party") whole.state = secrets(r, plain);
      both((dm) => {
        dm.now += wait;
        if (what === "size") dm.size = next.size;
        if (what === "bars") dm.bars = { ...dm.bars, top: next.top };
        if (what === "view") dm.view = next.view;
        if (what === "floor") dm.floor = dm.floor === "ground" ? "upper" : "ground";
        // Whoever the DM has picked, a token the players do not know counts as none.
        if (what === "select") dm.selected = mine ? chosen : dm === whole ? next.secret : null;
      });
      seen.add(what);
      assert.deepEqual(whole.camera, known.camera, `seed ${seed}, step ${step}: ${what}`);
    }
  }
  assert.equal(seen.size, 7, "every kind of step ran");
});

test("a map that goes nowhere opens on whoever acts, hidden or not, and opens anew on the party once it goes to the players", () => {
  const thorn = token("thorn", { sceneId: "ground", x: 4, y: 4, kind: "pc", actor: { ref: "thorn" } });
  const lurker = token("lurker", { sceneId: "ground", x: 22, y: 14, visibility: "dm" });
  const state = { ...table(rng(1), true), tokens: { thorn, lurker }, encounter: { rev: 0, round: 1, activeEntryId: "e1", entries: [entry("e1", { tokenId: "lurker" })] } };
  const middle = (dm: Page) => Math.round((195 - dm.camera.x) / dm.camera.scale - 0.5);
  const dm = new Page(state, false, PHONE, TOP_DOWN);
  assert.equal(middle(dm), 22);
  dm.shared = true;
  dm.commit();
  const opened = new Page(state, true, PHONE, TOP_DOWN);
  assert.deepEqual(dm.camera, opened.camera);
  assert.notEqual(middle(dm), 22);
  // Once only: a view already picked for them stays.
  const { camera } = dm;
  dm.commit();
  assert.deepEqual(dm.camera, camera);
});

test("only a first view picked from all the DM holds opens anew for the players, never one a hand has moved", () => {
  const board: Board = { size: PHONE, bounds: { w: 30, h: 20 }, bars: { top: 52, right: 0, bottom: 60, left: 0 }, view: TOP_DOWN, ui: 1, held: null, lift: () => 0 };
  const focus = { group: { x: 0, y: 0, width: 30, height: 20 }, anchor: { x: 14.5, y: 9.5, width: 1, height: 1 } };
  const own = openFirst(board, null, focus, []);
  assert.equal(opensForPlayers(own, true), true);
  assert.equal(opensForPlayers(own, false), false);
  assert.equal(opensForPlayers(openFirst(board, null, focus, [], { shared: true }), true), false);
  assert.equal(opensForPlayers(null, true), false, "a map a hand has moved stands on no fit");
  const { first: _first, ...plain } = own;
  assert.equal(opensForPlayers(plain, true), false, "Fit the map is the DM's own press");
  // What it opened with stays with it through a refit and a switch.
  const settle: Settle = { until: SETTLE_MS, shows: false, lineUntil: SETTLE_MS };
  for (const shared of [true, false]) {
    const opened = openFirst(board, null, focus, [], { shared });
    assert.equal(refitted(opened, { ...board, size: DESK }, settle, 0, () => [])!.first!.opened.shared, shared);
    assert.equal(acrossFirst({ ...opened, first: opened.first! }, board, null, null).first!.opened.shared, shared);
  }
});

test("whose turn it is, on a map that goes to the players: a row the DM hid is none, and a hidden twin stands for no one", () => {
  const twin = token("0", { sceneId: "ground", x: 20, y: 9, kind: "pc", actor: { ref: "thorn" }, visibility: "dm" });
  const state = { ...table(rng(1), false), tokens: { 0: twin, a: token("a", { sceneId: "ground", x: 4, y: 4, kind: "pc", actor: { ref: "thorn" } }), b: token("b", { sceneId: "ground", x: 9, y: 4, kind: "pc", actor: { ref: "thorn" } }) } };
  const at = (shared: boolean, row: Partial<InitEntry>) => {
    const encounter = { rev: 0, round: 1, activeEntryId: "e1", entries: [entry("e1", row)] };
    const sight = firstSight({ shared, room: state, scene: state.scenes.ground!, role: "dm", fog: false, lowPower: false, tokens: new Map(Object.entries(state.tokens)), heights: { own: new DrawnHeightsMemo(), shared: new DrawnHeightsMemo() } });
    return opensOn(sight, { ...state, encounter, role: "dm", scene: state.scenes.ground!, target: { x: 0, y: 0, width: 30, height: 20 }, owns: () => false, ground: false }).focus.bodies!.map((t) => t.id).join();
  };
  assert.deepEqual([at(true, { tokenId: "b" }), at(true, { tokenId: "b", hidden: true }), at(false, { tokenId: "b", hidden: true })], ["b", "a,b", "b"]);
  // A row by the character alone acts through its first token.
  const byPage = { characterId: "thorn", tokenId: undefined };
  assert.deepEqual([at(true, byPage), at(false, byPage)], ["a", "0"]);
});

test("a creature in the air stays what a first view centers as its bars come", () => {
  const at = (elevation: number) => {
    const owl = token("owl", { sceneId: "ground", x: 14, y: 11, elevation, kind: "pc", actor: { ref: "thorn" } });
    const dm = new Page({ ...table(rng(1), false), buildChunks: {}, encounter: null, tokens: { owl } }, true, { width: 390, height: 480 }, isometric(0));
    dm.bars = { ...dm.bars, top: 88 };
    dm.commit();
    return dm.camera;
  };
  const [up, down] = [at(10), at(0)];
  assert.ok(Math.abs(up.y - down.y - 2 * 0.8660254037844386 * down.scale) < 1e-9, `${up.y} over ${down.y}`);
});

describe("a first view that found nothing to open on", () => {
  const thorn = (more: Partial<Token> = {}) => token("thorn", { sceneId: "ground", x: 24, y: 15, kind: "pc", actor: { ref: "thorn" }, ...more });
  const goblin = token("goblin", { sceneId: "ground", x: 3, y: 3 });
  const empty = (fog = false): RoomState => ({ ...table(rng(1), fog), buildChunks: {}, encounter: null, tokens: { goblin } });
  const come = (page: Page, tokens: Token[]) => {
    page.now += 60_000;
    page.state = { ...page.state, tokens: Object.fromEntries([goblin, ...tokens].map((t) => [t.id, t])) };
    page.commit();
  };
  const opened = (page: Page, view = TOP_DOWN) => new Page(page.state, page.shared, page.size, view, page.role);
  /** The whole 30 x 20 map in a phone's width, less 24 px at each side. */
  const WHOLE = (390 - 48) / 30;

  test("a player sees the whole map until their own token comes, then opens on it, once", () => {
    for (const view of [TOP_DOWN, isometric(0)]) {
      const page = new Page(empty(), false, PHONE, view, "player");
      if (view.kind === "topDown") assert.ok(Math.abs(page.camera.scale - WHOLE) < 1e-9);
      const { camera } = page;
      page.bars = { ...page.bars, top: 53 };
      page.now += 100;
      page.commit();
      assert.equal(page.camera.scale, camera.scale, "whole as its bars come too");
      page.bars = { ...page.bars, top: 52 };
      come(page, [token("stranger", { sceneId: "ground", x: 20, y: 9 })]);
      assert.equal(page.camera.scale, camera.scale, "someone else's token is nothing it waits for");
      come(page, [thorn()]);
      assert.deepEqual(page.camera, opened(page, view).camera);
      assert.ok(page.camera.scale > camera.scale * 1.5);
      const { camera: on } = page;
      come(page, []);
      come(page, [thorn({ x: 2, y: 2 })]);
      assert.equal(page.camera, on, "once");
    }
  });

  test("the first ground a player sees ends the wait too, and a token that comes after moves nothing", () => {
    const page = new Page(empty(true), false, PHONE, TOP_DOWN, "player");
    assert.ok(Math.abs(page.camera.scale - WHOLE) < 1e-9);
    page.ground = true;
    page.commit();
    assert.ok(page.camera.scale > 32, `${page.camera.scale}`);
    const { camera } = page;
    come(page, [thorn()]);
    assert.equal(page.camera, camera);
  });

  test("a DM's opens on the first of the party that comes, not on a monster, nor on the turn of one", () => {
    const page = new Page(empty(), false, PHONE, TOP_DOWN);
    const { camera } = page;
    assert.ok(camera.scale > 32, "the middle of the map at a readable zoom meanwhile");
    come(page, [token("troll", { sceneId: "ground", x: 20, y: 9 })]);
    page.state = { ...page.state, encounter: { rev: 0, round: 1, activeEntryId: "e1", entries: [entry("e1", { tokenId: "troll" })] } };
    page.commit();
    assert.equal(page.camera, camera);
    page.state = { ...page.state, encounter: null };
    come(page, [thorn()]);
    assert.notDeepEqual(page.camera, camera);
    assert.deepEqual(page.camera, opened(page).camera);
  });

  test("on a DM's map that goes to the players, a party token they do not know ends no wait", () => {
    const page = new Page(empty(), true, PHONE, TOP_DOWN);
    const { camera } = page;
    come(page, [thorn({ visibility: "dm" })]);
    come(page, [thorn({ nameHidden: true })]);
    assert.equal(page.camera, camera);
    come(page, [thorn()]);
    assert.notDeepEqual(page.camera, camera);
  });

  test("a map the viewer has moved never opens anew", () => {
    for (const role of ["dm", "player"] as const) {
      const page = new Page(empty(), false, PHONE, TOP_DOWN, role);
      page.pan(5);
      const { camera } = page;
      come(page, [thorn()]);
      assert.equal(page.camera, camera, role);
    }
  });

  test("on another floor a player's still waits, and a DM's keeps the squares it showed", () => {
    for (const role of ["dm", "player"] as const) {
      const page = new Page(empty(), false, PHONE, TOP_DOWN, role);
      const { camera } = page;
      page.floor = "upper";
      page.commit();
      come(page, [thorn({ sceneId: "upper" })]);
      if (role === "dm") assert.equal(page.camera, camera);
      else assert.ok(page.camera.scale > 32);
      page.floor = "ground";
      page.commit();
      const { camera: back } = page;
      come(page, [thorn()]);
      assert.equal(page.camera !== back, role === "dm", `${role}: back on the first floor`);
    }
  });
});

test("a floor switch within the opening's moment keeps the camera, whoever stands on the floor it comes to", () => {
  const thorn = token("thorn", { sceneId: "ground", x: 4, y: 4, kind: "pc", actor: { ref: "thorn" } });
  const dragon = token("dragon", { sceneId: "upper", x: 4, y: 4, elevation: 60 });
  for (const view of [TOP_DOWN, isometric(0)]) {
    const dm = new Page({ ...table(rng(1), false), buildChunks: { "upper:0,0": hill("upper", { x: 0, y: 0 }, 40) }, encounter: null, tokens: { thorn, dragon } }, false, PHONE, view);
    const { camera } = dm;
    dm.now += 100;
    dm.floor = "upper";
    dm.commit();
    assert.equal(dm.camera, camera, view.kind);
    // Its first moment is over, so the bars that come next move nothing either.
    dm.bars = { ...dm.bars, top: 88 };
    dm.commit();
    assert.equal(dm.camera, camera, `${view.kind}, with the turn band`);
  }
});
