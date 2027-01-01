import { useLayoutEffect, useRef, useState } from "react";
import { useStore } from "zustand";
import type { Scene } from "#shared/model.ts";
import { sceneGrid } from "#shared/rules/grid.ts";
import { useExpansionFocus } from "../../components/expansionFocus.ts";
import { Act, Acts, TickBox, Together } from "../../components/kinds/index.ts";
import { Help, Note } from "../../components/Panel.tsx";
import { useScoped } from "../../state/scope.ts";
import { useAssets, useRoomStore } from "../../state/view.ts";
import { routeSlot } from "../search/route.ts";
import type { ExportContent } from "./content.ts";
import { everyFloorFits, everyFloorHelp, floorEntries, floorName, sharedBounds, tooMuchText } from "./everyFloor.ts";
import { everyFloorFileName, exportFileName } from "./fileName.ts";
import type { OptionsProps } from "./made.tsx";
import { floorPicture, type Picture } from "./picture.ts";
import { ExportError } from "./render.ts";
import { ExportFoot, FloorsRow, ScaleRow, VersionRow } from "./rows.tsx";
import { exportSize, exportWords } from "./size.ts";
import { useExportChoices, useExportRun, type ExportRun } from "./useExport.ts";
import { UvttExport } from "./UvttExport.tsx";
import { plural } from "./vttNotes.ts";

/**
 * Export, the last group of the scene's settings: the map image and the build
 * as one PNG, for printing or for another VTT. It sits in the scene's
 * settings rather than the builder's option bar because it exports the
 * whole scene (an uploaded map with no build too), next to the scene's
 * size, grid and map image it depends on, and because the builder's bar
 * on a phone has no room for options.
 *
 * The image is made with the current build when "Make image" is tapped, and
 * a second tap saves it (save.ts says why). The player view of a scene
 * with fog on is the server's to give (docs/design/design-v1-map-discovery.md 4):
 * players hold the build only where they have seen it, as they last saw
 * it, and this device holds the whole build and no memory, so "Make image"
 * asks for it, busy until it comes. The grid is a checkbox, since
 * "Make image" reads it rather than it taking effect at once
 * (docs/design/design-v1-visual.md 3.7).
 *
 * On a scene with floors, Floors picks This floor or Every floor
 * (docs/design/design-v1-floors.md phase 4, 9.3): Every floor makes each
 * floor's picture the same way, one after another, and saves them as one
 * zip (everyFloor.ts), a line under the buttons naming the floor it is on.
 *
 * Export as VTT file sits beside it (UvttExport.tsx,
 * docs/design/design-v1-uvtt-export.md 3). Opening either shows its options in
 * place of the two buttons, so only one is on screen at a time.
 */

type Format = "image" | "vtt";

/** Each format's place in the room search: its button, or its options' first row while they are open. */
const PLACES: Record<Format, { search: string }> = { image: { search: "scenes.export" }, vtt: { search: "scenes.export-vtt" } };

export function MapExport(props: { scene: Scene }) {
  /**
   * The formats whose options are open, the one on screen last. The other
   * one's button is away meanwhile, so a search for it shows its options over
   * these, which stay mounted under them: a file on its way or made is kept.
   */
  const [open, setOpen] = useState<readonly Format[]>([]);
  const shown = open.at(-1);
  const show = (format: Format) => setOpen((was) => (was.at(-1) === format ? was : [...was.filter((f) => f !== format), format]));
  const close = (format: Format) => setOpen((was) => was.filter((f) => f !== format));
  // The options open at their first field, and Close gives focus back to the button that opened them, or to the options under them.
  const imageButton = useRef<HTMLButtonElement>(null);
  const imageOptions = useRef<HTMLDivElement>(null);
  useExpansionFocus(shown === "image", { inside: imageOptions, opener: imageButton });
  const vttButton = useRef<HTMLButtonElement>(null);
  const vttOptions = useRef<HTMLDivElement>(null);
  useExpansionFocus(shown === "vtt", { inside: vttOptions, opener: vttButton });
  const asked = useStore(useScoped(routeSlot).store, (s) => s.request);
  useLayoutEffect(() => {
    const format = (["image", "vtt"] as const).find((f) => PLACES[f].search === asked?.anchor);
    // With no options open both buttons are there to land on.
    if (format && open.length > 0) show(format);
  }, [asked]);

  const options = (format: Format) => ({
    scene: props.scene,
    inside: format === "image" ? imageOptions : vttOptions,
    search: shown === format ? PLACES[format].search : undefined,
    onClose: () => close(format),
  });
  return (
    <>
      {open.includes("image") ? (
        <div hidden={shown !== "image"} style={shown === "image" ? AS_ITEM : undefined}>
          <ImageExport {...options("image")} />
        </div>
      ) : null}
      {open.includes("vtt") ? (
        <div hidden={shown !== "vtt"} style={shown === "vtt" ? AS_ITEM : undefined}>
          <UvttExport {...options("vtt")} />
        </div>
      ) : null}
      {shown === undefined ? (
        <Together>
          <Acts>
            <Act ref={imageButton} {...PLACES.image} onClick={() => show("image")}>
              Export as image…
            </Act>
            <Act ref={vttButton} {...PLACES.vtt} onClick={() => show("vtt")}>
              Export as VTT file…
            </Act>
          </Acts>
          <Help>A PNG of the map image and the build, to print or use in another VTT. No tokens, drawings or fog.</Help>
          <Help>A Universal VTT file of the map with its walls, doors and lights, for another VTT or another room here.</Help>
        </Together>
      ) : null}
    </>
  );
}

