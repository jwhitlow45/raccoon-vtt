import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode, type Ref, type RefObject } from "react";
import { flushSync } from "react-dom";
import { useStore } from "zustand";
import { useShallow } from "zustand/react/shallow";
import {
  barDockSlot,
  columnEdges,
  DEFAULT_CHROME,
  EDGE,
  freeArea,
  noticePlace,
  paneToastTop,
  restFloor,
  SUMMARY_ROW,
  type Chrome,
  type Typing,
} from "../canvas/barDock.ts";
import { BarWidthProbe } from "../canvas/BarWidthProbe.tsx";
import { SceneLoadingOverlay } from "../canvas/SceneLoading.tsx";
import { MapStage } from "../canvas/Stage.tsx";
import { ActionRow, Go, GoRow, Leave, Line, Main } from "../components/kinds/index.ts";
import { ReconnectNotice, useReconnectDue } from "../components/ConnectionStatus.tsx";
import { Card, Page } from "../components/Field.tsx";
import { pageDots } from "../components/HeaderDots.tsx";
import { SectionLabel } from "../components/Panel.tsx";
import { returnFocusAfterSheet, sheetFocusSlot, useAlertsSummaryEntry, useDockSummaryButton } from "../components/sheetFocus.ts";
import { SheetHeader } from "../components/SheetHeader.tsx";
import { NextStepNotice } from "../features/nextStep/NextStepNotice.tsx";
import { QuietLoadNotice } from "./QuietLoadNotice.tsx";
import { useTypedHold } from "./typedHold.ts";
import { UpdateNotice } from "./UpdateNotice.tsx";
import { dockedBarEdge, noticesBesideBar, noticesBesideSheet, noticesDock, phoneToastRoom, lowerFloor, rowFootOf, toastStartTop } from "./toastPlacement.ts";
import { Loading } from "../components/Loading.tsx";
import { Sheet, paneBodyPadding, type SheetMode } from "../components/Sheet.tsx";
import { headerStacks, SHEET_HEADER, SHEET_HEADER_STACKED, pageHeightOf, sheetKeyboard, sheetMode, sheetNoticesCap, sheetRest, sheetWidth, sideSheetWidth } from "../components/sheetCap.ts";
import { useFollowJoins } from "../features/encounter/joinAway.ts";
import { SHORT_LANDSCAPE_MAX, useTopBars, useTurnPlacement } from "../features/encounter/band.ts";
import { CHAT_PANEL, panelById, panelSections, panelsFor, panelSubject, SOUND_PANEL, subpageBack, subpageKey, TIME_PANEL, usePanelScroll, useSubpageFocus, type PanelClose, type PanelDef, type PanelHeader } from "../features/panels.ts";
import { PartyDock } from "../features/party/PartyDock.tsx";
import { HandoutPopup } from "../features/handouts/HandoutPopup.tsx";
import { GridHold } from "../features/grid/hold.ts";
import { HandoutHold } from "../features/handouts/hold.ts";
import { LostForms } from "../components/heldForms.ts";
import { CharacterFormHold } from "../features/tokens/characterFormHold.ts";
import { PlaylistHold } from "../features/sound/music/makerDraft.ts";
import { LastWords, UnsavedHost } from "../features/edits/Unsaved.tsx";
import { DrawTextHold } from "../features/drawings/hold.ts";
import { EncounterHold } from "../features/encounters/kept.ts";
import { NewDmLinkHold } from "../features/dm/newDmLink.ts";
import { NewSceneHold } from "../features/scenes/newSceneDraft.ts";
import { TypedSettingsHold } from "../features/settings/typedDraft.ts";
import { EditorHost } from "../features/monsters/EditorHost.tsx";
import { PcStatsHost } from "../features/pcstats/PcStatsEditor.tsx";
import { SetupSheetsHost } from "../features/tokens/SetupSheetsHost.tsx";
import { SoundHost } from "../features/sound/engine/SoundHost.tsx";
import { ASK_TEXT, useSoundAsk } from "../features/sound/engine/useSoundAsk.ts";
import { somethingPlays } from "../features/sound/panel/state.ts";
import { Notice, NOTICE_ROOM } from "../components/Notice.tsx";
import { useJobWaiting, usePdfJobRoom } from "../features/handouts/pdf/live.ts";
import { useKeepOwnNames } from "../features/log/ownNames.ts";
import { useJournalUnread } from "../features/journal/store.ts";
import { chatComposerSlot } from "../features/log/composer.ts";
import { ChatHold } from "../features/log/chatHold.ts";
import { useLogUnread } from "../features/log/useLogUnread.ts";
import { RollToasts } from "../features/dice/useRollToasts.ts";
import { useClockToasts } from "../features/clock/useClockToasts.ts";
import { openNewScene } from "../features/scenes/arrival.ts";
import { ArrivalNotice, useArrival } from "../features/scenes/ArrivalNotice.tsx";
import { BlackMapNotice } from "../features/scenes/BlackMapNotice.tsx";
import { FrameViewBar } from "../features/scenes/FrameView.tsx";
import { SCENES_PANEL } from "../features/scenes/ids.ts";
import { barInset, chromeZoom, effectiveZoom, smallUi, useLayoutSize } from "../features/device/layout.ts";
import { usePanelWidth, useUiScale } from "../features/device/settings.ts";
import { activeTool, toolsFor } from "../features/tools.ts";
import { Icon } from "../components/Icon.tsx";
import { popoverSlot } from "../components/popoverRules.ts";
import { toolbarSlot, toolChanged, toolVoiceSlot, tuckEvent } from "../state/toolbar.ts";
import { useDropHpDraftsOnSelect } from "../features/tokens/hpDraft.ts";
import { useClearStatBlockOnSelect } from "../features/tokens/statBlockOpen.ts";
import { panelFoldsSlot } from "../features/tokens/panelFolds.ts";
import { usePartyRestNews } from "../features/tokens/partyRestNews.ts";
import { SEARCH_ATTR } from "../features/search/entry.ts";
import { landing, landOn, routeSlot, type RouteRequest } from "../features/search/route.ts";
import { PanelsSearchField, SearchSheetHost } from "../features/search/SearchSheet.tsx";
import { ViewingNotice } from "../features/floors/ViewingNotice.tsx";
import { roomyBar } from "./topBarFit.ts";
import { VISUALLY_HIDDEN } from "../lib/a11y.ts";
import { useBackClose } from "../lib/backClose.ts";
import { useWakeLock } from "../lib/wakeLock.ts";
import { useTurnAlerts } from "../features/turnAlerts/useTurnAlerts.ts";
import type { Insets } from "../lib/camera.ts";
import { isCoarsePointer, isFinePointer } from "../lib/device.ts";
import { dmPanelFoldsSlot, featuresFoldsSlot, membersFoldsSlot, panelIsOpen, roomSettingsFoldsSlot, scenesFoldsSlot, soundFoldsSlot, thisDeviceFoldsSlot, useEndRevealsOnClose } from "../lib/folds.ts";
import { initiativeFoldsSlot } from "../features/encounter/folds.ts";
import { HiddenHere, useFeatureChoicesHere, useHiddenGuard, useHiddenHere } from "../features/modules/Gate.tsx";
import { partMark } from "../features/modules/gate.ts";
import { MODULES, type ModuleId } from "../features/modules/registry.ts";
import { ShowFocus } from "../features/modules/ShowFocus.tsx";
import { useFocusedFieldInView, useKeyboardView } from "../lib/keyboardInset.ts";
import { sheetStepping } from "../lib/modalDialog.ts";
import { roomPath } from "../lib/roomId.ts";
import { sceneGate, settleSelection, type SelectionOn } from "../lib/scene.ts";
import { theme } from "../lib/theme.ts";
import { useMenuPageResetOnClose } from "../panels/menuPage.ts";
import { PanelBody } from "../panels/Panels.tsx";
import { RoomScope, RoomScopeProvider, useRoomScope, useScoped } from "../state/scope.ts";
import { sidePanelKeysSlot, splitKeysSlot, useKeyHint, useShortcuts } from "../state/shortcuts.ts";
import { usePreview } from "../features/dm/previewContext.ts";
import { Announcements } from "../features/announce/Voice.tsx";
import { LifeNotice } from "../features/announce/LifeNotice.tsx";
import { MapWords } from "../features/announce/MapWords.tsx";
import { ViewAsHost } from "../features/dm/PlayerPreview.tsx";
import { WingDungeonDialog } from "../features/dungeon/WingDungeonDialog.tsx";
import { useJoinRequestsRoom } from "../features/dm/JoinRequests.tsx";
import { dmBadgeLabel, panelsButtonLabel } from "../features/dm/joinRequests.ts";
import { usePasteRouter } from "../features/images/pasteRouter.ts";
import { RoomPasteHost } from "../features/images/RoomPaste.tsx";
import { ShortcutSheetHost } from "../features/device/ShortcutSheet.tsx";
import { type Ended } from "../state/types.ts";
import { INITIAL_LOCAL, sheetOpen as sheetShows } from "../state/panels.ts";
import { barDismiss, dismissal } from "../state/selection.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../state/view.ts";
import { nextReserve, NOTHING_HELD, type LineBox } from "./lineReserve.ts";
import { noSceneText, sceneToOpen } from "./noScene.ts";
import { DmLinkEntry } from "./DmLinkEntry.tsx";
import { HomeHeader } from "./Home.tsx";
import { endedText } from "./endedText.ts";
import { drawn, dockFits, dockSlot, DOCK_GAP, DOCK_PX, foldsUnderSheet, useSideSheetRoom } from "./fold.ts";
import { mapFocusSlot, panelFocusSlot } from "./mapFocus.ts";
import { canFocus, focusThere, openerNow, pageHome, returnTarget, useOpenerRecord, wentToMap, type Opener } from "../lib/opener.ts";
import { firstSidePanel, readSidePanel, writeSidePanel } from "./sidePanel.ts";
import { drawnWidth, panelCap } from "./panelWidth.ts";
import { PanelEdge, resetPanelWidth } from "./PanelEdge.tsx";
import { SideTabs } from "./SideTabs.tsx";
import { SplitBar } from "./SplitBar.tsx";
import { readSplit, roomForTwo, sameSplit, ScrollKeep, shareOf, splitPanes, swapFocus, writeSplit, type SplitEntry } from "./splitPanes.ts";
import { clockLinesShown, playerWaits } from "./timeSound.ts";
import { keepSide, leaveChat, openChat, type ChatMemory, type ChatSide } from "./chatButton.ts";
import { inModal, ModalSlots, useModalSlot } from "./modalSlot.tsx";
import { NOTICE_URGENT, noticesIn, noticesRoom, settleNotices } from "./noticesFit.ts";
import { useLasting } from "./lasting.ts";
import {
  optionsLift,
  lastToolIn,
  mapWidthOf,
  mergedEdges,
  optionsArrangement,
  PAIR,
  toolbarShape,
} from "./optionsLayout.ts";
import { usePanelAsks } from "./panelAsks.ts";
import { Badge, HistoryLoading, panelAction, PauseScreen, useAccentVars, useBackAnswers, useEscape, useNoPageZoom, usePreloadAndReopen, useRoomTitle } from "./RoomChrome.tsx";
import { DockHeaderActions, DockRow, FoldStatus, SAFE_PROBE_STYLE, useDockSummary, useLayoutHeight, useSafeAreas, type DockActions } from "./RoomDock.tsx";
import { MAP_FOCUS_ATTRS, MAP_FOCUS_STYLE, MAP_GROUND, SCENE_GATE_STYLE } from "./onBoard.ts";
import { TopBar } from "./RoomTopBar.tsx";
import { Toasts } from "./RoomToasts.tsx";
import { ToolOptions, ToolbarBackdrop, Toolbar, hiddenToolCounts } from "./RoomToolbar.tsx";

const { topBar: TOP_BAR, toolbar: TOOLBAR } = theme.layout;
/** "Viewing as Pat" at its widest, in window pixels (features/dm/PlayerPreview.tsx). */
const PREVIEW_NOTICE_MAX = theme.layout.notice;

/**
 * An element's height as drawn, kept up to date. The bars over the map
 * report theirs so a fitted map keeps clear of them, whatever the safe
 * areas, the interface size and however many rows a tool's options wrap
 * onto. A zoomed bar's own size does not change with the interface size, so
 * a new size measures again (features/device/layout.ts barInset). The
 * height comes rounded, as the map's insets take it, and exact, for the
 * token bar's free area: at a zoomed interface size the rounding can take
 * a third of a pixel from it, enough to open the compact overlay where
 * the strip's 148 px fit (320 x 360 at 130%, docs/design/design-v1-bar-compact.md 3.1).
 */
function useHeight(scale: number): [(el: HTMLElement | null) => (() => void) | undefined, number, number] {
  const [height, setHeight] = useState({ rounded: 0, exact: 0 });
  const ref = useCallback(
    (el: HTMLElement | null) => {
      if (!el) return undefined;
      const measure = () => {
        const exact = el.getBoundingClientRect().height;
        setHeight((was) => (was.exact === exact ? was : { rounded: barInset({ height: exact }), exact }));
      };
      const observer = new ResizeObserver(measure);
      // The border box, since the safe areas pad the bars: a home bar or notch that comes or goes leaves their content the same size.
      observer.observe(el, { box: "border-box" });
      measure();
      return () => {
        observer.disconnect();
        setHeight({ rounded: 0, exact: 0 });
      };
    },
    // The scale is read through the element's rectangle, but a change must measure again.
    [scale],
  );
  return [ref, height.rounded, height.exact];
}

/** What the tool's options take from the map's foot, in screen px, measured as drawn (docs/design/design-v1-tool-options.md 10.2). */
type OptionsBox = {
  /** The row while it stands at the foot: stacked, its box, floating, its box and its gap. 0 in the toolbar's row, tucked or with no row. */
  row: number;
  /** The line's height and its gap, at the tallest it has stood since the tool was picked (lineReserve.ts). */
  reserve: number;
  /** What the reserve would be with the line's words on one line. */
  least: number;
  /** The line's height and its gap as it stands now, which a pane at the map's foot stands on. Never more than the reserve. */
  line: number;
  /** Up to the row's highest control, or the line's top where it holds a reading, a warning, a status or what a tool asks for on the map. */
  controls: number;
};

const NO_OPTIONS: OptionsBox = { row: 0, reserve: 0, least: 0, line: 0, controls: 0 };

/** The tool's line as drawn, in screen px, and its height were its words on one line. */
function lineBox(pill: HTMLElement): LineBox {
  const { height } = pill.getBoundingClientRect();
  const words = pill.querySelector<HTMLElement>("[data-options-words]");
  if (!words) return { height, least: height };
  const oneLine = parseFloat(getComputedStyle(words).lineHeight) * effectiveZoom(words);
  return { height, least: height - Math.max(0, words.getBoundingClientRect().height - oneLine) };
}

/**
 * The tool's options as they stand over the map's foot (10.2), measured
 * from the toolbar's top: the row, the line's reserve and the highest
 * control. The line counts at the tallest it has stood for this tool
 * (lineReserve.ts), so a wrapped hint that turns into a one-line reading as
 * a drag starts moves nothing, and neither does a popover that hides it or
 * a tap that opens it: popovers and an open line are passing overlays. Its controls move without the
 * element changing size, as a tool's state changes the row or the line,
 * so it measures again as they come and go.
 *
 * `lift` is how far the on-screen keyboard lifts the options above the
 * toolbar, in screen px (Room `keyboardLift`). It is taken off, so the
 * map's insets keep what the options take and the map never moves for a
 * keyboard, and the row measures again as it changes, since the row moves
 * without changing size.
 */
