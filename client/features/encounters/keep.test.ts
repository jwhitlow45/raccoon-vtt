import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { RoomView } from "../../state/types.ts";
import { RoomScope } from "../../state/scope.ts";
import { emptyStatBlock } from "#shared/statBlock.ts";
import { draftsEdits, saveEdit, settleEdit } from "../edits/kept.ts";
import { idOf, madeParts, type MakeOp } from "../edits/parts.ts";
import { Server, Window } from "../edits/testing.ts";
import { encounterInput } from "./draft.ts";
import { editDraft, saveLabel } from "./editing.ts";

const { changeKept, openKept, savedKept } = await import("./keep.ts");
const { keptEncounterSlot } = await import("./kept.ts");

test("a create queued again under a fresh id reads Saved at once, with nothing more from the room", () => {
  const queued = (id: string, renamedIds?: ReadonlyMap<string, string>) => ({ renamedIds, pending: [{ n: 1, at: 0, op: { t: "savedEncounter.create", encounter: { id, name: "Gate", monsters: [] } } }], view: { savedEncounters: {} } }) as unknown as RoomView;
  const room = createStore<RoomView>(() => queued("first"));
  const kept = new RoomScope().get(keptEncounterSlot);
  const reads = () => {
    const { open, unsaved } = kept.store.getState();
    return [open!.id, saveLabel(open!.editing), unsaved];
  };
  openKept(kept, room, "first");
  assert.deepEqual(reads(), ["first", "Saved", false]);
  room.setState(queued("second", new Map([["first", "second"]])));
  assert.deepEqual(reads(), ["second", "Saved", false]);
});

const makes = (w: Window, make: MakeOp, draft?: string) => saveEdit(w.kept, w, { name: "New", ...madeParts(make), make }, draft === undefined ? {} : { draft });

test("an encounter made offline with a new monster in it stays as it was saved, and names a monster that is there", () => {
  for (const lost of [false, true]) {
    const w = new Window(new Server());
    const kept = new RoomScope().get(keptEncounterSlot);
    w.drop();
    makes(w, { t: "monster.create", monster: { ...emptyStatBlock(), id: w.store.newId(), name: "Moss Owl" } } as MakeOp, "owl");
    const monsterId = idOf(draftsEdits(w.kept, "owl").out!.target);
    openKept(kept, w.store.store, null);
    const key = kept.store.getState().open!.draft;
    changeKept(kept, (e) => editDraft(e, { ...e.draft, name: "Ford", monsters: [{ monsterId, count: 2 }] }));
    makes(w, { t: "savedEncounter.create", encounter: encounterInput(w.store.newId(), kept.store.getState().open!.editing.draft) }, key);
    savedKept(kept, w.store.store, idOf(draftsEdits(w.kept, key).out!.target));
    const reads = () => {
      const { open, unsaved } = kept.store.getState();
      return [saveLabel(open!.editing), unsaved, w.unsaved().length];
    };
    assert.deepEqual(reads(), ["Saved", false, 0]);
    // Past the time in which the room takes an id.
    w.away(60 * 60_000);
    w.connect();
    if (lost) {
      w.lands();
      w.lands();
      w.drop();
      w.connect();
    }
    w.answerAll();
    const { open } = kept.store.getState();
    const { monsters, savedEncounters } = w.server.state;
    assert.deepEqual([reads(), w.says(), w.device.items.size], [["Saved", false, 0], [], 0], `lost: ${lost}`);
    const made = Object.values(monsters).find((m) => m.name === "Moss Owl")!.id;
    assert.notEqual(made, monsterId);
    assert.deepEqual([open!.editing.draft.monsters, savedEncounters[open!.id!]!.monsters], [[{ monsterId: made, count: 2 }], [{ monsterId: made, count: 2 }]]);
  }
});

test("an encounter the room took ahead of its new monster's fresh id is corrected, open or not", () => {
  for (const [open, heard] of [[false, false], [true, false], [false, true], [true, true]]) {
    const w = new Window(new Server());
    w.server.change({ t: "savedEncounter.create", encounter: { id: "ford", name: "Ford", monsters: [] } });
    w.hear();
    const kept = new RoomScope().get(keptEncounterSlot);
    if (open) openKept(kept, w.store.store, "ford");
    const [monsterId, target] = [w.store.newId(), { t: "savedEncounter.update", encounterId: "ford" } as const];
    makes(w, { t: "monster.create", monster: { ...emptyStatBlock(), id: monsterId, name: "Moss Owl" } } as MakeOp);
    const monsters = [{ monsterId, count: 2 }];
    if (open) changeKept(kept, (e) => editDraft(e, { ...e.draft, monsters }));
    saveEdit(w.kept, w, { name: "Ford", target, parts: { monsters: { base: [], mine: monsters } } });
    w.server.refusesIds = true;
    w.lands();
    if (heard) w.hear();
    const owl = () => Object.values(w.server.state.monsters).find((m) => m.name === "Moss Owl")!;
    w.lands();
    w.server.refusesIds = false;
    const saved = () => w.server.state.savedEncounters.ford!.monsters;
    assert.deepEqual(saved(), monsters);
    w.hear();
    w.answerAll();
    assert.deepEqual([saved(), w.says(), w.unsaved(), w.device.items.size], [[{ monsterId: owl().id, count: 2 }], [], [], 0]);
    if (open) assert.deepEqual([kept.store.getState().open!.editing.draft.monsters, saveLabel(kept.store.getState().open!.editing)], [saved(), "Saved"]);
    // An editor not drawn since still names it by the old id.
    saveEdit(w.kept, w, { name: "Moss Owl", target: { t: "monster.update", monsterId }, parts: { ac: { base: 10, mine: 13 } } });
    w.answerAll();
    assert.equal(owl().ac, 13);
  }
});

