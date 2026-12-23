import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { resolveDiceOp, type DiceOp } from "./dice/resolve.ts";
import { lineAudience, lineNumber } from "./logRings.ts";
import { describeEvent, type LogNames } from "./logText.ts";
import type { LogEntry, LogEvent, RoomState, Token, Viewer } from "./model.ts";
import { canApply } from "./permissions.ts";
import { cellVision } from "./perPlayerTestutil.ts";
import { holdsCharacter, projectArchivedLog, projectState } from "./project.ts";
import type { ActorTarget, Op, OpOf, RestoreEntry } from "./protocol.ts";
import { applyOp } from "./reducer.ts";
import { hpUndoRestore } from "./reducer/hpUndo.ts";
import { visionRules } from "./ruleHooks.ts";
import { actor, apply, character, DM, diceLine, env, member, P1, P2, room, scene, token } from "./testutil.ts";

/*
 * How a line, a roll, a source, a correction and a refusal name a character
 * and who reads each: one of the party's by its name, one of the DM's own
 * and a token that hides its name as any creature on the map.
 */

/** A table display reads turn lines alone, so none of these reach it. */
const TV: Viewer = { memberId: "display:abcdefghijkl", role: "player" };
const ANY = { sceneId: null };
const REAL = "Korvath the Spy";

/** A token of Korvath, the DM's own, which goes by another name and hides nothing. */
const harbor = (id = "harbor", over: Partial<Token> = {}): Token => token(id, { kind: "npc", name: "Harbor master", x: 5, y: 5, actor: { ref: "korvath" }, ...over });
/** A token of Thorn, whom p1 plays, that hides its name. */
const hooded = (id = "hooded", over: Partial<Token> = {}): Token => token(id, { kind: "npc", name: "Thorn", nameHidden: true, publicName: "Hooded figure", x: 6, y: 6, actor: { ref: "thorn" }, ...over });
const hero = (over: Partial<Token> = {}): Token => token("hero", { kind: "pc", name: "Thorn", x: 2, y: 2, actor: { ref: "thorn" }, ownerIds: ["p1"], ...over });

function table(tokens: Token[], over: Partial<RoomState> = {}): RoomState {
  return room({
    members: { dm1: member("dm1", "dm"), p1: member("p1"), p2: member("p2") },
    characters: { korvath: character("korvath", { name: REAL, ownerIds: [] }), thorn: character("thorn", { name: "Thorn", ownerIds: ["p1"] }) },
    tokens: Object.fromEntries(tokens.map((t) => [t.id, t])),
    ...over,
  });
}

const hit = (target: ActorTarget, amount = 5): Op => ({ t: "actor.hp", target, change: { kind: "damage", amount } });
/** What the line of the last change says and who may read it. */
const written = (state: RoomState): LogEntry & { data: Record<string, unknown> } => state.log.at(-1) as LogEntry & { data: Record<string, unknown> };
const held = (state: RoomState, viewer: Viewer): LogEvent[] => projectState(state, viewer, ANY).log.flatMap((l) => (l.data ? [l.data] : []));
const archived = (state: RoomState, viewer: Viewer): LogEvent[] => projectArchivedLog(state, state.log, viewer, ANY).flatMap((l) => (l.data ? [l.data] : []));
function said(state: RoomState, viewer: Viewer): string[] {
  const names = { ...(projectState(state, viewer, viewer.role === "dm" ? { sceneId: "s1" } : ANY) as unknown as LogNames), viewer };
  return held(state, viewer).map((data) => describeEvent(data, names, viewer.role === "dm"));
}
const OTHERS = [P1, P2];

/** Hides Korvath's token from every player, each in its own way. */
const AWAY: Record<string, (s: RoomState) => RoomState> = {
  "hidden by the DM": (s) => apply(s, { t: "token.update", tokenId: "harbor", patch: { visibility: "dm" } }, DM, 40),
  "under fog": (s) => ({ ...s, scenes: { ...s.scenes, s1: { ...s.scenes.s1!, fogEnabled: true } } }),
  "on another scene": (s) => ({ ...s, tokens: { ...s.tokens, harbor: { ...s.tokens.harbor!, sceneId: "s2" } } }),
  "in a blackout": (s) => ({ ...s, meta: { ...s.meta, view: { ...s.meta.view, blackout: true } } }),
};

