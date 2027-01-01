import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { ALREADY_APPLIED, ROLL_TOO_OLD } from "#shared/landings.ts";
import type { LogEntry, RoomState, Token, Viewer } from "#shared/model.ts";
import { clientOpSchema, type ClientOp, type Op } from "#shared/protocol.ts";
import { actor, character, member, room, token } from "#shared/testutil.ts";
import { refusalOf, RollTable, type Die, type Rolled, type RollPage } from "./rollTable.testutil.ts";
import type { HpTarget } from "../tokens/groupHp.ts";
import type { ApplyTarget } from "./targets.ts";

/*
 * Applying a roll: the DM's chip and a toast's button at once, a player's
 * chip through their HP entry (QOL audit Q2, D-261106-174), and one landing
 * of a roll on a creature, whichever control and whichever device made it
 * (docs/design/design-v1-one-roll-once.md). The room in these tests is the
 * real one (rollTable.testutil.ts).
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { PRESS_AGAIN_MS } = await import("../../lib/pressAgain.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { createRoomStore } = await import("../../state/store.ts");
const { labelsOf } = await import("../../state/labels.ts");
const { hpTargets, sendHpEntry } = await import("../tokens/groupHp.ts");
const { answerEntry, applyEntry, editEntry, fillByUse, startEntry } = await import("../tokens/hpDraft.ts");
const { parseHpInput } = await import("../tokens/hpInput.ts");
const { ApplyTo } = await import("./ApplyTo.tsx");
const { appliedNow, applyNow, APPLY_BUSY, APPLY_GONE, APPLY_OLD, APPLY_UNKNOWN, offeredChips, pressChip, rollApplied, rowLine, toastChips, turnChips } = await import("./apply.ts");
const { hpChips } = await import("./options.ts");
const { chipKey, rollChip } = await import("./targets.ts");

const DM: Viewer = { memberId: "dm1", role: "dm" };
const DM2: Viewer = { memberId: "dm2", role: "dm" };
const PAT: Viewer = { memberId: "p1", role: "player" };
const AGAIN = "Press Apply again to send it anyway.";
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Five monsters of 10 HP, one of them Ana's Bree, Pat's Thorn on two tokens, and players who may apply damage. */
function fight(): RoomState {
  const monster = (id: string, name: string, x: number) => token(id, { name, x, y: 5, ownerIds: id === "g3" ? ["p2"] : [], actor: { inline: actor({ hp: { cur: 10, max: 10, temp: 0 } }) } });
  const pc = (id: string, x: number) => token(id, { kind: "pc", name: "Thorn", x, y: 5, disposition: "ally", ownerIds: ["p1"], actor: { ref: "c-thorn" } });
  const base = room({
    members: { dm1: member("dm1", "dm"), dm2: member("dm2", "dm"), p1: member("p1"), p2: member("p2") },
    characters: { "c-thorn": character("c-thorn", { name: "Thorn", ownerIds: ["p1"] }) },
    tokens: { g1: monster("g1", "Goblin", 5), g2: monster("g2", "Skeleton", 4), g3: monster("g3", "Bree", 8), g4: monster("g4", "Wren", 9), g5: monster("g5", "Snag", 10), thorn: pc("thorn", 6), thorn2: pc("thorn2", 7) },
  });
  return { ...base, meta: { ...base.meta, settings: { ...base.meta.settings, playersApplyDamage: true } } };
}

/** A hit for 6 Slashing by Pat's Thorn, or by whom `die` names. */
const slash = (by = PAT, die: Partial<Die> = {}, over: Partial<Rolled> = {}): Rolled => ({ by, tag: "tag", rolls: [{ total: 6, label: "Scimitar damage, Slashing", type: "slashing", tokenId: "thorn", ...die }], ...over });
const CURE = (by: Viewer, tokenId: string): Rolled => ({ by, rolls: [{ total: 5, label: "Cure Wounds healing", tokenId }] });
const ANA: Viewer = { memberId: "p2", role: "player" };

const G = (id: string): ApplyTarget => ({ tokenId: id, holder: `token:${id}`, name: fight().tokens[id]!.name });
const THORN: ApplyTarget = { tokenId: "thorn", holder: "character:c-thorn", name: "Thorn" };
const diceOf = (page: RollPage): LogEntry[] => page.held.log.filter((l) => l.data?.type === "dice");

/** A page's row, toast and entries over one roll, its presses in the order they are made. */
function surfaces(page: RollPage, lines = () => diceOf(page)) {
  const view = () => page.env.room().view!;
  const chip = () => rollChip(lines())!;
  const fills: string[] = [];
  const targets = (...ids: string[]): HpTarget[] => hpTargets(ids.map((id) => view().tokens[id]!), { role: page.who.role, memberId: page.who.memberId, characters: view().characters, playersApplyDamage: true, labels: labelsOf({ view: view(), you: page.who } as never) });
  const roll = () => rollApplied(page.applies, chipKey(chip()));
  return {
    page, chip, fills, targets, roll,
    press: (to: ApplyTarget, at: number) => pressChip(page.env, chip(), to, () => fills.push(to.holder), at),
    toast: (to: ApplyTarget) => applyNow(page.env, chip(), to),
    line: () => rowLine(roll(), appliedNow(page.env, chipKey(chip())), view(), labelsOf({ view: view(), you: page.who } as never)).text,
    checked: () => [...appliedNow(page.env, chipKey(chip())).keys()].map((holder) => holder.replace(/^\w+:/, "")),
    offers: (...ids: string[]) => offeredChips([chip()], page.applies.getState().rolls, page.held, targets(...ids)).length > 0,
    entry(...ids: string[]) {
      let state = fillByUse(startEntry(), chip(), targets(...ids));
      const toasts: string[] = [];
      let now = 0;
      return {
        toasts,
        state: () => state,
        words: () => state.told?.words ?? null,
        edit: (text: string) => void (state = editEntry(state, text)),
        /** The HP entry's own part (HpSection.tsx): it takes the answer where the press is still its own. */
        apply(at: number) {
          now = at;
          const next = applyEntry(state, { env: page.env, targets: targets(...ids), access: "all", key: ids.join(), at, heard: (press, heard) => {
            toasts.push(...heard.refusals.map((r) => r.text), ...(heard.ask && state.waits !== press ? [heard.ask.away ?? heard.ask.words] : []));
            state = answerEntry(state, press, heard, now);
          } });
          state = next.state;
          return next.applied;
        },
      };
    },
  };
}

function table(...rolled: Rolled[]) {
  const t = new RollTable(fight(), rolled.length > 0 ? rolled : [slash()]);
  const on = (who: Viewer) => surfaces(t.page(who));
  return { t, on, hp: (id: string) => (t.state.tokens[id]!.actor as { inline: { hp: { cur: number } } }).inline.hp.cur, thorn: () => t.state.characters["c-thorn"]!.actor.hp.cur };
}

const op = (page: RollPage, i: number) => clientOpSchema.parse(page.sent[i]!.op) as Extract<ClientOp, { t: "actor.hp" }>;

