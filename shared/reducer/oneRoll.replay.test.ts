import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { describe, test } from "node:test";
import type { LogEntry, RoomState, Viewer } from "../model.ts";
import { opSchema, type Op } from "../protocol.ts";
import { applyOp } from "../reducer.ts";
import { actor, character, DM, effect, env, member, P1, P2, randomOp, randomState, reveal, rng, room, scene, token } from "../testutil.ts";
import { hpUndoRestore } from "./hpUndo.ts";

/**
 * Ops stored at change format 78 replay to the very bytes they made
 * (docs/design/design-v1-one-roll-once.md 7), from before an HP line kept
 * its roll, a maximum of 0 stopped knocking a creature out and a row hidden
 * by hand stayed hidden. The fixture holds rooms, their ops, and for each op
 * a hash of the whole room and of the lines it wrote, as the build at 78
 * made them, with the HP and turn lines in full for a reader of a failure.
 * Write it again with REPLAY_ONE_ROLL=write only from that build: this file
 * imports nothing it lacks.
 */

const FIXTURE = new URL("./oneRoll.replay.fixture.json", import.meta.url);
const STORED = 78;
const SERVER: Viewer = { memberId: "server", role: "dm" };

/** An op as stored, or one the build refused, which a log never holds but a live room meets. */
type Stored = { op: Op; who: Viewer };
/** The room and the op's lines after it, hashed, or the refusal's words. */
type Mark = [state: string, log: string] | string;
type Case = { name: string; initial: RoomState; ops: Stored[]; marks: Mark[]; lines: LogEntry[] };

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("base64url").slice(0, 16);
const telling = (line: LogEntry) => line.data?.type === "hp" || line.data?.type === "turn" || line.data?.type === "life";

/** A room as the build at 78 runs it, each op kept as the log would store it. */
class Recorder {
  state: RoomState;
  readonly initial: RoomState;
  readonly ops: Stored[] = [];
  readonly marks: Mark[] = [];
  readonly lines: LogEntry[] = [];

  /** Random ops are refused ones too, which no schema need take. */
  readonly random: boolean;

  constructor(initial: RoomState, random = false) {
    this.random = random;
    this.initial = JSON.parse(JSON.stringify(initial)) as RoomState;
    this.state = JSON.parse(JSON.stringify(initial)) as RoomState;
  }

  /** Applies an op and gives back what an Undo of it sends, null where it was refused or leaves nothing to take back. */
  do(op: Op, who: Viewer = DM): { seq: number; undo: Op | null; log: LogEntry[] } {
    if (!this.random) assert.ok(opSchema.safeParse(op).success, `${op.t} is an op as the build stores it: ${JSON.stringify(opSchema.safeParse(op).error?.issues)}`);
    const seq = this.ops.length + 1;
    this.ops.push({ op: JSON.parse(JSON.stringify(op)) as Op, who });
    const result = applyOp(this.state, op, who, { ...env(seq), opVersion: STORED });
    if (!result.ok) {
      this.marks.push(`${result.code}: ${result.message}`);
      return { seq, undo: null, log: [] };
    }
    this.state = result.state;
    this.marks.push([hash(result.state), hash(result.log)]);
    this.lines.push(...result.log.filter(telling));
    return { seq, undo: result.inverse && ({ t: "sys.restore", entries: result.inverse, from: "undo", ops: [seq] } as Op), log: result.log };
  }

  /** An op, its Undo and its Redo. */
  thereAndBack(op: Op, who: Viewer = DM): void {
    const done = this.do(op, who);
    const undone = this.do(done.undo!, who);
    this.do({ ...(undone.undo as Extract<Op, { t: "sys.restore" }>), from: "redo", ops: [done.seq] } as Op, who);
  }

  dice(who: Viewer, to: "all" | "dm", on: (string | null)[], batch?: string, part?: number): string {
    const n = this.ops.length + 1;
    const rolls = on.map((id) => ({ formula: "1d8", ...(id === null ? {} : id.endsWith("-c") ? { creature: { characterId: id } } : { creature: { tokenId: id } }) }));
    const { log } = this.do({ t: "sys.dice", asked: { t: "dice.roll", tag: `tag-${n}`, to, rolls, ...(part ? { part } : {}) }, batch: batch ?? `B${String(n).padStart(15, "0")}`, results: rolls.map(() => ({ formula: "1d8", faces: [4], total: 4 })) } as unknown as Op, who);
    return log.find((l) => l.data?.type === "dice")!.id;
  }

