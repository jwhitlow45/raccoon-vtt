import { useLayoutEffect, useMemo, useRef } from "react";
import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";
import { followReloadHold } from "../../state/reloadHold.ts";
import { scopeSlot, useScoped } from "../../state/scope.ts";
import { useRoomUi } from "../../state/view.ts";
import { createKeptVideo, type KeptVideo } from "../animmap/MapVideoRow.tsx";
import type { ImportSearch } from "../grid/findGrid.ts";
import type { PanelClose } from "../panels.ts";

/** What a map image's upload is at, and why the last one failed. */
export type UploadNow = { busy: boolean; waiting: boolean; finding?: boolean; error: string | null; step?: string; video?: boolean };

const REST: UploadNow = { busy: false, waiting: false, error: null };

/** The row or form on the screen that shows an upload, and what it does for it once it is done. */
type Place = { close: PanelClose; leave?(): void };

/**
 * One map image's upload, for the Room page rather than in the panel that
 * began it. The Scenes panel goes with its sheet, with another tab, and as a
 * tablet turns across 900 px, and it took the upload and the question under
 * its button with it. `place` is where it shows now, and null for nowhere.
 */
export type MapUpload = {
  readonly store: StoreApi<{ now: UploadNow; asks: string | null; fogIt: boolean }>;
  readonly video: KeptVideo;
  abort: AbortController | null;
  /** The search for the grid of a file that is picked and not sent yet. */
  search: { file: File; search: ImportSearch } | null;
  place: Place | null;
};

/** A panel that a turn of the screen draws anew is back well within this. Past it the panel was closed. */
export const TURN_MS = 1_000;

function stop(upload: MapUpload): void {
  upload.abort?.abort();
  upload.search?.search.cancel();
  upload.search = null;
  upload.video.stop();
}

export const mapUploadsSlot = scopeSlot(
  () => new Map<string, MapUpload>(),
  (all) => all.forEach(stop),
);

/**
 * The upload `key` names, such as a scene's map image, as its row shows it.
 * It goes on with the row gone. With `stops`, for a form whose closing gives
 * it up, it ends once the form stayed away. The question a row asks before
 * it takes an image (`asks`) goes then too, as it would be read by nobody.
 */
export function useMapUpload(key: string, roomId: string, place: Place, stops = false) {
  const all = useScoped(mapUploadsSlot);
  const ui = useRoomUi();
  const upload = useMemo(() => {
    const kept = all.get(key);
    if (kept) return kept;
    const made: MapUpload = { store: createStore(() => ({ now: REST, asks: null, fogIt: true })), video: createKeptVideo(roomId), abort: null, search: null, place: null };
    all.set(key, made);
    return made;
  }, [all, key, roomId]);
  const shown = useRef(place);
  shown.current = place;
  useLayoutEffect(() => {
    const here: Place = { close: (options) => shown.current.close(options), leave: () => shown.current.leave?.() };
    upload.place = here;
    return () => {
      if (upload.place === here) upload.place = null;
      setTimeout(() => {
        if (upload.place !== null) return;
        upload.store.setState({ asks: null, fogIt: true });
        if (!stops) return;
        stop(upload);
        upload.store.setState({ now: REST });
      }, TURN_MS);
    };
  }, [upload, stops]);
  const { now, asks, fogIt } = useStore(upload.store);
  const { pending } = useStore(upload.video.store);
  return useMemo(() => {
    const set = (next: UploadNow | ((was: UploadNow) => UploadNow)) => upload.store.setState((s) => ({ now: typeof next === "function" ? next(s.now) : next }));
    return {
      upload,
      now,
      asks,
      fogIt,
      /** The video a still pick waits on, with what runs and ends it. */
      video: { ...upload.video, pending },
      set,
      ask: (about: string | null) => upload.store.setState({ asks: about }),
      setFogIt: (on: boolean) => upload.store.setState({ fogIt: on }),
      /** An upload begins. It holds the page's own reload until `end`, with its row on the screen or not. */
      begin(first: Partial<UploadNow> = {}): { signal: AbortSignal; end(): void } {
        const abort = new AbortController();
        upload.abort = abort;
        set({ ...REST, busy: true, ...first });
        const letGo = followReloadHold(ui, upload.store, (s) => s.now.busy, "upload");
        return {
          signal: abort.signal,
          end() {
            letGo();
            if (upload.abort === abort) upload.abort = null;
          },
        };
      },
      /** Ends it at any step, a video it made included. */
      cancel(): void {
        stop(upload);
        set(REST);
      },
      rest: () => set(REST),
      fail: (error: string) => set({ ...REST, error }),
    };
  }, [upload, now, asks, fogIt, pending, ui]);
}
