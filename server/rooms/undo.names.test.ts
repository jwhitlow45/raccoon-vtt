import assert from "node:assert/strict";
import { describe, test, type TestContext } from "node:test";
import { uuidv7 } from "#shared/ids.ts";
import { DM_LINE_BASE, inLiveLog, lineAudience, PARTY_LINE_BASE, withCheck } from "#shared/logRings.ts";
import type { LogEntry, LogEvent, RoomState, Viewer } from "#shared/model.ts";
import { CHECK_ENDED, CHECK_LEFT_LOG, CHECK_PASSED, DAMAGE_UNDONE } from "#shared/permissions.ts";
import { SNAPSHOT_VERSION } from "#shared/migrate.ts";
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
/** A new field of the event stops the typecheck here. `gone` and `yours` are worked out as a line is read, and never stored. */
const NOTHING_ELSE: Exclude<KeyOf<Extract<LogEvent, { type: "concentration" }>>, (typeof CHECK_EVENT)[number] | "gone" | "yours"> extends never ? true : never = true;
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
      if (viewer.role === "player") for (const kept of ['"parts"', '"undone"', '"on"', '"asks"', '"passed"']) assert.ok(!told.includes(kept), `${name} is told no ${kept}`);
      return log.flatMap(({ data, parts }) => {
        if ((data?.type !== "hp" && data?.type !== "concentration") || (data.type === "hp" && data.back)) return [];
        if (data.tokenId !== creature && data.characterId !== creature) return [];
        const passed = parts?.check?.passed;
        return [data.type === "hp" ? `hp${data.undone ? " undone" : ""}` : `concentration${parts?.check?.undone ? " undone" : ""}${passed ? ` passed${passed.undone ? " undone" : ""}` : ""}${data.gone ? " gone" : ""}`];
      });
    });
  };
  /** The ops of the DM's own Log lines about a creature's damage, oldest first. */
  const hits = () => logOf(dm.sent).filter((line) => line.data?.type === "hp" && !line.data.back);
  return { ...f, dmId: f.dm.id, h, dm, other, hers, pat, read, hits };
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
    const kept = (undone: object) => [["shared", "conc"], ["party", "hex"], ["dm", "hex"]].map(([audience, on]) => [audience, { on: [on], marked: true, ...undone }]);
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
    for (const more of [{ undone: true }, { marked: true }]) assert.equal(file({}, { check: { on: ["conc"], ...more } }), true, JSON.stringify(more));
    for (const passed of [{ op: 0 }, { op: 12, undone: true }]) assert.equal(file({}, { check: { on: ["conc"], passed } }), true, JSON.stringify(passed));
    for (const over of [{ on: ["conc"] }, { undone: true }, { passed: { op: 0 } }, { gone: true }, { yours: true }, { marked: true }]) assert.equal(file(over), false, JSON.stringify(over));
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

const LEGENDARY = { actionsMax: 0, actionsUsed: 0, resistMax: 3, resistUsed: 0 };
// The code decides whether a page shows a refusal: it says nothing of one that is gone.
const TOLD_LATE = { code: "invalid", message: DAMAGE_UNDONE };
/** The newest line of the check a creature's damage asks for. */
const checkOf = (s: Awaited<ReturnType<typeof table>>, creature: string) => checkIn(s.h.actor.committed.state, creature);
const checkIn = (state: RoomState, creature: string) => {
  const line = state.log.findLast(({ data }) => data?.type === "concentration" && (data.tokenId === creature || data.characterId === creature));
  assert.ok(line, "the damage asked for a check");
  return line.id;
};
const failed = (target: object, effectId: string, check?: string) => ({ t: "actor.effect.remove", target, effectId, ...(check === undefined ? {} : { check }) });
const passed = (check: string) => ({ t: "actor.checkPass", check });
const resisted = (tokenId: string, check?: string) => ({ t: "actor.outcome", plan: uuidv7(), label: "Legendary Resistance", targets: [{ target: { tokenId }, resist: true }], ...(check === undefined ? {} : { check }) });
const refused = async (client: ScopeClient, op: unknown) => {
  const event = await client.send(op);
  return event.rejects?.map(({ code, message }) => ({ code, message })) ?? [];
};
const bree = (s: Awaited<ReturnType<typeof table>>) => s.h.actor.committed.state.characters[s.bree]!.actor.effects.map((e) => e.id);
const goblin = (s: Awaited<ReturnType<typeof table>>) => (s.h.actor.committed.state.tokens[s.goblin]!.actor as { inline: RoomState["characters"][string]["actor"] }).inline;
/** The goblin with three Legendary Resistances. */
const legendary = (f: ReturnType<typeof scopeFixture>) => {
  const at = f.state.tokens[f.goblin]!;
  f.state.tokens[f.goblin] = { ...at, actor: { inline: { ...(at.actor as { inline: RoomState["characters"][string]["actor"] }).inline, legendary: LEGENDARY } } };
};

