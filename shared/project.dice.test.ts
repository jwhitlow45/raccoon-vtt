import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { keys } from "./keys.ts";
import type { DiceResult, LogEntry, LogEvent, RoomState, Viewer } from "./model.ts";
import { dependents, projectEntity } from "./project.ts";
import { diceLineText } from "./logText.ts";
import type { Op, OpOf } from "./protocol.ts";
import { applyOp } from "./reducer.ts";
import { DM, P1, P2, apply, character, member, reveal, room, scene, token } from "./testutil.ts";

/**
 * Who receives a dice line (docs/design/design-v1-dice.md 5.2), as a matrix of
 * line shapes and viewers: the DM, a co-DM, the roller, another player, a
 * table display, and a player behind a blackout.
 */
const DM2: Viewer = { memberId: "dm2", role: "dm" };
const DISPLAY: Viewer = { memberId: "display:abcdefghijkl", role: "player" };
const ON_S1 = { sceneId: "s1" };
const TAG = "0192f0a8-6c1e-7a4b-9c3d-2e1f0a9b8c7d";
const BATCH = "AbCdEfGhIjKlMnOp";

type Roll = OpOf<"dice.roll">["rolls"][number];

function roll(by: Viewer, state: RoomState, to: "all" | "dm", rolls: Roll[], extra: Partial<OpOf<"dice.roll">> = {}): { state: RoomState; entry: LogEntry } {
  const results: DiceResult[] = rolls.map(() => ({ formula: "1d20+2", faces: [11], total: 13 }));
  const op: Op = { t: "sys.dice", asked: { t: "dice.roll", tag: TAG, to, rolls, ...extra }, batch: BATCH, results };
  const next = apply(state, op, by, state.log.length + 1);
  return { state: next, entry: next.log.at(-1)! };
}

function seen(state: RoomState, entry: LogEntry, viewer: Viewer): Extract<LogEvent, { type: "dice" }> | null {
  const projected = projectEntity(keys.log(entry.id), state, viewer, ON_S1) as LogEntry | null;
  return (projected?.data as Extract<LogEvent, { type: "dice" }> | undefined) ?? null;
}

/** The goblin in sight (g1), one in the dark (g3), one hidden by the DM (g4), and Thorn, p1's, a party member. */
function table(): RoomState {
  const state = room({
    members: { dm1: member("dm1", "dm"), dm2: member("dm2", "dm"), p1: member("p1"), p2: member("p2") },
    scenes: { s1: scene("s1", { fogEnabled: true }), s2: scene("s2", { order: 1 }) },
    tokens: {
      g1: token("g1", { x: 2, y: 2 }),
      g3: token("g3", { x: 30, y: 2 }),
      g4: token("g4", { x: 4, y: 4, visibility: "dm" }),
      thorn: token("thorn", { kind: "pc", name: "Thorn", x: 6, y: 6, ownerIds: ["p1"] }),
    },
    characters: { bree: character("bree", { name: "Bree", ownerIds: ["p2"] }) },
  });
  reveal(state, "s1", { x: 0, y: 0, w: 20, h: 30 });
  return state;
}

const FREE: Roll = { formula: "2d6+3", label: "Longsword" };

