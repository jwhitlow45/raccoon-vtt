import "../../lib/testing/touchDevice.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { EDGE, SUMMARY_ROW, type Box } from "../../canvas/barDock.ts";
import { fitScene, type Board } from "../../canvas/sceneCamera.ts";
import type { Camera, Insets, Size } from "../../lib/camera.ts";
import { TOP_DOWN } from "../../lib/view.ts";
import { panePlacement } from "../builder/labelEdit.ts";
import { wingPlace } from "../builder/wingPanePlacement.ts";
import { lightScreenBox } from "../lights/paneBox.ts";
import { pinScreenBox } from "../pins/rules.ts";
import { trapScreenBox } from "../traps/paneBox.ts";
import { sceneGrid } from "#shared/rules/grid.ts";
import type { LabelBox } from "#shared/rules/labels.ts";
import { madeWay, turnFitBy, type PaneFit, type TurnFit } from "./turnFold.ts";

/*
 * The turn card folds for a map pane, the camera fits the map beside the card
 * as it is drawn, and the pane stands by its thing on the map. The three
 * together have to come to rest (LP126-CARD-1), over the real placement and
 * the real fit.
 */

const TOP = 53;
const FOOT = 62;
const PANEL = 360;
const CARD = 300;
const BOUNDS = { w: 30, h: 20 };
type Side = "left" | "right";
type Window = { width: number; height: number; zoom: number };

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

/** One room's card, pane and camera, as FightAlerts, MapPane and Stage move each other. Sizes are in the interface's px, and the camera's in the page's. */
class Room {
  way: PaneFit | null = null;
  camera: Camera = { x: 0, y: 0, scale: 1 };
  /** Whether the map still stands on its fit, which a pan ends. */
  fits = true;
  private readonly kind: (typeof KINDS)[string];
  private readonly card: { side: Side; open: number };
  constructor(kind: (typeof KINDS)[string], card: { side: Side; open: number }) {
    this.kind = kind;
    this.card = card;
  }
  private pane(view: Size, insets: Insets, zoom: number): Box | null {
    const camera = scaled(this.camera, zoom);
    const place =
      this.kind === "wing"
        ? wingPlace({ scene: {}, area: { x: 2, y: 2, w: 8, h: 8 }, camera, viewport: view, insets, lane: null })
        : panePlacement({ viewport: view, insets, box: this.kind.at(camera), height: this.kind.height, lane: null });
    if (place.kind !== "card") return null;
    return { left: place.left, top: place.top, width: place.width, height: Math.min(this.kind === "wing" ? place.maxHeight : this.kind.height, place.maxHeight) };
  }
  /** Runs until nothing changes, and gives how often the card made way. */
  settle({ width, height, zoom }: Window): number {
    const size = { width: width - (width / zoom >= 900 ? PANEL * zoom : 0), height };
    const view = { width: size.width / zoom, height: height / zoom };
    const insets = { top: TOP, right: 0, bottom: FOOT, left: 0 };
    const left = this.card.side === "right" ? view.width - CARD - EDGE : EDGE;
    const top = TOP + EDGE;
    const board: Board = { size, bounds: BOUNDS, bars: { top: TOP * zoom, right: 0, bottom: FOOT * zoom, left: 0 }, view: TOP_DOWN, ui: zoom, held: null, lift: () => 0, known: () => 0 };
    for (let passes = 0; ; passes++) {
      const fit: TurnFit = this.way?.of === `${width} ${height} ${zoom}` ? this.way.fit : "open";
      const tall = fit === "open" ? Math.min(this.card.open, view.height - FOOT - top) : SUMMARY_ROW;
      if (this.fits) this.camera = fitScene(board, null, fit === "hidden" ? [] : [{ box: { left: left * zoom, top: top * zoom, width: CARD * zoom, height: tall * zoom }, edge: null }]).cam;
      const pane = this.pane(view, insets, zoom);
      const meets = pane && pane.left < left + CARD && pane.left + pane.width > left ? pane : null;
      const next = madeWay(this.way, pane && `${width} ${height} ${zoom}`, turnFitBy({ top, alone: true, open: this.card.open, bar: meets }));
      const now = next?.fit ?? "open";
      this.way = next;
      if (now === fit) return passes;
      assert.ok(passes < 10, "the card, the camera and the pane chase each other");
    }
  }
}

test("the turn card, the fitted map and the pane by its thing come to rest within two steps, at every size, for every pane, as the window changes and the map is panned", () => {
  let most = 0;
  let met = 0;
  for (const [name, kind] of Object.entries(KINDS)) {
    for (const side of ["left", "right"] as const) {
      for (const open of [210, 407]) {
        for (const zoom of [1, 1.3]) {
          const room = new Room(kind, { side, open });
          const at = (width: number, height: number) => {
            const passes = room.settle({ width, height, zoom });
            assert.ok(passes <= 2, `${name}, the card ${side}, ${open} tall, ${width} x ${height} at ${zoom}: ${passes} steps`);
            most = Math.max(most, passes);
            if (passes > 0) met++;
          };
          for (let width = 600; width <= 1600; width += 20) {
            for (let height = 360; height <= 1000; height += 20) {
              room.fits = true;
              at(width, height);
              // A resize there and back, and a pan, each from where the last one left the card.
              at(1440, 900);
              at(width, height);
              room.fits = false;
              for (const [dx, dy] of [[-200, 0], [400, 60], [-200, -60]] as const) {
                room.camera = { ...room.camera, x: room.camera.x + dx, y: room.camera.y + dy };
                at(width, height);
              }
            }
          }
        }
      }
    }
  }
  assert.ok(met > 1000 && most === 2, `it saw the card make way ${met} times, ${most} steps at most`);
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
