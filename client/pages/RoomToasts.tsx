import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { createPortal } from "react-dom";
import { listenToastEscape } from "./toastEscape.ts";
import { useStore } from "zustand";
import {
  barDockSlot,
  EDGE,
  NO_TOAST_PLACES,
  toastFootSlot,
  toastsOverBars,
  toastLayerPlace,
  type ToastEdges,
  type ToastPlaces,
} from "../canvas/barDock.ts";
import { refusesPress } from "../components/rowsInPlace.ts";
import { DISMISS_ALL, dismissAllBox, dismissAllTakes, ToastNote, toastPortals, toastRow, toastStacks, useToastStack, type ToastPress } from "./ToastParts.tsx";
import { besideTop, measureMapToasts, placeRoomToasts, settleToastHosts, lowerFloor, dismissAllFits, sheetToastsToDismiss, showsWhole, sidesTriedFor, toastHostOf, toastLists, tallestOf, toastsByPane, type StackTall, type ToastRowPlace } from "./toastPlacement.ts";
import { dockSlot } from "./fold.ts";
import { useLayoutSize } from "../features/device/layout.ts";
import { useUiScale } from "../features/device/settings.ts";
import { movedPlaces, PressGuard, type Place } from "../lib/pressAgain.ts";
import { scopeSlot, useScoped } from "../state/scope.ts";
import { toastsLeft } from "../state/store.ts";
import { announcerSlot } from "../features/announce/service.ts";
import { hasButtons, type Toast } from "../state/types.ts";
import { useRoomUi, useRoomView } from "../state/view.ts";
import { useModalSlot } from "./modalSlot.tsx";

/**
 * Refusals and notices from the store (design 7.4), each gone after a few
 * seconds or a tap, in the Notice look (components/Notice.tsx).
 *
 * While a sheet shows in the very short mode, a new toast shows and is read
 * out inside it, at the top of its body (pages/modalSlot.tsx), since the
 * modal leaves the map's notices out of reach. On a phone whose alerts
 * column shows cards, a new toast starts below all drawn cards (`low`,
 * barDock.ts toastTop), or above them when under 44 px remains below.
 * A toast in `layer` joins any toast already there,
 * below it, so their stack keeps the top its first took, and across the
 * cards' edges as they stand now (`edges`, barDock.ts columnEdges). A toast
 * shown in the sheet goes with the sheet.
 *
 * While a map pane stands as a bottom sheet (`paneStands`), a new toast
 * starts under the pane's header instead (`pane`, barDock.ts
 * paneToastTop), and the layer's one stack keeps under the header: a
 * column stack moves there once, as the pane opens, and so do the toasts
 * at the top of the notices (review FU21B-OP-7). The pane moves the
 * header as it grows, shrinks and makes room for the alerts row on its
 * edge, which a trap going off brings in the same moment as its toast, and
 * a toast left where it showed would then cover the header and Close.
 * Once the pane goes away, the stack stays where the header last stood,
 * until another pane stands (barDock.ts nextToastPlaces). A pane drawn as a
 * card takes the toasts into the layer the same way, to a place clear of its
 * header (toastPlacement.ts toastsByPane).
 *
 * What a phone has open at the foot comes first: the toasts' room ends
 * above the token bar, a sheet, a roll request and the keyboard
 * (toastPlacement.ts phoneToastRoom), and a stack they would reach takes
 * its place anew. Under one toast's height of room the newest shows whole
 * beside a token window where the map has the room for all it holds, else as
 * one row over the top bar's row (barDock.ts toastsOverBars), and where that is
 * covered too the toasts wait undrawn.
 *
 * When the screen turns, a toast at the top of the notices that now
 * meets the column's cards is placed again as if it came now, below all
 * drawn cards where a toast row fits, and again as the column measures
 * anew while the turn lasts (review LP17-AW-1). Without that room it stays
 * above the cards, which clear the toast.
 * So is a toast that came with its card, as a trap's does, once the
 * column measures that card (review LP18-TO-5), and a toast already at the
 * top of the notices as a turn starts, once the column measures the
 * turn's card or a death save card in a column that showed none (review
 * LP20-CC-2), so neither card's top nor the folded turn card's Show is
 * under it.
 *
 * Each toast over the map renders through a portal into a host of its
 * own, an element with no box, which this moves into the notices' stack
 * or the layer's. So a toast that moves from the notices to the layer is
 * the same toast, never mounted again. No toast is a live region: one
 * hidden status region here says each toast once, as it is pushed
 * (review FU22B-OP-3), so neither a move nor a blackout makes one speak
 * again.
 *
 * A stack that runs past its room, down to the highest of the tool's
 * controls at the screen's foot (`foot`, in the chrome's px, so a hint
 * under them may be covered, as the alerts' summary row may cover it),
 * first drops its oldest toasts whose words the log keeps, never one with
 * a button nor an error the log never sees, and then scrolls there, the
 * newest in view, with "Scroll for more" on the edge that hides toasts
 * but never over the newest (barDock.ts fitToasts, reviews LP16-PT-2 and
 * FU22B-OP-4). `foot` is null until the bars are measured, as on the
 * first render after a blackout, and nothing is fitted until then.
 */
