import { applyPixelRatio } from "./konvaSetup.ts";
import { isMapTarget, popoverSlot } from "../components/popoverRules.ts";
import type Konva from "konva";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useStore } from "zustand";
import { flushSync } from "react-dom";
import { Layer, Stage } from "react-konva";
import { DEFAULT_SETTINGS, type RoomState, type Scene, type Token } from "#shared/model.ts";
import { holderOf as linkedHolder, linkHolds } from "#shared/rules/attach.ts";
import { playersSee } from "#shared/rules/floors.ts";
import { labelBox } from "#shared/rules/labels.ts";
import { isHex, sceneGrid } from "#shared/rules/grid.ts";
import { drawnSpot } from "#shared/rules/nudge.ts";
import { activeTool, type ToolContext, type ToolDef, type ToolPointer } from "../features/tools.ts";
import { useFeatureChoicesHere } from "../features/modules/Gate.tsx";
import { LabelPaneHost } from "../features/builder/LabelPaneHost.tsx";
import { ReadoutHost } from "../features/builder/heights/ReadoutHost.tsx";
import { measureLabel as measureMapLabel } from "../features/builder/draw.ts";
import { turnToken, useFollowTurn } from "../features/encounter/followTurn.ts";
import { useShowView } from "../features/dm/tableDisplay.ts";
import { requestPan, watchPans } from "../features/encounter/pan.ts";
import { stageCameraSlot } from "../features/scenes/stageCamera.ts";
import { CONTROLLERS, layersOf, type LayerProps } from "../features/layers.ts";
import { WeatherMount } from "../features/weather/WeatherController.tsx";
import { AnimMapHost } from "../features/animmap/AnimMapController.tsx";
import { displayViewKey, viewKey } from "../features/view/store.ts";
import { viewGestureSlot } from "../features/view/choice.ts";
import { useRoomViewChoice } from "../features/view/ViewMenu.tsx";
import { LightPaneHost } from "../features/lights/LightPaneHost.tsx";
import { PinPaneHost } from "../features/pins/PinPaneHost.tsx";
import { TrapPaneHost } from "../features/traps/TrapPaneHost.tsx";
import { DoorPillHost } from "../features/doors/DoorPill.tsx";
import { PlaceMarkerHost } from "../features/placing/PlaceMarker.tsx";
import { clearBox, revealShift, type Box } from "../features/placing/reveal.ts";
import { leaveFollowersBe } from "../features/dm/camera.ts";
import { onHoldPing } from "../features/pings/hold.ts";
import { StopNoteHost } from "../features/movement/StopNote.tsx";
import { SightOverlay } from "../features/vision/SightOverlay.tsx";
import { useDrawnFogTiles, useSightMode } from "../features/vision/stageHooks.ts";
import {
  barShift,
  cameraAt,
  cameraForView,
  clampScale,
  heldCamera,
  keepInView,
  MIN_SCALE,
  NO_INSETS,
  sameCamera,
  sceneMinScale,
  screenToView,
  wheelZoomFactor,
  type Camera,
  type Insets,
  type Point,
  type Rect,
  type Size,
} from "../lib/camera.ts";
import { TOP_DOWN, toView, toWorld, viewBox, type Live, type View } from "../lib/view.ts";
import { zoomWhileIdle } from "./dragZoom.ts";
import { followSecondTaps, SecondTap } from "./secondTap.ts";
import { isAppleDevice } from "../lib/device.ts";
import { pointerTail } from "../lib/pointerWords.ts";
import { fitTarget } from "../lib/fitTarget.ts";
import { revealedMask, type FogMask } from "../lib/fogTiles.ts";
import { CameraGesture, distance, LongPress, mousePans, TAP_SLOP_PX, type Grip } from "../lib/gestures.ts";
import { groupFollowers, tokensByCenter, tokensInBox } from "../lib/group.ts";
import { GROUND, isEcho } from "../lib/doubleTap.ts";
import { ownMoves } from "../lib/ownMoves.ts";
import { displayName, drawsAboveFog, dragAim, footprint, type ViewToken } from "../lib/scene.ts";
import { spendEscape } from "../lib/escape.ts";
import { theme } from "../lib/theme.ts";
import { BoardViewContext, boardPxOf, boardViewsOf, jumpCamera, useBoardPills, useWriteRestView } from "./boardView.ts";
import { useBoardFontEpoch } from "./boardFont.ts";
import { useBoardScale, useBoardText, type TokenText } from "./useBoardText.ts";
import { ownsToken as memberOwns } from "../features/tokens/access.ts";
import { followOps, lastMoveSlot } from "../features/tokens/undoMove.ts";
import type { ClientOp } from "#shared/protocol.ts";
import type { DropPlan } from "../features/movement/drop.ts";
import { altKeyups, deferredDropLands, GROUP_KEEPS, HEX_KEEPS, leadCarries, leadNode as offsetNode, PLACED_TEXT, PLACING_FREELY } from "../features/movement/free.ts";
import { useAimedCatches } from "../features/areas/AreaPreviewLayer.tsx";
import { keptStops } from "../features/measure/ruler.ts";
import { useDragStops } from "../features/movement/stageHooks.ts";
import { carriesText, GET_OFF_TAP, dragLead, dragNamed, drawOrder, drawsInset, groupMembers, holderMiddles, pressLead, reseatText, tokenDrawOrder, type CellBox } from "../features/attach/groups.ts";
import { dragsToken, movesToken, reseats, type AttachViewer, type RightsView } from "../features/attach/rights.ts";
import { chromeZoom, insetsInZoomed, inZoomed, layoutSize, sizeInZoomed, smallUi } from "../features/device/layout.ts";
import { stageMountKey, uiScale, useLowPower, useMapVariant, useUiScale } from "../features/device/settings.ts";
import { mapFocusSlot, spaceMovesMap } from "../pages/mapFocus.ts";
import { groupSpot, localDragSlot } from "../state/localDrags.ts";
import { useRoomScope } from "../state/scope.ts";
import { liveCameraSlot, showGestureCamera, useChromeCamera, type ChromeAt, type ChromeCamera } from "../state/liveCamera.ts";
import { addsToSelection, barDismiss, frontToBack, nextUnderTap } from "../state/selection.ts";
import { sayTool } from "../state/toolbar.ts";
import { hexNudge, stageKeysSlot } from "../state/shortcuts.ts";
import { type RoomView } from "../state/types.ts";
import { sheetOpen as sheetIsOpen, type Opening } from "../state/panels.ts";
import { dockSlot, foldsUnderSheet, sideSheetRoom } from "../pages/fold.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../state/view.ts";
import { dragLineSlot, placeFreelySlot } from "../state/store.ts";
import { droppedIntoFog, intoFogText, refusedDragText, watchDrop } from "./dragNotes.ts";
import { dragCapRefusal, draggedIds, groupMove, type FrameFields } from "./dragFrames.ts";
import type { DragMember, OutgoingDrag } from "../state/socket.ts";
import { settleFollowers } from "./dropSettle.ts";
import { barChrome, barDockSlot, clearAnchor, DOCK_MIN_WIDTH, keepsOpening, restingBar, stripSqueezed, windowCover, type BarSubject } from "./barDock.ts";
import { clearBeforeFloor, clearMap, clearMiddle, drawnSize, frameCamera, readableCell, type Cover } from "./clearMap.ts";
import { firstBoard, firstSight, goesOut, openlyPartys, openlySeen, opensOn, partyElsewhere, type FirstSight, type Opens } from "./firstSight.ts";
import { focusOnToken } from "./firstView.ts";
import { footAnchor, headAnchor } from "./anchors.ts";
import { acrossFirst, afterPress, fitClear, fitScene, fitUnder, holdViewStill, keepFitOnFloor, keptCamera, openFirst, refitAcrossView, refitted, screenHeld, SETTLE_MS, settleNow, type Board, type Fit, type Lent, type Settle } from "./sceneCamera.ts";
import { boardPickFor, boardPickSlot, drawnAt, DrawnHeightsMemo, drawnRing, groundMapOf, liftIn, nudgeStep, pressAt, ringCenter, riseIn, standsFor, tokenBase, viewGround, type BoardPick } from "./boardPick.ts";
import { DRAG_GROUND, liftToDragLayer, returnHome, type Home } from "./dragLayer.ts";
import { dragLeftBoard } from "./dragLeft.ts";
import { emptyTap, putAway } from "./emptyTap.ts";
import { dragBound, dragGround, dragPlan, gripRel } from "./isoDrag.ts";
import { canDragToken, movesOthers } from "./dragRights.ts";
import { fitSlot, openFramed, type GoesOut, type MapNow } from "./fitSlot.ts";
import { countedIn, coversOver, coversSlot, middleInView, type Counted } from "./covers.ts";
import { OwedMove, ZOOM_REST_MS } from "./owedMove.ts";
import type { CanvasPlace } from "../lib/place.ts";
import { forAll, inView, OwnView, type Keep, type MovedBy, type Place, type Worked } from "./ownView.ts";
import { tokenTarget } from "../features/find/findToken.ts";
import { FogShape } from "./FogShape.tsx";
import { FogStripes } from "./FogStripes.tsx";
import { MapLayer, SharedMapImage } from "./layers/MapLayer.tsx";
import { createEasedDrags, RemoteDragClock, RemoteDrags } from "./RemoteDrags.tsx";
import { TreeShownContext } from "./relief/context.ts";
import { IsoBoard } from "./relief/IsoBoard.tsx";
import { useCommitCount, useIsoTestHook } from "./relief/isoTest.ts";
import { usePreview } from "../features/dm/previewContext.ts";
import { previewViewSlot } from "../features/view/choice.ts";
import { placedTextBoxes } from "./textBoxes.ts";
import { GroupActionBar, TokenActionBar } from "./TokenActionBar.tsx";
import { TokenDecor, TokenInteractionContext, TokenNode, type IsoToken, type TokenInteraction } from "./TokenNode.tsx";
import { labelsOf } from "../state/labels.ts";

const EMPTY_TOKENS: Record<string, Token> = {};
const EMPTY_TILES: RoomState["fogTiles"] = {};
const EMPTY_MAP_LABELS: RoomState["labels"] = {};
const NOT_CARRIED: ReadonlySet<string> = new Set();
const NO_TEXT: ReadonlyMap<string, TokenText> = new Map();
const APPLE = isAppleDevice();
const BOARD_LAYERS = layersOf("board");
const OVERLAY_LAYERS = layersOf("overlay");
const UNDER_DECOR_LAYERS = layersOf("underDecor");

/**
 * Holds a drawing tree still while it is hidden, so a camera move renders
 * only the tree on screen (docs/design/design-v1-isometric-view.md ISO-D15). Its
 * last render, the one that hid it, sized its stage 0x0.
 */
const Frozen = memo(
  function Frozen(props: { frozen: boolean; children: ReactNode }) {
    return <>{props.children}</>;
  },
  (prev, next) => prev.frozen && next.frozen,
);

/** What a drag that starts on a token moves (docs/design/design-v1-attach.md 4.2). */
type DragParts = {
  /** The token whose move goes out and whose walk is searched: the pressed one, or the mount a rider's press moves. */
  lead: ViewToken;
  /** The tokens the drop names, the lead first. Empty when it moves nothing. */
  named: ViewToken[];
  /** The named token each moving token goes with, for where it lands. */
  rootOf: Map<string, string>;
  /** Why the drag moves nothing, said as it starts. */
  refusal: string | null;
  /** A player may move the lead only to a new seat on its holder, or within reach of it. */
  reseatOnly: boolean;
};

/**
 * The tokens a ruler starts or stops on, by id joined by spaces: this
 * device's own rulers, the shared ones it receives and the kept ones on the
 * scene. A token placed between squares outlines the box it counts in
 * while one does (docs/design/design-v1-snap-off.md 4), and a string keeps
 * a ruler's every move from rendering the board.
 */
function rulerTokenIds(s: RoomView, sceneId: string): string {
  const ids = new Set<string>();
  for (const r of Object.values(s.ephemeral.rulers)) for (const p of r.points) if (p.tokenId) ids.add(p.tokenId);
  for (const d of Object.values(s.floorView?.drawings ?? {})) {
    if (d && d.kind === "ruler" && d.sceneId === sceneId) for (const p of keptStops(d)) if (p.tokenId) ids.add(p.tokenId);
  }
  return [...ids].sort().join(" ");
}

/**
 * Tells the canvas which tokens this device's aimed area catches
 * (AreaPreviewLayer.tsx useAimedCatches), from one place outside both drawing
 * trees, so a moving aim renders the board only when the set changes.
 */
function AimCatches(props: { layer: LayerProps; onCatches(ids: string): void }): null {
  const ids = useAimedCatches(props.layer);
  const { onCatches } = props;
  useEffect(() => onCatches(ids), [ids, onCatches]);
  return null;
}

function sceneRect(scene: Scene) {
  return { x: 0, y: 0, width: scene.bounds.w, height: scene.bounds.h };
}

/** The highest drawn ground in a rectangle at a zoom, in cells. */
type Lift = Board["lift"];
const NO_LIFT: Lift = () => 0;

/** A camera this app works out takes what goes out for it along, so that no way to set one can leave the ground only the DM knows in there. The app's own moves and the layout's shifts go nowhere. */
type SetCam = { (to: Worked | Camera): void; (to: Worked, by: "opens" | "hand", alone: boolean): void; (to: Worked, by: "hand" | "fits"): void; (to: Camera, by: "layout" | "shows" | undefined): void };

/** A fit's target, null where it is the whole scene, whose size the fit then follows. */
const wholeToNull = (target: Rect, { bounds }: Pick<Scene, "bounds">) => (target.width === bounds.w && target.height === bounds.h ? null : target);

/**
 * The map canvas (design section 14.2): at most four Konva layers.
 *
 * 1. map: background, map image, grid. Never listens.
 * 2. board: the `board` renderers from client/features/layers.ts (builder,
 *    drawings, areas). Mounted only when a feature registers one.
 * 3. tokens: the DM's stripes over hidden ground, which must come first
 *    (FogStripes.tsx), every token that sits below the fog, then other
 *    members' drag previews, so a creature dragged into the dark stays under
 *    the fog.
 * 4. overlay: the fog image, the tokens drawn above it (the party and
 *    exempt tokens, section 13.3), the `underDecor` renderers (the height
 *    pills), every token's chips, labels and plates, then the `overlay`
 *    renderers (rulers, pings, laser, AoE previews).
 *
 * Input: two fingers always move the camera, and so does a mouse drag with
 * the middle or right button, or the left with Space held. One finger goes
 * to the active tool from client/features/tools.ts, and a tool without
 * pointer handlers gets the select behavior below (tap selects, drag a
 * token, drag the map to pan).
 *
 * Nothing animates at rest. React re-renders the layers whose inputs changed
 * and Konva redraws only those. The camera changes at most once per
 * animation frame during a gesture.
 */
