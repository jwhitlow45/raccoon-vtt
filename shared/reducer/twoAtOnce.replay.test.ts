import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { describe, test } from "node:test";
import type { LogEntry, RoomState, SceneMap, Viewer } from "../model.ts";
import { opSchema, type Op } from "../protocol.ts";
import { applyOp } from "../reducer.ts";
import type { Sound } from "../sound.ts";
import { actor, AT, character, DM, effect, member, P1, P2, randomOp, randomState, rng, room, scene, token } from "../testutil.ts";

/**
 * Ops stored at change format 79 replay to the very bytes they made
 * (docs/design/design-v1-two-at-once.md 10), from before a change said what
 * it changes. The fixture holds rooms, their ops, and for each op a hash of
 * the whole room and of the lines it wrote, as the build at 79 made them,
 * with what the ops touch in full for a reader of a failure. Write it again
 * with REPLAY_TWO_AT_ONCE=write only from that build: this file imports
 * nothing it lacks.
 */

const FIXTURE = new URL("./twoAtOnce.replay.fixture.json", import.meta.url);
const STORED = 79;

type Stored = { op: Op; who: Viewer };
/** The room and the op's lines after it, hashed, or the refusal's words. */
type Mark = [state: string, log: string] | string;
type Case = { name: string; initial: RoomState; ops: Stored[]; marks: Mark[]; last: unknown };
type Patch = Extract<Op, { t: "scene.update" }>["patch"];

const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("base64url").slice(0, 16);
/** Each op comes a minute after the one before, so a track can end between two. */
const envOf = (seq: number) => ({ seq, at: new Date(Date.parse(AT) + seq * 60_000).toISOString() });
/** What the ops under test write, which a hash alone would not show. */
const told = ({ scenes, encounter, playing, pins, lights, stamps, labels, log }: RoomState) =>
  plain({ scenes, encounter, playing: playing ?? null, pins, lights, stamps, labels, checks: log.filter((l) => l.data?.type === "concentration") });

class Recorder {
  state: RoomState;
  readonly initial: RoomState;
  readonly ops: Stored[] = [];
  readonly marks: Mark[] = [];
  /** Random ops are refused ones too, which no schema need take. */
  readonly random: boolean;

  constructor(initial: RoomState, random = false) {
    this.initial = plain(initial);
    this.state = plain(initial);
    this.random = random;
  }

  /** Applies an op and gives back what an Undo of it sends, null where it was refused or leaves nothing to take back. */
  do(op: Op, who: Viewer = DM): { seq: number; undo: Op | null; log: LogEntry[] } {
    if (!this.random) assert.ok(opSchema.safeParse(op).success, `${op.t}: ${JSON.stringify(opSchema.safeParse(op).error?.issues)}`);
    const seq = this.ops.length + 1;
    this.ops.push({ op: plain(op), who });
    const result = applyOp(this.state, op, who, { ...envOf(seq), opVersion: STORED });
    if (!result.ok) {
      this.marks.push(`${result.code}: ${result.message}`);
      return { seq, undo: null, log: [] };
    }
    this.state = result.state;
    this.marks.push([hash(result.state), hash(result.log)]);
    return { seq, undo: result.inverse && ({ t: "sys.restore", entries: result.inverse, from: "undo", ops: [seq] } as Op), log: result.log };
  }

  /** An op, its Undo and its Redo. */
  thereAndBack(op: Op, who: Viewer = DM): void {
    const done = this.do(op, who);
    const undone = this.do(done.undo!, who);
    this.do({ ...(undone.undo as Extract<Op, { t: "sys.restore" }>), from: "redo", ops: [done.seq] } as Op, who);
  }

  scene(patch: Patch, sceneId = "s1"): void {
    this.do({ t: "scene.update", sceneId, patch });
  }

  case(name: string): Case {
    return { name, initial: this.initial, ops: this.ops, marks: this.marks, last: told(this.state) };
  }
}

const MAP: SceneMap = { assetId: "img-day", widthPx: 1000, heightPx: 800, cellPx: 50, originPx: { x: 10, y: 0 } };
const phase = (id: string, widthPx = 1000, more: object = {}) => ({ id, name: id, assetId: `img-${id}`, widthPx, heightPx: widthPx * 0.8, ...more });

