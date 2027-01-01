import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { DiceRoll, LogEntry, RoomState, Token } from "#shared/model.ts";
import { clientOpSchema, type ClientOp } from "#shared/protocol.ts";
import { actor, character, diceLine, room, token } from "#shared/testutil.ts";
import type { OnAnswer, OpRefusal } from "../../state/types.ts";

/*
 * The DM's Apply to chip applies at once and a player's fills their HP
 * entry (QOL audit Q2, D-261106-174): one op with the roll's parts, busy
 * until its answer, the chip checked in its place once it landed, and a
 * refusal's words under the row.
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { PRESS_AGAIN_MS } = await import("../../lib/pressAgain.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { ApplyTo } = await import("./ApplyTo.tsx");
const { applyNow, applySlot, APPLY_BUSY, APPLY_GONE, APPLY_UNKNOWN, claim, keptChips, offeredChips, pressChip, rollApplied, toldOf, rowLine, sendFilledEntry, toastChips, turnChips } = await import("./apply.ts");
const { createRoomStore } = await import("../../state/store.ts");
const { labelsOf } = await import("../../state/labels.ts");
const { rollChip, rollKey, tagKey } = await import("./targets.ts");
const { hpChips } = await import("./options.ts");
const { applyEntry, editEntry, fillByUse, hpDraftKey, startEntry } = await import("../tokens/hpDraft.ts");

function table(playersApplyDamage = false): RoomState {
  const base = room({
    characters: { "c-thorn": character("c-thorn", { name: "Thorn", ownerIds: ["p1"], actor: actor() }) },
    tokens: {
      g1: token("g1", { name: "Goblin Warrior", number: 1, x: 5, y: 5 }),
      g2: token("g2", { name: "Goblin Warrior", number: 2, x: 4, y: 5 }),
      thorn: token("thorn", { kind: "pc", name: "Thorn", x: 6, y: 5, disposition: "ally", actor: { ref: "c-thorn" } }) as Token,
    },
  });
  return { ...base, meta: { ...base.meta, settings: { ...base.meta.settings, playersApplyDamage } } };
}

/** The roll `slash` draws for the DM, by its roller and tag. */
const KEY = tagKey("dm1", "tag");
const slash = (by: string, extra: Partial<DiceRoll> = {}): LogEntry =>
  diceLine("9:0", "tag", [{ formula: "1d6+2", faces: [4], total: 6, label: "Scimitar damage, Slashing", type: "slashing", tokenId: "g1", ...extra }], { by });

/** An env over a fixed room whose dispatch keeps what it was given, for the test to answer. */
function harness(view: RoomState, you = { memberId: "dm1", role: "dm" as const }) {
  const sent: { op: ClientOp; onAnswer?: OnAnswer; quiet?: boolean }[] = [];
  const marked: string[][] = [];
  const env = {
    room: () => ({ view, you }),
    actions: { dispatch: (op: ClientOp, opts?: { onAnswer?: OnAnswer; quiet?: boolean }) => (sent.push({ op, ...opts }), sent.length), newId: () => "g" },
    applies: applySlot.create(),
    markApplied: (ids: readonly string[]) => void marked.push([...ids]),
  };
  return { env, sent, marked };
}

const thorn = { tokenId: "thorn", holder: "character:c-thorn", name: "Thorn" };

/** One roll's record where nothing landed and nothing waits. */
const CLEAR = { busy: null, said: null, applied: [] };

describe("sendFilledEntry, a filled entry's apply (LP32-POLISH g)", () => {
  test("a filled entry marks its chip and records its creatures only once the server takes it, so a refused one leaves the chip in its row", async () => {
    const { hpTargets } = await import("../tokens/groupHp.ts");
    const { parseHpInput } = await import("../tokens/hpInput.ts");
    const view = table();
    const { env, sent, marked } = harness(view);
    const chip = rollChip([slash("dm1")])!;
    const parsed = parseHpInput(String(chip.amount), "damage", chip);
    assert.ok(parsed.ok);
    const targets = hpTargets([view.tokens.g1!], { role: "dm", memberId: "dm1", characters: view.characters, playersApplyDamage: false, labels: new Map() });
    sendFilledEntry(env, targets, parsed.change, false, chip);
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.quiet, undefined, "a refusal still says why in its toast");
    assert.deepEqual(env.applies.getState().rolls[KEY]?.waits, ["token:g1"], "busy on every surface until the answer");
    sent[0]!.onAnswer!("refused");
    assert.deepEqual(marked, []);
    assert.deepEqual(env.applies.getState().rolls[KEY], { ...CLEAR, news: { "token:g1": 1 } }, "a refused creature is free again");
    sendFilledEntry(env, targets, parsed.change, false, chip);
    sent[1]!.onAnswer!("taken");
    assert.deepEqual(marked, [chip.lineIds]);
    assert.deepEqual(env.applies.getState().rolls[KEY]?.applied, targets.map((t) => ({ holder: t.holder, name: t.name, tokenId: "g1" })));
  });
});