for (const reloads of ["", ", with a reload between the two", ", with a reload after each of two fresh ids", ", with a reload and no room on the device as the fresh id came", ", with a reload after each of two fresh ids and no room on the device as the second came"]) {
  test(`a new monster and an encounter with it, both left by a closed window, are saved one after the other and belong together${reloads}`, () => {
    const w = new Window(new Server());
    w.drop();
    const monsterId = w.store.newId();
    makes(w, { t: "monster.create", monster: { ...emptyStatBlock(), id: monsterId, name: "Moss Owl" } } as MakeOp);
    makes(w, { t: "savedEncounter.create", encounter: { id: w.store.newId(), name: "Ford", monsters: [{ monsterId, count: 2 }] } });
    w.close();
    // The room takes their ids no more.
    w.server.refusesIds = true;
    let next = new Window(w.server, w.device);
    next.waited();
    const { state } = w.server;
    const named = () => next.unsaved().flatMap((e) => ((e.parts.monsters?.mine ?? []) as { monsterId: string }[]).map((m) => w.server.state.monsters[m.monsterId]?.name));
    assert.deepEqual([Object.keys(state.monsters).length, named()], [1, [undefined]]);
    const theirs = () => settleEdit(next.kept, next, next.unsaved().find((e) => e.target.t === "monster.update") ?? next.unsaved()[0]!, "mine");
    if (reloads.includes("two fresh ids")) {
      theirs();
      next.answer();
      next = next.reload();
    }
    for (const names of [["Moss Owl"], []]) {
      theirs();
      next.lands();
      next.server.refusesIds = false;
      next.device.full = reloads.endsWith("came");
      next.hear();
      const { edits, loose } = next.kept.store.getState();
      if (next.device.full && names.length > 0) assert.ok(edits.filter((e) => e.parts.monsters).every((e) => loose.has(e.id)), "only this page knows the monster's fresh id");
      next.device.full = false;
      next.answerAll();
      assert.deepEqual(named(), names, "what still asks names it too");
      next.look();
      assert.deepEqual(named(), names);
      if (reloads) next = next.reload();
      assert.deepEqual(named(), names);
    }
    const { monsters, savedEncounters } = w.server.state;
    assert.deepEqual(Object.values(savedEncounters).map((e) => e.monsters.map((m) => "monsterId" in m && monsters[m.monsterId]?.name)), [["Moss Owl"]]);
    assert.deepEqual([next.unsaved(), w.device.items.size], [[], 0]);
  });
}

test("a window that slept as another saved its new monster under a fresh id names that one in its encounter", () => {
  const w = new Window(new Server());
  w.drop();
  const monsterId = w.store.newId();
  makes(w, { t: "monster.create", monster: { ...emptyStatBlock(), id: monsterId, name: "Moss Owl" } } as MakeOp);
  makes(w, { t: "savedEncounter.create", encounter: { id: w.store.newId(), name: "Ford", monsters: [{ monsterId, count: 2 }] } });
  w.frozen = true;
  const other = new Window(w.server, w.device);
  other.waited();
  settleEdit(other.kept, other, other.unsaved().find((e) => e.target.t === "monster.update")!, "mine");
  w.server.refusesIds = true;
  other.lands();
  w.server.refusesIds = false;
  other.hear();
  other.answerAll();
  w.frozen = false;
  w.shows();
  w.connect();
  w.answerAll();
  const { monsters, savedEncounters } = w.server.state;
  assert.deepEqual(Object.values(savedEncounters).map((e) => e.monsters.map((m) => "monsterId" in m && monsters[m.monsterId]?.name)), [["Moss Owl"]]);
  assert.deepEqual([w.unsaved(), w.device.items.size], [[], 0]);
});

test("an encounter that waits with its new monster's fresh id is written once, however often the device is read again", () => {
  const w = new Window(new Server());
  const monsterId = w.store.newId();
  makes(w, { t: "monster.create", monster: { ...emptyStatBlock(), id: monsterId, name: "Moss Owl" } } as MakeOp);
  makes(w, { t: "savedEncounter.create", encounter: { id: w.store.newId(), name: "Ford", monsters: [{ monsterId, count: 2 }] } });
  w.server.refusesIds = true;
  w.lands();
  w.hear();
  w.look();
  const kept = [...w.device.items];
  assert.equal(kept.some(([, text]) => text.includes(monsterId)), true);
  w.look();
  w.look();
  assert.deepEqual([...w.device.items], kept);
});
