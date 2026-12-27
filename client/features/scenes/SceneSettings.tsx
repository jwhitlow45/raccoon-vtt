import { Fragment, useEffect, useId, useRef, useState } from "react";
import type { AutoWalls, RoomState, Scene } from "#shared/model.ts";
import { MAX_SCENE_CELLS, type OpOf } from "#shared/protocol.ts";
import { autoWallsOf } from "#shared/rules/autoWalls.ts";
import { FLOOR_WORDS, floorsOf, openFloor } from "#shared/rules/floors.ts";
import { gridOfShape, isHex, sceneGrid } from "#shared/rules/grid.ts";
import { LossRow } from "../../components/DeletePart.tsx";
import { useExpansionFocus } from "../../components/expansionFocus.ts";
import { ErrorText } from "../../components/Field.tsx";
import { useFoldMark } from "../../components/foldMark.ts";
import { aboutOf, Act, ActFile, Acts, ChooseLong, ChooseOne, Leave, Line, Part, Parts, Remove, TickBox, Together, TurnOn, Type } from "../../components/kinds/index.ts";
import { Loading } from "../../components/Loading.tsx";
import { Help, Note } from "../../components/Panel.tsx";
import { SettingRow } from "../../components/SettingRow.tsx";
import { useArmed } from "../../components/useArmed.ts";
import { useEscapeDiscard } from "../../lib/escape.ts";
import { SAVED_VALUE_ATTR, useUnsavedInput } from "../../lib/sheetSwipe.ts";
import { theme } from "../../lib/theme.ts";
import type { ViewKind } from "../../lib/view.ts";
import { useRoomScope } from "../../state/scope.ts";
import { useReloadHold } from "../../state/reloadHold.ts";
import { useAssets, useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { calibrationFromCounts, fitBounds, imageSquares, sameCalibration } from "../grid/calibrate.ts";
import { copyUrls, importSearch, IMPORT_WAIT_MS, nameGivesSize, replacementFound, searchOnImport, type ImportWait } from "../grid/findGrid.ts";
import { showOutcome } from "../grid/outcome.ts";
import { shapeChanged, useGridStore } from "../grid/store.ts";
import { useFindGrid, useLandLater, useSwitchRefusal } from "../grid/useFindGrid.ts";
import { shapeRefusal, ShapeRow } from "../grid/ShapeRow.tsx";
import { HEX_LIMITS, SHAPE_HELP, sceneCellWord, shapeChoice, sizeWords, storedShape, type ShapeChoice } from "../grid/words.ts";
import { isVideoFile } from "../animmap/firstFrame.ts";
import { MapVideoHelp, ProbeHost, StillPick, UseStillOnly, useVideoUpload } from "../animmap/MapVideoRow.tsx";
import { useServerAnimatedMaps } from "../animmap/status.ts";
import { animatedUploadText, mapAccept, stepText, VIDEO_PICK_HELP } from "../animmap/upload.ts";
import { PasteStatus, usePasteTarget } from "../images/PasteImage.tsx";
import { MapExport } from "../mapexport/MapExport.tsx";
import { BlockMovementSetting } from "../movement/SceneSetting.tsx";
import { PhasesSection } from "../phases/PhasesSection.tsx";
import { thisDevice } from "../uvtt/limits.ts";
import { isoOffered, suggestedKind, SUGGESTED_VIEW, SUGGESTED_VIEW_HELP, VIEW_NAMES } from "../view/choice.ts";
import { LightSettings, useWallless, VisionSettings } from "../vision/VisionSettings.tsx";
import { SceneWeather } from "../weather/WeatherSettings.tsx";
import { useServerRoomSoundState } from "../sound/engine/store.ts";
import { ColorInput, NumberInput, Slider } from "./controls.tsx";
import { fogsWithFirstMap, nameCellPx, refitsToNamedMap, replacement, viewFromCamera, type MapAsset } from "./create.ts";
import { useStartFraming } from "./FrameView.tsx";
import { SceneFold } from "./SceneFold.tsx";
import { sceneGroupSummary, sceneSoundSummary } from "./sceneSummary.ts";
import { FloorsGroup, type FloorsAsk } from "./FloorsGroup.tsx";
import { HiddenHere, Module } from "../modules/Gate.tsx";
import { floorSettingsLine } from "./floorWords.ts";
import { SceneSoundSettings, useSceneSoundNames } from "./SceneSoundSettings.tsx";
import { SCENE_GROUP_ICONS, SCENE_GROUP_LABELS, useSceneFolds, type SceneGroup } from "./settingsFolds.ts";
import { currentStageCamera } from "./stageCamera.ts";
import { uploadErrorText, uploadMap } from "./upload.ts";
import { layoutWidth } from "../device/layout.ts";
import type { PanelClose } from "../panels.ts";

/**
 * Settings of the scene the DM is looking at, grouped by what the DM is
 * doing (docs/design/design-v1-scenes-reorg.md 3): the scene's name under
 * "This scene", apart from New scene above it (docs/design/design-v1-design-pass.md
 * 4.1), then Light and weather, the group changed in play, open on every
 * width, then the setup groups: Scene sound (the preset Move players
 * starts), Fog and vision (everything that decides what reaches players,
 * features/vision/VisionSettings.tsx), Map image, Grid, Walls and movement,
 * Size and view, and Export. The scene's delete is in its row's three dots
 * alone (SceneMenu.tsx). Each group folds (SceneFold.tsx), with its icon
 * and, folded, what it holds (sceneSummary.ts), the setup groups starting
 * folded (lib/folds.ts SCENES_FOLDS). Every change is one op, so it shows
 * at once and undo covers it, and a setting that is on or
 * off is a switch named by the setting (docs/design/design-v1-visual.md
 * 3.7), never a button named by its state.
 */
export function SceneSettings(props: { scene: Scene; close: PanelClose; floorsAsk?: FloorsAsk | null }) {
  const { scene } = props;
  const actions = useRoomActions();
  const ui = useRoomUi();
  const scope = useRoomScope();
  const startFraming = useStartFraming();
  const fold = useSceneFolds();
  const group = (key: SceneGroup, value: string) => ({ title: SCENE_GROUP_LABELS[key], icon: SCENE_GROUP_ICONS[key], ...fold(key), value });
  const update = (patch: OpOf<"scene.update">["patch"]) => actions.dispatch({ t: "scene.update", sceneId: scene.id, patch });
  const feetPerCell = useRoomView((s) => s.view?.meta.settings.feetPerCell ?? 5);
  const size = sizeWords(sceneGrid(scene), scene.bounds, feetPerCell);
  // Scene sound shows only while the server offers sound files, as the Sound panel's line did: with the switch off nothing plays to save (SoundPanel.tsx).
  const sound = useServerRoomSoundState() === "on";
  const soundNames = useSceneSoundNames(scene);
  const wallless = useWallless(scene);
  // Folded, the warning would otherwise be out of sight, so what the fold holds says it first (D-261102-932).
  const players = group("players", `${wallless ? "No walls · " : ""}${sceneGroupSummary(scene, "players")}`);

  const saveView = () => {
    // A phone's sheet hides most of the map, so the DM frames the view with the sheet closed (FrameView.tsx).
    if (layoutWidth() < theme.layout.wideMinWidth) {
      startFraming(scene.id);
      props.close();
      return;
    }
    const live = currentStageCamera(scope);
    if (live) update({ defaultView: viewFromCamera(live) });
  };

  return (
    <Parts>
      <Part title="This scene">
        <Together>
          <NameField key={scene.id} name={scene.name} onSave={(name) => update({ name })} />
          {/* Every group below sets the floor on screen, and Floors says which that is (docs/design/design-v1-floors.md 7.1). */}
          {scene.floor ? <Help>{floorSettingsLine(scene.floor.name)}</Help> : null}
        </Together>
      </Part>

      <div style={{ minWidth: 0 }}>
        <FloorsGroup scene={scene} fold={fold("floors")} {...(props.floorsAsk !== undefined ? { ask: props.floorsAsk } : {})} />

        <SceneFold {...group("light", sceneGroupSummary(scene, "light"))} search="scenes.light">
          <Fragment key={scene.id}>
            <LightSettings scene={scene} />
            <SceneWeather scene={scene} />
          </Fragment>
        </SceneFold>

        {sound ? (
          <Module id="sound">
            <SceneFold {...group("sound", sceneSoundSummary(soundNames))} search="scenes.sound">
              <SceneSoundSettings key={scene.id} scene={scene} />
            </SceneFold>
          </Module>
        ) : null}

        <SceneFold {...players} search="scenes.players">
          <VisionSettings key={scene.id} scene={scene} wallless={wallless} />
        </SceneFold>

        <SceneFold {...group("map", sceneGroupSummary(scene, "map"))} search="scenes.map">
          <Fragment key={scene.id}>
            <MapImageRow scene={scene} close={props.close} />
            <PhasesSection scene={scene} />
          </Fragment>
        </SceneFold>

        <SceneFold {...group("grid", sceneGroupSummary(scene, "grid"))} search="scenes.grid">
          <GridStyle key={scene.id} scene={scene} onChange={(grid) => update({ grid })} close={props.close} />
        </SceneFold>

        <SceneFold {...group("walls", sceneGroupSummary(scene, "walls"))} search="scenes.walls">
          <Fragment key={scene.id}>
            <BlockMovementSetting scene={scene} />
            <ChooseLong label="Automatic walls" search="scenes.walls.auto" hint={AUTO_WALLS_NOTE[autoWallsOf(scene)]} value={autoWallsOf(scene)} onChange={(e) => update({ autoWalls: e.target.value as AutoWalls })}>
              {AUTO_WALLS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </ChooseLong>
            <Module id="builder">
              <Together>
                <Line>
                  <Act
                    search="scenes.walls.builder"
                    onClick={() => {
                      ui.setTool("build");
                      props.close({ placing: true });
                    }}
                  >
                    Open the builder
                  </Act>
                </Line>
                <LossRow lost="Clearing takes away every floor, wall, door, height, stair, label, light and stamp.">
                  <Remove about={scene.id} onRemove={() => actions.dispatch({ t: "build.clear", sceneId: scene.id })}>Clear the build</Remove>
                </LossRow>
              </Together>
            </Module>
          </Fragment>
        </SceneFold>

        <SceneFold {...group("scene", sceneGroupSummary(scene, "scene"))} search="scenes.size">
          <Fragment key={scene.id}>
            <SettingRow name={size.name} help={size.holds ?? undefined} wide>
              <div style={{ display: "flex", alignItems: "center", gap: theme.space(2) }}>
                <NumberInput label={size.across} value={scene.bounds.w} min={1} max={MAX_SCENE_CELLS} onChange={(w) => update({ bounds: { ...scene.bounds, w } })} />
                <span aria-hidden>×</span>
                <NumberInput label={size.down} value={scene.bounds.h} min={1} max={MAX_SCENE_CELLS} onChange={(h) => update({ bounds: { ...scene.bounds, h } })} />
              </div>
            </SettingRow>
            <SettingRow name="Background">
              <ColorInput label="Background color" value={scene.background} onChange={(background) => update({ background })} />
            </SettingRow>
            <SettingRow name="Starting view" help={scene.defaultView ? "The scene opens where you saved it." : "The scene opens fitted to the screen."} wide>
              <Acts>
                <Act search="scenes.size.save-view" onClick={saveView}>
                  Save current view
                </Act>
                {scene.defaultView ? <Act onClick={() => update({ defaultView: null })}>Clear</Act> : null}
              </Acts>
            </SettingRow>
            {isoOffered ? (
              <Module id="isometric">
                <SuggestedView scene={scene} onChange={(suggestedView) => update({ suggestedView })} />
              </Module>
            ) : null}
          </Fragment>
        </SceneFold>

        <SceneFold {...group("export", sceneGroupSummary(scene, "export"))} search="scenes.exports">
          <MapExport key={scene.id} scene={scene} />
        </SceneFold>
      </div>

      {/* Where hidden Floors and Weather come back (docs/design/design-v1-features.md 6, the sceneSettings home). */}
      <HiddenHere home="sceneSettings" />
    </Parts>
  );
}

const VIEWS: readonly { value: ViewKind; label: string }[] = [
  { value: "topDown", label: VIEW_NAMES.topDown },
  { value: "isometric", label: VIEW_NAMES.isometric },
];

/**
 * The view devices that follow the scene show on it
 * (docs/design/design-v1-isometric-view.md 7): Top-down, which stores nothing, or
 * Isometric. Each device may pick its own view instead, from the View
 * button, and a pick holds until it follows the scene again.
 */
function SuggestedView(props: { scene: Scene; onChange(view: ViewKind): void }) {
  return (
    <SettingRow name={SUGGESTED_VIEW} help={SUGGESTED_VIEW_HELP} wide>
      {(ids) => <ChooseOne<ViewKind> labelledBy={ids.nameId} describedBy={ids.helpId} value={suggestedKind(props.scene.suggestedView)} choices={VIEWS} onChange={props.onChange} />}
    </SettingRow>
  );
}

/**
 * The walls the builder adds where painted ground meets unpainted ground
 * (docs/design/design-v1-maps-vision.md section 2.1). Each note names the edges its
 * rule walls, so switching says which edges open or close.
 */
const AUTO_WALLS: readonly { value: AutoWalls; label: string }[] = [
  { value: "all", label: "Around every painted cell" },
  { value: "floor", label: "Around floor only" },
  { value: "off", label: "Off" },
];

const AUTO_WALLS_NOTE: Record<AutoWalls, string> = {
  all: "A wall wherever a painted cell meets unpainted ground, water, stairs and pillars included.",
  floor: "A wall wherever stone, wood, grass, dirt or cave meets unpainted ground. Water, difficult ground, rubble, pits, pillars and stairs are not walled in.",
  off: "No automatic walls. Only the walls and doors you draw.",
};

function NameField(props: { name: string; onSave(name: string): void }) {
  const [text, setText] = useState(props.name);
  // Enter saves, and the blur that follows must not save the same name again.
  const saved = useRef(props.name);
  useEffect(() => {
    setText(props.name);
    saved.current = props.name;
  }, [props.name]);
  const save = () => {
    const trimmed = text.trim();
    if (trimmed && trimmed !== saved.current) {
      saved.current = trimmed;
      props.onSave(trimmed);
    } else if (!trimmed) {
      setText(props.name);
    }
  };
  const drop = useEscapeDiscard(() => setText(props.name));
  return (
    <Type
      label="Scene name"
      search="scenes.name"
      {...{ [SAVED_VALUE_ATTR]: props.name }}
      value={text}
      maxLength={80}
      onChange={(e) => {
        drop.onType();
        setText(e.target.value);
      }}
      onFocus={drop.onFocus}
      onBlur={() => (drop.blurSaves() ? save() : undefined)}
      onKeyDown={(e) => {
        drop.onKeyDown(e);
        if (e.key === "Enter") save();
      }}
    />
  );
}

/** The grid lines' look, and for a map image, how its squares line up with the scene's. */
function GridStyle(props: { scene: Scene; onChange(grid: Scene["grid"]): void; close: PanelClose }) {
  const { grid } = props.scene;
  const set = (patch: Partial<Scene["grid"]>) => props.onChange({ ...grid, ...patch });
  return (
    <>
      <TurnOn
        search="scenes.map.grid"
        help={props.scene.map ? `Hide them when the map has its own grid. Tokens and rulers still follow the ${sceneCellWord(props.scene, true)}.` : undefined}
        on={grid.show}
        onChange={(show) => set({ show })}
      >
        Grid lines
      </TurnOn>
      <SettingRow name="Grid color">
        <ColorInput label="Grid color" value={grid.color} onChange={(color) => set({ color })} />
      </SettingRow>
      {grid.show ? (
        <>
          <Slider label="Opacity" value={grid.opacity} min={0.05} max={1} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onChange={(opacity) => set({ opacity })} />
          <Slider label="Line width" value={grid.lineWidth} min={0.5} max={4} step={0.5} format={(v) => `${v} px`} onChange={(lineWidth) => set({ lineWidth })} />
        </>
      ) : null}
      <GridShape scene={props.scene} close={props.close} />
      {props.scene.map ? <MapGrid key={props.scene.id} scene={props.scene} map={props.scene.map} close={props.close} /> : null}
    </>
  );
}

/**
 * The scene's grid shape (docs/design/design-v1-hex-grids.md section 8), beside
 * Line up the grid. A shape the scene's content cannot stand on is off,
 * with the reducer's own words for why (shared/rules/grid.ts
 * `switchRefusal`), and so is every hex shape for a scene that came with
 * its own square grid. A map scene keeps its scale and origin and opens
 * Line up grid, since its art's cells are another shape now (HX-D14).
 */
function GridShape(props: { scene: Scene; close: PanelClose }) {
  const { scene } = props;
  const actions = useRoomActions();
  const ui = useRoomUi();
  const gridStore = useGridStore();
  // A scene's floors line up square for square, so one grid shape holds for all of them (docs/design/design-v1-floors.md 7.1).
  const hasFloors = useRoomView((s) => (scene.floor && s.view ? floorsOf(s.view, scene.id).length > 1 : false));
  const refusal = (c: ShapeChoice) => (s: { view: Parameters<typeof shapeRefusal>[0] | null }) => {
    if (!s.view) return null;
    if (hasFloors && c !== shapeChoice(scene.gridShape)) return FLOOR_WORDS.oneShape(scene.name);
    return shapeRefusal(s.view, scene, c);
  };
  const squares = useRoomView(refusal("squares"));
  const rows = useRoomView(refusal("hexRows"));
  const columns = useRoomView(refusal("hexColumns"));
  const refused: Partial<Record<ShapeChoice, string>> = {};
  for (const [c, why] of [["squares", squares], ["hexRows", rows], ["hexColumns", columns]] as const) if (why !== null) refused[c] = why;
  return (
    <ShapeRow
      name="Grid shape"
      help={SHAPE_HELP}
      value={shapeChoice(scene.gridShape)}
      refused={refused}
      onChange={(gridShape) => {
        if (refused[gridShape] !== undefined) return;
        // A square grid searched for or found stands for nothing on hexes, nor a hex box on squares.
        shapeChanged(gridStore, scene.id, scene.map ? { map: scene.map, from: sceneGrid(scene), to: gridOfShape(storedShape(gridShape)) } : undefined);
        actions.dispatch({ t: "scene.update", sceneId: scene.id, patch: { gridShape } });
        if (scene.map) {
          ui.setTool("grid");
          props.close({ placing: true });
        }
      }}
    />
  );
}

/**
 * A map image's scale: aligning its grid with a box on the map, or by
 * counting the squares across and down the art.
 */
function MapGrid(props: { scene: Scene; map: NonNullable<Scene["map"]>; close: PanelClose }) {
  const { scene, map } = props;
  const actions = useRoomActions();
  const ui = useRoomUi();
  const findGrid = useFindGrid();
  const hex = isHex(sceneGrid(scene));
  const squares = imageSquares(map);
  const [across, setAcross] = useState(squares.across);
  const [down, setDown] = useState(squares.down);
  /** The DM typed a count. Only then can the counts be wrong: the ones filled in are the grid's own. */
  const [countsEdited, setCountsEdited] = useState(false);
  useEffect(() => {
    setAcross(squares.across);
    setDown(squares.down);
    setCountsEdited(false);
  }, [scene.id, squares.across, squares.down]);
  // Only Apply sends counts typed over the grid's own, so a sheet's swipe springs back until then (docs/design/design-v1-sheet-swipe.md 4.5).
  const countsTyped = countsEdited && (across !== squares.across || down !== squares.down);
  useUnsavedInput(countsTyped);
  useFoldMark(countsTyped ? "Square count not applied" : null);
  const counts = calibrationFromCounts(map, across, down);

  const applyCounts = () => {
    const cal = { cellPx: counts.cellPx, originPx: counts.originPx };
    if (!sameCalibration(cal, map)) actions.dispatch({ t: "scene.setGrid", sceneId: scene.id, ...cal });
    const bounds = fitBounds({ ...map, ...cal }, sceneGrid(scene));
    if (bounds.w !== scene.bounds.w || bounds.h !== scene.bounds.h) actions.dispatch({ t: "scene.update", sceneId: scene.id, patch: { bounds } });
  };

  return (
    <>
      <SettingRow
        name="Map grid"
        help={`${formatPx(map.cellPx)} px per ${sceneCellWord(scene)}, first line at ${formatPx(map.originPx.x)}, ${formatPx(map.originPx.y)} of a ${map.widthPx} × ${map.heightPx} image.`}
        wide
      >
        <Together>
          {/* The search's progress and its answer show in Line up grid, which opens over the map it looks at. */}
          <Acts>
            <Act
              onClick={() => {
                ui.setTool("grid");
                props.close({ placing: true });
              }}
            >
              Line up the grid
            </Act>
            <Act
              onClick={() => {
                findGrid(scene.id);
                ui.setTool("grid");
                props.close({ placing: true });
              }}
            >
              Find the grid
            </Act>
          </Acts>
          <Help>Find the grid looks for one drawn on the map and lines up with it.</Help>
        </Together>
      </SettingRow>
      {hex ? <Help>{HEX_LIMITS.counting}</Help> : null}
      {/* Counting assumes squares that start at the image's corner. A grid whose first line sits before the image
          only comes from a Universal VTT file, and counting would slide the image half a square under its walls. */}
      {hex || map.originPx.x < 0 || map.originPx.y < 0 ? null : (
        <SettingRow name="Square count" wide>
          <div style={{ display: "grid", gap: theme.space(1) }}>
            {/* The counts keep their line together, so Apply wraps under them whole on a narrow phone, never beside one of them. */}
            <div style={{ display: "flex", alignItems: "center", gap: theme.space(2), flexWrap: "wrap" }}>
              <div style={{ display: "flex", alignItems: "center", gap: theme.space(2) }}>
                <NumberInput
                  label="Squares across the image"
                  value={across}
                  min={1}
                  max={MAX_SCENE_CELLS}
                  onChange={(n) => {
                    setAcross(n);
                    setCountsEdited(true);
                  }}
                />
                <span aria-hidden>×</span>
                <NumberInput
                  label="Squares down the image"
                  value={down}
                  min={1}
                  max={MAX_SCENE_CELLS}
                  onChange={(n) => {
                    setDown(n);
                    setCountsEdited(true);
                  }}
                />
              </div>
              <Act onClick={applyCounts}>Apply</Act>
            </div>
            {countsEdited && counts.mismatch > 0.02 ? (
              <Note>
                Those counts make squares that are not square ({formatPx(map.widthPx / across)} by {formatPx(map.heightPx / down)} px). Check them.
              </Note>
            ) : (
              <Help>For art whose squares run edge to edge. Also resizes the scene to match.</Help>
            )}
          </div>
        </SettingRow>
      )}
    </>
  );
}

/**
 * The map image's row, first in Map image: adding one to a scene
 * without, replacing it, or removing it.
 *
 * On the scene the players are on, a new image shows on their screens the
 * moment it uploads, so the picker asks first (features 3: the DM prepares
 * privately). A scene's first image also brings the fog a map scene starts
 * with (create.ts `fogsWithFirstMap`), which the DM can decline there.
 */
function MapImageRow(props: { scene: Scene; close: PanelClose }) {
  const { scene } = props;
  const map = scene.map;
  const actions = useRoomActions();
  const ui = useRoomUi();
  const roomId = useRoomView((s) => s.roomId);
  // An open floor of the players' scene shows its new image to players as the players' own floor does (design-v1-floors.md 8.3). Blackout-blind, as the start floor's test was: a blackout lifts onto the new image.
  const playersHere = useRoomView((s) => (s.view ? openFloor(s.view as RoomState, scene.id) : false));
  const hasBuild = useRoomView((s) =>
    Object.values(s.view?.buildChunks ?? {}).some((c) => c?.sceneId === scene.id && (Object.keys(c.cells).length > 0 || Object.keys(c.edges).length > 0)),
  );
  const firstFog = fogsWithFirstMap(scene, hasBuild);
  /** On the players' scene: the DM has read the warning, and the picker is out. */
  const [armed, setArmed] = useArmed(aboutOf(scene.id, playersHere));
  const [fogIt, setFogIt] = useState(true);
  // The picked image reads the fog choice, so a sheet's swipe springs back while the picker is out with it changed (docs/design/design-v1-sheet-swipe.md 4.5).
  useUnsavedInput(armed && !fogIt);
  /*
   * The question opens under the button that asks it. Focus follows: to the
   * picker, which names the warning over it as its description, and back
   * to the button.
   */
  const askRef = useRef<HTMLButtonElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const warningId = useId();
  useExpansionFocus(playersHere && armed, { inside: fileRef, opener: askRef });
  const [upload, setUpload] = useState<{ busy: boolean; waiting: boolean; finding?: boolean; error: string | null; step?: string; video?: boolean }>({ busy: false, waiting: false, error: null });
  useReloadHold(upload.busy, "upload");
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), []);
  // An animated map (docs/design/design-v1-animated-maps.md 4.1): the pickers take a video while the server's switch is on.
  const videos = useServerAnimatedMaps();
  const video = useVideoUpload(roomId);
  const gridStore = useGridStore();
  const room = useRoomStore();
  const assets = useAssets();
  const landLater = useLandLater();
  const refusal = useSwitchRefusal();
  const phaseCount = scene.phases?.length ?? 0;
  /*
   * A key paste lands here only with focus in the row, and on the players'
   * scene only once the DM has confirmed (docs/design/design-v1-paste.md 1.2):
   * the row is on screen whenever the Scenes panel is, and a paste uploads
   * at once, so a Ctrl+V meant for the room must never replace the map.
   * Confirming moves focus into the row, so the rule costs nothing.
   */
  const rowRef = useRef<HTMLDivElement>(null);
  /** On the players' scene before the DM confirms, the row takes no paste by any path: not a key, not the box, not a late answer. */
  const unconfirmed = playersHere && !armed;
  const paste = usePasteTarget(rowRef, {
    accepts: "image",
    takes: unconfirmed ? "none" : "focus",
    disabled: upload.busy || unconfirmed,
    closed: unconfirmed,
    onFile: (f) => {
      if (!unconfirmed) void choose(f, true);
    },
  });

  /** `still` is the DM's own image for a video whose first frame this device could not read. */
  const choose = async (file: File, pasted = false, still?: File) => {
    const animated = !pasted && videos && isVideoFile(file);
    const abort = new AbortController();
    abortRef.current = abort;
    setUpload({ busy: true, waiting: false, error: null, video: animated });
    // A new image is searched for a drawn grid while it uploads, as a new
    // map scene's is (NewScene.tsx). Only the upload tells whether it is
    // the same file, which keeps the grid unsearched, or has the old
    // image's shape, which keeps the grid scaled and only offers a find
    // (create.ts `replacement`).
    const device = thisDevice();
    // Squares and hexes are both looked for. A name's size wins on every grid, read as that grid's cells (D-261101-190).
    // A video's grid is searched on its still, which exists only once the first frame is read.
    let search = !animated && searchOnImport({ source: "image", named: nameGivesSize(file.name) }) ? importSearch(file, device) : null;
    abort.signal.addEventListener("abort", () => search?.cancel());
    const onWaiting = (waiting: boolean) => setUpload((u) => ({ ...u, waiting }));
    try {
      let asset: MapAsset;
      let searchFile: File = file;
      if (animated) {
        const done = await video.run(file, { signal: abort.signal, onWaiting, still, onStep: (step) => setUpload((u) => ({ ...u, step: stepText(step) })) });
        if (!done) {
          // The form asks for a still image now (StillPick).
          setUpload({ busy: false, waiting: false, error: null });
          return;
        }
        asset = done.asset;
        searchFile = done.stillFile;
      } else asset = await uploadMap(roomId, file, { pasted, signal: abort.signal, onWaiting });
      let wait: ImportWait = { answer: null, later: null };
      // The scene as the room holds it as the upload ends: another device may have replaced the map or changed the grid meanwhile, and the new art scales from what is there now.
      const uploaded = room.getState().view?.scenes[scene.id] ?? scene;
      const { map: next, search: searched, kept } = replacement(uploaded.map, asset, uploaded.gridShape);
      const named = nameCellPx(asset, uploaded.gridShape);
      if (searched) {
        search ??= importSearch(searchFile, device);
        setUpload({ busy: true, waiting: false, finding: true, error: null, video: animated });
        wait = await search.afterUpload(copyUrls(device, (variant) => assets.url(asset.id, variant)), IMPORT_WAIT_MS);
      } else search?.cancel();
      if (abort.signal.aborted) {
        wait.later?.cancel();
        video.cancel();
        return;
      }
      setUpload({ busy: false, waiting: false, error: null });
      setArmed(false);
      // The scene as the room holds it now, read before the replacement lands: the grid found and the refit below ask about it, not about the scene as the upload began.
      const held = room.getState().view?.scenes[scene.id] ?? scene;
      const oldMap = held.map;
      const { found, ownGrid } = replacementFound(wait.answer, named !== undefined, next, held, kept);
      // Fog first, so players on this scene never see the map before it.
      if (firstFog && (!playersHere || fogIt)) actions.dispatch({ t: "scene.update", sceneId: scene.id, patch: { fogEnabled: true } });
      // Bounds as the room holds them now: another DM may have resized the scene during the upload, and that edit must not be refit away.
      const bounds0 = held.bounds;
      const refitTo = !found && !wait.later && refitsToNamedMap(oldMap, next, named, bounds0, held.gridShape) ? fitBounds(next, sceneGrid(held)) : null;
      const refit = refitTo && (refitTo.w !== bounds0.w || refitTo.h !== bounds0.h) ? refitTo : null;
      // The refit travels in the replacement's undo step, so one Undo setup takes the new art and its bounds back together.
      const group = refit ? actions.newId() : undefined;
      actions.dispatch({ t: "scene.setMap", sceneId: scene.id, map: next }, group ? { group, groupScope: "setup" } : undefined);
      // A scene with map phases takes new art only in its map's shape, and this device's own
      // prediction has already refused any other with the reducer's words (NOT_SAME_SHAPE). A grid
      // found on art the scene refused belongs to no image it shows, so Line up grid is left alone.
      if (room.getState().view?.scenes[scene.id]?.map?.assetId !== next.assetId) {
        wait.later?.cancel();
        // A video the scene refused with its still is this upload's to clean up.
        video.cancel();
        return;
      }
      video.taken();
      // A replacement keeps the scene as it is, unless a grid was found on
      // new art, which a scene with its own grid is only offered, as art of
      // the old image's shape is one that differs from the grid it keeps
      // (findGrid.ts `replacementFound`), or a phone's search of the copy
      // goes on past the wait, which Line up grid shows. A first image
      // either knows its scale from its name, so the scene fits it now, or
      // the grid tool comes up to find the scale (and fits the scene when
      // applied). Over an old map, a name's scale that restarts the grid
      // refits bounds that were fitted to the old one (refitsToNamedMap).
      const fallback = { cellPx: next.cellPx, originPx: next.originPx };
      if (refitTo) {
        if (refit && group) actions.dispatch({ t: "scene.update", sceneId: scene.id, patch: { bounds: refit } }, { group, groupScope: "setup" });
      } else if (!oldMap || found || wait.later) {
        // The shape the room holds now, not as the upload began: Grid shape may have changed meanwhile, here or on another device.
        const gridShape = room.getState().view?.scenes[scene.id]?.gridShape;
        const landing = { id: scene.id, bounds: bounds0, gridShape, map: next };
        if (found) {
          const at = { x: next.widthPx / 2, y: next.heightPx / 2 };
          showOutcome({ actions, store: gridStore, scene: landing, found, fit: true, at, fallback, ownGrid, refusal: (to) => refusal(landing, to) });
        } else if (wait.later) landLater({ sceneId: scene.id, start: landing, search: wait.later, fallback, ownGrid, kept });
        ui.setTool("grid");
        props.close({ placing: true });
      }
    } catch (err) {
      if (abort.signal.aborted) video.cancel();
      else setUpload({ busy: false, waiting: false, error: animated ? animatedUploadText(err) : uploadErrorText(err) });
    } finally {
      if (abortRef.current === abort) abortRef.current = null;
    }
  };

  /** Stops an upload at any step, and keeps the row as it was. */
  const cancel = () => {
    abortRef.current?.abort();
    video.cancel();
    setUpload({ busy: false, waiting: false, error: null });
    setArmed(false);
  };

  const parts = mapImageParts({ playersHere, armed, busy: upload.busy, failed: upload.error !== null, still: video.pending !== null, map: map !== undefined, video: map?.video !== undefined, firstFog });
  useFoldMark(upload.busy ? busyText(upload) : video.pending ? (video.pending.problem ?? "Needs a still image") : null);
  const label = map ? "Replace map image" : "Add a map image";
  const ways = (words: string) => (
    <>
      <ActFile ref={fileRef} accept={mapAccept(videos)} busy={upload.busy} busyWords={upload.finding ? "Looking for a grid" : "Uploading"} aria-describedby={playersHere ? warningId : undefined} onFiles={(files) => void choose(files[0]!)}>
        {words}
      </ActFile>
      <Act disabled={paste.disabled && !paste.reading} busy={paste.reading} busyWords="Pasting" onClick={paste.press}>
        Paste an image
      </Act>
    </>
  );
  const status = (
    <>
      {/* What a video makes, under the ways to bring an image (docs/design/design-v1-animated-maps.md 4.1). */}
      {videos ? <Help>{VIDEO_PICK_HELP}</Help> : null}
      {/* The button over it says that it uploads, so a screen reader hears that once and no percents. */}
      {upload.busy ? <Loading small delay={0} live={false} text={busyText(upload)} /> : null}
      {video.pending ? (
        <StillPick
          pending={video.pending}
          busy={upload.busy}
          onStill={(still) => void choose(video.pending!.file, false, still)}
          onRetry={() => void choose(video.pending!.file)}
        />
      ) : null}
      {((upload.busy && upload.video) || video.pending) && !parts.step?.cancel ? (
        <Line>
          <Leave onClick={cancel}>Cancel</Leave>
        </Line>
      ) : null}
      <PasteStatus paste={paste} />
      <Loading text="Waiting for the server…" active={upload.waiting} />
      <ErrorText>{upload.error}</ErrorText>
    </>
  );

  return (
    <div ref={rowRef} style={{ position: "relative", minWidth: 0 }}>
      <ProbeHost host={video.host} />
      <Together label="Map image">
        <Help>{map?.video ? <MapVideoHelp video={map.video} /> : map ? `A ${map.widthPx} × ${map.heightPx} px image.` : "No map image yet."}</Help>
        <Acts>
          {parts.asks ? (
            // It stays as its question opens under it, so a double tap on it answers nothing.
            <Act ref={askRef} onClick={() => (parts.step ? fileRef.current?.focus() : setArmed(true))}>
              {`${label}…`}
            </Act>
          ) : (
            ways(label)
          )}
        </Acts>
        {/* Not among the ways to bring an image: it brings none, and on a phone it stood alone under them. Over what they ask, which would move it. */}
        {parts.still ? (
          <Acts>
            <UseStillOnly scene={scene} disabled={upload.busy} />
          </Acts>
        ) : null}
        {parts.step ? (
          <Together label={label}>
            <Note id={warningId}>The players are on this scene. They see the new image as soon as it uploads.</Note>
            {parts.step.fog ? <TickBox label="Start it under fog, so they see only what you reveal" checked={fogIt} onChange={setFogIt} /> : null}
            {parts.step.ways ? <Acts>{ways("Choose the image")}</Acts> : null}
            {status}
            {parts.step.cancel ? (
              <Line>
                <Leave onClick={cancel}>Cancel</Leave>
              </Line>
            ) : null}
          </Together>
        ) : parts.status ? (
          status
        ) : null}
        {parts.fogHelp ? <Help>Fog turns on with the first map, as for a scene made from a map.</Help> : null}
        {map ? (
          <LossRow lost={phaseCount > 1 ? `Removing it takes all ${phaseCount} map phases with it.` : undefined}>
            <Remove about={aboutOf(scene.id, map.assetId, scene.phases?.map((p) => p.id).sort())} onRemove={() => actions.dispatch({ t: "scene.setMap", sceneId: scene.id, map: null })}>Remove map image</Remove>
          </LossRow>
        ) : null}
      </Together>
    </div>
  );
}

