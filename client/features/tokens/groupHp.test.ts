import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { changedFor } from "#shared/changedFor.ts";
import { clientOpSchema } from "#shared/protocol.ts";
import { applyOp } from "#shared/reducer.ts";
import { actor, character, customMonster, DM, P1, room, token } from "#shared/testutil.ts";
import type { RoomState, Viewer } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import type { ClientOp, HpChange } from "#shared/protocol.ts";
import { deadHealLine, deadLines, entryOperation, entryRefusal, groupAccess, groupNotes, hpOps, hpReach, hpTargets, sendHpEntry, unchangedWords, type EntryOperation, type HpAnswer, type HpAnswers, type HpTarget } from "./groupHp.ts";
import { hpLeftAsItWas } from "../../state/hpAnswer.ts";
import type { OnAnswer } from "../../state/types.ts";
import { parseHpInput, typedMode, type HpMode } from "./hpInput.ts";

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

  test("a phone's strip says every reason in its one line, with names while there is one for each, and the notes say them whole (HP-STRIP-TWO-REASONS)", () => {
    const [mine, jess, web] = [target("Ana"), target("Jess", { access: "none" }), target("Web", { hpLess: true })];
    assert.deepEqual(groupNotes([mine, jess, web]), { notes: ["Leaves out Jess: you cannot change their HP.", "Leaves out Web: no HP."], brief: "Leaves out Jess (not yours) and Web (no HP)." });
    assert.equal(groupNotes([mine, jess, target("Bo", { access: "none" }), web]).brief, "Leaves out 2 not yours and 1 with no HP.");
    assert.equal(groupNotes([mine, jess, target("Bo", { access: "none" })]).brief, "Leaves out Jess, Bo: you cannot change their HP.", "one reason reads as it did");
    const goblin = target("Goblin", { access: "relative" });
    assert.equal(groupNotes([mine, goblin]).brief, "Damage and healing only, since some of them are not yours.");
    assert.equal(groupNotes([mine, goblin, web]).brief, "Leaves out Web (no HP). Damage and healing only.");
    assert.equal(groupNotes([mine, goblin, jess, web]).brief, "Leaves out Jess (not yours) and Web (no HP). Damage and healing only.");
    assert.deepEqual(groupNotes([mine, target("Bo")]), { notes: [], brief: null });
  });

  test("a creature with no HP gets no change and decides nothing for the others", () => {
    const hex = target("hex", { hpLess: true });
    for (const change of [{ kind: "damage", amount: 8 }, { kind: "heal", amount: 8 }, { kind: "temp", amount: 8 }, { kind: "set", cur: 8 }] as const) {
      assert.deepEqual(hpOps([target("a"), hex], change, false).map((o) => (o.t === "actor.hp" ? o.target : null)), [{ tokenId: "a" }], change.kind);
      assert.deepEqual(hpOps([hex], change, false), [], `${change.kind}, alone`);
    }
    assert.equal(groupAccess([hex]), "none");
    assert.equal(groupAccess([target("a", { access: "none" }), hex]), "none");
    assert.equal(groupAccess([target("a", { access: "relative" }), hex]), "relative");
    assert.equal(groupAccess([target("a"), { ...hex, access: "relative" }]), "all");
    // One token of a character may be an effect while another one is the character itself.
    assert.deepEqual(hpReach([target("hex", { hpLess: true, holder: "character:c" }), target("pc", { holder: "character:c" })]).map((t) => t.name), ["pc"]);
  });

  test("an effect's own HP and life underneath, and a maximum of 0, count for nothing", () => {
    const effect = { kind: "object" as const, companion: { of: "a", turn: "shared" as const }, ownerIds: [P1.memberId] };
    const tokens = [
      token("dying", { ...effect, actor: { inline: actor({ hp: { cur: 0, max: 20, temp: 0 }, life: "dying" }) } }),
      token("dead", { ...effect, actor: { inline: actor({ hp: { cur: 0, max: 20, temp: 0 }, life: "dead" }) } }),
      token("nil", { ownerIds: [P1.memberId], actor: { inline: actor({ hp: { cur: 0, max: 0, temp: 0 }, life: "dead" }) } }),
    ];
    for (const who of [DM, P1]) {
      const targets = hpTargets(tokens, { role: who.role, memberId: who.memberId, characters: {}, playersApplyDamage: true, labels: new Map() });
      assert.deepEqual(targets.map((t) => [t.hpLess, t.atZero, t.dead]), [[true, false, false], [true, false, false], [true, false, false]], who.role);
      assert.equal(groupAccess(targets), "none", who.role);
      assert.deepEqual(hpOps(targets, { kind: "damage", amount: 5 }, true), [], who.role);
    }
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
  /** What a DM's entry holds, as HpEntry asks, with this way picked for a number that says none itself. */
  const op = (text: string, picked: HpMode = "damage", access: "all" | "relative" = "all"): EntryOperation => {
    const way = typedMode(text) ?? picked;
    return entryOperation(access, way, text.trim() ? parseHpInput(text, way) : null);
  };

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
    assert.deepEqual(deadLines([thorn], op("=4"), on), ["Brings back 1 dead creature with 4 HP."]);
    assert.deepEqual(deadLines([thorn], op("=0"), on), [], "a set of 0 brings nobody back");
    const small = (id: string, max: number) => target(id, { dead: true, max });
    assert.deepEqual(deadLines([small("a", 7)], op("=12"), on), ["Brings back 1 dead creature with 7 HP."], "never more than its maximum");
    assert.deepEqual(deadLines([small("a", 7), small("b", 20)], op("=5"), on), ["Brings back 2 dead creatures with 5 HP each."]);
    assert.deepEqual(deadLines([small("a", 7), small("b", 20), target("c")], op("=12"), on), ["Brings back 2 dead creatures with up to 12 HP each."]);
    assert.deepEqual(deadLines([thorn], op("="), on), [], "a set says nothing until its HP is typed");
  });

  test("the lines follow what will be sent: the sign while one stands, and else the way that is picked", () => {
    assert.deepEqual(deadLines([thorn], op("+5"), on), ["Brings back 1 dead creature."]);
    for (const text of ["-7", "7", "7 fire", ""]) {
      assert.deepEqual(deadLines([thorn], op(text), on), [], `${text}: damage adds no line`);
      assert.deepEqual(deadLines([thorn], op(text), off), [], `${text}: with the setting off neither`);
    }
    assert.deepEqual(deadLines([thorn], op("-7", "heal"), on), [], "a sign wins over the pick");
    assert.deepEqual(deadLines([thorn], op("t5"), off), [], "temporary HP adds no line");
    assert.deepEqual(deadLines([thorn], op("5", "temp"), off), []);
    assert.deepEqual(deadLines([thorn], op("", "heal"), on), ["Brings back 1 dead creature."], "a pick of Heal says it before the number");
    assert.deepEqual(deadLines([thorn], op("", "heal"), off), ["Healing does nothing while Thorn is dead. Revive Thorn first."]);
    assert.deepEqual(deadLines([thorn], op("5", "set"), on), ["Brings back 1 dead creature with 5 HP."]);
    assert.deepEqual(deadLines([thorn], op("0", "set"), on), [], "a set of 0 brings nobody back");
    assert.deepEqual(deadLines([target("z", { dead: true, max: 0 })], op("5", "heal"), on), []);
  });

  test("the count leaves out a maximum of 0 and counts an unknown maximum", () => {
    assert.deepEqual(deadLines([target("z", { dead: true, max: 0 })], op("5", "heal"), on), []);
    assert.deepEqual(deadLines([target("u", { dead: true, max: undefined })], op("5", "heal"), on), ["Brings back 1 dead creature."]);
    assert.deepEqual(deadLines([target("z", { dead: true, max: 0 }), target("u", { dead: true, max: undefined })], op("=3"), on), ["Brings back 1 dead creature with 3 HP."]);
  });

  test("with healing off, a heal and a set say the dead stay dead, for one target and a group, and only the DM is told to Revive first", () => {
    assert.deepEqual(deadLines([thorn], op("5", "heal"), off), ["Healing does nothing while Thorn is dead. Revive Thorn first."]);
    assert.deepEqual(deadLines([thorn], op("5", "heal"), { revives: false, dm: false }), ["Healing does nothing while Thorn is dead."]);
    assert.deepEqual(deadLines([thorn, target("b", { dead: true }), target("c")], op("5", "heal"), off), ["Healing does nothing to the 2 dead among them."]);
    assert.deepEqual(deadLines([thorn], op("=9"), off), ["Thorn stays dead at the new HP. Only Revive brings Thorn back."]);
    assert.deepEqual(deadLines([thorn, target("b", { dead: true })], op("=9"), off), ["The 2 dead among them stay dead at the new HP. Only Revive brings them back."]);
    assert.deepEqual(deadLines([thorn], op("9", "set"), off), ["Thorn stays dead at the new HP. Only Revive brings Thorn back."]);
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
    assert.deepEqual(deadLines([thorn], op("=12", "damage", "relative"), on), [], "it promises nothing to the dead");
    assert.deepEqual(deadLines([thorn], op("=12", "damage", "relative"), off), [], "no line about a set it cannot send");
    assert.deepEqual(deadLines([thorn], op("=12"), on), ["Brings back 1 dead creature with 12 HP."], "the DM's set does");
  });

  test("under a line that says what healing does for the one creature, the entry says only what a set does", () => {
    const [said, saidOff] = [true, false].map((revives) => ({ revives, dm: false, healingSaid: true }));
    for (const typed of [op("5"), op("5", "heal", "relative"), op("+5"), op("=4")]) assert.deepEqual(deadLines([thorn], typed, said!), []);
    assert.deepEqual(deadLines([thorn], op("5", "heal", "relative"), saidOff!), []);
    assert.deepEqual(deadLines([thorn], op("+5"), saidOff!), []);
    assert.deepEqual(deadLines([thorn], op("5", "set"), saidOff!), ["Thorn stays dead at the new HP."]);
    assert.deepEqual(deadLines([thorn], op("=9"), saidOff!), ["Thorn stays dead at the new HP."]);
  });

  test("a dead creature's bar tells a player who may heal it what healing will do", () => {
    assert.equal(deadHealLine("Bree", true), "Healing brings Bree back.");
    assert.equal(deadHealLine("Bree", false), "Healing does nothing while Bree is dead. Only the DM's Revive brings Bree back.");
  });
});