describe("a line about a character of the DM's own", () => {
  test("holds its token and the character, and players read the token's alone", () => {
    const state = apply(table([harbor()]), hit({ tokenId: "harbor" }));
    const line = written(state);
    assert.deepEqual([line.data.tokenId, line.data.characterId, line.data.seen], ["harbor", "korvath", true]);
    for (const v of OTHERS) {
      const [data] = held(state, v);
      assert.equal((data as { tokenId?: string }).tokenId, "harbor", v.memberId);
      for (const copy of [data, archived(state, v)[0]]) assert.equal(JSON.stringify(copy).includes("korvath"), false, v.memberId);
      assert.match(said(state, v)[0]!, /Harbor master/);
    }
    assert.match(said(state, DM)[0]!, /Harbor master/, "the DM reads the name on the map");
  });

  for (const [where, away] of Object.entries(AWAY)) {
    test(`written with its token ${where}, it is the DM's`, () => {
      const state = apply(away(table([harbor()])), hit({ tokenId: "harbor" }), DM, 41);
      assert.equal(lineAudience(written(state)), "dm");
      for (const v of [...OTHERS, TV]) assert.deepEqual([held(state, v), archived(state, v)], [[], []], v.memberId);
      assert.equal(held(state, DM).length, 1);
    });

    test(`it leaves players' logs with its token ${where}, and comes back with it`, () => {
      const start = apply(table([harbor()]), hit({ tokenId: "harbor" }));
      const gone = away(start);
      for (const v of OTHERS) {
        assert.deepEqual([held(gone, v), archived(gone, v)], [[], []], v.memberId);
        assert.equal(held({ ...gone, meta: start.meta, scenes: start.scenes, tokens: start.tokens }, v).length, 1, v.memberId);
      }
    });
  }

  test("goes with its deleted token, and an undo of the delete brings it back", () => {
    const start = apply(table([harbor()]), hit({ tokenId: "harbor" }));
    const deleted = applyOp(start, { t: "token.delete", tokenId: "harbor" }, DM, env(2));
    assert.ok(deleted.ok && deleted.inverse);
    for (const v of OTHERS) assert.deepEqual(held(deleted.state, v).filter((d) => d.type === "hp"), [], v.memberId);
    assert.match(said(deleted.state, DM)[0]!, new RegExp(REAL), "the DM reads the page's name once the token is gone");
    const back = apply(deleted.state, { t: "sys.restore", from: "undo", entries: deleted.inverse as RestoreEntry[], deps: true }, DM, 3);
    for (const v of OTHERS) assert.match(said(back, v)[0]!, /Harbor master/, v.memberId);
  });

  test("follows the token's name and never the page's", () => {
    const start = apply(table([harbor()]), hit({ tokenId: "harbor" }));
    const token = (patch: OpOf<"token.update">["patch"], from: RoomState, seq: number) => apply(from, { t: "token.update", tokenId: "harbor", patch }, DM, seq);
    const guard = token({ name: "Dock guard" }, start, 2);
    const unnamed = token({ nameHidden: true }, guard, 3);
    const open = token({ nameHidden: false }, unnamed, 4);
    for (const v of OTHERS) {
      assert.match(said(guard, v)[0]!, /Dock guard/, v.memberId);
      assert.match(said(unnamed, v)[0]!, /Unknown creature/, v.memberId);
      assert.match(said(open, v)[0]!, /Dock guard/, v.memberId);
      const renamed = apply(start, { t: "character.update", characterId: "korvath", patch: { name: "Someone else" } }, DM, 2);
      assert.deepEqual(held(renamed, v), held(start, v), v.memberId);
    }
  });

  test("its last change by the page goes by the first token every player sees, then the first some see, then by the page alone", () => {
    const lineOf = (tokens: Token[], over: Partial<RoomState> = {}) => written(apply(table(tokens, over), hit({ characterId: "korvath" }))).data;
    assert.deepEqual([lineOf([harbor("b"), harbor("a", { visibility: "dm" }), harbor("c")]).tokenId], ["b"]);
    const alone = lineOf([harbor("a", { visibility: "dm" })]);
    assert.deepEqual([alone.tokenId, alone.characterId, alone.seen], [undefined, "korvath", undefined]);
  });

  test("where each player sees for themselves, it is theirs who saw its token, by the page too", () => {
    const real = { ...visionRules };
    Object.assign(visionRules, cellVision);
    try {
      // Each creature sees three cells out (perPlayerTestutil.ts), so the harbor master is in p1's sight alone.
      const state = table([harbor("a", { x: 30, y: 30 }), harbor("b"), hero({ x: 4, y: 5 }), token("bree", { kind: "pc", ownerIds: ["p2"], x: 15, y: 15 })]);
      state.scenes.s1 = scene("s1", { vision: { on: true, light: "bright", perPlayer: true } });
      state.holders.s1 = { sceneId: "s1", rev: 0, entries: [{ memberId: "p1", on: true }, { memberId: "p2", on: true }] };
      for (const target of [{ tokenId: "b" }, { characterId: "korvath" }]) {
        const after = apply(state, hit(target));
        assert.deepEqual([P1, P2].map((v) => held(after, v).map((d) => (d as { tokenId?: string }).tokenId)), [["b"], []]);
        for (const line of after.log.filter((l) => lineAudience(l) === "party")) assert.equal(JSON.stringify(projectState(after, P1, ANY).log).includes("korvath"), false, line.id);
      }
    } finally {
      Object.assign(visionRules, real);
    }
  });

  test("by the page with no token in view it is the DM's and its borrower's", () => {
    const lent = table([harbor("harbor", { visibility: "dm" }), harbor("lent", { visibility: "dm", ownerIds: ["p2"] })]);
    const state = apply(lent, hit({ characterId: "korvath" }));
    assert.deepEqual([P1, TV].map((v) => held(state, v)), [[], []]);
    assert.equal(held(state, P2).length, 1);
    assert.match(said(state, P2)[0]!, new RegExp(REAL));
  });
});

