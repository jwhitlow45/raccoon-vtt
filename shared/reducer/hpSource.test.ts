import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { resolveDiceOp } from "../dice/resolve.ts";
import { HP_SOURCE_OP_VERSION } from "../migrate.ts";
import { LIMITS, serializedBytes, sourceBytes, sourceRefs, utf8Bytes } from "../limits.ts";
import type { LogEntry, RoomState, Viewer } from "../model.ts";
import type { ActorTarget, Op } from "../protocol.ts";
import { hpUndoRestore } from "./hpUndo.ts";
import { hpLinesOf, named, P3, SourceTable, sourceOf, sourceTable } from "../sourceTestutil.ts";
import { actor, customMonster, DM, P1, P2, member, token } from "../testutil.ts";

/**
 * What an HP change records of where it came from (docs/design/design-v1-damage-source.md
 * 3.3): who applied it, and for a cited roll the creatures its lines named
 * as the citer read them, or its roller, or a group save's acting
 * creature. Each case reads the stored line, the DM's view.
 */

const SK1 = { tokenId: "sk1" };
const SK2 = { tokenId: "sk2" };
const SHADOW = { tokenId: "shadow" };
const MORGAN = { characterId: "morgan-c" };
const damage = (amount: number) => ({ kind: "damage", amount }) as const;
const heal = (amount: number) => ({ kind: "heal", amount }) as const;

/** The one stored HP line an op wrote as the DM holds it. */
function stored(lines: LogEntry[]): LogEntry {
  assert.equal(lines.length >= 1, true, "the change wrote an HP line");
  return lines[0]!;
}

describe("who applied it (A4 S1)", () => {
  test("a change typed by hand holds who applied it, the DM's marked so, and nothing else", () => {
    const t = new SourceTable();
    assert.deepEqual(sourceOf(stored(t.hp(DM, { tokenId: "g1" }, damage(7)))), { by: "dm1", dm: true });
    assert.deepEqual(sourceOf(stored(t.hp(P2, { characterId: "morgan-c" }, damage(3)))), { by: "p2" });
  });

  test("Temporary HP and Set name only who applied it, even when sent with a roll", () => {
    const t = new SourceTable();
    const roll = t.roll(DM, "all", [{ formula: "1d8", creature: SK1 }]);
    assert.deepEqual(sourceOf(stored(t.hp(DM, MORGAN, { kind: "temp", amount: 5 }, roll))), { by: "dm1", dm: true });
    assert.deepEqual(sourceOf(stored(t.hp(DM, MORGAN, { kind: "set", cur: 15 }, roll))), { by: "dm1", dm: true });
  });

  test("an op stored before change format 72 records none, a roll cited or not", () => {
    const t = new SourceTable(sourceTable(), HP_SOURCE_OP_VERSION - 1);
    const roll = t.roll(DM, "dm", [{ formula: "1d8", creature: SK1 }]);
    const line = stored(t.hp(DM, MORGAN, damage(9), roll));
    assert.equal(line.data?.type === "hp" && "source" in line.data, false);
    assert.equal(line.parts, undefined);
  });
});

