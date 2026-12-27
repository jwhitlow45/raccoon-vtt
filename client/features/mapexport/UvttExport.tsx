import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { Light, RoomState, Scene } from "#shared/model.ts";
import { isHex, sceneGrid } from "#shared/rules/grid.ts";
import { sceneChunks } from "#shared/rules/walls.ts";
import { useFoldMark } from "../../components/foldMark.ts";
import { ActionRow, ChooseOne, Leave, Main, Together } from "../../components/kinds/index.ts";
import { Loading } from "../../components/Loading.tsx";
import { Help, Note } from "../../components/Panel.tsx";
import { SettingRow } from "../../components/SettingRow.tsx";
import { useAssets, useRoomStore, useRoomView } from "../../state/view.ts";
import { checkImport } from "../uvtt/client.ts";
import { uvttFile } from "../uvtt/encode.ts";
import type { ExportCheck } from "../uvtt/steps.ts";
import { uvttGeometry, type UvttHead } from "../uvtt/write.ts";
import { fromServer, hasBuildOn, type ExportView } from "./content.ts";
import { everyFloorScale, everyFloorZip, floorName, floorsKey, makingText, reachedText, sharedBounds, tooMuchText, useExportFloors, type FloorsChoice } from "./everyFloor.ts";
import { vttFileName, vttZipNames } from "./fileName.ts";
import { FLOORS_CHOICES, FOLD_MARKS, MadeFile, NOTHING_TO_EXPORT, Overtaken, VIEW_CHOICES, type Made } from "./made.tsx";
import { floorPicture } from "./picture.ts";
import { ExportError } from "./render.ts";
import { prefersShare } from "./save.ts";
import { DEFAULT_PX_PER_CELL, exportSize, exportWords, PX_PER_CELL_CHOICES, VTT_LIMITS } from "./size.ts";
import { everyFloorVttHelp, HEX_LINE, loweredText, lossLine, versionHelp, VTT_FAILED, vttNotes, type FloorFile } from "./vttNotes.ts";

/**
 * Export as VTT file (docs/design/design-v1-uvtt-export.md): a scene, or
 * every floor of one, as a Universal VTT file with its map image, walls,
 * doors, windows and lights, for another VTT or another room here. DM
 * only, on this device, from what the DM already holds: nothing is sent.
 *
 * The image is Export as image's picture with the grid off, always drawn
 * as players see the map (picture.ts). The player view's walls come from
 * the same chunks its picture is drawn from, so a file labeled for
 * players holds nothing they cannot see, and no light. The made file goes
 * through this app's own import check on a worker, whose answer becomes a
 * note: the file is made either way, since other VTTs read it as written.
 */

type Status = { kind: "idle" } | { kind: "busy"; making?: string } | { kind: "made"; made: Made; short: boolean } | { kind: "error"; message: string };

const EMPTY_CHUNKS: RoomState["buildChunks"] = {};
const EMPTY_LABELS: RoomState["labels"] = {};
const EMPTY_STAMPS: RoomState["stamps"] = {};

/** One floor's file and what its notes read. */
type FloorMade = FloorFile & { blob: Blob };