describe("sendFilledEntry, one op per holder", () => {
  async function group(names: ("g1" | "g2" | "thorn" | "thorn2")[], access: Record<string, "all" | "none"> = {}) {
    const { hpTargets } = await import("../tokens/groupHp.ts");
    const { parseHpInput } = await import("../tokens/hpInput.ts");
    const base = table();
    const view: RoomState = { ...base, tokens: { ...base.tokens, thorn2: token("thorn2", { kind: "pc", name: "Thorn", x: 7, y: 5, disposition: "ally", actor: { ref: "c-thorn" } }) as Token } };
    const { env, sent, marked } = harness(view);
    const chip = rollChip([slash("dm1")])!;
    const parsed = parseHpInput(String(chip.amount), "damage", chip);
    assert.ok(parsed.ok);
    const targets = hpTargets(names.map((n) => view.tokens[n]!), { role: "dm", memberId: "dm1", characters: view.characters, playersApplyDamage: false, labels: new Map() }).map((t) => ({ ...t, access: access[t.holder] ?? t.access }));
    sendFilledEntry(env, targets, parsed.change, false, chip);
    const holders = () => (env.applies.getState().rolls[KEY]?.applied ?? []).map((a) => a.holder);
    return { env, sent, marked, chip, holders };
  }

  test("A taken and B refused records only A and keeps B available", async () => {
    const { sent, marked, chip, holders } = await group(["g1", "g2"]);
    assert.equal(sent.length, 2);
    sent[0]!.onAnswer!("taken");
    assert.deepEqual(marked, [], "waits for every op");
    sent[1]!.onAnswer!("refused");
    assert.deepEqual(holders(), ["token:g1"]);
    assert.deepEqual(marked, [chip.lineIds]);
  });

  test("A refused and B taken records only B", async () => {
    const { sent, marked, chip, holders } = await group(["g1", "g2"]);
    sent[0]!.onAnswer!("refused");
    sent[1]!.onAnswer!("taken");
    assert.deepEqual(holders(), ["token:g2"]);
    assert.deepEqual(marked, [chip.lineIds]);
  });

  test("every op refused records nothing and keeps the chip", async () => {
    const { sent, marked, holders } = await group(["g1", "g2"]);
    sent[0]!.onAnswer!("refused");
    sent[1]!.onAnswer!("unknown");
    assert.deepEqual(holders(), []);
    assert.deepEqual(marked, []);
  });

  test("a target hpOps skips for access none is never recorded", async () => {
    const { sent, holders } = await group(["g1", "g2"], { "token:g1": "none", "token:g2": "none" });
    assert.equal(sent.length, 0);
    assert.deepEqual(holders(), []);
  });

  test("a skipped target beside a taken one records only the taken one", async () => {
    const { sent, holders } = await group(["g1", "thorn"], { "token:g1": "none" });
    assert.equal(sent.length, 1);
    sent[0]!.onAnswer!("taken");
    assert.deepEqual(holders(), ["character:c-thorn"]);
  });

  test("two tokens of one holder send one op and name the holder once", async () => {
    const { sent, env } = await group(["thorn", "thorn2"]);
    assert.equal(sent.length, 1);
    sent[0]!.onAnswer!("taken");
    assert.deepEqual(env.applies.getState().rolls[KEY]?.applied, [{ holder: "character:c-thorn", name: "Thorn", tokenId: "thorn" }]);
  });

  test("LP34-HP-1: a ref token's one-target entry records its character, so the chip for that token is the applied one", async () => {
    const { oneTarget } = await import("../tokens/HpSection.tsx");
    const { parseHpInput } = await import("../tokens/hpInput.ts");
    const { applyTargets } = await import("./targets.ts");
    const view = table();
    const { env, sent } = harness(view);
    const chip = rollChip([slash("dm1")])!;
    const parsed = parseHpInput(String(chip.amount), "damage", chip);
    assert.ok(parsed.ok);
    const ref = view.tokens.thorn!;
    const entry = oneTarget({ tokenId: ref.id }, "all", false, { name: "Thorn", dead: false, max: 20 }, ref);
    assert.equal(entry.holder, "character:c-thorn");
    const you = { role: "dm" as const, memberId: "dm1" };
    const chip1 = applyTargets({ labels: new Map(), view, you, sceneId: "s1", origin: { tokenId: "g1" }, selected: [] }).find((t) => t.tokenId === "thorn");
    sendFilledEntry(env, [entry], parsed.change, false, chip);
    sent[0]!.onAnswer!("taken");
    assert.deepEqual(env.applies.getState().rolls[KEY]!.applied.map((a) => a.holder), [chip1!.holder]);
  });

  test("a dispatch the store will not queue counts as refused, so only the holders that queued are recorded", async () => {
    const { hpTargets } = await import("../tokens/groupHp.ts");
    const { parseHpInput } = await import("../tokens/hpInput.ts");
    const view = table();
    const { env, sent, marked } = harness(view);
    let calls = 0;
    const dispatch = env.actions.dispatch;
    env.actions.dispatch = (op, opts) => (calls++ === 0 ? null : dispatch(op, opts)) as never;
    const chip = rollChip([slash("dm1")])!;
    const parsed = parseHpInput(String(chip.amount), "damage", chip);
    assert.ok(parsed.ok);
    const targets = hpTargets([view.tokens.g1!, view.tokens.g2!], { role: "dm", memberId: "dm1", characters: view.characters, playersApplyDamage: false, labels: new Map() });
    sendFilledEntry(env, targets, parsed.change, false, chip);
    assert.equal(sent.length, 1);
    assert.deepEqual(marked, [], "waits for the queued op");
    sent[0]!.onAnswer!("taken");
    assert.deepEqual(env.applies.getState().rolls[KEY]?.applied.map((a) => a.holder), ["token:g2"]);
    assert.deepEqual(marked, [chip.lineIds]);
  });

  test("when no dispatch is queued nothing is recorded and the chip stays", async () => {
    const { hpTargets } = await import("../tokens/groupHp.ts");
    const { parseHpInput } = await import("../tokens/hpInput.ts");
    const view = table();
    const { env, marked } = harness(view);
    env.actions.dispatch = (() => null) as never;
    const chip = rollChip([slash("dm1")])!;
    const parsed = parseHpInput(String(chip.amount), "damage", chip);
    assert.ok(parsed.ok);
    const targets = hpTargets([view.tokens.g1!], { role: "dm", memberId: "dm1", characters: view.characters, playersApplyDamage: false, labels: new Map() });
    sendFilledEntry(env, targets, parsed.change, false, chip);
    assert.deepEqual(marked, []);
    assert.deepEqual(env.applies.getState().rolls[KEY], CLEAR);
  });
});

/*
 * One roll lands on a creature once, whichever control sends it
 * (docs/design/design-v1-roll-clarity.md C8), step by step through the
 * functions the row, the toast and the entry run.
 */