describe("a DM's citation (3.3)", () => {
  test("a secret roll for two skeletons in sight records both in roll order, as rolled", () => {
    const t = new SourceTable();
    const roll = t.roll(DM, "dm", [{ formula: "1d8", creature: SK2 }, { formula: "1d8", creature: SK1 }, { formula: "1d8", creature: SK2 }]);
    assert.deepEqual(sourceOf(stored(t.hp(DM, MORGAN, damage(9), roll))), { by: "dm1", dm: true, rolled: true, creatures: [SK2, SK1] });
  });

  test("a hidden creature is recorded for the DM, who reads the stored first two", () => {
    const t = new SourceTable();
    const roll = t.roll(DM, "dm", [{ formula: "1d8", creature: SHADOW }]);
    const source = sourceOf(stored(t.hp(DM, MORGAN, damage(9), roll)));
    assert.deepEqual(named(source), ["shadow"]);
    assert.equal(source?.rolled, true);
  });

  test("the cited line's whole batch counts, in line order then roll order, and another batch does not", () => {
    const t = new SourceTable();
    const first = t.roll(DM, "dm", [{ formula: "1d8", creature: SK1 }], { batch: "BatchOfTwoLinesA" });
    t.roll(DM, "dm", [{ formula: "1d8", creature: SHADOW }], { batch: "BatchOfTwoLinesA" });
    t.roll(DM, "dm", [{ formula: "1d8", creature: SK2 }], { batch: "SomeOtherBatch12" });
    assert.deepEqual(named(sourceOf(stored(t.hp(DM, MORGAN, damage(8), first)))), ["sk1", "shadow"]);
  });

  test("five goblins: the stored source keeps the first two and counts the rest", () => {
    const t = new SourceTable();
    const roll = t.roll(DM, "dm", ["g1", "g2", "g3", "g4", "g5"].map((id) => ({ formula: "1d6", creature: { tokenId: id } })));
    const source = sourceOf(stored(t.hp(DM, MORGAN, damage(20), roll)));
    assert.deepEqual(named(source), ["g1", "g2"]);
    assert.equal(source?.more, 3);
  });

  test("past 999 more creatures the count stops, so the stored source keeps its width", () => {
    const state = sourceTable();
    const ids = Array.from({ length: 1_003 }, (_, i) => `rat${i}`);
    for (const id of ids) state.tokens[id] = token(id, { name: "Rat", x: 1, y: 1 });
    const t = new SourceTable(state);
    const roll = t.roll(DM, "dm", ids.map((tokenId) => ({ formula: "1d4", creature: { tokenId } })));
    assert.equal(sourceOf(stored(t.hp(DM, MORGAN, damage(1), roll)))?.more, 999);
  });

  test("a creatureless open roll records its roller, a creature roll beside it its creature", () => {
    const t = new SourceTable();
    const open = t.roll(P1, "all", [{ formula: "1d8+3", label: "slashing" }]);
    assert.deepEqual(sourceOf(stored(t.hp(DM, SK2, damage(9), open))), { by: "dm1", dm: true, rolled: true, roller: "p1" });
    const mixed = t.roll(P1, "all", [{ formula: "1d8" }, { formula: "1d8", creature: { tokenId: "morgan" } }]);
    assert.deepEqual(sourceOf(stored(t.hp(DM, SK2, damage(8), mixed))), { by: "dm1", dm: true, rolled: true, roller: "p1", creatures: [{ tokenId: "morgan" }] });
  });

  test("a secret creatureless roll records no roller: only an open one does", () => {
    const t = new SourceTable();
    const secret = t.roll(DM, "dm", [{ formula: "1d8" }]);
    assert.deepEqual(sourceOf(stored(t.hp(DM, MORGAN, damage(4), secret))), { by: "dm1", dm: true });
  });

  test("a cited roll's creature deleted before Apply records nothing and no roller, and the change applies", () => {
    const t = new SourceTable();
    const roll = t.roll(DM, "dm", [{ formula: "1d8", creature: SK1 }]);
    t.apply({ t: "token.delete", tokenId: "sk1" });
    const line = stored(t.hp(DM, MORGAN, damage(4), roll));
    assert.deepEqual(sourceOf(line), { by: "dm1", dm: true });
    assert.equal(line.data?.type === "hp" && line.data.amount, 4);
  });

  test("a gone line, a guessed id and a line that is no roll record nothing", () => {
    const t = new SourceTable();
    t.apply({ t: "log.chat", text: "hello" });
    for (const id of ["999:0", "1:0", "0:0"]) assert.deepEqual(sourceOf(stored(t.hp(DM, MORGAN, damage(1), id))), { by: "dm1", dm: true }, id);
  });

  test("a creature whose id is wider than ID_BYTES is not recorded: 65 one-byte characters, or 30 escaped ones", () => {
    const wide = "w".repeat(65);
    const escaped = "\u0001".repeat(30);
    assert.ok(utf8Bytes(JSON.stringify(escaped)) > 66 && escaped.length <= 64);
    const state = sourceTable();
    state.tokens[wide] = token(wide, { name: "Wide", x: 2, y: 3 });
    state.tokens[escaped] = token(escaped, { name: "Escaped", x: 3, y: 3 });
    state.tokens.fits = token("fits", { name: "Fits", x: 4, y: 3 });
    const t = new SourceTable(state);
    const roll = t.roll(DM, "all", [wide, escaped, "fits"].map((id) => ({ formula: "1d4", creature: { tokenId: id } })));
    assert.deepEqual(named(sourceOf(stored(t.hp(DM, MORGAN, damage(4), roll)))), ["fits"]);
  });

  test("a defense that takes the whole hit writes its 0 line with the source", () => {
    const state = sourceTable();
    state.monsters.bones = customMonster("bones", { immunities: "Poison" });
    state.tokens.sk2 = token("sk2", { name: "Skeleton", x: 3, y: 2, actor: { inline: actor({ monsterId: "bones", hp: { cur: 13, max: 13, temp: 0 } }) } });
    const t = new SourceTable(state);
    const roll = t.roll(DM, "dm", [{ formula: "1d8", creature: SHADOW }]);
    const lines = t.hp(DM, SK2, { kind: "damage", amount: 5, parts: [{ amount: 5, type: "poison" }] }, roll);
    assert.equal(lines.length, 1);
    assert.equal(lines[0]!.data?.type === "hp" && lines[0]!.data.amount, 0);
    assert.deepEqual(sourceOf(lines[0]), { by: "dm1", dm: true, rolled: true, creatures: [SHADOW] });
  });
});