  hit(target: string, amount: number, roll?: string, who: Viewer = DM, kind: "damage" | "heal" = "damage"): Op {
    const op = { t: "actor.hp", target: target.endsWith("-c") ? { characterId: target } : { tokenId: target }, change: { kind, amount }, ...(roll ? { roll } : {}) } as Op;
    this.do(op, who);
    return op;
  }

  case(name: string): Case {
    return { name, initial: this.initial, ops: this.ops, marks: this.marks, lines: this.lines };
  }
}

function table(): RoomState {
  const state = room({
    members: { dm1: member("dm1", "dm"), dm2: member("dm2", "dm"), p1: member("p1"), p2: member("p2") },
    scenes: { s1: scene("s1", { fogEnabled: true }), s2: scene("s2", { order: 1, fogEnabled: true }), s3: scene("s3", { order: 2 }) },
    tokens: {
      sk1: token("sk1", { name: "Skeleton", x: 2, y: 2 }),
      sk2: token("sk2", { name: "Skeleton", x: 3, y: 2 }),
      shadow: token("shadow", { name: "Shadow", x: 4, y: 4, visibility: "dm" }),
      wolf: token("wolf", { name: "Wolf", x: 5, y: 5, visibility: "dm", ownerIds: ["p2"] }),
      ogre: token("ogre", { name: "Ogre", x: 9, y: 9, actor: { inline: actor({ hp: { cur: 30, max: 30, temp: 5 }, legendary: { actionsMax: 3, actionsUsed: 1, resistMax: 2, resistUsed: 0 } }) } }),
      ...Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`g${i + 1}`, token(`g${i + 1}`, { name: "Goblin", x: 2 + i, y: 8 })])),
      morgan: token("morgan", { kind: "pc", name: "Morgan", x: 6, y: 6, ownerIds: ["p1"], actor: { ref: "morgan-c" } }),
      thistle: token("thistle", { kind: "pc", name: "Cloaked figure", nameHidden: true, x: 7, y: 6, ownerIds: ["p2"], actor: { ref: "thistle-c" } }),
    },
    characters: {
      "morgan-c": character("morgan-c", { name: "Morgan", ownerIds: ["p1"], actor: actor({ hp: { cur: 24, max: 24, temp: 0 }, effects: [effect("e-con", { key: "concentrating", spell: "Bless" })] }) }),
      "thistle-c": character("thistle-c", { name: "Thistle", ownerIds: ["p2"], actor: actor({ hp: { cur: 20, max: 20, temp: 0 } }) }),
    },
  });
  reveal(state, "s1", { x: 0, y: 0, w: 20, h: 30 });
  return state;
}

/** HP by a roll from every kind of roller, a hit a player reads alone, group saves, take-backs, Undo and Redo. */
function hits(): Case {
  const r = new Recorder(table());
  const open = r.dice(DM, "all", ["sk1", "shadow"]);
  r.hit("morgan-c", 4, open);
  r.hit("morgan-c", 3, open, P1);
  r.thereAndBack({ t: "actor.hp", target: { tokenId: "g1" }, change: { kind: "damage", amount: 4 }, roll: open } as Op);
  const bare = r.dice(P2, "all", [null]);
  r.hit("morgan-c", 5, bare, P1, "heal");
  const secret = r.dice(DM, "dm", ["shadow"]);
  r.hit("shadow", 2, secret);
  r.hit("wolf", 2, open);
  r.hit("g2", 50, secret);
  const own = r.dice(P2, "dm", ["thistle-c"]);
  r.hit("thistle", 3, own, P2);
  r.hit("g3", 3, own);
  const first = r.dice(DM, "all", ["sk1"], "B0000000000split");
  r.hit("g4", 1, first);
  r.hit("g4", 1, r.dice(DM, "all", ["sk2"], "B0000000000split", 1));
  r.thereAndBack({ t: "actor.outcome", plan: "plan-breath", label: "Fire Breath", origin: { tokenId: "ogre" }, targets: [{ target: { tokenId: "morgan" }, amount: 6 }, { target: { tokenId: "wolf" }, amount: 3, types: ["fire"] }, { target: { tokenId: "g5" }, amount: 2, effects: [{ id: "fx1", key: "prone" }] }] } as Op);
  r.do({ t: "actor.outcome", plan: "plan-typed", origin: { tokenId: "shadow" }, targets: [{ target: { tokenId: "ogre" }, resist: true }, { target: { tokenId: "sk2" }, damage: { parts: [{ amount: 7, type: "fire" }], save: { result: "pass", onPass: "half", dex: true, evasion: false } } }] } as Op);
  r.do({ t: "actor.outcome", plan: "plan-alone", targets: [{ target: { characterId: "thistle-c" }, amount: 1 }] } as Op);
  r.do({ t: "actor.damageMany", hits: [{ target: { tokenId: "sk1" }, amount: 2 }, { target: { tokenId: "shadow" }, amount: 2 }] } as Op);
  r.do({ t: "actor.hp", target: { characterId: "morgan-c" }, change: { kind: "temp", amount: 5 } } as Op);
  r.do({ t: "actor.hp", target: { tokenId: "ogre" }, change: { kind: "set", cur: 12, temp: 0 } } as Op);
  const back = r.hit("ogre", 2, open);
  const line = r.state.log.filter((l) => l.data?.type === "hp" && l.copyOf === undefined && l.id.startsWith(`${r.ops.length}:`))[0]!;
  const built = hpUndoRestore(r.state, line.id);
  assert.ok(built.ok, back.t);
  r.do({ t: "sys.restore", entries: built.entries, from: "undo", deps: true, undid: line.id } as Op);
  r.do({ t: "token.update", tokenId: "sk1", patch: { visibility: "dm" } } as Op);
  r.hit("g5", 1, open);
  r.do({ t: "sys.memberRemove", memberId: "p2" } as Op, SERVER);
  return r.case("hits");
}