describe("one roll lands once, whichever device made the first hit", () => {
  test("two DM devices press one chip at once: HP falls once, both chips are checked, and the second page says whom it met", async () => {
    const { on, hp } = table();
    const [a, b] = [on(DM), on(DM2)];
    a.press(G("g1"), 1_000);
    const toast = b.toast(G("g1"));
    a.page.take();
    assert.deepEqual([a.checked(), b.checked()], [["g1"], ["g1"]], "the other page reads it from its log");
    assert.equal(b.page.take(), ALREADY_APPLIED);
    assert.equal(await toast, "Already applied to Goblin. Type the amount in its HP entry to apply it again.");
    assert.equal(b.line(), "Already applied to Goblin. Type the amount in its HP entry to apply it again.");
    assert.equal(hp("g1"), 4);
    b.press(G("g1"), 5_000);
    assert.equal(b.page.sent.length, 1, "a checked chip sends nothing");
  });

  for (const first of ["the DM", "the player"] as const) {
    test(`the DM's open roll, applied by Thorn's player and by the DM, ${first} first: once, and the other page's chip is checked`, () => {
      const { on, thorn } = table(slash(DM, { tokenId: "g1" }));
      const [dm, pat] = [on(DM), on(PAT)];
      const entry = pat.entry("thorn");
      entry.apply(1_000);
      dm.press(THORN, 1_000);
      const [one, two] = first === "the DM" ? [dm, pat] : [pat, dm];
      assert.equal(one.page.take(), null);
      assert.equal(two.page.take(), ALREADY_APPLIED);
      assert.deepEqual([thorn(), dm.checked(), pat.checked()], [14, ["c-thorn"], ["c-thorn"]]);
      if (first === "the DM") {
        assert.deepEqual([entry.words(), entry.state().text, entry.toasts], [`Already applied to Thorn. ${AGAIN}`, "6", []], "the entry keeps its number and says so in its place");
        entry.apply(5_000);
        assert.deepEqual(op(pat.page, 1).landed, [pat.page.held.log.at(-1)!.id], "the go-ahead names the hit its words spoke of");
        assert.equal(pat.page.take(), null);
        assert.deepEqual([thorn(), entry.state().text], [8, ""]);
      }
    });
  }

  test("a player rolls healing for a creature, and its player's entry and the DM's both use it: once", () => {
    const { t, on, thorn } = table(CURE(ANA, "g3"));
    t.set((s) => ({ ...s, characters: { "c-thorn": { ...s.characters["c-thorn"]!, actor: actor({ hp: { cur: 3, max: 20, temp: 0 } }) } } }));
    const entries = [on(PAT), on(DM)].map((s) => {
      const chip = hpChips(s.page.held.log, s.page.who.memberId, "heal", () => "Ana")[0]!;
      let state = fillByUse(startEntry(), chip, s.targets("thorn"), "heal");
      const apply = (at: number) => void (state = applyEntry(state, { env: s.page.env, targets: s.targets("thorn"), access: "all", key: "thorn", at, heard: (press, heard) => void (state = answerEntry(state, press, heard, at)) }).state);
      return { page: s.page, apply, words: () => state.told?.words };
    });
    entries.forEach((e) => e.apply(1_000));
    entries.forEach((e) => e.page.take());
    assert.deepEqual([thorn(), entries.map((e) => e.words())], [8, [undefined, `Already applied to Thorn. ${AGAIN}`]]);
  });

  test("a disguise comes off between two presses: a press on the same token is a second hit on whom it turned out to be", () => {
    const { t, on } = table();
    t.set((s) => ({ ...s, tokens: { ...s.tokens, thorn2: { ...s.tokens.thorn2!, name: "Cloaked figure", ownerIds: [], nameHidden: true, actor: { ref: "c-thorn" } } as Token } }));
    const [dm, ana] = [on(DM), on(ANA)];
    dm.press({ ...THORN, tokenId: "thorn2" }, 1_000);
    dm.page.take();
    assert.deepEqual(dm.checked(), ["c-thorn"], "the DM meets one creature");
    const unmasked = (hidden: boolean) => t.set((s) => ({ ...s, tokens: { ...s.tokens, thorn2: { ...s.tokens.thorn2!, nameHidden: hidden } } }));
    const masked = ana.checked();
    unmasked(false);
    assert.deepEqual([masked, ana.checked()], [["thorn2"], ["c-thorn"]], "a player meets a figure, and Thorn once it is known");
  });

  test("the whole roll to one creature, half of it typed for another, and an area of five: all of them land", () => {
    const { on, hp } = table();
    const dm = on(DM);
    dm.press(G("g1"), 1_000);
    dm.page.take();
    assert.ok(dm.offers("g2"), "another creature's entry still offers the amount");
    const half = dm.entry("g2");
    half.edit("3");
    assert.equal(half.apply(2_000), true, "a typed amount is done at once");
    assert.equal("roll" in op(dm.page, 1), false);
    dm.page.take();
    const area = dm.entry("g2", "g3", "g4", "g5", "thorn");
    area.apply(3_000);
    while (dm.page.sent.some((s) => s.waits)) assert.equal(dm.page.take(), null);
    assert.deepEqual([hp("g1"), hp("g2"), hp("g3"), area.state().text], [4, 1, 4, ""]);
  });

  test("Undo on one device frees the chip on every DM's, and for the player the hit still counts until their go-ahead", () => {
    const { t, on, hp } = table();
    const [a, b, pat] = [on(DM), on(DM2), on(PAT)];
    a.press(G("g1"), 1_000);
    a.page.take();
    assert.equal(t.undo(DM), "ok");
    assert.deepEqual([a.checked(), b.checked(), a.line(), pat.checked()], [[], [], "", ["g1"]], "a player is told of no Undo");
    assert.equal(t.redo(DM), "ok");
    assert.deepEqual([a.checked(), b.checked()], [["g1"], ["g1"]], "and a Redo checks it again");
    t.undo(DM);
    b.press(G("g1"), 2_000);
    assert.equal(b.page.take(), null);
    assert.equal(hp("g1"), 4);
    t.undo(DM2);
    const entry = pat.entry("g1");
    entry.apply(3_000);
    assert.equal(entry.words(), `Already applied to Goblin. ${AGAIN}`);
    entry.apply(4_000);
    assert.deepEqual([pat.page.take(), hp("g1")], [null, 4]);
    a.press(G("g1"), 5_000);
    assert.equal(a.page.sent.length, 1, "checked again, by the player's hit");
  });

  test("the answer and an Undo in one message leave the chip free, for a press that was taken and one that was refused", () => {
    const { t, on } = table();
    const [a, b] = [on(DM), on(DM2)];
    a.press(G("g1"), 1_000);
    b.press(G("g1"), 1_000);
    a.page.take(0, () => b.page.take(0, () => t.t.restore(DM, "undo")));
    assert.deepEqual([a.checked(), b.checked()], [[], []]);
    assert.equal(a.line(), "");
    assert.equal(b.line(), ALREADY_APPLIED, "a press that met a hit which is gone by now still says why it did nothing");
    b.press(G("g1"), 5_000);
    assert.equal(b.page.take(), null);
  });

  test("a press taken without a line, on a creature that died meanwhile: its chip is checked on that page and no other", () => {
    const { t, on } = table();
    const [a, b] = [on(DM), on(DM2)];
    a.press(G("g1"), 1_000);
    t.t.state = { ...t.state, tokens: { ...t.state.tokens, g1: { ...t.state.tokens.g1!, actor: { inline: actor({ life: "dead", hp: { cur: 0, max: 7, temp: 0 } }) } } } };
    assert.equal(a.page.take(), null);
    assert.deepEqual([a.checked(), b.checked(), a.line()], [["g1"], [], "Applied to Goblin."]);
    const entry = a.entry("g1");
    entry.apply(2_000);
    assert.equal(entry.words(), `Already applied to Goblin. ${AGAIN}`);
    entry.apply(3_000);
    assert.equal(a.page.sent.length, 2, "and the go-ahead covers it with no hit to name");
    assert.deepEqual(op(a.page, 1).landed, []);
  });

  test("a hit whose line names no roll to the player: their chip is checked by what they pressed", () => {
    const { on } = table({ by: PAT, rolls: [{ total: 6 }], to: "dm" });
    const pat = on(PAT);
    pat.entry("g1").apply(1_000);
    assert.equal(pat.page.take(), null);
    assert.equal((pat.page.held.log.at(-1)!.data as { batch?: string }).batch, undefined, "the case under test: the line keeps its roll to itself");
    assert.deepEqual(pat.checked(), ["g1"]);
  });
});

