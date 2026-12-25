import { useEffect } from "react";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { useReloadHold } from "../../state/reloadHold.ts";
import { scopeSlot, useScoped } from "../../state/scope.ts";
import { useRoomView } from "../../state/view.ts";
import type { ShapeChoice } from "../grid/words.ts";
import { roomPasteSlot } from "../images/roomPaste.ts";
import type { PlayersSeeValue } from "../vision/PlayersSee.tsx";
import type { NewSceneKind } from "./arrival.ts";
import { MAT_BACKGROUND } from "./create.ts";

/** The ways to a new scene: the kinds New scene makes, and a Universal VTT file, which brings its own size, grid and name. */
export type Way = NewSceneKind | "vtt";

export type NewSceneDraft = {
  way: Way | null;
  name: string;
  w: number;
  h: number;
  background: string;
  file: File | null;
  /** The file came from a paste, which may be re-encoded before it uploads (upload.ts). */
  pasted: boolean;
  /** The DM's own pick of Players see, null for the kind's start. */
  seen: PlayersSeeValue | null;
  /** The DM's own pick of the grid, null for the kind's start. */
  shapePick: ShapeChoice | null;
  /** The size and the color the way began with, which nobody typed. A color kept from an earlier mat is not typed either. */
  start: { w: number; h: number; background: string };
  /** New scene's page is the one the Scenes panel shows, or showed last. */
  open: boolean;
};

export const MAT_SIZE = { w: 30, h: 20 } as const;

/**
 * What the DM filled in on New scene's page, kept for the Room page rather
 * than in the panel. Another tab, a phone's sheet closed or a turn across
 * 900 px unmounts the panel, and the name and the picks would go with it.
 * The panel opens on the page again as it was left, until Create or Cancel
 * clears it.
 *
 * In a module of its own, so the room can ask whether it holds something
 * without the panel's code.
 */
export const newSceneSlot = scopeSlot(() => createStore<NewSceneDraft>(() => EMPTY));

const EMPTY: NewSceneDraft = { way: "mat", name: "", ...MAT_SIZE, background: MAT_BACKGROUND, file: null, pasted: false, seen: null, shapePick: null, start: { ...MAT_SIZE, background: MAT_BACKGROUND }, open: false };

/** The DM typed, picked or chose something on the page that only Create sends. */
export function isFilledIn(d: NewSceneDraft): boolean {
  return d.name !== "" || d.file !== null || d.seen !== null || d.shapePick !== null || d.w !== d.start.w || d.h !== d.start.h || d.background !== d.start.background;
}

/** What the page's own reload waits for while the page holds something. */
export const NEW_SCENE_UNTIL = "create or cancel your new scene";

/** Holds the reload for what New scene keeps, also while the panel is shut, and lets it go once a DM is made a player. While its map uploads, the page waits for that. */
export function NewSceneHold(): null {
  const draft = useScoped(newSceneSlot);
  const role = useRoomView((s) => s.you?.role);
  const filled = useStore(draft, isFilledIn);
  const uploading = useStore(useScoped(roomPasteSlot), (s) => s.busy.scene);
  useEffect(() => {
    if (role === "player") draft.setState(EMPTY);
  }, [role, draft]);
  useReloadHold(role === "dm" && filled, uploading ? "upload" : "typed", uploading ? undefined : NEW_SCENE_UNTIL);
  return null;
}