/** A maximum of 0 on a monster, on characters, with the room's "Monsters die at 0 HP" on and off, and damage and healing at 0 of 0. */
function zeros(): Case {
  const r = new Recorder(table());
  const set = (id: string, values: object) => r.do({ t: "actor.hp", target: id.endsWith("-c") ? { characterId: id } : { tokenId: id }, change: { kind: "set", ...values } } as Op);
  r.do({ t: "actor.hp", target: { tokenId: "g1" }, change: { kind: "set", max: 0 } } as Op);
  set("g1", { max: 7 });
  r.do({ t: "room.update", settings: { monstersDieAtZero: false } } as Op);
  set("g2", { max: 0 });
  r.hit("g2", 1);
  r.hit("g2", 1);
  r.hit("g2", 3, undefined, DM, "heal");
  set("g2", { max: 9, cur: 9 });
  r.thereAndBack({ t: "actor.hp", target: { characterId: "morgan-c" }, change: { kind: "set", max: 0 } } as Op);
  r.hit("morgan-c", 2, r.dice(DM, "all", ["sk1"]), P1);
  set("thistle-c", { cur: 0, max: 0, temp: 3 });
  r.hit("thistle", 2, undefined, P2);
  r.hit("thistle", 2, undefined, P2);
  set("thistle", { max: 20, cur: 5 });
  set("sk1", { cur: 0 });
  set("sk1", { max: 0 });
  r.hit("sk1", 1);
  return r.case("maxima of 0");
}

/** Rows hidden by hand before and after their first turn, Next, Previous, removals that pass the turn on, and the presses a fight ends with. */
function rows(): Case {
  const r = new Recorder(table());
  const row = (id: string, tokenId: string, value: number, hidden = false) => ({ id, tokenId, value, hidden });
  const next = () => r.do({ t: "encounter.next" } as Op);
  const prev = () => r.do({ t: "encounter.prev" } as Op);
  const hide = (entryId: string, hidden = true) => r.do({ t: "encounter.update", entryId, patch: { hidden } } as Op);
  r.do({ t: "encounter.start", entries: [row("e1", "g1", 20), row("e2", "shadow", 15, true), row("e3", "g2", 10, true), row("e4", "g3", 5), row("e5", "morgan", 3)] } as Op);
  next();
  next();
  hide("e2");
  next();
  prev();
  next();
  next();
  next();
  next();
  next();
  hide("e3");
  r.thereAndBack({ t: "encounter.remove", entryIds: ["e2"] } as Op);
  next();
  hide("e5");
  r.do({ t: "token.delete", tokenId: "g3" } as Op);
  r.do({ t: "room.update", settings: { revealHiddenOnTurn: false } } as Op);
  hide("e1");
  next();
  r.do({ t: "clock.start", id: "c1", at: 8 * 3_600, shown: true, calendar: { kind: "months", months: [{ name: "Month 1", days: 30 }], era: "AF" } } as Op);
  r.do({ t: "clock.update", shown: false, at: 9 * 3_600 } as Op);
  r.thereAndBack({ t: "encounter.end" } as Op);
  r.do({ t: "clock.update", calendar: { kind: "months", months: [{ name: "Month 1", days: 20 }], era: "AF" } } as Op);
  r.do({ t: "clock.stop" } as Op);
  r.do({ t: "view.blackout", blackout: true } as Op);
  r.do({ t: "fog.draft", sceneId: "s2", add: [{ id: "f1", mode: "reveal", shape: { kind: "rect", x: 0, y: 0, w: 4, h: 4 } }] } as unknown as Op);
  r.do({ t: "fog.publish", sceneId: "s2" } as Op);
  r.thereAndBack({ t: "room.setPlayerScene", sceneId: "s2" } as Op);
  r.do({ t: "view.blackout", blackout: false, whilePlayersOn: "s1" } as Op);
  r.do({ t: "view.blackout", blackout: false, whilePlayersOn: "s2" } as Op);
  r.do({ t: "scene.delete", sceneId: "s3" } as Op);
  return r.case("rows and presses");
}

