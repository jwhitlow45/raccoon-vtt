import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { keys } from "./keys.ts";
import { creatureSeen, hitsOfRolls, landings, linesOfRoll, rollBatch } from "./landings.ts";
import type { LogEntry, RoomState, Viewer } from "./model.ts";
import { diceOf as of, joined, LATE, oneRollTable } from "./oneRollTestutil.ts";
import { dependents, projectArchivedLog, projectState, type ProjectedState } from "./project.ts";
import { PREVIEW_IDS, type Op } from "./protocol.ts";
import { hpLinesOf, SourceTable } from "./sourceTestutil.ts";
import { actor, customMonster, DM, P1, P2 } from "./testutil.ts";

/** Which roll a hit came from, as each reader holds it (docs/design/design-v1-one-roll-once.md 1.2 and 1.3). */

const view = (state: RoomState, who: Viewer): ProjectedState => projectState(state, who, { sceneId: "s1" });

/** A table, a roll at it and a hit by that roll, and what each viewer's copy of the hit says of its roll. */
class Table extends SourceTable {
  constructor(state: RoomState = oneRollTable(), opVersion?: number) {
    super(state, opVersion);
  }
  set(tokenId: string, patch: object): void {
    this.apply({ t: "token.update", tokenId, patch } as Op);
  }
  hit(target: string, roll: string | undefined, who: Viewer = DM): LogEntry {
    return this.hp(who, target.endsWith("-c") ? { characterId: target } : { tokenId: target }, { kind: "damage", amount: 1 }, roll)[0]!;
  }
  save(roll: string | undefined, origin?: string, rows: object[] = [{ target: { tokenId: "morgan" }, amount: 1 }]): LogEntry[] {
    return hpLinesOf(this.apply({ t: "actor.outcome", plan: `plan-${this.seq}`, targets: rows, ...(origin ? { origin: { tokenId: origin } } : {}), ...(roll ? { roll } : {}) } as Op).log).filter((l) => l.copyOf === undefined);
  }
  /** The roll `who` reads on a hit, undefined where their line says none, null where they read no line. */
  link(hit: LogEntry, who: Viewer, state: RoomState = this.state): string | undefined | null {
    const mine = new Set(state.log.filter((l) => l.id === hit.id || l.copyOf === hit.id).map((l) => l.id));
    const data = view(state, who).log.find((l) => mine.has(l.id))?.data;
    return data?.type === "hp" ? data.batch : null;
  }
  batch(roll: string): string {
    const data = this.state.log.find((l) => l.id === roll)!.data;
    assert.ok(data?.type === "dice" && data.batch);
    return data.batch;
  }
}