describe("a hit taken back from the Log", () => {
  const takeBack = (state: RoomState): RoomState => {
    const built = hpUndoRestore(state, written(state).id);
    assert.ok(built.ok);
    return apply(state, { t: "sys.restore", from: "undo", entries: built.entries, deps: true, undid: written(state).id }, DM, 2);
  };

  test("names the token the hit went to while it is there, and the character after", () => {
    const start = apply(table([harbor("a"), harbor("b", { name: "Dock guard" })]), hit({ tokenId: "b" }));
    const back = written(takeBack(start)).data;
    assert.deepEqual([back.back, back.tokenId, back.characterId], [true, "b", "korvath"]);
    for (const v of OTHERS) assert.match(said(takeBack(start), v).at(-1)!, /Dock guard/, v.memberId);
    const gone = apply(start, { t: "token.delete", tokenId: "b" }, DM, 2);
    const built = hpUndoRestore(gone, written(start).id);
    assert.ok(built.ok && built.entries.every((e) => e.key === "character:korvath"));
  });
});

describe("the DM takes back a creature's deletion", () => {
  /** What each player reads of the undo and the redo, when an effect on the hero counts the creature's turns. */
  const lines = (tokens: Token[], op: Op, scope: "play" | "setup", opVersion?: number) => {
    const at = (seq: number) => ({ ...env(seq), ...(opVersion !== undefined ? { opVersion } : {}) });
    const go = (state: RoomState, next: Op, seq: number) => {
      const done = applyOp(state, next, DM, at(seq));
      assert.ok(done.ok && done.inverse, next.t);
      return done as { state: RoomState; inverse: RestoreEntry[] };
    };
    let state = apply(table([hero(), ...tokens]), { t: "encounter.start", entries: [{ id: "e1", tokenId: "it", value: 12 }] }, DM, 1);
    state = apply(state, { t: "actor.effect.add", target: { tokenId: "hero" }, effect: { id: "fright", key: "frightened", duration: { mode: "turnEnd", of: { tokenId: "it" } } } }, DM, 2);
    const gone = go(state, op, 3);
    const back = go(gone.state, { t: "sys.restore", entries: gone.inverse, from: "undo", deps: true, scope, correction: { label: "deleting it" } }, 4);
    const again = go(back.state, { t: "sys.restore", entries: back.inverse, from: "redo", deps: true, scope, correction: { label: "deleting it" } }, 5);
    const read = (v: Viewer) => held(again.state, v).filter((d) => d.type === "correction");
    return { players: OTHERS.map(read), dm: read(DM) };
  };
  const plain = () => lines([token("it", { kind: "npc", name: "Harbor master", x: 5, y: 5 })], { t: "token.delete", tokenId: "it" }, "play");

  test("reads the same to players whether the creature had a page of its own or not", () => {
    const paged = lines([harbor("it")], { t: "character.delete", characterId: "korvath" }, "setup");
    assert.equal(plain().players[0]!.length, 2, "p1 reads the undo and the redo");
    assert.deepEqual(paged.players, plain().players);
    assert.deepEqual(paged.dm.map((d) => d.type === "correction" && d.scope), ["setup", "setup"], "the DM's own line keeps its kind");
  });

  test("an op stored before version 74 keeps the kind it was written with", () => {
    const paged = lines([harbor("it")], { t: "character.delete", characterId: "korvath" }, "setup", 73);
    assert.deepEqual(paged.players[0]!.map((d) => d.type === "correction" && d.scope), ["setup", "setup"]);
  });
});