/** Whole lists of map phases, images and grids set on them, and a scene's vision sent whole, by the day's light too. */
function phases(): Case {
  const r = new Recorder(room({ scenes: { s1: scene("s1", { map: MAP, vision: { on: true, light: "bright" } }), s2: scene("s2", { order: 1, map: MAP }), s3: scene("s3", { order: 2 }) } }));
  const [day, night, fire] = [phase("day"), phase("night", 500, { light: "dark" }), phase("fire", 2000, { light: "dim" })];
  r.scene({ phases: [day] });
  r.scene({ phases: [day, night] });
  r.scene({ phases: [{ ...day, light: "dark" }, night] });
  r.do({ t: "scene.setPhase", sceneId: "s1", phaseId: "night" });
  r.scene({ phases: [{ ...day, name: "Noon" }, { ...night, light: "bright" }, fire] });
  r.do({ t: "scene.setMap", sceneId: "s1", map: { ...MAP, assetId: "img-night-2", widthPx: 1500, heightPx: 1200 } });
  r.do({ t: "scene.setMap", sceneId: "s1", map: { ...MAP, heightPx: 900 } });
  r.do({ t: "scene.setGrid", sceneId: "s1", cellPx: 60, originPx: { x: 5, y: 3 } });
  r.do({ t: "scene.setGrid", sceneId: "s1", cellPx: 1, originPx: { x: 0, y: 0 } });
  r.do({ t: "scene.setGrid", sceneId: "s1", cellPx: 75, originPx: { x: 0, y: 0 }, bounds: { w: 20, h: 16 }, gridShape: "squares" });
  r.thereAndBack({ t: "scene.update", sceneId: "s1", patch: { phases: [fire, day] } });
  r.scene({ phases: [day, phase("square", 1000, { heightPx: 1000 })] });
  r.do({ t: "scene.duplicate", sceneId: "s1", newSceneId: "s4", name: "Copy", include: { creatures: true, characters: true, fog: true, drawings: true } });
  r.scene({ vision: { on: true, light: "dark", byClock: false } });
  r.scene({ vision: { on: false, light: "bright" } });
  r.scene({ vision: { on: true, light: "bright", perPlayer: true }, fogEnabled: true });
  r.scene({ phases: [{ ...fire, light: "dark" }] });
  r.do({ t: "clock.start", id: "c1", at: 22 * 3_600, shown: true, calendar: { kind: "months", months: [{ name: "Month 1", days: 30 }], era: "AF" } } as Op);
  r.scene({ vision: { on: true, light: "bright", byClock: true } });
  r.scene({ vision: { on: false, light: "bright", perPlayer: false } });
  r.scene({ vision: { on: true, light: "dim", byClock: false } }, "s3");
  r.thereAndBack({ t: "scene.setMap", sceneId: "s1", map: null });
  r.do({ t: "scene.setGrid", sceneId: "s2", cellPx: 40, originPx: { x: 0, y: 0 } });
  r.do({ t: "scene.setMap", sceneId: "s2", map: MAP });
  r.do({ t: "scene.setMap", sceneId: "s3", map: MAP });
  r.scene({ phases: [day] }, "s1");
  return r.case("phases, grids and light");
}