describe("what an HP line stores", () => {
  test("damage and healing keep the roll its sender reads, a hit that defenses take to 0 too, and nothing else does", () => {
    const t = new Table();
    const roll = t.roll(DM, "all", of("sk1"));
    const batch = t.batch(roll);
    const stored = (line: LogEntry | undefined) => (line?.data?.type === "hp" ? line.data.batch : null);
    assert.equal(stored(t.hit("g1", roll)), batch);
    assert.equal(stored(t.hp(DM, { tokenId: "g1" }, { kind: "heal", amount: 1 }, roll)[0]), batch);
    assert.equal(stored(t.hit("g1", undefined)), undefined);
    assert.equal(stored(t.hp(DM, { tokenId: "g1" }, { kind: "temp", amount: 1 }, roll)[0]), undefined);
    assert.equal(stored(t.hit("g1", "999:0")), undefined, "a roll that is gone");
    const secret = t.roll(DM, "dm", of("shadow"));
    assert.equal(stored(t.hit("morgan", secret, P1)), undefined, "one the sender reads no die of");
    assert.equal(stored(t.hit("morgan", roll, P1)), batch);
    const old = new Table(oneRollTable(), 78);
    const before = old.roll(DM, "all", of("sk1"));
    assert.equal(stored(old.hit("g1", before)), undefined, "an op stored before the change format");
  });

  test("a group save with a roll keeps it on every row that deals damage, a typed one and one taken to 0 too, and names the acting creature, not the roll's", () => {
    const state = oneRollTable();
    state.monsters.imp = customMonster("imp", { immunities: "Fire" });
    state.tokens.g2 = { ...state.tokens.g2!, actor: { inline: actor({ monsterId: "imp" }) } };
    const t = new Table(state);
    const roll = t.roll(DM, "all", of(null));
    const lines = t.save(roll, "sk1", [
      { target: { tokenId: "morgan" }, amount: 3 },
      { target: { tokenId: "g1" }, effects: [{ id: "fx", key: "prone" }] },
      { target: { tokenId: "g2" }, damage: { parts: [{ amount: 7, type: "fire" }] } },
    ]);
    assert.deepEqual(lines.map(({ data }) => data?.type === "hp" && [data.tokenId ?? data.characterId, data.amount]), [["morgan-c", 3], ["g2", 0]]);
    for (const line of lines) assert.deepEqual(line.data?.type === "hp" && [line.data.batch, line.data.source], [t.batch(roll), { by: "dm1", dm: true, creatures: [{ tokenId: "sk1" }] }]);
    assert.equal(t.save(undefined, "sk1").some((l) => l.data?.type === "hp" && l.data.batch !== undefined), false, "and none without one");
  });

  test("a party line's copies keep it, and their reader is told by their own view of the two lines", () => {
    const state = oneRollTable();
    state.tokens.g1 = { ...state.tokens.g1!, visibility: "dm", ownerIds: ["p2"] };
    const t = new Table(state);
    const roll = t.roll(DM, "all", of("sk1"));
    const hit = t.hit("g1", roll);
    const copy = t.state.log.find((l) => l.copyOf === hit.id);
    assert.equal(copy?.data?.type === "hp" && copy.data.batch, t.batch(roll));
    assert.equal(t.link(hit, P2), t.batch(roll));
    assert.equal(t.link(hit, P1), null, "who reads no line");
    t.set("sk1", { visibility: "dm" });
    assert.equal(t.link(hit, P2), undefined);
  });

  test("a copy keeps it where its reader is not told yet, and they are told as of a line everybody reads once a disguise comes off", () => {
    const state = oneRollTable();
    state.tokens.g1 = { ...state.tokens.g1!, visibility: "dm", ownerIds: ["p1"] };
    const t = new Table(state);
    t.set("thistle2", { nameHidden: true });
    const roll = t.roll(P2, "all", of("thistle2"));
    const [own, shared] = t.save(roll, "thistle", [{ target: { tokenId: "g1" }, amount: 1 }, { target: { tokenId: "g2" }, amount: 1 }]);
    assert.ok(t.state.log.some((l) => l.copyOf === own!.id && l.to?.[0] === "p1"), "a party line");
    assert.deepEqual([t.link(own!, P1), t.link(shared!, P1)], [undefined, undefined]);
    t.set("thistle2", { nameHidden: false });
    assert.deepEqual([t.link(own!, P1), t.link(shared!, P1)], [t.batch(roll), t.batch(roll)]);
  });
});

