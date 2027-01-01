import { useMemo, useRef } from "react";
import type { Light, RoomState, Scene } from "#shared/model.ts";
import { isHex, sceneGrid } from "#shared/rules/grid.ts";
import { sceneChunks } from "#shared/rules/walls.ts";
import { Together } from "../../components/kinds/index.ts";
import { Help, Note } from "../../components/Panel.tsx";
import { useAssets, useRoomStore, useRoomView } from "../../state/view.ts";
import { checkImport } from "../uvtt/client.ts";
import { uvttFile } from "../uvtt/encode.ts";
import type { ExportCheck } from "../uvtt/steps.ts";
import { uvttGeometry, type UvttHead } from "../uvtt/write.ts";
import { everyFloorScale, floorName, floorsKey, tooMuchText } from "./everyFloor.ts";
import { vttFileName, vttZipNames } from "./fileName.ts";
import type { OptionsProps } from "./made.tsx";
import { floorPicture } from "./picture.ts";
import { ExportError } from "./render.ts";
import { ExportFoot, FloorsRow, ScaleRow, VersionRow } from "./rows.tsx";
import { exportSize, exportWords, VTT_LIMITS } from "./size.ts";
import { useExportChoices, useExportRun, type ExportRun } from "./useExport.ts";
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

const EMPTY_CHUNKS: RoomState["buildChunks"] = {};

/** One floor's file and what its notes read. */
type FloorMade = FloorFile & { blob: Blob };

export function UvttExport(props: OptionsProps) {
  const { scene } = props;
  const store = useRoomStore();
  const assets = useAssets();
  const choices = useExportChoices(scene, VTT_LIMITS);
  const { pxPerCell, view, size, words, every, everyFloor, shared } = choices;
  const allChunks = useRoomView((s) => s.view?.buildChunks ?? EMPTY_CHUNKS);
  const feetPerCell = useRoomView((s) => s.view?.meta.settings.feetPerCell ?? 5);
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

  /** One floor's file, or null once the run was overtaken. */
  const floorFile = async (floor: Scene, px: number, { stale }: ExportRun, alone: boolean, name?: string): Promise<FloorMade | null> => {
    const { view: room, roomId } = store.getState();
    if (!room) throw new ExportError("The room is not loaded yet.");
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

  const { status, start } = useExportRun(choices.madeOf, VTT_FAILED, async (run) => {
    const made = (file: File, files: FloorMade[]) => ({ file, width: size.width, height: size.height, pxPerCell: scale, notes: vttNotes(files, view), short: files.some((f) => f.counts.short) });
    if (everyFloor) {
      const names = vttZipNames(scene.name, view, everyFloor.floors.map(floorName));
      const entries = everyFloor.floors.map((floor, i) => ({ floor, name: names.entries[i]! }));
      const zip = await run.zip(entries, (floor) => floorFile(floor, scale, run, false, floorName(floor)));
      return zip && { ...made(new File([zip.zip], names.zip, { type: "application/zip" }), zip.pictures), floors: zip.pictures.length };
    }
    const one = await floorFile(scene, pxPerCell, run, true);
    return one && made(new File([one.blob], vttFileName(scene.name, view, scene.floor?.name), { type: "application/json" }), [one]);
  });

  const lowered = fits && scale < size.requested;
  const sizeLine = lowered ? undefined : everyFloor ? (shared ? exportWords(sceneGrid(scene), shared, exportSize(shared, scale, VTT_LIMITS)).sizeLine : undefined) : words.sizeLine;
  const loss = lossLine({ otherFloors: every !== null && !everyFloor, short: short || (status.kind === "made" && status.made.short) });
  return (
    <Together>
      {/* A box of its own, one item of the section, so the title's spacing is read to the first row. */}
      <div ref={props.inside}>
        <ScaleRow choices={choices} help={sizeLine} search={props.search} />
      </div>
      {scene.map?.video ? <Help>An animated map exports its still image.</Help> : null}
      {lowered ? <Note>{loweredText(everyFloor ? everyFloor.floors.map((f) => f.bounds) : [scene.bounds], scale, words.cell, everyFloor !== null)}</Note> : null}
      {everyFloor && !fits ? <Note>{tooMuchText(words.cell)}</Note> : null}

      <FloorsRow choices={choices} help={everyFloorVttHelp} sceneName={scene.name} />
      <VersionRow choices={choices} help={versionHelp(view)} />
      <Help>{loss}</Help>
      {isHex(sceneGrid(scene)) ? <Help>{HEX_LINE}</Help> : null}

      <ExportFoot choices={choices} fits={fits} makes={{ words: "Make the file", busy: "Making the file" }} status={status} onMake={() => void start()} onClose={props.onClose} />
    </Together>
  );
}

/** Every light on the floor, on or off: write.ts writes those that are on and counts the rest. */
function floorLights(lights: RoomState["lights"], sceneId: string): Light[] {
  return Object.values(lights).filter((l): l is Light => l !== undefined && l.sceneId === sceneId);
}
