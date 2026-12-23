import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { measureMapToasts, placeRoomToasts, toastStartTop } from "./toastPlacement.ts";
import { columnFacts, EDGE, hangBox, NO_TOAST_PLACES, shareLane, SUMMARY_ROW, type Box, type ColumnFacts, type Lane, type ToastPlaces } from "../canvas/barDock.ts";
import { turnFitBy, type TurnFit } from "../features/encounter/turnFold.ts";

const { alertColumnTop, heldAfter } = await import("../features/encounter/InitiativeStrip.tsx");

/**
 * The alerts column, the token bar's lane and the toasts each measure the
 * others: a toast at the notices' top pushes the column down, a column with
 * no room folds into its row, and a toast goes under the cards where they
 * leave it room. Each one's change draws the others again at once, so a rule
 * that undoes another's answer never ends, and React stops the room
 * ("Something went wrong in the room."). Here the real rules answer each
 * other, in either order, until nothing changes.
 */

type ToastBox = { id: number; height: number; button: boolean; recent: boolean };
type Card = { id: string; kind: string; height: number };
type Screen = { height: number; top: number; bottom: number; /** The bar's room beside the lane and its height, or null with no bar in the lane. */ bar: { beside: number; height: number } | null };

type Order = "column" | "toasts" | "together";

const GAP = 8;

class Room {
  screen: Screen;
  cards: Card[] = [];
  toasts: ToastBox[] = [];
  cardCame = false;
  /** The foot of a lasting notice, and whether it came moments ago. */
  lasting: number | null = null;
  noticeCame = false;
  // What each part publishes, as the dock store holds it.
  mapToasts: ReturnType<typeof measureMapToasts>["mapBox"] = null;
  column: ColumnFacts | null = null;
  lane: Lane = "none";
  barBox: Box | null = null;
  cramped = false;
  waits = false;
  // What the column keeps to itself.
  held: ReturnType<typeof heldAfter> = null;
  firstHeight = 0;
  turnFit: TurnFit = "open";
  turnOpen = 0;
  top: number | null = null;
  // What the toasts keep to themselves.
  placed: ToastPlaces = NO_TOAST_PLACES;
  mapFoot: number | null = null;
  measured: ReturnType<typeof measureMapToasts>["measured"] = null;

  constructor(screen: Screen) {
    this.screen = screen;
  }

  get laneTop(): number {
    return this.screen.top + EDGE;
  }

  /** The cards folded into the column's row, for the bar or for want of room. */
  get row(): boolean {
    return this.lane === "summary" || this.cramped;
  }

  drawBar(): void {
    const { bar, height, bottom } = this.screen;
    if (bar === null) return;
    const laneBottom = height - bottom;
    const { lane, hang } = shareLane({
      hang: { left: 600, width: 304, anchor: "bottom", at: laneBottom, room: laneBottom - this.laneTop }, laneTop: this.laneTop, laneHeight: laneBottom - this.laneTop,
      column: this.column, laneLeft: 592, besideRoom: bar.beside, content: bar.height,
    });
    this.lane = lane;
    this.barBox = lane === "beside" ? null : hangBox(hang, Math.min(bar.height, hang.room));
  }

