import "../../lib/testing/touchDevice.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { EDGE, SUMMARY_ROW, type Box } from "../../canvas/barDock.ts";
import { fitScene, type Board } from "../../canvas/sceneCamera.ts";
import type { Camera } from "../../lib/camera.ts";
import { TOP_DOWN } from "../../lib/view.ts";
import { panePlacement } from "../builder/labelEdit.ts";
import { wingPlace } from "../builder/wingPanePlacement.ts";
import { lightScreenBox } from "../lights/paneBox.ts";
import { pinScreenBox } from "../pins/rules.ts";
import { trapScreenBox } from "../traps/paneBox.ts";
import { sceneGrid } from "#shared/rules/grid.ts";
import type { LabelBox } from "#shared/rules/labels.ts";
import { drawnBeside, madeWay, turnFitBy, type PaneFit, type TurnFit } from "./turnFold.ts";

/*
 * The turn card folds for a map pane, the camera fits the map beside the card
 * as it is drawn, and the pane stands by its thing on the map. The three
 * together have to come to rest (LP126-CARD-1), over the real placement and
 * the real fit.
 */

const TOP = 53;
const FOOT = 62;
const CARD = 300;
const BOUNDS = { w: 30, h: 20 };
type Side = "left" | "right";
type Map = { width: number; height: number; zoom: number };

const scaled = (camera: Camera, zoom: number): Camera => ({ x: camera.x / zoom, y: camera.y / zoom, scale: camera.scale / zoom });
/** The box of some squares on the map. A label's stands in for its words, which only a page can measure. */
const squares = (x: number, y: number, w: number, h: number) => (camera: Camera) => trapScreenBox(sceneGrid({}), { sceneId: "s1", zone: { cells: [{ x, y, w, h }] } } as never, {}, camera);
const KINDS: Record<string, { height: number; at(camera: Camera): LabelBox } | "wing"> = {
  pin: { height: 423, at: (camera: Camera) => pinScreenBox({ x: 14.5, y: 4.5 }, camera) },
  "pin, low": { height: 423, at: (camera: Camera) => pinScreenBox({ x: 22.5, y: 16.5 }, camera) },
  label: { height: 214, at: squares(19, 8, 3, 1) },
  light: { height: 380, at: (camera: Camera) => lightScreenBox({ x: 9, y: 12 }, camera) },
  trap: { height: 640, at: squares(18, 3, 4, 4) },
  stairs: { height: 300, at: squares(25, 9, 1, 2) },
  wing: "wing",
};

const RANK: readonly TurnFit[] = ["open", "folded", "hidden"];

/** One room's card, pane and camera, as FightAlerts, MapPane and Stage move each other. Sizes are in the interface's px, and the camera's in the page's. */
class Room {
  way: PaneFit | null = null;
  fit: TurnFit = "open";
  camera: Camera | null = null;
  /** Whether the map still stands on its fit, which a pan ends. */
  fits = true;
  private pane: Box | null = null;
  private map: Map | null = null;
  private readonly kind: (typeof KINDS)[string];
  private readonly card: { side: Side; open: number };
  constructor(kind: (typeof KINDS)[string], card: { side: Side; open: number }) {
    this.kind = kind;
    this.card = card;
  }
  /** The pane as the map now draws it. */
  private place({ width, height, zoom }: Map): void {
    const view = { width: width / zoom, height: height / zoom };
    const insets = { top: TOP, right: 0, bottom: FOOT, left: 0 };
    const camera = scaled(this.camera!, zoom);
    const place =
      this.kind === "wing"
        ? wingPlace({ scene: {}, area: { x: 2, y: 2, w: 8, h: 8 }, camera, viewport: view, insets, lane: null })
        : panePlacement({ viewport: view, insets, box: this.kind.at(camera), height: this.kind.height, lane: null });
    this.pane = place.kind !== "card" ? null : { left: place.left, top: place.top, width: place.width, height: Math.min(this.kind === "wing" ? place.maxHeight : this.kind.height, place.maxHeight) };
  }
  private left({ width, zoom }: Map): number {
    return this.card.side === "right" ? width / zoom - CARD - EDGE : EDGE;
  }
  /** How the card stands against the pane as it is placed. */
  private against(map: Map): TurnFit {
    const left = this.left(map);
    const { pane } = this;
    const meets = pane && pane.left < left + CARD && pane.left + pane.width > left ? pane : null;
    return turnFitBy({ top: TOP + EDGE, alone: true, open: this.card.open, bar: meets });
  }
  /** Judges the card. Gives how much more way it makes, or less where it starts anew. */
  private judge(map: Map): number {
    this.way = madeWay(this.way, this.pane && `${map.width} ${map.height} ${map.zoom}`, this.against(map));
    const was = this.fit;
    this.fit = this.way?.fit ?? "open";
    return RANK.indexOf(this.fit) - RANK.indexOf(was);
  }
  /** Whether the card at rest has made more way than it needs: a look afresh gives some back, and the fit beside that card does not ask for it again. */
  wastes(): boolean {
    const map = this.map!;
    const kept = { fit: this.fit, camera: this.camera };
    const fresh = this.against(map);
    if (RANK.indexOf(fresh) >= RANK.indexOf(kept.fit)) return false;
    this.fit = fresh;
    if (this.fits) this.frame(map);
    this.place(map);
    const again = this.against(map);
    Object.assign(this, kept);
    this.place(map);
    return RANK.indexOf(again) <= RANK.indexOf(fresh);
  }
  /** The camera's fit beside the card as it is drawn. */
  private frame(map: Map): void {
    const { width, height, zoom } = map;
    const tall = this.fit === "open" ? Math.min(this.card.open, height / zoom - FOOT - TOP - EDGE) : SUMMARY_ROW;
    const board: Board = { size: { width, height }, bounds: BOUNDS, bars: { top: TOP * zoom, right: 0, bottom: FOOT * zoom, left: 0 }, view: TOP_DOWN, ui: zoom, held: null, lift: () => 0, known: () => 0 };
    this.camera = fitScene(board, null, this.fit === "hidden" ? [] : [{ box: { left: this.left(map) * zoom, top: (TOP + EDGE) * zoom, width: CARD * zoom, height: tall * zoom }, edge: null }]).cam;
  }
  /** Runs until nothing changes, and gives how often the card made more way. Only the first look may give some back. */
  private rest(map: Map): number {
    for (let looks = 0, steps = 0; ; looks++) {
      if (this.fits) this.frame(map);
      this.place(map);
      const more = this.judge(map);
      if (more === 0) return steps;
      assert.ok(more > 0 || looks === 0, "the card, the camera and the pane chase each other");
      if (more > 0) steps++;
    }
  }
  /** The map at a size, one change after the other as the page has them: the cards stand by the new edge and are judged no sooner than the pane stands in the new map (Stage.tsx paneMap), which it does with the camera's fit beside the card as it was. */
  resize(map: Map): number {
    const was = this.map;
    this.map = map;
    if (was && !this.fits) this.camera = { ...this.camera!, x: this.camera!.x + (map.width - was.width) / 2, y: this.camera!.y + (map.height - was.height) / 2 };
    return this.rest(map);
  }
  pan(dx: number, dy: number): number {
    this.fits = false;
    this.camera = { ...this.camera!, x: this.camera!.x + dx, y: this.camera!.y + dy };
    return this.rest(this.map!);
  }
}