describe("once per creature", () => {
  const G1 = { tokenId: "g1", holder: "token:g1", name: "Goblin Warrior 1" };
  const G2 = { tokenId: "g2", holder: "token:g2", name: "Goblin Warrior 2" };
  const pat = { memberId: "p1", role: "player" as const };
  type You = { memberId: string; role: "dm" | "player" };
  /** The room with a player's roll, its chip, and entries on any of its creatures. */
  function play(you: You = { memberId: "dm1", role: "dm" }, line = slash("p1", { tokenId: "thorn" })) {
    const base = table(true);
    const view: RoomState = { ...base, tokens: { ...base.tokens, g3: token("g3", { name: "Bree", x: 8, y: 5 }), g4: token("g4", { name: "Wren", x: 9, y: 5 }) } };
    const h = harness(view, you as never);
    const chip = { ...rollChip([line])! };
    const fills: string[] = [];
    const press = (to: typeof G1, at: number) => pressChip(h.env, chip, to, () => fills.push(to.holder), at);
    const holders = (ids: string[]) => ids.map((id) => ({ holder: `token:${id}`, target: { tokenId: id }, name: view.tokens[id]!.name + (view.tokens[id]!.number ? ` ${view.tokens[id]!.number}` : ""), access: "all" as const, atZero: false, dead: false, max: 7 }));
    const entry = (...ids: string[]) => {
      let state = fillByUse(startEntry(), chip, holders(ids));
      return {
        state: () => state,
        words: () => state.told?.words ?? null,
        apply(at: number) {
          const next = applyEntry(state, { env: h.env, targets: holders(ids), access: "all", key: hpDraftKey("bar", holders(ids)), at });
          state = next.state;
          return next.applied;
        },
      };
    };
    const roll = () => rollApplied(h.env.applies, chip.roll!);
    const line_ = () => rowLine(roll(), view, labelsOf({ view, you } as never)).text;
    return { ...h, chip, fills, press, entry, roll, line: line_, landed: () => roll().applied.map((a) => a.holder), view };
  }

  test("two players' rolls under one tag are two rolls: each lands once, and neither one's chip or entry answers for the other's", () => {
    const pats = rollChip([slash("p1")])!;
    const anas = rollChip([{ ...slash("p2"), id: "9:1" }])!;
    assert.notEqual(pats.roll, anas.roll);
    const t = play();
    void applyNow(t.env, pats, G1, 1_000);
    t.sent[0]!.onAnswer!("taken");
    void applyNow(t.env, anas, G1, 2_000);
    t.sent[1]!.onAnswer!("taken");
    assert.deepEqual(t.sent.map((s) => (s.op as { roll?: string }).roll), ["9:0", "9:1"], "two applies, two changes, each citing its own line");
    void applyNow(t.env, pats, G1, 3_000);
    void applyNow(t.env, anas, G1, 4_000);
    assert.equal(t.sent.length, 2, "each roll once");
  });

  test("a chip pressed 150 ms after More creatures is the rest of a double tap: it sends nothing for the DM and fills nothing for a player, and once that time is over it is a press", () => {
    const five = ["g1", "g2", "g3", "g4", "thorn"].map((id) => ({ tokenId: id, holder: `token:${id}`, name: id }));
    for (const you of [pat, { memberId: "dm1", role: "dm" as const }]) {
      const t = play(you);
      const turned = turnChips(t.env.applies, t.chip.roll!, five, 1_000);
      assert.deepEqual(turned?.shown.map((s) => s.name), ["thorn"], "the case under test: the names changed");
      const before = t.roll();
      for (const after of [0, 150, PRESS_AGAIN_MS - 1]) t.press(G1, 1_000 + after);
      assert.deepEqual([t.sent.length, t.fills.length], [0, 0]);
      assert.equal(t.roll(), before, "nor does it say anything");
      t.press(G1, 1_000 + PRESS_AGAIN_MS);
      assert.deepEqual([t.sent.length, t.fills.length], you.role === "dm" ? [1, 0] : [0, 1]);
    }
  });

  test("a player's press while their entry waits fills nothing. A refusal frees the chip, and a taken one is checked", () => {
    const t = play(pat);
    const e = t.entry("g1");
    e.apply(1_000);
    t.press(G1, 2_000);
    assert.deepEqual([t.fills, t.sent.length], [[], 1]);
    assert.ok(keptChips(t.roll()).has("token:g1"), "the waiting creature keeps its chip");
    t.sent[0]!.onAnswer!("refused");
    t.press(G1, 3_000);
    assert.deepEqual(t.fills, ["token:g1"], "free again");
    const again = t.entry("g1");
    again.apply(4_000);
    t.sent[1]!.onAnswer!("taken");
    t.press(G1, 5_000);
    assert.deepEqual([t.landed(), t.fills.length], [["token:g1"], 1]);
    assert.match(t.line(), /^Already applied to /);
  });

  test("a lost answer: the row says it may have happened, the next press says it of the creature, and the one after that sends or fills", async () => {
    for (const you of [pat, { memberId: "dm1", role: "dm" as const }]) {
      const t = play(you);
      t.entry("g1").apply(1_000);
      t.sent[0]!.onAnswer!("unknown");
      assert.deepEqual([t.line(), t.roll().waits], [APPLY_UNKNOWN, undefined]);
      t.press(G1, 2_000);
      assert.equal(t.line(), "This may have happened to Goblin Warrior 1. Check Chat, then press again.");
      t.press(G1, 2_000 + PRESS_AGAIN_MS - 1);
      assert.deepEqual([t.fills.length, t.sent.length], [0, 1], "a double tap is one press");
      if (you.role === "dm") assert.equal(await applyNow(t.env, t.chip, G1, 2_000 + PRESS_AGAIN_MS - 1), t.line(), "a toast's button just after the chip keeps the toast, saying the same");
      t.press(G1, 2_000 + PRESS_AGAIN_MS);
      assert.deepEqual([t.fills.length, t.sent.length], you.role === "dm" ? [0, 2] : [1, 1]);
      assert.equal(t.line(), "", "the words go as it goes on");
    }
  });

  test("a toast's button on a creature whose answer was lost says so and stays, and its next press sends", async () => {
    const t = play();
    const first = applyNow(t.env, t.chip, G1, 1_000);
    t.sent[0]!.onAnswer!("unknown");
    assert.equal(await first, APPLY_UNKNOWN);
    assert.equal(await applyNow(t.env, t.chip, G1, 2_000), "This may have happened to Goblin Warrior 1. Check Chat, then press again.");
    const second = applyNow(t.env, t.chip, G1, 3_000);
    assert.equal(t.sent.length, 2);
    t.sent[1]!.onAnswer!("taken");
    assert.equal(await second, null);
    assert.deepEqual([t.landed(), t.roll().lost], [["token:g1"], undefined]);
  });

  test("the first answer refused before the second entry is pressed: it sends, and the chip is then checked", () => {
    const t = play();
    const [a, b] = [t.entry("g1"), t.entry("g1")];
    a.apply(1_000);
    t.sent[0]!.onAnswer!("refused");
    assert.equal(b.apply(2_000), true);
    t.sent[1]!.onAnswer!("taken");
    assert.deepEqual([t.landed(), b.words()], [["token:g1"], null]);
  });

  test("three creatures, one landed, one on its way and one lost: nothing goes, and the words say each in that order", () => {
    const t = play();
    t.entry("g1").apply(1_000);
    t.sent[0]!.onAnswer!("taken");
    t.entry("g3").apply(1_000);
    t.sent[1]!.onAnswer!("unknown");
    t.entry("g2").apply(1_000);
    const all = t.entry("g3", "g2", "g1");
    assert.equal(all.apply(2_000), false);
    assert.equal(t.sent.length, 3);
    assert.equal(all.words(), "Already applied to Goblin Warrior 1. Already applying to Goblin Warrior 2. This may have happened to Bree. Check Chat. Press Apply again to send it anyway.");
    assert.equal(all.apply(2_000 + PRESS_AGAIN_MS - 1), false, "a double tap is one press");
    assert.equal(all.apply(2_000 + PRESS_AGAIN_MS), true);
    assert.deepEqual(t.sent.slice(3).map((s) => (s.op as { target: { tokenId: string } }).target.tokenId), ["g3", "g2", "g1"]);
  });

  test("four creatures, three landed: the last one alone is sent to, and the words count the others", () => {
    const t = play();
    t.entry("g1", "g2", "g3").apply(1_000);
    t.sent.forEach((s) => s.onAnswer!("taken"));
    const all = t.entry("g1", "g2", "g3", "g4");
    assert.equal(all.apply(2_000), true);
    assert.deepEqual([t.sent.length, all.state().text, all.words()], [4, "", "Already applied to 3 of these creatures. Sent to the others only."]);
  });

  test("a group's creatures all wait until the last answer, and then two are checked and the refused one is free", () => {
    const t = play();
    t.entry("g1", "g2", "g3").apply(1_000);
    t.sent[0]!.onAnswer!("taken");
    t.sent[1]!.onAnswer!("refused");
    assert.deepEqual([t.roll().waits, t.landed()], [["token:g1", "token:g2", "token:g3"], []]);
    t.press(G2, 2_000);
    assert.equal(t.sent.length, 3, "still busy, though its own answer is in");
    t.sent[2]!.onAnswer!("taken");
    assert.deepEqual([t.roll().waits, t.landed()], [undefined, ["token:g1", "token:g3"]]);
    t.press(G2, 3_000);
    assert.equal(t.sent.length, 4);
  });

  test("a go-ahead while the first is still on its way: one wait ends with each answer", () => {
    const t = play();
    t.entry("g1").apply(1_000);
    const b = t.entry("g1");
    b.apply(2_000);
    b.apply(3_000);
    assert.deepEqual([t.sent.length, t.roll().waits], [2, ["token:g1", "token:g1"]]);
    t.sent[0]!.onAnswer!("refused");
    assert.deepEqual(t.roll().waits, ["token:g1"], "the second still waits");
    t.sent[1]!.onAnswer!("taken");
    assert.deepEqual([t.roll().waits, t.landed()], [undefined, ["token:g1"]]);
  });

  test("an entry that lands takes the row's last words with it: a refusal, and what a checked chip said", () => {
    const t = play();
    void applyNow(t.env, t.chip, G1, 1_000);
    t.sent[0]!.onAnswer!("refused", { code: "invalid", message: "that creature is gone", text: "" });
    assert.equal(t.line(), "That creature is gone.");
    t.entry("g3").apply(2_000);
    t.sent[1]!.onAnswer!("taken");
    assert.equal(t.line(), "Applied to Bree.");
    t.press({ tokenId: "g3", holder: "token:g3", name: "Bree" }, 3_000);
    assert.match(t.line(), /^Already applied to Bree\./);
    t.entry("g4").apply(4_000);
    t.sent[2]!.onAnswer!("taken");
    assert.equal(t.line(), "Applied to Bree and Wren.");
  });

  test("the words of a chip turned away outlast every landing, and go at the next press, from a chip or an entry", () => {
    const t = play();
    const g3 = { tokenId: "g3", holder: "token:g3", name: "Bree" };
    t.entry("g4").apply(1_000);
    t.press(G1, 2_000);
    t.press(G2, 2_100);
    assert.equal(t.line(), APPLY_BUSY);
    t.sent[1]!.onAnswer!("taken");
    t.sent[0]!.onAnswer!("taken");
    assert.deepEqual([t.line(), t.landed(), t.sent.length], [APPLY_BUSY, ["token:g1", "token:g4"], 2]);
    t.press(G2, 3_000);
    assert.equal(t.line(), "Applied to Goblin Warrior 1 and Wren.");
    t.press(g3, 3_100);
    assert.equal(t.line(), APPLY_BUSY);
    t.sent[2]!.onAnswer!("taken");
    t.entry("g3").apply(4_000);
    assert.equal(t.line(), "Applied to Goblin Warrior 1, Wren and Goblin Warrior 2.");
    t.sent[3]!.onAnswer!("taken");
    assert.deepEqual([t.line(), t.sent.length], ["Applied to Goblin Warrior 1, Wren, Goblin Warrior 2 and Bree.", 4]);
  });

  test("a second line of the roll: an entry filled before it, and the chip applied with it, are one roll", () => {
    const line = (id: string, n: number) => diceLine(id, "tag", [{ formula: "1d6", faces: [n], total: n, label: "Scimitar damage, Slashing", type: "slashing" }], { by: "p1", batch: "b1" });
    const t = play();
    const first = rollChip([line("9:0", 4)])!;
    const both = rollChip([line("9:0", 4), line("9:1", 3)])!;
    assert.deepEqual([first.amount, both.amount], [4, 7]);
    void applyNow(t.env, both, G1, 1_000);
    t.sent[0]!.onAnswer!("taken");
    const target = [{ holder: "token:g1", target: { tokenId: "g1" }, name: "Goblin Warrior 1", access: "all" as const, atZero: false, dead: false, max: 7 }];
    const next = applyEntry(fillByUse(startEntry(), first, target), { env: t.env, targets: target, access: "all", key: "bar:token:g1", at: 2_000 });
    assert.equal(t.sent.length, 1);
    assert.match(next.state.told!.words, /^Already applied to Goblin Warrior 1\./);
  });

  test("a rolled healing for somebody at full HP goes out and says that it changed nothing, beside whom the roll had reached before", () => {
    const cure = diceLine("9:0", "tag", [{ formula: "1d8+3", faces: [2], total: 5, label: "Cure Wounds healing" }], { by: "p1" });
    const chip = hpChips([cure], "p1", "heal", { applied: new Set(), nameOf: () => "" })[0]!;
    const t = play();
    const target = [{ holder: "token:g1", target: { tokenId: "g1" }, name: "Goblin Warrior 1", access: "all" as const, atZero: false, dead: false, max: 7 }];
    const full = (id: string) => token(id, { actor: { inline: actor({ hp: { cur: 7, max: 7, temp: 0 } }) } });
    const room = { characters: {}, tokens: { g1: full("g1"), g2: full("g2") } };
    let entry = startEntry();
    /** A press, and what the entry says before and after its answer. */
    const press = (targets: typeof target, at: number) => {
      entry = applyEntry(fillByUse(startEntry(), chip, targets, "heal"), { env: t.env, targets, access: "all", key: "k", at, room: () => room, later: (change) => void (entry = change(entry)) }).state;
      const before = entry.told?.words ?? null;
      t.sent.at(-1)!.onAnswer!("taken");
      return [before, entry.told?.words];
    };
    assert.deepEqual(press(target, 1_000), [null, "Nothing changed: Goblin Warrior 1 was at full HP."]);
    const both = [...target, { ...target[0]!, holder: "token:g2", target: { tokenId: "g2" }, name: "Goblin Warrior 2" }];
    const already = "Already applied to Goblin Warrior 1. Sent to the others only.";
    assert.deepEqual(press(both, 3_000), [already, `${already} Nothing changed: Goblin Warrior 2 was at full HP.`]);
    assert.equal(t.sent.length, 2);
  });

  test("an Apply that queues nothing, as under View as a player, keeps the entry and its go-ahead, and leaves the roll free", () => {
    const t = play();
    const queues = t.env.actions.dispatch;
    const nothing = () => null as never;
    const g1 = t.entry("g1");
    const typed = editEntry(startEntry(), "5");
    const target = [{ holder: "token:g1", target: { tokenId: "g1" }, name: "Goblin Warrior 1", access: "all" as const, atZero: false, dead: false, max: 7 }];
    const apply = (state: typeof typed) => applyEntry(state, { env: t.env, targets: target, access: "all", key: "bar:token:g1", at: 1_000 });
    t.env.actions.dispatch = nothing;
    assert.deepEqual(apply(typed), { state: typed, applied: false });
    const filled = g1.state();
    assert.equal(g1.apply(1_000), false);
    assert.deepEqual(g1.state(), filled);
    assert.deepEqual([t.roll().waits, t.landed()], [undefined, []]);

    t.env.actions.dispatch = queues;
    assert.equal(apply(typed).applied, true);
    assert.equal(g1.apply(2_000), true);
    assert.equal(g1.state().text, "");
    t.sent.at(-1)!.onAnswer!("taken");

    // Goblin Warrior 1 has the roll now: words first, then a go-ahead nothing was queued for.
    const again = t.entry("g1");
    assert.equal(again.apply(3_000), false);
    const words = again.words();
    assert.match(words!, /^Already applied to Goblin Warrior 1\./);
    t.env.actions.dispatch = nothing;
    assert.equal(again.apply(5_000), false);
    assert.equal(again.words(), words);
    // Beside one that is free, no words claim the others got it.
    const both = t.entry("g1", "g2");
    assert.equal(both.apply(6_000), false);
    assert.deepEqual([both.words(), both.state().text], [null, "6"]);
    t.env.actions.dispatch = queues;
    assert.equal(again.apply(7_000), true);
  });

  test("an Apply of which only a part was queued is done, so another press never sends that part twice", () => {
    const t = play();
    const queues = t.env.actions.dispatch;
    t.env.actions.dispatch = (op, opts) => ((op as { target?: { tokenId?: string } }).target?.tokenId === "g2" ? (null as never) : queues(op, opts));
    const both = t.entry("g1", "g2");
    assert.equal(both.apply(1_000), true);
    assert.equal(both.state().text, "");
    assert.equal(t.sent.length, 1);
  });

  test("an entry offers no rolled amount while its roll waits on anyone, nor once it landed on every creature the entry holds", () => {
    const t = play();
    const offered = (...ids: string[]) => offeredChips([t.chip], t.env.applies.getState().rolls, ids.map((id) => ({ holder: `token:${id}`, target: { tokenId: id }, name: id, access: "all" as const, atZero: false, dead: false, max: 7 }))).length;
    assert.equal(offered("g2"), 1);
    void applyNow(t.env, t.chip, G1, 1_000);
    assert.equal(offered("g2"), 0, "a chip waits");
    t.sent[0]!.onAnswer!("refused");
    assert.equal(offered("g2"), 1);
    t.entry("g1").apply(2_000);
    assert.equal(offered("g2"), 0, "an entry waits");
    t.sent[1]!.onAnswer!("taken");
    assert.deepEqual([offered("g1"), offered("g1", "g2"), offered("g2")], [0, 1, 1]);
  });

  test("claim takes the free in the step that says who they are, and a go-ahead frees only the creatures its words told of", () => {
    const applies = applySlot.create();
    assert.deepEqual(claim(applies, "r", ["a", "b", "a"], "entry"), { free: ["a", "b"], landed: [], going: [], lost: [] });
    assert.deepEqual(claim(applies, "r", ["a", "b", "c"], "entry", toldOf(rollApplied(applies, "r"), ["a"])), { free: ["a", "c"], landed: [], going: ["b"], lost: [] });
    assert.deepEqual(applies.getState().rolls.r?.waits, ["a", "b", "a", "c"]);
    assert.deepEqual(claim(applies, "other", ["a"], "chip").free, ["a"], "another roll knows nothing of it");
    assert.equal(applies.getState().rolls.other?.busy, "a");
  });
});