describe("an answer that was lost", () => {
  test("is settled by the log where that shows the hit, and the roll is then free of it after an Undo", async () => {
    const { t, on } = table();
    const dm = on(DM);
    const toast = dm.toast(G("g1"));
    dm.page.lose(0, true);
    assert.deepEqual([await toast, dm.checked(), dm.line()], [null, ["g1"], "Applied to Goblin."]);
    t.undo(DM);
    dm.press(G("g1"), 2_000);
    assert.equal(dm.page.sent.length, 2, "no warning is owed");
  });

  test("that the log shows later, once the next snapshot is in, is settled then", () => {
    const { on } = table();
    const dm = on(DM);
    dm.press(G("g1"), 1_000);
    dm.page.away = true;
    dm.page.lose(0, true);
    assert.deepEqual([dm.checked(), dm.line()], [[], APPLY_UNKNOWN]);
    dm.page.away = false;
    dm.page.hear();
    dm.press(G("g1"), 2_000);
    assert.match(dm.line(), /^Already applied to Goblin\./);
  });

  for (const who of [DM, PAT]) {
    test(`with no hit in the log: the ${who.role}'s row says it may have happened, the next press says it of the creature, and the one after that goes on`, async () => {
      const { on } = table();
      const s = on(who);
      s.entry("g1").apply(1_000);
      s.page.lose(0);
      assert.deepEqual([s.line(), s.roll().waits, s.checked()], [APPLY_UNKNOWN, undefined, []]);
      s.press(G("g1"), 2_000);
      assert.equal(s.line(), "This may have happened to Goblin. Check Chat, then press again.");
      s.press(G("g1"), 2_000 + PRESS_AGAIN_MS - 1);
      assert.deepEqual([s.fills.length, s.page.sent.length], [0, 1], "a double tap is one press");
      s.press(G("g1"), 2_000 + PRESS_AGAIN_MS);
      assert.deepEqual([s.fills.length, s.page.sent.length, s.line()], who.role === "dm" ? [0, 2, ""] : [1, 1, ""]);
    });
  }

  test("in an entry: the number stays, the words say it may have happened, and the next Apply sends it", () => {
    const { on } = table();
    const pat = on(PAT);
    const entry = pat.entry("g1");
    entry.apply(1_000);
    pat.page.lose(0);
    assert.deepEqual([entry.words(), entry.state().text], [`This may have happened to Goblin. Check Chat. ${AGAIN}`, "6"]);
    entry.apply(3_000);
    assert.equal(pat.page.take(), null);
    assert.deepEqual([entry.state().text, pat.checked(), pat.roll().lost], ["", ["g1"], {}]);
  });

  test("a second one, after its words were answered, asks again, and so does a hit that came since", () => {
    const { on } = table();
    const [pat, dm] = [on(PAT), on(DM)];
    const entry = pat.entry("g1");
    entry.apply(1_000);
    pat.page.lose(0);
    entry.apply(3_000);
    pat.page.lose(1);
    assert.match(entry.words()!, /^This may have happened to Goblin\./);
    dm.press(G("g1"), 4_000);
    dm.page.take();
    entry.apply(5_000);
    assert.equal(entry.words(), `Already applied to Goblin. ${AGAIN}`, "told of a lost answer, and not of this hit");
    assert.equal(pat.page.sent.length, 2);
    entry.apply(7_000);
    assert.equal(pat.page.take(), null);
  });
});

