import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { GROUND, tower, UPPER } from "./floorLinksTestutil.ts";
import { keys } from "./keys.ts";
import { lineAudience } from "./logRings.ts";
import { describeEvent } from "./logText.ts";
import type { LogEntry, RoomState, Viewer } from "./model.ts";
import { dependents, projectArchivedLog, projectEntity, projectLogEntry, projectState } from "./project.ts";
import { cellVision } from "./perPlayerTestutil.ts";
import type { Op } from "./protocol.ts";
import { applyOp } from "./reducer.ts";
import { visionRules } from "./ruleHooks.ts";
import { hpLineFor, named, P3, SourceTable, sourceOf, sourceTable } from "./sourceTestutil.ts";
import { character, DM, env, P1, P2, member, room, scene, token } from "./testutil.ts";

/**
 * Paired views of one HP line's source (docs/design/design-v1-damage-source.md
 * A4, 3.4): the DM reads it as stored, each player their own view under
 * their sight when the change was made and now, a later joiner any
 * player's, and a table display and the player view export no line at all.
 */

const DISPLAY: Viewer = { memberId: "display:abcdefghijkl", role: "player" };
const MORGAN = { characterId: "morgan-c" };
const damage = (amount: number) => ({ kind: "damage", amount }) as const;
const update = (tokenId: string, visibility: "all" | "dm"): Op => ({ t: "token.update", tokenId, patch: { visibility } }) as Op;

/** An HP line by its id as `viewer` reads it now. */
function seen(state: RoomState, id: string, viewer: Viewer): LogEntry | null {
  return projectEntity(keys.log(id), state, viewer, { sceneId: "s1" }) as LogEntry | null;
}

describe("FE-01: the DM applies a creature's secret damage to Morgan", () => {
  test("Skeleton 2 in sight: every player names it, the DM too, and no table display holds the line", () => {
    const t = new SourceTable();
    const roll = t.roll(DM, "dm", [{ formula: "1d8+3", label: "Scimitar damage", creature: { tokenId: "sk2" } }]);
    const [line] = t.hp(DM, MORGAN, damage(9), roll);
    assert.deepEqual(sourceOf(seen(t.state, line!.id, DM)), { by: "dm1", dm: true, rolled: true, creatures: [{ tokenId: "sk2" }] });
    for (const v of [P1, P2]) assert.deepEqual(sourceOf(seen(t.state, line!.id, v)), { by: "dm1", dm: true, rolled: true, creatures: [{ tokenId: "sk2" }] }, v.memberId);
    assert.equal(seen(t.state, line!.id, DISPLAY), null);
    assert.equal(projectState(t.state, DISPLAY, { sceneId: "s1" }).log.length, 0);
    assert.equal(line!.parts, undefined, "every reader's view was the stored first two");
  });

  test("the hidden Shadow: players read who applied it, the DM the Shadow, and no player's copy holds its roll's label, dice or total", () => {
    const t = new SourceTable();
    const roll = t.roll(DM, "dm", [{ formula: "1d8", label: "Shadow touch", creature: { tokenId: "shadow" } }]);
    const [line] = t.hp(DM, MORGAN, damage(9), roll);
    assert.deepEqual(named(sourceOf(seen(t.state, line!.id, DM))), ["shadow"]);
    for (const v of [P1, P2]) {
      const copy = seen(t.state, line!.id, v);
      assert.deepEqual(sourceOf(copy), { by: "dm1", dm: true }, v.memberId);
      const text = JSON.stringify(copy);
      for (const leak of ["shadow", "Shadow touch", "1d8", roll]) assert.equal(text.includes(leak), false, `${v.memberId} gets no ${leak}`);
    }
  });

  test("a mixed secret roll reads as Skeleton 1's alone to players, and as both to the DM", () => {
    const t = new SourceTable();
    const roll = t.roll(DM, "dm", [{ formula: "1d4", creature: { tokenId: "sk1" } }, { formula: "1d4", creature: { tokenId: "shadow" } }]);
    const [line] = t.hp(DM, MORGAN, damage(8), roll);
    assert.deepEqual(named(sourceOf(seen(t.state, line!.id, DM))), ["sk1", "shadow"]);
    for (const v of [P1, P2]) assert.deepEqual(sourceOf(seen(t.state, line!.id, v)), { by: "dm1", dm: true, rolled: true, creatures: [{ tokenId: "sk1" }] });
  });

  test("Morgan's creatureless open roll applied to Skeleton 2 names Morgan's player as the roller to every reader", () => {
    const t = new SourceTable();
    const roll = t.roll(P1, "all", [{ formula: "1d8+3", label: "slashing" }]);
    const [line] = t.hp(DM, { tokenId: "sk2" }, damage(9), roll);
    for (const v of [DM, P1, P2]) assert.deepEqual(sourceOf(seen(t.state, line!.id, v)), { by: "dm1", dm: true, rolled: true, roller: "p1" }, v.memberId);
  });
});