describe("a token of the party's that hides its name", () => {
  test("its line names the token to everyone but its players, who keep the character's", () => {
    const state = apply(table([hooded(), hero()]), hit({ tokenId: "hooded" }));
    assert.deepEqual([written(state).data.tokenId, written(state).data.characterId], ["hooded", "thorn"]);
    assert.equal(JSON.stringify(held(state, P2)).includes("thorn"), false);
    assert.match(said(state, P2)[0]!, /Hooded figure/);
    assert.equal((held(state, P1)[0] as { characterId?: string }).characterId, "thorn");
  });

  test("its player keeps the line wherever the token stands, and after it is gone", () => {
    const start = apply(table([hooded(), hero()]), hit({ tokenId: "hooded" }));
    const hid = apply(start, { t: "token.update", tokenId: "hooded", patch: { visibility: "dm" } }, DM, 2);
    const gone = apply(start, { t: "token.delete", tokenId: "hooded" }, DM, 2);
    for (const state of [hid, gone]) {
      assert.equal(held(state, P1).filter((d) => d.type === "hp").length, 1);
      assert.equal(held(state, P2).filter((d) => d.type === "hp").length, 0);
    }
  });

  test("a line of its open token or its page names the character, never the token that hides it", () => {
    for (const target of [{ tokenId: "hero" }, { characterId: "thorn" }] as const) {
      const state = apply(table([hooded(), hero()]), hit(target));
      assert.deepEqual([written(state).data.tokenId, written(state).data.characterId], [undefined, "thorn"]);
      for (const v of OTHERS) assert.deepEqual(held(state, v).map((d) => ("characterId" in d ? d.characterId : null)), ["thorn"], v.memberId);
    }
  });

  test("while it stands on players' scene, a change of the page reaches only those who play it or see its open token", () => {
    const by = (tokens: Token[]) => apply(table(tokens), hit({ characterId: "thorn" }));
    const only = by([hooded()]);
    assert.deepEqual(held(only, P2), []);
    assert.equal(held(only, P1).length, 1);
    const both = by([hooded(), hero()]);
    for (const v of OTHERS) assert.equal(held(both, v).length, 1, `${v.memberId} sees the open token`);
    for (const over of [{ visibility: "dm" as const }, { sceneId: "s2" }]) {
      const away = by([hooded("hooded", over)]);
      for (const v of OTHERS) assert.equal(held(away, v).length, 1, `${v.memberId}, with the other token ${JSON.stringify(over)}`);
    }
  });

  test("a rest by the page is read by everyone, and what it healed by those who may", () => {
    const state = apply(apply(table([hooded()]), hit({ characterId: "thorn" }, 4)), { t: "actor.rest", target: { characterId: "thorn" }, kind: "long" } as Op, DM, 2);
    const rest = (v: Viewer) => held(state, v).find((d) => d.type === "rest") as Extract<LogEvent, { type: "rest" }> | undefined;
    assert.ok(rest(P1)?.left, "its player reads the HP");
    assert.deepEqual(rest(P2), { type: "rest", kind: "long", characterId: "thorn" });
  });
});

