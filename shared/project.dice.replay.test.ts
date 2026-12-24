import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { describe, test } from "node:test";
import { lineAudience } from "./logRings.ts";
import { OP_VERSION } from "./migrate.ts";
import type { DiceResult, LogEntry, LogEvent, RoomState, Viewer } from "./model.ts";
import { withCellVision } from "./perPlayerTestutil.ts";
import { lineReader } from "./project.ts";
import type { Op, OpOf } from "./protocol.ts";
import { applyOp } from "./reducer.ts";
import { character, DM, env, member, P1, P2, reveal, room, scene, token } from "./testutil.ts";

/**
 * The AC a roll is compared with goes to the DM and its roller, while every
 * line and copy an op stores holds it, at every change format, so nothing
 * stored depends on who may read it. The fixture holds what each change
 * format stores for rolls compared with an AC in every form, and what
 * lineReader answers. Write it again with REPLAY_DICE_AC=write only when a
 * format or a case is added, never to make a failing test pass.
 */

const FIXTURE = new URL("./project.dice.replay.fixture.json", import.meta.url);
const VERSIONS = [70, 71, 72, 73, 74] as const;

type Stored = { op: Op; who: Viewer };
type Asked = Omit<OpOf<"dice.roll">, "t" | "tag">;
type Case = { name: string; initial: RoomState; ops: Stored[] };
type Kept = { log: LogEntry[]; reaches: unknown[] };
type Fixture = { cases: Case[]; kept: Record<string, Record<string, Kept>> };

const dice = (n: number, asked: Asked, who: Viewer): Stored => ({
  op: {
    t: "sys.dice",
    asked: { t: "dice.roll", tag: `tag-${n}`, ...asked },
    batch: `B${String(n).padStart(15, "0")}`,
    results: asked.rolls.map((_, i): DiceResult => ({ formula: "1d20+4", faces: [8 + i], total: 12 + i })),
  } as Op,
  who,
});

const attack = (tokenId: string): Asked["rolls"][number] => ({ formula: "1d20+4", label: "Shortsword", creature: { tokenId } });

/** A fogged scene every player sees alike: two skeletons in sight, a hidden Shadow, a hidden Wolf p2 plays, and each player's character. */
function party(): RoomState {
  const state = room({
    members: { dm1: member("dm1", "dm"), p1: member("p1"), p2: member("p2") },
    scenes: { s1: scene("s1", { fogEnabled: true }), s2: scene("s2", { order: 1 }) },
    tokens: {
      sk1: token("sk1", { name: "Skeleton", x: 2, y: 2 }),
      sk2: token("sk2", { name: "Skeleton", x: 3, y: 2 }),
      shadow: token("shadow", { name: "Shadow", x: 4, y: 4, visibility: "dm" }),
      wolf: token("wolf", { name: "Wolf", x: 5, y: 5, visibility: "dm", ownerIds: ["p2"] }),
      morgan: token("morgan", { kind: "pc", name: "Morgan", x: 6, y: 6, ownerIds: ["p1"], actor: { ref: "morgan-c" } }),
    },
    characters: { "morgan-c": character("morgan-c", { name: "Morgan", ownerIds: ["p1"] }) },
  });
  state.meta.settings.playersSeeOrder = "party";
  reveal(state, "s1", { x: 0, y: 0, w: 20, h: 30 });
  return state;
}

function partyOps(): Stored[] {
  return [
    dice(1, { to: "all", ac: 15, rolls: [attack("sk1"), attack("sk2")] }, DM),
    // A player cites the DM's open attack, so what they read of it decides what is stored.
    { op: { t: "actor.hp", target: { characterId: "morgan-c" }, change: { kind: "damage", amount: 5 }, roll: "1:0" } as Op, who: P1 },
    dice(3, { to: "all", ac: 15, rolls: [attack("sk1"), { ...attack("shadow"), critOn: 19 }] }, DM),
    dice(4, { to: "all", ac: 15, rolls: [attack("shadow")] }, DM),
    dice(5, { to: "all", ac: 15, rolls: [attack("wolf")] }, DM),
    dice(6, { to: "dm", ac: 15, rolls: [attack("sk1"), attack("sk2")] }, DM),
    dice(7, { to: "dm", ac: 15, rolls: [attack("wolf")] }, DM),
    dice(8, { to: "all", ac: 15, part: 0, rolls: [{ ...attack("sk1"), initiative: true }, attack("sk2")] }, DM),
    dice(9, { to: "all", ac: 13, rolls: [attack("morgan")] }, P1),
    dice(10, { to: "dm", ac: 13, rolls: [attack("morgan")] }, P1),
    dice(11, { to: "all", ac: 13, rolls: [{ formula: "1d20+4" }] }, P2),
    dice(12, { to: "all", ac: 13, rolls: [attack("wolf")] }, P2),
    dice(13, { to: "all", dc: 13, rolls: [attack("sk1")] }, DM),
    { op: { t: "token.update", tokenId: "shadow", patch: { visibility: "all" } }, who: DM },
    { op: { t: "token.delete", tokenId: "sk2" }, who: DM },
  ];
}

