import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ALREADY_APPLIED, ROLL_TOO_OLD } from "./landings.ts";
import { LIMITS } from "./limits.ts";
import { MAX_LOG } from "./logRings.ts";
import type { LogEntry, RoomState, Viewer } from "./model.ts";
import { diceOf as of, oneRollTable } from "./oneRollTestutil.ts";
import { canApply, landingsMet } from "./permissions.ts";
import { clientOpSchema, type Op } from "./protocol.ts";
import { applyOp } from "./reducer.ts";
import { hpLinesOf, SourceTable } from "./sourceTestutil.ts";
import { actor, character, customMonster, DM, env, P1, P2, token } from "./testutil.ts";

/** One roll lands once on a creature (docs/design/design-v1-one-roll-once.md 1.4): what each press is answered. */

const deps = { canUseAsset: () => true };
const at = (id: string) => (id.endsWith("-c") ? { characterId: id } : { tokenId: id });
const pressOf = (target: string, roll: string, landed: string[] | undefined, kind: "damage" | "heal" = "damage") => ({ t: "actor.hp", target: at(target), change: { kind, amount: 1 }, roll, ...(landed ? { landed } : {}) }) as Op;
type Row = { target: { tokenId: string }; amount?: number; damage?: object; effects?: object[] };
const saveOf = (roll: string, landed: string[], rows: Row[], plan = "plan-1") => ({ t: "actor.outcome", plan, roll, landed, targets: rows }) as unknown as Op;

class Table extends SourceTable {
  constructor(state: RoomState = oneRollTable()) {
    super(state);
  }
  /** What a press hears, and where it is taken the HP line it wrote. */
  press(who: Viewer, op: Op): string {
    assert.ok(clientOpSchema.safeParse(op).success, JSON.stringify(op));
    const allowed = canApply(op, who, this.state, deps);
    if (!allowed.ok) return allowed.message;
    const result = applyOp(this.state, op, who, env(this.seq));
    if (!result.ok) return result.message;
    const met = landingsMet(this.state, who, op, result.log);
    if (met.length > 0) return `${ALREADY_APPLIED} ${met.sort().join()}`;
    this.seq++;
    this.state = result.state;
    return "taken";
  }
  /** The newest HP line, by id. */
  last(): string {
    return hpLinesOf(this.state.log).filter((l) => l.copyOf === undefined).at(-1)!.id;
  }
  hit(target: string, roll?: string, who: Viewer = DM): string {
    return this.hp(who, at(target), { kind: "damage", amount: 1 }, roll)[0]!.id;
  }
}