describe("the lines a character had before its room took change format 74 (Character.linesFrom)", () => {
  const at = (seq: number): LogEntry => ({ id: `${seq}:0`, at: "2026-11-01T19:00:00.000Z", kind: "event", from: "dm1", text: "", data: { type: "hp", characterId: "thorn", change: "damage", amount: seq } });
  const old = (linesFrom: number | undefined, over: { ownerIds?: string[]; party?: true } = {}) => {
    const state = table([hero()], { log: [at(7), at(8), at(9)] });
    state.characters.thorn = character("thorn", { name: "Thorn", ownerIds: ["p1"], ...over, ...(linesFrom !== undefined ? { linesFrom } : {}) });
    return state;
  };
  const amounts = (lines: LogEvent[]) => lines.map((d) => (d as { amount?: number }).amount);

  test("up to the stamp they are its players', the stamp's own line too, in the live log and in the archive", () => {
    const state = old(lineNumber("8:0"));
    for (const read of [held, archived]) {
      assert.deepEqual(amounts(read(state, P2)), [9]);
      assert.deepEqual(amounts(read(state, P1)), [7, 8, 9]);
    }
    assert.deepEqual(amounts(held(old(undefined), P2)), [7, 8, 9], "with no stamp they are everyone's");
  });

  test("the stamp reaches no player, its owner included", () => {
    const state = old(lineNumber("8:0"));
    for (const v of OTHERS) assert.equal(JSON.stringify(projectState(state, v, ANY)).includes("linesFrom"), false, v.memberId);
  });
});

