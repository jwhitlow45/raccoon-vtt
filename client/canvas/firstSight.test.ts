import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { CHUNK_CELLS, type BuildChunk, type InitEntry, type RoomState, type Scene, type Token } from "#shared/model.ts";
import { withCellVision } from "#shared/perPlayerTestutil.ts";
import { projectState } from "#shared/project.ts";
import { floorsOf, playersSee } from "#shared/rules/floors.ts";
import { encodeHeights } from "#shared/rules/heights.ts";
import { chance, character, DM, entry, int, member, pick, reveal, rng, room, scene, token } from "#shared/testutil.ts";
import { cameraAt, cameraForView, clampScale, heldCamera, keepInView, sameCamera, sceneMinScale, screenToView, viewToScreen, type Camera, type Insets, type Point, type Rect, type Size } from "../lib/camera.ts";
import { onMap } from "../lib/fitTarget.ts";
import { CameraGesture, TAP_SLOP_PX, type Grip } from "../lib/gestures.ts";
import type { ViewToken } from "../lib/scene.ts";
import { groundAtMiddle, isometric, pickWalk, surfaceAt, TOP_DOWN, toView, toWorld, viewBox, type View } from "../lib/view.ts";
import { focusSent, followSends, type Sent } from "../features/dm/camera.ts";
import { viewEvent } from "../features/dm/tableDisplay.ts";
import { followCamera } from "../features/display/logic.ts";
import { findTokenCamera, tokenRect, tokenTarget } from "../features/find/findToken.ts";
import { drawnAt, DrawnHeightsMemo, groundMapOf, liftIn, riseIn, screenAt, standsFor } from "./boardPick.ts";
import { clearMiddle, frameCamera, type Cover } from "./clearMap.ts";
import { zoomWhileIdle } from "./dragZoom.ts";
import { firstBoard, firstSight, goesOut, openlyPartys, openlySeen, opensOn, partyElsewhere, type FirstSight, type Opens, type Outgoing } from "./firstSight.ts";
import { focusOnToken } from "./firstView.ts";
import { inView, OwnView, type MovedBy, type Place, type Worked } from "./ownView.ts";
import { acrossFirst, fitClear, fitScene, fitUnder, holdViewStill, openFirst, openSceneCamera, refitAcrossView, refitted, SETTLE_MS, settleNow, type Board, type Fit, type Lent, type Settle } from "./sceneCamera.ts";

/*
 * What a first view may read on a map whose view goes to the players
 * (canvas/firstSight.ts): nothing they do not know may move its camera.
 */

const PHONE: Size = { width: 390, height: 844 };
const DESK: Size = { width: 1080, height: 893 };
/** The last one is so low that the hill alone can have a first view zoomed in. */
const SIZES = [PHONE, DESK, { width: 1080, height: 480 }];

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

describe("the creatures a DM's press may take the players' maps to", () => {
  /** A tower the players are in, its top floor not opened yet, and another scene. Bree, who lends her sight, stands in a corner of the ground floor. */
  const place = (over: Partial<Scene>, change: (state: RoomState) => void = () => {}): RoomState => {
    const floor = (id: string, level: number, more: Partial<Scene> = {}) => scene(id, { ...over, floor: { of: "ground", level, name: id }, ...more });
    const state = room({
      scenes: { ground: floor("ground", 0), upper: floor("upper", 1), attic: floor("attic", 2), cave: scene("cave") },
      members: { dm1: member("dm1", "dm"), pat: member("pat"), sam: member("sam") },
      characters: { bree: character("bree", { ownerIds: ["pat"] }) },
      tokens: { bree: token("bree", { sceneId: "ground", x: 2, y: 2, kind: "pc", actor: { ref: "bree" } }), gob: token("gob", { sceneId: "ground", x: 4, y: 3 }), far: token("far", { sceneId: "ground", x: 20, y: 20 }) },
    });
    state.meta = { ...state.meta, playerSceneId: "ground", view: { follow: true, blackout: false } };
    state.openFloors = { ground: { sceneId: "ground", rev: 1 }, upper: { sceneId: "upper", rev: 1 } };
    change(state);
    return withCellVision(() => projectState(state, DM, { sceneId: state.tokens.gob?.sceneId ?? "ground" }) as unknown as RoomState);
  };
  const sight = { fogEnabled: true, vision: { on: true, light: "bright" } } as const;
  const each = { fogEnabled: true, vision: { on: true, light: "bright", perPlayer: true } } as const;
  const patHolds = (state: RoomState) => void (state.holders.ground = { sceneId: "ground", rev: 0, entries: [{ memberId: "pat", on: true }] });
  const cases: [string, RoomState, string, boolean][] = [
    ["a monster in the open", place({}), "gob", true],
    ["a character", place({}), "bree", true],
    ["a creature the DM hid", place({}, (s) => void (s.tokens.gob!.visibility = "dm")), "gob", false],
    ["a creature that hides its name, but not itself", place({}, (s) => void (s.tokens.gob!.nameHidden = true)), "gob", true],
    ["a monster under fog", place({ fogEnabled: true }), "gob", false],
    ["a monster on ground the DM revealed", place({ fogEnabled: true }, (s) => reveal(s, "ground", { x: 0, y: 0, w: 8, h: 8 })), "gob", true],
    ["a character under fog, whom no fog hides", place({ fogEnabled: true }), "bree", true],
    ["a monster in the party's sight", place(sight, (s) => reveal(s, "ground", { x: 0, y: 0, w: 8, h: 8 })), "gob", true],
    ["a monster out of the party's sight", place(sight, (s) => reveal(s, "ground", { x: 0, y: 0, w: 30, h: 30 })), "far", false],
    ["a monster only one player sees", place(each, (s) => (reveal(s, "ground", { x: 0, y: 0, w: 8, h: 8 }), patHolds(s))), "gob", false],
    ["a creature on another open floor", place({}, (s) => void (s.tokens.gob!.sceneId = "upper")), "gob", true],
    ["a creature on a floor the players have not opened", place({}, (s) => void (s.tokens.gob!.sceneId = "attic")), "gob", false],
    ["a creature on a scene the players are not on", place({}, (s) => void (s.meta.playerSceneId = "cave")), "gob", false],
    ["a creature on a scene of one floor the players are not on", place({}, (s) => void (s.tokens.gob!.sceneId = "cave")), "gob", false],
    ["a creature behind a blackout", place({}, (s) => void (s.meta.view = { follow: true, blackout: true })), "gob", false],
    ["a creature that has gone", place({}, (s) => void delete s.tokens.gob), "gob", false],
  ];
  for (const [what, state, id, open] of cases) test(`${what}: ${open ? "they come along" : "they stay"}`, () => assert.equal(openlySeen(state, id), open));
  test("no room yet: they stay", () => assert.equal(openlySeen(null, "gob"), false));
});

/** One chunk of a floor with every cell of a box raised, in feet. */
function hill(sceneId: string, at: { x: number; y: number }, feet: number): BuildChunk {
  const heights = new Array<number>(CHUNK_CELLS * CHUNK_CELLS).fill(0);
  for (let y = at.y; y < Math.min(CHUNK_CELLS, at.y + 4); y++) for (let x = at.x; x < Math.min(CHUNK_CELLS, at.x + 4); x++) heights[y * CHUNK_CELLS + x] = feet;
  return { sceneId, cx: 0, cy: 0, rev: 0, cells: {}, edges: {}, heights: encodeHeights(heights) };
}

const FLOORS = ["ground", "upper"] as const;

const minus = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const long = ({ x, y }: Point) => Math.hypot(x, y);