describe("applyNow, the DM's chip", () => {
  test("one quiet actor.hp with the roll's parts, busy until taken, then the creature is applied and Use's chip for the roll goes", async () => {
    const { env, sent, marked } = harness(table());
    const chip = rollChip([slash("dm1")])!;
    const done = applyNow(env, chip, thorn);
    assert.equal(sent.length, 1);
    const op = clientOpSchema.parse(sent[0]!.op);
    assert.deepEqual(op, { t: "actor.hp", target: { tokenId: "thorn" }, change: { kind: "damage", amount: 6, parts: [{ amount: 6, type: "slashing" }] }, roll: "9:0" });
    assert.equal(sent[0]!.quiet, true, "the row says a refusal, not a toast");
    assert.equal(env.applies.getState().rolls[KEY]!.busy, "character:c-thorn");
    // A second tap while it waits sends nothing and says so, so a toast's chip keeps its toast.
    assert.equal(await applyNow(env, chip, thorn), APPLY_BUSY);
    assert.equal(await applyNow(env, chip, { tokenId: "g1", holder: "token:g1", name: "Goblin 1" }), APPLY_BUSY, "another creature's chip of the roll");
    assert.equal(sent.length, 1);
    assert.equal(env.applies.getState().rolls[KEY]!.said, null, "the waiting chip's row says nothing of it");
    sent[0]!.onAnswer!("taken");
    assert.equal(await done, null);
    assert.deepEqual(env.applies.getState().rolls[KEY], { busy: null, said: null, news: { "character:c-thorn": 1 }, applied: [{ holder: "character:c-thorn", name: "Thorn", tokenId: "thorn" }] });
    assert.deepEqual(marked, [["9:0"]]);
    // Landed once: a tap again, from another surface, sends nothing.
    await applyNow(env, chip, thorn);
    assert.equal(sent.length, 1);
  });

  test("a typed roll labeled slashing damage lands as 16 slashing does from the HP entry, from the chip, a toast and Use", async () => {
    const { parseHpInput } = await import("../tokens/hpInput.ts");
    const { keyedChips } = await import("./hpChips.ts");
    const typed = [diceLine("9:0", "tag", [{ formula: "4d6", faces: [4, 4, 4, 4], total: 16, label: "slashing damage", type: "slashing" }], { by: "p1" })];
    const entry = parseHpInput("16 slashing", "damage");
    assert.ok(entry.ok);
    const sentBy = (press: (env: ReturnType<typeof harness>["env"]) => unknown) => {
      const { env, sent } = harness(table());
      press(env);
      return sent.map(({ op }) => (op.t === "actor.hp" ? op.change : null));
    };
    assert.deepEqual(sentBy((env) => applyNow(env, rollChip(typed)!, thorn)), [entry.change]);
    assert.deepEqual(sentBy((env) => toastChips(env, typed, { sceneId: "s1", selected: ["thorn"] })[0]!.send()), [entry.change]);
    const [use] = keyedChips(typed, "dm1", "damage", { applied: new Set(), nameOf: () => "Pat" });
    const filled = parseHpInput("16", "damage", use);
    assert.deepEqual(filled.ok && filled.change, entry.change);
  });

  test("a refusal says its words and leaves the creature to try again, a lost answer says so, and a gone token sends nothing", async () => {
    const { env, sent, marked } = harness(table());
    const chip = rollChip([slash("dm1")])!;
    const refused = applyNow(env, chip, thorn);
    const refusal: OpRefusal = { code: "invalid", message: "that creature is gone", text: "Not saved. That creature is gone." };
    sent[0]!.onAnswer!("refused", refusal);
    assert.equal(await refused, "That creature is gone.");
    assert.deepEqual(env.applies.getState().rolls[KEY], { busy: null, said: "That creature is gone.", applied: [], news: { "character:c-thorn": 1 } });
    const lost = applyNow(env, chip, thorn);
    sent[1]!.onAnswer!("unknown");
    assert.equal(await lost, APPLY_UNKNOWN);
    assert.equal(await applyNow(env, chip, { holder: "token:nobody", name: "Nobody", tokenId: "nobody" }), APPLY_GONE);
    assert.equal(rollApplied(env.applies, KEY).busy, null, "and leaves nothing busy");
    assert.equal(sent.length, 2);
    assert.deepEqual(marked, []);
  });

  test("a critical roll counts as the entry's ticked Crit on a creature at 0 HP, and only there", async () => {
    const view = table();
    const down = { ...view, characters: { "c-thorn": character("c-thorn", { name: "Thorn", ownerIds: ["p1"], actor: actor({ hp: { cur: 0, max: 20, temp: 0 }, life: "dying" }) }) } };
    const crit = rollChip([slash("dm1", { crit: "doubleDice" })])!;
    const a = harness(down);
    void applyNow(a.env, crit, thorn);
    assert.equal((a.sent[0]!.op as Extract<ClientOp, { t: "actor.hp" }>).change.kind === "damage" && (a.sent[0]!.op as { change: { crit?: boolean } }).change.crit, true);
    const b = harness(view);
    void applyNow(b.env, crit, thorn);
    assert.equal((b.sent[0]!.op as { change: { crit?: boolean } }).change.crit, undefined);
  });
});

