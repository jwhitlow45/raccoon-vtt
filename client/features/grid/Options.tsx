import { useCallback, useId, useState, type ReactNode } from "react";
import { useStore } from "zustand";
import type { RoomState, Scene } from "#shared/model.ts";
import type { ProjectedState } from "#shared/project.ts";
import { cameWithGrid, cellWord, isHex, sceneGrid, type Grid } from "#shared/rules/grid.ts";
import { useDelayed } from "../../components/Loading.tsx";
import { usePressGuard } from "../../components/rowsInPlace.ts";
import { KEY_REPEATS } from "../../lib/heldKey.ts";
import { theme } from "../../lib/theme.ts";
import { focusMap, mapFocusSlot } from "../../pages/mapFocus.ts";
import { useScoped } from "../../state/scope.ts";
import { useRoomActions, useRoomUi, useRoomView } from "../../state/view.ts";
import { OptButton, OptionsStrip, StripText, StripWait, ValueChip, type StripLine } from "../measure/controls.tsx";
import { calibrationFromBox, fitBounds, nearestLines, renumberedBox, sameCalibration, standingBox, steppedBox, stoppedAtEdge, type CalBox } from "./calibrate.ts";
import { applyGrid, foundLine, putBack } from "./outcome.ts";
import { boxCalibration, endFinding, noteFor, useGridStore, type Fallback, type FoundNote } from "./store.ts";
import { useFindGrid, useSwitchRefusal } from "./useFindGrid.ts";

/**
 * Line up grid's line (docs/design/design-v1-design-pass.md 2.4 rule 5): a
 * search's wait once it has lasted the shared delay, muted, its line kept
 * as a reading's; else "Grid saved" in the success green, what the last
 * search said, or the hint. `waiting` is whether Apply would change
 * anything.
 */
export function gridLine(input: { slow: boolean; stopped?: string | null; note: FoundNote | null; saved: string | null; waiting: boolean; grid: Grid }): StripLine {
  if (input.slow) return { tone: "hint", finding: true, content: <StripWait text="Looking for a grid…" /> };
  if (input.stopped) return { tone: "status", content: input.stopped };
  if (input.saved) return { tone: "status", content: input.saved };
  if (input.note) return foundLine(input.note, input.grid, input.waiting);
  return { tone: "hint", content: isHex(input.grid) ? HEX_HINT : "Drag a box over 3 by 3 squares of the art, then fit it by its corners." };
}

/** One canonical pixel per nudge: on the largest maps a thirtieth of a square or less. */
const STEP = 1;

/** Why a nudge went no further at the image's edge. */
export const STOPPED = "Stops at the image's edge. Drag the box to start the grid elsewhere.";

/**
 * How each part of a room's state is kept on a scene's cells, so that
 * giving them other numbers would move it against the art: by the scene it
 * names, by the scene it is keyed by, or not at all. A new part must be
 * listed here, or the typecheck fails.
 */
export const KEPT_BY: Record<keyof RoomState | keyof ProjectedState, "scene" | "key" | "chunk" | "link" | "fall" | null> = {
  buildChunks: "chunk",
  // What players remember of the map, by cell.
  memory: "scene",
  memoryBy: "scene",
  labels: "scene",
  stamps: "scene",
  lights: "scene",
  pins: "scene",
  drawings: "scene",
  templates: "scene",
  tokens: "scene",
  traps: "scene",
  fogTiles: "scene",
  fogAll: "scene",
  exploredTiles: "scene",
  exploredAny: "scene",
  exploredBy: "scene",
  fogDrafts: "key",
  floorLinks: "link",
  falls: "fall",
  // The scene itself: a floor's cells line up with the other floors' (`standsOn`).
  scenes: null,
  // Worked out from what is listed above.
  sight: null,
  sightAll: null,
  holders: null,
  // Nothing in these has a place on a scene.
  saveOutcomes: null,
  meta: null,
  members: null,
  characters: null,
  encounter: null,
  encounterHistory: null,
  handouts: null,
  handoutDocs: null,
  log: null,
  trapLog: null,
  trapSeen: null,
  reminded: null,
  dmLogShed: null,
  monsters: null,
  srdImages: null,
  savedEncounters: null,
  journal: null,
  rolls: null,
  casts: null,
  companionBlocks: null,
  playedScenes: null,
  memoryShared: null,
  openFloors: null,
  numbering: null,
  clock: null,
  sounds: null,
  playlists: null,
  playing: null,
};

