import { pointerWords } from "../lib/pointerWords.ts";
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode, type Ref, type RefObject } from "react";
import { createPortal, flushSync } from "react-dom";
import { listenToastEscape } from "./toastEscape.ts";
import { useStore } from "zustand";
import { useShallow } from "zustand/react/shallow";
import {
  barDockSlot,
  columnEdges,
  DEFAULT_CHROME,
  EDGE,
  freeArea,
  NO_TOAST_PLACES,
  noticePlace,
  paneToastTop,
  restFloor,
  SUMMARY_ROW,
  toastFootSlot,
  toastsOverBars,
  toastLayerPlace,
  type Chrome,
  type ToastEdges,
  type ToastPlaces,
  type Typing,
} from "../canvas/barDock.ts";
import { BarWidthProbe } from "../canvas/BarWidthProbe.tsx";
import { SceneLoadingOverlay } from "../canvas/SceneLoading.tsx";
import { MapStage } from "../canvas/Stage.tsx";
import { ActionRow, Go, GoRow, Leave, Line, Main } from "../components/kinds/index.ts";
import { ConnectionDot, ReconnectNotice, useReconnectDue } from "../components/ConnectionStatus.tsx";
import { Card, Page } from "../components/Field.tsx";
import { pageDots } from "../components/HeaderDots.tsx";
import { LoadBoundary } from "../components/LoadBoundary.tsx";
import { SectionLabel } from "../components/Panel.tsx";
import { refusesPress } from "../components/rowsInPlace.ts";
import { returnFocusAfterSheet, sheetFocusSlot, useAlertsSummaryEntry, useDockSummaryButton } from "../components/sheetFocus.ts";
import { SheetHeader } from "../components/SheetHeader.tsx";
import { addsWords, useTooltip } from "../components/Tooltip.tsx";
import { NextStepNotice } from "../features/nextStep/NextStepNotice.tsx";
import { QuietLoadNotice } from "./QuietLoadNotice.tsx";
import { useTypedHold } from "./typedHold.ts";
import { UpdateNotice } from "./UpdateNotice.tsx";
import { DISMISS_ALL, dismissAllBox, dismissAllTakes, ToastNote, toastPortals, toastRow, toastStacks, useToastStack, type ToastPress } from "./ToastParts.tsx";
import { besideTop, dockedBarEdge, measureMapToasts, noticesBesideBar, noticesBesideSheet, noticesDock, phoneToastRoom, placeRoomToasts, settleToastHosts, lowerFloor, rowFootOf, dismissAllFits, sheetToastsToDismiss, showsWhole, sidesTriedFor, toastHostOf, toastLists, toastStartTop, type ToastRowPlace } from "./toastPlacement.ts";
import { chipDialogSlot } from "./chipDialog.ts";
import { BlackoutChip, ChipDialogs, DmChip, DmClockChip, useBlackoutShown, useYouName, YouChip, type GaveWay } from "./ChipMenus.tsx";
import { Loading } from "../components/Loading.tsx";
import { ScrollStrip } from "../components/ScrollStrip.tsx";
import { Sheet, paneBodyPadding, type SheetMode } from "../components/Sheet.tsx";
import { headerStacks, SHEET_HEADER, SHEET_HEADER_STACKED, pageHeightOf, sheetKeyboard, sheetMode, sheetNoticesCap, sheetRest, sheetWidth, sideSheetWidth } from "../components/sheetCap.ts";
import { useFollowJoins } from "../features/encounter/joinAway.ts";
import { SHORT_LANDSCAPE_MAX, useBandStep, useTopBars, useTurnPlacement, useTurnPlaces, type TurnPlacement } from "../features/encounter/band.ts";
import { FightWatch, InitiativeStrip, useYourTurnNotice, type StripFit, type TurnFacts } from "../features/encounter/InitiativeStrip.tsx";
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
import { NowChip } from "../features/sound/mini/NowChip.tsx";
import { Speaker } from "../features/sound/device/Speaker.tsx";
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
import { ClockChip, useClockChipText } from "../features/clock/ClockChip.tsx";
import { useClockToasts } from "../features/clock/useClockToasts.ts";
import { PhaseMenu } from "../features/phases/PhaseMenu.tsx";
import { openNewScene } from "../features/scenes/arrival.ts";
import { ArrivalNotice, useArrival } from "../features/scenes/ArrivalNotice.tsx";
import { BlackMapNotice } from "../features/scenes/BlackMapNotice.tsx";
import { FrameViewBar } from "../features/scenes/FrameView.tsx";
import { SCENES_PANEL } from "../features/scenes/ids.ts";
import { barInset, chromeZoom, effectiveZoom, smallUi, useLayoutSize } from "../features/device/layout.ts";
import { uiScale as uiScaleNow, usePanelWidth, useUiScale } from "../features/device/settings.ts";
import { activeTool, TOOLS, toolsFor, type ToolDef } from "../features/tools.ts";
import { HIDDEN_TOOLS_BUTTON, SETUP_BUTTON, SETUP_TOOLS, toolbarButtons, type HiddenToolCounts } from "../features/toolbarOrder.ts";
import { Icon } from "../components/Icon.tsx";
import { Menu, type MenuItem, type MenuSection } from "../components/Menu.tsx";
import { Popover, usePopover, type PopoverHandle } from "../components/Popover.tsx";
import { popoverSlot } from "../components/popoverRules.ts";
import { toolbarSlot, toolChanged, toolVoiceSlot, tuckEvent } from "../state/toolbar.ts";
import { useDropHpDraftsOnSelect } from "../features/tokens/hpDraft.ts";
import { useClearStatBlockOnSelect } from "../features/tokens/statBlockOpen.ts";
import { panelFoldsSlot } from "../features/tokens/panelFolds.ts";
import { usePartyRestNews } from "../features/tokens/partyRestNews.ts";
import { SEARCH_ATTR } from "../features/search/entry.ts";
import { landing, landOn, routeSlot, type RouteRequest } from "../features/search/route.ts";
import { PanelsSearchField, SearchButton, SearchSheetHost } from "../features/search/SearchSheet.tsx";
import { floorFoldSlot, isoOffered, viewFoldSlot } from "../features/view/choice.ts";
import { FloorButton } from "../features/floors/FloorButton.tsx";
import { useFloorVoice, useHeldFloors, useShownFloor } from "../features/floors/useFloors.ts";
import { ViewingNotice } from "../features/floors/ViewingNotice.tsx";
import { barGaps, fitKey, fitStep, fullscreenOnBar, nameSteps, ROOM_NAME_PX, roomyBar, sameRecord, shapeOf, shownBar, stepsFor, type BarContent, type FitRecord } from "./topBarFit.ts";
import { VISUALLY_HIDDEN } from "../lib/a11y.ts";
import { useBackClose } from "../lib/backClose.ts";
import { useWakeLock } from "../lib/wakeLock.ts";
import { useTurnAlerts } from "../features/turnAlerts/useTurnAlerts.ts";
import type { Insets } from "../lib/camera.ts";
import { isCoarsePointer, isFinePointer } from "../lib/device.ts";
import { fullscreenSupported } from "../lib/fullscreen.ts";
import { dmPanelFoldsSlot, featuresFoldsSlot, membersFoldsSlot, panelIsOpen, roomSettingsFoldsSlot, scenesFoldsSlot, soundFoldsSlot, thisDeviceFoldsSlot, useEndRevealsOnClose } from "../lib/folds.ts";
import { initiativeFoldsSlot } from "../features/encounter/folds.ts";
import { HiddenHere, useFeatureChoicesHere, useHiddenGuard, useHiddenHere, useModule, type HiddenPart } from "../features/modules/Gate.tsx";
import { partMark } from "../features/modules/gate.ts";
import { moduleById, MODULES, type ModuleId } from "../features/modules/registry.ts";
import { ShowFocus, useShowSaid } from "../features/modules/ShowFocus.tsx";
import { useFocusedFieldInView, useKeyboardView } from "../lib/keyboardInset.ts";
import { sheetStepping } from "../lib/modalDialog.ts";
import { movedPlaces, PressGuard, type Place } from "../lib/pressAgain.ts";
import { roomPath } from "../lib/roomId.ts";
import { sceneGate, settleSelection, type SelectionOn } from "../lib/scene.ts";
import { theme } from "../lib/theme.ts";
import { useMenuPageResetOnClose } from "../panels/menuPage.ts";
import { PanelBody, RoomLoadNotice } from "../panels/Panels.tsx";
import { RoomScope, RoomScopeProvider, scopeSlot, useRoomScope, useScoped } from "../state/scope.ts";
import { toastsLeft } from "../state/store.ts";
import { sidePanelKeysSlot, splitKeysSlot, useKeyHint, useKeyHints, useShortcuts, withKey, type KeyHint } from "../state/shortcuts.ts";
import { usePreview } from "../features/dm/previewContext.ts";
import { Announcements } from "../features/announce/Voice.tsx";
import { LifeNotice } from "../features/announce/LifeNotice.tsx";
import { MapWords } from "../features/announce/MapWords.tsx";
import { announcerSlot } from "../features/announce/service.ts";
import { ViewAsHost } from "../features/dm/PlayerPreview.tsx";
import { WingDungeonDialog } from "../features/dungeon/WingDungeonDialog.tsx";
import { useJoinRequestsRoom } from "../features/dm/JoinRequests.tsx";
import { dmBadgeLabel, panelsButtonLabel } from "../features/dm/joinRequests.ts";
import { usePasteRouter } from "../features/images/pasteRouter.ts";
import { RoomPasteHost } from "../features/images/RoomPaste.tsx";
import { ShortcutSheetHost } from "../features/device/ShortcutSheet.tsx";
import { hasButtons, type Ended, type Toast } from "../state/types.ts";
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
  FLOAT_MAX,
  inToolbarRow,
  optionsLift,
  lastToolIn,
  mapWidthOf,
  mergedEdges,
  optionsArrangement,
  PAIR,
  PAIR_SECOND,
  POPOVER_MIN,
  TOOL_BUTTON_ICON,
  TOOL_BUTTON_NAMED,
  TOOL_GAP,
  toolbarButtonFor,
  toolbarShape,
  toolPopoverFrame,
  type Arrangement,
  type OptionsPlace,
} from "./optionsLayout.ts";
import { OptionsFrameContext, type OptionsFrame } from "../features/measure/controls.tsx";
import type { Rect } from "../components/popoverPlace.ts";
import { usePanelAsks } from "./panelAsks.ts";
import { Badge, ChatButton, type ChatButtonState, FindButton, FitButton, FullscreenButton, HistoryLoading, panelAction, PauseScreen, Stacked, UndoButtons, useAccentVars, useBackAnswers, useEscape, useNoPageZoom, usePreloadAndReopen, useRoomTitle, ViewButton } from "./RoomChrome.tsx";
import { DockHeaderActions, DockRow, FoldStatus, SAFE_PROBE_STYLE, useDockSummary, useLayoutHeight, useSafeAreas, type DockActions } from "./RoomDock.tsx";
import { MAP_FOCUS_ATTRS, MAP_FOCUS_STYLE, MAP_GROUND, SCENE_GATE_STYLE, toolEdge, toolGround, toolOnBoard } from "./onBoard.ts";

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