describe("a roll too old to check", () => {
  /** Two hundred newer lines push the roll out of the log, its hit on Goblin with it or not. */
  const bury = (t: RollTable) => {
    for (let i = 0; i < 200; i++) assert.equal(t.take(DM, { t: "log.chat", text: `c${i}` } as Op), null);
    t.tell();
  };

  test("from the page or from the room: a chip says so, and an entry keeps nothing of it, so no press sends it and the amount typed by hand goes", async () => {
    for (const late of [false, true]) {
      const { t, hp } = table();
      const page = t.page(DM);
      const lines = diceOf(page);
      const dm = surfaces(page, () => lines);
      const entry = dm.entry("g2");
      if (!late) bury(t);
      dm.press(G("g1"), 1_000);
      entry.apply(1_000);
      assert.equal(page.sent.length, late ? 2 : 0, "a page that knows sends nothing");
      if (late) {
        bury(t);
        assert.deepEqual([page.take(), page.take()], [ROLL_TOO_OLD, ROLL_TOO_OLD]);
      }
      assert.equal(dm.line(), ROLL_TOO_OLD);
      assert.equal(await dm.toast(G("g1")), ROLL_TOO_OLD);
      assert.deepEqual([entry.words(), entry.state().text], [`${APPLY_OLD} To apply it, type 6 Slashing.`, ""]);
      const before = page.sent.length;
      entry.apply(5_000);
      assert.equal(page.sent.length, before, "there is no retry (D-270101-039)");
      entry.edit("6 Slashing");
      assert.equal(entry.apply(6_000), true);
      const sent = op(page, before);
      assert.deepEqual([sent.roll, sent.landed, sent.change], [undefined, undefined, { kind: "damage", amount: 6, parts: [{ amount: 6, type: "slashing" }] }], "typed as the words say, it is the same damage with no roll");
      assert.equal(page.take(), null);
      assert.deepEqual([hp("g1"), hp("g2")], [10, 4]);
    }
  });

  test("the first hit pushes the roll out of a full log and the second is refused: the entry clears and names whom it left out, and a toast does where the entry is gone (A123-02)", () => {
    for (const gone of [false, true]) {
      const { t, on, hp } = table();
      const dm = on(DM);
      const entry = dm.entry("g1", "g2");
      for (let i = 0; i < 199; i++) assert.equal(t.take(DM, { t: "log.chat", text: `c${i}` } as Op), null);
      t.tell();
      assert.ok(entry.apply(1_000) && dm.page.sent.length === 2, "the case under test: the roll is the oldest line there is");
      if (gone) entry.edit("");
      assert.deepEqual([dm.page.take(), dm.page.take()], [null, ROLL_TOO_OLD]);
      assert.deepEqual([hp("g1"), hp("g2"), entry.state().text], [4, 10, ""]);
      const words = "That roll is too old to check, so nothing changed for Skeleton. To apply it, select Skeleton alone and type 6 Slashing.";
      assert.deepEqual([entry.words(), entry.toasts], gone ? [null, [words]] : [words, []]);
    }
  });

  for (const late of [false, true]) {
    test(`one that is on a creature already and went out of the log ${late ? "on its way to others" : "before the press"}: the words tell of both, every one by name, and nothing goes again (A123-03, D-270101-039)`, () => {
      const { t, hp } = table();
      const lines = [...t.state.log];
      const dm = surfaces(t.page(DM), () => lines);
      dm.press(G("g1"), 1_000);
      assert.equal(dm.page.take(), null);
      const entry = dm.entry("g1", "g2", "g3");
      const bury = (n: number) => {
        for (let i = 0; i < n; i++) assert.equal(t.take(DM, { t: "log.chat", text: `c${i}` } as Op), null);
        t.tell();
      };
      bury(late ? 198 : 199);
      entry.apply(2_000);
      assert.equal(dm.page.sent.length, late ? 3 : 1);
      if (late) {
        bury(1);
        assert.deepEqual([dm.page.take(), dm.page.take()], [ROLL_TOO_OLD, ROLL_TOO_OLD]);
      }
      assert.deepEqual([entry.words(), entry.state().text], ["Already applied to Goblin. That roll is too old to check, so nothing changed for Skeleton and Bree. To apply it, select them alone and type 6 Slashing.", ""]);
      entry.apply(5_000);
      assert.deepEqual([dm.page.sent.length, hp("g1"), hp("g2")], [late ? 3 : 1, 4, 10]);
    });
  }

  test("one on its way to a creature as the roll leaves the log, and then refused there: no words call it applied (A123-08, OA2-1)", () => {
    const { t } = table();
    const lines = [...t.state.log];
    const dm = surfaces(t.page(DM), () => lines);
    const [first, both] = [dm.entry("g1"), dm.entry("g1", "g2")];
    first.apply(1_000);
    bury(t);
    both.apply(2_000);
    assert.equal(both.words(), "Already applying to Goblin. That roll is too old to check, so nothing changed for Skeleton. To apply it, select Skeleton alone and type 6 Slashing.");
    assert.equal(dm.page.take(), ROLL_TOO_OLD);
    both.apply(4_000);
    assert.deepEqual([dm.page.sent.length, first.words()], [1, `${APPLY_OLD} To apply it, type 6 Slashing.`]);
    assert.ok(!both.words()?.includes("Already applied"));
  });

  test("a roll whose creature hid and was shown again between two presses lands once (A123-07)", () => {
    const { t, on, hp } = table(slash(DM, { tokenId: "g4" }));
    const pat = on(PAT);
    const [one, other] = [pat.entry("g1"), pat.entry("g1")];
    const shown = (all: boolean) => t.set((s) => ({ ...s, tokens: { ...s.tokens, g4: { ...s.tokens.g4!, visibility: all ? "all" : "dm" } } }));
    shown(false);
    one.apply(1_000);
    assert.deepEqual([pat.page.sent.length, one.state().text], [0, ""]);
    shown(true);
    other.apply(2_000);
    one.apply(3_000);
    assert.deepEqual([pat.page.sent.length, pat.page.take(), hp("g1")], [1, null, 4]);
  });

  test("what the words say to type is the roll's own damage, part by part, for a resistance to count (OA3-1)", () => {
    for (const [parts, words, whole = parts] of [
      [[{ amount: 6, type: "fire" }, { amount: 3, type: "cold" }], "6 Fire + 3 Cold"],
      [[{ amount: 2 }, { amount: 6, type: "fire" }, { amount: 0, type: "cold" }, { amount: 1 }], "6 Fire + 3", [{ amount: 6, type: "fire" }, { amount: 3 }]],
      [[{ amount: 6, type: "fire" }, { amount: 5, type: "fire" }], "6 Fire + 5 Fire"],
      [[{ amount: 0, type: "cold" }, { amount: 1 }], "0 Cold + 1"],
    ] as const) {
      const { t, on } = table();
      const dm = on(DM);
      const amount = parts.reduce((sum, part) => sum + part.amount, 0);
      const chip = { ...dm.chip(), amount, parts: [...parts] };
      bury(t);
      const next = applyEntry(fillByUse(startEntry(), chip, dm.targets("g1")), { env: dm.page.env, targets: dm.targets("g1"), access: "all", key: "k", at: 1_000, heard: () => undefined });
      assert.deepEqual([next.state.told!.words, next.applied], [`${APPLY_OLD} To apply it, type ${words}.`, true], "and the entry let go of the number, so the focus goes to the field (OA3-3)");
      const typed = parseHpInput(words, "damage");
      assert.deepEqual(typed.ok && typed.change, { kind: "damage", amount, parts: whole });
    }
  });

  test("the words say Crit too where it was on for one they leave out that is at 0 HP (A123-11)", () => {
    const { t, on } = table(slash(DM, { crit: "doubleDice", tokenId: "g4" }));
    t.set((s) => ({ ...s, characters: { "c-thorn": { ...s.characters["c-thorn"]!, actor: actor({ hp: { cur: 0, max: 20, temp: 0 }, life: "dying" }) } } }));
    const dm = on(DM);
    const [chip, going] = [dm.chip(), dm.entry("g1")];
    going.apply(500);
    bury(t);
    const words = (...ids: string[]) => applyEntry(fillByUse(startEntry(), chip, dm.targets(...ids)), { env: dm.page.env, targets: dm.targets(...ids), access: "all", key: "k", at: 1_000, heard: () => undefined }).state.told!.words;
    assert.equal(words("thorn"), `${APPLY_OLD} To apply it, type 6 Slashing and press Crit.`);
    assert.equal(words("g1", "thorn"), "Already applying to Goblin. That roll is too old to check, so nothing changed for Thorn. To apply it, select Thorn alone and type 6 Slashing and press Crit.");
    assert.equal(words("g2"), `${APPLY_OLD} To apply it, type 6 Slashing.`);
  });

  test("healing is typed with a plus", () => {
    const { t, on } = table(CURE(PAT, "thorn"));
    const dm = on(DM);
    const chip = hpChips(dm.page.held.log, "dm1", "heal", () => "Pat")[0]!;
    bury(t);
    const { told } = applyEntry(fillByUse(startEntry(), chip, dm.targets("g1"), "heal"), { env: dm.page.env, targets: dm.targets("g1"), access: "all", key: "k", at: 1_000, heard: () => undefined }).state;
    assert.equal(told!.words, `${APPLY_OLD} To apply it, type +5.`);
  });

  test("one whose first line here is a later part of it gets no chip and no Use, and one the player is not told of as such does", () => {
    const part = (tokenId: string, n: number) => slash(DM, { tokenId }, { batch: "split", part: n });
    const { t, on } = table(part("g5", 0), part("g1", 1));
    const [dm, pat] = [on(DM), on(PAT)];
    assert.equal(rollChip(dm.page.held.log)!.amount, 12);
    t.set((s) => ({ ...s, tokens: { ...s.tokens, g5: { ...s.tokens.g5!, visibility: "dm" } } }));
    assert.equal(rollChip(pat.page.held.log)?.amount, 6, "a hidden creature rolled the first part");
    t.set((s) => ({ ...s, log: s.log.slice(1) }));
    assert.equal(rollChip(dm.page.held.log), null);
    assert.deepEqual(hpChips(dm.page.held.log, "dm1", "damage", () => "DM"), []);
    // Dice typed with no words are damage too.
    const bare = (part: number): Rolled => ({ by: DM, batch: "bare", part, rolls: [{ total: 4 }] });
    const typed = table(bare(0), bare(1));
    const page = typed.t.page(DM);
    assert.equal(rollChip(page.held.log)?.amount, 8);
    typed.t.set((s) => ({ ...s, log: s.log.slice(1) }));
    assert.equal(rollChip(page.held.log), null);
  });
});

