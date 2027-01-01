import { usePreview } from "../dm/previewContext.ts";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useStore } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { LIMITS } from "#shared/limits.ts";
import type { FloorLink, TerrainId } from "#shared/model.ts";
import { cellWord, isHex, sceneGrid, SQUARES, type Grid } from "#shared/rules/grid.ts";
import { useRoomScope, useScoped } from "../../state/scope.ts";
import { useRoomActions, useRoomUi, useRoomView } from "../../state/view.ts";
import { ChoiceRows, ChoiceTiles, OptInput, OptionsStrip, PickCloses, StripWait, ValueChip, type Slot, type StripLine } from "../measure/controls.tsx";
import { OptAct, OptChoose, OptLeave, OptMain, OptRemove, OptTurnOn, Stepper } from "../measure/optionKinds.tsx";
import { CANCEL, FINISH } from "../../pages/optionsLayout.ts";
import { Icon } from "../../components/Icon.tsx";
import { aboutOf } from "../../components/kinds/asking.ts";
import { useDelayed } from "../../components/Loading.tsx";
import { theme } from "../../lib/theme.ts";
import { BRUSH_MAX, BRUSH_MIN } from "./cells.ts";
import { LABEL_SIZES } from "./labelEdit.ts";
import { lightModeHint, sceneHasLights } from "./lightTap.ts";
import { BUILD_MODES, builderSlot, NO_WING, pickBuildMode, TERRAINS, useBuilderStore, type BuildMode, type EdgeKind, type WingPicks } from "./store.ts";
import { dragHint, readyHint, WING_MAKING, WING_TAP, wingNoWall, wingNoWallWords, wingOff, wingWarnings } from "./wingPick.ts";
import { TERRAIN_SWATCHES } from "./textures.ts";
import { closePolygon } from "./tool.tsx";
import { finishWallLine } from "./hexPointer.ts";
import { heightSlot, type HeightShape, type RoughChoice } from "./heights/store.ts";
import { BUILD_IN_SIGHT } from "./inSight.ts";
import { BUILD_ASKING } from "./ask.ts";
import { useStampSlots } from "./stamps/StampOptions.tsx";
import { HEX_SHAPES, useHeightHint, useHeightSlots } from "./heights/HeightOptions.tsx";
import { LightChip } from "../lights/LightOptions.tsx";
import { HEX_LIMITS } from "../grid/words.ts";
import { SCENES_FULL } from "../scenes/floorSource.ts";
import { KIND_GROUP, linkHint, KIND_NAMES, toChoice, TO_GROUP } from "../floors/linkWords.ts";
import { chosenTarget, linkTargets } from "./linkTap.ts";
import { claimShown } from "../modules/gate.ts";
import { Module, useFeatureChoicesHere } from "../modules/Gate.tsx";

const EDGES: readonly { value: EdgeKind; label: string }[] = [
  { value: "wall", label: "Wall" },
  { value: "door", label: "Door" },
  { value: "secret", label: "Secret door" },
  { value: "window", label: "Window" },
  { value: "none", label: "No wall" },
  { value: "clear", label: "Remove" },
];

/** Walls and doors on a hex scene (HX-D7): each choice draws Wall lines, and there are no grid edges for No wall to take a wall off. */
const HEX_EDGES: readonly { value: EdgeKind; label: string }[] = EDGES.filter((e) => e.value !== "none");

/** What a gesture does on a hex scene, for the modes it builds by hexes (HX-D9). */
const HEX_EDGE_HINTS: Record<EdgeKind, string> = {
  wall: "Tap points for a wall line, then Done, or drag for a straight wall.",
  door: "Tap points for a door, then Done, or drag for one. Tap a door to open, lock or close it.",
  secret: "Tap points for a secret door, then Done, or drag for one.",
  window: "Tap points for a window, then Done, or drag for one.",
  none: "Tap points for a wall line, then Done, or drag for a straight wall.",
  clear: "Tap a wall, door or window to remove it.",
};
const HEX_HINTS = {
  erase: "Drag to erase walls, doors, windows, heights, stairs, difficult ground, labels, stamps and lights.",
  eraseRect: "Drag from corner to corner to erase everything inside.",
} as const;