describe("who receives a dice line (docs/design/design-v1-dice.md 5.2)", () => {
  test("an open free roll reaches every member in full, the tag only its roller, and no table display", () => {
    const { state, entry } = roll(P1, table(), "all", [FREE], { dc: 15 });
    for (const v of [DM, DM2]) assert.equal(seen(state, entry, v)?.tag, TAG, `${v.memberId} gets the DM's whole line`);
    assert.equal(seen(state, entry, P1)?.tag, TAG);
    const other = seen(state, entry, P2);
    assert.deepEqual(other, { type: "dice", by: "p1", to: "all", rolls: entry.data?.type === "dice" ? entry.data.rolls : [], batch: BATCH, dc: 15 });
    assert.equal(seen(state, entry, DISPLAY), null);
  });

  test("a group's part goes with its tag: the roller's line says which batch it is, another player's never", () => {
    const { state, entry } = roll(P1, table(), "all", [FREE], { part: 2 });
    assert.equal(entry.data?.type === "dice" && entry.data.part, 2, "the line names its part, so a reconnect settles each part from its own line");
    assert.equal(seen(state, entry, P1)?.part, 2);
    assert.equal(seen(state, entry, P2)?.part, undefined);
    const single = roll(P1, table(), "all", [FREE]);
    assert.equal(single.entry.data?.type === "dice" && "part" in single.entry.data, false, "a single op's line has none");
  });

  test("a secret free roll reaches the DMs and the roller in full, and another player as the bare line", () => {
    const { state, entry } = roll(P1, table(), "dm", [FREE]);
    assert.equal(seen(state, entry, DM)?.rolls.length, 1);
    assert.equal(seen(state, entry, DM2)?.rolls.length, 1);
    assert.equal(seen(state, entry, P1)?.rolls.length, 1);
    assert.deepEqual(seen(state, entry, P2), { type: "dice", by: "p1", to: "dm", rolls: [] });
    assert.equal(seen(state, entry, DISPLAY), null);
  });

  test("the DM's secret roll for a goblin the party sees reads as rolled in secret, and for one in the dark or hidden leaves no trace", () => {
    const g1 = roll(DM, table(), "dm", [{ formula: "1d20+2", creature: { tokenId: "g1" } }]);
    for (const v of [P1, P2]) assert.deepEqual(seen(g1.state, g1.entry, v), { type: "dice", by: "dm1", to: "dm", rolls: [] });
    assert.equal(seen(g1.state, g1.entry, DM2)?.rolls[0]?.tokenId, "g1");
    for (const id of ["g3", "g4"]) {
      const hidden = roll(DM, table(), "dm", [{ formula: "1d20+2", creature: { tokenId: id } }]);
      for (const v of [P1, P2, DISPLAY]) assert.equal(seen(hidden.state, hidden.entry, v), null, `${id} to ${v.memberId}`);
      assert.equal(seen(hidden.state, hidden.entry, DM)?.rolls.length, 1);
    }
  });

  test("a group with some goblins unseen: open, players get the seen ones' rolls; secret, the bare line", () => {
    const rolls: Roll[] = [
      { formula: "1d20+2", creature: { tokenId: "g1" } },
      { formula: "1d20+2", creature: { tokenId: "g3" } },
      { formula: "1d20+2", creature: { tokenId: "g4" } },
    ];
    const open = roll(DM, table(), "all", rolls);
    assert.deepEqual(
      seen(open.state, open.entry, P2)?.rolls.map((r) => r.tokenId),
      ["g1"],
    );
    assert.equal(seen(open.state, open.entry, P2)?.tag, undefined);
    assert.equal(seen(open.state, open.entry, DM2)?.rolls.length, 3);
    const secret = roll(DM, table(), "dm", rolls);
    assert.deepEqual(seen(secret.state, secret.entry, P2), { type: "dice", by: "dm1", to: "dm", rolls: [] });
  });

  test("a character's roll reaches players as a free roll does, and a party member's token roll everyone who sees it", () => {
    const bree = roll(P2, table(), "all", [{ formula: "1d20+5", label: "Stealth", creature: { characterId: "bree" } }]);
    assert.equal(seen(bree.state, bree.entry, P1)?.rolls[0]?.characterId, "bree");
    const thorn = roll(P1, table(), "all", [{ formula: "1d20+5", creature: { tokenId: "thorn" } }]);
    assert.equal(seen(thorn.state, thorn.entry, P2)?.rolls[0]?.tokenId, "thorn");
  });

  test("behind a blackout free and character rolls reach players as chat does, and token rolls neither then nor after", () => {
    let state = table();
    state = { ...state, meta: { ...state.meta, view: { ...state.meta.view, blackout: true } } };
    const free = roll(P1, state, "all", [FREE]);
    assert.equal(seen(free.state, free.entry, P2)?.rolls.length, 1);
    const character = roll(P2, free.state, "all", [{ formula: "1d20", creature: { characterId: "bree" } }]);
    assert.equal(seen(character.state, character.entry, P1)?.rolls.length, 1);
    const goblin = roll(DM, character.state, "all", [{ formula: "1d20", creature: { tokenId: "g1" } }]);
    assert.equal(seen(goblin.state, goblin.entry, P2), null, "nothing of the table behind the blackout");
    const lifted = { ...goblin.state, meta: { ...goblin.state.meta, view: { ...goblin.state.meta.view, blackout: false } } };
    assert.equal(seen(lifted, goblin.entry, P2), null, "nor after it lifts: no one saw the goblin then");
  });

  test("a token revealed or lent later keeps its earlier unseen rolls out of every player's log, its new owner's too", () => {
    const dark = roll(DM, table(), "all", [{ formula: "1d20+2", creature: { tokenId: "g3" } }]);
    const revealed = structuredClone(dark.state);
    reveal(revealed, "s1", { x: 0, y: 0, w: 40, h: 30 });
    assert.equal(seen(revealed, dark.entry, P2), null);
    // No player could read the line when it was written, so it is the DM's for good (shared/logRings.ts).
    const given = apply(dark.state, { t: "token.update", tokenId: "g3", patch: { ownerIds: ["p2"] } }, DM, 50);
    assert.equal(seen(given, dark.entry, P2), null);
    assert.equal(seen(given, dark.entry, P1), null);
    const now = roll(DM, given, "all", [{ formula: "1d20+2", creature: { tokenId: "g3" } }]);
    assert.equal(seen(now.state, now.entry, P2)?.rolls[0]?.tokenId, "g3", "a roll made since reaches its player");
  });

  test("a public ac and dc reach players, and a roller removed from the room still has a line", () => {
    const attack = roll(DM, table(), "all", [{ formula: "1d20+4", creature: { tokenId: "g1" }, critOn: 19 }], { ac: 15 });
    assert.equal(seen(attack.state, attack.entry, P1)?.ac, 15);
    assert.equal(seen(attack.state, attack.entry, P1)?.rolls[0]?.critOn, 19);
    const gone = { ...attack.state, members: { dm1: member("dm1", "dm"), p1: member("p1"), p2: member("p2") } };
    const byGone = roll(DM2, gone, "all", [FREE]);
    assert.equal(seen(byGone.state, byGone.entry, P1)?.by, "dm2");
  });

  test("a change to a token re-projects every dice line that names it", () => {
    const { state, entry } = roll(DM, table(), "all", [{ formula: "1d20", creature: { tokenId: "g3" } }, { formula: "1d20", creature: { characterId: "bree" } }]);
    assert.ok(dependents(state, [keys.token("g3")]).includes(keys.log(entry.id)));
    assert.ok(dependents(state, [keys.character("bree")]).includes(keys.log(entry.id)));
    assert.ok(!dependents(state, [keys.token("g1")]).includes(keys.log(entry.id)));
  });
});

