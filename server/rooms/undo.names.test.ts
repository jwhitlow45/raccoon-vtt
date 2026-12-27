import assert from "node:assert/strict";
import { describe, test, type TestContext } from "node:test";
import { uuidv7 } from "#shared/ids.ts";
import { DM_LINE_BASE, inLiveLog, lineAudience, PARTY_LINE_BASE, withCheck } from "#shared/logRings.ts";
import type { LogEntry, LogEvent, RoomState, Viewer } from "#shared/model.ts";
import { DAMAGE_UNDONE } from "#shared/permissions.ts";
import { projectArchivedLog, projectState } from "#shared/project.ts";
import { DM, effect } from "#shared/testutil.ts";
import { MAX_NAMED_OPS } from "#shared/undoContract.ts";
import { remapState } from "./remap.ts";
import { parseRoomState } from "./stateSchema.ts";
import { UndoStacks } from "./undo.ts";
import { restartStored, scopeActor, scopeFixture, scopeObserver, StoredRoomDb, storedActor, type ScopeClient } from "./undoScopeTesting.ts";

/*
 * What an Undo and a Redo leave on the Log lines of the ops they name, from
 * change format 77: on the real actor, as each device's own Log holds them
 * after every step.
 */

const hit = (target: string | { characterId: string }, amount = 4) => ({ t: "actor.hp", target: typeof target === "string" ? { tokenId: target } : target, change: { kind: "damage", amount } });
const opOf = (line: LogEntry) => Number(line.id.split(":")[0]);

/**
 * What a stored check may hold on its line and on its event: what builds from before change format 77 know. Such a build,
 * run after a rollback, takes `parts` and `copyOf` out of every line a player gets, and only `asks` and `dc` out of this
 * event, so whatever else the room keeps of a check belongs in `parts` (CheckMarks).
 */
const CHECK_LINE: readonly string[] = ["id", "at", "kind", "to", "copyOf", "data", "parts"];
const CHECK_EVENT = ["type", "tokenId", "characterId", "seen", "seenBy", "dc", "spell", "ended", "hidden", "exact", "asks"] as const;
type KeyOf<T> = T extends unknown ? keyof T : never;
/** A new field of the event stops the typecheck here. `gone` is worked out as a line is read, and never stored. */
const NOTHING_ELSE: Exclude<KeyOf<Extract<LogEvent, { type: "concentration" }>>, (typeof CHECK_EVENT)[number] | "gone"> extends never ? true : never = true;
const strayFields = (state: RoomState) =>
  state.log.flatMap((line) =>
    line.data?.type === "concentration" ? [...Object.keys(line).filter((key) => !CHECK_LINE.includes(key)), ...Object.keys(line.data).filter((key) => !(CHECK_EVENT as readonly string[]).includes(key))].map((key) => `${line.id} ${key}`) : [],
  );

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
  /** The damage and check lines a creature has in each device's Log, once that is found to be what a page opened now would get. */
  const read = (creature: string) => {
    const { state } = h.actor.committed;
    assert.deepEqual(strayFields(state), [], "what the room keeps of a check stands in its line's parts");
    // Only the DM reads an HP line's mark, and a copy's bytes count toward its reader's Log.
    assert.ok(!state.log.some((line) => line.copyOf !== undefined && line.data?.type === "hp" && line.data.undone), "a player's own copy of an HP line holds no mark");
    return seats.map(([name, sent, viewer]) => {
      const log = logOf(sent);
      assert.deepEqual(log, JSON.parse(JSON.stringify(projectState(state, viewer, { sceneId: f.sceneId }).log)), `${name}'s Log as a page opened now gets it`);
      const told = JSON.stringify(log);
      if (viewer.role === "player") for (const kept of ['"parts"', '"undone"', '"on"', '"asks"']) assert.ok(!told.includes(kept), `${name} is told no ${kept}`);
      return log.flatMap(({ data, parts }) => {
        if ((data?.type !== "hp" && data?.type !== "concentration") || (data.type === "hp" && data.back)) return [];
        if (data.tokenId !== creature && data.characterId !== creature) return [];
        return [data.type === "hp" ? `hp${data.undone ? " undone" : ""}` : `concentration${parts?.check?.undone ? " undone" : ""}${data.gone ? " gone" : ""}`];
      });
    });
  };
  /** The ops of the DM's own Log lines about a creature's damage, oldest first. */
  const hits = () => logOf(dm.sent).filter((line) => line.data?.type === "hp" && !line.data.back);
  return { ...f, dmId: f.dm.id, h, dm, hers, read, hits };
}

