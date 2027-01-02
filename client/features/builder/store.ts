import { createStore, type StoreApi } from "zustand/vanilla";
import type { CellRect, FloorLink, Label, TerrainId } from "#shared/model.ts";
import { ownEntry } from "#shared/records.ts";
import type { IconName } from "../../components/Icon.tsx";
import { LINK_MODE } from "../floors/linkWords.ts";
import { isId, isOn, keepsOf, oneOf, orNull, steps, wordOf, type Keeps } from "../keeps.ts";
import { scopeSlot, useScoped, type RoomScope } from "../../state/scope.ts";
import { claimShown } from "../modules/gate.ts";
import type { FeatureChoices } from "../modules/store.ts";
import { BRUSH_MAX, BRUSH_MIN, type BrushSize, type Point } from "./cells.ts";
import { LABEL_SIZES } from "./labelEdit.ts";
import type { WingGhost } from "./wingGhost.ts";
import type { WingJoin, WingTap } from "./wingPick.ts";

/**
 * The map builder's choices and its gesture in progress. Local to this
 * device: the build itself only changes through ops, and the canvas draws
 * the unsent part of a gesture from here so it shows under the finger
 * before its op goes out.
 */
export type BuildMode = "paint" | "rect" | "poly" | "erase" | "eraseRect" | "edge" | "label" | "light" | "stamp" | "wing" | "height" | "rough" | "link";
export type EdgeKind = "wall" | "none" | "door" | "secret" | "window" | "clear";

export type BuilderState = {
  mode: BuildMode;
  terrain: TerrainId;
  brush: BrushSize;
  edge: EdgeKind;
  /** Whether a secret door tap marks it found (players see a door) or hidden (players see a wall). */
  secretFound: boolean;
  labelText: string;
  /** Label size in cells. */
  labelSize: number;

  /** Cells a brush stroke has touched and not yet sent, drawn as a preview. */
  unsent: readonly string[];
  /** The rectangle being dragged, in world cells: a room, or an area to erase. */
  rect: { a: Point; b: Point } | null;
  /** Corners tapped so far for a polygon room, on grid intersections. */
  poly: readonly Point[];
  /** The wall run being dragged, as edge keys. */
  run: readonly string[];
  /** The label being dragged, and where to, in world cells. */
  labelMove: { id: string; x: number; y: number } | null;
  /** A short note for the option bar, such as why a tap did nothing. */
  note: string | null;
  /** The party's sight met a cell of the gesture since the last press, so the option bar says they see it as it is built (inSight.ts). */
  inSight: boolean;
  /** On a hex scene, whether a Wall line's points snap to hex corners, else to the 1/64 lattice (docs/design/design-v1-hex-grids.md HX-D7). */
  snapCorners: boolean;
  /** A Wall line's points tapped so far on a hex scene, sent as free walls on Done, and the scene it is drawn on. */
  line: readonly Point[];
  lineScene: string | null;
  /** Where a Wall line's next point would land, under a mouse's hover after the last point. */
  lineAt: Point | null;
  /** A straight Wall line being dragged, its ends snapped as they will be sent. */
  lineDrag: { a: Point; b: Point } | null;
  /** Gestures whose ops wait on the server's answer to their asks (ask.ts), which the option bar says. */
  asking: number;
  /** Between floors: the kind a new pair takes, and the floor next to this one it leads to (null: the floor above, else below). */
  linkKind: FloorLink["kind"];
  linkTo: string | null;
  /** The squares being dragged in Between floors and the rules' first refusal of them, which shows the draft red and fills the note. */
  linkDraft: { rect: CellRect; problem: string | null } | null;
  /** Add a wing's picks (wingPick.ts): the area and the wall the wing joins, on the scene they were picked on. A tapped hex wall waits for an area to be judged against, so `tap` can stand without `join`. */
  wing: WingPicks | null;
  /** The area being dragged in Add a wing, and why the rules refuse it, which shows it red and fills the note. */
  wingDraft: { rect: CellRect; problem: string | null } | null;
  /** Whether the wing pane is open (WingPane.tsx). */
  wingOpen: boolean;
  /** The wing the pane plans, drawn on the map as its ghost (wingGhost.ts). */
  wingGhost: WingGhost | null;
  /** The pane's Edit rooms, which numbers the ghost's rooms. */
  wingEdit: boolean;
  /** The ghost room whose panel the pane shows, by its number, after a tap on it with Edit rooms on (dungeon phase 3, 3.3). */
  wingRoom: number | null;
  /** Add a wing's Generate a dungeon is open (dungeon/WingDungeonDialog.tsx). Apart from the picks, which another scene clears while the dialog stays. */
  wingGenerate: boolean;
  /** A dungeon made there still has answers to come, so its row makes no second one. */
  wingMaking: boolean;
};

