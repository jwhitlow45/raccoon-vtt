import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useStore } from "zustand";
import { Icon } from "../../components/Icon.tsx";
import { Leave } from "../../components/kinds/index.ts";
import { RollResultLine } from "../rolls/card.ts";
import { coversSlot, leaveReader, shownPart, type Drawn } from "../../canvas/covers.ts";
import { askedAlerts, barDockSlot, CARD_MAX, columnFacts, columnRoom, columnTop, DOCK_MIN_WIDTH, EDGE, placedChrome, raisedRow, SHADOW_ROOM, SUMMARY_ROW, type AskedAlerts, type Box, type ColumnFacts } from "../../canvas/barDock.ts";
import { ScrollForMore } from "../../components/ScrollForMore.tsx";
import { risesAnew, useCardsRise, usePressGuard } from "../../components/rowsInPlace.ts";
import { useAlertsSummaryEntry } from "../../components/sheetFocus.ts";
import { useBackClose } from "../../lib/backClose.ts";
import { containTab, inertOutside, speechRootsSlot } from "../../lib/modalDialog.ts";
import { shownCardsSlot } from "../announce/shownCards.ts";
import { focusMap, mapFocusSlot, panelFocusSlot } from "../../pages/mapFocus.ts";
import { theme } from "../../lib/theme.ts";
import type { Label } from "../../lib/labels.ts";
import { isComposing } from "../../lib/composing.ts";
import { madeWay, openCardHidesMap, turnFitBy, type PaneFit, type TurnFit } from "./turnFold.ts";
import { backAnswersQuestion, escapeIsTaken } from "../../lib/escapeFirst.ts";
import { screenHeight } from "../device/layout.ts";
import { usePreview } from "../dm/previewContext.ts";
import { EffectArt, effectHasArt } from "../tokens/EffectIcon.tsx";
import { usePutBarAside } from "../tokens/hpDraft.ts";
import { dockSlot, drawn, drawsPaneRow, focusAlert, summaryFor, usePublishAlerts, useUnderSheet, type ColumnAlert, type ShowAsk } from "../../pages/fold.ts";
import { SummaryButton, useDockSummary } from "../../pages/RoomDock.tsx";
import { SheetHeader } from "../../components/SheetHeader.tsx";
import { useRoomScope, useScoped } from "../../state/scope.ts";
import { useUiScale } from "../device/settings.ts";
import { sheetOpen } from "../../state/panels.ts";
import { useRoomView } from "../../state/view.ts";
import { unlockAudioOnTap } from "./alerts.ts";
import { AutoRollWatch } from "./autoState.ts";
import { useTopBars } from "./band.ts";
import { useRowFacts, useYou } from "./hooks.ts";
import { entryName, lineTarget } from "./logic.ts";
import { useTurnOver } from "./turnOver.ts";
import { turnCameUp, turnShown } from "./turnPress.ts";
import { useAskCardOpen } from "../rolls/askCard.ts";
import { RollAlerts } from "../rolls/RollAlerts.tsx";
import { CARD_MIN_WIDTH } from "../rolls/logic.ts";
import { focusFree } from "../rolls/rollFocus.ts";
import { dropOldRechargeMarks } from "../dice/options.ts";
import { alertCard as card } from "./alertCard.tsx";
import { useSettledCardRolls } from "./CardRoll.tsx";
import { RechargeCard, rechargeAlertId } from "./RechargeCard.tsx";
import { useCombatAlerts } from "../combat/alerts.ts";
import { DeathSaveCard, deathSaveAlertId } from "../combat/DeathSaveCard.tsx";
import { RegenerationCard, regenerationAlertId, regenerationText } from "../combat/RegenerationCard.tsx";
import { useDismissed } from "../combat/state.ts";
import { TURN_MARK } from "../combat/dismissals.ts";
import { handFocusTo } from "../../lib/handFocus.ts";
import { revealAndFocus } from "../../lib/reveal.ts";
import { TurnCard, turnTitle } from "../combat/TurnCard.tsx";
import { rechargeWords } from "../combat/logic.ts";
import { SaveEndsCard, saveAlertId, saveEndsRow, usePendingSaves } from "./SaveEndsCard.tsx";
import { checkAnswered, saveEndsWords, writesTo } from "./saveCards.ts";
import { useLabels } from "../../state/labels.ts";
import { concentrationRow, ConcentrationCard } from "./ConcentrationCard.tsx";
import { useTimeUp, useLogAlerts } from "./alertHooks.ts";
import { useViewport } from "./InitiativeStrip.tsx";

/**
 * What a fight announces to this device, under the top bar: concentration
 * checks for the creatures this viewer answers for, notices when an effect
 * runs out, the turn timer's nudge, the roll requests and, for a player,
 * the notice that their turn is over (turnOver.ts). They hang from
 * the top bar because it is the one piece of the room that is always on
 * screen. For the same reason it clears the DM's auto initiative card once
 * it goes stale.
 *
 * The top bar mounts it once, apart from the strip, which moves between
 * the bar's row and the band when the bar runs out of room (band.ts): the
 * alerts and their timers must not start over when it does.
 */
export function FightWatch() {
  const dm = useYou().role === "dm";
  const roomId = useRoomView((s) => s.roomId);
  const preview = usePreview();
  useTurnOver(!dm && preview === null);
  const scope = useRoomScope();
  const turn = useRoomView(turnShown);
  useLayoutEffect(() => turnCameUp(scope, turn, performance.now()), [scope, turn]);
  // Recharge marks were once one tab's guesses, kept per tab: the room holds them now, so the old ones go as the room loads (docs/design/design-v1-combat-controls.md 3.6).
  useEffect(() => {
    if (roomId) dropOldRechargeMarks(roomId);
  }, [roomId]);
  return (
    <>
      <FightAlerts />
      {dm ? <AutoRollWatch /> : null}
    </>
  );
}

/**
 * The column of alert cards under the top bar. On a phone in portrait an
 * open sheet folds it (pages/fold.ts): it takes the `hidden` attribute,
 * so the global `[hidden]` rule beats its inline `display: flex`, its
 * cards leave the focus order and the accessibility tree, and everything
 * in it stays mounted with its state. One summary in the dock on the
 * sheet's edge names what waits meanwhile, from what this column
 * publishes, and Room's status region announces each alert that arrives
 * folded. `data-alert` marks each card's kind, so the summary's tap can
 * show the one it names.
 *
 * It shares the right of the map with the docked token action bar
 * (docs/design/design-v1-bar-dock.md 1.3, canvas/barDock.ts shareLane). It
 * publishes its content's height and its first card's, and reads only the
 * bar's box, so neither feeds back on the other. Stacked, it stops 8 px
 * above the bar and says "Scroll for more" while that cuts it short.
 * Where even its first card leaves the bar too little, it shows the same
 * summary as the dock in one 44 px row, with its cards hidden as under a
 * sheet, and a tap on the row hides the bar and shows them. It starts
 * below lasting notices and toasts staying at the notices' top when they
 * span the map over it (Room.tsx).
 * A map pane drawn as a card keeps left of the lane the same way, and
 * where the lane leaves it no room the same row stands for the cards,
 * whose tap closes the pane (docs/design/design-v1-look-pass-2.md 2.8).
 *
 * It stops at the active tool's options, so it never covers Select
 * several's Actions. Where that leaves it under one whole card, as with
 * the Ruler at 480 x 320 at 130%, the row stands for its cards too
 * (`forRoom`), uncapped, since a card cut to a strip takes no tap. Its tap
 * opens what it stands for (`asked`, barDock.ts askedAlerts): a waiting
 * roll's card at a phone's foot; or the cards where they are, down to the
 * toolbar over the tool's options, until a tap lands outside them or
 * nothing waits, when the first card fits whole there; or else the alerts
 * over the screen, a dialog from the safe top to the toolbar, or to the
 * screen's foot where even that is too short for the first card, with
 * Close, which Escape and Back close too, as does nothing left waiting. A
 * card unfolded in the column that leaves its first card no such room asks
 * the same way, so the card opened never folds into the row under the tap.
 * The column's cards are the ones it shows, never copies, so a half-answered
 * roll keeps its total.
 */