function useOptionsBox(scale: number, toolbar: RefObject<HTMLElement | null>, lifts: { foot: number; row: number }): [(el: HTMLElement | null) => (() => void) | undefined, OptionsBox] {
  const [box, setBox] = useState<OptionsBox>(NO_OPTIONS);
  const liftNow = useRef(lifts);
  liftNow.current = lifts;
  const measureNow = useRef<(() => void) | null>(null);
  const ref = useCallback(
    (el: HTMLElement | null) => {
      if (!el) return undefined;
      let held = NOTHING_HELD;
      const pressed = new Set<number>();
      const observer = new ResizeObserver(() => measure());
      const watch = () => {
        observer.disconnect();
        observer.observe(el, { box: "border-box" });
        // The toolbar spans the map, so its width is the map's.
        if (toolbar.current) observer.observe(toolbar.current);
        for (const part of el.querySelectorAll("[data-options-line], [data-options-row]")) observer.observe(part);
      };
      const measure = () => {
        const nav = toolbar.current;
        if (!nav) return;
        // Measured as the row rests, so the keyboard moves neither the map's insets nor the chrome's controls.
        const foot = nav.getBoundingClientRect().top - optionsLift(el.dataset.rvttArrangement, liftNow.current);
        const r = el.getBoundingClientRect();
        const atFoot = el.dataset.rvttArrangement === "stacked" || el.dataset.rvttArrangement === "floating";
        const row = atFoot && r.height > 0 ? Math.max(0, Math.round(foot - r.top)) : 0;
        const pill = el.querySelector<HTMLElement>("[data-options-line]");
        held = nextReserve(held, {
          key: `${el.dataset.rvttTool} ${el.dataset.rvttArrangement} ${nav.clientWidth}`,
          line: pill ? lineBox(pill) : null,
          shown: pill?.dataset.optionsLine === "shown",
          pressed: pressed.size > 0,
        });
        const withGap = (line: number) => (line > 0 ? Math.round(line + theme.layout.options.lineGap * scale) : 0);
        const reserve = withGap(held.box.height);
        const least = withGap(held.box.least);
        const line = withGap(held.now);
        const tops = Array.from(el.querySelectorAll("[data-options-row] button, [data-options-row] input, [data-options-row] select"), (c) => c.getBoundingClientRect()).filter((c) => c.height > 0);
        const highest = tops.length > 0 ? Math.max(0, Math.round(foot - Math.min(...tops.map((c) => c.top)))) : 0;
        const controls = Math.max(highest, pill?.hasAttribute("data-options-reading") ? row + reserve : 0);
        setBox((b) => (b.row === row && b.reserve === reserve && b.least === least && b.line === line && b.controls === controls ? b : { row, reserve, least, line, controls }));
      };
      const down = (e: PointerEvent) => {
        // A first finger's press means none is down before it, so a lift the page never heard holds nothing back.
        if (e.isPrimary) pressed.clear();
        pressed.add(e.pointerId);
      };
      const up = (e: PointerEvent) => {
        // Once the line has drawn what the lift changed, so a drag's warning that goes with it is never measured.
        if (pressed.delete(e.pointerId) && pressed.size === 0) requestAnimationFrame(() => measureNow.current?.());
      };
      window.addEventListener("pointerdown", down, true);
      window.addEventListener("pointerup", up, true);
      window.addEventListener("pointercancel", up, true);
      const changes = new MutationObserver(() => {
        watch();
        measure();
      });
      watch();
      changes.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-options-line", "data-options-reading", "hidden", "data-rvtt-arrangement", "data-rvtt-tool"] });
      measure();
      measureNow.current = measure;
      return () => {
        measureNow.current = null;
        observer.disconnect();
        changes.disconnect();
        window.removeEventListener("pointerdown", down, true);
        window.removeEventListener("pointerup", up, true);
        window.removeEventListener("pointercancel", up, true);
        setBox(NO_OPTIONS);
      };
    },
    // The scale is read through the element's rectangle, but a change must measure again.
    [scale, toolbar],
  );
  useLayoutEffect(() => measureNow.current?.(), [lifts.foot, lifts.row]);
  return [ref, box];
}

/**
 * The Room page shell (design section 14.4).
 *
 * - Phone portrait: full-screen map, a top bar (room name, connection dot,
 *   the DM's or player's chip, Find my token for a player, Fit map), the
 *   initiative strip as a band under it during a fight, a bottom toolbar,
 *   panels as bottom sheets.
 * - Phone landscape: the same, with sheets docked on the right, and the
 *   initiative strip in the top bar's row when the bar has room for it
 *   (features/encounter/band.ts).
 * - 900 px and wider: a docked side panel with tabs beside the map.
 *
 * The toolbar, the active tool's options and the panels come from the
 * registries in client/features. It reads everything through useRoomView,
 * so the dev fixture and the live store drive it the same way.
 *
 * A DM on a 390 px phone has nine tools and ten panels, which no single
 * row of 44 px buttons holds. So on phones:
 * - The tools scroll sideways in the toolbar, each with its short name
 *   under the icon, and a fade and a chevron on the edge that hides more.
 *   Tools change constantly during play, so each stays one tap away, and
 *   nine of them need only a short swipe or a tap on the chevron.
 * - The panels move behind one Panels button that opens a sheet listing
 *   all of them as large buttons. Panel names are long words, so a row of
 *   them could show three at most, and a list shows every one at once. An
 *   open panel's sheet has a back button to that list. Chat has a button of
 *   its own in the top bar, at every size (RoomChrome.tsx ChatButton).
 * From 900 px up the tools fit, and the side panel's tabs stand in one
 * row, the most used first and the rest behind More, whose menu lists
 * them (pages/SideTabs.tsx).
 *
 * Room makes the page's scope (state/scope.ts) and RoomPage draws inside
 * it, so the page's own hooks read the same per-page state as everything
 * under it, such as where the turn strip goes.
 */
export function Room() {
  // This page's tool state and camera channels (client/state/scope.ts).
  const [scope] = useState(() => new RoomScope());
  useEffect(() => () => scope.dispose(), [scope]);
  return (
    <RoomScopeProvider scope={scope}>
      <RoomPage />
      {/* Beside the page rather than in it, so an open stat block editor keeps its draft through whatever the page shows. */}
      <EditorHost />
      <PcStatsHost />
      <SetupSheetsHost />
      {/* Beside it too, so what a closed panel keeps still holds the page's own reload. */}
      <EncounterHold />
      <NewDmLinkHold />
      <NewSceneHold />
      <TypedSettingsHold />
      <DrawTextHold />
      <GridHold />
      <HandoutHold />
      <CharacterFormHold />
      <PlaylistHold />
      {/* And what any of these held that can no longer be saved is told here, as its panel may be closed or gone. */}
      <LostForms />
      {/* And what is being written in Chat, which counts with the panel closed, and which a blackout keeps. */}
      <ChatHold />
      {/* What was written in any editor and is not in the room yet, whose dialog shows over whatever the page shows. */}
      <UnsavedHost />
      {/* Above the blackout and scene gates, so the DM's page plays on behind a blackout and nothing stops for a scene change (docs/design/design-v1-music.md 9). */}
      <SoundHost />
      {/* Above them too, so what it says keeps its place in the room's history through a blackout (features/announce). */}
      <Announcements />
    </RoomScopeProvider>
  );
}