test("the turn card, the fitted map and the pane by its thing come to rest within two steps, at every size, for every pane, as the window or the side panel changes and the map is panned, and hardly ever makes more way than it needs", () => {
  let most = 0;
  let met = 0;
  let rests = 0;
  let wasted = 0;
  for (const [name, kind] of Object.entries(KINDS)) {
    for (const side of ["left", "right"] as const) {
      for (const open of [210, 407]) {
        for (const zoom of [1, 1.3]) {
          const card = { side, open };
          const room = new Room(kind, card);
          const rested = (what: string, steps: number) => {
            assert.ok(steps <= 2, `${name}, the card ${side}, ${open} tall, at ${zoom}, ${what}: ${steps} steps`);
            most = Math.max(most, steps);
            if (room.fit !== "open") met++;
          };
          const at = (width: number, height: number, panel: number) => {
            const map = { width: width - panel * zoom, height, zoom };
            const what = `${width} x ${height}, the panel ${panel}`;
            rested(what, room.resize(map));
            rests++;
            if (room.wastes()) wasted++;
          };
          for (let width = 600; width <= 1600; width += 40) {
            for (let height = 360; height <= 1000; height += 40) {
              const panel = width / zoom >= 900 ? 360 : 0;
              room.fits = true;
              at(width, height, panel);
              if (panel) for (const dragged of [0, 300, 440, 560, 0, panel]) at(width, height, dragged);
              // There and back.
              at(1440, 900, 360);
              at(width, height, panel);
              for (const [dx, dy] of [[-200, 0], [400, 60], [-200, -60]] as const) rested(`${width} x ${height}, panned`, room.pan(dx, dy));
            }
          }
        }
      }
    }
  }
  assert.ok(met > 1000 && most === 2, `it saw the card make way ${met} times, ${most} steps at most`);
  // A card that goes from open to out of sight at once may have had room for its row by the camera's next fit, and one drawn folded as the map changed may have had room to open.
  assert.ok(wasted < rests / 80, `it made more way than it needed ${wasted} times of ${rests}`);
});

test("the card makes more way for a pane and never less, and starts anew with the next one", () => {
  let way = madeWay(null, "a", "open");
  for (const [now, fit] of [["folded", "folded"], ["open", "folded"], ["hidden", "hidden"], ["folded", "hidden"]] as const) {
    way = madeWay(way, "a", now);
    assert.equal(way?.fit, fit);
  }
  assert.equal(madeWay(way, "a", "open"), way, "nothing new to draw");
  assert.deepEqual(madeWay(way, "b", "folded"), { of: "b", fit: "folded" });
  assert.equal(madeWay(way, null, "open"), null);
});

test("as the map changes its size, the card is drawn as it was for that pane until the two are judged on the new one", () => {
  const way = madeWay(null, "turn1 pin1 1080 900", "folded");
  assert.equal(drawnBeside(way, "turn1 pin1"), "folded", "whatever map the pane stands on by now");
  assert.equal(drawnBeside(madeWay(way, "turn1 pin1 1000 900", "open"), "turn1 pin1"), "open", "judged anew, with room for both");
  for (const over of ["turn2 pin1", "turn1 pin2", null]) assert.equal(drawnBeside(way, over), "open", `${over}`);
});