function FightAlerts() {
  const labels = useLabels();
  const { width, height } = useViewport();
  const panelOpen = useRoomView((s) => sheetOpen(s.local));
  const folded = useUnderSheet();
  const wide = width >= theme.layout.wideMinWidth;
  // A sheet docked on the right in phone landscape would sit under this column, so the column steps left of it.
  const sheetWidth = !wide && width > height && panelOpen ? Math.min(theme.layout.landscapeSheetWidth, width * 0.6) : 0;
  const zoom = useUiScale();
  // Under 600 px a player's waiting roll shows in a card at the screen's foot (rolls/PlayerRolls.tsx). The DM's cards stay in this column at any width, so the row's tap shows the column for them.
  const player = useRoomView((s) => s.you?.role === "player");
  const footRolls = player && width < CARD_MIN_WIDTH;

  useEffect(() => unlockAudioOnTap(), []);

  const { prompts, notices, dismissNotice, notify } = useLogAlerts();
  const timeUp = useTimeUp();
  const view = useRowFacts().view;
  const saves = usePendingSaves();
  const log = useRoomView((s) => s.view?.log);
  // No log is no room yet, which settles nothing.
  useSettledCardRolls(
    [...prompts.map((p) => ({ row: concentrationRow(p), answered: checkAnswered(log ?? [], p) })), ...saves.map((p) => ({ row: saveEndsRow(view, p), writes: writesTo(view, p.target) }))],
    log ? view.tokens : undefined,
  );
  const combat = useCombatAlerts();
  const local = useDismissed();
  // Keyed on the names, not the view, which changes with every op: the dock and Room read what this publishes.
  const who = prompts.map((p) => entryName(view, lineTarget(view, p.about), labels)).join("\n");
  /*
   * The dock's summary has no kind of its own for a save-ends, Regeneration
   * or recharge card (pages/fold.ts ColumnAlert), so they go as notices,
   * whose words are the card's own, keyed on their ids and words. A death
   * save and the turn card have kinds of their own (docs/design/design-v1-combat-controls.md 4.6).
   */
  const cardLines = [
    ...saves.map((p) => `${saveAlertId(p)}\t${saveEndsWords(entryName(view, p.target, labels), p.effect).head}`),
    ...combat.regenerations.map((c) => `${regenerationAlertId(c)}\t${regenerationText(c, combat.revives)}`),
    ...combat.recharges.map((c) => `${rechargeAlertId(c)}\t${rechargeWords(c.prompt.name, c.prompt.min)}`),
  ].join("\n");
  const deathLines = combat.deathSaves.map((c) => `${deathSaveAlertId(c)}\t${c.participant.name}`).join("\n");
  const turnLine = combat.turn ? JSON.stringify([combat.turn.id, combat.turn.name, combat.turn.label]) : "";
  const alerts = useMemo<ColumnAlert[]>(() => {
    const names = who.split("\n");
    const list: ColumnAlert[] = prompts.map((p, i) => {
      const name = names[i] ?? "";
      return { id: p.logId, kind: "concentration", who: name, says: `Concentration save for ${name}.` };
    });
    for (const line of deathLines ? deathLines.split("\n") : []) {
      const [id = "", name = ""] = line.split("\t");
      list.push({ id, kind: "deathSave", who: name, says: `Death save for ${name}.` });
    }
    if (timeUp.text) list.push({ id: timeUp.key, kind: "timeUp", says: timeUp.text });
    for (const line of cardLines ? cardLines.split("\n") : []) {
      const [id = "", text = ""] = line.split("\t");
      list.push({ id, kind: "notice", text, says: text });
    }
    for (const n of notices) list.push({ id: n.id, kind: "notice", text: n.text, says: n.text });
    if (turnLine) {
      const [id, name, label] = JSON.parse(turnLine) as [string, string, Label];
      list.push({ id, kind: "turn", who: name, label, says: `${turnTitle({ name })}.` });
    }
    return list;
  }, [prompts, notices, timeUp.text, timeUp.key, who, cardLines, deathLines, turnLine]);
  const publishColumn = usePublishAlerts(alerts);
  const top = useTopBars();

  // ------------------------------------------------ the lane it shares with the token bar
  const dock = useScoped(barDockSlot);
  const chrome = useStore(dock, (s) => s.chrome);
  // The column's foot ends over the on-screen keyboard while someone types (barDock.ts placedChrome), on the page as it is (Typing `page`). Its fold rules read the chrome alone.
  const typing = useStore(dock, (s) => s.typing);
  const placed = useMemo(() => (chrome ? placedChrome(chrome, typing) : null), [chrome, typing]);
  const noticesBottom = useStore(dock, (s) => s.notices);
  // The DM clock chip's open steps hold the lane like a lasting notice does: the column starts below them.
  const popoverFoot = useStore(dock, (s) => s.popoverFoot);
  const lasting = noticesBottom === null ? popoverFoot : popoverFoot === null ? noticesBottom : Math.max(noticesBottom, popoverFoot);
  const noticesSpanning = useStore(dock, (s) => s.noticesSpanning);
  const mapToasts = useStore(dock, (s) => s.mapToasts);
  const toastRow = useStore(dock, (s) => s.toastRow);
  const bar = useStore(dock, (s) => s.bar);
  const footYields = useStore(dock, (s) => s.footYields);
  const rollAsked = useStore(dock, (s) => s.columnRollAsked);
  const barSummary = useDockSummary("bar");
  const roomSummary = useDockSummary("room");
  const rolls = useAlertsSummaryEntry();
  /*
   * The turn card (docs/design/design-v1-combat-controls.md 4.2) folds to its 44 px
   * row under 600 px wide, and wherever the card unfolded would not stack
   * above a bar that shares the lane. It is drawn last and is never the
   * column's first card to the bar (firstCard skips it), so a turn card
   * alone never forces the summary row or moves the bar, and with other
   * cards it folds or is cut below them. Where even its row would meet the bar, a
   * card alone is left out of the column, one opened with Show too, which
   * comes back open as the bar goes, and the same uses stay in the
   * row's options and the bar. Its unfolded height is the last one drawn,
   * measured while it shows unfolded.
   *
   * A map pane drawn as a card has its place the same way, since the card
   * would cover its foot or its Close, for as long as that pane stands
   * (turnFold.ts madeWay). Show opens it over that pane for that turn.
   *
   * It folds too while a card asks this player for a roll, so the answer is
   * the one thing to do in the column. Shown meanwhile, it stays open for as
   * long as a card asks, and after it the card is as it was before.
   */
  const alertsDock = useScoped(dockSlot);
  const turnRef = useRef<HTMLElement | null>(null);
  const turnOpenHeight = useRef(0);
  const [turnFit, setTurnFit] = useState<TurnFit>("open");
  const narrow = width < DOCK_MIN_WIDTH;
  const turnShown = combat.turn !== null && local.shown.has(combat.turn.id);
  /*
   * On a small screen the open card can also leave the map under the least
   * worth framing in, beside a sheet or a big interface. Then the turn's
   * card opens as its row (turnFold.ts), which is settled as it first shows
   * and holds for that turn: opening or closing a panel never folds a card
   * the viewer is reading. A card still loading is a line or two tall, so
   * the turn is settled once it has loaded, in the render that draws it.
   * Only a card drawn open says how tall it is, so one that a narrow screen
   * or the token window shows as its row is settled when that has passed,
   * as when an upright phone is turned.
   */
  const [mapFold, setMapFold] = useState<{ id: string; folds: boolean } | null>(null);
  const foldedForMap = combat.turn !== null && mapFold?.id === combat.turn.id && mapFold.folds;
  const asking = useAskCardOpen();
  const [shownBesideAsk, setShownBesideAsk] = useState(false);
  if (shownBesideAsk && !asking) setShownBesideAsk(false);
  const [paneFit, setPaneFit] = useState<PaneFit | null>(null);
  const [shownOver, setShownOver] = useState<string | null>(null);
  const pane = useStore(alertsDock, (s) => s.paneCard?.of ?? null);
  const overPane = combat.turn !== null && pane !== null ? `${combat.turn.id} ${pane}` : null;
  if (shownOver !== null && shownOver !== overPane) setShownOver(null);
  const stand = useStore(alertsDock, (s) => s.paneCard?.stand);
  /** Which pane the card makes way for, in which turn, map and bars, as the pane itself was placed in them. None of them moves with the card. */
  const wayFor = (of: string | null | undefined, at: string | undefined) => (combat.turn !== null && of != null ? `${combat.turn.id} ${of} ${at}` : null);
  const besidePane = paneFit !== null && paneFit.of === wayFor(pane, stand) ? paneFit.fit : "open";
  const paneMeets = besidePane !== "open";
  const turnFolded = asking ? !shownBesideAsk : paneMeets ? shownOver === null : !turnShown && (narrow || foldedForMap || turnFit !== "open");
  const turnHidden = turnFit === "hidden" || (besidePane === "hidden" && shownOver === null);
  // A roll card folded at the screen's foot, for a compact bar or a screen too short for it, needs the row to stand for it, room or not (PlayerRolls.tsx).
  const forFootCard = !folded && footYields && barSummary !== null;
  // The first card's height as last drawn, which the row standing in for the cards keeps: measured afresh whenever what waits changes.
  const [firstHeight, setFirstHeight] = useState(0);
  const [asked, setAsked] = useState<AskedAlerts | null>(null);
  /*
   * A map pane drawn as a card where the lane leaves it no room beside the
   * cards has the row stand for them, with the pane's words, which win
   * over the token window's (pages/fold.ts summaryFor), and over the room's
   * since a tap must clear the pane first. Not while the cards were asked
   * for, as they then show where they are or over the screen.
   */
  const paneSummary = useDockSummary("pane");
  const paneLane = useStore(alertsDock, (s) => s.paneLane);
  const laneRow = summaryFor({ paneLane: folded || asked !== null ? null : (paneLane?.lane ?? null), barLane: bar?.lane ?? null });
  const forPane = drawsPaneRow({ paneLane: paneLane?.lane ?? null, barLane: bar?.lane ?? null, folded, asked: asked !== null, waiting: paneSummary !== null });
  const overlay = asked !== null && asked !== "column" && !folded;
  const heldTop = useRef<HeldTop>(null);
  const column = alertColumnTop({ chrome, alerts, rolls, turnHidden, folded, forFootCard, forPane, overlay, laneRow, barSummary, asked, roomSummary, firstHeight, height, noticesSpanning, zoom, lasting, mapToasts, held: heldTop.current });
  const { laneTop, colTop } = column;
  useLayoutEffect(() => {
    heldTop.current = heldAfter(column);
  }, [column.cardsWaiting, column.candidateCramped, column.heldKey, colTop]);
  const push = laneTop !== null && colTop !== null ? colTop - laneTop : 0;
  const toOptions = chrome ? height - chrome.top - chrome.bottom - push : Infinity;
  const cramped = !folded && roomSummary !== null && firstHeight > 0 && toOptions < EDGE + firstHeight;
  const forRoom = cramped && !asked && !forFootCard && !forPane;
  const summary = forPane ? paneSummary : forRoom ? roomSummary : barSummary;
  const summarized = forFootCard || forRoom || forPane || (!folded && laneRow === "bar" && summary !== null);
  useLayoutEffect(() => {
    if (dock.getState().columnCramped !== forRoom) dock.setState({ columnCramped: forRoom });
  }, [dock, forRoom]);
  useLayoutEffect(() => () => dock.setState({ columnCramped: false }), [dock]);
  useLayoutEffect(() => {
    if (dock.getState().columnWaits !== column.waits) dock.setState({ columnWaits: column.waits });
  }, [dock, column.waits]);
  useLayoutEffect(() => () => dock.setState({ columnWaits: false }), [dock]);
  // Room reads out what arrives under the pane's row as under the others (pages/fold.ts drawsPaneRow).
  useLayoutEffect(() => {
    if (dock.getState().columnPaneRow !== forPane) dock.setState({ columnPaneRow: forPane });
  }, [dock, forPane]);
  useLayoutEffect(() => () => dock.setState({ columnPaneRow: false }), [dock]);
  // What waits changed: the cards are measured again, which a hidden card cannot be. Asked for, they stay shown while anything waits, since opening a roll's card changes the summary's words too.
  const waits = roomSummary?.name ?? null;
  // The last alert answered over the screen takes the alerts and the row with it: focus goes to the map, never to the page (pages/mapFocus.ts).
  const focusMapNext = useRef(false);
  useLayoutEffect(() => {
    if (waits === null) {
      if (asked !== null && asked !== "column") focusMapNext.current = true;
      setAsked(null);
    }
    setFirstHeight(0);
  }, [waits]);
  useLayoutEffect(() => {
    if (dock.getState().alertsOverlay !== overlay) dock.setState({ alertsOverlay: overlay });
  }, [dock, overlay]);
  useLayoutEffect(() => () => dock.setState({ alertsOverlay: false }), [dock]);
  /*
   * A turn card alone gives the lane no first card (barDock.ts ColumnFacts),
   * so the lane stays "none" and the column ran down to the toolbar, over a
   * bar that crosses it: a player's card opened with Show stood over their
   * own bar, whose Apply and End turn then took no tap (LP32-B-CARD-1). Open
   * and over a bar, it stops 8 px above it as a stacked column does and
   * scrolls with "Scroll for more". Folding it would undo the viewer's own
   * Show. The cards' height is their own, not the column's, so the cap
   * never feeds back on what it reads.
   */
  const facts = useStore(dock, (s) => s.column);
  const turnOverBar =
    bar?.lane === "none" &&
    colTop !== null &&
    combat.turn !== null &&
    !turnFolded &&
    !turnHidden &&
    bar.box.left + bar.box.width > bar.laneLeft &&
    bar.box.top > colTop &&
    colTop + EDGE + (facts?.cover ?? facts?.content ?? Infinity) + EDGE > bar.box.top;
  const stacked = (bar?.lane === "stacked" || turnOverBar) && bar && colTop !== null ? columnRoom({ lane: "stacked", columnTop: colTop, bar: bar.box }) : null;
  const boxRef = useRef<HTMLDivElement | null>(null);
  const cardsRef = useRef<HTMLDivElement>(null);
  // A card answered or dismissed brings the next one's same button up under the finger. The column hangs from the top bars, but over the screen the cards scroll, and there the last one's leaving can bring the others down.
  const guard = usePressGuard(
    columnRows({ ...combat, prompts, saves, rolls, timeUp: timeUp.text ? timeUp.key : null, notices, turn: combat.turn !== null && !turnHidden }),
    !overlay,
  );
  // The turn's card stays in its place from one creature to the next, whose buttons are as new as another card's.
  const turnId = combat.turn?.id ?? null;
  useLayoutEffect(() => risesAnew(turnRef.current), [turnId]);
  // It would stand scrolled as the last one was left, with its title and whose attacks these are out of sight.
  useLayoutEffect(() => {
    const scroller = overlay ? cardsRef.current : boxRef.current;
    if (!scroller || !turnRef.current) return;
    const over = scroller.getBoundingClientRect().top + EDGE * zoom - turnRef.current.getBoundingClientRect().top;
    if (over > 0) scroller.scrollTop -= over / zoom;
  }, [turnId]);
  useCardsRise(cardsRef, drawnCards);
  /*
   * Where the summary row stands (barDock.ts raisedRow). Its place is under
   * the top bars and any lasting notice. Where that would put it over the
   * tool's option buttons, as in a fight at 480 x 320 at 130%, it rises, over
   * the turn band and then the top bar's row if it must. It never meets a
   * lasting notice, which paints above the column and would hide it, nor
   * the toast over the top bar's row, as the one row or whole, which would
   * take its tap (D-261024-23). Over a
   * button in the top bars it moves left into a gap between them, 8 px
   * clear of each, End turn above all, since a player who chose Later must
   * still be able to end their turn. `rowPlace` is how far it rose and
   * moved left, and how far in from its usual edges it stops, in the
   * column's own pixels. It never moves right, which would take the
   * column past the window: a gap to its right narrows it from the left.
   */
  const rowRef = useRef<HTMLButtonElement>(null);
  const [rowPlace, setRowPlace] = useState<RowPlace>(NOT_RAISED);
  const appliedPlace = useRef(rowPlace);
  appliedPlace.current = rowPlace;
  useLayoutEffect(() => {
    const row = rowRef.current;
    const box = boxRef.current;
    const header = box?.parentElement;
    /*
     * Beside an upright phone's strip or its expanded bar, the row keeps 8
     * px above the band's last 44 px over the bar (barDock.ts restFloor,
     * docs/design/design-v1-bar-compact.md 3.5), so a token can still be panned
     * in under it. Where no spot is left beside the resting strip, it
     * stands in the strip's header instead, its own tap kept, and the row
     * here is hidden meanwhile. The expanded bar's header draws no summary,
     * so beside it the row stands as high as its other rules allow, as with
     * no strip (review BB-OPUS-2).
     */
    const strip = bar?.mode === "span" && !folded ? bar.box.top : null;
    const rests = strip !== null && bar?.rests === true;
    const handTo = (handed: boolean) => {
      const was = dock.getState().headerSummary;
      const next = handed && summary ? { count: 1 + (Number.parseInt(summary.more.replace("+", ""), 10) || 0), name: summary.name, press: () => rowRef.current?.click() } : null;
      if (next === null ? was !== null : was === null || was.count !== next.count || was.name !== next.name) dock.setState({ headerSummary: next });
      if (row) row.style.visibility = handed ? "hidden" : "";
    };
    if (!row || !box || !header || !chrome) {
      handTo(false);
      setRowPlace(NOT_RAISED);
      return;
    }
    const r = row.getBoundingClientRect();
    const applied = appliedPlace.current;
    const usual = {
      left: r.left + (applied.shift - applied.insetLeft) * zoom,
      right: r.right + (applied.shift + applied.insetRight) * zoom,
      top: r.top + applied.lift * zoom,
      height: r.height,
    };
    const controls = Array.from(header.querySelectorAll("button"))
      .filter((b) => !box.contains(b) && !b.hasAttribute("data-rvtt-backdrop"))
      .map((b) => b.getBoundingClientRect());
    const rules = summaryRowRules({ usual, chrome, zoom, height, ceiling: header.firstElementChild?.getBoundingClientRect().top ?? 0, lasting, mapToasts, toastRow, controls });
    /*
     * Best above the whole of the tool's options, its hint included, where
     * a spot is left there, such as over the room's name at 480 x 320 at
     * 130%. Else above its buttons and readings, over the hint only. Where
     * no spot keeps above the tool's buttons, as with capped options
     * scrolled at 130%, the row lets that rule go too and stands as high
     * as the others allow, over as little of them as it can.
     */
    const overBand = strip === null ? Infinity : (strip - EDGE - theme.touch - EDGE) * zoom;
    const kept = { ...rules, floor: Math.min(rules.floor, overBand) };
    const place =
      raisedRow({ ...kept, floor: Math.min((height - chrome.bottom - theme.space(1)) * zoom, overBand) }) ?? raisedRow(kept) ?? (!rests ? raisedRow({ ...rules, floor: Infinity, highest: true }) : null);
    handTo(rests && place === null);
    const shift = place ? Math.max(0, Math.round((usual.left - place.left) / zoom)) : 0;
    const next = place
      ? {
          lift: Math.round((usual.top - place.top) / zoom),
          shift,
          insetLeft: Math.max(0, Math.ceil((place.left - (usual.left - shift * zoom)) / zoom)),
          insetRight: Math.max(0, Math.ceil((usual.right - shift * zoom - place.right) / zoom)),
        }
      : NOT_RAISED;
    // A measure taken with the place applied differs from the last only by rounding, so it keeps the place and draws nothing again.
    const near = (a: RowPlace, b: RowPlace) => Math.abs(a.lift - b.lift) <= 1 && Math.abs(a.shift - b.shift) <= 1 && Math.abs(a.insetLeft - b.insetLeft) <= 1 && Math.abs(a.insetRight - b.insetRight) <= 1;
    setRowPlace((prev) => (near(prev, next) ? prev : next));
  });
  // A column that goes takes its row out of the strip's header with it.
  useLayoutEffect(() => () => dock.setState({ headerSummary: null }), [dock]);
  // Asked for where they are, the cards stand over the tool's options until a tap lands outside them.
  useEffect(() => {
    if (asked !== "column") return;
    const off = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setAsked(null);
    };
    document.addEventListener("pointerdown", off, true);
    return () => document.removeEventListener("pointerdown", off, true);
  }, [asked]);
  // The alerts over the screen close with Close, Escape or Back, and focus goes back to the row that opened them.
  const focusRow = useRef(false);
  const closeOverlay = useCallback(() => {
    setAsked(null);
    focusRow.current = true;
  }, []);
  const back = () => {
    if (!backAnswersQuestion(boxRef.current)) closeOverlay();
  };
  useBackClose(overlay, back, "room");
  /*
   * So does a card's action that opens a panel (barDock.ts closeAlertsOverlay),
   * which would otherwise open out of reach behind them. The panel takes
   * focus, not the row, as Room's own buttons hand it to a panel they open.
   * A phone's sheet for that panel folds the column as it opens, which hides
   * the alerts already, so the ask is met whether they show now or not: they
   * must not come back over the screen when the sheet closes.
   */
  const closeAsks = useStore(dock, (s) => s.alertsClose);
  const closesHeard = useRef(closeAsks);
  const focusPanelNext = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (closesHeard.current === closeAsks) return;
    closesHeard.current = closeAsks;
    if (asked !== "overlay" && asked !== "fullScreen") return;
    setAsked(null);
    focusPanelNext.current = dock.getState().alertsClosePanel;
  }, [closeAsks, asked, dock]);
  const panelFocus = useScoped(panelFocusSlot);
  const speech = useScoped(speechRootsSlot);
  // Modal as a <dialog> is (lib/modalDialog.ts) without becoming one, which would mount its cards afresh and drop a half-typed total: the page behind takes no focus and no tap, and Tab keeps inside. The room's voices speak from it meanwhile.
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!overlay || !box) return;
    const undo = inertOutside(box, speech);
    const onKey = (e: KeyboardEvent) => containTab(box, e);
    box.addEventListener("keydown", onKey);
    return () => {
      box.removeEventListener("keydown", onKey);
      undo();
    };
  }, [overlay, speech]);
  /*
   * The Death save cards drawn open, for the announcer (announce/readers.ts
   * deathSaveMutes): a card that says its own result here stands for the
   * room's line of it. Folded under a sheet or the summary, it says nothing.
   */
  const shownCards = useScoped(shownCardsSlot);
  const shownKey = folded || summarized ? "" : combat.deathSaves.map((c) => `${c.id}\t${c.record}`).join("\n");
  const deathSavesNow = useRef(combat.deathSaves);
  deathSavesNow.current = combat.deathSaves;
  useLayoutEffect(() => {
    const cards = shownKey === "" ? [] : deathSavesNow.current.map((c) => ({ id: c.id, record: c.record, target: c.participant.target }));
    shownCards.setState({ cards, root: boxRef.current });
  }, [shownKey, shownCards]);
  useLayoutEffect(() => () => shownCards.setState({ cards: [], root: null }), [shownCards]);
  useEffect(() => {
    if (!overlay) return;
    const onKey = overlayEscape(closeOverlay);
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [overlay, closeOverlay]);
  // Measured again once closed, the cards stand in the column for a moment before the row returns, so focus waits for it.
  const mapFocus = useScoped(mapFocusSlot);
  // Dismiss and Done take their card away, so a keyboard's focus moves on rather than falling to the page.
  const dismissCard = (id: string, mark: string) => {
    handOnFromCard(cardsRef.current, () => focusMap(mapFocus));
    local.dismiss(id, mark);
  };
  useLayoutEffect(() => {
    // Once the alerts are gone, and the page behind them is no longer inert.
    if (focusPanelNext.current !== null && !overlay) {
      const panel = focusPanelNext.current;
      focusPanelNext.current = null;
      panelFocus.focus?.(panel);
      return;
    }
    if (focusMapNext.current && !overlay) {
      focusMapNext.current = false;
      focusRow.current = false;
      const active = document.activeElement;
      if (active === null || active === document.body || !active.isConnected) focusMap(mapFocus);
      return;
    }
    if (!focusRow.current || !rowRef.current) return;
    focusRow.current = false;
    // Where the cards all fit once closed, the row returns only with a later alert, and by then a field may have the focus.
    if (focusFree(document.activeElement, document.body, boxRef.current)) rowRef.current.focus({ preventScroll: true });
  });
  const overlayTitle = useId();
  const [clipped, setClipped] = useState(false);
  const columnRef = useCallback(
    (el: HTMLDivElement | null) => {
      boxRef.current = el;
      publishColumn(el);
    },
    [publishColumn],
  );

  // The cards as they stand over the map, for what brings a token into the map they leave (canvas/covers.ts).
  const covers = useScoped(coversSlot);
  useLayoutEffect(() => leaveReader(covers, "cards", () => columnBoxes(boxRef.current, cardsRef.current, rowRef.current)), [covers]);

  const columnMeasured = columnMeasure({
    cards: cardsRef, colTop, zoom, dock, alerts, rolls, summarized, folded, forFootCard, forRoom, overlay, rowLift: rowPlace.lift, turnFolded, turnHidden,
    isDrawn: drawn, firstHeight: firstCardHeight, setFirstHeight,
    observe: (el, measure) => {
      const observer = new ResizeObserver(measure);
      observer.observe(el);
      return () => observer.disconnect();
    },
  });
  useLayoutEffect(columnMeasured.effect, columnMeasured.deps);
  useLayoutEffect(() => () => dock.setState({ column: null }), [dock]);

  const settleTurn = () => {
    const cards = cardsRef.current;
    if (!combat.turn || !cards || summarized || folded || overlay) return;
    const el = turnRef.current;
    const at = el?.getBoundingClientRect();
    const all = cards.getBoundingClientRect();
    if (at && !turnFolded) turnOpenHeight.current = at.height / zoom;
    const top = (at ? at.top : all.top) / zoom;
    const alone = top - all.top / zoom < 1;
    const against = (box: Box | null | undefined) => {
      const across = !!box && box.left < all.right / zoom && box.left + box.width > all.left / zoom;
      return turnFitBy({ top, alone, open: turnOpenHeight.current, bar: across ? box : null });
    };
    setTurnFit(against(bar?.box));
    const { paneCard } = alertsDock.getState();
    const map = boxRef.current?.offsetParent?.getBoundingClientRect();
    // As the window or the side panel changes, the column stands by the map's new edge before the pane does, and the two are judged once both do.
    if (!map || paneCard?.mapWidth == null || Math.abs(paneCard.mapWidth - map.width / zoom) < 1) setPaneFit((was) => madeWay(was, wayFor(paneCard?.of, paneCard?.stand), against(paneCard)));
    if (at && !turnFolded && !narrow && chrome && colTop !== null && map && !combat.turn.loading && mapFold?.id !== combat.turn.id) {
      const card = { left: all.left / zoom, top: colTop, width: all.width / zoom, height: at.height / zoom };
      setMapFold({ id: combat.turn.id, folds: openCardHidesMap({ map: { width: map.width / zoom, height }, chrome, window: bar, card }) });
    }
  };
  const settle = useRef(settleTurn);
  useLayoutEffect(() => {
    settle.current = settleTurn;
    settleTurn();
  });
  // A pane by its thing moves with every pan of the map, so its box is heard here and the column is drawn again only where the card's fit changes.
  useLayoutEffect(
    () =>
      alertsDock.subscribe((s, was) => {
        if (s.paneCard !== was.paneCard) settle.current();
      }),
    [alertsDock],
  );

  // Up to 8 px hides no more than the last card's own foot, and the words of a card's row lie clear of it, so nothing is said over them.
  const clip = () => {
    const el = boxRef.current;
    setClipped(!!el && el.scrollHeight - el.clientHeight - el.scrollTop > EDGE);
  };
  useLayoutEffect(clip, [stacked, alerts]);
  // A card that grows, or a turn of the phone that shortens the column, cuts the cards with no scroll to say so.
  useLayoutEffect(() => {
    const box = boxRef.current;
    const cards = cardsRef.current;
    if (!box || !cards) return;
    const observer = new ResizeObserver(clip);
    observer.observe(box);
    observer.observe(cards);
    return () => observer.disconnect();
  }, []);

  // The summary row's tap hides the bar, and once the cards show again, opens a roll that waits for this viewer or focuses the alert it named, as the dock's does. `barAway: false` leaves the token bar as it was for the roll.
  const [showAfter, setShowAfter] = useState<(ShowAsk & { barAway?: boolean }) | null>(null);
  useLayoutEffect(() => {
    if (!showAfter || summarized) return;
    // Drawn again once the bar steps aside, the cards may turn out to have no room for one whole card: measured now, they open where they fit before the request is met.
    const cards = cardsRef.current;
    const first = cards ? firstCardHeight(cards) / zoom : 0;
    const footRoll = showAfter.kind === "rolls" && footRolls;
    if (!asked && !footRoll && chrome && first > 0 && toOptions < EDGE + first) {
      setAsked(askedWhere(first));
      return;
    }
    setShowAfter(null);
    if (showAfter.kind === "rolls") rolls?.open({ barAway: showAfter.barAway ?? true });
    else focusAlert(boxRef.current, showAfter.first);
  });
  /*
   * A summary on a map pane's edge (pages/RoomDock.tsx PaneDockRow) closes
   * the pane and asks for what it named (pages/fold.ts DockState.showAsk).
   * Once the column unfolds the ask is met as this column's own row's tap:
   * the token bar steps aside where it holds the row's lane, the cards open
   * over the tool's options or the screen where they have no room for one
   * whole card, then the roll opens or the alert takes focus. The bar stays
   * where the cards show beside it.
   */
  const showAsk = useStore(alertsDock, (s) => s.showAsk);
  const putBarAside = usePutBarAside();
  const showTurn = (on: boolean) => {
    if (asking) setShownBesideAsk(on);
    else if (paneMeets) setShownOver(on ? overPane : null);
    else if (combat.turn) local.show(combat.turn.id, on);
  };
  /** Asks for what a summary named. A turn card opens with it, before the cards are measured, or the tap would bring back a folded line that wants a second one. */
  const showNamed = (ask: ShowAsk & { barAway?: boolean }) => {
    if (ask.kind === "alert" && ask.first.kind === "turn") showTurn(true);
    setShowAfter(ask);
  };
  useLayoutEffect(() => {
    if (!showAsk || folded) return;
    alertsDock.setState({ showAsk: null });
    const barLane = bar?.lane === "summary";
    if (barLane) putBarAside();
    if (forFootCard) {
      rolls?.open({ barAway: true });
      return;
    }
    showNamed({ ...showAsk, barAway: barLane });
  }, [showAsk, folded, alertsDock, bar, putBarAside, forFootCard, rolls]);

  // Where the cards show once asked for (barDock.ts askedAlerts), from the first card's height and the room the bars leave.
  const askedWhere = (first = firstHeight): AskedAlerts =>
    chrome
      ? askedAlerts({ first, column: height - chrome.top - chrome.toolbar - push, overlay: height - chrome.safe.top - chrome.toolbar - OVERLAY_HEAD - 2 * OVERLAY_PAD })
      : "column";
  /*
   * The tap on the row beside the token bar asks for the cards it stands
   * for, and the bar steps aside. Where the cards, drawn again, turn out to
   * have no room for one whole card, the column's own row stands for them
   * now, and the tap asks as that row's tap would, so one tap is enough.
   */
  // Asked for, the cards keep to where they fit as the room changes, such as a turn band arriving over an open column: the first card goes over the screen where the column no longer holds it whole, and back.
  useLayoutEffect(() => {
    if (!asked || !chrome || firstHeight <= 0) return;
    const where = askedWhere();
    if (where !== asked) setAsked(where);
  });
  // A roll's card opened in the column by its chip asks as the row's tap would, the chip being in the column too: once, so Close on the alerts over the screen holds.
  const rollPending = useRef(false);
  const rollBefore = useRef(false);
  // When a card was last opened by its toggle with room for it. It may come down over a toast, which then goes above the cards and leaves them none.
  const unfoldedAt = useRef(Number.NEGATIVE_INFINITY);
  useLayoutEffect(() => {
    if (rollAsked && !rollBefore.current) rollPending.current = true;
    if (!rollAsked) rollPending.current = false;
    rollBefore.current = rollAsked;
    if (rollPending.current && forRoom) {
      rollPending.current = false;
      setAsked(askedWhere());
      return;
    }
    if (forRoom && performance.now() - unfoldedAt.current < UNFOLDED_MS) {
      unfoldedAt.current = Number.NEGATIVE_INFINITY;
      setAsked(askedWhere());
      return;
    }
    if (!showAfter || !forRoom) return;
    if (showAfter.kind === "rolls" && footRolls) {
      setShowAfter(null);
      rolls?.open({ barAway: showAfter.barAway ?? true });
      return;
    }
    setAsked(askedWhere());
  });
  /*
   * A card unfolded by its own toggle in the column asks as the row's tap
   * would, where it leaves the first card too tall for the room above the
   * tool's options. Without this the cards folded into the row a frame
   * after the tap, so the card just opened went away (D-261106-391). The
   * card is measured on the next frame, once React has drawn it open, and
   * the ask is drawn before that frame paints. A toast the open card moves
   * above the cards takes their room some frames later, and they ask then
   * (`unfoldedAt`).
   */
  const unfoldAsks = useRef<(firstPx: number) => AskedAlerts | null>(() => null);
  unfoldAsks.current = (firstPx) => unfoldAsk({ first: firstPx / zoom, toOptions, waiting: roomSummary !== null, folded, asked: asked !== null, forFootCard, forPane, where: askedWhere });
  useEffect(() => {
    const cards = cardsRef.current;
    if (!cards) return;
    let frame = 0;
    // On the cards' own box, so it hears the click before React's root listener toggles the card.
    const onClick = (e: MouseEvent) => {
      const toggle = e.target instanceof Element ? e.target.closest("button[aria-expanded='false']") : null;
      if (!toggle || !cards.contains(toggle)) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (toggle.getAttribute("aria-expanded") !== "true") return;
        const where = unfoldAsks.current(firstCardHeight(cards));
        if (where) flushSync(() => setAsked(where));
        else unfoldedAt.current = performance.now();
      });
    };
    cards.addEventListener("click", onClick);
    return () => {
      cancelAnimationFrame(frame);
      cards.removeEventListener("click", onClick);
    };
  }, []);

  /*
   * The column scrolls as a whole once its cards outgrow the room between
   * the bars: a concentration card over the DM's roll desk, or a roll card
   * over two chips in a landscape phone, pushed the last button under the
   * toolbar, where it showed through and took no tap. A scrolling box
   * clips what it holds, the cards' shadows included, so the box reaches
   * past its cards by padding: SHADOW_ROOM at the left where the window
   * has it and at the foot (but over a stacked bar), and only the 8 px
   * margin at the right, so it never reaches past the screen or a
   * landscape sheet, and a card scrolled into view never scrolls the room
   * (LPD-DMPHONE-4). The box itself runs from the top bar to the active
   * tool's options or the toolbar, or to 8 px above a stacked token bar,
   * and no further, since what scrolls through its padding shows there,
   * and scroll-padding keeps a card that takes focus clear of it.
   */
  // The right safe area as the map sees it: none beside the side panel (theme.safe.mapRight).
  const rightPad = sheetWidth > 0 ? `${EDGE}px` : `calc(${theme.safe.mapRight} + ${EDGE}px)`;
  // The safe areas and a sheet take their share of the width (barDock.ts columnCards, the same rule in numbers).
  const cardWidth = `min(${CARD_MAX}px, calc(100% - ${sheetWidth + 2 * EDGE}px - ${theme.safe.left} - ${sheetWidth > 0 ? "0px" : theme.safe.mapRight}))`;
  // The shadow's room at the left, but never past the window's left edge on a phone the cards span.
  const leftPad = `min(${SHADOW_ROOM}px, calc(100% - ${cardWidth} - ${rightPad}))`;
  return (
    <div
      ref={columnRef}
      hidden={folded}
      onScroll={clip}
      {...(overlay ? { role: "dialog", "aria-modal": true, "aria-labelledby": overlayTitle } : null)}
      style={{
        position: "absolute",
        top: `calc(100% + ${push - (summarized ? rowPlace.lift : 0)}px)`,
        right: sheetWidth + (summarized ? rowPlace.shift : 0),
        width: `calc(${cardWidth} + ${leftPad} + ${rightPad})`,
        // Before Room has measured its bars: the screen's height in the zoomed bar's own pixels (features/device/layout.ts), less the bars.
        // Summarized, the row is all it holds, and it always shows whole, however little the bars leave.
        maxHeight: summarized
          ? undefined
          : stacked !== null
            ? stacked + EDGE
            : placed
              ? Math.max(0, (typing?.page ?? height) - placed.top - (asked === "column" ? placed.toolbar : placed.bottom) - push)
              : `calc(${screenHeight(100)} - ${theme.safe.top} - ${theme.safe.bottom} - ${top + theme.layout.toolbar + push}px)`,
        // Stacked over the bar, the foot keeps no shadow room: it would count as more to scroll to, and the bar sits 8 px below anyway.
        padding: `${EDGE}px ${rightPad} ${stacked !== null ? 0 : SHADOW_ROOM}px ${leftPad}`,
        scrollPadding: `${EDGE}px 0 ${stacked !== null ? 0 : SHADOW_ROOM}px`,
        overflowY: "auto",
        overscrollBehavior: "contain",
        display: "flex",
        flexDirection: "column",
        alignItems: "stretch",
        gap: theme.space(2),
        pointerEvents: "none",
        // Over the screen: from the safe top to the toolbar, or to the screen's foot, edge to edge on an opaque fill, its body scrolling under its header.
        ...(overlay && placed
          ? {
              top: theme.safe.top,
              left: 0,
              right: 0,
              width: "auto",
              // Over the whole screen it stops at the visible area's foot while someone types, so its body scrolls the field above the keyboard.
              height: `calc(${asked === "fullScreen" ? (typing?.bottom ?? height) : (typing?.page ?? height) - placed.toolbar}px - ${theme.safe.top})`,
              maxHeight: undefined,
              padding: 0,
              overflowY: "hidden",
              gap: 0,
              background: theme.color.surface,
              pointerEvents: "auto",
            }
          : null),
      }}
    >
      {overlay ? (
        // Every sheet and dialog's header, in its one-row form, inside the safe areas the screen's edges keep.
        <div style={{ flex: "none", padding: `0 ${theme.safe.mapRight} 0 ${theme.safe.left}` }}>
          <SheetHeader title="Alerts" titleId={overlayTitle} compact divider closeLabel="Close" onClose={closeOverlay} />
        </div>
      ) : null}
      {summarized && summary ? (
        <SummaryButton
          ref={rowRef}
          summary={summary}
          cardsHere
          onClick={() => {
            // As the row on a sheet pane's edge (pages/RoomDock.tsx PaneDockRow): the pane closes, and once the cards are back the column meets the ask.
            if (forPane) {
              alertsDock.setState({ showAsk: summary.first.kind === "rolls" && rolls?.waiting ? { kind: "rolls" } : { kind: "alert", first: summary.first } });
              paneLane?.close();
              return;
            }
            putBarAside();
            // A card at a phone's foot opens at once, since it may stay folded for want of room until asked for, and the column has no room to show it.
            if (forFootCard || (forRoom && rolls?.waiting && footRolls)) {
              rolls?.open({ barAway: true });
              return;
            }
            if (forRoom) setAsked(askedWhere());
            showNamed(rolls?.waiting ? { kind: "rolls" } : { kind: "alert", first: summary.first });
          }}
          style={{ minHeight: SUMMARY_ROW, marginLeft: rowPlace.insetLeft, marginRight: rowPlace.insetRight }}
        />
      ) : null}
      <div
        {...guard}
        ref={cardsRef}
        hidden={summarized}
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "stretch",
          gap: theme.space(2),
          ...(overlay
            ? {
                flex: 1,
                minHeight: 0,
                overflowY: "auto",
                overscrollBehavior: "contain",
                padding: `${OVERLAY_PAD}px calc(${theme.safe.mapRight} + ${theme.space(3)}px) ${asked === "fullScreen" ? `calc(${theme.safe.bottom} + ${OVERLAY_PAD}px)` : `${OVERLAY_PAD}px`} calc(${theme.safe.left} + ${theme.space(3)}px)`,
              }
            : null),
        }}
      >
        {/* In the order columnRows names. */}
        {prompts.map((p) => (
          <ConcentrationCard key={p.logId} prompt={p} onResult={notify} />
        ))}
        {saves.map((p) => (
          <SaveEndsCard key={p.effect.due.id} pending={p} onResult={notify} />
        ))}
        {combat.regenerations.map((c) => (
          <RegenerationCard key={c.id} card={c} revives={combat.revives} onDismiss={() => dismissCard(c.id, c.mark)} />
        ))}
        {combat.deathSaves.map((c) => (
          <DeathSaveCard key={c.id} card={c} waits={c.waits} onDismiss={() => dismissCard(c.id, c.mark)} />
        ))}
        {combat.recharges.map((c) => (
          <RechargeCard key={c.id} card={c} onDismiss={() => dismissCard(c.id, c.mark)} />
        ))}
        {/* No box of its own, so the rolls' cards and chips stay items of the column. */}
        <div data-alert="rolls" style={{ display: "contents" }}>
          <RollAlerts />
        </div>
        {timeUp.text ? <AlertLine kind="timeUp" text={timeUp.text} danger lead={<Icon name="timer" size="sm" />} onDismiss={timeUp.dismiss} /> : null}
        {notices.map((n) => (
          <AlertLine key={n.id} kind="notice" id={n.id} text={n.text} suffix={n.suffix} lead={n.key && effectHasArt(n.key) ? <EffectArt effectKey={n.key} size={theme.icon.sm} /> : undefined} onDismiss={() => dismissNotice(n.id)} />
        ))}
        {/* Last, since it lasts the whole turn and gives way: the card above it is the column's real first card, which the bar keeps whole (design 4.6). */}
        {combat.turn && !turnHidden ? (
          <TurnCard
            cardRef={turnRef}
            model={combat.turn}
            folded={turnFolded}
            foldable={!turnHidden && (asking || paneMeets || narrow || foldedForMap || turnFit !== "open")}
            onShow={showTurn}
            onDismiss={() => combat.turn && dismissCard(combat.turn.id, TURN_MARK)}
          />
        ) : null}
      </div>
      {/* Wherever the column cuts its cards, such as at the toolbar on a phone held sideways. Its foot keeps the shadow's room unless it stands over a docked bar. */}
      {clipped ? <ScrollForMore inset={stacked !== null ? 0 : SHADOW_ROOM} gap={theme.space(2)} /> : null}
    </div>
  );
}