/** Lights, pins, stamps and labels put whole: made, replaced, taken away and brought back by a later put. */
function puts(): Case {
  const r = new Recorder(room({ scenes: { s1: scene("s1"), s2: scene("s2", { order: 1 }) } }));
  const light = (more: object = {}) => ({ id: "l1", x: 2, y: 2, bright: 20, dim: 20, on: true, walls: true, label: "Torch", ...more });
  const stamp = (more: object = {}) => ({ id: "st1", art: { key: "barrel" }, x: 3, y: 3, w: 1, h: 1, rotation: 0, z: 0, visibility: "all" as const, ...more });
  const pin = (more: object = {}) => ({ id: "pin1", sceneId: "s1", x: 2, y: 2, label: "Secret door", color: "#ff0000", visibility: "dm" as const, ...more });
  const label = (more: object = {}) => ({ x: 1, y: 1, text: "Cellar", size: 1, ...more });
  r.do({ t: "build.lights", sceneId: "s1", put: [light(), light({ id: "l2", label: undefined, color: "#ffcc00" })] } as Op);
  r.do({ t: "build.lights", sceneId: "s1", put: [light({ on: false })] } as Op);
  r.thereAndBack({ t: "build.lights", sceneId: "s1", put: [light({ x: 5 })], remove: ["l2"] } as Op);
  r.do({ t: "build.lights", sceneId: "s1", remove: ["l1", "nope"] });
  r.do({ t: "build.lights", sceneId: "s1", put: [light({ x: 6 })] } as Op);
  r.do({ t: "build.lights", sceneId: "s2", put: [light()] } as Op);
  r.do({ t: "build.lights", sceneId: "s1", put: [light({ x: 60 })] } as Op);
  r.do({ t: "build.stamps", sceneId: "s1", put: [stamp(), stamp({ id: "st2", tint: "#00ff00" })] } as Op);
  r.do({ t: "build.stamps", sceneId: "s1", put: [stamp({ visibility: "dm" })] } as Op);
  r.thereAndBack({ t: "build.stamps", sceneId: "s1", put: [stamp({ rotation: 90 })], remove: ["st2"] } as Op);
  r.do({ t: "build.stamps", sceneId: "s2", put: [stamp()] } as Op);
  r.do({ t: "build.label", sceneId: "s1", labelId: "lb1", label: label() });
  r.do({ t: "build.label", sceneId: "s1", labelId: "lb1", label: label({ text: "Crypt" }) });
  r.thereAndBack({ t: "build.label", sceneId: "s1", labelId: "lb1", label: null });
  r.do({ t: "build.label", sceneId: "s1", labelId: "lb1", label: label({ x: 9 }) });
  r.do({ t: "build.label", sceneId: "s2", labelId: "lb1", label: label() });
  r.do({ t: "journal.create", page: { id: "page1", title: "Cellar", access: "dm", blocks: [] } } as unknown as Op);
  r.do({ t: "pin.put", pin: pin() });
  r.do({ t: "pin.put", pin: pin({ pageId: "page1", visibility: "all" }) });
  r.thereAndBack({ t: "pin.put", pin: pin({ label: "Old door", visibility: "all" }) });
  r.do({ t: "pin.put", pin: pin({ pageId: "nope" }) });
  r.do({ t: "pin.put", pin: pin({ sceneId: "s2" }) });
  r.do({ t: "journal.delete", pageId: "page1" });
  r.do({ t: "pin.remove", pinId: "pin1" });
  r.do({ t: "pin.put", pin: pin({ x: 7 }) });
  return r.case("lights, stamps, labels and pins");
}

const SOUNDS: Record<string, Sound> = Object.fromEntries(
  (["m1", "m2", "m3", "rain", "crowd"] as const).map((id) => [id, { id, rev: 0, name: id, assetId: `file-${id}`, ms: 150_000, use: id.startsWith("m") ? "music" : "loop" }]),
);

/** Moves of the players with the scene's sound a change later, as every page before 80 sends it. */
function moves(): Case {
  const r = new Recorder(
    room({
      sounds: SOUNDS,
      playlists: { tavern: { id: "tavern", rev: 0, name: "Tavern", sounds: ["m1", "m2", "m3"], repeat: "all", fade: 5, shuffle: true } },
      playing: null,
      scenes: {
        s1: scene("s1", { sound: { music: null, loops: [{ soundId: "rain", volume: 60 }] } }),
        s2: scene("s2", { order: 1, sound: { music: { playlistId: "tavern", repeat: "all", fade: 5, shuffle: true }, loops: [{ soundId: "crowd", volume: 30 }, { soundId: "rain", volume: 20 }] } }),
        s3: scene("s3", { order: 2, sound: { music: { soundId: "m2", repeat: "one", fade: 0 }, loops: [] } }),
      },
    }),
  );
  const go = (sceneId: string, more: object = {}) => r.do({ t: "room.setPlayerScene", sceneId, ...more } as Op);
  const sound = (sceneId: string, run: string, order: string[], onMove = true) => r.do({ t: "sound.scene", sceneId, run, order, ...(onMove ? { onMove: true } : {}) } as Op);
  go("s2");
  sound("s2", "r1", ["m3", "m1", "m2"]);
  r.do({ t: "view.blackout", blackout: true });
  go("s2", { lift: true });
  sound("s2", "r2", ["m1", "m2", "m3"]);
  go("s3");
  sound("s2", "r3", ["m1", "m2", "m3"]);
  sound("s3", "r4", ["m2"]);
  sound("s2", "r5", ["m1", "m2"], false);
  r.thereAndBack({ t: "room.setPlayerScene", sceneId: "s1" });
  sound("s1", "r6", []);
  r.do({ t: "sound.delete", id: "m2" });
  go("s2");
  sound("s2", "r7", ["m3", "m1"]);
  r.do({ t: "playlist.delete", id: "tavern" });
  go("s3");
  go("s2");
  sound("s2", "r8", []);
  return r.case("moves with the scene's sound");
}