type Kept = { sceneId?: string; to?: string; from?: string } & Record<string, unknown>;

/** Whether anything stands on the scene's cells. */
export function standsOn(view: object, sceneId: string): boolean {
  const room = view as Record<string, Record<string, Kept> | undefined> & { scenes?: Record<string, { floor?: unknown }> };
  if (room.scenes?.[sceneId]?.floor !== undefined) return true;
  // A chunk stays behind after its last wall or painted cell is erased.
  const built = ["cells", "edges", "walls", "heights", "up", "rough"];
  return Object.entries(KEPT_BY).some(([part, by]) => {
    if (by === null) return false;
    const all = room[part] ?? {};
    if (by === "key") return Object.hasOwn(all, sceneId);
    return Object.values(all).some(
      (t) =>
        (t.sceneId === sceneId || (by === "link" && t.to === sceneId) || (by === "fall" && t.from === sceneId)) &&
        (by !== "chunk" || built.some((k) => Object.keys((t[k] as object | undefined) ?? {}).length > 0)),
    );
  });
}

/**
 * The grid tool's options (docs/design/design-v1-tool-options.md 9.10): Apply,
 * Use default after an import applied a grid it found, Find the grid
 * (docs/design/design-v1-grid-detect.md section 6), the nudges behind a chip, and
 * the box's square size. Applying sends one `scene.setGrid` (and, when
 * the scene should match the map, one `scene.update` for its size).
 * Resize scene and Grid lines are always in ⋯. While nothing waits to be
 * applied and no search runs, Done stands in Apply's place and leaves the
 * tool, since a disabled Apply read as work still to do. After Apply the
 * line says the grid is saved until the box moves again.
 *
 * On a hex scene (docs/design/design-v1-hex-grids.md HX-D12) the box holds 7
 * hexes and the words say hexes. Find the grid looks for squares and
 * hexes on any scene, and a sure find of another shape switches the
 * scene's shape with its grid (docs/design/design-v1-grid-detect.md 10.7), which
 * Use default after an import puts back.
 */