describe("a player's citation reads only what they hold (3.3, S9)", () => {
  test("an open batch with Skeleton 1's roll and a hidden Shadow's, in one line or a sibling line, records Skeleton 1 alone", () => {
    const one = new SourceTable();
    const line = one.roll(P1, "all", [{ formula: "1d8", creature: SK1 }]);
    // The DM's roll lines are another roller's, so a sibling line of the same batch is the DM's own line of the Shadow.
    const same = new SourceTable();
    const both = same.roll(DM, "all", [{ formula: "1d8", creature: SK1 }, { formula: "1d8", creature: SHADOW }]);
    assert.deepEqual(named(sourceOf(stored(same.hp(P1, MORGAN, damage(8), both)))), ["sk1"]);
    const sibling = new SourceTable();
    const first = sibling.roll(DM, "all", [{ formula: "1d8", creature: SK1 }], { batch: "SharedBatchOfDM1" });
    sibling.roll(DM, "all", [{ formula: "1d8", creature: SHADOW }], { batch: "SharedBatchOfDM1" });
    assert.deepEqual(named(sourceOf(stored(sibling.hp(P1, MORGAN, damage(8), first)))), ["sk1"]);
    assert.deepEqual(named(sourceOf(stored(one.hp(P1, MORGAN, damage(4), line)))), ["sk1"]);
  });

  test("an open line with a hidden creature's roll beside creatureless rolls records the roller, as the line without it", () => {
    const with_ = new SourceTable();
    const mixed = with_.roll(DM, "all", [{ formula: "1d8" }, { formula: "1d8", creature: SHADOW }]);
    const without = new SourceTable();
    const plain = without.roll(DM, "all", [{ formula: "1d8" }]);
    const a = sourceOf(stored(with_.hp(P1, SK1, damage(8), mixed)));
    const b = sourceOf(stored(without.hp(P1, SK1, damage(8), plain)));
    assert.deepEqual(a, { by: "p1", rolled: true, roller: "dm1" });
    assert.deepEqual(a, b);
  });

  test("another's secret roll, a DM line and a guessed id record nothing, and the change applies", () => {
    const t = new SourceTable();
    const secret = t.roll(P2, "dm", [{ formula: "1d8", creature: SK1 }]);
    assert.deepEqual(sourceOf(stored(t.hp(P1, SK1, damage(4), secret))), { by: "p1" });
    // A roll for the Shadow alone is the DM's line, which no player holds.
    const dmLine = t.roll(DM, "all", [{ formula: "1d8", creature: SHADOW }]);
    assert.ok(Number(dmLine.split(":")[1]) >= 500_000 || t.seen(dmLine, P1) === null, "the Shadow's roll is no line P1 holds");
    assert.deepEqual(sourceOf(stored(t.hp(P1, SK1, damage(4), dmLine))), { by: "p1" });
    assert.deepEqual(sourceOf(stored(t.hp(P1, SK1, damage(4), "77:0"))), { by: "p1" });
  });

  test("Use on another's open heal records the healer's creature", () => {
    const t = new SourceTable();
    const cure = t.roll(P2, "all", [{ formula: "1d8+3", label: "Cure Wounds", creature: { tokenId: "thistle" } }]);
    assert.deepEqual(sourceOf(stored(t.hp(P1, MORGAN, heal(9), cure))), { by: "p1", rolled: true, creatures: [{ tokenId: "thistle" }] });
  });

  test("a player citing the DM's open group attack records the same source whether it was compared with an AC or not", () => {
    for (const opVersion of [HP_SOURCE_OP_VERSION, undefined]) {
      const [against, plain] = [15, undefined].map((ac) => {
        const t = new SourceTable(sourceTable(), opVersion);
        const attack = t.roll(DM, "all", [{ formula: "1d20+4", creature: SK1 }, { formula: "1d20+4", creature: SK2 }], { ac });
        return stored(t.hp(P1, MORGAN, damage(5), attack));
      });
      assert.deepEqual(sourceOf(against), { by: "p1", rolled: true, creatures: [SK1, SK2] });
      assert.deepEqual(against, plain, "the whole stored line");
    }
  });

  test("a character recorded without a token is named only for its owners or those who see one of its tokens", () => {
    const state = sourceTable();
    state.characters.mira = { ...state.characters["thistle-c"]!, id: "mira", name: "Mira", ownerIds: ["p2"] };
    const t = new SourceTable(state);
    const roll = t.roll(DM, "all", [{ formula: "1d8", creature: { characterId: "mira" } }]);
    assert.deepEqual(named(sourceOf(stored(t.hp(P2, MORGAN, damage(3), roll)))), ["mira"], "its owner names it");
    assert.deepEqual(named(sourceOf(stored(t.hp(P1, MORGAN, damage(3), roll)))), [], "no token of it in P1's sight");
  });

  test("a kept copy whose DM line left the DM ring still names its creature for its reader", () => {
    const state = sourceTable();
    state.tokens.wolf = token("wolf", { name: "Wolf", x: 5, y: 5, visibility: "dm", ownerIds: ["p1"] });
    const t = new SourceTable(state);
    t.roll(DM, "all", [{ formula: "1d8", creature: { tokenId: "wolf" } }]);
    const copy = t.state.log.find((l) => l.copyOf !== undefined && l.to?.[0] === "p1");
    assert.ok(copy, "the wolf's roll is a party line with P1's copy");
    t.state = { ...t.state, log: t.state.log.filter((l) => l.id !== copy.copyOf) };
    assert.deepEqual(named(sourceOf(stored(t.hp(P1, SK1, damage(4), copy.id)))), ["wolf"]);
    assert.deepEqual(named(sourceOf(stored(t.hp(P2, SK1, damage(4), copy.id)))), [], "another player holds no copy of it");
  });

  test("a player's own secret roll names its creatures in their sight", () => {
    const t = new SourceTable();
    const roll = t.roll(P1, "dm", [{ formula: "1d8", creature: SK1 }, { formula: "1d8", creature: SHADOW }]);
    assert.deepEqual(named(sourceOf(stored(t.hp(P1, SK2, damage(8), roll)))), ["sk1"]);
  });
});