describe("a player's names are their own sight's (S3, S6)", () => {
  test("five goblins in sight: players read the first two, the DM the first two and three more, until Goblin 1 leaves sight", () => {
    const t = new SourceTable();
    const roll = t.roll(DM, "all", ["g1", "g2", "g3", "g4", "g5"].map((id) => ({ formula: "1d6", creature: { tokenId: id } })));
    const [line] = t.hp(DM, MORGAN, damage(30), roll);
    for (const v of [P1, P2]) assert.deepEqual(sourceOf(seen(t.state, line!.id, v)), { by: "dm1", dm: true, rolled: true, creatures: [{ tokenId: "g1" }, { tokenId: "g2" }] });
    const dm = sourceOf(seen(t.state, line!.id, DM));
    assert.deepEqual([named(dm).slice(0, 2), dm?.more], [["g1", "g2"], 3]);
    t.apply(update("g1", "dm"));
    for (const v of [P1, P2]) assert.deepEqual(named(sourceOf(seen(t.state, line!.id, v))), ["g2"], "no third goblin takes its place");
    assert.equal(sourceOf(seen(t.state, line!.id, P1))?.more, undefined, "a player never reads a count");
    const later = sourceOf(seen(t.state, line!.id, DM));
    assert.deepEqual([named(later).slice(0, 2), later?.more], [["g1", "g2"], 3], "the DM's words throughout");
  });

  test("tokens of one character are one creature in the DM's pair and count, and each player keeps their own first two in sight", () => {
    const playing = (id: string, ref: string, name: string) => [id, token(id, { kind: "pc", name, x: 5, y: 5, ownerIds: [], actor: { ref } })] as const;
    const table = () => {
      const state = sourceTable();
      Object.assign(state.tokens, Object.fromEntries([...[1, 2, 3, 4].map((i) => playing(`th${i}`, "thistle-c", "Thistle")), ...[1, 2, 3].map((i) => playing(`mo${i}`, "morgan-c", "Morgan"))]));
      return new SourceTable(state);
    };
    const read = (ids: readonly string[]) => {
      const t = table();
      const roll = t.roll(DM, "all", ids.map((id) => ({ formula: "1d6", creature: id.endsWith("-c") ? { characterId: id } : { tokenId: id } })));
      const [line] = t.hp(DM, { tokenId: "sk1" }, damage(4), roll);
      const dm = describeEvent(line!.data!, { ...t.state, viewer: DM }, true).replace(/, \d+\/\d+ left.*$/, "");
      return { t, line: line!, dm, more: sourceOf(line)?.more };
    };
    const cases: [string[], string, number | undefined][] = [
      [["th1", "th2", "th3"], "Thistle", undefined],
      [["th1", "th2", "th3", "th4"], "Thistle", undefined],
      [["thistle-c", "th1", "th2"], "Thistle", undefined],
      [["th1", "th2", "th3", "mo1", "mo2", "mo3"], "Thistle and Morgan", undefined],
      [["th1", "mo1", "th2", "mo2", "th3"], "Thistle and Morgan", undefined],
      [["th1", "th2", "mo1", "mo2", "g1", "g2"], "Thistle, Morgan and 2 more", 2],
      [["g1", "th1", "th2", "mo1", "mo2"], "Goblin, Thistle and 1 more", 1],
    ];
    for (const [ids, names, more] of cases) {
      const { dm, more: count } = read(ids);
      assert.equal(dm, `Skeleton takes 4 damage from a roll for ${names}`, ids.join(" "));
      assert.equal(count, more, ids.join(" "));
    }
    // A player's pick is the first two refs in their sight, whatever they stand for, beside the DM's pair.
    const { t, line } = read(["th1", "th2", "mo1", "g1"]);
    assert.deepEqual(named(sourceOf(line)), ["th1", "mo1", "th2"], "the DM's pair first, then what a reader's view adds");
    assert.deepEqual(named(sourceOf(seen(t.state, line.id, P1))), ["th1", "th2"]);
    // A copy only the DM's log holds counts the same.
    const hidden = table();
    hidden.apply(update("sk1", "dm"));
    const roll = hidden.roll(DM, "dm", ["th1", "th2", "th3", "mo1", "mo2", "g1"].map((id) => ({ formula: "1d6", creature: { tokenId: id } })));
    const [only] = hidden.hp(DM, { tokenId: "sk1" }, damage(4), roll);
    assert.deepEqual([named(sourceOf(only)), sourceOf(only)?.more], [["th1", "mo1"], 1]);
  });

  test("a source visible when written and hidden later is read without it, and with it again once shown", () => {
    const t = new SourceTable();
    const roll = t.roll(DM, "dm", [{ formula: "1d8", creature: { tokenId: "sk2" } }]);
    const [line] = t.hp(DM, MORGAN, damage(9), roll);
    const hidden = t.apply(update("sk2", "dm"));
    assert.ok(dependents(t.state, hidden.touched).includes(keys.log(line!.id)), "the line goes again with the skeleton");
    assert.deepEqual(sourceOf(seen(t.state, line!.id, P1)), { by: "dm1", dm: true });
    t.apply(update("sk2", "all"));
    assert.deepEqual(named(sourceOf(seen(t.state, line!.id, P1))), ["sk2"]);
  });

  test("a source hidden when written stays unnamed once revealed", () => {
    const t = new SourceTable();
    const roll = t.roll(DM, "dm", [{ formula: "1d8", creature: { tokenId: "shadow" } }]);
    const [line] = t.hp(DM, MORGAN, damage(9), roll);
    t.apply(update("shadow", "all"));
    assert.ok(t.seen(line!.id, P1) !== null);
    assert.deepEqual(sourceOf(seen(t.state, line!.id, P1)), { by: "dm1", dm: true });
  });

  test("A, B and C in sight, then C hidden: a player who joins later and sees A and B reads them, with no count", () => {
    const t = new SourceTable();
    const roll = t.roll(DM, "all", ["g1", "g2", "g3"].map((id) => ({ formula: "1d6", creature: { tokenId: id } })));
    const [line] = t.hp(DM, MORGAN, damage(12), roll);
    t.apply(update("g3", "dm"));
    t.apply({ t: "sys.memberJoin", member: { ...member("p3"), createdAt: "2026-10-12T20:00:00.000Z" } } as Op, { memberId: "server", role: "dm" });
    assert.deepEqual(sourceOf(seen(t.state, line!.id, P3)), { by: "dm1", dm: true, rolled: true, creatures: [{ tokenId: "g1" }, { tokenId: "g2" }] });
  });

  test("A, B and C, B hidden after writing: players read A alone, and C is never named", () => {
    const t = new SourceTable();
    const roll = t.roll(DM, "all", ["g1", "g2", "g3"].map((id) => ({ formula: "1d6", creature: { tokenId: id } })));
    const [line] = t.hp(DM, MORGAN, damage(12), roll);
    t.apply(update("g2", "dm"));
    assert.deepEqual(named(sourceOf(seen(t.state, line!.id, P1))), ["g1"]);
  });

  test("a player who owns a hidden creature in the roll reads it under their own entry, while others read any player's", () => {
    const state = sourceTable();
    state.tokens.wolf = token("wolf", { name: "Wolf", x: 5, y: 5, visibility: "dm", ownerIds: ["p2"] });
    const t = new SourceTable(state);
    const roll = t.roll(DM, "all", [{ formula: "1d4", creature: { tokenId: "wolf" } }, { formula: "1d4", creature: { tokenId: "sk1" } }]);
    const [line] = t.hp(DM, MORGAN, damage(8), roll);
    assert.deepEqual(line!.parts?.source, { "": [1], p2: [0, 1] }, "P2's view is the DM's pair, which is not any player's");
    assert.deepEqual(named(sourceOf(seen(t.state, line!.id, P2))), ["wolf", "sk1"]);
    assert.deepEqual(named(sourceOf(seen(t.state, line!.id, P1))), ["sk1"]);
  });

  test("another player's sight changes nothing a player reads: P1's two stay theirs beside P2's five", () => {
    const build = (extra: boolean) => {
      const state = sourceTable();
      for (let i = 0; i < 5; i++) state.tokens[`pet${i}`] = token(`pet${i}`, { name: "Pet", x: 1, y: 1, visibility: "dm", ownerIds: ["p2"] });
      const t = new SourceTable(state);
      const pets = extra ? Array.from({ length: 5 }, (_, i) => ({ formula: "1d4", creature: { tokenId: `pet${i}` } })) : [];
      const roll = t.roll(DM, "all", [...pets, { formula: "1d4", creature: { tokenId: "sk1" } }, { formula: "1d4", creature: { tokenId: "sk2" } }]);
      t.hp(DM, MORGAN, damage(8), roll);
      return t;
    };
    const [plain, twin] = [build(false), build(true)];
    assert.deepEqual(twin.log(P1), plain.log(P1), "P1's whole log alike");
    assert.deepEqual(named(sourceOf(hpLineFor(twin.log(P2), twin.seq - 1))), ["pet0", "pet1"]);
  });

  test("the acting token hidden while its character's other token is in sight: the origin is not named", () => {
    const state = sourceTable();
    state.tokens.morgan2 = token("morgan2", { kind: "pc", name: "Morgan", x: 30, y: 30, visibility: "dm", actor: { ref: "morgan-c" } });
    const t = new SourceTable(state);
    const lines = t.apply({ t: "actor.outcome", plan: "plan-hidden", origin: { tokenId: "morgan2" }, targets: [{ target: { tokenId: "g1" }, amount: 3 }] } as Op).log.filter((l) => l.data?.type === "hp");
    assert.deepEqual(named(sourceOf(seen(t.state, lines[0]!.id, DM))), ["morgan2"]);
    assert.deepEqual(sourceOf(seen(t.state, lines[0]!.id, P2)), { by: "dm1", dm: true });
  });

  test("a character recorded without a token: its owner names it, and another player only while one of its tokens is in their sight", () => {
    const state = sourceTable();
    state.tokens.morgan = { ...state.tokens.morgan!, visibility: "dm" };
    const t = new SourceTable(state);
    const roll = t.roll(P1, "all", [{ formula: "1d8", creature: MORGAN }]);
    const [line] = t.hp(DM, { tokenId: "sk1" }, damage(4), roll);
    assert.deepEqual(named(sourceOf(seen(t.state, line!.id, P1))), ["morgan-c"]);
    assert.deepEqual(sourceOf(seen(t.state, line!.id, P2)), { by: "dm1", dm: true }, "no token of Morgan's in P2's sight when written");
    const shown = new SourceTable(sourceTable());
    const roll2 = shown.roll(P1, "all", [{ formula: "1d8", creature: MORGAN }]);
    const [line2] = shown.hp(DM, { tokenId: "sk1" }, damage(4), roll2);
    assert.deepEqual(named(sourceOf(seen(shown.state, line2!.id, P2))), ["morgan-c"]);
    const hidden = shown.apply(update("morgan", "dm"));
    assert.ok(dependents(shown.state, hidden.touched).includes(keys.log(line2!.id)), "a token playing a named character sends the line again");
    assert.deepEqual(sourceOf(seen(shown.state, line2!.id, P2)), { by: "dm1", dm: true });
  });

  test("behind a blackout a player's line about their character names no creature, and after it the names are their sight's", () => {
    const t = new SourceTable();
    const roll = t.roll(DM, "dm", [{ formula: "1d8", creature: { tokenId: "sk2" } }]);
    const [line] = t.hp(DM, MORGAN, damage(9), roll);
    t.apply({ t: "view.blackout", blackout: true } as Op);
    assert.deepEqual(sourceOf(seen(t.state, line!.id, P1)), { by: "dm1", dm: true });
    t.apply({ t: "view.blackout", blackout: false } as Op);
    assert.deepEqual(named(sourceOf(seen(t.state, line!.id, P1))), ["sk2"]);
  });
});