const STANDS = ["hp", "concentration"];
const UNDONE = ["hp undone", "concentration undone gone"];
const TOLD = ["hp", "concentration gone"];

describe("an Undo marks the lines of what it takes back", () => {
  test("a gesture's, however often it is undone and redone, to both DMs, and a hidden creature's to nobody else", async (t) => {
    const s = await table(t, (f) => {
      f.state.tokens[f.goblin]!.visibility = "dm";
    });
    await s.dm.apply(hit(s.pc), "swing");
    await s.dm.apply(hit(s.goblin, 7), "swing");
    assert.deepEqual(s.read(s.bree), [STANDS, STANDS, STANDS, STANDS, []]);
    for (const direction of ["undo", "redo", "undo"] as const) {
      await s.dm.restore("play", direction);
      const undone = direction === "undo";
      assert.deepEqual(s.read(s.bree), undone ? [UNDONE, UNDONE, TOLD, TOLD, []] : [STANDS, STANDS, STANDS, STANDS, []], direction);
      assert.deepEqual(s.read(s.goblin), undone ? [UNDONE, UNDONE, [], [], []] : [STANDS, STANDS, [], [], []], direction);
    }
    const told = JSON.stringify(logOf(s.hers.sent));
    for (const secret of [s.goblin, "Goblin", `"${opOf(s.hits()[1]!)}:`, "Hex"]) assert.ok(!told.includes(secret), secret);
  });

  test("a player whose view hides a creature's HP is not told that its damage was undone", async (t) => {
    const s = await table(t, (f) => {
      f.state.tokens[f.goblin] = { ...f.state.tokens[f.goblin]!, hpVisibility: "label" };
    });
    await s.dm.apply({ t: "actor.damageMany", hits: [{ target: { tokenId: s.pc }, amount: 4 }, { target: { tokenId: s.goblin }, amount: 1 }] });
    await s.dm.restore();
    assert.deepEqual(s.read(s.bree).slice(0, 4), [UNDONE, UNDONE, TOLD, TOLD]);
    assert.deepEqual(s.read(s.goblin).slice(0, 4), [UNDONE, UNDONE, STANDS, STANDS]);
  });

  for (const hidden of [false, true]) test(`the HP Log's marks its line's creature alone${hidden ? ", one of a player's the table can't see" : ""}`, async (t) => {
    const s = await table(t, (f) => {
      if (hidden) f.state.tokens[f.goblin] = { ...f.state.tokens[f.goblin]!, visibility: "dm", ownerIds: [f.player.id] };
    });
    await s.dm.apply({ t: "actor.damageMany", hits: [{ target: { tokenId: s.pc }, amount: 4 }, { target: { tokenId: s.goblin }, amount: 7 }] });
    const [taken, other] = hidden ? [s.goblin, s.bree] : [s.bree, s.goblin];
    const line = s.hits().find(({ data }) => ((data as { tokenId?: string }).tokenId === s.goblin) === hidden)!;
    await s.dm.apply({ t: "undo", log: line.id });
    assert.deepEqual(s.read(taken).slice(0, 4), [UNDONE, UNDONE, TOLD, hidden ? [] : TOLD]);
    assert.ok(s.read(other).flat().every((kind) => STANDS.includes(kind)));
  });

  test("a step whose ops wrote no line marks none", async (t) => {
    const s = await table(t);
    await s.dm.apply({ t: "token.move", tokenId: s.pc, x: 3, y: 3 });
    await s.dm.restore();
    assert.ok(!JSON.stringify(s.h.actor.committed.state.log).includes("undone"));
  });
});

