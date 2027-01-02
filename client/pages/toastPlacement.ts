import { columnTop, EDGE, inToastLayer, nextToastPlaces, restFloor, SUMMARY_ROW, TOAST_MIN, toastTop, type BarFacts, type ColumnFacts, type ToastEdges, type ToastPlace, type ToastPlaces, type NoticeBox } from "../canvas/barDock.ts";
import { theme } from "../lib/theme.ts";
import type { Toast } from "../state/types.ts";

/** Places portal hosts in display order without remounting their toast contents. */
export function putToastHosts(stack: HTMLElement, hosts: readonly HTMLElement[]): void {
  const focused = stack.ownerDocument.activeElement as HTMLElement | null;
  let movedFocus = false;
  let at: ChildNode | null = stack.firstChild;
  for (const host of hosts) {
    if (host !== at) {
      movedFocus ||= focused !== null && host.contains(focused);
      stack.insertBefore(host, at);
    }
    at = host.nextSibling;
  }
  // insertBefore detaches even a live portal host, which blurs its action.
  if (movedFocus && focused && stack.ownerDocument.activeElement !== focused) focused.focus({ preventScroll: true });
}

/** From how many toasts in one stack "Dismiss all" stands under them. */
const DISMISS_ALL_FROM = 3;

/**
 * Whether "Dismiss all" stands under a stack of `count` toasts whose foot
 * is at `foot`: only where the button and its gap fit above `limit`, what
 * the stack's room ends at, so it never covers a card, a button or an open
 * bar, and never makes the toasts scroll. Tapped away one by one, each next
 * toast comes under the finger and refuses it for a moment (lib/pressAgain.ts).
 */
export function dismissAllFits(a: { count: number; foot: number | null; limit: number | null }): boolean {
  return a.count >= DISMISS_ALL_FROM && a.foot !== null && a.limit !== null && a.foot + EDGE + theme.touch <= a.limit;
}

/** The bottom of map toasts that can keep a new toast from moving under its card. */
export function keptMapFoot(boxes: readonly { id: number; bottom: number }[], awaitCard: ReadonlySet<number>, zoom: number): number | null {
  const kept = boxes.filter((b) => !awaitCard.has(b.id));
  return kept.length ? Math.max(...kept.map((b) => b.bottom)) / zoom : null;
}

/** Visible map toasts block a summary row, but only toasts staying there reserve space above a card. */
export function mapToastBox(boxes: readonly { id: number; top: number; bottom: number }[], awaitCard: ReadonlySet<number>, zoom: number, clip: { top: number; bottom: number }): { top: number; bottom: number; keptBottom: number | null } | null {
  const visible = boxes.map((b) => ({ id: b.id, top: Math.max(b.top, clip.top), bottom: Math.min(b.bottom, clip.bottom) })).filter((b) => b.bottom > b.top);
  if (visible.length === 0) return null;
  return { top: Math.min(...visible.map((b) => b.top)) / zoom, bottom: Math.max(...visible.map((b) => b.bottom)) / zoom, keptBottom: keptMapFoot(visible, awaitCard, zoom) };
}

type Box = { top: number; bottom: number };
type MapToastBox = NonNullable<ReturnType<typeof mapToastBox>>;

/** The key a toast's portal keeps in every form, so React never remounts its buttons when the layout changes form. */
export function toastPortalKey(id: number): string {
  return `toast-${id}`;
}

/** The host a toast's portal draws into, made once per toast and kept, so a focused action survives a move between stacks. */
export function toastHostOf(hosts: Map<number, HTMLElement>, id: number, create: () => HTMLElement): HTMLElement {
  let host = hosts.get(id);
  if (!host) {
    host = create();
    hosts.set(id, host);
  }
  return host;
}

/** Which toasts each stack draws, and which are drawn at all: over a band too short for a stack the newest shows as the one row instead. */
export function toastLists<T extends { id: number }>(a: { overBars: boolean; showing: readonly T[]; places: ReadonlyMap<number, ToastPlace>; inSlot: boolean; rowToast: T | undefined }) {
  const overMap = a.overBars ? [] : a.showing.filter((t) => a.places.get(t.id) === "map");
  const inSheet = a.inSlot ? a.showing.filter((t) => a.places.get(t.id) === "sheet") : [];
  const low = a.overBars ? [] : a.showing.filter((t) => inToastLayer(a.places.get(t.id)));
  const drawn = [...overMap, ...low, ...(a.rowToast ? [a.rowToast] : [])];
  return { overMap, inSheet, low, drawn };
}