  drawColumn(): void {
    const { screen } = this;
    const waiting = this.cards.length > 0 ? {} : null;
    const turn = this.cards.find((c) => c.kind === "turn");
    const turnHidden = this.turnFit === "hidden";
    const column = alertColumnTop({
      chrome: { top: screen.top, bottom: screen.bottom }, alerts: this.cards, rolls: null, turnHidden, folded: false, forFootCard: false, forPane: false, overlay: false,
      laneRow: this.lane === "summary" ? "bar" : null, barSummary: waiting, asked: null, roomSummary: waiting, firstHeight: this.firstHeight, height: screen.height, noticesSpanning: true, zoom: 1,
      lasting: this.lasting, mapToasts: this.mapToasts, held: this.held,
    });
    const top = column.colTop!;
    this.held = heldAfter(column);
    this.top = top;
    this.waits = column.waits;
    const forRoom = waiting !== null && this.firstHeight > 0 && screen.height - screen.top - screen.bottom - (top - column.laneTop!) < EDGE + this.firstHeight;
    this.cramped = forRoom;
    const shows = !forRoom && this.lane !== "summary";
    const heights = this.cards.filter((c) => c.kind !== "turn" || !turnHidden).map((c) => (c.kind === "turn" && this.turnFit === "folded" ? SUMMARY_ROW : c.height));
    const content = heights.reduce((sum, h) => sum + h, 0) + GAP * Math.max(0, heights.length - 1);
    if (forRoom && this.lane !== "summary") this.column = { top, content: SUMMARY_ROW, first: SUMMARY_ROW };
    else {
      const first = this.cards.find((c) => c.kind !== "turn")?.height ?? 0;
      if (shows) this.firstHeight = first;
      this.column = columnFacts(this.column, { top, measured: shows ? { content, first, cover: content } : null });
    }
    if (!turn || !shows) return;
    if (this.turnFit === "open") this.turnOpen = turn.height;
    const above = content - (turnHidden ? 0 : heights.at(-1)!);
    this.turnFit = turnFitBy({ top: top + above, alone: above === 0, open: this.turnOpen, bar: this.barBox });
  }

  drawToasts(): void {
    const { screen } = this;
    const ids = this.toasts.map((t) => t.id);
    const low = toastStartTop({ spanning: true, column: this.column, cards: this.cards.length > 0 && !this.row, optionsTop: screen.height - screen.bottom, sheetFloor: null });
    this.placed = placeRoomToasts({
      was: this.placed, ids, recent: new Set(this.toasts.filter((t) => t.recent).map((t) => t.id)), spanning: true, restFloor: null, floorWas: null, layerFoot: null, pushed: this.noticeCame ? this.lasting : null, measured: this.measured, zoom: 1,
      pane: null, paneStands: false, low, columnTop: this.column?.top ?? null, layer: true, slot: false, turned: false, mapFoot: this.mapFoot, overBar: undefined,
      buttons: new Set(this.toasts.filter((t) => t.button).map((t) => t.id)), cardCame: this.cardCame, cardDrawn: this.cards.length > 0 && !this.row, cardsWait: this.waits, shown: new Set(ids),
    });
    const overMap = this.toasts.filter((t) => this.placed.places.get(t.id) === "map");
    const boxes = new Map<number, { top: number; bottom: number }>();
    const from = Math.max(this.laneTop, (this.lasting ?? 0) + GAP);
    let at = from;
    for (const t of overMap) {
      boxes.set(t.id, { top: at, bottom: at + t.height });
      at += t.height + GAP;
    }
    const now = measureMapToasts({ notices: { getBoundingClientRect: () => ({ top: from, bottom: Math.max(from, at - GAP) }) }, overMap, boxOf: (id) => boxes.get(id), awaitCard: this.placed.awaitCard, zoom: 1, spanning: true, wasMap: this.mapToasts });
    this.mapFoot = now.mapFoot;
    this.measured = now.measured;
    if (now.changed) this.mapToasts = now.mapBox;
  }

  /** What stands on the screen now. */
  get drawn(): string {
    return JSON.stringify({ top: this.top, lane: this.lane, bar: this.barBox, cramped: this.cramped, turn: this.turnFit, column: this.column, map: this.mapToasts, places: [...this.placed.places], waits: [...this.placed.awaitCard], stays: [...this.placed.stays], held: this.held });
  }

  /** One pass: one after the other, or all in one commit, where each reads what the others published before it. */
  draw(order: Order): void {
    if (order === "together") {
      const { column, lane, barBox, cramped, waits } = this;
      this.drawBar();
      const next = { lane: this.lane, barBox: this.barBox };
      Object.assign(this, { lane, barBox });
      const map = this.mapToasts;
      this.drawToasts();
      const nextMap = this.mapToasts;
      Object.assign(this, { column, lane, cramped, mapToasts: map });
      this.drawColumn();
      Object.assign(this, next, { mapToasts: nextMap });
      return;
    }
    this.drawBar();
    if (order === "column") this.drawColumn();
    this.drawToasts();
    if (order === "toasts") this.drawColumn();
  }