describe("a roll lands once on a creature its sender was not told of", () => {
  test("the DM's open roll, applied by Morgan's player and by the DM, either first, and by two DM devices", () => {
    for (const [first, second] of [[P1, DM], [DM, P1], [DM, { memberId: "dm2", role: "dm" } as Viewer]] as const) {
      const t = new Table();
      const roll = t.roll(DM, "all", of("sk1"));
      assert.equal(t.press(first, pressOf("morgan", roll, [])), "taken");
      const hp = JSON.stringify(t.state);
      assert.equal(t.press(second, pressOf("morgan", roll, [])), ALREADY_APPLIED);
      assert.equal(JSON.stringify(t.state), hp, "nothing changed");
      assert.equal(t.press(second, pressOf("morgan", roll, [t.last()])), "taken", "a second hit on purpose, told of the first");
      assert.equal(t.press(second, pressOf("morgan", roll, [t.last()])), ALREADY_APPLIED, "which names one landing of two");
    }
  });

  test("healing for Wren, by Wren's player and the DM", () => {
    const t = new Table();
    const roll = t.roll(P2, "all", of(null));
    assert.equal(t.press(P1, pressOf("morgan-c", roll, [], "heal")), "taken");
    assert.equal(t.press(DM, pressOf("morgan", roll, [], "heal")), ALREADY_APPLIED);
  });

  test("another creature, another roll, a press that says nothing of its landings and one with no roll land as before", () => {
    const t = new Table();
    const [roll, other] = [t.roll(DM, "all", of("sk1")), t.roll(DM, "all", of("sk2"))];
    t.hit("g1", roll);
    assert.equal(t.press(DM, pressOf("g2", roll, [])), "taken");
    assert.equal(t.press(DM, pressOf("g1", other, [])), "taken");
    assert.equal(t.press(DM, pressOf("g1", roll, undefined)), "taken", "an older page");
    assert.equal(t.press(DM, { t: "actor.hp", target: at("g1"), change: { kind: "damage", amount: 1 } } as Op), "taken");
    assert.equal(t.press(P1, pressOf("g1", roll, [])), ALREADY_APPLIED);
  });

  test("a roll of the Skeleton alone, and one that holds a hidden Shadow's die too, answer alike", () => {
    for (const dice of [of("sk1"), of("sk1", "shadow")]) {
      const t = new Table();
      const roll = t.roll(DM, "all", dice);
      t.hit("morgan", roll);
      assert.equal(t.press(P1, pressOf("morgan", roll, [])), ALREADY_APPLIED);
    }
  });

  test("a player is refused only for a hit their own log names with the roll", () => {
    const t = new Table();
    const secret = t.roll(DM, "dm", of("sk1"));
    t.hit("morgan", secret);
    assert.equal(t.press(P1, pressOf("morgan", secret, [])), ROLL_TOO_OLD, "a roll they read no die of");
    const own = t.roll(P1, "dm", of(null));
    t.hit("g1", own);
    assert.equal(t.press(P1, pressOf("g1", own, [])), "taken", "their own secret roll that names nobody, applied by the DM first");
    const roll = t.roll(DM, "all", of("sk1"));
    t.hit("morgan", roll);
    t.apply({ t: "token.update", tokenId: "sk1", patch: { visibility: "dm" } } as Op);
    assert.equal(t.press(P1, pressOf("morgan", roll, [])), ROLL_TOO_OLD, "its creature hid, and its line with it");
    const hidden = new Table();
    const shown = hidden.roll(DM, "all", of(null));
    hidden.apply({ t: "actor.outcome", plan: "p", origin: { tokenId: "shadow" }, roll: shown, targets: [{ target: { tokenId: "morgan" }, amount: 1 }] } as Op);
    assert.equal(hidden.press(P1, pressOf("morgan", shown, [])), "taken", "a group save by a hidden creature");
    assert.equal(hidden.press(DM, pressOf("morgan", shown, [])), ALREADY_APPLIED);
  });

  test("a hit on the cloaked figure: pressed in disguise, pressed as Thistle, and after the disguise came off", () => {
    const t = new Table();
    t.apply({ t: "token.update", tokenId: "thistle", patch: { nameHidden: true } } as Op);
    const roll = t.roll(DM, "all", of("sk1"));
    t.hit("thistle", roll);
    const before = t.state;
    assert.equal(t.press(P1, pressOf("thistle", roll, [])), ALREADY_APPLIED);
    assert.equal(t.press(P1, pressOf("thistle2", roll, [])), "taken", "two creatures, as far as they are told");
    t.state = before;
    for (const id of ["thistle", "thistle2", "thistle-c"]) assert.equal(t.press(DM, pressOf(id, roll, [])), ALREADY_APPLIED, `a DM knows one creature: ${id}`);
    for (const id of ["thistle", "thistle2"]) assert.equal(t.press(P2, pressOf(id, roll, [])), ALREADY_APPLIED, `so does its player: ${id}`);
    t.apply({ t: "token.update", tokenId: "thistle", patch: { nameHidden: false } } as Op);
    for (const id of ["thistle", "thistle2"]) assert.equal(t.press(P1, pressOf(id, roll, [])), ALREADY_APPLIED, `once it is off: ${id}`);
  });

  test("two disguised tokens, of one character or of two, hear the same", () => {
    const heard = (["c1", "c2"] as const).map((second) => {
      const state = oneRollTable();
      for (const id of ["c1", "c2"]) state.characters[id] = character(id, { name: "Spy", ownerIds: [] });
      const mask = (id: string, x: number, ref: string) => token(id, { kind: "npc", name: "Cloaked figure", x, y: 9, nameHidden: true, hpVisibility: "hidden", actor: { ref } });
      state.tokens.a = mask("a", 9, "c1");
      state.tokens.b = mask("b", 11, second);
      const t = new Table(state);
      const roll = t.roll(P1, "all", of("morgan"));
      t.hit("b", roll);
      return [t.press(P1, pressOf("a", roll, [])), t.press(P1, pressOf("b", roll, []))];
    });
    assert.deepEqual(heard[0], heard[1]);
    assert.deepEqual(heard[0], ["taken", ALREADY_APPLIED]);
  });

  test("a companion that is an effect is refused the same alive and dead underneath", () => {
    for (const life of ["alive", "dead"] as const) {
      const state = oneRollTable();
      state.tokens.fx = token("fx", { kind: "object", name: "Spiritual Weapon", x: 8, y: 8, ownerIds: ["p2"], companion: { of: "thistle-c", turn: "shared" }, actor: { inline: actor({ hp: { cur: 10, max: 10, temp: 0 } }) } });
      const t = new Table(state);
      const roll = t.roll(P1, "all", of("morgan"));
      t.hit("fx", roll);
      const fx = t.state.tokens.fx!;
      t.state = { ...t.state, tokens: { ...t.state.tokens, fx: { ...fx, actor: { inline: { ...("inline" in fx.actor ? fx.actor.inline : assert.fail()), life } } } } };
      assert.equal(t.press(P1, pressOf("fx", roll, [])), ALREADY_APPLIED, life);
      assert.equal(t.press(DM, pressOf("fx", roll, [])), ALREADY_APPLIED, life);
    }
  });

  test("an undone hit is free for a DM, and still counts for a player, who is not told of the Undo", () => {
    const t = new Table();
    const roll = t.roll(DM, "all", of("sk1"));
    const hit = t.hit("morgan", roll);
    const undone = t.apply({ t: "sys.restore", entries: [], from: "undo", ops: [Number(hit.split(":")[0])] } as Op);
    assert.ok(undone.ok);
    const before = t.state;
    assert.equal(t.press(P1, pressOf("morgan", roll, [])), ALREADY_APPLIED);
    assert.equal(t.press(P1, pressOf("morgan", roll, [hit])), "taken", "the go-ahead lands it");
    t.state = before;
    assert.equal(t.press(DM, pressOf("morgan", roll, [])), "taken");
  });
});