describe("an applied roll cites its first line, so the HP line can say where it came from (docs/design/design-v1-damage-source.md 3.5)", () => {
  // A roll the splitter sent as two lines of one batch: one chip, cited by its first line.
  const batch = (by: string): LogEntry[] => [
    diceLine("9:0", "tag", [{ formula: "1d6+2", faces: [4], total: 6, label: "Scimitar damage, Slashing", type: "slashing", tokenId: "g1" }], { by, batch: "b1" }),
    diceLine("9:1", "tag", [{ formula: "1d6+2", faces: [3], total: 5, label: "Scimitar damage, Slashing", type: "slashing", tokenId: "g2" }], { by, batch: "b1" }),
  ];

  test("the DM's chip, from the turn card, the Dice panel or a toast", async () => {
    const { env, sent } = harness(table());
    const chip = rollChip(batch("dm1"))!;
    assert.deepEqual(chip.lineIds, ["9:0", "9:1"]);
    void applyNow(env, chip, thorn);
    assert.equal((clientOpSchema.parse(sent[0]!.op) as Extract<ClientOp, { t: "actor.hp" }>).roll, "9:0");
    const toast = harness(table());
    void toastChips(toast.env, batch("p1"), { sceneId: "s1", selected: [] })[0]!.send();
    assert.equal((clientOpSchema.parse(toast.sent[0]!.op) as Extract<ClientOp, { t: "actor.hp" }>).roll, "9:0");
  });

  test("a player's filled entry, one op per holder, each citing the roll", async () => {
    const { hpTargets } = await import("../tokens/groupHp.ts");
    const { parseHpInput } = await import("../tokens/hpInput.ts");
    const view = table(true);
    const { env, sent } = harness(view, { memberId: "p1", role: "player" as never });
    const chip = rollChip(batch("p1"))!;
    const parsed = parseHpInput(String(chip.amount), "damage", chip);
    assert.ok(parsed.ok);
    const targets = hpTargets([view.tokens.g1!, view.tokens.g2!], { role: "player", memberId: "p1", characters: view.characters, playersApplyDamage: true, labels: new Map() });
    sendFilledEntry(env, targets, parsed.change, false, chip);
    assert.deepEqual(sent.map((s) => (clientOpSchema.parse(s.op) as Extract<ClientOp, { t: "actor.hp" }>).roll), ["9:0", "9:0"]);
  });

  test("Use on a healing roll cites it, and an entry sent without a chip, as an edited amount is, cites nothing", async () => {
    const { hpTargets, sendHpEntry } = await import("../tokens/groupHp.ts");
    const { parseHpInput } = await import("../tokens/hpInput.ts");
    const view = table();
    const { env, sent } = harness(view);
    const cure = diceLine("8:0", "tag", [{ formula: "1d8+3", faces: [6], total: 9, label: "Cure Wounds healing" }], { by: "p2" });
    const [chip] = hpChips([cure], "p1", "heal", { applied: new Set(), nameOf: () => "Jess" });
    assert.ok(chip);
    const targets = hpTargets([view.tokens.thorn!], { role: "dm", memberId: "dm1", characters: view.characters, playersApplyDamage: false, labels: new Map() });
    const heal = parseHpInput(String(chip.amount), "heal", chip);
    assert.ok(heal.ok);
    sendFilledEntry(env, targets, heal.change, false, chip);
    assert.equal((clientOpSchema.parse(sent[0]!.op) as Extract<ClientOp, { t: "actor.hp" }>).roll, "8:0");
    // HpSection drops the chip on any edit of the amount (D-261222-265), so the entry goes as typed.
    const typed = parseHpInput("10", "heal");
    assert.ok(typed.ok);
    sendHpEntry(env.actions, targets, typed.change, false);
    assert.equal("roll" in sent[1]!.op, false);
  });
});