function RoomPage() {
  // The window in the chrome's own pixels, so a larger interface size reaches the phone layout sooner (features/device/layout.ts).
  const { width, height } = useLayoutSize();
  const zoom = useUiScale();
  const wide = width >= theme.layout.wideMinWidth;
  const landscape = !wide && width > height;
  // A tablet gets the wide layout, but no keyboard for undo.
  const [touchFirst] = useState(isCoarsePointer);
  useWakeLock();
  useRoomTitle();
  // Started with the room, so the first press that opens a layer is heard (lib/opener.ts).
  useOpenerRecord();
  const accentVars = useAccentVars();
  const scope = useRoomScope();

  const ui = useRoomUi();
  const store = useRoomStore();
  const [topBarRef, topBarHeight, topBarExact] = useHeight(zoom);
  const [toolbarMeasure, toolbarHeight, toolbarExact] = useHeight(zoom);
  const toolbarEl = useRef<HTMLElement | null>(null);
  const toolbarRef = useCallback(
    (el: HTMLElement | null) => {
      toolbarEl.current = el;
      return toolbarMeasure(el);
    },
    [toolbarMeasure],
  );
  /*
   * The on-screen keyboard (lib/keyboardInset.ts), where it reaches above
   * the toolbar: what stands on the toolbar stands on the keyboard instead,
   * by this much more, in screen px. The tool's options, the token bar,
   * the alerts, a roll card at the foot and a map pane all go up together,
   * placed by the room while typing that Room publishes beside its chrome
   * (canvas/barDock.ts Typing) and by the panes' insets. The chrome itself,
   * and every size decision read from it, stays as it was. The toolbar
   * stays under the keyboard, and the map's insets and size do not change.
   */
  const safe = useSafeAreas();
  const keyboard = useKeyboardView();
  const keyboardLift = keyboard ? Math.max(0, keyboard.inset - toolbarExact) : 0;
  const keyboardTop = keyboard?.top ?? 0;
  useFocusedFieldInView(theme.space(2));
  // A row in the toolbar's row stands on the keyboard from the screen's safe area, a toolbar's height lower than the rest (ToolOptions `onKeys`).
  const rowLift = keyboard ? Math.max(0, keyboard.inset - safe.bottom * zoom) : 0;
  const [optionsRef, optionsBox] = useOptionsBox(zoom, toolbarEl, useMemo(() => ({ foot: keyboardLift, row: rowLift }), [keyboardLift, rowLift]));
  const optionsBottom = optionsBox.row + optionsBox.reserve;
  const insets = useMemo<Insets>(() => ({ top: topBarHeight, right: 0, bottom: toolbarHeight + optionsBottom, left: 0 }), [topBarHeight, toolbarHeight, optionsBottom]);
  // A map pane at the foot stands on the options as they stand now and over the keyboard, and keeps below the visible area's top.
  const paneBottom = toolbarHeight + optionsBox.row + optionsBox.line + keyboardLift;
  const paneInsets = useMemo<Insets>(
    () => ({ ...insets, top: keyboard ? Math.max(insets.top, keyboardTop) : insets.top, bottom: paneBottom }),
    [insets, keyboard, keyboardTop, paneBottom],
  );
  const role = useRoomView((s) => s.you?.role ?? "player");
  usePreloadAndReopen(role);
  // This device's parts choices, EVERYTHING in a preview or on a table display (features/modules/Gate.tsx), and the end of what a part did as it hides, here or from another window (docs/design/design-v1-features.md 5, Effect).
  const featureChoices = useFeatureChoicesHere();
  useHiddenGuard(wide);
  // The Menu keeps its page through a crossing of 900 px, and opens at its root once closed (panels/menuPage.ts).
  useMenuPageResetOnClose(wide);
  const ended = useRoomView((s) => s.ended);
  useNoPageZoom(!ended);
  const roomId = useRoomView((s) => s.roomId);
  const gate = useRoomView(useShallow((s) => sceneGate({ view: s.view, sceneId: s.sceneId, role })));
  const actions = useRoomActions();
  const toOpen = useRoomView((s) => sceneToOpen(s.view, role, s.projectedSceneId));
  useEffect(() => {
    if (toOpen !== null) actions.switchScene(toOpen, "floor");
  }, [toOpen, actions]);
  const { selectedId, panel, tab, tool: toolId, actionBar, sidePanelHidden, sheetHidden, sheetExpanded, below, splitFits } = useRoomView(useShallow((s) => s.local));
  // The state this render draws, so a focus request waits for the render that draws the latest (placeFocus).
  const localNow = useRoomView((s) => s.local);
  const select = useCallback((id: string | null, add?: boolean) => ui.tap(id, add), [ui]);

  // A change of scene lets go of the selection, a switch of floors keeps what stands on the new one, and a blackout does neither (lib/scene.ts selectionScene).
  const selectionOn = useRef<SelectionOn | null>(null);
  const projectedScene = useRoomView((s) => s.projectedSceneId);
  const gateKey = gate.kind === "ready" ? `ready:${projectedScene}:${gate.scene.id}` : gate.kind;
  useEffect(() => {
    selectionOn.current = settleSelection(selectionOn.current, gate, store.getState(), ui);
    // The gate is read through gateKey, which changes exactly when its kind, the scene projected or the floor shown does.
  }, [gateKey, ui, store]);
  // A change of scene closes whatever popover is open (docs/design/design-v1-tool-options.md 13.3): a tool popover's choices and actions belong to the scene it opened on.
  const sceneNow = useRoomView((s) => s.sceneId);
  const sceneBefore = useRef(sceneNow);
  useLayoutEffect(() => {
    if (sceneBefore.current === sceneNow) return;
    sceneBefore.current = sceneNow;
    scope.get(popoverSlot).closeOpen("state");
  }, [sceneNow, scope]);
  // HP typed before a blackout comes back with the token bar after it, and what no entry took back goes with a new selection (features/tokens/hpDraft.ts).
  useDropHpDraftsOnSelect();
  // A stat block a request opened stays open only while its token is the selection (features/tokens/panelFolds.ts).
  useClearStatBlockOnSelect();

  /*
   * Where focus goes once the render that follows a tap has drawn what the
   * tap asked for: the open panel (a phone's sheet at its heading, the side
   * panel's tab panel), or a tile in the list of panels. See the effect
   * after useDockFocus below.
   */
  // A panel's request names it when it may be the bottom of two, whose name takes focus in place of the chosen tab (docs/design/design-v1-split-panel.md 9.2).
  // A route's landing (features/search/route.ts) waits for its panel's page and control, then lands after the panel's own focus placement.
  const focusNext = useRef<{ kind: "panel"; id?: string } | { kind: "list" } | { kind: "tile"; panelId: string } | { kind: "panels" } | { kind: "anchor"; request: RouteRequest } | null>(null);

  // The action bar steps aside once the token's panel is open, and focus, which went with the bar's Details, goes to the panel.
  const openDetails = useCallback(
    (id: string) => {
      ui.select(id);
      ui.showActions(false);
      focusNext.current = { kind: "panel", id: "token" };
      ui.openPanel("token");
    },
    [ui],
  );

  // What sits over the top of the map: the bar, and in a fight the turn band under it when the strip is not in the bar.
  const topInset = useTopBars();
  const placement = useTurnPlacement();
  const fight = useRoomView((s) => !!s.view?.encounter);
  // A player's Time and Sound are listed while each has its reason, and while open after it ends (pages/timeSound.ts).
  const hasClock = useRoomView((s) => !!s.view?.clock);
  const hasSound = useRoomView((s) => somethingPlays(s.view?.playing));
  /*
   * The search lists the panels this list does, for the same reasons
   * (features/search/index.ts), as one value while they hold. A part hidden
   * on this device takes its panel off both, but while it is open, as a
   * shared link opens one (D-261127-129), and a new choice builds the
   * search's index again.
   */
  const panelOptions = useMemo(() => {
    const open = (id: string) => panelIsOpen({ panel, tab, below }, id, wide);
    return { ...playerWaits({ clock: hasClock, sound: hasSound }, open), choices: featureChoices, open };
  }, [hasClock, hasSound, panel, tab, below, wide, featureChoices]);
  const panels = panelsFor(role, wide, panelOptions);
  // The map's description names the Outliner, and its key where this device names keys (features/announce/MapWords.tsx).
  const mapWordsId = useId();
  const outlinerShown = panels.some((p) => p.id === "outliner");
  const outlinerKey = useKeyHint("outliner");
  /*
   * The subpage each panel names (features/panels.ts usePanelHeader), for
   * the sheet's header or its pane's in the side panel. Kept by panel, so
   * a swap of the side panel's two panels carries each pane's header with it.
   */
  const [subpages, setSubpages] = useState<Readonly<Record<string, PanelHeader | null>>>({});
  const headerOf = useCallback((id: string) => (header: PanelHeader | null) => setSubpages((all) => (all[id] === header ? all : { ...all, [id]: header })), []);
  const tools = useRoomView(useShallow((s) => toolsFor(role, s, featureChoices)));
  // A tool of a part hidden on this device gives Select, unless it serves another part's draft, as the Area tool aims a trap's rig (D-261127-302, 303).
  const toolBorrowed = useRoomView((s) => s.local.toolBorrowed === true);
  const tool = activeTool(toolId, role, featureChoices, toolBorrowed);
  // The tools of parts hidden on this device, whose ways back the toolbar holds (docs/design/design-v1-features.md 6).
  const hiddenTools = useHiddenHere("tools");
  // The keyboard (state/shortcuts.ts) and pasted images (features/images/pasteRouter.ts). A "view as a player" preview answers no key and takes no paste.
  const previewing = usePreview();
  const preview = previewing !== null;
  useShortcuts({ role, tools, scope, preview });
  usePasteRouter({ scope, preview });
  // A player's own room only: a DM gets no alerts (D-261128-233), and a view as a player is the DM's device.
  useTurnAlerts(role === "player" && !preview);

  /*
   * The side panel from 900 px up, which can be hidden
   * (docs/design/design-v1-layout-hierarchy.md 4.1). Its first state on this page
   * is worked out once, the first time the layout is wide, from a phone's
   * sheet open as it turned, this device's choice or the short screen's
   * default (pages/sidePanel.ts), in a layout effect so a panel that starts
   * hidden never paints a frame. It runs before crossWide below, so
   * `wasWide` still says whether the layout was narrow until now.
   */
  const sideShown = wide && !sidePanelHidden;
  const sideFirst = useRef<boolean | null>(null);
  const wasWide = useRef(wide);
  useLayoutEffect(() => {
    if (sideFirst.current !== null || !wide) return;
    const sheet = !wasWide.current && sheetShows(store.getState().local);
    const first = firstSidePanel(null, { wide, height, stored: readSidePanel(), sheet });
    sideFirst.current = first;
    if (first !== null) ui.hideSidePanel(first);
  }, [wide, height, ui, store]);
  // Crossing 900 px, a phone's hidden sheet and the side panel hand over to each other (state/panels.ts crossWide).
  // Focus that was in the panel, or fell to the page as its sheet went, goes to the panel's new home: the chosen tab, or the sheet's title (D-261222-093).
  useLayoutEffect(() => {
    if (wasWide.current === wide) return;
    wasWide.current = wide;
    const active = document.activeElement;
    const inPanel = active === null || active === document.body || (sheetRef.current?.contains(active) ?? false) || (sidePanelRef.current?.contains(active) ?? false);
    ui.crossWide(wide);
    const local = store.getState().local;
    const shows = wide ? !local.sidePanelHidden : local.panel !== null && !local.sheetHidden;
    if (inPanel && shows && focusNext.current === null) focusNext.current = { kind: "panel" };
  }, [wide, ui, store]);
  const panelsRef = useRef<HTMLButtonElement>(null);
  const sidePanelRef = useRef<HTMLElement>(null);
  const sidePanelId = useId();
  const setSidePanel = useCallback(
    (hidden: boolean) => {
      ui.hideSidePanel(hidden);
      writeSidePanel(hidden ? "hidden" : "shown", { preview });
    },
    [ui, preview],
  );
  // Each button goes as it acts, so focus moves to the one that takes its place: Hide panels to Panels, Panels to the chosen tab.
  const hideSidePanel = () => {
    focusNext.current = { kind: "panels" };
    setSidePanel(true);
  };
  const showSidePanel = () => {
    focusNext.current = { kind: "panel" };
    setSidePanel(false);
  };
  // S (state/shortcuts.ts) moves focus only where its element disappears: from inside the side panel to Panels, and from Panels to the chosen tab.
  const sidePanelKeys = scope.get(sidePanelKeysSlot);
  useEffect(() => {
    if (!wide) return;
    sidePanelKeys.toggle = () => {
      const hidden = store.getState().local.sidePanelHidden;
      const active = document.activeElement;
      if (!hidden && active && sidePanelRef.current?.contains(active)) focusNext.current = { kind: "panels" };
      else if (hidden && active && active === panelsRef.current) focusNext.current = { kind: "panel" };
      setSidePanel(!hidden);
    };
    return () => {
      sidePanelKeys.toggle = null;
    };
  }, [wide, sidePanelKeys, store, setSidePanel]);
  const optionsShown = useRoomView((s) => (tool.optionsShown ? tool.optionsShown(s) : true));
  // A phone's open panel stays mounted while its sheet is hidden (docs/design/design-v1-layout-hierarchy.md 4.2): `mounted` is drawn, and `sheet` is it only while it shows.
  const mounted = !wide && panel ? panels.find((p) => p.id === panel) : undefined;
  const sheet = mounted && !sheetHidden ? mounted : undefined;
  const tabId = panelById(tab) && panels.some((p) => p.id === tab) ? tab : (panels[0]?.id ?? "");
  /*
   * The side panel's second panel (docs/design/design-v1-split-panel.md): kept on
   * a phone and in a side panel too short for two, and on screen only while
   * two show. Everything that reads "the open panel" counts it then (10).
   */
  const belowId = below !== null && below !== tabId && panels.some((p) => p.id === below) ? below : null;
  const twoShown = sideShown && belowId !== null && splitFits === true;
  const sideShows = (id: string) => sideShown && (tabId === id || (twoShown && belowId === id));
  // Outside the side panel there is no room to measure.
  useLayoutEffect(() => {
    if (!wide) ui.fitSplit(false);
  }, [wide, ui]);
  // New messages and whispers mark Chat's button in the top bar while Chat is not on screen, and nothing else: one count, in one place.
  const chatShown = wide ? sideShows(CHAT_PANEL) : sheet?.id === CHAT_PANEL;
  const unread = useLogUnread(chatShown);
  // Others' rolls as toasts while the Dice panel is not on screen, and over it those with creatures to apply them to (docs/design/design-v1-dice.md 8.5), first in every screen this page draws, so its memory of the log lasts through them.
  const rollToasts = <RollToasts diceShown={wide ? sideShows("dice") : sheet?.id === "dice"} />;
  /** Whether a panel is on screen: in either pane of the side panel, or as the phone's sheet. */
  const onScreen = wide ? sideShows : (id: string) => sheet?.id === id;
  // Clock lines as toasts while neither Chat nor Time is on screen (pages/timeSound.ts).
  useClockToasts(clockLinesShown(onScreen));
  usePartyRestNews(onScreen(CHAT_PANEL));
  const journalUnread = useJournalUnread();
  // A PDF upload waiting on the DM badges the DM panel, and on a phone the Panels button too (docs/design/design-v1-pdf-handouts.md 4.1.1).
  const uploadWaiting = useJobWaiting() && role === "dm" ? 1 : 0;
  // Join requests waiting on the DM badge the same places (docs/design/design-v1-join-requests.md 2.3).
  const joinWaiting = useJoinRequestsRoom();
  const badges: Record<string, number> = { journal: journalUnread, dm: uploadWaiting + joinWaiting };
  const badgeLabels: Record<string, string> = { dm: dmBadgeLabel(uploadWaiting, joinWaiting) };
  usePdfJobRoom();
  useTypedHold();
  // A player's log names their own creatures on another scene by the names read here (features/log/ownNames.ts).
  useKeepOwnNames();
  useArrival();
  // Here rather than in each panel, which remounts as the layout crosses 900 px: a reveal and a held start last while their panel stays open (docs/design/design-v1-panel-groups.md 6.1).
  useEndRevealsOnClose("dm", dmPanelFoldsSlot, wide);
  useEndRevealsOnClose(SCENES_PANEL, scenesFoldsSlot, wide);
  // The other folds a route opens on its way (features/search/route.ts routeFolds): Menu's pages', Sound's, Initiative's, and the token panel's and a character's page's, which share one store.
  useEndRevealsOnClose("menu", thisDeviceFoldsSlot, wide);
  useEndRevealsOnClose("menu", featuresFoldsSlot, wide);
  useEndRevealsOnClose("menu", roomSettingsFoldsSlot, wide);
  useEndRevealsOnClose("menu", membersFoldsSlot, wide);
  useEndRevealsOnClose(SOUND_PANEL, soundFoldsSlot, wide);
  useEndRevealsOnClose("tracker", initiativeFoldsSlot, wide);
  const creatureFolds = scope.get(panelFoldsSlot);
  const creatureOpen = useRoomView((s) => panelIsOpen(s.local, "token", wide) || panelIsOpen(s.local, "characters", wide));
  useLayoutEffect(() => {
    if (!creatureOpen) creatureFolds.endReveals();
  }, [creatureOpen, creatureFolds]);
  // The phone sheet that lists every panel, in the room's local state (state/panels.ts sheetOpen), so
  // what floats over the map steps aside for it as for a panel. Opening a panel from anywhere takes its place.
  const picker = useRoomView((s) => s.local.panelList);
  const setPicker = useCallback((open: boolean) => ui.showPanelList(open), [ui]);
  // From 900 px up there is no list to show.
  useEffect(() => {
    if (wide && picker) setPicker(false);
  }, [wide, picker, setPicker]);
  const pickerOpen = !wide && picker && !sheet;
  const closeSheets = useCallback(() => ui.closeSheets(), [ui]);
  const newMap = useCallback(() => void openNewScene(scope, ui, "map"), [scope, ui]);
  // Chat's sheet belongs to its button in the top bar, which looks pressed for it, so Panels does not: it does for its list and for every other panel.
  const chatSheet = sheet?.id === CHAT_PANEL;
  const panelsPressed = pickerOpen || (sheet !== undefined && !chatSheet);
  // Chat has a way back to the list only for someone who came from there (D-261225-562).
  const [chatFromList, setChatFromList] = useState(false);
  useLayoutEffect(() => {
    if (mounted?.id !== CHAT_PANEL) setChatFromList(false);
  }, [mounted?.id]);
  /*
   * A hidden sheet comes back in one tap, with focus on its title, in place
   * of the list. Over Chat's own sheet Panels opens the list, as it does
   * with nothing open. The list opened by a key starts at its title, so Tab
   * goes on into it (D-261222-077): a click with no pointer behind it on
   * Panels while Panels has focus. A script's click elsewhere leaves focus
   * where it is.
   */
  const togglePanels = (e?: { detail: number; currentTarget: EventTarget | null }) => {
    if (mounted && !sheet) {
      focusNext.current = { kind: "panel" };
      ui.hideSheet(false);
    } else if (panelsPressed) closeSheets();
    else {
      if (sheet) {
        ui.closePanel();
        sheetOpener.current = openerNow();
      }
      if (e?.detail === 0 && e.currentTarget !== null && e.currentTarget === document.activeElement) focusNext.current = { kind: "list" };
      setPicker(true);
    }
  };
  // What Chat's button goes back to (pages/chatButton.ts).
  const chatMemory = useRef<ChatMemory>({ before: null, left: null });
  useLayoutEffect(() => {
    if (wide) keepSide(chatMemory.current, localNow, chatShown);
  }, [wide, chatShown, localNow]);
  /*
   * Chat from its button in the top bar. A press opens it, on a phone also
   * where it is the hidden sheet, and a second one takes it away again: a
   * phone's sheet closes, and the side panel goes back to what it showed.
   * Two presses in a row leave everything as it was, wherever they start.
   * On a computer the focus goes to the message field, as whoever opens Chat
   * there types next, and with the focus left on the button each letter would
   * be a shortcut. On a touch screen the field would bring up the keyboard
   * over the lines: a key's press there moves focus on to the panel, so Tab
   * goes into it, and a finger's leaves it on the button. In place of another
   * sheet it is what opened this one, so closing Chat gives focus back to it.
   */
  const toggleChat = (e: ReactMouseEvent<HTMLButtonElement>) => {
    if (chatShown && !wide) return closeSheets();
    const side: ChatSide = { ui, local: () => store.getState().local, chat: CHAT_PANEL, offered: (id) => panels.some((p) => p.id === id), first: INITIAL_LOCAL.tab };
    if (chatShown) return leaveChat(side, chatMemory.current);
    if (isFinePointer() && !preview) scope.get(chatComposerSlot).setState({ focusNext: true });
    else if (mounted?.id === CHAT_PANEL || (e.detail === 0 && e.currentTarget === document.activeElement)) focusNext.current = { kind: "panel", id: CHAT_PANEL };
    if (sheetOpen) sheetOpener.current = openerNow();
    setChatFromList(false);
    if (wide) openChat(side, chatMemory.current);
    else ui.openPanel(CHAT_PANEL, { pane: "top" });
  };
  // Android's Back closes the sheet before it leaves the room (lib/backClose.ts).
  const sheetOpen = sheet !== undefined || pickerOpen;
  const backAnswers = useBackAnswers();
  const backCloses = () => {
    if (!backAnswers(sheetRef.current)) closeSheets();
  };
  useBackClose(sheetOpen, backCloses, "room");
  /*
   * On a phone the token's action bar is the sheet a tap opened, so Back
   * closes it too. With Multi-select on and the group's bar hidden, Back
   * ends the mode as Done does at any width, a wide Android tablet's
   * included, so Back never leaves the room while a group is held. Escape
   * does both everywhere. Neither ends the mode while the token's panel
   * shows the selection (state/selection.ts dismissal).
   */
  const tokenPanelShown = wide ? sideShows("token") : sheet?.id === "token";
  const away = useRoomView((s) => dismissal(s.local, tokenPanelShown));
  /*
   * While the token's panel shows the token, the bar's Close, Escape and
   * Back put the bar away and keep the token, so the panel the DM is
   * reading stays filled (state/selection.ts barDismiss), and focus, which
   * was on the bar or nowhere, goes to the panel.
   */
  const hideBar = useCallback(() => {
    ui.showActions(false);
    focusNext.current = { kind: "panel", id: "token" };
  }, [ui]);
  const putAway = useCallback(() => {
    const local = store.getState().local;
    const what = dismissal(local, tokenPanelShown);
    if (what === "bar" && !wide) {
      if (barDismiss(local, tokenPanelShown) === "hide") hideBar();
      else ui.select(null);
    } else if (what === "group") ui.doneSelecting();
  }, [store, ui, tokenPanelShown, wide, hideBar]);
  const backPutsAway = () => {
    if (!backAnswers([...document.querySelectorAll("[data-bar-mode]")].find(canFocus))) putAway();
  };
  useBackClose(away === "group" || (!wide && away === "bar"), backPutsAway, "room");
  useEscape(sheetOpen, closeSheets, tokenPanelShown, hideBar);
  const sheetRef = useRef<HTMLElement | null>(null);
  const [sheetEl, setSheetEl] = useState<HTMLElement | null>(null);
  const sheetElRef = useCallback((el: HTMLElement | null) => {
    sheetRef.current = el;
    setSheetEl(el);
  }, []);
  /*
   * What this device remembers of the split (pages/splitPanes.ts): read
   * once per page, once the viewer's role is known, before paint, so a
   * stored split shows from the first frame. Written as the split opens,
   * closes or swaps, as either of its panels changes, and as a drag or a
   * key step ends. One panel's tab presses write nothing. A store
   * subscription, so every path that changes the panels writes, whatever
   * called it.
   */
  const splitRole = useRoomView((s) => s.you?.role ?? null);
  const [share, setShare] = useState<number | null>(null);
  const shareRef = useRef<number | null>(null);
  const splitStored = useRef<SplitEntry | null>(null);
  const saveSplit = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    if (splitStored.current !== null || splitRole === null) return;
    const has = new Set(panelsFor(splitRole, true, { clock: true, sound: true }).map((p) => p.id));
    const entry = readSplit(splitRole, (id) => has.has(id));
    splitStored.current = entry;
    shareRef.current = entry.share;
    setShare(entry.share);
    if (entry.pair) ui.splitPanels(true, entry.pair);
  }, [splitRole, ui]);
  useEffect(() => {
    if (splitRole === null) return;
    const save = () => {
      const l = store.getState().local;
      const entry: SplitEntry = { share: shareRef.current, pair: l.below !== null ? { top: l.tab, below: l.below } : null };
      if (splitStored.current && sameSplit(entry, splitStored.current)) return;
      splitStored.current = entry;
      writeSplit(splitRole, entry, { preview });
    };
    saveSplit.current = save;
    const unsubscribe = store.subscribe((s, prev) => {
      if (s.local.tab === prev.local.tab && s.local.below === prev.local.below) return;
      if (s.local.below === null && prev.local.below === null) return;
      save();
    });
    return () => {
      unsubscribe();
      saveSplit.current = null;
    };
  }, [splitRole, store, preview]);
  const placeShare = useCallback((next: number) => {
    shareRef.current = next;
    setShare(next);
    saveSplit.current?.();
  }, []);
  /*
   * A panel's `close` in the side panel (features/panels.ts PanelClose). A
   * panel closes its phone's sheet to clear the map, as Add and place does,
   * and the side panel stands beside the map, so the panel stays open in the
   * room's state: a turn below 900 px then opens it as a sheet
   * (state/panels.ts crossWide), as the side panel showed it. A place button
   * says `placing` (Place a token, Pin to the map): its tool's options wait
   * for a tap on the map, so then the panel is kept tucked away, as a
   * phone's Hide does, and the turn keeps the map and the options in view.
   * Panels brings the panel back. The press says so itself, since a tool
   * already active, such as the Ruler during Add and place, tells nothing.
   */
  const closeSidePanel = useCallback<PanelClose>(
    (options) => {
      if (options?.placing) ui.hideSheet(true);
    },
    [ui],
  );
  // The bar's Close, whose bar goes with the bottom panel: focus goes to the chosen tab (9.2).
  const closeBelow = useCallback(() => {
    focusNext.current = { kind: "panel" };
    ui.splitPanels(false);
  }, [ui]);

  // ------------------------------------------------ the dock (pages/fold.ts)
  const dockStore = scope.get(dockSlot);
  const hasBar = useStore(dockStore, (s) => s.bar !== null);
  // A map pane's bottom sheet folds the alerts column too (fold.ts useFoldUnderPane), and their summary row docks on the pane's top edge where it has room (RoomDock.tsx usePaneDock), so what arrives under it is still read out.
  const underPane = useStore(dockStore, (s) => s.paneSheets > 0);
  const summary = useDockSummary();
  /*
   * Where a sheet stands: at the foot of an upright phone, on the right of
   * one held sideways, or, where that would leave its body under 88 px, in
   * the very short mode over the whole screen (components/sheetCap.ts).
   * Worked out from the layout, the safe areas and the bars, never measured.
   */
  const sideWidth = sideSheetWidth(width);
  const sideHeader = headerStacks({ width: sideWidth - safe.right - 2 * theme.line.border, buttons: mounted ? (subpages[mounted.id]?.menu ? 4 : 3) : 1, actions: false }) ? SHEET_HEADER_STACKED : SHEET_HEADER;
  const sheetModeNow: SheetMode = !landscape ? "bottom" : sheetMode({ height, safeTop: safe.top, safeBottom: safe.bottom, topBars: topInset, header: sideHeader });
  // An upright sheet swiped up fills the screen in the very short mode's shape (docs/design/design-v1-sheet-swipe.md 4.7), so all that follows from that shape follows from either: the dock's buttons in the header, the fold, the notices inside.
  const filled = sheetModeNow === "bottom" && sheetExpanded;
  const full = (sheetModeNow === "full" || filled) && sheetOpen;
  // Less a 1 px border on each side, which the very short mode does not draw (Sheet.tsx).
  const headerWidth = (sheetModeNow === "side" ? sideWidth - safe.right : sheetWidth(sheetModeNow, width) - safe.left - safe.right) - (sheetModeNow === "full" || filled ? 0 : 2 * theme.line.border);
  const fullMode = sheetModeNow === "full";
  useLayoutEffect(() => {
    const now = dockStore.getState();
    if (now.sheetFull !== full || now.sheetFullMode !== fullMode) dockStore.setState({ sheetFull: full, sheetFullMode: fullMode });
  }, [dockStore, full, fullMode]);
  useLayoutEffect(() => () => dockStore.setState({ sheetFull: false, sheetFullMode: false }), [dockStore]);
  /*
   * Where the tool's options stand (docs/design/design-v1-tool-options.md 4): on
   * a phone's toolbar or floating above a computer's, decided from the
   * layout, the role's toolbar and the side panel before paint, never from
   * a measurement, so picking a tool never moves a button.
   */
  // The side panel's width from its edge (pages/panelWidth.ts), this device's, which the map, the tool options, popovers and the top bar follow live as it moves.
  const storedPanelWidth = usePanelWidth();
  const panelWidth = drawnWidth(storedPanelWidth, width);
  const mapWidth = mapWidthOf({ width, sidePanel: sideShown, panelWidth });
  const optionsDrawn = tool.Options !== undefined && optionsShown && !sheet && !pickerOpen;
  const named = !wide || touchFirst;
  const arrangementInput = { width, height, sidePanel: sideShown, panelWidth, safeLeft: safe.left, safeRight: safe.right, safeTop: safe.top, safeBottom: safe.bottom, toolbar: toolbarShape(tools, wide, hiddenToolCounts(hiddenTools)), named, dm: role === "dm" };
  const optionsPlaceNow = optionsArrangement(arrangementInput);
  const optionsEdges = mergedEdges(arrangementInput, optionsPlaceNow.arrangement === "pair" ? PAIR : arrangementInput.toolbar);
  /*
   * The pair's last tool and tuck (docs/design/design-v1-tool-options.md 5.2, 5.4),
   * this page's own, in its scope. Any way a tool becomes active makes it
   * the last tool, Select aside, and ends another tool's tuck.
   */
  const toolbarState = useStore(scope.get(toolbarSlot));
  useLayoutEffect(() => toolChanged(scope, tool.id), [scope, tool.id]);
  const lastShown = lastToolIn(toolbarState.last, tools);
  const tucked = toolbarState.tucked === tool.id;
  const pressTool = useCallback(
    (id: string) => {
      if (id === store.getState().local.tool) tuckEvent(scope, id, { kind: "press", tool: id });
      else ui.setTool(id);
    },
    [scope, store, ui],
  );
  const showOptions = useCallback(() => tuckEvent(scope, tool.id, { kind: "show", tool: tool.id }), [scope, tool.id]);
  const [toolbarMenu, setToolbarMenu] = useState(false);
  const optionsId = useId();
  const activeToolId = useId();
  const sideRoom = useSideSheetRoom();
  const folded = foldsUnderSheet({ width, height, sheetOpen, full, sideRoom });
  const docked = folded && (hasBar || summary !== null);
  // Over the whole screen there is no edge to dock on, nor beside a sideways sheet that leaves a window too little room, so the dock's buttons join the header, as where the dock has no room.
  /*
   * While someone types, the dock rides the sheet raised onto the keyboard
   * (Sheet.tsx), so it fits only if it stays below the bars and the visible
   * area's top there, and a sheet that took the visible area's height to
   * show its field (`sheetTall`) leaves it no edge at all: its buttons join
   * the header.
   */
  const sheetKeys = sheetKeyboard(keyboard, zoom);
  // The page as it is: shorter than the room's steady height where a browser shrank it for its keyboard, whose view then hides nothing more.
  const pageHeight = pageHeightOf(keyboard, zoom, height);
  const [sheetTall, setSheetTall] = useState(false);
  const dockInHeader = docked && (full || landscape || sheetTall || !dockFits({ height: pageHeight, safeTop: safe.top, safeBottom: safe.bottom, insetTop: topInset, insetBottom: TOOLBAR, keyboard: sheetKeys }));
  const sheetHeight = useLayoutHeight(sheetEl, zoom);
  // The dock's row rides the sheet's swipe (lib/sheetSwipe.ts).
  const [dockEl, setDockEl] = useState<HTMLElement | null>(null);
  const riders = useMemo(() => [dockEl], [dockEl]);
  const backRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const showRef = useRef<HTMLButtonElement>(null);
  const summaryRef = useRef<HTMLButtonElement>(null);
  useDockSummaryButton(summaryRef);
  /** What the tap that closed the sheets asked to show, for where focus goes once they are gone. */
  const showing = useRef<DockShowing | null>(null);
  const rolls = useAlertsSummaryEntry();
  const dockActions: DockActions = {
    showBar: () => {
      showing.current = { kind: "bar" };
      closeSheets();
    },
    closeBar: () => {
      dockStore.getState().bar?.close();
      // The sheet stays open, and focus stays in it.
      (backRef.current ?? closeRef.current)?.focus({ preventScroll: true });
    },
    showAlerts: (s) => {
      /*
       * The alerts column meets the ask once the sheets are gone, as its own
       * row's tap would (pages/fold.ts DockState.showAsk): the token bar
       * steps aside where it holds the row's lane, the cards open over the
       * tool's options or the screen where they have no room, then a roll
       * waiting for this viewer's answer opens with focus in its card
       * (features/rolls, 3.3.1), else the alert it names takes focus.
       */
      const show = () => {
        showing.current = { kind: "alerts" };
        dockStore.setState({ showAsk: rolls?.waiting ? { kind: "rolls" } : { kind: "alert", first: s.first } });
        closeSheets();
      };
      if (mounted) panelDrafts.leaveFirst(mounted.id, show);
      else show();
    },
  };
  const panelDrafts = usePanelAsks({ wide, sheetOpen, notes: [focusNext, showing], answers: () => backAnswers(sidePanelRef.current), page: (id) => subpages[id]?.id ?? null });
  /*
   * What opened the sheet, read in the render that first draws it, before
   * the sheet takes focus (lib/opener.ts): Panels, a search result, a
   * chip. One open counts from the first sheet to the last close, so a
   * tile of the Panels list that becomes its panel leaves Panels as the
   * opener.
   */
  const sheetOpener = useRef<Opener | null>(null);
  const sheetSeen = useRef(false);
  if (sheetOpen !== sheetSeen.current) {
    sheetSeen.current = sheetOpen;
    if (sheetOpen) sheetOpener.current = openerNow();
  }
  useDockFocus({ folded, sheetOpen, store: dockStore, registry: scope.get(sheetFocusSlot), showing, showRef, summaryRef, opener: sheetOpener });

  // ------------------------------------------------ the docked token bar (canvas/barDock.ts)
  // The bars as drawn, in the chrome's own pixels, so the token bar keeps to the part of the map they leave free.
  const barDock = scope.get(barDockSlot);
  const sheetRight = landscape && sheetOpen && !full ? sideWidth : 0;
  // Until both bars have a height, the bar keeps its defaults rather than reaching under them.
  const chrome = useMemo<Chrome | null>(
    () =>
      topBarExact > 0 && toolbarExact > 0
        ? {
            top: topBarExact / zoom,
            bottom: (toolbarExact + optionsBottom) / zoom,
            controls: (toolbarExact + optionsBox.controls) / zoom,
            toolbar: toolbarExact / zoom,
            // Beside the side panel the map never touches the right edge, so its free area keeps no right inset.
            safe: { top: safe.top, right: sideShown ? 0 : safe.right, bottom: safe.bottom, left: safe.left },
            sheet: sheetRight,
          }
        : null,
    [topBarExact, toolbarExact, optionsBottom, optionsBox.controls, zoom, safe.top, safe.right, safe.bottom, safe.left, sheetRight, sideShown],
  );
  const typing = useMemo<Typing | null>(
    () => (keyboard ? { top: keyboard.top / zoom, bottom: (keyboard.top + keyboard.height) / zoom, lift: keyboardLift / zoom, page: (keyboard.top + keyboard.height + keyboard.inset) / zoom } : null),
    [keyboard, keyboardLift, zoom],
  );
  useLayoutEffect(() => {
    barDock.setState({ chrome, typing });
  }, [barDock, chrome, typing]);

  /*
   * The notices over the map (design 1.3): with 320 px or more left of the
   * lane the token bar and the alerts column share, the whole stack, toasts
   * included, centers there, so nothing moves when an alert arrives.
   * Otherwise it spans as before, and the column starts below the notices
   * that last (the offline banner, a layer that did not load, the DM's
   * frame bar and "Viewing as Pat"), and toasts already staying at the top.
   * They keep their place as a first card arrives. A toast that shows while
   * the column shows a card starts under that card instead (toastLow).
   * "Viewing as Pat" stays in the preview, outside this page, so a blackout
   * and the ended screen keep its Exit: the preview tells this page how
   * tall it is, and this page says where it goes. Spanning, this page's own
   * notices start below it.
   */
  const free = freeArea({ width: mapWidth, height }, chrome ?? DEFAULT_CHROME);
  const beside = chrome ? noticePlace(free) : null;
  const besideLane = beside !== null;
  // A docked bar wider than the lane's 304 px, as the device's font can make it, reaches into the room left of the lane: the notices end 8 px short of it (LP29-A-TOAST-4).
  const barLeft = useStore(barDock, (s) => dockedBarEdge(s.bar)?.left ?? null);
  const barTop = useStore(barDock, (s) => dockedBarEdge(s.bar)?.top ?? null);
  const noticeBox = noticesBesideBar(beside, barLeft) ?? noticesBesideSheet({ width, sheet: sheetRight, safeLeft: safe.left });
  const previewNotice = previewing?.notice ?? null;
  const previewPush = !beside && previewNotice ? previewNotice.height / zoom + EDGE : 0;
  const reportsPreview = previewNotice !== null && !ended && gate.kind !== "blackout";
  useLayoutEffect(() => {
    if (!previewNotice || !reportsPreview) return;
    // Beside the lane or a sideways sheet only: spanning, it stands at the top of the map, clear of the tool's options at its foot.
    if (noticeBox) {
      const room = noticeBox.width * zoom;
      const noticeWidth = Math.min(PREVIEW_NOTICE_MAX, room);
      previewNotice.place({ left: noticeBox.left * zoom + (room - noticeWidth) / 2, width: noticeWidth });
    } else {
      previewNotice.place(null);
    }
    return () => previewNotice.place(null);
  }, [previewNotice, reportsPreview, noticeBox?.left, noticeBox?.width, zoom]);
  // While a sheet shows upright or over the whole screen, "Viewing as Pat" renders first inside it, above its content (pages/modalSlot.tsx).
  const previewSlot = useModalSlot("preview");
  const quietSlot = useModalSlot("quiet");
  useLayoutEffect(() => {
    if (!previewNotice) return;
    previewNotice.slot(previewSlot);
    return () => previewNotice.slot(null);
  }, [previewNotice, previewSlot]);
  const lastingRef = useRef<HTMLDivElement>(null);
  const { px: noticesPx, row: noticesOverRow, waits: noticesWait } = noticesRoom({ map: height - safe.top - safe.bottom - topInset - TOOLBAR, above: previewPush, row: optionsBox.row / zoom, controls: optionsBox.controls / zoom });
  const laneTop = free.top;
  const previewBottom = previewPush > 0 ? laneTop + previewPush - EDGE : null;
  useLayoutEffect(() => {
    const lasting = lastingRef.current;
    if (!lasting) {
      barDock.setState({ notices: null, lasting: null, noticesSpanning: !besideLane });
      return;
    }
    const measure = () => {
      const area = lasting.parentElement?.parentElement?.getBoundingClientRect();
      let bottom: number | null = previewBottom;
      for (const notice of settleNotices(lasting, { px: noticesPx, row: noticesOverRow, waits: noticesWait }, zoom)) {
        const r = notice.getBoundingClientRect();
        if (area && r.height > 0) bottom = Math.max(bottom ?? -Infinity, (r.bottom - area.top) / zoom);
      }
      // Spanning the map, they push the alerts column down. Beside its lane they leave the column be, but the token bar and the tool's options keep clear of them either way.
      const next = noticesDock(besideLane, bottom);
      const state = barDock.getState();
      if (state.notices !== next.notices || state.lasting !== next.lasting || state.noticesSpanning !== next.noticesSpanning) barDock.setState(next);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(lasting);
    // A notice that waits stands out of the stack's flow, so the stack's own size says nothing of one that comes or goes meanwhile.
    const watched = new Set<Element>();
    const watch = () => {
      for (const notice of noticesIn(lasting)) {
        if (watched.has(notice)) continue;
        watched.add(notice);
        observer.observe(notice);
      }
      measure();
    };
    watch();
    const changes = new MutationObserver(watch);
    // "Reconnecting…" becomes "You are offline" in the same box.
    changes.observe(lasting, { childList: true, subtree: true, attributes: true, attributeFilter: [NOTICE_URGENT] });
    return () => {
      observer.disconnect();
      changes.disconnect();
    };
    // The observers hear sizes only, so what moves the stack or changes its room measures again: the turn band coming or going, the notch, the preview's notice, the tool's options.
  }, [barDock, besideLane, previewBottom, zoom, role, topInset, safe.top, laneTop, noticesPx, noticesOverRow, noticesWait]);
  // A map pane's card with no room beside the lane has the column's row stand for its cards too (fold.ts drawsPaneRow), so what arrives meanwhile is read out here.
  const columnSummary = useStore(barDock, (s) => s.bar?.lane === "summary" || s.footYields || s.columnCramped || s.columnPaneRow) && summary !== null;
  /*
   * Where a toast that shows now starts (barDock.ts toastTop): on a phone,
   * where the notices span the map over the alerts column and the column
   * shows cards, 8 px below all drawn cards. With under 44 px left below,
   * it stays above them and the column clears it. Each toast takes its
   * place as it shows (Toasts), in a
   * layer of its own beside the notices, whose stack would move it. While a
   * map pane stands as a bottom sheet, which folds the column, 8 px under
   * the pane's header instead, which the layer's stack follows while the
   * pane stands, so its header and Close stay in reach (barDock.ts
   * paneToastTop, nextToastPlaces).
   */
  const columnNow = useStore(barDock, (s) => s.column);
  const lastingFoot = useStore(barDock, (s) => s.lasting);
  const alertsOverlay = useStore(barDock, (s) => s.alertsOverlay);
  const paneHead = useStore(dockStore, (s) => s.paneHead);
  const cardsShow = !folded && !underPane && !columnSummary && !alertsOverlay;
  /*
   * Beside an upright phone's resting strip the toasts' room ends 8 px
   * above the band's last 44 px over it (barDock.ts restFloor), in place of
   * the tool's highest control, so a toast never stands over the band
   * (docs/design/design-v1-bar-compact.md 3.5).
   */
  const stripTop = useStore(barDock, (s) => (s.bar?.rests ? s.bar.box.top : null));
  const toastFloor = stripTop === null ? null : restFloor(stripTop);
  // Beside the lane the toasts never cross the bar.
  const openBarTop = useStore(barDock, (s) => (besideLane || !s.bar || s.bar.rests ? null : s.bar.box.top));
  const openBarLeft = useStore(barDock, (s) => (besideLane || !s.bar || s.bar.rests || s.bar.mode === "span" ? null : s.bar.box.left));
  const openBarRight = useStore(barDock, (s) => (besideLane || !s.bar || s.bar.rests || s.bar.mode === "span" ? null : s.bar.box.left + s.bar.box.width));
  const rollCardTop = useStore(barDock, (s) => s.footTop);
  // The toasts alone take a phone's open sheet, the on-screen keyboard, an open token bar and a roll request as their floor too, and the one row its place (toastPlacement.ts phoneToastRoom). The token bar's options and the alerts keep the strip's.
  const toastRoom = phoneToastRoom({
    mode: !sheetOpen || wide ? "none" : full ? "full" : sheetModeNow === "side" ? "side" : "bottom",
    height: pageHeight,
    toolbar: chrome?.toolbar ?? null,
    controls: chrome?.controls ?? null,
    sheetHeight,
    tall: sheetTall,
    keyboard: sheetKeys?.inset ?? null,
    safeTop: safe.top,
    sideWidth,
    mapWidth,
    bar: barLeft !== null && barTop !== null ? { left: barLeft, top: barTop } : null,
    openBar: openBarTop,
    rollCard: rollCardTop,
    openLeft: openBarLeft,
    openRight: openBarRight,
    columnFoot: folded || columnNow === null ? null : columnSummary ? (columnNow.row ?? columnNow.top) + SUMMARY_ROW : columnNow.cover !== undefined ? columnNow.top + columnNow.cover : null,
    mapFoot: chrome ? height - chrome.bottom : 0,
    safeLeft: safe.left,
    safeRight: sideShown ? 0 : safe.right,
  });
  const openFloor = toastRoom.floor;
  // A bottom sheet stands on the toolbar and the safe area under it, or on the keyboard, and covers its own height above them, a sideways one its width, a full one all of it. These are the chrome's px.
  const sheetClear = !sheetOpen || wide || full ? { bottom: 0, right: 0 } : sheetModeNow === "side" ? { bottom: 0, right: sideWidth } : { bottom: sheetHeight + Math.max(safe.bottom + TOOLBAR, sheetKeys?.inset ?? 0), right: 0 };
  // The map is not zoomed with the chrome. The bar insets are screen px already, so only the sheet's terms are scaled.
  const gateClear = { top: insets.top, bottom: Math.max(insets.bottom, sheetClear.bottom * zoom), right: sheetClear.right * zoom };
  const optionsTop = chrome ? Math.min(height - chrome.bottom, toastFloor ?? Infinity) : 0;
  // The alerts column's width as it works it out (features/encounter/InitiativeStrip.tsx): it steps left of a phone's sideways sheet, and beside the side panel no right safe area is the map's.
  const columnSheet = !wide && width > height && sheetOpen ? sideWidth : 0;
  const columnWidth = { mapWidth, sheet: columnSheet, safe: { left: safe.left, right: sideShown ? 0 : safe.right } };
  // A toast starts below the cards only where a whole toast fits above the sheet too, so one never shows over a sheet that is open already.
  const rowInHeader = useStore(barDock, (s) => s.headerSummary !== null);
  const requestFolds = useStore(barDock, (s) => s.footYields);
  const rowFoot = rowFootOf({ floor: lowerFloor(toastFloor, openFloor), request: requestFolds, stands: !besideLane && !folded && !underPane && !alertsOverlay && columnSummary && !rowInHeader, column: columnNow, laneTop, lasting: lastingFoot, room: Math.min(optionsTop, openFloor ?? Infinity) });
  const toastLow = chrome && !underPane ? toastStartTop({ spanning: !besideLane, column: columnNow, cards: cardsShow, rowFoot, optionsTop, openFloor }) : null;
  const toastEdges = columnEdges(columnWidth);
  const toastUnderPane = chrome && underPane ? paneToastTop({ head: paneHead, optionsTop }) : null;
  const [toastLayer, setToastLayer] = useState<HTMLDivElement | null>(null);
  // Where the row's line would stand above the last lasting notice's foot, it hides from sight as below. The notices end above the row and above a line with a reading (noticesFit.ts), so only a hint is lost, which stays a live region, and a reading only to an urgent notice on the shortest maps. Whatever still reaches the row stands under it, so the tool's controls stay in reach (8).
  const lastingBottom = lastingFoot;
  const overNotice = chrome !== null && lastingBottom !== null && height - chrome.bottom < lastingBottom;
  // The line floats over the map. Where the map between the top bars and the row is shorter than the line, as at 480 x 320 at 130% in a fight, it would cover the turn band's End turn, so there it hides from sight as under a popover and stays a live region (8). It counts with its words on one line, the fewest a short map leaves it (lineRoom). Its reserve keeps its last measure while hidden, so this never flips back and forth.
  const mapGap = chrome === null ? 0 : height - chrome.top - chrome.bottom + optionsBox.reserve / zoom;
  const lineCramped = chrome !== null && optionsBox.reserve > 0 && mapGap - optionsBox.least / zoom < 0;
  // A line that wraps covers no more than half the map between the bars, so the other half stays in sight on the shortest screens.
  const lineRoom = mapGap / 2;
  // What the options' popovers read as they open and when the layout moves (7.3), in the chrome's own px.
  const popoverInputs = useRef({ mapWidth, height, safe, sideShown, top: chrome?.top ?? TOP_BAR, lasting: lastingBottom });
  popoverInputs.current = { mapWidth, height, safe, sideShown, top: chrome?.top ?? TOP_BAR, lasting: lastingBottom };
  const mapFocus = scope.get(mapFocusSlot);
  const mapFocusRef = useCallback(
    (el: HTMLDivElement | null) => {
      mapFocus.el = el;
    },
    [mapFocus],
  );

  /*
   * A tile in the list of panels, an open panel's "All panels" and the
   * token bar's Details each unmount as they act, and focus fell to the
   * page. So a panel picked from the list or opened by Details starts at
   * its sheet's heading, or at the side panel's chosen tab, and "All
   * panels" goes back to that panel's tile, as Back from a subpage returns
   * to its row (features/panels.ts useSubpageFocus). The tap asks, and the
   * render that draws the panel answers. After the dock's focus, which a
   * sheet opening may also move.
   */
  const sheetTitleRef = useRef<HTMLHeadingElement>(null);
  const pickerTitleRef = useRef<HTMLHeadingElement>(null);
  const sideTabRef = useRef<HTMLButtonElement>(null);
  const belowNameRef = useRef<HTMLButtonElement>(null);
  /*
   * A route (features/search/route.ts) asks for focus on its landing: its
   * control by the anchor, a record's row, or else the panel as Room's own
   * buttons hand it. It waits for the render that draws the panel at the
   * route's page, which a panel turns in a commit of its own and a panel
   * whose code is still loading draws later, so a watch on the panel's box
   * asks again as it fills. It lands in a microtask queued by the commit
   * that has it all: after that commit's layout effects, where the panel
   * places its own focus, a sheet or pane focuses a new subpage's title and
   * Sound moves to its top. The viewer's next press or key, or the panel
   * closing, ends the wait, so a control that never shows takes no focus
   * later.
   */
  const routeWatch = useRef<{ box: Node; observer: MutationObserver } | null>(null);
  const routeEnd = useRef<(() => void) | null>(null);
  const endRoute = useCallback(() => {
    routeWatch.current?.observer.disconnect();
    routeWatch.current = null;
    routeEnd.current?.();
    routeEnd.current = null;
  }, []);
  /** The box a panel draws in while it is on screen: its side pane or its sheet. */
  const paneOf = (id: string): HTMLElement | null => {
    if (wide) return sideShows(id) ? (sidePanelRef.current?.querySelector<HTMLElement>(`[data-pane-panel="${id}"]`) ?? null) : null;
    return sheet?.id === id ? sheetRef.current : null;
  };
  /** A route's step: null while it waits, once it has landed and once it has ended, else the panel's own ask, which takes its place. */
  const routeFocus = (ask: { kind: "anchor"; request: RouteRequest }, now: boolean): { kind: "panel"; id: string } | null => {
    const id = ask.request.panel;
    const local = store.getState().local;
    if (!panelIsOpen(local, id, wide) && local.pendingOpen?.id !== id) {
      focusNext.current = null;
      endRoute();
      return null;
    }
    if (local !== localNow) return null;
    const box = paneOf(id);
    const step = landing(ask.request, { container: box, subpage: subpages[id]?.id ?? null });
    if (step.t === "wait") {
      if (box && routeWatch.current?.box !== box && typeof MutationObserver === "function") {
        routeWatch.current?.observer.disconnect();
        const observer = new MutationObserver(() => placeFocusNow.current());
        // An anchor may come as an attribute on a control already drawn, as Library's on the playlist or track a route names.
        observer.observe(box, { childList: true, subtree: true, attributes: true, attributeFilter: [SEARCH_ATTR] });
        routeWatch.current = { box, observer };
      }
      return null;
    }
    if (!now) {
      queueMicrotask(() => {
        if (focusNext.current === ask) placeFocusNow.current(true);
      });
      return null;
    }
    focusNext.current = null;
    endRoute();
    // A control that is off and names no field to take its focus (route.ts landOn) leaves the panel to take it, as a route with no control does.
    if (step.t === "land" && landOn(step.el, ask.request.press === true, box)) return null;
    // A page that put focus in itself, on its title, keeps it.
    const active = document.activeElement;
    return box && active && box.contains(active) ? null : { kind: "panel", id };
  };
  const placeFocus = (now = false) => {
    let ask = focusNext.current;
    if (!ask) return;
    if (ask.kind === "anchor") {
      const next = routeFocus(ask, now);
      if (!next) return;
      focusNext.current = ask = next;
    }
    // The side panel draws no tabs until it has fitted them to its row (pages/SideTabs.tsx), at most one commit later and before paint, and then asks again (onTabsDrawn).
    if (ask.kind === "panel" && wide && sideShown && !sideTabRef.current) return;
    // A panel waiting on the side panel's measure is placed in a commit of its own, before paint (state/panels.ts pendingOpen): the request waits for the render that draws it.
    if (ask.kind === "panel" && store.getState().local !== localNow) return;
    focusNext.current = null;
    // A panel's name takes focus: the chosen tab for the top one, the bar's name for the bottom one (docs/design/design-v1-split-panel.md 9.2).
    if (ask.kind === "panel") (wide ? (ask.id !== undefined && ask.id === belowId && twoShown ? belowNameRef.current : sideTabRef.current) : sheetTitleRef.current)?.focus({ preventScroll: true });
    else if (ask.kind === "panels") panelsRef.current?.focus({ preventScroll: true });
    else if (ask.kind === "list") pickerTitleRef.current?.focus({ preventScroll: true });
    else sheetRef.current?.querySelector<HTMLElement>(`[data-opener="${panelTile(ask.panelId)}"]`)?.focus();
  };
  useLayoutEffect(placeFocus);
  // The same for a panel opened from outside Room's controls (mapFocus.ts panelFocusSlot): asked now, and answered now or by the render that draws it.
  const placeFocusNow = useRef(placeFocus);
  placeFocusNow.current = placeFocus;
  const panelFocus = scope.get(panelFocusSlot);
  useLayoutEffect(() => {
    panelFocus.focus = (panelId) => {
      focusNext.current = { kind: "panel", ...(panelId !== null ? { id: panelId } : {}) };
      placeFocusNow.current();
    };
    return () => {
      panelFocus.focus = null;
    };
  }, [panelFocus]);
  // The route's ask, which waits for the render that the request draws: Room draws again for each one.
  const route = scope.get(routeSlot);
  useStore(route.store, (s) => s.request);
  const panelsNow = useRef(panels);
  panelsNow.current = panels;
  const paneOfNow = useRef(paneOf);
  paneOfNow.current = paneOf;
  useLayoutEffect(() => {
    route.room = {
      offers: (id) => panelsNow.current.some((p) => p.id === id),
      ask: (request) => {
        // A field typed in the panel saves as it blurs, and a change of page would unmount it unsaved. The route's press may come from a menu that took no focus.
        const active = document.activeElement;
        if (active instanceof HTMLElement && paneOfNow.current(request.panel)?.contains(active)) active.blur();
        endRoute();
        const ask = { kind: "anchor", request } as const;
        focusNext.current = ask;
        // Added while the press that asked is under way, past the window's capture, so only a later one ends the wait.
        const viewerTakes = () => {
          if (focusNext.current === ask) focusNext.current = null;
          endRoute();
        };
        window.addEventListener("pointerdown", viewerTakes, true);
        window.addEventListener("keydown", viewerTakes, true);
        routeEnd.current = () => {
          window.removeEventListener("pointerdown", viewerTakes, true);
          window.removeEventListener("keydown", viewerTakes, true);
        };
      },
    };
    return () => {
      route.room = null;
      endRoute();
    };
  }, [route, endRoute]);

  // Above the returns for a blackout and an ended room, which take the notice that reads it down (features/encounter/joinAway.ts).
  useFollowJoins();

  if (ended) {
    return (
      <>
        {rollToasts}
        <EndedScreen ended={ended} roomId={roomId} role={role} />
      </>
    );
  }
  // A blackout is for a break or a reveal (features section 13), so players
  // see nothing of the table: no map, panels, initiative strip, handouts or
  // toasts. sceneGate gives only players this kind, so a DM's room is unchanged.
  if (gate.kind === "blackout") {
    return (
      <>
        {rollToasts}
        <PauseScreen />
      </>
    );
  }

  const reserveTop = docked && !dockInHeader ? DOCK_PX + DOCK_GAP : undefined;
  // The height the sheet rests at once it stands normal again, with the dock back on its edge where it fits there, for a long swipe from full screen after a change of layout.
  const normalReserve = docked && !landscape && dockFits({ height: pageHeight, safeTop: safe.top, safeBottom: safe.bottom, insetTop: topInset, insetBottom: TOOLBAR, keyboard: sheetKeys }) ? DOCK_PX + DOCK_GAP : undefined;
  const normalRest = sheetRest({ height, safeTop: safe.top, safeBottom: safe.bottom, insetTop: topInset, insetBottom: TOOLBAR, reserveTop: normalReserve });
  const expandSheet = (on: boolean) => ui.expandSheet(on);
  const headerActions = dockInHeader ? <DockHeaderActions summary={summary} actions={dockActions} showRef={showRef} summaryRef={summaryRef} /> : undefined;
  const headerActionCount = dockInHeader ? (hasBar ? 1 : 0) + (summary ? 1 : 0) : 0;
  // Upright, a sheet on a short phone rises to 24 px under the top bars, where the lasting notices stand, so it holds those too.
  const restNow = sheetRest({ height: pageHeight, safeTop: safe.top, safeBottom: safe.bottom, insetTop: topInset, insetBottom: TOOLBAR, reserveTop, keyboard: sheetKeys });
  const notices = full ? <ModalSlots keyboard={sheetKeys !== null} /> : sheetModeNow === "bottom" ? <ModalSlots beside={{ cap: sheetNoticesCap(restNow), rows: sheetNoticesCap(restNow, true) }} keyboard={sheetKeys !== null} /> : undefined;
  const page = (
    <div
      style={{
        ...accentVars,
        position: "fixed",
        inset: 0,
        height: "100dvh",
        display: "flex",
        overflow: "hidden",
        background: theme.color.bg,
        color: theme.color.text,
        fontFamily: theme.font.body,
        touchAction: "pan-x pan-y",
      }}
    >
      <div ref={safe.probe} aria-hidden style={SAFE_PROBE_STYLE} />
      <BarWidthProbe zoom={zoom} />
      {/* The map's chrome pads for the right safe area only where the map reaches that edge: not beside the side panel, which holds it (theme.safe.mapRight). */}
      <div style={{ position: "relative", flex: 1, minWidth: 0, background: MAP_GROUND, ["--rvtt-map-safe-right" as string]: sideShown ? "0px" : theme.safe.right }}>
        <TopBar
          ref={topBarRef}
          zoom={zoom}
          canFit={gate.kind === "ready"}
          undo={role === "dm"}
          compact={!wide}
          roomy={!wide && roomyBar({ width, height, safeTop: safe.top, safeBottom: safe.bottom })}
          placement={placement}
          // In the bar a player's chip shows only its dot, so the strip has room: from 900 px up below 1,100 px as before, less what a wider side panel takes, and on a phone while the strip is there.
          chipDot={wide ? width - (sideShown ? panelWidth - theme.layout.sidePanelWidth : 0) < theme.layout.chipNameMinWidth : placement === "bar" && fight}
          // Not in "view as a player" (D-261106-152). The table display has no Room page.
          search={!preview}
          // Nor the speaker: the preview plays nothing (docs/design/design-v1-volume.md 3).
          speaker={!preview}
          openTime={() => {
            focusNext.current = { kind: "panel", id: TIME_PANEL };
            ui.openPanel(TIME_PANEL, { pane: "top" });
          }}
          chat={{ open: chatShown, unread, onPress: toggleChat }}
        />
        {/* The room's one main landmark, around the map and its focus target, so a screen reader's landmark list reaches the map. Everything in it is positioned out of the flow, so it has no size and nothing moves. It follows the top bar, the banner, in the page's order as on screen, so a screen reader hears the room's name first and Tab goes from the map on to the tool options beside it (D-261222-078). The options keep a region of their own below. */}
        <main>
          <MapArea gate={gate} role={role} actionBar={actionBar} insets={insets} paneInsets={paneInsets} gateClear={gateClear} onSelect={select} onOpenDetails={openDetails} tokenPanelShown={tokenPanelShown} onHideBar={hideBar} />
          {/* The map's focus target (mapFocus.ts), the room's page home (lib/opener.ts pageHome): after the map, so its ring draws over it, and before the options and toolbar, so Tab from it goes on to them. Taps pass through it. Unlike other places focus lands, it keeps its ring under keys (data-rvtt-ring, globals.css), and after a pointer it draws neither ring nor halo, as the rest do (D-261102-538). */}
          <div ref={mapFocusRef} tabIndex={-1} aria-describedby={mapWordsId} role="img" aria-label="Map" {...MAP_FOCUS_ATTRS} style={MAP_FOCUS_STYLE} data-focus-page="" />
          <MapWords id={mapWordsId} scene={gate.kind === "ready" ? gate.scene : null} outliner={outlinerShown ? { key: outlinerKey?.text ?? null } : null} />
        </main>
        <div
          {...smallUi(zoom)}
          style={{
            position: "absolute",
            top: `calc(${theme.safe.top} + ${topInset + EDGE + previewPush}px)`,
            ...(noticeBox ? { left: noticeBox.left, width: noticeBox.width, padding: 0 } : { left: 0, right: 0, padding: `0 ${theme.space(3)}px` }),
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: theme.space(2),
            pointerEvents: "none",
            zIndex: theme.z.notices,
            ...chromeZoom(zoom),
          }}
        >
          {/* The notices that last, measured together: the alerts column starts below them while they span the map. An opened one ends over the toolbar, and over the tool's options where they stand on it (noticesFit.ts). */}
          <div ref={lastingRef} data-rvtt-lasting="" style={{ [NOTICE_ROOM as string]: `${noticesPx}px`, position: "relative", display: "flex", flexDirection: "column", alignItems: "center", gap: theme.space(2), width: "100%" }}>
            <Banner line={noticesWait === "all"} />
            <LifeNotice line={noticesWait === "all"} />
            {role === "dm" ? <FrameViewBar /> : null}
            {role === "dm" ? <ArrivalNotice /> : null}
            {role === "dm" ? <BlackMapNotice /> : null}
            <QuietLoadNotice />
            <UpdateNotice />
            <ViewingNotice />
            <SoundAskNotice />
            <HistoryLoading slot={quietSlot} />
            {/* Last: it gives way to every notice drawn before it (lasting.ts). */}
            <NextStepNotice shows={onScreen} covered={full || (sheetOpen && !wide && sheetModeNow === "bottom")} />
          </div>
          <Toasts
            spanning={!besideLane}
            columnTop={columnNow?.top ?? null}
            low={toastLow}
            cardsFoot={cardsShow && columnNow?.cover ? columnNow.top + columnNow.cover : rowFoot}
            requestRow={requestFolds}
            edges={toastEdges}
            pane={toastUnderPane}
            paneStands={underPane}
            layer={toastLayer}
            foot={chrome ? Math.min(height - chrome.controls, toastFloor ?? Infinity) : null}
            restFloor={chrome ? toastFloor : null}
            openFloor={chrome ? openFloor : null}
            row={toastRoom.row}
            top={chrome ? Math.max(chrome.top, lastingBottom ?? 0) + EDGE : null}
            safeTop={chrome?.safe.top ?? 0}
            lasting={lastingBottom}
            below={!besideLane && (columnSummary || (cardsShow && columnNow?.cover !== undefined)) ? (columnNow?.top ?? 0) : null}
          />
        </div>
        {/* Under the notices, so a toast here never lies over a lasting notice's OK. */}
        <div ref={setToastLayer} data-rvtt-toast-layer="" {...smallUi(zoom)} style={{ position: "absolute", top: 0, left: 0, right: 0, height: 0, pointerEvents: "none", zIndex: theme.z.notices - 1, ...chromeZoom(zoom) }} />
        {mounted ? (
          <Sheet
            // Each panel gets a sheet of its own, so one that replaces another in place, as the turn strip's Initiative replaces Token, never opens at the other's scroll (features/panels.ts usePanelScroll).
            key={mounted.id}
            ref={sheetElRef}
            title={mounted.title}
            scrollKey={mounted.id}
            scrollSubject={panelSubject(mounted.id, selectedId)}
            mode={sheetModeNow}
            shown={sheet !== undefined}
            inset={{ top: topInset, bottom: TOOLBAR }}
            onClose={() => ui.closePanel()}
            onBack={
              mounted.id === CHAT_PANEL && !chatFromList
                ? undefined
                : () =>
                    panelDrafts.leaveFirst(mounted.id, () => {
                      focusNext.current = { kind: "tile", panelId: mounted.id };
                      ui.closePanel();
                      setPicker(true);
                    })
            }
            onHide={() => ui.hideSheet(true)}
            keeps={mounted.keeps}
            drafts={panelDrafts.of(mounted.id)}
            hideFocus={panelsRef}
            backLabel="All panels"
            subpage={subpages[mounted.id] ?? null}
            reserveTop={reserveTop}
            actions={headerActions}
            actionCount={headerActionCount}
            headerWidth={headerWidth}
            // Hidden under the list of panels, it leaves the places to the list.
            notices={sheet !== undefined ? notices : undefined}
            riders={riders}
            expanded={sheetExpanded}
            onExpand={expandSheet}
            rest={normalRest}
            onTall={setSheetTall}
            backRef={backRef}
            closeRef={closeRef}
            titleRef={sheetTitleRef}
            // The list as All panels leaves it, for a swipe back to show under the panel: no panel open, so it marks the side panel's tab, as the list does then.
            behind={
              <>
                {preview ? null : <PanelsSearchField onOpen={noOpen} />}
                <PanelPicker panels={panels} current={tabId} badges={badges} badgeLabels={badgeLabels} grouped={role === "dm"} onPick={noPick} />
              </>
            }
          >
            <PanelBody id={mounted.id} shown={sheet !== undefined} selectedTokenId={selectedId} close={() => ui.closePanel()} onHeader={headerOf(mounted.id)} />
          </Sheet>
        ) : null}
        {pickerOpen ? (
          <Sheet
            ref={sheetElRef}
            title="Panels"
            mode={sheetModeNow}
            inset={{ top: topInset, bottom: TOOLBAR }}
            onClose={() => setPicker(false)}
            reserveTop={reserveTop}
            actions={headerActions}
            actionCount={headerActionCount}
            headerWidth={headerWidth}
            notices={notices}
            riders={riders}
            expanded={sheetExpanded}
            onExpand={expandSheet}
            rest={normalRest}
            onTall={setSheetTall}
            backRef={backRef}
            closeRef={closeRef}
            titleRef={pickerTitleRef}
          >
            {/* Always atop the list, whether or not the top bar holds Search (docs/design/design-v1-qol.md 5, Opening, P1). */}
            {preview ? null : <PanelsSearchField onOpen={() => setPicker(false)} />}
            <PanelPicker
              panels={panels}
              current={panel ?? tabId}
              badges={badges}
              badgeLabels={badgeLabels}
              grouped={role === "dm"}
              onPick={(id) => {
                focusNext.current = { kind: "panel" };
                setChatFromList(id === CHAT_PANEL);
                ui.openPanel(id, { pane: "top" });
              }}
            />
            {/* The panels of parts hidden on this device, with their way back (docs/design/design-v1-features.md 6). */}
            <div style={{ paddingTop: theme.space(3) }}>
              <HiddenHere home="panels" />
            </div>
          </Sheet>
        ) : null}
        {/* After the sheet, so a test's or a screen reader's first "Close" in the page is still the sheet's (docs/design/design-v1-visual.md 5.4). */}
        {docked && !dockInHeader ? <DockRow ref={setDockEl} zoom={zoom} sheetHeight={sheetHeight} summary={summary} actions={dockActions} showRef={showRef} summaryRef={summaryRef} /> : null}
        {/* One element in every arrangement, so a rotation never remounts the tool's options. */}
        {/* The tool options float on the map, so a landmark of their own keeps them from standing outside every one (the page has one main, and the top bar's banner stands between). */}
        {optionsDrawn ? (
          // Its home is the active tool's button, so Escape in Area's spell search lands on Area (D-261222-096).
          <section aria-label="Tool options" data-focus-home={activeToolId}>
            <ToolOptions
              ref={optionsRef}
              id={optionsId}
              edges={optionsEdges}
              tucked={tucked}
              covered={toolbarMenu || lineCramped || overNotice}
              onShow={showOptions}
              tool={tool}
              role={role}
              zoom={zoom}
              place={optionsPlaceNow}
              wide={wide}
              mapWidth={mapWidth}
              lineRoom={lineRoom}
              // Beside the side panel the map never touches the right edge.
              safe={{ top: safe.top, right: sideShown ? 0 : safe.right, bottom: safe.bottom, left: safe.left }}
              overNotice={overNotice}
              popover={popoverInputs}
              toolbar={toolbarEl}
              keyboard={keyboard ? keyboard.inset / zoom : null}
            />
          </section>
        ) : null}
        {/* The toolbar's fill and top edge, under the options, so a row in the toolbar's own row is never painted under them (10.1). */}
        {wide ? null : <ToolbarBackdrop zoom={zoom} />}
        <Toolbar
          ref={toolbarRef}
          zoom={zoom}
          wide={wide}
          phone={width < theme.layout.tabletMinWidth}
          tools={tools}
          tool={tool.id}
          arrangement={optionsPlaceNow.arrangement}
          last={lastShown}
          tucked={tucked}
          optionsId={optionsDrawn ? optionsId : undefined}
          activeId={activeToolId}
          onPress={pressTool}
          onPick={pressTool}
          onNewMap={role === "dm" ? newMap : undefined}
          onMenu={setToolbarMenu}
          popover={popoverInputs}
          toolbar={toolbarEl}
          panelsOpen={panelsPressed}
          hiddenSheet={mounted && !sheet ? mounted.title : null}
          onPanels={togglePanels}
          unread={journalUnread + uploadWaiting + joinWaiting}
          unreadLabel={panelsButtonLabel(journalUnread, uploadWaiting, joinWaiting)}
          panelsRef={panelsRef}
          sideHidden={wide && sidePanelHidden}
          sidePanelId={sidePanelId}
          onShowSide={showSidePanel}
          named={!wide || touchFirst}
          hidden={hiddenTools}
        />
        <ToolVoice />
        <ShowFocus />
      </div>
      {wide ? (
        <SidePanel
          ref={sidePanelRef}
          id={sidePanelId}
          hidden={!sideShown}
          width={panelWidth}
          storedWidth={storedPanelWidth}
          layoutWidth={width}
          short={height < SHORT_LANDSCAPE_MAX}
          zoom={zoom}
          tabs={panels}
          tab={tabId}
          below={belowId}
          fits={splitFits}
          share={share}
          badges={badges}
          badgeLabels={badgeLabels}
          grouped={role === "dm"}
          onTab={(id) => ui.openPanel(id, { pane: "top" })}
          onBelow={(id) => ui.openPanel(id, { pane: "below" })}
          onSplit={(on) => ui.splitPanels(on)}
          onSwap={() => ui.swapPanels()}
          onCloseBelow={closeBelow}
          onFits={(fits) => ui.fitSplit(fits)}
          onShare={placeShare}
          onHide={hideSidePanel}
          subpages={subpages}
          panel={(id, shown) => <PanelBody id={id} shown={shown} selectedTokenId={selectedId} close={closeSidePanel} onHeader={headerOf(id)} />}
          scrollSubject={(id) => panelSubject(id, selectedId)}
          tabRef={sideTabRef}
          nameRef={belowNameRef}
          onTabsDrawn={placeFocus}
        />
      ) : null}
      <FoldStatus folded={folded || underPane || columnSummary} />
      <HandoutPopup />
      {/* The DM's one View as a player, from whichever entry opened it. A preview's own page reads as a player and has none. */}
      {role === "dm" && !preview ? <ViewAsHost /> : null}
      {role === "dm" && !preview ? <WingDungeonDialog /> : null}
      <ShortcutSheetHost role={role} />
      <SearchSheetHost wide={wide} tools={tools} top={topInset} panelOptions={panelOptions} preview={preview} />
      <RoomPasteHost />
    </div>
  );
  return (
    <>
      {rollToasts}
      {page}
    </>
  );
}

