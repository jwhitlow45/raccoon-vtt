import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { clientOpSchema } from "#shared/protocol.ts";
import { applyOp } from "#shared/reducer.ts";
import { actor, customMonster, DM, room, token } from "#shared/testutil.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { deadHealLine, deadLines, entryOperation, entryRefusal, groupAccess, hpOps, hpTargets, sendHpEntry, type EntryOperation, type HpTarget } from "./groupHp.ts";
import { parseHpInput, typedMode } from "./hpInput.ts";

const target = (id: string, over: Partial<HpTarget> = {}): HpTarget => ({
  holder: `token:${id}`,
  target: { tokenId: id },
  name: id,
  access: "all",
  atZero: false,
  dead: false,
  max: 20,
  ...over,
});

describe("one HP entry for several creatures", () => {
  test("FL-3: a typed single-target entry sends raw parts and the server applies its resistance", () => {
    const state = room({
      monsters: { frost: customMonster("frost", { resistances: "Cold" }) },
      tokens: { a: token("a", { actor: { inline: actor({ monsterId: "frost" }) } }) },
    });
    const parsed = parseHpInput("11 cold", "damage");
    assert.ok(parsed.ok);
    const sent: ClientOp[] = [];
    sendHpEntry({ dispatch: (op: ClientOp) => sent.push(op), newId: () => "g" }, [target("a")], parsed.change, false);
    assert.equal(sent.length, 1);
    const op = clientOpSchema.parse(sent[0]);
    const result = applyOp(state, op, DM, { seq: 1, at: new Date(0).toISOString() });
    assert.ok(result.ok);
    const damaged = result.state.tokens.a!;
    assert.ok("inline" in damaged.actor);
    assert.equal(damaged.actor.inline.hp.cur, 15);
  });

  test("each creature gets its own op, and a shared character only once", () => {
    const ops = hpOps([target("a"), target("b"), target("pc1", { holder: "character:c" }), target("pc2", { holder: "character:c" })], { kind: "damage", amount: 7 }, false);
    assert.deepEqual(
      ops.map((o) => (o.t === "actor.hp" ? o.target : null)),
      [{ tokenId: "a" }, { tokenId: "b" }, { tokenId: "pc1" }],
    );
    for (const op of ops) assert.ok(clientOpSchema.safeParse(op).success);
  });

  test("what the viewer may not change is left out, and the entry offers only what all of them allow", () => {
    const mixed = [target("own"), target("goblin", { access: "relative" }), target("hidden", { access: "none" })];
    assert.equal(groupAccess(mixed), "relative");
    assert.equal(groupAccess([target("a"), target("b")]), "all");
    assert.equal(groupAccess([target("x", { access: "none" })]), "none");
    assert.deepEqual(
      hpOps(mixed, { kind: "heal", amount: 3 }, false).map((o) => (o.t === "actor.hp" ? o.target : null)),
      [{ tokenId: "own" }, { tokenId: "goblin" }],
    );
    assert.equal(hpOps(mixed, { kind: "set", cur: 1 }, false).length, 1, "a set reaches only the creature that allows it");
  });

  test("a critical hit counts only on creatures at 0 HP", () => {
    const ops = hpOps([target("up"), target("down", { atZero: true })], { kind: "damage", amount: 4 }, true);
    assert.deepEqual(
      ops.map((o) => (o.t === "actor.hp" && o.change.kind === "damage" ? o.change.crit ?? false : null)),
      [false, true],
    );
  });

  test("temporary HP is spent first on each creature, by the shared rules", () => {
    let state = room({
      tokens: {
        g1: token("g1", { actor: { inline: actor({ hp: { cur: 7, max: 7, temp: 5 } }) } }),
        g2: token("g2", { actor: { inline: actor({ hp: { cur: 7, max: 7, temp: 0 } }) } }),
      },
    });
    const targets = hpTargets([state.tokens.g1!, state.tokens.g2!], { role: "dm", memberId: DM.memberId, characters: state.characters, playersApplyDamage: false, labels: new Map() });
    assert.equal(groupAccess(targets), "all");
    for (const op of hpOps(targets, { kind: "damage", amount: 6 }, false)) {
      const r = applyOp(state, op, DM, { seq: 1, at: new Date(0).toISOString() });
      assert.ok(r.ok);
      state = r.state;
    }
    const hp = (id: string) => {
      const t = state.tokens[id]!;
      return "inline" in t.actor ? t.actor.inline.hp : undefined;
    };
    assert.deepEqual(hp("g1"), { cur: 6, max: 7, temp: 0 });
    assert.deepEqual(hp("g2"), { cur: 1, max: 7, temp: 0 });
  });

  test("one entry for several creatures is one undo step, and one for a single creature needs no group", () => {
    const sent: { op: ClientOp; group?: string }[] = [];
    let n = 0;
    const actions = {
      dispatch(op: ClientOp, opts?: { group?: string }) {
        sent.push({ op, ...(opts?.group !== undefined ? { group: opts.group } : {}) });
        return sent.length;
      },
      newId: () => `g${n++}`,
    };
    sendHpEntry(actions, [target("a"), target("b"), target("c")], { kind: "damage", amount: 7 }, false);
    assert.equal(sent.length, 3);
    assert.ok(sent.every((s) => s.group === "g0"), "every op of the entry shares one undo group");
    sent.length = 0;
    sendHpEntry(actions, [target("a")], { kind: "heal", amount: 2 }, false);
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.group, undefined);
  });
});