describe("hpOps cites the roll a chip filled the amount from (docs/design/design-v1-damage-source.md 3.5)", () => {
  const CITED = { line: "9:0", landed: (holder: string) => (holder === "token:b" ? ["12:0"] : []) };

  test("damage and healing carry it with the landings they were told of, Temporary HP and Set never do", () => {
    const roll = (change: Parameters<typeof hpOps>[1]) => hpOps([target("a")], change, false, CITED).map((o) => (o.t === "actor.hp" ? [o.roll, o.landed] : null));
    assert.deepEqual(roll({ kind: "damage", amount: 7 }), [["9:0", []]]);
    assert.deepEqual(roll({ kind: "heal", amount: 7 }), [["9:0", []]]);
    assert.deepEqual(roll({ kind: "temp", amount: 7 }), [[undefined, undefined]]);
    assert.deepEqual(roll({ kind: "set", cur: 7 }), [[undefined, undefined]]);
    assert.equal("roll" in hpOps([target("a")], { kind: "damage", amount: 7 }, false)[0]!, false, "a typed entry cites nothing");
  });

  test("sendHpEntry passes it to every op of the gesture", () => {
    const sent: ClientOp[] = [];
    sendHpEntry({ dispatch: (op: ClientOp) => sent.push(op), newId: () => "g" }, [target("a"), target("b")], { kind: "damage", amount: 7 }, false, { roll: CITED });
    assert.deepEqual(sent.map((op) => clientOpSchema.parse(op)).map((op) => (op.t === "actor.hp" ? [op.roll, op.landed] : null)), [["9:0", []], ["9:0", ["12:0"]]], "each creature its own");
  });
});