/**
 * The toasts still in the sheet when its slot has closed that were drawn
 * there, which are dismissed with it. A toast that waited undrawn behind the
 * slot's one row was never seen, so it is kept and placed as a new toast
 * (`unseenOutOfSheet`, D-261101-390).
 */
export function sheetToastsToDismiss(inSlot: boolean, places: ReadonlyMap<number, ToastPlace>, shown: ReadonlySet<number>): number[] {
  if (inSlot) return [];
  return [...places].flatMap(([id, place]) => (place === "sheet" && shown.has(id) ? [id] : []));
}

/** The places with the sheet's place taken off every toast not drawn yet, once the slot is gone: they are placed as new toasts, over the map. */
function unseenOutOfSheet(was: ToastPlaces, shown: ReadonlySet<number>): ToastPlaces {
  if (![...was.places].some(([id, place]) => place === "sheet" && !shown.has(id))) return was;
  return { ...was, places: new Map([...was.places].filter(([id, place]) => place !== "sheet" || shown.has(id))) };
}

/** The lower of two floors, where either may be unset: what is left above both is the toasts' room. */
export function lowerFloor(a: number | null, b: number | null): number | null {
  return a === null ? b : b === null ? a : Math.min(a, b);
}

/**
 * Settles the hosts after a render. The hosts of toasts that went come out
 * first, so the ones after them are already in order and stay put: moving a
 * host that holds focus would blur it (review FU22B-ASTRA-01).
 */
export function settleToastHosts<T extends { id: number }>(hosts: Map<number, HTMLElement>, drawn: readonly T[], stacks: readonly (readonly [HTMLElement | null, readonly T[]])[]): void {
  const kept = new Set(drawn.map((t) => t.id));
  for (const [id, host] of hosts) {
    if (kept.has(id)) continue;
    host.remove();
    hosts.delete(id);
  }
  for (const [stack, list] of stacks) {
    if (!stack) continue;
    putToastHosts(
      stack,
      list.flatMap((t) => {
        const host = hosts.get(t.id);
        return host ? [host] : [];
      }),
    );
  }
}

/** The box around the lasting notices in chrome px, or null with none. */
export function boxAround(boxes: readonly NoticeBox[]): NoticeBox | null {
  if (boxes.length === 0) return null;
  return { left: Math.min(...boxes.map((b) => b.left)), right: Math.max(...boxes.map((b) => b.right)), bottom: Math.max(...boxes.map((b) => b.bottom)) };
}

export function sameNoticeBox(a: NoticeBox | null, b: NoticeBox | null): boolean {
  return a?.left === b?.left && a?.right === b?.right && a?.bottom === b?.bottom;
}

/** What the lasting notices tell the bar dock. Spanning the map they push the alerts column down, and beside its lane they leave it be, but the bar and the tool's options keep clear either way. */
export function noticesDock(besideLane: boolean, bottom: number | null): { notices: number | null; lasting: number | null; noticesSpanning: boolean } {
  return { notices: besideLane ? null : bottom, lasting: bottom, noticesSpanning: !besideLane };
}

/**
 * Whether the layer's stack takes its place anew because a lasting notice
 * came or grew into it moments ago (LP93-NOTICE-2), where a toast then lay
 * over the notice's OK. It goes under the cards, or under the notice where
 * they leave no room. `pushed` is the notices' foot then. A stack the notice
 * leaves clear goes only as the cards it pushed down reach it (cardsOver).
 */
export function noticePushed(a: { places: ReadonlyMap<number, ToastPlace>; pushed: number | null }): boolean {
  const at = [...a.places.values()].find((p): p is Exclude<ToastPlace, string> => typeof p === "object");
  return at !== undefined && a.pushed !== null && at.low < a.pushed + EDGE;
}