/**
 * The first card as drawn: the first child with a box, looking inside a
 * wrapper with `display: contents` or a marked stack, as the rolls use.
 * A card's own grid stays whole. A turn card is never
 * it: it lasts the whole turn, so it never moves the bar or forces the
 * summary row (docs/design/design-v1-combat-controls.md 4.2). Toast clearance
 * separately reads the whole column, so it counts turn cards too.
 */
export function firstCard(cards: HTMLElement): HTMLElement | null {
  for (const child of cards.children) {
    if (!(child instanceof HTMLElement) || child.dataset.alert === "turn") continue;
    if (isWrapper(child)) {
      const inner = firstCard(child);
      if (inner) return inner;
      continue;
    }
    if (child.getBoundingClientRect().height > 0) return child;
  }
  return null;
}

/** The cards as drawn, the turn card and each chip among them, or the row that stands for them, each cut to the part of the column that shows. */
export function columnBoxes(column: HTMLElement | null, cards: HTMLElement | null, row: HTMLElement | null): Drawn[] {
  if (!column || !cards) return [];
  const clip = column.getBoundingClientRect();
  // Handed to the strip's header, the row keeps its box and draws nothing.
  const summary = row && row.style.visibility !== "hidden" ? [row] : [];
  return [...summary, ...drawnCards(cards)].flatMap((el) => shownPart(el.getBoundingClientRect(), clip) ?? []);
}

