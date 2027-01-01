import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { PcStats } from "#shared/model.ts";
import { MAX_PC_ROLLS, type CharacterPatch } from "#shared/protocol.ts";
import { EMPTY_PC_STATS } from "#shared/rules/pcStats.ts";
import { RoomScope } from "../../state/scope.ts";
import { draftDirty, draftProblems, newRoll, openDraft, savePatch } from "./draft.ts";
import { closePcStats, openingOn, openPcStats, openPcStatsSlot, startDraft } from "./open.ts";

const block = (rolls: PcStats["rolls"] = []): PcStats => ({ ...(structuredClone(EMPTY_PC_STATS) as PcStats), rolls });
const id = () => "new-id";

describe("a stat block editor that starts on a new weapon (docs/design/design-v1-pc-stats.md 7.2)", () => {
  test("adds one weapon after the block's rolls, as Add a weapon does, open and counted as a change", () => {
    const bow = { ...newRoll("weapon", "bow"), name: "Longbow", dice: [{ formula: "1d8" }] };
    const opened = openDraft({ stats: block([bow]), level: 3 });
    const { draft, openRoll } = startDraft(opened, "weapon", id);
    assert.equal(openRoll, "new-id");
    assert.deepEqual(draft.stats.rolls, [bow, newRoll("weapon", "new-id")]);
    assert.deepEqual(opened.draft.stats.rolls, [bow], "what it opened with keeps the block as it was");
    assert.equal(draftDirty(opened.draft, draft), true, "so Cancel asks");
    assert.equal(draftProblems(draft).length, 2, "and Save waits for its name and dice");
    // Filled in, Save sends it with the rest, since what the editor opened with does not hold it.
    const named = { ...draft, stats: { ...draft.stats, rolls: [bow, { ...draft.stats.rolls[1]!, name: "Longsword", dice: [{ formula: "1d8" }] }] } };
    assert.deepEqual(savePatch(opened.draft, opened.had, named)?.stats?.rolls?.map((r) => r.name), ["Longbow", "Longsword"]);
  });

  test("adds none with no block yet, whose Save would send six scores of 10 nobody gave", () => {
    const opened = openDraft({ level: 3 });
    const { draft, openRoll } = startDraft(opened, "weapon", id);
    assert.equal(openRoll, null);
    assert.equal(draftDirty(opened.draft, draft), false);
  });

  test("adds none to a block that holds the most rolls, and none without a start", () => {
    const full = openDraft({ stats: block(Array.from({ length: MAX_PC_ROLLS }, (_, i) => newRoll("weapon", `r${i}`))), level: 3 });
    assert.deepEqual([startDraft(full, "weapon", id).openRoll, startDraft(full, "weapon", id).draft.stats.rolls.length], [null, MAX_PC_ROLLS]);
    const opened = openDraft({ stats: block(), level: 3 });
    assert.equal(startDraft(opened, undefined, id).draft, opened.draft);
  });
});

describe("what an editor opens on", () => {
  const [before, after] = [{ stats: block(), level: 3 }, { stats: block([newRoll("weapon", "bow")]), level: 3 }];
  const room = (connection: "open" | "offline", characterId?: string, patch: CharacterPatch = { stats: {} }) =>
    ({
      view: { characters: { bree: after } },
      confirmed: { characters: { bree: before } },
      connection,
      pending: characterId === undefined ? [] : [{ n: 1, at: 0, op: { t: "character.update", characterId, patch } }],
    }) as unknown as Parameters<typeof openingOn>[0];

  test("the character this page shows, with no Save of its block on its way", () => {
    for (const s of [room("open"), room("offline"), room("open", "cyra"), room("open", "bree", { level: 4 })]) assert.deepEqual(openingOn(s, "bree"), { character: after, unsent: false });
  });

  test("with one, nothing until the answer, and with no connection the room's copy, without that Save", () => {
    assert.equal(openingOn(room("open", "bree"), "bree"), null);
    assert.equal(openingOn(room("open", "bree", { ddbSync: { base: {}, rolls: {} } }), "bree"), null, "nor with one of the sync record alone");
    assert.deepEqual(openingOn(room("offline", "bree"), "bree"), { character: before, unsent: true });
  });
});

describe("the editors open on a page", () => {
  test("one per character: a press that starts on a weapon leaves the open one as it is", () => {
    const scope = new RoomScope();
    const store = scope.get(openPcStatsSlot);
    const fallback = () => null;
    openPcStats(scope, "bree");
    openPcStats(scope, "bree", { start: "weapon", fallback });
    assert.deepEqual(store.getState().list, [{ characterId: "bree", key: 1 }]);
    openPcStats(scope, "cyra", { start: "weapon", fallback });
    assert.deepEqual(store.getState().list[1], { characterId: "cyra", key: 2, start: "weapon", back: { opener: null, fallback } });
    closePcStats(store, 1);
    assert.deepEqual(store.getState().list.map((e) => e.characterId), ["cyra"]);
  });
});