/**
 * Whether the column's drawn cards would stand over the stack under them,
 * or one that a pane left behind, which then takes its place anew: below
 * them, or over the map where they leave no room, and the column clears it
 * there. Whatever brought them down, such as the next turn's taller card, a
 * card that has loaded or a notice above them. A stack with a button goes
 * too, since its button would lie under a card, and takes no press for a
 * moment (RoomToasts.tsx Toasts). One the cards still leave clear stays, for all
 * it may gain a gap. `cardsFoot` is null while the column draws no cards.
 */
export function cardsOver(places: ReadonlyMap<number, ToastPlace>, cardsFoot: number | null): boolean {
  const at = [...places.values()].find((p): p is Exclude<ToastPlace, string> => typeof p === "object");
  return at !== undefined && cardsFoot !== null && cardsFoot + EDGE > at.low + 0.5;
}

/**
 * The toasts' places for this render. A toast with a button can stop being
 * new on the render that brings the first card, so the places wait for that
 * card to clear it before a toast goes below the card.
 */
export function placeRoomToasts(a: {
  was: ToastPlaces;
  ids: readonly number[];
  recent: ReadonlySet<number>;
  spanning: boolean;
  restFloor: number | null;
  /** The foot of the lasting notices where one came or grew moments ago, else null (noticePushed). */
  pushed?: number | null;
  /** The floor of the render before, and the foot of the layer's stack as last drawn. */
  floorWas: number | null;
  layerFoot: number | null;
  measured: { boxes: readonly { id: number; top: number; bottom: number }[]; clip: Box } | null;
  zoom: number;
  pane: number | null;
  paneStands: boolean;
  low: number | null;
  columnTop: number | null;
  layer: boolean;
  slot: boolean;
  turned: boolean;
  mapFoot: number | null;
  /** The render before drew the one row over the top bar's row, and this one draws the stacks again (`fromRow`). */
  fromRow?: boolean;
  /** The toasts with a button. */
  buttons: ReadonlySet<number>;
  /** Where the cards the column draws now end, or the row that stands for them while something is open at the foot, or null with neither. */
  cardsFoot: number | null;
  /** The row stands for a roll request the screen is too short for (barDock.ts footYields). */
  requestRow?: boolean;
  /** Whether the column has any cards, the ones it folds or leaves out included. */
  cardsWait: boolean;
  /** The toasts that have been drawn (`shownAt`), so a toast that only waited in the very short sheet's slot is not lost with it. */
  shown: ReadonlySet<number>;
}): ToastPlaces {
  /*
   * While something is open at the foot, the column clears no toast (RoomToasts.tsx
   * Toasts), so one that stands above it, with a button or without, goes
   * under the cards or their row, or is the one row over the bars where
   * they leave it no room. Nor may one keep the place of a folded roll
   * request's row that comes after it, where it has room under that row
   * (rowFootOf).
   */
  const yields = a.cardsFoot !== null && (a.restFloor !== null || a.requestRow === true);
  // The one row stood nowhere in the stacks, so once it goes every toast takes its place as one that came now. The places from before it could push a card that came meanwhile.
  const seen = a.fromRow === true ? { ...a.was, places: new Map(), awaitCard: new Set<number>(), stays: new Set<number>(), turning: new Set<number>() } : a.slot ? a.was : unseenOutOfSheet(a.was, a.shown);
  const was = yields ? { ...seen, places: new Map([...seen.places].filter(([, place]) => place !== "map")), stays: new Set<number>() } : seen;
  // As something opens at the foot, and each time its top rises, a stack in the layer whose foot as last drawn is lower than the room's new foot takes its place anew (barDock.ts nextToastPlaces `anew`, 3.5).
  const rose = a.restFloor !== null && (a.floorWas === null || a.restFloor < a.floorWas - 0.5);
  const resting = rose && a.layerFoot !== null && a.layerFoot > a.restFloor! ? new Set(a.ids) : undefined;
  const mapBefore = a.spanning && a.measured ? mapToastBox(a.measured.boxes.filter((b) => a.ids.includes(b.id)), new Set([...was.awaitCard].filter((id) => a.recent.has(id) || !a.buttons.has(id))), a.zoom, a.measured.clip) : null;
  const cardSettled = yields || mapBefore?.keptBottom == null || (a.columnTop !== null && a.columnTop + 0.5 >= mapBefore.keptBottom + EDGE);
  const anew = resting ?? (noticePushed({ places: was.places, pushed: a.pushed ?? null }) || cardsOver(was.places, a.cardsFoot) ? new Set(a.ids) : undefined);
  return nextToastPlaces(was, {
    ids: a.ids,
    pane: a.pane,
    paneStands: a.paneStands,
    low: cardSettled ? a.low : null,
    ...(a.columnTop === null ? null : { card: cardSettled ? ("settled" as const) : ("settling" as const) }),
    cardDrawn: a.cardsFoot !== null,
    cardsWait: a.cardsWait,
    layer: a.layer,
    slot: a.slot,
    turned: a.turned,
    mapFoot: a.mapFoot,
    recent: a.recent,
    anew,
    buttons: a.buttons,
  });
}