describe("what the room keeps of a check", () => {
  test("stands in its line's parts, for a line all read, the DM's own and a player's copy", async (t) => {
    assert.ok(NOTHING_ELSE);
    const s = await table(t, (f) => {
      f.state.tokens[f.goblin] = { ...f.state.tokens[f.goblin]!, visibility: "dm", ownerIds: [f.player.id] };
    });
    await s.dm.apply(hit(s.pc), "swing");
    await s.dm.apply(hit(s.goblin, 7), "swing");
    const marks = () => s.h.actor.committed.state.log.flatMap((line) => (line.data?.type === "concentration" ? [[lineAudience(line), line.parts?.check]] : []));
    const kept = (undone: object) => [["shared", { on: ["conc"], ...undone }], ["party", { on: ["hex"], ...undone }], ["dm", { on: ["hex"], ...undone }]];
    assert.deepEqual(marks(), kept({}));
    await s.dm.restore();
    assert.deepEqual(marks(), kept({ undone: true }));
    await s.dm.restore("play", "redo");
    assert.deepEqual(marks(), kept({}));
    assert.deepEqual(strayFields(s.h.actor.committed.state), []);
  });

  test("never comes in on the event of a file", () => {
    const f = scopeFixture();
    const file = (over: object, parts?: object) => {
      const line = { id: "1:0", at: new Date(0).toISOString(), kind: "event", data: { type: "concentration", tokenId: f.goblin, dc: 10, ...over }, ...(parts ? { parts } : {}) };
      return parseRoomState(JSON.parse(JSON.stringify({ ...f.state, log: [line] }))).ok;
    };
    assert.equal(file({}, { check: { on: ["conc"], undone: true } }), true);
    for (const over of [{ on: ["conc"] }, { undone: true }, { gone: true }]) assert.equal(file(over), false, JSON.stringify(over));
  });

  test("never tells a player that a token with a hidden name plays a character they know", async (t) => {
    const s = await table(t, (f) => {
      f.state.tokens[f.goblin] = { ...f.state.tokens[f.goblin]!, kind: "npc", nameHidden: true, publicName: "Hooded figure", hpVisibility: "label", actor: { ref: f.bree } };
    });
    const pat: Viewer = { memberId: s.unrelated.id, role: "player" };
    const seen = () => projectState(s.h.actor.committed.state, pat, { sceneId: s.sceneId });
    const worn = seen().tokens[s.goblin]!.actor as { inline: { effects: { id: string }[] } };
    assert.deepEqual(seen().characters[s.bree]!.actor.effects!.map((e) => e.id), ["conc"], "they read the character's concentration by its own id");
    assert.ok(!worn.inline.effects.some((e) => e.id === "conc"), "and the token's by another");
    await s.dm.apply(hit(s.goblin));
    for (const step of ["hit", "undo", "redo", "undo"] as const) {
      if (step !== "hit") await s.dm.restore("play", step);
      const { state } = s.h.actor.committed;
      for (const log of [seen().log, projectArchivedLog(state, state.log, pat, { sceneId: s.sceneId })]) {
        const checks = log.filter((line) => line.data?.type === "concentration");
        assert.deepEqual(checks.map((line) => line.data), [{ type: "concentration", tokenId: s.goblin, seen: true }], step);
        assert.ok(!JSON.stringify(checks).includes("conc\""), step);
      }
    }
  });
});