describe("a roll too old to check", () => {
  test("one that left the live log, one that never was, and a line that is no roll", () => {
    const t = new Table();
    const roll = t.roll(DM, "all", of("sk1"));
    const hit = t.hit("g1", roll);
    for (let i = 0; i < 200; i++) t.apply({ t: "log.chat", text: `c${i}` } as Op);
    for (const who of [DM, P1]) for (const id of [roll, "999:0", hit, t.state.log.at(-1)!.id]) assert.equal(t.press(who, pressOf("g1", id, [])), ROLL_TOO_OLD, `${who.memberId} ${id}`);
    assert.equal(t.press(DM, saveOf(roll, [], [{ target: { tokenId: "g1" }, amount: 1 }])), ROLL_TOO_OLD);
  });

  test("one the player's own live log starts past, though the room still holds it", () => {
    const t = new Table();
    const roll = t.roll(DM, "all", of("sk1"));
    for (let i = 0; i < 50; i++) t.apply({ t: "log.whisper", to: ["p1"], text: `w${i}` } as Op);
    assert.ok(t.state.log.some((l) => l.id === roll));
    assert.equal(t.press(P1, pressOf("morgan", roll, [])), ROLL_TOO_OLD);
    assert.equal(t.press(P2, pressOf("thistle", roll, [])), "taken");
  });

  test("a split roll whose first part left the log, for the DM and its roller alike", () => {
    for (const [who, dice] of [[DM, ["sk1", "sk2"]], [P1, ["morgan", "morgan"]]] as const) {
      const t = new Table();
      const batch = "B0000000000split";
      const part = (id: string, n: number) => t.apply({ t: "sys.dice", asked: { t: "dice.roll", tag: "T", to: "all", rolls: of(id), ...(n > 0 ? { part: n } : {}) }, batch, results: [{ formula: "1d8", faces: [4], total: 4 }] } as Op, who).log.find((l) => l.data?.type === "dice")!.id;
      const first = part(dice[0], 0);
      t.hit("g1", first);
      const second = part(dice[1], 1);
      assert.equal(t.press(who, pressOf("g2", second, [])), ROLL_TOO_OLD, "named by its second line, whoever holds the first");
      assert.equal(t.press(who, pressOf("g2", first, [])), "taken");
    }
  });

  test("a hidden first part is no reason for a player, whose copy says nothing of parts", () => {
    const t = new Table();
    const batch = "B0000000000split";
    const part = (id: string, n: number) => t.apply({ t: "sys.dice", asked: { t: "dice.roll", tag: "T", to: "all", rolls: of(id), ...(n > 0 ? { part: n } : {}) }, batch, results: [{ formula: "1d8", faces: [4], total: 4 }] } as Op).log.find((l) => l.data?.type === "dice")!.id;
    part("shadow", 0);
    const second = part("sk1", 1);
    assert.equal(t.press(P1, pressOf("morgan", second, [])), "taken");
    assert.equal(t.press(P1, pressOf("morgan", second, [])), ALREADY_APPLIED);
  });
});