describe("rolls", () => {
  const roll = (creature: { tokenId: string } | { characterId: string }, state: RoomState, who: Viewer = DM) => {
    const op = resolveDiceOp({ t: "dice.roll", tag: "t", to: "all", rolls: [{ formula: "1d20", label: "Stealth", creature }] } as DiceOp, state, { draw: () => 9, batch: "AbCdEfGhIjKlMnOp" });
    assert.ok(op.ok);
    return apply(state, op.op, who, 5);
  };
  const rolls = (state: RoomState, v: Viewer) => held(state, v).flatMap((d) => (d.type === "dice" ? d.rolls : []));

  test("by a token of the DM's own they name the token, and out of sight they are the DM's, marked so", () => {
    const seen = roll({ tokenId: "harbor" }, table([harbor()]));
    for (const v of [P1, P2]) assert.deepEqual(rolls(seen, v).map((r) => [r.tokenId, r.characterId]), [["harbor", undefined]], v.memberId);
    const away = roll({ tokenId: "harbor" }, table([harbor("harbor", { visibility: "dm" })]));
    for (const v of OTHERS) assert.deepEqual(rolls(away, v), [], v.memberId);
    assert.equal(rolls(away, DM)[0]!.unseen, true);
  });

  test("by the page of the DM's own they go by the token players see, and with none they are the DM's", () => {
    const seen = roll({ characterId: "korvath" }, table([harbor()]));
    for (const v of [P1, P2]) assert.deepEqual(rolls(seen, v).map((r) => [r.tokenId, r.characterId]), [["harbor", undefined]], v.memberId);
    const none = roll({ characterId: "korvath" }, table([]));
    for (const v of OTHERS) assert.deepEqual(rolls(none, v), [], v.memberId);
    assert.equal(rolls(none, DM).length, 1);
  });

  test("by the page of one of the party's they name it, with a token about that hides it", () => {
    const state = roll({ characterId: "thorn" }, table([hooded()]), P1);
    assert.deepEqual(rolls(state, P2).map((r) => [r.tokenId, r.characterId]), [[undefined, "thorn"]]);
    const stranger = roll({ tokenId: "hooded" }, table([hooded("hooded", { ownerIds: ["p1"] })]), P1);
    assert.deepEqual(rolls(stranger, P2).map((r) => [r.tokenId, r.characterId]), [["hooded", undefined]]);
  });

  test("for initiative they name their creature as its row in the fight reads", () => {
    const initiative = (creature: ActorTarget, entries: object[], state: RoomState, by = P1, opVersion?: number) => {
      const fight = apply(state, { t: "encounter.start", entries } as Op, DM, 4);
      const op = resolveDiceOp({ t: "dice.roll", tag: "t", to: "all", rolls: [{ formula: "1d20", label: "Initiative", creature, initiative: true }] } as DiceOp, fight, { draw: () => 9, batch: "AbCdEfGhIjKlMnOp" });
      assert.ok(op.ok);
      const result = applyOp(fight, op.op, by, { ...env(5), ...(opVersion === undefined ? {} : { opVersion }) });
      assert.ok(result.ok);
      return result.state;
    };
    const named = (state: RoomState, v: Viewer) => rolls(state, v).map((r) => [r.tokenId, r.characterId]);
    const both = table([hero(), hooded("hooded", { ownerIds: ["p1"] })]);
    const byPage = [{ id: "row", characterId: "thorn" }];
    const byHero = [{ id: "row", tokenId: "hero", characterId: "thorn" }];
    const byHood = [{ id: "row", tokenId: "hooded", characterId: "thorn" }];
    for (const creature of [{ tokenId: "hooded" }, { characterId: "thorn" }]) {
      for (const row of [byPage, byHero]) assert.deepEqual(named(initiative(creature, row, both), P2), [[undefined, "thorn"]], JSON.stringify([creature, row]));
      assert.deepEqual(named(initiative(creature, byHood, both), P2), [["hooded", undefined]], JSON.stringify(creature));
      assert.deepEqual(named(initiative(creature, [...byHero, { id: "too", tokenId: "hooded", characterId: "thorn" }], both), P2), [creature.tokenId === undefined ? [undefined, "thorn"] : ["hooded", undefined]], "each by its own row where both have one");
      assert.deepEqual(named(initiative(creature, [{ id: "row", label: "Lair" }], both), P2), [creature.tokenId === undefined ? [undefined, "thorn"] : ["hooded", undefined]], "with no row, as it was rolled");
    }
    const two = table([harbor("a"), harbor("z", { name: "Dock guard", ownerIds: ["p1"] })]);
    assert.deepEqual(named(initiative({ characterId: "korvath" }, [{ id: "row", tokenId: "z", characterId: "korvath" }], two, DM), P2), [["z", undefined]]);
    assert.deepEqual(named(initiative({ tokenId: "z" }, [{ id: "row", characterId: "korvath" }], two, DM), P2), [["z", undefined]], "a row by the page of the DM's own is not theirs to read");
    assert.deepEqual(named(initiative({ tokenId: "z" }, [{ id: "row", tokenId: "a", characterId: "korvath" }], two), P2), [["z", undefined]], "p1 plays z alone");
    const hiddenRow = [{ id: "row", tokenId: "hooded", characterId: "thorn", hidden: true }];
    assert.deepEqual([P1, DM].map((by) => named(initiative({ characterId: "thorn" }, hiddenRow, both, by), P2)), [[[undefined, "thorn"]], [["hooded", undefined]]], "a row the DM hides says nothing to the hero's player");
    const lent = table([hero(), hooded("hooded", { ownerIds: ["p2"] })]);
    assert.deepEqual(named(initiative({ tokenId: "hooded" }, byHero, lent, P2), P1), [["hooded", "thorn"]], "p2 plays the token alone, and Thorn's player reads whose it is");
    assert.deepEqual(rolls(initiative({ tokenId: "hooded" }, byPage, both, P1, 73), DM).map((r) => [r.tokenId, r.characterId]), [["hooded", undefined]], "one stored before version 74 stays as rolled");
  });

  test("for initiative, a player's roll keeps to the rows their copy holds", () => {
    const thorns = [{ id: "row", tokenId: "hooded" }];
    const roll = (state: RoomState) => {
      const op = resolveDiceOp({ t: "dice.roll", tag: "t", to: "all", rolls: [{ formula: "1d20", label: "Initiative", creature: { characterId: "thorn" }, initiative: true }] } as DiceOp, state, { draw: () => 9, batch: "AbCdEfGhIjKlMnOp" });
      assert.ok(op.ok);
      return apply(state, op.op, P1, 5);
    };
    const shown = apply(table([hero(), hooded()]), { t: "encounter.start", entries: thorns } as Op, DM, 4);
    const line = (state: RoomState) => (written(state).data as unknown as { rolls: { tokenId?: string; characterId?: string }[] }).rolls.map((r) => [r.tokenId, r.characterId]);
    assert.deepEqual(line(roll(shown)), [["hooded", "thorn"]]);
    const hidden: Record<string, RoomState> = {
      "on another scene": { ...shown, tokens: { ...shown.tokens, hooded: { ...shown.tokens.hooded!, sceneId: "s2" } } },
      "in a blackout": { ...shown, meta: { ...shown.meta, view: { ...shown.meta.view, blackout: true } } },
    };
    for (const [where, state] of Object.entries(hidden)) {
      const after = roll(state);
      assert.equal(projectState(state, P1, ANY).encounter?.entries.length ?? 0, 0, where);
      assert.deepEqual(line(after), [[undefined, "thorn"]], where);
      assert.equal(JSON.stringify(projectState(after, P1, ANY)).includes("hooded"), false, where);
    }
  });

  test("a death save and a recharge roll of the DM's by a token that hides its name read the same whoever is behind it, and open to the character's own player", () => {
    const own = actor({ life: "dying", hp: { cur: 0, max: 20, temp: 0 } });
    const behind = (thorn: object) => {
      const state = table([hooded()]);
      state.characters.thorn = { ...state.characters.thorn!, actor: own, ...thorn };
      return state;
    };
    const rooms = { "a player's hero": behind({}), "an ally the DM runs": behind({ ownerIds: [], party: true }), "a creature of its own": table([hooded("hooded", { actor: { inline: own } })]) };
    const death = { t: "actor.deathRoll", tag: "t1", target: { tokenId: "hooded" } } as DiceOp;
    const recharge = { t: "actor.rechargeRoll", tag: "t1", target: { tokenId: "hooded" }, key: "a:web", name: "Web", min: 5 } as DiceOp;
    const after = (state: RoomState, asked: DiceOp, opVersion?: number, by = DM, draw = 11) => {
      const op = resolveDiceOp(asked, state, { draw: () => draw, batch: "AbCdEfGhIjKlMnOp" });
      assert.ok(op.ok, op.ok ? "" : op.message);
      const result = applyOp(state, op.op, by, { ...env(5), ...(opVersion === undefined ? {} : { opVersion }) });
      assert.ok(result.ok);
      return result.state;
    };
    const lines = (state: RoomState, v: Viewer) => [projectState(state, v, ANY).log, projectArchivedLog(state, state.log, v, ANY)];
    const dice = (state: RoomState, v: Viewer) => held(state, v).filter((d) => d.type === "dice").map((d) => [d.to, d.rolls.length]);
    for (const [what, asked, draw] of [["a death save", death, 11], ["a natural 20", death, 20], ["a recharge roll", recharge, 4]] as const) {
      const [hero, ally, creature] = Object.values(rooms).map((state) => after(state, asked, undefined, DM, draw));
      assert.deepEqual(dice(creature!, P2), [["dm", 0]], `${what}: rolled in secret`);
      for (const other of [hero!, ally!]) assert.deepEqual(lines(other, P2), lines(creature!, P2), what);
      assert.deepEqual(dice(hero!, P1), [["all", 1]], `${what}, for Thorn's player`);
      assert.deepEqual(dice(ally!, P1), [["dm", 0]], what);
      for (const v of [P1, P2]) assert.equal(JSON.stringify(lines(hero!, v)).includes("openTo"), false, what);
      const given = { ...hero!, characters: { ...hero!.characters, thorn: { ...hero!.characters.thorn!, ownerIds: ["p1", "p2"] } } };
      assert.deepEqual([dice(given, P1), dice(given, P2)], [[["all", 1]], [["dm", 0]]], "whoever plays it later reads what they read then");
      assert.deepEqual(dice(after(rooms["a player's hero"], asked, 73, DM, draw), P2), [["all", 1]], `${what} stored before version 74`);
      assert.deepEqual(dice(after(rooms["a player's hero"], asked, undefined, P1, draw), P2), [["all", 1]], `${what} by its own player`);
    }
  });

  test("a DM's own Secret keeps a roll by such a token from its character's player too", () => {
    const op = resolveDiceOp({ t: "dice.roll", tag: "t", to: "dm", rolls: [{ formula: "1d20", creature: { tokenId: "hooded" } }] } as DiceOp, table([hooded()]), { draw: () => 9, batch: "AbCdEfGhIjKlMnOp" });
    assert.ok(op.ok);
    assert.deepEqual(held(apply(table([hooded()]), op.op, DM), P1).map((d) => d.type === "dice" && d.rolls.length), [0]);
  });

  test("by a token of the party's that hides its name, its player keeps them after it is gone", () => {
    const gone = apply(roll({ tokenId: "hooded" }, table([hooded()])), { t: "token.delete", tokenId: "hooded" }, DM, 6);
    assert.deepEqual([P1, P2].map((v) => rolls(gone, v).length), [1, 0]);
  });
});