/** Every card in a stack, looking inside the wrappers firstCard looks inside. */
function drawnCards(stack: HTMLElement): HTMLElement[] {
  return [...stack.children].flatMap((child) => {
    if (!(child instanceof HTMLElement)) return [];
    return isWrapper(child) ? drawnCards(child) : [child];
  });
}

/** A child of the column that only holds cards: one with no box of its own, or a marked stack, as the rolls use. */
const isWrapper = (el: HTMLElement) => el.dataset.alertStack !== undefined || getComputedStyle(el).display === "contents";

/** How long after its tap a card counts as just opened: past the frames in which a toast makes way for it, and no longer, so what comes later opens nothing over the screen. */
const UNFOLDED_MS = 500;

/**
 * Where a card the viewer has just unfolded in the column asks for the
 * cards, as the summary row's tap would (barDock.ts askedAlerts), or null
 * where the column keeps them as they are: the first card, `first` tall now,
 * still fits whole above the tool's options, or something else already
 * hides or shows them. A row stands for the cards only while something
 * waits (`waiting`), so with nothing waiting the column keeps them too.
 */
export function unfoldAsk(a: { first: number; toOptions: number; waiting: boolean; folded: boolean; asked: boolean; forFootCard: boolean; forPane: boolean; where(first: number): AskedAlerts }): AskedAlerts | null {
  if (a.folded || a.asked || a.forFootCard || a.forPane || !a.waiting || a.first <= 0) return null;
  return a.toOptions < EDGE + a.first ? a.where(a.first) : null;
}