/** An end a Between floors press took hold of: moved by its body, resized by its corner handle. `far` is a resize's far square's center when the press began. */
export type LinkGrab = { kind: "move" | "resize"; linkId: string; far?: Point };

export type WingPicks = { sceneId: string; area: CellRect | null; tap: WingTap | null; join: WingJoin | null };

export const TERRAINS: readonly { value: TerrainId; label: string }[] = [
  { value: "stone", label: "Stone" },
  { value: "wood", label: "Wood" },
  { value: "grass", label: "Grass" },
  { value: "dirt", label: "Dirt" },
  { value: "cave", label: "Cave" },
  { value: "water", label: "Water" },
  { value: "difficult", label: "Difficult" },
  { value: "rubble", label: "Rubble" },
  { value: "pit", label: "Pit" },
  { value: "pillar", label: "Pillar" },
  { value: "stairs", label: "Stairs" },
];

/**
 * Each mode's whole name, which its tile shows, the short word the chip
 * shows (docs/design/design-v1-tool-options.md 6.2), and its icon, on its tile and
 * as the chip's glyph (D-261026-3), in the row's order, which the tool's
 * key steps through too. `spoken` is the name a screen reader says where
 * the shown one has a slash, which it would read as "slash": its tile's
 * name, the chip's name and what the key's press says (FU32-SR-NAMES).
 */
export const BUILD_MODES: readonly { value: BuildMode; label: string; spoken?: string; short: string; icon: IconName }[] = [
  { value: "paint", label: "Brush", short: "Brush", icon: "paint" },
  { value: "rect", label: "Rectangle room", short: "Rect room", icon: "shapeBox" },
  { value: "poly", label: "Shape room", short: "Shape room", icon: "shapePolygon" },
  { value: "erase", label: "Erase", short: "Erase", icon: "eraser" },
  { value: "eraseRect", label: "Erase area", short: "Erase area", icon: "eraseArea" },
  { value: "edge", label: "Walls/doors", spoken: "Walls and doors", short: "Walls", icon: "walls" },
  { value: "height", label: "Heights/stairs", spoken: "Heights and stairs", short: "Heights", icon: "heights" },
  { value: "rough", label: "Difficult ground", short: "Difficult", icon: "difficultGround" },
  { value: "label", label: "Label", short: "Label", icon: "mapLabel" },
  { value: "light", label: "Lights", short: "Lights", icon: "light" },
  { value: "stamp", label: "Stamp", short: "Stamp", icon: "stamp" },
  // Picked on any scene. Where no wing can stand, its line says why and its row offers a whole dungeon (Options.tsx).
  { value: "wing", label: "Add a wing", short: "Wing", icon: "wing" },
  // Last, and offered only while the scene has more than one floor (Options.tsx, toolChoices.ts).
  { value: "link", label: LINK_MODE, short: LINK_MODE, icon: "stairwell" },
];

/**
 * A new mode, which drops a shape room's corners, a rectangle's start, a wall run, a Wall line, a wing's area and join with its pane, and the note. A selected stamp stays selected.
 * Add a wing is the Dungeon generator's, so it is refused while that part is hidden on this device, whoever asks (docs/design/design-v1-features.md 8, D-261127-395). The builder is the DM's alone.
 */
export function pickBuildMode(scope: RoomScope, mode: BuildMode, choices?: FeatureChoices): void {
  if (!claimShown("builderMode", mode, "dm", choices)) return;
  scope.get(builderSlot).store.setState({ mode, poly: [], rect: null, run: [], line: [], lineScene: null, lineAt: null, lineDrag: null, linkDraft: null, ...NO_WING });
}

/** Add a wing with nothing picked: what a new mode, another scene or floor, or an added wing leaves (dungeon phase 3, 3.1). The note goes too, since every wing note speaks of picks now gone (LP37-A-WING-4). */
export const NO_WING = { wing: null, wingDraft: null, wingOpen: false, wingGhost: null, wingEdit: false, wingRoom: null, note: null } as const satisfies Partial<BuilderState>;

/** A gesture's bookkeeping that the canvas never draws. */
export type BuilderGesture = {
  /** `group` is the stroke's undo group: its flushes undo as one step. */
  stroke: {
    sceneId: string;
    seen: Set<string>;
    last: Point;
    group: string;
    timer: ReturnType<typeof setInterval>;
    /** Whether a finger draws it, and when it began (cells.ts strokeMaySend). */
    touch: boolean;
    startedAt: number;
  } | null;
  downAt: { screen: Point; world: Point } | null;
  /** The label a press landed on, as it stood then, and where on it, so a drag moves it without a jump. */
  labelGrab: { label: Label; dx: number; dy: number } | null;
  /** The press began while a gesture waited on its asks (ask.ts whileAsking), so its move and lift do nothing. */
  asking: boolean;
  /** A stroke or a drag of the builder's hex gestures (hexPointer.ts): Erase, Difficult ground and Wall lines. */
  hex: HexGesture | null;
  /** Where a Between floors press began, on screen and on the map, and the end it took hold of to move or resize, if any (linkTap.ts). */
  link: { screen: Point; world: Point; grab?: LinkGrab } | null;
  /** Where an Add a wing press began, on screen and on the map (wingPick.ts withWingMode). */
  wing: { screen: Point; world: Point } | null;
};