describe("two controls of one page", () => {
  test("two players' rolls under one tag are two rolls: each lands once, and neither one's chip answers for the other's", () => {
    const { t } = table(slash(PAT), slash(ANA, { tokenId: "g3" }));
    const page = t.page(DM);
    const [pats, anas] = diceOf(page).map((line) => rollChip([line])!);
    assert.notEqual(chipKey(pats!), chipKey(anas!));
    for (const chip of [pats!, anas!]) {
      void applyNow(page.env, chip, G("g1"));
      assert.equal(page.take(), null);
    }
    assert.deepEqual(page.sent.map((s) => (s.op as { roll?: string }).roll), diceOf(page).map((l) => l.id), "two changes, each citing its own line");
    for (const chip of [pats!, anas!]) void applyNow(page.env, chip, G("g1"));
    assert.equal(page.sent.length, 2, "each roll once");
  });

  test("a chip pressed 150 ms after More creatures is the rest of a double tap: it sends nothing for the DM and fills nothing for a player, and once that time is over it is a press", () => {
    for (const who of [PAT, DM]) {
      const s = table().on(who);
      const turned = turnChips(s.page.applies, chipKey(s.chip()), [...["g1", "g2", "g3", "g4"].map(G), THORN], 1_000);
      assert.deepEqual(turned?.shown.map((t) => t.name), ["Thorn"], "the case under test: the names changed");
      const before = s.roll();
      for (const after of [0, 150, PRESS_AGAIN_MS - 1]) s.press(G("g1"), 1_000 + after);
      assert.deepEqual([s.page.sent.length, s.fills.length], [0, 0]);
      assert.equal(s.roll(), before, "nor does it say anything");
      s.press(G("g1"), 1_000 + PRESS_AGAIN_MS);
      assert.deepEqual([s.page.sent.length, s.fills.length], who.role === "dm" ? [1, 0] : [0, 1]);
    }
  });

  test("a player's press while their entry waits fills nothing. A refusal frees the chip, and a taken one is checked", () => {
    const pat = table().on(PAT);
    pat.entry("g1").apply(1_000);
    pat.press(G("g1"), 2_000);
    assert.deepEqual([pat.fills, pat.page.sent.length], [[], 1]);
    pat.page.answer(0, "refused", refusalOf("that creature is gone"));
    pat.press(G("g1"), 3_000);
    assert.deepEqual(pat.fills, ["token:g1"], "free again");
    pat.entry("g1").apply(4_000);
    pat.page.take();
    pat.press(G("g1"), 5_000);
    assert.deepEqual([pat.checked(), pat.fills.length], [["g1"], 1]);
    assert.match(pat.line(), /^Already applied to /);
  });

  test("an entry is empty from the press on: another Apply does nothing, a refusal brings the number back with a toast, and a new number is the next amount (OA-1)", () => {
    const dm = table().on(DM);
    const entry = dm.entry("g1");
    assert.equal(entry.apply(1_000), true);
    assert.ok(entry.state().waits && entry.state().text === "", "a digit typed now starts the next amount");
    entry.apply(5_000);
    assert.equal(dm.page.sent.length, 1);
    dm.page.answer(0, "refused", refusalOf("that creature is gone"));
    assert.deepEqual([entry.state().text, entry.state().waits, entry.words(), entry.toasts], ["6", null, null, ["Not saved. That creature is gone."]]);
    entry.apply(6_000);
    entry.edit("2");
    dm.page.take();
    assert.deepEqual([entry.state().text, entry.words()], ["2", null], "the answer clears no number that was typed since");
  });

  test("three creatures, one hit, one on its way and one lost: nothing goes, the words say each, and the go-ahead leaves out the one on its way", () => {
    const { on } = table();
    const dm = on(DM);
    dm.entry("g1").apply(1_000);
    dm.page.take();
    dm.entry("g3").apply(1_000);
    dm.page.lose(1);
    dm.entry("g2").apply(1_000);
    const all = dm.entry("g3", "g2", "g1");
    all.apply(2_000);
    assert.equal(dm.page.sent.length, 3);
    assert.equal(all.words(), `Already applied to Goblin. Already applying to Skeleton. This may have happened to Bree. Check Chat. ${AGAIN}`);
    all.apply(2_000 + PRESS_AGAIN_MS - 1);
    assert.equal(dm.page.sent.length, 3, "a double tap is one press");
    all.apply(2_000 + PRESS_AGAIN_MS);
    assert.deepEqual(dm.page.targets(3), ["g3", "g1"], "no second press goes where one is on its way");
    while (dm.page.sent.some((s) => s.waits)) assert.equal(dm.page.take(), null);
    assert.deepEqual([all.state().text, all.words()], ["", "Already applying to Skeleton. Sent to the others only."]);
  });

  test("one alone on its way: the words say so and promise nothing, and after it landed the next Apply asks about the hit", () => {
    const dm = table().on(DM);
    dm.press(G("g1"), 1_000);
    const entry = dm.entry("g1");
    entry.apply(2_000);
    assert.equal(entry.words(), "Already applying to Goblin.");
    dm.page.take();
    entry.apply(3_000);
    assert.equal(entry.words(), `Already applied to Goblin. ${AGAIN}`);
  });

  test("four creatures, three hit: the last one alone is sent to, and once it took it the words count the others", () => {
    const { on } = table();
    const dm = on(DM);
    dm.entry("g1", "g2", "g3").apply(1_000);
    while (dm.page.sent.some((s) => s.waits)) dm.page.take();
    const all = dm.entry("g1", "g2", "g3", "g4");
    all.apply(2_000);
    assert.deepEqual([dm.page.targets(3), all.state().text, all.words()], [["g4"], "", null]);
    dm.page.take();
    assert.deepEqual([all.state().text, all.words()], ["", "Already applied to 3 of these creatures. Sent to the others only."]);
  });

  test("a group's creatures all wait until the last answer, and then two are checked and the refused one is free", () => {
    const dm = table().on(DM);
    dm.entry("g1", "g2", "g3").apply(1_000);
    dm.page.take(0);
    dm.page.answer(1, "refused", refusalOf("no"));
    assert.deepEqual(dm.roll().waits, ["token:g1", "token:g2", "token:g3"]);
    dm.press(G("g2"), 2_000);
    assert.equal(dm.page.sent.length, 3, "still busy, though its own answer is in");
    dm.page.take(2);
    assert.deepEqual([dm.roll().waits, dm.checked()], [undefined, ["g1", "g3"]]);
    dm.press(G("g2"), 3_000);
    assert.equal(dm.page.sent.length, 4);
  });

  test("an entry that lands takes the row's last words with it: a refusal, and what a checked chip said", () => {
    const dm = table().on(DM);
    void dm.toast(G("g1"));
    dm.page.answer(0, "refused", refusalOf("that creature is gone"));
    assert.equal(dm.line(), "That creature is gone.");
    dm.entry("g3").apply(2_000);
    dm.page.take();
    assert.equal(dm.line(), "Applied to Bree.");
    dm.press(G("g3"), 3_000);
    assert.match(dm.line(), /^Already applied to Bree\./);
    dm.entry("g4").apply(4_000);
    dm.page.take();
    assert.equal(dm.line(), "Applied to Bree and Wren.");
  });

  test("the words of a chip turned away outlast every hit, and go at the next press, from a chip or an entry", () => {
    const dm = table().on(DM);
    dm.entry("g4").apply(1_000);
    dm.press(G("g1"), 2_000);
    dm.press(G("g2"), 2_100);
    assert.equal(dm.line(), APPLY_BUSY);
    dm.page.take(1);
    dm.page.take(0);
    assert.deepEqual([dm.line(), dm.checked(), dm.page.sent.length], [APPLY_BUSY, ["g1", "g4"], 2]);
    dm.press(G("g2"), 3_000);
    assert.equal(dm.line(), "Applied to Goblin and Wren.");
    dm.press(G("g3"), 3_100);
    dm.page.take();
    assert.equal(dm.line(), APPLY_BUSY);
    dm.entry("g3").apply(4_000);
    dm.page.take();
    assert.equal(dm.line(), "Applied to Goblin, Wren, Skeleton and Bree.");
  });

  test("a second line of the roll: an entry filled before it, and the chip applied with it, are one roll", () => {
    const { t, on } = table(slash(PAT, { total: 4 }, { batch: "two" }));
    const dm = on(DM);
    const entry = dm.entry("g1");
    t.roll(slash(PAT, { total: 3 }, { batch: "two", part: 1 }));
    assert.equal(dm.chip().amount, 7);
    dm.press(G("g1"), 1_000);
    dm.page.take();
    entry.apply(2_000);
    assert.equal(dm.page.sent.length, 1);
    assert.match(entry.words()!, /^Already applied to Goblin\./);
  });

  test("an Apply that queues nothing, as under View as a player, keeps the entry and its go-ahead, and leaves the roll free", () => {
    const dm = table().on(DM);
    const entry = dm.entry("g1");
    const filled = entry.state();
    dm.page.queues = () => false;
    assert.equal(entry.apply(1_000), false);
    assert.deepEqual([entry.state(), dm.roll().waits, dm.checked()], [filled, undefined, []]);
    dm.page.queues = () => true;
    entry.apply(2_000);
    dm.page.take();
    assert.equal(entry.state().text, "");

    const again = dm.entry("g1");
    again.apply(3_000);
    const words = again.words();
    dm.page.queues = () => false;
    again.apply(5_000);
    assert.equal(again.words(), words, "the go-ahead is still owed");
    const both = dm.entry("g1", "g2");
    both.apply(6_000);
    assert.deepEqual([both.words(), both.state().text], [null, "6"], "no words claim the others got it");
    dm.page.queues = () => true;
    again.apply(7_000);
    assert.equal(dm.page.sent.length, 2);
  });

  test("an Apply of which only a part was queued is done once that part is, so another press never sends it twice", () => {
    const dm = table().on(DM);
    dm.page.queues = (sent) => sent.t === "actor.hp" && (sent.target as { tokenId: string }).tokenId !== "g1";
    const both = dm.entry("g1", "g2");
    both.apply(1_000);
    assert.deepEqual(dm.page.targets(), ["g2"]);
    dm.page.take();
    assert.deepEqual([both.state().text, dm.checked()], ["", ["g2"]]);
  });

  test("an entry offers no rolled amount while its roll waits on anyone, nor once it is applied to every creature the entry holds, by whichever device", () => {
    const { on } = table();
    const [dm, other] = [on(DM), on(DM2)];
    assert.ok(dm.offers("g2"));
    dm.press(G("g1"), 1_000);
    assert.ok(!dm.offers("g2"), "a chip waits");
    dm.page.answer(0, "refused", refusalOf("no"));
    assert.ok(dm.offers("g2"));
    dm.entry("g1").apply(2_000);
    assert.ok(!dm.offers("g2"), "an entry waits");
    dm.page.take();
    for (const s of [dm, other]) assert.deepEqual([s.offers("g1"), s.offers("g1", "g2"), s.offers("g2")], [false, true, true]);
  });
});