describe("who is told which roll a hit came from", () => {
  const cases: [string, (t: Table) => LogEntry, { p1: boolean; p2?: boolean; late?: boolean }][] = [
    ["a roll that names a creature in view", (t) => t.hit("morgan", t.roll(DM, "all", of("sk1"))), { p1: true, late: true }],
    ["one with a hidden creature's die beside it", (t) => t.hit("morgan", t.roll(DM, "all", of("sk1", "shadow"))), { p1: true }],
    ["the attacker hides after the hit", (t) => { const hit = t.hit("morgan", t.roll(DM, "all", of("sk1"))); t.set("sk1", { visibility: "dm" }); return hit; }, { p1: false, late: false }],
    ["the attacker was hidden as it hit, and shows", (t) => { t.set("sk1", { visibility: "dm" }); const hit = t.hit("morgan", t.roll(DM, "all", of("sk1"))); t.set("sk1", { visibility: "all" }); return hit; }, { p1: false }],
    ["one that hides and shows again", (t) => { const hit = t.hit("morgan", t.roll(DM, "all", of("sk1"))); t.set("sk1", { visibility: "dm" }); t.set("sk1", { visibility: "all" }); return hit; }, { p1: true }],
    ["a third attacker of three, in view as it hit, whose line now names nobody", (t) => {
      const roll = t.roll(DM, "all", of("g2", "g3", "sk1"));
      const hit = t.hit("morgan", roll);
      for (const id of ["g2", "g3"]) t.set(id, { visibility: "dm" });
      return hit;
    }, { p1: false }],
    ["an open roll that names nobody, by the DM", (t) => t.hit("morgan", t.roll(DM, "all", of(null))), { p1: true, late: true }],
    ["a player's open roll that names nobody, applied by another", (t) => t.hit("g1", t.roll(P2, "all", of(null)), P1), { p1: true, p2: true }],
    ["the DM's secret roll", (t) => t.hit("morgan", t.roll(DM, "dm", of("sk1"))), { p1: false }],
    ["the player's own secret roll for their creature, applied by the DM", (t) => t.hit("g1", t.roll(P1, "dm", of("morgan"))), { p1: true, p2: false }],
    ["the player's own secret roll that names nobody, applied by the DM first", (t) => t.hit("g1", t.roll(P1, "dm", of(null))), { p1: false, p2: false }],
    ["the same, applied by the player", (t) => t.hit("g1", t.roll(P1, "dm", of(null)), P1), { p1: false }],
    ["a group save's own roll, which names nobody, its creature named", (t) => t.save(t.roll(DM, "all", of(null)), "sk1")[0]!, { p1: true }],
    ["the same with the creature hidden", (t) => t.save(t.roll(DM, "all", of(null)), "shadow")[0]!, { p1: false }],
    ["the same with no creature acting", (t) => t.save(t.roll(DM, "all", of(null)))[0]!, { p1: false }],
    ["a save's roll by Thistle's player as the character, the save named by its token", (t) => t.save(t.roll(P2, "all", of("thistle-c")), "thistle")[0]!, { p1: true, p2: true }],
    ["the same under the other token", (t) => t.save(t.roll(P2, "all", of("thistle2")), "thistle")[0]!, { p1: true }],
    ["the same while the other token wears a disguise, which its own player sees through", (t) => { const hit = t.save(t.roll(P2, "all", of("thistle2")), "thistle")[0]!; t.set("thistle2", { nameHidden: true }); return hit; }, { p1: false, p2: true }],
    ["a save by one creature with another's roll", (t) => t.save(t.roll(DM, "all", of("sk2")), "sk1")[0]!, { p1: false }],
    ["a save with a roll that names nobody, which another member rolled", (t) => t.save(t.roll(P2, "all", of(null)), "sk1")[0]!, { p1: false }],
  ];
  for (const [name, make, { p1, p2, late }] of cases) {
    test(name, () => {
      const t = new Table();
      const hit = make(t);
      const roll = hit.data?.type === "hp" ? hit.data.batch : undefined;
      assert.ok(roll, "the stored line keeps it");
      assert.equal(t.link(hit, DM), roll, "the DM's always says it");
      assert.equal(t.link(hit, P1), p1 ? roll : undefined, "p1");
      if (p2 !== undefined) assert.equal(t.link(hit, P2), p2 ? roll : undefined, "p2");
      if (late !== undefined) assert.equal(t.link(hit, LATE, joined(t.state)), late ? roll : undefined, "someone who joined since");
      for (const memberId of ["display:abcdefghijkl", ...Object.values(PREVIEW_IDS)]) assert.deepEqual(view(t.state, { memberId, role: "player" }).log, [], memberId);
    });
  }

  test("a later part of the roll that names nobody tells nothing of a hit by the first, whose line left the log", () => {
    const t = new Table();
    const batch = "B0000000000split";
    const roll = t.roll(DM, "all", of("sk1"), { batch });
    const hit = t.hit("morgan", roll);
    t.roll(DM, "all", of(null), { batch });
    assert.equal(t.link(hit, P1), batch);
    for (let i = 0; i < 198; i++) t.apply({ t: "log.chat", text: `c${i}` } as Op);
    assert.equal(t.state.log.some((l) => l.id === roll), false);
    assert.equal(t.link(hit, P1), undefined);
  });

  test("an older page of the log says it as the live log does, by the dice in the live log alone", () => {
    const t = new Table();
    const roll = t.roll(DM, "all", of("sk1"));
    const batch = t.batch(roll);
    const hit = t.hit("morgan", roll);
    const page = (who: Viewer) => projectArchivedLog(t.state, [hit], who, { sceneId: "s1" }).map((l) => (l.data?.type === "hp" ? l.data.batch : null));
    assert.deepEqual([page(P1), page(DM)], [[batch], [batch]]);
    for (let i = 0; i < 201; i++) t.apply({ t: "log.chat", text: `c${i}` } as Op);
    assert.equal(t.state.log.some((l) => l.id === roll), false, "the roll left the live log");
    assert.deepEqual([page(P1), page(DM)], [[undefined], [batch]]);
  });
});