/**
 * The top bar: the room name beside the DM's or the player's chip, a DM's
 * Undo and Redo, Find my token, the View button once Isometric is offered
 * (features/view/choice.ts), Fit map, from 900 px up, and on a roomy
 * phone layout (topBarFit.ts roomyBar), Full screen where the browser can
 * go full screen, and last Chat's button. The initiative strip sits in
 * its row or in a band of its own under it (`placement`,
 * features/encounter/band.ts). `compact` keeps only the tight gaps, the
 * name's way of giving way first, and the phase menu's absence, which a
 * phone's bar has no room for.
 *
 * Where the row overflows (scrollWidth past clientWidth), the bar gives
 * way one step at a time in a fixed order (pages/topBarFit.ts,
 * docs/design/design-v1-qol.md 4, The give-way): from 900 px up the clock's
 * chip leaves, the Now playing chip goes to its icon, the blackout notice
 * folds into the DM chip's place, the chip keeps its dot, Now playing leaves,
 * Full screen leaves, then the Phase menu, the turn chip's next faces, the
 * gaps' room, the View button, the speaker, the turn chip's name and an
 * overrun timer's words. On a phone the DM chip's dot and Search's move to the
 * Panels field come before the strip's move to the band, and on a roomy
 * one the band comes first and Full screen's leaving next. Each step's
 * part stays in reach: the DM menu holds the clock, Now playing, the
 * phases, the speaker, View and Floor, and the Menu and a key Full screen. Undo,
 * Fit map and Chat never leave (docs/design/design-v1-layout-hierarchy.md
 * M2), and Redo only after every other step, into the DM menu. The room name
 * shrinks to a few letters before any step, but on a DM's phone a name cut
 * under ROOM_NAME_PX takes the steps up to View's.
 *
 * The steps start over, in the same layout pass and before paint, whenever
 * what the bar holds changes (a fight starts or ends, whose turn, a
 * blackout, the phases, a chip's words, the timer running over, a font
 * arriving) or its row widens, so the bar shows what a page opened now
 * would (design-v1-qol.md 4, C6). The row's own width is measured for that, never the
 * map's width passed down, which lagged a resize by a render and kept a
 * step for good.
 */