export function MapStage(props: {
  scene: Scene;
  fog: boolean;
  role: "dm" | "player";
  /** Whether the selected token's action bar shows. */
  actionBar: boolean;
  /** Screen pixels the Room page's bars cover along each side, which a fitted scene keeps clear of. */
  insets?: Insets;
  /** The same for the panes over the map, which stand on the on-screen keyboard while it is open (pages/Room.tsx `paneInsets`). The map's fit never takes it. */
  paneInsets?: Insets;
  /** A tap on a token or on empty map. `add` adds the token to the selection or takes it out. */
  onSelect(tokenId: string | null, add?: boolean): void;
  onOpenDetails(tokenId: string): void;
  /** Whether the token's panel shows the selection, where the bar's Close hides the bar and keeps the token (state/selection.ts barDismiss). */
  tokenPanelShown?: boolean;
  /** Hides the bar and keeps the token, sending focus to its panel (pages/Room.tsx). */
  onHideBar?(): void;
  /**
   * A table display's camera (features/display): when set, the canvas shows
   * what it gives for the canvas size, again whenever it or the size
   * changes. A display takes no input, so nothing else moves it but the
   * DM's "look here" when `ignoreFocus` is off.
   */
  controlledCamera?: ((viewport: Size) => Camera) | null;
  /** A table display's own Fit the map, which counts the party's tokens where a player's counts their own. All of a floor that the DM shows is this there. */
  ownFit?: ((viewport: Size) => Camera) | null;
  /** The view a table display shows, its own choice (features/display/DisplayRoom.tsx). The room's page leaves it out, and the board shows the room's view choice. */
  view?: View;
  /** Leaves the DM's focus events unfollowed, for a display fitting the map. */
  ignoreFocus?: boolean;
}) {
  const { scene, fog, role, actionBar, onSelect, onOpenDetails } = props;
  const insets = props.insets ?? NO_INSETS;
  const paneInsets = props.paneInsets ?? insets;
  const actions = useRoomActions();
  const ui = useRoomUi();
  const store = useRoomStore();
  const scope = useRoomScope();
  const popovers = scope.get(popoverSlot);
  const youId = useRoomView((s) => s.you?.memberId ?? null);
  const allTokens = useRoomView((s) => s.floorView?.tokens ?? EMPTY_TOKENS);
  const characters = useRoomView((s) => s.floorView?.characters);
  const members = useRoomView((s) => s.floorView?.members);
  const fogTiles = useRoomView((s) => s.floorView?.fogTiles ?? EMPTY_TILES);
  const drawnFogTiles = useDrawnFogTiles(fogTiles, role);
  const sightMode = useSightMode(scene, role);
  const settings = useRoomView((s) => s.floorView?.meta.settings);
  const encounter = useRoomView((s) => s.floorView?.encounter ?? null);
  const followedByPlayers = useRoomView((s) => s.view?.meta.view.follow === true);
  const selectedId = useRoomView((s) => s.local.selectedId);
  const selectedIds = useRoomView((s) => s.local.selectedIds);
  const multi = useRoomView((s) => s.local.multi);
  const toolId = useRoomView((s) => s.local.tool);
  const toolBorrowed = useRoomView((s) => s.local.toolBorrowed === true);
  const focus = useRoomView((s) => s.ephemeral.focus);
  // A tool of a part hidden on this device gives Select, so its gesture ends at once, here or from another window (docs/design/design-v1-features.md 8).
  const featureChoices = useFeatureChoicesHere();
  const tool = activeTool(toolId, role, featureChoices, toolBorrowed);
  const selecting = !tool.pointer;
  /*
   * The view the board shows: the room's view choice (features/view), or a
   * table display's own, Top-down unless this device picks Isometric or
   * follows a scene that suggests it (features/view/store.ts shownView).
   * Isometric's tree mounts the first time it shows and stays (ISO-D15).
   */
  const roomId = useRoomView((s) => s.roomId);
  const roomChoice = useRoomViewChoice();
  // A table display is the board given its own view, whether or not its camera has arrived yet.
  const display = props.view !== undefined;
  const showsView = useShowView(roomId);
  const preview = usePreview() !== null;
  useIsoTestHook(display ? displayViewKey(roomId) : viewKey(roomId), scene.id, preview ? scope.get(previewViewSlot) : null);
  const shown: View = props.view ?? roomChoice.shown;
  const isoShown = shown.kind === "isometric";
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const isoEverRef = useRef(false);
  if (isoShown) isoEverRef.current = true;
  const [isoStage, setIsoStage] = useState<Konva.Stage | null>(null);
  const isoStageRef = useRef(isoStage);
  isoStageRef.current = isoStage;
  /** Other members' drags, eased by one clock for both drawing trees. */
  const [eased] = useState(createEasedDrags);

  const wrapRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<Konva.Stage>(null);
  // Top-down's stage as state too, so the controllers outside both trees attach to the stage on screen once it exists (features/layers.ts ControllerProps).
  const [topStage, setTopStage] = useState<Konva.Stage | null>(null);
  const topStageRef = useCallback((stage: Konva.Stage | null) => {
    stageRef.current = stage;
    setTopStage(stage);
  }, []);
  const [size, setSize] = useState<Size | null>(null);
  /*
   * The camera lives in the room's live camera slot (state/liveCamera.ts,
   * docs/design/design-v1-relief-pan.md 6.2): every path writes it, and `camRef`
   * reads it, so a render mid-pan never hands a press, keepInView or a
   * second finger an older camera. `cam`, the state, is what the board and
   * the controllers render with: in Isometric a pan inside the board's cull
   * step moves the stages through the applier and renders nothing.
   */
  const liveCam = scope.get(liveCameraSlot);
  const [cam, setCamState] = useState<Camera | null>(null);
  const camRef = useMemo(
    () => ({
      get current(): Camera | null {
        return liveCam.camera;
      },
    }),
    [liveCam],
  );
  // The board's clear part once the camera rests, for the holes' pills to judge their slide from without laying out on every pan frame (boardView.ts restViewSlot). A camera set here is no gesture's frame (those go through scheduleCam), so it settles at once.
  const settleRestView = useWriteRestView(size, insets, scene.id);
  const [, sayAgain] = useReducer((n: number) => n + 1, 0);
  /** Shows a camera, a worked-out one with what goes out for it. It stays on this screen unless `by` says who else it is for, and so does a scene opened for this screen `alone`. */
  const setCam = useCallback(
    (to: Worked | Camera, by?: MovedBy, alone?: boolean) => {
      const from = liveCam.camera;
      const c = "cam" in to ? to.cam : to;
      if (by !== "layout") movesRef.current(by, from, to, alone);
      else if (from) {
        const went = ownView.goes(from);
        ownView.shifts(c.x - from.x, c.y - from.y);
        leaveFollowersBe(scope, went, ownView.goes(c));
      }
      jumpCamera(liveCam, settleRestView, setCamState, c);
      // A press can leave this screen as it is and still change what goes out, which the camera layer reads as it renders.
      if (by === "hand" && from && sameCamera(from, c)) sayAgain();
    },
    [scope, liveCam, settleRestView],
  ) as SetCam;
  // The camera the last render took, so a gesture's end sets state once if the applier moved the stages since.
  const renderedCamRef = useRef(cam);
  renderedCamRef.current = cam;
  useCommitCount("map");
  const cameraSceneRef = useRef<string | null>(null);
  /**
   * The last fit, while its camera is still the one on screen. The fitted
   * scene then follows the canvas size, and moves clear of a bar that grew
   * over it (a tool's options appearing or wrapping). A bar that shrank
   * leaves it be, so changing a tool's options never moves the map for
   * nothing. Any other camera move ends all this.
   */
  const fittedRef = useRef<Fit | null>(null);
  /**
   * The shift a fitted map is lent to, for the token bar (sceneCamera.ts
   * Lent). The map still counts as fitted and stands fitted again once the
   * bar is gone, so a tap on a token at one
   * edge never costs the DM the other edge for good (D-261223-271).
   */
  const lentRef = useRef<Lent<Fit> | null>(null);
  /** The fit the map stands on now, lent or not, or null once a hand or a move has changed it. */
  const fitNowUnder = (c: Camera) => fitUnder(c, fittedRef.current, lentRef.current);
  /** Whether the map stands where it was lent to, off its fit. */
  const isLent = (c: Camera) => lentRef.current !== null && fitNowUnder(c) !== null && sameCamera(c, lentRef.current.cam);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  /*
   * A new suggestion or a turn waits for any gesture on the map to end
   * (ISO-D3, features/view/choice.ts viewGestureSlot): a token's drag, and
   * while any pointer is down on the map, a pinch, a pan, a held ruler or a
   * box among them, so the map never turns under a finger.
   */
  const viewGestureRef = useRef({ drag: false, pointers: false });
  const syncGesture = useCallback(() => {
    const g = viewGestureRef.current;
    const active = g.drag || g.pointers;
    const slot = scope.get(viewGestureSlot);
    if (slot.getState().active !== active) slot.setState({ active });
  }, [scope]);
  useLayoutEffect(() => {
    viewGestureRef.current.drag = draggingId !== null;
    syncGesture();
  }, [draggingId, syncGesture]);
  useLayoutEffect(() => () => scope.get(viewGestureSlot).setState({ active: false }), [scope]);
  /** The tokens this device's drag carries, which draw their own decorations so they travel with them. */
  const [carried, setCarried] = useState<ReadonlySet<string>>(NOT_CARRIED);
  /** The camera a gesture asked for, shown on the next animation frame. */
  const pendingCamRef = useRef<Camera | null>(null);
  const frameRef = useRef(0);
  // Low power loads the phone size map on every device (features/device/settings.ts).
  const variant = useMapVariant();
  const lowPower = useLowPower();

  // The canvas fills its box. A rotation or a docked panel resizes it, and the
  // world point at the center stays at the center.
  const sizeRef = useRef<Size | null>(null);
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const next = { width: Math.round(entry.contentRect.width), height: Math.round(entry.contentRect.height) };
      const prev = sizeRef.current;
      if (prev && prev.width === next.width && prev.height === next.height) return;
      sizeRef.current = next;
      const c = pendingCamRef.current ?? camRef.current;
      const fitted = c !== null && fitNowUnder(c) !== null;
      if (prev && c && !fitted) {
        // A move still to be drawn has said whose it is (scheduleCam), and shows before the layout moves it.
        if (pendingCamRef.current) liveCam.write(pendingCamRef.current);
        pendingCamRef.current = null;
        setCam({ ...c, x: c.x + (next.width - prev.width) / 2, y: c.y + (next.height - prev.height) / 2 }, "layout");
      }
      setSize(next);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // The Scenes panel and the grid tool read the camera through this Room's scope.
  useEffect(() => {
    const slot = scope.get(stageCameraSlot);
    const read = () => {
      const c = pendingCamRef.current ?? camRef.current;
      const s = sizeRef.current;
      return c && s ? { camera: { x: c.x, y: c.y, scale: c.scale }, viewport: { width: s.width, height: s.height }, view: shownRef.current } : null;
    };
    slot.read = read;
    return () => {
      if (slot.read === read) slot.read = null;
    };
  }, [scope]);

  /*
   * A new scene starts at its saved view, or fitted to the screen. The
   * camera is seen at once, as the refit's is: the active tool activates
   * again for the new scene in this same commit, before the render that
   * would hand camRef the new camera, and Line up grid centers its box on
   * the view. Read later, the last scene's view put the box off this
   * scene's image.
   */
  const insetsRef = useRef(insets);
  const viewSeenRef = useRef(shown);
  insetsRef.current = insets;
  /** Where the DM last put this map, while the app has it elsewhere by itself. */
  const [ownView] = useState(() => new OwnView());
  const placeRef = useRef<(live: Live) => Place>(null!);
  placeRef.current = (live) => ({ floor: scene.id, live, clear: (window) => fitClear(live.viewport, insetsRef.current, coversRef.current(live.viewport, "drawn", window ? undefined : false), uiScale()), zooms: (zoom, factor) => zoomsRef.current(live.viewport, zoom, factor) });
  /** Tells it that the camera is about to be set from `from`, by whom, and to what. */
  const movesRef = useRef<(by: Exclude<MovedBy, "layout"> | undefined, from: Camera | null, to: Worked | Camera, alone?: boolean) => void>(null!);
  movesRef.current = (by, from, to, alone) => {
    const went = from && ownView.goes(from);
    ownView.moves(by, sceneRef.current.id, from, to, alone);
    if (by === "fits" && went && "cam" in to) leaveFollowersBe(scope, went, ownView.goes(to.cam));
  };
  const floorSeenRef = useRef({ floor: scene.id, shift: store.getState().floorShift?.n });
  // Before the first write of the camera for the new floor, which the camera layer hears at once. Another scene opens below, on a camera of its own.
  useLayoutEffect(() => {
    const seen = floorSeenRef.current;
    const { floorShift: shift, floorView } = store.getState();
    const camera = pendingCamRef.current ?? camRef.current;
    floorSeenRef.current = { floor: scene.id, shift: shift?.n };
    if (seen.floor === scene.id || !camera) return;
    const openly = (id: string) => {
      const token = floorView?.tokens[id];
      return token?.sceneId === scene.id && openlyPartys(floorView!, token);
    };
    ownView.toFloor(scene.id, { floor: seen.floor, camera }, shift && shift.n !== seen.shift ? shift : null, { openly, seen: (id) => openlySeen(floorView, id) });
  }, [scene.id]);
  useLayoutEffect(() => {
    const { opened, floorView } = store.getState();
    // A scene that a press here opened for something the players may not know of takes no other screen along, on whatever view it opens.
    const alone = opened?.sceneId === scene.id && !forAll(opened.to, (id) => openlySeen(floorView, id));
    // A dialog's one-shot frame (fitSlot.ts) is taken on every new scene, so a scene with a saved view also drops one meant for another.
    openFramed(scope.get(fitSlot), {
      size, scene, shown: shownRef, viewSeen: viewSeenRef, cameraScene: cameraSceneRef, pendingCam: pendingCamRef, fitted: fittedRef, cam: camRef, settle: settleRef,
      sceneNow: (id) => store.getState().floorView?.scenes[id],
      onFloor: () => keepFitOnFloor(fittedRef, lentRef, scene.bounds),
      groundKnown: (at, zoom) => groundUnderRef.current(at, zoom, true),
      fit: (frame, back) => (frame || display ? fitScene(boardRef.current(size!), frame) : openFirstRef.current(size!, back ?? undefined)),
      fitMap: (back) => {
        const shows = back.window && barShowsRef.current();
        // Its bars and cards measure themselves after its first frame, as a first view's do.
        settleRef.current = { until: performance.now() + SETTLE_MS, shows, lineUntil: -Infinity, back };
        const covers = coversRef.current(size!, "fresh", shows, back.sheet);
        if (!back.rect) return wholeFitRef.current(size!, covers);
        fitFloorRef.current = null;
        // All of the floor for the others, as the DM's press was, though this screen frames the squares of the floor it was pressed on.
        return { ...fitScene(boardRef.current(size!), wholeToNull(back.rect, scene), covers), whole: true };
      },
      lends: (c) => {
        if (fittedRef.current && barKeepsRef.current()) lend(fittedRef.current, c);
      },
      at: (spot) => keptCamera(size!, insetsRef.current, shownRef.current, spot, scene.bounds),
      setCam: (c, chosen) => setCam(c, chosen ? "hand" : "opens", alone),
      shows: (c) => setCam(c),
    });
  }, [size, scene]);

  /*
   * A turn or a view switch, a tool's Top-down among them (6.4), keeps one
   * world point still on screen, and the zoom (docs/design/design-v1-isometric-view.md
   * 4.2), on this device only: the selected token's ring while it shows in
   * the clear part of the canvas, else the ground a press at that part's
   * middle meets. Each stands at its drawn height in each view. Only this
   * screen turns around a token or raised ground, which players may not
   * know of: the DM's own view goes out turned around its middle on flat
   * ground.
   */
  useLayoutEffect(() => {
    holdViewStill({
      shown, viewSeen: viewSeenRef, pendingCam: pendingCamRef, cam: camRef, size: sizeRef, fitted: fittedRef, insets: insetsRef.current,
      pick: (view, camera, s) =>
        boardPickFor({ room: store.getState().floorView, scene: sceneRef.current, role, fog: fogRef.current.on, view, camera, lowPower: lowPowerRef.current, canvasHeight: s.height }, heightsMemoRef.current),
      selected: () => tokensByIdRef.current.get(store.getState().local.selectedId ?? ""),
      stands: (pick, selected) => standsFor(pick, aboveFogRef.current)(selected),
      refit: (before, held, leaving, now) => {
        const f = fittedRef.current;
        const current = sceneRef.current;
        const s = sizeRef.current;
        const box = f?.target ?? sceneRect(current);
        // A lent map fits anew in the other view, and what it was lent to asks again.
        const lent = isLent(before);
        if (s && f?.first && fitNowUnder(before)) {
          if (lent) askAgainRef.current();
          const token = now.selected ? tokensByIdRef.current.get(store.getState().local.selectedId ?? "") : undefined;
          return acrossFirst({ ...f, first: f.first }, firstBoardRef.current(s), token ? focusOnToken(token) : null, now.turn && !lent ? held : null);
        }
        if (s && f && lent) {
          askAgainRef.current();
          return fitScene(boardRef.current(s), f.target, f.covers);
        }
        return refitAcrossView({
          before, leaving, fitted: f, size: s,
          held: s && f ? inView({ camera: f.out, viewport: s, view: now.from }, insetsRef.current, shownRef.current).camera : held,
          clear: s ? fitClear(s, insetsRef.current, f?.covers ?? [], uiScale()) : insetsRef.current,
          box: (scale) => viewBox(shownRef.current, box, liftRef.current(box, scale, true)),
          fit: () => fitScene(boardRef.current(s!), f!.target, f!.covers),
        });
      },
      turns: (was, to, held) => {
        const viewport = sizeRef.current;
        const refit = "cam" in to;
        // A fit first, since one worked out anew ends what kept the others from the DM's middle, and a turn that keeps the camera starts it.
        if (refit) setCam(to, "fits");
        if (viewport) ownView.turns(placeRef.current({ ...was, viewport }), shown, refit, sameCamera(refit ? to.cam : to, held) ? held : undefined);
        if (!refit) setCam(to);
      },
    });
  }, [shown]);

  /*
   * The token action bar as a cover of the map, in screen pixels
   * (canvas/barDock.ts windowCover), for Fit, Find and the pans that bring a
   * token into view. A bar counts by the box it published: an upright
   * phone's strip, or its expanded bar, covers the map's foot from its top
   * (docs/design/design-v1-bar-compact.md 4). `opening` also counts a bar the change that asked for the move
   * is about to show, as a tracker row's tap does: its box does not exist
   * yet, so it rests at its spot with the height it last had. `fresh`
   * places it anew for the canvas as it is now, as a refit after a
   * rotation needs, since the box it published was for the old size, and
   * `shows` then says whether the bar showed when the size changed.
   */
  const barShowsRef = useRef<() => boolean>(() => false);
  barShowsRef.current = () => {
    // Whether the bar shows follows the room's state at once, ahead of the render that draws or removes it.
    const local = store.getState().local;
    const full = scope.get(dockSlot).getState().sheetFull;
    const layout = layoutSize(window, uiScale());
    const sideRoom = sideSheetRoom(layout, scope.get(barDockSlot).getState().chrome);
    return local.actionBar && local.selectedId !== null && !activeTool(local.tool, role, featureChoices, local.toolBorrowed === true).pointer && !foldsUnderSheet({ ...layout, sheetOpen: sheetIsOpen(local), full, sideRoom });
  };
  const windowRef = useRef<(viewport: Size, source: "drawn" | "opening" | "fresh", shows?: boolean) => Cover | null>(() => null);
  windowRef.current = (viewport, source, shows = barShowsRef.current()) => {
    const dock = scope.get(barDockSlot).getState();
    const z = uiScale();
    const layout = layoutSize(window, z);
    if (!shows) return null;
    const resting = () => {
      const chrome = barChrome(dock);
      const zoomed = sizeInZoomed(viewport, z);
      // A roll card that folds for a held strip leaves the strip on the toolbar (barDock.ts stripSqueezed).
      const restFoot = stripSqueezed({ viewport: zoomed, chrome, foot: dock.foot, held: dock.heldMode === "span" }) ? 0 : dock.foot;
      return restingBar({ layout, viewport: zoomed, chrome, spot: dock.spot, height: dock.lastHeight, foot: dock.foot, column: dock.column, width: dock.defaultWidth, size: dock.size, resizable: dock.finePointer, heldMode: dock.heldMode, cardAt: dock.cardAt, restFoot, ways: dock.stripWays, state: dock.expanded ? "expanded" : "rest", expandedHeight: dock.expandedHeight });
    };
    const bar = source === "fresh" ? resting() : dock.bar ? dock.bar : source === "opening" ? resting() : null;
    if (!bar) return null;
    const box = { left: bar.box.left * z, top: bar.box.top * z, width: bar.box.width * z, height: bar.box.height * z };
    return windowCover({ box, laneLeft: bar.laneLeft * z, freeRight: bar.freeRight * z, mode: bar.mode, resizes: bar.resizes === true }, z);
  };
  // Everything over the map, for the clear map (canvas/clearMap.ts), with a sheet or the alerts over the whole screen as one cover that fills it.
  const fills = useStore(scope.get(dockSlot), (d) => d.sheetFull);
  const alertsFill = useStore(scope.get(barDockSlot), (d) => d.alertsOverlay);
  const coversRef = useRef<(viewport: Size, source: "drawn" | "opening" | "fresh", shows?: boolean, sheet?: boolean) => Cover[]>(() => []);
  coversRef.current = (viewport, source, shows, sheet) => {
    if (scope.get(dockSlot).getState().sheetFull || scope.get(barDockSlot).getState().alertsOverlay) return [{ box: { left: 0, top: 0, ...viewport }, edge: null, fills: true }];
    return coversOver(wrapRef.current, scope.get(coversSlot), windowRef.current(viewport, source, shows), sheet);
  };
  /** What the bars and the token window or strip alone leave of the map, for the bounds of a pan and the map panes' own anchors. */
  const besideWindow = (viewport: Size, source: "drawn" | "opening"): Insets => {
    const bar = windowRef.current(viewport, source);
    return bar ? clearBeforeFloor(viewport, insetsRef.current, [bar], uiScale()) : insetsRef.current;
  };
  const besideWindowRef = useRef(besideWindow);
  besideWindowRef.current = besideWindow;

  /*
   * The fitted map follows the canvas and the bars over it. A new size or
   * interface size, a rotation say, also measures every cover anew, with
   * the token bar placed afresh: the covers the fit kept were for the old
   * layout, and could now take the whole screen, as an upright phone's
   * sheet that stands at the right once turned. The new layout's measures
   * arrive over the next frames, after this canvas's own: Room's bars, the
   * turn band that may move between the top bar and its own row, the alerts
   * column's cards. So for a moment after such a change (`settle`) every
   * one of them fits the map again against the covers as they stand,
   * whether or not the bar has opened or closed since, which never moves a
   * fitted map. Once the moment is over, or the viewer moved the camera,
   * the fit keeps the covers it had. A scene that opens on its first view
   * settles in the same way, since its bars and cards measure themselves
   * after its first frame (canvas/sceneCamera.ts Settle).
   */
  const settleRef = useRef<Settle | null>(null);
  const refitRef = useRef(() => {});
  /**
   * A change of the bars under a held pointer refits as the last one lifts,
   * if the map still stands on its fit then, since a map that moved under a
   * finger would throw off its tap or its drag. A moment still settling is
   * held with it, and starts over at the lift.
   */
  const refitWaits = useRef(false);
  refitRef.current = () => {
    if (owed.pressed) {
      refitWaits.current = true;
      const running = settleRef.current;
      const now = performance.now();
      if (running && now <= running.until) settleRef.current = { ...running, until: Infinity, lineUntil: now <= running.lineUntil ? Infinity : running.lineUntil };
      return;
    }
    if (openAnewRef.current(arrivedRef.current)) return;
    const s = sizeRef.current;
    const current = sceneRef.current;
    const live = pendingCamRef.current ?? camRef.current;
    const fitted = live && fitNowUnder(live);
    if (!s || !fitted || cameraSceneRef.current !== current.id) return;
    const c = fitted.cam;
    const lent = isLent(live);
    const now = performance.now();
    const board = (fitted.first ? firstBoardRef : boardRef).current(s);
    settleRef.current = settleNow(fitted, board, settleRef.current, now, barShowsRef.current);
    const next = refitted(fitted, board, settleRef.current, now, (shows) => coversRef.current(s, "fresh", shows, settleRef.current?.back?.sheet));
    if (!next) return;
    fittedRef.current = next;
    // One that only this screen's own ground asks for leaves what goes out as it was.
    const outStays = next.out === fitted.out;
    if (sameCamera(next.cam, c)) {
      if (lent) lentRef.current = { fit: next, cam: live };
      else if (!outStays) movesRef.current("fits", live, next);
      return;
    }
    if (lent) askAgainRef.current();
    // Written at once, so a second measure in the same frame still finds the camera it fitted.
    setCam(next, "fits");
  };
  const { top, right, bottom, left } = insets;
  const { w, h } = scene.bounds;
  const refitSceneRef = useRef(scene.id);
  useLayoutEffect(() => {
    // A floor just switched to keeps the camera whatever its ground or its size (openSceneCamera), and a scene just opened is fitted already.
    if (refitSceneRef.current === scene.id) refitRef.current();
    refitSceneRef.current = scene.id;
  }, [size, scene.id, w, h, top, right, bottom, left]);
  /*
   * The map the panes are placed in, which goes with the camera: a pane drawn
   * in a map that has just changed by the camera of before would stand for a
   * moment where it never does, and the turn card would make way for it there
   * (features/encounter/FightAlerts.tsx). So both reach it in one render, after
   * the fit right above.
   */
  const [paneMap, setPaneMap] = useState({ size, insets: paneInsets });
  useLayoutEffect(() => setPaneMap({ size, insets: paneInsets }), [size, paneInsets]);
  // The first press anywhere ends the opening's moment.
  useEffect(() => {
    const onPress = () => {
      settleRef.current = afterPress(settleRef.current);
    };
    window.addEventListener("pointerdown", onPress, true);
    window.addEventListener("keydown", onPress, true);
    return () => {
      window.removeEventListener("pointerdown", onPress, true);
      window.removeEventListener("keydown", onPress, true);
    };
  }, []);
  // The screen can say it has turned after the canvas took its new size, and nothing else may ask for the refit then.
  useEffect(() => {
    const orientation = (window.screen as { orientation?: ScreenOrientation }).orientation;
    const onTurn = () => refitRef.current();
    orientation?.addEventListener("change", onTurn);
    return () => orientation?.removeEventListener("change", onTurn);
  }, []);
  useEffect(
    () =>
      scope.get(barDockSlot).subscribe((now, before) => {
        if (now.chrome === before.chrome && now.column === before.column && now.bar === before.bar && now.foot === before.foot) return;
        if (settleRef.current && performance.now() <= settleRef.current.until) refitRef.current();
      }),
    [scope],
  );

  // How far out this scene zooms (camera.ts sceneMinScale), for the pinch and the wheel: by the box a fit frames, in Isometric the diamond's (4.2).
  const farthestOver = (viewport: Size, lift: number) => {
    const box = viewBox(shownRef.current, sceneRect(sceneRef.current), Math.max(0, lift));
    return sceneMinScale(viewport, { w: box.width, h: box.height });
  };
  const farthest = (viewport: Size, known?: boolean) => farthestOver(viewport, liftRef.current(sceneRect(sceneRef.current), farthestOver(viewport, 0), known));
  useEffect(() => {
    if (size) gestureRef.current.minScale = farthest(size);
  }, [size, scene, shown, lowPower]);
  /** How a hand's factor zooms the maps that follow this one (ownView.ts Place). */
  const zoomsRef = useRef<(viewport: Size, zoom: number, factor: number) => number>(null!);
  zoomsRef.current = (viewport, zoom, factor) => {
    // Raised ground only ever lets a map go further out, so the players' is read once the zoom is past the end it has without any.
    const least = factor === 1 || zoom * factor >= farthestOver(viewport, 0) ? MIN_SCALE : farthest(viewport, true);
    return clampScale(zoom * factor, Math.min(least, zoom));
  };
  /** Tells what goes out of a DM's map (ownView.ts) that a hand is about to take it from `from` to `to`, and says whether that moves this map or theirs. */
  const gripsRef = useRef<(from: Camera, to: Camera, grip: Grip, viewport: Size, keep: Keep) => boolean>(null!);
  gripsRef.current = (from, to, grip, viewport, keep) => ownView.grips(placeRef.current({ camera: from, viewport, view: shownRef.current }), to, grip, keep, nobodyRef.current);
  useEffect(() => {
    // Without a creature of the party's the others see the whole map until a hand moves this one, and from there on what lies in its middle at a readable zoom, as here.
    const first = (at: Size) => firstFitRef.current(at, firstSightRef.current(true), coversRef.current(at, "fresh", false, comesBack()?.sheet)).cam;
    if (role === "dm") gestureRef.current.others = (camera) => ownView.theirs(placeRef.current({ camera, viewport: sizeRef.current!, view: shownRef.current }), () => first(sizeRef.current!));
  }, [ownView, role]);

  /*
   * The moves of the map the app makes for the viewer: Find my token, a row
   * of the Outliner or the tracker, the turn, the DM's Look here. Each is
   * worked out as it runs, in the map nothing covers then
   * (canvas/clearMap.ts), and one that finds a sheet or the alerts over the
   * whole screen waits for them to go (canvas/owedMove.ts).
   */
  const [owed] = useState(() => new OwedMove<MapNow>());
  const mapNowRef = useRef<() => MapNow | null>(() => null);
  mapNowRef.current = () => {
    const viewport = sizeRef.current;
    const c = camRef.current;
    // A pan or zoom of the viewer's own draws first, and then settles what is owed (scheduleCam).
    if (!viewport || !c || pendingCamRef.current) return null;
    const bars = insetsRef.current;
    const covers = coversRef.current(viewport, "opening");
    const clear = clearMap(viewport, bars, covers, uiScale());
    if (clear === "wait") return null;
    const clearFor = (shows: Size) => {
      const part = clearMap(viewport, bars, covers, uiScale(), shows);
      return part === "wait" ? clear : part;
    };
    return { viewport, bars, clear, clearFor, ui: uiScale(), pick: pickOfRef.current(c), token: (id) => tokensByIdRef.current.get(id) };
  };
  const runOwed = useCallback(() => owed.run(sceneRef.current.id, () => mapNowRef.current()), [owed]);
  const owedFrame = useRef(0);
  /** Runs what is owed before the next paint: by then React has committed the press that asked, and the parts it opened or closed have measured themselves. */
  const settleOwed = useCallback(() => {
    if (owedFrame.current) return;
    owedFrame.current = requestAnimationFrame(() => {
      owedFrame.current = 0;
      flushSync(runOwed);
    });
  }, [runOwed]);
  useEffect(
    () => () => {
      cancelAnimationFrame(owedFrame.current);
      owedFrame.current = 0;
    },
    [],
  );
  const owe = useCallback(
    (sceneId: string, run: (now: MapNow) => void, endsAtPress = false) => {
      owed.ask({ sceneId, run, endsAtPress });
      settleOwed();
    },
    [owed, settleOwed],
  );
  /** Shows a camera no fit asked for, so the bars changing never move it back. On this screen alone unless it was worked out for the others too, and there `clears` says that it keeps what the viewer had in view, clear of what opened over it. */
  const moveTo = useCallback((next: Worked | Camera, clears = false) => {
    fittedRef.current = null;
    if ("cam" in next) setCam(next, "hand");
    else setCam(next, clears ? undefined : "shows");
  }, []);
  /**
   * A press's move by what a token or a part of the map shows as: worked out
   * for this screen, and where that goes out, on the ground every player
   * knows and from what the others have. `stays` says that they show it.
   */
  const workOut = useCallback((now: MapNow, camera: (now: MapNow) => Camera | null): (Worked & { stays: boolean }) | null => {
    const cam = camera(now);
    if (!cam) return null;
    if (role !== "dm") return { cam, out: cam, stays: false };
    const place = placeRef.current({ camera: now.pick.camera, viewport: now.viewport, view: shownRef.current });
    const { floor, unmoved } = ownView.read(place);
    // A map nobody has moved can stand at what only the DM knows of, and goes out as a view worked out for the others.
    const from = ownView.theirs(place, () => firstSentRef.current(now.viewport).cam);
    const out = camera({ ...now, pick: pickOfRef.current(from, true) });
    // On another floor they do not show it, and what they were sent of an unmoved map is not held here.
    return out && { cam, out, stays: out === from && !unmoved && floor === sceneRef.current.id };
  }, [role]);
  /**
   * Shows what a press asked for. The others come along where every player
   * sees that (`openly`), and hear nothing of the press where one may not. One
   * that leaves the DM's own map as it is takes them nowhere: that map can
   * stand at a creature it was brought to by itself, which they know nothing of.
   */
  const press = useCallback((now: MapNow, camera: (now: MapNow) => Camera | null, openly: boolean) => {
    const next = openly ? workOut(now, camera) : null;
    const cam = next ? next.cam : camera(now);
    const from = now.pick.camera;
    if (!cam || cam === from || (role === "dm" && heldCamera(cam, from))) return;
    moveTo(!next || next.stays ? cam : next);
  }, [role, workOut, moveTo]);
  /** Lends the fitted map at `cam`, or takes it back where that is the fit itself. */
  const lend = useCallback((fit: Fit, cam: Camera) => {
    lentRef.current = sameCamera(cam, fit.cam) ? null : { fit, cam };
    if (camRef.current && !sameCamera(cam, camRef.current)) setCam(cam);
  }, []);
  /** Fit the map, for the top bar's button and for all of a floor that the DM shows: the whole scene, or for a player under fog what they know of it (lib/fitTarget.ts). */
  const fitMap = useCallback((viewport: Size) => {
    fittedRef.current = wholeFitRef.current(viewport, coversRef.current(viewport, "opening"));
    pendingCamRef.current = null;
    setCam(fittedRef.current, "hand");
  }, []);
  const screenFilled = fills || alertsFill;
  useEffect(() => {
    if (!screenFilled) settleOwed();
  }, [screenFilled, settleOwed]);
  useEffect(() => owed.shows(scene.id), [owed, scene.id]);

  // The top bar's "Fit map" button (fitSlot.ts, lib/fitTarget.ts). Its fit
  // keeps clear of the bars and of what stands over the map, and follows
  // the bars like a scene's first fit.
  useEffect(() => {
    const slot = scope.get(fitSlot);
    const fit = () => {
      owed.ask({ sceneId: sceneRef.current.id, run: ({ viewport }) => fitMap(viewport) });
      runOwed();
    };
    // "Find my token" and the Outliner's rows (features/find/findToken.ts).
    // A plain camera rather than a fit, so the bars changing never move it back.
    const show: NonNullable<typeof slot.show> = (sceneId, camera, openly) =>
      owe(sceneId, (now) => {
        const { floorView } = store.getState();
        if (floorView) press(now, (at) => camera(at, floorView), openly?.(floorView) === true);
      });
    const clear = () => {
      const s = sizeRef.current;
      return s ? fitClear(s, insetsRef.current, coversRef.current(s, "drawn"), uiScale()) : insetsRef.current;
    };
    slot.fit = fit;
    slot.show = show;
    slot.clear = clear;
    return () => {
      if (slot.fit === fit) slot.fit = null;
      if (slot.show === show) slot.show = null;
      if (slot.clear === clear) slot.clear = null;
    };
  }, [scope, store, role, owed, runOwed, owe, press, fitMap]);

  /*
   * A DM's "look here" (design 7.6). The store records one only for
   * players, with the mark of the last one followed beside it, so a canvas
   * that mounts again after a scene change or a pause repeats none, and one
   * that came before the canvas had a size is still followed. The DM's spot
   * lands in the middle of this player's own clear map. All of a floor
   * (WHOLE_FLOOR) is this screen's own Fit the map: a whole scene that is
   * mostly dark would leave a phone nothing it can read, and the fit goes
   * by nothing but what this screen shows already.
   */
  const { ownFit } = props;
  const ignoreFocus = props.ignoreFocus === true;
  useEffect(() => {
    if (!focus || !size || focus.id <= (store.getState().followedFocus ?? 0)) return;
    ui.followFocus(focus.id);
    if (ignoreFocus) return;
    owed.ask({
      sceneId: scene.id,
      run: ({ viewport, clearFor, ui: z }) => {
        if (focus.zoom >= MIN_SCALE) moveTo(cameraForView(viewport, toView(shownRef.current, focus, groundUnderRef.current(focus, focus.zoom)), focus.zoom, clearFor(readableCell(z))));
        else if (ownFit) moveTo(ownFit(viewport));
        else fitMap(viewport);
      },
    });
    runOwed();
  }, [focus, size, ignoreFocus, scene.id, store, ui, owed, runOwed, moveTo, fitMap, ownFit]);

  // A table display's camera mode, after the scene's own first camera so it wins.
  const controlled = props.controlledCamera ?? null;
  useLayoutEffect(() => {
    if (!controlled || !size) return;
    fittedRef.current = null;
    pendingCamRef.current = null;
    setCam(controlled(size));
  }, [controlled, size, scene.id]);

  /*
   * An upright phone's strip or expanded bar moves the map once to clear
   * its token (barDock.ts clearShift). `shiftAt` gives the move in the
   * chrome's pixels for a map that stands that far down from where it does
   * now. It goes through the camera's bounds with the bar's cover, as a pan
   * from the camera as it stands (lib/camera.ts barShift, review
   * BAR-ASTRA-07). A pan whose frame is still pending is the viewer's, and
   * the move gives way to it (docs/design/design-v1-bar-compact.md 3.6), as
   * it does to a finger on the map (owedMove.ts). A fitted map is only lent,
   * counted from the fit, except after a drop, which moves nothing back.
   */
  const shiftForBar = useCallback((shiftAt: (down: number) => number, dropped: boolean) => {
    if (owed.pressed) {
      if (!owed.owed) owe(sceneRef.current.id, () => shiftForBar(shiftAt, dropped), true);
      return;
    }
    const s = sizeRef.current;
    const c = camRef.current;
    if (!s || !c || pendingCamRef.current) return;
    const fit = fitNowUnder(c);
    const from = fit && !dropped ? fit.cam : c;
    const dy = shiftAt((from.y - c.y) / uiScale());
    const next = dy === 0 ? from : barShift(from, dy * uiScale(), s, sceneRef.current.bounds, besideWindowRef.current(s, "drawn"), groundMapOf(shownRef.current));
    if (fit) lend(fit, next);
    else if (next !== c) setCam(next);
  }, [owed, owe, lend]);

  /*
   * A tap or Actions that opens the token window on every other layout: the
   * shortest pan that keeps the token and a cell round it clear of the
   * window. A move already owed, such as Find my token's, brings the token
   * clear itself. On a fitted map the pan is only lent, counted from the
   * fit whatever the last window took, and Multi-select, whose next tokens
   * can be anywhere, takes none.
   */
  const clearWindow = useCallback(
    (tokenId: string) => {
      if (owed.owed) return;
      owe(sceneRef.current.id, ({ viewport, clearFor, pick, token }) => {
        const t = token(tokenId);
        if (!t) return;
        const { bounds } = sceneRef.current;
        const fit = fitNowUnder(pick.camera);
        const from = fit ? fit.cam : pick.camera;
        const target = tokenTarget(pickOfRef.current(from), t, bounds);
        const clear = clearFor(drawnSize(target, from.scale));
        const shifted = fit && multiRef.current ? from : frameCamera(viewport, clear, target, from, "shift");
        const next = shifted === from ? from : keepInView(shifted, viewport, bounds, clear, 64, from, groundMapOf(shownRef.current));
        if (fit) lend(fit, next);
        else if (next !== from) moveTo(next, true);
      }, true);
    },
    [owed, owe, moveTo, lend],
  );

  // A tracker row, the party bar, a companion's row and the turn show their token, and a map pane standing as a bottom sheet asks for what it edits at a point of its own (features/encounter/pan.ts).
  useEffect(
    () =>
      watchPans(scope, (p) =>
        owe(p.sceneId, (now) => {
          const { viewport, bars, clearFor, pick, token } = now;
          if (p.how === "anchor") {
            const c = pick.camera;
            const at = clearAnchor({ x: viewport.width * p.anchor.x, y: viewport.height * p.anchor.y }, viewport, bars, besideWindowRef.current(viewport, "opening"));
            moveTo(cameraAt(at, toView(shownRef.current, p, groundUnderRef.current(p, c.scale)), c.scale));
            return;
          }
          const t = token(p.tokenId);
          if (!t) return;
          const frame = ({ pick: at }: MapNow) => {
            const target = tokenTarget(at, t, sceneRef.current.bounds);
            return frameCamera(viewport, clearFor(drawnSize(target, at.camera.scale)), target, at.camera, "showIfHidden");
          };
          press(now, frame, p.by === "hand" && openlySeen(store.getState().floorView, t.id));
        }),
      ),
    [scope, store, owe, moveTo, press],
  );

  /*
   * A lent map stands fitted again in the frame that what it was lent to
   * goes, and as Multi-select starts beside a token window, whose viewer
   * needs to see the other tokens. An upright phone's strip stays over the
   * map's foot meanwhile, so there the map holds still (D-261024-22): moved
   * back, it would put the tokens to tap next under the strip. A drag hides the
   * token bar and keeps it, and one that ends the selection some other way
   * leaves the map lent, so no drag or drop gives anything back. A hand on
   * the map comes first (owedMove.ts).
   */
  const barStands = actionBar && selecting && selectedId !== null;
  const barKeepsRef = useRef<() => boolean>(() => false);
  barKeepsRef.current = () => barStands && (!multi || scope.get(barDockSlot).getState().heldMode === "span");
  useLayoutEffect(() => {
    if (!lentRef.current || barKeepsRef.current() || owed.owed || dragRef.current) return;
    owe(scene.id, ({ pick }) => {
      const fit = fitNowUnder(pick.camera);
      if (fit && !barKeepsRef.current()) lend(fit, fit.cam);
    });
  }, [barStands, multi, scene.id, owed, owe, lend]);
  /** Has the bar ask for its room again, once the fit under a lent map has changed. */
  const askAgainRef = useRef(() => {});
  askAgainRef.current = () => {
    if (barKeepsRef.current() && selectedId !== null) scope.get(barDockSlot).setState({ clearRequest: { tokenId: selectedId } });
  };

  // The DM's camera follows the turn when this device asks for it (followTurn.ts).
  // It moves when the turn changes or the setting is turned on, never on a
  // mere re-render, so the DM can still pan away during a turn.
  const followTurn = useFollowTurn() && role === "dm";
  const activeEntryId = encounter?.activeEntryId ?? null;
  const followedRef = useRef<{ entryId: string | null; on: boolean }>({ entryId: activeEntryId, on: followTurn });
  useEffect(() => {
    const prev = followedRef.current;
    followedRef.current = { entryId: activeEntryId, on: followTurn };
    if (!followTurn || (prev.on && prev.entryId === activeEntryId)) return;
    const acting = turnToken(store.getState().floorView?.encounter, store.getState().floorView?.tokens ?? {}, scene.id);
    if (acting) requestPan(scope, { sceneId: scene.id, how: "showIfHidden", tokenId: acting });
  }, [activeEntryId, followTurn, scene.id, scope, store]);

  const tokens = useMemo(() => {
    const list = Object.values(allTokens).filter((t): t is ViewToken => !!t && t.sceneId === scene.id);
    // Objects (doors, chests, markers) under creatures, a larger token under a smaller one, then by id (tokenDrawOrder).
    list.sort(tokenDrawOrder);
    // A carried token draws right after its holder, whatever its layer, so a torch shows on the hand holding it (docs/design/design-v1-attach.md 4.4).
    return drawOrder(list, allTokens);
  }, [allTokens, scene.id]);
  const tokensById = useMemo(() => new Map(tokens.map((t) => [t.id, t])), [tokens]);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  // Place freely once is for the next drag of its token: a tool change, a selection change or a scene change ends it (docs/design/design-v1-snap-off.md 4).
  const selectionKey = selectedIds.join(" ");
  useEffect(
    () => () => {
      const placing = scope.get(placeFreelySlot);
      if (placing.getState().tokenId !== null) placing.setState({ tokenId: null });
    },
    [scope, toolId, scene.id, selectionKey],
  );
  // Where each carried token leaves a press to a holder under it (groups.ts holderMiddles), the same boxes kept while they are the same, so the token's node renders only when they change.
  const holesRef = useRef(new Map<string, readonly CellBox[]>());
  const holes = useMemo(() => {
    const next = new Map<string, readonly CellBox[]>();
    const same = (a: CellBox, b: CellBox) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
    for (const t of tokens) {
      const boxes = holderMiddles(sceneGrid(scene), allTokens, t);
      if (boxes.length === 0) continue;
      const kept = holesRef.current.get(t.id);
      next.set(t.id, kept && kept.length === boxes.length && kept.every((b, i) => same(b, boxes[i]!)) ? kept : boxes);
    }
    holesRef.current = next;
    return next;
  }, [tokens, allTokens, scene.gridShape]);

  // A selected token that was deleted, or left this scene, drops out of the selection.
  useEffect(() => ui.keepSelected((id) => tokensById.has(id)), [tokensById, ui]);

  /*
   * An opening's intent (state/panels.ts LocalUi `opening`) is judged once,
   * at the commit after it, so the calls of one handler count together:
   * where the bar now shows a new token (barDock.ts keepsOpening), the
   * strip clears it once (docs/design/design-v1-bar-compact.md 3.6, review
   * BAR-ASTRA-09). Any other is dropped, never to replay. One found as
   * Stage mounts, as after a blackout, counts as judged.
   */
  const opening = useRoomView((s) => s.local.opening);
  const shownGroup = selectedIds.filter((id) => tokensById.has(id)).length;
  const barSubject: BarSubject = actionBar && selecting && draggingId === null && selectedId !== null && tokensById.has(selectedId) ? (shownGroup >= 2 ? "group" : selectedId) : null;
  const judged = useRef<{ opening: Opening | null; subject: BarSubject }>({ opening, subject: null });
  useLayoutEffect(() => {
    const was = judged.current;
    if (opening !== was.opening && opening !== null && barSubject !== null && selectedId !== null && keepsOpening(was.subject, barSubject, opening.gather)) {
      scope.get(barDockSlot).setState({ clearRequest: { tokenId: selectedId } });
    }
    judged.current = { opening, subject: barSubject };
  });
  /*
   * A close ends the bar's expanded state and any request (5.3): a let-go,
   * a hide and a switch away from Select, though not a drag, which keeps
   * the bar open while it hides. The held strip goes as the selection is
   * let go, the screen turns between upright and on its side, or the
   * interface size changes (2, review BC-OPUS-33).
   */
  const barOpen = actionBar && selecting && selectedId !== null;
  useLayoutEffect(() => {
    const dock = scope.get(barDockSlot);
    const d = dock.getState();
    if (d.barOpen !== barOpen) dock.setState({ barOpen });
    if (barOpen) return;
    if (d.expanded || d.expandedHeight !== null || d.expandedFor !== null || d.clearRequest !== null) dock.setState({ expanded: false, expandedHeight: null, expandedFor: null, clearRequest: null });
  }, [barOpen, scope]);
  useLayoutEffect(() => () => scope.get(barDockSlot).setState({ barOpen: false }), [scope]);
  const shapeRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    const layout = layoutSize(window, zoom);
    const shape = `${layout.width < DOCK_MIN_WIDTH && layout.width <= layout.height}:${zoom}`;
    const turned = shapeRef.current !== null && shapeRef.current !== shape;
    shapeRef.current = shape;
    const dock = scope.get(barDockSlot);
    if ((turned || selectedIds.length === 0) && dock.getState().heldMode !== null) dock.setState({ heldMode: null });
  });

  const scale = cam?.scale ?? 1;

  const activeTokenId = useMemo(() => {
    const entry = encounter?.entries.find((e) => e.id === encounter.activeEntryId);
    return entry?.tokenId ?? null;
  }, [encounter]);

  // The server's movement rule read from this member's projection (dragRights.ts), so a drag offered here is one it takes.
  const ownsToken = useCallback((t: ViewToken) => memberOwns(characters && { characters }, youId, t), [youId, characters]);

  // Every token's marks and label for the zoom, laid out together (useBoardText.ts).
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  // The selected token's plate shows its whole name on the map, since the action bar's header keeps two lines of it (docs/design/design-v1-bar-dock.md section 6).
  const plateIds = useMemo(() => new Set([hoveredId, selectedId].filter((id): id is string => id !== null)), [hoveredId, selectedId]);
  const pills = useBoardPills();
  // The DM's labels on the map, as this viewer's projection holds them: token labels keep off them, measured as the builder draws them.
  const allMapLabels = useRoomView((s) => s.floorView?.labels ?? EMPTY_MAP_LABELS);
  // The bars and panes over the map take this device's interface size. The board's own text and marks follow the size in force (lib/boardScale.ts), which useBoardText reads for itself.
  const zoom = useUiScale();
  const boardTextScale = useBoardScale();
  // The interface font arriving lays the labels out again, since widths measured before it are the fallback's (boardFont.ts).
  const fontEpoch = useBoardFontEpoch();
  const mapLabels = useMemo(
    () => Object.values(allMapLabels).flatMap((l) => (l && l.sceneId === scene.id ? [labelBox(l, measureMapLabel)] : [])),
    [allMapLabels, scene.id, fontEpoch],
  );
  const movesAny = useCallback((t: ViewToken) => movesOthers(t, settings, youId), [settings, youId]);
  // The lock shows where it is the only thing in the way of a drag.
  const lockShown = useCallback((t: ViewToken) => t.locked && (role === "dm" || ownsToken(t) || movesAny(t)), [role, ownsToken, movesAny]);
  const within = useMemo(
    () => (cam && size ? { x0: insets.left - cam.x, y0: insets.top - cam.y, x1: size.width - insets.right - cam.x, y1: size.height - insets.bottom - cam.y } : undefined),
    [cam?.x, cam?.y, size, insets],
  );
  const boardHeightPx = size ? Math.max(0, size.height - insets.top - insets.bottom) : null;
  const boardText = useBoardText({ tokens, scale, characters, role, ownsToken, activeTokenId, selectedId, plateIds, pills, boardPx: size ? boardPxOf(size, insets) : null, boardHeightPx, mapLabels, lockShown, sceneId: scene.id, fontEpoch, ...(within && !isoShown ? { within } : {}) });
  // The isometric board lays the same labels out again in view space (5.4, relief/IsoBoard.tsx), and the chrome under a token reads those there.
  const isoTextInput = useMemo(() => ({ characters, role, ownsToken, activeTokenId, selectedId, plateIds, pills, boardHeightPx, lockShown, sceneId: scene.id, fontEpoch }), [characters, role, ownsToken, activeTokenId, selectedId, plateIds, pills, boardHeightPx, lockShown, scene.id, fontEpoch]);
  const [isoText, setIsoText] = useState<ReadonlyMap<string, TokenText>>(NO_TEXT);
  /*
   * The attach rules' parts of a drag (docs/design/design-v1-attach.md 4.2 and 6),
   * from this copy: a press on a rider of a controlled mount, or on one
   * that covers its holder, moves the mount, and starts whenever the viewer
   * could move either, so a rider's player hears why the mount stays. A
   * player also directs a mount their creature rides controlled, and gives
   * a token carried by one they may move a new seat.
   */
  const rightsView = useMemo(() => ({ tokens: allTokens, characters: characters ?? {}, meta: { settings: settings ?? {} }, encounter }) as unknown as RightsView, [allTokens, characters, settings, encounter]);
  const attachViewer = useMemo<AttachViewer>(() => ({ role, memberId: youId }), [role, youId]);
  const plainDrag = useCallback((t: ViewToken) => canDragToken({ token: t, role, memberId: youId, characters, settings }), [role, youId, characters, settings]);
  /** Whether a drag may move this token as the lead, the drag's own token or the mount a rider's drag moves. */
  const movesLead = useCallback(
    (t: ViewToken) => (role === "dm" ? !t.locked : plainDrag(t) || dragsToken(rightsView, attachViewer, t)),
    [role, plainDrag, rightsView, attachViewer],
  );
  const canDrag = useCallback(
    (t: ViewToken) => {
      if (plainDrag(t)) return true;
      const lead = dragLead(sceneGrid(sceneRef.current), allTokens, t);
      if (lead.id !== t.id) return role === "dm" || movesToken(rightsView, attachViewer, t) || movesLead(lead as ViewToken);
      return role === "player" && (dragsToken(rightsView, attachViewer, t) || reseats(rightsView, attachViewer, t));
    },
    [plainDrag, allTokens, role, rightsView, attachViewer, movesLead],
  );
  /** Why a press on a token cannot drag it (dragNotes.ts), or null when it can. */
  const dragRefusal = useCallback(
    (t: ViewToken) => refusedDragText({ name: displayName(t, labelsOf(store.getState())), role, owns: ownsToken(t), locked: t.locked, moveAny: movesAny(t) }),
    [role, ownsToken, movesAny, store],
  );
  // The pointer handlers and the drag callbacks outlive renders, so they read these.
  const tokensByIdRef = useRef(tokensById);
  tokensByIdRef.current = tokensById;
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;
  const multiRef = useRef(multi);
  multiRef.current = multi;
  const canDragRef = useRef(canDrag);
  canDragRef.current = canDrag;
  const movesLeadRef = useRef(movesLead);
  movesLeadRef.current = movesLead;
  /** The links of this copy and the rules they are judged by, for the drag callbacks. */
  const linksRef = useRef({ allTokens, settings, role });
  linksRef.current = { allTokens, settings, role };
  const dragRefusalRef = useRef(dragRefusal);
  dragRefusalRef.current = dragRefusal;
  /** What a drop reads to tell a player their token went into the fog or out of the party's sight. */
  const dropFactsRef = useRef({ role, store, ownsToken });
  dropFactsRef.current = { role, store, ownsToken };
  const ownsTokenRef = useRef(ownsToken);
  ownsTokenRef.current = ownsToken;
  const fogRef = useRef({ on: fog, tiles: fogTiles });
  fogRef.current = { on: fog, tiles: fogTiles };
  /**
   * What a press on the board means at a camera (boardPick.ts): in
   * Isometric its ray meets the drawn ground this viewer may see, a
   * player's fog holding back every height under it, as the board draws
   * them (relief/IsoBoard.tsx). Read as each press happens.
   */
  const heightsMemoRef = useRef<DrawnHeightsMemo>(null!);
  heightsMemoRef.current ??= new DrawnHeightsMemo();
  const lowPowerRef = useRef(lowPower);
  lowPowerRef.current = lowPower;
  const pickOfRef = useRef<(c: Camera, known?: boolean) => BoardPick>(null!);
  // At the camera on screen it reads the one the stages took, on the device grid, so a press and the drawing agree (liveCamera.ts appliedFor).
  // With `known`, on a DM's map, the ground is what every player knows of it (firstSight.ts).
  pickOfRef.current = (c, known = false) =>
    known && role === "dm" && sizeRef.current ? firstSightRef.current(true).pick(shownRef.current, c, sizeRef.current.height) :
    boardPickFor({ room: store.getState().floorView, scene: sceneRef.current, role, fog: fogRef.current.on, view: shownRef.current, camera: liveCam.appliedFor(c), lowPower: lowPowerRef.current, canvasHeight: sizeRef.current?.height }, heightsMemoRef.current);
  /** Whether a creature draws above the fog for this viewer (vision/drawsAboveFog), for the stand rule's reads outside the board (boardPick.ts standsFor). */
  const aboveFogRef = useRef<(t: ViewToken) => boolean>(() => true);
  /** The highest drawn ground in a rectangle at a zoom, for a fit (fitScene). */
  const liftRef = useRef<(rect: Rect, scale: number, known?: boolean) => number>(NO_LIFT);
  liftRef.current = (rect, scale, known) => liftIn(pickOfRef.current({ x: 0, y: 0, scale }, known).heights, rect);
  /** The drawn ground under a world point at a zoom, in cells, where a world point with a zoom is centered (a starting view, Look here, a pan to a token: 4.2). */
  const groundUnderRef = useRef<(p: Point, scale: number, known?: boolean) => number>(() => 0);
  groundUnderRef.current = (p, scale, known) => drawnAt(pickOfRef.current({ x: 0, y: 0, scale }, known), p);
  /** What a fit reads of this canvas now (canvas/sceneCamera.ts Board). */
  const boardRef = useRef<(size: Size) => Board>(null!);
  boardRef.current = (at) => ({ size: at, bounds: sceneRef.current.bounds, bars: insetsRef.current, view: shownRef.current, ui: uiScale(), held: screenHeld(), lift: liftRef.current, known: (rect, scale) => liftRef.current(rect, scale, true), rise: (rect, scale) => riseIn(pickOfRef.current({ x: 0, y: 0, scale }).heights, shownRef.current, rect) });
  /** Whether this map's view goes out to the players' screens or the table display, whichever floor it shows and whoever is connected now. */
  const shared = role === "dm" && (followedByPlayers || showsView);
  /** The heights the players know, for a first view that goes out to them. */
  const sharedHeightsRef = useRef<DrawnHeightsMemo>(null!);
  sharedHeightsRef.current ??= new DrawnHeightsMemo();
  /** What a scene's first view may read (canvas/firstSight.ts), by default as this map's view goes out or not. */
  const firstSightRef = useRef<(known?: boolean) => FirstSight>(null!);
  firstSightRef.current = (known = shared) =>
    firstSight({
      shared: known, room: store.getState().floorView, scene: sceneRef.current, role, fog: fogRef.current.on, lowPower: lowPowerRef.current, tokens: tokensByIdRef.current,
      heights: { own: heightsMemoRef.current, shared: sharedHeightsRef.current },
    });
  /** The board a first view is worked out on. */
  const firstBoardRef = useRef<(size: Size) => Board>(null!);
  firstBoardRef.current = (at) => firstBoard(firstSightRef.current(), boardRef.current(at), aboveFogRef.current);
  /** The ground a player under fog sees, or null where the whole scene shows. */
  const revealedRef = useRef<() => FogMask | null>(null!);
  revealedRef.current = () => (role === "player" && fogRef.current.on ? revealedMask(sceneRef.current.bounds, sceneRef.current.id, fogRef.current.tiles) : null);
  /** The part of the scene that matters (lib/fitTarget.ts): all of it, or for a player under fog what is revealed and the tokens that count. For Fit the map those are all they see now, as one of the party's that stands on ground they have not. */
  const targetRef = useRef<(counts: (t: ViewToken) => boolean) => Rect>(null!);
  targetRef.current = (counts) => {
    const { bounds } = sceneRef.current;
    const revealed = revealedRef.current();
    const tokens = revealed ? [...tokensByIdRef.current.values()].filter(counts).map((t) => ({ x: t.x, y: t.y, width: footprint(t).w, height: footprint(t).h })) : [];
    return fitTarget({ bounds, revealed, tokens });
  };
  /** Fit the map: the whole scene, or for a player under fog what they know of it. */
  const wholeFitRef = useRef<(at: Size, covers: readonly Cover[]) => Fit>(null!);
  wholeFitRef.current = (at, covers) => {
    fitFloorRef.current = scene.id;
    return fitScene(boardRef.current(at), wholeToNull(targetRef.current(() => true), sceneRef.current), covers);
  };
  /** The floor that the last first view or Fit the map was worked out for. The map keeps it on another floor of the scene, and null stands for one of before a reload. */
  const fitFloorRef = useRef<string | null>(null);
  /** What a scene's first view finds to open on (canvas/firstSight.ts opensOn). */
  const opensRef = useRef<() => Opens>(null!);
  opensRef.current = () => ({
    // Their own tokens alone: a phone opens on the middle of this, which a friend far from what is revealed would move onto black.
    role, scene: sceneRef.current, target: targetRef.current((t) => ownsTokenRef.current(t)), ground: revealedRef.current()?.revealed.includes(1) ?? false, encounter: store.getState().floorView?.encounter ?? null,
    members: (members ?? {}) as RoomState["members"], characters: (characters ?? {}) as RoomState["characters"], owns: (t) => ownsTokenRef.current(t),
  });
  /** A scene's first view (canvas/firstView.ts) as a sight lets it be worked out. With no token to center it goes to other screens as the whole map (`sent`). */
  const firstFitRef = useRef<(at: Size, sight: FirstSight, covers: readonly Cover[], sent?: boolean) => Fit>(null!);
  firstFitRef.current = (at, sight, covers, sent = false) => {
    const opens = opensRef.current();
    const { focus, waits } = opensOn(sight, opens);
    return openFirst(firstBoard(sight, boardRef.current(at), aboveFogRef.current), wholeToNull(opens.target, sceneRef.current), focus, covers, waits || (sent && !focus.bodies));
  };
  /** The first view a scene opens on, and the moment through which its bars and cards may still place it. */
  const openFirstRef = useRef<(size: Size, back?: Counted) => Fit>(null!);
  /** What counts in the moment in which the page comes back after a reload (sceneCamera.ts Settle), while that runs. */
  const comesBack = (): Counted | undefined => (settleRef.current && performance.now() <= settleRef.current.until ? settleRef.current.back : undefined);
  openFirstRef.current = (at, back = comesBack()) => {
    const now = performance.now();
    const shows = back?.window !== false && barShowsRef.current();
    settleRef.current = { until: now + SETTLE_MS, shows, lineUntil: now + SETTLE_MS, opening: true, ...(back ? { back } : {}) };
    fitFloorRef.current = scene.id;
    return firstFitRef.current(at, firstSightRef.current(), coversRef.current(at, "fresh", shows, back?.sheet));
  };
  const goesOutRef = useRef<GoesOut>(null!);
  /** The first view that goes out of a map nobody has moved. The token window is no part of it, since it tells of a selection, which can be a creature the DM hid. */
  const firstSentRef = useRef<(at: Size) => Fit>(null!);
  firstSentRef.current = (at) => firstFitRef.current(at, firstSightRef.current(true), coversRef.current(at, "fresh", false, comesBack()?.sheet), true);
  /** Whether nothing goes out of a map nobody has moved only for want of anyone of the party in the scene, on a floor the players see. The whole room is read for it, since they can stand on another floor. */
  const nobodyRef = useRef<() => boolean>(null!);
  nobodyRef.current = () => {
    const { view } = store.getState();
    return shared && view !== null && playersSee(view, scene.id) && !partyElsewhere(view, scene.id) && !opensOn(firstSightRef.current(true), opensRef.current()).focus.bodies;
  };
  goesOutRef.current = (now, players) => {
    const place = placeRef.current(now);
    const keep: Keep = (c, was, clear) => keepInView(c, now.viewport, scene.bounds, clear, 64, was, groundMapOf(now.view));
    ownView.shares(place, () => gestureRef.current.others(now.camera), keep, nobodyRef.current);
    const own = ownView.read(place);
    if (own.floor !== scene.id) return null;
    const out = goesOut({ ...players, ...own, first: () => ({ fit: firstSentRef.current(own.live.viewport), bars: insetsRef.current }) });
    if (out) ownView.went(scene.id, out);
    if (out && players.all) ownView.sends(out);
    return out;
  };
  /** Look here moves the players' maps with nobody following this one too, and then they are not this map's to zoom. */
  const looksRef = useRef<(to: { x: number; y: number; zoom: number }) => void>(null!);
  looksRef.current = ({ x, y, zoom }) => {
    if (shared) ownView.looks(scene.id, { x, y }, zoom);
  };
  /** Where the map is, for the page that this tab opens after a reload. */
  const placeNowRef = useRef<() => CanvasPlace | null>(null!);
  placeNowRef.current = () => {
    const camera = pendingCamRef.current ?? camRef.current;
    const viewport = sizeRef.current;
    if (!camera || !viewport || cameraSceneRef.current !== scene.id) return null;
    const fit = fitNowUnder(camera);
    // A DM who has gone to another floor of the scene keeps the squares in view, and that floor's own first view would show others.
    const here = fitFloorRef.current === scene.id;
    const on = fit && (here || !fit.first || role !== "dm") ? { first: fit.first !== undefined, lent: isLent(camera), fit: { ...countedIn(fit.covers), rect: here || fit.first ? null : (fit.target ?? { ...sceneRect(scene), floor: true as const }) } } : null;
    return ownView.keeps(placeRef.current({ camera, viewport, view: shownRef.current }), on, role === "dm");
  };
  // Before the camera layer's own effects, which send (features/dm/CameraLayer.tsx).
  useLayoutEffect(() => {
    const slot = scope.get(fitSlot);
    const out: GoesOut = (live, players) => goesOutRef.current(live, players);
    const own = (live: Live) => ownView.read(placeRef.current(live));
    const brings = () => {
      const camera = pendingCamRef.current ?? camRef.current;
      const viewport = sizeRef.current;
      if (!camera || !viewport) return null;
      const live = { camera, viewport, view: shownRef.current };
      const { camera: goes, whole } = ownView.brings(placeRef.current(live), () => gestureRef.current.others(camera));
      // A first view is worked out by what this screen alone may show, so it ends here as a hand would end it.
      if (fittedRef.current?.first) fittedRef.current = null;
      sayAgain();
      return { live: { ...live, camera: goes }, whole };
    };
    const zoom = () => {
      const camera = pendingCamRef.current ?? camRef.current;
      return camera ? gestureRef.current.others(camera).scale : 0;
    };
    const looks = (to: { x: number; y: number; zoom: number }) => looksRef.current(to);
    const place = () => placeNowRef.current();
    slot.goesOut = out;
    slot.own = own;
    slot.zoom = zoom;
    slot.looks = looks;
    slot.brings = brings;
    slot.place = place;
    return () => {
      if (slot.goesOut === out) slot.goesOut = null;
      if (slot.own === own) slot.own = null;
      if (slot.zoom === zoom) slot.zoom = null;
      if (slot.looks === looks) slot.looks = null;
      if (slot.brings === brings) slot.brings = null;
      if (slot.place === place) slot.place = null;
    };
  }, [scope]);
  /** Opens a map nobody has moved on its first view again, where `must` says so of the one it stands on. */
  const openAnewRef = useRef<(must: (fit: Fit) => boolean) => boolean>(null!);
  openAnewRef.current = (must) => {
    const s = sizeRef.current;
    const live = pendingCamRef.current ?? camRef.current;
    const fit = live && fitNowUnder(live);
    if (!s || !live || !fit?.first || cameraSceneRef.current !== scene.id || !must(fit)) return false;
    const lent = isLent(live);
    pendingCamRef.current = null;
    fittedRef.current = openFirstRef.current(s);
    setCam(fittedRef.current, "fits");
    if (lent) askAgainRef.current();
    return true;
  };
  // A map nobody has moved opens on whom the players are about to be shown, so that both show the same.
  useLayoutEffect(() => {
    if (shared) openAnewRef.current(() => true);
  }, [shared]);
  // Players who come to follow have nothing of this map's yet, whatever it sent before, and one that nobody follows is nobody's.
  useLayoutEffect(() => {
    if (followedByPlayers || !shared) ownView.forgets(showsView);
  }, [ownView, followedByPlayers, shared]);
  const arrivedRef = useRef<(fit: Fit) => boolean>(null!);
  arrivedRef.current = (fit) => fit.first?.opened.waits === true && !opensOn(firstSightRef.current(), opensRef.current()).waits;
  // What a player's first view waits for may come with any of these. A finger on the map holds it off as it does a refit.
  useLayoutEffect(() => {
    openAnewRef.current((fit) => {
      if (!arrivedRef.current(fit)) return false;
      if (owed.pressed) refitWaits.current = true;
      return !owed.pressed;
    });
  }, [owed, tokens, fogTiles, fog, ownsToken, scene.id]);
  /** Walls, doors and ledges stopping a player's drag (features/movement/stageHooks.ts). */
  const dragStops = useDragStops(role);
  const dragStopsRef = useRef(dragStops);
  dragStopsRef.current = dragStops;
  /**
   * What a drag or an arrow key that starts on `pressed` moves
   * (docs/design/design-v1-attach.md 4.2): the mount a rider's press moves, or a
   * selected holder above it, or why it moves nothing, then the rest of the
   * selection, less what rides on another of them, and whether a player may
   * only give it a new seat.
   */
  const dragPartsRef = useRef<(pressed: ViewToken, selectedIds: readonly string[]) => DragParts>(null!);
  dragPartsRef.current = (pressed, selectedIds) => {
    const links = linksRef.current;
    const byId = tokensByIdRef.current;
    const grid = sceneGrid(sceneRef.current);
    const mount = dragLead(grid, links.allTokens, pressed).id;
    const lead = pressLead(grid, links.allTokens, pressed, byId, new Set(selectedIds), canDragRef.current, movesLeadRef.current);
    const rootOf = new Map<string, string>([[pressed.id, lead.id]]);
    if (lead.id !== pressed.id && lead.id === mount && !movesLeadRef.current(lead)) {
      const refusal = (links.role === "dm" ? dragRefusalRef.current(lead) : null) ?? pointerTail(carriesText(lead, pressed, labelsOf(store.getState())), GET_OFF_TAP);
      return { lead, named: [], rootOf, refusal, reseatOnly: false };
    }
    const holderIn = (t: ViewToken) => {
      const holder = linkedHolder(links.allTokens, t);
      return holder ? byId.get(holder.id) : undefined;
    };
    const followers = groupFollowers(selectedIds, pressed.id, byId, canDragRef.current, holderIn, lead.id === pressed.id ? [] : [lead.id]);
    const named = dragNamed(grid, links.allTokens, lead, followers, byId, movesLeadRef.current);
    // The pressed token, or a selected holder that leads it, which a player may move only within its own holder.
    const reseatOnly = links.role === "player" && (lead.id === pressed.id || lead.id !== mount) && lead.attached !== undefined && !movesLeadRef.current(lead);
    return { lead, named, rootOf, refusal: null, reseatOnly };
  };

  // ------------------------------------------------------------ tools

  const toolRef = useRef<ToolDef>(tool);
  toolRef.current = tool;
  const sceneRef = useRef(scene);
  sceneRef.current = scene;
  const currentCam = () => pendingCamRef.current ?? camRef.current;

  const toolContext = useMemo<ToolContext>(
    () => ({
      actions,
      ui,
      getState: () => store.getState(),
      get scene() {
        return sceneRef.current;
      },
      role,
      camera: () => currentCam() ?? { x: 0, y: 0, scale: 1 },
      scope,
    }),
    [actions, ui, store, role, scope],
  );
  const toolContextRef = useRef(toolContext);
  toolContextRef.current = toolContext;
  // The tools and the tap handlers outside the canvas read what a press means through this Room's scope.
  useEffect(() => {
    const slot = scope.get(boardPickSlot);
    const read = () => {
      const c = pendingCamRef.current ?? camRef.current;
      return c ? pickOfRef.current(c) : null;
    };
    slot.read = read;
    return () => {
      if (slot.read === read) slot.read = null;
    };
  }, [scope]);
  /** The pointer that the active tool's one-finger gesture follows. */
  const toolPointerRef = useRef<number | null>(null);

  // Activation, and deactivation when the tool, the scene or the role changes.
  useEffect(() => {
    const ctx = toolContextRef.current;
    tool.activate?.(ctx);
    return () => {
      if (toolPointerRef.current !== null) {
        toolPointerRef.current = null;
        tool.pointer?.cancel?.(ctx);
      }
      if (echoRef.current) echoRef.current.down = null;
      tool.deactivate?.(ctx);
    };
  }, [tool, scene.id, role]);

  // ------------------------------------------------------------ gestures

  const gestureRef = useRef(new CameraGesture());
  // A press the select tool's hold-to-ping fired for is a hold, which a tap on empty map must not act on (emptyTap.ts).
  useEffect(() => onHoldPing(scope, (pointerId) => gestureRef.current.hold(pointerId)), [scope]);
  const longPressRef = useRef(new LongPress());
  const dragRef = useRef<{
    node: Konva.Node;
    tokenId: string;
    /**
     * The pressed token as it stood when the drag began. Konva moves the
     * node from where the press found it, so every offset the drag reads
     * from the node starts here, never at the token as the room holds it
     * now, which another device may have moved since (LP55-DRAG-1).
     */
    pressed: ViewToken;
    cancelled: boolean;
    /**
     * Refused before it began, for moving more tokens than one drag may.
     * Apart from a cancel: nothing was sent for it, so no way it ends sends
     * anything either, and its tokens only go back where they stood here.
     */
    refused: boolean;
    /** The previews others see, from the moment the drag began, or null for a drag that never began. */
    outgoing: OutgoingDrag | null;
    /** Everything else that moves with this token, by the same offset: the rest of the selection (lib/group.ts) and what each carries. */
    followers: { token: ViewToken; node: Konva.Node }[];
    /** In Isometric, where each node the drag moved into the drag layer stood (dragLayer.ts). */
    homes: Home[];
  } & DragParts | null>(null);
  /**
   * A box being dragged over the map to select the tokens under it, in
   * screen pixels. With Multi-select on and no key that adds (`add`), a
   * box that never moves past the tap slop is a tap off instead
   * (docs/design/design-v1-bar-dock.md section 3).
   */
  const boxRef = useRef<{ pointerId: number; start: Point; add: boolean; moved: boolean } | null>(null);
  const boxElRef = useRef<HTMLDivElement>(null);
  /** Set when a gesture became multi-touch, so lifting fingers off a token does not select it. */
  const suppressSelectRef = useRef(false);
  /**
   * A press that is the second half of a double tap on what stood over the
   * map, or on a creature (secondTap.ts): a tap by it does nothing where it
   * lands. Null once it is a drag, or a second finger is down. A tool may
   * act on its `down`, as the eraser does, so it hears that, `down` here,
   * only once the press is a drag.
   */
  const echoRef = useRef<{ pointerId: number; start: Point; down: ToolPointer | null } | null>(null);
  /**
   * A mouse drag that moves the map whatever the tool: the middle or right
   * button, or the left with Space held. Every tool but select puts the left
   * button to its own use, so without this a desktop could only zoom.
   */
  const mousePanRef = useRef<{ pointerId: number; start: Point; moved: boolean } | null>(null);
  /** Whether the last mouse pan moved, so the right-click menu some systems open on release stays shut. */
  const panMovedRef = useRef(false);
  const spaceRef = useRef(false);
  const [spaceHeld, setSpaceHeld] = useState(false);

  // Space works as a pan modifier only while nothing has focus, or the map
  // or something that takes no key does (pages/mapFocus.ts spaceMovesMap),
  // so it never takes a key press from a field or a button.
  useEffect(() => {
    const free = () => spaceMovesMap(document.activeElement, document.body, scope.get(mapFocusSlot).el);
    const hold = (held: boolean) => {
      spaceRef.current = held;
      setSpaceHeld(held);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== "Space" || !free()) return;
      e.preventDefault();
      if (!spaceRef.current) hold(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space" && spaceRef.current) hold(false);
    };
    const onBlur = () => {
      if (spaceRef.current) hold(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [scope]);
  const [secondTap] = useState(() => new SecondTap());
  useEffect(
    () =>
      followSecondTaps(secondTap, {
        picks: (e) => isMapTarget(e.target) && !toolRef.current.pointer && popovers.current() === null && e.button === 0 && !mousePans(e, spaceRef.current),
        now: (e) => ({
          camera: liveCam.camera,
          several: multiRef.current || addsToSelection(e, APPLE),
          under: () => {
            const stage = shownRef.current.kind === "isometric" ? isoStageRef.current : stageRef.current;
            const r = stage?.container().getBoundingClientRect();
            return (r && stage?.getIntersection({ x: e.clientX - r.left, y: e.clientY - r.top })?.findAncestor(".token", true)?.id()) || null;
          },
          selected: (id) => store.getState().local.selectedIds.includes(id),
        }),
      }),
    [secondTap, popovers, liveCam, store],
  );
  /**
   * Alt, Option on a Mac, as the last pointer event or key had it: a token
   * drag reads it on every move and at the drop to drop between squares
   * (docs/design/design-v1-snap-off.md 4). While a drag is live, and just
   * after one let go with Alt held, Alt's keyup is prevented, so a lone Alt
   * does not open the browser's menu bar on Windows (free.ts altKeyups).
   */
  const altRef = useRef(false);
  const [altUps] = useState(() => altKeyups(() => performance.now()));
  useEffect(() => {
    const track = (e: PointerEvent | KeyboardEvent) => {
      altRef.current = e.altKey;
    };
    const onKeyUp = (e: KeyboardEvent) => {
      altRef.current = e.altKey;
      if (altUps.swallows(e.key, dragRef.current !== null)) e.preventDefault();
    };
    const onBlur = () => {
      altRef.current = false;
    };
    window.addEventListener("pointerdown", track, true);
    window.addEventListener("pointermove", track, true);
    window.addEventListener("pointerup", track, true);
    window.addEventListener("keydown", track, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("pointerdown", track, true);
      window.removeEventListener("pointermove", track, true);
      window.removeEventListener("pointerup", track, true);
      window.removeEventListener("keydown", track, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [altUps]);
  /** A press on a token this member may not drag, so moving it says why instead of doing nothing. */
  const refusedPressRef = useRef<{ pointerId: number; start: Point; text: string } | null>(null);

  const zoomRestRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(zoomRestRef.current), []);
  const scheduleCam = useCallback((wanted: Camera, by: Grip | "app") => {
    // A pan or a zoom never leaves the screen without some of the map on it, nor puts the map's edge under an upright phone's strip, unless it already stood there (docs/design/design-v1-bar-compact.md 4).
    const s = sizeRef.current;
    const clear = s && scope.get(barDockSlot).getState().bar?.mode === "span" ? besideWindowRef.current(s, "drawn") : insetsRef.current;
    const from = pendingCamRef.current ?? camRef.current ?? undefined;
    const keep = (c: Camera, was?: Camera, within = clear) => (s ? keepInView(c, s, sceneRef.current.bounds, within, 64, was, groundMapOf(shownRef.current)) : c);
    const next = keep(wanted, from);
    const still = from !== undefined && heldCamera(next, from);
    pendingCamRef.current = still ? from : next;
    const gripped = by !== "app" && role === "dm" && from && s;
    const moved = gripped ? gripsRef.current(from, next, by, s, keep) : !still;
    if (moved && !gripped) movesRef.current(by === "app" ? undefined : "hand", from ?? null, next);
    // Such a move ends the fit and what it lent for good, even one that comes back to the very same spot.
    if (moved) {
      fittedRef.current = null;
      lentRef.current = null;
      // The camera layer hears nothing of a map that stays, and reads what goes out as it renders.
      if (still) sayAgain();
    }
    owed.gesture(moved);
    if (!owed.pressed) {
      clearTimeout(zoomRestRef.current);
      zoomRestRef.current = setTimeout(() => {
        owed.rests();
        if (owed.owed) settleOwed();
      }, ZOOM_REST_MS);
    }
    if (frameRef.current) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = 0;
      const c = pendingCamRef.current;
      pendingCamRef.current = null;
      if (c) showCamRef.current(c);
      if (owed.owed) settleOwed();
    });
  }, [owed, settleOwed]);

  // A gesture's camera on its frame: in Isometric a pan inside the board's cull step moves the stages and renders nothing (liveCamera.ts showGestureCamera).
  const showCamRef = useRef<(c: Camera) => void>(null!);
  showCamRef.current = (c: Camera) => {
    const state = showGestureCamera(liveCam, c, isoShown, gestureRef.current.pointers.size === 0);
    if (state === "now") flushSync(() => setCamState(c));
    else if (state === "later") setCamState(c);
  };

  useEffect(() => () => cancelAnimationFrame(frameRef.current), []);

  // The keyboard's part of the map (state/shortcuts.ts): + and - zoom about
  // the middle of the clear map, which goes out of a DM's, so that a key
  // moves nobody else sideways, and an arrow moves the selection a square. An arrow press is
  // a drop, the drag's own: on a creature's turn it adds a leg to its path,
  // and walls and ledges stop it as they stop a drag (features/movement).
  useEffect(() => {
    const slot = scope.get(stageKeysSlot);
    const zoomBy = (factor: number) => {
      const s = sizeRef.current;
      if (!s) return;
      const c = pendingCamRef.current ?? camRef.current;
      if (!c) return;
      const about = clearMiddle(s, placeRef.current({ camera: c, viewport: s, view: shownRef.current }).clear(true));
      const next = zoomWhileIdle(dragRef.current !== null, c, about, factor, gestureRef.current);
      if (next) scheduleCam(next.cam, next.grip);
    };
    const nudge = (dx: number, dy: number) => {
      if (dragRef.current) return;
      const local = store.getState().local;
      const picked = local.selectedIds.flatMap((id) => tokensByIdRef.current.get(id) ?? []);
      const movable = picked.filter((t) => canDragRef.current(t));
      const lead = movable.find((t) => t.id === local.selectedId) ?? movable[0];
      if (!lead) {
        const last = picked[picked.length - 1];
        const why = last ? dragRefusalRef.current(last) : null;
        if (why) uiRef.current.notify(why);
        return;
      }
      const parts = dragPartsRef.current(lead, local.selectedIds);
      if (parts.refusal) {
        uiRef.current.notify(parts.refusal);
        return;
      }
      const moved = parts.lead;
      // Arrows move by the screen in Isometric (6.5), and one hex on a hex scene.
      const step = nudgeStep(shownRef.current, dx, dy);
      const grid = sceneGrid(sceneRef.current);
      const to = isHex(grid) ? hexNudge(grid, moved, step) : { x: moved.x + step[0], y: moved.y + step[1] };
      // The drag's node is where the token is drawn, which the press reads back to rules coordinates (stageHooks.ts).
      const drawnTo = drawnSpot(grid, { ...to, ...(moved.nudge ? { nudge: moved.nudge } : {}) });
      const node = { x: () => drawnTo.x, y: () => drawnTo.y, position: () => {} };
      dragStopsRef.current.press(node, moved, parts.named);
    };
    // A tool's key moves nothing of the tool's while it follows a pointer (docs/design/design-v1-tool-cycle.md 2.7).
    const busy = () => toolPointerRef.current !== null;
    // The clear map is where a placement with no tap lands and its marker stays (D-261222-142).
    const clearInsets = (s: Size) => fitClear(s, insetsRef.current, coversRef.current(s, "drawn"), uiScale());
    const clear = () => (sizeRef.current ? clearBox(sizeRef.current, clearInsets(sizeRef.current)) : null);
    const middle = () => {
      const s = sizeRef.current;
      const c = pendingCamRef.current ?? camRef.current;
      return s && c ? middleInView({ camera: c, viewport: s, view: shownRef.current }, insetsRef.current, clearInsets(s), sceneRef.current.bounds) : null;
    };
    const reveal = (box: Box, aim: Box) => {
      const c = pendingCamRef.current ?? camRef.current;
      const free = clear();
      if (!c || !free) return;
      const { dx, dy } = revealShift(free, box, aim);
      if (Math.abs(dx) >= 0.5 || Math.abs(dy) >= 0.5) scheduleCam({ ...c, x: c.x + dx, y: c.y + dy }, "app");
    };
    slot.zoom = zoomBy;
    slot.nudge = nudge;
    slot.busy = busy;
    slot.clear = clear;
    slot.middle = middle;
    slot.reveal = reveal;
    return () => {
      if (slot.zoom === zoomBy) slot.zoom = null;
      if (slot.nudge === nudge) slot.nudge = null;
      if (slot.busy === busy) slot.busy = null;
      if (slot.clear === clear) slot.clear = null;
      if (slot.middle === middle) slot.middle = null;
      if (slot.reveal === reveal) slot.reveal = null;
    };
  }, [scope, store, scheduleCam]);

  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const uiRef = useRef(ui);
  uiRef.current = ui;

  const stopTokenDrag = useCallback(() => {
    const drag = dragRef.current;
    if (!drag) return;
    drag.cancelled = true;
    drag.node.stopDrag();
  }, []);
  /** Ends a tool's one-finger gesture with nothing sent, as a second finger does. The rest of it is nobody's. */
  const cancelToolGesture = useCallback(() => {
    if (toolPointerRef.current === null) return;
    toolPointerRef.current = null;
    toolRef.current.pointer?.cancel?.(toolContextRef.current);
  }, []);
  // Escape puts a dragged token back, and takes back what a tool drags or draws, while the button or the finger is still down. On the window's capture phase, as the token window's drag does (BarFrame.tsx), so nothing under it closes with the same press.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const dragging = dragRef.current !== null && !dragRef.current.cancelled;
      if (e.key !== "Escape" || (!dragging && toolPointerRef.current === null)) return;
      spendEscape(e);
      stopTokenDrag();
      cancelToolGesture();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [stopTokenDrag, cancelToolGesture]);
  // A switch of floor or scene unmounts the dragged nodes, and Konva's remove ends their drag as a drop, which would land
  // them at the switch with the button still down (LP53-DRAG-1). The store's listener runs at the switch, before React
  // draws the new board, so the drag ends as a cancel first: each token goes back and the rest of the gesture sends nothing.
  // A dragged token another device takes off this board, to another floor or out of the room, unmounts its node the same
  // way while the floor shown stays (LP54-DRAG-1). A rider another device takes off the mount its drag moves leaves the
  // drag nothing to move by, so it ends the same way (LP55-DRAG-1).
  useEffect(
    () =>
      store.subscribe((now, before) => {
        if (now.sceneId !== before.sceneId) return stopTokenDrag();
        const drag = dragRef.current;
        const tokens = now.floorView?.tokens;
        if (!drag || drag.cancelled || tokens === before.floorView?.tokens) return;
        if (dragLeftBoard(tokens, sceneRef.current.id, [drag.tokenId, drag.lead.id, ...drag.followers.map((f) => f.token.id)]) || !leadCarries(tokens, drag.tokenId, drag.lead.id)) stopTokenDrag();
      }),
    [store, stopTokenDrag],
  );

  const hasStage = size !== null && cam !== null;
  /**
   * Konva makes each layer's canvas at the pixel ratio set when it mounts,
   * so a change of low power remounts the stage at the new one. A change of
   * the board's text size does too, the interface size or the one View as
   * the TV holds over it, since every board renderer reads its marks'
   * sizes as it draws (lib/boardScale.ts). So does the interface font
   * arriving after the board first drew (boardFont.ts): Konva measures a
   * text only when it is made or changed, and layers place their pills from
   * widths measured as they mount. The camera is this component's state and
   * stays.
   */
  const stageKey = `${stageMountKey(lowPower, boardTextScale)}:${fontEpoch}`;
  applyPixelRatio(lowPower);
  useEffect(() => {
    // The stage on screen takes the gestures: Top-down's, or the isometric board's main stage.
    const stage = isoShown ? isoStage : stageRef.current;
    if (!stage) return;
    const el = stage.container();
    const gesture = gestureRef.current;
    const longPress = longPressRef.current;

    const local = (e: PointerEvent | WheelEvent): Point => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const tokenAt = (p: Point): string | null => {
      const hit = stage.getIntersection(p);
      return hit?.findAncestor(".token", true)?.id() ?? null;
    };
    const toolPointer = (e: PointerEvent, p: Point, c: Camera, tokenId: string | null): ToolPointer => ({
      world: pressAt(pickOfRef.current(c), p),
      screen: p,
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      button: e.button,
      shiftKey: e.shiftKey,
      altKey: e.altKey,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
      tokenId,
    });
    const drawBox = (a: Point, b: Point) => {
      const div = boxElRef.current;
      if (!div) return;
      div.style.display = "block";
      div.style.left = `${Math.min(a.x, b.x)}px`;
      div.style.top = `${Math.min(a.y, b.y)}px`;
      div.style.width = `${Math.abs(a.x - b.x)}px`;
      div.style.height = `${Math.abs(a.y - b.y)}px`;
    };
    const endBox = () => {
      boxRef.current = null;
      if (boxElRef.current) boxElRef.current.style.display = "none";
    };
    /*
     * A press on the map while a popover or menu is open does nothing but
     * close it (docs/design/design-v1-tool-options.md 7.1 and 7.4): from its first
     * event to its last finger's lift, the tool does nothing with it, no
     * stroke, ping, ruler point, fog edit, area, selection, one-finger pan
     * or hold to ping. The room's popover rule follows the press
     * (components/popoverRules.ts) and closes the popover as it ends as
     * one pointer. A second finger still pinches or pans the map, which
     * leaves the popover open. A press that pans the map whatever the tool
     * is the map's to judge, with its own Space rule, and never closes one.
     */
    const pans = (e: { pointerType: string; button: number }) => mousePans(e, spaceRef.current);
    popovers.mapPans = pans;

    const onDown = (e: PointerEvent) => {
      const mousePan = pans(e);
      if (e.pointerType === "mouse" && e.button !== 0 && !mousePan) return;
      const c = currentCam();
      if (!c) return;
      // A finger down on the map before the bar has cleared its token is the viewer's own move, and the clearing move gives way to it (3.6).
      const dock = scope.get(barDockSlot);
      if (dock.getState().clearRequest !== null) dock.setState({ clearRequest: null });
      const p = local(e);
      panMovedRef.current = false;
      if (mousePan) {
        if (gesture.pointers.size > 0) return;
        mousePanRef.current = { pointerId: e.pointerId, start: p, moved: false };
        gesture.down(e.pointerId, p, c, true);
        return;
      }
      if (popovers.suppressesTool()) {
        // Followed for a pinch, never for a one-finger pan, and no token is selected on its lift.
        suppressSelectRef.current = true;
        refusedPressRef.current = null;
        const mode = gesture.down(e.pointerId, p, c, false);
        if (mode === "pinch" || mode === "ignored") {
          longPress.cancel();
          stopTokenDrag();
          cancelToolGesture();
          endBox();
        }
        return;
      }
      const handlers = toolRef.current.pointer;
      const tokenId = tokenAt(p);
      const echo = gesture.pointers.size === 0 && isEcho(e);
      echoRef.current = echo ? { pointerId: e.pointerId, start: p, down: handlers ? toolPointer(e, p, c, tokenId) : null } : null;
      if (gesture.pointers.size === 0) suppressSelectRef.current = echo;
      // While selecting several, or on a desktop with a key that adds a
      // clicked token (Shift, or Ctrl or Cmd: state/selection.ts
      // addsToSelection), a drag on empty map draws a box that adds the
      // tokens under it. Two fingers still move the map.
      const add = addsToSelection(e, APPLE);
      const boxing = !handlers && tokenId === null && gesture.pointers.size === 0 && (multiRef.current || (e.pointerType === "mouse" && add));
      // A tool with handlers owns the one-finger gesture wherever it lands, so it never pans.
      const mode = gesture.down(e.pointerId, p, c, !handlers && tokenId === null && !boxing);
      refusedPressRef.current = null;
      const pressed = mode === "tool" && !handlers && tokenId ? tokensByIdRef.current.get(tokenId) : undefined;
      const refusal = pressed ? dragRefusalRef.current(pressed) : null;
      if (refusal) refusedPressRef.current = { pointerId: e.pointerId, start: p, text: refusal };
      if (mode === "pinch" || mode === "ignored") {
        // A second finger means the camera, never a token or a tool: stop
        // any drag and the long-press, and ignore the click Konva may
        // report on lift.
        suppressSelectRef.current = true;
        longPress.cancel();
        stopTokenDrag();
        cancelToolGesture();
        endBox();
        return;
      }
      if (boxing) {
        boxRef.current = { pointerId: e.pointerId, start: p, add, moved: false };
      } else if (handlers) {
        if (!echo) {
          toolPointerRef.current = e.pointerId;
          handlers.down?.(toolPointer(e, p, c, tokenId), toolContextRef.current);
        }
      } else if (tokenId && mode === "tool" && !multiRef.current && !echo) {
        // While selecting several, a press only adds or removes on its tap.
        longPress.start(p, () => onSelectRef.current(tokenId));
      }
    };
    const onMove = (e: PointerEvent) => {
      const handlers = toolRef.current.pointer;
      if (!gesture.pointers.has(e.pointerId)) {
        if (handlers?.hover && e.pointerType === "mouse" && gesture.pointers.size === 0 && e.target instanceof Node && el.contains(e.target)) {
          const c = currentCam();
          if (c) {
            const p = local(e);
            handlers.hover(toolPointer(e, p, c, tokenAt(p)), toolContextRef.current);
          }
        }
        return;
      }
      const p = local(e);
      const echo = echoRef.current;
      if (echo?.pointerId === e.pointerId && distance(echo.start, p) > TAP_SLOP_PX) {
        echoRef.current = null;
        secondTap.forget();
        if (echo.down && handlers) {
          toolPointerRef.current = e.pointerId;
          handlers.down?.(echo.down, toolContextRef.current);
        }
      }
      longPress.move(p);
      const pan = mousePanRef.current;
      if (pan && pan.pointerId === e.pointerId) {
        if (distance(pan.start, p) > TAP_SLOP_PX) pan.moved = true;
        const next = gesture.move(e.pointerId, p);
        if (next) scheduleCam(next.cam, next.grip);
        return;
      }
      const refused = refusedPressRef.current;
      if (refused && refused.pointerId === e.pointerId && distance(refused.start, p) > TAP_SLOP_PX) {
        refusedPressRef.current = null;
        uiRef.current.notify(refused.text);
      }
      const box = boxRef.current;
      if (box && box.pointerId === e.pointerId) {
        if (distance(box.start, p) > TAP_SLOP_PX) box.moved = true;
        drawBox(box.start, p);
        return;
      }
      const next = gesture.move(e.pointerId, p);
      if (next) {
        scheduleCam(next.cam, next.grip);
        return;
      }
      if (toolPointerRef.current === e.pointerId && handlers?.move) {
        const c = currentCam();
        if (c) handlers.move(toolPointer(e, p, c, tokenAt(p)), toolContextRef.current);
      }
    };
    const onUp = (e: PointerEvent) => {
      if (!gesture.pointers.has(e.pointerId)) return;
      if (popovers.suppressesTool() && mousePanRef.current?.pointerId !== e.pointerId) {
        const c = currentCam();
        if (c) gesture.up(e.pointerId, c);
        else gesture.pointers.delete(e.pointerId);
        // Its last finger lifted, and the popover's own listeners have heard it: the next press is the tool's again.
        if (gesture.pointers.size === 0) popovers.settle();
        return;
      }
      longPress.cancel();
      if (refusedPressRef.current?.pointerId === e.pointerId) refusedPressRef.current = null;
      const c = currentCam();
      if (!c) return;
      if (mousePanRef.current?.pointerId === e.pointerId) {
        // A pan never selects. A right-click that stayed put still opens a token's menu.
        panMovedRef.current = mousePanRef.current.moved;
        mousePanRef.current = null;
        gesture.up(e.pointerId, c);
        return;
      }
      const echoed = echoRef.current?.pointerId === e.pointerId;
      echoRef.current = null;
      if (toolPointerRef.current === e.pointerId) {
        toolPointerRef.current = null;
        const p = local(e);
        if (e.type === "pointercancel") toolRef.current.pointer?.cancel?.(toolContextRef.current);
        else toolRef.current.pointer?.up?.(toolPointer(e, p, c, tokenAt(p)), toolContextRef.current);
      }
      // Read before the box, which needs to know whether its press was held until it pinged.
      const { tapOnEmpty, held } = gesture.up(e.pointerId, c);
      const box = boxRef.current;
      if (box && box.pointerId === e.pointerId) {
        const p = local(e);
        endBox();
        // A cancelled press neither selects nor counts as a tap.
        const lifted = e.type !== "pointercancel";
        if (lifted && (box.moved || distance(box.start, p) > TAP_SLOP_PX)) {
          // In Isometric a token is taken by where its ring's center shows, since its footprint is a diamond and its art stands up (6.2).
          const pick = pickOfRef.current(c);
          const tokensOnScene = tokensByIdRef.current.values();
          const picked =
            pick.view.kind === "isometric"
              ? tokensByCenter(tokensOnScene, box.start, p, ((stands) => (t: ViewToken) => ringCenter(pick, t, stands(t)))(standsFor(pick, aboveFogRef.current)))
              : tokensInBox(tokensOnScene, toWorld(TOP_DOWN, screenToView(c, box.start)), toWorld(TOP_DOWN, screenToView(c, p)));
          if (picked.length > 0) uiRef.current.selectMany(picked.map((t) => t.id));
        } else if (lifted && !held && !box.add && !echoed) {
          // Multi-select's tap off hides the group's bar and keeps the group (state/selection.ts tapToken), and opens nothing, as before.
          onSelectRef.current(null);
          putAway(toolContextRef.current, pressAt(pickOfRef.current(c), p), { readout: true, screen: p });
        }
      }
      if (tapOnEmpty && !echoed) {
        const p = local(e);
        emptyTap(toolContextRef.current, toolRef.current.id, pressAt(pickOfRef.current(c), p), held, () => onSelectRef.current(null), p);
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const next = zoomWhileIdle(dragRef.current !== null, currentCam(), local(e), wheelZoomFactor(e.deltaY, e.deltaMode, e.ctrlKey), gesture);
      if (next) scheduleCam(next.cam, next.grip);
    };
    const onContextMenu = (e: Event) => e.preventDefault();
    // A middle-button press would start the browser's own autoscroll on some systems.
    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 1) e.preventDefault();
    };

    // Whether a pointer is down on the map, read after each press and lift, for the gesture a view change waits on.
    const pointersDown = () => {
      viewGestureRef.current.pointers = gesture.pointers.size > 0;
      syncGesture();
      if (gesture.pointers.size > 0) owed.press();
      else {
        owed.lift();
        if (refitWaits.current) {
          refitWaits.current = false;
          const paused = settleRef.current;
          if (paused?.until === Infinity) {
            const until = performance.now() + SETTLE_MS;
            settleRef.current = { ...paused, until, lineUntil: paused.lineUntil === Infinity ? until : paused.lineUntil };
          }
          refitRef.current();
        }
        if (owed.owed) settleOwed();
      }
      // The gesture's end sets state to its last camera once, for the controllers and the saved and followed views (docs/design/design-v1-relief-pan.md 6.3). A frame still waiting does it itself.
      const c = liveCam.camera;
      if (gesture.pointers.size === 0 && frameRef.current === 0 && c && renderedCamRef.current !== c) setCamState(c);
    };
    const onDownMarked = (e: PointerEvent) => {
      onDown(e);
      pointersDown();
    };
    const onUpMarked = (e: PointerEvent) => {
      onUp(e);
      pointersDown();
    };
    el.addEventListener("pointerdown", onDownMarked);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUpMarked);
    window.addEventListener("pointercancel", onUpMarked);
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("contextmenu", onContextMenu);
    el.addEventListener("mousedown", onMouseDown);
    const disown = ownMoves(el);
    return () => {
      disown();
      el.removeEventListener("pointerdown", onDownMarked);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUpMarked);
      window.removeEventListener("pointercancel", onUpMarked);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("contextmenu", onContextMenu);
      el.removeEventListener("mousedown", onMouseDown);
      longPress.cancel();
      if (popovers.mapPans === pans) popovers.mapPans = null;
    };
    // The listeners read the camera and the tool through refs, so they
    // attach once, when the stage first exists, and again to a remounted one.
  }, [hasStage, stageKey, scheduleCam, stopTokenDrag, popovers, isoShown, isoStage, syncGesture, owed, settleOwed, secondTap]);

  // Safari's own pinch-zoom of the page would fight the canvas pinch. The
  // Room page prevents it for the whole room (Room.tsx useNoPageZoom).

  // Where this device's drags would land, for what follows a token (client/state/localDrags.ts).
  const localDrags = scope.get(localDragSlot);
  const setSpot = useCallback(
    (token: ViewToken, x: number, y: number) => {
      const at = groupSpot(sceneGrid(sceneRef.current), token, x, y);
      const prev = localDrags.getState().spots[token.id];
      if (prev && prev.x === at.x && prev.y === at.y && prev.squeeze === at.squeeze) return;
      localDrags.setState({ spots: { ...localDrags.getState().spots, [token.id]: at } });
    },
    [localDrags],
  );
  const clearSpots = useCallback(() => {
    if (Object.keys(localDrags.getState().spots).length > 0 || localDrags.getState().group) localDrags.setState({ spots: {}, group: false });
  }, [localDrags]);

  // The bar's "Undo move" follows what this device sends and what the server refuses (undoMove.ts).
  const lastMove = scope.get(lastMoveSlot);
  useEffect(() => followOps(store, lastMove), [store, lastMove]);

  /** Each dropped drag whose route is still searched: its previews end when it lands, or here if the board goes first. */
  const droppingRef = useRef(new Set<OutgoingDrag>());
  // A drag in progress when the scene or the stage goes away ends as a cancel for everyone watching. A refused one sent nothing to end.
  useEffect(
    () => () => {
      const drag = dragRef.current;
      if (drag && !drag.refused) drag.outgoing?.cancel();
      for (const dropping of droppingRef.current) dropping.cancel();
      droppingRef.current.clear();
      clearSpots();
      const line = scope.get(dragLineSlot);
      if (line.getState().line !== null) line.setState({ line: null });
    },
    [actions, scene.id, clearSpots, scope],
  );

  /**
   * A tap in Isometric on the selected standee, where others lie under the
   * press too, takes the next one behind it (6.2, state/selection.ts
   * nextUnderTap). Konva's hit canvas gives the front one, `front`. The
   * stack is walked only when the selected standee is under the press, so
   * any other tap costs nothing more than in Top-down.
   */
  const tappedAgain = useCallback(
    (front: string): string => {
      if (shownRef.current.kind !== "isometric") return front;
      const stage = isoStageRef.current;
      const p = stage?.getPointerPosition();
      const selectedNow = store.getState().local.selectedId;
      if (!stage || !p || selectedNow === null) return front;
      const relief = stage.getLayers()[0];
      const under = (n: Konva.Node) => {
        const r = n.getClientRect();
        return p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height && (n as Konva.Group).find("Shape").some((shape) => (shape as Konva.Shape).intersects(p));
      };
      const selectedNode = relief?.findOne(`#${selectedNow}`);
      if (!relief || !selectedNode || (selectedNow !== front && !under(selectedNode))) return front;
      const stack = frontToBack(relief.find(".token"), under).map((n) => n.id());
      return stack.includes(front) ? (nextUnderTap(stack, selectedNow) ?? front) : front;
    },
    [store],
  );

  const interaction = useMemo<TokenInteraction>(() => {
    const placing = scope.get(placeFreelySlot);
    const dragLine = scope.get(dragLineSlot);
    /**
     * Whether the drag drops between squares now (docs/design/design-v1-snap-off.md 4):
     * Alt held, or Place freely once on for the pressed token, on a lone drag of
     * the token itself on a square scene. A group, and a mount a rider's
     * drag moves, keep to the grid. The drag label's line says which.
     */
    const freeNow = (drag: { tokenId: string; lead: ViewToken; named: readonly ViewToken[] }): boolean => {
      const alt = altRef.current;
      const asked = alt || placing.getState().tokenId === drag.tokenId;
      const hex = isHex(sceneGrid(sceneRef.current));
      const lone = drag.named.length === 1 && drag.lead.id === drag.tokenId;
      const free = asked && lone && !hex;
      const line = free ? PLACING_FREELY : alt && hex ? HEX_KEEPS : alt && !lone ? GROUP_KEEPS : null;
      if (dragLine.getState().line !== line) dragLine.setState({ line });
      return free;
    };
    /** Place freely once is for one drag: any drag ends it, and so does a cancel. */
    const endPlacing = () => {
      if (placing.getState().tokenId !== null) placing.setState({ tokenId: null });
      if (dragLine.getState().line !== null) dragLine.setState({ line: null });
    };
    /**
     * An isometric drag's start (6.3): the adapter lands the lead on the
     * drawn ground under the finger, the pressed node keeping its offset
     * from the lead, and every node the drag moves goes into the drag
     * layer, so its frames never redraw the relief.
     */
    const gripIso = (node: Konva.Node, pressed: ViewToken, lead: ViewToken, followers: readonly { node: Konva.Node }[]): Home[] => {
      const c = currentCam();
      const room = store.getState().floorView;
      const stage = node.getStage();
      if (!c || !room || !stage) return [];
      const pick = pickOfRef.current(c);
      if (pick.view.kind !== "isometric" || !pick.src) return [];
      // The ring as it draws, its lift capped, or on the ground when it lies under the fog, and the ray at that same height, so no move jumps (ISO34-OPUS-10, OPUS-11).
      const stands = standsFor(pick, aboveFogRef.current)(lead);
      const plan = dragPlan({ room, role: linksRef.current.role, src: pick.src, heights: pick.heights, grid: pick.grid, feetPerCell: pick.feetPerCell, token: lead, drawn: drawnRing(pick, stands) });
      const start = { node: node.getAbsolutePosition(), ring: ringCenter(pick, lead, stands) };
      const rel = gripRel(pressed, lead);
      // The ground and the snap read the rules box under the drawn ring, or for a free drag the box under it as drawn (docs/design/design-v1-snap-off.md 6.3).
      const shift = () => {
        const drag = dragRef.current;
        return drag && freeNow(drag) ? null : lead.nudge;
      };
      node.dragBoundFunc((pos) => {
        const now = pickOfRef.current(currentCam() ?? c);
        return dragBound({ camera: now.camera, view: now.view, ground: dragGround(now.heights, lead, now.grid, shift()), plan, start, rel }, pos);
      });
      const target = stage.findOne<Konva.Group>(`.${DRAG_GROUND}`);
      return target ? liftToDragLayer(target, [node, ...followers.map((f) => f.node)]) : [];
    };
    /** The drag's end, dropped or cancelled: the adapter goes, and each node goes back to its place among the relief's (dragLayer.ts). */
    const letGoIso = (node: Konva.Node, homes: readonly Home[]) => {
      node.dragBoundFunc(undefined as unknown as (pos: Konva.Vector2d) => Konva.Vector2d);
      returnHome(homes);
    };
    /**
     * Puts every token of a drop back where this copy holds it, and tells the room the drag ended without a move, where it
     * began. A drop that waited on its route can find a token another device moved since the let go (LP55-DRAG-1).
     */
    const putBack = (node: Konva.Node, token: ViewToken, followers: readonly { token: ViewToken; node: Konva.Node }[], outgoing: OutgoingDrag | null) => {
      const now = (t: ViewToken) => tokensByIdRef.current.get(t.id) ?? t;
      node.position(drawnSpot(sceneGrid(sceneRef.current), now(token)));
      for (const f of followers) {
        f.node.position(drawnSpot(sceneGrid(sceneRef.current), now(f.token)));
        f.node.getLayer()?.batchDraw();
      }
      // A drag refused before it started drew nothing, so the spots are those of an earlier drop still on its way.
      if (!outgoing) return;
      droppingRef.current.delete(outgoing);
      outgoing.cancel();
      clearSpots();
    };
    /** Puts the dropped tokens where the plan lands them, each carried one by its named holder's offset, and sends the moves and the drag's end. */
    const landDrop = (node: Konva.Node, token: ViewToken, followers: readonly { token: ViewToken; node: Konva.Node }[], parts: DragParts & { pressed: ViewToken }, outgoing: OutgoingDrag | null, plan: DropPlan, free: { place: ClientOp | null; placed: boolean } = { place: null, placed: false }) => {
      // A drop whose route was searched after the let go can find a token taken off this board since, which its move would land
      // on another floor at the drop's spot (LP54-DRAG-1), or a rider taken off the mount it moved (LP55-DRAG-1): it lands nothing, as a cancel.
      const ids = [token.id, ...followers.map((f) => f.token.id), ...plan.moves.map((m) => m.tokenId)];
      if (!deferredDropLands(store.getState().floorView?.tokens, sceneRef.current.id, ids, token.id, parts.lead.id)) {
        putBack(node, token, followers, outgoing);
        return;
      }
      const group = parts.named;
      const moves = plan.moves;
      const landed = new Map(moves.map((m) => [m.tokenId, m]));
      // A player who may move a carried token only to a new seat keeps it with its holder (docs/design/design-v1-attach.md 6).
      const links = linksRef.current;
      const reseat = parts.reseatOnly ? linkedHolder(links.allTokens, parts.lead) : undefined;
      const lands = landed.get(parts.lead.id);
      if (reseat && parts.lead.attached && lands) {
        const at = { ...parts.lead, x: lands.x, y: lands.y, elevation: lands.elevation ?? parts.lead.elevation };
        const holder = reseat as Token;
        if (!linkHolds(sceneGrid(sceneRef.current), links.settings ?? DEFAULT_SETTINGS, parts.lead.attached.kind, at, holder)) {
          putBack(node, token, followers, outgoing);
          uiRef.current.notify(reseatText(parts.lead, holder, labelsOf(store.getState())));
          return;
        }
      }
      // Each landing is offset from where its token and its holder stood as the drag began, the pressed token's too, as the
      // node was moved from there (LP55-DRAG-1). A token that lands nowhere, the pressed one or a follower, stays where this
      // copy holds it now, as putBack reads it.
      const tokenOf = (id: string) => (id === token.id ? parts.pressed : (followers.find((f) => f.token.id === id)?.token ?? tokensByIdRef.current.get(id)));
      /** Where a moving token lands: its own move, or its named holder's offset, or nowhere when that did not move. */
      const landing = (t: ViewToken): { x: number; y: number } | null => {
        const rootId = parts.rootOf.get(t.id) ?? t.id;
        const m = landed.get(rootId);
        const root = tokenOf(rootId);
        if (!m || !root) return null;
        return rootId === t.id ? { x: m.x, y: m.y } : { x: t.x + m.x - root.x, y: t.y + m.y - root.y };
      };
      const grid = sceneGrid(sceneRef.current);
      const inPlace = free.place?.t === "token.update" ? free.place : null;
      /**
       * Where a token is drawn after the drop: at its move's `drawnAt`, on
       * its landing where its move clears the placement, else carried with
       * its nudge, which the reducer keeps where it is still valid, or where
       * an in-place update puts it (docs/design/design-v1-snap-off.md 6.4).
       */
      const drawnAfter = (t: ViewToken): Point => {
        const at = landing(t);
        const m = landed.get(t.id);
        if (m) return m.drawnAt ?? { x: m.x, y: m.y };
        if (at) return drawnSpot(grid, { ...at, ...(t.nudge ? { nudge: t.nudge } : {}) });
        const stays = tokensByIdRef.current.get(t.id) ?? t;
        if (inPlace && inPlace.tokenId === t.id && "drawnAt" in inPlace.patch) return inPlace.patch.drawnAt ?? { x: stays.x, y: stays.y };
        return drawnSpot(grid, stays);
      };
      for (const [n, t] of [[node, parts.pressed] as const, ...followers.map((f) => [f.node, f.token] as const)]) {
        n.position(drawnAfter(t));
        if (n !== node) n.getLayer()?.batchDraw();
      }
      // A player who drops a creature into the fog or out of the party's sight loses it, which reads as a bug unless the map says so.
      const facts = dropFactsRef.current;
      const dropped = moves.flatMap((m) => {
        const t = group.find((g) => g.id === m.tokenId);
        return t ? [{ token: t, owns: facts.ownsToken(t), x: m.x, y: m.y, squeeze: m.squeeze === true }] : [];
      });
      // The fog a drop lands in is known now, on a scene without party vision.
      const view = facts.store.getState().floorView;
      const swallowed = view ? droppedIntoFog({ role: facts.role, view, moves: dropped }) : [];
      // What the party sees after it is the server's to say, on a vision scene: that note waits for the moves' answers.
      const watch = watchDrop({ role: facts.role, store: facts.store, moves: dropped, notify: (text) => uiRef.current.notify(text) });
      // The moves land in the view before the spots go, so an aura on a token never jumps back. Once each answer lands, the followers
      // drawn by their holder's offset go where this copy holds them, which the server's walk may have left where they stood.
      const sent = dragStopsRef.current.send(plan, (op, answer) => {
        watch?.answer(op, answer);
        settleFollowers(
          followers.map((f) => ({ id: f.token.id, node: f.node })),
          (id) => {
            const now = tokensByIdRef.current.get(id);
            return now && now.sceneId === token.sceneId ? drawnSpot(sceneGrid(sceneRef.current), now) : null;
          },
        );
      });
      // A drop let go on its own box places the token in it, or puts it back on the grid, without a move.
      if (free.place) actions.dispatch(free.place);
      // Spoken, not shown (D-261102-536): the token already shows where it sits, and a toast after every free drop is noise. The tool's polite status is always on the page.
      if (free.placed) sayTool(scope, PLACED_TEXT);
      // The bar comes back after a drop and clears its token once, as it does when it opens (docs/design/design-v1-bar-compact.md 3.6).
      const after = facts.store.getState().local;
      if (after.actionBar && after.selectedId !== null && group.some((t) => t.id === after.selectedId || after.selectedIds.includes(t.id))) scope.get(barDockSlot).setState({ clearRequest: { tokenId: after.selectedId, drop: true } });
      watch?.sent(sent.length);
      const note = intoFogText(swallowed.map((t) => displayName(t, labelsOf(store.getState()))));
      if (note) uiRef.current.notify(note);
      // One end for the whole drag: each token's landing, or none for one that stays where it stood.
      const ends = [parts.pressed, ...followers.map((f) => f.token)].map((t) => {
        const m = landed.get(t.id);
        // Frames carry the drawn spot (docs/design/design-v1-snap-off.md 5.6): the landing with its new placement.
        const at = landing(t) ? drawnAfter(t) : null;
        return at ? { x: at.x, y: at.y, ...(m?.squeeze ? { squeeze: true as const } : {}) } : null;
      });
      if (outgoing) droppingRef.current.delete(outgoing);
      outgoing?.end(ends);
      clearSpots();
    };
    return {
      hover(id) {
        if (typeof matchMedia === "function" && matchMedia("(hover: hover)").matches) setHoveredId(id);
      },
      select(id, add) {
        if (suppressSelectRef.current || toolRef.current.pointer) return;
        const tapped = add || multiRef.current ? id : tappedAgain(id);
        const { camera } = liveCam;
        onSelectRef.current(tapped, add);
        secondTap.tapped(tapped, camera, store.getState().local.selectedIds.includes(tapped));
      },
      menu(id) {
        // While selecting several, a click adds or removes, and the menu would undo it.
        if (!multiRef.current && !panMovedRef.current) onSelectRef.current(id);
      },
      dragStart(node, token) {
        longPressRef.current.cancel();
        // A mouse drags from a shorter way than a tap may slip, so the press's own move (onMove) may not have said so.
        secondTap.forget();
        // A hover plate would travel with the drag and cover the squares it crosses.
        setHoveredId(null);
        // Dragging a selected token moves the rest of the selection with it, those this member may move, and everything each of them carries.
        const stage = node.getStage() ?? stageRef.current;
        const parts = dragPartsRef.current(token, selectedIdsRef.current);
        const named = new Set(parts.named.map((t) => t.id));
        const moved = draggedIds([...named], (id) => groupMembers(linksRef.current.allTokens, id, named));
        const followers: { token: ViewToken; node: Konva.Node }[] = [];
        for (const { id, rootId } of moved) {
          if (id !== rootId) parts.rootOf.set(id, rootId);
          const member = id === token.id ? undefined : tokensByIdRef.current.get(id);
          const n = member ? stage?.findOne(`#${id}`) : undefined;
          if (member && n) followers.push({ token: member, node: n });
        }
        dragRef.current = { node, tokenId: token.id, pressed: token, cancelled: false, refused: false, outgoing: null, followers, homes: [], ...parts };
        // Place freely once waits for its own token's drag: a drag of another token ends it.
        if (placing.getState().tokenId !== null && placing.getState().tokenId !== token.id) endPlacing();
        if (parts.refusal) {
          uiRef.current.notify(parts.refusal);
          stopTokenDrag();
          return;
        }
        // Space and the left button drag the map, not the token under it. A press that closes a popover moves nothing.
        if (gestureRef.current.pointers.size >= 2 || mousePanRef.current || popovers.suppressesTool()) {
          stopTokenDrag();
          return;
        }
        // Counted here, past every token the drag carries, those this board draws no node for included, and before anything is
        // lifted or sent. Not in dragPartsRef, which the arrow keys share: they move by ops, sent in parts, and preview nothing.
        const capped = dragCapRefusal(token.id, moved);
        if (capped) {
          dragRef.current.refused = true;
          uiRef.current.notify(capped);
          stopTokenDrag();
          return;
        }
        if (shownRef.current.kind === "isometric") dragRef.current.homes = gripIso(node, token, parts.lead, followers);
        // Dropping a token never moves the map, a window that a hold before the drag opened included.
        owed.dragged();
        setDraggingId(token.id);
        setCarried(new Set([token.id, ...followers.map((f) => f.token.id)]));
        dragStopsRef.current.start(parts.lead.id, token);
        localDrags.setState({ group: parts.named.length > 1 });
        // Frames carry the drawn spot (docs/design/design-v1-snap-off.md 5.6).
        const grid = sceneGrid(sceneRef.current);
        dragRef.current.outgoing = actions.startDrag(token.id, drawnSpot(grid, token), followers.map((f) => ({ tokenId: f.token.id, ...drawnSpot(grid, f.token) })));
      },
      dragMove(node) {
        const drag = dragRef.current;
        if (!drag || drag.cancelled) return;
        // As it stood when the drag began, as the lead and the followers are, since the node moves from there (LP55-DRAG-1).
        const token = drag.pressed;
        const lone = drag.named.length === 1;
        // A lone lead's preview stays at a wall or a ledge that stops its walk, or the walk of a creature it drags, so its frames do too.
        const leadNode = drag.lead.id === token.id ? node : offsetNode(node, token, drag.lead);
        const free = freeNow(drag);
        if (lone) dragStopsRef.current.frame(leadNode, drag.lead, free);
        // A lone lead's frames carry its route's corners and its cost (docs/design/design-v1-movement.md 6.5), and a group's named tokens
        // their own leg's cost, as the group's label reads it (review AT-ASTRA-15).
        const leadFields = lone ? dragStopsRef.current.frameFields(drag.lead.id) : {};
        const named = lone ? null : new Set(drag.named.map((t) => t.id));
        // A group lands by one offset, cut back where a player's members would cross the scene's edge (drop.ts groupOffsetOnScene), so
        // its label and its spots read where it lands. The frames still carry where each node is drawn.
        const gridNow = sceneGrid(sceneRef.current);
        const drawnFrom = drawnSpot(gridNow, token);
        const asked = { dx: node.x() - drawnFrom.x, dy: node.y() - drawnFrom.y };
        const landsBy = lone ? asked : dragStopsRef.current.groupOffset(drag.named, asked.dx, asked.dy);
        const fieldsOf = (t: ViewToken, x: number, y: number) =>
          lone ? (t.id === drag.lead.id ? leadFields : {}) : named!.has(t.id) ? dragStopsRef.current.groupFields(t, { x: x + landsBy.dx - asked.dx, y: y + landsBy.dy - asked.dy }) : {};
        const own = fieldsOf(token, node.x(), node.y());
        // What follows a token reads the box it counts in: under where it is drawn for a free drag, else back in rules coordinates.
        // A lone drag's lead lands where its plan does, squeezed or not, which the drag's stops write as its line ends (SNAPBUILD-ASTRA-04).
        const planned = lone ? drag.lead.id : null;
        const here = dragAim(token, { x: node.x(), y: node.y() }, free);
        if (token.id !== planned) setSpot(token, here.x + landsBy.dx - asked.dx, here.y + landsBy.dy - asked.dy);
        // Every follower moves by the pressed node's offset from where it was drawn, each from where it is drawn itself.
        const grid = sceneGrid(sceneRef.current);
        const dx = asked.dx;
        const dy = asked.dy;
        const layers = new Set<Konva.Layer>();
        const members: DragMember[] = [];
        const memberFields: FrameFields[] = [];
        for (const f of drag.followers) {
          const was = drawnSpot(grid, f.token);
          const x = was.x + dx;
          const y = was.y + dy;
          f.node.position({ x, y });
          const layer = f.node.getLayer();
          if (layer) layers.add(layer);
          members.push({ tokenId: f.token.id, x: was.x, y: was.y });
          memberFields.push(fieldsOf(f.token, x, y));
          if (f.token.id !== planned) setSpot(f.token, f.token.x + landsBy.dx, f.token.y + landsBy.dy);
        }
        for (const layer of layers) layer.batchDraw();
        // One frame for every token: a free drag's says so, so every device reads the box the drop counts it in as this one does (SNAPBUILD-ASTRA-02).
        const lead = lone && drag.lead.id !== token.id ? drag.followers.findIndex((f) => f.token.id === drag.lead.id) : -1;
        drag.outgoing?.move(groupMove({ at: { x: node.x(), y: node.y() }, free, own, members: memberFields, lead }), drawnFrom, members);
      },
      dragEnd(node, token) {
        const drag = dragRef.current;
        dragRef.current = null;
        altUps.dragEnded(altRef.current);
        if (drag) letGoIso(drag.node, drag.homes);
        setDraggingId(null);
        setCarried(NOT_CARRIED);
        const followers = drag?.followers ?? [];
        if (!drag || drag.cancelled) {
          endPlacing();
          dragStopsRef.current.cancel();
          putBack(node, token, followers, drag && !drag.refused ? drag.outgoing : null);
          return;
        }
        const leadNode = drag.lead.id === token.id ? node : offsetNode(node, drag.pressed, drag.lead);
        // Alt read at the drop, then Place freely once spent on it.
        const free = freeNow(drag);
        const lead = drag.lead;
        const inPlace = linksRef.current.role === "dm" || (ownsTokenRef.current(lead) && !lead.locked);
        endPlacing();
        // A drop made while its route is searched waits at the ghost and lands once it is found (docs/design/design-v1-movement.md 3.1).
        if (drag.outgoing) {
          droppingRef.current.add(drag.outgoing);
          drag.outgoing.drop();
        }
        dragStopsRef.current.drop(leadNode, lead, drag.named, (plan, placed) => landDrop(node, token, followers, drag, drag.outgoing, plan, placed), { free, inPlace }, () => putBack(node, token, followers, drag.outgoing));
      },
    };
  }, [actions, stopTokenDrag, setSpot, clearSpots, popovers, tappedAgain, store, scope, altUps, secondTap, liveCam]);

  const memberMap = members ?? {};
  const below: ViewToken[] = [];
  const above: ViewToken[] = [];
  // The party stays above the sight overlay as it does above the fog, fog or no fog (docs/design/design-v1-maps-vision.md 4.3.7).
  for (const t of tokens) ((fog || sightMode !== null) && drawsAboveFog(t, role, memberMap, characters) ? above : below).push(t);

  /*
   * Where a token placed between squares outlines the box it counts in
   * (docs/design/design-v1-snap-off.md 4): while it is selected or dragged,
   * while a ruler starts or stops on it, and while this device's aimed area
   * catches it. Elsewhere the picture alone shows the place.
   */
  const rulerEnds = useRoomView((s) => rulerTokenIds(s, scene.id));
  const [caughtIds, setCaughtIds] = useState("");
  const outlined = useMemo(() => {
    const words = (ids: string) => (ids === "" ? [] : ids.split(" "));
    return new Set([...selectedIds, ...carried, ...words(rulerEnds), ...words(caughtIds)]);
  }, [selectedIds, carried, rulerEnds, caughtIds]);
  const renderToken = (t: ViewToken, iso: IsoToken | null = null, text?: TokenText) => (
    <TokenNode
      key={t.id}
      token={t}
      scale={cam?.scale ?? 1}
      text={text ?? boardText.get(t.id)}
      lockMark={lockShown(t)}
      decor={carried.has(t.id)}
      selected={selectedSet.has(t.id)}
      active={t.id === activeTokenId}
      draggable={selecting && canDrag(t)}
      inset={drawsInset(sceneGrid(scene), allTokens, t)}
      holes={holes.get(t.id) ?? null}
      iso={iso}
      rulesOutline={t.nudge !== undefined && outlined.has(t.id)}
    />
  );
  // Every chip and badge, then every label, then the plates, over all the tokens and the fog (TokenNode.tsx TokenDecor).
  const decor = (["marks", "label", "plate"] as const).flatMap((part) =>
    tokens
      .filter((t) => !carried.has(t.id) && (part !== "plate" || boardText.get(t.id)?.plate))
      .map((t) => <TokenDecor key={`${part}:${t.id}`} part={part} token={t} scale={cam?.scale ?? 1} text={boardText.get(t.id)} lockMark={lockShown(t)} />),
  );

  const selected = selectedId ? tokensById.get(selectedId) : undefined;
  const group = selectedIds.flatMap((id) => tokensById.get(id) ?? []);
  const barShown = actionBar && selecting && cam && size && draggingId === null;
  // The labels as the board on screen laid them out.
  const shownText = isoShown ? isoText : boardText;

  const stageStyle: CSSProperties = {
    touchAction: "none",
    overscrollBehavior: "none",
    WebkitTouchCallout: "none",
    WebkitUserSelect: "none",
    userSelect: "none",
    cursor: spaceHeld ? "grab" : tool.cursor,
  };

  // The placed labels and plates, for the layers under them to keep clear of (features/layers.ts LayerProps).
  const labelBoxes = useMemo(() => placedTextBoxes(tokens, boardText, scale), [tokens, boardText, scale]);
  const layerProps: LayerProps = { scene, role, scale: cam?.scale ?? 1, fog, labelBoxes };
  // The scene on screen and the part of it the bars leave clear, in cells (boardView.ts): readouts slide into the clear part, and drawing culls by the whole.
  const boardView = useMemo(() => (cam && size ? boardViewsOf(cam, size, { top, right, bottom, left }) : null), [cam, size, top, right, bottom, left]);
  const overlay = fog || OVERLAY_LAYERS.length > 0 || UNDER_DECOR_LAYERS.length > 0;

  // What the isometric board reads beside what Top-down's tree does (relief/IsoBoard.tsx).
  const aboveFogOf = useCallback((t: ViewToken) => drawsAboveFog(t, role, members ?? {}, characters), [role, members, characters]);
  aboveFogRef.current = aboveFogOf;
  const decorTokens = useMemo(() => tokens.filter((t) => !carried.has(t.id)), [tokens, carried]);
  const keepIds = useMemo(() => new Set([...selectedIds, ...(draggingId ? [draggingId] : [])]), [selectedIds, draggingId]);
  const live: Live | null = cam && size ? { camera: cam, viewport: size, view: shown } : null;
  // The view and drawn heights the chrome over the map stands by (boardPick.ts).
  const pick = cam ? pickOfRef.current(cam) : null;
  // The camera the chrome hung on map points stands by: in Isometric the one the canvas last drew, read by each piece only while it shows (liveCamera.ts useChromeCamera).
  const pickOf = useCallback((c: Camera) => pickOfRef.current(c), []);
  const chrome: ChromeCamera | null = cam ? { iso: isoShown, rendered: cam, zoom, pickOf } : null;

  return (
    <div ref={wrapRef} {...GROUND} style={{ position: "absolute", inset: 0, overflow: "hidden" }}>
      {/* An animated map's video and its cover, under both stages (docs/design/design-v1-animated-maps.md 5.2). */}
      <AnimMapHost />
      {size && cam && live ? (
        <>
          {/* Everything with effects mounts once, outside both drawing trees, whichever view shows (ISO-D15). */}
          <AimCatches layer={layerProps} onCatches={setCaughtIds} />
          {CONTROLLERS.map(({ id, Component }) => (
            <Component key={id} {...layerProps} live={live} stage={isoShown ? isoStage : topStage} />
          ))}
          <RemoteDragClock eased={eased} />
          <TokenInteractionContext.Provider value={interaction}>
            <BoardViewContext.Provider value={boardView}>
              <SharedMapImage scene={scene} variant={variant}>
                <TreeShownContext.Provider value={!isoShown}>
                  <Frozen frozen={isoShown}>
                    <Stage
                      key={stageKey}
                      ref={topStageRef}
                      width={isoShown ? 0 : size.width}
                      height={isoShown ? 0 : size.height}
                      // The memo stops camera renders, not its layers' own store subscriptions, so hidden it skips the draws they still ask for.
                      visible={!isoShown}
                      x={cam.x}
                      y={cam.y}
                      scaleX={cam.scale}
                      scaleY={cam.scale}
                      style={stageStyle}
                    >
                      <MapLayer scene={scene} variant={variant} report={!isoShown} />
                      {BOARD_LAYERS.length > 0 ? (
                        <Layer>
                          {BOARD_LAYERS.map(({ id, Component }) => (
                            <Component key={id} {...layerProps} />
                          ))}
                        </Layer>
                      ) : null}
                      <WeatherMount scene={scene} view={TOP_DOWN} width={size.width} height={size.height} />
                      <Layer>
                        {fog && role === "dm" ? <FogStripes sceneId={scene.id} bounds={scene.bounds} tiles={drawnFogTiles} /> : null}
                        {below.map((t) => renderToken(t))}
                        <RemoteDrags tokens={tokens} scale={cam.scale} youId={youId} draggingId={draggingId} eased={eased} />
                        {overlay ? null : decor}
                      </Layer>
                      {overlay ? (
                        <Layer>
                          {sightMode ? <SightOverlay scene={scene} mode={sightMode} /> : null}
                          {fog ? <FogShape sceneId={scene.id} bounds={scene.bounds} tiles={drawnFogTiles} translucent={role === "dm"} /> : null}
                          {above.map((t) => renderToken(t))}
                          {UNDER_DECOR_LAYERS.map(({ id, Component }) => (
                            <Component key={id} {...layerProps} />
                          ))}
                          {decor}
                          {OVERLAY_LAYERS.map(({ id, Component }) => (
                            <Component key={id} {...layerProps} />
                          ))}
                        </Layer>
                      ) : null}
                    </Stage>
                  </Frozen>
                </TreeShownContext.Provider>
                {isoEverRef.current ? (
                  <IsoBoard
                    hidden={!isoShown}
                    stageKey={stageKey}
                    turn={shown.kind === "isometric" ? shown.turn : 0}
                    cam={cam}
                    size={size}
                    scene={scene}
                    role={role}
                    fog={fog}
                    sightMode={sightMode}
                    drawnFogTiles={drawnFogTiles}
                    viewerFog={role === "player" && fog ? fogTiles : null}
                    dmFog={role === "dm" && fog ? drawnFogTiles : null}
                    tokens={tokens}
                    aboveFog={aboveFogOf}
                    renderToken={renderToken}
                    renderDecor={(t, part, at, text) => <TokenDecor key={`${part}:${t.id}`} part={part} token={t} scale={cam.scale} text={text} lockMark={lockShown(t)} atX={at.x} atY={at.y} />}
                    decorTokens={decorTokens}
                    text={isoTextInput}
                    onText={setIsoText}
                    layerProps={layerProps}
                    variant={variant}
                    lowPower={lowPower}
                    keepIds={keepIds}
                    eased={eased}
                    youId={youId}
                    draggingId={draggingId}
                    onStage={setIsoStage}
                    stageStyle={stageStyle}
                    insets={insets}
                  />
                ) : null}
              </SharedMapImage>
            </BoardViewContext.Provider>
          </TokenInteractionContext.Provider>
        </>
      ) : null}
      {cam && size ? (
        // The action bar and the panes over the map are chrome, and take the
        // interface size (features/device/layout.ts). The layer passes taps
        // through to the map (its children take them, globals.css), and what
        // sits at a point of the map gets that point in the layer's pixels.
        <div data-rvtt-pass="" {...smallUi(zoom)} style={{ position: "absolute", inset: 0, pointerEvents: "none", ...chromeZoom(zoom) }}>
          {barShown && selected && chrome ? (
            <AtDrawnCamera chrome={chrome}>
              {({ raw, pick: at }) => {
                // Whether the selected creature stands as a standee or lies flat under the fog, where the chrome over it hangs.
                const stands = standsFor(at, aboveFogOf)(selected);
                const anchor = worldAnchor(raw, selected, at, stands);
                if (group.length >= 2) {
                  return (
                    <GroupActionBar
                      tokens={group}
                      movable={group.filter(canDrag).length}
                      anchor={inZoomed(anchor, zoom)}
                      viewport={sizeInZoomed(size, zoom)}
                      tokenHeight={tokenRise(raw, selected, anchor, zoom, at, stands)}
                      onClose={() => ui.select(null)}
                      onShift={shiftForBar}
                      onClearWindow={clearWindow}
                    />
                  );
                }
                const under = belowLabel(anchor, shownText.get(selected.id));
                return (
                  <TokenActionBar
                    // Keyed by token, so an armed Delete or a half-typed HP entry never carries over to the next token tapped.
                    key={selected.id}
                    token={selected}
                    anchor={inZoomed(under, zoom)}
                    viewport={sizeInZoomed(size, zoom)}
                    tokenHeight={tokenRise(raw, selected, under, zoom, at, stands)}
                    fullAccess={role === "dm" || ownsToken(selected)}
                    drags={plainDrag(selected)}
                    onDetails={() => onOpenDetails(selected.id)}
                    onShift={shiftForBar}
                    onClearWindow={clearWindow}
                    onClose={() => {
                      if (barDismiss(store.getState().local, props.tokenPanelShown === true) === "hide") (props.onHideBar ?? (() => ui.showActions(false)))();
                      else ui.select(null);
                    }}
                  />
                );
              }}
            </AtDrawnCamera>
          ) : null}
          {role === "dm" && chrome && paneMap.size ? <LabelPaneHost scene={scene} tool={tool.id} chrome={chrome} viewport={sizeInZoomed(paneMap.size, zoom)} insets={insetsInZoomed(paneMap.insets, zoom)} /> : null}
          {role === "dm" && chrome && paneMap.size ? <LightPaneHost scene={scene} chrome={chrome} viewport={sizeInZoomed(paneMap.size, zoom)} insets={insetsInZoomed(paneMap.insets, zoom)} /> : null}
          {role === "dm" && chrome && paneMap.size ? <PinPaneHost scene={scene} tool={tool.id} chrome={chrome} viewport={sizeInZoomed(paneMap.size, zoom)} insets={insetsInZoomed(paneMap.insets, zoom)} {...(pick ? { shown: viewGround(pick) } : {})} /> : null}
          {role === "dm" && chrome && paneMap.size ? <TrapPaneHost scene={scene} tool={tool.id} chrome={chrome} viewport={sizeInZoomed(paneMap.size, zoom)} insets={insetsInZoomed(paneMap.insets, zoom)} /> : null}
          {role === "dm" && chrome ? <PlaceMarkerHost ctx={toolContext} tool={tool.id} scene={scene} view={shown} chrome={chrome} zoom={zoom} viewportKey={`${size.width}x${size.height}:${top},${right},${bottom},${left}`} /> : null}
          {chrome ? <DoorPillHost scene={scene} tool={tool.id} chrome={chrome} viewport={sizeInZoomed(size, zoom)} insets={insetsInZoomed(insets, zoom)} /> : null}
          {chrome ? <ReadoutHost scene={scene} tool={tool.id} chrome={chrome} viewport={sizeInZoomed(size, zoom)} insets={insetsInZoomed(insets, zoom)} /> : null}
          {draggingId === null && chrome ? <StopNoteHost scene={scene} chrome={chrome} viewport={sizeInZoomed(size, zoom)} insets={insetsInZoomed(insets, zoom)} /> : null}
        </div>
      ) : null}
      <div
        ref={boxElRef}
        aria-hidden
        style={{
          display: "none",
          position: "absolute",
          pointerEvents: "none",
          border: `2px dashed ${theme.color.accent}`,
          background: theme.color.accentTint,
          borderRadius: theme.radius.xs,
        }}
      />
    </div>
  );
}