/** A hex gesture in progress: a brush stroke as `stroke` has it, or a drag from where it began. */
export type HexGesture =
  | { kind: "stroke"; sceneId: string; seen: Set<string>; last: Point; group: string; timer: ReturnType<typeof setInterval>; touch: boolean; startedAt: number }
  | { kind: "drag"; sceneId: string; down: { screen: Point; world: Point } };

/** One Room page's builder (client/state/scope.ts): its choices and gesture. */
export const builderSlot = scopeSlot(
  () => ({
    store: createStore<BuilderState>(() => ({
      mode: "paint",
      terrain: "stone",
      brush: 1,
      edge: "wall",
      secretFound: false,
      labelText: "",
      labelSize: 0.7,
      unsent: [],
      rect: null,
      poly: [],
      run: [],
      labelMove: null,
      inSight: false,
      asking: 0,
      snapCorners: true,
      line: [],
      lineScene: null,
      lineAt: null,
      lineDrag: null,
      linkKind: "stairs",
      linkTo: null,
      linkDraft: null,
      ...NO_WING,
      wingGenerate: false,
      wingMaking: false,
    })),
    /** Where focus goes back as Add a wing's Generate a dungeon closes, set by the options while they are drawn. */
    wingOpener: { find: null as (() => HTMLElement | null) | null },
    /** Label mode's field, which takes the focus when the map is tapped before a word is typed (tool.tsx tapLabel). */
    labelField: { current: null as HTMLInputElement | null },
    gesture: { stroke: null, downAt: null, labelGrab: null, asking: false, hex: null, link: null, wing: null } as BuilderGesture,
  }),
  (b) => {
    if (b.gesture.stroke) clearInterval(b.gesture.stroke.timer);
    b.gesture.stroke = null;
    if (b.gesture.hex?.kind === "stroke") clearInterval(b.gesture.hex.timer);
    b.gesture.hex = null;
  },
);

/**
 * What the builder keeps over a reload, beside its heights, lights and
 * stamps. A secret door set to Found starts over as Hidden, since players
 * see it as it is built. A label's words are typed, and Add a wing's picks
 * are work under way, so neither is a choice to keep.
 */
export const builderKeeps: Keeps = {
  ...keepsOf((scope) => scope.get(builderSlot).store, {
    mode: oneOf(BUILD_MODES),
    terrain: oneOf(TERRAINS),
    brush: steps(BRUSH_MIN, BRUSH_MAX),
    edge: wordOf<EdgeKind>({ wall: true, none: true, door: true, secret: true, window: true, clear: true }),
    labelSize: oneOf(LABEL_SIZES),
    snapCorners: isOn,
    linkKind: wordOf<FloorLink["kind"]>({ stairs: true, ladder: true, opening: true }),
    linkTo: orNull(isId),
  }),
  settle(scope, view) {
    const { store } = scope.get(builderSlot);
    const { linkTo } = store.getState();
    if (linkTo !== null && !ownEntry(view.scenes, linkTo)) store.setState({ linkTo: null });
  },
};

/**
 * The label whose edit pane is open (LabelPane.tsx), if any. A slot of its
 * own rather than part of the builder's state, since the Select tool opens
 * the pane too.
 */
export const labelPaneSlot = scopeSlot(() => createStore<{ labelId: string | null }>(() => ({ labelId: null })));

/**
 * The end whose pane is open in Between floors (LinkPane.tsx), if any, by
 * the id of the end on the floor shown. A slot of its own, as the label
 * pane's is, since the pane is mounted beside the canvas and not in the
 * option bar.
 */
export const linkPaneSlot = scopeSlot(() => createStore<{ linkId: string | null }>(() => ({ linkId: null })));

/** This Room's builder store, for the option bar and the canvas preview. */
export function useBuilderStore(): StoreApi<BuilderState> {
  return useScoped(builderSlot).store;
}

/** Ends whatever gesture was in progress, keeping the DM's choices. A wing's area and join stay, its pane closes with the tool. */
export function resetGesture(store: StoreApi<BuilderState>): void {
  store.setState({ unsent: [], rect: null, poly: [], run: [], labelMove: null, note: null, inSight: false, line: [], lineScene: null, lineAt: null, lineDrag: null, linkDraft: null, wingDraft: null, wingOpen: false, wingGhost: null, wingEdit: false, wingRoom: null });
}
