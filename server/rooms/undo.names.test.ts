import assert from "node:assert/strict";
import { describe, test, type TestContext } from "node:test";
import { uuidv7 } from "#shared/ids.ts";
import { MAX_LOG } from "#shared/logRings.ts";
import type { LogEntry, RoomState, Viewer } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { DM, effect, env } from "#shared/testutil.ts";
import { MAX_NAMED_OPS } from "#shared/undoContract.ts";
import { remapState } from "./remap.ts";
import { parseRoomState } from "./stateSchema.ts";
import { UndoStacks } from "./undo.ts";
import { restartStored, scopeActor, scopeFixture, scopeObserver, StoredRoomDb, storedActor, type ScopeClient } from "./undoScopeTesting.ts";

/*
 * The ops an Undo or a Redo names in its Log line, from change format 77:
 * on the real actor, as each device's own Log holds them after every step.
 */

const hit = (target: string | { characterId: string }, amount = 4) => ({ t: "actor.hp", target: typeof target === "string" ? { tokenId: target } : target, change: { kind: "damage", amount } });
const opOf = (line: LogEntry) => Number(line.id.split(":")[0]);

/** A device's Log as its frames leave it. */
function logOf(sent: ScopeClient["sent"]): LogEntry[] {
  let log = new Map<string, LogEntry>();
  for (const frame of sent) {
    if (frame.t === "snapshot") log = new Map((frame.state as RoomState).log.map((line) => [line.id, line]));
    if (frame.t !== "ev") continue;
    for (const change of frame.changes) {
      if (!change.key.startsWith("log:")) continue;
      const id = change.key.slice("log:".length);
      if ("deleted" in change) log.delete(id);
      else log.set(id, change.value as LogEntry);
    }
  }
  return [...log.values()].sort((a, b) => opOf(a) - opOf(b) || Number(a.id.split(":")[1]) - Number(b.id.split(":")[1]));
}

async function table(t: TestContext, change: (f: ReturnType<typeof scopeFixture>) => void = () => {}) {
  const f = scopeFixture();
  f.state.characters[f.bree]!.actor.effects = [effect("conc", { key: "concentrating", spell: "Bless" })];
  f.state.tokens[f.goblin]!.actor = { inline: { ...(f.state.tokens[f.goblin]!.actor as { inline: RoomState["characters"][string]["actor"] }).inline, effects: [effect("hex", { key: "concentrating", spell: "Hex" })] } };
  change(f);
  // A clock that runs ahead, so no pace of these tests meets a limit on how fast one person acts.
  let clock = 0;
  const now = () => (clock += 100);
  const h = await scopeActor(t, f.state, { now });
  const dm = await h.connect(f.dm, "dm", now);
  const other = await h.connect(f.otherDm);
  const hers = await h.connect(f.player);
  const pat = await h.connect(f.unrelated);
  const tv = await scopeObserver(h.actor, { memberId: "display:abcdefghijkl", role: "player", display: true });
  const seats: [string, ScopeClient["sent"], Viewer][] = [
    ["the DM", dm.sent, { memberId: f.dm.id, role: "dm" }],
    ["the other DM", other.sent, { memberId: f.otherDm.id, role: "dm" }],
    ["Bree's player", hers.sent, { memberId: f.player.id, role: "player" }],
    ["the other player", pat.sent, { memberId: f.unrelated.id, role: "player" }],
    ["the TV", tv.sent, { memberId: "display:abcdefghijkl", role: "player" }],
  ];
  /** The newest line of a kind each device holds, once every device's Log is found to be what a page opened now would get. */
  const read = (type: "correction" | "hp") => {
    const { state } = h.actor.committed;
    return seats.map(([name, sent, viewer]) => {
      const log = logOf(sent);
      if (viewer.role === "player") {
        const held = new Set(log.map((line) => line.id));
        for (const { data } of log) {
          if (data?.type !== "correction" && data?.type !== "hp") continue;
          assert.ok(!("ops" in data), `${name} is told no op`);
          assert.ok((data.lines ?? []).every((id) => held.has(id)), `${name} is told only of lines they hold`);
        }
      }
      const fresh = projectState(state, viewer, { sceneId: f.sceneId }).log;
      assert.deepEqual(log, JSON.parse(JSON.stringify(fresh)), `${name}'s Log as a page opened now gets it`);
      return log.findLast((line) => line.data?.type === type && (type === "correction" || (line.data as { back?: true }).back))?.data ?? null;
    }) as (Extract<LogEntry["data"], { type: "correction" | "hp" }> | null)[];
  };
  /** The ops of the DM's own Log lines about a creature's damage, oldest first. */
  const hits = () => logOf(dm.sent).filter((line) => line.data?.type === "hp" && !line.data.back);
  return { ...f, h, dm, hers, read, hits };
}