describe("a device's own prediction", () => {
  test("a player's change citing a roll for another player's character shows at once what the server then sends", () => {
    const t = new SourceTable();
    const roll = t.roll(DM, "all", [{ formula: "1d4", creature: { characterId: "thistle-c" } }, { formula: "1d4", creature: { tokenId: "shadow" } }, { formula: "1d4", creature: { tokenId: "sk1" } }]);
    const op: Op = { t: "actor.hp", target: MORGAN, change: { kind: "damage", amount: 3 }, roll };
    // The device replays the op on its own copy, where Thistle names no owners and the Shadow's roll is gone.
    const device = applyOp(projectState(t.state, P1, { sceneId: "s1" }) as unknown as RoomState, op, P1, env(t.seq));
    assert.ok(device.ok, device.ok ? "" : device.message);
    const [line] = t.apply(op, P1).log;
    const predicted = projectLogEntry(device.state, device.log[0]!, P1, { sceneId: "s1" });
    assert.deepEqual(predicted, t.seen(line!.id, P1));
    assert.deepEqual(named(sourceOf(predicted)), ["thistle-c", "sk1"]);
  });
});

describe("sight apart by scene (S7, 7)", () => {
  // The stub sight of perPlayerTestutil.ts: each source sees 3 cells out.
  const real = { ...visionRules };
  before(() => Object.assign(visionRules, cellVision));
  after(() => Object.assign(visionRules, real));

  test("on a per-player scene one shared line reads Skeleton 1 to P1, and Skeleton 1 and the Shadow to P2", () => {
    const state = room({ members: { dm1: member("dm1", "dm"), p1: member("p1"), p2: member("p2"), p3: member("p3") } });
    state.scenes.s1 = scene("s1", { vision: { on: true, light: "bright", perPlayer: true } });
    state.holders.s1 = { sceneId: "s1", rev: 0, entries: ["p1", "p2"].map((memberId) => ({ memberId, on: true })) };
    state.characters["morgan-c"] = character("morgan-c", { name: "Morgan", ownerIds: ["p1"] });
    state.tokens.morgan = token("morgan", { kind: "pc", name: "Morgan", ownerIds: ["p1"], x: 5, y: 5, disposition: "ally", actor: { ref: "morgan-c" } });
    state.tokens.bree = token("bree", { kind: "pc", name: "Bree", ownerIds: ["p2"], x: 10, y: 5, disposition: "ally" });
    state.tokens.sk1 = token("sk1", { name: "Skeleton", x: 7, y: 6 });
    state.tokens.shadow = token("shadow", { name: "Shadow", x: 12, y: 6 });
    const t = new SourceTable(state);
    const roll = t.roll(DM, "dm", ["sk1", "shadow"].map((id) => ({ formula: "1d4", creature: { tokenId: id } })));
    const lines = t.hp(DM, MORGAN, damage(8), roll);
    assert.deepEqual(lines.map(lineAudience), ["shared"], "one line, shared as with no source");
    assert.deepEqual([P1, P2, P3].map((v) => named(sourceOf(seen(t.state, lines[0]!.id, v)))), [["sk1"], ["sk1", "shadow"], []]);
  });

  test("a character's line whose source stands on a floor some players hold only through their own creatures stays shared, and names it to them alone", () => {
    const state = tower();
    // An unhidden party member would open the floor to every player, so Thorn is hidden, and his own player still holds it.
    state.tokens.thorn = { ...state.tokens.thorn!, sceneId: UPPER, visibility: "dm" };
    state.characters.bree = character("bree", { name: "Bree", ownerIds: ["p2"] });
    state.tokens.bree = token("bree", { kind: "pc", name: "Bree", ownerIds: ["p2"], sceneId: GROUND, x: 4, y: 4, actor: { ref: "bree" } });
    state.tokens.bat = token("bat", { name: "Bat", sceneId: UPPER, x: 5, y: 3 });
    const t = new SourceTable(state);
    const roll = t.roll(DM, "dm", [{ formula: "1d4", creature: { tokenId: "bat" } }]);
    const lines = t.hp(DM, { characterId: "bree" }, damage(4), roll);
    assert.deepEqual(lines.map(lineAudience), ["shared"]);
    assert.deepEqual(lines[0]!.parts?.source, { "": [], p1: [0] });
    assert.deepEqual([P1, P2].map((v) => named(sourceOf(seen(t.state, lines[0]!.id, v)))), [["bat"], []], "Thorn's player stands there, Bree's holds no such floor");
  });
});