describe("FL-3 rolled damage through the HP entry", () => {
  test("a critical chip keeps each part through dispatch, and the server applies resistance before death saves", () => {
    const parts = [{ amount: 3, type: "fire" as const }, { amount: 3, type: "fire" as const }, { amount: 8, type: "cold" as const }];
    const parsed = parseHpInput("14", "damage", { amount: 14, parts });
    assert.ok(parsed.ok);
    const sent: ClientOp[] = [];
    sendHpEntry({ dispatch: (op: ClientOp) => sent.push(op), newId: () => "g" }, [target("down", { atZero: true })], parsed.change, true);
    assert.deepEqual(sent, [{ t: "actor.hp", target: { tokenId: "down" }, change: { kind: "damage", amount: 14, parts, crit: true } }]);
    const state = room({
      monsters: { frost: customMonster("frost", { resistances: "Fire", immunities: "Cold" }) },
      tokens: { down: token("down", { actor: { inline: actor({ monsterId: "frost", hp: { cur: 0, max: 10, temp: 0 }, life: "dying" }) } }) },
    });
    const result = applyOp(state, clientOpSchema.parse(sent[0]), DM, { seq: 1, at: new Date(0).toISOString() });
    assert.ok(result.ok);
    const damaged = result.state.tokens.down!;
    assert.ok("inline" in damaged.actor);
    assert.equal(damaged.actor.inline.life, "dying", "resistance and immunity prevent massive damage");
    assert.equal(damaged.actor.inline.deathSaves.fail, 2);
    assert.deepEqual(damaged.actor.inline.hurt, ["fire"]);
    const hp = result.state.log.find((line) => line.data?.type === "hp");
    assert.equal(hp?.data?.type === "hp" ? hp.data.amount : null, 2, "the two fire parts round separately");
  });
});