describe("an Undo names the ops it takes back", () => {
  test("a gesture's, however often it is undone and redone, to both DMs, and a hidden creature's to nobody else", async (t) => {
    const s = await table(t, (f) => {
      f.state.tokens[f.goblin]!.visibility = "dm";
    });
    await s.dm.apply(hit(s.pc), "swing");
    await s.dm.apply(hit(s.goblin, 7), "swing");
    const [first, second] = s.hits().map(opOf);
    const own = logOf(s.hers.sent).filter((line) => opOf(line) === first).map((line) => line.id);
    assert.equal(own.length, 2, "her player reads the damage and the check");
    assert.deepEqual(logOf(s.hers.sent).filter((line) => opOf(line) === second), []);
    for (const direction of ["undo", "redo", "undo"] as const) {
      await s.dm.restore("play", direction);
      const [dm, other, bree, pat, tv] = s.read("correction");
      assert.deepEqual(dm, { type: "correction", from: direction, scope: "play", label: (dm as { label: string }).label, ops: [first, second] });
      assert.deepEqual(other, dm);
      assert.deepEqual(bree, { type: "correction", from: direction, scope: "play", name: "Bree", lines: own });
      assert.deepEqual([pat, tv], [{ type: "correction", from: direction, scope: "play", lines: own }, null], "the table reads her HP too");
    }
    // Two ops wrote four lines on the DM's side. Nothing her player holds tells of the other two.
    const told = JSON.stringify(logOf(s.hers.sent));
    for (const secret of [s.goblin, "Goblin", `"${second}:`, "Hex"]) assert.ok(!told.includes(secret), secret);
  });

  test("a creature whose change a player reads nothing of is not named to them, though they hold its line", async (t) => {
    const s = await table(t, (f) => {
      f.state.tokens[f.goblin] = { ...f.state.tokens[f.goblin]!, hpVisibility: "label" };
    });
    await s.dm.apply({ t: "actor.damageMany", hits: [{ target: { tokenId: s.pc }, amount: 4 }, { target: { tokenId: s.goblin }, amount: 1 }] });
    const lines = logOf(s.hers.sent).filter((line) => line.data?.type === "hp" || line.data?.type === "concentration");
    const about = (id: string) => lines.filter((line) => (line.data as { tokenId?: string; characterId?: string }).tokenId === id || (line.data as { characterId?: string }).characterId === id).map((line) => line.id);
    assert.ok(about(s.goblin).length > 0, "both creatures of the one op are in her player's Log");
    await s.dm.restore();
    const [, , bree] = s.read("correction");
    assert.deepEqual(bree?.lines, about(s.bree));
  });

  for (const hidden of [false, true]) test(`the HP Log's names its line's op, and a player's copy their own lines about that creature${hidden ? ", one of theirs the table can't see" : ""}`, async (t) => {
    const s = await table(t, (f) => {
      if (hidden) f.state.tokens[f.goblin] = { ...f.state.tokens[f.goblin]!, visibility: "dm", ownerIds: [f.player.id] };
    });
    await s.dm.apply({ t: "actor.damageMany", hits: [{ target: { tokenId: s.pc }, amount: 4 }, { target: { tokenId: s.goblin }, amount: 7 }] });
    const theirs = (l: LogEntry) => ((l.data as { tokenId?: string }).tokenId === s.goblin) === hidden;
    const line = s.hits().find(theirs)!;
    await s.dm.apply({ t: "undo", log: line.id });
    const [dm, other, bree, pat, tv] = s.read("hp") as Extract<LogEntry["data"], { type: "hp" }>[];
    assert.deepEqual([dm!.ops, dm!.of, other!.ops], [[opOf(line)], line.id, [opOf(line)]]);
    const own = logOf(s.hers.sent).filter((l) => opOf(l) === opOf(line) && theirs(l));
    assert.deepEqual([bree!.lines, bree!.of, tv], [own.map((l) => l.id), undefined, null]);
    assert.ok(own.some((l) => l.data?.type === "concentration"));
    if (hidden) assert.equal(pat, null, "the line is their own copy");
  });

  for (const from of ["correction", "hp"] as const) test(`a player's copy follows their own Log: lines that leave it are no longer named, by the ${from === "hp" ? "HP Log's Undo" : "top bar's"}`, async (t) => {
    const s = await table(t);
    await s.dm.apply(hit(s.pc));
    const own = logOf(s.hers.sent).filter((line) => line.data?.type === "hp" || line.data?.type === "concentration").map((line) => line.id);
    await s.dm.apply({ t: "log.chat", text: "between" });
    if (from === "hp") await s.dm.apply({ t: "undo", log: s.hits()[0]!.id });
    else await s.dm.restore();
    const named = s.read(from)[2];
    assert.deepEqual(named?.lines, own);
    // The chat fills the Log until the damage is the oldest line of it, and out.
    for (let i = 0; logOf(s.hers.sent).some((line) => own.includes(line.id)); i++) {
      assert.ok(i < MAX_LOG, "the damage left");
      await s.dm.apply({ t: "log.chat", text: `${i}` });
    }
    const [dm, , bree] = s.read(from);
    assert.equal(dm?.ops?.length, 1, "the DM's keeps the op's number");
    const { lines: _lines, ...rest } = named!;
    assert.deepEqual(bree, rest);
  });

  test("a step whose ops wrote no line names none", async (t) => {
    const s = await table(t);
    await s.dm.apply({ t: "token.move", tokenId: s.pc, x: 3, y: 3 });
    await s.dm.restore();
    const [dm, , bree] = s.read("correction");
    assert.ok(dm && !("ops" in dm) && bree && !("lines" in bree));
  });
});

