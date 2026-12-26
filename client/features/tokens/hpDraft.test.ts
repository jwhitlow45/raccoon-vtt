import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { RoomState } from "#shared/model.ts";
import type { HpTarget } from "./groupHp.ts";
import { applyEntry, behindBlackout, editEntry, entryWay, fillByChip, fillByUse, fillWaits, hpDraftKey, hpPickKey, keptDraft, leaveHpDraft, linkedChip, moveEntry, pickBefore, pickedWay, pickWay, startEntry, takeHpDraft, type HpDraft } from "./hpDraft.ts";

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

  const TEXTS = [["-7", "damage"], ["+7", "heal"], ["=7", "set"], ["t7", "temp"], ["7 fire", "damage"], ["7", null]] as const;
  const WAYS = ["damage", "heal", "temp", "set"] as const;

  test("a tap on another way wins over the sign, which goes, and the number stays, and one on the way that stands changes nothing", () => {
    for (const [text, own] of TEXTS) for (const from of WAYS) for (const way of WAYS) {
      const entry = editEntry(pickWay(startEntry(), from), text);
      const next = pickWay(entry, way);
      if (way === (own ?? from)) assert.equal(next, entry, `${text} under ${from} and a tap on ${way}`);
      else assert.deepEqual(ways(next), [way, way, "7"], `${text} under ${from} and a tap on ${way}`);
    }
  });

  test("back on its own way, the text is as it was typed, also after a pause, until something else is typed or filled in", () => {
    for (const [text, own] of TEXTS) for (const first of WAYS) for (const second of WAYS) {
      if (own === null || first === own) continue;
      const away = pickWay(pickWay(editEntry(startEntry(), text), first), second);
      for (const entry of [away, startEntry(keptDraft(away))]) assert.deepEqual([entryWay(pickWay(entry, own), "all"), pickWay(entry, own).text], [own, text], `${text}, ${first}, ${second} and back`);
      if (second === own) continue;
      assert.equal(pickWay(editEntry(away, "9"), own).text, "9");
      assert.equal(pickWay(fillByUse(away, chip, targets, second === "heal" ? "damage" : "heal"), own).text, "6");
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

  test("other creatures start on Damage, unless a number waits to be sent, and the pick stays while one of its creatures does", () => {
    const heal = pickWay(startEntry(), "heal");
    const to = (key: string, access: "all" | "relative" = "all") => ({ from: "bar:token:a|token:c", to: key, access });
    assert.equal(moveEntry(heal, to("bar:token:b")).mode, "damage");
    assert.deepEqual(ways(moveEntry(editEntry(heal, "8"), to("bar:token:b"))), ["heal", "heal", "8"]);
    for (const key of ["bar:token:a", "bar:token:a|token:b|token:c", "bar:token:a|token:c"]) {
      assert.equal(moveEntry(heal, to(key)), heal, key);
      assert.equal(moveEntry(pickWay(startEntry(), "set"), to(key, "relative")).mode, "damage", `${key}: Set is let go for good`);
    }
  });

  test("a blackout brings back the text, the way and the roll", () => {
    const entry = pickWay(fillByUse(startEntry(), chip, targets, "heal"), "temp");
    const back = startEntry(keptDraft(entry));
    assert.deepEqual([ways(back), back.chip, back.chipMode], [["temp", "temp", "6"], chip, "heal"]);
    assert.deepEqual(ways(startEntry(keptDraft(pickWay(startEntry(), "set")))), ["set", "set", ""], "a way picked with nothing typed yet too");
  });

  test("where players may only deal damage and heal, no other way is picked for an empty field, and none is sent", () => {
    for (const mode of WAYS) {
      assert.equal(pickedWay({ mode, text: "" }, "relative"), mode === "heal" ? "heal" : "damage");
      assert.equal(pickedWay({ mode, text: "8" }, "relative"), mode, "under a number it is still what was picked, and refused");
      const sent: unknown[] = [];
      const env = { actions: { dispatch: (op: unknown) => sent.push(op), newId: () => "g" }, applies: null, markApplied() {} } as never;
      const { state } = applyEntry(editEntry(pickWay(startEntry(), mode), "8"), { env, targets, access: "relative", key: "bar:token:t1", at: 0 });
      const refused = mode === "temp" || mode === "set";
      assert.deepEqual([sent.map((op) => (op as { change: { kind: string } }).change.kind), state.error], refused ? [[], "You can only deal damage to or heal this creature."] : [[mode], null]);
    }
    assert.equal(entryWay({ mode: "heal", text: "=5" }, "relative"), "set", "math that asks for more is shown as what it asks, and refused");
  });
});

describe("the bar's next entry starts from the pick that stood there", () => {
  test("for one of the same creatures, in the bar alone", () => {
    const pick = { key: "bar:token:a|token:b", mode: "heal" as const };
    assert.deepEqual(pickBefore(pick, "bar:token:a"), { mode: "heal", text: "", crit: false });
    assert.equal(pickBefore(pick, "bar:token:c"), undefined);
    assert.equal(pickBefore(pick, "panel:token:a"), undefined);
    assert.equal(pickBefore(null, "bar:token:a"), undefined);
  });
});

test("a pick is for the creatures whose HP this viewer may change, and no creature shares it with none", () => {
  const all = { holder: "token:a", access: "all" as const };
  const none = { holder: "token:b", access: "none" as const };
  assert.equal(hpPickKey("bar", [none, all]), "bar:token:a");
  const heal = pickWay(startEntry(), "heal");
  assert.equal(moveEntry(heal, { from: hpPickKey("bar", [none]), to: hpPickKey("bar", [none]), access: "all" }).mode, "damage");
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