/** The first card's height as drawn (firstCard). */
export function firstCardHeight(cards: HTMLElement): number {
  return firstCard(cards)?.getBoundingClientRect().height ?? 0;
}

/** The alert cards' measures, in the interface's px, or null while they are not drawn. Folding keeps one card, but a toast must clear all the cards still drawn below it. */
export function measureCards(cards: HTMLElement, zoom: number, isDrawn: (el: HTMLElement) => boolean, firstHeight: (el: HTMLElement) => number): { content: number; first: number; cover: number } | null {
  return isDrawn(cards) ? { content: cards.getBoundingClientRect().height / zoom, first: firstHeight(cards) / zoom, cover: cards.getBoundingClientRect().height / zoom } : null;
}

type ColumnDock = { getState(): { column: ColumnFacts | null; bar?: { lane?: string } | null }; setState(patch: { column: ColumnFacts | null }): void };

/**
 * The cards' measures while they are drawn, as a layout effect and the
 * dependencies it reruns on. Folded or summarized they keep the last ones, so
 * hiding them never reads as having none, at the column's top now
 * (barDock.ts columnFacts). The rolls summary also brings trap and save cards
 * from the child desk. They are measured before paint so their waiting toasts
 * can move below them, and again as soon as a fold or hide changes the cards,
 * without waiting for the ResizeObserver.
 */