describe("a concentration check's answer once its damage was undone", () => {
  const LEGENDARY = { actionsMax: 0, actionsUsed: 0, resistMax: 3, resistUsed: 0 };
  // The code decides whether a page shows a refusal: it says nothing of one that is gone.
  const TOLD_LATE = { code: "invalid", message: DAMAGE_UNDONE };
  /** The newest line of the check a creature's damage asks for. */
  const checkOf = (s: Awaited<ReturnType<typeof table>>, creature: string) => {
    const line = s.h.actor.committed.state.log.findLast(({ data }) => data?.type === "concentration" && (data.tokenId === creature || data.characterId === creature));
    assert.ok(line, "the damage asked for a check");
    return line.id;
  };
  const failed = (target: object, effectId: string, check?: string) => ({ t: "actor.effect.remove", target, effectId, ...(check === undefined ? {} : { check }) });
  const refused = async (client: ScopeClient, op: unknown) => {
    const event = await client.send(op);
    return event.rejects?.map(({ code, message }) => ({ code, message })) ?? [];
  };
  const bree = (s: Awaited<ReturnType<typeof table>>) => s.h.actor.committed.state.characters[s.bree]!.actor.effects.map((e) => e.id);
  const goblin = (s: Awaited<ReturnType<typeof table>>) => (s.h.actor.committed.state.tokens[s.goblin]!.actor as { inline: RoomState["characters"][string]["actor"] }).inline;

  test("Failed is refused from the DM and the player alike, and accepted again after a Redo", async (t) => {
    const s = await table(t);
    await s.dm.apply(hit(s.pc));
    // The copy a player holds and the DM's own line have the same id.
    const check = checkOf(s, s.bree);
    assert.ok(logOf(s.hers.sent).some((line) => line.id === check));
    const op = failed({ characterId: s.bree }, "conc", check);
    await s.dm.restore();
    assert.deepEqual(await refused(s.hers, op), [TOLD_LATE]);
    assert.deepEqual(await refused(s.dm, op), [TOLD_LATE]);
    assert.deepEqual(bree(s), ["conc"]);
    await s.dm.restore("play", "redo");
    await s.hers.apply(op);
    assert.deepEqual(bree(s), []);
  });

  test("Failed is refused once other lines moved the check out of the live Log, for as long as the room holds its line", async (t) => {
    // Every hit on the goblin writes lines for the DM and for the player who owns it, and none for the rest.
    const s = await table(t, (f) => {
      f.state.tokens[f.goblin] = { ...f.state.tokens[f.goblin]!, visibility: "dm", ownerIds: [f.player.id] };
    });
    await s.dm.apply(hit(s.pc));
    const check = checkOf(s, s.bree);
    await s.dm.restore();
    const live = (memberId: string, role: Viewer["role"]) => inLiveLog(s.h.actor.committed.state, { memberId, role }, check);
    for (let i = 0; i < 400 && (live(s.dmId, "dm") || live(s.player.id, "player")); i++) {
      await s.dm.apply({ t: "actor.hp", target: { tokenId: s.goblin }, change: { kind: i % 2 === 0 ? "damage" : "heal", amount: 1 } });
    }
    assert.deepEqual([live(s.dmId, "dm"), live(s.player.id, "player"), live(s.unrelated.id, "player")], [false, false, true]);
    assert.equal(s.h.actor.committed.state.log.find((line) => line.id === check)?.parts?.check?.undone, true, "the room still holds the line");
    const op = failed({ characterId: s.bree }, "conc", check);
    for (const client of [s.dm, s.hers]) assert.deepEqual(await refused(client, op), [TOLD_LATE]);
    assert.deepEqual(bree(s), ["conc"]);
  });

  test("one from a page that names no check works as before, and so does one whose damage stands", async (t) => {
    const s = await table(t);
    await s.dm.apply(hit(s.pc));
    await s.dm.apply(hit(s.goblin, 1));
    const check = checkOf(s, s.goblin);
    await s.dm.apply({ t: "undo", log: s.hits()[0]!.id });
    await s.dm.apply(failed({ tokenId: s.goblin }, "hex", check));
    assert.deepEqual(goblin(s).effects, []);
    await s.hers.apply(failed({ characterId: s.bree }, "conc"));
    assert.deepEqual(bree(s), []);
  });

  test("Failed ends the concentrations its damage asked about, and keeps one begun since", async (t) => {
    const s = await table(t);
    // Ids of the time the room's clock tells.
    const [next, since] = [uuidv7(1_000), uuidv7(1_000)];
    await s.dm.apply(hit(s.pc));
    await s.dm.apply(hit(s.goblin, 1));
    const [hers, goblins] = [checkOf(s, s.bree), checkOf(s, s.goblin)];
    await s.dm.apply({ t: "actor.effect.add", target: { characterId: s.bree }, effect: { id: next, key: "concentrating", spell: "Bane" } });
    await s.dm.apply({ t: "actor.effect.add", target: { tokenId: s.goblin }, effect: { id: since, key: "concentrating", spell: "Bane" } });
    const kept = [{ code: "gone", message: "that save was for another concentration" }];
    assert.deepEqual(await refused(s.hers, failed({ characterId: s.bree }, next, hers)), kept);
    assert.deepEqual(await refused(s.hers, failed({ characterId: s.bree }, "conc", hers)), []);
    assert.deepEqual(bree(s), [next]);
    assert.deepEqual(await refused(s.dm, failed({ tokenId: s.goblin }, "hex", goblins)), []);
    assert.deepEqual(await refused(s.dm, failed({ tokenId: s.goblin }, since, goblins)), kept);
    assert.deepEqual(goblin(s).effects.map((e) => e.id), [since]);
    // By hand, or from a page that names no check, it ends as ever.
    await s.hers.apply(failed({ characterId: s.bree }, next));
    assert.deepEqual(bree(s), []);
  });

  test("Failed ends every concentration a check from before change format 77 finds, as it names none", async (t) => {
    const s = await table(t, (f) => {
      f.state.characters[f.bree]!.actor.effects.push(effect("next", { key: "concentrating", spell: "Bane" }));
      f.state.log = [{ id: "0:0", at: new Date(0).toISOString(), kind: "event", data: { type: "concentration", characterId: f.bree, dc: 10 } }];
    });
    for (const id of ["conc", "next"]) await s.hers.apply(failed({ characterId: s.bree }, id, "0:0"));
    assert.deepEqual(bree(s), []);
    assert.ok(!JSON.stringify(logOf(s.hers.sent)).includes('"gone"'), "and its line reads as it did before the update, with no damage undone");
  });

  test("Legendary Resistance is refused and spends no use", async (t) => {
    const s = await table(t, (f) => {
      const at = f.state.tokens[f.goblin]!;
      const { inline } = at.actor as { inline: RoomState["characters"][string]["actor"] };
      f.state.tokens[f.goblin] = { ...at, actor: { inline: { ...inline, legendary: LEGENDARY } } };
    });
    await s.dm.apply(hit(s.goblin, 1));
    const op = (check?: string) => ({ t: "actor.outcome", plan: uuidv7(), label: "Legendary Resistance", targets: [{ target: { tokenId: s.goblin }, resist: true }], ...(check === undefined ? {} : { check }) });
    const check = checkOf(s, s.goblin);
    await s.dm.restore();
    assert.deepEqual(await refused(s.dm, op(check)), [TOLD_LATE]);
    assert.equal(goblin(s).legendary!.resistUsed, 0);
    await s.dm.restore("play", "redo");
    await s.dm.apply(op(check));
    assert.equal(goblin(s).legendary!.resistUsed, 1);
    await s.dm.apply(failed({ tokenId: s.goblin }, "hex"));
    await s.dm.apply(op(check));
    assert.equal(goblin(s).legendary!.resistUsed, 2, "a concentration that ended some other way undid no damage");
  });

  test("a player learns nothing from the line of a creature whose HP is hidden from them, or whose line they lack", async (t) => {
    const s = await table(t, (f) => {
      f.state.tokens[f.goblin] = { ...f.state.tokens[f.goblin]!, hpVisibility: "label" };
    });
    await s.dm.apply(hit(s.goblin, 1));
    const labeled = checkOf(s, s.goblin);
    assert.ok(logOf(s.hers.sent).some((line) => line.id === labeled), "a line she reads");
    const other = [{ code: "gone", message: "that save was for another concentration" }];
    assert.deepEqual(await refused(s.hers, failed({ characterId: s.bree }, "conc", labeled)), other);
    await s.dm.restore();
    // Her own concentration, so the role's checks let the op pass and only the line is left to tell. The goblin's never
    // asked about hers, which a line she reads may say, and one she lacks may not.
    assert.deepEqual(await refused(s.hers, failed({ characterId: s.bree }, "conc", labeled)), other, "the same answer as before the Undo");
    assert.deepEqual(bree(s), ["conc"]);

    // Neither the DM's line of a creature she could not see then nor the copy of the player who could, though she sees it now.
    for (const audience of ["dm", "party"] as const) {
      const h = await table(t, (f) => {
        f.state.tokens[f.goblin] = { ...f.state.tokens[f.goblin]!, visibility: "dm", ownerIds: [f.unrelated.id] };
      });
      await h.dm.apply(hit(h.goblin, 1));
      await h.dm.restore();
      const hidden = h.h.actor.committed.state.log.findLast((line) => line.data?.type === "concentration" && lineAudience(line) === audience)!;
      assert.equal(hidden.parts?.check?.undone, true);
      await h.dm.apply({ t: "token.update", tokenId: h.goblin, patch: { visibility: "all" } });
      await h.hers.apply(failed({ characterId: h.bree }, "conc", hidden.id));
      assert.deepEqual(bree(h), [], audience);
    }
  });
});