export default function GridOptions() {
  const sceneId = useRoomView((s) => s.sceneId);
  const scene = useRoomView((s) => (s.sceneId ? s.floorView?.scenes[s.sceneId] : undefined));
  const gridState = useGridStore();
  const box = useStore(gridState, (s) => s.box);
  const fitScene = useStore(gridState, (s) => s.fitScene);
  const found = useStore(gridState, (s) => s.found);
  const finding = useStore(gridState, (s) => s.finding);
  const occupied = useRoomView((s) => (s.sceneId && s.view ? standsOn(s.view, s.sceneId) : false));
  const stopped = useStore(gridState, (s) => s.stopped);
  const actions = useRoomActions();
  const findGrid = useFindGrid();
  const refusal = useSwitchRefusal();
  /** The box last applied and the search's note it had then, to say so until the box moves or a search or Use default says something new. */
  const [applied, setApplied] = useState<{ box: CalBox; found: FoundNote | null } | null>(null);
  const searching = finding !== null && finding.sceneId === sceneId;
  // A search says it is looking once the wait shows (Loading.tsx), so a quick answer never flashes it. Find the grid says "Finding…" at once.
  const slow = useDelayed(searching);
  const ui = useRoomUi();
  const mapFocus = useScoped(mapFocusSlot);
  const doneHintId = useId();
  // OptButton passes neither a description nor a key handler on, so Done's own element takes both.
  const doneRef = useCallback(
    (el: HTMLButtonElement | null) => {
      if (!el) return;
      // Apply turns into Done on the same element, so an Enter held past Apply would go on to leave the tool.
      const once = (e: KeyboardEvent) => {
        if (e.key === "Enter" && e.repeat) e.preventDefault();
      };
      el.setAttribute("aria-describedby", doneHintId);
      el.addEventListener("keydown", once);
      return () => {
        el.removeAttribute("aria-describedby");
        el.removeEventListener("keydown", once);
      };
    },
    [doneHintId],
  );

  if (!scene || !sceneId) return null;
  const map = scene.map;
  if (!map) return <OptionsStrip tool="Line up grid" line={{ tone: "hint", content: "This scene has no map image. Add one in the Scenes panel." }} slots={[]} />;
  const grid = sceneGrid(scene);
  const hex = isHex(grid);
  const cell = cellWord(grid);
  if (!box) return <OptionsStrip tool="Line up grid" line={{ tone: "hint", content: hex ? HEX_HINT : "Drag a box over three by three squares of the map." }} slots={[]} />;

  const cal = boxCalibration(box, found, sceneId, grid);
  const bounds = fitBounds({ ...map, ...cal }, grid);
  const changed = !sameCalibration(cal, map);
  const resize = fitScene && (bounds.w !== scene.bounds.w || bounds.h !== scene.bounds.h);
  // A nudge is a move by hand, so it ends a search as a drag does.
  const nudge = (dx: number, dy: number, dsize: number) => {
    endFinding(gridState, sceneId);
    // The step is taken from `cal`, the grid on screen.
    const edge = cameWithGrid(scene) ? "free" : occupied ? "stop" : "reduce";
    const next = steppedBox(cal, box, dx, dy, dsize, grid, edge);
    // A move that leaves the grid as it was is at the edge. The box stays, so what the line said of it still holds.
    const stuck = dsize === 0 && sameCalibration(calibrationFromBox(next, grid), cal);
    gridState.setState(stuck ? { stopped: box } : { box: next, stopped: stoppedAtEdge(next) ? next : null });
  };
  const waiting = changed || resize;
  const saved = applied?.box === box && applied.found === found && !waiting;
  // A search's note stands while the box is where the search left it.
  const left = noteFor(found, sceneId, grid);
  const note = left?.box === box ? left : null;

  const apply = () => {
    gridState.setState({ stopped: null });
    // Another device can have put something on the scene since a size step chose its origin among equal lines. A drag is sent as it shows.
    const to = occupied && renumberedBox(box) && !cameWithGrid(scene) ? nearestLines(cal, map.originPx, grid) : cal;
    let on = box;
    if (!sameCalibration(to, cal)) {
      on = standingBox(to, { ...box });
      gridState.setState({ box: on });
    }
    const size = fitBounds({ ...map, ...to }, grid);
    const grows = fitScene && (size.w !== scene.bounds.w || size.h !== scene.bounds.h);
    applyGrid({ actions, store: gridState, sceneId, cal: sameCalibration(to, map) ? null : to, bounds: grows ? size : null });
    setApplied({ box: on, found });
  };

  // A search that goes on after a phone's upload ends with the tool (tool.tsx `deactivate`), so Done waits for it.
  const done = !waiting && !searching;
  const leave = () => {
    // Done goes with the tool's options, and focus would fall to the page.
    focusMap(mapFocus);
    ui.setTool("select");
  };

  /** Back to the grid, the size and the shape the scene had before an import applied a found grid, as one undo step, unless that shape is refused now. */
  const restoreDefault = (fallback: Fallback) => {
    const now = { id: sceneId, bounds: scene.bounds, gridShape: scene.gridShape, gridFromFile: scene.gridFromFile, map };
    putBack({ actions, store: gridState, scene: now, fallback, refusal: (to) => refusal(now, to) });
  };

  const line = gridLine({ slow, stopped: stopped === box ? STOPPED : null, note, saved: saved ? `Grid saved at ${formatPx(cal.cellPx)} px per ${cell}.` : null, waiting, grid });
  // After an import's find applied a grid, or switched the shape and offered its grid, Use default puts back what the scene had.
  const fallback = note?.outcome === "applied" || note?.switched ? note.fallback : undefined;

  const strip = (
    <OptionsStrip
      tool="Line up grid"
      task={waiting || searching}
      line={line}
      slots={[
        {
          id: "apply",
          priority: 1,
          control: (
            <PrimaryPress done={done}>
              {done ? (
                <OptButton ref={doneRef} tone="primary" ends onClick={leave}>
                  {/* Apply's unseen words hold Apply's width, so the row stays put as one becomes the other. */}
                  <span style={{ display: "grid" }}>
                    <span style={{ gridArea: "1 / 1" }}>Done</span>
                    <span aria-hidden style={{ gridArea: "1 / 1", visibility: "hidden" }}>
                      Apply
                    </span>
                  </span>
                </OptButton>
              ) : (
                <OptButton tone="primary" disabled={!waiting} ends onClick={apply}>
                  Apply
                </OptButton>
              )}
            </PrimaryPress>
          ),
        },
        fallback && {
          id: "useDefault",
          priority: 2,
          control: (
            <OptButton label="Put back the grid the scene started with" onClick={() => restoreDefault(fallback)}>
              Use default
            </OptButton>
          ),
        },
        {
          id: "find",
          priority: 3,
          control: (
            <OptButton label="Look for a grid drawn on the map and line up with it" onClick={() => findGrid(sceneId)}>
              {searching ? "Finding…" : "Find the grid"}
            </OptButton>
          ),
        },
        {
          id: "nudge",
          priority: 2,
          control: (
            <ValueChip label="Nudge" kind="setting" plain heading="Nudge the box" value="nudge" options={[{ key: "nudge", words: "Nudge" }]} title="Move or size the box a pixel at a time">
              <div {...KEY_REPEATS} style={{ display: "flex", flexWrap: "wrap", gap: theme.space(1) }}>
                {/* The same arrows as a list's Move up and Move down: each moves the box one step its way. The size steps zoom, never add (docs/design/design-v1-icons.md 2.3). */}
                <OptButton icon="arrowLeft" label="Nudge the box left" onClick={() => nudge(-STEP, 0, 0)} />
                <OptButton icon="arrowRight" label="Nudge the box right" onClick={() => nudge(STEP, 0, 0)} />
                <OptButton icon="arrowUp" label="Nudge the box up" onClick={() => nudge(0, -STEP, 0)} />
                <OptButton icon="arrowDown" label="Nudge the box down" onClick={() => nudge(0, STEP, 0)} />
              </div>
              <div {...KEY_REPEATS} style={{ display: "flex", flexWrap: "wrap", gap: theme.space(1) }}>
                <OptButton icon="zoomOut" label={`Make the ${cellWord(grid, true)} smaller`} onClick={() => nudge(0, 0, -STEP)} />
                <OptButton icon="zoomIn" label={`Make the ${cellWord(grid, true)} larger`} onClick={() => nudge(0, 0, STEP)} />
              </div>
            </ValueChip>
          ),
        },
        {
          id: "scale",
          priority: 4,
          // Tabular figures at the width of the widest value, so a nudge never moves the controls beside it.
          control: (
            <StripText tabular all={[`${formatPx(cal.cellPx)} px per ${cell}`, `888.88 px per ${cell}`]}>
              {formatPx(cal.cellPx)} px per {cell}
            </StripText>
          ),
        },
        {
          id: "resize",
          priority: 9,
          always: true,
          control: (
            <OptButton label={`Also resize the scene to the ${cellWord(grid, true)} the map covers`} pressed={fitScene} onClick={() => gridState.setState({ fitScene: !fitScene })}>
              {`Resize scene${resize ? ` to ${bounds.w} × ${bounds.h}` : ""}`}
            </OptButton>
          ),
        },
        { id: "gridLines", priority: 9, always: true, control: <GridLinesToggle scene={scene} /> },
      ]}
    />
  );
  return (
    <>
      {strip}
      <span id={doneHintId} hidden>
        Leaves Line up grid. The grid stays as it is.
      </span>
    </>
  );
}