export function Toasts(props: {
  spanning: boolean;
  columnTop: number | null;
  low: number | null;
  /** Where the cards the column draws end, or the row for them (toastPlacement.ts rowFootOf), or null with neither. */
  cardsFoot: number | null;
  /** That row stands for a roll request the screen is too short for. */
  requestRow: boolean;
  edges: ToastEdges;
  /** The notices' own room across the map. */
  across: ToastEdges;
  mapWidth: number;
  pane: number | null;
  paneStands: boolean;
  layer: HTMLElement | null;
  foot: number | null;
  /** The foot of the room a resting strip leaves the toasts (barDock.ts restFloor), or null. */
  restFloor: number | null;
  /** The foot of the room that a phone's open sheet, the on-screen keyboard, an open token bar or a roll request leaves the toasts (toastPlacement.ts phoneToastRoom), or null. */
  openFloor: number | null;
  /** Where the one row can show, or null where nothing shows it and every toast waits undrawn (phoneToastRoom). */
  row: ToastRowPlace | null;
  /** Where the toasts' room starts, under the top bars and the lasting notices. */
  top: number | null;
  safeTop: number;
  /** The foot of the lasting notices, or null with none. */
  lasting: number | null;
  /** Where the alert cards, or the row for them, begin under the toasts at the top of the notices, or null with neither. */
  below: number | null;
}) {
  const toasts = useRoomView((s) => s.toasts);
  const heldSince = useRoomView((s) => s.buildHeldSince);
  const ui = useRoomUi();
  const slot = useModalSlot("toasts");
  const zoom = useUiScale();
  const { width, height } = useLayoutSize();
  // A toast whose time ran out while play was paused goes with its timer, and is never drawn for a frame first (review FU22B-OP-6).
  const left = new Map(toastsLeft(toasts, Date.now(), heldSince).map((t) => [t.id, t.ms]));
  const showing = toasts.filter((t) => (left.get(t.id) ?? 0) > 0);
  const ids = showing.map((t) => t.id);
  /*
   * Over a band too short for a toast beside a resting strip, the newest
   * shows as one row over the top bar's row, and the older ones wait, not
   * drawn (docs/design/design-v1-bar-compact.md 3.5, barDock.ts toastsOverBars).
   * A tap on its words shows it whole with its time held, and Close or
   * Escape shrinks it back. One that arrives meanwhile waits, and takes
   * the row then.
   */
  // The lower of the strip's floor and that of all else open: what is left above both is the toasts' room.
  const floor = lowerFloor(props.restFloor, props.openFloor);
  const dockStore = useScoped(barDockSlot);
  // The places from the render before, the same again when a render repeats, so this stays pure.
  const placed = useRef<ToastPlaces>(NO_TOAST_PLACES);
  // A card that comes with its toast is measured a render after it, so the toast counts as new for a moment (review LP18-TO-5).
  const cardMs = cardWaitMs();
  // A toast not drawn yet is new, however long it waited (store.ts toastsLeft).
  const recent = new Set(showing.filter((t) => t.shownAt === undefined || Date.now() - t.shownAt < cardMs).map((t) => t.id));
  const buttons: ReadonlySet<number> = new Set(showing.filter(hasButtons).map((t) => t.id));
  // Whether the one row stood in place of the stack as last drawn.
  const rowStood = useRef(false);
  /*
   * So does a newest toast that its room cuts, as one of three lines and a
   * button does over a sheet at a large interface size (LP129-TOAST-1). How
   * tall it is, only its stack tells, before the page paints. It stays in the
   * row at this size of screen, since what the row moves would give it its
   * room back, and it would go to and fro.
   */
  const newest = showing[showing.length - 1];
  const cut = JSON.stringify([newest?.id, newest?.text, width, height, zoom]);
  const [cutAs, setCutAs] = useState("");
  const rowTakes = floor !== null && props.row?.right != null && !props.paneStands;
  const overBars = props.top !== null && slot === null && !props.paneStands && props.layer !== null && ((rowTakes && cutAs === cut) || toastsOverBars({ floor, top: props.top, cards: props.spanning && props.cardsFoot !== null, low: props.low }));
  const cardsWait = useStore(dockStore, (s) => s.columnWaits);
  // Read as it is drawn, before the page paints, so a stack that reaches a pane is never seen over its header.
  const [layerTall, setLayerTall] = useState<StackTall>({ of: "", tall: 0 });
  const paneCard = useStore(useScoped(dockSlot), (s) => (showing.length > 0 ? s.paneCard : null));
  const byPane = paneCard && props.top !== null && !overBars ? toastsByPane({ pane: paneCard, top: props.top, tall: layerTall.tall, low: props.low, across: props.across, cards: props.spanning && cardsWait ? props.edges : null, mapWidth: props.mapWidth }) : null;
  const paneStands = props.paneStands || byPane !== null;
  const overBar = props.row?.right ?? null;
  const [whole, setWhole] = useState<number | null>(null);
  const wholeToast = overBars && overBar !== null && whole !== null ? showing.find((t) => t.id === whole) : undefined;
  /*
   * Beside an open token window the newest stands on the map whole, on the
   * first side where all it holds shows (toastPlacement.ts showsWhole), and
   * only where neither does as the row over the top bar. Which one does is
   * read as it is drawn there, before the page paints. Once over the bar that
   * toast stays there: the alerts make way for a row, which would give a
   * side its room back, and the toast would go to and fro with them.
   */
  const besides = overBars && wholeToast === undefined ? (props.row?.besides ?? []) : [];
  const holds = sidesTriedFor({ toast: newest, screen: [width, height, zoom], overBar, besides });
  const [tried, setTried] = useState({ holds: "", sides: 0 });
  const triedSides = tried.holds === holds ? tried.sides : 0;
  const beside = besides[triedSides];
  // Where nothing shows the row, the newest waits undrawn with the others (LP29-A-TOAST-1 and 2).
  const rowShows = beside !== undefined || overBar !== null;
  const rowToast = overBars && rowShows ? (wholeToast ?? newest) : undefined;
  // The very short sheet's one row shows whole the same way, in its own place (UNDOB-FIN-2).
  const slotWhole = slot !== null && rowShows && whole !== null ? showing.find((t) => t.id === whole) : undefined;
  const expanded = wholeToast ?? slotWhole;
  const shrink = useCallback(() => {
    setWhole((id) => {
      if (id !== null) ui.holdToast(id, false);
      return null;
    });
  }, [ui]);
  useEffect(() => {
    if (whole !== null && expanded === undefined) shrink();
  }, [whole, expanded, shrink]);
  // A toast held whole is let go as the toasts unmount, so none is left stopped. Only a player's blackout unmounts them today, and PauseScreen drops every toast then (review BARBUILD-ASTRA-04).
  const wholeNow = useRef(whole);
  wholeNow.current = whole;
  useEffect(
    () => () => {
      if (wholeNow.current !== null) ui.holdToast(wholeNow.current, false);
    },
    [ui],
  );
  // The box of the toast over the bars, as the row or whole, so the alerts' summary row stands clear of it, or in the strip's header (D-261024-23).
  const rowBox = useRef<HTMLDivElement>(null);
  const rowStack = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => () => dockStore.setState({ toastRow: null }), [dockStore]);
  useEffect(() => {
    if (expanded === undefined) return;
    return listenToastEscape(shrink);
  }, [expanded, shrink]);
  const upright = width <= height;
  const turn = useRef({ upright, at: -Infinity });
  if (turn.current.upright !== upright) turn.current = { upright, at: Date.now() };
  // The column measures its cards a render or two after the turn, so the turn counts for a moment, not one render.
  const turned = Date.now() - turn.current.at < TURN_MS;
  // The foot of kept map toasts, excluding those still waiting for their card, so only a toast staying above can block the move below (reviews LP18-TO-4 and FU23B-F2).
  const mapFoot = useRef<number | null>(null);
  const mapMeasured = useRef<{ boxes: { id: number; top: number; bottom: number }[]; clip: { top: number; bottom: number } } | null>(null);
  // A lasting notice that comes or grows pushes the cards down, which the column measures a render or two after it.
  const notice = useRef({ foot: props.lasting, at: -Infinity });
  if (notice.current.foot !== props.lasting) notice.current = { foot: props.lasting, at: (props.lasting ?? 0) > (notice.current.foot ?? 0) ? Date.now() : -Infinity };
  const pushed = Date.now() - notice.current.at < cardMs ? props.lasting : null;
  const footSlot = useScoped(toastFootSlot);
  /*
   * As something opens at the foot, and each time its top rises, a stack in
   * the layer whose foot as last drawn is lower than the room's new foot
   * takes its place anew (barDock.ts nextToastPlaces `anew`, 3.5).
   */
  // The toasts drawn at least once: one that only waited in the very short sheet's slot is neither dismissed with it nor placed there again.
  const shownIds: ReadonlySet<number> = new Set(toasts.flatMap((t) => (t.shownAt === undefined ? [] : [t.id])));
  const floorWas = useRef<number | null>(null);
  const layerFoot = useRef<number | null>(null);
  placed.current = placeRoomToasts({
    was: placed.current, ids, recent, spanning: props.spanning, restFloor: floor, floorWas: floorWas.current, layerFoot: layerFoot.current, pushed, measured: mapMeasured.current, zoom,
    pane: props.pane ?? byPane?.top ?? null, paneStands, low: props.low, columnTop: props.columnTop, layer: props.layer !== null, slot: slot !== null, turned, mapFoot: mapFoot.current, fromRow: rowStood.current && !overBars, buttons, cardsFoot: props.cardsFoot, requestRow: props.requestRow, cardsWait, shown: shownIds,
  });
  floorWas.current = floor;
  const { places } = placed.current;
  useEffect(() => {
    for (const id of sheetToastsToDismiss(slot !== null, placed.current.places, shownIds)) ui.dismissToast(id);
  }, [slot, ui]);
  // Each toast's time counts from when it was first drawn (store.ts toastsLeft), so one that comes or goes, or a blackout that takes them all off screen, never restarts it. One not drawn yet, or shown whole, has no timer.
  useEffect(() => {
    const timers = toastsLeft(toasts, Date.now(), heldSince).flatMap(({ id, ms, runs }) => (runs ? [setTimeout(() => ui.dismissToast(id), ms)] : []));
    return () => timers.forEach(clearTimeout);
  }, [toasts, heldSince, ui]);
  const hosts = useRef(new Map<number, HTMLElement>());
  const hostOf = (id: number): HTMLElement =>
    toastHostOf(hosts.current, id, () => {
      const host = document.createElement("div");
      host.style.display = "contents";
      return host;
    });
  const stacks = { notices: useToastStack(), layer: useToastStack() };
  // The stack "Dismiss all" stands under.
  const [allIn, setAllIn] = useState<"notices" | "layer" | null>(null);
  // Where each toast stood as last drawn. One that has just moved, for whatever reason, takes no press on its buttons for a moment (D-261223-139).
  const [moved] = useState(() => new PressGuard<number>());
  const again = (id: number, press: ToastPress) => refusesPress(moved, id, press);
  const stood = useRef<ReadonlyMap<number, Place>>(new Map());
  const { overMap, inSheet, low, drawn } = toastLists({ overBars, showing, places, inSlot: slot !== null, rowToast });
  const layerAt = toastLayerPlace(placed.current, ids, props.edges);
  const lowAt = layerAt && { ...layerAt, edges: layerAt.edges ?? byPane?.edges ?? props.across };
  // The toasts drawn now, in the very short sheet and the one row too, start their time as they first draw (review BC-OPUS-35).
  /*
   * The very short sheet's place holds one toast too, the newest in the one
   * row's form, and the older ones wait undrawn, so three toasts never take
   * the body's room (UNDOB-FIN-2). A tap shows it whole, as over the bars.
   * With the keyboard up it waits too, so it never pushes the field being
   * typed in out of view (LP29-A-TOAST-2).
   */
  const sheetToast = rowShows ? (inSheet.find((t) => t.id === whole) ?? inSheet[inSheet.length - 1]) : undefined;
  const drawnKey = [...drawn, ...(sheetToast ? [sheetToast] : [])].map((t) => t.id).join(",");
  useLayoutEffect(() => {
    if (drawnKey !== "") ui.toastsDrawn(drawnKey.split(",").map(Number));
  }, [drawnKey, ui]);
  useLayoutEffect(() => {
    settleToastHosts(hosts.current, drawn, [
      [stacks.notices.stack.current, overMap],
      [stacks.layer.stack.current, low],
      [rowStack.current, rowToast ? [rowToast] : []],
    ]);
    const stand = new Map<number, Place>();
    for (const t of sheetToast ? [...drawn, sheetToast] : drawn) {
      const box = (t === sheetToast ? slot?.querySelector("[data-toast]") : hosts.current.get(t.id)?.firstElementChild)?.getBoundingClientRect();
      if (box && box.height > 0) stand.set(t.id, { top: box.top, left: box.left });
    }
    const allBox = allIn === null ? null : dismissAllBox(stacks[allIn].box.current);
    if (allBox) stand.set(DISMISS_ALL, { top: allBox.top, left: allBox.left });
    for (const id of movedPlaces(stood.current, stand)) moved.moved(id, performance.now());
    moved.keepOnly(new Set(stand.keys()));
    stood.current = stand;
    rowStood.current = rowToast !== undefined;
    const newestBox = rowToast && !wholeToast ? hosts.current.get(rowToast.id)?.firstElementChild : undefined;
    if (newestBox && !beside && triedSides !== Infinity) setTried({ holds, sides: Infinity });
    else if (newestBox && beside && !showsWhole(newestBox, beside.foot - besideTop(beside, props.top), zoom)) setTried({ holds, sides: triedSides + 1 });
    // Read the row after relocating its host, before the alerts use its box.
    // Beside a token window it stands clear of the alerts, which keep to the map's right.
    const r = rowToast !== undefined && !beside ? rowBox.current?.getBoundingClientRect() : undefined;
    const nextRow = r ? { top: r.top, bottom: r.bottom } : null;
    const wasRow = dockStore.getState().toastRow;
    if (nextRow === null ? wasRow !== null : wasRow === null || Math.abs(wasRow.top - nextRow.top) > 0.5 || Math.abs(wasRow.bottom - nextRow.bottom) > 0.5) dockStore.setState({ toastRow: nextRow });
    const tall = (t: Toast) => hosts.current.get(t.id)?.firstElementChild?.getBoundingClientRect().height ?? 0;
    const stack = (newest && low.includes(newest) ? stacks.layer : stacks.notices).box.current;
    const ends = lowerFloor(props.foot, props.openFloor);
    if (newest && stack && ends !== null && rowTakes && !overBars && slot === null && tall(newest) > ends * zoom - stack.getBoundingClientRect().top + 0.5) setCutAs(cut);
    for (const [stack, list] of [
      [stacks.notices, overMap],
      [stacks.layer, low],
    ] as const) {
      const drop = stack.fit(list, tall, lowerFloor(props.foot, props.openFloor), zoom, height < LOW_MAP ? 0.5 : 1);
      for (const id of drop) ui.dismissToast(id);
    }
    const notices = stacks.notices.box.current;
    /*
     * The column clears the toasts above it only with nothing open at the
     * foot. The toasts' room ends at the token bar, the bar's room at the
     * cards and the cards' at the toasts, so with all three reading each
     * other a stack that filled its room moved them without end
     * (columnRest.test.ts).
     */
    const mapNow = measureMapToasts({ notices, overMap, boxOf: (id) => hosts.current.get(id)?.firstElementChild?.getBoundingClientRect(), awaitCard: placed.current.awaitCard, zoom, spanning: props.spanning && floor === null, wasMap: dockStore.getState().mapToasts });
    mapFoot.current = mapNow.mapFoot;
    mapMeasured.current = mapNow.measured;
    if (mapNow.changed) dockStore.setState({ mapToasts: mapNow.mapBox });
    // The foot of the toasts over the map, at the top of the notices or in the layer, which the clearing move leaves its token below (barDock.ts clearShift, review LP19-BS-3).
    const layerBox = lowAt !== null ? stacks.layer.box.current : null;
    const layerRect = layerBox && low.length > 0 ? layerBox.getBoundingClientRect() : null;
    layerFoot.current = layerRect && layerRect.bottom / zoom;
    if (layerRect) setLayerTall(tallestOf(layerTall, { toasts: low.map((t) => t.id), width, height, zoom, mapWidth: props.mapWidth }, layerRect.height / zoom));
    const allMapFoot = overMap.length > 0 && notices ? notices.getBoundingClientRect().bottom / zoom : null;
    const feet = [allMapFoot, layerFoot.current].filter((f): f is number => f !== null);
    footSlot.foot = feet.length > 0 ? Math.max(...feet) : null;
    const room = lowerFloor(props.foot, props.openFloor);
    const all = props.paneStands
      ? null
      : dismissAllFits({ count: overMap.length, foot: allMapFoot, limit: lowerFloor(room, props.below === null || room === null ? null : props.below - EDGE) })
        ? ("notices" as const)
        : dismissAllFits({ count: low.length, foot: layerFoot.current, limit: lowerFloor(room, byPane?.foot ?? null) })
          ? ("layer" as const)
          : null;
    if (all !== allIn) setAllIn(all);
  });
  useEffect(
    () => () => {
      footSlot.foot = null;
    },
    [footSlot],
  );
  useLayoutEffect(() => () => dockStore.setState({ mapToasts: null }), [dockStore]);
  const dismissAll = (e: ReactMouseEvent<HTMLButtonElement>) => {
    if (again(DISMISS_ALL, e)) return;
    for (const t of toasts) if (dismissAllTakes(t, hosts.current.get(t.id)?.firstElementChild, e.timeStamp)) ui.dismissToast(t.id);
  };
  return (
    <>
      <ToastVoice toasts={toasts} heldSince={heldSince} />
      {/* Keep empty stacks mounted until the layout effect moves their last host, so React cannot detach its focused action first. */}
      {toastStacks({ layer: props.layer, lowAt, stacks, dismissAll: allIn === null ? null : { in: allIn, press: dismissAll } })}
      {toastPortals({ drawn, rowToast: beside ? undefined : rowToast, wholeToast, hostOf, dismiss: (id) => ui.dismissToast(id), showWhole: (id) => { setWhole(id); ui.holdToast(id, true); }, shrink, press: (id, i) => ui.pressToast?.(id, i), again })}
      {toastRow({ layer: props.layer, rowBox, rowStack, safeTop: props.safeTop, top: props.top, right: overBar ?? 0, beside, whole: wholeToast !== undefined })}
      {slot && sheetToast
        ? createPortal(
            <ToastNote key={sheetToast.id} toast={sheetToast} form={whole === sheetToast.id ? "whole" : "row"} onDismiss={() => ui.dismissToast(sheetToast.id)} onWhole={() => { setWhole(sheetToast.id); ui.holdToast(sheetToast.id, true); }} onShrink={shrink} onPress={(i) => ui.pressToast?.(sheetToast.id, i)} again={(press) => again(sheetToast.id, press)} />,
            slot,
          )
        : null}
    </>
  );
}

