import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { LIMITS } from "#shared/limits.ts";
import { MAX_SCENE_CELLS } from "#shared/protocol.ts";
import { gridOfShape } from "#shared/rules/grid.ts";
import type { FoundWork } from "#shared/starter.ts";
import { ErrorText } from "../../components/Field.tsx";
import { useHeld } from "../../components/Held.tsx";
import { Act, ActFile, ActionRow, Acts, ChooseOne, Foot, Leave, Line, Main, Part, Together, Type } from "../../components/kinds/index.ts";
import { Loading } from "../../components/Loading.tsx";
import { MeasuringContext } from "../../components/measuring.ts";
import { Help } from "../../components/Panel.tsx";
import { api, type AssetRow } from "../../lib/api.ts";
import { useUnsavedInput } from "../../lib/sheetSwipe.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomScope } from "../../state/scope.ts";
import { useAssets, useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { copyUrls, importFound, importSearch, IMPORT_WAIT_MS, nameGivesSize, searchOnImport, type ImportSearch, type ImportWait } from "../grid/findGrid.ts";
import { showOutcome } from "../grid/outcome.ts";
import { endFinding, useGridStore } from "../grid/store.ts";
import { useLandLater } from "../grid/useFindGrid.ts";
import { ShapeRow } from "../grid/ShapeRow.tsx";
import { cellWord, HEX_LIMITS, SHAPE_CHOICES, shapeChoice, sizeWords, storedShape, type ShapeChoice } from "../grid/words.ts";
import { isVideoFile } from "../animmap/firstFrame.ts";
import { ProbeHost, StillPick, useVideoUpload } from "../animmap/MapVideoRow.tsx";
import { useServerAnimatedMaps } from "../animmap/status.ts";
import { animatedUploadText, mapAccept, stepText, VIDEO_PICK_HELP } from "../animmap/upload.ts";
import { apartFromStarter } from "../images/library.ts";
import { PasteStatus, usePasteTarget } from "../images/PasteImage.tsx";
import { useEntryBusy, useHandoff } from "../images/roomPaste.ts";
import { loadedStarterWork } from "../starter/catalog.ts";
import { answeredGrid, retainedGrid, starterMapScene, type StarterGrid } from "../starter/mapScene.ts";
import { StarterDialog } from "../starter/StarterDialog.tsx";
import { GenerateDialog } from "../dungeon/GenerateDialog.tsx";
import type { GridKind } from "../dungeon/settings.ts";
import { thisDevice } from "../uvtt/limits.ts";
import { UvttNewScene } from "../uvtt/UvttImport.tsx";
import { partMark } from "../modules/gate.ts";
import { HiddenHere, useModule } from "../modules/Gate.tsx";
import { NewScenePlayersSee, type PlayersSeeValue } from "../vision/PlayersSee.tsx";
import { openMadeScene, sceneRenamed, type Left, type NewSceneKind as Kind } from "./arrival.ts";
import { ColorInput, NUMBER_WIDTH, NumberInput } from "./controls.tsx";
import { builderScene, MAT_BACKGROUND, mapScene, matScene, nameCellPx, nameFromFile, newSceneIntent, newScenePreset, newSceneShape, pickNow, withPlayersSee, type MapAsset, type NewSceneIntent, type SceneInput } from "./create.ts";
import { SCENES_FULL } from "./floorSource.ts";
import { uploadErrorText, uploadMap } from "./upload.ts";
import type { PanelClose } from "../panels.ts";

/** A generated dungeon is a builder scene, so its Players see and grid start as a builder scene's do. */
const startsAs = (k: Kind) => (k === "dungeon" ? "builder" : k);

/** The ways to a new scene: the kinds this form makes, and a Universal VTT file, which brings its own size, grid and name. */
type Way = Kind | "vtt";

const MAT_SIZE = { w: 30, h: 20 } as const;

/** The size a builder scene starts at, and where Generate a dungeon's Custom size starts. */
const BUILDER_SIZE = { w: 40, h: 30 } as const;

const NAME_FROM_FILE = "Without a name, the scene takes the file's.";
const DUNGEON_NEXT = "You pick its size, rooms and theme next, and see the dungeon before you make it.";

const FILE_ON_SQUARES = (
  <>
    A name like <code>crypt_30x20.jpg</code> sets the scale for 30 by 20 squares. Otherwise a grid drawn on the map is looked for, and you check it or line up the grid next.
  </>
);
const FILE_ON_HEXES = (
  <>
    A name like <code>crypt_30x20.jpg</code> sets the scale for 30 hexes across and 20 down. Otherwise a grid drawn on the map is looked for, and you check it or line up the hexes next.
  </>
);

/**
 * Turns the panel scroller's own scroll anchoring off from a create until
 * NewScene's next commit has laid out. A create starts the form over while
 * the DM is scrolled down to Create, so the content shrinks under the view
 * and the scroller's offset is clamped. Chrome keeps the anchor it chose
 * before the clamp, with its old place in the view, and moves the scroller
 * back to it once there is room again: as the new scene's settings drew,
 * Scenes jumped hundreds of px into Light and weather, where the first
 * scene made must scroll to nothing (D-261102-934). With anchoring off
 * through the clamp, Chrome drops that anchor and picks a fresh one where
 * the view is. Off for that one commit only, as a stat block's roll header
 * does (docs/design/design-v1-token-roll-header.md 1.2), so the panel keeps
 * its anchoring for everything else.
 */
function useAnchoringPause(): (from: Element | null) => void {
  const held = useRef<{ box: HTMLElement; prior: string } | null>(null);
  const restore = () => {
    const h = held.current;
    held.current = null;
    if (!h) return;
    // Reading the offset lays the commit out now, with anchoring still off, so its clamp keeps no anchor.
    void h.box.scrollTop;
    h.box.style.overflowAnchor = h.prior;
  };
  useLayoutEffect(restore);
  useLayoutEffect(() => restore, []);
  return useCallback((from) => {
    const box = from?.closest<HTMLElement>("[data-pane-body]") ?? null;
    if (!box || held.current) return;
    held.current = { box, prior: box.style.overflowAnchor };
    box.style.overflowAnchor = "none";
  }, []);
}

/**
 * Creating a scene: a blank battle mat, a scene from a map image, a scene
 * for the map builder (design section 3 of the feature list), a generated
 * dungeon, or whatever a Universal VTT file holds. The DM lands on the new scene, with the next tool
 * ready: grid alignment for a map whose scale is only a guess, the builder
 * for a builder scene or a dungeon.
 *
 * A map whose name gives no size is searched for a drawn grid while it
 * uploads (docs/design/design-v1-grid-detect.md section 6), in a Worker started
 * when the file is picked, or on a phone or an iPad, for a large file, on
 * the server's phone-sized copy once the upload answers (findGrid.ts
 * `importSearchFrom`). A grid found with high confidence goes on the
 * scene as one undo step after it is made, and Line up grid opens on it.
 * A search of the copy still running when the wait ends goes on in Line
 * up grid, as Find the grid's does.
 *
 * A map from the starter packs (docs/design/design-v1-starter-art.md 7) is copied
 * into the room and starts on the grid the catalog measured, so it is
 * never searched and skips grid alignment. One the catalog has no grid,
 * or only a square's size, for opens on Line up grid, as an upload with
 * no size does.
 *
 * Players see (docs/design/design-v1-map-discovery.md 8.1 and 8.2) starts on the
 * room's default for the kind, or Like the scene on the DM's screen, and is
 * applied to whatever the kind makes. It holds still during an upload, so
 * the scene that upload makes is the one the DM chose. An upload or a
 * starter copy holds the choice, Like by its scene's id, and reads that
 * scene from the store once it is done, so what changed meanwhile comes
 * with it, and a scene deleted meanwhile leaves the kind's start, said in
 * a toast.
 *
 * The Grid row (docs/design/design-v1-hex-grids.md HX-D19) starts on the room's
 * New scenes shape for a Battle mat or a Map image and on Squares for a
 * Builder scene or a Dungeon, and changes the shape for this one scene. A starter map
 * starts on squares, its art's own grid, unless the DM picks a hex shape
 * here, and then opens Line up grid. A map image is searched for squares
 * and hexes whatever the Grid row says, and a sure find of one shape alone
 * starts the scene on that shape (docs/design/design-v1-grid-detect.md 10.7).
 *
 * It is a page of its own in the Scenes panel (panels/ScenesPanel.tsx), so
 * the form for a new scene never stands over the settings of the one on
 * screen. It stays mounted while the page is away (`shown`), so Back cuts no
 * upload short and keeps what is filled in, and a picture a paste hands over
 * finds it there (`onShow`). Cancel clears the form and leaves (`onLeave`).
 * During an upload it stops the upload and keeps the form, so the DM can try
 * again.
 *
 * A pick on the page moves nothing between the ways and Players see, nor the
 * foot: what a way needs, and the words that differ by grid, keep the
 * tallest one's room (`SameRoom`), and what only one way has to say stands
 * under Players see. Name, Players see and Grid keep what the DM set as the
 * way changes. `sceneCount` counts floors too, as the server's limit does.
 */
export function NewScene(props: { sceneCount: number; close: PanelClose; shown: boolean; onShow(): void; onLeave(): void }) {
  const scope = useRoomScope();
  const actions = useRoomActions();
  const ui = useRoomUi();
  const roomId = useRoomView((s) => s.roomId);
  const store = useRoomStore();
  const [picked, setWay] = useState<Way | null>("mat");
  const [name, setName] = useState("");
  const [w, setW] = useState<number>(MAT_SIZE.w);
  const [h, setH] = useState<number>(MAT_SIZE.h);
  // Map builder hidden on this device takes the Builder way, and the Dungeon generator the Dungeon way, from another window too, so a form left on one waits for another pick (docs/design/design-v1-features.md 3).
  const builderShown = useModule("builder");
  const dungeonShown = useModule("dungeon");
  if ((picked === "builder" && !builderShown) || (picked === "dungeon" && !dungeonShown)) setWay(null);
  const way = picked;
  /** What this form makes itself, null while the way is a file that makes the scene. */
  const kind: Kind | null = way === "vtt" ? null : way;
  const [background, setBackground] = useState(MAT_BACKGROUND);
  const [file, setFile] = useState<File | null>(null);
  /** The file came from a paste, which may be re-encoded before it uploads (upload.ts). */
  const [pasted, setPasted] = useState(false);
  const [starter, setStarter] = useState(false);
  const starterButton = useRef<HTMLButtonElement>(null);
  /** The choice the starter dialog was opened with, which its copy makes the scene with. */
  const starterIntent = useRef<NewSceneIntent>({ value: "reveal" });
  /** The grid the starter dialog was opened with, as its intent is held. */
  const starterShapeRef = useRef<ShapeChoice | undefined>(undefined);
  /** The form's name, Players see and grid as Generate a dungeon opened, held while its dialog is open as the starter dialog's are. */
  const [generate, setGenerate] = useState<{ name: string; intent: NewSceneIntent; grid: GridKind } | null>(null);
  // The dialog stands outside the form, so the part's hiding ends it here, and its Show brings back no dialog unasked.
  if (generate !== null && !dungeonShown) setGenerate(null);
  const generateButton = useRef<HTMLButtonElement>(null);
  const feetPerCell = useRoomView((s) => s.view?.meta.settings.feetPerCell ?? 5);
  const setting = useRoomView((s) => s.view?.meta.settings.newScenePlayers);
  const shapeSetting = useRoomView((s) => s.view?.meta.settings.newScenes);
  /** The DM's own pick of the grid, null for the kind's start. */
  const [shapePick, setShapePick] = useState<ShapeChoice | null>(null);
  const current = useRoomView((s) => (s.sceneId ? s.view?.scenes[s.sceneId] : undefined));
  /** The DM's own pick of Players see, null for the kind's start. */
  const [seen, setSeen] = useState<PlayersSeeValue | null>(null);
  const [status, setStatus] = useState<{ busy: boolean; waiting: boolean; finding?: boolean; error: string | null; step?: string }>({ busy: false, waiting: false, error: null });
  // An animated map (docs/design/design-v1-animated-maps.md 4.1): the picker takes a video while the server's switch is on.
  const videos = useServerAnimatedMaps();
  const video = useVideoUpload(roomId);
  const animatedFile = (f: File | null, fromPaste: boolean) => f !== null && !fromPaste && videos && isVideoFile(f);
  const abortRef = useRef<AbortController | null>(null);
  /** The search for the picked file's grid, running while the DM fills in the form and the file uploads. */
  const searchRef = useRef<{ file: File; search: ImportSearch } | null>(null);
  const gridStore = useGridStore();
  const assets = useAssets();
  const landLater = useLandLater();
  const stopSearch = () => {
    searchRef.current?.search.cancel();
    searchRef.current = null;
  };
  useEffect(
    () => () => {
      abortRef.current?.abort();
      searchRef.current?.search.cancel();
    },
    [],
  );
  // Only Create sends it, so a sheet's swipe springs back once a name or a size is typed or a map picked (docs/design/design-v1-sheet-swipe.md 4.5), and an update's reload waits. The draft is kept while the page is away, so it holds then too, and the reload's notice says what to do with it.
  const held = JSON.stringify({ name, w, h, background, file: file?.name ?? null, seen, shapePick });
  const [start, setStart] = useState(held);
  useUnsavedInput(held !== start, props.shown || kind ? undefined : "create or cancel your new scene", status.busy ? "upload" : "typed");

  const full = props.sceneCount >= LIMITS.scenesPerRoom;
  const takesPaste = props.shown && way === "map";
  // A paste lands here while the Map image form is open, as a chosen file does: picked, and searched for its grid (docs/design/design-v1-paste.md 1.2).
  const formRef = useRef<HTMLDivElement>(null);
  const limitId = useId();
  const pauseAnchoring = useAnchoringPause();
  /** What a VTT file's few lines keep of the last way's room, up to what the panel shows, so the foot stays where it is as the way changes. */
  const heldRoom = useRef(0);
  useLayoutEffect(() => {
    const el = formRef.current;
    if (el) heldRoom.current = Math.min(el.offsetHeight, el.closest<HTMLElement>("[data-pane-body]")?.clientHeight ?? Number.POSITIVE_INFINITY);
  });
  const paste = usePasteTarget(formRef, { accepts: "image", takes: takesPaste ? "open" : "none", disabled: status.busy || !takesPaste, closed: !takesPaste, onFile: (f) => pickFile(f, true) });

  /** The size a way starts with, and nothing of it the DM's own typing. A color kept from an earlier mat is not either. */
  const startAt = (next: Way) => {
    const size = next === "builder" ? BUILDER_SIZE : next === "mat" ? MAT_SIZE : { w, h };
    setWay(next);
    setW(size.w);
    setH(size.h);
    setStart(JSON.stringify({ name: "", w: size.w, h: size.h, background, file: null, seen: null, shapePick: null }));
  };

  /** Ends the upload in flight and the search for its grid, or a map scene would still be made after the DM moved on. */
  const stopWork = () => {
    abortRef.current?.abort();
    video.cancel();
    stopSearch();
    setStatus({ busy: false, waiting: false, error: null });
  };

  // The name, Players see and the grid stand under every way, so what the DM set there stays.
  const pick = (next: Way) => {
    stopWork();
    startAt(next);
  };

  /** The form as it opens. */
  const startOver = () => {
    setName("");
    setFile(null);
    setSeen(null);
    setShapePick(null);
    startAt("mat");
  };

  const cancel = () => {
    const working = status.busy;
    stopWork();
    if (working) return;
    startOver();
    props.onLeave();
  };

  /** The grid the form shows for a kind: the DM's pick, or the kind's start. */
  const shapeFor = (k: Kind): ShapeChoice => shapePick ?? shapeChoice(newSceneShape(shapeSetting, startsAs(k)));
  /** A starter map keeps its art's squares unless the DM picked a hex shape here. */
  const starterShape = () => (shapePick === null ? undefined : storedShape(shapePick));

  /** The choice the form shows now: the DM's pick, or the room's default for the kind. */
  const intentNow = (k: Kind): NewSceneIntent => newSceneIntent(seen ?? newScenePreset(setting, startsAs(k)), current);
  /** Players see over what the kind starts with, from the room as it is now. */
  const seeing = (scene: SceneInput, k: Exclude<Kind, "dungeon">, intent: NewSceneIntent): SceneInput => {
    const { pick, gone } = pickNow(intent, store.getState().view, k);
    if (gone) ui.notify(gone);
    return withPlayersSee(scene, pick);
  };

  const open = (id: string, tool: string | null, left?: Left | null) => {
    pauseAnchoring(formRef.current);
    openMadeScene(scope, actions, id, left);
    startOver();
    props.onLeave();
    if (tool) {
      ui.setTool(tool);
      props.close({ placing: true });
    }
  };

  // Made offline, the scene can reach the server under a fresh id, which its notice follows.
  const create = (scene: SceneInput) => actions.dispatch({ t: "scene.create", scene }, { onRemint: (ids) => sceneRenamed(scope, ids) });

  const createMat = () => {
    const id = actions.newId();
    create(seeing(matScene({ id, name, w, h, background, gridShape: storedShape(shapeFor("mat")) }), "mat", intentNow("mat")));
    open(id, null);
  };

  const createBuilder = () => {
    const id = actions.newId();
    create(seeing(builderScene({ id, name, w, h, gridShape: storedShape(shapeFor("builder")) }), "builder", intentNow("builder")));
    open(id, "build");
  };

  const createFromAsset = (asset: MapAsset, fileName: string, intent: NewSceneIntent, gridShape: ShapeChoice, wait: ImportWait = { answer: null, later: null }) => {
    const id = actions.newId();
    const shape = storedShape(gridShape);
    const made = mapScene({ id, name: name.trim() || nameFromFile(fileName), asset, gridShape: shape });
    const { hinted } = made;
    const scene = seeing(made.scene, "map", intent);
    create(scene);
    // The scene is made with the guess first, so undo takes a found grid
    // back to it in one step, and Use default puts it back.
    const map = scene.map!;
    const fallback = { cellPx: map.cellPx, originPx: map.originPx };
    // A name's size wins on every grid, read as that grid's cells (D-261101-190).
    const named = hinted;
    const found = importFound(wait.answer, named, map, shape);
    const later = wait.later && !named ? wait.later : null;
    if (found) {
      const at = { x: map.widthPx / 2, y: map.heightPx / 2 };
      showOutcome({ actions, store: gridStore, scene: { id, bounds: scene.bounds, gridShape: shape, map }, found, fit: true, at, fallback });
    } else if (later) {
      // A phone's search of the copy that outlived the wait goes on, and Line up grid shows it.
      landLater({ sceneId: id, start: { id, bounds: scene.bounds, gridShape: shape, map }, search: later, fallback });
    } else wait.later?.cancel();
    // A scale from the file name is usually right. A guess never is.
    open(id, named && !found && !later ? null : "grid");
  };

  const createFromStarter = (row: AssetRow, found: FoundWork, grid: StarterGrid | null, intent: NewSceneIntent, gridShape: ShapeChoice | undefined) => {
    // A starter map is never searched: its grid is the catalog's. A file picked before it is dropped, and so is its
    // search, whether it still runs here or was handed on to Line up grid after an upload (useLandLater).
    stopSearch();
    const running = gridStore.getState().finding;
    if (running) endFinding(gridStore, running.sceneId);
    const id = actions.newId();
    const made = starterMapScene({ id, name, asset: { id: row.id, width: row.width, height: row.height }, work: found.work, grid, ...(gridShape && gridShape !== "squares" ? { gridShape } : null) });
    const { aligned } = made;
    const scene = seeing(made.scene, "map", intent);
    create(scene);
    setStarter(false);
    open(id, aligned ? null : "grid");
  };

  // A starter map already in the room starts on its catalog grid again, when the catalog is here and describes the room's file.
  const reuseMap = (row: AssetRow) => {
    const found = row.starter ? loadedStarterWork(row.starter) : null;
    if (found) createFromStarter(row, found, retainedGrid(row, found.work), intentNow("map"), starterShape());
    else createFromAsset({ id: row.id, width: row.width, height: row.height }, "Map", intentNow("map"), shapeFor("map"));
  };

  const pickFile = (next: File | null, fromPaste = false) => {
    setFile(next);
    setPasted(fromPaste);
    setStatus({ busy: false, waiting: false, error: null });
    stopSearch();
    // Another file lets go of a video an earlier pick left waiting for its still.
    video.cancel();
    // A video's grid is searched on its still, once its first frame is read.
    if (next && !animatedFile(next, fromPaste) && searchOnImport({ source: "image", named: nameGivesSize(next.name) })) searchRef.current = { file: next, search: importSearch(next, thisDevice()) };
  };

  // The room's "Use the pasted image" hands its picture here: Map image opens with it picked, and the grid search starts (docs/design/design-v1-paste.md 4).
  useHandoff("scene", !status.busy && !full, (handed) => {
    props.onShow();
    pick("map");
    pickFile(handed, true);
  });
  useEntryBusy("scene", status.busy);

  /** `still` is the DM's own image for a video whose first frame this device could not read. */
  const upload = async (still?: File) => {
    if (!file || status.busy) return;
    const animated = animatedFile(file, pasted);
    const intent = intentNow("map");
    const gridShape = shapeFor("map");
    const abort = new AbortController();
    abortRef.current = abort;
    setStatus({ busy: true, waiting: false, error: null });
    const onWaiting = (waiting: boolean) => setStatus((s) => ({ ...s, waiting }));
    try {
      let asset: MapAsset;
      let searchFile: File = file;
      if (animated) {
        const done = await video.run(file, { signal: abort.signal, onWaiting, still, onStep: (step) => setStatus((s) => ({ ...s, step: stepText(step) })) });
        if (!done) {
          // The form asks for a still image now (StillPick).
          setStatus({ busy: false, waiting: false, error: null });
          return;
        }
        asset = done.asset;
        searchFile = done.stillFile;
      } else asset = await uploadMap(roomId, file, { pasted, signal: abort.signal, onWaiting });
      // The name's size wins. Otherwise the search started at the pick
      // gets a short wait, or one starts now: for a name whose counts the
      // server refused, or an upload tried again after a cancel.
      let wait: ImportWait | undefined;
      if (nameCellPx(asset, storedShape(gridShape)) !== undefined) stopSearch();
      else {
        if (searchRef.current?.file !== searchFile) searchRef.current = { file: searchFile, search: importSearch(searchFile, thisDevice()) };
        setStatus({ busy: true, waiting: false, finding: true, error: null });
        wait = await searchRef.current.search.afterUpload(copyUrls(thisDevice(), (variant) => assets.url(asset.id, variant)), IMPORT_WAIT_MS);
        if (abort.signal.aborted) {
          wait.later?.cancel();
          video.cancel();
          return;
        }
        searchRef.current = null;
      }
      setStatus({ busy: false, waiting: false, error: null });
      createFromAsset(asset, file.name, intent, gridShape, wait);
      video.taken();
    } catch (err) {
      if (abort.signal.aborted) {
        video.cancel();
        return;
      }
      setStatus({ busy: false, waiting: false, error: animated ? animatedUploadText(err) : uploadErrorText(err) });
    } finally {
      if (abortRef.current === abort) abortRef.current = null;
    }
  };

  const shape = kind ? shapeFor(kind) : "squares";
  const sizeOn = (on: ShapeChoice) => sizeWords(gridOfShape(storedShape(on)), { w, h }, feetPerCell);

  /** The size and the line on what it holds. `fields` draws the fields, and without them only their room is taken. */
  const sizeRow = (on: ShapeChoice, color: boolean, fields: boolean) => {
    const size = sizeOn(on);
    return (
      <Together>
        {/* Over the fields, as a hex grid's longer name would push the color to another line. */}
        <span style={{ fontSize: theme.font.body14, fontWeight: theme.weight.strong }}>{size.name}</span>
        <Line>
          {/* The two sizes keep their line together, so a narrow form puts the color under them and never leaves Down alone. */}
          <span style={BESIDE}>
            {fields ? <NumberInput label={size.across} value={w} min={1} max={MAX_SCENE_CELLS} onChange={setW} /> : <FieldRoom />}
            <span aria-hidden>×</span>
            {fields ? <NumberInput label={size.down} value={h} min={1} max={MAX_SCENE_CELLS} onChange={setH} /> : <FieldRoom />}
          </span>
          {color ? (
            <span style={BESIDE}>
              <span style={{ fontSize: theme.font.body14 }}>Color</span>
              {fields ? <ColorInput label="Background color" value={background} onChange={setBackground} /> : <FieldRoom square />}
            </span>
          ) : null}
        </Line>
        <Help>{size.holds ?? `Holds ${w} ${cellWord(gridOfShape(undefined), w !== 1)} across and ${h} down.`}</Help>
      </Together>
    );
  };

  /** The way to a file and the line on what names the scene. `fields` as above. */
  const fileRow = (fields: boolean) => (
    <Together>
      <Acts>
        {fields ? (
          <ActFile accept={mapAccept(videos)} disabled={status.busy} onFiles={(files) => pickFile(files[0] ?? null)}>
            {CHOOSE_MAP}
          </ActFile>
        ) : (
          <Act>{CHOOSE_MAP}</Act>
        )}
        <Act disabled={paste.disabled && !paste.reading} busy={paste.reading} busyWords="Pasting" onClick={paste.press}>
          Paste an image
        </Act>
      </Acts>
      <div role={fields ? "status" : undefined}>
        <Help>{fields && file ? file.name : NAME_FROM_FILE}</Help>
      </div>
    </Together>
  );

  /** What the way needs, in one place under the ways. */
  const needs = () => {
    if (way === "mat" || way === "builder") return sizeRow(shape, way === "mat", true);
    if (way === "dungeon") return <Help>{DUNGEON_NEXT}</Help>;
    return (
      <Together>
        {fileRow(true)}
        <PasteStatus paste={paste} />
        {video.pending ? <StillPick pending={video.pending} busy={status.busy} onStill={(still) => void upload(still)} onRetry={() => void upload()} /> : null}
      </Together>
    );
  };

  const main = () => {
    if (way === "map") {
      return (
        <Main busy={status.busy} busyWords={status.finding ? "Looking for a grid" : "Uploading"} disabled={!status.busy && (!file || video.pending !== null)} onClick={() => void upload()}>
          Upload and create
        </Main>
      );
    }
    if (way === "dungeon") {
      return (
        <Main ref={generateButton} {...partMark("dungeon")} onClick={() => setGenerate({ name, intent: intentNow("dungeon"), grid: storedShape(shapeFor("dungeon")) ?? "squares" })}>
          Generate a dungeon…
        </Main>
      );
    }
    return (
      <Main {...(way === "builder" ? partMark(way) : null)} onClick={way === "mat" ? createMat : createBuilder}>
        Create
      </Main>
    );
  };

  /** What the upload is at, or why it failed, over the button that started it. */
  const said = () => {
    if (status.error) return <ErrorText>{status.error}</ErrorText>;
    if (status.waiting) return <Loading small delay={0} text="Waiting for the server…" />;
    // The button says it once to a screen reader, and the count of an upload would be read at every step.
    if (status.busy) return <Loading small delay={0} live={false} text={status.finding ? "Looking for a grid…" : (status.step ?? "Uploading…")} />;
    return null;
  };

  const leave = <Leave onClick={cancel}>Cancel</Leave>;

  /** What stands under Players see, where a way may say more than the others and move nothing but the page's end. */
  const more = () => {
    if (way === "builder" || way === "dungeon") return <Help id={limitId}>{HEX_LIMITS.builder}</Help>;
    if (way !== "map") return null;
    return (
      <>
        <Together>
          <SameRoom others={[fileHelp(shape === "squares" ? "hexRows" : "squares")]}>{fileHelp(shape)}</SameRoom>
          {videos ? <Help>{VIDEO_PICK_HELP}</Help> : null}
        </Together>
        <Together>
          <Help>
            Or start from a map in the starter packs. <span id={limitId}>{HEX_LIMITS.starter}</span>
          </Help>
          <Line>
            <Act
              ref={starterButton}
              disabled={status.busy}
              onClick={() => {
                starterIntent.current = intentNow("map");
                starterShapeRef.current = starterShape();
                setStarter(true);
              }}
            >
              From starter packs…
            </Act>
          </Line>
        </Together>
        <UploadedMaps roomId={roomId} disabled={status.busy} onPick={reuseMap} />
      </>
    );
  };

  /** What this form makes itself. A file that makes its scene leaves all of it out but the ways. */
  const fields = (k: Kind) => (
    <Part>
      <SameRoom others={[...SHAPE_CHOICES.filter((c) => way !== "mat" || c.value !== shape).map((c) => sizeRow(c.value, true, false)), ...(way === "map" ? [] : [fileRow(false)]), ...(way === "dungeon" ? [] : [<Help>{DUNGEON_NEXT}</Help>])]}>{needs()}</SameRoom>
      <Type label="Name" aria-label="Scene name" placeholder="The flooded crypt" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
      <ShapeRow
        name="Grid"
        // What hexes leave out stands under Players see, where a way may say more, and still describes the choice.
        describedBy={way === "mat" ? undefined : limitId}
        value={shape}
        disabled={status.busy}
        onChange={(next) => {
          setShapePick(next);
          // A search started at the pick looks for squares, which a map for hexes never takes.
          if (way === "map" && next !== "squares") stopSearch();
        }}
      />
      {/* A new map image has no walls yet, so Explore there is warned. */}
      <NewScenePlayersSee kind={startsAs(k)} setting={setting} value={seen ?? newScenePreset(setting, startsAs(k))} like={current} wallless={k === "map"} disabled={status.busy} onChange={setSeen} />
      {more()}
    </Part>
  );

  const page = (
    <Part>
      {full ? (
        <Help>{SCENES_FULL}</Help>
      ) : (
        <ChooseOne<Way>
          label="Kind of scene"
          value={way}
          // Four stand two by two. Five would stand one under the other, so they take the lines their words need.
          fill={!(builderShown && dungeonShown)}
          onChange={pick}
          choices={[
            { value: "mat", label: "Battle mat", search: "scenes.new.mat" },
            { value: "map", label: "Map image", search: "scenes.new.map" },
            ...(builderShown ? [{ value: "builder" as const, label: "Builder", search: "scenes.new.builder" }] : []),
            ...(dungeonShown ? [{ value: "dungeon" as const, label: "Dungeon", search: "scenes.new.dungeon" }] : []),
            { value: "vtt", label: "VTT file" },
          ]}
        />
      )}
      {!full && kind ? (
        // A builder scene's form is Map builder's and a dungeon's the generator's, gone with them (docs/design/design-v1-features.md 3).
        <div ref={formRef} {...(kind === "builder" || kind === "dungeon" ? partMark(kind) : null)}>
          {fields(kind)}
        </div>
      ) : null}
    </Part>
  );

  return (
    <div data-new-scene={props.shown ? "" : undefined} style={props.shown ? { position: "relative" } : undefined}>
      <Part>
        {props.shown ? page : null}
        {/* It stays while the page or its way is away: its dialog may still be making the scene. */}
        <div hidden={!props.shown || full || way !== "vtt"} style={{ minHeight: heldRoom.current }}>
          <UvttNewScene sceneCount={props.sceneCount} onMade={props.onLeave} />
        </div>
        {/* Where a hidden Map builder or Dungeon generator comes back (docs/design/design-v1-features.md 6, the newScene home). */}
        {props.shown && !full ? <HiddenHere home="newScene" /> : null}
        {props.shown ? <Foot line={said()}>{full || !kind ? <Line>{leave}</Line> : <ActionRow main={main()} leave={leave} />}</Foot> : null}
      </Part>
      {/* Mounted while the page is away too, since an upload goes on reading its video there. */}
      <ProbeHost host={video.host} />
      {starter ? (
        <StarterDialog
          title="Starter maps"
          uses={STARTER_MAP_USES}
          kind="map"
          hint="Openly licensed maps. Use copies the map into this room with its credit and makes the scene, on the map's own grid where it has one."
          note={(found) => <FeetNote found={found} roomFeet={feetPerCell} />}
          onPicked={(row, found) => createFromStarter(row, found, answeredGrid(row), starterIntent.current, starterShapeRef.current)}
          onClose={() => setStarter(false)}
          opener={starterButton}
        />
      ) : null}
      {/* Outside the form, which goes as its own Make takes the room's last scene, while the dialog still waits for the answers and opens the scene. */}
      {generate ? (
        <GenerateDialog
          roomId={roomId}
          name={generate.name}
          form={BUILDER_SIZE}
          intent={generate.intent}
          grid={generate.grid}
          opener={generateButton}
          onClose={(made) => {
            setGenerate(null);
            // A dungeon is on its way, so the form starts over as a Create does, and a second Make makes no second scene.
            if (!made) return;
            startOver();
            props.onLeave();
          }}
          onMade={(id, left) => {
            setGenerate(null);
            open(id, "build", left);
          }}
        />
      ) : null}
    </div>
  );
}

const CHOOSE_MAP = "Choose a map image";

const fileHelp = (on: ShapeChoice) => <Help>{on === "squares" ? FILE_ON_SQUARES : FILE_ON_HEXES}</Help>;

const BESIDE: CSSProperties = { display: "inline-flex", alignItems: "center", gap: theme.space(2) };

/** The room of a number field or, `square`, of a color, where the row is drawn only to be measured. */
function FieldRoom(props: { square?: boolean }) {
  return <span style={{ width: props.square ? theme.touch : NUMBER_WIDTH, height: theme.touch }} />;
}

const STACKED: CSSProperties = { gridArea: "1 / 1", minWidth: 0 };

/**
 * What changes with a pick, in a place as tall as the tallest it can hold
 * at this width: the others lie unseen in the same cell. So a pick moves
 * nothing under it, whichever of them takes one more line.
 */
function SameRoom(props: { children: ReactNode; others: readonly ReactNode[] }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)" }}>
      <div style={STACKED}>{props.children}</div>
      <MeasuringContext.Provider value>
        {props.others.map((other, i) => (
          <div key={i} data-spare-room="" aria-hidden="true" inert style={{ ...STACKED, visibility: "hidden" }}>
            {other}
          </div>
        ))}
      </MeasuringContext.Provider>
    </div>
  );
}