const HINTS: Record<Exclude<BuildMode, "edge" | "light" | "height" | "rough" | "link" | "wing">, string> = {
  paint: "Drag to paint. Two fingers or a right-drag move the map.",
  rect: "Drag from corner to corner.",
  poly: "Tap corners, then tap the first one to close.",
  erase: "Drag to erase floor and everything on it: walls, doors, windows, heights, stairs, difficult ground, labels, stamps and lights.",
  eraseRect: "Drag from corner to corner to erase everything inside.",
  label: "Type, then tap the map. Tap a label to edit or delete it, or drag it to move it. In the other modes a tap builds instead.",
  stamp: "Tap the map to place the stamp. Tap a stamp to select it, drag it to move it, and use its handles to turn or resize it. Snap turns in 15 degree steps and moves in half cells.",
};

const EDGE_HINTS: Record<EdgeKind, string> = {
  wall: "Tap an edge, or drag along a grid line. Tap a wall again to take it off.",
  door: "Tap an edge for a door, or drag for a wide one. Tap a door to open, lock or close it. Remove takes it off.",
  secret: "Tap an edge for a secret door, or tap one again to take it off.",
  window: "Tap an edge, or drag along a grid line. Tap a window again to take it off.",
  none: "Tap or drag along a wall around floor to take that wall away.",
  clear: "Tap or drag to remove walls, doors, windows and No wall marks. Walls around floor come back.",
};

/** What painting a terrain does to a walk (docs/design/design-v1-movement.md 3.4), for the hint of a mode that paints it. */
const TERRAIN_COST = "Difficult and Rubble cost double to walk through. Water costs double without a swim speed.";

/**
 * The modes a hex scene cannot use (section 6): painted ground stays
 * square. Walls and doors, Erase, Erase area, Difficult ground and from H3
 * Height mode build by hexes, and lights, stamps and labels keep their own
 * hints.
 */
const HEX_LEFT_OUT: ReadonlySet<BuildMode> = new Set<BuildMode>(["paint", "rect", "poly"]);

/** The line a hex scene shows for a mode it leaves out, or null where the mode keeps its own hint. */
export function hexBuilderLine(mode: BuildMode, g: Grid): string | null {
  return isHex(g) && HEX_LEFT_OUT.has(mode) ? HEX_LIMITS.builder : null;
}

/** The brush's width as the stepper speaks it, in the scene's cell word. */
export function brushWords(n: number, g: Grid): string {
  return `${n} ${cellWord(g, n !== 1)}`;
}

function hint(mode: Exclude<BuildMode, "wing">, edge: EdgeKind, secretFound: boolean, hasLights: boolean, heightHint: string, terrain: TerrainId, g: Grid, kind: FloorLink["kind"]): string {
  const limit = hexBuilderLine(mode, g);
  if (limit !== null) return limit;
  if (isHex(g) && mode === "edge") {
    if (edge === "secret") return `${HEX_EDGE_HINTS.secret} ${secretFound ? "Players see a door." : "Players see a wall."}`;
    return HEX_EDGE_HINTS[edge];
  }
  if (isHex(g) && (mode === "erase" || mode === "eraseRect")) return HEX_HINTS[mode];
  if (mode === "light") return lightModeHint(hasLights);
  if (mode === "height" || mode === "rough") return heightHint;
  if (mode === "link") return linkHint(kind, isHex(g));
  const costs = terrain === "difficult" || terrain === "rubble" || terrain === "water";
  if ((mode === "paint" || mode === "rect" || mode === "poly") && costs) return `${HINTS[mode]} ${TERRAIN_COST}`;
  if (mode !== "edge") return HINTS[mode];
  if (edge === "secret") {
    return secretFound
      ? "Tap a secret door to mark it found: players see a door. Tap it again to take it off."
      : "Tap an edge for a hidden door: players see a wall. Tap it again to take it off.";
  }
  return EDGE_HINTS[edge];
}

