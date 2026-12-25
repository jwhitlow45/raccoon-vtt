import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import type { SavedEncounter, SavedEncounterMonster } from "#shared/model.ts";
import { stableStringify } from "#shared/project.ts";
import { addMonster, countOf, draftOf, encounterPatch, setCount, type Draft } from "./draft.ts";
import { editDraft, elsewhereWords, followRoom, hasChanges, openEncounter, savedAs, saveLabel, savePressed, type Editing } from "./editing.ts";

/*
 * Two editors of one saved encounter against a server that replaces each
 * field of a save whole and refuses monsters or a party changed from an
 * older copy, with every order of edits, saves, refusals, lost sends,
 * deletions, undos and frames that skip versions. No monster may go from the
 * room without a word before the press that took it out, or from a screen
 * without a word there.
 */

const KINDS = ["wolf", "ogre", "imp"] as const;
const nameOf = (m: SavedEncounterMonster) => ("srdId" in m ? m.srdId : m.monsterId);
const count = (monsters: readonly SavedEncounterMonster[], srdId: string) => countOf({ name: "", party: null, monsters: [...monsters] }, { srdId });
const same = (a: unknown, b: unknown) => stableStringify(a) === stableStringify(b);

type Patch = Partial<Draft>;
type Version = { copy: SavedEncounter | undefined; by: number | null };
/** What an editor said and showed at one step, and the version its page held then. */
type Heard = { version: number; words: string; draft: Draft };
type Sent = { patch: Patch; from: Draft; settledAt: number | null; pressed: Heard };
type Dm = {
  editing: Editing;
  sent: Sent[];
  /** The version last delivered. */
  at: number;
  heard: Heard[];
  edited: Set<string>;
};

type Step =
  | { k: "add" | "remove"; who: number; kind: number }
  | { k: "count"; who: number; kind: number; to: number }
  | { k: "rename"; who: number; to: number }
  | { k: "party"; who: number; level: number }
  | { k: "save"; who: number }
  | { k: "serve"; who: number; refuse: boolean }
  | { k: "expire"; who: number }
  | { k: "frame"; who: number; skip: number }
  | { k: "undo"; back: number }
  | { k: "delete" };

const who = fc.nat(1);
const kind = fc.nat(KINDS.length - 1);
const steps = fc.array(
  fc.oneof(
    { weight: 4, arbitrary: fc.record({ k: fc.constant("add" as const), who, kind }) },
    { weight: 3, arbitrary: fc.record({ k: fc.constant("remove" as const), who, kind }) },
    { weight: 2, arbitrary: fc.record({ k: fc.constant("count" as const), who, kind, to: fc.integer({ min: 1, max: 4 }) }) },
    { weight: 1, arbitrary: fc.record({ k: fc.constant("rename" as const), who, to: fc.nat(2) }) },
    { weight: 1, arbitrary: fc.record({ k: fc.constant("party" as const), who, level: fc.integer({ min: 0, max: 2 }) }) },
    { weight: 5, arbitrary: fc.record({ k: fc.constant("save" as const), who }) },
    { weight: 5, arbitrary: fc.record({ k: fc.constant("serve" as const), who, refuse: fc.integer({ min: 0, max: 5 }).map((n) => n === 0) }) },
    { weight: 1, arbitrary: fc.record({ k: fc.constant("expire" as const), who }) },
    { weight: 6, arbitrary: fc.record({ k: fc.constant("frame" as const), who, skip: fc.constantFrom(0, 0, 0, 1, 9) }) },
    { weight: 1, arbitrary: fc.record({ k: fc.constant("undo" as const), back: fc.integer({ min: 1, max: 3 }) }) },
    { weight: 1, arbitrary: fc.constant({ k: "delete" as const }) },
  ),
  { maxLength: 60, size: "max" },
);