describe("sendHpEntry's numbers", () => {
  test("it returns each queued op's number, and the ops of the gesture share one group", () => {
    const sent: { op: ClientOp; opts: Record<string, unknown> | undefined }[] = [];
    const actions = { dispatch: (op: ClientOp, opts?: Record<string, unknown>) => (sent.push({ op, opts }), sent.length + 40), newId: () => "g1" };
    assert.deepEqual(sendHpEntry(actions, [target("a"), target("b")], { kind: "damage", amount: 6 }, false), [41, 42]);
    assert.deepEqual(sent.map((s) => s.opts?.group), ["g1", "g1"]);
    // One creature is one op with no group.
    sent.length = 0;
    sendHpEntry(actions, [target("a")], { kind: "damage", amount: 6 }, false);
    assert.equal("group" in sent[0]!.opts!, false);
  });

  test("an op the store would not queue is left out of the numbers", () => {
    const actions = { dispatch: () => null, newId: () => "g" };
    assert.deepEqual(sendHpEntry(actions, [target("a")], { kind: "damage", amount: 6 }, false, { done: () => assert.fail() }), []);
  });

  test("the answers come once, when the last one is in, by creature, and one the store would not queue counts as refused", () => {
    const sent: OnAnswer[] = [];
    const actions: Parameters<typeof sendHpEntry>[0] = { dispatch: (op, opts) => (op.t === "actor.hp" && "tokenId" in op.target && op.target.tokenId === "b" ? null : sent.push(opts!.onAnswer!)), newId: () => "g" };
    const heard: HpAnswers[] = [];
    sendHpEntry(actions, [target("a"), target("none", { access: "none" }), target("b"), target("c")], { kind: "damage", amount: 6 }, false, { done: (answers) => heard.push(answers) });
    sent[1]!("unknown");
    assert.equal(heard.length, 0);
    sent[0]!("taken");
    assert.deepEqual(heard.map((answers) => Object.fromEntries([...answers].map(([holder, { answer }]) => [holder, answer]))), [{ "token:a": "taken", "token:b": "refused", "token:c": "unknown" }]);
  });
});