describe("a group save's acting creature (3.3, D-261222-188)", () => {
  let plans = 0;
  const outcome = (extra: Partial<Extract<Op, { t: "actor.outcome" }>>): Op => ({ t: "actor.outcome", plan: `plan-${plans++}`, targets: [{ target: MORGAN, amount: 14 }], ...extra }) as Op;

  test("an outcome's origin is named as sent, never rolled", () => {
    const t = new SourceTable();
    const lines = hpLinesOf(t.apply(outcome({ origin: { tokenId: "sk1" } })).log);
    assert.deepEqual(sourceOf(lines[0]), { by: "dm1", dm: true, creatures: [SK1] });
  });

  test("an origin that does not resolve names nothing, and neither does an outcome without one", () => {
    const t = new SourceTable();
    assert.deepEqual(sourceOf(hpLinesOf(t.apply(outcome({ origin: { tokenId: "gone" } })).log)[0]), { by: "dm1", dm: true });
    assert.deepEqual(sourceOf(hpLinesOf(t.apply(outcome({})).log)[0]), { by: "dm1", dm: true });
  });

  test("an origin wider than ID_BYTES is not recorded", () => {
    const escaped = "\u0001".repeat(30);
    const state = sourceTable();
    state.tokens[escaped] = token(escaped, { name: "Escaped", x: 3, y: 3 });
    const t = new SourceTable(state);
    assert.deepEqual(sourceOf(hpLinesOf(t.apply(outcome({ origin: { tokenId: escaped } })).log)[0]), { by: "dm1", dm: true });
  });

  test("a player's ask names its caster when the outcome sends no origin, read before the ask closes", () => {
    const state = sourceTable();
    state.casts = { ask1: { id: "ask1", rev: 0, by: "p2", caster: "thistle", sceneId: "s1", spell: "Burning Hands", at: "2026-10-12T20:00:00.000Z" } };
    const t = new SourceTable(state);
    const applied = t.apply(outcome({ cast: "ask1" }));
    assert.deepEqual(sourceOf(hpLinesOf(applied.log)[0]), { by: "dm1", dm: true, creatures: [{ tokenId: "thistle" }] });
    assert.equal(t.state.casts.ask1, undefined, "the ask closed");
  });

  test("an origin deleted since falls back to the ask's caster", () => {
    const state = sourceTable();
    state.casts = { ask1: { id: "ask1", rev: 0, by: "p2", caster: "thistle", sceneId: "s1", spell: "Burning Hands", at: "2026-10-12T20:00:00.000Z" } };
    const applied = new SourceTable(state).apply(outcome({ cast: "ask1", origin: { tokenId: "gone" } }));
    assert.deepEqual(sourceOf(hpLinesOf(applied.log)[0]), { by: "dm1", dm: true, creatures: [{ tokenId: "thistle" }] });
  });

  test("actor.damageMany holds who applied it", () => {
    const t = new SourceTable();
    const lines = hpLinesOf(t.apply({ t: "actor.damageMany", hits: [{ target: MORGAN, amount: 7 }, { target: { tokenId: "g1" }, amount: 3 }] }).log);
    assert.equal(lines.length, 2);
    for (const line of lines) assert.deepEqual(sourceOf(line), { by: "dm1", dm: true });
  });
});