function play(list: readonly Step[]): void {
  const versions: Version[] = [{ copy: { id: "e", rev: 0, name: "Crypt", monsters: [{ srdId: "wolf", count: 2 }, { srdId: "imp", count: 1 }] }, by: null }];
  const dms: Dm[] = [0, 1].map(() => ({ editing: openEncounter(versions[0]!.copy, []), sent: [], at: 0, heard: [], edited: new Set<string>() }));
  const words = (dm: Dm) => elsewhereWords(dm.editing, nameOf) ?? "";
  /** How many of a monster the words name. */
  const named = (text: string, srdId: string) => Math.max(0, ...[...text.matchAll(new RegExp(`${srdId} ×(\\d+)`, "g"))].map((m) => Number(m[1])));
  const waiting = (dm: Dm) => dm.sent.filter((s) => s.settledAt === null || s.settledAt > dm.at).map((s) => s.patch);
  const now = (dm: Dm): Heard => ({ version: dm.at, words: words(dm), draft: dm.editing.draft });
  const note = (dm: Dm) => void dm.heard.push(now(dm));
  dms.forEach(note);

  const edit = (dm: Dm, field: string, draft: Draft) => {
    if (draft === dm.editing.draft) return;
    dm.edited.add(field);
    dm.editing = editDraft(dm.editing, draft);
    note(dm);
  };

  /** The room as `dm` hears it at a version: its copy, and the sends of its own answered by then. */
  const deliver = (dm: Dm, version: number) => {
    const before = dm.editing;
    const at = savedAs(before);
    const unsaved = Object.keys((at && encounterPatch(at, before.draft)) ?? {}) as (keyof Draft)[];
    const untouched = before.sent.length === 0 && !hasChanges(before) && !before.gone;
    dm.at = version;
    const { copy } = versions[version]!;
    dm.editing = followRoom(before, copy, waiting(dm));
    assert.equal(followRoom(dm.editing, copy, waiting(dm)), dm.editing, "the same news twice changes nothing");
    note(dm);
    // A frame never lowers a monster on the screen without naming it.
    for (const srdId of KINDS) {
      const fell = count(before.draft.monsters, srdId) - count(dm.editing.draft.monsters, srdId);
      if (fell > 0) assert.ok(named(words(dm), srdId) >= fell, `${srdId} fell by ${fell} on the screen, unsaid: "${words(dm)}"`);
    }
    for (const field of unsaved) assert.ok(same(dm.editing.draft[field], before.draft[field]), `a frame changed ${field}, which this DM has yet to save`);
    // Alone at the encounter, there is nothing to say.
    if (versions.slice(1, version + 1).every((made) => dms[made.by ?? -1] === dm)) assert.equal(words(dm), "");
    if (untouched && copy) {
      assert.ok(same({ ...dm.editing.draft }, draftOf(copy)), "an unchanged draft takes the new copy");
      assert.equal(saveLabel(dm.editing), "Saved");
    }
  };

  for (const step of list) {
    const dm = "who" in step ? dms[step.who]! : dms[0]!;
    const { draft } = dm.editing;
    if (step.k === "add") edit(dm, "monsters", addMonster(draft, { srdId: KINDS[step.kind]! }));
    else if (step.k === "remove" || step.k === "count") {
      const i = draft.monsters.findIndex((m) => nameOf(m) === KINDS[step.kind]);
      if (i >= 0) edit(dm, "monsters", step.k === "count" ? setCount(draft, i, step.to) : { ...draft, monsters: draft.monsters.filter((_, k) => k !== i) });
    } else if (step.k === "rename") edit(dm, "name", { ...draft, name: ["Crypt", "Gate", "Tomb"][step.to]! });
    else if (step.k === "party") edit(dm, "party", { ...draft, party: step.level === 0 ? null : [{ count: 4, level: step.level }] });
    else if (step.k === "save") {
      const at = savedAs(dm.editing);
      const patch = at && encounterPatch(at, draft);
      if (!patch) continue;
      assert.equal(saveLabel(dm.editing), "Save");
      for (const field of Object.keys(patch)) assert.ok(dm.edited.has(field), `a save sent ${field}, which this DM never changed`);
      dm.sent.push({ patch, from: at, settledAt: null, pressed: now(dm) });
      dm.editing = followRoom(savePressed(dm.editing), versions[dm.at]!.copy, waiting(dm));
      note(dm);
      assert.equal(saveLabel(dm.editing), "Saved", "nothing is left to send");
    } else if (step.k === "serve") {
      const next = dm.sent.find((s) => s.settledAt === null);
      if (!next) continue;
      const { copy } = versions.at(-1)!;
      const stale = copy !== undefined && (["monsters", "party"] as const).some((field) => field in next.patch && !same(next.from[field] ?? null, copy[field] ?? null));
      const taken = copy !== undefined && !step.refuse && !stale;
      if (taken) {
        const { party, ...rest } = next.patch;
        const made: SavedEncounter = { ...copy, ...rest, rev: copy.rev + 1 };
        if (party === null) delete made.party;
        else if (party !== undefined) made.party = party;
        versions.push({ copy: made, by: step.who });
      } else versions.push({ ...versions.at(-1)!, by: step.who });
      next.settledAt = versions.length - 1;
    } else if (step.k === "expire") {
      // Too old to send, or settled by a reconnect that never says how: the page hears only that nothing waits.
      for (const s of dm.sent) if (s.settledAt === null) s.settledAt = dm.at;
      deliver(dm, dm.at);
    } else if (step.k === "frame") {
      if (dm.at < versions.length - 1) deliver(dm, Math.min(versions.length - 1, dm.at + 1 + step.skip));
    } else if (step.k === "undo") versions.push({ copy: versions[Math.max(0, versions.length - 1 - step.back)]!.copy, by: null });
    else versions.push({ copy: undefined, by: null });
    for (const d of dms) assert.equal(saveLabel(d.editing) === "Saved", savedAs(d.editing) !== null && !hasChanges(d.editing));
  }
  for (const dm of dms) while (dm.at < versions.length - 1) deliver(dm, dm.at + 1);

  // What each save took out of a list another DM saved, or an undo put back, once the saver's page had that list.
  versions.forEach((made, v) => {
    const was = versions[v - 1];
    if (made.by === null || !was?.copy || !made.copy) return;
    const dm = dms[made.by]!;
    const own = dm.sent.find((s) => s.settledAt === v)!;
    if (own.patch.monsters === undefined) return;
    if (!dm.heard.some((h) => h.version === v - 1)) return;
    const list = was.copy.monsters;
    // The page may hear the save and what came after it in one frame.
    const after = dm.heard.find((h) => h.version >= v)!.version;
    const then = versions[after]!.copy;
    if (!then) return;
    const heard = dm.heard.filter((h) => h.version >= v - 1 && h.version <= after);
    // They took out themselves what they sent before, or what their draft showed while it was the room's own list.
    const knew = [...dm.sent.map((s) => s.patch.monsters ?? []), ...dm.heard.filter((h) => h.version < v && same(h.draft.monsters, versions[h.version]!.copy?.monsters)).map((h) => h.draft.monsters)];
    for (const srdId of KINDS) {
      const n = count(list, srdId) - Math.max(count(made.copy.monsters, srdId), count(then.monsters, srdId));
      const held = count(list, srdId);
      if (n <= 0 || knew.some((m) => count(m, srdId) >= held)) continue;
      const told = (h: Heard) => named(h.words, srdId) >= n || named(h.words, srdId) + count(h.draft.monsters, srdId) >= held;
      const why = () => `${srdId} ×${n} went from the room, unsaid: ${JSON.stringify({ pressed: own.pressed.words, heard: heard.map((h) => h.words) })}`;
      assert.ok(heard.some(told), why());
      // Before the press, and after the save, where the page hears of it alone.
      assert.ok(told(own.pressed), `before the press, ${why()}`);
      if (after === v) assert.ok(told(heard.find((h) => h.version === v)!), `after the save, ${why()}`);
    }
  });

  // With every frame in, a draft with nothing to save is the room's encounter.
  const last = versions.at(-1)!.copy;
  for (const dm of dms) {
    if (dm.sent.some((s) => s.settledAt === null)) continue;
    assert.equal(dm.editing.gone, last === undefined);
    if (last && !hasChanges(dm.editing)) assert.ok(same(dm.editing.draft, draftOf(last)));
  }
}

describe("two editors of one encounter", () => {
  test("in any order of edits, saves, refusals, undos and frames, no monster goes without a word, and a save sends only what its DM changed", () => {
    fc.assert(fc.property(steps, play), { numRuns: 2000 });
  });
});