describe("the marks an Undo leaves, stored", () => {
  /** Damage in a gesture, its Undo and Redo, and the HP Log's Undo of one line, on rows that outlive the actor. */
  async function played(t: TestContext) {
    const f = scopeFixture();
    f.state.characters[f.bree]!.actor.effects = [effect("conc", { key: "concentrating", spell: "Bless" })];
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
  const asked = (state: RoomState) => state.log.flatMap(({ data, parts }) => (data?.type === "concentration" ? [parts?.check?.on] : []));
  const undone = (state: RoomState) => state.log.filter(({ data, parts }) => (data?.type === "hp" && data.undone) || parts?.check?.undone).map((line) => line.id);

  test("replay to the same Log, and rows from before change format 77 to one that holds none", async (t) => {
    const { f, h, db } = await played(t);
    const { log } = h.actor.committed.state;
    assert.equal(undone(h.actor.committed.state).length, 1, "the goblin's, which the HP Log took back");
    assert.deepEqual(asked(h.actor.committed.state), [["conc"]]);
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
      if (line.data?.type !== "hp") return withCheck(line, undefined);
      const { undone: _undone, ...data } = line.data;
      return { ...line, data };
    });
    assert.deepEqual(before.actor.committed.state.log, without);
    const { log: hers } = projectState(before.actor.committed.state, { memberId: f.player.id, role: "player" }, { sceneId: f.sceneId });
    assert.ok(!JSON.stringify(hers).includes('"gone"'), "and says nothing of them");
  });

  for (const opVersion of [76, 73]) test(`mark a check from change format ${opVersion} that the update undoes, for the DM and its player, and refuse its Failed`, async (t) => {
    const f = scopeFixture();
    f.state.characters[f.bree]!.actor.effects = [effect("conc", { key: "concentrating", spell: "Bless" })];
    const db = new StoredRoomDb(f.state);
    const h = await storedActor(t, db);
    await (await h.connect(f.dm)).apply(hit(f.pc));
    const older = await storedActor(t, new StoredRoomDb(structuredClone(db.state), { rows: db.rows.map((row) => ({ ...row, opVersion })) }));
    const dm = await older.connect(f.dm);
    const hers = await older.connect(f.player);
    const check = older.actor.committed.state.log.findLast((line) => line.data?.type === "concentration")!;
    assert.equal(check.parts?.check, undefined, "it names no concentration");
    const gone = (client: ScopeClient) => (logOf(client.sent).find((line) => line.id === check.id)!.data as { gone?: true }).gone;
    assert.deepEqual([gone(dm), gone(hers)], [undefined, undefined]);
    await dm.apply({ t: "undo", log: older.actor.committed.state.log.findLast((line) => line.data?.type === "hp")!.id });
    assert.deepEqual([gone(dm), gone(hers)], [true, true]);
    for (const client of [dm, hers]) {
      const answer = await client.send({ t: "actor.effect.remove", target: { characterId: f.bree }, effectId: "conc", check: check.id });
      assert.deepEqual(answer.rejects?.map((r) => r.message), [DAMAGE_UNDONE]);
    }
    assert.equal(older.actor.committed.state.characters[f.bree]!.actor.effects.length, 1);
  });

  test("go through an export and an import, whose checks name their creature's new effects", async (t) => {
    const { f, h } = await played(t);
    const { state } = h.actor.committed;
    const parsed = parseRoomState(JSON.parse(JSON.stringify(state)));
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
    const out = remapState(parsed.state, { assets: new Map(), newId: () => uuidv7() });
    assert.deepEqual(undone(out), undone(state));
    const [bree] = Object.values(out.characters).filter((c) => c.name === state.characters[f.bree]!.name);
    assert.deepEqual(asked(out), [bree!.actor.effects.map((e) => e.id)]);
    assert.notDeepEqual(asked(out), [["conc"]]);
    const again = parseRoomState(JSON.parse(JSON.stringify(out)));
    assert.ok(again.ok, again.ok ? "" : again.message);
  });

  test("come through an import on the DM's line and on a player's copy, which may name the token alone", () => {
    const f = scopeFixture();
    f.state.characters[f.bree]!.actor.effects = [effect("conc", { key: "concentrating", spell: "Bless" })];
    const event = { at: new Date(0).toISOString(), kind: "event", parts: { check: { on: ["conc"], undone: true } } } satisfies Partial<LogEntry>;
    f.state.log = [
      { ...event, id: `1:${PARTY_LINE_BASE}`, to: [f.unrelated.id], copyOf: `1:${DM_LINE_BASE}`, data: { type: "concentration", tokenId: f.pc } },
      { ...event, id: `1:${DM_LINE_BASE}`, data: { type: "concentration", tokenId: f.pc, characterId: f.bree, dc: 10 } },
    ];
    const parsed = parseRoomState(JSON.parse(JSON.stringify(f.state)));
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
    const out = remapState(parsed.state, { assets: new Map(), newId: () => uuidv7() });
    const [bree] = Object.values(out.characters);
    const check = { on: bree!.actor.effects.map((e) => e.id), undone: true };
    assert.deepEqual(out.log.map((line) => [lineAudience(line), line.parts]), [["party", { check }], ["dm", { check }]]);
  });
});

test("a step keeps the newest ops of a gesture past the most a line names", () => {
  const stacks = new UndoStacks();
  const entry = (i: number) => [{ key: `token:${i}`, value: null, expectRev: 1 as unknown as null }];
  for (let op = 1; op <= MAX_NAMED_OPS + 3; op++) assert.equal(stacks.push(DM.memberId, entry(op), "damage", "g", undefined, undefined, undefined, false, undefined, undefined, false, { op }), "recorded");
  const { ops } = stacks.peek(DM.memberId, "undo")!;
  assert.deepEqual([ops!.length, ops![0], ops!.at(-1)], [MAX_NAMED_OPS, 4, MAX_NAMED_OPS + 3]);
});