/** Concentration saves asked, answered every way, taken back and brought again, and answered late. */
function checks(): Case {
  const spell = (id: string, hidden = false) => effect(id, { key: "concentrating", spell: "Bless", ...(hidden ? { hiddenFromPlayers: true } : {}) });
  const r = new Recorder(
    room({
      members: { dm1: member("dm1", "dm"), dm2: member("dm2", "dm"), p1: member("p1"), p2: member("p2") },
      tokens: {
        wolf: token("wolf", { name: "Wolf", ownerIds: ["p2"], actor: { inline: actor({ hp: { cur: 90, max: 90, temp: 0 }, effects: [spell("cw")], legendary: { actionsMax: 0, actionsUsed: 0, resistMax: 2, resistUsed: 0 } }) } }),
        shade: token("shade", { name: "Shade", visibility: "dm", actor: { inline: actor({ hp: { cur: 90, max: 90, temp: 0 }, effects: [spell("cs", true)] }) } }),
        bree: token("bree", { kind: "pc", name: "Bree", ownerIds: ["p1"], actor: { ref: "bree-c" } }),
      },
      characters: { "bree-c": character("bree-c", { name: "Bree", actor: actor({ hp: { cur: 60, max: 60, temp: 0 }, effects: [spell("cb")] }) }) },
    }),
  );
  const hit = (tokenId: string): { check: string; undo: Op } => {
    const done = r.do({ t: "actor.hp", target: { tokenId }, change: { kind: "damage", amount: 5 } });
    return { check: done.log.find((l) => l.data?.type === "concentration" && l.copyOf === undefined)!.id, undo: done.undo! };
  };
  const lend = (ownerIds: string[]) => r.do({ t: "token.update", tokenId: "wolf", patch: { ownerIds } });
  r.thereAndBack({ t: "actor.checkPass", check: hit("bree").check }, P1);
  r.thereAndBack({ t: "actor.hp", target: { tokenId: "wolf" }, change: { kind: "damage", amount: 1 } });
  const wolf = hit("wolf");
  lend([]);
  lend(["p1"]);
  r.do({ t: "token.update", tokenId: "wolf", patch: { visibility: "dm" } });
  // Refused, since the wolf changed hands after it.
  r.do(wolf.undo);
  r.do(hit("shade").undo);
  r.thereAndBack({ t: "actor.outcome", plan: "resist", check: hit("wolf").check, targets: [{ target: { tokenId: "wolf" }, resist: true }] });
  r.do({ t: "actor.effect.update", target: { tokenId: "wolf" }, effectId: "cw", patch: { hiddenFromPlayers: true } });
  hit("wolf");
  const last = hit("bree");
  r.thereAndBack({ t: "actor.effect.remove", target: { tokenId: "bree" }, effectId: "cb", check: last.check }, P1);
  r.do({ t: "actor.checkPass", check: last.check }, P2);
  r.do({ t: "actor.checkPass", check: "999:0" });
  r.do({ t: "actor.effect.remove", target: { tokenId: "wolf" }, effectId: "cw", check: "999:0" });
  return r.case("concentration saves");
}

/** Initiative typed for several, whole or refused, with what a later number, a removed row and an Undo do to it. */
function initiative(): Case {
  const r = new Recorder(room({ tokens: Object.fromEntries(["g1", "g2", "g3", "w1"].map((id) => [id, token(id, { name: id.startsWith("g") ? "Goblin" : "Wolf" })])) }));
  const row = (id: string, value?: number) => ({ id: `e-${id}`, tokenId: id, ...(value === undefined ? {} : { value }) });
  const save = (values: Record<string, number | null>): Op => ({ t: "encounter.setValues", values: Object.entries(values).map(([id, value]) => ({ entryId: `e-${id}`, value })) });
  r.do(save({ g1: 3 }));
  r.do({ t: "encounter.start", entries: [row("g1"), row("g2"), row("g3", 12), row("w1")] } as Op);
  r.do({ t: "encounter.setValue", entryId: "e-g1", value: 17 });
  r.do(save({ g1: 9, g2: 9, w1: 9 }));
  r.thereAndBack(save({ g1: null, w1: 20 }));
  r.do({ t: "encounter.next" } as Op);
  r.do({ t: "encounter.remove", entryIds: ["e-g2"] });
  r.do(save({ g1: 4, g2: 4 }));
  r.do(save({ g1: 4, g3: 4 }));
  r.do(save({ g1: 4, g3: 4 }));
  return r.case("initiative for several");
}

