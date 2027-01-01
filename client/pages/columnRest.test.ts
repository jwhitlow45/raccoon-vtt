import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { lowerFloor, measureMapToasts, phoneToastRoom, placeRoomToasts, rowFootOf, toastStartTop } from "./toastPlacement.ts";
import { columnFacts, DEFAULT_SPOT, EDGE, expandedRoom, freeArea, hangBox, NO_SIDES, NO_TOAST_PLACES, placeBar, restFloor, shareLane, SUMMARY_ROW, TOAST_MIN, toastsOverBars, type Box, type ColumnFacts, type Lane, type ToastPlace, type ToastPlaces } from "../canvas/barDock.ts";
import { turnFitBy, type TurnFit } from "../features/encounter/turnFold.ts";

const { alertColumnTop, heldAfter } = await import("../features/encounter/FightAlerts.tsx");

/**
 * The alerts column, the token bar's lane and the toasts each measure the
 * others: a toast at the notices' top pushes the column down, a column with
 * no room folds into its row, and a toast goes under the cards where they
 * leave it room. Each one's change draws the others again at once, so a rule
 * that undoes another's answer never ends, and React stops the room
 * ("Something went wrong in the room."). Here the real rules answer each
 * other, in either order, until nothing changes. An upright phone's token
 * bar and a roll request stand at the foot, where they end the toasts' room.
 */

type ToastBox = { id: number; height: number; button: boolean; at: number };
type Card = { id: string; kind: string; height: number };
type Screen = { height: number; top: number; bottom: number; /** The bar's room beside the lane and its height, or null with no bar in the lane. */ bar: { beside: number; height: number } | null; /** An upright phone's token bar, resting or expanded over so much content. */ span?: { expanded: boolean; content: number } | null; /** The height of a roll request at the foot. */ rollCard?: number | null; /** A roll request the screen is too short for, which a row in the column stands for. */ requestFolds?: boolean };

type Order = "column" | "toasts" | "together";

const GAP = 8;
/** How long a card, a toast or a notice counts as new (RoomToasts.tsx CARD_MS). */
const NEW_MS = 600;

class Room {
  screen: Screen;
  cards: Card[] = [];
  toasts: ToastBox[] = [];
  /** The foot of a lasting notice. */
  lasting: number | null = null;
  /** The page's clock. A room comes to rest within one moment of it. */
  now = 0;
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
  noticeSeen = { foot: null as number | null, at: -Infinity };
  mapFoot: number | null = null;
  measured: ReturnType<typeof measureMapToasts>["measured"] = null;
  stood: ReadonlyMap<number, ToastPlace | "row"> = new Map();
  floorWas: number | null = null;
  layerFoot: number | null = null;
  /** Where the stack at the notices' top ends as drawn, or null with none there. */
  stackFoot: number | null = null;

  constructor(screen: Screen) {
    this.screen = screen;
  }

  get laneTop(): number {
    return this.screen.top + EDGE;
  }

  /** The cards folded into the column's row, for the bar, for want of room or for a folded request. */
  get row(): boolean {
    return this.lane === "summary" || this.cramped || this.screen.requestFolds === true;
  }

  /** Whether the column has anything to show, a folded request included. */
  get waiting(): boolean {
    return this.cards.length > 0 || this.screen.requestFolds === true;
  }

  /** The foot of the row that stands for the cards, as Room gives it to the toasts. */
  get rowFoot(): number | null {
    return rowFootOf({ floor: this.floor, request: this.screen.requestFolds === true, stands: this.waiting && this.row, column: this.column, laneTop: this.laneTop, lasting: this.lasting, room: Math.min(this.screen.height - this.screen.bottom, this.floor ?? Infinity) });
  }

  /** Where the drawn cards end, or their row, as Room gives it to the toasts. */
  get cardsFoot(): number | null {
    return this.cards.length > 0 && !this.row && this.column?.cover ? this.column.top + this.column.cover : this.rowFoot;
  }