/** A scene each player sees for themselves: the goblin only p1's Thorn sees and the ogre both players see, by the stub sight. */
function apart(): RoomState {
  const state = room({ members: { dm1: member("dm1", "dm"), p1: member("p1"), p2: member("p2") } });
  state.scenes.s1 = scene("s1", { vision: { on: true, light: "bright", perPlayer: true } });
  state.holders.s1 = { sceneId: "s1", rev: 0, entries: [{ memberId: "p2", on: true }, { memberId: "p1", on: true }] };
  state.tokens.thorn = token("thorn", { kind: "pc", name: "Thorn", ownerIds: ["p1"], x: 5, y: 5, disposition: "ally" });
  state.tokens.bree = token("bree", { kind: "pc", name: "Bree", ownerIds: ["p2"], x: 0, y: 12, disposition: "ally" });
  state.tokens.scout = token("scout", { kind: "npc", name: "Scout", partyVision: true, x: 30, y: 20, disposition: "ally" });
  state.tokens.gob = token("gob", { name: "Goblin", x: 7, y: 6 });
  state.tokens.ogre = token("ogre", { name: "Ogre", x: 31, y: 21 });
  return state;
}

function apartOps(): Stored[] {
  return [
    dice(1, { to: "all", ac: 15, rolls: [attack("gob"), attack("ogre")] }, DM),
    dice(2, { to: "all", ac: 15, rolls: [attack("gob")] }, DM),
    dice(3, { to: "dm", ac: 15, rolls: [attack("gob")] }, DM),
    dice(4, { to: "all", ac: 13, rolls: [attack("thorn")] }, P1),
  ];
}

const cases = (): Case[] => [
  { name: "one sight for the party", initial: party(), ops: partyOps() },
  { name: "each player's own sight", initial: apart(), ops: apartOps() },
];

/** The room's log after its ops at `opVersion`, and what lineReader then answers for each event, its roll read afresh. */
function replay(start: RoomState, ops: readonly Stored[], opVersion: number | undefined): Kept {
  return withCellVision(() => {
    let state = start;
    ops.forEach((s, i) => {
      const result = applyOp(state, s.op, s.who, { ...env(i + 1), ...(opVersion === undefined ? {} : { opVersion }) });
      assert.ok(result.ok, `${s.op.t}: ${result.ok ? "" : result.message}`);
      state = result.state;
    });
    const read = lineReader(state, opVersion);
    const lines = state.log.filter((l) => l.data?.type === "dice" && l.copyOf === undefined);
    return { log: state.log, reaches: lines.map((l) => read({ kind: "event", data: l.data! })) };
  });
}

const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const acOf = (data: LogEvent | undefined) => (data?.type === "dice" ? data.ac : undefined);

describe("rolls compared with an AC store the AC in every line and copy", () => {
  if (process.env.REPLAY_DICE_AC === "write") {
    const built = cases();
    const kept = Object.fromEntries(built.map((c) => [c.name, Object.fromEntries(VERSIONS.map((v) => [String(v), replay(c.initial, c.ops, v)]))]));
    writeFileSync(FIXTURE, `${JSON.stringify({ cases: built, kept } satisfies Fixture)}\n`);
  }
  const pinned = existsSync(FIXTURE) ? (JSON.parse(readFileSync(FIXTURE, "utf8")) as Fixture) : null;

  test("the pinned rooms and ops are the ones this file builds", () => {
    assert.ok(pinned, "the fixture is written");
    assert.deepEqual(pinned.cases, plain(cases()));
  });

  test("every line, copy, part, mark and source, and every answer of lineReader, is what the fixture pins", () => {
    assert.ok(pinned);
    for (const c of pinned.cases) {
      for (const v of VERSIONS) assert.equal(JSON.stringify(replay(c.initial, c.ops, v)), JSON.stringify(pinned.kept[c.name]![String(v)]), `${c.name} at ${v}`);
      // A live op names no version, and reads as the newest one stored does.
      if ((OP_VERSION as number) === VERSIONS.at(-1)) assert.equal(JSON.stringify(replay(c.initial, c.ops, undefined)), JSON.stringify(pinned.kept[c.name]!["74"]), `${c.name} live`);
    }
  });

  test("the fixture holds shared lines, secret ones, kept rolls and other players' copies with the AC in them", () => {
    assert.ok(pinned);
    const logs = pinned.cases.map((c) => pinned.kept[c.name]!["74"]!.log);
    const lines = logs.flat().filter((l) => l.data?.type === "dice");
    const copies = lines.filter((l) => lineAudience(l) === "party" && l.data?.type === "dice" && l.data.by !== l.to?.[0]);
    assert.ok(copies.filter((l) => acOf(l.data) === 15).length >= 4, "a copy of someone else's roll keeps its AC as stored");
    assert.ok(copies.some((l) => l.data?.type === "dice" && l.data.to === "dm" && l.data.rolls.length === 0), "and a secret one is the bare line");
    assert.ok(lines.some((l) => lineAudience(l) === "shared" && l.parts?.rolls !== undefined && acOf(l.data) === 15), "a shared line with a roll only the DM reads");
    assert.ok(lines.some((l) => l.data?.type === "dice" && l.data.rolls.some((r) => r.unseen)), "a roll no player could see");
    assert.ok(lines.some((l) => l.data?.type === "dice" && l.data.rolls.some((r) => r.hidden)), "an initiative roll kept from players");
    assert.ok(logs.flat().some((l) => l.data?.type === "hp" && l.data.source?.creatures !== undefined), "a player's HP change that names the attack it cites");
  });
});
