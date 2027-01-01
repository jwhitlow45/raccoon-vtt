import { createRef, useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";
import { inSight } from "../../lib/inSight.ts";
import { followReloadHold } from "../../state/reloadHold.ts";
import { scopeSlot, useScoped } from "../../state/scope.ts";
import { useRoomUi } from "../../state/view.ts";
import { isVideoFile } from "../animmap/firstFrame.ts";
import type { PendingStill } from "../animmap/MapVideoRow.tsx";
import { useServerAnimatedMaps } from "../animmap/status.ts";
import { animatedUploadText, stepText, VideoHold } from "../animmap/upload.ts";
import type { ImportSearch } from "../grid/findGrid.ts";
import type { PanelClose } from "../panels.ts";
import type { MapAsset } from "./create.ts";
import { uploadErrorText, uploadMap } from "./upload.ts";

/** What a map image's upload is at, and why the last one failed. */
export type UploadNow = { busy: boolean; waiting: boolean; finding?: boolean; error: string | null; step?: string };

const REST: UploadNow = { busy: false, waiting: false, error: null };

/** The row or form that shows an upload, and what it does for it once it is done. `away` is a form that is drawn with its page out of sight. */
type Place = { close: PanelClose; leave?(): void; away?: boolean };

/**
 * One map image's upload, for the Room page rather than in the panel that
 * began it. The Scenes panel goes with its sheet, with another tab, and as a
 * tablet turns across 900 px, and it took the upload and the question under
 * its button with it. `place` is where it shows now, and null for nowhere.
 */
export type MapUpload = {
  readonly store: StoreApi<{ now: UploadNow; pending: PendingStill | null; asks: string | null; fogIt: boolean }>;
  /** Where a video's first frame is read: in the row, so it tells too whether the row is in sight. */
  readonly host: RefObject<HTMLDivElement | null>;
  /** What ends the newest go at it, until that is over. An older one that is still on its way out touches nothing here. */
  abort: AbortController | null;
  /** The video a go made, which the next one goes on from after a still was asked for. A stopped go keeps its own, so its late end cannot let go of the next one's. */
  hold: VideoHold;
  /** The search for the grid of a file that is picked and not sent yet. */
  search: { file: File; search: ImportSearch } | null;
  place: Place | null;
  /** With its form gone: resolves once the form is back, or is known to stay away. */
  away: { over: Promise<void>; end(): void } | null;
  letGo: (() => void) | null;
};

/** A panel that a turn of the screen draws anew is back well within this. Past it the panel was closed. */
export const TURN_MS = 1_000;

function stop(upload: MapUpload, roomId: string): void {
  upload.abort?.abort();
  upload.abort = null;
  upload.search?.search.cancel();
  upload.search = null;
  upload.hold.release();
  upload.hold = new VideoHold(() => roomId);
  upload.store.setState({ now: REST, pending: null });
}

export const mapUploadsSlot = scopeSlot(
  () => new Map<string, { upload: MapUpload; roomId: string }>(),
  (all) =>
    all.forEach(({ upload, roomId }) => {
      stop(upload, roomId);
      upload.letGo?.();
    }),
);

/** Whether the person sees the row, which stays drawn in a hidden sheet, in a folded group and under New scene's page. */
function seen(upload: MapUpload): boolean {
  const { place, host } = upload;
  return place !== null && !place.away && host.current !== null && inSight(host.current);
}

/** A file that is in the room now. `image` is what a grid is looked for on: the file itself, or a video's still. */
export type Brought = { asset: MapAsset; image: File };

/** What the scene made of it. */
export type Landed = {
  /** False for a file the scene took no part of, and then a video this upload made is deleted. */
  kept: boolean;
  /** Why it is not on the scene, for the row or, with that out of sight, over the page. */
  problem?: string;
  /** What to say over the page with the row out of sight. */
  words?: string;
};

type Bring<F> = {
  pasted?: boolean;
  /** The DM's own image for a video whose first frame this device could not read. */
  still?: File;
  /** What a failure over the page is about, and what it says there of a video that needs a still. */
  words: { of: string; still: string };
  /** What has to be known about the image before it lands. */
  find?(brought: Brought, go: { signal: AbortSignal; step(patch: Partial<UploadNow>): void }): Promise<F>;
  /** Puts it on its scene. Nothing is awaited between here and the op, so the scene it reads is the one the op meets. */
  land(brought: Brought, found: F | undefined, seen: boolean): Landed;
};

/**
 * The upload `key` names, such as a scene's map image, as its row shows it.
 * It goes on with the row gone. With `stops`, for a form whose closing gives
 * it up, it ends once the form stayed away. The question a row asks before
 * it takes an image (`asks`) goes then too, as it would be read by nobody.
 */
export function useMapUpload(key: string, roomId: string, place: Place, stops = false) {
  const all = useScoped(mapUploadsSlot);
  const ui = useRoomUi();
  // An animated map (docs/design/design-v1-animated-maps.md 4.1): a video is taken while the server's switch is on.
  const videos = useServerAnimatedMaps();
  const upload = useMemo(() => {
    const kept = all.get(key);
    if (kept) return kept.upload;
    const made: MapUpload = {
      store: createStore(() => ({ now: REST, pending: null, asks: null, fogIt: true })),
      host: createRef<HTMLDivElement>(),
      abort: null,
      hold: new VideoHold(() => roomId),
      search: null,
      place: null,
      away: null,
      letGo: null,
    };
    all.set(key, { upload: made, roomId });
    return made;
  }, [all, key, roomId]);
  const shown = useRef(place);
  shown.current = place;
  useLayoutEffect(() => {
    const here: Place = {
      close: (options) => shown.current.close(options),
      leave: () => shown.current.leave?.(),
      get away() {
        return shown.current.away ?? false;
      },
    };
    upload.place = here;
    upload.away?.end();
    return () => {
      if (upload.place !== here) return;
      upload.place = null;
      let back!: () => void;
      const over = new Promise<void>((resolve) => (back = resolve));
      const gone = setTimeout(() => {
        upload.store.setState({ asks: null, fogIt: true });
        if (stops) stop(upload, roomId);
        upload.away?.end();
      }, TURN_MS);
      upload.away = {
        over,
        end() {
          clearTimeout(gone);
          upload.away = null;
          back();
        },
      };
    };
  }, [upload, stops, roomId]);
  const { now, pending, asks, fogIt } = useStore(upload.store);
  return useMemo(() => {
    const isVideo = (file: File, pasted: boolean) => !pasted && videos && isVideoFile(file);
    return {
      upload,
      now,
      /** The video a still pick waits on. */
      pending,
      asks,
      fogIt,
      videos,
      isVideo,
      ask: (about: string | null) => upload.store.setState({ asks: about }),
      setFogIt: (on: boolean) => upload.store.setState({ fogIt: on }),
      /** Ends it at any step, a video it made included. */
      cancel: () => stop(upload, roomId),
      /**
       * Uploads a file and lands it, and says what came of it in the row, or
       * over the page with the row out of sight. It holds the page's own
       * reload until then, and while a video waits for its still.
       */
      async bring<F>(file: File, how: Bring<F>): Promise<void> {
        const { store, hold } = upload;
        const { pasted = false, still } = how;
        const abort = new AbortController();
        const { signal } = abort;
        upload.abort = abort;
        const step = (patch: Partial<UploadNow>) => {
          if (upload.abort === abort) store.setState((s) => ({ now: { ...s.now, ...patch } }));
        };
        const onWaiting = (waiting: boolean) => step({ waiting });
        const say = (text: string, kind?: "error") => {
          if (!seen(upload)) ui.notify(text, kind);
        };
        const fail = (error: string) => {
          store.setState({ now: { ...REST, error } });
          say(`${how.words.of}: ${error}`, "error");
        };
        store.setState({ now: { ...REST, busy: true }, pending: null });
        upload.letGo ??= followReloadHold(ui, store, (s) => s.now.busy || s.pending !== null, "upload");
        const video = isVideo(file, pasted);
        try {
          let brought: Brought;
          if (video) {
            const went = await hold.run({ roomId, file, host: upload.host.current, signal, onWaiting, still, onStep: (at) => step({ step: stepText(at) }) });
            signal.throwIfAborted();
            if (went.t === "ask") {
              upload.abort = null;
              store.setState({ now: REST, pending: { file, lowPower: went.lowPower, problem: went.problem } });
              say(how.words.still);
              return;
            }
            brought = { asset: went.upload.asset, image: went.upload.stillFile };
          } else brought = { asset: await uploadMap(roomId, file, { pasted, signal, onWaiting }), image: file };
          signal.throwIfAborted();
          const found = await how.find?.(brought, { signal, step });
          // A form that gives it up as it closes may be gone only for a turn of the screen. What it does next is known once that is.
          if (stops) await upload.away?.over;
          signal.throwIfAborted();
          upload.abort = null;
          store.setState({ now: REST });
          const inView = seen(upload);
          const { kept, problem, words } = how.land(brought, found, inView);
          if (kept) hold.taken();
          else hold.release();
          if (problem !== undefined) fail(problem);
          else if (words !== undefined && !inView) ui.notify(words);
        } catch (err) {
          if (signal.aborted) {
            hold.release();
            return;
          }
          upload.abort = null;
          fail(video ? animatedUploadText(err) : uploadErrorText(err));
        }
      },
    };
  }, [upload, now, pending, asks, fogIt, ui, videos, stops, roomId]);
}