function TopBar(props: {
  ref?: Ref<HTMLElement>;
  zoom: number;
  canFit: boolean;
  undo: boolean;
  compact: boolean;
  /** A phone layout that can spare the turn band (topBarFit.ts roomyBar). */
  roomy: boolean;
  placement: TurnPlacement;
  chipDot: boolean;
  /** The search's Search, everywhere but in "view as a player". */
  search: boolean;
  /** This device's speaker, everywhere but in "view as a player". */
  speaker: boolean;
  openTime(): void;
  chat: ChatButtonState;
}) {
  const name = useRoomView((s) => s.view?.meta.name ?? "");
  const role = useRoomView((s) => s.you?.role);
  const connection = useRoomView((s) => s.connection);
  // Players see black stays while a reveal's lift is out, so its menu can say how the reveal went (docs/design/design-v1-qol.md 4, C2's move).
  const blackout = useBlackoutShown();
  // The alerts it holds may open over the screen (FightAlerts), and then the bar rises over the notices with them.
  const alertsOverlay = useStore(useScoped(barDockSlot), (s) => s.alertsOverlay);
  const fight = useRoomView((s) => !!s.view?.encounter);
  const notice = useYourTurnNotice();
  // While the View menu's popover is open, the bar holding it stands over the notices with it (docs/design/design-v1-tool-options.md 7.6). Floors' too.
  const [viewOpen, setViewOpen] = useState(false);
  const [floorOpen, setFloorOpen] = useState(false);
  // Floor shows while this device holds more than one floor of its scene (docs/design/design-v1-floors.md 7.2), and says each switch in the status.
  const heldFloors = useHeldFloors();
  const shownFloor = useShownFloor();
  useFloorVoice();
  // The same for the chips' menus and the clock's popover, each by its own key, so one closing as another opens never lowers the bar.
  const [chipsOpen, setChipsOpen] = useState<Readonly<Record<string, boolean>>>({});
  const raiseFor = useMemo(() => {
    const raise = (key: string) => (open: boolean) => setChipsOpen((now) => (now[key] === open ? now : { ...now, [key]: open }));
    return { dm: raise("dm"), blackout: raise("blackout"), you: raise("you"), clock: raise("clock"), nowPlaying: raise("nowPlaying"), volume: raise("volume") };
  }, []);
  const chipOpen = Object.values(chipsOpen).some(Boolean);
  // Focus goes here when Players see black leaves with the blackout while its menu was open (design-v1-qol.md 4, C2's move).
  const dmChipRef = useRef<HTMLButtonElement | null>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [strip, setStrip] = useState<HTMLDivElement | null>(null);
  const places = useTurnPlaces();
  const clockText = useClockChipText();
  // A native select is as wide as its longest option, so the phases' names are the Phase menu's width.
  const phaseNames = useRoomView((s) => {
    const phases = s.sceneId ? s.view?.scenes[s.sceneId]?.phases : undefined;
    return phases && phases.length > 1 ? phases.map((p) => p.name).join("\n") : null;
  });
  const youName = useYouName();
  const [turn, setTurn] = useState<TurnFacts | null>(null);
  const onTurn = useCallback((next: TurnFacts) => setTurn((now) => (now?.key === next.key ? now : next)), []);
  const fonts = useFontsLoaded();
  const dm = role === "dm";
  // What the Now playing chip shows as one key, kept while its player is open (features/sound/mini/NowChip.tsx showsKey), and whether its card or sheet, a chip dialog, is open.
  const [nowKey, setNowKey] = useState<string | null>(null);
  const dialogs = useScoped(chipDialogSlot);
  const nowDialogOpen = useStore(dialogs, (s) => s.open?.what.t === "nowPlaying");
  const openNowDialog = useCallback((from: HTMLElement | null) => dialogs.setState({ open: { what: { t: "nowPlaying" }, returnFocus: from } }), [dialogs]);
  // The speaker's card or sheet is a chip dialog too, so the DM menu's and the You menu's Volume open the very same (docs/design/design-v1-volume.md 3).
  const volumeDialogOpen = useStore(dialogs, (s) => s.open?.what.t === "volume");
  const openVolumeDialog = useCallback((from: HTMLElement | null) => dialogs.setState({ open: { what: { t: "volume" }, returnFocus: from } }), [dialogs]);
  const stripIn = !fight ? "none" : places === "bar" ? "bar" : places === "either" ? "movable" : "none";
  // A part hidden on this device takes its parts off the bar before the fit (topBarFit.ts shownBar): Sound's Now playing and speaker, Date and time's clock, Isometric view's View.
  const featureChoices = useFeatureChoicesHere();
  const isoShown = useModule("isometric");
  const soundShown = useModule("sound");
  const timeShown = useModule("time");
  const iso = isoOffered && isoShown;
  const content: BarContent = shownBar({
    phone: props.compact,
    roomy: props.roomy,
    role: role ?? null,
    // The role must be known: a search opened before then could only search as a player.
    search: props.search && (role === "dm" || role === "player"),
    nowPlaying: dm && nowKey !== null,
    clock: !props.compact && clockText !== null,
    blackout: dm && blackout,
    fullscreen: fullscreenOnBar({ phone: props.compact, roomy: props.roomy, supported: fullscreenSupported() }),
    phase: !props.compact && dm && phaseNames !== null,
    find: props.canFit && role === "player",
    view: iso && props.canFit,
    fit: props.canFit,
    volume: props.speaker && (role === "dm" || role === "player"),
    floor: props.canFit && heldFloors.length > 1,
    strip: stripIn,
    faces: stripIn !== "none" ? (turn?.faces ?? 0) : 0,
    timerOver: stripIn !== "none" && turn?.timerOver === true,
    yourTurn: stripIn !== "none" && turn?.yourTurn === true,
    words: [
      name,
      String(props.canFit),
      // A player's chip on a phone keeps its dot while the strip is in the row, which the band step decides: only the wide bar's dot is content.
      role === "player" ? `${youName}:${props.compact ? "" : props.chipDot}` : "",
      clockText ?? "",
      dm ? (nowKey ?? "") : "",
      phaseNames ?? "",
      stripIn !== "none" ? (turn?.key ?? "") : "",
      // A switch to a longer floor name, or a floor more or fewer, measures the bar again (D-261107-215).
      `${shownFloor?.floor?.name ?? ""}:${heldFloors.length}`,
      String(fonts),
    ],
  }, featureChoices);
  const key = fitKey(content);
  // The key holds the whole content, so the steps follow it.
  const steps = useMemo(() => stepsFor(content), [key]);
  const names = useMemo(() => nameSteps(content), [key]);
  const [record, setRecord] = useState<FitRecord | null>(null);
  const shape = shapeOf(content, key, record);
  const stripFit = useMemo<StripFit>(
    () => ({ faces: shape.faces, arrow: shape.turnArrow, nameCap: shape.nameCap, timerShort: shape.timerShort, yourTurn: shape.yourTurn }),
    [shape.faces, shape.turnArrow, shape.nameCap, shape.timerShort, shape.yourTurn],
  );
  const gaveWay: GaveWay = { volume: content.volume && !shape.volume, view: content.view && shape.viewFold, floor: shape.floor === "menu", redo: !shape.redo };
  const gaps = barGaps({ phone: props.compact, tight: shape.tight });
  const setBand = useBandStep();
  useLayoutEffect(() => setBand(shape.band), [setBand, shape.band]);
  const fold = useScoped(viewFoldSlot);
  useLayoutEffect(() => fold.setState({ folded: shape.viewFold }), [fold, shape.viewFold]);
  useEffect(() => () => fold.setState({ folded: false }), [fold]);
  const floorFold = useScoped(floorFoldSlot);
  useLayoutEffect(() => floorFold.setState({ folded: shape.floor === "menu" }), [floorFold, shape.floor]);
  useEffect(() => () => floorFold.setState({ folded: false }), [floorFold]);
  const check = useCallback(() => {
    const row = rowRef.current;
    if (!row) return;
    // The strip's place is the Room's (band.ts), which follows the band step a render later: measure only once it has.
    if (content.strip === "movable" && shape.band !== (props.placement === "band")) return;
    // The last button tucks into the bar's padding by a negative margin (RoomChrome.tsx ChatButton), which is room the row has, not overflow.
    const last = row.lastElementChild;
    const tuck = last ? Math.max(0, -parseFloat(getComputedStyle(last).marginRight) || 0) : 0;
    const overflow = row.scrollWidth - row.clientWidth - tuck;
    const nameEl = strip?.querySelector<HTMLElement>("[data-rvtt-strip-name]");
    const turnName = nameEl ? nameEl.getBoundingClientRect().width / effectiveZoom(nameEl) : null;
    // A player's chip shrinks before the row overflows, so what it cuts off the player's own name counts too (topBarFit.ts nameNeedsStep).
    const cutOff = (el: HTMLElement) => (props.compact ? el.scrollWidth - el.clientWidth : textCut(el));
    const chipName = row.querySelector<HTMLElement>("[data-chip-name]");
    const chipCut = chipName ? cutOff(chipName) : 0;
    // Less than a letter and its ellipsis (about 1.5 em) reads as a stray stroke, not a name, and with none of it left the caret stands outside the chip's box. So the chip draws its dot alone instead (LP33-B-CHIP-1).
    const chipSliver = chipName !== null && chipCut > 0 && chipName.clientWidth < 1.5 * (parseFloat(getComputedStyle(chipName).fontSize) || 0);
    // The room's name shrinks before anything else, so a part joining a roomy bar, or words beside a wide one's icons, would cut it with the row never overflowing.
    const nameCut = (props.roomy || !props.compact) && headingRef.current ? cutOff(headingRef.current) : 0;
    const nameShort = props.compact && role === "dm" && headingRef.current !== null && cutOff(headingRef.current) > 0 && headingRef.current.clientWidth < ROOM_NAME_PX;
    const next = fitStep(record, key, { width: row.clientWidth, overflow, name: turnName, chipCut, chipSliver, nameCut, nameShort }, steps, names);
    if (!sameRecord(next, record)) setRecord(next);
  }, [content.strip, shape.band, props.placement, props.compact, props.roomy, role, strip, record, key, steps, names]);
  const checkRef = useRef(check);
  useLayoutEffect(() => {
    checkRef.current = check;
    check();
  }, [check]);
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    // Before paint, so a narrowed row never draws a frame overflowing (as the split panes measure, below).
    const observer = new ResizeObserver(() => flushSync(() => checkRef.current()));
    observer.observe(row);
    if (strip) observer.observe(strip);
    return () => observer.disconnect();
  }, [strip]);
  return (
    <header
      ref={props.ref}
      data-rvtt-topbar=""
      {...smallUi(props.zoom)}
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        zIndex: alertsOverlay ? theme.z.alertsOverlay : viewOpen || floorOpen || chipOpen ? theme.z.popover : theme.z.bars,
        padding: `${theme.safe.top} calc(${theme.safe.mapRight} + ${theme.space(3)}px) 0 calc(${theme.safe.left} + ${theme.space(3)}px)`,
        background: theme.color.overlay,
        borderBottom: `${theme.line.border}px solid ${theme.color.border}`,
        ...chromeZoom(props.zoom),
      }}
    >
      <div
        ref={rowRef}
        style={{
          display: "flex",
          alignItems: "center",
          // A DM's phone fits the name, Undo, Redo, Fit and Chat only with tighter gaps, and the narrowest phones only with tighter still. From 900 px up a full row takes a phone's gaps before the View button folds.
          gap: gaps.gap,
          height: TOP_BAR,
        }}
      >
        <ConnectionDot state={connection} />
        {/* Takes focus from script after Continue to the room (lib/navigation.ts focusHeadingWhenDrawn). */}
        <h1
          ref={headingRef}
          tabIndex={-1}
          style={{
            margin: `0 ${gaps.afterName}px 0 ${gaps.beforeName}px`,
            fontSize: theme.font.input,
            fontWeight: theme.weight.bold,
            // A few letters and the ellipsis always show, so the bar still names the room (the owner's decision).
            minWidth: 40,
            // The room name gives way to the player's chip (features section 13): it shrinks
            // first, down to those few letters, and the chip only after it, so a long room name never cuts
            // the player's own name to a letter. Flex shares the shortfall by these factors, so the room
            // name's is large enough that the chip's share stays under a layout unit: a thousand left the
            // chip a fraction of a pixel short, which cut a name that fit with an ellipsis.
            flex: "0 100000 auto",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {name}
        </h1>
        {/* The chips open menus (docs/design/design-v1-qol.md 4, C1, C2 and C7). In its short form the blackout's crossed eye is the DM chip, whose menu leads with the blackout's items. */}
        {role === "dm" ? (
          <DmChip dot={shape.dmDot} eye={shape.eye} eyeSlim={shape.eyeSlim} timeGaveWay={timeShown && clockText !== null && !shape.clock} nowPlayingGaveWay={soundShown && shape.nowPlaying === "off"} gaveWay={gaveWay} chipRef={dmChipRef} onOpen={raiseFor.dm} />
        ) : role === "player" ? (
          <YouChip dot={props.chipDot || shape.chipDot} gaveWay={gaveWay} onOpen={raiseFor.you} />
        ) : null}
        {shape.blackout ? <BlackoutChip fallbackFocus={() => dmChipRef.current} onOpen={raiseFor.blackout} /> : null}
        {/* Below 900 px a step folds it into the Panels list's field, which is always there (topBarFit.ts searchPanels). */}
        {shape.search === "field" || shape.search === "icon" ? <SearchButton form={shape.search} /> : null}
        <div style={{ flex: 1 }} />
        {dm && soundShown ? <NowChip form={shape.nowPlaying} popover={!props.compact} dialogOpen={nowDialogOpen} onShows={setNowKey} onOpen={raiseFor.nowPlaying} openDialog={openNowDialog} /> : null}
        {/* This device's sound beside the room's, at the bar's own gap (docs/design/design-v1-volume.md 3). */}
        {shape.volume ? <Speaker popover={!props.compact} dialogOpen={volumeDialogOpen} onOpen={raiseFor.volume} openDialog={openVolumeDialog} /> : null}
        {shape.clock ? role === "dm" ? <DmClockChip onOpenTime={props.openTime} onOpen={raiseFor.clock} /> : <ClockChip onOpen={props.openTime} /> : null}
        {props.undo ? <UndoButtons redo={shape.redo} /> : null}
        {shape.phase ? <PhaseMenu /> : null}
        {props.placement === "bar" ? <InitiativeStrip placement="bar" notice={notice} stripRef={setStrip} fit={stripFit} onTurn={onTurn} /> : null}
        {props.canFit && role === "player" ? <FindButton words={shape.findWords} /> : null}
        {shape.floor === "name" || shape.floor === "icon" ? <FloorButton form={shape.floor} arrow={shape.floorArrow} onOpen={setFloorOpen} /> : null}
        {content.view ? <ViewButton onOpen={setViewOpen} folded={shape.viewFold} words={shape.viewWords} /> : null}
        {props.canFit ? <FitButton words={shape.fitWords} /> : null}
        {shape.fullscreen ? <FullscreenButton /> : null}
        {/* Once the role is known, as Search and the speaker. A preview's bar has it too, as that player's bar does. */}
        {role === "dm" || role === "player" ? <ChatButton {...props.chat} /> : null}
      </div>
      {props.placement === "band" ? <InitiativeStrip placement="band" notice={notice} onTurn={onTurn} /> : null}
      <FightWatch />
      {role === "dm" || role === "player" ? <ChipDialogs openTime={props.openTime} /> : null}
    </header>
  );
}