export function UvttExport(props: { scene: Scene; inside: RefObject<HTMLDivElement | null>; onClose(): void }) {
  const { scene } = props;
  const store = useRoomStore();
  const assets = useAssets();
  const [pxPerCell, setPxPerCell] = useState<number>(DEFAULT_PX_PER_CELL);
  const [view, setView] = useState<ExportView>("player");
  const [floorsChoice, setFloorsChoice] = useState<FloorsChoice>("this");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  /** Bumped by every new run and by unmounting, so a slow run that was overtaken drops its result. */
  const runRef = useRef(0);
  const urlRef = useRef<string | null>(null);

  const chunks = useRoomView((s) => s.floorView?.buildChunks ?? EMPTY_CHUNKS);
  const labels = useRoomView((s) => s.floorView?.labels ?? EMPTY_LABELS);
  const stamps = useRoomView((s) => s.floorView?.stamps ?? EMPTY_STAMPS);
  const allChunks = useRoomView((s) => s.view?.buildChunks ?? EMPTY_CHUNKS);
  const feetPerCell = useRoomView((s) => s.view?.meta.settings.feetPerCell ?? 5);
  const hasBuild = useMemo(() => hasBuildOn(scene.id, chunks, labels, stamps), [scene.id, chunks, labels, stamps]);
  const size = exportSize(scene.bounds, pxPerCell, VTT_LIMITS);
  const words = exportWords(sceneGrid(scene), scene.bounds, size);
  const every = useExportFloors(scene, view, true);
  const everyFloor = every && floorsChoice === "every" ? every : null;
  // Every floor shares one scale, lowered for all of them when the chosen one does not fit each (D-261127-352).
  const scale = everyFloor ? everyFloorScale(everyFloor.floors, size.requested, VTT_LIMITS) : size.pxPerCell;
  const fits = scale >= 1;
  const floors = everyFloor ? everyFloor.floors : [scene];
  // The floor list is rebuilt on every op, so the check below follows the floors' key and reads the latest list from a ref.
  const floorsNow = useRef(floors);
  floorsNow.current = floors;
  const key = floorsKey(floors);
  // Whether a wall or door in the DM's build is short enough that the import may close it up (write.ts SHORT_LATTICE), for the loss line before a file is made.
  const short = useMemo(
    () => floorsNow.current.some((f) => uvttGeometry({ scene: f, chunks: sceneChunks(allChunks, f.id), rule: f.autoWalls ?? "all", lights: [], feetPerCell, pxPerCell: 1 }, "dm").counts.short),
    [allChunks, feetPerCell, key],
  );

  const forget = () => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
  };

  // A made file no longer matches once the options or the scene's size or name change.
  useEffect(() => {
    runRef.current++;
    forget();
    setStatus({ kind: "idle" });
  }, [pxPerCell, view, scene.id, scene.name, scene.bounds.w, scene.bounds.h, scene.gridShape, floorsChoice, everyFloor?.key]);

  useEffect(
    () => () => {
      runRef.current++;
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [],
  );

  /** One floor's file, or null once the run was overtaken. */
  const floorFile = async (floor: Scene, px: number, run: number, alone: boolean, name?: string): Promise<FloorMade | null> => {
    const { view: room, roomId } = store.getState();
    if (!room) throw new ExportError("The room is not loaded yet.");
    const stale = () => run !== runRef.current;
    const picture = await floorPicture({ floor, purpose: "file", view, pxPerCell: px, limits: VTT_LIMITS, grid: false, alone, room, roomId, assets, stale });
    if (!picture) return null;
    const floorSize = exportSize(floor.bounds, px, VTT_LIMITS);
    // The player view's walls come from the chunks its picture is drawn from, never the DM's (section 5).
    const head: UvttHead =
      view === "player"
        ? uvttGeometry({ scene: floor, chunks: picture.content.chunks, rule: picture.rule, lights: [], feetPerCell, pxPerCell: floorSize.pxPerCell }, "player")
        : uvttGeometry({ scene: floor, chunks: sceneChunks(room.buildChunks, floor.id), rule: floor.autoWalls ?? "all", lights: floorLights(room.lights, floor.id), feetPerCell, pxPerCell: floorSize.pxPerCell }, "dm");
    let check: ExportCheck | null;
    try {
      check = await checkImport(head, feetPerCell);
    } catch {
      // A check that cannot run says nothing: the file is still the file.
      check = null;
    }
    if (stale()) return null;
    const blob = await uvttFile(head, picture.blob);
    if (stale()) return null;
    return { name, content: picture.content, counts: head.counts, bytes: blob.size, check, mapMissing: picture.mapMissing, blob };
  };

  const make = async () => {
    const run = ++runRef.current;
    forget();
    setStatus({ kind: "busy" });
    try {
      let file: File;
      let files: FloorMade[];
      if (everyFloor) {
        const names = vttZipNames(scene.name, view, everyFloor.floors.map(floorName));
        const entries = everyFloor.floors.map((floor, i) => ({ floor, name: names.entries[i]! }));
        const made = await everyFloorZip({
          entries,
          picture: async (floor) => {
            const one = await floorFile(floor, scale, run, false, floorName(floor));
            if (!one) throw new Overtaken();
            return one;
          },
          onFloor: (at, entry) => {
            if (run === runRef.current) setStatus({ kind: "busy", making: makingText(floorName(entry.floor), at, entries.length) });
          },
          stale: () => run !== runRef.current,
        });
        if (!made) return;
        files = made.pictures;
        file = new File([made.zip], names.zip, { type: "application/zip" });
      } else {
        const one = await floorFile(scene, pxPerCell, run, true);
        if (!one) return;
        files = [one];
        file = new File([one.blob], vttFileName(scene.name, view, scene.floor?.name), { type: "application/json" });
      }
      const url = URL.createObjectURL(file);
      urlRef.current = url;
      setStatus({
        kind: "made",
        made: {
          file,
          url,
          width: size.width,
          height: size.height,
          pxPerCell: scale,
          share: prefersShare(file),
          notes: vttNotes(files, view),
          ...(everyFloor ? { floors: files.length } : {}),
        },
        short: files.some((f) => f.counts.short),
      });
    } catch (err) {
      if (run !== runRef.current || err instanceof Overtaken) return;
      setStatus({ kind: "error", message: err instanceof ExportError ? err.message : VTT_FAILED });
    }
  };

  const busy = status.kind === "busy";
  useFoldMark(FOLD_MARKS[status.kind]);
  const empty = everyFloor
    ? everyFloor.floors.length === 0 || (!everyFloor.anything && !everyFloor.floors.some((f) => fromServer(view, f)))
    : !scene.map && !hasBuild && !fromServer(view, scene);
  const reached = everyFloor && view === "player" ? reachedText(scene.name, everyFloor.floors.length, everyFloor.total) : null;
  const made = status.kind === "made" ? status.made : null;
  const shared = everyFloor ? sharedBounds(everyFloor.floors) : null;
  const lowered = fits && scale < size.requested;
  const sizeLine = lowered ? undefined : everyFloor ? (shared ? exportWords(sceneGrid(scene), shared, exportSize(shared, scale, VTT_LIMITS)).sizeLine : undefined) : words.sizeLine;
  const loss = lossLine({ otherFloors: every !== null && !everyFloor, short: short || (status.kind === "made" && status.short) });
  return (
    <Together>
      {/* A box of its own, one item of the section, so the title's spacing is read to the first row. */}
      <div ref={props.inside}>
        <SettingRow name={`Pixels per ${words.cell}`} help={sizeLine} wide>
          {(ids) => (
            <ChooseOne<number>
              label={`Pixels per ${words.cell}`}
              describedBy={ids.helpId}
              value={pxPerCell}
              choices={PX_PER_CELL_CHOICES.map((v) => ({ value: v, label: `${v} px`, title: `${v} pixels per ${words.cell}` }))}
              onChange={setPxPerCell}
            />
          )}
        </SettingRow>
      </div>
      {scene.map?.video ? <Help>An animated map exports its still image.</Help> : null}
      {lowered ? <Note>{loweredText(everyFloor ? everyFloor.floors.map((f) => f.bounds) : [scene.bounds], scale, words.cell, everyFloor !== null)}</Note> : null}
      {everyFloor && !fits ? <Note>{tooMuchText(words.cell)}</Note> : null}

      {every ? (
        <SettingRow name="Floors" help={everyFloor ? everyFloorVttHelp(scene.name, every.total) : undefined} wide>
          {(ids) => <ChooseOne<FloorsChoice> label="Floors" describedBy={ids.helpId} value={floorsChoice} choices={FLOORS_CHOICES} onChange={setFloorsChoice} />}
        </SettingRow>
      ) : null}

      <SettingRow name="Version" help={versionHelp(view)} wide>
        {(ids) => <ChooseOne<ExportView> label="Version" describedBy={ids.helpId} value={view} choices={VIEW_CHOICES} onChange={setView} />}
      </SettingRow>

      {reached ? <Help>{reached}</Help> : null}
      <Help>{loss}</Help>
      {isHex(sceneGrid(scene)) ? <Help>{HEX_LINE}</Help> : null}

      <ActionRow
        leave={
          <Leave disabled={busy} onClick={props.onClose}>
            Close
          </Leave>
        }
        main={
          <Main solid={made === null} busy={busy} busyWords="Making the file" why={empty ? NOTHING_TO_EXPORT : fits ? undefined : tooMuchText(words.cell)} onClick={() => void make()}>
            Make the file
          </Main>
        }
      />
      {status.kind === "busy" && status.making ? <Loading small delay={0} text={status.making} /> : null}
      {empty && !(everyFloor && everyFloor.floors.length === 0) ? <Help>{NOTHING_TO_EXPORT}</Help> : null}
      {status.kind === "error" ? (
        <div role="alert">
          <Note>{status.message}</Note>
        </div>
      ) : null}
      {made ? <MadeFile key={made.url} made={made} cell={words.cell} /> : null}
    </Together>
  );
}

/** Every light on the floor, on or off: write.ts writes those that are on and counts the rest. */
function floorLights(lights: RoomState["lights"], sceneId: string): Light[] {
  return Object.values(lights).filter((l): l is Light => l !== undefined && l.sceneId === sceneId);
}