/**
 * Reads the boxes of the toasts over the map after their hosts are placed.
 * `changed` says whether the clearance the column reads differs from `wasMap`.
 * Do not reserve the waiting toast's temporary map position: it moves below
 * the measured card, and feeding it back into that card would move both again.
 */
export function measureMapToasts(a: {
  notices: { getBoundingClientRect(): Box } | null;
  overMap: readonly { id: number }[];
  boxOf(id: number): Box | undefined;
  awaitCard: ReadonlySet<number>;
  zoom: number;
  spanning: boolean;
  wasMap: MapToastBox | null;
}) {
  const boxes = a.overMap.flatMap((t) => {
    const box = a.boxOf(t.id);
    return box ? [{ id: t.id, top: box.top, bottom: box.bottom }] : [];
  });
  const mapFoot = keptMapFoot(boxes, a.awaitCard, a.zoom);
  const measured = a.notices ? { boxes, clip: a.notices.getBoundingClientRect() } : null;
  const mapBox = a.spanning && measured ? mapToastBox(boxes, a.awaitCard, a.zoom, measured.clip) : null;
  const was = a.wasMap;
  const changed = mapBox === null ? was !== null : was === null || was.top !== mapBox.top || was.bottom !== mapBox.bottom || was.keptBottom !== mapBox.keptBottom;
  return { boxes, mapFoot, measured, mapBox, changed };
}

/**
 * The foot of the room a phone's open sheet leaves the toasts, in the
 * chrome's own px, or null where the sheet sets none (UNDOB-FIN-2). Over a
 * bottom sheet it is a resting strip's rule (barDock.ts restFloor), 60 px
 * above the sheet's top. The sheet's foot stands on the toolbar, or on the
 * on-screen keyboard where that reaches higher (`keyboard`, the px of the
 * layout's foot it hides, as sheetCap.ts sheetFoot). Beside a sideways sheet
 * there is no room, so the newest shows as the one row over the top bar.
 * A full sheet holds its own toasts (modalSlot.tsx), and a wide screen has
 * no sheet. Until the toolbar and the sheet are measured it sets nothing.
 */
export function sheetToastFloor(a: { mode: "none" | "bottom" | "side" | "full"; height: number; toolbar: number | null; sheetHeight: number; keyboard: number | null }): number | null {
  if (a.mode === "side") return 0;
  const top = bottomSheetTop(a);
  return top === null ? null : restFloor(top);
}

/** A bottom sheet's top, standing on the toolbar or the keyboard, or null where there is none or it is not measured yet. */
function bottomSheetTop(a: { mode: "none" | "bottom" | "side" | "full"; height: number; toolbar: number | null; sheetHeight: number; keyboard: number | null }): number | null {
  if (a.mode !== "bottom" || a.toolbar === null || a.sheetHeight <= 0) return null;
  return a.height - Math.max(a.toolbar, a.keyboard ?? 0) - a.sheetHeight;
}

/** The least width beside a pane that a toast takes, rather than lie over the pane. */
const BESIDE_PANE_MIN = 200;

/** A pane's header, its air over it included (components/Sheet.tsx paneBodyPadding, SheetHeader.tsx PaneHeader). */
const PANE_HEAD = theme.space(1) + theme.touch;

