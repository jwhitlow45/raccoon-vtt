import { Fragment, useId, useRef } from "react";
import type { AutoWalls, RoomState, Scene, SceneMap } from "#shared/model.ts";
import { MAX_SCENE_CELLS, type OpOf } from "#shared/protocol.ts";
import { PHASE_WORDS } from "#shared/reducer/phases.ts";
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
import { useSavedName } from "../../components/useSavedField.ts";
import { useUnsavedInput } from "../../lib/sheetSwipe.ts";
import { heldFormsSlot } from "../../lib/drafts.ts";
import { theme } from "../../lib/theme.ts";
import type { ViewKind } from "../../lib/view.ts";
import { useRoomScope, useScoped } from "../../state/scope.ts";
import { useAssets, useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { calibrationFromCounts, fitBounds } from "../grid/calibrate.ts";
import { copyUrls, importSearch, IMPORT_WAIT_MS, nameGivesSize, replacementFound, searchOnImport, type ImportWait } from "../grid/findGrid.ts";
import { gridOps, showOutcome } from "../grid/outcome.ts";
import { shapeChanged, useGridStore } from "../grid/store.ts";
import { useFindGrid, useLandLater, useSwitchRefusal } from "../grid/useFindGrid.ts";
import { shapeRefusal, ShapeRow } from "../grid/ShapeRow.tsx";
import { HEX_LIMITS, SHAPE_HELP, sceneCellWord, shapeChoice, sizeWords, storedShape, type ShapeChoice } from "../grid/words.ts";
import { MapVideoHelp, ProbeHost, StillPick, UseStillOnly } from "../animmap/MapVideoRow.tsx";
import { mapAccept, VIDEO_PICK_HELP } from "../animmap/upload.ts";
import { PasteStatus, usePasteTarget } from "../images/PasteImage.tsx";
import { MapExport } from "../mapexport/MapExport.tsx";
import { BlockMovementSetting } from "../movement/SceneSetting.tsx";
import { PhasesSection } from "../phases/PhasesSection.tsx";
import { hiddenPhaseLanded, phasePickedFor, PICKED_PHASE_GONE } from "../phases/rules.ts";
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
import { useSquareCount } from "./squareCount.ts";
import { currentStageCamera } from "./stageCamera.ts";
import { useMapUpload, type Landed } from "./mapUploads.ts";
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
  const forms = useScoped(heldFormsSlot);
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
                  <Remove about={scene.id} onRemove={() => forms.knowingly(() => actions.dispatch({ t: "build.clear", sceneId: scene.id }))}>Clear the build</Remove>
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
  const { field } = useSavedName(props.name, props.onSave);
  return <Type label="Scene name" search="scenes.name" maxLength={80} {...field} />;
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
  const count = useSquareCount(scene, map);
  const { across, down } = count;
  useFoldMark(count.typed ? "Square count not applied" : null);
  const counts = calibrationFromCounts(map, across, down);

  const applyCounts = () => {
    count.clear();
    for (const op of gridOps({ ...scene, map }, { cellPx: counts.cellPx, originPx: counts.originPx }, true)) actions.dispatch(op);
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
                  onChange={(n) => count.type({ across: n })}
                />
                <span aria-hidden>×</span>
                <NumberInput
                  label="Squares down the image"
                  value={down}
                  min={1}
                  max={MAX_SCENE_CELLS}
                  onChange={(n) => count.type({ down: n })}
                />
              </div>
              <Act onClick={applyCounts}>Apply</Act>
            </div>
            {/* Only typed counts can be wrong: the ones filled in are the grid's own. */}
            {count.typed && counts.mismatch > 0.02 ? (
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
  const { upload: mapUpload, now: upload, pending, videos, ...row } = useMapUpload(`map:${scene.id}`, roomId, { close: props.close }, { stands: (view) => view.scenes[scene.id] !== undefined });
  const asksAbout = aboutOf(scene.id, playersHere);
  const armed = row.asks === asksAbout;
  const setArmed = (on: boolean) => row.ask(on ? asksAbout : null);
  const { fogIt, setFogIt } = row;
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

  /** The scene as the room holds it now: another device may have changed it since this row was drawn. */
  const sceneNow = () => room.getState().view?.scenes[scene.id];
  /** `still` is the DM's own image for a video whose first frame this device could not read. */
  const choose = (file: File, pasted = false, still?: File) => {
    // Kept with the file, so a video that was given its still or is tried again is for the phase it was picked for.
    const meantFor = pickedOn.get(file) ?? scene;
    pickedOn.set(file, meantFor);
    // A new image is searched for a drawn grid while it uploads, as a new
    // map scene's is (NewScene.tsx). Only the upload tells whether it is
    // the same file, which keeps the grid unsearched, or has the old
    // image's shape, which keeps the grid scaled and only offers a find
    // (create.ts `replacement`).
    const device = thisDevice();
    // Squares and hexes are both looked for. A name's size wins on every grid, read as that grid's cells (D-261101-190).
    // A video's grid is searched on its still, which exists only once the first frame is read.
    mapUpload.search?.search.cancel();
    mapUpload.search = !row.isVideo(file, pasted) && searchOnImport({ source: "image", named: nameGivesSize(file.name) }) ? { file, search: importSearch(file, device) } : null;
    return row.bring<ImportWait>(file, {
      pasted,
      still,
      words: { of: scene.name, still: `${scene.name}'s map video needs a still image. Scene settings asks for it.`, gone: `${scene.name || "Untitled"} was deleted, so its map image was not added.` },
      async find({ asset, image }, { signal, step }) {
        const at = sceneNow();
        if (!at || !replacement(at.map, asset, at.gridShape).search) {
          mapUpload.search?.search.cancel();
          return NO_WAIT;
        }
        const search = mapUpload.search?.search ?? importSearch(image, device);
        mapUpload.search = { file: image, search };
        step({ waiting: false, finding: true });
        const wait = await search.afterUpload(copyUrls(device, (variant) => assets.url(asset.id, variant)), IMPORT_WAIT_MS);
        if (signal.aborted) wait.later?.cancel();
        return wait;
      },
      land: ({ asset }, wait = NO_WAIT, seen) => landImage(asset, meantFor, wait, seen),
    });
  };

  /** Sends a phase its image, and says what the map does not show: that another phase shows by then, or that this one is gone. `landed` hears that it is on the map. */
  const sendImage = (map: SceneMap, phaseId: string, landed: () => void) =>
    actions.dispatch(
      { t: "scene.setMap", sceneId: scene.id, map, phaseId },
      {
        quiet: true,
        onAnswer(answer, refusal, unknown) {
          const now = sceneNow();
          const phase = (id: string | undefined) => now?.phases?.find((p) => p.id === id);
          const [its, shown] = [phase(phaseId), phase(now?.phaseId)];
          // With the connection lost before the answer, the next snapshot says whether it is in.
          const taken = answer === "taken" || (unknown === "snapshot" && its?.assetId === map.assetId);
          if (taken && now?.phaseId === phaseId) landed();
          else if (taken && its && shown) ui.notify(hiddenPhaseLanded(its.name, shown.name));
          else if (refusal && refusal.code !== "gone") ui.notify(refusal.message === PHASE_WORDS.gone ? PICKED_PHASE_GONE : refusal.text, "error");
        },
      },
    );

  /** Puts an image in the room on the scene, as both are now. */
  const landImage = (asset: MapAsset, meantFor: Scene, wait: ImportWait, seen: boolean): Landed => {
    mapUpload.search = null;
    const held = sceneNow();
    if (!held) {
      wait.later?.cancel();
      return { kept: false };
    }
    const phaseId = phasePickedFor(meantFor, held);
    if (phaseId === null) {
      wait.later?.cancel();
      return { kept: true, problem: PICKED_PHASE_GONE };
    }
    setArmed(false);
    const oldMap = held.map;
    // From the scene as it is after the search: another DM may have lined its grid up or changed its shape meanwhile, and the new art keeps that.
    const { map: next, search: searched, kept } = replacement(oldMap, asset, held.gridShape);
    if (!searched) wait.later?.cancel();
    const { answer, later } = searched ? wait : NO_WAIT;
    const named = nameCellPx(asset, held.gridShape);
    const { found, ownGrid } = replacementFound(answer, named !== undefined, next, held, kept);
    // Fog first, so players on this scene never see the map before it. It was picked for a first map, and another DM's may be there by now.
    if (firstFog && !oldMap && (!playersHere || fogIt)) actions.dispatch({ t: "scene.update", sceneId: scene.id, patch: { fogEnabled: true } });
    // Bounds as the room holds them now: another DM may have resized the scene during the upload, and that edit must not be refit away.
    const bounds0 = held.bounds;
    // A scene with phases keeps its size: all of them share one grid, which the image does not change.
    const refitTo = !found && !later && !held.phases && refitsToNamedMap(oldMap, next, named, bounds0, held.gridShape) ? fitBounds(next, sceneGrid(held)) : null;
    const refit = refitTo && (refitTo.w !== bounds0.w || refitTo.h !== bounds0.h) ? refitTo : null;
    // The refit travels in the replacement's undo step, so one Undo setup takes the new art and its bounds back together.
    const group = refit ? actions.newId() : undefined;
    // A phase can go before its image arrives, so that one is said to be in only once the room has it.
    let said: string | null = null;
    const ends = (words: string): Landed => {
      if (phaseId === undefined) return { kept: true, words };
      if (!seen) said = words;
      return { kept: true };
    };
    if (phaseId !== undefined) sendImage(next, phaseId, () => void (said !== null && ui.notify(said)));
    else actions.dispatch({ t: "scene.setMap", sceneId: scene.id, map: next }, group ? { group, groupScope: "setup" } : undefined);
    // A scene with map phases takes new art only in its map's shape, and this device's own
    // prediction has already refused any other with the reducer's words (NOT_SAME_SHAPE). A grid
    // found on art the scene refused belongs to no image it shows, so Line up grid is left alone.
    const now = sceneNow();
    const landed = phaseId === undefined ? now?.map : now?.phases?.find((p) => p.id === phaseId);
    if (landed?.assetId !== next.assetId) {
      later?.cancel();
      return { kept: false };
    }
    // The map shows another phase, so there is nothing to line up.
    if (phaseId !== undefined && phaseId !== held.phaseId) {
      later?.cancel();
      return { kept: true };
    }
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
    const linesUp = !refitTo && (!oldMap || found !== null || later !== null);
    const done = `${held.name} has its map image.`;
    if (refit && group) actions.dispatch({ t: "scene.update", sceneId: scene.id, patch: { bounds: refit } }, { group, groupScope: "setup" });
    if (!linesUp) return ends(done);
    // The shape the room holds now, not as the upload began: Grid shape may have changed meanwhile, here or on another device.
    const landing = { id: scene.id, bounds: bounds0, gridShape: sceneNow()?.gridShape, map: next };
    let lined = false;
    if (found) {
      const at = { x: next.widthPx / 2, y: next.heightPx / 2 };
      lined = showOutcome({ actions, store: gridStore, scene: landing, found, fit: true, at, fallback, ownGrid, refusal: (to) => refusal(landing, to) })?.outcome === "applied";
    } else if (later) landLater({ sceneId: scene.id, start: landing, search: later, fallback, ownGrid, kept });
    // The next step takes the map. It waits for the DM who has left the row or the scene for something else meanwhile.
    if (seen && room.getState().sceneId === scene.id) {
      ui.setTool("grid");
      (mapUpload.place?.close ?? props.close)({ placing: true });
    }
    return ends(lined ? done : `${done} Its grid is not lined up yet.`);
  };

  /** Stops an upload at any step, and keeps the row as it was. */
  const cancel = () => {
    row.cancel();
    setArmed(false);
  };

  const parts = mapImageParts({ playersHere, armed, busy: upload.busy, failed: upload.error !== null, still: pending !== null, map: map !== undefined, video: map?.video !== undefined, firstFog });
  useFoldMark(upload.busy ? busyText(upload) : pending ? (pending.problem ?? "Needs a still image") : null);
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
      {pending ? <StillPick says={mapUpload.says} pending={pending} busy={upload.busy} onStill={(still) => void choose(pending.file, false, still)} onRetry={() => void choose(pending.file)} /> : null}
      <PasteStatus paste={paste} />
      <Loading text="Waiting for the server…" active={upload.waiting} />
      <ErrorText ref={mapUpload.says}>{upload.error}</ErrorText>
      {parts.cancel ? (
        <Line>
          <Leave onClick={cancel}>Cancel</Leave>
        </Line>
      ) : null}
    </>
  );

  return (
    <div ref={rowRef} style={{ position: "relative", minWidth: 0 }}>
      <ProbeHost host={mapUpload.host} />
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

/** The scene as it was when each file was picked for its map. */
const pickedOn = new WeakMap<File, Scene>();

/** No search ran, or none the image still asks for. */
const NO_WAIT: ImportWait = { answer: null, later: null };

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
 * warning stands. Cancel stops an upload anywhere, and the wait for a still.
 *
 * The players may arrive after the pick. Why that image failed then stands
 * under the button that asks, and a video that waits for its still keeps it
 * under the warning, without the other ways: those wait for the question.
 */
export function mapImageParts(s: { playersHere: boolean; armed: boolean; busy: boolean; failed: boolean; still: boolean; map: boolean; video: boolean; firstFog: boolean }): {
  asks: boolean;
  still: boolean;
  step: { fog: boolean; ways: boolean } | null;
  cancel: boolean;
  status: boolean;
  fogHelp: boolean;
} {
  const step = s.playersHere && (s.armed || s.busy || s.still);
  return {
    asks: s.playersHere,
    still: s.map && s.video,
    step: step ? { fog: s.firstFog, ways: s.armed || s.busy } : null,
    cancel: step || s.busy || s.still,
    status: !step && (!s.playersHere || s.failed),
    fogHelp: !s.playersHere && s.firstFog,
  };
}

function formatPx(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
}