/** No box of its own, so the options stay an item of the section. */
const AS_ITEM = { display: "contents" } as const;

/** Export as image's options, open in place of the two buttons. */
function ImageExport(props: OptionsProps) {
  const { scene } = props;
  const store = useRoomStore();
  const assets = useAssets();
  const choices = useExportChoices(scene);
  const { pxPerCell, view, size, words, everyFloor, shared } = choices;
  const [grid, setGrid] = useState(false);
  const fits = everyFloor ? everyFloorFits(everyFloor.floors, size.requested) : true;

  /** One floor's picture (picture.ts). Null once the run was overtaken. */
  const picture = async (floor: Scene, run: ExportRun, alone: boolean): Promise<Picture | null> => {
    const { view: room, roomId } = store.getState();
    if (!room) throw new ExportError("The room is not loaded yet.");
    return floorPicture({ floor, purpose: "image", view, pxPerCell, grid, alone, room, roomId, assets, stale: run.stale });
  };

  const { status, start } = useExportRun([...choices.madeOf, grid], "The image could not be made. Try a smaller scale.", async (run) => {
    if (everyFloor) {
      const made = await run.zip(floorEntries(everyFloor.floors), async (floor) => {
        const one = await picture(floor, run, false);
        return one && { ...one, name: floorName(floor) };
      });
      if (!made) return null;
      const file = new File([made.zip], everyFloorFileName(sceneGrid(scene), scene.name, sharedBounds(everyFloor.floors), size.requested, view), { type: "application/zip" });
      return { file, width: size.width, height: size.height, pxPerCell: size.requested, notes: notesOf(made.pictures), floors: made.pictures.length };
    }
    const one = await picture(scene, run, true);
    if (!one) return null;
    const file = new File([one.blob], exportFileName(sceneGrid(scene), scene.name, scene.bounds, size.pxPerCell, view, scene.floor?.name), { type: "image/png" });
    return { file, width: size.width, height: size.height, pxPerCell: size.pxPerCell, notes: notesOf([one]) };
  });

  const sizeLine = everyFloor ? (shared && fits ? exportWords(sceneGrid(scene), shared, exportSize(shared, size.requested)).sizeLine : undefined) : size.pxPerCell < size.requested ? undefined : words.sizeLine;
  return (
    <Together>
      {/* No box of its own, so the row stays an item of the section. */}
      <div ref={props.inside} style={{ display: "contents" }}>
        <ScaleRow choices={choices} help={sizeLine} search={props.search} />
      </div>
      {/* Export draws the still, as every reader of the map's pixels does (docs/design/design-v1-animated-maps.md 9.3). */}
      {scene.map?.video ? <Help>An animated map exports its still image.</Help> : null}
      {!everyFloor && size.pxPerCell < size.requested ? (
        <Note>
          Lowered to {size.pxPerCell} px per {words.cell}, so the image stays within 16.7 million pixels, the most an iPhone can draw. It will be {size.width} × {size.height} px.
        </Note>
      ) : null}
      {everyFloor && !fits ? <Note>{tooMuchText(words.cell)}</Note> : null}

      <FloorsRow choices={choices} help={everyFloorHelp} sceneName={scene.name} />
      <VersionRow
        choices={choices}
        help={
          view === "player"
            ? "What players can see: secret doors not yet found are walls, and lock marks, DM-only stamps, and labels and stamps under the fog are left out."
            : "Everything: secret doors, lock marks, every label and every stamp. Keep it to yourself."
        }
      />
      <TickBox label={words.gridSwitch} help="Leave the grid off for another VTT. It draws its own grid over the image." checked={grid} onChange={setGrid} />

      <ExportFoot
        choices={choices}
        fits={fits}
        makes={everyFloor ? { words: "Make the file", busy: "Making the file" } : { words: "Make image", busy: "Making the image" }}
        status={status}
        onMake={() => void start()}
        onClose={props.onClose}
      />
    </Together>
  );
}

/**
 * What the made file left out or drew otherwise, counted over its
 * pictures. A missing map names its floor where the file holds several.
 */
function notesOf(pictures: readonly (Picture & { name?: string })[]): string[] {
  const sum = (of: (c: ExportContent) => number) => pictures.reduce((n, p) => n + of(p.content), 0);
  const notes: string[] = [];
  const secretDoors = sum((c) => c.secretDoors);
  const hiddenLabels = sum((c) => c.hiddenLabels);
  const hiddenStamps = sum((c) => c.hiddenStamps);
  if (secretDoors > 0) notes.push(`${plural(secretDoors, "secret door")} drawn as ${secretDoors === 1 ? "a wall" : "walls"}, as players see them.`);
  if (hiddenLabels > 0) notes.push(`${plural(hiddenLabels, "label")} under the fog left out.`);
  if (hiddenStamps > 0) notes.push(`${plural(hiddenStamps, "stamp")} players cannot see left out.`);
  for (const p of pictures) {
    if (!p.mapMissing) continue;
    notes.push(p.name === undefined ? "The map image could not be loaded, so the image has only the build." : `${p.name}'s map image could not be loaded, so its picture has only the build.`);
  }
  return notes;
}