describe("an entry's ops", () => {
  test("a creature it leaves out gets none, and two tokens of one character get one", () => {
    const dm = table().on(DM);
    const key = "k";
    const state = fillByUse(startEntry(), dm.chip(), dm.targets("g1", "thorn", "thorn2"));
    const targets = dm.targets("g1", "thorn", "thorn2").map((t) => (t.holder === "token:g1" ? { ...t, access: "none" as const } : t));
    applyEntry(state, { env: dm.page.env, targets, access: "all", key, at: 1_000, heard: () => undefined });
    assert.deepEqual(dm.page.targets(), ["thorn"]);
    dm.page.take();
    assert.deepEqual(dm.checked(), ["c-thorn"], "LP34-HP-1: by its character, so the chip for either token is the checked one");
  });

  test("each cites the roll's first line, for the HP line's source, and an amount typed or edited cites nothing", () => {
    const both = [slash(PAT, {}, { batch: "two" }), slash(PAT, { total: 5 }, { batch: "two", part: 1 })];
    for (const who of [DM, PAT]) {
      const s = table(...both).on(who);
      const [first, second] = diceOf(s.page).map((line) => line.id);
      assert.equal(s.chip().lineId, second, "the case under test: a roll of two lines");
      s.entry("g1", "g2").apply(1_000);
      assert.deepEqual([0, 1].map((i) => [op(s.page, i).roll, op(s.page, i).landed]), [[first, []], [first, []]]);
      const typed = parseHpInput("10", "heal");
      assert.ok(typed.ok);
      sendHpEntry(s.page.env.actions, s.targets("g1"), typed.change, false);
      assert.equal("roll" in s.page.sent[2]!.op, false);
    }
  });

  test("a rolled healing for somebody at full HP goes out and says that it changed nothing, beside whom the roll had reached before", () => {
    const { t, on } = table(CURE(PAT, "thorn"));
    const full = (id: string) => ({ ...t.state.tokens[id]!, actor: { inline: actor({ hp: { cur: 7, max: 7, temp: 0 } }) } });
    t.set((state) => ({ ...state, tokens: { ...state.tokens, g1: full("g1"), g2: full("g2") } }));
    const dm = on(DM);
    const chip = hpChips(dm.page.held.log, "dm1", "heal", () => "Pat")[0]!;
    /** A press, and what the entry holds and says before and after its answer. */
    const press = (ids: string[], at: number) => {
      let state = fillByUse(startEntry(), chip, dm.targets(...ids), "heal");
      state = applyEntry(state, { env: dm.page.env, targets: dm.targets(...ids), access: "all", key: "k", at, heard: (p, heard) => void (state = answerEntry(state, p, heard, at)) }).state;
      const before = [state.text, state.told?.words];
      dm.page.take();
      return [before, [state.text, state.told?.words]];
    };
    assert.deepEqual(press(["g1"], 1_000), [["", undefined], ["", "Nothing changed: Goblin was at full HP."]]);
    assert.deepEqual(press(["g1", "g2"], 3_000), [["", undefined], ["", "Already applied to Goblin. Sent to the others only. Nothing changed: Skeleton was at full HP."]]);
  });
});