/**
 * Chrome hung on map points at the camera the canvas last drew: renders
 * its child with that camera, again each time the board's scheduler draws
 * a new one, and only while it is mounted (liveCamera.ts useChromeCamera).
 */
function AtDrawnCamera(props: { chrome: ChromeCamera; children: (at: ChromeAt) => ReactNode }) {
  const at = useChromeCamera(props.chrome, true);
  return at ? <>{props.children(at)}</> : null;
}

/**
 * The point under a token's label that the bar's clearing move keeps
 * clear: OFFSET_Y (34 px) under the token (barDock.ts clearShift), room
 * for a label of two lines. A taller label under the token, or its plate,
 * pushes it further down, so the bar never hides it.
 */
function belowLabel(anchor: Point, text: TokenText | undefined): Point {
  const block = text?.plate ?? text?.label;
  if (!text || !block || block.y < text.heightPx) return anchor;
  // The anchor is the token's foot: its box's bottom, or in Isometric its ring's (useBoardText.ts footPx).
  return { x: anchor.x, y: anchor.y + Math.max(0, block.y + block.height - (text.footPx ?? text.heightPx) + 4 - 34) };
}

/**
 * The screen point under a token's bottom center, where its action bar
 * hangs: in Isometric, under its ring at its drawn base (design 5.4).
 */
function worldAnchor(cam: Camera, token: ViewToken, pick: BoardPick, stands: boolean): Point {
  const fp = footprint(token);
  return footAnchor(cam, pick, { x: token.x, y: token.y, w: fp.w, h: fp.h }, tokenBase(pick, token, stands));
}

/** How far a token's top stands above the point under its label, in the chrome's pixels (barDock.ts clearShift's `tokenHeight`): in Isometric, its standee's art box's top. */
function tokenRise(cam: Camera, token: ViewToken, anchor: Point, zoom: number, pick: BoardPick, stands: boolean): number {
  const fp = footprint(token);
  return (anchor.y - headAnchor(cam, pick, { x: token.x, y: token.y, w: fp.w, h: fp.h }, tokenBase(pick, token, stands)).y) / zoom;
}