/** The height of a stack at its tallest, and of which toasts on which screen. */
export type StackTall = { of: string; tall: number };

/**
 * The height that toastsByPane goes by, for the stack just drawn. The place
 * decides the width, and the width the height, so a stack of the same toasts
 * only ever counts as taller: one that got shorter where it gave way would
 * go back, and to and fro without end, which React ends by stopping the room.
 */
export function tallestOf(was: StackTall, stack: { toasts: readonly number[]; width: number; height: number; zoom: number; mapWidth: number }, drawn: number): StackTall {
  // A wider map, as the side panel is dragged narrower, gives the same toasts other lines.
  const of = JSON.stringify([stack.toasts, stack.width, stack.height, stack.zoom, stack.mapWidth]);
  if (was.of !== of) return { of, tall: drawn };
  return drawn > was.tall + 0.5 ? { of, tall: drawn } : was;
}

/**
 * Where the toasts stand while a map pane is drawn as a card (`pane`), so its
 * title and Close stay in reach (LP126-TOAST-1): below the alert cards as
 * ever (`low`, toastTop) or at the notices' own top where the pane leaves
 * them that, else beside it, and with no room there under its header, as on
 * a bottom sheet. `across` is the notices' room in the map, and `cards` the
 * alerts' edges where they share it. In the toasts' layer they push no card
 * down, so nothing here moves the pane.
 *
 * `tall` is the stack's height as drawn (tallestOf). `foot` is how far down "Dismiss all" may reach
 * under the stack: to a pane that stands below it, nowhere over the pane
 * itself, and null where no pane is in its way.
 */
export function toastsByPane(a: { pane: Pick<BarFacts["box"], "left" | "top" | "width">; top: number; tall: number; low: number | null; across: ToastEdges; cards: ToastEdges | null; mapWidth: number }): { top: number; edges: ToastEdges; foot: number | null } {
  const { pane, top, low, mapWidth } = a;
  const meets = (from: number) => from < pane.top + PANE_HEAD + EDGE && from + a.tall + EDGE > pane.top;
  /** How far down what stands over the pane's own width may reach from there. */
  const over = (from: number) => (pane.top > from ? pane.top - EDGE : 0);
  if (low !== null && a.cards !== null) {
    const beside = pane.left + pane.width + EDGE <= a.cards.left;
    if (beside || !meets(low)) return { top: low, edges: a.cards, foot: beside ? null : over(low) };
  }
  const left = a.across.left;
  const right = Math.min(mapWidth - a.across.right, a.cards === null ? Infinity : a.cards.left - EDGE);
  const room = (from: number, to: number, foot: number | null) => (to - from >= BESIDE_PANE_MIN ? { top, edges: { left: from, right: mapWidth - to }, foot } : null);
  const half = Math.min(theme.layout.notice, right - left) / 2;
  const middle = (left + right) / 2;
  const [before, after] = [pane.left - EDGE, pane.left + pane.width + EDGE];
  const past = before >= middle + half || after <= middle - half;
  const beside = before - left >= right - after ? room(left, before, null) : room(after, right, null);
  return (past || !meets(top) ? room(left, right, past ? null : over(top)) : beside) ?? { top: pane.top + PANE_HEAD + EDGE, edges: { left: pane.left, right: mapWidth - pane.left - pane.width }, foot: 0 };
}

/** Where the one row over the top bar's row starts below the safe top (ToastParts.tsx toastRow). */
export const TOAST_ROW_TOP = theme.space(1);

/** A place for the newest toast on the map beside a token window: from the toasts' own top, or `top` under the alerts on that side, down to `foot`. */
export type BesidePlace = { left: number; width: number; top?: number; foot: number };

/** Where the newest toast stands while the stack has no room: whole in the first of `besides` that shows all it holds (showsWhole), else as one row over the top bar's row, its right end `right` px in from the map's right, or nowhere there with null. */
export type ToastRowPlace = { right: number | null; besides?: readonly BesidePlace[] };

/** Where a toast beside a token window starts: at the toasts' own top, or under the alerts on that side. */
export function besideTop(place: Pick<BesidePlace, "top">, top: number | null): number {
  return Math.max(top ?? 0, place.top ?? 0);
}

