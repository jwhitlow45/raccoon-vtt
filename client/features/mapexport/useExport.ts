import { useEffect, useMemo, useRef, useState } from "react";
import type { RoomState, Scene } from "#shared/model.ts";
import { sceneGrid } from "#shared/rules/grid.ts";
import { useFoldMark } from "../../components/foldMark.ts";
import { useRoomView } from "../../state/view.ts";
import { fromServer, hasBuildOn, type ExportView } from "./content.ts";
import { everyFloorZip, floorName, makingText, reachedText, sharedBounds, useExportFloors, type FloorEntry, type FloorsChoice } from "./everyFloor.ts";
import type { Made } from "./made.tsx";
import { ExportError } from "./render.ts";
import { prefersShare } from "./save.ts";
import { DEFAULT_PX_PER_CELL, exportSize, exportWords, type ExportLimits } from "./size.ts";

/*
 * What Export as image and Export as VTT file do alike: the options both
 * have, and the run that makes a file.
 */

const EMPTY_CHUNKS: RoomState["buildChunks"] = {};
const EMPTY_LABELS: RoomState["labels"] = {};
const EMPTY_STAMPS: RoomState["stamps"] = {};

export type ExportChoices = ReturnType<typeof useExportChoices>;

/** The scale, version and floors picked, and what they come to for this scene. */
export function useExportChoices(scene: Scene, limits?: ExportLimits) {
  const [pxPerCell, setPxPerCell] = useState<number>(DEFAULT_PX_PER_CELL);
  const [view, setView] = useState<ExportView>("player");
  const [floorsChoice, setFloorsChoice] = useState<FloorsChoice>("this");
  const chunks = useRoomView((s) => s.floorView?.buildChunks ?? EMPTY_CHUNKS);
  const labels = useRoomView((s) => s.floorView?.labels ?? EMPTY_LABELS);
  const stamps = useRoomView((s) => s.floorView?.stamps ?? EMPTY_STAMPS);
  const hasBuild = useMemo(() => hasBuildOn(scene.id, chunks, labels, stamps), [scene.id, chunks, labels, stamps]);
  const size = exportSize(scene.bounds, pxPerCell, limits);
  const words = exportWords(sceneGrid(scene), scene.bounds, size);
  /** The scene's floors, or null on a scene of one, which has no Floors row. */
  const every = useExportFloors(scene, view, true);
  /** The floors Every floor makes, or null for this floor alone. */
  const everyFloor = every && floorsChoice === "every" ? every : null;
  return {
    pxPerCell,
    setPxPerCell,
    view,
    setView,
    floorsChoice,
    setFloorsChoice,
    size,
    words,
    every,
    everyFloor,
    /** The size every floor in the file has, or null where they differ. */
    shared: everyFloor ? sharedBounds(everyFloor.floors) : null,
    // The player view of a scene with fog on is judged by what the server gives, which this device's build does not show (MD4-ASTRA-4).
    empty: everyFloor
      ? everyFloor.floors.length === 0 || (!everyFloor.anything && !everyFloor.floors.some((f) => fromServer(view, f)))
      : !scene.map && !hasBuild && !fromServer(view, scene),
    /** Why the player view's file holds fewer floors than the scene. */
    reached: everyFloor && view === "player" ? reachedText(scene.name, everyFloor.floors.length, everyFloor.total) : null,
    /** What a made file no longer matches once it changes: the options, and the scene's size or name. */
    madeOf: [pxPerCell, view, scene.id, scene.name, scene.bounds.w, scene.bounds.h, scene.gridShape, floorsChoice, everyFloor?.key] as readonly unknown[],
  };
}

export type ExportStatus<M> = { kind: "idle" } | { kind: "busy"; making?: string } | { kind: "made"; made: M & Made } | { kind: "error"; message: string };

/** What Export's line says of a file while the group is shut. An error says itself there (AlertNote). */
const FOLD_MARKS = { idle: null, busy: "Making the file", made: "File ready to save", error: null } as const;

/** A run that a newer one overtook, which drops its result without a word. */
class Overtaken extends Error {}

/** One run of an export. */
export type ExportRun = {
  /** A newer run, a change of the options or the end of the export overtook it. */
  stale(): boolean;
  /** Every floor's file, one after another, with a line that names the floor it is on. Null once overtaken, as `one` answers then too. */
  zip<T extends { blob: Blob }>(entries: readonly FloorEntry[], one: (floor: Scene) => Promise<T | null>): Promise<{ zip: Blob; pictures: T[] } | null>;
};

/**
 * Makes a file as `make` says, and forgets it once anything in `madeOf`
 * changes. `make` answers null once overtaken. What it throws is said as it
 * is where it was worded for the DM (ExportError), and as `failed` otherwise.
 */
export function useExportRun<M extends Omit<Made, "url" | "share">>(madeOf: readonly unknown[], failed: string, make: (run: ExportRun) => Promise<M | null>): { status: ExportStatus<M>; start(): Promise<void> } {
  const [status, setStatus] = useState<ExportStatus<M>>({ kind: "idle" });
  /** Bumped by every new run and by unmounting, so a slow run that was overtaken drops its result. */
  const runRef = useRef(0);
  const urlRef = useRef<string | null>(null);
  useFoldMark(FOLD_MARKS[status.kind]);

  const forget = () => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
  };

  useEffect(() => {
    runRef.current++;
    forget();
    setStatus({ kind: "idle" });
  }, madeOf);

  useEffect(
    () => () => {
      runRef.current++;
      forget();
    },
    [],
  );

  const start = async () => {
    const id = ++runRef.current;
    const stale = () => id !== runRef.current;
    forget();
    setStatus({ kind: "busy" });
    try {
      const made = await make({
        stale,
        zip: (entries, one) =>
          everyFloorZip({
            entries,
            picture: async (floor) => {
              const picture = await one(floor);
              if (!picture) throw new Overtaken();
              return picture;
            },
            onFloor: (at, entry) => {
              if (!stale()) setStatus({ kind: "busy", making: makingText(floorName(entry.floor), at, entries.length) });
            },
            stale,
          }),
      });
      // What overtook it may have come between the last look and the file's end.
      if (!made || stale()) return;
      const url = URL.createObjectURL(made.file);
      urlRef.current = url;
      setStatus({ kind: "made", made: { ...made, url, share: prefersShare(made.file) } });
    } catch (err) {
      if (stale() || err instanceof Overtaken) return;
      setStatus({ kind: "error", message: err instanceof ExportError ? err.message : failed });
    }
  };
  return { status, start };
}