describe("a concentration check's answer once its damage was undone", () => {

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
    const s = await table(t, legendary);
    await s.dm.apply(hit(s.goblin, 1));
    const op = (check?: string) => resisted(s.goblin, check);
    const check = checkOf(s, s.goblin);
    await s.dm.restore();
    assert.deepEqual(await refused(s.dm, op(check)), [TOLD_LATE]);
    assert.equal(goblin(s).legendary!.resistUsed, 0);
    await s.dm.restore("play", "redo");
    await s.dm.apply(op(check));
    assert.equal(goblin(s).legendary!.resistUsed, 1);
    await s.dm.restore();
    await s.dm.apply(failed({ tokenId: s.goblin }, "hex"));
    assert.deepEqual(await refused(s.dm, op(check)), [{ code: "invalid", message: CHECK_ENDED }], "a concentration that ended some other way undid no damage");
    assert.equal(goblin(s).legendary!.resistUsed, 0);
    // A use the DM spends by hand, or from a page that names no check, asks no line.
    await s.dm.apply(op());
    assert.equal(goblin(s).legendary!.resistUsed, 1);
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
      for (const line of [hidden.id, "1:0"]) assert.deepEqual(await refused(h.hers, failed({ characterId: h.bree }, "conc", line)), [{ code: "invalid", message: CHECK_LEFT_LOG }], `${audience}, and a line that never was`);
      assert.deepEqual(bree(h), ["conc"], audience);
    }
  });
});