/** The least width beside a token window that a toast's words read in. What its buttons and names need is each toast's own. */
const BESIDE_MIN = 160;

/**
 * Whether a toast drawn beside a token window shows all it holds: no word of
 * its buttons, nor of the creatures it applies to, broken over two lines
 * ("Re / pl / y"), and none of it past the foot of the map. Between words
 * they may break: a long creature's name on two lines beats the row over the
 * top bar, which shows no names at all. Read from the words as they are
 * drawn, since the buttons' boxes report less than their longest word needs.
 */
export function showsWhole(toast: Element, height: number, zoom: number): boolean {
  if (toast.getBoundingClientRect().height / zoom > height) return false;
  // Not the unseen copies that hold a button's width while it may be busy (components/kinds/Press.tsx Faces). The toast's own words are no such element.
  const drawn = [...toast.querySelectorAll<HTMLElement>("button [data-words]")].filter((words) => words.closest("[data-kept]") === null);
  return !drawn.some(breaksAWord);
}

/** Whether any word of an element stands on more than one line. After a hyphen a line may end. */
function breaksAWord(el: HTMLElement): boolean {
  const range = el.ownerDocument.createRange();
  return [...el.childNodes].some((node) =>
    [...(node.nodeValue ?? "").matchAll(/[^\s-]+-*/g)].some((word) => {
      range.setStart(node, word.index);
      range.setEnd(node, word.index + word[0].length);
      const [first, ...rest] = range.getClientRects();
      return rest.some((rect) => Math.abs(rect.top - first!.top) > 1);
    }),
  );
}

/**
 * A token bar docked on the map's right, in its lane or against the free
 * area's right edge as barDock.ts windowCover reads it: its left and top, in
 * the chrome's own px, or null where none docks there. Its width comes
 * from the device's font (barDock.ts defaultBarWidth), so it can reach
 * past the lane's 304 px into the notices' room.
 */
export function dockedBarEdge(bar: Pick<BarFacts, "box" | "mode" | "laneLeft" | "freeRight"> | null): { left: number; top: number } | null {
  if (!bar || bar.mode === "span" || bar.laneLeft <= 0) return null;
  const inLane = bar.box.left >= bar.laneLeft - 0.5;
  const againstRight = bar.box.left + bar.box.width >= bar.freeRight - 0.5;
  return inLane || againstRight ? { left: bar.box.left, top: bar.box.top } : null;
}

/**
 * The notices' room left of the lane (barDock.ts noticePlace), ending 8 px
 * left of a docked bar that reaches into it, as on a phone held sideways
 * (LP29-A-TOAST-4). Only where the toasts, centered and at most a notice
 * wide, would come that close: a wide screen's stack keeps its center.
 */
export function noticesBesideBar(box: { left: number; width: number } | null, barLeft: number | null): { left: number; width: number } | null {
  if (box === null || barLeft === null) return box;
  const room = barLeft - EDGE - box.left;
  const reach = Math.min(box.width, (box.width + theme.layout.notice) / 2);
  return reach > room ? { left: box.left, width: Math.max(0, room) } : box;
}

/**
 * The notices' room beside a sideways sheet `sheet` px wide on the right,
 * where the lane leaves them none of its own (noticesBesideBar): the map
 * left of the sheet, so they never lie over its header (D-261222-885). Null
 * with no sheet there, when they span the map.
 */
export function noticesBesideSheet(a: { width: number; sheet: number; safeLeft: number }): { left: number; width: number } | null {
  if (a.sheet <= 0) return null;
  const left = a.safeLeft + theme.space(3);
  return { left, width: Math.max(0, a.width - a.sheet - theme.space(3) - left) };
}