describe("the ops an Undo names, stored", () => {
  /** Damage in a gesture, its Undo and Redo, and the HP Log's Undo of one line, on rows that outlive the actor. */
  async function played(t: TestContext) {
    const f = scopeFixture();
    const db = new StoredRoomDb(f.state);
    const h = await storedActor(t, db);
    const dm = await h.connect(f.dm);
    await dm.apply(hit(f.pc), "swing");
    await dm.apply(hit(f.goblin), "swing");
    await dm.restore();
    await dm.restore("play", "redo");
    const line = h.actor.committed.state.log.findLast((l) => l.data?.type === "hp" && !l.data.back)!;
    await dm.apply({ t: "undo", log: line.id });
    return { f, h, db };
  }
  const named = (state: RoomState) => state.log.flatMap(({ data }) => ((data?.type === "correction" || (data?.type === "hp" && data.back)) && data.ops ? [data.ops] : []));

  test("replay to the same Log, and rows from before change format 77 to one that names nothing", async (t) => {
    const { h, db } = await played(t);
    const { log } = h.actor.committed.state;
    // Each player's own copy of a line keeps the ops too, for when they read it.
    const ops = named(h.actor.committed.state);
    assert.ok(ops.length >= 5 && ops.every((list) => list.length > 0));
    const again = await restartStored(t, h, { snapshot: false });
    assert.deepEqual(again.actor.committed.state.log, log);

    const older = new StoredRoomDb(structuredClone(db.state), {
      rows: db.rows.map((row) => {
        const { ops: _ops, ...op } = row.op as { ops?: number[] };
        return { ...row, op, opVersion: 76 };
      }),
    });
    const before = await storedActor(t, older);
    assert.equal(before.actor.replayFailed, false);
    const without = log.map((line) => {
      if (!line.data || !("ops" in line.data)) return line;
      const { ops: _ops, ...data } = line.data;
      return { ...line, data } as LogEntry;
    });
    assert.deepEqual(before.actor.committed.state.log, without);
  });

  test("go through an export and an import, whose lines keep the numbers they name", async (t) => {
    const { h } = await played(t);
    const { state } = h.actor.committed;
    const parsed = parseRoomState(JSON.parse(JSON.stringify(state)));
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
    const out = remapState(parsed.state, { assets: new Map(), newId: () => uuidv7() });
    assert.deepEqual(named(out), named(state));
    const numbers = new Set(out.log.map(opOf));
    assert.ok(named(out).flat().every((op) => numbers.has(op)));
    const again = parseRoomState(JSON.parse(JSON.stringify(out)));
    assert.ok(again.ok, again.ok ? "" : again.message);
  });

  test("in a file name earlier ops only, so no line of play to come reads as undone", () => {
    const f = scopeFixture();
    const line = (id: string, data: object) => ({ id, at: env(1).at, kind: "event", data }) as unknown as LogEntry;
    const player: Viewer = { memberId: f.player.id, role: "player" };
    const about = { characterId: f.bree };
    const state: RoomState = {
      ...f.state,
      log: [
        line("5:0", { type: "hp", ...about, change: "damage", amount: 4, back: true, ops: [5, 9] }),
        line("9:0", { type: "hp", ...about, change: "damage", amount: 4 }),
        line("10:0", { type: "hp", ...about, change: "damage", amount: 4, back: true, ops: [5, 9, 10] }),
      ],
    };
    const lines = projectState(state, player, { sceneId: f.sceneId }).log.map(({ data }) => (data?.type === "hp" ? data.lines : null));
    assert.deepEqual(lines, [undefined, undefined, ["9:0"]], "nor another Undo's own line");
  });
});

test("a step keeps the newest ops of a gesture past the most a line names", () => {
  const stacks = new UndoStacks();
  const entry = (i: number) => [{ key: `token:${i}`, value: null, expectRev: 1 as unknown as null }];
  for (let op = 1; op <= MAX_NAMED_OPS + 3; op++) assert.equal(stacks.push(DM.memberId, entry(op), "damage", "g", undefined, undefined, undefined, false, undefined, undefined, false, { op }), "recorded");
  const { ops } = stacks.peek(DM.memberId, "undo")!;
  assert.deepEqual([ops!.length, ops![0], ops!.at(-1)], [MAX_NAMED_OPS, 4, MAX_NAMED_OPS + 3]);
});