/** A page's canvas, a DM's unless told otherwise, with the opening, the refit, the switch of view, the opening anew, the app's own pans and what goes out run as Stage's effects run them. */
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
  revealed = false;
  now = 0;
  lowPower = false;
  /** A token's window over the foot of this screen's map. */
  window = false;
  /** Whether this app has taken this map from the others' since the DM last dragged it, fitted it or put it somewhere, and has not brought it back. A zoom on the view a scene opened on counts too. */
  held = false;
  /** How many squares the others can still be from the middle of this screen, since switches of the view took it from where it was: as many as those did, less those the DM has dragged after the first drag since. */
  apart = 0;
  /** What each move of a dragging finger did, in squares of flat ground: to this map, with what the slip before it had, and to the others'. */
  readonly drags: { hand: Point; theirs: Point }[] = [];
  #slip: Point = { x: 0, y: 0 };
  /** Which of the fingers' holds is the first drag since a switch of the view. */
  #firstDrag: number | null = null;
  #holds = 0;
  /** Whether this map stands as its scene opened, centered on no creature, with nothing sent of it since. A tap's slip leaves it there, and so does a zoom that waits for others to follow. */
  #asOpened = false;
  /** Whether it opened where the ground every player knows has it. */
  #onKnown = false;
  /** Whether a zoom since then waits for others to follow. */
  #waits = false;
  /** Where the DM left this map then, null once the others have changed since. */
  #leftAt: { floor: string; camera: Camera } | null = null;
  /** What the end of the DM's own zoom was last worked out for. */
  #endOf: unknown[] = [];
  readonly #cam = { current: null as Camera | null };
  readonly #fitted = { current: null as Fit | null };
  /** The fit that a token's window has moved this map away from. */
  #lent: Lent<Fit> | null = null;
  readonly #own = new OwnView();
  readonly #gesture = new CameraGesture();
  /** What went out before the hand's last move. */
  #was: Camera | null = null;
  readonly #settle = { current: null as Settle | null };
  readonly #cameraScene = { current: null as string | null };
  #refitScene: string | null = null;
  #wasShared = false;
  /** Who shows another floor: the DM, this app, or a press on this creature. */
  floorBy: "hand" | "app" | { to: string } = "hand";
  #floorSeen = this.floor;
  /** The middle an unmoved map was last sent with, and the floor and the sharing that was for (features/dm/CameraLayer.tsx). */
  #spot: { of: string; at: Point | null } = { of: "", at: null };
  readonly #viewSeen = { current: TOP_DOWN as View };
  readonly #heights = { own: new DrawnHeightsMemo(), shared: new DrawnHeightsMemo() };
  /** The scene was opened out of another one for this screen alone. */
  readonly #alone: boolean;

  constructor(state: RoomState, shared: boolean, size: Size, view: View, role: "dm" | "player" = "dm", alone = false) {
    this.role = role;
    this.#alone = alone;
    this.state = state;
    this.shared = shared;
    this.size = size;
    this.view = view;
    this.#gesture.others = () => this.others;
    this.commit();
  }

  /** The camera that goes out of this map once a hand has moved it. */
  get theirs(): Camera {
    return this.#own.goes(this.camera);
  }

  get camera(): Camera {
    return this.#cam.current!;
  }

  /** What a hand would take the others on from. */
  get others(): Camera {
    return this.#own.theirs(this.#place(), () => this.#first(this.#sight(true)).cam);
  }

  /** Whether a hand has moved this map, whether it stands on a fit, and whether the others have all of the floor. */
  get stand() {
    const { unmoved, whole } = this.#own.read(this.#place());
    return { moved: !unmoved, fitted: this.#standing() !== null, whole };
  }

  /** Whether a zoom of this map is the DM's own move though nobody has moved it: it tells of nothing, and nothing goes out for want of anyone of the party in the scene. */
  get free(): boolean {
    const party = (f: Scene) => Object.values(this.state.tokens).some((t) => t.sceneId === f.id && onMap(tokenRect(t), f.bounds) && openlyPartys(this.state, t));
    return this.#asOpened && this.#onKnown && this.shared && playersSee(this.state, this.floor) && !floorsOf(this.state, this.floor).some(party);
  }

  /** Stage's nobody. */
  readonly #nobody = () => this.shared && playersSee(this.state, this.floor) && !partyElsewhere(this.state, this.floor) && !opensOn(this.#sight(true), this.#opens()).focus.bodies;

  /** The ground at 0 under the middle of this screen, or of what goes out. */
  middle(camera = this.camera): Point {
    return toWorld(this.view, screenToView(camera, clearMiddle(this.size, this.#place().clear(true))));
  }

  /** Whether this screen's map stands within the scene's bound: in Isometric its middle is on the scene. */
  get onScene(): boolean {
    return heldCamera(keepInView(this.camera, this.size, this.#scene.bounds, this.#place().clear(true), 64, undefined, groundMapOf(this.view)), this.camera);
  }

  /** The ground at 0 in the middle of a camera of the others', which no window over this screen's map is part of. */
  place(camera: Camera): Point {
    return toWorld(this.view, screenToView(camera, clearMiddle(this.size, this.bars)));
  }

  /** How many squares the middle of what goes out is from the middle of this screen, or from the edge of the scene where that middle is past it. The edge gives way to where the others stood. */
  get astray(): number {
    const [at, out, was, { w, h }] = [this.middle(), this.middle(this.theirs), this.middle(this.#was ?? this.theirs), this.#scene.bounds];
    const held = (v: number, size: number, before: number) => Math.min(Math.max(size, before), Math.max(Math.min(0, before), v));
    return Math.hypot(held(at.x, w, was.x) - out.x, held(at.y, h, was.y) - out.y);
  }

  get #covers(): Cover[] {
    const { width, height } = this.size;
    return this.window ? [{ box: { left: 0, top: height * 0.6, width, height: height * 0.4 }, edge: "bottom" }] : [];
  }

  #place(clear = fitClear(this.size, this.bars, this.#covers, 1)): Place {
    return { floor: this.floor, live: { camera: this.camera, viewport: this.size, view: this.view }, clear: (window) => (window ? clear : this.bars), zooms: (zoom, factor) => clampScale(zoom * factor, Math.min(this.#end(true), zoom)) };
  }

  /** Stage's setCam. */
  #put(to: Worked | Camera, by?: Exclude<MovedBy, "layout">, alone?: boolean) {
    const from = this.#cam.current;
    this.#own.moves(by, this.floor, from, to, alone);
    this.#cam.current = "cam" in to ? to.cam : to;
    const bare = "cam" in to && to.first !== undefined && to.first.bodies === undefined;
    this.#asOpened = by === "opens" ? bare && !alone : by === "fits" && bare && this.#asOpened;
    this.#onKnown = "cam" in to && sameCamera(to.cam, to.out);
    this.#waits = false;
    if (by !== undefined && by !== "shows") this.apart = 0;
    if (alone) [this.held, this.#leftAt] = [true, null];
    else if (by === undefined || by === "shows") this.#taken(from);
    else if (by !== "fits" || (this.stand.moved && (!this.held || this.#leftAt?.floor === this.floor))) this.#shares();
  }

  /** The app has moved this map from here, and the others stay. */
  #taken(from: Camera | null) {
    if (!from) return;
    if (!this.held) [this.held, this.#leftAt] = [true, { floor: this.floor, camera: from }];
    else if (this.#leftAt?.floor === this.floor && JSON.stringify(this.#leftAt.camera) === JSON.stringify(this.camera)) this.#shares();
  }

  #shares() {
    [this.held, this.#leftAt] = [false, null];
  }

  /** A new size of the canvas, which keeps the middle of a map that stands on no fit. */
  resize(size: Size) {
    const [dx, dy] = [(size.width - this.size.width) / 2, (size.height - this.size.height) / 2];
    if (!this.#standing()) {
      this.#own.shifts(dx, dy);
      this.#cam.current = { ...this.camera, x: this.camera.x + dx, y: this.camera.y + dy };
    }
    this.size = size;
  }

  get #scene() {
    return this.state.scenes[this.floor]!;
  }

  #sight(shared = this.shared): FirstSight {
    const tokens = new Map(Object.values(this.state.tokens).filter((t) => t.sceneId === this.floor).map((t) => [t.id, t as ViewToken]));
    return firstSight({ shared, room: this.state, scene: this.#scene, role: this.role, fog: this.#scene.fogEnabled, lowPower: this.lowPower, tokens, heights: this.#heights });
  }

  #board(sight = this.#sight()): Board {
    return firstBoard(sight, { size: this.size, bounds: this.#scene.bounds, bars: this.bars, view: this.view, ui: 1, held: null, known: this.#known, rise: (rect, scale) => riseIn(sight.pick(this.view, { x: 0, y: 0, scale }, this.size.height).heights, this.view, rect) }, () => true);
  }

  /** The players' ground, for what goes out. */
  readonly #known = (rect: Rect, scale: number) => liftIn(this.#pick(true, { x: 0, y: 0, scale }).heights, rect);

  #pick(known: boolean, camera = this.camera) {
    return this.#sight(known).pick(this.view, camera, this.size.height);
  }

  #first(sight: FirstSight, sent = false, covers: Cover[] = []): Fit {
    const { focus, waits } = opensOn(sight, this.#opens());
    return openFirst(this.#board(sight), null, focus, covers, waits || (sent && !focus.bodies));
  }

  #open(): Fit {
    this.#settle.current = { until: this.now + SETTLE_MS, shows: false, lineUntil: this.now + SETTLE_MS, opening: true };
    return this.#first(this.#sight(), false, this.#covers);
  }

  #opens(): Opens {
    const { bounds } = this.#scene;
    return { ...this.state, role: this.role, scene: this.#scene, target: { x: 0, y: 0, width: bounds.w, height: bounds.h }, owns: (t) => "ref" in t.actor && t.actor.ref === "thorn", ground: this.revealed };
  }

  /** What Follow me or the table display's switch sends now, with this much of the map clear on this screen. */
  out(clear = this.bars): Outgoing | null {
    if (this.free && this.#waits) {
      this.#was = this.others;
      this.#shares();
    }
    this.#own.shares(this.#place(), () => this.others, this.#keep, this.#nobody);
    const own = this.#own.read(this.#place(clear));
    if (own.floor !== this.floor) return null;
    const sent = this.#goes(this.#spot.at, own);
    this.#spot.at = sent?.spot ?? null;
    if (sent) this.#own.sends(sent);
    if (sent) this.#asOpened = false;
    return sent;
  }

  /** Stage's goesOut. */
  #goes(spot: Point | null, own = this.#own.read(this.#place())): Outgoing | null {
    return goesOut({
      ...own, spot, seen: playersSee(this.state, this.floor), elsewhere: partyElsewhere(this.state, this.floor),
      first: () => ({ fit: this.#first(this.#sight(true), true), bars: this.bars }),
    });
  }

  /** Look here at a spot of this floor, and the zoom it goes out at (features/pings/lookHere.ts). */
  looks(at: Point): number {
    const zoom = Math.max(24, this.others.scale);
    this.#own.looks(this.floor, at, zoom);
    this.#asOpened = false;
    return zoom;
  }

  /** What Follow me goes by to send (features/dm/CameraLayer.tsx). */
  get sent(): Sent {
    const { floor, live, stood, unmoved, whole, again } = this.#own.read(this.#place());
    return { sceneId: floor, camera: stood, view: live.view, unmoved, whole, again };
  }

  /** Has the next view that goes out worked out anew. */
  forget() {
    this.#spot.at = null;
  }

  /** The middle of what this screen's own first view centers. */
  get centers(): Point | null {
    const at = this.#standing()?.first?.at;
    return at ? { x: at.x + at.width / 2, y: at.y + at.height / 2 } : null;
  }

  /** Fit the map, pressed. */
  fitWhole() {
    this.#fitted.current = fitScene(this.#board(this.#sight(false)));
    this.#put(this.#fitted.current, "hand");
  }

  /** Bring everyone here, pressed: what goes out for it. */
  bring(): Camera {
    const goes = this.#own.brings(this.#place(), () => this.others).camera;
    if (this.#fitted.current?.first) this.#fitted.current = null;
    this.apart = 0;
    this.#asOpened = false;
    this.#shares();
    return goes;
  }

  /** The pan to whoever acts, with "Camera follows the turn" on. */
  turn(id: string) {
    const t = this.#sight(false).tokens.get(id);
    if (!t) return;
    const next = frameCamera(this.size, this.bars, tokenTarget(this.#pick(false), t, this.#scene.bounds), this.camera, "showIfHidden");
    if (next === this.camera) return;
    this.#fitted.current = null;
    this.#put(next, "shows");
  }

  /** A pane that stands as a sheet opens on what it edits, and takes the map to it. */
  pane(at: Point) {
    const { scale } = this.camera;
    this.#fitted.current = null;
    this.#put(cameraAt({ x: this.size.width / 2, y: this.size.height * 0.4 }, toView(this.view, at, drawnAt(this.#pick(false), at)), scale), "shows");
  }

  /** The window of a token opens over the map, which keeps the token clear of it, a fitted map for as long as the window stands. */
  opens(id: string) {
    this.window = true;
    const t = this.#sight(false).tokens.get(id);
    if (!t) return;
    const fit = this.#standing();
    const from = fit ? fit.cam : this.camera;
    const { bounds } = this.#scene;
    const clear = this.#place().clear(true);
    const shifted = frameCamera(this.size, clear, tokenTarget(this.#pick(false, from), t, bounds), from, "shift");
    const next = shifted === from ? from : keepInView(shifted, this.size, bounds, clear, 64, from, groundMapOf(this.view));
    if (fit) this.#lend(fit, next);
    else if (next !== from) this.#put(next);
  }

  /** The window shuts, and a fitted map goes back to its fit. */
  shuts() {
    this.window = false;
    const lent = this.#lent;
    if (lent && this.#standing()) this.#lend(lent.fit, lent.fit.cam);
  }

  /** Stage's lend. */
  #lend(fit: Fit, cam: Camera) {
    this.#lent = JSON.stringify(cam) === JSON.stringify(fit.cam) ? null : { fit, cam };
    if (JSON.stringify(cam) !== JSON.stringify(this.camera)) this.#put(cam);
  }

  /** Stage's workOut. */
  #workOut(camera: (known: boolean, from: Camera) => Camera): Worked & { stays: boolean } {
    const { floor, unmoved } = this.#own.read(this.#place());
    const from = this.#own.theirs(this.#place(), () => this.#first(this.#sight(true), true).cam);
    const out = camera(true, from);
    return { cam: camera(false, this.camera), out, stays: out === from && !unmoved && floor === this.floor };
  }

  /** Stage's press, on this token: whether it moved this screen. */
  #press(id: string, camera: (known: boolean, from: Camera) => Camera): boolean {
    const next = openlySeen(this.state, id) ? this.#workOut(camera) : null;
    const cam = next ? next.cam : camera(false, this.camera);
    if (heldCamera(cam, this.camera)) return false;
    this.#fitted.current = null;
    if (!next || next.stays) this.#put(cam, "shows");
    else this.#put(next, "hand");
    return true;
  }

  readonly #keep = (c: Camera, was: Camera, clear = this.bars) => keepInView(c, this.size, this.#scene.bounds, clear, 64, was, groundMapOf(this.view));

  /** Stage's scheduleCam: whether a hand's move moved this screen or the others'. */
  #schedule(move: { cam: Camera; grip: Grip } | null): boolean {
    if (!move) return false;
    const from = this.camera;
    const keep = this.#keep;
    const cam = keep(move.cam, from);
    const was = this.others;
    const [opened, free] = [!this.stand.moved, this.free];
    const [stood, went] = [this.middle(was), minus(this.middle(cam), this.middle(from))];
    if (!this.#own.grips(this.#place(), cam, move.grip, keep, this.#nobody)) return false;
    this.#was = was;
    this.#fitted.current = null;
    this.#leftAt = null;
    if (!heldCamera(cam, from)) this.#cam.current = cam;
    const zoomed = this.others.scale !== was.scale;
    if (opened) this.held = !move.grip.drags && !(free && zoomed);
    if ((free && zoomed) || move.grip.drags) this.#asOpened = false;
    this.#waits ||= zoomed;
    this.#slip = { x: this.#slip.x + went.x, y: this.#slip.y + went.y };
    if (move.grip.drags) {
      this.#firstDrag ??= this.#holds;
      if (this.#firstDrag !== this.#holds) this.apart = Math.max(0, this.apart - long(went));
      this.drags.push({ hand: this.#slip, theirs: minus(this.middle(this.theirs), stood) });
      this.#slip = { x: 0, y: 0 };
    }
    return true;
  }

  /** Stage's effect that says how far out the DM's own map goes. */
  #ends() {
    const now = [this.size, this.#scene, this.state.buildChunks, this.view, this.lowPower];
    if (now.every((v, i) => v === this.#endOf[i])) return;
    this.#endOf = now;
    this.#gesture.minScale = this.#end(false);
  }

  /** How far out a hand's zoom goes, on the ground this screen draws or the ground every player knows. */
  #end(known: boolean): number {
    const { w, h } = this.#scene.bounds;
    const farthest = (lift: number) => {
      const box = viewBox(this.view, { x: 0, y: 0, width: w, height: h }, Math.max(0, lift));
      return sceneMinScale(this.size, { w: box.width, h: box.height });
    };
    return farthest(liftIn(this.#pick(known, { x: 0, y: 0, scale: farthest(0) }).heights, { x: 0, y: 0, width: w, height: h }));
  }

  /** The wheel over a point of the screen. */
  wheel(factor: number, over: Point): boolean {
    return this.#schedule(zoomWhileIdle(false, this.camera, over, factor, this.#gesture));
  }

  /** A zoom key, which zooms around the middle of what is clear of this screen's map. */
  key(factor: number): boolean {
    return this.wheel(factor, clearMiddle(this.size, this.#place().clear(true)));
  }

  /** Where a spot inside a square of the ground shows on the DM's screen, or null behind higher ground. */
  over(at: Point): Point | null {
    const pick = this.#pick(false);
    const screen = screenAt(pick, at, surfaceAt(pick.heights, at));
    const { point } = pickWalk(pick, screen);
    return Math.hypot(point.x - at.x, point.y - at.y) < 1e-6 ? screen : null;
  }

  /** How high this screen draws the ground under a spot. */
  ground(at: Point): number {
    return surfaceAt(this.#pick(false).heights, at);
  }

  /** The spot of the ground in the middle of the DM's clear map. */
  get looksAt(): Point {
    return pickWalk(this.#pick(false), clearMiddle(this.size, this.bars)).point;
  }

  /** One finger or two, down at the first of these places and then moved through the others: for each move, whether it moved this screen or the others'. */
  fingers(...path: [Point, Point?][]): boolean[] {
    const fingers = path[0]!.length;
    this.#holds++;
    this.#slip = { x: 0, y: 0 };
    // How far the hand has the map along with it, whatever a pinch moves the fingers against each other.
    const [first, second = first] = path[0]!;
    const along = (a: Point, b: Point) => {
      const [one, two] = [minus(a, first), minus(b, second)];
      return (long({ x: one.x + two.x, y: one.y + two.y }) - long(minus(one, two))) / 2;
    };
    const drags = path.some(([a, b = a], i) => along(a, b) > TAP_SLOP_PX || (fingers === 2 && i > 0 && along(a, path[i - 1]![1]!) > TAP_SLOP_PX));
    for (let id = 0; id < fingers; id++) this.#gesture.down(id, path[0]![id]!, this.camera, true);
    const moved: boolean[] = [];
    for (const at of path.slice(1)) for (let id = 0; id < fingers; id++) moved.push(this.#schedule(this.#gesture.move(id, at[id]!)));
    if (drags) this.#shares();
    for (let id = 0; id < fingers; id++) this.#gesture.up(id, this.camera);
    return moved;
  }

  /** A row pressed, which shows its token where it is out of sight. */
  row(id: string): boolean {
    const t = this.#sight(false).tokens.get(id);
    if (!t) return false;
    return this.#press(id, (known, camera) => {
      const pick = this.#pick(known, camera);
      return frameCamera(this.size, this.bars, tokenTarget(pick, t, this.#scene.bounds), pick.camera, "showIfHidden");
    });
  }

  /** Find my token, or a row of the Outliner, pressed. */
  find(id: string): boolean {
    const t = this.#sight(false).tokens.get(id);
    if (!t) return false;
    return this.#press(id, (known, camera) => findTokenCamera({ viewport: this.size, clearFor: () => this.bars, ui: 1 }, this.#pick(known, camera), t));
  }

  /** The viewer's own pan and zoom to a place. */
  stands(at: Camera) {
    this.#fitted.current = null;
    this.#put(at, "hand");
  }

  /** The viewer's own pan. */
  pan(by: number) {
    this.#fitted.current = null;
    this.#put({ ...this.camera, x: this.camera.x + by }, "hand");
  }

  #standing(): Fit | null {
    const cam = this.#cam.current;
    return cam && fitUnder(cam, this.#fitted.current, this.#lent);
  }

  /** One commit of the page, in Stage's order. */
  commit() {
    this.#ends();
    const of = `${this.floor} ${playersSee(this.state, this.floor)} ${this.shared}`;
    if (of !== this.#spot.of) this.#spot = { of, at: null };
    const shown = { current: this.view };
    if (this.#cam.current && this.floor !== this.#floorSeen) {
      const to = typeof this.floorBy === "object" ? this.floorBy.to : null;
      const along = to === null ? this.floorBy === "hand" : openlySeen(this.state, to);
      this.#own.toFloor(this.floor, { floor: this.#floorSeen, camera: this.camera }, { tokenId: null, byItself: this.floorBy === "app", ...(this.floorBy === "app" ? {} : { to: to === null ? "floor" : [to] }) }, { openly: () => false, seen: (id) => openlySeen(this.state, id) });
      if (along && this.#leftAt) this.#leftAt.floor = this.floor;
      if (!along) this.#asOpened = false;
      if (!along && !this.held) [this.held, this.#leftAt] = [true, { floor: this.#floorSeen, camera: this.camera }];
      else this.#taken(this.held ? this.camera : null);
    }
    this.#floorSeen = this.floor;
    openSceneCamera({
      size: this.size, scene: this.#scene, shown, viewSeen: this.#viewSeen, cameraScene: this.#cameraScene, sceneNow: (id) => this.state.scenes[id], pendingCam: { current: null }, fitted: this.#fitted, cam: this.#cam, settle: this.#settle,
      groundKnown: (p, scale) => drawnAt(this.#pick(true, { x: 0, y: 0, scale }), p), fit: () => this.#open(),
      setCam: (c, chosen) => this.#put(c, chosen ? "hand" : "opens", this.#alone),
    });
    const sight = this.#sight(false);
    const selected = () => sight.tokens.get(this.selected ?? "");
    holdViewStill({
      shown: this.view, viewSeen: this.#viewSeen, pendingCam: { current: null }, cam: this.#cam, size: { current: this.size }, fitted: this.#fitted, insets: this.bars,
      pick: (view, camera, s) => sight.pick(view, camera, s.height),
      selected,
      stands: (at, t) => standsFor(at, () => true)(t),
      refit: (before, held, leaving, now) => {
        const fit = this.#fitted.current;
        const lent = fit !== null && this.#lent?.fit === fit && JSON.stringify(before) === JSON.stringify(this.#lent.cam);
        if (lent) this.#lent = null;
        if (lent && !fit.first) return fitScene(this.#board(this.#sight(false)), fit.target);
        if (fit && !fit.first) {
          const box = fit.target ?? { x: 0, y: 0, width: fit.bounds.w, height: fit.bounds.h };
          return refitAcrossView({
            before, leaving, fitted: fit, size: this.size, clear: this.bars,
            held: inView({ camera: fit.out, viewport: this.size, view: now.from }, this.bars, this.view).camera,
            box: (scale) => viewBox(this.view, box, this.#known(box, scale)), fit: () => fitScene(this.#board(this.#sight(false)), fit.target),
          });
        }
        const t = now.selected ? selected() : undefined;
        return fit?.first ? acrossFirst({ ...fit, first: fit.first }, this.#board(), t ? focusOnToken(t) : null, now.turn && !lent ? held : null) : null;
      },
      turns: (was, to, held) => {
        const refit = "cam" in to;
        const middle = clearMiddle(this.size, this.#place().clear(true));
        const [before, after] = [toWorld(was.view, screenToView(was.camera, middle)), toWorld(this.view, screenToView(held, middle))];
        if (refit) this.#put(to, "fits");
        const by = Math.hypot(after.x - before.x, after.y - before.y);
        if (sameCamera(refit ? to.cam : to, held)) {
          [this.apart, this.#firstDrag] = [this.apart + by, null];
          if (by >= 1e-6) this.#asOpened = false;
        }
        this.#own.turns({ ...this.#place(), live: { ...was, viewport: this.size } }, this.view, refit, sameCamera(refit ? to.cam : to, held) ? held : undefined);
        if (!refit) {
          this.#put(to);
          [this.held, this.#leftAt] = [true, null];
        }
      },
    });
    const standing = this.#standing();
    if (standing && this.#refitScene === this.floor) {
      const board = this.#board(standing.first ? this.#sight() : this.#sight(false));
      this.#settle.current = settleNow(standing, board, this.#settle.current, this.now, () => false);
      const next = refitted(standing, board, this.#settle.current, this.now, () => this.#covers);
      if (next) {
        this.#fitted.current = next;
        this.#lent = null;
        this.#put(next, "fits");
      }
    }
    this.#refitScene = this.floor;
    const first = this.#standing()?.first;
    if (first && ((this.shared && !this.#wasShared) || (first.opened.waits && !opensOn(this.#sight(), this.#opens()).waits))) {
      this.#fitted.current = this.#open();
      this.#put(this.#fitted.current, "fits");
    }
    if (!this.shared && this.#wasShared) this.#own.forgets();
    this.#wasShared = this.shared;
  }
}

type R = ReturnType<typeof rng>;
const spot = (r: R) => ({ x: int(r, 0, 28), y: int(r, 0, 18) });

/** A party on two floors of the players' scene, as every player sees it, with a rider on a mount only the DM may hold. The upper floor is open in half of them, and where one of the party stands on it. */
function table(r: R, fogEnabled: boolean): RoomState {
  const floor = (id: string, level: number) => scene(id, { name: "Keep", bounds: { w: 30, h: 20 }, fogEnabled, floor: { of: "ground", level, name: id } });
  const tokens: RoomState["tokens"] = {};
  for (let i = int(r, 0, 3); i > 0; i--) {
    const id = `party${i}`;
    tokens[id] = token(id, { ...spot(r), sceneId: pick(r, FLOORS), kind: "pc", elevation: pick(r, [0, 0, 20]), actor: { ref: "thorn" }, attached: { to: "mount", kind: "ride" } });
  }
  return room({
    meta: { ...room().meta, playerSceneId: "ground" },
    openFloors: chance(r, 0.5) ? { upper: { sceneId: "upper", rev: 0 } } : {},
    members: { dm: member("dm", "dm"), pat: member("pat") },
    characters: { thorn: character("thorn", { ownerIds: ["pat"] }), villain: character("villain", { ownerIds: [] }) },
    scenes: { ground: floor("ground", 0), upper: floor("upper", 1) },
    buildChunks: fogEnabled ? {} : { "ground:0,0": hill("ground", spot(r), 20) },
    tokens,
    encounter: chance(r, 0.5) ? { rev: 0, round: 1, activeEntryId: "e1", entries: [entry("e1", { characterId: "thorn", tokenId: undefined })] } : null,
  });
}

/** Adds, moves or takes away what the players do not know: a hidden creature, a stranger, the mount under a rider, and ground under the fog or on a floor they have not reached. */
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
  const fogged = state.scenes.ground!.fogEnabled;
  const buildChunks = { ...state.buildChunks };
  if (fogged) buildChunks["ground:0,0"] = hill("ground", spot(r), pick(r, [10, 40]));
  if (fogged || !playersSee({ ...state, tokens }, "upper")) buildChunks["upper:0,0"] = hill("upper", spot(r), 30);
  return { ...state, tokens, buildChunks };
}

const STEPS = ["secrets", "secrets", "party", "share", "share", "size", "bars", "view", "view", "floor", "select", "turn", "turn"] as const;

test("nothing the players do not know is in what goes out of a map nobody has moved, whatever its screen read or showed before", () => {
  const seen = new Map<string, number>();
  for (let seed = 1; seed <= 1500; seed++) {
    const r = rng(seed);
    let plain = table(r, chance(r, 0.5));
    const size = pick(r, [PHONE, DESK]);
    const view = pick(r, [TOP_DOWN, isometric(0), isometric(2)]);
    const start = secrets(r, plain);
    let shared = chance(r, 0.5);
    const known = new Page(plain, shared, size, view);
    const whole = new Page(start, shared, size, view);
    const check = (what: string) => {
      // One of the party who plays under no name opens the floor they stand on, and the players hold it then.
      if (playersSee(known.state, known.floor) !== playersSee(whole.state, whole.floor)) {
        for (const dm of [known, whole]) dm.forget();
        return;
      }
      assert.deepEqual(whole.out(), known.out(), `seed ${seed}: ${what}`);
      if (known.out()) seen.set(what, (seen.get(what) ?? 0) + 1);
    };
    check("open");
    let panned = false;
    let last = { floor: known.floor, spot: known.out()?.spot };
    for (let step = 1; step <= 10; step++) {
      const what = pick(r, STEPS);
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
      if (what === "share") shared = !shared;
      for (const dm of [known, whole]) {
        dm.now += wait;
        dm.shared = shared;
        if (what === "size") dm.size = next.size;
        if (what === "bars") dm.bars = { ...dm.bars, top: next.top };
        if (what === "view") dm.view = next.view;
        if (what === "floor") dm.floor = dm.floor === "ground" ? "upper" : "ground";
        if (what === "select") dm.selected = mine ? chosen : dm === whole ? next.secret : null;
        if (what === "turn") dm.turn((!mine && dm === whole ? next.secret : chosen) ?? "");
        const was = dm.camera;
        dm.commit();
        if (what === "floor") assert.equal(dm.camera, was, `seed ${seed}: floors line up, so a switch keeps the camera`);
        const sent = what === "share" && shared ? dm.out() : null;
        const theirs = Object.values(plain.tokens).some((t) => t.sceneId === dm.floor);
        if (sent && theirs && !panned) assert.deepEqual(dm.centers, sent.spot, `seed ${seed}: the DM's map opens on what the players are sent`);
      }
      check(what);
      panned ||= what === "turn";
      const now = known.out()?.spot;
      if (what !== "share" && known.floor === last.floor && now && last.spot) assert.deepEqual(now, last.spot, `seed ${seed}: one middle while the floor goes out`);
      last = { floor: known.floor, spot: now };
    }
  }
  assert.equal(seen.size, new Set(STEPS).size + 1, "every kind of step ran");
  for (const [what, times] of seen) assert.ok(times > 200, `${what}: ${times} compared`);
});

test("nothing the players do not know is in what goes out of a map the DM has moved, once this app moves it or the view turns", () => {
  let went = 0;
  for (let seed = 1; seed <= 2000; seed++) {
    const r = rng(seed);
    const plain = table(r, chance(r, 0.5));
    const [size, view, by] = [pick(r, [PHONE, DESK]), pick(r, [TOP_DOWN, isometric(0), isometric(2)]), int(r, -200, 200)];
    const known = new Page(plain, true, size, view);
    // The same pan by hand from the same place, before the first secret comes.
    const whole = new Page(plain, true, size, view);
    for (const dm of [known, whole]) dm.pan(by);
    for (let step = 1; step <= 8; step++) {
      const what = pick(r, ["secrets", "secrets", "view", "view", "view", "select", "turn", "turn"] as const);
      const next = { view: pick(r, [TOP_DOWN, isometric(0), isometric(1), isometric(2)]), secret: pick(r, ["lurker", "masked", "lent", "mount"]) };
      const chosen = Object.keys(plain.tokens)[0] ?? null;
      const mine = chance(r, 0.5);
      if (what === "secrets") whole.state = secrets(r, plain);
      for (const dm of [known, whole]) {
        if (what === "view") dm.view = next.view;
        if (what === "select") dm.selected = mine ? chosen : dm === whole ? next.secret : null;
        if (what === "turn") dm.turn((!mine && dm === whole ? next.secret : chosen) ?? "");
        dm.commit();
      }
      assert.deepEqual(whole.out(), known.out(), `seed ${seed}: ${what}`);
      if (JSON.stringify(whole.camera) !== JSON.stringify(known.camera)) went++;
    }
  }
  assert.ok(went > 1000, `the DM's own screen stood elsewhere for a secret ${went} times`);
});

test("what the DM zoomed to in a scene with nobody of the party goes out as it is shared the same with all that only the DM knows as without it, or not at all", () => {
  const seen = { alike: 0, held: 0, raised: 0 };
  for (let seed = 1; seed <= 2000; seed++) {
    const r = rng(seed);
    const at = table(r, chance(r, 0.7));
    const plain: RoomState = { ...at, tokens: {}, encounter: chance(r, 0.3) ? at.encounter : null };
    const [follows, size, view] = [chance(r, 0.5), pick(r, [PHONE, DESK]), pick(r, [TOP_DOWN, isometric(0), isometric(2)])];
    const away = (state: RoomState) => (follows ? { ...state, meta: { ...state.meta, playerSceneId: "elsewhere" } } : state);
    const pages = [plain, secrets(r, plain)].map((state) => new Page(away(state), follows, size, view));
    const [known, whole] = pages as [Page, Page];
    const all = (what: (dm: Page) => void) => {
      for (const dm of pages) {
        what(dm);
        dm.now += SETTLE_MS + 1;
        dm.commit();
      }
    };
    const next = { size: pick(r, [PHONE, DESK]), view: pick(r, [TOP_DOWN, isometric(1)]), top: pick(r, [52, 88]) };
    if (chance(r, 0.3)) all((dm) => (dm.size = next.size));
    if (chance(r, 0.3)) all((dm) => (dm.view = next.view));
    if (chance(r, 0.3)) all((dm) => (dm.bars = { ...dm.bars, top: next.top }));
    const zoom = () => {
      const [over, factor] = [{ x: int(r, 40, known.size.width - 40), y: int(r, 100, known.size.height - 100) }, pick(r, [1.2, 1.6])];
      all((dm) => dm.wheel(factor, over));
    };
    for (let i = int(r, 1, 3); i > 0; i--) zoom();
    if (chance(r, 0.3)) whole.state = away(secrets(r, plain));
    all((dm) => (follows ? (dm.state = { ...dm.state, meta: plain.meta }) : (dm.shared = true)));
    // Some are shared by another page, which has nothing go out before the next zoom.
    for (const heard of chance(r, 0.5) ? [false, true] : [true]) {
      if (heard) zoom();
      const [goes, out] = [known.out(), whole.out()];
      // A turn of the view around raised ground that everyone knows holds both.
      if (!goes) assert.equal(out, null, `seed ${seed}`);
      else if (out) assert.ok(long(minus(out.at, goes.at)) < 1e-6 && Math.abs(out.live.camera.scale / goes.live.camera.scale - 1) < 1e-9, `seed ${seed}: ${JSON.stringify([out, goes])}`);
      if (goes) seen[out ? "alike" : "held"]++;
      if (out && Object.keys(whole.state.buildChunks).length > Object.keys(plain.buildChunks).length) seen.raised++;
    }
  }
  for (const [what, times] of Object.entries(seen)) assert.ok(times > 300, `${what}: ${JSON.stringify(seen)}`);
});

const WAYS = ["hill", "hill", "fit", "find", "row", "turn", "view", "view", "size", "bars", "select", "floor"] as const;

test("ground only the DM knows is in nothing that goes out, whichever way this app works a camera out", () => {
  const went = new Map<string, number>();
  for (let seed = 1; seed <= 3000; seed++) {
    const r = rng(seed);
    const base = table(r, true);
    const saved = chance(r, 0.5) ? { defaultView: { x: int(r, 3, 26), y: int(r, 3, 16), zoom: pick(r, [20, 40]) } } : {};
    const flat: RoomState = { ...base, scenes: { ground: { ...base.scenes.ground!, ...saved }, upper: base.scenes.upper! } };
    // Half of them where the scene's saved view looks.
    const place = () => (saved.defaultView && chance(r, 0.5) ? { x: Math.floor(saved.defaultView.x) - 2, y: Math.floor(saved.defaultView.y) - 2 } : spot(r));
    const raised = (): RoomState => ({ ...flat, buildChunks: Object.fromEntries(FLOORS.map((f) => [`${f}:0,0`, hill(f, place(), pick(r, [10, 40, 80]))])) });
    const [size, view] = [pick(r, [PHONE, DESK]), pick(r, [TOP_DOWN, isometric(0), isometric(2)])];
    const known = new Page(flat, true, size, view);
    const whole = new Page(raised(), true, size, view);
    const steps: string[] = [saved.defaultView ? "saved" : "opens"];
    const check = () => {
      assert.deepEqual(whole.out(), known.out(), `seed ${seed}: ${steps.join()}`);
      if (JSON.stringify(whole.camera) !== JSON.stringify(known.camera)) went.set(steps.at(-1)!, (went.get(steps.at(-1)!) ?? 0) + 1);
    };
    check();
    for (let i = 1; i <= 10; i++) {
      const what = pick(r, WAYS);
      steps.push(what);
      const next = { size: pick(r, [PHONE, DESK, { width: 844, height: 390 }]), top: pick(r, [52, 88, 140]), view: pick(r, [TOP_DOWN, isometric(0), isometric(1), isometric(2)]), id: pick(r, Object.keys(flat.tokens)) ?? "", wait: pick(r, [16, SETTLE_MS + 1]), by: pick(r, ["hand", "app"] as const) };
      if (what === "hill") whole.state = raised();
      const pressed: boolean[] = [];
      for (const dm of [known, whole]) {
        dm.now += next.wait;
        if (what === "fit") dm.fitWhole();
        if (what === "find") pressed.push(dm.find(next.id));
        if (what === "row") pressed.push(dm.row(next.id));
        if (what === "turn") dm.turn(next.id);
        if (what === "view") dm.view = next.view;
        if (what === "size") dm.resize(next.size);
        if (what === "bars") dm.bars = { ...dm.bars, top: next.top };
        if (what === "select") dm.selected = next.id;
        if (what === "floor") [dm.floor, dm.floorBy] = [dm.floor === "ground" ? "upper" : "ground", next.by];
        dm.commit();
      }
      // A press that moves the DM's own map on one ground and not on the other is another press.
      if (pressed[0] !== pressed[1]) break;
      check();
    }
  }
  for (const way of ["fit", "find", "row", "view", "size", "bars"]) assert.ok((went.get(way) ?? 0) > 100, `${way}: the DM's own screen stood by its ground ${went.get(way) ?? 0} times`);
});

/** That both send the same zoom. Two ways to work it out part by the last digits. */
function asFar([flat, raised]: readonly Page[], what: string) {
  const [a, b] = [flat!, raised!].map((dm) => dm.out()?.live.camera.scale);
  assert.ok(a === b || Math.abs(b! / a! - 1) < 1e-9, `${what}: ${b}, not ${a}`);
}

test("a zoom out by hand goes out as far as the ground every player knows lets it go, and says nothing of the ground that let the DM's go on", () => {
  let further = 0;
  for (let seed = 1; seed <= 600; seed++) {
    const r = rng(seed);
    const flat = table(r, true);
    const raised: RoomState = { ...flat, buildChunks: Object.fromEntries(FLOORS.map((f) => [`${f}:0,0`, hill(f, spot(r), 80)])) };
    const [size, view] = [pick(r, [PHONE, DESK]), pick(r, [isometric(0), isometric(1), isometric(2)])];
    const pages = [new Page(flat, true, size, view), new Page(raised, true, size, view)] as const;
    // The same place on both, or the first view nobody has moved.
    const start = chance(r, 0.6) ? { x: int(r, 0, 300), y: int(r, 0, 300), scale: pick(r, [30, 40, 60]) } : null;
    if (start) for (const dm of pages) dm.stands(start);
    for (let i = 0; i < 12; i++) {
      const [factor, at] = [pick(r, [0.6, 0.8, 0.9]), aim(r, pages)];
      const over = pages.map((dm) => dm.over(at));
      if (over.every((p) => p !== null)) pages.forEach((dm, j) => dm.wheel(factor, over[j]!));
      asFar(pages, `seed ${seed}, turn ${i}`);
    }
    if (pages[1].camera.scale < pages[0].camera.scale) further++;
  }
  assert.ok(further > 100, `the DM's own map went further out ${further} times`);
});

test("a row's press says nothing of a creature or ground the DM hid that their unmoved map stands at, and takes the others nowhere where it leaves that map as it is", () => {
  let moves = 0;
  let still = 0;
  for (let seed = 1; seed <= 600; seed++) {
    const r = rng(seed);
    const base = table(r, true);
    const ids = Object.keys(base.tokens).filter((id) => base.tokens[id]!.sceneId === "ground");
    if (ids.length === 0) continue;
    const lurks = (at: Point): RoomState => ({ ...base, tokens: { ...base.tokens, lurker: token("lurker", { sceneId: "ground", ...at, visibility: "dm" }) }, buildChunks: { "ground:0,0": hill("ground", at, at.x === 1 ? 160 : 0) } });
    // A map that goes nowhere yet opens by all the DM knows.
    const [shared, size, view, id] = [chance(r, 0.5), pick(r, [PHONE, DESK]), pick(r, [TOP_DOWN, isometric(0)]), pick(r, ids)];
    const pressed = [{ x: 1, y: 1 }, { x: 28, y: 18 }].flatMap((at) => {
      const dm = new Page(lurks(at), shared, size, view);
      const before = dm.out();
      dm.turn("lurker");
      dm.row("lurker");
      assert.deepEqual(dm.out(), before, `seed ${seed}: the hidden creature's own row`);
      const stood = dm.camera;
      dm.row(id);
      if (dm.camera !== stood) return [dm.out()];
      assert.deepEqual(dm.out(), before, `seed ${seed}: a row that moves nothing`);
      still++;
      return [];
    });
    if (pressed.length < 2) continue;
    moves++;
    assert.deepEqual(pressed[1], pressed[0], `seed ${seed}`);
  }
  assert.ok(moves > 50 && still > 50, `${moves} and ${still}`);
});

test("the turn's switch of floor takes neither the players' maps nor the table display along, on a map nobody has moved or one the DM has, until the DM moves the map there", () => {
  for (const moved of [false, true]) {
    const base = table(rng(1), true);
    const tokens = { thorn: token("thorn", { sceneId: "ground", x: 5, y: 5, kind: "pc", actor: { ref: "thorn" } }), lurker: token("lurker", { sceneId: "upper", x: 25, y: 15, visibility: "dm" }) };
    const dm = new Page({ ...base, openFloors: { upper: { sceneId: "upper", rev: 0 } }, tokens }, true, PHONE, TOP_DOWN);
    if (moved) dm.pan(-40);
    const before = dm.out();
    [dm.floor, dm.floorBy] = ["upper", "app"];
    dm.commit();
    dm.turn("lurker");
    dm.commit();
    assert.equal(dm.out(), null);
    [dm.floor, dm.floorBy] = ["ground", "app"];
    dm.commit();
    assert.deepEqual(dm.out(), before, "and back");
    [dm.floor, dm.floorBy] = ["upper", "app"];
    dm.commit();
    dm.pan(-10);
    assert.deepEqual(dm.out()?.live.camera, dm.camera);
  }
});

test("the first other floor of a scene that is on screen is switched to as any floor is: the map keeps its place, and the players' maps and the table display come along for what every player sees alone", () => {
  const ways = [["a turn or a creature that moved", "app", false], ["a press on a hidden creature", { to: "lurker" }, false], ["a press on one everyone sees", { to: "goblin" }, true], ["the floor itself", "hand", true]] as const;
  for (const [what, by, along] of ways) for (const moved of [false, true]) for (const saved of [false, true]) for (const drawn of [false, true]) {
    const base = table(rng(1), false);
    const { floor: _, ...alone } = base.scenes.ground!;
    const thorn = token("thorn", { sceneId: "ground", x: 5, y: 5, kind: "pc", actor: { ref: "thorn" } });
    const upper = { ...base.scenes.upper!, ...(saved ? { defaultView: { x: 20, y: 12, zoom: 50 } } : {}) };
    const after: RoomState = { ...base, scenes: { ...base.scenes, upper }, openFloors: { upper: { sceneId: "upper", rev: 0 } }, tokens: { thorn, lurker: token("lurker", { sceneId: "upper", x: 25, y: 15, visibility: "dm" }), goblin: token("goblin", { sceneId: "upper", x: 8, y: 15 }) } };
    const before: RoomState = { ...after, scenes: { ground: alone }, openFloors: {}, tokens: { thorn } };
    const [late, early] = [before, after].map((state) => {
      const dm = new Page(state, true, PHONE, TOP_DOWN);
      if (moved) dm.pan(-40);
      dm.state = after;
      // The floor can come in the change that switches to it, as after a lost connection.
      if (drawn) dm.commit();
      const stood = dm.camera;
      [dm.floor, dm.floorBy] = ["upper", by];
      dm.commit();
      assert.deepEqual(dm.camera, stood, `${what}: the map keeps its place`);
      return dm;
    }) as [Page, Page];
    const said = `${what}${moved ? ", on a map the DM has moved" : ""}${saved ? ", to a floor with a saved view" : ""}${drawn ? "" : ", in the change that brings it"}`;
    assert.equal(late.out() !== null, along, said);
    assert.deepEqual([late.out(), late.theirs, late.stand], [early.out(), early.theirs, early.stand], said);
  }
});

/** What this app shows the DM by itself: whoever acts, a creature they pressed that nobody else may see, what a pane edits, a token that its window would cover. */
const SHOWS = ["turn", "find", "row", "pane", "opens"] as const;

test("after the app has moved the DM's map by itself a zoom by hand sends one place and one zoom wherever it went, and a drag, a fit, Bring everyone here or a saved place shares the DM's map again", () => {
  const seen = { zooms: 0, slips: 0, unmoved: 0, shares: 0, floors: 0, places: 0, back: 0, whole: 0, nothing: 0, turn: 0, find: 0, row: 0, pane: 0, opens: 0 };
  for (let seed = 1; seed <= 1500; seed++) {
    const r = rng(seed);
    const base = table(r, true);
    const state: RoomState = { ...base, openFloors: { upper: { sceneId: "upper", rev: 0 } } };
    const [size, view, feet] = [pick(r, SIZES), pick(r, [TOP_DOWN, isometric(0), isometric(3)]), pick(r, [0, 0, 40])];
    // The creature on every other table is somewhere else, half of the time on a hill.
    const stands = new Map<Page, Point>();
    const pages = [{ x: 1, y: 1 }, { x: 28, y: 1 }, { x: 14, y: 18 }, { x: 27, y: 17 }].map((at) => {
      const tokens = { ...state.tokens, lurker: token("lurker", { sceneId: "ground", ...at, elevation: feet, visibility: "dm" }) };
      const dm = new Page({ ...state, tokens }, true, size, view);
      stands.set(dm, at);
      return dm;
    });
    const show = (dm: Page, how: (typeof SHOWS)[number]) => {
      if (how === "pane") dm.pane(stands.get(dm)!);
      else dm[how]("lurker");
    };
    const start = chance(r, 0.6) ? { x: int(r, -400, 600), y: int(r, -400, 400), scale: pick(r, [60, 90]) } : null;
    const fitted = chance(r, 0.2);
    for (const dm of pages) if (fitted) dm.fitWhole();
    else if (start) dm.stands(start);
    const same = (what: string) => {
      const [plain, ...others] = pages.map((dm) => dm.out());
      for (const out of others) assert.deepEqual(out, plain, `seed ${seed}: ${what}`);
      return plain;
    };
    /** The place the others are sent, or null for none. */
    const placeOf = (out: Outgoing | null | undefined) => (out && !out.whole ? focusSent(out) : null);
    const has = same("before the app's own");
    const place = placeOf(has);
    const { bounds } = state.scenes.ground!;
    const onMap = ({ x, y }: Point) => x >= 0 && y >= 0 && x <= bounds.w && y <= bounds.h;
    const stood = pages.map((dm) => dm.camera);
    const first = pick(r, SHOWS);
    for (const dm of pages) show(dm, first);
    // Where the creature was in sight already there was no pan.
    for (let j = pages.length - 1; j >= 0; j--) if (heldCamera(pages[j]!.camera, stood[j]!)) pages.splice(j, 1);
    if (pages.length < 2) continue;
    seen[first]++;
    const trail: string[] = [first];
    for (let i = 0; i < 8; i++) {
      const how = pick(r, ["wheel", "wheel", "wheel", "key", "key", "pinch", "slip", "view", "size", "shuts", "floor", "press", ...SHOWS] as const);
      trail.push(how);
      const [at, factor, next] = [{ x: int(r, 40, size.width - 40), y: int(r, 100, size.height - 100) }, pick(r, [0.4, 0.8, 1.2, 2]), { view: pick(r, [TOP_DOWN, isometric(0), isometric(1)]), size: pick(r, SIZES) }];
      const before = pages[0]!.theirs;
      for (const dm of pages) {
        if (how === "wheel") dm.wheel(factor, at);
        if (how === "key") dm.key(factor);
        // A finger slips before the second one lands, and as the first one lifts.
        if (how === "pinch") dm.fingers([{ x: at.x - 50, y: at.y }, { x: at.x + 50, y: at.y }], [{ x: at.x - 50 * factor, y: at.y }, { x: at.x + 50 * factor + 4, y: at.y }]);
        if (how === "slip") dm.fingers([at], [{ x: at.x + 5, y: at.y - 4 }]);
        for (const shown of SHOWS) if (how === shown) show(dm, shown);
        if (how === "view") dm.view = next.view;
        if (how === "size") dm.resize(next.size);
        if (how === "shuts") dm.shuts();
        // After a turn, or by the row of the creature as it stands on the other floor.
        if (how === "floor" || how === "press") {
          for (const floor of ["upper", "ground"] as const) {
            [dm.floor, dm.floorBy] = [floor, how === "floor" ? "app" : { to: "lurker" }];
            dm.commit();
            if (floor === "upper") dm.wheel(factor, at);
          }
          seen.floors++;
        }
        dm.commit();
      }
      const what = trail.join();
      const goes = same(what);
      const now = placeOf(goes);
      // All of the floor stays that, and nothing stays nothing. Such a zoom is no place to look at.
      if (!place) {
        assert.deepEqual([goes === null, goes?.whole], [has === null, has?.whole], `seed ${seed}: ${what}`);
        seen[has ? "whole" : "nothing"]++;
      }
      // Off the scene the place gives way, since a zoom in would leave the others nothing of it to see.
      if (place && now && onMap(place)) {
        assert.ok(Math.hypot(now.x - place.x, now.y - place.y) < 1e-6, `seed ${seed}: ${what}: from ${place.x}, ${place.y} to ${now.x}, ${now.y}`);
        seen.places++;
      }
      // A window that shut has given the DM's map back, and it is the others' again.
      for (let j = pages.length - 1; j >= 0; j--) if (!pages[j]!.held) seen.back += pages.splice(j, 1).length;
      if (pages.length < 2) break;
      if (how === "slip") {
        assert.deepEqual(pages[0]!.theirs, before, `seed ${seed}: ${what}`);
        seen.slips++;
      }
      if (["wheel", "key", "pinch"].includes(how)) {
        seen.zooms++;
        if (!start && !fitted) seen.unmoved++;
      }
    }
    const share = pick(r, ["drag", "fit", "place", "bring"] as const);
    for (const [j, dm] of pages.entries()) {
      const zoom = dm.others.scale;
      if (share === "bring") assert.equal(dm.bring().scale, zoom, `seed ${seed}: ${j} brought at the DM's own zoom`);
      if (share === "drag") dm.fingers([{ x: 200, y: 200 }], [{ x: 230, y: 200 }]);
      if (share === "fit") dm.fitWhole();
      if (share === "place") dm.stands({ x: 10, y: 20, scale: 50 });
      // Seen from above only the map's edge is held on the screen, by each one's own zoom.
      if (dm.view.kind === "topDown") continue;
      if (dm.onScene) assert.ok(dm.astray < dm.apart + 1e-6, `seed ${seed}: ${share} ${j}`);
      dm.wheel(1.2, { x: 210, y: 180 });
      if (dm.onScene) assert.ok(dm.astray < dm.apart + 1e-6, `seed ${seed}: a zoom after ${share} ${j}`);
      if (dm.apart === 0) seen.shares++;
    }
  }
  for (const [what, least] of Object.entries({ zooms: 2000, slips: 300, unmoved: 500, shares: 1500, floors: 500, places: 3000, back: 10, whole: 500, nothing: 200, turn: 100, find: 100, row: 100, pane: 100, opens: 100 })) assert.ok(seen[what as keyof typeof seen] > least, `${what}: ${JSON.stringify(seen)}`);
});

describe("what goes out of a DM's map", () => {
  const thorn = token("thorn", { sceneId: "ground", x: 4, y: 4, kind: "pc", actor: { ref: "thorn" } });
  const lurker = token("lurker", { sceneId: "ground", x: 22, y: 14, visibility: "dm" });
  const flat = (more: Partial<RoomState> = {}): RoomState => ({ ...table(rng(1), false), buildChunks: {}, openFloors: { upper: { sceneId: "upper", rev: 0 } }, encounter: null, tokens: { thorn, lurker }, ...more });
  const lurks = { rev: 0, round: 1, activeEntryId: "e1", entries: [entry("e1", { tokenId: "lurker" })] };
  const change = (dm: Page, next: Partial<Pick<Page, "shared" | "size" | "view" | "floor" | "selected" | "state">>) => {
    Object.assign(dm, next);
    dm.now += 60_000;
    dm.commit();
  };

  test("a map that goes nowhere opens on whoever acts, hidden or not, and stands on the party each time it goes to the players", () => {
    const dm = new Page(flat({ encounter: lurks }), false, PHONE, TOP_DOWN);
    const middle = () => Math.round((195 - dm.camera.x) / dm.camera.scale - 0.5);
    assert.equal(middle(), 22);
    const party = new Page(dm.state, true, PHONE, TOP_DOWN).camera;
    for (let i = 0; i < 2; i++) {
      change(dm, { shared: true });
      assert.deepEqual([dm.camera, dm.out()?.spot], [party, { x: 4.5, y: 4.5 }]);
      change(dm, { shared: false });
      change(dm, { size: DESK, selected: "lurker" });
      change(dm, { view: isometric(0) });
      change(dm, { view: TOP_DOWN });
      change(dm, { size: PHONE });
      assert.notDeepEqual(dm.camera, party, "the DM's own screen went elsewhere meanwhile");
    }
  });

  test("a hidden creature the DM has picked is in the middle of their screen after a switch of view, and nowhere in what goes out", () => {
    const dm = new Page(flat({ tokens: { thorn, lurker: { ...lurker, x: 7, y: 7 } } }), true, PHONE, TOP_DOWN);
    const out = dm.out();
    change(dm, { selected: "lurker", view: isometric(0) });
    change(dm, { view: TOP_DOWN });
    assert.notDeepEqual(dm.camera, out!.live.camera);
    assert.deepEqual(dm.out(), out);
  });

  test("a zoom from before anyone follows an unmoved map is the zoom the party goes out at once they do, and with nobody of the party there on a map that opened on a hidden creature it sends nothing", () => {
    for (const view of [TOP_DOWN, isometric(0)]) {
      const dm = new Page(flat({ encounter: lurks }), false, PHONE, view);
      const { scale } = new Page(dm.state, true, PHONE, view).out()!.live.camera;
      for (const factor of [1.5, 1.2]) dm.wheel(factor, { x: 60, y: 300 });
      change(dm, { shared: true });
      const out = dm.out()!;
      assert.deepEqual([out.spot, dm.stand.moved], [{ x: 4.5, y: 4.5 }, false]);
      assert.ok(Math.abs(out.live.camera.scale / scale - 1.8) < 1e-9, `${out.live.camera.scale} from ${scale}`);
      dm.wheel(1.5, { x: 300, y: 600 });
      assert.deepEqual(dm.out()!.at, out.at, "and the next zoom is theirs too");
      assert.ok(Math.abs(dm.out()!.live.camera.scale / scale - 2.7) < 1e-9);
      const empty = new Page(flat({ tokens: { lurker }, encounter: lurks }), false, PHONE, view);
      empty.wheel(1.5, { x: 60, y: 300 });
      change(empty, { shared: true });
      assert.deepEqual([empty.out(), empty.stand.moved], [null, false]);
    }
  });

  test("what a map sent before the players went their own way is no place of theirs once another page has them follow again", () => {
    const dm = new Page(flat(), true, PHONE, TOP_DOWN);
    dm.stands({ x: 10, y: 20, scale: 50 });
    assert.ok(dm.out());
    change(dm, { shared: false });
    change(dm, { shared: true });
    dm.turn("lurker");
    const { theirs, camera } = dm;
    dm.wheel(1.5, { x: 60, y: 300 });
    assert.deepEqual(dm.theirs, theirs);
    assert.notEqual(dm.camera, camera);
  });

  test("a turn that comes back to the hidden creature the map opened on leaves the map unmoved, and sharing it then sends the party", () => {
    for (const view of [TOP_DOWN, isometric(0)]) {
      // Far from every edge, where an opening and a pan both put it in the middle.
      const wide = { ground: scene("ground", { name: "Keep", bounds: { w: 60, h: 40 } }) };
      const dm = new Page(flat({ encounter: lurks, scenes: wide, tokens: { thorn, lurker: { ...lurker, x: 30, y: 20 } } }), false, PHONE, view);
      const { camera } = dm;
      dm.turn("thorn");
      assert.notDeepEqual(dm.camera, camera);
      dm.turn("lurker");
      assert.ok(Math.hypot(dm.camera.x - camera.x, dm.camera.y - camera.y) < 1e-9 && dm.camera.scale === camera.scale, "the very camera it opened on");
      change(dm, { shared: true });
      assert.deepEqual(dm.out(), new Page(dm.state, true, PHONE, view).out());
    }
  });

  test("ground only the DM knows, raised in the middle of a map they have moved, is in nothing a switch of view sends", () => {
    const [low, high] = [0, 40].map((feet) => {
      const dm = new Page({ ...table(rng(1), true), encounter: null, tokens: { thorn }, buildChunks: { "ground:0,0": hill("ground", { x: 4, y: 8 }, feet) } }, true, PHONE, TOP_DOWN);
      dm.pan(5);
      change(dm, { view: isometric(0) });
      return { own: dm.camera, out: dm.out() };
    });
    assert.notDeepEqual(high!.own, low!.own, "the DM's own screen holds what stands there");
    assert.deepEqual(high!.out, low!.out);
  });

  test("ground under the fog that this screen read while its view went nowhere is not in what goes out after", () => {
    const [low, high] = [0, 40].map((feet) => {
      const dm = new Page({ ...table(rng(1), true), encounter: null, tokens: { thorn }, buildChunks: { "ground:0,0": hill("ground", { x: 3, y: 3 }, feet) } }, true, PHONE, isometric(0));
      change(dm, { shared: false });
      change(dm, { size: DESK });
      const own = dm.camera;
      change(dm, { shared: true });
      return { own, out: dm.out() };
    });
    assert.notDeepEqual(high!.own, low!.own, "the DM's own screen stands by the ground it holds");
    assert.deepEqual(high!.out, low!.out);
  });

  test("a floor the players have not reached sends nothing, and leaves nothing in what the next one sends", () => {
    const at = (feet: number) => flat({ openFloors: {}, buildChunks: { "upper:0,0": hill("upper", { x: 13, y: 8 }, feet) } });
    const [low, high] = [0, 20].map((feet) => {
      const dm = new Page(at(feet), true, PHONE, isometric(0));
      change(dm, { floor: "upper" });
      change(dm, { size: DESK });
      change(dm, { size: PHONE });
      assert.equal(dm.out(), null);
      change(dm, { floor: "ground" });
      return dm.out();
    });
    assert.deepEqual(high, low);
    assert.deepEqual(low, new Page(at(0), true, PHONE, isometric(0)).out());
  });

  test("with nobody of the party there nothing goes out, until one comes or the DM moves the map", () => {
    const dm = new Page(flat({ tokens: { lurker, stranger: token("stranger", { sceneId: "ground", x: 9, y: 9 }) }, encounter: lurks }), true, PHONE, TOP_DOWN);
    assert.equal(dm.out(), null);
    const { camera } = dm;
    change(dm, { state: { ...dm.state, tokens: { ...dm.state.tokens, thorn } } });
    assert.equal(dm.camera, camera, "the DM's own map stays");
    assert.deepEqual(dm.out(), new Page(dm.state, true, PHONE, TOP_DOWN).out());
    change(dm, { state: { ...dm.state, tokens: { lurker } } });
    assert.equal(dm.out(), null);
    dm.pan(5);
    assert.equal(dm.out()!.live.camera, dm.camera);
  });

  test("with nobody of the party in the scene a zoom is the DM's own move, on a map that stands as it opened and centers nobody, and on any other it goes nowhere", () => {
    const encounter = lurks;
    const empty = (shared: boolean, view: View, more: Partial<RoomState> = {}) => new Page(flat({ tokens: { lurker }, encounter, ...more }), shared, PHONE, view);
    const zoom = (dm: Page) => dm.wheel(1.5, { x: 60, y: 300 });
    for (const view of [TOP_DOWN, isometric(0)]) {
      const dm = empty(true, view);
      assert.deepEqual([dm.free, dm.out()], [true, null]);
      zoom(dm);
      const out = dm.out()!;
      assert.ok(long(minus(out.at, dm.middle())) < 1e-6, "the DM's own middle");
      assert.equal(out.live.camera.scale, dm.camera.scale);
      zoom(dm);
      assert.ok(long(minus(dm.out()!.at, dm.middle())) < 1e-6, "and so does the next");

      const turned = empty(true, view);
      for (const next of [isometric(1), isometric(2), TOP_DOWN]) change(turned, { view: next });
      change(turned, { view: isometric(3) });
      zoom(turned);
      assert.ok(turned.stand.moved, "a switch of view on flat ground tells of nothing");

      // Each with one of the three conditions broken, and nothing sent before the zoom.
      const broken: [string, () => Page][] = [
        ["players do not see the floor", () => empty(true, view, { meta: { ...flat().meta, playerSceneId: "elsewhere" } })],
        ["this app took the map to a trap", () => {
          const page = empty(true, view);
          page.pane({ x: 22, y: 14 });
          return page;
        }],
        ["this app kept the map clear of a window, which has shut", () => {
          const page = empty(true, view);
          page.opens("lurker");
          page.shuts();
          return page;
        }],
        ["the scene was opened for the DM alone", () => new Page(flat({ tokens: { lurker }, encounter }), true, PHONE, view, "dm", true)],
        ["the map opened on the hidden creature whose turn it was", () => {
          const page = empty(false, view);
          assert.notDeepEqual(page.camera, dm.camera);
          change(page, { shared: true });
          return page;
        }],
        ["the map opened on one of the party who has left", () => {
          const page = empty(true, view, { tokens: { lurker, thorn } });
          change(page, { state: { ...page.state, tokens: { lurker } } });
          return page;
        }],
        ["a switch of view centered the hidden creature picked", () => {
          const page = empty(true, view, { tokens: { lurker: { ...lurker, x: 13, y: 9 } } });
          change(page, { selected: "lurker", view: view.kind === "topDown" ? isometric(1) : TOP_DOWN });
          return page;
        }],
      ];
      for (const [why, opens] of broken) {
        const page = opens();
        const { scale } = page.camera;
        assert.equal(page.free, false, why);
        zoom(page);
        assert.ok(page.camera.scale > scale, `${why}: the DM's own map zooms`);
        assert.equal(page.stand.moved, false, `${why}: and none of the others'`);
        change(page, { state: { ...page.state, tokens: { lurker } } });
        assert.equal(page.out(), null, why);
      }

      // What went out while one of the party was there is what the others have once that one has left.
      const here = empty(true, view);
      change(here, { state: { ...here.state, tokens: { lurker, thorn } } });
      const { at } = here.out()!;
      change(here, { state: { ...here.state, tokens: { lurker } } });
      zoom(here);
      assert.ok(long(minus(here.out()!.at, at)) < 1e-6, "in place, where they were sent");
      const above = empty(true, view);
      change(above, { state: { ...above.state, tokens: { lurker, thorn: { ...thorn, sceneId: "upper" } } } });
      assert.ok(above.out()!.whole);
      change(above, { state: { ...above.state, tokens: { lurker } } });
      zoom(above);
      assert.deepEqual([above.out(), above.stand.moved], [null, false], "all of the floor stays that");
    }
  });

  test("with nobody of the party in the scene what the DM zoomed to before the map went to anybody is theirs from the first send or zoom on, unless one of the party has come, the app has moved the map or ground that only the DM knows had put it there", () => {
    const zoom = (dm: Page) => dm.wheel(1.5, { x: 60, y: 300 });
    const own = (dm: Page, what: string) => {
      const out = dm.out();
      assert.ok(out && long(minus(out.at, dm.middle())) < 1e-6, `${what}: the DM's own middle`);
      assert.ok(Math.abs(out.live.camera.scale / dm.camera.scale - 1) < 1e-9, `${what}: at their zoom`);
    };
    const { meta } = flat();
    type Starts = { what: string; opens(more?: Partial<RoomState>, alone?: boolean): Page; shares(dm: Page): void };
    for (const view of [TOP_DOWN, isometric(0)]) {
      const starts: Starts[] = [
        {
          what: "Follow me was off",
          opens: (more, alone) => new Page(flat({ tokens: { lurker }, ...more }), false, PHONE, view, "dm", alone),
          shares: (dm) => change(dm, { shared: true }),
        },
        {
          what: "the players were elsewhere",
          opens: (more, alone) => new Page(flat({ tokens: { lurker }, ...more, meta: { ...meta, playerSceneId: "elsewhere" } }), true, PHONE, view, "dm", alone),
          shares: (dm) => change(dm, { state: { ...dm.state, meta } }),
        },
      ];
      for (const { what, opens, shares } of starts) {
        const dm = opens();
        for (let i = 0; i < 2; i++) zoom(dm);
        shares(dm);
        assert.equal(dm.stand.moved, false);
        own(dm, `${what}, as it is shared`);
        zoom(dm);
        own(dm, `${what}, and the next zoom`);

        // Another page shares it, which sends nothing by itself.
        const heard = opens();
        zoom(heard);
        shares(heard);
        zoom(heard);
        assert.equal(heard.stand.moved, true, what);
        own(heard, `${what}, shared by another page`);

        const put = (page: Page, tokens: RoomState["tokens"]) => change(page, { state: { ...page.state, tokens } });
        const met = opens();
        zoom(met);
        put(met, { lurker, thorn });
        shares(met);
        const { at, live } = met.out()!;
        assert.deepEqual([at, met.stand.moved], [{ x: 4.5, y: 4.5 }, false], `${what}: one of the party who has come`);
        const plain = new Page(flat(), true, PHONE, view).out()!;
        assert.ok(Math.abs(live.camera.scale / plain.live.camera.scale - 1.5) < 1e-9, `${what}: at the zoom come to`);
        zoom(met);
        assert.deepEqual(met.out()!.at, at, `${what}: and the next zoom is in place`);

        // Who stood there at the zoom has gone before anything went out.
        const left = opens({ tokens: { lurker } });
        put(left, { lurker, thorn });
        zoom(left);
        put(left, { lurker });
        shares(left);
        own(left, `${what}, one of the party has come and gone`);

        const taken = opens();
        zoom(taken);
        taken.pane({ x: 22, y: 14 });
        const alone = opens({}, true);
        zoom(alone);
        for (const [why, page] of [["the app took the map to a trap", taken], ["the scene opened for the DM alone", alone]] as const) {
          shares(page);
          assert.equal(page.out(), null, `${what}: ${why}`);
          zoom(page);
          assert.deepEqual([page.out(), page.stand.moved], [null, false], `${what}: ${why}, and the next zoom`);
          page.fingers([{ x: 100, y: 400 }], [{ x: 160, y: 400 }]);
          assert.ok(long(minus(page.out()!.at, page.middle())) < 1e-6, `${what}: ${why}, and a drag`);
        }
      }

      // Raised ground under the fog, in the middle of the scene, where Isometric opens by its height on a map that goes to nobody.
      const fogged = (feet: number, shared: boolean) => new Page({ ...flat(), ...table(rng(1), true), encounter: null, tokens: { lurker }, buildChunks: { "ground:0,0": hill("ground", { x: 13, y: 8 }, feet) } }, shared, PHONE, view);
      for (const feet of [0, 40]) {
        const hidden = feet > 0 && view.kind === "isometric";
        const dm = fogged(feet, false);
        zoom(dm);
        change(dm, { shared: true });
        if (hidden) {
          assert.equal(dm.out(), null, "over a hill the players do not know of");
          zoom(dm);
          assert.deepEqual([dm.out(), dm.stand.moved], [null, false], "and the next zoom");
        } else own(dm, `over ${feet} ft that change nothing in this view`);
        // Shared before the first zoom, the map stands by what every player knows.
        const anew = fogged(feet, false);
        change(anew, { shared: true });
        zoom(anew);
        const plain = fogged(0, true);
        zoom(plain);
        assert.deepEqual(anew.out(), plain.out(), `${feet} ft`);
        assert.ok(anew.stand.moved);
      }
    }
  });

  test("two fingers that travel together take the others along from a map the app has moved, as one finger does, and a pinch with a finger resting leaves them where they are", () => {
    for (const view of [TOP_DOWN, isometric(0)]) for (const moved of [false, true]) {
      const dm = new Page(flat(), true, PHONE, view);
      if (moved) dm.pan(-20);
      const was = dm.out()!;
      dm.pane({ x: 20, y: 13 });
      const [a, b] = [{ x: 140, y: 400 }, { x: 240, y: 420 }];
      dm.fingers([a, b], [a, { x: 240, y: 490 }], [a, { x: 240, y: 560 }]);
      const pinched = dm.out()!;
      assert.ok(long(minus(pinched.at, was.at)) < 1e-6 && pinched.live.camera.scale > was.live.camera.scale * 1.5, "in place");
      dm.fingers([a, b], [{ x: 140, y: 380 }, { x: 240, y: 400 }], [{ x: 140, y: 360 }, { x: 240, y: 380 }]);
      const along = dm.out()!;
      assert.ok(long(minus(along.at, dm.middle())) < 1e-6 && Math.abs(along.live.camera.scale / pinched.live.camera.scale - 1) < 1e-9, "the DM's own middle, at the zoom they have");
    }
  });

  test("a zoom on a floor or in a scene the DM was taken to alone goes nowhere, and with the next place that goes out, by a drag there, Bring everyone here or their own floor again", () => {
    const zoom = (dm: Page) => dm.wheel(1.5, { x: 60, y: 300 });
    const drag = (dm: Page) => dm.fingers([{ x: 100, y: 400 }], [{ x: 160, y: 410 }]);
    /** The floor above is larger, so that a first view of it stands at another zoom. */
    const flats = (above: number) => {
      const state = flat();
      return { ...state, scenes: { ...state.scenes, upper: { ...state.scenes.upper!, bounds: { w: above, h: above } } } };
    };
    for (const view of [TOP_DOWN, isometric(0)]) for (const above of [20, 60]) {
      const starts: [string, (dm: Page) => void][] = [["a map that stands as it opened", () => {}], ["a map the DM has moved", (dm) => drag(dm)]];
      const ways: [string, Page["floorBy"]][] = [["the turn", "app"], ["a hidden creature's row", { to: "lurker" }]];
      for (const [start, moves] of starts) for (const [way, by] of ways) for (const end of ["drag", "bring", "back"] as const) {
        const what = `${start}, by ${way}, then ${end}`;
        const dm = new Page(flats(above), true, DESK, view);
        moves(dm);
        const had = dm.out()!;
        change(dm, { floor: "upper", floorBy: by } as Partial<Page>);
        for (let i = 0; i < 2; i++) zoom(dm);
        assert.equal(dm.out(), null, `${what}: nothing goes out up there`);
        if (end === "drag") drag(dm);
        const brought = end === "bring" ? dm.bring() : null;
        if (end === "back") change(dm, { floor: "ground", floorBy: "hand" } as Partial<Page>);
        const { at, live } = dm.out()!;
        assert.ok(Math.abs(live.camera.scale / had.live.camera.scale - 2.25) < 1e-9, `${what}: ${live.camera.scale} from ${had.live.camera.scale}`);
        if (brought) assert.equal(brought.scale, live.camera.scale, what);
        assert.ok(long(minus(at, end === "back" ? had.at : dm.middle())) < 1e-6, `${what}: ${JSON.stringify(at)}`);
      }
      // A place far past the edges of the floor above, a small one, is no less theirs for them.
      const far = new Page(flats(4), true, PHONE, view);
      far.stands(cameraAt({ x: 195, y: 400 }, toView(view, { x: 27, y: 17 }), 60));
      const there = far.out()!;
      change(far, { floor: "upper", floorBy: "app" } as Partial<Page>);
      zoom(far);
      change(far, { floor: "ground", floorBy: "hand" } as Partial<Page>);
      const { camera } = far.out()!.live;
      assert.ok(long(minus(far.place(camera), there.at)) < 1e-6 && Math.abs(camera.scale / 90 - 1) < 1e-9, `${JSON.stringify([there.at, far.place(camera)])}`);

      const alone = new Page(flats(above), true, DESK, view, "dm", true);
      const { scale } = alone.others;
      for (let i = 0; i < 2; i++) zoom(alone);
      assert.equal(alone.out(), null, "a scene opened for the DM alone");
      drag(alone);
      assert.ok(Math.abs(alone.out()!.live.camera.scale / scale - 2.25) < 1e-9 && long(minus(alone.out()!.at, alone.middle())) < 1e-6);
    }
  });

  test("a zoom on a floor the players do not see goes out on theirs by the hand alone, as far as theirs lets it, whatever that floor's size and ground", () => {
    const at = { x: 60, y: 300 };
    const steps = (...factors: number[]) => (dm: Page) => factors.forEach((f) => dm.wheel(f, at));
    const out = Array.from({ length: 12 }, () => 0.8);
    const hands: [string, number, (dm: Page) => void][] = [
      ["a step out", 0.9, steps(0.9)],
      ["against the stop", 0.8 ** 12, steps(...out)],
      ["against the stop and in again", 0.8 ** 12 * 1.5 ** 4, steps(...out, 1.5, 1.5, 1.5, 1.5)],
      ["in", 1.5, steps(1.5)],
      ["two pinches", 0.36, (dm) => [0, 1].forEach(() => dm.fingers([at, { x: 260, y: 300 }], [at, { x: 200, y: 300 }], [at, { x: 180, y: 300 }]))],
    ];
    const starts: [string, (dm: Page) => void][] = [
      ["a map that stands as it opened", (dm) => void dm.out()],
      ["one the DM has moved", (dm) => [dm.wheel(1.3, at), dm.fingers([{ x: 100, y: 400 }], [{ x: 160, y: 410 }]), dm.out()]],
      ["one the DM has moved, nearly as far out as it goes", (dm) => [...out.map((f) => dm.wheel(f, at)), dm.wheel(1.2, at), dm.out()]],
      ["one that nothing has gone out of", () => {}],
      ["one that a zoom waits for the players on", (dm) => [dm.fingers([{ x: 100, y: 400 }], [{ x: 160, y: 410 }]), dm.pane({ x: 20, y: 13 }), dm.wheel(1.3, at)]],
    ];
    for (const size of [PHONE, DESK]) for (const view of [TOP_DOWN, isometric(0)]) {
      const least = new Page(flat(), true, size, view);
      for (const f of out) least.wheel(f, at);
      for (const [start, begins] of starts) for (const [hand, factor, zooms] of hands) {
        let had = 0;
        const goes = [20, 60].flatMap((above) => [0, 40].map((feet) => {
          const state = flat({ openFloors: {}, buildChunks: feet ? { "upper:0,0": hill("upper", { x: 0, y: 0 }, feet) } : {} });
          const dm = new Page({ ...state, scenes: { ...state.scenes, upper: { ...state.scenes.upper!, bounds: { w: above, h: above } } } }, true, size, view);
          begins(dm);
          had = dm.others.scale;
          /** There, then back on their floor: what goes out. */
          const there = (does: (dm: Page) => void) => {
            change(dm, { floor: "upper", floorBy: "app" } as Partial<Page>);
            does(dm);
            assert.equal(dm.out(), null);
            change(dm, { floor: "ground", floorBy: "hand" } as Partial<Page>);
            const { at, live } = dm.out()!;
            return [at.x, at.y, live.camera.x, live.camera.y, live.camera.scale];
          };
          const first = there(zooms);
          const again = there(steps(1.25));
          assert.ok(Math.abs(again[4]! / first[4]! - 1.25) < 1e-9, `${start}, ${hand}: once more there, from ${first[4]} to ${again[4]}`);
          return first;
        }));
        const what = `${start}, ${hand}, ${size.width} px, ${view.kind}`;
        for (const one of goes) assert.ok(one.every((v, i) => Math.abs(v - goes[0]![i]!) < 1e-9), `${what}: ${JSON.stringify(goes)}`);
        const comes = Math.max(had * factor, Math.min(had, least.camera.scale));
        assert.ok(Math.abs(goes[0]![4]! - comes) < 1e-9, `${what}: ${goes[0]![4]}, not ${comes} from ${had}`);
      }
    }
  });

  test("an open floor with nobody of the party on it goes whole while they stand on another, whatever only the DM knows of it", () => {
    for (const view of [TOP_DOWN, isometric(0)]) {
      const at = (feet: number, more: RoomState["tokens"] = {}) => {
        const dm = new Page({ ...flat(), ...table(rng(1), true), openFloors: { upper: { sceneId: "upper", rev: 0 } }, encounter: lurks, buildChunks: { "upper:0,0": hill("upper", { x: 13, y: 8 }, feet) }, tokens: { thorn, ...more } }, true, PHONE, view);
        const { camera } = dm;
        change(dm, { floor: "upper" });
        assert.equal(dm.camera, camera, "the DM's own map stays");
        return dm;
      };
      const plain = at(0);
      const { live, at: middle, whole } = plain.out()!;
      assert.ok(whole);
      const known = at(40, { lurker: { ...lurker, sceneId: "upper" }, stranger: token("stranger", { sceneId: "upper", x: 3, y: 15 }) });
      assert.deepEqual(known.out(), plain.out());
      plain.fitWhole();
      assert.deepEqual(live.camera, plain.camera, "as Fit the map shows it on flat ground");
      assert.ok(Math.abs(middle.x - 15) < 1e-6 && Math.abs(middle.y - 10) < 1e-6, `${middle.x}, ${middle.y}`);
      for (const [what, more] of [["plays under no name", { nameHidden: true }], ["is parked beside the map", { x: 30 }]] as const) {
        change(known, { state: { ...known.state, tokens: { ...known.state.tokens, thorn: { ...thorn, ...more } } } });
        assert.equal(known.out(), null, `one who ${what} stands on no floor`);
      }
    }
  });

  test("a map nobody has moved sends nothing while a blackout hides it or the players are on another scene, whoever stands there", () => {
    const { meta } = room();
    for (const away of [{ playerSceneId: "elsewhere" }, { playerSceneId: "ground", view: { follow: true, blackout: true } }]) {
      const dm = new Page(flat({ meta: { ...meta, ...away } }), true, PHONE, TOP_DOWN);
      assert.equal(dm.out(), null);
      change(dm, { state: { ...dm.state, meta: { ...meta, playerSceneId: "ground" } } });
      assert.ok(dm.out());
    }
  });

  test("the party goes out in the middle, however near the map's edge, and the same through a view switch, a new size and a walk, until the floor or the sharing starts anew", () => {
    const corner = { ...thorn, x: 0, y: 1 };
    const dm = new Page(flat({ tokens: { thorn: corner } }), true, DESK, TOP_DOWN);
    const middle = () => {
      const { x, y } = dm.out()!.at;
      return [x, y].map((v) => Math.round(v * 1e6) / 1e6);
    };
    assert.deepEqual(middle(), [0.5, 1.5]);
    assert.equal(dm.out()!.whole, false);
    const walked = { ...dm.state, tokens: { thorn: { ...thorn, x: 20, y: 12 } } };
    for (const next of [{ view: isometric(0) }, { size: PHONE }, { state: walked }, { view: isometric(2) }, { view: TOP_DOWN }]) {
      change(dm, next);
      assert.deepEqual(middle(), [0.5, 1.5], Object.keys(next).join());
    }
    change(dm, { state: { ...walked, tokens: { thorn: { ...thorn, sceneId: "upper" } } } });
    assert.deepEqual(middle(), [15, 10], "all of the floor they have left");
    change(dm, { state: walked, floor: "upper" });
    assert.deepEqual(middle(), [15, 10], "all of the floor above");
    change(dm, { floor: "ground" });
    assert.deepEqual(middle(), [20.5, 12.5]);
    change(dm, { state: { ...dm.state, tokens: { thorn: corner } }, shared: false });
    change(dm, { shared: true });
    dm.out();
    assert.deepEqual(middle(), [0.5, 1.5]);
  });

  test("a window over this screen's map is nothing that goes out of one nobody has moved", () => {
    const dm = new Page(flat(), true, PHONE, TOP_DOWN);
    const covered = { ...dm.bars, bottom: 400 };
    assert.deepEqual(dm.out(covered), dm.out());
    dm.pan(5);
    assert.deepEqual(dm.out(covered)!.at, groundAtMiddle({ camera: dm.camera, viewport: PHONE, view: TOP_DOWN }, covered));
  });

  test("a scene opened for the DM alone takes nobody there, on a saved view or its own, until the DM moves the map or fits it, brings everyone, presses what every player sees or picks a floor", () => {
    const shares: [string, (dm: Page) => void][] = [
      ["a drag", (dm) => void dm.fingers([{ x: 200, y: 300 }], [{ x: 240, y: 300 }])],
      ["Fit", (dm) => dm.fitWhole()],
      ["Bring everyone here", (dm) => void dm.bring()],
      ["a creature every player sees", (dm) => void dm.find("thorn")],
      ["a pick of a floor", (dm) => change(dm, { floor: "upper" })],
    ];
    for (const defaultView of [undefined, { x: 20, y: 12, zoom: 40 }]) {
      for (const [what, does] of shares) {
        const state = flat({ encounter: lurks });
        const saved: RoomState = { ...state, scenes: { ...state.scenes, ground: { ...state.scenes.ground!, ...(defaultView ? { defaultView } : {}) } } };
        const dm = new Page(saved, true, PHONE, TOP_DOWN, "dm", true);
        assert.deepEqual(dm.camera, new Page(saved, true, PHONE, TOP_DOWN).camera, "the DM's own map opens as ever");
        const stays = (after: string) => assert.equal(dm.out(), null, after);
        stays("opened");
        change(dm, { size: DESK });
        change(dm, { view: isometric(0) });
        change(dm, { view: TOP_DOWN, size: PHONE });
        stays("a new size and a turn of the view");
        dm.turn("lurker");
        dm.row("lurker");
        dm.wheel(1.3, { x: 200, y: 300 });
        dm.key(0.8);
        dm.fingers([{ x: 200, y: 300 }], [{ x: 203, y: 302 }]);
        stays("the app's own moves, zooms and the slip of a tap");
        does(dm);
        assert.ok(dm.out(), what);
      }
    }
  });

  test("a map the DM has moved, or fitted, goes as it stands, from any floor", () => {
    const dm = new Page(flat({ openFloors: {}, encounter: lurks }), false, PHONE, TOP_DOWN);
    dm.pan(5);
    const { camera } = dm;
    change(dm, { shared: true });
    assert.equal(dm.camera, camera);
    const live = { camera, viewport: PHONE, view: TOP_DOWN };
    assert.deepEqual(dm.out(), { live, at: groundAtMiddle(live, dm.bars), spot: null, whole: false });
    change(dm, { floor: "upper" });
    assert.equal(dm.out()!.live.camera, camera);
    dm.fitWhole();
    assert.equal(dm.out()!.live.camera, dm.camera);
  });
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
  // A row whose own token the players do not know says nothing of the character it also names.
  const both = { characterId: "thorn", tokenId: "0" };
  assert.deepEqual([at(true, both), at(false, both)], ["a,b", "0"]);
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
    page.revealed = true;
    page.commit();
    assert.ok(page.camera.scale > 32, `${page.camera.scale}`);
    const { camera } = page;
    come(page, [thorn()]);
    assert.equal(page.camera, camera);
  });

  test("a DM's waits for nothing: with no party it opens on the middle of the map at a readable zoom, and stays there", () => {
    for (const shared of [false, true]) {
      const page = new Page(empty(), shared, PHONE, TOP_DOWN);
      const { camera } = page;
      assert.ok(camera.scale > 32);
      page.state = { ...page.state, encounter: { rev: 0, round: 1, activeEntryId: "e1", entries: [entry("e1", { tokenId: "troll" })] } };
      come(page, [thorn(), token("troll", { sceneId: "ground", x: 20, y: 9 })]);
      assert.equal(page.camera, camera);
    }
  });

  test("a map the player has moved never opens anew", () => {
    const page = new Page(empty(), false, PHONE, TOP_DOWN, "player");
    page.pan(5);
    const { camera } = page;
    come(page, [thorn()]);
    assert.equal(page.camera, camera);
  });

  test("on another floor it still waits, and opens on what that floor holds", () => {
    const page = new Page(empty(), false, PHONE, TOP_DOWN, "player");
    page.floor = "upper";
    page.commit();
    come(page, [thorn()]);
    assert.ok(page.camera.scale < 32);
    come(page, [thorn({ sceneId: "upper" })]);
    assert.ok(page.camera.scale > 32);
  });
});

test("a switch of floor keeps the camera, whoever stands there and whatever ground lies under what the view centered", () => {
  const thorn = token("thorn", { sceneId: "ground", x: 4, y: 4, kind: "pc", actor: { ref: "thorn" } });
  const dragon = token("dragon", { sceneId: "upper", x: 4, y: 4, elevation: 60 });
  for (const view of [TOP_DOWN, isometric(0)]) {
    // Within the opening's moment and long after it.
    for (const wait of [100, 60_000]) {
      // With nobody to center, what a view holds is the ground in the middle, as high as it stands.
      for (const tokens of [{ thorn, dragon }, { dragon }] as Record<string, Token>[]) {
        const dm = new Page({ ...table(rng(1), false), buildChunks: { "upper:0,0": hill("upper", { x: 12, y: 7 }, 100) }, encounter: null, tokens }, false, PHONE, view);
        const { camera } = dm;
        dm.now += wait;
        dm.floor = "upper";
        dm.commit();
        assert.equal(dm.camera, camera, `${view.kind} after ${wait} ms, ${Object.keys(tokens).join()}`);
      }
    }
  }
});

/** A spot in a square of the map, half of the time one on top of the hill. Off the square's diagonals, where a glance just meets or just misses the corner of a square before it. */
function aim(r: R, pages: readonly Page[]): Point {
  const any = () => ({ x: int(r, 1, 28) + 0.4, y: int(r, 1, 18) + 0.3 });
  const up = Array.from({ length: 40 }, any).find((at) => pages.at(-1)!.ground(at) > 0);
  return chance(r, 0.5) && up ? up : any();
}

/** One gesture of a hand on each of these maps, as many px along on each, over one point of the screen: a square's on the last of them, where it shows one. For each map, whether it moved it or the others'. */
function gesture(r: R, pages: readonly Page[], square?: Point): boolean[] {
  const { size } = pages[0]!;
  const at = (square && pages.at(-1)!.over(square)) ?? { x: int(r, 40, size.width - 40), y: int(r, 100, size.height - 100) };
  const how = pick(r, ["wheel", "pinch", "pan", "key"] as const);
  const [factor, back] = [pick(r, [0.3, 0.7, 0.9, 1.2, 2.5]), pick(r, [0.5, 1, 1.6])];
  const [dx, dy] = [int(r, -60, 60) || 5, int(r, -60, 60)];
  // In past the end and back out within one pinch, the fingers' middle shifted along, by no whole px so that no finger stops right on a drag's 8.
  const apart = (ratio: number, shift: number): [Point, Point] => [{ x: at.x - 50 * ratio + shift, y: at.y }, { x: at.x + 50 * ratio + shift, y: at.y }];
  return pages.map((dm) => {
    if (how === "key") return dm.key(factor);
    if (how === "wheel") return dm.wheel(factor, at);
    const path: [Point, Point?][] = how === "pan" ? [[at], [{ x: at.x + dx, y: at.y }], [{ x: at.x + dx, y: at.y + dy }]] : [apart(1, 0), apart(factor, 0), apart(factor * back, dx + 0.3)];
    return dm.fingers(...path).some(Boolean);
  });
}

test("a hand's move goes out as the DM's own map where every player knows the ground", () => {
  let moves = 0;
  for (let seed = 1; seed <= 1500; seed++) {
    const r = rng(seed);
    const [size, view] = [pick(r, [PHONE, DESK]), pick(r, [TOP_DOWN, isometric(0), isometric(2)])];
    const dm = new Page(table(r, chance(r, 0.5)), chance(r, 0.5), size, view);
    if (chance(r, 0.5)) dm.fitWhole();
    let along = true;
    for (let i = 0; i < 12; i++) {
      if (gesture(r, [dm])[0]) [moves, along] = [moves + 1, !dm.held && !dm.stand.whole];
      // Until a hand has moved it, only this screen's map stays at what it opened on.
      if (!dm.stand.moved) continue;
      if (!along) continue;
      const [out, own] = [dm.theirs, dm.camera];
      const what = `seed ${seed}, move ${i}: ${JSON.stringify([out, own])}`;
      assert.equal(out.scale, own.scale, what);
      // A turn of the view over raised ground can leave the DM's own map past the scene's bound, where the others' is held.
      if (dm.apart > 0 && dm.view.kind === "isometric") assert.ok(dm.astray < dm.apart + 1e-6, what);
      else if (dm.onScene) assert.ok(Math.hypot(out.x - own.x, out.y - own.y) < dm.apart * own.scale + 1e-9, what);
      else if (dm.view.kind === "isometric") assert.ok(dm.astray < 1e-9, what);
      const how = pick(r, ["turn", "turn", "view", "size", "bars", "share", "power", "", "", "", "", ""] as const);
      if (how === "") continue;
      // Any of these can leave the others where they are, until the next move by hand.
      along = false;
      dm.now += pick(r, [16, 60_000]);
      if (how === "turn") dm.turn(Object.keys(dm.state.tokens)[0] ?? "");
      if (how === "view") dm.view = pick(r, [TOP_DOWN, isometric(0), isometric(1)]);
      if (how === "size") dm.resize(pick(r, [PHONE, DESK]));
      if (how === "bars") dm.bars = { ...dm.bars, top: pick(r, [52, 88, 240]) };
      if (how === "share") dm.shared = !dm.shared;
      if (how === "power") dm.lowPower = !dm.lowPower;
      dm.commit();
    }
  }
  assert.ok(moves > 10_000, `${moves} moves`);
});

/** Maps of the same table over flat ground and over a hill under the fog, which only the DM knows of. */
function overHill(r: R, size: Size, view: View, shared = true, bounds = { w: 30, h: 20 }): Page[] {
  const at = table(r, true);
  const flat: RoomState = { ...at, scenes: { ground: { ...at.scenes.ground!, bounds }, upper: { ...at.scenes.upper!, bounds } } };
  const raised: RoomState = { ...flat, buildChunks: Object.fromEntries(FLOORS.map((f) => [`${f}:0,0`, hill(f, spot(r), pick(r, [20, 40, 80]))])) };
  return [flat, raised].map((state) => new Page(state, shared, size, view));
}

describe("a hand on a map over a hill that only the DM knows of", () => {
  const thorn = token("thorn", { sceneId: "ground", x: 1, y: 9, kind: "pc", actor: { ref: "thorn" } });
  /** The same map over flat ground and over a hill, 15 squares by 12. */
  const both = ({ shared = true, tokens = { thorn }, view = isometric(0) }: { shared?: boolean; tokens?: RoomState["tokens"]; view?: View } = {}) =>
    [0, 80].map((feet) => {
      const ground = { ...table(rng(1), true).scenes.ground!, bounds: { w: 15, h: 12 } };
      return new Page({ ...table(rng(1), true), scenes: { ground }, encounter: null, tokens, buildChunks: { "ground:0,0": hill("ground", { x: 9, y: 3 }, feet) } }, shared, DESK, view);
    }) as [Page, Page];
  const middle = (dm: Page) => focusSent(dm.out()!);

  test("a zoom out goes on for the others after the DM's own map has come to its end", () => {
    const pages = both();
    for (const dm of pages) dm.fitWhole();
    let ended = 0;
    for (let i = 1; i <= 9; i++) {
      const stood = pages[1].camera;
      const moved = pages.map((dm) => dm.wheel(0.9, dm.over({ x: 5.4, y: 8.3 })!));
      assert.equal(moved[0], moved[1], `turn ${i}`);
      asFar(pages, `turn ${i}`);
      if (moved[1] && pages[1].camera === stood) ended++;
    }
    assert.equal(ended, 4, "turns of the wheel that the DM's own map takes nothing of");
    assert.ok(Math.abs(pages[1].theirs.scale - 28.284) < 0.001 && pages[1].camera.scale < 20, `${pages[1].theirs.scale} and ${pages[1].camera.scale}`);
  });

  test("the first zoom by hand on a map that opened by the DM's own ground goes on from the zoom the others are sent", () => {
    // The turn takes both to the same creature, so that they look at the same square.
    const lurker = token("lurker", { sceneId: "ground", x: 13, y: 0, visibility: "dm" });
    for (const [what, act] of [
      ["the turn, then sharing on", (dm: Page) => dm.turn("lurker")],
      ["a pan by hand, then sharing on", (dm: Page) => dm.fingers([{ x: 500, y: 400 }], [{ x: 512, y: 400 }])],
    ] as const) {
      const pages = both({ shared: false, tokens: { thorn, lurker } });
      assert.ok(pages[1].camera.scale < pages[0].camera.scale * 0.9, "the DM's own first view stands by the hill");
      for (const dm of pages) {
        act(dm);
        dm.shared = true;
        dm.commit();
      }
      const zooms = () => pages.map((dm) => dm.out()!.live.camera.scale.toFixed(6));
      assert.equal(zooms()[1], zooms()[0], what);
      const before = Number(zooms()[0]);
      for (const dm of pages) dm.wheel(1.2, { x: 540, y: 446 });
      assert.equal(zooms()[1], zooms()[0], what);
      assert.ok(Math.abs(Number(zooms()[1]) / before - 1.2) < 1e-6, what);
    }
  });

  test("where the hill alone has the DM's first view zoomed in, or stands clear of new bars, the others go on from the view over flat ground all the same", () => {
    const base = table(rng(1), true);
    const scenes = { ground: { ...base.scenes.ground!, bounds: { w: 20, h: 16 } } };
    for (const height of [480, 520]) {
      const pages = [0, 40].map((feet) => new Page({ ...base, scenes, encounter: null, tokens: { thorn }, buildChunks: { "ground:0,0": hill("ground", { x: 13, y: 3 }, feet) } }, false, { width: 1080, height }, isometric(0)));
      const zooms: string[] = [];
      for (const top of [52, 100, 160, 220]) {
        for (const dm of pages) {
          dm.now += 60_000;
          dm.bars = { ...dm.bars, top };
          dm.commit();
        }
        zooms.push(pages.map((dm) => dm.others.scale.toFixed(6)).join(" and "));
        const [flat, raised] = zooms.at(-1)!.split(" and ");
        assert.equal(raised, flat, `${height} high, bars of ${top}`);
      }
      assert.ok(new Set(zooms).size > 2, "the bars take some of the zoom");
      assert.ok(pages[1]!.camera.scale !== pages[0]!.camera.scale);
    }
  });

  test("a zoom that starts from an unmoved map says nothing of a hidden creature or of its window, which that map stands at", () => {
    const lurker = token("lurker", { sceneId: "ground", x: 14, y: 11, visibility: "dm" });
    for (const secret of [{ selected: "lurker" }, { selected: "lurker", window: true }, { window: true }]) {
      const pages = [0, 1].map((i) => {
        const [dm] = both({ tokens: { thorn, lurker }, view: isometric(1) });
        if (i === 1) Object.assign(dm, secret);
        dm.now += 60_000;
        dm.view = isometric(0);
        dm.commit();
        dm.resize({ ...DESK, width: 1000 });
        dm.commit();
        return dm;
      });
      asFar(pages, "as it opened");
      assert.notEqual(pages[1]!.camera.scale, pages[0]!.camera.scale, `${JSON.stringify(secret)}: the DM's own map stands by it`);
      const before = pages[0]!.out()!.live.camera.scale;
      for (const dm of pages) dm.wheel(1.2, { x: 200, y: 300 });
      asFar(pages, JSON.stringify(secret));
      assert.ok(Math.abs(pages[1]!.theirs.scale / before - 1.2) < 1e-9);
    }
  });

  test("a turn around a hidden creature shows nothing in the first drag after it on a map nobody has moved either", () => {
    const lurker = token("lurker", { sceneId: "ground", x: 16, y: 11, visibility: "dm" });
    const at = [null, "lurker"].map((selected) => {
      const dm = new Page({ ...table(rng(1), true), encounter: null, tokens: { thorn: token("thorn", { sceneId: "ground", x: 14, y: 9, kind: "pc", actor: { ref: "thorn" } }), lurker } }, true, PHONE, isometric(1));
      dm.selected = selected;
      const stood = dm.middle();
      dm.now += 60_000;
      dm.view = isometric(0);
      dm.commit();
      assert.ok(!dm.stand.moved && dm.stand.fitted);
      if (selected) assert.ok(long(minus(dm.middle(), stood)) > 1, "this screen turns around it");
      dm.fingers([{ x: 200, y: 300 }], [{ x: 230, y: 310 }]);
      return dm.out()!.at;
    });
    assert.ok(long(minus(at[0]!, at[1]!)) < 1e-6, JSON.stringify(at));
  });

  test("zooming in over the hill and out beside it never shifts the others' map against the DM's, look after look, whether they know the hill or not", () => {
    const [top, low, back] = [{ x: 14.4, y: 10.3 }, { x: 18.4, y: 14.3 }, { x: 14.4, y: 10.3 }];
    for (const size of [PHONE, { width: 1440, height: 800 }]) for (const fogEnabled of [true, false]) for (const feet of [10, 20, 40]) for (const notches of [3, 5]) {
      const base = table(rng(1), fogEnabled);
      const dm = new Page({ ...base, encounter: null, tokens: {}, buildChunks: { "ground:0,0": hill("ground", { x: 12, y: 8 }, feet) } }, true, size, isometric(0));
      const mid = { x: size.width / 2, y: 52 + (size.height - 112) / 2 };
      const center = (at: Point) => dm.fingers([dm.over(at)!], [mid]);
      center(top);
      for (let look = 1; look <= 8; look++) {
        for (let i = 0; i < notches; i++) dm.wheel(Math.exp(0.2), dm.over(top)!);
        for (let i = 0; i < notches; i++) dm.wheel(Math.exp(-0.2), dm.over(low)!);
        center(low);
        const { x, y } = middle(dm);
        assert.ok(Math.hypot(x - low.x, y - low.y) < 0.01, `${size.width} wide, ${feet} ft, ${notches} notches, look ${look}: ${x}, ${y}`);
        center(back);
      }
    }
  });

  test("Fit the map and the first hand after it send the same middle, so the others go no further than the hand does, over the hill as over flat ground", () => {
    let smaller = 0;
    for (const size of [PHONE, DESK, { width: 1440, height: 900 }]) for (const bounds of [{ w: 12, h: 8 }, { w: 30, h: 20 }]) for (const view of [isometric(0), isometric(1), TOP_DOWN]) for (const feet of [10, 40, 80]) for (const at of [{ x: 0, y: 0 }, { x: Math.round(bounds.w / 2) - 2, y: Math.round(bounds.h / 2) - 2 }]) {
      const base = table(rng(1), true);
      const over = (high: number) => new Page({ ...base, scenes: { ground: { ...base.scenes.ground!, bounds } }, encounter: null, tokens: {}, buildChunks: { "ground:0,0": hill("ground", at, high) } }, true, size, view);
      const what = `${size.width} wide, ${bounds.w} squares, ${view.kind}, ${feet} ft`;
      const hands: [string, (dm: Page) => unknown][] = [
        ["pan", (dm) => dm.fingers([{ x: 200, y: 400 }], [{ x: 206, y: 400 }])],
        ["key", (dm) => dm.key(1.2)],
      ];
      for (const [how, hand] of hands) {
        const pages = [over(0), over(feet)] as const;
        for (const dm of pages) dm.fitWhole();
        const fitted = pages.map(middle);
        assert.deepEqual(fitted[1], fitted[0], `${what}: Fit`);
        for (const [x, y] of [[0, 0], [4, 0], [0, 4], [4, 4]] as const) {
          const top = viewToScreen(pages[1].camera, toView(view, { x: at.x + x, y: at.y + y }, feet / 5));
          assert.ok(top.y >= 52 && top.x >= 0 && top.x <= size.width, `${what}: the hill's top stands clear of the bars`);
        }
        for (const dm of pages) hand(dm);
        const [flat, raised] = pages.map(middle);
        const [a, b] = [flat!, raised!].map((to) => Math.hypot(to.x - fitted[0]!.x, to.y - fitted[0]!.y));
        // The DM's own map can be the smaller one, and the same pan is more squares on it.
        const px = pages[0].camera.scale / pages[1].camera.scale;
        assert.ok(b! <= a! * px + 1e-6 && b! < 0.7, `${what}: a ${how} takes the others ${b} squares, over flat ground ${a}`);
        if (how === "key") assert.ok(a! < 1e-6 && b! < 1e-6, `${what}: a key zooms around the middle that goes out, and takes the others ${b} squares, over flat ground ${a}`);
        if (px > 1.05) smaller++;
      }
    }
    assert.ok(smaller > 20, `the DM's own fit stood by the hill ${smaller} times`);
  });

  test("a pan where the DM's own map stands past the scene's edge keeps the others on the scene, and brings them along once it is back", () => {
    for (const size of [DESK, { width: 1440, height: 800 }]) {
      const base = table(rng(1), true);
      const ground = { ...base.scenes.ground!, bounds: { w: 12, h: 8 } };
      const dm = new Page({ ...base, scenes: { ground }, encounter: null, tokens: {}, buildChunks: { "ground:0,0": hill("ground", { x: 0, y: 0 }, 40) } }, true, size, isometric(0));
      // A pane that opens on what stands on top of the hill brings that to the middle of the screen.
      dm.stands(cameraForView(size, toView(isometric(0), { x: 6, y: 4 }), 50, dm.bars));
      dm.pane({ x: 2.4, y: 1.3 });
      const pan = () => dm.fingers([{ x: 400, y: 400 }], [{ x: 400, y: 409 }], [{ x: 400, y: 396 }]);
      pan();
      const own = dm.middle();
      assert.ok(own.x < -1 && own.y < -1, `${own.x}, ${own.y}`);
      const { x, y, zoom } = focusSent(dm.out()!);
      assert.ok(Math.hypot(x, y) < 1e-9, `${x}, ${y}`);
      const phone = cameraForView(PHONE, toView(TOP_DOWN, { x, y }), zoom, dm.bars);
      assert.ok(phone.x + 12 * zoom > 195 && phone.x < PHONE.width - 64 && phone.y < PHONE.height - 64, "a phone in Top-down shows some of the map");
      let steps = 0;
      while (!dm.onScene && steps++ < 400) pan();
      for (let i = 0; i < 20; i++) {
        pan();
        const [here, there] = [dm.middle(), dm.middle(dm.theirs)];
        assert.ok(dm.onScene && Math.hypot(here.x - there.x, here.y - there.y) < 1e-9, `${here.x}, ${here.y} and ${there.x}, ${there.y}`);
      }
    }
  });

  /** A platform in the scene, and the view of a DM on a laptop as wide for its height as the TV is. */
  const over = (feet: number, at: Point) => {
    const base = table(rng(1), true);
    return new Page({ ...base, encounter: null, tokens: {}, buildChunks: { "ground:0,0": hill("ground", at, feet) } }, true, { width: 1440, height: 810 }, isometric(0));
  };
  const TV: Size = { width: 1920, height: 1080 };
  const onTv = (dm: Page) => {
    const { live } = dm.out()!;
    return followCamera(TV, viewEvent(live), live.view);
  };

  test("over a platform the players have uncovered, a display that follows the DM shows a square where the DM's screen has it", () => {
    for (const feet of [0, 10, 20, 30, 40]) {
      const [dm, top] = [over(feet, { x: 12, y: 8 }), { x: 14.4, y: 10.3 }];
      dm.wheel(60 / dm.camera.scale, dm.over(top)!);
      dm.fingers([dm.over(top)!], [{ x: 720, y: 401 }]);
      const [here, tv] = [dm.over(top)!, viewToScreen(onTv(dm), toView(dm.view, top, feet / 5))];
      // By the px of a square, since hidden ground can have opened the DM's own map at another zoom.
      const [a, b] = [(here.y - 405) / dm.camera.scale, (tv.y - 540) / onTv(dm).scale];
      assert.ok(Math.abs(here.x - 720) < 1 && Math.abs(tv.x - 960) < 1 && Math.abs(a - b) < 0.05, `${feet} ft: ${b} squares from the TV's middle, ${a} from the DM's`);
    }
  });

  test("a slow pan over a hill sends the players' maps and a display the same small steps as over flat ground", () => {
    const pan = (feet: number) => {
      const dm = over(feet, { x: 14, y: 13 });
      const from = toView(dm.view, { x: 2, y: 1 });
      dm.stands({ x: 720 - from.x * 45, y: 401 - from.y * 45, scale: 45 });
      let raised = 0;
      const sent = Array.from({ length: 150 }, () => {
        dm.fingers([{ x: 200, y: 400 }], [{ x: 200, y: 396 }]);
        if (dm.ground(dm.looksAt) > 0) raised++;
        return { focus: middle(dm), view: onTv(dm) };
      });
      return { sent, raised };
    };
    const flat = pan(0).sent;
    for (const [i, { focus, view }] of flat.entries()) {
      const was = flat[i - 1];
      if (!was) continue;
      const [a, b] = [was.focus, focus].map((at) => toView(isometric(0), at));
      assert.ok(Math.hypot(a!.x - b!.x, a!.y - b!.y) * 45 < 4.01 && Math.hypot(was.view.x - view.x, was.view.y - view.y) < 5.4, `step ${i}`);
    }
    for (const feet of [10, 20, 40]) {
      const { sent, raised } = pan(feet);
      assert.ok(raised > 5, `${feet} ft: the hill was in the middle ${raised} times`);
      assert.deepEqual(sent, flat, `${feet} ft`);
    }
  });

  test("Low power switched on or off moves the ends of the DM's zoom and of the others' together", () => {
    const zoomed = (switched: boolean) => {
      // At 20 ft the ends lie between the zooms from which heights stand with Low power and without.
      const ground = { ...table(rng(1), true).scenes.ground!, bounds: { w: 30, h: 20 }, fogEnabled: false };
      const open = { ...table(rng(1), false), scenes: { ground }, encounter: null, tokens: { thorn }, buildChunks: { "ground:0,0": hill("ground", { x: 9, y: 3 }, 60) } };
      const dm = new Page(open, true, { width: 1440, height: 800 }, isometric(0));
      dm.fitWhole();
      if (switched) {
        dm.lowPower = true;
        dm.commit();
      }
      for (let i = 0; i < 12; i++) dm.key(0.8);
      return dm;
    };
    const [on, off] = [zoomed(true), zoomed(false)];
    assert.notEqual(on.camera.scale, off.camera.scale);
    for (const dm of [on, off]) assert.deepEqual(dm.theirs, dm.camera);
  });
});

/** What a chain of moves does in turn on a table and on the same one with all that only the DM knows of. */
const MOVES = ["hand", "hand", "hand", "hand", "hand", "hand", "hand", "hand", "hand", "turn", "row", "find", "view", "size", "bars", "fit", "share", "power", "select", "secrets", "window", "place", "bring", "place", "pane", "opens", "shuts", "hidden", "up"] as const;

test("whatever the DM and this app do in turn, a hand's move takes the others to the middle of the DM's map as its camera stands, at a zoom that says nothing of what only the DM knows", () => {
  const seen = { zooms: 0, middles: 0, past: 0, alike: 0, raised: 0, looks: 0, further: 0, unshared: 0, first: 0, opened: 0, held: 0, whole: 0, nothing: 0, slips: 0, brought: 0, free: 0, waited: 0 };
  for (let seed = 1; seed <= 3000; seed++) {
    const r = rng(seed);
    const [size, view, shared, bounds] = [pick(r, SIZES), pick(r, [isometric(0), isometric(1), isometric(2)]), chance(r, 0.5), pick(r, [{ w: 30, h: 20 }, { w: 20, h: 16 }])];
    const at = table(r, chance(r, 0.7));
    const scenes = { ground: { ...at.scenes.ground!, bounds }, upper: { ...at.scenes.upper!, bounds } };
    // Without fog every player knows the hill too.
    const known = { ...at, scenes, ...(at.scenes.ground!.fogEnabled ? {} : { buildChunks: { "ground:0,0": hill("ground", spot(r), pick(r, [10, 20, 40])) } }) };
    const pages = [known, secrets(r, known)].map((state) => new Page(state, shared, size, view));
    const [plain, dm] = pages as [Page, Page];
    const ids = Object.keys(known.tokens);
    const trail: string[] = [shared ? "shared" : "opens"];
    let looks = 0;
    for (let i = 0; i < 18; i++) {
      const how = pick(r, MOVES);
      const [a, b] = [plain.stand, dm.stand];
      // What moved or fitted one of the maps alone lets the other be fitted anew by itself.
      if (["size", "bars", "view", "share", "power"].includes(how) && (a.moved !== b.moved || (a.moved && a.fitted !== b.fitted))) break;
      const next = { id: pick(r, ids) ?? "", view: pick(r, [isometric(0), isometric(1), isometric(2)]), size: pick(r, SIZES), top: pick(r, [52, 88, 140]), secret: pick(r, ["lurker", "masked", "lent", "mount", "a-twin"]), at: spot(r), by: pick(r, ["app", "row"] as const), place: { x: int(r, -400, 600), y: int(r, -400, 400), scale: pick(r, [25, 40, 60]) } };
      // A fit keeps clear of an open window, whoever it tells of, and goes out so.
      if ((how === "window" || how === "opens" || how === "shuts") && b.moved && b.fitted) continue;
      trail.push(how);
      const what = `seed ${seed}: ${trail.join()}`;
      if (how === "hand") {
        const had = pages.map((page) => page.out());
        const zooms = pages.map((page) => page.others.scale);
        const free = pages.map((page) => page.free);
        const moved = gesture(r, pages, aim(r, pages));
        pages.forEach((page, j) => {
          if (!moved[j]) return;
          if (page.held || page.stand.whole) {
            const [has, was] = [page.out(), had[j]!];
            if (page.stand.whole && !page.held) assert.equal(page.others.scale, zooms[j], what);
            // All of the floor stays that, and nothing stays nothing.
            assert.deepEqual([has === null, has?.whole], [was === null, was?.whole], what);
            if (has && was) assert.ok(Math.hypot(has.at.x - was.at.x, has.at.y - was.at.y) < 1e-6, `${what}: a zoom on a map the app has moved, or a tap's slip on the whole map, took the others to ${has.at.x}, ${has.at.y}`);
            seen[!page.held ? "slips" : !has ? "nothing" : has.whole ? "whole" : "held"]++;
            if (page.held && ![a, b][j]!.moved && page.stand.moved) seen.opened++;
            return;
          }
          assert.ok(page.astray < page.apart + 0.01, `${what}: ${page.astray} squares from the DM's middle, and ${page.apart} at the most since the view was switched`);
          if (page.apart === 0) seen.middles++;
          if (free[j] && had[j] === null && page.out()) seen.free++;
          if (!page.onScene) seen.past++;
          if (page.ground(page.looksAt) > 0) seen.raised++;
        });
        // One camera on the DM's own screen, its middle on the scene, is one view for the others, whatever lies under that middle. A window takes some of the map from that middle.
        if (moved[0] && moved[1] && !plain.held && !dm.held && !plain.stand.whole && !dm.stand.whole && !dm.window && dm.onScene && plain.apart + dm.apart === 0 && JSON.stringify(plain.camera) === JSON.stringify(dm.camera)) {
          const [at, there] = pages.map((page) => page.out()!.at);
          assert.ok(Math.hypot(at!.x - there!.x, at!.y - there!.y) < 1e-6, `${what}: ${at!.x}, ${at!.y} and ${there!.x}, ${there!.y}`);
          if (dm.ground(dm.looksAt) !== plain.ground(plain.looksAt)) seen.alike++;
        }
        if (moved[1] && !b.moved) seen.first++;
        if (moved[1] && ++looks === 6) seen.looks++;
      } else {
        // A press goes by where the others look, which is another square where the DM's own map stands elsewhere.
        if ((how === "row" || how === "find") && JSON.stringify(plain.out()) !== JSON.stringify(dm.out())) continue;
        const pressed = pages.map((page) => {
          page.now += 60_000;
          if (how === "turn") page.turn(page === dm && chance(r, 0.5) ? next.secret : next.id);
          if (how === "row") return page.row(next.id);
          if (how === "find") return page.find(next.id);
          if (how === "view") page.view = next.view;
          if (how === "size") page.resize(next.size);
          if (how === "bars") page.bars = { ...page.bars, top: next.top };
          if (how === "power") page.lowPower = !page.lowPower;
          if (how === "fit") {
            [page.window] = [false, page.fitWhole()];
            assert.ok(page.astray < 1e-6, `${what}: ${page.astray} squares from the DM's middle`);
          }
          if (how === "share") page.shared = !page.shared;
          if (how === "select") page.selected = page === dm ? next.secret : null;
          if (how === "place") page.stands(next.place);
          if (how === "bring") {
            const zoom = page.others.scale;
            assert.equal(page.bring().scale, zoom, what);
            if (page.onScene) assert.ok(page.astray < 1e-6, `${what}: ${page.astray} squares from the DM's middle`);
            seen.brought++;
          }
          if (how === "secrets" && page === dm) page.state = secrets(r, known);
          if (how === "window" && page === dm) page.window = !page.window;
          if (how === "pane") page.pane(next.at);
          if (how === "opens" && page === dm) page.opens(next.secret);
          if (how === "shuts") page.shuts();
          if (how === "hidden" && page === dm && !openlySeen(page.state, next.secret)) page.find(next.secret);
          // To a floor and back again, with this app or by a row pressed there.
          if (how === "up") {
            for (const floor of ["upper", "ground"] as const) {
              [page.floor, page.floorBy] = [floor, next.by === "row" ? { to: next.id } : "app"];
              page.commit();
            }
          }
          page.commit();
          return true;
        });
        // A press that moves the DM's own map on one of them and not on the other is another press.
        if (pressed[0] !== pressed[1]) break;
      }
      // What the DM zoomed to while the map went to nobody is their own move as it goes out.
      for (const page of pages) {
        const { moved } = page.stand;
        const free = page.free;
        const goes = page.out();
        if (moved || !page.stand.moved) continue;
        assert.ok(free && goes && !page.held && page.astray < page.apart + 0.01, `${what}: ${page.astray} squares from the DM's middle as it goes out`);
        seen.waited++;
      }
      if (!plain.out() || !dm.out()) continue;
      asFar(pages, what);
      seen.zooms++;
      if (dm.camera.scale < plain.camera.scale * 0.99) seen.further++;
      if (!dm.shared) seen.unshared++;
    }
  }
  for (const [what, least] of Object.entries({ zooms: 30_000, middles: 20_000, past: 1000, alike: 100, raised: 500, looks: 800, further: 1500, unshared: 15_000, first: 1500, opened: 1000, held: 300, whole: 800, nothing: 800, slips: 5, brought: 1000, free: 100, waited: 15 })) assert.ok(seen[what as keyof typeof seen] > least, `${what}: ${JSON.stringify(seen)}`);
});

test("after a switch of the view a drag moves the others by its own squares from where they stand, over ground or a token that only the DM knows of as without, each later one by twice its own at the most, and both maps are at one middle again once the DM has dragged as far as the switch took them apart", () => {
  const seen = { apart: 0, far: 0, alike: 0, moves: 0, later: 0, ended: 0, zooms: 0 };
  for (let seed = 1; seed <= 2000; seed++) {
    const r = rng(seed);
    const [canvas, from, spots] = [pick(r, SIZES), pick(r, [TOP_DOWN, TOP_DOWN, isometric(0), isometric(2)]), { x: int(r, 10, 20), y: int(r, 7, 13) }];
    const base = { ...table(r, true), encounter: null, buildChunks: {} };
    const lurks = { ...base, tokens: { ...base.tokens, lurker: token("lurker", { sceneId: "ground", x: spots.x + int(r, -3, 3), y: spots.y + int(r, -3, 3), elevation: pick(r, [0, 30]), visibility: "dm" }) } };
    const raised = { ...lurks, buildChunks: { "ground:0,0": hill("ground", { x: spots.x - 2, y: spots.y - 2 }, pick(r, [10, 20, 40])) } };
    const pages = [base, pick(r, [lurks, raised, raised])].map((state) => new Page(state, true, canvas, from));
    const [plain, dm] = pages as [Page, Page];
    if (chance(r, 0.4)) dm.selected = "lurker";
    const start = cameraForView(canvas, toView(from, spots), pick(r, [40, 60, 90]), dm.bars);
    for (const page of pages) page.stands(start);
    const place = (page: Page) => page.out()!.at;
    const inside = ({ x, y }: Point) => x > 1e-6 && y > 1e-6 && x < 30 - 1e-6 && y < 20 - 1e-6;
    const what = () => `seed ${seed}: ${trail.join()}`;
    const trail: string[] = [];
    const near = (a: Point, b: Point, why: string) => assert.ok(long(minus(a, b)) < 1e-6, `${what()}: ${why}: ${a.x}, ${a.y} and ${b.x}, ${b.y}`);
    const switches = int(r, 1, 2);
    for (let i = 0; i < switches; i++) {
      const view = pick(r, [TOP_DOWN, isometric(0), isometric(1), isometric(2)]);
      for (const page of pages) {
        [page.view, page.now] = [view, page.now + 60_000];
        page.commit();
      }
      trail.push(view.kind);
    }
    const before = place(plain);
    near(place(dm), before, "the switch moves nobody");
    if (dm.apart > 1e-6) seen.apart++;
    if (dm.apart > 5) seen.far++;
    // Past a tap's slop first, and then on in steps. A map that stands at the scene's edge has less room than the hand.
    const drag = (page: Page, ...by: Point[]) => {
      let at = { x: 200, y: 300 };
      page.drags.length = 0;
      page.fingers([at], ...by.map((step): [Point] => [(at = { x: at.x + step.x, y: at.y + step.y })]));
      return page.drags;
    };
    const steps = Array.from({ length: int(r, 1, 3) }, () => ({ x: int(r, -9, 9), y: int(r, -9, 9) }));
    const first = pages.map((page) => [...drag(page, { x: pick(r, [-10, 10]), y: 0 }, ...steps)]);
    trail.push("drag");
    for (const { hand, theirs } of first.flat()) near(theirs, hand, "the hand's own squares");
    seen.moves += first.flat().length;
    // The scene's edge can stop the DM's own map before the hand.
    const [free, held] = first.map((drags) => drags.reduce((all, { hand }) => ({ x: all.x + hand.x, y: all.y + hand.y }), { x: 0, y: 0 })) as [Point, Point];
    if (long(minus(free, held)) < 1e-6) {
      near(place(dm), place(plain), "whatever only the DM knows of");
      if (dm.apart > 1e-6) seen.alike++;
    }
    for (let i = 0; i < 300 && dm.apart > 0; i++) {
      if (chance(r, 0.2)) {
        // A zoom shares the map as it stands, and brings nobody closer.
        const stood = dm.middle(dm.theirs);
        const off = minus(dm.middle(), stood);
        dm.wheel(pick(r, [0.9, 1.1]), { x: int(r, 40, canvas.width - 40), y: int(r, 100, canvas.height - 100) });
        trail.push("zoom");
        // Unless the scene's edge has held them.
        if (!inside(stood) || !inside(dm.middle(dm.theirs))) continue;
        near(minus(dm.middle(), dm.middle(dm.theirs)), off, "a zoom");
        seen.zooms++;
      }
      for (const { hand, theirs } of drag(dm, { x: 0, y: pick(r, [-10, 10]) }, { x: int(r, -30, 30), y: int(r, -30, 30) })) {
        assert.ok(long(theirs) < 2 * long(hand) + 1e-6, `${what()}: a hand's ${long(hand)} squares took the others ${long(theirs)}`);
        seen.later++;
      }
      trail.push("drag");
      const how = i === 3 && chance(r, 0.3) ? pick(r, ["fit", "bring"] as const) : null;
      if (!how) continue;
      if (how === "fit") dm.fitWhole();
      else dm.bring();
      trail.push(how);
      seen.ended++;
    }
    assert.equal(dm.apart, 0, what());
    if (dm.onScene) near(dm.middle(dm.theirs), dm.middle(), "one middle again");
  }
  for (const [name, least] of Object.entries({ apart: 800, far: 500, alike: 300, moves: 8000, later: 10_000, ended: 150, zooms: 1000 })) assert.ok(seen[name as keyof typeof seen] > least, `${name}: ${JSON.stringify(seen)}`);
});

type Has = { x: number; y: number; zoom: number } | "whole" | null;

test("the players who follow stand where a zoom finds them, on a spot of Look here too, and with all of the floor, or nothing of this page's, a zoom moves nobody until the DM shares the map", () => {
  const seen = { place: 0, look: 0, whole: 0, nothing: 0, own: 0, again: 0, drag: 0, free: 0, above: 0 };
  for (let seed = 1; seed <= 3000; seed++) {
    const r = rng(seed);
    const state = { ...table(r, chance(r, 0.5)), openFloors: { upper: { sceneId: "upper", rev: 0 } } };
    const dm = new Page({ ...state, tokens: { ...state.tokens, lurker: token("lurker", { ...spot(r), sceneId: "ground", visibility: "dm" }) } }, true, pick(r, SIZES), pick(r, [TOP_DOWN, isometric(0), isometric(2)]));
    /** What the players have: a place, all of the floor, or nothing of this page's. A page that has just loaded counts what it opens on as sent. */
    let has: Has = null;
    let sent: Sent | null = chance(r, 0.5) ? dm.sent : null;
    const follow = () => {
      if (dm.sent.sceneId !== dm.floor || !followSends({ on: true, open: true, now: dm.sent, sent })) return;
      const out = dm.out();
      if (!out) return;
      [has, sent] = [out.whole ? "whole" : focusSent(out), dm.sent];
    };
    follow();
    const trail: string[] = [];
    let looked = false;
    for (let i = 0; i < 12; i++) {
      const how = pick(r, ["wheel", "wheel", "wheel", "wheel", "key", "look", "look", "turn", "turn", "pane", "fit", "fit", "drag", "view", "floor", "above"] as const);
      trail.push(how);
      const what = `seed ${seed}: ${trail.join()}`;
      const [factor, at, next] = [pick(r, [0.8, 1.25, 1.5]), { x: int(r, 40, dm.size.width - 40), y: int(r, 100, dm.size.height - 100) }, spot(r)];
      const had = has as Has;
      const [zoomed, mine, free] = [dm.camera.scale, dm.held || !dm.stand.moved, dm.free];
      if (how === "wheel") dm.wheel(factor, at);
      if (how === "key") dm.key(factor);
      if (how === "look") {
        has = { ...next, zoom: dm.looks(next) };
        looked = true;
        follow();
        assert.deepEqual(has, { ...next, zoom: (has as { zoom: number }).zoom }, `${what}: Look here moves them, and this map sends nothing`);
        continue;
      }
      if (how === "turn") dm.turn("lurker");
      if (how === "pane") dm.pane(next);
      if (how === "fit") dm.fitWhole();
      if (how === "drag") dm.fingers([{ x: 200, y: 300 }], [{ x: 230, y: 310 }]);
      if (how === "view") dm.view = pick(r, [TOP_DOWN, isometric(0), isometric(1)]);
      if (how === "floor") for (const floor of ["upper", "ground"] as const) [dm.floor, dm.floorBy, dm.now] = [floor, "app", dm.now + 60_000], dm.commit();
      // This app takes the map to the other floor, where the DM zooms before they pick theirs again.
      if (how === "above") {
        for (const by of ["app", "hand"] as const) {
          [dm.floor, dm.floorBy, dm.now] = [by === "app" ? "upper" : "ground", by, dm.now + 60_000];
          dm.commit();
          if (by === "app") dm.wheel(factor, at);
          follow();
          if (by === "app") assert.deepEqual(has, had, `${what}: nothing goes out up there`);
        }
      }
      dm.commit();
      follow();
      const now = has as Has;
      if (how === "fit") {
        assert.equal(now, "whole", what);
        if (looked) seen.again++;
      }
      if (how === "drag" && dm.sent.whole === false) {
        assert.ok(now && now !== "whole", what);
        if (had && had !== "whole" && !dm.held && dm.onScene) assert.ok(Math.hypot(now.x - dm.middle().x, now.y - dm.middle().y) < dm.apart + 1e-6, `${what}: the DM's own map again`);
        if (dm.apart === 0) seen.drag++;
      }
      if (how === "turn" || how === "pane") assert.deepEqual(now, had, what);
      if (how === "above" && had && had !== "whole" && !looked && factor > 1 && had.zoom * factor < 100) {
        assert.ok(now && now !== "whole" && Math.hypot(now.x - had.x, now.y - had.y) < 1e-6 && Math.abs(now.zoom / had.zoom / factor - 1) < 1e-6, `${what}: from ${JSON.stringify(had)} to ${JSON.stringify(now)}`);
        seen.above++;
      } else if (how === "above" && (had === null || had === "whole")) assert.equal(now, had, what);
      if ((how === "wheel" || how === "key") && dm.camera.scale !== zoomed) {
        if (free) {
          assert.equal(had, null, what);
          assert.ok(now && now !== "whole" && Math.hypot(now.x - dm.middle().x, now.y - dm.middle().y) < 1e-6, `${what}: with nobody of the party there a zoom takes them to the DM's own middle`);
          seen.free++;
        } else if (!mine) seen.own++;
        else if (had === null || had === "whole") {
          assert.equal(now, had, what);
          seen[had ?? "nothing"]++;
        } else {
          assert.ok(now && now !== "whole" && Math.hypot(now.x - had.x, now.y - had.y) < 1e-6, `${what}: from ${JSON.stringify(had)} to ${JSON.stringify(now)}`);
          // Up to the end of a zoom.
          if (factor > 1 && had.zoom * factor < 100) assert.ok(Math.abs(now.zoom / had.zoom / factor - 1) < 1e-6, `${what}: from ${had.zoom} to ${now.zoom} px`);
          seen[looked ? "look" : "place"]++;
        }
      }
      if (now !== had) looked = false;
    }
  }
  for (const [what, least] of Object.entries({ place: 500, look: 500, whole: 300, nothing: 300, own: 300, again: 300, drag: 500, free: 100, above: 100 })) assert.ok(seen[what as keyof typeof seen] > least, `${what}: ${JSON.stringify(seen)}`);
});

test("Fit the map or a scene's saved view, and every hand after it, send one place and one zoom, or all of the floor, whether a hill that only the DM knows of stands at the back, in the middle or nowhere", () => {
  const seen = { saved: 0, fits: 0, hands: 0, smaller: 0, ended: 0 };
  const sizes = [PHONE, DESK, { width: 1440, height: 900 }, { width: 844, height: 390 }, { width: 1920, height: 1080 }];
  for (let seed = 1; seed <= 1500; seed++) {
    const r = rng(seed);
    const [size, view, bounds, feet] = [pick(r, sizes), pick(r, [isometric(0), isometric(1), isometric(2), isometric(3), TOP_DOWN]), pick(r, [{ w: 40, h: 30 }, { w: 30, h: 20 }, { w: 20, h: 16 }, { w: 12, h: 8 }]), pick(r, [10, 40, 80])];
    const base = table(r, true);
    const hills = [null, { x: 0, y: 0 }, { x: Math.min(12, bounds.w / 2 - 2), y: bounds.h / 2 - 2 }];
    // On top of the hill in the middle, which the DM saved it over.
    const saved = chance(r, 0.4) ? { defaultView: { x: bounds.w / 2, y: bounds.h / 2, zoom: pick(r, [20, 40, 80]) } } : {};
    const scenes = { ground: { ...base.scenes.ground!, bounds, ...saved }, upper: { ...base.scenes.upper!, bounds } };
    const pages = hills.map((at) => new Page({ ...base, scenes, buildChunks: at ? { "ground:0,0": hill("ground", at, feet) } : {} }, chance(rng(seed), 0.5), size, view));
    const trail: string[] = [];
    /** Whether one of the DM's own maps has come to an end of its zoom, from where a zoom beside the middle takes them apart. */
    let ended = false;
    let fitted = false;
    const same = () => {
      const [plain, ...raised] = pages.map((dm) => focusSent({ ...dm.out()!, whole: false }));
      assert.deepEqual(pages.map((dm) => dm.out()!.whole), pages.map(() => fitted), `seed ${seed}: ${trail.join()}: all of the floor`);
      for (const at of raised) {
        const what = `seed ${seed}: ${trail.join()}: ${JSON.stringify([plain, at])}`;
        assert.ok(Math.abs(at.zoom / plain!.zoom - 1) < 1e-9, what);
        if (!ended) assert.ok(Math.hypot(at.x - plain!.x, at.y - plain!.y) < 1e-6, what);
      }
    };
    for (let i = 0; i < 12; i++) {
      const had = JSON.stringify(pages[0]!.others);
      const how = i === 0 ? (saved.defaultView ? "saved" : "fit") : pick(r, ["fit", "pan", "pan", "wheel", "wheel", "wheel", "pinch", "key"] as const);
      trail.push(how);
      const [by, spot, factor] = [{ x: int(r, -4, 4), y: int(r, -4, 4) }, { x: int(r, -6, 6), y: int(r, -6, 6) }, pick(r, [0.5, 0.8, 0.9, 1.2, 2])];
      for (const dm of pages) {
        // The same squares under the hand on each, which a smaller map has nearer to its middle.
        const { scale } = dm.camera;
        const middle = clearMiddle(size, dm.bars);
        const at = { x: middle.x + spot.x * scale, y: middle.y + spot.y * scale };
        const zoomed = () => (Math.abs(dm.camera.scale / scale / factor - 1) > 1e-9 ? (ended = true) : null);
        if (how === "fit") dm.fitWhole();
        // Past a tap's slop first, which a step of the same squares can stay within on a smaller map alone.
        if (how === "pan") dm.fingers([middle], [{ x: middle.x + 20, y: middle.y }], [{ x: middle.x + by.x * scale, y: middle.y + by.y * scale }]);
        if (how === "wheel") [dm.wheel(factor, at), zoomed()];
        // About the middle that goes out, so not even a map at the end of its zoom comes apart from the others.
        if (how === "key") dm.key(factor);
        if (how === "pinch") [dm.fingers([{ x: at.x - 50, y: at.y }, { x: at.x + 50, y: at.y }], [{ x: at.x - 50 * factor, y: at.y }, { x: at.x + 50 * factor, y: at.y }]), zoomed()];
      }
      if (how === "fit") ended = false;
      fitted = how === "fit" || (fitted && how !== "pan" && JSON.stringify(pages[0]!.others) === had);
      same();
      seen[how === "fit" ? "fits" : how === "saved" ? "saved" : "hands"]++;
      if (ended) seen.ended++;
      if (pages.slice(1).some((dm) => dm.camera.scale < pages[0]!.camera.scale * 0.99)) seen.smaller++;
    }
  }
  for (const [what, least] of Object.entries({ saved: 400, fits: 2500, hands: 12_000, smaller: 4000, ended: 1000 })) assert.ok(seen[what as keyof typeof seen] > least, `${what}: ${JSON.stringify(seen)}`);
});

test("Fit the map brings the DM's map and what goes out of it back to the fits, whatever a hand did before", () => {
  let apart = 0;
  for (let seed = 1; seed <= 600; seed++) {
    const r = rng(seed);
    const [size, view] = [pick(r, [PHONE, DESK]), pick(r, [isometric(0), isometric(2)])];
    const pages = overHill(r, size, view);
    for (const dm of pages) dm.fitWhole();
    const fits = pages.map((dm) => [dm.camera, dm.theirs]);
    for (let i = 0; i < 6; i++) for (const dm of pages) gesture(r, [dm]);
    for (const dm of pages) dm.fitWhole();
    assert.deepEqual(pages.map((dm) => [dm.camera, dm.theirs]), fits, `seed ${seed}`);
    assert.deepEqual(fits[1]![1], fits[0]![1], `seed ${seed}: what goes out knows no hill`);
    if (JSON.stringify(fits[1]![0]) !== JSON.stringify(fits[0]![0])) apart++;
  }
  assert.ok(apart > 30, `the DM's own fit stood by the hill ${apart} times`);
});

test("a row or Find pressed for a creature some player may not see says nothing to the others, on its floor or from another, and one that everyone sees takes them there", () => {
  const seen = { held: 0, along: 0, floors: 0, still: 0 };
  for (let seed = 1; seed <= 1500; seed++) {
    const r = rng(seed);
    const [fog, upstairs, view, size] = [chance(r, 0.5), chance(r, 0.3), pick(r, [TOP_DOWN, isometric(0)]), pick(r, [PHONE, DESK])];
    const sceneId = upstairs ? "upper" : "ground";
    const base = table(r, fog);
    const what = pick(r, ["hidden", "fogged", "stranger", "unopened", "blackout", "none"] as const);
    const open = what !== "unopened" || !upstairs;
    const goblin = token("goblin", { sceneId, ...spot(r), visibility: what === "hidden" ? "dm" : "all", ...(what === "stranger" ? { kind: "pc", actor: { ref: "thorn" }, nameHidden: true } : {}) });
    const meta = what === "blackout" ? { ...base.meta, view: { follow: true, blackout: true } } : base.meta;
    const state: RoomState = { ...base, meta, openFloors: open ? { upper: { sceneId: "upper", rev: 0 } } : {}, tokens: { a: token("a", { sceneId: "ground", x: 2, y: 2, kind: "pc", actor: { ref: "thorn" } }), goblin } };
    const dm = new Page(state, true, size, view);
    dm.stands({ x: int(r, -3000, 0), y: int(r, -3000, 0), scale: 66 });
    // Under fog only the party stands in sight, whoever plays it.
    const sees = open && what !== "hidden" && what !== "blackout" && (!fog || what === "stranger");
    const before = [dm.out(), dm.theirs];
    if (chance(r, 0.3)) dm.turn("goblin");
    const stood = dm.camera;
    if (upstairs) {
      [dm.floor, dm.floorBy] = ["upper", { to: "goblin" }];
      dm.commit();
      seen.floors++;
    }
    const moved = chance(r, 0.5) ? dm.find("goblin") : dm.row("goblin");
    if (sees && moved) {
      const at = dm.middle(dm.theirs);
      assert.ok(Math.abs(at.x - dm.middle().x) < 8 && Math.abs(at.y - dm.middle().y) < 8, `seed ${seed}`);
      assert.ok(dm.out() && !dm.held, `seed ${seed}`);
      seen.along++;
      continue;
    }
    if (!moved) {
      assert.equal(dm.camera, stood);
      seen.still++;
    }
    if (sees) continue;
    assert.deepEqual(dm.theirs, before[1], `seed ${seed}: ${what}`);
    if (!upstairs) assert.deepEqual(dm.out(), before[0], `seed ${seed}: ${what}`);
    else assert.equal(dm.out(), null, `seed ${seed}: ${what}`);
    seen.held++;
  }
  for (const [what, least] of Object.entries({ held: 500, along: 200, floors: 300, still: 20 })) assert.ok(seen[what as keyof typeof seen] > least, `${what}: ${JSON.stringify(seen)}`);
});