test("the turn of a row by the page alone is read by everyone for one of the party's, and stays the DM's for one of the DM's own once it joins the party", () => {
  for (const [id, seen] of [["thorn", true], ["korvath", undefined]] as const) {
    let state = apply(table([hero()]), { t: "encounter.start", entries: [{ id: "first", tokenId: "hero", value: 20 }, { id: "page", characterId: id, value: 10 }] } as Op, DM, 5);
    for (const n of [6, 7]) state = apply(state, { t: "encounter.next" }, DM, n);
    const line = written(state).data;
    assert.deepEqual([line.type, line.entryId, line.seen], ["turn", "page", seen], id);
    state = apply(state, { t: "character.update", characterId: id, patch: { party: true } }, DM, 8);
    assert.equal(held(state, P2).some((d) => d.type === "turn" && d.entryId === "page"), seen === true, id);
  }
});

describe("the source of a hit", () => {
  const from = (creature: { tokenId: string } | { characterId: string }, state: RoomState): RoomState => {
    const line = diceLine("4:0", "t", [{ formula: "1d6", faces: [4], total: 4, label: "Dagger", ...creature }], { by: "dm1" });
    return { ...state, log: [...state.log, { id: "5:0", at: line.at, kind: "event", from: "dm1", text: "", data: { type: "hp", characterId: "thorn", change: "damage", amount: 4, source: { by: "p1", creatures: [creature] } } }] };
  };
  const creatures = (state: RoomState, v: Viewer) => (held(state, v).at(-1) as Extract<LogEvent, { type: "hp" }>).source?.creatures;

  test("a character of the DM's own is named by no line a player reads, and its token is", () => {
    const byPage = from({ characterId: "korvath" }, table([harbor(), hero()]));
    for (const v of OTHERS) assert.equal(creatures(byPage, v)?.length ?? 0, 0, v.memberId);
    assert.deepEqual(creatures(byPage, DM), [{ characterId: "korvath" }]);
    const byToken = from({ tokenId: "harbor" }, table([harbor(), hero()]));
    for (const v of OTHERS) assert.deepEqual(creatures(byToken, v), [{ tokenId: "harbor" }], v.memberId);
  });

  test("one of the party's is named while a token in view shows its name", () => {
    const open = from({ characterId: "thorn" }, table([hero(), hooded()]));
    const covered = from({ characterId: "thorn" }, table([hooded()]));
    assert.deepEqual(creatures(open, P2), [{ characterId: "thorn" }]);
    assert.equal(creatures(covered, P2)?.length ?? 0, 0);
  });
});