/** A terrain's swatch, in its chip and above its tile's name. */
function TerrainSwatch(props: { terrain: TerrainId }) {
  return <span aria-hidden style={{ display: "block", width: theme.icon.md, height: theme.icon.md, boxSizing: "border-box", borderRadius: theme.radius.xs, background: TERRAIN_SWATCHES[props.terrain], border: `${theme.line.border}px solid ${theme.color.border}` }} />;
}

/**
 * The builder's options (docs/design/design-v1-tool-options.md 9.9): what a
 * gesture does on the line, then the mode, Undo and Redo, and each mode's
 * own controls, with Clear build always in ⋯. A room with corners or a
 * selected stamp is a task: its controls lead, and the builder's own drop
 * by 3.
 */
export default function BuilderOptions() {
  // Everything but the stroke in progress, so painting does not re-render the row.
  const builderState = useBuilderStore();
  const scope = useRoomScope();
  const choices = useFeatureChoicesHere();
  const s = useStore(
    builderState,
    useShallow((b) => ({
      mode: b.mode,
      terrain: b.terrain,
      brush: b.brush,
      edge: b.edge,
      secretFound: b.secretFound,
      labelText: b.labelText,
      labelSize: b.labelSize,
      poly: b.poly,
      line: b.line,
      lineScene: b.lineScene,
      snapCorners: b.snapCorners,
      note: b.note,
      inSight: b.inSight,
      asking: b.asking > 0,
      linkKind: b.linkKind,
      linkTo: b.linkTo,
      wing: b.wing,
      wingOpen: b.wingOpen,
      wingMaking: b.wingMaking,
      wingGenerate: b.wingGenerate,
    })),
  );
  // A gesture waiting on its asks says so once the wait shows (Loading.tsx), so a quick answer never flashes it.
  const asking = useDelayed(s.asking);
  const sceneId = useRoomView((v) => v.sceneId);
  const scene = useRoomView((v) => (v.sceneId ? v.floorView?.scenes[v.sceneId] : undefined));
  const scenes = useRoomView((v) => v.view?.scenes);
  const hasLights = useRoomView((v) => (v.sceneId ? sceneHasLights(v.floorView?.lights, v.sceneId) : false));
  const actions = useRoomActions();
  const historyUnavailable = useRoomView((s) => s.connection !== "open" || !!s.history?.pending);
  const preview = usePreview() !== null;
  const historyBlocked = historyUnavailable || preview;
  const held = useRoomView((s) => s.buildHeldSince !== undefined);
  const ui = useRoomUi();
  const sceneShape = scene ? sceneGrid(scene) : SQUARES;
  const heightHint = useHeightHint(scene?.autoWalls, s.mode === "rough", sceneShape);
  const heightSlots = useHeightSlots(s.mode === "rough", sceneShape);
  // ⋯ in this row, where focus goes back from the stamp picker when the chooser waits behind it.
  const row = useRef<HTMLDivElement>(null);
  const more = useCallback(() => row.current?.closest('[role="toolbar"]')?.querySelector<HTMLElement>("[data-rvtt-more] button") ?? null, []);
  const stamps = useStampSlots({ more });
  const hexRoughSlots = useHexRoughSlots();
  // Between floors needs a floor next to this one: a scene of one floor has no such mode, and a mode left over from a floor that has gone steps back to Brush.
  const targets = linkTargets(scenes ? { scenes } : null, sceneId);
  const linking = targets.length > 0;
  const stranded = s.mode === "link" && !linking && scenes !== undefined;
  useEffect(() => {
    if (stranded) pickBuildMode(scope, "paint");
  }, [stranded, scope]);
  // A wing's area and join belong to the scene they were picked on: another scene or floor clears both (dungeon phase 3, 3.1).
  const wingElsewhere = s.wing !== null && s.wing.sceneId !== sceneId;
  useEffect(() => {
    if (wingElsewhere) builderState.setState(NO_WING);
  }, [wingElsewhere, builderState]);
  const wingLine = useWingLine(s.mode === "wing" ? s.wing : null, sceneId);
  const chunks = useRoomView((v) => (s.mode === "wing" ? v.floorView?.buildChunks : undefined));
  const gridShape = scene?.gridShape;
  const noWall = useMemo(() => chunks !== undefined && sceneId !== null && wingNoWall(chunks, { id: sceneId, gridShape }), [chunks, sceneId, gridShape]);
  // Picks and a note left from before the last wall went ask for a wall that is not there. An area dragged as it went lands after, so this follows the picks too.
  const wingStranded = noWall && (s.wing !== null || s.note !== null);
  useEffect(() => {
    if (wingStranded) builderState.setState(NO_WING);
  }, [wingStranded, builderState]);
  const dungeonButton = useRef<HTMLButtonElement>(null);
  const { wingOpener, labelField } = useScoped(builderSlot);
  useEffect(() => {
    // The button where it is drawn and takes a press, else ⋯, whose popover held it or whose row it left as a wall came.
    const find = () => (dungeonButton.current?.isConnected && !dungeonButton.current.disabled ? dungeonButton.current : more());
    wingOpener.find = find;
    return () => {
      if (wingOpener.find === find) wingOpener.find = null;
    };
  }, [wingOpener, more]);
  if (!sceneId || !scene) return null;

  const grid = sceneGrid(scene);
  const hex = isHex(grid);
  const set = builderState.setState;
  const lining = hex && s.mode === "edge" && s.lineScene === sceneId && s.line.length > 0;
  const corners = (s.mode === "poly" && s.poly.length > 0) || lining;
  const stamped = s.mode === "stamp" && stamps.selected;
  // A task's controls lead, and the builder's standing settings drop by 3 (9, "The task rule").
  const drop = corners || stamped ? 3 : 0;
  const terrain = (priority: number): Slot => ({
    id: "terrain",
    priority: priority + drop,
    compact: true,
    control: (
      <ValueChip label="Terrain" kind="choice" value={s.terrain} options={TERRAINS.map((t) => ({ key: t.value, words: t.label, swatch: TERRAIN_SWATCHES[t.value] }))}>
        <PickCloses>
          <ChoiceTiles<TerrainId> label="Terrain" value={s.terrain} options={TERRAINS.map((t) => ({ value: t.value, label: t.label, glyph: <TerrainSwatch terrain={t.value} /> }))} onChange={(terrain) => set({ terrain })} />
        </PickCloses>
      </ValueChip>
    ),
  });
  const brush = (priority: number): Slot => ({
    id: "brush",
    priority,
    control: (
      <Stepper
        label="Brush size"
        value={s.brush}
        step={1}
        min={BRUSH_MIN}
        max={BRUSH_MAX}
        format={(n) => brushWords(n, grid)}
        less="Smaller brush"
        more="Larger brush"
        onChange={(brush) => set({ brush })}
        // Each step is spoken in the group named Brush size: "Brush size, 3 squares".
        live
      />
    ),
  });
  // Add a wing is the Dungeon generator's, so the list leaves it out while that part hides on this device (docs/design/design-v1-features.md 8, D-261127-395). The builder is the DM's.
  const modes = (linking ? BUILD_MODES : BUILD_MODES.filter((m) => m.value !== "link")).filter((m) => claimShown("builderMode", m.value, "dm", choices));
  const wingOffLine = wingOff(scene);
  /** Why no wing can start here, automatic walls off or nothing built. The row then offers Generate a dungeon in place of Generate a wing. */
  const wingBlocked = wingOffLine ?? (noWall ? wingNoWallWords(hex, linking) : null);
  // Every record counts, floors too, as the server counts them.
  const scenesFull = Object.keys(scenes ?? {}).length >= LIMITS.scenesPerRoom;
  // Off from Make on, so focus never goes back to it as the dialog hides. The words wait until it has, since nothing under an open dialog is read out.
  const makingLine: StripLine | null = s.wingMaking && !s.wingGenerate ? { tone: "hint", content: WING_MAKING } : null;
  const blockedLine: StripLine | null = wingBlocked === null ? null : makingLine ?? { tone: wingOffLine !== null ? "warning" : "hint", content: scenesFull ? `${wingBlocked} ${SCENES_FULL}` : wingBlocked };
  const mode = BUILD_MODES.find((m) => m.value === s.mode);
  const modeName = mode?.spoken ?? mode?.label ?? s.mode;

  const slots: (Slot | false)[] = [
    {
      id: "mode",
      priority: 1 + drop,
      // The mode's icon, as on its tile (D-261026-3), by the chips' glyph rule (docs/design/design-v1-tool-options.md 6.2):
      // beside the words where the row has room, and alone where the row's priority-1 controls need the room.
      compact: true,
      glyph: true,
      control: (
        <ValueChip
          label="Builder mode"
          kind="choice"
          value={s.mode}
          valueName={modeName}
          options={modes.map((m) => ({ key: m.value, words: m.short, glyph: <Icon name={m.icon} /> }))}
        >
          <PickCloses>
            <ChoiceTiles<BuildMode>
              label="Builder mode"
              value={s.mode}
              options={modes.map((m) => ({ value: m.value, label: m.label, ...(m.spoken ? { spoken: m.spoken } : null), glyph: <Icon name={m.icon} /> }))}
              onChange={(mode) => pickBuildMode(scope, mode, choices)}
            />
          </PickCloses>
        </ValueChip>
      ),
    },
    // With a stamp selected it comes before the mode, which waits in ⋯ then: each change to the stamp is one step to take back.
    { id: "undo", priority: stamped ? 3 : 2 + drop, control: <OptAct icon="undo" alone="always" title="Undo your last play or board change" shortcut="undo" disabled={preview || (!held && historyBlocked)} onClick={(e) => actions.undo({ control: "builder-undo", detail: e.detail })}>Undo</OptAct> },
    { id: "redo", priority: 4 + drop, control: <OptAct icon="redo" alone="always" title="Redo" data-rvtt-action="redo" shortcut="redo" disabled={held || historyBlocked} onClick={(e) => actions.redo({ control: "builder-redo", detail: e.detail })}>Redo</OptAct> },
  ];
  if (s.mode === "paint") slots.push(terrain(1), brush(3));
  if (s.mode === "rect") slots.push(terrain(1));
  if (s.mode === "erase") slots.push(brush(2));
  if (s.mode === "poly") {
    slots.push(
      terrain(1),
      {
        id: "undoCorner",
        priority: 2,
        control: (
          <OptAct icon="undo" disabled={s.poly.length === 0} onClick={() => set({ poly: s.poly.slice(0, -1) })}>
            Undo corner
          </OptAct>
        ),
      },
      corners && {
        id: "roomCancel",
        priority: CANCEL,
        compact: true,
        control: (
          <OptLeave ends onClick={() => set({ poly: [] })}>
            Cancel
          </OptLeave>
        ),
      },
      {
        id: "closeRoom",
        // The room's own control while it has corners. Before the first corner it does nothing yet, so it waits behind the mode and the terrain.
        priority: corners ? FINISH : 2,
        control: (
          <OptMain disabled={s.poly.length < 3 || s.asking} ends onClick={() => closePolygon({ scene, actions, ui, scope })}>
            Close room
          </OptMain>
        ),
      },
    );
  }
  if (s.mode === "edge") {
    const edges = hex ? HEX_EDGES : EDGES;
    // On hexes No wall has nothing to take away, and a line drawn under it is a wall.
    const edge = hex && s.edge === "none" ? "wall" : s.edge;
    slots.push(
      {
        id: "edge",
        priority: lining ? 4 : 1,
        control: (
          <ValueChip label="Edge" kind="choice" value={edge} options={edges.map((e) => ({ key: e.value, words: e.label }))}>
            <PickCloses>
              <ChoiceRows<EdgeKind> label="Edge" value={edge} options={edges} onChange={(edge) => set({ edge, note: null })} />
            </PickCloses>
          </ValueChip>
        ),
      },
      hex && {
        id: "snapCorners",
        priority: lining ? 5 : 2,
        control: (
          <OptTurnOn title="Snap to hex corners" on={s.snapCorners} onChange={(snapCorners) => set({ snapCorners })}>
            Snap
          </OptTurnOn>
        ),
      },
      s.edge === "secret" && {
        id: "secret",
        priority: 2,
        compact: true,
        control: (
          <OptChoose<"hidden" | "found">
            label="Secret door"
            value={s.secretFound ? "found" : "hidden"}
            onChange={(v) => set({ secretFound: v === "found", note: null })}
            choices={[
              { value: "hidden", label: "Hidden", title: "Players see a wall" },
              { value: "found", label: "Found", title: "Players see a door" },
            ]}
          />
        ),
      },
      lining && {
        id: "undoPoint",
        priority: 2,
        control: (
          <OptAct icon="undo" onClick={() => set(s.line.length > 1 ? { line: s.line.slice(0, -1) } : { line: [], lineScene: null, lineAt: null })}>
            Undo point
          </OptAct>
        ),
      },
      lining && {
        id: "lineCancel",
        priority: CANCEL,
        compact: true,
        control: (
          <OptLeave ends onClick={() => set({ line: [], lineScene: null, lineAt: null })}>
            Cancel
          </OptLeave>
        ),
      },
      lining && {
        id: "lineDone",
        priority: FINISH,
        control: (
          <OptMain disabled={s.line.length < 2 || s.asking} ends onClick={() => finishWallLine({ scene, actions, ui, scope })}>
            Done
          </OptMain>
        ),
      },
    );
  }
  if (s.mode === "height") slots.push(...heightSlots);
  if (s.mode === "rough") slots.push(...(hex ? hexRoughSlots : heightSlots));
  if (s.mode === "label") {
    slots.push(
      { id: "labelText", priority: 1, flex: theme.layout.options.field, control: <OptInput ref={labelField} label="Label text" placeholder="Label text" short="Label" maxLength={80} width={160} value={s.labelText} onChange={(labelText) => set({ labelText, note: null })} /> },
      {
        id: "labelSize",
        priority: 2,
        compact: true,
        control: (
          <OptChoose<number>
            label="Label size"
            value={s.labelSize}
            choices={LABEL_SIZES.map((o) => ({ value: o.value, label: o.label, title: `Size ${o.label}` }))}
            onChange={(labelSize) => set({ labelSize })}
          />
        ),
      },
    );
  }
  if (s.mode === "light") slots.push({ id: "light", priority: 1, control: <LightChip /> });
  if (s.mode === "link") {
    // An opening is a third kind (docs/design/design-v1-floors.md phase 4, 3): a hole onto the floor just below, placed as stairs are.
    const kinds = (["stairs", "ladder", "opening"] as const).map((k) => ({ value: k, label: KIND_NAMES[k] }));
    const to = chosenTarget(targets, s.linkTo);
    const tos = targets.map((t) => ({ value: t.id, label: toChoice(t.dir, t.name) }));
    slots.push(
      {
        id: "linkKind",
        priority: 1,
        control: (
          <ValueChip label={KIND_GROUP} kind="choice" value={s.linkKind} options={kinds.map((k) => ({ key: k.value, words: k.label }))}>
            <PickCloses>
              <ChoiceRows<FloorLink["kind"]> label={KIND_GROUP} value={s.linkKind} options={kinds} onChange={(linkKind) => set({ linkKind })} />
            </PickCloses>
          </ValueChip>
        ),
      },
      to !== null && {
        id: "linkTo",
        priority: 1,
        control: (
          <ValueChip label={TO_GROUP} kind="choice" value={to.id} options={tos.map((t) => ({ key: t.value, words: t.label }))}>
            <PickCloses>
              <ChoiceRows<string> label={TO_GROUP} value={to.id} options={tos} onChange={(linkTo) => set({ linkTo })} />
            </PickCloses>
          </ValueChip>
        ),
      },
    );
  }
  if (s.mode === "stamp") slots.push(...stamps.slots);
  if (s.mode === "wing" && claimShown("builderMode", "wing", "dm", choices)) {
    const ready = s.wing?.sceneId === sceneId && s.wing.area !== null && s.wing.join !== null;
    slots.push(
      wingBlocked !== null
        ? {
            id: "wingDungeon",
            priority: 1,
            control: (
              <Module id="dungeon">
                <OptMain ref={dungeonButton} ends disabled={scenesFull || s.asking || s.wingMaking} onClick={() => set({ wingGenerate: true })}>
                  Generate a dungeon
                </OptMain>
              </Module>
            ),
          }
        : {
            id: "wingGenerate",
            priority: 1,
            control: (
              <Module id="dungeon">
                <OptMain ends disabled={!ready || s.asking || s.wingOpen} onClick={() => set({ wingOpen: true, note: null })}>
                  Generate a wing
                </OptMain>
              </Module>
            ),
          },
    );
  }
  slots.push({
    id: "clearBuild",
    priority: 9,
    always: true,
    control: (
      <OptRemove
        about={aboutOf(sceneId)}
        title="Remove every floor, wall, door, height, stair, difficult ground mark, label, light and stamp on this scene"
        // No builder edit goes while a gesture waits on its asks (ask.ts, D-261027-07).
        disabled={s.asking}
        ends
        onRemove={() => actions.dispatch({ t: "build.clear", sceneId })}
      >
        Clear build
      </OptRemove>
    ),
  });

  return (
    <div ref={row} style={{ display: "contents" }}>
      <OptionsStrip
        tool="Map builder"
        task={corners || stamped}
        line={
          asking
            ? ASKING_LINE
            : s.mode === "wing"
              ? blockedLine ?? (s.note ? { tone: "warning", content: s.note, worded: true } : wingLine)
              : { tone: s.note || s.inSight ? "warning" : "hint", ...(s.note ? { worded: true as const } : {}), content: s.note ?? (s.inSight ? BUILD_IN_SIGHT : hint(s.mode, s.edge, s.secretFound, hasLights, heightHint, s.terrain, grid, s.linkKind)) }
        }
        slots={slots}
      />
      {s.mode === "stamp" ? stamps.picker : null}
    </div>
  );
}