/**
 * Where a phone's toasts may stand, in the chrome's own px (UNDOB-FIN-2,
 * LP29-A-TOAST-1 to 4). The one rule for every sheet shape and for none.
 *
 * `floor` is the foot of their room: the open sheet's (sheetToastFloor)
 * and, with the on-screen keyboard up, the visible area's foot less the
 * tool's controls standing on the keyboard and an 8 px gap, so no toast
 * stands under the keyboard. An open token bar (`openBar`) and a roll
 * request (`rollCard`) end it 8 px above them, so a toast neither covers
 * the bar's buttons nor hides behind the request. Under 44 px of room, the
 * newest shows as the one row over the top bar's row (Toasts).
 *
 * `row` is where that row can show: its right end `right` px in from the
 * map's right, so it keeps left of a sideways sheet that took the visible
 * area's height over the bars (`tall`, Sheet.tsx) and of a docked token bar
 * standing over the top bar's row. With a token window open on a map that
 * has room on a side of it, the newest toast may stand there instead (`besides`),
 * whole: over the top
 * bar it would cover Undo and Next for as long as it shows (LP3-D15). On the
 * right, where a window that was dragged to the left leaves the room, it
 * goes under the alerts of the column there. Null where nothing shows it: a bottom
 * sheet the keyboard lifted over the row, what is open reaching over it,
 * or the very short sheet with the keyboard up, whose own place for the row (modalSlot.tsx) would push the
 * field being typed in out of view. Then every toast waits undrawn, its
 * time not started, until the keyboard closes. A page panned up by the
 * browser to show a field is not counted.
 */
export function phoneToastRoom(a: {
  mode: "none" | "bottom" | "side" | "full";
  /** The page's height as the sheet lays out in it (sheetCap.ts pageHeightOf). */
  height: number;
  toolbar: number | null;
  /** The tool's highest control above the layout's foot as it rests, the toolbar included (Room's `chrome.controls`), or null until measured. */
  controls: number | null;
  sheetHeight: number;
  tall: boolean;
  /** The px of the layout's foot the keyboard hides (sheetCap.ts sheetKeyboard `inset`), 0 on a page held short for it, or null with no keyboard. */
  keyboard: number | null;
  safeTop: number;
  /** A sideways sheet's width, and the map's, which the row's right end counts in from. */
  sideWidth: number;
  mapWidth: number;
  bar: { left: number; top: number } | null;
  /** The top of an open token bar that the toasts would cross, or null. A resting strip's floor is its own (barDock.ts restFloor). */
  openBar: number | null;
  /** That bar's left where it is a window, which the map goes on beside, or null for one across the map. */
  openLeft?: number | null;
  /** That window's right edge, or null with none. */
  openRight?: number | null;
  /** The foot of what the alerts column draws on the map's right, or null with nothing there. */
  columnFoot?: number | null;
  /** The foot of the map, over the tool's controls. */
  mapFoot?: number;
  safeLeft?: number;
  safeRight?: number;
  /** The top of a roll request at a narrow screen's foot (barDock.ts `footTop`), or null. */
  rollCard: number | null;
}): { floor: number | null; row: ToastRowPlace | null } {
  const keyboardFloor = a.keyboard === null || a.controls === null || a.toolbar === null ? null : a.height - (a.controls - a.toolbar) - Math.max(a.toolbar, a.keyboard) - EDGE;
  const openTop = lowerFloor(a.openBar, a.rollCard);
  const floor = lowerFloor(lowerFloor(sheetToastFloor(a), keyboardFloor), openTop === null ? null : openTop - EDGE);
  if (a.mode === "full") return { floor, row: a.keyboard === null ? { right: 0 } : null };
  const rowFoot = a.safeTop + TOAST_ROW_TOP + TOAST_MIN;
  const sheetTop = bottomSheetTop(a);
  if (a.mode === "bottom" && (a.tall || (sheetTop !== null && sheetTop < rowFoot))) return { floor, row: null };
  const besides = a.mode === "none" && a.keyboard === null && a.rollCard === null ? besidePlaces(a) : [];
  // A docked bar leaves the row the room beside it.
  const over = lowerFloor(a.rollCard, a.bar === null ? a.openBar : null);
  const besideSheet = a.mode === "side" && a.tall ? a.sideWidth : 0;
  const besideBar = a.bar !== null && a.bar.top < rowFoot ? a.mapWidth - a.bar.left : 0;
  const right = over !== null && over < rowFoot ? null : Math.max(besideSheet, besideBar);
  if (besides.length > 0) return { floor, row: { right, besides } };
  return { floor, row: right === null ? null : { right } };
}

