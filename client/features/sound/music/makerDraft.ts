import { useStore } from "zustand";
import type { SoundId } from "#shared/sound.ts";
import { MAX_NAME } from "#shared/protocol.ts";
import { cutText } from "#shared/storable.ts";
import { useReloadHold } from "../../../state/reloadHold.ts";
import { useScoped } from "../../../state/scope.ts";
import { useRoomView } from "../../../state/view.ts";
import { useModule } from "../../modules/Gate.tsx";
import { soundsOf, type Sounds } from "../panel/state.ts";
import { NEW_PLAYLIST_NAME } from "../panel/words.ts";
import { makerSlot, type MakerDraft, type MakerFields } from "./open.ts";

/*
 * What the playlist maker's draft would save (docs/design/design-v1-music-player.md 5),
 * apart from the maker (Maker.tsx), whose code loads with the Sound panel:
 * the room asks whether the draft holds changes with that panel shut.
 */

/** The name a save sends: an empty one saves as "New playlist" (5). */
export function savedName(draft: Pick<MakerFields, "name">): string {
  return cutText(draft.name.trim(), MAX_NAME) || NEW_PLAYLIST_NAME;
}

export function sameList(a: readonly SoundId[], b: readonly SoundId[]): boolean {
  return a.length === b.length && a.every((id, i) => b[i] === id);
}

/** The tracks a save sends: the draft's that are still music, so a track deleted or turned into a loop elsewhere drops out rather than refusing the save. */
export function savedTracks(draft: Pick<MakerFields, "sounds">, sounds: Sounds): SoundId[] {
  return draft.sounds.filter((id) => sounds[id]?.use === "music");
}

/** Every field as a save sends it. */
export function savedFields(draft: MakerFields, sounds: Sounds): MakerFields {
  return { name: savedName(draft), sounds: savedTracks(draft, sounds), shuffle: draft.shuffle, repeat: draft.repeat, fade: draft.fade };
}

/**
 * Whether the draft changed its tracks: both lists read without the tracks
 * no longer music, so one deleted or turned into a loop elsewhere is no
 * change of this DM's, and Save leaves another DM's list alone.
 */
export function tracksChanged(draft: MakerDraft, base: MakerFields, sounds: Sounds): boolean {
  return !sameList(savedTracks(draft, sounds), savedTracks(base, sounds));
}

/**
 * What Save sends (5): only the fields the draft changed, so another DM's
 * change to another field stands. Every field for a new playlist. Empty
 * when nothing changed.
 */
export function changedFields(draft: MakerDraft, sounds: Sounds): Partial<MakerFields> {
  const fields = savedFields(draft, sounds);
  const base = draft.base;
  if (base === null) return fields;
  const out: Partial<MakerFields> = {};
  if (fields.name !== base.name) out.name = fields.name;
  if (tracksChanged(draft, base, sounds)) out.sounds = fields.sounds;
  if (fields.shuffle !== base.shuffle) out.shuffle = fields.shuffle;
  if (fields.repeat !== base.repeat) out.repeat = fields.repeat;
  if (fields.fade !== base.fade) out.fade = fields.fade;
  return out;
}

/** Whether leaving would lose something: a new playlist with anything in it, or a saved one with a change. */
export function draftDirty(draft: MakerDraft, sounds: Sounds): boolean {
  if (draft.base === null) return draft.name.trim() !== "" || draft.sounds.length > 0 || draft.shuffle || draft.repeat !== "all" || draft.fade !== 5;
  return Object.keys(changedFields(draft, sounds)).length > 0;
}

/** Holds the page's own reload, beside the page, while the maker's draft holds changes: a turn across 900 px may leave the Sound panel shut, which shows the draft again as it was left (open.ts). */
export function PlaylistHold(): null {
  const shown = useModule("sound");
  const dm = useRoomView((s) => s.you?.role === "dm");
  const draft = useStore(useScoped(makerSlot), (s) => s.draft);
  const sounds = useRoomView((s) => soundsOf(s.view));
  useReloadHold(shown && dm && draft !== null && draftDirty(draft, sounds), "typed", draft?.base === null ? "create or cancel your playlist" : "save or cancel your playlist");
  return null;
}