/** What a dock button's tap asked to show as it closed the sheets: the token bar, or the alerts column. */
type DockShowing = { kind: "bar" } | { kind: "alerts" };

/**
 * Where focus goes as the dock comes and goes (docs/design/design-v1-visual.md
 * 3.2.1):
 *
 * - Folding: if focus was in the token bar or the alerts column, which now
 *   take `hidden`, it moves to the dock button that stands for them.
 *   Otherwise it stays where the tap that opened the sheet left it.
 * - Once a sheet has closed by its close button, Escape or Back: a Show
 *   button's tap focuses what it showed. Otherwise, if the last press was
 *   on the map, focus goes to the map, where Space holds it. Otherwise, if
 *   focus was in the sheet and went with it, one decision places it
 *   (components/sheetFocus.ts):
 *   a roll card the sheet was hiding, else the token bar's frame where the
 *   sheet folded it, else what opened the sheet, found again, else its
 *   home, else the map (lib/opener.ts returnTarget). The alerts summary's
 *   tap leaves focus to the alerts column, which moves it to what the tap named once the cards
 *   show (pages/fold.ts DockState.showAsk).
 *
 * Both run after the render that folded or unfolded, when the folded
 * parts have their `hidden` set or cleared.
 */
function useDockFocus(input: {
  folded: boolean;
  sheetOpen: boolean;
  store: ReturnType<typeof dockSlot.create>;
  registry: ReturnType<typeof sheetFocusSlot.create>;
  showing: { current: DockShowing | null };
  showRef: { current: HTMLButtonElement | null };
  summaryRef: { current: HTMLButtonElement | null };
  opener: { current: Opener | null };
}): void {
  const { folded, sheetOpen, store, registry, showing, showRef, summaryRef, opener } = input;
  // What had focus last, kept past a fold that hid it: a browser may drop focus from a hidden element before this reads it.
  const lastFocus = useRef<Element | null>(null);
  useEffect(() => {
    // A sheet's dialog opening moves focus for the browser's focusing steps, not the viewer's, so those moves never stand for where the viewer was.
    const onIn = (e: FocusEvent) => {
      if (!sheetStepping()) lastFocus.current = e.target instanceof Element ? e.target : null;
    };
    // Focus that moved to the page because of a tap elsewhere, not because its element was folded away.
    const onOut = (e: FocusEvent) => {
      if (!sheetStepping() && e.relatedTarget === null && e.target instanceof Element && drawn(e.target)) lastFocus.current = null;
    };
    document.addEventListener("focusin", onIn);
    document.addEventListener("focusout", onOut);
    return () => {
      document.removeEventListener("focusin", onIn);
      document.removeEventListener("focusout", onOut);
    };
  }, []);

  const wasFolded = useRef(folded);
  useLayoutEffect(() => {
    const was = wasFolded.current;
    wasFolded.current = folded;
    if (was || !folded) return;
    const active = document.activeElement;
    const had = active && active !== document.body ? active : lastFocus.current;
    if (!had) return;
    const { bar, column } = store.getState();
    if (bar?.frame.current?.contains(had)) showRef.current?.focus({ preventScroll: true });
    else if (column?.contains(had)) summaryRef.current?.focus({ preventScroll: true });
  }, [folded, store, showRef, summaryRef]);

  const wasOpen = useRef(sheetOpen);
  // The fold as the render before this one drew it: the closing render has unfolded everything already (D-261222-071 r1).
  const foldedBefore = useRef(folded);
  useLayoutEffect(() => {
    const was = wasOpen.current;
    wasOpen.current = sheetOpen;
    const barFolded = foldedBefore.current;
    foldedBefore.current = folded;
    if (!was || sheetOpen) return;
    const asked = showing.current;
    showing.current = null;
    // The column places focus itself once its cards show, so nothing here may take it first, where a screen reader would read that out on the way.
    if (asked?.kind === "alerts") return;
    if (asked?.kind === "bar") {
      const frame = store.getState().bar?.frame.current;
      if (frame && drawn(frame)) {
        frame.focus({ preventScroll: true });
        return;
      }
    }
    // Focus stayed somewhere else, such as on the Panels button that closed the sheet: it stays there.
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    // The viewer went to the map with the sheet open (D-261222-731), so neither what the sheet hid nor its opener takes the keys from there.
    if (wentToMap()) {
      focusThere(pageHome());
      return;
    }
    if (returnFocusAfterSheet(registry, barFolded)) return;
    // Then what opened the sheet, found again, its home, or the map (contract 1.2), never the page.
    focusThere(returnTarget(opener.current));
  }, [sheetOpen, folded, store, registry, showing, opener]);
}