describe("applyNow, the DM's chip", () => {
  test("one quiet actor.hp with the roll's parts, busy until taken, and then the creature is checked", async () => {
    const dm = table().on(DM);
    const done = dm.toast(THORN);
    assert.deepEqual(op(dm.page, 0), { t: "actor.hp", target: { tokenId: "thorn" }, change: { kind: "damage", amount: 6, parts: [{ amount: 6, type: "slashing" }] }, roll: dm.chip().lineId, landed: [] });
    assert.equal(dm.page.sent[0]!.quiet, true, "the row says a refusal, not a toast");
    assert.equal(dm.roll().busy, "character:c-thorn");
    assert.equal(await dm.toast(THORN), APPLY_BUSY, "a second tap says so, so a toast's chip keeps its toast");
    assert.equal(await dm.toast(G("g1")), APPLY_BUSY, "another creature's chip of the roll");
    assert.deepEqual([dm.page.sent.length, dm.roll().said], [1, null], "the waiting chip's row says nothing of it");
    dm.page.take();
    assert.equal(await done, null);
    assert.deepEqual([dm.roll().busy, dm.checked()], [null, ["c-thorn"]]);
  });

  test("a typed roll labeled slashing damage lands as 16 slashing does from the HP entry, from the chip, a toast and Use", () => {
    const typed: Rolled = { by: PAT, rolls: [{ total: 16, label: "slashing damage", type: "slashing" }] };
    const entry = parseHpInput("16 slashing", "damage");
    assert.ok(entry.ok);
    const one = table(typed).on(DM);
    void one.toast(THORN);
    const two = table(typed).on(DM);
    void toastChips(two.page.env, diceOf(two.page), { sceneId: "s1", selected: ["thorn"] })[0]!.send();
    assert.deepEqual([op(one.page, 0).change, op(two.page, 0).change], [entry.change, entry.change]);
    const filled = parseHpInput("16", "damage", hpChips(diceOf(two.page), "dm1", "damage", () => "Pat")[0]);
    assert.deepEqual(filled.ok && filled.change, entry.change);
  });

  test("a refusal says its words and leaves the creature to try again, a lost answer says so, and a gone token sends nothing", async () => {
    const dm = table().on(DM);
    const refused = dm.toast(THORN);
    dm.page.answer(0, "refused", refusalOf("that creature is gone"));
    assert.deepEqual([await refused, dm.line(), dm.checked()], ["That creature is gone.", "That creature is gone.", []]);
    const lost = dm.toast(THORN);
    dm.page.lose(1);
    assert.equal(await lost, APPLY_UNKNOWN);
    const nobody = { holder: "token:nobody", name: "Nobody", tokenId: "nobody" };
    assert.equal(await dm.toast(nobody), APPLY_GONE);
    assert.deepEqual([dm.roll().busy, dm.page.sent.length], [null, 2]);
    dm.press(G("g1"), 9_000);
    dm.page.take(2);
    dm.press(nobody, 10_000);
    assert.equal(dm.line(), APPLY_GONE, "a press on the row's chip says it in the row, which nothing else would");
  });

  test("a critical roll counts as the entry's ticked Crit on a creature at 0 HP, and only there", () => {
    for (const down of [true, false]) {
      const { t, on } = table(slash(DM, { crit: "doubleDice", tokenId: "g1" }));
      if (down) t.set((s) => ({ ...s, characters: { "c-thorn": { ...s.characters["c-thorn"]!, actor: actor({ hp: { cur: 0, max: 20, temp: 0 }, life: "dying" }) } } }));
      const dm = on(DM);
      void dm.toast(THORN);
      assert.equal((op(dm.page, 0).change as { crit?: boolean }).crit, down ? true : undefined);
    }
  });
});