describe("a concentration check is settled once, for everybody who can answer it", () => {
  type Table = Awaited<ReturnType<typeof table>>;
  const invalid = (message: string) => [{ code: "invalid", message }];
  /** Another device of the DM's. */
  const tablet = (s: Table) => s.h.connect(s.state.members[s.dmId]!, "dm");
  const mine = (f: ReturnType<typeof scopeFixture>) => {
    f.state.tokens[f.goblin] = { ...f.state.tokens[f.goblin]!, visibility: "dm", ownerIds: [f.player.id, f.unrelated.id] };
  };
  const PASSED = ["hp", "concentration passed gone"];

  for (const [name, answer, used] of [["Passed", passed, 0], ["Legendary Resistance", (check: string, tokenId: string) => resisted(tokenId, check), 1]] as const) {
    test(`${name} on one of the DM's devices closes it on the other and on the other DM's, and no later answer changes the game`, async (t) => {
      const s = await table(t, legendary);
      const other = await tablet(s);
      await s.dm.apply(hit(s.goblin, 1));
      const check = checkOf(s, s.goblin);
      await s.dm.apply(answer(check, s.goblin));
      assert.deepEqual(s.read(s.goblin).slice(0, 4), [PASSED, PASSED, STANDS, STANDS]);
      const shown = logOf(other.sent).find((line) => line.id === check)!.data;
      assert.equal(shown?.type === "concentration" && shown.gone, true, "the DM's other device");
      for (const client of [other, s.other, s.dm]) {
        for (const late of [failed({ tokenId: s.goblin }, "hex", check), resisted(s.goblin, check), passed(check)]) assert.deepEqual(await refused(client, late), invalid(CHECK_PASSED));
      }
      assert.deepEqual(goblin(s).effects.map((e) => e.id), ["hex"]);
      assert.equal(goblin(s).legendary!.resistUsed, used);
    });
  }

  test("Failed closes it by ending the concentration, and every later answer hears that", async (t) => {
    const s = await table(t, legendary);
    await s.dm.apply(hit(s.goblin, 1));
    const check = checkOf(s, s.goblin);
    await s.dm.apply(failed({ tokenId: s.goblin }, "hex", check));
    assert.deepEqual(s.read(s.goblin).slice(0, 2), [TOLD, TOLD]);
    for (const late of [passed(check), resisted(s.goblin, check), failed({ tokenId: s.goblin }, "hex", check)]) assert.deepEqual(await refused(s.other, late), invalid(CHECK_ENDED));
    assert.equal(goblin(s).legendary!.resistUsed, 0);
    assert.deepEqual((await refused(s.other, failed({ tokenId: s.goblin }, "hex"))).map(({ code }) => code), ["gone"], "a condition taken off twice by hand asks for what is done, which a page says nothing of");
    // Undo brings the save back, and Redo of that Failed settles it as before.
    await s.dm.restore();
    await s.dm.restore("play", "redo");
    assert.deepEqual(await refused(s.other, failed({ tokenId: s.goblin }, "hex", check)), invalid(CHECK_ENDED));
  });

  test("between a player and the DM the later Failed hears that the concentration ended, and one begun since stays without a word (LP119-2)", async (t) => {
    for (const [first, second] of [["hers", "dm"], ["dm", "hers"]] as const) {
      const s = await table(t);
      await s.dm.apply(hit(s.pc));
      const check = checkOf(s, s.bree);
      const answer = failed({ characterId: s.bree }, "conc", check);
      await s[first].apply(answer);
      assert.deepEqual(await refused(s[second], answer), invalid(CHECK_ENDED), first);
      const next = uuidv7(1_000);
      await s.dm.apply({ t: "actor.effect.add", target: { characterId: s.bree }, effect: { id: next, key: "concentrating", spell: "Bane" } });
      assert.deepEqual((await refused(s[second], failed({ characterId: s.bree }, next, check))).map(({ code }) => code), ["gone"], `${first}: the one begun since`);
      assert.deepEqual(bree(s), [next]);
      assert.deepEqual((await refused(s.pat, answer)).map(({ code }) => code), ["forbidden"], "a player it is not");
    }
  });

  test("a player's Failed hears the same of a concentration the DM hid since as of one that ended", async (t) => {
    const s = await table(t);
    await s.dm.apply(hit(s.pc));
    const check = checkOf(s, s.bree);
    await s.dm.apply({ t: "actor.effect.update", target: { characterId: s.bree }, effectId: "conc", patch: { hiddenFromPlayers: true } });
    const hidden = await refused(s.hers, failed({ characterId: s.bree }, "conc", check));
    assert.deepEqual(hidden, invalid(CHECK_ENDED));
    await s.dm.apply({ t: "actor.effect.remove", target: { characterId: s.bree }, effectId: "conc" });
    assert.deepEqual(hidden, await refused(s.hers, failed({ characterId: s.bree }, "conc", check)));
    // One never there is told apart from neither.
    assert.deepEqual(hidden, await refused(s.hers, failed({ characterId: s.bree }, "other", check)));
    // Nor are they where the save still waits for another concentration.
    const both = await table(t, (f) => f.state.characters[f.bree]!.actor.effects.push(effect("quiet", { key: "concentrating", spell: "Hex", hiddenFromPlayers: true })));
    await both.dm.apply(hit(both.pc));
    for (const id of ["quiet", "other"]) assert.deepEqual(await refused(both.hers, failed({ characterId: both.bree }, id, checkOf(both, both.bree))), [{ code: "gone", message: "that is not here" }], id);
    assert.deepEqual(bree(both), ["conc", "quiet"]);
  });

  test("between a player and the DM the first answer counts, and only the creature's player is told of a pass", async (t) => {
    for (const [first, second] of [["hers", "dm"], ["dm", "hers"]] as const) {
      const s = await table(t);
      await s.dm.apply(hit(s.pc));
      const check = checkOf(s, s.bree);
      await s[first].apply(passed(check));
      // The other player reads Bree's HP to the point, and still nothing of the save.
      assert.deepEqual(s.read(s.bree), [PASSED, PASSED, TOLD, STANDS, []], first);
      assert.deepEqual(await refused(s[second], failed({ characterId: s.bree }, "conc", check)), invalid(CHECK_PASSED));
      assert.deepEqual(bree(s), ["conc"]);
    }
  });

  test("a creature's two players and the DM each hold a line of their own for it, and one answer marks all three", async (t) => {
    const s = await table(t, mine);
    await s.dm.apply(hit(s.goblin, 1));
    const lines = () => s.h.actor.committed.state.log.flatMap((line) => (line.data?.type === "concentration" ? [[lineAudience(line), line.parts?.check?.passed !== undefined]] : []));
    assert.deepEqual(lines(), [["party", false], ["party", false], ["dm", false]]);
    const [his] = logOf(s.pat.sent).filter((line) => line.data?.type === "concentration");
    await s.pat.apply(passed(his!.id));
    assert.deepEqual(lines(), [["party", true], ["party", true], ["dm", true]]);
    assert.deepEqual(s.read(s.goblin), [PASSED, PASSED, TOLD, TOLD, []]);
    const [hers] = logOf(s.hers.sent).filter((line) => line.data?.type === "concentration");
    assert.deepEqual(await refused(s.hers, failed({ tokenId: s.goblin }, "hex", hers!.id)), invalid(CHECK_PASSED));
  });

  test("a player passes only a check of their own creature, and hears the same of a line they lack as of none", async (t) => {
    const s = await table(t, (f) => {
      f.state.tokens[f.goblin] = { ...f.state.tokens[f.goblin]!, visibility: "dm" };
    });
    await s.dm.apply(hit(s.pc));
    await s.dm.apply(hit(s.goblin, 1));
    const gone = [{ code: "invalid", message: CHECK_LEFT_LOG }];
    assert.deepEqual(await refused(s.pat, passed(checkOf(s, s.bree))), [{ code: "forbidden", message: "that is not yours" }]);
    for (const id of [checkOf(s, s.goblin), "9999:0", s.hits()[0]!.id]) for (const client of [s.hers, s.pat]) assert.deepEqual(await refused(client, passed(id)), gone, id);
    assert.ok(!JSON.stringify(s.h.actor.committed.state.log).includes('"passed"'));
  });

  test("Undo opens a DM's answer again on every device and Redo closes it, and Legendary Resistance gives its use back", async (t) => {
    const s = await table(t, legendary);
    const label = () => s.dm.head().label;
    await s.dm.apply(hit(s.goblin, 1));
    const check = checkOf(s, s.goblin);
    for (const [answer, was] of [[passed(check), "passing Goblin 2's Concentration save"], [resisted(s.goblin, check), "applying Legendary Resistance to Goblin 2"]] as const) {
      await s.dm.apply(answer);
      assert.equal(label(), was);
      await s.dm.restore();
      assert.equal(s.read(s.goblin)[1]!.at(-1), "concentration passed undone", was);
      assert.equal(goblin(s).legendary!.resistUsed, 0);
      await s.dm.restore("play", "redo");
      assert.deepEqual(s.read(s.goblin).slice(0, 2), [PASSED, PASSED], was);
      assert.deepEqual(await refused(s.other, failed({ tokenId: s.goblin }, "hex", check)), invalid(CHECK_PASSED));
      await s.dm.restore();
    }
    // Any device may answer it now, and the damage is the DM's next Undo.
    await s.other.apply(failed({ tokenId: s.goblin }, "hex", check));
    assert.deepEqual(goblin(s).effects, []);
    await s.other.restore();
    assert.deepEqual(goblin(s).effects.map((e) => e.id), ["hex"]);
    assert.equal(s.read(s.goblin)[0]!.at(-1), "concentration passed undone", "and the Undo of Failed opens it again");
    await s.other.apply(passed(check));
    assert.deepEqual(s.read(s.goblin).slice(0, 2), [PASSED, PASSED]);
  });

  test("Undo and Redo of the damage keep the answer, from the top bar and from the Log", async (t) => {
    const s = await table(t);
    await s.dm.apply(hit(s.pc));
    await s.hers.apply(passed(checkOf(s, s.bree)));
    await s.dm.restore();
    assert.deepEqual(s.read(s.bree)[0], ["hp undone", "concentration undone passed gone"]);
    assert.deepEqual(await refused(s.dm, passed(checkOf(s, s.bree))), [TOLD_LATE]);
    await s.dm.restore("play", "redo");
    assert.deepEqual(s.read(s.bree), [PASSED, PASSED, TOLD, STANDS, []]);
    await s.dm.apply({ t: "undo", log: s.hits()[0]!.id });
    assert.deepEqual(s.read(s.bree)[0], ["hp undone", "concentration undone passed gone"]);
  });

  test("the one Undo of a gesture that hit and passed takes back both, and its Redo brings back both", async (t) => {
    const s = await table(t);
    await s.dm.apply(hit(s.goblin, 1), "g");
    await s.dm.apply(passed(checkOf(s, s.goblin)), "g");
    await s.dm.restore();
    assert.deepEqual(s.read(s.goblin)[0], ["hp undone", "concentration undone passed undone gone"]);
    await s.dm.restore("play", "redo");
    assert.deepEqual(s.read(s.goblin)[0], PASSED);
  });

  test("a check is asked of whoever has the creature now, given and taken away, and only of a player whose Log holds it", async (t) => {
    const s = await table(t, (f) => {
      f.state.tokens[f.goblin] = { ...f.state.tokens[f.goblin]!, visibility: "dm", ownerIds: [f.player.id] };
    });
    const asks = (client: ScopeClient) => {
      const data = logOf(client.sent).findLast((line) => line.data?.type === "concentration")?.data;
      return data?.type === "concentration" ? data.asks : undefined;
    };
    const own = async (...ownerIds: string[]) => {
      await s.dm.apply({ t: "token.update", tokenId: s.goblin, patch: { ownerIds } });
      assert.equal(asks(s.dm), asks(s.other));
      return asks(s.dm);
    };
    await s.dm.apply(hit(s.goblin, 1));
    const check = checkOf(s, s.goblin);
    assert.equal(asks(s.dm), "pc");
    assert.equal(await own(), "dm");
    assert.notDeepEqual(await refused(s.hers, passed(check)), [], "the player who had it answers no more");
    assert.equal(await own(s.unrelated.id), "dm", "a new player never got the line");
    assert.equal(await own(s.unrelated.id, s.player.id), "pc");
    // A pause of the players' screens takes the token out of their copies, and a member made a DM is no player.
    await s.dm.apply({ t: "view.blackout", blackout: true });
    assert.equal(asks(s.dm), "dm");
    await s.dm.apply({ t: "view.blackout", blackout: false });
    assert.equal(asks(s.dm), "pc");
    s.read(s.goblin);
    const [hers] = logOf(s.hers.sent).filter((line) => line.data?.type === "concentration");
    await s.hers.apply(passed(hers!.id));
    assert.equal(s.read(s.goblin)[0]!.at(-1), "concentration passed gone");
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

  /** A check of the player's Bree that she passed, and one of the goblin's settled by Legendary Resistance, on rows that outlive the actor. */
  async function settled(t: TestContext) {
    const f = scopeFixture();
    f.state.characters[f.bree]!.actor.effects = [effect("conc", { key: "concentrating", spell: "Bless" })];
    legendary(f);
    const its = (f.state.tokens[f.goblin]!.actor as { inline: RoomState["characters"][string]["actor"] }).inline;
    its.effects = [effect("hex", { key: "concentrating", spell: "Hex" })];
    const db = new StoredRoomDb(f.state);
    const h = await storedActor(t, db);
    const dm = await h.connect(f.dm);
    await dm.apply(hit(f.pc));
    await (await h.connect(f.player)).apply(passed(checkIn(h.actor.committed.state, f.bree)));
    await dm.apply(hit(f.goblin, 1));
    await dm.apply(resisted(f.goblin, checkIn(h.actor.committed.state, f.goblin)));
    return { f, h, db };
  }
  /** Whether the DM is told that each creature's check is done with. */
  const closed = (state: RoomState, dmId: string) => projectState(state, { memberId: dmId, role: "dm" }, { sceneId: null }).log.flatMap(({ data }) => (data?.type === "concentration" ? [data.gone === true] : []));

  test("a check settled stays so through a restart, by its row or by a snapshot, and a later answer is refused", async (t) => {
    const { f, h, db } = await settled(t);
    assert.deepEqual(closed(h.actor.committed.state, f.dm.id), [true, true]);
    let last = h;
    for (const snapshot of [false, true]) {
      const { log } = last.actor.committed.state;
      last = await restartStored(t, last, { snapshot });
      assert.deepEqual(last.actor.committed.state.log, log, `snapshot ${snapshot}`);
    }
    assert.equal(db.versions.at(-1), SNAPSHOT_VERSION);
    const dm = await last.connect(f.dm);
    for (const [creature, op] of [[f.bree, (check: string) => failed({ characterId: f.bree }, "conc", check)], [f.goblin, (check: string) => resisted(f.goblin, check)]] as const) {
      assert.deepEqual(await refused(dm, op(checkIn(last.actor.committed.state, creature))), [{ code: "invalid", message: CHECK_PASSED }]);
    }
  });

  test("a Legendary Resistance stored at change format 77 replays with its check open, as it was then", async (t) => {
    const { f, db } = await settled(t);
    const rows = db.rows.map((row) => ({ ...row, opVersion: 77, ...((row.op as { t: string }).t === "actor.checkPass" ? { op: { t: "log.chat", text: "hi" } } : {}) }));
    const older = await storedActor(t, new StoredRoomDb(structuredClone(db.state), { rows }));
    assert.equal(older.actor.replayFailed, false);
    assert.deepEqual(closed(older.actor.committed.state, f.dm.id), [false, false]);
    assert.ok(!JSON.stringify(older.actor.committed.state.log).includes('"passed"'));
  });

  test("a check settled comes through an export and an import by no op of the new room's, and one whose answer was undone comes open", async (t) => {
    const { f, h } = await settled(t);
    const imported = (state: RoomState) => {
      const parsed = parseRoomState(JSON.parse(JSON.stringify(state)));
      assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
      const out = remapState(parsed.state, { assets: new Map(), newId: () => uuidv7() });
      const again = parseRoomState(JSON.parse(JSON.stringify(out)));
      assert.ok(again.ok, again.ok ? "" : again.message);
      return out;
    };
    const kept = (state: RoomState) => state.log.flatMap(({ data, parts }) => (data?.type === "concentration" ? [parts?.check?.passed] : []));
    const out = imported(h.actor.committed.state);
    assert.deepEqual(kept(out), [{ op: 0 }, { op: 0 }]);
    assert.deepEqual(closed(out, f.dm.id), [true, true]);
    await (await h.connect(f.dm)).restore();
    const open = imported(h.actor.committed.state);
    assert.deepEqual(kept(open), [{ op: 0 }, undefined]);
    assert.deepEqual(closed(open, f.dm.id), [true, false]);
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

test("a DM's step on a creature the party has not met says its bracketed number in the DM's history and Log, and in nobody else's frames (LP92-SMALL)", async (t) => {
  const f = scopeFixture();
  const [near, far] = [uuidv7(), uuidv7()];
  for (const [id, x] of [[near, 3], [far, 9]] as const) f.state.tokens[id] = { ...f.state.tokens[f.goblin]!, id, x, name: "Ogre", visibility: "dm", met: undefined, number: undefined } as never;
  const h = await scopeActor(t, f.state);
  const dm = await h.connect(f.dm);
  const pat = await h.connect(f.unrelated);
  const tv = await scopeObserver(h.actor, { memberId: "display:abcdefghijkl", role: "player", display: true });
  await dm.apply(hit(far));
  assert.equal(dm.head().label, "damaging Ogre (2)");
  await dm.restore();
  assert.ok(dm.sent.some((frame) => JSON.stringify(frame).includes('"label":"damaging Ogre (2)"') && frame.t === "ev"), "the DM's Log line");
  for (const { sent } of [pat, tv]) assert.doesNotMatch(JSON.stringify(sent), /Ogre/);
});