function MapArea(props: {
  gate: ReturnType<typeof sceneGate>;
  role: "dm" | "player";
  actionBar: boolean;
  insets: Insets;
  paneInsets: Insets;
  /** What the bars and a phone's open sheet cover of the map from the top, the foot and the right, in screen px, for the words that stand in its middle. */
  gateClear: { top: number; bottom: number; right: number };
  onSelect(id: string | null, add?: boolean): void;
  onOpenDetails(id: string): void;
  tokenPanelShown: boolean;
  onHideBar(): void;
}) {
  const { gate, role } = props;
  const anyScene = useRoomView((s) => s.view !== null && Object.keys(s.view.scenes).length > 0);
  // A first load whose snapshot the server holds (sceneLoad.ts): it says so, as a scene switch does.
  const held = useRoomView((s) => s.sceneLoad?.requested === null && s.sceneLoad.slow);
  if (gate.kind === "ready") {
    return (
      <>
        <MapStage
          scene={gate.scene}
          fog={gate.fog}
          role={role}
          actionBar={props.actionBar}
          insets={props.insets}
          paneInsets={props.paneInsets}
          onSelect={props.onSelect}
          onOpenDetails={props.onOpenDetails}
          tokenPanelShown={props.tokenPanelShown}
          onHideBar={props.onHideBar}
        />
        <SceneLoadingOverlay insets={props.insets} />
      </>
    );
  }
  // Fail closed: until the gate opens, nothing from any scene is drawn.
  const message = gate.kind === "blackout" ? "The DM has paused the game." : gate.kind === "noScene" ? noSceneText(role, anyScene) : "Loading the scene…";
  // Centered in what the bars and a phone's open sheet leave clear: under a half open sheet the middle of the whole stage hides the words (BUGSS-PHONE-SHEET).
  const { top, bottom, right } = props.gateClear;
  const pad = theme.space(6);
  return <div style={{ ...SCENE_GATE_STYLE, padding: `${top}px ${right + pad}px ${bottom}px ${pad}px` }}>{gate.kind === "wait" ? <Loading text={message} detail={held ? "Still loading…" : null} /> : message}</div>;
}