/** A turn passed on to rows nobody has seen yet: by a removal, by a deleted creature, and the removal's Undo. */
function removals(): Case {
  const r = new Recorder(table());
  const row = (id: string, tokenId: string, value: number, hidden = false) => ({ id, tokenId, value, hidden });
  r.do({ t: "encounter.start", entries: [row("e1", "g1", 20), row("e2", "shadow", 15, true), row("e3", "g2", 10), row("e4", "g3", 5, true), row("e5", "morgan", 3)] } as Op);
  r.do({ t: "encounter.next" } as Op);
  r.thereAndBack({ t: "encounter.remove", entryIds: ["e1"] } as Op);
  r.do({ t: "encounter.next" } as Op);
  r.do({ t: "token.delete", tokenId: "g2" } as Op);
  r.do({ t: "encounter.next" } as Op);
  r.do({ t: "encounter.prev" } as Op);
  return r.case("removals");
}

/** A full log: rolls and their hits pushed out of the shared and the DM's rings, and a player's own ring of whispers. */
function rings(): Case {
  const r = new Recorder(table());
  const roll = r.dice(DM, "all", ["sk1"]);
  r.hit("g1", 1, roll);
  r.hit("shadow", 1, roll);
  r.hit("wolf", 1, roll);
  for (let i = 0; i < 52; i++) r.do({ t: "log.whisper", to: ["p2"], text: `w${i}` } as Op);
  r.hit("wolf", 1, roll);
  for (let i = 0; i < 205; i++) r.do({ t: "log.chat", text: `c${i}` } as Op, i % 2 === 0 ? P1 : DM);
  r.hit("g2", 1, roll);
  return r.case("full rings");
}

/** Random rooms and ops of every kind, refused ones too. */
function random(seed: number): Case {
  const r = rng(seed);
  const recorder = new Recorder(randomState(r), true);
  const fights = /^(actor|encounter|sys\.dice|dice|roll|clock)/;
  for (let i = 0; i < 90; i++) {
    const who = [DM, DM, P1, P2][Math.floor(r() * 4)]!;
    // Twice out of three times another op is drawn until one is about a fight, its dice or its HP.
    let op = randomOp(r, recorder.state, who);
    for (let tries = 0; r() < 0.66 && !fights.test(op.t) && tries < 12; tries++) op = randomOp(r, recorder.state, who);
    const done = recorder.do(op, who);
    if (done.undo && r() < 0.15) recorder.do(done.undo, who);
  }
  return recorder.case(`random room ${seed}`);
}

const SEEDS = [783, 784, 786];
const cases = (): Case[] => [hits(), zeros(), rows(), removals(), rings(), ...SEEDS.map(random)];