describe("the HP entry's lines on the dead (docs/design/design-v1-combat-flow.md 3.5)", () => {
  const thorn = target("thorn", { name: "Thorn", dead: true });
  const on = { revives: true, dm: true };
  const off = { revives: false, dm: true };
  /** What a DM's entry holds, as HpEntry asks: `rolled` is what a rolled amount in the field does, null for a number typed. */
  const op = (text: string, rolled: "damage" | "heal" | null = null, access: "all" | "relative" = "all", sets = false): EntryOperation =>
    entryOperation(access, typedMode(text), text.trim() ? parseHpInput(text, rolled ?? "damage") : null, { heals: rolled === "heal", sets });

  test("a target's dead flag and maximum come from the viewer's copy", () => {
    const state = room({
      tokens: {
        dead: token("dead", { actor: { inline: actor({ hp: { cur: 0, max: 7, temp: 0 }, life: "dead" }) } }),
        up: token("up"),
      },
    });
    const [dead, up] = hpTargets([state.tokens.dead!, state.tokens.up!], { role: "dm", memberId: DM.memberId, characters: {}, playersApplyDamage: false, labels: new Map() });
    assert.deepEqual([dead!.dead, dead!.max, up!.dead], [true, 7, false]);
    const label = { ...state.tokens.dead!, actor: { inline: { life: "dead" as const, effects: [], hpLabel: "Dead" as const } } };
    assert.equal(hpTargets([label as never], { role: "player", memberId: "p1", characters: {}, playersApplyDamage: true, labels: new Map() })[0]!.max, undefined, "no HP in the viewer's copy, no maximum");
  });

  test("with healing on, a heal counts the dead it brings back, and so does a set of a current HP above 0", () => {
    assert.deepEqual(deadLines([thorn], op("5", "heal"), on), ["Brings back 1 dead creature."]);
    assert.deepEqual(deadLines([thorn, target("b", { dead: true }), target("c")], op("5", "heal"), on), ["Brings back 2 dead creatures."]);
    assert.deepEqual(deadLines([thorn], op("=4"), on), ["Brings back 1 dead creature."]);
    assert.deepEqual(deadLines([thorn], op("=0"), on), [], "a set of 0 brings nobody back");
    assert.deepEqual(deadLines([thorn], op("="), on), [], "a set says nothing until its HP is typed");
  });

  test("the lines follow what will be sent, and a bare number says what healing would do, since Heal is one press away", () => {
    assert.deepEqual(deadLines([thorn], op("+5"), on), ["Brings back 1 dead creature."]);
    assert.deepEqual(deadLines([thorn], op("-7"), on), []);
    assert.deepEqual(deadLines([thorn], op("-7"), off), [], "damage adds no line with the setting off either");
    assert.deepEqual(deadLines([thorn], op("7", "damage"), on), ["Healing brings back 1 dead creature."], "a rolled amount is a bare number too");
    assert.deepEqual(deadLines([thorn], op(""), on), []);
    assert.deepEqual(deadLines([thorn], op("t5"), off), [], "temporary HP adds no line");
    assert.deepEqual(deadLines([thorn], op("5"), on), ["Healing brings back 1 dead creature."]);
    assert.deepEqual(deadLines([thorn, target("b", { dead: true }), target("c")], op("5"), on), ["Healing brings back 2 dead creatures."]);
    assert.deepEqual(deadLines([thorn], op("5"), off), ["Healing does nothing while Thorn is dead. Revive Thorn first."]);
    assert.deepEqual(deadLines([target("z", { dead: true, max: 0 })], op("5"), on), []);
  });

  test("a bare number, typed or rolled, says what each button in view would do: Set HP leaves the dead dead with the setting off, and brings them back with it on", () => {
    const two = [thorn, target("b", { dead: true }), target("c")];
    for (const rolled of [null, "damage", "heal"] as const) {
      assert.deepEqual(deadLines([thorn], op("5", rolled, "all", true), off), ["Healing does nothing while Thorn is dead, and Set HP leaves Thorn dead at the new HP. Revive Thorn first."]);
      assert.deepEqual(deadLines([thorn], op("5", rolled, "all", true), { revives: false, dm: false }), ["Healing does nothing while Thorn is dead, and Set HP leaves Thorn dead at the new HP."]);
      assert.deepEqual(deadLines(two, op("5", rolled, "all", true), off), ["Healing does nothing to the 2 dead among them, and Set HP leaves them dead at the new HP."]);
      assert.deepEqual(deadLines([thorn], op("5", rolled, "all", true), on), ["Heal or Set HP brings back 1 dead creature."]);
      assert.deepEqual(deadLines(two, op("5", rolled, "all", true), on), ["Heal or Set HP brings back 2 dead creatures."]);
      assert.deepEqual(deadLines([thorn], op("5", rolled, "relative", true), off), ["Healing does nothing while Thorn is dead. Revive Thorn first."], "a viewer without Set HP hears of healing alone");
    }
    assert.deepEqual(deadLines([thorn], op("+5", null, "all", true), off), ["Healing does nothing while Thorn is dead. Revive Thorn first."], "typed math goes by its own button alone");
    assert.deepEqual(deadLines([thorn], op("0", null, "all", true), on), [], "a set of 0 brings nobody back");
  });

  test("the count leaves out a maximum of 0 and counts an unknown maximum", () => {
    assert.deepEqual(deadLines([target("z", { dead: true, max: 0 })], op("5", "heal"), on), []);
    assert.deepEqual(deadLines([target("u", { dead: true, max: undefined })], op("5", "heal"), on), ["Brings back 1 dead creature."]);
    assert.deepEqual(deadLines([target("z", { dead: true, max: 0 }), target("u", { dead: true, max: undefined })], op("=3"), on), ["Brings back 1 dead creature."]);
  });

  test("with healing off, a heal and a set say the dead stay dead, for one target and a group, and only the DM is told to Revive first", () => {
    assert.deepEqual(deadLines([thorn], op("5", "heal"), off), ["Healing does nothing while Thorn is dead. Revive Thorn first."]);
    assert.deepEqual(deadLines([thorn], op("5", "heal"), { revives: false, dm: false }), ["Healing does nothing while Thorn is dead."]);
    assert.deepEqual(deadLines([thorn, target("b", { dead: true }), target("c")], op("5", "heal"), off), ["Healing does nothing to the 2 dead among them."]);
    assert.deepEqual(deadLines([thorn], op("=9"), off), ["Thorn stays dead at the new HP. Only Revive brings Thorn back."]);
    assert.deepEqual(deadLines([thorn, target("b", { dead: true })], op("=9"), off), ["The 2 dead among them stay dead at the new HP. Only Revive brings them back."]);
    assert.deepEqual(deadLines([thorn], op("7", "damage"), off), ["Healing does nothing while Thorn is dead. Revive Thorn first."]);
  });

  test("no line without a dead target, and creatures the viewer cannot reach or that share a character count once", () => {
    assert.deepEqual(deadLines([target("a"), target("b")], op("5", "heal"), off), []);
    assert.deepEqual(deadLines([target("x", { dead: true, access: "none" }), target("a")], op("5", "heal"), on), []);
    const twice = [target("pc1", { holder: "character:c", dead: true }), target("pc2", { holder: "character:c", dead: true })];
    assert.deepEqual(deadLines(twice, op("5", "heal"), on), ["Brings back 1 dead creature."]);
  });

  test("a player who may only deal damage and heal: a typed set or temporary HP is refused before a press, and adds no line (SFB-P-10)", () => {
    const set = parseHpInput("=12", "damage");
    assert.ok(set.ok);
    assert.equal(entryRefusal("relative", set.change, 1), "You can only deal damage to or heal this creature.");
    assert.equal(entryRefusal("relative", set.change, 3), "You can only deal damage to or heal these creatures.");
    const temp = parseHpInput("t5", "heal");
    assert.ok(temp.ok);
    assert.notEqual(entryRefusal("relative", temp.change, 1), null);
    for (const text of ["7", "+5", "-3"]) {
      const parsed = parseHpInput(text, "damage");
      assert.ok(parsed.ok);
      assert.equal(entryRefusal("relative", parsed.change, 1), null, `${text} may go`);
    }
    assert.equal(entryRefusal("all", set.change, 1), null, "the DM sets HP");
    assert.deepEqual(deadLines([thorn], op("=12", null, "relative"), on), [], "it promises nothing to the dead");
    assert.deepEqual(deadLines([thorn], op("=12", null, "relative"), off), [], "no line about a set it cannot send");
    assert.deepEqual(deadLines([thorn], op("=12"), on), ["Brings back 1 dead creature."], "the DM's set does");
  });

  test("under a line that says what healing does for the one creature, the entry says only what Set HP does", () => {
    const [said, saidOff] = [true, false].map((revives) => ({ revives, dm: false, healingSaid: true }));
    for (const typed of [op("5", null, "all", true), op("5", null, "relative"), op("+5"), op("=4")]) assert.deepEqual(deadLines([thorn], typed, said!), []);
    assert.deepEqual(deadLines([thorn], op("5", null, "relative"), saidOff!), []);
    assert.deepEqual(deadLines([thorn], op("+5"), saidOff!), []);
    assert.deepEqual(deadLines([thorn], op("5", null, "all", true), saidOff!), ["Set HP leaves Thorn dead at the new HP."]);
    assert.deepEqual(deadLines([thorn], op("=9"), saidOff!), ["Thorn stays dead at the new HP."]);
  });

  test("a dead creature's bar tells a player who may heal it what healing will do", () => {
    assert.equal(deadHealLine("Bree", true), "Healing brings Bree back.");
    assert.equal(deadHealLine("Bree", false), "Healing does nothing while Bree is dead. Only the DM's Revive brings Bree back.");
  });
});