/** The connection banner, on one line on a short screen. Inside a phone's sheet, upright or very short, while one shows, its 3 s count kept here (pages/modalSlot.tsx). `line` is LifeNotice's. */
function Banner(props: { line: boolean }) {
  const connection = useRoomView((s) => s.connection);
  const due = useReconnectDue(connection);
  // The server answered with a wait and holds the first snapshot, so the connection works and the map says "Still loading…".
  const held = useRoomView((s) => s.connection === "connecting" && s.sceneLoad?.requested === null && s.sceneLoad.slow);
  const slot = useModalSlot("connection");
  const compact = useLayoutSize().height < SHORT_LANDSCAPE_MAX || props.line;
  const shows = due && !held;
  useLasting(shows);
  // Nothing at all while it is not due: an empty box would still take a gap in the stack, 8 px a short screen does not have.
  if (!shows) return null;
  return inModal(
    <div data-rvtt-notice-urgent={connection === "offline" ? "" : undefined} style={{ pointerEvents: "auto", width: "100%", maxWidth: theme.layout.notice, minWidth: 0 }}>
      <ReconnectNotice state={connection} compact={compact} />
    </div>,
    slot,
  );
}

/**
 * What a tool's key said (docs/design/design-v1-tool-cycle.md 4.3), "Area:
 * Sphere", in a polite status beside the toolbar, mounted with it, so a
 * phone's sheet over the options never takes it away. It alone reads its
 * slot, so a press re-renders it and not the page.
 */