describe("toastChips, a toast's chips on the DM's device", () => {
  test("the ranked creatures, each applying at once, and none for a player or a roll that is no damage", () => {
    const { env } = harness(table());
    const chips = toastChips(env, [slash("p1", { tokenId: "thorn" })], { sceneId: "s1", selected: [] });
    assert.deepEqual(chips.map((c) => [c.label, c.name]), [
      ["Goblin Warrior 1", "Apply 6 Slashing damage to Goblin Warrior 1"],
      ["Goblin Warrior 2", "Apply 6 Slashing damage to Goblin Warrior 2"],
    ]);
    const player = harness(table(true), { memberId: "p1", role: "player" as never });
    assert.deepEqual(toastChips(player.env, [slash("p2")], { sceneId: "s1", selected: [] }), [], "never on a player's toast");
    assert.deepEqual(toastChips(env, [diceLine("9:1", "t", [{ formula: "1d20+4", faces: [12], total: 16, label: "Scimitar", tokenId: "g1" }])], { sceneId: "s1", selected: [] }), []);
  });

  test("the roll lands from the row, then its line leaves the live log: the toast's chip still sends nothing and says so, and another creature's is still that roll", async () => {
    const lines = [slash("p1", { tokenId: "thorn" })];
    const { env, sent } = harness({ ...table(), log: lines });
    const [first, second] = toastChips(env, lines, { sceneId: "s1", selected: [] });
    const chip = rollChip(lines)!;
    pressChip(env, chip, { tokenId: "g1", holder: "token:g1", name: "Goblin Warrior 1" }, () => assert.fail("the DM's chip fills nothing"), 1_000);
    sent[0]!.onAnswer!("taken");
    env.room().view.log = [];
    assert.equal(await first!.send(), "Already applied to Goblin Warrior 1. Type the amount in its HP entry to apply it again.");
    assert.equal(sent.length, 1);
    const other = second!.send();
    sent[1]!.onAnswer!("taken");
    assert.equal(await other, null);
    assert.deepEqual(rollApplied(env.applies, chip.roll!).applied.map((a) => a.holder), ["token:g1", "token:g2"]);
  });

  test("a toast's chip for a creature an HP entry already applied the roll to says so and keeps the toast, by its name today, and another creature's chip still sends and closes it", async (t) => {
    const { hpTargets } = await import("../tokens/groupHp.ts");
    let now = 1_000;
    t.mock.method(performance, "now", () => now);
    const lines = [slash("p1", { tokenId: "thorn" })];
    const h = harness(table());
    const room = createRoomStore({ roomId: "room", you: { memberId: "dm1", role: "dm" }, clientId: "device" });
    try {
      room.ui.notify("Bree rolled 6 for Scimitar damage.", "info", undefined, { label: "Apply to", buttons: toastChips(h.env, lines, { sceneId: "s1", selected: [] }) }, true);
      const toast = () => room.store.getState().toasts[0];
      const id = toast()!.id;
      const press = async (index: number, at: number) => {
        now = at;
        room.ui.pressToast!(id, index);
        await new Promise((resolve) => setTimeout(resolve, 0));
      };
      room.ui.toastsDrawn([id]);
      const view = h.env.room().view;
      sendFilledEntry(h.env, hpTargets([view.tokens.g1!], { role: "dm", memberId: "dm1", characters: view.characters, playersApplyDamage: false, labels: labelsOf({ view, you: h.env.room().you }) }), { kind: "damage", amount: 6 }, false, rollChip(lines)!);
      h.sent[0]!.onAnswer!("taken");
      view.tokens.g1 = { ...view.tokens.g1!, name: "Snag", number: undefined } as Token;
      h.env.room = () => ({ view: { ...view }, you: { memberId: "dm1", role: "dm" } });
      await press(0, 1_000);
      assert.deepEqual([toast()?.said, toast()?.busy, h.sent.length], ["Already applied to Snag. Type the amount in its HP entry to apply it again.", undefined, 1]);
      await press(1, 1_100);
      h.sent[1]!.onAnswer!("taken");
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.deepEqual([toast(), h.sent.length], [undefined, 2]);
    } finally {
      room.dispose();
    }
  });

  test("the second half of a double tap on a toast's chip, once the first half was refused or turned away, neither sends nor changes what the toast says", async (t) => {
    let now = 1_000;
    t.mock.method(performance, "now", () => now);
    const lines = [slash("p1", { tokenId: "thorn" })];
    const { env, sent } = harness(table());
    const [g1, g2] = toastChips(env, lines, { sceneId: "s1", selected: [] });
    const first = g1!.send();
    assert.equal(await g2!.send(), APPLY_BUSY);
    sent[0]!.onAnswer!("refused", { code: "invalid", message: "that creature is gone", text: "" });
    const words = await first;
    assert.equal(words, "That creature is gone.");
    now += PRESS_AGAIN_MS - 1;
    const again = [g1!.send(), g2!.send()];
    assert.equal(sent.length, 1);
    assert.deepEqual(await Promise.all(again), [words, APPLY_BUSY]);
    now += 1;
    void g2!.send();
    assert.equal(sent.length, 2, "a press after that time is a press");
  });

  test("a toast's chip pressed while the Dice panel's chip of the roll waits says so, sends nothing and keeps the toast", async () => {
    const { env, sent } = harness(table());
    const lines = [slash("p1", { tokenId: "thorn" })];
    void applyNow(env, rollChip(lines)!, { tokenId: "g1", holder: "token:g1", name: "Goblin Warrior 1" });
    const room = createRoomStore({ roomId: "room", you: { memberId: "dm1", role: "dm" }, clientId: "device" });
    try {
      room.ui.notify("Bree rolled 6 for Scimitar damage.", "info", undefined, { label: "Apply to", buttons: toastChips(env, lines, { sceneId: "s1", selected: [] }) }, true);
      const toast = () => room.store.getState().toasts[0];
      room.ui.toastsDrawn([toast()!.id]);
      room.ui.pressToast!(toast()!.id, 1);
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.equal(sent.length, 1, "only the panel's apply went");
      assert.deepEqual([toast()?.said, toast()?.busy], [APPLY_BUSY, undefined], "the toast stays, saying why, its chips live again");
    } finally {
      room.dispose();
    }
  });
});