describe("toastChips, a toast's chips on the DM's device", () => {
  /** A toast with these chips in a store of its own, pressed on a clock the test moves. */
  async function toasted(t: { mock: { method(on: object, name: string, by: () => number): unknown } }, page: RollPage, run: (toast: { now(): { said?: string | undefined; busy?: unknown } | undefined; press(index: number, at: number): Promise<void> }) => Promise<void>) {
    let now = 0;
    t.mock.method(performance, "now", () => now);
    const store = createRoomStore({ roomId: "room", you: { memberId: "dm1", role: "dm" }, clientId: "device" });
    try {
      store.ui.notify("Pat rolled 6 for Scimitar damage.", "info", undefined, { label: "Apply to", buttons: toastChips(page.env, diceOf(page), { sceneId: "s1", selected: [] }) }, true);
      const toast = () => store.store.getState().toasts[0];
      const id = toast()!.id;
      store.ui.toastsDrawn([id]);
      await run({
        now: () => toast() as never,
        press: async (index, at) => {
          now = at;
          store.ui.pressToast!(id, index);
          await settled();
        },
      });
    } finally {
      store.dispose();
    }
  }

  test("the ranked creatures, each applying at once, and none for a player or a roll that is no damage", () => {
    const { t, on } = table();
    const dm = on(DM);
    const at = { sceneId: "s1", selected: [] };
    const chips = toastChips(dm.page.env, diceOf(dm.page), at);
    assert.deepEqual(chips.slice(0, 2).map((c) => [c.label, c.name]), [
      ["Goblin", "Apply 6 Slashing damage to Goblin"],
      ["Bree", "Apply 6 Slashing damage to Bree"],
    ]);
    const pat = on(PAT);
    assert.deepEqual(toastChips(pat.page.env, diceOf(pat.page), at), [], "never on a player's toast");
    t.roll({ by: PAT, rolls: [{ total: 16, formula: "1d20", label: "Scimitar", tokenId: "thorn" }] });
    assert.deepEqual(toastChips(dm.page.env, diceOf(dm.page).slice(-1), at), []);
  });

  test("none for a creature another device hit before the toast came, and one hit since says so, by its name today, and keeps the toast", async (t) => {
    const { t: room, on } = table();
    const [a, b] = [on(DM), on(DM2)];
    b.press(G("g2"), 1_000);
    b.page.take();
    assert.deepEqual(toastChips(a.page.env, diceOf(a.page), { sceneId: "s1", selected: [] }).map((c) => c.label), ["Goblin", "Bree", "Wren", "Snag"]);
    await toasted(t, a.page, async (toast) => {
      b.press(G("g1"), 2_000);
      b.page.take();
      room.set((s) => ({ ...s, tokens: { ...s.tokens, g1: { ...s.tokens.g1!, name: "Scar" } } }));
      await toast.press(0, 1_000);
      assert.deepEqual([toast.now()?.said, toast.now()?.busy, a.page.sent.length], ["Already applied to Scar. Type the amount in its HP entry to apply it again.", undefined, 0]);
      await toast.press(1, 1_100);
      a.page.take();
      await settled();
      assert.deepEqual([toast.now(), a.page.sent.length], [undefined, 1], "another creature's chip sends and closes it");
    });
  });

  test("the second half of a double tap, once the first half was refused or turned away, neither sends nor changes what the toast says", async (t) => {
    let now = 1_000;
    t.mock.method(performance, "now", () => now);
    const dm = table().on(DM);
    const [g1, g2] = toastChips(dm.page.env, diceOf(dm.page), { sceneId: "s1", selected: [] });
    const first = g1!.send();
    assert.equal(await g2!.send(), APPLY_BUSY);
    dm.page.answer(0, "refused", refusalOf("that creature is gone"));
    const words = await first;
    assert.equal(words, "That creature is gone.");
    now += PRESS_AGAIN_MS - 1;
    assert.deepEqual([await g1!.send(), await g2!.send(), dm.page.sent.length], [words, APPLY_BUSY, 1]);
    now += 1;
    void g2!.send();
    assert.equal(dm.page.sent.length, 2, "a press after that time is a press");
  });

  test("one pressed while the Dice panel's chip of the roll waits says so, sends nothing and keeps the toast", async (t) => {
    const dm = table().on(DM);
    await toasted(t, dm.page, async (toast) => {
      dm.press(G("g1"), 500);
      await toast.press(1, 1_000);
      assert.deepEqual([dm.page.sent.length, toast.now()?.said, toast.now()?.busy], [1, APPLY_BUSY, undefined]);
    });
  });

  test("one whose answer was lost: the toast stays and says so, its next press says it of the creature, a double tap is one press, and the press after sends and closes it", async (t) => {
    const dm = table().on(DM);
    await toasted(t, dm.page, async (toast) => {
      await toast.press(0, 1_000);
      dm.page.lose(0);
      await settled();
      assert.equal(toast.now()!.said, APPLY_UNKNOWN);
      const words = "This may have happened to Goblin. Check Chat, then press again.";
      await toast.press(0, 5_000);
      assert.equal(toast.now()!.said, words);
      await toast.press(0, 5_200);
      assert.deepEqual([toast.now()!.said, dm.page.sent.length], [words, 1]);
      await toast.press(0, 6_000);
      dm.page.take();
      await settled();
      assert.equal(toast.now(), undefined);
    });
  });
});

describe("the ApplyTo row", () => {
  function render(rolled: Rolled, who: Viewer, over: (state: RoomState) => RoomState = (s) => s, hit?: string): string {
    const t = new RollTable(over(fight()), [rolled]);
    if (hit) {
      surfaces(t.page(DM)).press(G(hit), 1_000);
      t.pages[0]!.take();
    }
    const page = t.page(who);
    const lines = diceOf(page);
    const store = createStore(() => ({ view: page.held, confirmed: page.held, you: who, sceneId: "s1", roomId: "r1", connection: "open", pending: [], local: { selectedIds: [], multi: false, panel: null, panelList: false, sheetHidden: false } }));
    return renderToStaticMarkup(
      createElement(RoomProvider, {
        store: store as never,
        actions: { dispatch: () => 1, newId: () => "x" } as never,
        ui: {} as never,
        assets: { url: () => "" } as never,
        children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(ApplyTo, { lines }) }),
      }),
    );
  }
  const two = (s: RoomState): RoomState => ({ ...s, tokens: { g1: s.tokens.g1!, g2: s.tokens.g2!, thorn: s.tokens.thorn! } });

  test("the DM's row: Apply to, then each creature named to apply, all alike", () => {
    const html = render(slash(), DM, two);
    const fills = [...html.matchAll(/<button[^>]*style="([^"]*)"/g)].map((m) => /background:[^;]*/.exec(m[1]!)?.[0]);
    assert.equal(new Set(fills).size, 1, "no chip is drawn as the choice");
    assert.doesNotMatch(html, /More creatures/, "two offered");
    assert.match(html, /role="group" aria-label="Apply to"/);
    assert.match(html, /aria-label="Apply 6 Slashing damage to Goblin"/);
    assert.doesNotMatch(html, />Thorn</, "never the roller");
  });

  for (const who of [DM, PAT]) {
    test(`a page the ${who.role} opens after the hit: its chip stands checked and the row says so`, () => {
      const html = render(slash(), who, two, "g1");
      const chip = /<button[^>]*aria-label="Applied 6 Slashing damage to Goblin"[^>]*>/.exec(html)?.[0] ?? "";
      assert.match(chip, /aria-disabled="true"/);
      assert.doesNotMatch(chip, / disabled=/, "never natively disabled, which would drop its focus");
      assert.match(html, /for Skeleton"|to Skeleton"/);
      assert.match(html, /Applied to Goblin\./);
    });
  }

  test("a player's chips fill, only under their own roll and only with the setting on", () => {
    assert.match(render(slash(), PAT), /aria-label="Fill 6 Slashing damage for Goblin"/);
    assert.equal(render(slash(), PAT, (s) => ({ ...s, meta: { ...s.meta, settings: { ...s.meta.settings, playersApplyDamage: false } } })), "");
    assert.equal(render(slash(ANA, { tokenId: "g3" }), PAT), "");
  });
});