function ToolVoice() {
  const said = useStore(useScoped(toolVoiceSlot));
  return (
    <div role="status" data-rvtt-tool-status="" style={VISUALLY_HIDDEN}>
      <span key={said.key}>{said.text}</span>
    </div>
  );
}

/** A terminal close (design 7.1: 4001, 4003, 4009). The socket will not retry, so say why and offer the way back. */
function EndedScreen(props: { ended: Ended; roomId: string; role: "dm" | "player" }) {
  const text = endedText(props.ended.kind, props.role);
  return (
    <Page>
      <HomeHeader />
      <Card title={text.title}>
        <p style={{ margin: 0 }}>{text.body}</p>
        <ActionRow
          leave={<Go href="/">Home</Go>}
          main={
            text.rejoin ? (
              // A DM's way back is the link they type under this card, whose button is then the solid one.
              <Main solid={!text.dmLink} onClick={() => location.assign(roomPath(props.roomId))}>
                {text.rejoin}
              </Main>
            ) : undefined
          }
        />
      </Card>
      <LastWords />
      {text.dmLink ? <DmLinkEntry /> : null}
    </Page>
  );
}

/** The panels that are parts of the app (features/modules/registry.ts `panel` claims), by panel id. */
const MODULE_PANELS: ReadonlyMap<string, ModuleId> = new Map(MODULES.flatMap((m) => m.claims.filter((c) => c.kind === "panel").map((c) => [c.id, m.id] as const)));

/** A tile's `data-opener` in the list of panels, which "All panels" finds again. */
function panelTile(panelId: string): string {
  return `panel-${panelId}`;
}

/** A pick on the list drawn under a panel during its swipe back, which no press reaches. */
function noPick(): void {}

/** The search field atop that list, which no press reaches either. */
function noOpen(): void {}

/**
 * Every panel the role has, as large buttons, for the phone's Panels sheet:
 * card rows (GoRow), the open panel with a tab's line under it.
 * `grouped` labels a DM's groups, "In play", "Run the table" and "Prepare", with Chat and Menu after
 * a plain divider, so a DM finds a panel for preparing without reading the
 * ones for play. The labels are items that span the grid, so it stays one
 * list named "Panels" and its tiles keep their names.
 */
function PanelPicker(props: { panels: PanelDef[]; current: string; badges: Record<string, number>; badgeLabels: Record<string, string>; grouped: boolean; onPick(id: string): void }) {
  return (
    <ul
      aria-label="Panels"
      style={{
        listStyle: "none",
        margin: 0,
        padding: 0,
        display: "grid",
        // Two in a row only where the longest name, Encounters, keeps to its line beside its icon.
        gridTemplateColumns: "repeat(auto-fill, minmax(148px, 1fr))",
        gap: theme.space(2),
      }}
    >
      {panelSections(props.panels, props.grouped).map((section, i) => (
        <Fragment key={section.key}>
          {section.label ? (
            // Every heading stands space(4) under what comes before it: a row, by the list's gap and this space(2), or for the first, the search field, which keeps space(3) under itself (search/SearchSheet.tsx PanelsSearchField), and this space(1) (QE2-OLD).
            <li style={{ gridColumn: "1 / -1", paddingTop: i === 0 ? theme.space(1) : theme.space(2) }}>
              <SectionLabel>{section.label}</SectionLabel>
            </li>
          ) : section.line ? (
            <li aria-hidden style={{ gridColumn: "1 / -1", height: theme.line.border, margin: `${theme.space(1)}px 0`, background: theme.color.border }} />
          ) : null}
          {section.panels.map((p) => {
            const current = p.id === props.current;
            const count = props.badges[p.id] ?? 0;
            return (
              <li key={p.id}>
                <GoRow
                  index
                  shown={current}
                  opener={panelTile(p.id)}
                  // The part a panel is, for a Show's focus and the parts' e2e probes (features/modules/ShowFocus.tsx).
                  data={{ ...(p.id === CHAT_PANEL ? { "data-rvtt-action": panelAction(p.id) } : null), ...(MODULE_PANELS.has(p.id) ? partMark(MODULE_PANELS.get(p.id)!) : null) }}
                  leading={<Icon name={p.icon} size="md" style={{ color: current ? theme.color.text : theme.color.textMuted }} />}
                  value={count > 0 ? <Badge count={count} label={props.badgeLabels[p.id]} /> : undefined}
                  onClick={() => props.onPick(p.id)}
                >
                  {p.title}
                </GoRow>
              </li>
            );
          })}
        </Fragment>
      ))}
    </ul>
  );
}

/**
 * The side panel from 900 px up: the party bar, the tabs, and the open
 * panel, or two of them one above the other with a bar between
 * (docs/design/design-v1-split-panel.md). While a panel shows a subpage
 * (features/panels.ts usePanelHeader), a header at the top of its pane
 * names the subpage with "Back to" its panel, and focus follows it in and
 * out (useSubpageFocus). With no subpage there is no header, since the
 * chosen tab or the bar already names the panel, unless More cuts the top
 * panel's name (pages/SideTabs.tsx).
 *
 * "Hide panels" at the end of the tab row hides it (`hidden`), its content
 * kept mounted, so a half-typed message, an open journal page and each
 * panel's scroll survive (docs/design/design-v1-layout-hierarchy.md 4.1). The
 * tabs stand in one row at every height, the rest behind More
 * (docs/design/design-v1-panel-tabs.md), so the open panel keeps a body to show:
 * at 932 x 430 a DM's wrapped tabs left it 45 px.
 *
 * Under the tab row, the room holds the top pane, and with a split the
 * bar and the bottom pane. Its height alone decides whether two show and
 * how tall each pane is (pages/splitPanes.ts), measured before paint and
 * on every resize, never from what the panes hold. Too short for two, the
 * top pane fills it and the bottom one stays mounted and hidden.
 */