describe("an open roll no player could see is written unseen (KEPT_ROLL_OP_VERSION)", () => {
  const OPEN: Roll[] = [{ formula: "1d20+2", creature: { tokenId: "g4" } }];
  const marked = (entry: LogEntry) => (entry.data?.type === "dice" ? entry.data.rolls.map((r) => r.unseen === true) : []);

  test("the DM's line marks a roll for a hidden or unseen creature and leaves a seen one's alone", () => {
    for (const id of ["g3", "g4"]) assert.deepEqual(marked(roll(DM, table(), "all", [{ formula: "1d20", creature: { tokenId: id } }]).entry), [true], id);
    assert.deepEqual(marked(roll(DM, table(), "all", [{ formula: "1d20", creature: { tokenId: "g1" } }]).entry), [false]);
    assert.deepEqual(marked(roll(DM, table(), "dm", OPEN).entry), [false], "a secret roll has its own mark");
    assert.deepEqual(marked(roll(DM, table(), "all", [FREE]).entry), [false], "a roll with no creature has none");
  });

  test("the mark is written with the roll, so a later scene change leaves it as it was", () => {
    const { state, entry } = roll(DM, table(), "all", OPEN);
    for (const vision of [{ on: true, light: "bright" as const, perPlayer: true as const }, { on: false, light: "bright" as const }, undefined]) {
      const changed = { ...state, scenes: { ...state.scenes, s1: { ...state.scenes.s1!, vision } } } as RoomState;
      assert.deepEqual(marked(changed.log.find((l) => l.id === entry.id)!), [true]);
    }
    delete state.tokens.g4;
    assert.deepEqual(marked(state.log.find((l) => l.id === entry.id)!), [true], "a deleted creature's roll keeps it");
  });

  test("players never receive the mark, and the owner of the creature still reads the roll", () => {
    const { state, entry } = roll(DM, table(), "all", [{ formula: "1d20", creature: { tokenId: "g1" } }, ...OPEN]);
    assert.equal(JSON.stringify(seen(state, entry, P1)).match(/hidden|unseen/) !== null, false);
    assert.equal(JSON.stringify(seen(state, entry, P2)).match(/hidden|unseen/) !== null, false);
    const lent = table();
    lent.tokens.g4 = { ...lent.tokens.g4!, ownerIds: ["p2"] };
    const own = roll(DM, lent, "all", OPEN);
    assert.deepEqual(marked(own.entry), [false], "a creature someone plays keeps its roll unmarked, since it reaches its player");
    // Who reads it does not change with the mark: the same roll written at version 70 reaches the same players.
    const op: Op = { t: "sys.dice", asked: { t: "dice.roll", tag: TAG, to: "all", rolls: OPEN }, batch: BATCH, results: [{ formula: "1d20+2", faces: [11], total: 13 }] };
    const before = applyOp(lent, op, DM, { seq: 1, at: "2026-10-17T20:00:00.000Z", opVersion: 70 });
    assert.ok(before.ok);
    for (const v of [P1, P2]) {
      assert.deepEqual(seen(own.state, own.entry, v), seen(before.state, before.state.log.at(-1)!, v), v.memberId);
      assert.equal(JSON.stringify(seen(own.state, own.entry, v)).match(/hidden|unseen/) !== null, false);
    }
  });

  test("ops stored before version 71 replay unmarked", () => {
    const op: Op = { t: "sys.dice", asked: { t: "dice.roll", tag: TAG, to: "all", rolls: OPEN }, batch: BATCH, results: [{ formula: "1d20+2", faces: [11], total: 13 }] };
    const old = applyOp(table(), op, DM, { seq: 1, at: "2026-10-17T20:00:00.000Z", opVersion: 70 });
    assert.ok(old.ok);
    assert.deepEqual(marked(old.state.log.at(-1)!), [false]);
    const now = applyOp(table(), op, DM, { seq: 1, at: "2026-10-17T20:00:00.000Z", opVersion: 71 });
    assert.ok(now.ok);
    assert.deepEqual(marked(now.state.log.at(-1)!), [true]);
  });

  test("showing the creature later does not make the roll readable, as before the mark", () => {
    const op: Op = { t: "sys.dice", asked: { t: "dice.roll", tag: TAG, to: "all", rolls: OPEN }, batch: BATCH, results: [{ formula: "1d20+2", faces: [11], total: 13 }] };
    const at = (opVersion: number) => {
      const out = applyOp(table(), op, DM, { seq: 1, at: "2026-10-17T20:00:00.000Z", opVersion });
      assert.ok(out.ok);
      out.state.tokens.g4 = { ...out.state.tokens.g4!, visibility: "all" };
      return out.state;
    };
    for (const v of [70, 71]) {
      const state = at(v);
      for (const viewer of [P1, P2]) assert.equal(seen(state, state.log.at(-1)!, viewer), null, `v${v} ${viewer.memberId}`);
    }
  });

  test("a projected state, which holds no list of who saw, never stamps a roll, where the server does", () => {
    const state = table();
    state.scenes.s1 = { ...state.scenes.s1!, vision: { on: true, light: "bright", perPlayer: true } };
    const op: Op = { t: "sys.dice", asked: { t: "dice.roll", tag: TAG, to: "all", rolls: OPEN }, batch: BATCH, results: [{ formula: "1d20+2", faces: [11], total: 13 }] };
    const device = { ...state, sight: {} } as RoomState;
    const predicted = applyOp(device, op, DM, { seq: 1, at: "2026-10-17T20:00:00.000Z" });
    assert.ok(predicted.ok);
    assert.deepEqual(marked(predicted.state.log.at(-1)!), [false]);
    const served = applyOp(state, op, DM, { seq: 1, at: "2026-10-17T20:00:00.000Z" });
    assert.ok(served.ok);
    assert.deepEqual(marked(served.state.log.at(-1)!), [true], "nobody holds sight of it, so the server marks it");
  });

  test("a creature only a DM plays is stamped, a promoted co-DM's too, and a player's is not", () => {
    for (const owner of ["dm2", "dm1"]) {
      const state = table();
      state.tokens.g4 = { ...state.tokens.g4!, ownerIds: [owner] };
      assert.deepEqual(marked(roll(DM, state, "all", OPEN).entry), [true], owner);
    }
    const promoted = table();
    promoted.members.p2 = { ...promoted.members.p2!, kind: "dm" };
    promoted.tokens.g4 = { ...promoted.tokens.g4!, ownerIds: ["p2"] };
    assert.deepEqual(marked(roll(DM, promoted, "all", OPEN).entry), [true], "a player made co-DM");
    const lent = table();
    lent.tokens.g4 = { ...lent.tokens.g4!, ownerIds: ["p2"] };
    assert.deepEqual(marked(roll(DM, lent, "all", OPEN).entry), [false]);
  });

  test("lending the creature afterward changes neither the mark nor its words, and the new owner still cannot read the line", () => {
    const { state, entry } = roll(DM, table(), "all", OPEN);
    state.tokens.g4 = { ...state.tokens.g4!, ownerIds: ["p2"] };
    const line = state.log.find((l) => l.id === entry.id)!;
    assert.deepEqual(marked(line), [true]);
    const names = { members: state.members, tokens: state.tokens, characters: state.characters, handouts: state.handouts, encounter: state.encounter };
    assert.match(diceLineText(line.data as Extract<LogEvent, { type: "dice" }>, names), /hidden from players\)/);
    assert.equal(seen(state, line, P2), null);
  });

  test("the Log text says hidden from players for an unseen roll", () => {
    const { state, entry } = roll(DM, table(), "all", OPEN);
    const names = { members: state.members, tokens: state.tokens, characters: state.characters, handouts: state.handouts, encounter: state.encounter };
    assert.match(diceLineText(entry.data as Extract<LogEvent, { type: "dice" }>, names), /\(hidden from players\)\.$/);
  });

  test("a copy for a player never carries the mark, even on a line a player reads", () => {
    const state = table();
    const entry: LogEntry = { id: "900:0", at: "2026-10-17T20:00:00.000Z", kind: "event", data: { type: "dice", by: "dm1", to: "all", rolls: [{ formula: "1d20", faces: [4], total: 4, tokenId: "g1", seen: true, unseen: true }] } };
    state.log = [entry];
    const copy = seen(state, entry, P1);
    assert.equal(copy?.rolls.length, 1, "the player reads the roll");
    assert.equal(JSON.stringify(copy).includes("unseen"), false);
  });
});
