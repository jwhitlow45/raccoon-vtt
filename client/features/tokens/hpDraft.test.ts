import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { RoomState } from "#shared/model.ts";
import type { HpTarget } from "./groupHp.ts";
import { applyEntry, behindBlackout, editEntry, entryWay, fillByChip, fillByUse, fillWaits, hpDraftKey, keptDraft, leaveHpDraft, linkedChip, moveEntry, pickedWay, pickWay, startEntry, takeHpDraft, type HpDraft } from "./hpDraft.ts";

describe("HP drafts through a blackout (LPD-PLAYER-7)", () => {
  test("one draft per place and set of creatures, whatever order they were selected in", () => {
    assert.equal(hpDraftKey("bar", [{ holder: "token:b" }, { holder: "token:a" }]), hpDraftKey("bar", [{ holder: "token:a" }, { holder: "token:b" }]));
    assert.notEqual(hpDraftKey("bar", [{ holder: "token:a" }]), hpDraftKey("bar", [{ holder: "token:a" }, { holder: "token:b" }]));
    assert.notEqual(hpDraftKey("bar", [{ holder: "token:a" }]), hpDraftKey("panel", [{ holder: "token:a" }]));
  });

  test("the bar and the panel for one creature each get back their own typing, in any order (P3-ASTRA-01)", () => {
    const drafts = new Map<string, HpDraft>();
    const thorn = [{ holder: "token:thorn" }];
    const bar = hpDraftKey("bar", thorn);
    const panel = hpDraftKey("panel", thorn);
    // Behind the blackout React unmounts the bar first and the panel last, the panel's entry empty.
    leaveHpDraft(drafts, bar, { mode: "heal", text: "5", crit: false }, true);
    leaveHpDraft(drafts, panel, { mode: "damage", text: "", crit: false }, true);
    // Once the pause ends the panel mounts first, and the bar waits for the map's size.
    assert.deepEqual(takeHpDraft(drafts, panel), { mode: "damage", text: "", crit: false });
    assert.deepEqual(takeHpDraft(drafts, bar), { mode: "heal", text: "5", crit: false }, "the bar's typing outlived the panel");
    assert.equal(drafts.size, 0, "each was taken once");
  });

  test("an entry that unmounts outside a blackout leaves nothing", () => {
    const drafts = new Map<string, HpDraft>();
    leaveHpDraft(drafts, hpDraftKey("bar", [{ holder: "token:thorn" }]), { mode: "heal", text: "5", crit: false }, false);
    assert.equal(drafts.size, 0);
  });

  test("only a player behind a blackout leaves a draft: a DM's room never pauses", () => {
    const view = { meta: { view: { blackout: true } }, scenes: {} } as unknown as RoomState;
    assert.equal(behindBlackout({ view, sceneId: "s1", you: { role: "player" } as never }), true);
    assert.equal(behindBlackout({ view, sceneId: "s1", you: { role: "dm" } as never }), false);
    const resumed = { meta: { view: { blackout: false } }, scenes: {} } as unknown as RoomState;
    assert.equal(behindBlackout({ view: resumed, sceneId: "s1", you: { role: "player" } as never }), false);
    assert.equal(behindBlackout({ view: null, sceneId: null, you: null }), false, "a room still loading is not paused");
  });
});