describe("lines no one applied carry no source (A6 U1, U3, D-261222-186)", () => {
  test("a take-back from the Log writes its line as today", () => {
    const t = new SourceTable();
    const roll = t.roll(DM, "dm", [{ formula: "1d8", creature: SK1 }]);
    const [line] = t.hp(DM, MORGAN, damage(9), roll);
    const built = hpUndoRestore(t.state, line!.id);
    assert.ok(built.ok);
    const back = hpLinesOf(t.apply({ t: "sys.restore", entries: built.entries, from: "undo", deps: true, undid: line!.id } as Op).log);
    assert.equal(back.length, 1);
    assert.equal(back[0]!.data?.type === "hp" && back[0]!.data.back, true);
    assert.equal(sourceOf(back[0]), undefined);
  });

  test("a Hit Point Die's heal holds who spent it, typed or rolled, and an op stored before change format 72 none", () => {
    const table = (opVersion?: number) => {
      const state = sourceTable();
      Object.assign(state.characters["morgan-c"]!, { classes: [{ id: "fighter", level: 5 }], level: 5 });
      state.characters["morgan-c"]!.actor.hp = { cur: 5, max: 24, temp: 0 };
      return new SourceTable(state, opVersion);
    };
    const typed = { t: "actor.use", target: MORGAN, use: { kind: "hitDie", die: 10, heal: 3 } } as Op;
    const t = table();
    assert.deepEqual(sourceOf(hpLinesOf(t.apply(typed, P1).log)[0]), { by: "p1" });
    const rolled = resolveDiceOp({ t: "actor.hitDieRoll", tag: "h1", target: MORGAN, die: 10 } as never, t.state, { draw: () => 4, batch: "AbCdEfGhIjKlMnOp" });
    assert.ok(rolled.ok);
    assert.deepEqual(sourceOf(hpLinesOf(t.apply(rolled.op as Op, DM).log)[0]), { by: "dm1", dm: true });
    const old = hpLinesOf(table(HP_SOURCE_OP_VERSION - 1).apply(typed, P1).log);
    assert.equal(old.length, 1);
    assert.equal(old[0]!.data?.type === "hp" && "source" in old[0]!.data, false);
  });

  /** The one HP line a natural 20 for `target` wrote, Morgan and the first goblin both dying. */
  const natural20 = (target: ActorTarget, who: Viewer, opVersion?: number, change: (state: RoomState) => void = () => {}): LogEntry => {
    const state = sourceTable();
    const dying = { hp: { cur: 0, max: 24, temp: 0 }, life: "dying" } as const;
    Object.assign(state.characters["morgan-c"]!.actor, dying);
    state.tokens.g1 = token("g1", { name: "Goblin", x: 2, y: 8, actor: { inline: actor(dying) } });
    change(state);
    const t = new SourceTable(state, opVersion);
    const resolved = resolveDiceOp({ t: "actor.deathRoll", tag: "d1", target } as never, t.state, { draw: () => 20, batch: "AbCdEfGhIjKlMnOp" });
    assert.ok(resolved.ok);
    const lines = hpLinesOf(t.apply(resolved.op as Op, who).log);
    assert.equal(lines.length, 1);
    return lines[0]!;
  };

  test("an open natural 20 whose roll names the creature as its HP line does writes no source: whoever reads the heal reads the roll", () => {
    assert.equal(sourceOf(natural20(MORGAN, P1)), undefined);
    assert.equal(sourceOf(natural20(MORGAN, DM)), undefined);
    const own = (state: RoomState) => void (state.tokens.g1 = { ...state.tokens.g1!, ownerIds: ["p1"] });
    assert.equal(sourceOf(natural20({ tokenId: "g1" }, P1, undefined, own)), undefined);
  });

  test("a natural 20 rolled in secret, or for a character by its token, says who applied it", () => {
    assert.deepEqual(sourceOf(natural20({ tokenId: "g1" }, DM)), { by: "dm1", dm: true });
    assert.deepEqual(sourceOf(natural20({ tokenId: "morgan" }, P1)), { by: "p1" });
    const line = natural20({ tokenId: "g1" }, DM, HP_SOURCE_OP_VERSION - 1);
    assert.equal(line.data?.type === "hp" && "source" in line.data, false, "an op stored before change format 72 writes none");
  });

  test("a rest writes no HP line: its own line says what it healed", () => {
    const state = sourceTable();
    state.characters["morgan-c"]!.actor.hp = { cur: 3, max: 24, temp: 0 };
    for (const op of [{ t: "actor.rest", target: MORGAN, kind: "short", heal: 5 }, { t: "actor.rest", target: MORGAN, kind: "long" }] as Op[]) {
      const { log } = new SourceTable(state).apply(op);
      assert.deepEqual([hpLinesOf(log).length, log[0]?.data?.type], [0, "rest"]);
    }
  });

  test("Regeneration's heal says who applied it, and an op stored before change format 72 none", () => {
    const line = (opVersion?: number) => {
      const state = sourceTable();
      state.tokens.g1 = token("g1", { name: "Troll", x: 2, y: 8, actor: { inline: actor({ hp: { cur: 5, max: 24, temp: 0 } }) } });
      const t = new SourceTable(state, opVersion);
      t.apply({ t: "encounter.start", entries: [{ id: "e1", tokenId: "g1", value: 12 }] } as Op);
      t.apply({ t: "encounter.next" } as Op);
      const holder = t.state.tokens.g1!.actor as { inline: { turnRecord?: { id: number } } };
      return hpLinesOf(t.apply({ t: "actor.use", target: { tokenId: "g1" }, use: { kind: "regenerate", key: "traits:regeneration", amount: 9, record: holder.inline.turnRecord!.id } } as Op).log)[0]!;
    };
    assert.deepEqual(sourceOf(line()), { by: "dm1", dm: true });
    const old = line(HP_SOURCE_OP_VERSION - 1);
    assert.equal(old.data?.type === "hp" && "source" in old.data, false);
  });

  test("HP edited with the rest of a token or a character says who set it, and an op stored before change format 72 none", () => {
    for (const op of [{ t: "token.update", tokenId: "g1", patch: { actor: { hp: { cur: 3 } } } }, { t: "character.update", characterId: "morgan-c", patch: { actor: { hp: { cur: 3 } } } }] as Op[]) {
      assert.deepEqual(sourceOf(hpLinesOf(new SourceTable().apply(op).log)[0]), { by: "dm1", dm: true }, op.t);
      const old = hpLinesOf(new SourceTable(sourceTable(), HP_SOURCE_OP_VERSION - 1).apply(op).log)[0]!;
      assert.equal(old.data?.type === "hp" && "source" in old.data, false, op.t);
    }
  });
});