describe("ops stored at change format 78 replay to the bytes they made (oneRoll)", () => {
  if (process.env.REPLAY_ONE_ROLL === "write") writeFileSync(FIXTURE, `${JSON.stringify(cases())}\n`);
  const pinned = existsSync(FIXTURE) ? (JSON.parse(readFileSync(FIXTURE, "utf8")) as Case[]) : [];

  test("the fixture holds every case, and each kind of op the change touches", () => {
    assert.deepEqual(pinned.map((c) => c.name), ["hits", "maxima of 0", "rows and presses", "removals", "full rings", ...SEEDS.map((s) => `random room ${s}`)]);
    const applied = new Set(pinned.flatMap((c) => c.ops.filter((_, i) => typeof c.marks[i] !== "string").map((s) => s.op.t)));
    for (const t of ["actor.hp", "actor.outcome", "actor.damageMany", "sys.restore", "encounter.next", "encounter.prev", "encounter.remove", "encounter.end", "clock.update", "clock.stop", "room.setPlayerScene", "view.blackout", "fog.publish", "scene.delete"]) assert.ok(applied.has(t as Op["t"]), t);
  });

  /** A case's ops with the first `until` of them at 78 and the rest at today's version, by the lines each wrote. */
  const mixed = (c: Case, until: number): { at: number; line: LogEntry }[] => {
    let state = c.initial;
    return c.ops.flatMap(({ op, who }, i) => {
      const result = applyOp(state, op, who, { ...env(i + 1), ...(i < until ? { opVersion: STORED } : {}) });
      if (!result.ok) return [];
      state = result.state;
      return result.log.map((line) => ({ at: i, line }));
    });
  };
  const byRoll = (lines: readonly { at: number; line: LogEntry }[]) => new Set(lines.flatMap(({ at, line }) => (line.data?.type === "hp" && "batch" in line.data ? [at] : [])));

  test("one tail of ops at 78 and then at today's version: only the later ones keep their roll", () => {
    const c = pinned.find((p) => p.name === "hits")!;
    const all = byRoll(mixed(c, 0));
    assert.ok(all.size > 8, `${all.size} hits by a roll`);
    for (const until of [0, 1, 6, 12, 20, c.ops.length]) assert.deepEqual(byRoll(mixed(c, until)), new Set([...all].filter((at) => at >= until)), `${until} of them at 78`);
  });

  test("a turn passed on to a row nobody had seen showed nothing at 78 and does at today's version, and a row hidden after its turn the other way round", () => {
    // The ops whose turn line players read only at 78, and only at today's version, by kind.
    const apart = (name: string) => {
      const c = pinned.find((p) => p.name === name)!;
      const seen = (until: number) => new Set(mixed(c, until).flatMap(({ at, line }) => (line.data?.type === "turn" && line.data.seen && !line.data.back ? [at] : [])));
      const [then, now] = [seen(c.ops.length), seen(0)];
      return { then: [...then].filter((at) => !now.has(at)).map((at) => c.ops[at]!.op.t), now: [...now].filter((at) => !then.has(at)).map((at) => c.ops[at]!.op.t) };
    };
    assert.deepEqual(apart("removals").then, []);
    assert.ok(apart("removals").now.includes("encounter.remove") && apart("removals").now.includes("token.delete"));
    assert.ok(apart("rows and presses").then.includes("encounter.next"));
  });

  const lives = (c: Case, until: number) => mixed(c, until).flatMap(({ at, line }) => (line.data?.type === "life" && line.data.life !== "alive" ? [at] : []));

  test("the maxima of 0 that knocked creatures out at 78 do so at today's version no more, and a current HP of 0 does", () => {
    const c = pinned.find((p) => p.name === "maxima of 0")!;
    const hurts = new Set(lives(c, c.ops.length));
    assert.ok(hurts.size > 4, `${hurts.size} ops at 78`);
    // The one op that sets a current HP of 0 on a creature with a maximum of its own.
    const zeroed = c.ops.findIndex(({ op }) => op.t === "actor.hp" && op.change.kind === "set" && op.change.cur === 0 && op.change.max === undefined);
    assert.deepEqual(new Set(lives(c, 0)), new Set([zeroed]));
  });

  for (const c of pinned) {
    test(`${c.name}: every op leaves the room and the lines the build at 78 stored, refusals included`, () => {
      let state = c.initial;
      const lines: LogEntry[] = [];
      c.ops.forEach((s, i) => {
        const result = applyOp(state, s.op, s.who, { ...env(i + 1), opVersion: STORED });
        const mark: Mark = result.ok ? [hash(result.state), hash(result.log)] : `${result.code}: ${result.message}`;
        if (result.ok) {
          state = result.state;
          lines.push(...result.log.filter(telling));
        }
        if (JSON.stringify(mark) !== JSON.stringify(c.marks[i])) assert.deepEqual(JSON.parse(JSON.stringify(lines)), c.lines.slice(0, lines.length), `op ${i + 1}, ${s.op.t}: a line differs`);
        assert.deepEqual(mark, c.marks[i], `op ${i + 1}, ${s.op.t}`);
      });
      assert.ok(state.log.every((l) => l.data?.type !== "hp" || !("batch" in l.data)), "no HP line keeps its roll");
    });
  }
});