const STARTER_MAP_USES = ["map"] as const;

/**
 * A scene has no scale of its own: feet per square is the room's. So a
 * starter map drawn at another scale says so before it is used, rather
 * than measuring its distances wrong without a word.
 */
function FeetNote(props: { found: FoundWork; roomFeet: number }) {
  const feet = props.found.work.grid?.feetPerCell;
  if (!feet || feet === props.roomFeet) return null;
  return (
    <span style={{ fontSize: theme.font.small, lineHeight: theme.leading.body, color: theme.color.textMuted }}>
      Its squares are {feet} ft. This room counts {props.roomFeet} ft a square, set in the room's settings.
    </span>
  );
}

/**
 * Maps already in the room, so one image can back several scenes. The list
 * is fetched when the form opens, never polled. The DM's own uploads come
 * first and starter picks after, apart (docs/design/design-v1-starter-art.md 5),
 * as the Library panel lists them.
 */
function UploadedMaps(props: { roomId: string; disabled: boolean; onPick(row: AssetRow): void }) {
  const [maps, setMaps] = useState<AssetRow[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    api.listAssets(props.roomId).then(
      (res) => !cancelled && setMaps(res.assets.filter((a) => a.kind === "map")),
      () => !cancelled && setMaps([]),
    );
    return () => {
      cancelled = true;
    };
  }, [props.roomId]);
  if (!maps || maps.length === 0) return null;
  const { own, starter } = apartFromStarter(maps, (m) => m);
  return (
    <div style={{ display: "grid", gap: theme.space(1) }}>
      <Help>Or use a map already in this room</Help>
      {own.length > 0 ? <MapStrip maps={own} disabled={props.disabled} onPick={props.onPick} /> : null}
      {starter.length > 0 ? (
        <>
          <Help>From starter packs</Help>
          <MapStrip maps={starter} disabled={props.disabled} onPick={props.onPick} />
        </>
      ) : null}
    </div>
  );
}

export function MapStrip(props: { maps: readonly AssetRow[]; disabled: boolean; onPick(row: AssetRow): void }) {
  const assets = useAssets();
  const disabled = useHeld(props.disabled);
  return (
    <div style={{ display: "flex", gap: theme.space(2), overflowX: "auto", paddingBottom: theme.space(1) }}>
      {props.maps.map((m) => (
          <button
            key={m.id}
            type="button"
            title="Use this map"
            disabled={disabled}
            onClick={() => props.onPick(m)}
            style={{
              flex: "none",
              padding: 0,
              border: `${theme.line.border}px solid ${theme.color.border}`,
              borderRadius: theme.radius.sm,
              background: theme.color.bg,
              cursor: disabled ? "default" : "pointer",
            }}
          >
            <img
              src={assets.url(m.id, m.variants.includes("thumb") ? "thumb" : "full")}
              alt={`Map, ${m.width} × ${m.height}`}
              loading="lazy"
              // A picture has no words to dim and must not fade, so a map that cannot be picked now goes gray (looks.ts).
              style={{ display: "block", width: 96, height: 64, objectFit: "cover", borderRadius: theme.radius.sm, filter: disabled ? "grayscale(1)" : undefined }}
            />
          </button>
        ))}
    </div>
  );
}