describe("the stored source within the roster's bound (3.7)", () => {
  test("50 members, each player's first two their own: every view kept, the source within sourceBytes(50)", () => {
    const state = sourceTable();
    const players = Array.from({ length: LIMITS.membersPerRoom - 1 }, (_, i) => `q${String(i).padStart(2, "0")}`);
    state.members = { dm1: member("dm1", "dm"), ...Object.fromEntries(players.map((id) => [id, member(id)])) };
    for (const id of players) for (const k of [0, 1]) state.tokens[`${id}-${k}`] = token(`${id}-${k}`, { name: "Familiar", x: 1, y: 1, visibility: "dm", ownerIds: [id] });
    const t = new SourceTable(state);
    // The DM's first two are hidden from every player, and each player sees only their own two.
    t.state.tokens.h1 = token("h1", { name: "Hidden", visibility: "dm" });
    t.state.tokens.h2 = token("h2", { name: "Hidden", visibility: "dm" });
    const refs = ["h1", "h2", ...players.flatMap((id) => [`${id}-0`, `${id}-1`])];
    let first = "";
    for (let i = 0; i < refs.length; i += 20) {
      const id = t.roll(DM, "all", refs.slice(i, i + 20).map((tokenId) => ({ formula: "1d4", creature: { tokenId } })), { batch: "FiftyMembersRoll" });
      first ||= id;
    }
    const [line] = t.hp(DM, { tokenId: "g1" }, damage(1), first);
    const source = sourceOf(line)!;
    assert.equal(source.creatures?.length, 2 + 2 * players.length);
    assert.ok(source.creatures!.length <= sourceRefs(Object.keys(t.state.members).length));
    assert.equal(Object.keys(line!.parts?.source ?? {}).length, players.length + 1, "any player's entry and one for each player");
    assert.ok(serializedBytes(source) + 10 <= sourceBytes(Object.keys(t.state.members).length), "the stored source within its width");
    for (const id of players.slice(0, 3)) {
      const seen = t.seen(line!.id, { memberId: id, role: "player" } as Viewer);
      assert.deepEqual(named(sourceOf(seen)), [`${id}-0`, `${id}-1`], id);
    }
  });
});