/** The layout height, as of a phone on its side, under which the toasts leave the lower half of their room to the map: three of them lay over most of it, where the DM was to tap a place for a creature. */
const LOW_MAP = 420;

/** How long after the screen turns a toast at the top of the notices may still be placed again under the column's card. */
const TURN_MS = 600;

/** How long after a toast shows at the top of the notices, with no card to start under, a card the column measures may still take it under that card, as long as a turn's. */
const CARD_MS = 600;

/**
 * CARD_MS, or the page's `rvttToastCardMs` where a run sets it: a test
 * hook, so e2e/dmphone.e2e.ts can leave a trap's toast at the notices'
 * top, as a card measured late leaves it, to see what comes after it
 * there (review LP18-TO-4). Nothing in the app sets it.
 */
function cardWaitMs(): number {
  const hook = (globalThis as { rvttToastCardMs?: unknown }).rvttToastCardMs;
  return typeof hook === "number" && hook >= 0 ? hook : CARD_MS;
}

/** Which toasts this Room has said, by the newest id said: ids only grow, and the record outlives Toasts through a blackout. */
const toastVoiceSlot = scopeSlot(() => ({ through: 0 }));

/** What a toast says: its words, a die's verdict, and its button's name, as its own box read out before it stopped being a live region. */
function toastWords(t: Toast): string {
  return [t.text, t.die?.verdict ? `${t.die.verdict}.` : null, t.action ? `${t.action.label}.` : null].filter((w): w is string => w !== null).join(" ");
}