/**
 * What an element of one line cuts off its text, in its own px. Read from
 * the text's drawn width, since scrollWidth and clientWidth are whole pixels:
 * a name half a pixel short already ends in an ellipsis with the two alike.
 */
function textCut(el: HTMLElement): number {
  const text = document.createRange();
  text.selectNodeContents(el);
  const cut = (text.getBoundingClientRect().width - el.getBoundingClientRect().width) / effectiveZoom(el);
  return Math.max(el.scrollWidth - el.clientWidth, cut > 0.1 ? cut : 0);
}

/**
 * Counts the fonts this page has finished loading: one arriving after the
 * top bar measured its row changes every part's width, as new words would
 * (TopBar).
 */
function useFontsLoaded(): number {
  const [loaded, setLoaded] = useState(0);
  useEffect(() => {
    const fonts = document.fonts as FontFaceSet | undefined;
    if (!fonts) return;
    const count = () => setLoaded((n) => n + 1);
    fonts.addEventListener("loadingdone", count);
    return () => fonts.removeEventListener("loadingdone", count);
  }, []);
  return loaded;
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
 * until another pane stands (barDock.ts nextToastPlaces).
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
function Toasts(props: {
  spanning: boolean;
  columnTop: number | null;
  low: number | null;
  /** Where the cards the column draws end, or the row for them (toastPlacement.ts rowFootOf), or null with neither. */
  cardsFoot: number | null;
  /** That row stands for a roll request the screen is too short for. */
  requestRow: boolean;
  edges: ToastEdges;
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
  // The places from the render before, the same again when a render repeats, so this stays pure.
  const placed = useRef<ToastPlaces>(NO_TOAST_PLACES);
  // A card that comes with its toast is measured a render after it, so the toast counts as new for a moment (review LP18-TO-5).
  const cardMs = cardWaitMs();
  // A toast not drawn yet is new, however long it waited (store.ts toastsLeft).
  const recent = new Set(showing.filter((t) => t.shownAt === undefined || Date.now() - t.shownAt < cardMs).map((t) => t.id));
  const buttons: ReadonlySet<number> = new Set(showing.filter(hasButtons).map((t) => t.id));
  // Whether the one row stood in place of the stack as last drawn.
  const rowStood = useRef(false);
  const overBars = props.top !== null && slot === null && !props.paneStands && props.layer !== null && toastsOverBars({ floor, top: props.top, cards: props.spanning && props.cardsFoot !== null, low: props.low });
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
  const newest = showing[showing.length - 1];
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
  const dockStore = useScoped(barDockSlot);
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
  const cardsWait = useStore(dockStore, (s) => s.columnWaits);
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
    pane: props.pane, paneStands: props.paneStands, low: props.low, columnTop: props.columnTop, layer: props.layer !== null, slot: slot !== null, turned, mapFoot: mapFoot.current, fromRow: rowStood.current && !overBars, buttons, cardsFoot: props.cardsFoot, requestRow: props.requestRow, cardsWait, shown: shownIds,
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
  const lowAt = toastLayerPlace(placed.current, ids, props.edges);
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
    layerFoot.current = layerBox && low.length > 0 ? layerBox.getBoundingClientRect().bottom / zoom : null;
    const allMapFoot = overMap.length > 0 && notices ? notices.getBoundingClientRect().bottom / zoom : null;
    const feet = [allMapFoot, layerFoot.current].filter((f): f is number => f !== null);
    footSlot.foot = feet.length > 0 ? Math.max(...feet) : null;
    const room = lowerFloor(props.foot, props.openFloor);
    const all = props.paneStands
      ? null
      : dismissAllFits({ count: overMap.length, foot: allMapFoot, limit: lowerFloor(room, props.below === null || room === null ? null : props.below - EDGE) })
        ? ("notices" as const)
        : dismissAllFits({ count: low.length, foot: layerFoot.current, limit: room })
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

/** A tool's icon in the toolbar, a little larger than a button's 20 px, as the tools' own shapes are drawn. */
const TOOL_ICON_PX = 22;

function ToolIcon(props: { tool: ToolDef }) {
  const { icon } = props.tool;
  if ("glyph" in icon) return <span aria-hidden style={{ fontSize: theme.font.heading, fontWeight: theme.weight.bold, lineHeight: 1 }}>{icon.glyph}</span>;
  if ("icon" in icon) return <Icon name={icon.icon} size={TOOL_ICON_PX} />;
  return (
    <svg aria-hidden viewBox={`0 0 ${icon.box ?? 24} ${icon.box ?? 24}`} width={TOOL_ICON_PX} height={TOOL_ICON_PX} style={{ display: "block" }}>
      <path d={icon.path} fill="currentColor" />
    </svg>
  );
}

/** What the options' popovers read as they open and when the layout moves, kept current by RoomPage (7.3). */
type PopoverInputs = { mapWidth: number; height: number; safe: { top: number; right: number; bottom: number; left: number }; sideShown: boolean; top: number; lasting: number | null };

/**
 * The active tool's options (docs/design/design-v1-tool-options.md 4, 6 and
 * 10.1): one row of controls and the line above it, in one element,
 * `role="toolbar"` named "<tool> options", before the toolbar in the
 * page's order, so Tab meets the options before the tools, and never
 * remounted by a rotation or a change of arrangement, so a draft, a
 * half-typed field and focus survive turning the phone.
 *
 * Stacked, on a phone, it spans the map on the toolbar: 44 px controls,
 * 4 px padding and a 1 px top edge, 53 px in all. Floating, from 900 px
 * up, it stands 8 px right of the left safe area and 6 px above the
 * toolbar, as wide as its controls up to 640 px. It gives the strip inside
 * (features/measure/controls.tsx OptionsStrip) the room its row may use,
 * where its line floats, and where its popovers stand, and it rises to
 * `theme.z.popover` while one is open, and where it would stand above the
 * last lasting notice's foot, over that notice (7.6, 8).
 */
function ToolOptions(props: {
  ref?: Ref<HTMLDivElement>;
  id: string;
  tool: ToolDef;
  role: "dm" | "player";
  zoom: number;
  place: OptionsPlace;
  /** Where the element stands in the toolbar's row, in from the map's safe edges (pages/optionsLayout.ts mergedEdges). */
  edges: { left: number; right: number };
  wide: boolean;
  mapWidth: number;
  /** The most of the map the line may take as it wraps, in layout px. */
  lineRoom: number;
  safe: { top: number; right: number; bottom: number; left: number };
  overNotice: boolean;
  /** The options are tucked (5.4): the row hides, and the line too unless a task is under way. */
  tucked: boolean;
  /** Setup or Tools stands where the line floats, or the top bars do, where the map is shorter than the line, or a lasting notice. */
  covered: boolean;
  onShow(): void;
  popover: RefObject<PopoverInputs>;
  toolbar: RefObject<HTMLElement | null>;
  /** How much of the layout's foot the on-screen keyboard hides, in the options' own px, or null with none: each arrangement stands on it as it stands on the toolbar or the screen's foot. */
  keyboard: number | null;
}) {
  const Options = props.tool.Options;
  const own = useRef<HTMLDivElement | null>(null);
  const { ref: outer } = props;
  const ref = useCallback(
    (el: HTMLDivElement | null) => {
      own.current = el;
      if (typeof outer === "function") return outer(el);
      if (outer) outer.current = el;
      return undefined;
    },
    [outer],
  );
  const [raised, setRaised] = useState(false);
  // A roll card at a narrow screen's foot stands over these popovers (7.6), so it folds while one is open (features/rolls/PlayerRolls.tsx).
  const dockStore = useScoped(barDockSlot);
  useLayoutEffect(() => {
    if (dockStore.getState().toolPopover !== raised) dockStore.setState({ toolPopover: raised });
  }, [dockStore, raised]);
  useLayoutEffect(() => () => dockStore.setState({ toolPopover: false }), [dockStore]);
  const [description, setDescription] = useState<string | null>(null);
  // A state with no row (6.6) draws only its line, 6 px above the toolbar, in every arrangement. Stacked, the map keeps its 53 px inset, so nothing moves, but no empty band is drawn there (LP7-CHROME-4, docs/design/design-v1-dice-ui.md 3.1).
  const [rowless, setRowless] = useState(false);
  const descriptionId = useId();
  const { arrangement, room } = props.place;
  const inRow = inToolbarRow(arrangement);
  const boxless = props.tucked || rowless;
  // On a computer the toolbar has no fill, so a row in its row takes the floating row's box (4.2), 3 px in from the toolbar's edges.
  const boxed = inRow && props.wide;
  const lineMax = props.mapWidth - props.safe.left - props.safe.right - 2 * theme.space(2);
  const lift = boxed ? (TOOLBAR - theme.layout.options.row - theme.line.border) / 2 : 0;
  const line =
    arrangement === "floating" && !boxless
      ? { left: -theme.line.border, maxWidth: lineMax, maxHeight: props.lineRoom, lift: 0 }
      : inRow && !boxless
        ? // 6 px above the toolbar, from the left safe area plus 8 px (4.2).
          { left: theme.space(2) - props.edges.left - theme.line.border, maxWidth: lineMax, maxHeight: props.lineRoom, lift }
        : { left: props.safe.left + theme.space(2), maxWidth: lineMax, maxHeight: props.lineRoom, lift: 0 };
  const popoverInputs = props.popover;
  const { toolbar, onShow, tucked, covered } = props;
  const lifted = props.keyboard !== null;
  const frame = useMemo<OptionsFrame>(() => {
    const popover = () => {
      const p = popoverInputs.current;
      return toolPopoverFrame({ mapWidth: p.mapWidth, height: p.height, safe: { ...p.safe, right: p.sideShown ? 0 : p.safe.right }, top: p.top, lasting: p.lasting });
    };
    return {
      room,
      arrangement,
      popover: {
        bound: () => popover().bound,
        rise: () => popover().rise,
        // 6 px above the row's top, or the toolbar's in its row, whatever the control's place inside them (7.3).
        gap: (anchor: Rect) => {
          // Lifted onto the keyboard, the row in the toolbar's row has left the toolbar under it.
          const edge = inRow && !lifted ? toolbar.current : own.current;
          if (!edge) return theme.layout.popover.gap;
          return anchor.top - edge.getBoundingClientRect().top / uiScaleNow() + theme.layout.popover.gap;
        },
      },
      line,
      tucked,
      covered,
      show: onShow,
      raise: setRaised,
      task: () => {},
      rowless: setRowless,
      describe: setDescription,
      toolButton: () => toolbar.current?.querySelector<HTMLElement>('button[data-active="true"]') ?? null,
    };
    // `line` is rebuilt each render from these numbers.
  }, [room, arrangement, inRow, lifted, line.left, line.maxWidth, line.maxHeight, line.lift, popoverInputs, toolbar, tucked, covered, onShow]);
  if (!Options) return null;
  // With the keyboard up, each arrangement's foot stands on it as far up as it stands on the toolbar or the screen's foot now.
  const onKeys = (normal: string, above: number) => (props.keyboard === null ? normal : `max(${normal}, ${props.keyboard + above}px)`);
  const place: CSSProperties = boxless
    ? // Tucked, or with no row, the options take no height: only the line, or the "options hidden" pill, stands above the toolbar (5.4, 6.6).
      { left: 0, right: 0, bottom: onKeys(`calc(${theme.safe.bottom} + ${TOOLBAR}px)`, 0), height: 0, background: "transparent" }
    : arrangement === "floating"
      ? {
          left: `calc(${theme.safe.left} + ${theme.space(2)}px)`,
          right: "auto",
          bottom: onKeys(`calc(${theme.safe.bottom} + ${TOOLBAR + theme.layout.popover.gap}px)`, theme.layout.popover.gap),
          maxWidth: FLOAT_MAX,
          padding: `${theme.space(1)}px ${theme.space(2)}px`,
          border: `${theme.line.border}px solid ${theme.color.border}`,
          borderRadius: theme.radius.md,
        }
      : boxed
        ? {
            left: `calc(${theme.safe.left} + ${props.edges.left}px)`,
            // Its own padding and border at the right take the 8 px before Panels, so its controls keep the room.
            right: `calc(${theme.safe.mapRight} + ${props.edges.right - theme.space(2) - theme.line.border}px)`,
            bottom: onKeys(`calc(${theme.safe.bottom} + ${lift}px)`, lift),
            padding: `${theme.space(1)}px ${theme.space(2)}px`,
            border: `${theme.line.border}px solid ${theme.color.border}`,
            borderRadius: theme.radius.md,
          }
        : inRow
          ? {
              // In the toolbar's row, over its backdrop, from 6 px after the last tool, its 1 px divider and 8 px padding before its first control.
              left: `calc(${theme.safe.left} + ${props.edges.left}px)`,
              right: `calc(${theme.safe.mapRight} + ${props.edges.right}px)`,
              bottom: onKeys(theme.safe.bottom, 0),
              height: TOOLBAR,
              paddingLeft: theme.space(2),
              borderLeft: `${theme.line.border}px solid ${theme.color.border}`,
              // Over the keyboard the toolbar's fill stays under it, so the row takes that fill itself.
              background: lifted ? theme.color.overlay : "transparent",
            }
          : {
              left: 0,
              right: 0,
              bottom: onKeys(`calc(${theme.safe.bottom} + ${TOOLBAR}px)`, 0),
              minHeight: theme.layout.options.row,
              padding: `${theme.space(1)}px calc(${theme.safe.mapRight} + ${theme.space(2)}px) ${theme.space(1)}px calc(${theme.safe.left} + ${theme.space(2)}px)`,
              borderTop: `${theme.line.border}px solid ${theme.color.border}`,
            };
  return (
    <div
      ref={ref}
      id={props.id}
      role="toolbar"
      aria-label={`${props.tool.label} options`}
      aria-describedby={description ? descriptionId : undefined}
      data-rvtt-arrangement={arrangement}
      data-rvtt-tool={props.tool.id}
      data-rvtt-tucked={tucked ? "" : undefined}
      {...smallUi(props.zoom)}
      style={{
        ...chromeZoom(props.zoom),
        position: "absolute",
        zIndex: raised || props.overNotice ? theme.z.popover : theme.z.options,
        boxSizing: "border-box",
        display: "flex",
        alignItems: "center",
        background: theme.color.overlay,
        ...place,
      }}
    >
      <OptionsFrameContext.Provider value={frame}>
        <LoadBoundary key={props.tool.id} fallback={(f) => <RoomLoadNotice {...f} subject="These options" verb="load" compact reopen={{ tool: props.tool.id }} />}>
          <Options role={props.role} />
        </LoadBoundary>
      </OptionsFrameContext.Provider>
      {description ? (
        <span id={descriptionId} hidden>
          {description}
        </span>
      ) : null}
    </div>
  );
}

/**
 * The phone toolbar's fill and top edge, drawn under the tool's options
 * rather than by the toolbar itself (docs/design/design-v1-tool-options.md 10.1),
 * so a row standing in the toolbar's own row is never painted under it.
 * It takes the taps between the toolbar's buttons, as the toolbar did, so
 * none reaches the map.
 */
function ToolbarBackdrop(props: { zoom: number }) {
  return (
    <div
      aria-hidden
      data-rvtt-backdrop=""
      style={{
        ...chromeZoom(props.zoom),
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: theme.z.options - 1,
        height: `calc(${theme.safe.bottom} + ${TOOLBAR}px)`,
        boxSizing: "border-box",
        background: theme.color.overlay,
        borderTop: `${theme.line.border}px solid ${theme.color.border}`,
      }}
    />
  );
}

/** The descriptions a toolbar button carries for tuck and its menus (docs/design/design-v1-tool-options.md 11). */
const TOOLBAR_LINES = {
  shown: "Press again to hide its options.",
  hidden: "Its options are hidden. Press again to show them.",
  menuTucked: "Its options are hidden. Pick it again in the menu to show them.",
  again: "In use. Tap again for all tools.",
  pairIdle: "Tap it, then again for all tools.",
  tileShown: "Pick again to hide its options.",
  tileHidden: "Its options are hidden. Pick again to show them.",
} as const;

/**
 * The toolbar (docs/design/design-v1-tool-options.md 5): the role's tools, and
 * Panels at its right end on a phone.
 *
 * - On a phone, the DM's setup tools stand behind Setup, a menu of tiles,
 *   so seven buttons and Panels fit a 390 px phone without scrolling. The
 *   buttons share the row, each from 44 px up with no cap, so any number
 *   of tools ends where Panels starts. They scroll where even 44 px each do
 *   not fit (components/ScrollStrip.tsx). From a 600 px layout width, a
 *   tablet upright, each stops at 68 px as before.
 * - From 900 px up every tool shows, with a divider before the setup tools.
 * - Where the options share the toolbar's row (the merged and pair
 *   arrangements), every button is 56 px with its name, or 44 px icons
 *   alone for a mouse, and the tools end at the last one. In the pair
 *   only Select and the last tool show, and the last tool's second tap
 *   opens Tools, every tool as tiles.
 * - A tap on the active tool's own button tucks its options, and the next
 *   brings them back, marked by an up chevron. Through Setup or Tools,
 *   picking the active tool's tile does the same.
 *
 * Keys pick every tool directly whatever the toolbar shows
 * (state/shortcuts.ts reads the role's tools, not these buttons). Its fill
 * is the backdrop's, under the options (ToolbarBackdrop), so only its
 * buttons take taps.
 */
function Toolbar(props: {
  ref?: Ref<HTMLElement>;
  zoom: number;
  wide: boolean;
  /** A phone's width: the buttons on its own row share all of it, however few there are. */
  phone: boolean;
  tools: ToolDef[];
  tool: string;
  arrangement: Arrangement;
  /** The pair's second button (state/toolbar.ts). */
  last: string;
  /** The active tool's options are tucked. */
  tucked: boolean;
  /** The options element, which the active tool's button controls, while it is drawn. */
  optionsId: string | undefined;
  /** The id the active tool's button carries, the tool options row's home. */
  activeId: string;
  /** A press on a tool's own button: picks it, or on the active tool tucks or shows its options. */
  onPress(id: string): void;
  /** A pick of a tile in Setup or Tools. */
  onPick(id: string): void;
  /** Opens New scene for a map image, from Setup and Tools. Left out for a player, who makes no scenes. */
  onNewMap?: () => void;
  /** Setup or Tools opened or closed: the toolbar rises over the notices and the line hides under it (7.6, 8). */
  onMenu(open: boolean): void;
  popover: RefObject<PopoverInputs>;
  toolbar: RefObject<HTMLElement | null>;
  panelsOpen: boolean;
  onPanels(): void;
  /** What waits behind the Panels button on phones: unread journal pages, a PDF upload and join requests. Unread messages stand on Chat's own button (RoomChrome.tsx ChatButton). */
  unread: number;
  /** What the count says to a screen reader, such as "2 unread, 1 upload waiting". */
  unreadLabel: string;
  panelsRef: RefObject<HTMLButtonElement | null>;
  /** A phone's hidden sheet, which Panels shows again: its button says so. */
  hiddenSheet: string | null;
  /** The side panel is hidden from 900 px up: Panels shows at the toolbar's right end, which brings it back (docs/design/design-v1-layout-hierarchy.md 4.1). */
  sideHidden: boolean;
  sidePanelId: string;
  onShowSide(): void;
  /**
   * Each tool's short name under its icon: on a phone, and on any touch
   * screen from 900 px up (docs/design/design-v1-layout-hierarchy.md M10), which
   * has no hover to show a tool's name. A mouse from 900 px up gets the names
   * only where the floating toolbar has the room for all of them
   * (useToolNames), and the icons alone otherwise, named on hover and focus.
   */
  named: boolean;
  /** The tools of parts hidden on this device (features/modules/Gate.tsx useHiddenHere), whose ways back the toolbar holds. */
  hidden: readonly HiddenPart[];
}) {
  const { wide, tools, arrangement, tucked } = props;
  const ids = useId();
  const setup = usePopover({ kind: "menu" });
  const all = usePopover({ kind: "menu" });
  const back = usePopover({ kind: "menu" });
  const menuOpen = setup.open || all.open || back.open;
  const { onMenu } = props;
  useLayoutEffect(() => {
    onMenu(menuOpen);
  }, [onMenu, menuOpen]);
  // Any change of tool closes them, whatever made it: a key, a tile, a panel.
  const closeSetup = setup.close;
  const closeAll = all.close;
  const closeBack = back.close;
  useLayoutEffect(() => {
    closeSetup("state");
    closeAll("state");
    closeBack("state");
  }, [props.tool, closeSetup, closeAll, closeBack]);

  const inRow = inToolbarRow(arrangement);
  const setupTools = tools.filter((t) => SETUP_TOOLS.has(t.id));
  // The hidden tools' ways back (docs/design/design-v1-features.md 6, D-261127-312): Hidden tools from 900 px up, and below it for the play tools, with a setup tool's at the foot of Setup's menu, and every one at the foot of the pair's Tools.
  const hiddenPlay = props.hidden.filter((p) => !SETUP_TOOLS.has(partTool(p.id) ?? ""));
  const hiddenSetup = props.hidden.filter((p) => SETUP_TOOLS.has(partTool(p.id) ?? ""));
  const layout = toolbarButtons(tools, wide, hiddenToolCounts(props.hidden));
  const grouped = layout.ids.includes(SETUP_BUTTON);
  const backParts = wide ? props.hidden : hiddenPlay;
  const backShown = arrangement !== "pair" && layout.ids.includes(HIDDEN_TOOLS_BUTTON);
  const said = useShowSaid();
  // The tool that came back, focused once the toolbar draws it, as the line's Show does (features/modules/ShowFocus.tsx).
  const focusTool = useRef<string | null>(null);
  useLayoutEffect(() => {
    const id = focusTool.current;
    if (id === null) return;
    focusTool.current = null;
    props.toolbar.current?.querySelector<HTMLElement>(`[data-tool="${id}"]`)?.focus();
  });
  /*
   * A resize that swaps the row (into or out of the pair or the toolbar's
   * own row, or past 900 px) mounts its buttons anew, and focus on one
   * would fall to the page. What had it is read in the render that swaps
   * them, while the old button still stands, and once the new row is drawn
   * focus goes to the button that holds the same tool. A menu whose button
   * the swap takes away closes.
   */
  const pair = arrangement === "pair";
  const rowDrawn = useRef({ pair, inRow, wide });
  const swapped = useRef<{ from: HTMLElement | null; held: string | null } | null>(null);
  if (rowDrawn.current.pair !== pair || rowDrawn.current.inRow !== inRow || rowDrawn.current.wide !== wide) {
    const menuGoes = menuOpen && (rowDrawn.current.pair !== pair || rowDrawn.current.wide !== wide);
    rowDrawn.current = { pair, inRow, wide };
    const from = props.toolbar.current?.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
    const held = from === null ? undefined : from === setup.anchor.current ? SETUP_BUTTON : from === back.anchor.current ? HIDDEN_TOOLS_BUTTON : from.dataset.tool;
    swapped.current = menuGoes ? { from: null, held: null } : held !== undefined ? { from, held } : null;
  }
  useLayoutEffect(() => {
    const swap = swapped.current;
    if (swap === null) return;
    swapped.current = null;
    if (swap.from === null) for (const close of [closeSetup, closeAll, closeBack]) close("state");
    // A button the swap kept, as from a stacked row to a floating one, still has it.
    else if (swap.from.isConnected) return;
    const to = toolbarButtonFor(swap.held, { pair, ids: layout.ids, inUse: props.tool });
    const button = to === PAIR_SECOND ? all.anchor.current : to === SETUP_BUTTON ? setup.anchor.current : to === HIDDEN_TOOLS_BUTTON ? back.anchor.current : props.toolbar.current?.querySelector<HTMLElement>(`[data-tool="${to}"]`);
    button?.focus();
  });
  const showItems = (parts: readonly HiddenPart[]): MenuItem[] =>
    parts.map((p) => {
      const def = TOOLS.find((t) => t.id === partTool(p.id));
      return { id: `${SHOW_ITEM}${p.id}`, title: p.label, kind: "action", glyph: def ? <ToolIcon tool={def} /> : <Icon name="device" size={TOOL_ICON_PX} /> };
    });
  const showSection = (parts: readonly HiddenPart[]): MenuSection[] => (parts.length > 0 ? [{ key: "hidden", heading: HIDDEN_HEADING, separator: true, items: showItems(parts) }] : []);
  const newScene: MenuSection[] = props.onNewMap ? [{ key: "new", separator: true, items: [{ id: NEW_MAP, title: "New map image", kind: "action", glyph: <Icon name="image" size={TOOL_ICON_PX} /> }] }] : [];
  const pick = (id: string) => {
    if (id === NEW_MAP) return props.onNewMap?.();
    const part = id.startsWith(SHOW_ITEM) ? props.hidden.find((p) => `${SHOW_ITEM}${p.id}` === id) : undefined;
    if (!part) return props.onPick(id);
    focusTool.current = partTool(part.id) ?? null;
    part.show();
    said(part.name);
    return undefined;
  };
  const lastTool = tools.find((t) => t.id === props.last) ?? tools.find((t) => t.id !== "select");
  const shown = arrangement === "pair" ? tools.filter((t) => t.id === "select" || t.id === lastTool?.id) : tools.filter((t) => layout.ids.includes(t.id));
  const divider = arrangement === "pair" ? null : layout.divider;
  const activeSetup = setupTools.find((t) => t.id === props.tool) ?? null;
  // The width of a button: fixed where the options share the row, shared on a phone's own row without a cap, and capped at 68 px from a 600 px layout width, as before. From 900 px up the buttons float.
  const size: ButtonSize = inRow ? { fixed: props.named ? TOOL_BUTTON_NAMED : TOOL_BUTTON_ICON } : wide ? "floating" : props.phone ? "shared" : "capped";
  const line = (key: keyof typeof TOOLBAR_LINES) => `${ids}-${key}`;
  const frame = useMemo(() => toolbarPopoverFrame(props.popover, props.toolbar), [props.popover, props.toolbar]);
  // Each tool's key in its tooltip, as this device has it (the shortcut sheet may have changed it). None where the tool has no key: none in the table, or its default taken by another tool's change (keyBindings.ts UNBOUND).
  const hints = useKeyHints();
  const hint = (t: ToolDef) => hints(`tool:${t.id}`);
  const panelsKey = useKeyHint("sidePanel");

  const tileKeys = (t: ToolDef) => {
    const keys = hint(t);
    return keys ? { keys: { title: withKey(t.label, keys), aria: keys.aria } } : null;
  };
  const tile = (t: ToolDef): MenuItem => ({
    id: t.id,
    title: t.label,
    checked: t.id === props.tool,
    glyph: <ToolIcon tool={t} />,
    ...tileKeys(t),
    ...(t.id === props.tool && t.id !== "select" ? { description: tucked ? TOOLBAR_LINES.tileHidden : TOOLBAR_LINES.tileShown } : {}),
  });
  // A look alone: the arrangement above was decided without it, so a name that no longer fits moves no options row.
  const floating = arrangement === "floating";
  const canName = floating && !props.named;
  const [nameRow, namesFit] = useToolNames(canName, props.toolbar, props.zoom, [...layout.ids, props.sideHidden].join(" "));
  const stacked = props.named || namesFit;
  // A mouse's button shows the shared tooltip where that says more than the words under its icon, such as its key.
  const tip = (words: string, label: string, keys: KeyHint | null) => (props.named ? "native" : !stacked || withKey(label, keys) !== words ? "shared" : "none");
  const worded = (icon: ReactNode, words: string, names = stacked) => (names ? <Stacked icon={icon} text={words} /> : icon);
  const toolWords = (t: ToolDef) => t.shortLabel ?? t.label;
  const content = (t: ToolDef) => worded(<ToolIcon tool={t} />, toolWords(t));
  const hiddenIcon = <Icon name="hidden" size={TOOL_ICON_PX} />;

  const buttons = shown.map((t, i) => {
    const active = props.tool === t.id;
    const second = arrangement === "pair" && t.id !== "select";
    const opensMenu = second && active;
    const own = active && t.id !== "select" && !opensMenu;
    return (
      // The pair's second button keeps its element as its tool changes, so focus stays on it after a pick in Tools.
      <Fragment key={second ? PAIR_SECOND : t.id}>
        {/* The play tools, then the setup tools past a divider (docs/design/design-v1-layout-hierarchy.md M1): a line in a phone's strip, a 12 px gap between the floating buttons. */}
        {i === divider ? <ToolbarDivider wide={wide && !inRow} /> : null}
        <ToolButton
          label={t.label}
          keys={hint(t)}
          tool={t.id}
          part={partOfTool(t.id)}
          active={active}
          onClick={() => props.onPress(t.id)}
          id={active ? props.activeId : undefined}
          popup={opensMenu ? all : undefined}
          keysMenu={second && !active ? all : undefined}
          floating={wide}
          iconOnly
          tip={tip(toolWords(t), t.label, hint(t))}
          size={size}
          // The pair's second button carries its caret whether or not its tool is active, so the other tools behind it always show (5.1). While active, its menu takes the place of a pressed state, so its description says it is in use.
          mark={second ? (active && tucked ? "tucked" : "caret") : own && tucked ? "tucked" : null}
          controls={active ? props.optionsId : undefined}
          describedBy={own ? line(tucked ? "hidden" : "shown") : opensMenu ? [line("again"), tucked ? line("menuTucked") : ""].filter(Boolean).join(" ") : second ? line("pairIdle") : undefined}
        >
          {content(t)}
        </ToolButton>
      </Fragment>
    );
  });
  if (backShown) {
    const n = backParts.length;
    buttons.push(
      <ToolButton
        key="hidden-tools"
        label={`Hidden tools, ${n}`}
        active={false}
        onClick={() => {}}
        popup={back}
        floating={wide}
        iconOnly
        tip={tip("Hidden", `Hidden tools, ${n}`, null)}
        size={size}
        mark="caret"
      >
        {worded(hiddenIcon, "Hidden")}
        <Badge count={n} corner spoken={false} />
      </ToolButton>,
    );
  }
  if (grouped && arrangement !== "pair") {
    const shownTool = activeSetup;
    buttons.push(
      <ToolbarDivider key="divider" wide={wide && !inRow} />,
      <ToolButton
        key="setup"
        label={shownTool ? `Setup tools: ${shownTool.label}` : "Setup tools"}
        id={shownTool ? props.activeId : undefined}
        active={shownTool !== null}
        onClick={() => {}}
        popup={setup}
        floating={wide}
        iconOnly
        size={size}
        mark={shownTool && tucked ? "tucked" : "caret"}
        controls={shownTool ? props.optionsId : undefined}
        describedBy={shownTool && tucked ? line("menuTucked") : undefined}
      >
        {shownTool ? content(shownTool) : <Stacked icon={<Icon name="sliders" size="lg" />} text="Setup" />}
      </ToolButton>,
    );
  }

  const panelsIcon = <Icon name="panels" size={TOOL_ICON_PX} />;
  const menuPopover = (handle: PopoverHandle, label: string, sections: readonly MenuSection[]) => (
    // The nav takes no taps of its own, so its menus take theirs back. No box of its own, so it takes no gap in the row.
    <div style={{ display: "contents", pointerEvents: "auto" }}>
      <Popover handle={handle} side="above" bound={frame.bound} rise={frame.rise} gap={frame.gap} minHeight={POPOVER_MIN} title={label}>
        <Menu label={label} tiles sections={sections} onPick={pick} />
      </Popover>
    </div>
  );
  return (
    <nav
      ref={props.ref}
      aria-label="Tools"
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: menuOpen ? theme.z.popover : theme.z.bars,
        display: "flex",
        alignItems: "center",
        gap: theme.space(1),
        height: `calc(${theme.safe.bottom} + ${TOOLBAR}px)`,
        padding: `0 calc(${theme.safe.mapRight} + ${theme.space(1)}px) ${theme.safe.bottom} calc(${theme.safe.left} + ${theme.space(1)}px)`,
        // Its fill and top edge are the backdrop's, under the tool's options (ToolbarBackdrop). Only its buttons take taps.
        background: "transparent",
        borderTop: wide ? "none" : `${theme.line.border}px solid transparent`,
        pointerEvents: "none",
        ...chromeZoom(props.zoom),
      }}
    >
      {inRow ? (
        // Fixed widths, so the row beside them is known before paint (pages/optionsLayout.ts mergedEdges).
        <div data-rvtt-tools="" style={{ flex: "none", display: "flex", alignItems: "center", gap: TOOL_GAP, height: "100%" }}>
          {buttons}
        </div>
      ) : (
        <ScrollStrip active={props.tool} gap={wide ? theme.space(1) : theme.space(0.5)} style={{ flex: "1 1 auto", height: "100%", pointerEvents: wide ? "none" : "auto" }}>
          {buttons}
        </ScrollStrip>
      )}
      {grouped && arrangement !== "pair" ? menuPopover(setup, "Setup tools", [{ key: "setup", items: setupTools.map(tile) }, ...newScene, ...showSection(hiddenSetup)]) : null}
      {backShown ? menuPopover(back, "Hidden tools", [{ key: "hidden", items: showItems(backParts) }]) : null}
      {arrangement === "pair"
        ? menuPopover(all, "Tools", [
            { key: "play", items: tools.filter((t) => !SETUP_TOOLS.has(t.id)).map(tile) },
            ...(setupTools.length > 0 ? [{ key: "setup", separator: true, items: setupTools.map(tile) }] : []),
            ...newScene,
            ...showSection(props.hidden),
          ])
        : null}
      {inRow ? <div style={{ flex: "1 1 auto" }} /> : null}
      {wide ? (
        props.sideHidden ? (
          <div style={{ flex: "none", display: "flex", alignItems: "center", height: "100%" }}>
            <ToolButton ref={props.panelsRef} label="Panels" keys={panelsKey} active={false} expanded={false} controls={props.sidePanelId} onClick={props.onShowSide} floating iconOnly tip={tip("Panels", "Panels", panelsKey)} size={inRow ? size : "floating"}>
              {worded(panelsIcon, "Panels")}
              <Badge count={props.unread} corner label={props.unreadLabel} />
            </ToolButton>
          </div>
        ) : null
      ) : (
        <div style={{ flex: "none", display: "flex", alignItems: "center", height: "100%", paddingLeft: theme.space(1), borderLeft: `${theme.line.border}px solid ${theme.color.border}`, pointerEvents: "auto" }}>
          <ToolButton ref={props.panelsRef} label="Panels" active={props.panelsOpen} opensSheet onClick={props.onPanels} describedBy={props.hiddenSheet ? `${ids}-sheet` : undefined} size={inRow ? size : "panels"}>
            <Stacked icon={panelsIcon} text="Panels" />
            <Badge count={props.unread} corner label={props.unreadLabel} />
          </ToolButton>
        </div>
      )}
      {/* The whole row with every name, measured where it draws: hidden, with no role and taking no room. */}
      {canName ? (
        <div aria-hidden style={{ position: "absolute", left: 0, bottom: 0, width: 0, height: 0, overflow: "hidden", visibility: "hidden", pointerEvents: "none" }}>
          <div ref={nameRow} data-tool-names="" style={{ display: "flex", gap: theme.space(1), width: "max-content" }}>
            {shown.map((t, i) => (
              <Fragment key={t.id}>
                {i === divider ? <ToolbarDivider wide measured /> : null}
                <span style={{ ...TOOL_BOX, ...sizeStyle("floating") }}>{worded(<ToolIcon tool={t} />, toolWords(t), true)}</span>
              </Fragment>
            ))}
            {backShown ? <span style={{ ...TOOL_BOX, ...sizeStyle("floating") }}>{worded(hiddenIcon, "Hidden", true)}</span> : null}
            {props.sideHidden ? <span style={{ ...TOOL_BOX, ...sizeStyle("floating") }}>{worded(panelsIcon, "Panels", true)}</span> : null}
          </div>
        </div>
      ) : null}
      {/* What the buttons' descriptions say, hidden. */}
      <span hidden>
        <span id={line("shown")}>{TOOLBAR_LINES.shown}</span>
        <span id={line("hidden")}>{TOOLBAR_LINES.hidden}</span>
        <span id={line("menuTucked")}>{TOOLBAR_LINES.menuTucked}</span>
        <span id={line("again")}>{pointerWords(TOOLBAR_LINES.again)}</span>
        <span id={line("pairIdle")}>{pointerWords(TOOLBAR_LINES.pairIdle)}</span>
        {props.hiddenSheet ? <span id={`${ids}-sheet`}>{`Shows ${props.hiddenSheet} again.`}</span> : null}
      </span>
    </nav>
  );
}

/**
 * Whether a computer's floating toolbar has the room to show every tool's
 * name under its icon, and the hidden row it measures to know. The room is
 * the toolbar's own width less its safe areas and the map's edge on each
 * side, so it never depends on what the row draws, and the names stand
 * before the first paint. `row` changes with the buttons in the row.
 */
function useToolNames(on: boolean, toolbar: RefObject<HTMLElement | null>, zoom: number, row: string): [RefObject<HTMLDivElement | null>, boolean] {
  const names = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(false);
  const read = useCallback(() => {
    const nav = toolbar.current;
    if (!names.current || !nav) return setFits(false);
    // Its padding holds the safe areas and 4 px on each side.
    const own = getComputedStyle(nav);
    const aside = Number.parseFloat(own.paddingLeft) + Number.parseFloat(own.paddingRight) + 2 * (EDGE - theme.space(1));
    return setFits(names.current.getBoundingClientRect().width / zoom <= nav.getBoundingClientRect().width / zoom - aside);
  }, [toolbar, zoom]);
  useLayoutEffect(read, [read, on, row]);
  // The side panel's edge dragged, the window made narrower, or a font that arrives. Committed at once, so no frame paints a row too wide.
  useEffect(() => {
    const observer = new ResizeObserver(() => flushSync(read));
    if (toolbar.current) observer.observe(toolbar.current);
    if (names.current) observer.observe(names.current);
    return () => observer.disconnect();
  }, [read, toolbar, on]);
  return [names, on && fits];
}

/** Where Setup and Tools stand (7.3): above the toolbar by 6 px, over a stacked row, within the map less the safe areas and under the top bars. */
function toolbarPopoverFrame(inputs: RefObject<PopoverInputs>, toolbar: RefObject<HTMLElement | null>) {
  const frame = () => {
    const p = inputs.current;
    return toolPopoverFrame({ mapWidth: p.mapWidth, height: p.height, safe: { ...p.safe, right: p.sideShown ? 0 : p.safe.right }, top: p.top, lasting: p.lasting });
  };
  return {
    bound: () => frame().bound,
    rise: () => frame().rise,
    gap: (anchor: Rect) => {
      const nav = toolbar.current;
      return nav ? anchor.top - nav.getBoundingClientRect().top / uiScaleNow() + theme.layout.popover.gap : theme.layout.popover.gap;
    },
  };
}

/** New map image's id in the toolbar's menus, which is no tool's. */
const NEW_MAP = "new:map";

/** A Show item's id in the toolbar's menus, before the part's id: no tool's id begins so. */
const SHOW_ITEM = "show:";

/** The heading over a menu's Show items, the Hidden on this device line's own words. */
const HIDDEN_HEADING = "Hidden on this device";

/** A tool part's tool, from its claims (features/modules/registry.ts). */
function partTool(id: ModuleId): string | undefined {
  return moduleById(id).claims.find((c) => c.kind === "tool")?.id;
}

/** The part a tool is, or null for a core tool (Select, Fog, Add token, Line up grid). */
function partOfTool(toolId: string): ModuleId | null {
  return MODULE_TOOLS.get(toolId) ?? null;
}

/** The panels that are parts of the app (features/modules/registry.ts `panel` claims), by panel id. */
const MODULE_PANELS: ReadonlyMap<string, ModuleId> = new Map(MODULES.flatMap((m) => m.claims.filter((c) => c.kind === "panel").map((c) => [c.id, m.id] as const)));

const MODULE_TOOLS: ReadonlyMap<string, ModuleId> = new Map(MODULES.flatMap((m) => m.claims.filter((c) => c.kind === "tool").map((c) => [c.id, m.id] as const)));

/** How many hidden tools are play tools and how many setup tools (features/toolbarOrder.ts), which places their ways back. */
function hiddenToolCounts(parts: readonly HiddenPart[]): HiddenToolCounts {
  const setup = parts.filter((p) => SETUP_TOOLS.has(partTool(p.id) ?? "")).length;
  return { play: parts.length - setup, setup };
}

/** Marked for the tests that read the toolbar's order, but not in the hidden row of names (`measured`, useToolNames), which is no part of it. */
function ToolbarDivider(props: { wide: boolean; measured?: boolean }) {
  return <span aria-hidden data-rvtt-divider={props.measured ? undefined : ""} style={props.wide ? { flex: "none", width: theme.space(1) } : { flex: "none", width: theme.line.border, height: 32, background: theme.color.border }} />;
}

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
 * How wide a toolbar button is. On a phone's own row the buttons share all
 * of it, from 44 px up with 4 px of padding inside, so seven buttons and
 * Panels fit a 390 px phone (5.1), with Panels at 44 px there. A player
 * with four tools has no more to fill the row with, so each grows, and the
 * row ends where the Panels section starts, as the DM's does. A tablet
 * short of the wide layout shares its row the same way but stops each at
 * SHARED_MAX, as it always has ("capped"). Where the options share the
 * toolbar's row they take a fixed width (5.3). A computer's floating
 * buttons stay as before.
 */
type ButtonSize = "shared" | "capped" | "panels" | "floating" | { fixed: number };

/** The most a tablet's shared toolbar button grows to. */
const SHARED_MAX = 68;

function sizeStyle(size: ButtonSize | undefined): CSSProperties {
  if (size === "shared") return { flex: "1 1 0", minWidth: theme.touch, padding: `0 ${theme.space(1)}px` };
  if (size === "capped") return { flex: "1 1 0", minWidth: theme.touch, maxWidth: SHARED_MAX, padding: `0 ${theme.space(1)}px` };
  // Panels' word fills its 44 px with no padding of its own, so seven tools and Panels fit a 390 px phone to the pixel.
  if (size === "panels") return { flex: "none", minWidth: theme.touch, padding: 0 };
  if (typeof size === "object") return { flex: "none", width: size.fixed, minWidth: size.fixed, padding: 0 };
  return { flex: "none", minWidth: theme.touch, padding: `0 ${theme.space(2)}px` };
}

/** A toolbar button's box, as the row of names measures it too. */
const TOOL_BOX: CSSProperties = {
  position: "relative",
  display: "grid",
  placeItems: "center",
  boxSizing: "border-box",
  minHeight: theme.touch,
  border: `${theme.line.border}px solid transparent`,
  fontSize: theme.font.small,
  fontWeight: theme.weight.strong,
};

function ToolButton(props: {
  ref?: Ref<HTMLButtonElement>;
  label: string;
  /** Its key (state/shortcuts.ts useKeyHint), which the tooltip adds to its name, "Fog (F)", and `aria-keyshortcuts` holds. */
  keys?: KeyHint | null;
  /**
   * How its name and key show beside it. "shared", a mouse's toolbar: the
   * shared tooltip on hover, keyboard focus and a long press, as every
   * icon-only control's does (docs/design/design-v1-icons.md 3.2), which adds
   * the key to a name under its icon. "native", a phone's or a touch
   * screen's: the native title. "none": the name under its icon says it all.
   */
  tip?: "shared" | "native" | "none";
  active: boolean;
  /** It opens a sheet in place of picking a tool, so while `active` it looks open and never like the tool in use. */
  opensSheet?: boolean;
  onClick(e: ReactMouseEvent<HTMLButtonElement>): void;
  floating?: boolean;
  iconOnly?: boolean;
  /** A button that shows or hides something it names (`controls`), which says so in place of a pressed state. */
  expanded?: boolean;
  controls?: string;
  describedBy?: string;
  /** A menu it opens (Setup, Tools), whose base gives it `aria-haspopup`, `aria-expanded` and its keys, in place of a pressed state. */
  popup?: PopoverHandle;
  /**
   * A menu only Down and Up open, while a press picks the button's own
   * tool: the pair's second button while its tool is not in use, which
   * draws the menu's caret and so says it has one (D-261222-076).
   */
  keysMenu?: PopoverHandle;
  id?: string;
  size?: ButtonSize;
  /** In its top right corner: a caret for a menu it opens, turned up while the menu is open, an up chevron while the options are tucked (5.1, 5.4). */
  mark?: "caret" | "tucked" | null;
  /** The tool it picks, as `data-tool`, by which a Show in a menu finds it again. */
  tool?: string;
  /** The part of the app the tool is, as `data-part` (features/modules/gate.ts partMark), for the parts' e2e probes. */
  part?: ModuleId | null;
  children: ReactNode;
}) {
  const popup = props.popup ?? props.keysMenu;
  const { ref: outer } = props;
  const anchorRef = popup?.anchorProps.ref;
  // A press opens the menu only where it is the button's own action. Open by a key, a press closes it as the anchor's does.
  const onClick = props.popup || props.keysMenu?.open ? popup?.anchorProps.onClick : props.onClick;
  const ref = useCallback(
    (el: HTMLButtonElement | null) => {
      anchorRef?.(el);
      if (typeof outer === "function") return outer(el);
      if (outer) outer.current = el;
      return undefined;
    },
    [outer, anchorRef],
  );
  const expanded = popup ? undefined : props.expanded;
  const name = withKey(props.label, props.keys ?? null);
  const tip = props.tip ?? "native";
  const tooltip = useTooltip(name, { describes: addsWords(name, props.label) });
  const chosen = props.active && !props.opensSheet;
  const open = popup?.open === true || (props.active && props.opensSheet === true);
  const onBoard = toolOnBoard(props.floating === true, chosen);
  return (
    <>
      <button
        ref={ref}
        id={props.id}
        type="button"
        {...onBoard.attrs}
        data-tool={props.tool}
        {...(props.part ? partMark(props.part) : null)}
        data-active={props.active}
        aria-pressed={expanded === undefined && !popup ? props.active : undefined}
        aria-expanded={expanded}
        aria-haspopup={popup?.anchorProps["aria-haspopup"]}
        {...(popup ? { "aria-expanded": popup.anchorProps["aria-expanded"] } : null)}
        aria-controls={popup?.open ? popup.anchorProps["aria-controls"] : props.controls}
        aria-label={props.iconOnly ? props.label : undefined}
        aria-keyshortcuts={props.keys?.aria}
        title={tip === "native" ? name : undefined}
        {...(tip === "shared" ? tooltip.anchor({ "aria-describedby": props.describedBy }) : { "aria-describedby": props.describedBy })}
        onClick={onClick}
        onKeyDown={popup?.anchorProps.onKeyDown}
        style={{
          ...TOOL_BOX,
          borderRadius: theme.radius.md,
          border: `${theme.line.border}px solid ${toolEdge(chosen, props.floating === true, open)}`,
          background: toolGround(chosen, props.floating === true, open),
          color: chosen ? theme.color.accent : theme.color.text,
          cursor: "pointer",
          pointerEvents: "auto",
          ...sizeStyle(props.size),
          ...onBoard.style,
        }}
      >
        {props.children}
        {props.mark ? (
          <span aria-hidden style={{ position: "absolute", top: theme.space(0.5), right: theme.space(0.5), display: "grid" }}>
            <Icon name={props.mark === "tucked" ? "chevronUp" : "caret"} size={theme.icon.sm - 4} style={props.mark === "caret" && popup?.open ? { transform: "rotate(180deg)" } : undefined} />
          </span>
        ) : null}
      </button>
      {tip === "shared" ? tooltip.tip : null}
    </>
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