export function columnMeasure(a: {
  cards: { readonly current: HTMLElement | null };
  colTop: number | null;
  zoom: number;
  dock: ColumnDock;
  alerts: unknown;
  rolls: unknown;
  summarized: boolean;
  folded: boolean;
  forFootCard: boolean;
  forRoom: boolean;
  overlay: boolean;
  rowLift: number;
  turnFolded: boolean;
  turnHidden: boolean;
  isDrawn: (el: HTMLElement) => boolean;
  firstHeight: (el: HTMLElement) => number;
  setFirstHeight(height: number): void;
  observe(el: HTMLElement, measure: () => void): () => void;
}): { effect(): (() => void) | undefined; deps: readonly unknown[] } {
  const { colTop, zoom, dock } = a;
  return {
    deps: [dock, colTop, zoom, a.alerts, a.rolls, a.summarized, a.folded, a.forFootCard, a.forRoom, a.overlay, a.rowLift, a.turnFolded, a.turnHidden],
    effect() {
      // Read when the effect runs: the cards' box is attached by then, and not at the render that makes this.
      const cards = a.cards.current;
      if (!cards || colTop === null) return;
      // Where the summary row stands while it has risen over the bars, so a bar under it may take the room it left.
      const row = a.summarized && a.rowLift > 0 ? colTop - a.rowLift : undefined;
      const measure = () => {
        // The row standing in for a folded foot card, or for cards with no room, is the column's first card then, so the bar keeps below it, wherever it stands.
        if ((a.forFootCard || a.forRoom) && dock.getState().bar?.lane !== "summary") {
          const top = row ?? colTop;
          const prev = dock.getState().column;
          if (prev?.top !== top || prev.first !== SUMMARY_ROW || prev.content !== SUMMARY_ROW) dock.setState({ column: { top, content: SUMMARY_ROW, first: SUMMARY_ROW } });
          return;
        }
        // Over the screen the cards are as wide as it, so they say nothing of the column: its last measures stand.
        if (a.overlay) return;
        const measured = measureCards(cards, zoom, a.isDrawn, a.firstHeight);
        if (measured) a.setFirstHeight(measured.first);
        const prev = dock.getState().column;
        const next = columnFacts(prev, { top: colTop, measured, ...(row === undefined ? null : { row }) });
        if (next !== prev) dock.setState({ column: next });
      };
      measure();
      return a.observe(cards, measure);
    },
  };
}