/**
 * Says each toast once, as it is pushed, whatever moves its box (review
 * FU22B-OP-3): through the room's announcer (features/announce), whose one
 * polite region speaks the toasts with the room's other news, from inside
 * whatever modal is open. Its record of what it has said stays in the
 * Room's scope, so a move or a blackout says nothing again.
 */
function ToastVoice(props: { toasts: readonly Toast[]; heldSince: number | undefined }) {
  const voice = useScoped(toastVoiceSlot);
  const announcer = useScoped(announcerSlot);
  const stood = useRef<readonly number[]>([]);
  useEffect(() => {
    const ids = props.toasts.map((t) => t.id);
    const gone = stood.current.filter((id) => !ids.includes(id));
    stood.current = ids;
    // An answered or dismissed toast no longer holds, so its words do not stay behind to be read again.
    if (gone.length > 0) announcer.withdraw(new Set(gone.map((id) => `toast:${id}`)));
    const now = Date.now();
    const left = new Map(toastsLeft(props.toasts, now, props.heldSince).map((t) => [t.id, t.ms]));
    const fresh = props.toasts.filter((t) => t.id > voice.through);
    if (fresh.length === 0) return;
    voice.through = Math.max(...fresh.map((t) => t.id));
    // A toast whose time ran out unseen, while play was paused, is not news any more, nor is one a live region already said.
    const said = fresh.filter((t) => !t.quiet && (left.get(t.id) ?? 0) > 0);
    announcer.say(said.map((t) => ({ key: `toast:${t.id}`, text: toastWords(t), channel: "room", kind: "toast" })));
  }, [props.toasts, props.heldSince, voice, announcer]);
  return null;
}