  /** The foot of the toasts' room over what is open, or null with nothing there. */
  get floor(): number | null {
    const { height, bottom, span, rollCard } = this.screen;
    const open = phoneToastRoom({
      mode: "none", height, toolbar: bottom, controls: bottom, sheetHeight: 0, tall: false, keyboard: null, safeTop: 0, sideWidth: 0, mapWidth: 390, bar: null,
      openBar: span?.expanded ? (this.barBox?.top ?? null) : null, rollCard: rollCard ? height - bottom - rollCard : null,
    });
    return lowerFloor(span && !span.expanded && this.barBox ? restFloor(this.barBox.top) : null, open.floor);
  }

  drawBar(): void {
    const { bar, height, bottom, span, top, rollCard } = this.screen;
    if (span) {
      const layout = { width: 390, height };
      const chrome = { top, bottom, controls: bottom, toolbar: bottom, safe: NO_SIDES, sheet: 0 };
      const foot = rollCard ?? 0;
      const expandedHeight = span.expanded ? expandedRoom({ layout, free: freeArea(layout, chrome, foot), column: this.column, content: span.content }) : null;
      const placed = placeBar({ layout, viewport: layout, chrome, foot, spot: DEFAULT_SPOT, height: span.content, column: this.column, heldMode: "span", cardAt: rollCard ? "foot" : null, state: span.expanded ? "expanded" : "rest", expandedHeight })!;
      this.lane = placed.lane;
      this.barBox = hangBox(placed.hang, placed.hang.room);
      return;
    }
    if (bar === null) {
      this.lane = "none";
      this.barBox = null;
      return;
    }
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
    const waiting = this.waiting ? {} : null;
    const forFootCard = screen.requestFolds === true;
    const turn = this.cards.find((c) => c.kind === "turn");
    const turnHidden = this.turnFit === "hidden";
    const column = alertColumnTop({
      chrome: { top: screen.top, bottom: screen.bottom }, alerts: this.cards, rolls: null, turnHidden, folded: false, forFootCard, forPane: false, overlay: false,
      laneRow: this.lane === "summary" ? "bar" : null, barSummary: waiting, asked: null, roomSummary: waiting, firstHeight: this.firstHeight, height: screen.height, noticesSpanning: true, zoom: 1,
      lasting: this.lasting, mapToasts: this.mapToasts, held: this.held,
    });
    const top = column.colTop!;
    this.held = heldAfter(column);
    this.top = top;
    this.waits = column.waits;
    const forRoom = !forFootCard && waiting !== null && this.firstHeight > 0 && screen.height - screen.top - screen.bottom - (top - column.laneTop!) < EDGE + this.firstHeight;
    this.cramped = forRoom;
    const shows = !forRoom && !forFootCard && this.lane !== "summary";
    const heights = this.cards.filter((c) => c.kind !== "turn" || !turnHidden).map((c) => (c.kind === "turn" && this.turnFit === "folded" ? SUMMARY_ROW : c.height));
    const content = heights.reduce((sum, h) => sum + h, 0) + GAP * Math.max(0, heights.length - 1);
    if ((forRoom || forFootCard) && this.lane !== "summary") this.column = { top, content: SUMMARY_ROW, first: SUMMARY_ROW };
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
    const { screen, now } = this;
    if (this.noticeSeen.foot !== this.lasting) this.noticeSeen = { foot: this.lasting, at: (this.lasting ?? 0) > (this.noticeSeen.foot ?? 0) ? now : -Infinity };
    const ids = this.toasts.map((t) => t.id);
    const { floor, cardsFoot } = this;
    const low = toastStartTop({ spanning: true, column: this.column, cards: this.cards.length > 0 && !this.row, rowFoot: this.rowFoot, optionsTop: screen.height - screen.bottom, openFloor: floor });
    const from = Math.max(this.laneTop, (this.lasting ?? 0) + GAP);
    const row = toastsOverBars({ floor, top: from, cards: cardsFoot !== null, low });
    const recent = new Set(this.toasts.filter((t) => now - t.at < NEW_MS).map((t) => t.id));
    this.placed = placeRoomToasts({
      was: this.placed, ids, recent, spanning: true, restFloor: floor, floorWas: this.floorWas, layerFoot: this.layerFoot, pushed: now - this.noticeSeen.at < NEW_MS ? this.lasting : null, measured: this.measured, zoom: 1,
      pane: null, paneStands: false, low, columnTop: this.column?.top ?? null, layer: true, slot: false, turned: false, mapFoot: this.mapFoot, fromRow: [...this.stood.values()].includes("row") && !row,
      buttons: new Set(this.toasts.filter((t) => t.button).map((t) => t.id)), cardsFoot, requestRow: screen.requestFolds === true, cardsWait: this.waits, shown: new Set(ids),
    });
    this.floorWas = floor;
    this.stood = row ? new Map(ids.slice(-1).map((id) => [id, "row"])) : new Map(this.placed.places);
    const overMap = row ? [] : this.toasts.filter((t) => this.placed.places.get(t.id) === "map");
    const inLayer = row ? [] : this.toasts.filter((t) => typeof this.placed.places.get(t.id) === "object");
    // A stack past its room scrolls in it, one touch target high at least.
    const cut = (top: number, foot: number) => (floor === null ? foot : Math.min(foot, Math.max(floor, top + TOAST_MIN)));
    const boxes = new Map<number, { top: number; bottom: number }>();
    let at = from;
    for (const t of overMap) {
      boxes.set(t.id, { top: at, bottom: at + t.height });
      at += t.height + GAP;
    }
    const drawn = measureMapToasts({ notices: { getBoundingClientRect: () => ({ top: from, bottom: cut(from, Math.max(from, at - GAP)) }) }, overMap, boxOf: (id) => boxes.get(id), awaitCard: this.placed.awaitCard, zoom: 1, spanning: floor === null, wasMap: this.mapToasts });
    this.stackFoot = overMap.length > 0 ? cut(from, at - GAP) : null;
    this.mapFoot = drawn.mapFoot;
    this.measured = drawn.measured;
    if (drawn.changed) this.mapToasts = drawn.mapBox;
    const layer = inLayer.length > 0 ? this.placed.places.get(inLayer[0]!.id) : undefined;
    this.layerFoot = typeof layer === "object" ? cut(layer.low, layer.low + inLayer.reduce((sum, t) => sum + t.height + GAP, -GAP)) : null;
  }