/** The cards the column holds on one render, and where its top stands. */
export type HeldTop = { key: string; top: number | null } | null;

/**
 * Where focus goes once a card's Dismiss or Done took the card away
 * (designs/fe focus 1.8, D-261222-082): the next card the column still
 * draws, else the column's first, else `fallback`, the map. Only a pressed
 * control that held focus hands it on (lib/handFocus.ts).
 */
export function handOnFromCard(column: HTMLElement | null, fallback: () => void): void {
  const pressed = document.activeElement;
  const card = pressed instanceof HTMLElement ? pressed.closest<HTMLElement>("[data-alert]") : null;
  if (!column || !card || !column.contains(card)) return;
  const later = [...column.querySelectorAll<HTMLElement>("[data-alert]")].filter((el) => !el.contains(card) && !card.contains(el) && (card.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0);
  handFocusTo(() => ({
    focus: () => {
      const next = later.map(cardFocusTarget).find(drawn);
      if (next) revealAndFocus(next);
      else if (!focusAlert(column, null)) fallback();
    },
  }));
}

/** A card itself where it takes focus from script, else its first control. */
function cardFocusTarget(el: HTMLElement): HTMLElement | null {
  if (!el.isConnected) return null;
  if (el.hasAttribute("tabindex")) return el;
  return el.querySelector<HTMLElement>("button:not([disabled]), [tabindex], input, select, textarea, a[href]");
}

/** Closes the alerts overlay on an Escape no popover has used, and keeps the room's own Escape listener from also seeing it. An input method's Escape only ends its composing. */
export function overlayEscape(close: () => void): (e: KeyboardEvent) => void {
  return (e) => {
    if (e.key !== "Escape" || e.defaultPrevented || isComposing(e) || escapeIsTaken(e.target)) return;
    e.stopPropagation();
    close();
  };
}

/**
 * What stands in the alerts column from the top down, for its guard against a
 * double tap (components/rowsInPlace.ts). The alerts themselves are listed for
 * the summary's words, in another order and without the rolls. The turn's card
 * goes by its place alone, since the next turn's comes up there and moves no
 * other.
 */
export function columnRows(a: {
  prompts: readonly { logId: string }[];
  saves: readonly { effect: { due: { id: string } } }[];
  regenerations: readonly { id: string }[];
  deathSaves: readonly { id: string }[];
  recharges: readonly { id: string }[];
  rolls: { drawnRows?: readonly string[] } | null;
  timeUp: string | null;
  notices: readonly { id: string }[];
  turn: boolean;
}): string[] {
  return [
    ...a.prompts.map((p) => `concentration:${p.logId}`),
    ...a.saves.map((p) => `save:${p.effect.due.id}`),
    ...a.regenerations.map((c) => `regeneration:${c.id}`),
    ...a.deathSaves.map((c) => `deathSave:${c.id}`),
    ...a.recharges.map((c) => `recharge:${c.id}`),
    ...(a.rolls?.drawnRows ?? []),
    ...(a.timeUp !== null ? [a.timeUp] : []),
    ...a.notices.map((n) => `notice:${n.id}`),
    ...(a.turn ? ["turn"] : []),
  ];
}

/**
 * Where the alerts column's top stands, and the cards it draws. Only the same
 * cards in the same lane keep the push a toast gave them (`held`). Compared
 * during render so a replacement or layout move never paints with the
 * previous latch.
 */
export function alertColumnTop(a: {
  chrome: { top: number; bottom: number } | null;
  alerts: readonly { id: string; kind: string }[];
  rolls: { drawnIds?: readonly string[] } | null;
  turnHidden: boolean;
  folded: boolean;
  forFootCard: boolean;
  forPane: boolean;
  overlay: boolean;
  laneRow: string | null;
  barSummary: object | null;
  asked: string | null;
  roomSummary: object | null;
  firstHeight: number;
  height: number;
  noticesSpanning: boolean;
  zoom: number;
  lasting: number | null;
  mapToasts: { keptBottom: number | null } | null;
  held: HeldTop;
}) {
  const { chrome } = a;
  const laneTop = chrome ? chrome.top + EDGE : null;
  const columnHidden = a.folded || a.forFootCard || a.forPane || a.overlay || (a.laneRow === "bar" && a.barSummary !== null);
  const drawnIds = columnHidden ? [] : [...a.alerts.filter((alert) => alert.kind !== "turn" || !a.turnHidden).map((alert) => `${alert.kind}:${alert.id}`), ...(a.rolls?.drawnIds ?? [])];
  const cardsWaiting = drawnIds.length > 0;
  const waits = a.alerts.length > 0 || (a.rolls?.drawnIds?.length ?? 0) > 0;
  const heldKey = JSON.stringify([[...new Set(drawnIds)].sort(), laneTop, a.noticesSpanning, a.zoom]);
  const keptTop = cardsWaiting && a.held?.key === heldKey ? a.held.top : null;
  const keptBottom = a.mapToasts?.keptBottom ?? null;
  const candidateTop = laneTop === null ? null : columnTop(laneTop, a.lasting, keptBottom, keptTop);
  // A latch that would hide the cards cannot keep their buttons in place.
  // Drop it before the final cramped check, so release cannot toggle a fold.
  const candidateCramped = !a.asked && a.roomSummary !== null && a.firstHeight > 0 && chrome !== null && candidateTop !== null && a.height - chrome.bottom - candidateTop < a.firstHeight;
  const colTop = candidateCramped && laneTop !== null ? columnTop(laneTop, a.lasting, keptBottom) : candidateTop;
  return { laneTop, columnHidden, drawnIds, waits, cardsWaiting, heldKey, candidateCramped, colTop };
}

/** What the column keeps for the next render once this one is committed. */
export function heldAfter(column: { cardsWaiting: boolean; candidateCramped: boolean; heldKey: string; colTop: number | null }): HeldTop {
  return column.cardsWaiting && !column.candidateCramped ? { key: column.heldKey, top: column.colTop } : null;
}

/** The raised summary row's rules (barDock.ts raisedRow), in screen px. Its shadow keeps inside the window, and it must clear map toasts too, including one waiting for a card that cannot fit yet. */
export function summaryRowRules(a: {
  usual: { left: number; right: number; top: number; height: number };
  chrome: { safe: { left: number }; top: number; controls: number };
  zoom: number;
  height: number;
  ceiling: number;
  lasting: number | null;
  mapToasts: { top: number; bottom: number } | null;
  toastRow: { top: number; bottom: number } | null;
  controls: readonly { left: number; top: number; right: number; bottom: number }[];
}): Parameters<typeof raisedRow>[0] {
  const { zoom, chrome, lasting, mapToasts, toastRow } = a;
  return {
    row: a.usual,
    // The row keeps out of the safe area and its shadow inside the window. A notch's inset already holds the shadow's room, so the two do not add up: summed, they cost a phone held sideways at 130% its one gap over the room's name.
    minLeft: Math.max(chrome.safe.left, SHADOW_ROOM) * zoom,
    ceiling: a.ceiling,
    floor: (a.height - chrome.controls - theme.space(1)) * zoom,
    taken: [...(lasting === null ? [] : [{ top: chrome.top * zoom, bottom: (lasting + theme.space(1)) * zoom }]), ...(mapToasts === null ? [] : [{ top: (mapToasts.top - EDGE) * zoom, bottom: (mapToasts.bottom + EDGE) * zoom }]), ...(toastRow === null ? [] : [{ top: toastRow.top - EDGE * zoom, bottom: toastRow.bottom + EDGE * zoom }])],
    controls: a.controls,
    gap: EDGE * zoom,
    minWidth: theme.touch * zoom,
  };
}

/** The alerts over the screen: their header's height, SheetHeader's one row with its rule, and the padding above and below their cards. */
const OVERLAY_HEAD = theme.touch + theme.line.border;
const OVERLAY_PAD = theme.space(2);

/**
 * A time-up or a notice in the column: its words as a status, read out as
 * it arrives, and a quiet Dismiss. As a whole card that was a button, a
 * reader met no button and a tap dismissed it with nothing to say it would
 * (docs/design/design-v1-look-pass-2.md D27). Focusable from script, not by Tab,
 * so a summary's tap can show it (pages/fold.ts focusAlert).
 */
function AlertLine(props: { kind: "timeUp" | "notice"; id?: string; text: string; suffix?: string; danger?: boolean; lead?: ReactNode; onDismiss(): void }) {
  return (
    <section
      role="group"
      aria-label={props.text}
      tabIndex={-1}
      data-focus-home=""
      data-alert={props.kind}
      data-alert-id={props.id}
      style={{ ...card, display: "flex", alignItems: "center", gap: theme.space(2), minHeight: theme.touch, ...(props.danger ? { borderColor: theme.color.danger } : null) }}
    >
      {/* Its kind before its words: the timer for time up, the effect's own art for one that ended (docs/design/design-v1-icons-2.md 4). Dismiss is the close every card's header draws, which leaves the words more room than they had. */}
      {props.lead ? <span style={{ flex: "none", display: "grid", placeItems: "center", color: props.danger ? theme.color.dangerText : theme.color.textMuted }}>{props.lead}</span> : null}
      <p role="status" style={{ flex: 1, minWidth: 0, margin: 0, fontSize: theme.font.body14 }}>
        <RollResultLine text={props.text} suffix={props.suffix} />
      </p>
      <Leave sign="close" onClick={props.onDismiss}>{`Dismiss ${props.text.replace(/[.!]+$/, "")}`}</Leave>
    </section>
  );
}

/** Where the summary row stands against its usual place (FightAlerts `rowPlace`): how far it rose and moved left, and how far in from each edge it stops. */
type RowPlace = { lift: number; shift: number; insetLeft: number; insetRight: number };
const NOT_RAISED: RowPlace = { lift: 0, shift: 0, insetLeft: 0, insetRight: 0 };