  /**
   * Draws until nothing changes. Returns how many passes changed something,
   * and how often the column's top and the toast that moved most moved.
   */
  settle(order: () => Order, label: string): { passes: number; tops: number; places: number } {
    const seen: string[] = [];
    const moved = new Map<number, number>();
    let tops = 0;
    for (let passes = 0; passes < 40; passes++) {
      const { drawn, top, placed } = this;
      this.draw(order());
      if (this.drawn === drawn) return { passes, tops, places: Math.max(0, ...moved.values()) };
      if (this.top !== top) tops++;
      for (const [id, place] of this.placed.places) if (placed.places.has(id) && JSON.stringify(placed.places.get(id)) !== JSON.stringify(place)) moved.set(id, (moved.get(id) ?? 0) + 1);
      seen.push(this.drawn);
    }
    assert.fail(`${label}: never comes to rest: ${seen.slice(-3).join("\n")}`);
  }
}

const ORDERS: readonly Order[] = ["column", "toasts", "together"];

function numbers(seed: number): { next(): number; between(from: number, to: number): number; one<T>(of: readonly T[]): T } {
  let at = seed;
  const next = () => ((at = (at * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  return { next, between: (from, to) => from + Math.floor(next() * (to - from + 1)), one: (of) => of[Math.floor(next() * of.length)]! };
}

describe("the alerts column, the token bar's lane and the toasts come to rest", () => {
  test("through a fight's cards, toasts and notices coming and going, at every screen height, with the column and each toast moved twice at most", () => {
    const { next, between, one } = numbers(185);
    for (let run = 0; run < 20000; run++) {
      const fixed = one([...ORDERS, null]);
      const order = () => fixed ?? one(ORDERS);
      const room = new Room({ height: between(240, 900), top: one([52, 104]), bottom: between(60, 116), bar: next() < 0.4 ? null : { beside: one([0, 120, 400]), height: between(120, 420) } });
      let id = 0;
      const trail: string[] = [];
      for (let event = 0; event < 12; event++) {
        const kind = one(["card", "card", "turn", "toast", "toast", "age", "card goes", "toast goes", "bar grows", "notice", "notice goes"] as const);
        room.cardCame = kind === "card" || kind === "turn";
        room.noticeCame = kind === "notice";
        if (kind === "card") room.cards = [{ id: `c${++id}`, kind: one(["deathSave", "notice"]), height: between(44, 260) }, ...room.cards];
        else if (kind === "turn") Object.assign(room, { cards: [...room.cards.filter((c) => c.kind !== "turn"), { id: `t${++id}`, kind: "turn", height: between(80, 320) }], turnFit: "open", turnOpen: 0 });
        else if (kind === "toast") room.toasts = [...room.toasts, { id: ++id, height: between(44, 110), button: next() < 0.3, recent: true }];
        else if (kind === "age") room.toasts = room.toasts.map((t) => ({ ...t, recent: false }));
        else if (kind === "card goes") room.cards = room.cards.slice(1);
        else if (kind === "toast goes") room.toasts = room.toasts.slice(1);
        else if (kind === "notice") room.lasting = room.laneTop + between(44, 120);
        else if (kind === "notice goes") room.lasting = null;
        else if (room.screen.bar !== null) room.screen.bar.height = between(120, 420);
        if (kind === "card" || kind === "card goes") room.firstHeight = 0;
        trail.push(kind);
        const label = `run ${run}, ${JSON.stringify(room.screen)}, ${fixed ?? "mixed"}: ${trail.join(", ")}`;
        const { passes, tops, places } = room.settle(order, label);
        assert.ok(passes <= 8, `${label}: ${passes} passes`);
        // A lasting notice pushes both, one after the other, so it alone may cost a third move.
        const most = kind === "notice" ? 3 : 2;
        assert.ok(tops <= most && places <= most, `${label}: the column moved ${tops} times and a toast ${places}`);
      }
    }
  });
});