describe("hpOps cites the roll a chip filled the amount from (docs/design/design-v1-damage-source.md 3.5)", () => {
  test("damage and healing carry it, Temporary HP and Set never do", () => {
    const roll = (change: Parameters<typeof hpOps>[1]) => hpOps([target("a")], change, false, "9:0").map((o) => (o.t === "actor.hp" ? o.roll : null));
    assert.deepEqual(roll({ kind: "damage", amount: 7 }), ["9:0"]);
    assert.deepEqual(roll({ kind: "heal", amount: 7 }), ["9:0"]);
    assert.deepEqual(roll({ kind: "temp", amount: 7 }), [undefined]);
    assert.deepEqual(roll({ kind: "set", cur: 7 }), [undefined]);
    assert.equal("roll" in hpOps([target("a")], { kind: "damage", amount: 7 }, false)[0]!, false, "a typed entry cites nothing");
  });

  test("sendHpEntry passes it to every op of the gesture", () => {
    const sent: ClientOp[] = [];
    sendHpEntry({ dispatch: (op: ClientOp) => sent.push(op), newId: () => "g" }, [target("a"), target("b")], { kind: "damage", amount: 7 }, false, undefined, "9:0");
    assert.deepEqual(sent.map((op) => clientOpSchema.parse(op)).map((op) => (op.t === "actor.hp" ? op.roll : null)), ["9:0", "9:0"]);
  });
});