describe("where a roll has landed, as its viewer holds it", () => {
  test("each line once, on the creature it names, without take-backs and without those an Undo took back", () => {
    const t = new Table();
    const roll = t.roll(DM, "all", of("sk1"));
    const other = t.roll(DM, "all", of("sk2"));
    const [a, b] = [t.hit("g1", roll), t.hit("morgan", roll)];
    t.hit("g2", other);
    assert.deepEqual(landings(view(t.state, DM), t.batch(roll)), [{ id: a.id, creature: "token:g1" }, { id: b.id, creature: "character:morgan-c" }]);
    assert.deepEqual(landings(view(t.state, P1), t.batch(roll)), landings(view(t.state, DM), t.batch(roll)));
    const undone = t.apply({ t: "sys.restore", entries: [], from: "undo", ops: [Number(a.id.split(":")[0])] } as Op);
    assert.ok(undone.ok);
    assert.deepEqual(landings(view(t.state, DM), t.batch(roll)).map((l) => l.creature), ["character:morgan-c"], "free again for a DM");
    assert.deepEqual(landings(view(t.state, P1), t.batch(roll)).map((l) => l.creature), ["token:g1", "character:morgan-c"], "a player is not told of the Undo");
  });

  test("a hit on a disguised token is on the token for who does not know it, and on the character once the disguise comes off", () => {
    const t = new Table();
    t.set("thistle", { nameHidden: true });
    const roll = t.roll(DM, "all", of("sk1"));
    t.hit("thistle", roll);
    const at = (who: Viewer) => landings(view(t.state, who), t.batch(roll)).map((l) => l.creature);
    assert.deepEqual([at(DM), at(P1), at(P2)], [["character:thistle-c"], ["token:thistle"], ["character:thistle-c"]]);
    t.set("thistle", { nameHidden: false });
    assert.deepEqual(at(P1), ["character:thistle-c"]);
    assert.equal(creatureSeen(view(t.state, P1).tokens, { tokenId: "thistle2" }), "character:thistle-c");
  });
});

describe("the roll a press names", () => {
  test("by its first line, as the log that is asked holds it, with a die on it", () => {
    const line = (id: string, over: object): LogEntry => ({ id, at: "2026-10-12T20:00:00.000Z", kind: "event", data: { type: "dice", by: "dm1", to: "all", batch: "B000000000000001", rolls: [{ formula: "1d8", faces: [4], total: 4 }], ...over } }) as LogEntry;
    const log = [line("1:0", {}), line("2:0", { part: 0 }), line("3:0", { part: 1 }), line("4:0", { rolls: [] }), line("5:0", { batch: undefined }), { id: "6:0", at: "2026-10-12T20:00:00.000Z", kind: "chat", from: "dm1", text: "hi" } as LogEntry];
    const batch = "B000000000000001";
    assert.deepEqual(["1:0", "2:0", "3:0", "4:0", "5:0", "6:0", "7:0"].map((id) => rollBatch(log, id)), [batch, batch, null, null, null, null, null]);
  });
});

describe("which hits are sent again with a roll's lines", () => {
  test("every hit of a roll one of whose dice lines is a key, in either room, whatever it landed on", () => {
    const t = new Table();
    const roll = t.roll(DM, "all", of("sk1"));
    const other = t.roll(DM, "all", of("sk2"));
    const [a, b] = [t.hit("g1", roll), t.hit("morgan", roll)];
    t.hit("g2", other);
    const gone = { ...t.state, log: t.state.log.filter((l) => l.id !== roll) };
    for (const rooms of [[t.state, t.state], [t.state, gone], [gone, t.state]]) assert.deepEqual(new Set(hitsOfRolls(rooms, [keys.log(roll)])), new Set([keys.log(a.id), keys.log(b.id)]));
    assert.deepEqual(hitsOfRolls([t.state], [keys.token("sk1"), keys.log(a.id)]), []);
    assert.deepEqual(linesOfRoll(t.state.log, "nothing").hits, []);
  });

  test("two tokens of one character, the die naming one and the line the other: the first one's disguise sends the hit again", () => {
    const t = new Table();
    const hit = t.save(t.roll(P2, "all", of("thistle2")), "thistle")[0]!;
    const before = t.state;
    t.set("thistle2", { nameHidden: true });
    const named = [...dependents(before, [keys.token("thistle2")], t.state), ...dependents(t.state, [keys.token("thistle2")], before)];
    assert.equal(named.includes(keys.log(hit.id)), false, "nothing else names the hit");
    assert.deepEqual(hitsOfRolls([before, t.state], named), [keys.log(hit.id), keys.log(hit.id)], "the die's line, which names the token, brings it");
  });
});