/**
 * Add a wing's line (dungeon phase 3, 3.1): what to drag, then the wall to
 * tap, then the area and join, or the warnings where players would see the
 * wing appear. The warnings read the room, so they are worked out only
 * while both picks stand.
 */
function useWingLine(wing: WingPicks | null, sceneId: string | null): StripLine {
  const scene = useRoomView((v) => (sceneId ? v.floorView?.scenes[sceneId] : undefined));
  const view = useRoomView((v) => v.floorView);
  const area = wing?.sceneId === sceneId ? wing.area : null;
  const join = wing?.sceneId === sceneId ? wing.join : null;
  const warnings = useMemo(() => (view && scene && area && join ? wingWarnings(view, scene, area, join) : []), [view, scene, area, join]);
  const g = sceneGrid(scene ?? {});
  if (area === null) return { tone: "hint", content: dragHint(g) };
  if (join === null) return { tone: "hint", content: WING_TAP };
  if (warnings.length > 0) return { tone: "warning", content: warnings.join(" ") };
  return { tone: "hint", content: readyHint(g, area) };
}

/**
 * Difficult ground mode's slots on a hex scene: Mark or Clear, and the
 * brush in hexes, on the same choices as on squares (heights/store.ts), so
 * a DM's pick carries between scenes. Height mode's own slots name squares.
 */
function useHexRoughSlots(): Slot[] {
  const { store } = useScoped(heightSlot);
  const h = useStore(store, useShallow((v) => ({ rough: v.rough, shape: v.shape })));
  const set = store.setState;
  return [
    {
      id: "rough",
      priority: 1,
      compact: true,
      control: (
        <OptChoose<RoughChoice>
          label="Difficult ground"
          value={h.rough}
          onChange={(rough) => set({ rough })}
          choices={[
            { value: "mark", label: "Mark", title: "Mark difficult ground" },
            { value: "clear", label: "Clear", title: "Clear difficult ground" },
          ]}
        />
      ),
    },
    { id: "heightBrush", priority: 3, compact: true, control: <OptChoose<HeightShape> label="Brush" value={h.shape} onChange={(shape) => set({ shape })} choices={HEX_SHAPES} /> },
  ];
}

/** The builder's line while a gesture's ops wait on the server's answer to its asks (ask.ts): a wait, which holds the map's controls where the answer's note will need them. */
export const ASKING_LINE: StripLine = { tone: "hint", finding: true, content: <StripWait text={BUILD_ASKING} /> };