/** What a player's page reads off its copies before and after the frame that answers its HP change (client/state/hpAnswer.ts). */
function readOff(op: ClientOp, before: RoomState, after: RoomState, by: Viewer): boolean {
  const copy = (state: RoomState) => projectState(state, by, { sceneId: "s1" });
  return op.t === "actor.hp" && hpLeftAsItWas(op.target, copy(before), copy(after), [], [op.target]);
}

describe("an entry that changes nobody says so (HEAL-FULL-UNDO)", () => {
  const state = room({
    tokens: {
      full: token("full", { actor: { inline: actor() } }),
      temp: token("temp", { actor: { inline: actor({ hp: { cur: 20, max: 20, temp: 5 } }) } }),
      hurt: token("hurt", { actor: { inline: actor({ hp: { cur: 12, max: 20, temp: 0 } }) } }),
      dead: token("dead", { actor: { inline: actor({ hp: { cur: 0, max: 20, temp: 0 }, life: "dead" }) } }),
      risen: token("risen", { actor: { inline: actor({ hp: { cur: 20, max: 20, temp: 0 }, life: "dead" }) } }),
      shaped: token("shaped", { actor: { inline: actor({ hp: { cur: 20, max: 20, temp: 5 }, unshaped: { shapeTemp: 5 } as never }) } }),
      hidden: token("hidden", { actor: { inline: { ...actor(), hp: undefined } as never } }),
    },
  });
  const hp = (id: string, change: HpChange): ClientOp => ({ t: "actor.hp", target: { tokenId: id }, change });
  /** What the entry of `by` says of `text` sent to these, once the room has taken `meanwhile` from somebody else and then its own ops, in their copy of the room. For a player the room holds these alone, as P1's. */
  const said = (ids: readonly string[], text: string, opts: { revives?: boolean; meanwhile?: ClientOp[]; after?: ClientOp[]; by?: Viewer } = {}) => {
    const parsed = parseHpInput(text, "damage");
    assert.ok(parsed.ok);
    const { by = DM } = opts;
    let now: RoomState = { ...state, meta: { ...state.meta, settings: { ...state.meta.settings, healRevives: opts.revives ?? true } } };
    if (by.role === "player") now = { ...now, tokens: Object.fromEntries(ids.map((id) => [id, { ...now.tokens[id]!, ownerIds: [P1.memberId] }])) };
    let seq = 0;
    const take = (op: ClientOp): HpAnswer => {
      const done = applyOp(now, op, DM, { seq: ++seq, at: new Date(0).toISOString() });
      assert.ok(done.ok);
      const idle = (by.role === "dm" ? !changedFor(op, now, done.state, done.touched) : readOff(op, now, done.state, by)) ? true : undefined;
      now = done.state;
      return { answer: "taken", idle };
    };
    opts.meanwhile?.forEach(take);
    // One with no HP in this copy takes no op here, as if the room had left it as it was.
    const answers = new Map(ids.map((id) => [`token:${id}`, id === "hidden" ? { answer: "taken", idle: true } satisfies HpAnswer : take(hp(id, parsed.change))]));
    opts.after?.forEach(take);
    return unchangedWords(ids.map((id) => target(id)), parsed.change, answers, by.role === "dm" ? now : (projectState(now, by, { sceneId: "s1" }) as unknown as RoomState));
  };

  test("healing at full HP, a set to the HP it has, and the Temporary HP it has", () => {
    assert.equal(said(["full"], "+5"), "Nothing changed: full was at full HP.");
    assert.equal(said(["full", "temp"], "+5"), "Nothing changed: each of them was at full HP.");
    assert.equal(said(["hurt"], "=12"), "Nothing changed: hurt had that HP already.");
    assert.equal(said(["full", "temp"], "=25"), "Nothing changed: each of them had that HP already.");
    assert.equal(said(["temp"], "t5"), "Nothing changed: temp had that Temporary HP already.");
  });

  test("a dead one that healing does not bring back", () => {
    assert.equal(said(["dead"], "+5", { revives: false }), "Nothing changed: dead is dead.");
    assert.equal(said(["dead", "full"], "+5", { revives: false }), "Nothing changed: healing did nothing for any of them.");
    assert.equal(said(["dead"], "+5"), null);
    assert.equal(said(["risen"], "+5"), null, "dead at full HP, which healing brings back");
  });

  test("nothing once one of them changes, for damage, and where this viewer lacks the HP", () => {
    assert.equal(said(["full", "hurt"], "+5"), null);
    assert.equal(said(["hurt"], "=13"), null);
    assert.equal(said(["temp"], "t4"), null);
    assert.equal(said(["shaped"], "t5"), null, "the pool is the druid's own now, which Undo takes back");
    assert.equal(said(["full"], "-5"), null);
    assert.equal(said(["dead"], "-5"), null, "damage never says it");
    assert.equal(said(["hidden"], "+5"), null);
    assert.equal(said(["full", "hidden"], "+5"), null);
  });

  test("nothing where somebody else changed a creature before the room took the entry, though the page still showed it at full HP (A-HP-01)", () => {
    const hurt = hp("full", { kind: "damage", amount: 8 });
    assert.equal(said(["full"], "+5", { meanwhile: [hurt] }), null, "healed from 12 to 17");
    assert.equal(said(["full"], "+9", { meanwhile: [hurt] }), null, "healed from 12 back to 20, as it stood at the press");
    assert.equal(said(["full", "temp"], "+9", { meanwhile: [hurt] }), null, "one of two");
    assert.equal(said(["full"], "+5", { meanwhile: [hp("temp", { kind: "damage", amount: 8 })] }), "Nothing changed: full was at full HP.", "another creature's change is no matter");
  });

  test("nor where the room no longer shows why, as somebody else changed the creature right after", () => {
    assert.equal(said(["full"], "+5", { after: [hp("full", { kind: "damage", amount: 8 })] }), null);
    assert.equal(said(["hurt"], "=12", { after: [hp("hurt", { kind: "heal", amount: 8 })] }), null);
    assert.equal(said(["temp"], "t5", { after: [hp("temp", { kind: "damage", amount: 1 })] }), null);
  });

  test("a player who reads the HP hears it as the DM does, and one who reads only how it is doing hears nothing", () => {
    assert.equal(said(["full"], "+5", { by: P1 }), "Nothing changed: full was at full HP.");
    assert.equal(said(["full"], "+5", { by: { memberId: "p2", role: "player" } }), null);
  });

  test("a player hears the same of a creature with HP of its own and of one a character plays whom they are not told of (A123-01)", () => {
    for (const played of [false, true]) {
      const its = (cur: number) => actor({ hp: { cur, max: 20, temp: 0 } });
      const words = (cur: number) => {
        const before = room({ tokens: { ranger: token("ranger", { name: "Ranger", hpVisibility: "exact", actor: played ? { ref: "spy" } : { inline: its(cur) } }) }, ...(played ? { characters: { spy: character("spy", { name: "Korvath", ownerIds: [], actor: its(cur) }) } } : {}) });
        const op = hp("ranger", { kind: "heal", amount: 1 });
        const done = applyOp(before, op, P1, { seq: 1, at: new Date(0).toISOString() });
        assert.ok(done.ok);
        const held = projectState(done.state, P1, { sceneId: "s1" }) as unknown as RoomState;
        assert.ok("inline" in held.tokens.ranger!.actor && held.characters.spy === undefined, "the case under test: nothing names the character");
        const answer: HpAnswer = { answer: "taken", ...(readOff(op, before, done.state, P1) ? { idle: true as const } : {}) };
        return unchangedWords([target("ranger", { name: "Ranger" })], { kind: "heal", amount: 1 }, new Map([["token:ranger", answer]]), held);
      };
      assert.deepEqual([words(19), words(20)], [null, "Nothing changed: Ranger was at full HP."], played ? "played" : "its own");
    }
  });

  test("a player's healing that made up for a DM's damage in the same moment is no such case, though their page showed the same HP before and after (A-HP-R2-01)", () => {
    assert.equal(said(["hurt"], "+5", { by: P1, meanwhile: [hp("hurt", { kind: "damage", amount: 5 })] }), null, "12, then 7, then 12");
    assert.equal(said(["full"], "+5", { by: P1, meanwhile: [hp("full", { kind: "damage", amount: 5 })] }), null, "20, then 15, then 20");
    assert.equal(said(["full"], "+5", { by: P1, meanwhile: [hp("full", { kind: "temp", amount: 5 })] }), "Nothing changed: full was at full HP.", "a change beside it that left the healing nothing to do");
  });
});