/**
 * The primary button's element stays as Apply turns into Done, so the
 * second click of a double click on Apply would land on Done and leave the
 * tool. A press on Done just after it came up does nothing
 * (components/rowsInPlace.ts `usePressGuard`). Apply takes a press at once.
 */
function PrimaryPress(props: { done: boolean; children: ReactNode }) {
  const guard = usePressGuard([props.done ? "done" : "apply"]);
  return (
    <span style={{ display: "contents" }} {...(props.done ? guard : {})}>
      {props.children}
    </span>
  );
}

/**
 * Whether the app draws its grid. Off for art with a grid of its own. The
 * same setting as the Scenes panel's "Grid lines" switch, with the same
 * fixed name, and pressed while the lines show (docs/design/design-v1-visual.md 3.7).
 */
function GridLinesToggle(props: { scene: Scene }) {
  const actions = useRoomActions();
  const { grid } = props.scene;
  return (
    <OptButton
      label="Draw the app's own lines over the map. Off for art with its own."
      pressed={grid.show}
      onClick={() => actions.dispatch({ t: "scene.update", sceneId: props.scene.id, patch: { grid: { ...grid, show: !grid.show } } })}
    >
      Grid lines
    </OptButton>
  );
}

/** Line up grid's hint on a hex scene (section 8). */
const HEX_HINT = "Drag a box over 3 hexes across. Fine-tune it by its corners.";

function formatPx(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
}