describe("a member leaves (3.4, D-261222-276)", () => {
  test("the only member whose view named two creatures takes their view and those creatures off the kept lines, the rest renumbered", () => {
    const state = sourceTable();
    state.members.p3 = member("p3");
    state.tokens.wolf = token("wolf", { name: "Wolf", x: 5, y: 5, visibility: "dm", ownerIds: ["p2"] });
    state.tokens.bat = token("bat", { name: "Bat", x: 5, y: 6, visibility: "dm", ownerIds: ["p2"] });
    state.tokens.owl = token("owl", { name: "Owl", x: 5, y: 7, visibility: "dm", ownerIds: ["p3"] });
    const t = new SourceTable(state);
    // The DM's pair is the Shadow and the wolf. P2 alone names the bat, beside the wolf, and P3 the skeleton and the owl.
    const roll = t.roll(DM, "all", ["shadow", "wolf", "bat", "sk1", "owl"].map((tokenId) => ({ formula: "1d4", creature: { tokenId } })));
    const [line] = t.hp(DM, { tokenId: "g1" }, damage(2), roll);
    assert.deepEqual(named(sourceOf(line)), ["shadow", "wolf", "bat", "sk1", "owl"]);
    assert.deepEqual(line!.parts?.source, { "": [3], p2: [1, 2], p3: [3, 4] });
    const words = (v: Viewer) => {
      const source = sourceOf(t.seen(line!.id, v));
      return v.role === "dm" ? { first: named(source).slice(0, 2), more: source?.more, rolled: source?.rolled } : t.seen(line!.id, v);
    };
    const before = [DM, P1, P3].map(words);
    t.apply({ t: "sys.memberRemove", memberId: "p2" } as Op, { memberId: "server", role: "dm" });
    const kept = t.state.log.find((l) => l.id === line!.id)!;
    assert.deepEqual(named(sourceOf(kept)), ["shadow", "wolf", "sk1", "owl"], "the bat goes, and the wolf stays as the DM's");
    assert.deepEqual(kept.parts!.source, { "": [2], p3: [2, 3] });
    assert.deepEqual([DM, P1, P3].map(words), before, "every remaining reader reads what they read, and the DM the same two and count");
  });

  test("an op stored before 72 keeps the lines whole", () => {
    const state = sourceTable();
    state.tokens.wolf = token("wolf", { name: "Wolf", x: 5, y: 5, visibility: "dm", ownerIds: ["p2"] });
    const t = new SourceTable(state);
    const roll = t.roll(DM, "all", ["shadow", "sk1", "wolf"].map((tokenId) => ({ formula: "1d4", creature: { tokenId } })));
    const [line] = t.hp(DM, { tokenId: "g1" }, damage(2), roll);
    const old = new SourceTable(t.state, HP_SOURCE_OP_VERSION - 1, t.seq);
    old.apply({ t: "sys.memberRemove", memberId: "p2" } as Op, { memberId: "server", role: "dm" });
    assert.deepEqual(old.state.log.find((l) => l.id === line!.id), line);
  });
});