describe("a toast's chip whose answer was lost", () => {
  test("the toast stays and says so, its next press says it of the creature, a double tap is one press, and the press after sends and closes it", async (t) => {
    let now = 1_000;
    t.mock.method(performance, "now", () => now);
    const { env, sent } = harness(table());
    const room = createRoomStore({ roomId: "room", you: { memberId: "dm1", role: "dm" }, clientId: "device" });
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    try {
      room.ui.notify("Bree rolled 6 for Scimitar damage.", "info", undefined, { label: "Apply to", buttons: toastChips(env, [slash("p1", { tokenId: "thorn" })], { sceneId: "s1", selected: [] }) }, true);
      const toast = () => room.store.getState().toasts[0];
      const id = toast()!.id;
      const press = async (at: number) => {
        now = at;
        room.ui.pressToast!(id, 0);
        await settle();
      };
      room.ui.toastsDrawn([id]);
      await press(1_000);
      sent[0]!.onAnswer!("unknown");
      await settle();
      assert.equal(toast()!.said, APPLY_UNKNOWN);
      const words = "This may have happened to Goblin Warrior 1. Check Chat, then press again.";
      await press(5_000);
      assert.equal(toast()!.said, words);
      await press(5_200);
      assert.deepEqual([toast()!.said, sent.length], [words, 1]);
      await press(6_000);
      assert.equal(sent.length, 2);
      sent[1]!.onAnswer!("taken");
      await settle();
      assert.equal(toast(), undefined);
    } finally {
      room.dispose();
    }
  });
});