describe("ops stored before version 74 keep their lines", () => {
  test("a hit on a token names its character alone, to everyone", () => {
    for (const tokens of [[harbor()], [harbor("harbor", { visibility: "dm" })]]) {
      const result = applyOp(table(tokens), hit({ tokenId: "harbor" }), DM, { ...env(1), opVersion: 73 });
      assert.ok(result.ok);
      const line = written(result.state);
      assert.deepEqual([line.data.tokenId, line.data.characterId, lineAudience(line)], [undefined, "korvath", "shared"]);
    }
  });
});

describe("a player's op on a character their copy lacks answers as an id nobody has", () => {
  const deps = { canUseAsset: () => true };
  const ops = (id: string): Record<string, Op> => ({
    "a change of the page": { t: "character.update", characterId: id, patch: { name: "Mine" } },
    "a delete": { t: "character.delete", characterId: id },
    "a hit": hit({ characterId: id }),
    "a row of the fight": { t: "encounter.add", entries: [{ id: "row", characterId: id, value: 3 }] } as Op,
    "a roll": { t: "dice.roll", tag: "t", to: "all", rolls: [{ formula: "1d20", faces: [9], total: 9, creature: { characterId: id } }] } as unknown as Op,
    "a token": { t: "token.create", token: { ...harbor("mine", { ownerIds: ["p1"], actor: { ref: id } }) } } as unknown as Op,
  });

  test("whatever the op, with its token in view or not", () => {
    for (const tokens of [[harbor()], []]) {
      const state = table(tokens);
      state.encounter = { active: true, round: 1, turn: 0, entries: [] } as unknown as RoomState["encounter"];
      for (const [what, op] of Object.entries(ops("korvath"))) assert.deepEqual(canApply(op, P1, state, deps), canApply(ops("nobody")[what]!, P1, state, deps), what);
    }
  });

  test("one of the party's says whose it is, and a borrower keeps the character they play", () => {
    const state = table([harbor("harbor", { ownerIds: ["p2"] })]);
    const why = (who: Viewer, id: string) => {
      const answer = canApply(ops(id)["a change of the page"]!, who, state, deps);
      return answer.ok ? "ok" : answer.message;
    };
    assert.equal(why(P2, "thorn"), "that is not yours");
    assert.equal(why(P2, "korvath"), "that is not yours");
    assert.equal(why(P1, "korvath"), "that is not here");
    assert.deepEqual([P1, P2, DM, TV].map((v) => holdsCharacter(state, v, state.characters.korvath!)), [false, true, true, false]);
  });
});