/** Random rooms and ops of every kind, refused ones too. */
function random(seed: number): Case {
  const r = rng(seed);
  const recorder = new Recorder(randomState(r), true);
  const touched = /^(scene\.(update|set|dup)|pin|build\.(lights|stamps|label)|room\.setPlayer|sound|music|encounter\.setValues?|actor\.(hp|effect|check|outcome))/;
  for (let i = 0; i < 90; i++) {
    const who = [DM, DM, P1, P2][Math.floor(r() * 4)]!;
    // Twice out of three times another op is drawn until one is of a kind this format touches.
    let op = randomOp(r, recorder.state, who);
    for (let tries = 0; r() < 0.66 && !touched.test(op.t) && tries < 12; tries++) op = randomOp(r, recorder.state, who);
    const done = recorder.do(op, who);
    if (done.undo && r() < 0.15) recorder.do(done.undo, who);
  }
  return recorder.case(`random room ${seed}`);
}

const SEEDS = [791, 792, 793];
const cases = (): Case[] => [phases(), puts(), moves(), checks(), initiative(), ...SEEDS.map(random)];

describe("ops stored at change format 79 replay to the bytes they made (twoAtOnce)", () => {
  if (process.env.REPLAY_TWO_AT_ONCE === "write") writeFileSync(FIXTURE, `${JSON.stringify(cases())}\n`);
  const pinned = existsSync(FIXTURE) ? (JSON.parse(readFileSync(FIXTURE, "utf8")) as Case[]) : [];

  test("the fixture holds every case, and each kind of op the change touches", () => {
    assert.deepEqual(pinned.map((c) => c.name), ["phases, grids and light", "lights, stamps, labels and pins", "moves with the scene's sound", "concentration saves", "initiative for several", ...SEEDS.map((s) => `random room ${s}`)]);
    const applied = new Set(pinned.flatMap((c) => c.ops.filter((_, i) => typeof c.marks[i] !== "string").map((s) => s.op.t)));
    for (const t of ["encounter.setValues", "scene.update", "scene.setMap", "scene.setGrid", "scene.setPhase", "scene.duplicate", "room.setPlayerScene", "sound.scene", "actor.checkPass", "actor.outcome", "actor.effect.remove", "pin.put", "build.lights", "build.stamps", "build.label", "sys.restore"]) assert.ok(applied.has(t as Op["t"]), t);
  });

  test("one tail of ops at 79 and then at today's version: only the later checks are marked as having every answer on record", () => {
    const c = pinned.find((p) => p.name === "concentration saves")!;
    /** The ops, by their place, whose checks are marked, where the first `until` of them are at 79. */
    const marked = (until: number) => {
      let state = c.initial;
      return c.ops.flatMap(({ op, who }, i) => {
        const result = applyOp(state, op, who, { ...envOf(i + 1), ...(i < until ? { opVersion: STORED } : {}) });
        if (!result.ok) return [];
        state = result.state;
        return result.log.some((line) => line.parts?.check?.marked) ? [i] : [];
      });
    };
    const all = marked(0);
    assert.ok(all.length > 5, `${all.length} checks`);
    for (const until of [0, 1, 7, 12, c.ops.length]) assert.deepEqual(marked(until), all.filter((at) => at >= until), `${until} of them at 79`);
  });

  for (const c of pinned) {
    test(`${c.name}: every op leaves the room and the lines the build at 79 stored, refusals included`, () => {
      let state = c.initial;
      c.ops.forEach((s, i) => {
        const result = applyOp(state, s.op, s.who, { ...envOf(i + 1), opVersion: STORED });
        if (result.ok) state = result.state;
        const mark: Mark = result.ok ? [hash(result.state), hash(result.log)] : `${result.code}: ${result.message}`;
        assert.deepEqual(mark, c.marks[i], `op ${i + 1}, ${s.op.t}: ${JSON.stringify(s.op)}`);
      });
      assert.deepEqual(told(state), c.last);
    });
  }
});