/** The places beside an open token window that a toast's words read in: on its left, then on its right, and there under the alerts while that leaves one toast's height. */
function besidePlaces(a: Pick<Parameters<typeof phoneToastRoom>[0], "openLeft" | "openRight" | "columnFoot" | "mapFoot" | "safeLeft" | "safeRight" | "mapWidth" | "height">): BesidePlace[] {
  const places: BesidePlace[] = [];
  const foot = a.mapFoot ?? a.height;
  const from = (a.safeLeft ?? 0) + theme.space(3);
  const before = (a.openLeft ?? 0) - EDGE - from;
  if (before >= BESIDE_MIN) places.push({ left: from, width: before, foot });
  if (a.openRight === undefined || a.openRight === null) return places;
  const left = a.openRight + EDGE;
  const after = a.mapWidth - (a.safeRight ?? 0) - theme.space(3) - left;
  const top = a.columnFoot === undefined || a.columnFoot === null ? undefined : a.columnFoot + EDGE;
  if (after >= BESIDE_MIN && (top === undefined || foot - top >= TOAST_MIN)) places.push({ left, width: after, ...(top === undefined ? null : { top }), foot });
  return places;
}

/**
 * Where a toast that shows now starts below the alert cards (barDock.ts toastTop), kept clear of an open sheet: it starts there only where a
 * whole toast fits above the sheet's floor too, else it stays at the top of the notices, above the cards. The token bar's options keep their own top (D-261101-310).
 * Below the row that stands for the cards (`rowFoot`) by the same rule.
 */
export function toastStartTop(a: { spanning: boolean; column: ColumnFacts | null; cards: boolean; rowFoot: number | null; optionsTop: number; openFloor: number | null }): number | null {
  const optionsTop = Math.min(a.optionsTop, a.openFloor ?? Infinity);
  if (a.rowFoot !== null) return a.spanning && optionsTop - (a.rowFoot + EDGE) >= TOAST_MIN ? a.rowFoot + EDGE : null;
  return toastTop({ spanning: a.spanning, column: a.column, cards: a.cards, optionsTop });
}

/**
 * The foot of the row that stands for the column's cards at its usual
 * place, or null. The toasts keep under it while something is open at the
 * foot (`floor`), since the row goes under them otherwise. The row of a
 * roll request the screen is too short for (`request`, barDock.ts
 * footYields) has no card to go under them with: it would rise over the
 * room's name, too narrow for its words. So they always keep under that
 * one, and where a toast has the room there (`room`, the foot of the
 * toasts' room), the row's usual place is read without the column's own
 * answer: a toast that stood there first has pushed the row down, or up
 * over the bars, and goes under it now. Raised over the bars (barDock.ts
 * raisedRow) for anything else, or in the strip's header, the row leaves
 * them their place.
 */
export function rowFootOf(a: { floor: number | null; request: boolean; stands: boolean; column: Pick<ColumnFacts, "top" | "row"> | null; laneTop: number; lasting: number | null; room: number }): number | null {
  if (!a.stands || (a.floor === null && !a.request)) return null;
  const usual = columnTop(a.laneTop, a.lasting) + SUMMARY_ROW;
  if (a.request && a.room - (usual + EDGE) >= TOAST_MIN) return usual;
  if (a.column?.row !== undefined) return null;
  return a.column ? a.column.top + SUMMARY_ROW : usual;
}

/**
 * What the sides of a token window were tried for, which a toast that showed
 * whole on none of them is not tried again for. With no row over the top bar
 * to stand as instead, it waits undrawn, so there the sides count too, and it
 * tries them again once the window has moved.
 */
export function sidesTriedFor(a: { toast: Pick<Toast, "id" | "text" | "action" | "actions" | "said"> | undefined; screen: readonly number[]; overBar: number | null; besides: readonly BesidePlace[] }): string {
  const { toast } = a;
  return JSON.stringify([toast?.id, toast?.text, toast?.action?.label, toast?.actions?.map((send) => send.label), toast?.said, ...a.screen, a.overBar === null ? a.besides : null]);
}
