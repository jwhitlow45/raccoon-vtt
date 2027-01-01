import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { RoomState } from "#shared/model.ts";
import { actor, token } from "#shared/testutil.ts";
import type { OnAnswer, OpAnswer } from "../../state/types.ts";
import type { EntryHeard } from "../dice/apply.ts";
import type { HpTarget } from "./groupHp.ts";
import { answerEntry, applyEntry, behindBlackout, editEntry, entryWay, fillByChip, fillByUse, fillWaits, hpDraftKey, keptDraft, leaveHpDraft, linkedChip, pickedWay, pickTargets, pickWay, settlePick, startEntry, takeHpDraft, type HpDraft, type HpEntryState } from "./hpDraft.ts";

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
    let entry = pickWay(startEntry(), "temp", targets);
    for (const [text, way] of [["5", "temp"], ["-5", "damage"], ["+5", "heal"], ["=5", "set"], ["t5", "temp"], ["5 fire", "damage"], ["", "temp"]] as const) {
      entry = editEntry(entry, text);
      assert.deepEqual(ways(entry), ["temp", way, text]);
    }
  });

  const TEXTS = [["-7", "damage"], ["+7", "heal"], ["=7", "set"], ["t7", "temp"], ["7 fire", "damage"], ["7", null]] as const;
  const WAYS = ["damage", "heal", "temp", "set"] as const;

  test("a tap on another way wins over the sign, which goes, and the number stays, and one on the way that stands changes nothing", () => {
    for (const [text, own] of TEXTS) for (const from of WAYS) for (const way of WAYS) {
      const entry = editEntry(pickWay(startEntry(), from, targets), text);
      const next = pickWay(entry, way, targets);
      if (way === (own ?? from)) assert.equal(next, entry, `${text} under ${from} and a tap on ${way}`);
      else assert.deepEqual(ways(next), [way, way, "7"], `${text} under ${from} and a tap on ${way}`);
    }
  });

  test("back on its own way, the text is as it was typed, also after a pause, until something else is typed or filled in", () => {
    for (const [text, own] of TEXTS) for (const first of WAYS) for (const second of WAYS) {
      if (own === null || first === own) continue;
      const away = pickWay(pickWay(editEntry(startEntry(), text), first, targets), second, targets);
      for (const entry of [away, startEntry(keptDraft(away))]) assert.deepEqual([entryWay(pickWay(entry, own, targets), "all"), pickWay(entry, own, targets).text], [own, text], `${text}, ${first}, ${second} and back`);
      if (second === own) continue;
      assert.equal(pickWay(editEntry(away, "9"), own, targets).text, "9");
      assert.equal(pickWay(fillByUse(away, chip, targets, second === "heal" ? "damage" : "heal"), own, targets).text, "6");
    }
  });

  test("a rolled amount picks its own way and stays linked to it, also through a pick of another way and back", () => {
    const heals = fillByUse(startEntry(), chip, targets, "heal");
    assert.deepEqual([ways(heals), linkedChip(heals, entryWay(heals, "all"))], [["heal", "heal", "6"], chip]);
    const other = pickWay(heals, "damage", targets);
    assert.equal(linkedChip(other, entryWay(other, "all")), undefined, "sent as damage it is a number like any other");
    assert.equal(linkedChip(pickWay(other, "heal", targets), "heal"), chip);
    const hurts = fillByUse(heals, chip, targets);
    assert.deepEqual(ways(hurts), ["damage", "damage", "6"]);
    assert.deepEqual(ways(fillByChip(pickWay(startEntry(), "set", targets), chip, targets)), ["damage", "damage", "6"], "a player's chip is damage");
    assert.equal(linkedChip(editEntry(hurts, "7"), "damage"), undefined, "edited, it is no longer the roll's");
  });

  test("every way falls back to Damage once it is applied, and one that queued nothing keeps it", () => {
    const sent: unknown[] = [];
    const env = (took: boolean) => ({ actions: { dispatch: (op: unknown) => (took ? (sent.push(op), sent.length) : null), newId: () => "g" }, room: () => ({ confirmed: null }), applies: null }) as never;
    for (const mode of ["damage", "heal", "temp", "set"] as const) {
      const entry = editEntry(pickWay(startEntry(), mode, targets), "4");
      const by = { targets, access: "all" as const, key: "bar:token:t1", at: 0, heard: assert.fail };
      const stuck = applyEntry(entry, { ...by, env: env(false) });
      assert.deepEqual([stuck.applied, ways(stuck.state)], [false, [mode, mode, "4"]]);
      const done = applyEntry(entry, { ...by, env: env(true) });
      assert.deepEqual([done.applied, ways(done.state)], [true, ["damage", "damage", ""]], mode);
    }
    assert.deepEqual(sent.map((op) => (op as { change: { kind: string } }).change.kind), ["damage", "heal", "temp", "set"]);
  });

  describe("a press that changed nobody", () => {
    const two = ["t1", "t2"].map((id) => ({ ...targets[0]!, holder: `token:${id}`, target: { tokenId: id }, name: id }));
    const at = (cur: number) => ({ characters: {}, tokens: Object.fromEntries(two.map((t) => [t.name, token(t.name, { actor: { inline: actor({ hp: { cur, max: 20, temp: 0 } }) } })])) });
    /** 4 healed for these in a room that has them at 20, and the answers as the test gives them. `to` is the HP the room then has. */
    function heal(of: readonly HpTarget[], to = 20) {
      const answers: OnAnswer[] = [];
      let now = at(20);
      const env = { room: () => ({ view: now, confirmed: now }), actions: { dispatch: (_op: unknown, opts?: { onAnswer?: OnAnswer }) => answers.push(opts!.onAnswer!), newId: () => "g" }, applies: null } as never;
      const apply = (now: HpEntryState, at: number) => applyEntry(now, { env, targets: of, access: "all", key: "k", at, heard: (press, heard) => void (entry = answerEntry(entry, press, heard, 6_000)) });
      const press = apply(editEntry(pickWay(startEntry(), "heal", of), "4"), 5_000);
      let entry = press.state;
      return {
        applied: press.applied,
        entry: () => entry,
        says: () => entry.told?.words ?? null,
        type: (text: string) => void (entry = editEntry(entry, text)),
        again: () => void (entry = apply(entry, 5_030).state),
        crit: () => void (entry = { ...entry, crit: true }),
        /** A later press left these words. */
        told: (words: string) => void (entry = { ...entry, told: { words, at: 9_000, key: "k", covers: null }, waits: null }),
        answer(i: number, answer: OpAnswer) {
          now = at(to);
          answers[i]!(answer, undefined, undefined, undefined, undefined, answer === "taken" && to === 20 ? true : undefined);
        },
      };
    }

    test("says so once the room has taken it for every creature, and until something is typed", () => {
      const one = heal(two.slice(0, 1));
      assert.deepEqual([one.applied, one.entry().text, one.says()], [true, "", null], "not at the press, which is a guess");
      one.answer(0, "taken");
      assert.equal(one.says(), "Nothing changed: t1 was at full HP.");
      one.type("7");
      assert.equal(one.says(), null);
      const both = heal(two);
      both.answer(1, "taken");
      assert.equal(both.says(), null, "one answer is out");
      both.answer(0, "taken");
      assert.equal(both.says(), "Nothing changed: each of them was at full HP.");
    });

    test("says nothing where the room healed somebody after all, or where an answer was a refusal or got lost (A-HP-01)", () => {
      const healed = heal(two.slice(0, 1), 17);
      healed.answer(0, "taken");
      assert.equal(healed.says(), null);
      for (const answer of ["refused", "unknown"] as const) {
        const t = heal(two);
        t.answer(0, answer);
        t.answer(1, "taken");
        assert.equal(t.says(), null, answer);
      }
    });

    test("its words never come over a number typed while the answer was out, nor over those of a later press", () => {
      const t = heal(two.slice(0, 1));
      t.type("7");
      t.answer(0, "taken");
      assert.deepEqual([t.says(), t.entry().text], [null, "7"]);
      const again = heal(two.slice(0, 1));
      again.told("Already applied to t2.");
      again.answer(0, "taken");
      assert.equal(again.says(), "Already applied to t2.");
    });

    test("an answer to an older press says nothing in a newer one, whichever comes first (A-HP-R2-02)", () => {
      for (const order of [[0, 1], [1, 0]]) {
        const answers: OnAnswer[] = [];
        const room = { characters: {}, tokens: { t1: token("t1", { actor: { inline: actor({ hp: { cur: 15, max: 20, temp: 0 } }) } }) } };
        const env = { room: () => ({ view: room, confirmed: room }), actions: { dispatch: (_op: unknown, opts?: { onAnswer?: OnAnswer }) => answers.push(opts!.onAnswer!), newId: () => "g" }, applies: null } as never;
        let entry = startEntry();
        const press = (text: string, at: number) => void (entry = applyEntry(editEntry(entry, text), { env, targets: two.slice(0, 1), access: "all", key: "k", at, heard: (press, heard) => void (entry = answerEntry(entry, press, heard, 9_000)) }).state);
        press("t0", 1_000);
        press("+5", 5_000);
        const said = order.map((i) => {
          answers[i]!("taken", undefined, undefined, undefined, undefined, i === 0 ? true : undefined);
          return entry.told?.words;
        });
        assert.deepEqual(said, [undefined, undefined]);
      }
    });

    test("a held Enter and a tick of Crit meanwhile take nothing from it, and the tick stays", () => {
      const t = heal(two.slice(0, 1));
      t.again();
      t.crit();
      t.answer(0, "taken");
      assert.deepEqual([t.entry().error, t.says(), t.entry().crit], [null, "Nothing changed: t1 was at full HP.", true]);
    });

    test("nor where one of them was never sent", () => {
      const env = { room: () => ({ confirmed: at(20) }), actions: { dispatch: (() => { let n = 0; return (_op: unknown, opts?: { onAnswer?: OnAnswer }) => (++n === 1 ? (opts!.onAnswer!("taken"), n) : null); })(), newId: () => "g" }, applies: null } as never;
      const heard: EntryHeard[] = [];
      applyEntry(editEntry(pickWay(startEntry(), "heal", two), "4"), { env, targets: two, access: "all", key: "k", at: 5_000, heard: (_press, answer) => void heard.push(answer) });
      assert.deepEqual(heard, [{ taken: true, ask: null, unchanged: null, refusals: [] }]);
    });
  });

  /** By their letters, and what this viewer may do to each. */
  const holds = (ids: string, access: "all" | "relative" | "none" = "all") => [...ids].map((id) => ({ ...targets[0]!, holder: `token:${id}`, access }));

  test("other creatures start on Damage, unless a number waits to be sent, and the pick stays while a creature it was made for does", () => {
    const heal = pickWay(startEntry(), "heal", holds("ac"));
    assert.equal(settlePick(heal, holds("b")).mode, "damage");
    const waits = settlePick(editEntry(heal, "8"), holds("b"));
    assert.deepEqual(ways(waits), ["heal", "heal", "8"]);
    assert.equal(settlePick(editEntry(waits, ""), holds("b")).mode, "damage", "its way was for that number alone");
    assert.equal(settlePick(heal, holds("ca")), heal);
    assert.equal(settlePick(settlePick(heal, holds("ab")), holds("b")).mode, "damage", "one that joined later is not one it was made for");
    for (const ids of ["a", "abc"]) {
      assert.equal(settlePick(heal, holds(ids)).mode, "heal", ids);
      assert.equal(settlePick(pickWay(startEntry(), "set", holds("ac")), holds(ids, "relative")).mode, "damage", `${ids}: Set is let go for good`);
    }
  });

  test("a creature counts for a way while it has HP that this viewer may change that way", () => {
    for (const way of WAYS) {
      assert.deepEqual(pickTargets(holds("a"), way), ["token:a"]);
      assert.deepEqual(pickTargets(holds("a", "none"), way), []);
      assert.deepEqual(pickTargets(holds("a", "relative"), way), way === "damage" || way === "heal" ? ["token:a"] : []);
      assert.deepEqual(pickTargets(holds("a").map((t) => ({ ...t, hpLess: true })), way), [], "an effect such as Spiritual Weapon");
    }
  });

  test("a blackout brings back the text, the way and the roll", () => {
    const entry = pickWay(fillByUse(startEntry(), chip, targets, "heal"), "temp", targets);
    const back = startEntry(keptDraft(entry));
    assert.deepEqual([ways(back), back.chip, back.chipMode], [["temp", "temp", "6"], chip, "heal"]);
    assert.deepEqual(ways(startEntry(keptDraft(pickWay(startEntry(), "set", targets)))), ["set", "set", ""], "a way picked with nothing typed yet too");
  });

  test("where players may only deal damage and heal, no other way is picked for an empty field, and none is sent", () => {
    for (const mode of WAYS) {
      assert.equal(pickedWay({ mode, text: "" }, "relative"), mode === "heal" ? "heal" : "damage");
      assert.equal(pickedWay({ mode, text: "8" }, "relative"), mode, "under a number it is still what was picked, and refused");
      const sent: unknown[] = [];
      const env = { room: () => ({ confirmed: null }), actions: { dispatch: (op: unknown) => sent.push(op), newId: () => "g" }, applies: null } as never;
      const { state } = applyEntry(editEntry(pickWay(startEntry(), mode, targets), "8"), { env, targets, access: "relative", key: "bar:token:t1", at: 0, heard: assert.fail });
      const refused = mode === "temp" || mode === "set";
      assert.deepEqual([sent.map((op) => (op as { change: { kind: string } }).change.kind), state.error], refused ? [[], "You can only deal damage to or heal this creature."] : [[mode], null]);
    }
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