describe("sendHpEntry's numbers and answers (QOL audit Q2)", () => {
  test("it returns each queued op's number, and every op of the gesture hears its answer under the one group", () => {
    const sent: { op: ClientOp; opts: Record<string, unknown> | undefined }[] = [];
    const actions = { dispatch: (op: ClientOp, opts?: Record<string, unknown>) => (sent.push({ op, opts }), sent.length + 40), newId: () => "g1" };
    const onAnswer = () => {};
    assert.deepEqual(sendHpEntry(actions, [target("a"), target("b")], { kind: "damage", amount: 6 }, false, { onAnswer, quiet: true }), [41, 42]);
    assert.deepEqual(sent.map((s) => s.opts), [
      { group: "g1", onAnswer, quiet: true },
      { group: "g1", onAnswer, quiet: true },
    ]);
    // One creature is one op with no group, and an entry with no answer passes nothing new.
    sent.length = 0;
    assert.deepEqual(sendHpEntry(actions, [target("a")], { kind: "damage", amount: 6 }, false, { onAnswer }), [41]);
    assert.deepEqual(sent[0]!.opts, { onAnswer });
    sent.length = 0;
    sendHpEntry(actions, [target("a")], { kind: "damage", amount: 6 }, false);
    assert.equal(sent[0]!.opts, undefined);
  });

  test("an op the store would not queue is left out of the numbers", () => {
    const actions = { dispatch: () => null, newId: () => "g" };
    assert.deepEqual(sendHpEntry(actions, [target("a")], { kind: "damage", amount: 6 }, false, { onAnswer() {} }), []);
  });
});