describe("what sends a sourced line again (3.4)", () => {
  const lineSentFor = (t: SourceTable, id: string, tokenId: string) => dependents(t.state, [keys.token(tokenId)]).includes(keys.log(id));

  test("a stored creature past the first two, and one only a player's own entry points at", () => {
    const state = sourceTable();
    state.tokens.wolf = token("wolf", { name: "Wolf", x: 5, y: 5, visibility: "dm", ownerIds: ["p2"] });
    const t = new SourceTable(state);
    const roll = t.roll(DM, "all", ["shadow", "dark", "sk1", "wolf"].map((id) => ({ formula: "1d4", creature: { tokenId: id } })));
    const [line] = t.hp(DM, MORGAN, damage(8), roll);
    assert.deepEqual(named(sourceOf(line)), ["shadow", "dark", "sk1", "wolf"]);
    assert.deepEqual(line!.parts?.source, { "": [2], p2: [2, 3] });
    for (const id of ["shadow", "sk1", "wolf"]) assert.ok(lineSentFor(t, line!.id, id), id);
    assert.equal(lineSentFor(t, line!.id, "g1"), false, "a creature it does not name");
  });

  test("a named character's own change, and that of any token playing it", () => {
    const t = new SourceTable();
    const roll = t.roll(P1, "all", [{ formula: "1d8", creature: MORGAN }]);
    const [line] = t.hp(DM, { tokenId: "sk1" }, damage(4), roll);
    assert.ok(lineSentFor(t, line!.id, "morgan"), "the token playing Morgan");
    assert.ok(dependents(t.state, [keys.character("morgan-c")]).includes(keys.log(line!.id)), "the character");
    assert.equal(lineSentFor(t, line!.id, "thistle"), false, "another character's token");
  });
});