describe("the ApplyTo row", () => {
  const made = new Map<unknown, unknown>();
  const memo = (slot: { create(): unknown }) => {
    if (!made.has(slot)) made.set(slot, slot.create());
    return made.get(slot);
  };
  function render(view: RoomState, you: { memberId: string; role: "dm" | "player" }, lines: LogEntry[], applied?: { holder: string; name: string }[]): string {
    // A server render reads a store's first state, so the landed roll is made the slot's first state here.
    const scope = new RoomScope();
    const slot = applied ? { create: () => createStore(() => ({ rolls: { [rollKey(lines[0]!)]: { applied, busy: null, said: null } } })) } : applySlot;
    if (applied) Object.assign(scope, { get: (s: unknown) => (s === applySlot ? memo(slot) : RoomScope.prototype.get.call(scope, s as never)) });
    const store = createStore(() => ({ view, you, sceneId: "s1", roomId: "r1", connection: "open", pending: [], local: { selectedIds: [], multi: false, panel: null, panelList: false, sheetHidden: false } }));
    return renderToStaticMarkup(
      createElement(RoomProvider, {
        store: store as never,
        actions: { dispatch: () => 1, newId: () => "x" } as never,
        ui: {} as never,
        assets: { url: () => "" } as never,
        children: createElement(RoomScopeProvider, { scope, children: createElement(ApplyTo, { lines }) }),
      }),
    );
  }

  test("the DM's row: Apply to, then each creature named to apply, all alike", () => {
    const html = render(table(), { memberId: "dm1", role: "dm" }, [slash("dm1")]);
    const fills = [...html.matchAll(/<button[^>]*style="([^"]*)"/g)].map((m) => /background:[^;]*/.exec(m[1]!)?.[0]);
    assert.equal(new Set(fills).size, 1, "no chip is drawn as the choice");
    assert.doesNotMatch(html, /More creatures/, "two offered");
    assert.match(html, /role="group" aria-label="Apply to"/);
    assert.match(html, /aria-label="Apply 6 Slashing damage to Thorn"/);
    assert.doesNotMatch(html, /Goblin Warrior 1</, "never the roller");
  });

  test("once landed on Thorn, Thorn's chip stays with a check and the row says so", () => {
    const html = render(table(), { memberId: "dm1", role: "dm" }, [slash("dm1")], [{ holder: "character:c-thorn", name: "Thorn" }]);
    const chip = /<button[^>]*aria-label="Applied 6 Slashing damage to Thorn"[^>]*>/.exec(html)?.[0] ?? "";
    assert.match(chip, /aria-disabled="true"/);
    assert.doesNotMatch(chip, / disabled=/, "never natively disabled, which would drop its focus");
    assert.match(html, /Applied to Thorn\./);
  });

  test("a player's chips fill, only under their own roll and only with the setting on", () => {
    const own = slash("p1", { tokenId: "thorn" });
    assert.match(render(table(true), { memberId: "p1", role: "player" }, [own]), /aria-label="Fill 6 Slashing damage for Goblin Warrior 1"/);
    assert.equal(render(table(false), { memberId: "p1", role: "player" }, [own]), "");
    assert.equal(render(table(true), { memberId: "p1", role: "player" }, [slash("p2", { tokenId: "thorn" })]), "");
  });

  test("a player's chip gets its check once its fill was applied, and the row says so (LP32-POLISH g)", () => {
    const own = slash("p1", { tokenId: "thorn" });
    const html = render(table(true), { memberId: "p1", role: "player" }, [own], [{ holder: "token:g1", name: "Goblin Warrior 1" }]);
    assert.doesNotMatch(html, /Fill 6 Slashing damage for Goblin Warrior 1"/);
    assert.match(html, /aria-label="Applied 6 Slashing damage to Goblin Warrior 1"/);
    assert.match(html, /for Goblin Warrior 2"/);
    assert.match(html, /Applied to Goblin Warrior 1\./);
  });
});
