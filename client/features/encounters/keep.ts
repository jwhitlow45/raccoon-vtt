import type { RoomViewStore } from "../../state/view.ts";
import { encounterPatch } from "./draft.ts";
import { followRoom, hasChanges, openEncounter, sentSaves, type Editing } from "./editing.ts";
import type { KeptEncounter, OpenEncounter, PlaceChoices } from "./kept.ts";

/*
 * What opens, changes and leaves the encounter kept for the page (kept.ts).
 * It follows the room from the opening until Back, its panel shown or not,
 * so a save refused while the panel is shut counts as unsaved again at
 * once, and what another device saved meanwhile is there to read.
 */

/** Whether leaving would lose something of this DM's. The editor also counts one deleted elsewhere and never changed here, whose Save makes it again, but nobody typed that. */
function losesWork({ editing }: OpenEncounter): boolean {
  if (editing.gone && editing.base) return encounterPatch(editing.base, editing.draft) !== null;
  return hasChanges(editing);
}

function put(kept: KeptEncounter, open: OpenEncounter | null): void {
  kept.store.setState({ open, unsaved: open !== null && losesWork(open) });
}

function start(kept: KeptEncounter, room: RoomViewStore, id: string | null, choices: PlaceChoices): void {
  kept.stop();
  const s = room.getState();
  // The confirmed copy, since the view holds this device's own saves before the server takes them (editing.ts).
  const copy = id === null ? undefined : (s.confirmed ?? s.view)?.savedEncounters[id];
  put(kept, { id, key: (kept.store.getState().open?.key ?? 0) + 1, editing: openEncounter(copy, sentSaves(s.pending, id)), choices });
  kept.stop = room.subscribe(() => follow(kept, room));
}

/** Opens a saved encounter, or a new one for null. */
export function openKept(kept: KeptEncounter, room: RoomViewStore, id: string | null): void {
  start(kept, room, id, { hidden: false, addToFight: true });
}

/** A new encounter's save went out under `id`, so the editor goes on as that saved one. */
export function savedKept(kept: KeptEncounter, room: RoomViewStore, id: string): void {
  const { open } = kept.store.getState();
  if (open) start(kept, room, id, open.choices);
}

export function changeKept(kept: KeptEncounter, change: (editing: Editing) => Editing): void {
  const { open } = kept.store.getState();
  if (open) put(kept, { ...open, editing: change(open.editing) });
}

export function choosePlacing(kept: KeptEncounter, choices: PlaceChoices): void {
  const { open } = kept.store.getState();
  if (open) put(kept, { ...open, choices });
}

/** The store sent the encounter's create under a fresh id (OnRemint). The editor follows it, or its next Save would make a second one. */
export function renameKept(kept: KeptEncounter, room: RoomViewStore, ids: ReadonlyMap<string, string>): void {
  const { open } = kept.store.getState();
  const id = open?.id == null ? undefined : ids.get(open.id);
  if (!open || id === undefined) return;
  put(kept, { ...open, id });
  follow(kept, room);
}

export function leaveKept(kept: KeptEncounter): void {
  kept.stop();
  put(kept, null);
}

function follow(kept: KeptEncounter, room: RoomViewStore): void {
  const { open } = kept.store.getState();
  const s = room.getState();
  const state = s.confirmed ?? s.view;
  if (!open || open.id === null || !state) return;
  const { id, editing } = open;
  const copy = state.savedEncounters[id];
  // A create whose answer a reconnect lost is out of the queue until the room says whether it landed, so it is still on its way.
  if (!copy && editing.base === null && editing.sent.length > 0 && (s.idsSettling ?? 0) > 0) return;
  const next = followRoom(editing, copy, sentSaves(s.pending, id));
  if (next !== editing) put(kept, { ...open, editing: next });
}