function SidePanel(props: {
  ref?: Ref<HTMLElement>;
  id: string;
  hidden: boolean;
  /** The width it draws, in layout px (pages/panelWidth.ts drawnWidth), what this device stores, and the layout's width, which bounds it. */
  width: number;
  storedWidth: number | null;
  layoutWidth: number;
  short: boolean;
  onHide(): void;
  zoom: number;
  tabs: PanelDef[];
  tab: string;
  /** The panel below the top one while a split is kept, one of `tabs` and never `tab`, else null. */
  below: string | null;
  /** Whether the room holds two, as the room's state has it (state/panels.ts splitFits). */
  fits: boolean | null;
  /** The bar's stored place, in thousandths, or null for the default (pages/splitPanes.ts). */
  share: number | null;
  badges: Record<string, number>;
  /** What a tab's count says to a screen reader where it is not "N unread". */
  badgeLabels: Record<string, string>;
  grouped: boolean;
  onTab(id: string): void;
  /** A pick in the bar's "Panel below". */
  onBelow(id: string): void;
  /** "Two panels" in More's menu. */
  onSplit(on: boolean): void;
  onSwap(): void;
  onCloseBelow(): void;
  onFits(fits: boolean | null): void;
  onShare(share: number): void;
  subpages: Readonly<Record<string, PanelHeader | null>>;
  /** A panel's body, mounted in its pane. */
  panel(id: string, shown: boolean): ReactNode;
  /** What a panel is about, so it opens at its top when that changed (features/panels.ts panelSubject). */
  scrollSubject(id: string): string | null;
  /**
   * The chosen tab, which takes focus from script when Details opens the
   * token's panel: "Token, tab, selected". The tab panel itself takes no
   * focus, so a click on its blank space leaves Space free to pan the map.
   * More, while the open panel is in it.
   */
  tabRef: RefObject<HTMLButtonElement | null>;
  /** The bottom panel's name in the bar, which takes focus for it as the chosen tab does for the top one. */
  nameRef: RefObject<HTMLButtonElement | null>;
  /** The tabs have just been drawn for a new fit, in a commit of the side panel's own. */
  onTabsDrawn(): void;
}) {
  const { tabRef, nameRef } = props;
  const scope = useRoomScope();
  const store = useRoomStore();
  const latest = useRef(props);
  latest.current = props;
  // The panel is named by its chosen tab, so a screen reader entering it hears "Initiative" rather than a bare "tab panel".
  const ids = useId();
  const tabId = (id: string) => `${ids}-tab-${id}`;
  const panelId = `${ids}-panel`;
  const topPaneId = `${ids}-top`;
  const nameId = `${ids}-below`;
  const asideRef = useRef<HTMLElement | null>(null);
  const asideRefs = useCallback(
    (el: HTMLElement | null) => {
      asideRef.current = el;
      const outer = latest.current.ref;
      if (typeof outer === "function") outer(el);
      else if (outer) outer.current = el;
    },
    [],
  );
  const roomRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const edgeRef = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<number | null>(null);
  const [dragTop, setDragTop] = useState<number | null>(null);
  const [cutTitle, setCutTitle] = useState<string | null>(null);
  const [status, setStatus] = useState("");

  const top = props.tabs.find((p) => p.id === props.tab);
  const below = props.below !== null ? props.tabs.find((p) => p.id === props.below) : undefined;
  const two = !props.hidden && below !== undefined && props.fits === true;

  /*
   * The room's measure (3.2): before the first paint, as the side panel
   * shows and at a new interface size, then on every resize, committed at
   * once as the tabs' fit is, so no frame paints one pane and the next
   * two. A hidden side panel measures nothing, so its room is unknown.
   */
  const measure = useCallback(() => {
    const el = roomRef.current;
    if (!el) return;
    const p = latest.current;
    if (p.hidden) {
      p.onFits(null);
      return;
    }
    const height = el.getBoundingClientRect().height / p.zoom;
    setRoom((was) => (was !== null && Math.abs(was - height) < 0.5 ? was : height));
    p.onFits(roomForTwo(height));
  }, []);
  useLayoutEffect(measure, [measure, props.hidden, props.zoom]);
  useEffect(() => {
    const el = roomRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => flushSync(measure));
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure]);

  const sizes = splitPanes({ room: room ?? 0, share: props.share, initiative: props.tab === "tracker" ? "top" : props.below === "tracker" ? "below" : null });
  const topPx = dragTop ?? sizes.top;
  const drawn = { ...sizes, top: topPx, below: sizes.top + sizes.below - topPx };

  /*
   * A swap moves the panes and the bar with `insertBefore` (react-dom has
   * no `moveBefore` here), which drops every scroll offset in what moved
   * and, by the browser's focus fixup, the focus inside it (4.3). So the
   * room keeps every offset as it happens, weakly, so no pane it no
   * longer holds stays in memory (pages/splitPanes.ts ScrollKeep), and
   * focus is read as the swap is asked for: zustand calls a subscriber
   * inside the state change, before React commits the move, whichever
   * path asked.
   */
  const [offsets] = useState(() => new ScrollKeep());
  useEffect(() => {
    const el = roomRef.current;
    if (!el) return;
    const keep = (e: Event) => {
      if (e.target instanceof Element) offsets.record(e.target);
    };
    el.addEventListener("scroll", keep, true);
    return () => el.removeEventListener("scroll", keep, true);
  }, [offsets]);
  const swapAsked = useRef<{ before: Element | null } | null>(null);
  useEffect(
    () =>
      store.subscribe((s, prev) => {
        const a = s.local;
        const b = prev.local;
        if (b.below !== null && a.tab === b.below && a.below === b.tab) swapAsked.current = { before: document.activeElement };
      }),
    [store],
  );
  // The last element focused in the room, for a pane that hides after the browser already let its focus go. Held weakly, as the offsets are, since its pane may leave.
  const lastIn = useRef<WeakRef<Element> | null>(null);
  useEffect(() => {
    const onIn = (e: FocusEvent) => {
      lastIn.current = e.target instanceof Element && roomRef.current?.contains(e.target) ? new WeakRef(e.target) : null;
    };
    document.addEventListener("focusin", onIn);
    return () => document.removeEventListener("focusin", onIn);
  }, []);

  /*
   * After each commit, before paint: the offsets and the focus a swap
   * took, and a pane that hid with focus inside it, whose focus goes to
   * the chosen tab (9.2). A request that focuses something itself, as
   * Stat block does at its block, runs after this and wins.
   */
  const wasTwo = useRef(two);
  useLayoutEffect(() => {
    const roomEl = roomRef.current;
    const hadTwo = wasTwo.current;
    wasTwo.current = two;
    if (!roomEl) return;
    const hiddenHere = (el: Element | null) => {
      const hidden = el?.closest("[hidden]");
      return hidden != null && hidden !== roomEl && roomEl.contains(hidden);
    };
    let lost = false;
    const ask = swapAsked.current;
    if (ask) {
      swapAsked.current = null;
      offsets.restore(roomEl.querySelectorAll("*"));
      const back = swapFocus(ask.before, document.activeElement, roomEl, document.body);
      if (back instanceof HTMLElement) {
        if (hiddenHere(back)) lost = true;
        else back.focus({ preventScroll: true });
      }
    }
    if (props.hidden) return;
    const active = document.activeElement;
    if (hiddenHere(active)) lost = true;
    if (hadTwo && !two && (active === null || active === document.body) && hiddenHere(lastIn.current?.deref() ?? null)) lost = true;
    if (lost) tabRef.current?.focus({ preventScroll: true });
  });

  // The status says what moved while focus stays put (9.3): the split opening, and any swap. A close and a new bottom panel say nothing, since focus moves to what names them.
  const pairWas = useRef({ tab: props.tab, below: props.below });
  useLayoutEffect(() => {
    const was = pairWas.current;
    if (was.tab === props.tab && was.below === props.below) return;
    pairWas.current = { tab: props.tab, below: props.below };
    const title = (id: string | null) => props.tabs.find((p) => p.id === id)?.title ?? "";
    if (props.below !== null && was.below === null) setStatus(`Two panels, ${title(props.below)} below`);
    else if (props.below !== null && was.tab === props.below && was.below === props.tab) setStatus(`${title(props.tab)} on top, ${title(props.below)} below`);
    else setStatus("");
  });

  // O goes between the two (9.4): from the side panel above the bar to the bottom panel's name, and from anywhere else to the chosen tab.
  const splitKeys = scope.get(splitKeysSlot);
  useEffect(() => {
    if (!two) return;
    splitKeys.other = () => {
      const active = document.activeElement;
      const bar = barRef.current;
      const above = active !== null && bar !== null && !bar.contains(active) && asideRef.current?.contains(active) === true && (bar.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_PRECEDING) !== 0;
      (above ? nameRef.current : tabRef.current)?.focus({ preventScroll: true });
    };
    return () => {
      splitKeys.other = null;
    };
  }, [two, splitKeys, nameRef, tabRef]);

  const topPane = top ? (
    <SidePane
      key={top.id}
      panelId={top.id}
      title={top.title}
      subject={props.scrollSubject(top.id)}
      rootId={topPaneId}
      style={two ? { flex: "none", height: drawn.top } : { flex: "1 1 0" }}
      subpage={props.subpages[top.id] ?? null}
      cutTitle={cutTitle}
      fallback={tabRef}
      home={tabId(top.id)}
      body={{ id: panelId, role: "tabpanel", "aria-labelledby": tabId(top.id) }}
    >
      {props.panel(top.id, !props.hidden)}
    </SidePane>
  ) : null;
  const panes = below
    ? [
        topPane,
        <SplitBar
          key={"\u0000bar"}
          hidden={!two}
          zoom={props.zoom}
          panels={props.tabs}
          grouped={props.grouped}
          top={top ?? below}
          below={below}
          badges={props.badges}
          badgeLabels={props.badgeLabels}
          sizes={drawn}
          topPaneId={topPaneId}
          nameId={nameId}
          nameRef={nameRef}
          barRef={barRef}
          onPick={props.onBelow}
          onSwap={props.onSwap}
          onClose={props.onCloseBelow}
          onDrag={setDragTop}
          onPlace={(px) => {
            if (room !== null) props.onShare(shareOf(px, room));
          }}
        />,
        <SidePane
          key={below.id}
          panelId={below.id}
          title={below.title}
          subject={props.scrollSubject(below.id)}
          hidden={!two}
          style={{ flex: "1 1 0" }}
          subpage={props.subpages[below.id] ?? null}
          cutTitle={null}
          fallback={nameRef}
          home={nameId}
          root={{ role: "group", "aria-labelledby": nameId }}
          body={{}}
        >
          {props.panel(below.id, two)}
        </SidePane>,
      ]
    : [topPane];

  return (
    <aside
      ref={asideRefs}
      id={props.id}
      hidden={props.hidden}
      {...smallUi(props.zoom)}
      style={{
        ...chromeZoom(props.zoom),
        // Holds the edge, which stands over its left border.
        position: "relative",
        width: props.width,
        flex: "none",
        display: "flex",
        flexDirection: "column",
        background: theme.color.surface,
        borderLeft: `${theme.line.border}px solid ${theme.color.border}`,
        paddingTop: theme.safe.top,
        paddingRight: theme.safe.right,
        paddingBottom: theme.safe.bottom,
      }}
    >
      {/* The aside's first Tab stop. */}
      <PanelEdge ref={edgeRef} width={props.width} cap={panelCap(props.layoutWidth)} stored={props.storedWidth} layoutWidth={props.layoutWidth} zoom={props.zoom} hidden={props.hidden} controls={props.id} />
      <PartyDock short={props.short} />
      <SideTabs
        hidden={props.hidden}
        zoom={props.zoom}
        tabs={props.tabs}
        tab={props.tab}
        badges={props.badges}
        badgeLabels={props.badgeLabels}
        grouped={props.grouped}
        onTab={props.onTab}
        onHide={props.onHide}
        // Reset width shows while the panel is wider than its default, and as it leaves, focus goes to the edge, which the panel then still has.
        onResetWidth={
          props.width > theme.layout.sidePanelWidth
            ? () => {
                edgeRef.current?.focus({ preventScroll: true });
                resetPanelWidth(props.storedWidth);
              }
            : undefined
        }
        split={{ on: below !== undefined, fits: props.fits, below: two ? (below?.id ?? null) : null, onToggle: () => props.onSplit(below === undefined) }}
        onCutTitle={setCutTitle}
        tabRef={tabRef}
        onTabsDrawn={props.onTabsDrawn}
        tabId={tabId}
        panelId={panelId}
      />
      {/* The room: its height alone sets the panes', so nothing a panel shows ever moves the bar. */}
      <div ref={roomRef} data-split-room={two ? (dragTop !== null ? `drag ${dragTop}` : String(props.share ?? "even")) : ""} style={{ flex: "1 1 0", minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}>
        {panes}
      </div>
      <div role="status" style={VISUALLY_HIDDEN}>
        {status}
      </div>
    </aside>
  );
}

/**
 * One pane of the side panel: a header slot, for a subpage's header or
 * the name More cut, above its own scrolling body, so a sticky header or
 * footer inside a panel meets its own pane's edges (`data-pane-body`).
 * Each runs its own subpage focus, its fallback the name of the pane: the
 * chosen tab for the top one, the bar's name for the bottom one.
 */
function SidePane(props: {
  /** The panel it shows, whose scroll it keeps as the panel leaves and puts back as it shows again. */
  panelId: string;
  /** The panel's name, a heading no one sees where no header shows, so the panel's own h3 sections never follow the room's h1 directly. */
  title: string;
  /** What the panel is about: a place about another subject is not put back. */
  subject: string | null;
  rootId?: string;
  hidden?: boolean;
  style: CSSProperties;
  subpage: PanelHeader | null;
  cutTitle: string | null;
  fallback: RefObject<HTMLElement | null>;
  /** The id of the pane's name, its home (lib/opener.ts homeOf): the chosen tab for the top pane, the split bar's name for the bottom one. A subpage's header title is the home while it shows. */
  home: string;
  root?: { role?: string; "aria-labelledby"?: string };
  body: { id?: string; role?: string; "aria-labelledby"?: string };
  children: ReactNode;
}) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const bodyRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // Where Back lands when the row that opened the subpage is gone (a page deleted from inside it): the header goes with the subpage, and the pane's name stays.
  useSubpageFocus(props.subpage, { title: titleRef, body: bodyRef, root: rootRef, fallback: props.fallback });
  usePanelScroll(props.panelId, props.subpage, bodyRef, props.subject);
  const header = props.subpage ? (
    <SheetHeader compact title={props.subpage.title} back={subpageBack(props.subpage)} dots={pageDots(props.subpage, true)} titleRef={titleRef} titleId={titleId} />
  ) : props.cutTitle ? (
    // On a touch pointer, a name More cuts is named in full above the panel (docs/design/design-v1-panel-tabs.md 3.8, docs/design/design-v1-icons-2.md 3.1). A subpage's header names it in its Back instead.
    <SheetHeader compact title={props.cutTitle} />
  ) : null;
  return (
    <div ref={rootRef} id={props.rootId} hidden={props.hidden} {...props.root} data-pane-panel={props.panelId} data-shows={props.subpage ? subpageKey(props.subpage) : ""} data-focus-home={props.subpage ? titleId : props.home} style={{ display: "flex", flexDirection: "column", minHeight: 0, ...props.style }}>
      {header ? <div style={{ flex: "none", borderBottom: `${theme.line.border}px solid ${theme.color.border}` }}>{header}</div> : <h2 data-pane-title="" style={VISUALLY_HIDDEN}>{props.title}</h2>}
      <div
        ref={bodyRef}
        {...props.body}
        data-pane=""
        data-pane-body=""
        style={{ ...paneBodyPadding(theme.space(4), theme.space(4), theme.space(4)), flex: "1 1 0", minHeight: 0, overflowY: "auto", padding: theme.space(4) }}
      >
        {props.children}
      </div>
    </div>
  );
}

/**
 * The ask (docs/design/design-v1-music.md 4.4): on a player's device with
 * no choice, the first time there is something to hear. Play here's own
 * click unmutes and unlocks the audio inside that click, and Stay muted
 * keeps the device muted (docs/design/design-v1-volume.md 5), now that the
 * top bar's speaker says it is. Unanswered, it passes after a while and is
 * not asked again in this page load. Inside a phone's sheet while one
 * shows (pages/modalSlot.tsx), with the room's other lasting notices.
 */
function SoundAskNotice() {
  const ask = useSoundAsk();
  const slot = useModalSlot("quiet");
  useLasting(ask.asking);
  if (!ask.asking) return null;
  return inModal(
    <Notice float role="status" style={{ pointerEvents: "auto", width: "100%", maxWidth: theme.layout.notice }}>
      {/* Its words and its two buttons share a line where they fit, and the buttons go under the words where they do not. */}
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(2) }}>
        <span style={{ flex: "1 1 14em", minWidth: 0 }}>{ASK_TEXT}</span>
        <div style={{ marginInlineStart: "auto" }}>
          <Line>
            <Leave onClick={ask.notHere}>Stay muted</Leave>
            <Main onClick={ask.playHere}>Play here</Main>
          </Line>
        </div>
      </div>
    </Notice>,
    slot,
  );
}
