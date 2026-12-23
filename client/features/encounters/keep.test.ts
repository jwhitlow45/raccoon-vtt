import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { RoomView } from "../../state/types.ts";
import { RoomScope } from "../../state/scope.ts";
import { saveLabel } from "./editing.ts";

const { openKept, renameKept } = await import("./keep.ts");
const { keptEncounterSlot } = await import("./kept.ts");

test("a create queued again under a fresh id reads Saved as soon as its sender is told, with nothing more from the room", () => {
  // The queue moves first and the sender hears of it after (state/store.ts reminted), so the room holds neither id for a moment.
  const queued = (id: string) => ({ pending: [{ n: 1, at: 0, op: { t: "savedEncounter.create", encounter: { id, name: "Gate", monsters: [] } } }], view: { savedEncounters: {} } }) as unknown as RoomView;
  const room = createStore<RoomView>(() => queued("first"));
  const kept = new RoomScope().get(keptEncounterSlot);
  const reads = () => {
    const { open, unsaved } = kept.store.getState();
    return [open!.id, saveLabel(open!.editing), unsaved];
  };
  openKept(kept, room, "first");
  assert.deepEqual(reads(), ["first", "Saved", false]);
  room.setState(queued("second"));
  renameKept(kept, room, new Map([["first", "second"]]));
  assert.deepEqual(reads(), ["second", "Saved", false]);
});