describe("which way an entry goes", () => {
  const chip = { lineId: "9:0", lineIds: ["9:0"], amount: 6, text: "Use 6 (Scimitar damage)", critical: false };
  const targets = [{ target: { tokenId: "t1" }, holder: "token:t1", name: "Thorn", access: "all", atZero: false, dead: false }] as unknown as HpTarget[];
  const ways = (entry: HpDraft) => [entry.mode, entryWay(entry, "all"), entry.text];

  test("a sign lights its own way while it stands, and the pick from before holds again once it is gone", () => {
    let entry = pickWay(startEntry(), "temp");
    for (const [text, way] of [["5", "temp"], ["-5", "damage"], ["+5", "heal"], ["=5", "set"], ["t5", "temp"], ["5 fire", "damage"], ["", "temp"]] as const) {
      entry = editEntry(entry, text);
      assert.deepEqual(ways(entry), ["temp", way, text]);
    }
  });

  test("a tap on another way wins over the sign, which goes, and the number stays", () => {
    for (const text of ["-7", "+7", "=7", "t7", "7 fire", "7"]) {
      for (const way of ["damage", "heal", "temp", "set"] as const) assert.deepEqual(ways(pickWay(editEntry(startEntry(), text), way)), [way, way, "7"], `${text} and a tap on ${way}`);
    }
  });

  test("a rolled amount picks its own way and stays linked to it, also through a pick of another way and back", () => {
    const heals = fillByUse(startEntry(), chip, targets, "heal");
    assert.deepEqual([ways(heals), linkedChip(heals, entryWay(heals, "all"))], [["heal", "heal", "6"], chip]);
    const other = pickWay(heals, "damage");
    assert.equal(linkedChip(other, entryWay(other, "all")), undefined, "sent as damage it is a number like any other");
    assert.equal(linkedChip(pickWay(other, "heal"), "heal"), chip);
    const hurts = fillByUse(heals, chip, targets);
    assert.deepEqual(ways(hurts), ["damage", "damage", "6"]);
    assert.deepEqual(ways(fillByChip(pickWay(startEntry(), "set"), chip, targets)), ["damage", "damage", "6"], "a player's chip is damage");
    assert.equal(linkedChip(editEntry(hurts, "7"), "damage"), undefined, "edited, it is no longer the roll's");
  });

  test("every way falls back to Damage once it is applied, and one that queued nothing keeps it", () => {
    const sent: unknown[] = [];
    const env = (took: boolean) => ({ actions: { dispatch: (op: unknown) => (took ? (sent.push(op), sent.length) : null), newId: () => "g" }, applies: null, markApplied() {} }) as never;
    for (const mode of ["damage", "heal", "temp", "set"] as const) {
      const entry = editEntry(pickWay(startEntry(), mode), "4");
      const by = { targets, access: "all" as const, key: "bar:token:t1", at: 0 };
      const stuck = applyEntry(entry, { ...by, env: env(false) });
      assert.deepEqual([stuck.applied, ways(stuck.state)], [false, [mode, mode, "4"]]);
      const done = applyEntry(entry, { ...by, env: env(true) });
      assert.deepEqual([done.applied, ways(done.state)], [true, ["damage", "damage", ""]], mode);
    }
    assert.deepEqual(sent.map((op) => (op as { change: { kind: string } }).change.kind), ["damage", "heal", "temp", "set"]);
  });

  test("other creatures start on Damage, unless a number waits to be sent", () => {
    assert.equal(moveEntry(pickWay(startEntry(), "heal"), "bar:token:b").mode, "damage");
    assert.deepEqual(ways(moveEntry(editEntry(pickWay(startEntry(), "heal"), "8"), "bar:token:b")), ["heal", "heal", "8"]);
  });

  test("a blackout brings back the text, the way and the roll", () => {
    const entry = pickWay(fillByUse(startEntry(), chip, targets, "heal"), "temp");
    const back = startEntry(keptDraft(entry));
    assert.deepEqual([ways(back), back.chip, back.chipMode], [["temp", "temp", "6"], chip, "heal"]);
    assert.deepEqual(ways(startEntry(keptDraft(pickWay(startEntry(), "set")))), ["set", "set", ""], "a way picked with nothing typed yet too");
  });

  test("where players may only deal damage and heal, no other way is ever picked", () => {
    for (const mode of ["damage", "heal", "temp", "set"] as const) assert.equal(pickedWay({ mode }, "relative"), mode === "heal" ? "heal" : "damage");
    assert.equal(entryWay({ mode: "heal", text: "=5" }, "relative"), "set", "math that asks for more is shown as what it asks, and refused");
  });
});

describe("a player's chip's fill waits for its token alone (QOL audit Q2, D-261106-117)", () => {
  const fill = { tokenId: "g2", chip: { lineId: "9:0", lineIds: ["9:0"], amount: 6, text: "Use 6 (Scimitar damage)", critical: false }, focus: true };
  test("only while that token alone is selected, so a later pick of another never gets it", () => {
    assert.equal(fillWaits(fill, ["g2"]), true);
    assert.equal(fillWaits(fill, []), false);
    assert.equal(fillWaits(fill, ["g1"]), false);
    assert.equal(fillWaits(fill, ["g1", "g2"]), false, "a group's entry is not the bar the chip opened");
  });
});