describe("party lines, the DM's own and archive pages (S7, S10)", () => {
  test("an HP line only some players read keeps each copy's reader's view, and the DM's line the DM's view", () => {
    const state = sourceTable();
    state.tokens.wolf = token("wolf", { name: "Wolf", x: 5, y: 5, visibility: "dm", ownerIds: ["p2"] });
    const t = new SourceTable(state);
    const roll = t.roll(DM, "all", ["g1", "g2", "g3", "shadow"].map((id) => ({ formula: "1d4", creature: { tokenId: id } })));
    const lines = t.hp(DM, { tokenId: "wolf" }, damage(2), roll);
    const dmLine = lines.find((l) => l.copyOf === undefined)!;
    assert.deepEqual(sourceOf(dmLine), { by: "dm1", dm: true, rolled: true, creatures: [{ tokenId: "g1" }, { tokenId: "g2" }], more: 2 });
    const copy = lines.find((l) => l.copyOf !== undefined)!;
    assert.equal(copy.to?.[0], "p2");
    assert.deepEqual(sourceOf(copy), { by: "dm1", dm: true, rolled: true, creatures: [{ tokenId: "g1" }, { tokenId: "g2" }] });
    assert.equal(seen(t.state, copy.id, P1), null);
  });

  test("a DM line holds the DM's view alone", () => {
    const t = new SourceTable();
    const roll = t.roll(DM, "dm", ["shadow", "g1", "g2"].map((id) => ({ formula: "1d4", creature: { tokenId: id } })));
    const [line] = t.hp(DM, { tokenId: "shadow" }, damage(2), roll);
    assert.deepEqual(sourceOf(line), { by: "dm1", dm: true, rolled: true, creatures: [{ tokenId: "shadow" }, { tokenId: "g1" }], more: 1 });
    assert.equal(seen(t.state, line!.id, P1), null);
  });

  test("an archive page reads its lines by the same rules as the live log", () => {
    const t = new SourceTable();
    const roll = t.roll(DM, "dm", [{ formula: "1d8", creature: { tokenId: "sk2" } }, { formula: "1d8", creature: { tokenId: "shadow" } }]);
    const [line] = t.hp(DM, MORGAN, damage(9), roll);
    const page = (v: Viewer) => projectArchivedLog(t.state, [line!], v, { sceneId: "s1" });
    assert.deepEqual(named(sourceOf(page(P1)[0])), ["sk2"]);
    assert.deepEqual(named(sourceOf(page(DM)[0])), ["sk2", "shadow"]);
    t.apply(update("sk2", "dm"));
    assert.deepEqual(sourceOf(page(P1)[0]), { by: "dm1", dm: true });
    assert.equal(projectArchivedLog(t.state, [line!], DISPLAY, { sceneId: "s1" }).length, 0);
  });
});

describe("a group save's acting creature against a rolled hidden Shadow (D-261222-188, D-261222-272)", () => {
  test("the DM reads rolled against acting, and players equal copies", () => {
    const rolled = new SourceTable();
    const roll = rolled.roll(DM, "dm", [{ formula: "2d6", creature: { tokenId: "shadow" } }]);
    const [a] = rolled.hp(DM, MORGAN, damage(7), roll);
    const acting = new SourceTable();
    acting.roll(DM, "dm", [{ formula: "2d6", creature: { tokenId: "shadow" } }]);
    const [b] = acting.apply({ t: "actor.outcome", plan: "plan-shadow", origin: { tokenId: "shadow" }, targets: [{ target: MORGAN, amount: 7 }] } as Op).log.filter((l) => l.data?.type === "hp");
    assert.equal(sourceOf(seen(rolled.state, a!.id, DM))?.rolled, true);
    assert.equal(sourceOf(seen(acting.state, b!.id, DM))?.rolled, undefined);
    for (const v of [P1, P2]) assert.deepEqual(sourceOf(seen(rolled.state, a!.id, v)), sourceOf(seen(acting.state, b!.id, v)), v.memberId);
  });
});