  /** What stands on the screen now. */
  get drawn(): string {
    return JSON.stringify({ top: this.top, lane: this.lane, bar: this.barBox, cramped: this.cramped, turn: this.turnFit, column: this.column, map: this.mapToasts, places: [...this.placed.places], waits: [...this.placed.awaitCard], stays: [...this.placed.stays], held: this.held, stood: [...this.stood], layerFoot: this.layerFoot });
  }

  /** One pass: one after the other, or all in one commit, where each reads what the others published before it. */
  draw(order: Order): void {
    if (order === "together") {
      const { column, lane, barBox, cramped } = this;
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

  /** What lies over a toast, or under it, which nothing may at rest: the column's drawn cards, a lasting notice, or what is open at the foot. */
  get covered(): string[] {
    const { column, cardsFoot, lasting, stackFoot, floor } = this;
    const past = floor === null ? [] : [stackFoot, this.layerFoot].flatMap((foot) => (foot !== null && foot > floor + 0.5 ? [`a stack down to ${foot} past the room's foot at ${floor}`] : []));
    return [...past, ...[...this.stood].flatMap(([id, place]) => {
      if (typeof place === "object") return [cardsFoot, lasting].flatMap((foot) => (foot !== null && place.low < foot + EDGE - 0.5 ? [`toast ${id} at ${place.low} under what ends at ${foot}`] : []));
      const from = column?.top ?? this.laneTop;
      return place === "map" && cardsFoot !== null && (stackFoot ?? 0) > from + 0.5 ? [`toast ${id} in a stack down to ${stackFoot} over cards from ${from}`] : [];
    })];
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
      const { drawn, top, stood } = this;
      this.draw(order());
      if (this.drawn === drawn) return { passes, tops, places: Math.max(0, ...moved.values()) };
      if (this.top !== top) tops++;
      for (const [id, place] of this.stood) if (stood.has(id) && JSON.stringify(stood.get(id)) !== JSON.stringify(place)) moved.set(id, (moved.get(id) ?? 0) + 1);
      seen.push(this.drawn);
    }
    assert.fail(`${label}: never comes to rest: ${seen.slice(-3).join("\n")}`);
  }
}

/** The most one event moves anything before all of it rests. */
const MOST = { passes: 10, tops: 4, places: 3 };
/** With the token bar too, whose column folds and unfolds before it rests. All of it is before the page paints. */
const MOST_OPEN = { passes: 12, tops: 4, places: 5 };

const ORDERS: readonly Order[] = ["column", "toasts", "together"];

function numbers(seed: number): { next(): number; between(from: number, to: number): number; one<T>(of: readonly T[]): T } {
  let at = seed;
  const next = () => ((at = (at * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  return { next, between: (from, to) => from + Math.floor(next() * (to - from + 1)), one: (of) => of[Math.floor(next() * of.length)]! };
}

describe("the alerts column, the token bar's lane and the toasts come to rest", () => {
  test("a card that comes moments after a notice, beside a token window, with a plain toast over one with a button", () => {
    for (const order of ORDERS) for (const beside of [200, 222, 260]) for (let height = 420; height <= 700; height += 4) for (const card of [110, 150, 200]) {
      const room = new Room({ height, top: 52, bottom: 60, bar: { beside, height: 300 } });
      const label = `${order}, ${beside} px beside, ${height} px tall, a card of ${card} px`;
      const settle = () => {
        room.settle(() => order, label);
        assert.deepEqual(room.covered, [], label);
      };
      room.toasts = [{ id: 1, height: 44, button: false, at: 0 }, { id: 2, height: 44, button: true, at: 0 }];
      settle();
      room.now = 5_000;
      room.lasting = room.laneTop + 44;
      settle();
      room.now += 300;
      room.cards = [{ id: "a", kind: "notice", height: card }];
      settle();
    }
  });

  test("the next turn's taller card takes the toasts under the last one down with it, one with a button too", () => {
    for (const order of ORDERS) for (const button of [false, true]) for (let height = 320; height <= 900; height += 4) {
      const room = new Room({ height, top: 52, bottom: 60, bar: null });
      const label = `${order}, ${height} px tall, ${button ? "a button" : "no button"}`;
      room.cards = [{ id: "a", kind: "turn", height: 64 }];
      room.settle(() => order, label);
      room.now = 5_000;
      room.toasts = [{ id: 1, height: 44, button, at: room.now }];
      room.settle(() => order, label);
      room.now += 5_000;
      room.cards = [{ id: "b", kind: "turn", height: 172 }];
      room.settle(() => order, label);
      assert.deepEqual(room.covered, [], label);
    }
  });

  test("on an upright phone with the token bar or a roll request open, no toast lies over them or under a card, and one that comes moves neither", () => {
    for (const seed of [94, 3, 58, 2_024]) {
      const { next, between, one } = numbers(seed);
      for (let run = 0; run < 2_000; run++) {
        const fixed = one([...ORDERS, null]);
        const order = () => fixed ?? one(ORDERS);
        const screen: Screen = { height: between(400, 900), top: one([52, 104]), bottom: between(60, 116), bar: null, span: null, rollCard: null };
        const room = new Room(screen);
        let id = 0;
        const trail: string[] = [];
        for (let event = 0; event < 12; event++) {
          const kind = one(["bar opens", "bar expands", "bar rests", "bar closes", "request comes", "request goes", "card", "card grows", "card goes", "turn", "toast", "toast", "toast goes", "notice", "notice goes"] as const);
          const wait = one([0, 200, 5_000]);
          room.now += wait;
          const before = { top: room.top, bar: room.barBox?.top, cards: room.cardsFoot };
          if (kind === "bar opens") screen.span = { expanded: false, content: between(120, 700) };
          else if (kind === "bar expands") screen.span = { expanded: true, content: between(200, 700) };
          else if (kind === "bar rests") screen.span = screen.span && { ...screen.span, expanded: false };
          else if (kind === "bar closes") screen.span = null;
          else if (kind === "request comes") screen.rollCard = between(140, Math.round(screen.height * 0.7));
          else if (kind === "request goes") screen.rollCard = null;
          else if (kind === "card") room.cards = [{ id: `c${++id}`, kind: one(["deathSave", "notice"]), height: between(44, 260) }, ...room.cards];
          else if (kind === "turn") Object.assign(room, { cards: [...room.cards.filter((c) => c.kind !== "turn"), { id: `t${++id}`, kind: "turn", height: between(80, 320) }], turnFit: "open", turnOpen: 0 });
          else if (kind === "card grows") room.cards = room.cards.map((c, i) => (i === 0 ? { ...c, height: c.height + between(20, 160) } : c));
          else if (kind === "card goes") room.cards = room.cards.slice(1);
          else if (kind === "toast") room.toasts = [...room.toasts, { id: ++id, height: between(44, 110), button: next() < 0.3, at: room.now }];
          else if (kind === "toast goes") room.toasts = room.toasts.slice(1);
          else if (kind === "notice") room.lasting = room.laneTop + between(44, 90);
          else room.lasting = null;
          if (kind === "card" || kind === "card goes") room.firstHeight = 0;
          trail.push(`${kind} after ${wait}`);
          const label = `seed ${seed}, run ${run}, ${JSON.stringify(screen)}, ${fixed ?? "mixed"}: ${trail.join(", ")}`;
          const { passes, tops, places } = room.settle(order, label);
          assert.ok(passes <= MOST_OPEN.passes && tops <= MOST_OPEN.tops && places <= MOST_OPEN.places, `${label}: ${passes} passes, the column moved ${tops} times and a toast ${places}`);
          assert.deepEqual(room.covered, [], label);
          if (kind === "toast" && room.floor !== null && before.cards !== null) assert.deepEqual({ top: room.top, bar: room.barBox?.top, cards: room.cardsFoot }, before, `${label}: the toast moved a card or the bar`);
        }
      }
    }
  });

  test("a toast and a row that stands for a folded roll request keep the toast under the row at its usual place, whichever comes first and whatever else waits", () => {
    let under = 0;
    let first = 0;
    for (const seed of [11, 320, 1_225]) {
      const { next, between, one } = numbers(seed);
      for (let run = 0; run < 2_000; run++) {
        const fixed = one([...ORDERS, null]);
        const order = () => fixed ?? one(ORDERS);
        const screen: Screen = { height: between(300, 900), top: one([52, 104]), bottom: between(60, 116), bar: null, span: null, requestFolds: false };
        const room = new Room(screen);
        let id = 0;
        const trail: string[] = [];
        for (let event = 0; event < 12; event++) {
          const kind = one(["request folds", "request folds", "request goes", "card", "card goes", "turn", "toast", "toast", "toast goes", "notice", "notice goes"] as const);
          const wait = one([0, 200, 5_000]);
          room.now += wait;
          const before = { top: room.top, empty: room.toasts.length === 0, folds: screen.requestFolds, row: room.rowFoot, above: [...room.stood.values()].includes("map") };
          if (kind === "request folds") screen.requestFolds = true;
          else if (kind === "request goes") screen.requestFolds = false;
          else if (kind === "card") room.cards = [{ id: `c${++id}`, kind: one(["deathSave", "notice"]), height: between(44, 260) }, ...room.cards];
          else if (kind === "turn") Object.assign(room, { cards: [...room.cards.filter((c) => c.kind !== "turn"), { id: `t${++id}`, kind: "turn", height: between(80, 320) }], turnFit: "open", turnOpen: 0 });
          else if (kind === "card goes") room.cards = room.cards.slice(1);
          else if (kind === "toast") room.toasts = [...room.toasts, { id: ++id, height: between(44, 140), button: next() < 0.6, at: room.now }];
          else if (kind === "toast goes") room.toasts = room.toasts.slice(1);
          else if (kind === "notice") room.lasting = room.laneTop + between(44, 90);
          else room.lasting = null;
          if (kind === "card" || kind === "card goes") room.firstHeight = 0;
          trail.push(`${kind} after ${wait}`);
          const label = `seed ${seed}, run ${run}, ${JSON.stringify(screen)}, ${fixed ?? "mixed"}: ${trail.join(", ")}`;
          const { passes, tops, places } = room.settle(order, label);
          assert.ok(passes <= MOST_OPEN.passes && tops <= MOST_OPEN.tops && places <= MOST_OPEN.places, `${label}: ${passes} passes, the column moved ${tops} times and a toast ${places}`);
          assert.deepEqual(room.covered, [], label);
          const usual = Math.max(room.laneTop, (room.lasting ?? 0) + EDGE) + SUMMARY_ROW;
          if (kind === "request folds" && !before.folds && before.above && screen.height - screen.bottom - usual - EDGE >= TOAST_MIN) {
            first++;
            assert.equal(room.top, usual - SUMMARY_ROW, `${label}: the toasts that stood first hold the row off its place`);
            assert.ok([...room.stood.values()].every((place) => typeof place === "object" && place.low >= usual + EDGE), `${label}: a toast that stood first is not under the row`);
          }
          if (kind !== "toast" || !before.folds || !before.empty) continue;
          const row = before.row!;
          // Without room for one under the row it keeps the notices' top, as over cards.
          if (screen.height - screen.bottom - row - EDGE < TOAST_MIN) continue;
          under++;
          assert.equal(room.top, before.top, `${label}: the toast moved the row`);
          assert.deepEqual([...room.stood.values()], [{ low: row + EDGE, column: true }], `${label}: under the row`);
        }
      }
    }
    assert.ok(under > 500 && first > 500, `${under} toasts came under the row, and ${first} rows over toasts`);
  });

  test("through a fight's cards, toasts and notices coming and going, at every screen height, and never with cards over a toast", () => {
    for (const seed of [185, 7, 41, 1009, 52_711]) {
      const { next, between, one } = numbers(seed);
      for (let run = 0; run < 2_000; run++) {
        const fixed = one([...ORDERS, null]);
        const order = () => fixed ?? one(ORDERS);
        const room = new Room({ height: between(240, 900), top: one([52, 104]), bottom: between(60, 116), bar: next() < 0.4 ? null : { beside: one([0, 120, 222, 400]), height: between(120, 420) } });
        let id = 0;
        const trail: string[] = [];
        for (let event = 0; event < 12; event++) {
          const kind = one(["card", "card", "turn", "toast", "toast", "card grows", "card goes", "toast goes", "bar grows", "notice", "notice goes"] as const);
          const wait = one([0, 200, 5_000]);
          room.now += wait;
          if (kind === "card") room.cards = [{ id: `c${++id}`, kind: one(["deathSave", "notice"]), height: between(44, 260) }, ...room.cards];
          else if (kind === "turn") Object.assign(room, { cards: [...room.cards.filter((c) => c.kind !== "turn"), { id: `t${++id}`, kind: "turn", height: between(80, 320) }], turnFit: "open", turnOpen: 0 });
          else if (kind === "card grows") room.cards = room.cards.map((c, i) => (i === 0 ? { ...c, height: c.height + between(20, 160) } : c));
          else if (kind === "toast") room.toasts = [...room.toasts, { id: ++id, height: between(44, 110), button: next() < 0.3, at: room.now }];
          else if (kind === "card goes") room.cards = room.cards.slice(1);
          else if (kind === "toast goes") room.toasts = room.toasts.slice(1);
          else if (kind === "notice") room.lasting = room.laneTop + between(44, 120);
          else if (kind === "notice goes") room.lasting = null;
          else if (room.screen.bar !== null) room.screen.bar.height = between(120, 420);
          if (kind === "card" || kind === "card goes") room.firstHeight = 0;
          trail.push(`${kind} after ${wait}`);
          const label = `seed ${seed}, run ${run}, ${JSON.stringify(room.screen)}, ${fixed ?? "mixed"}: ${trail.join(", ")}`;
          const { passes, tops, places } = room.settle(order, label);
          assert.ok(passes <= MOST.passes && tops <= MOST.tops && places <= MOST.places, `${label}: ${passes} passes, the column moved ${tops} times and a toast ${places}`);
          assert.deepEqual(room.covered, [], label);
        }
      }
    }
  });
});