/** What an upload is at, for its line and for a screen reader. */
function busyText(upload: { finding?: boolean; step?: string }): string {
  return upload.finding ? "Looking for a grid…" : (upload.step ?? "Uploading…");
}

/**
 * What the Map image row holds in each state.
 *
 * The players' scene asks before the picker opens: the image is theirs to
 * see the moment it uploads. The question opens under the button that asks,
 * and holds the first map's fog choice, the ways to bring an image and
 * Cancel, so it reads before its answers. While an image uploads there the
 * warning stands and Cancel has nothing left to take back.
 *
 * The players may arrive after the pick. Why that image failed then stands
 * under the button that asks, and a video that waits for its still keeps it
 * under the warning, without the other ways: those wait for the question.
 */
export function mapImageParts(s: { playersHere: boolean; armed: boolean; busy: boolean; failed: boolean; still: boolean; map: boolean; video: boolean; firstFog: boolean }): {
  asks: boolean;
  still: boolean;
  step: { fog: boolean; ways: boolean; cancel: boolean } | null;
  status: boolean;
  fogHelp: boolean;
} {
  const step = s.playersHere && (s.armed || s.busy || s.still);
  return {
    asks: s.playersHere,
    still: s.map && s.video,
    step: step ? { fog: s.firstFog, ways: s.armed || s.busy, cancel: !s.busy } : null,
    status: !step && (!s.playersHere || s.failed),
    fogHelp: !s.playersHere && s.firstFog,
  };
}

function formatPx(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
}