describe("a group save is judged by the lines it writes", () => {
  test("a creature hit before that now passes for nothing lands, and one that takes half refuses the whole", () => {
    const t = new Table();
    const roll = t.roll(DM, "all", of(null));
    const hit = t.hit("g1", roll);
    const passes = { target: { tokenId: "g1" }, effects: [{ id: "fx1", key: "prone" }] };
    const before = t.state;
    assert.equal(t.press(DM, saveOf(roll, [], [passes, { target: { tokenId: "g2" }, amount: 1 }])), "taken");
    t.state = before;
    const bytes = JSON.stringify(t.state);
    assert.equal(t.press(DM, saveOf(roll, [], [{ target: { tokenId: "g1" }, amount: 1 }, { target: { tokenId: "g2" }, amount: 1 }])), `${ALREADY_APPLIED} ${hit}`);
    assert.equal(JSON.stringify(t.state), bytes, "nothing of it landed");
    assert.equal(t.press(DM, saveOf(roll, [hit], [{ target: { tokenId: "g1" }, amount: 1 }, { target: { tokenId: "g2" }, amount: 1 }], "plan-2")), "taken", "the go-ahead lands for all");
  });

  test("an immune row, a passed one and a typed one, all hit before: the refusal names the immune and the typed, the newest landing of each", () => {
    const state = oneRollTable();
    state.monsters.imp = customMonster("imp", { immunities: "Fire" });
    state.tokens.g1 = { ...state.tokens.g1!, actor: { inline: actor({ monsterId: "imp" }) } };
    const t = new Table(state);
    const roll = t.roll(DM, "all", of(null));
    const old = t.hit("g3", roll);
    const hits = ["g1", "g2", "g3"].map((id) => t.hit(id, roll));
    const op = saveOf(roll, [], [
      { target: { tokenId: "g1" }, damage: { parts: [{ amount: 7, type: "fire" }] } },
      { target: { tokenId: "g2" }, effects: [{ id: "fx1", key: "prone" }] },
      { target: { tokenId: "g3" }, amount: 3 },
    ]);
    assert.equal(t.press(DM, op), `${ALREADY_APPLIED} ${hits[0]},${hits[2]}`);
    assert.equal(t.press(DM, { ...op, landed: [hits[0], hits[2]] } as Op), `${ALREADY_APPLIED} ${old}`, "an older landing nobody named still counts");
    assert.equal(t.press(DM, { ...op, landed: [old, hits[0], hits[2]] } as Op), "taken");
  });

  test("a large save that pushes the roll and an earlier hit out of a full log is refused like any other", () => {
    const state = oneRollTable();
    for (let i = 0; i < LIMITS.outcomeTargets; i++) state.tokens[`m${i}`] = token(`m${i}`, { name: "Mook", x: 2, y: 9 });
    const t = new Table(state);
    const roll = t.roll(DM, "all", of(null));
    const hit = t.hit("m0", roll);
    for (let i = 0; i < 196; i++) t.apply({ t: "log.chat", text: `c${i}` } as Op);
    assert.ok(t.state.log.some((l) => l.id === roll));
    const op = saveOf(roll, [], Array.from({ length: LIMITS.outcomeTargets }, (_, i) => ({ target: { tokenId: `m${i}` }, amount: 1 })));
    assert.equal(t.press(DM, op), `${ALREADY_APPLIED} ${hit}`);
    assert.equal(t.press(DM, { ...op, landed: [hit] } as Op), "taken");
    assert.equal(t.state.log.some((l: LogEntry) => l.id === roll || l.id === hit), false, "it does push both out");
  });
});

describe("what the ops may carry", () => {
  const ids = Array.from({ length: MAX_LOG + LIMITS.dmLogLines }, (_, i) => `${i + 1}:900000`);
  const save = { t: "actor.outcome", plan: "p", targets: [{ target: { tokenId: "g1" }, amount: 1 }] };
  const hit = { t: "actor.hp", target: { tokenId: "g1" }, change: { kind: "damage", amount: 1 } };
  for (const op of [hit, save]) {
    test(`${op.t}: landings only with their roll, as line ids, and no more than a live log can hold`, () => {
      const takes = (over: object) => clientOpSchema.safeParse({ ...op, ...over }).success;
      assert.ok(takes({ roll: "1:0", landed: [] }) && takes({ roll: "1:0", landed: ids }));
      assert.equal(takes({ landed: [] }), false);
      assert.equal(takes({ roll: "1:0", landed: [...ids, "999:0"] }), false);
      assert.equal(takes({ roll: "1:0", landed: ["nope"] }), false);
    });
  }
});
