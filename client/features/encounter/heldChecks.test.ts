import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { UndoTable } from "#server/rooms/undoTesting.ts";
import { LIMITS } from "#shared/limits.ts";
import { lineNumber } from "#shared/logRings.ts";
import type { Actor, LogEntry, RoomState, Viewer } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import type { ClientOp, Op } from "#shared/protocol.ts";
import { applyOp } from "#shared/reducer.ts";
import { hpUndoRestore } from "#shared/reducer/hpUndo.ts";
import { ChecksTable } from "#shared/checksTestutil.ts";
import { actor, chance, character, DM, effect, env, int, P1, pick, rng, room, token } from "#shared/testutil.ts";
import { checksAgain, type KeptChecks } from "./checksKept.ts";
import { concentrationCheck, openChecks, type ConcentrationPrompt } from "./logic.ts";

/*
 * What an answer, an Undo and a change of owner leave of the Concentration
 * checks damage asked for, on the player's page and on both DMs' (LP116-6,
 * LP118-1, LP118-2). Thorn is a player's, the hag the DM's, and both
 * concentrate.
 */

const holds = () => [effect("conc", { key: "concentrating", spell: "Bless" })];
const hp = (cur: number, temp = 0) => ({ cur, max: 60, temp });
const start = (): RoomState =>
  room({
    characters: { thorn: character("thorn", { name: "Thorn", ownerIds: ["p1"], actor: actor({ hp: hp(60, 5), effects: holds() }) }) },
    tokens: {
      thorn: token("thorn", { kind: "pc", actor: { ref: "thorn" }, x: 2, y: 2 }),
      hag: token("hag", { kind: "monster", actor: { inline: actor({ hp: hp(60), effects: holds() }) }, x: 5, y: 5 }),
    },
  });

type Who = "thorn" | "hag" | "owl";
const DM2: Viewer = { memberId: "dm2", role: "dm" };
const target = (who: Who) => ({ tokenId: who });
const hit = (who: Who, amount: number): ClientOp => ({ t: "actor.hp", target: target(who), change: { kind: "damage", amount } });
const heal = (who: Who, amount: number): ClientOp => ({ t: "actor.hp", target: target(who), change: { kind: "heal", amount } });
const drop = (who: Who, effectId = "conc"): ClientOp => ({ t: "actor.effect.remove", target: target(who), effectId });
const pass = (check: string): ClientOp => ({ t: "actor.checkPass", check });
const begin = (who: Who, id: string): ClientOp => ({ t: "actor.effect.add", target: target(who), effect: { id, key: "concentrating", spell: "Bless" } });

/** One open page, as useLogAlerts keeps its checks (alertHooks.ts). */
class Page {
  held: string[] = [];
  view: RoomState | null = null;
  kept: KeptChecks | null = null;
  who: Viewer;
  constructor(who: Viewer, state: RoomState) {
    this.who = who;
    this.look(state);
  }
  look(state: RoomState, sceneId = "s1"): void {
    const view = projectState(state, this.who, { sceneId }) as unknown as RoomState;
    const seen = new Set(this.view?.log.map((line) => line.id));
    const fresh = view.log.flatMap((line) => (seen.has(line.id) ? [] : (concentrationCheck(line)?.logId ?? [])));
    this.held = [...this.held, ...fresh].filter((id) => view.log.some((line) => line.id === id));
    this.view = view;
    this.kept = { read: view.log.at(-1)?.id ?? "0:0", open: this.held };
  }
  reload(state: RoomState, sceneId = "s1"): void {
    this.view = projectState(state, this.who, { sceneId }) as unknown as RoomState;
    this.held = checksAgain(this.view.log, this.kept).map((check) => check.logId);
    this.look(state, sceneId);
  }
  get open(): ConcentrationPrompt[] {
    return openChecks(this.held, this.view!, this.view!.log, this.who);
  }
  get dcs(): number[] {
    return this.open.map((check) => check.dc ?? 0);
  }
}

/** The room with its undo stacks, and pages that see each step: the player's, the DM's, and another DM's on another scene. */
class Table {
  t: UndoTable;
  pat: Page;
  dm: Page;
  away: Page;
  constructor(state = start()) {
    this.t = new UndoTable(state);
    this.pat = new Page(P1, state);
    this.dm = new Page(DM, state);
    this.away = new Page(DM2, state);
  }
  #did(answer: string): string {
    this.pat.look(this.t.state);
    this.dm.look(this.t.state);
    this.away.look(this.t.state, "s2");
    return answer;
  }
  play(op: Op, who: Viewer = DM, group?: string): string {
    return this.#did(this.t.play(who, op, group));
  }
  undo(): string {
    return this.#did(this.t.undo(DM));
  }
  redo(): string {
    return this.#did(this.t.redo(DM));
  }
  /** The Undo on a line of the HP Log, as the server builds it (server/rooms/actor.ts). */
  takeBack(logId: string): string {
    const built = hpUndoRestore(this.t.state, logId);
    return built.ok ? this.#did(this.t.play(DM, { t: "sys.restore", entries: built.entries, from: "undo", deps: true, undid: logId, ops: [lineNumber(logId)] })) : built.message;
  }
  lastHit(): string {
    return this.t.state.log.findLast((line) => line.data?.type === "hp" && line.data.change === "damage" && !line.data.back)!.id;
  }
}

describe("an Undo takes back the Concentration checks of its damage", () => {
  for (const [who, page] of [["thorn", "pat"], ["hag", "dm"]] as const) {
    test(`of two hits on ${who} the one that stands keeps its check, and a Redo brings the other's back`, () => {
      const table = new Table();
      const { t } = table;
      table.play(hit(who, 7));
      table.play(hit(who, 30));
      assert.deepEqual(table[page].dcs, [10, 15]);
      assert.equal(table.undo(), "ok");
      assert.deepEqual(table[page].dcs, [10]);
      assert.equal(table.undo(), "ok");
      assert.deepEqual(table[page].dcs, [], "both undone");
      table[page].reload(t.state);
      assert.deepEqual(table[page].dcs, [], "nor after a reload");
      assert.equal(table.redo(), "ok");
      assert.deepEqual(table[page].dcs, [10]);
      assert.equal(table.redo(), "ok");
      assert.deepEqual(table[page].dcs, [10, 15]);
      assert.deepEqual(table[page === "pat" ? "dm" : "pat"].dcs, [], "the other page is asked nothing");
    });

    test(`the HP Log's Undo of damage to ${who} takes its check back for good`, () => {
      const table = new Table();
      table.play(hit(who, 7));
      table.play(hit(who, 30));
      assert.equal(table.takeBack(table.lastHit()), "ok");
      assert.deepEqual(table[page].dcs, [10]);
      table.play(hit(who, 24));
      assert.deepEqual(table[page].dcs, [10, 12]);
    });

    test(`the HP Log's Undo takes the change of ${who}'s its line names, of two that left the same HP`, () => {
      const table = new Table();
      const temp = (amount: number): ClientOp => ({ t: "actor.hp", target: target(who), change: { kind: "temp", amount } });
      table.play(temp(0));
      table.play(hit(who, 30));
      const first = table.lastHit();
      table.play(heal(who, 30));
      table.play(temp(8));
      table.play(hit(who, 38));
      assert.deepEqual(table[page].dcs, [15, 19]);
      assert.equal(table.takeBack(first), "ok");
      assert.deepEqual(table[page].dcs, [19]);
      table.play(hit(who, 24));
      const last = table.lastHit();
      table.play(temp(24));
      table.play(temp(0));
      assert.equal(table.takeBack(last), "ok");
      assert.deepEqual(table[page].dcs, [19], "not the temporary HP of the same amount");
    });

    test(`undoing ${who}'s fall to 0 HP brings back the check of the hit before it`, () => {
      const table = new Table();
      table.play(hit(who, 30));
      table.play(hit(who, 50));
      assert.deepEqual(table[page].dcs, [], "the fall ended its concentration, and asks nothing");
      assert.equal(table.undo(), "ok");
      assert.deepEqual(table[page].dcs, [15]);
      table[page].reload(table.t.state);
      assert.deepEqual(table[page].dcs, [15], "after a reload too");
      table.undo();
      assert.deepEqual(table[page].dcs, []);
    });

    test(`undoing anything else leaves ${who}'s check`, () => {
      const table = new Table();
      table.play(hit(who, 30));
      table.play(heal(who, 30));
      table.undo();
      assert.deepEqual(table[page].dcs, [15], "a heal");
      table.play({ t: "token.move", tokenId: who, x: 8, y: 8 });
      table.undo();
      assert.deepEqual(table[page].dcs, [15], "a move");
      table.play(hit(who === "thorn" ? "hag" : "thorn", 30));
      table.undo();
      assert.deepEqual(table[page].dcs, [15], "another creature's hit");
    });
  }

  test("a trap's or a group save's Undo takes back every check it asked for", () => {
    const table = new Table();
    table.play(hit("thorn", 7));
    table.play({ t: "actor.outcome", plan: "plan", targets: [{ target: target("thorn"), amount: 22 }, { target: target("hag"), amount: 40 }] });
    assert.deepEqual([table.pat.dcs, table.dm.dcs], [[10, 11], [20]]);
    table.undo();
    assert.deepEqual([table.pat.dcs, table.dm.dcs], [[10], []]);
    table.redo();
    assert.deepEqual([table.pat.dcs, table.dm.dcs], [[10, 11], [20]]);
    // Its lines are the hag's last, and the HP Log's Undo takes one creature's back.
    assert.equal(table.takeBack(table.lastHit()), "ok");
    assert.deepEqual([table.pat.dcs, table.dm.dcs, table.away.dcs], [[10, 11], [], []]);
  });

  test("damage the player applied goes with the DM's Undo of its line", () => {
    const table = new Table();
    table.play(hit("thorn", 30), P1);
    assert.deepEqual(table.pat.dcs, [15]);
    assert.equal(table.undo(), "nothing to undo");
    assert.equal(table.takeBack(table.lastHit()), "ok");
    assert.deepEqual(table.pat.dcs, []);
  });

  test("a DM on another scene, whose copy lacks the creature, loses and gets back the check at once", () => {
    const table = new Table();
    table.play(hit("hag", 30));
    assert.deepEqual(table.away.dcs, [15]);
    table.undo();
    assert.deepEqual(table.away.dcs, []);
    table.redo();
    assert.deepEqual(table.away.dcs, [15]);
    assert.equal(table.takeBack(table.lastHit()), "ok");
    assert.deepEqual(table.away.dcs, []);
    table.play(hit("hag", 7));
    table.play(hit("hag", 53));
    assert.deepEqual(table.away.dcs, [], "the fall ended her concentration");
    table.undo();
    assert.deepEqual(table.away.dcs, [10]);
  });

  test("one gesture over several creatures is one Undo, which takes back every check of its ops", () => {
    const table = new Table();
    table.play(hit("thorn", 7), DM, "g");
    table.play(hit("hag", 24), DM, "g");
    assert.deepEqual([table.pat.dcs, table.dm.dcs, table.away.dcs], [[10], [12], [12]]);
    table.undo();
    assert.deepEqual([table.pat.dcs, table.dm.dcs, table.away.dcs], [[], [], []]);
    table.redo();
    assert.deepEqual([table.pat.dcs, table.dm.dcs, table.away.dcs], [[10], [12], [12]]);
    table.undo();
    assert.deepEqual([table.pat.dcs, table.dm.dcs, table.away.dcs], [[], [], []], "and undone again");
  });

  test("an Undo from before change format 77 names nothing, and its check waits for its answer", () => {
    const table = new Table();
    table.play(hit("thorn", 30));
    const { entries } = table.t.stacks.peek(DM.memberId, "undo")!;
    assert.equal(table.play({ t: "sys.restore", entries, from: "undo", scope: "play", correction: { label: "damage" }, deps: true }), "ok");
    assert.deepEqual(table.pat.dcs, [15]);
  });

  test("a change the top bar's Undo took back is not taken back again from its line", () => {
    const table = new Table();
    table.play(hit("hag", 7));
    const line = table.lastHit();
    table.undo();
    table.play(hit("hag", 7));
    assert.equal(table.takeBack(line), "it was already taken back", "the like hit that stands in its place keeps its HP");
    assert.deepEqual(table.dm.dcs, [10]);
    assert.equal(table.takeBack(table.lastHit()), "ok");
    assert.deepEqual(table.dm.dcs, []);
  });

  test("a check already passed stays answered through Undo and Redo", () => {
    const table = new Table();
    table.play(hit("thorn", 30));
    assert.equal(table.play(pass(table.pat.held[0]!), P1), "ok");
    assert.deepEqual(table.pat.dcs, []);
    table.undo();
    table.redo();
    assert.deepEqual(table.pat.dcs, []);
  });

  test("an answer on one page closes the check on the others, and its Undo opens it on them", () => {
    const table = new Table();
    table.play(hit("hag", 30));
    table.play(hit("hag", 7));
    assert.deepEqual([table.dm.dcs, table.away.dcs], [[15, 10], [15, 10]]);
    table.play(pass(table.dm.open[0]!.logId));
    assert.deepEqual([table.dm.dcs, table.away.dcs], [[10], [10]]);
    table.away.reload(table.t.state, "s2");
    assert.deepEqual(table.away.dcs, [10], "after a reload too");
    table.undo();
    assert.deepEqual([table.dm.dcs, table.away.dcs], [[15, 10], [15, 10]]);
    table.redo();
    assert.deepEqual([table.dm.dcs, table.away.dcs], [[10], [10]]);
    table.play(drop("hag"), DM2);
    assert.deepEqual([table.dm.dcs, table.away.dcs], [[], []], "a Failed ends what every check of hers asks about");
  });

  test("a page's own Passed takes its card off before the room answers", () => {
    for (const [who, page] of [["thorn", "pat"], ["hag", "dm"]] as const) {
      const table = new Table();
      table.play(hit(who, 30));
      const { view } = table[page];
      const mine = applyOp(view!, pass(table[page].held[0]!), table[page].who, env(99));
      assert.ok(mine.ok, mine.ok ? "" : mine.message);
      assert.deepEqual(openChecks(table[page].held, mine.state, mine.state.log, table[page].who), [], who);
    }
  });

  test("a check already failed keeps the damage from the top bar's Undo, and the HP Log's gives back the HP alone", () => {
    const table = new Table();
    table.play(hit("thorn", 30));
    table.play(drop("thorn"), P1);
    assert.match(table.undo(), /changed/);
    assert.equal(table.takeBack(table.lastHit()), "ok");
    const { actor: after } = table.t.state.characters.thorn!;
    assert.deepEqual([after.hp.cur + after.hp.temp, after.effects.length], [65, 0]);
    assert.deepEqual(table.pat.dcs, []);
  });

  for (const page of ["dm", "away"] as const) {
    test(`a new concentration is asked nothing for the old one's damage, on the DM's ${page === "dm" ? "own" : "other"} scene`, () => {
      const table = new Table();
      table.play(hit("hag", 30));
      table.play(drop("hag"));
      table.play(begin("hag", "next"));
      assert.deepEqual(table[page].dcs, []);
      table[page].reload(table.t.state, page === "dm" ? "s1" : "s2");
      assert.deepEqual(table[page].dcs, []);
      table.undo();
      table.undo();
      assert.deepEqual(table[page].dcs, [15], "and back on the old one it is asked again");
    });
  }

  test("of two concentrations one check asks for both, and stands until both ended", () => {
    const table = new Table();
    table.play(begin("hag", "Hex"));
    table.play(hit("hag", 30));
    table.play(drop("hag"));
    assert.deepEqual(table.dm.dcs, [15]);
    table.play(drop("hag", "Hex"));
    assert.deepEqual(table.dm.dcs, []);
  });

  test("of the same spell begun again on another device after the damage, only the first is asked for", () => {
    const table = new Table();
    table.play(hit("hag", 30));
    table.play(begin("hag", "again"));
    assert.deepEqual([table.dm.dcs, table.away.dcs], [[15], [15]]);
    table.play(drop("hag"));
    assert.deepEqual([table.dm.dcs, table.away.dcs], [[], []]);
    table.play(hit("hag", 24));
    assert.deepEqual([table.dm.dcs, table.away.dcs], [[12], [12]]);
  });

  test("a second concentration begun by mistake and taken off by hand leaves the first one's check", () => {
    const table = new Table();
    table.play(hit("hag", 30));
    table.play(begin("hag", "Hex"));
    table.play(drop("hag", "Hex"));
    assert.deepEqual([table.dm.dcs, table.away.dcs], [[15], [15]]);
  });

  test("a Previous that brings a concentration back asks for its check again", () => {
    const table = new Table();
    table.play({ t: "encounter.start", entries: [{ id: "h", tokenId: "hag", value: 9 }, { id: "t", tokenId: "thorn", value: 5 }] });
    table.play({ t: "actor.effect.add", target: target("hag"), effect: { id: "short", key: "concentrating", spell: "Hex", duration: { mode: "turnStart", of: { entryId: "t" } } } });
    table.play(drop("hag"));
    table.play(hit("hag", 30));
    table.play({ t: "encounter.next" });
    assert.deepEqual(table.dm.dcs, [15], "her own turn");
    table.play({ t: "encounter.next" });
    assert.deepEqual(table.dm.dcs, [], "it ran out");
    table.play({ t: "encounter.prev" });
    assert.deepEqual(table.dm.dcs, [15]);
  });

  test("the DM hiding a concentration takes its check from the player's page to the DM's, and showing it takes it back", () => {
    const table = new Table();
    table.play(hit("thorn", 30));
    table.play(hit("hag", 24));
    for (const who of ["thorn", "hag"] as const) table.play({ t: "actor.effect.update", target: target(who), effectId: "conc", patch: { hiddenFromPlayers: true } });
    assert.deepEqual([table.pat.dcs, table.dm.dcs], [[], [15, 12]]);
    table.play({ t: "actor.effect.update", target: target("thorn"), effectId: "conc", patch: { hiddenFromPlayers: false } });
    assert.deepEqual([table.pat.dcs, table.dm.dcs], [[15], [12]]);
  });

  test("a new concentration beside one the DM hid is asked nothing for the hidden one's damage", () => {
    const table = new Table();
    table.play(hit("thorn", 30));
    table.play({ t: "actor.effect.update", target: target("thorn"), effectId: "conc", patch: { hiddenFromPlayers: true } });
    table.play(begin("thorn", "next"));
    assert.deepEqual(table.pat.dcs, []);
  });
});

/*
 * A phone that slept reads many lines at once. Each step is one letter: h and H hit for 7 (DC 10) and 24 (DC 12), + heals
 * 4, u is Undo, r is Redo, and a bar is the phone waking.
 */
test("a phone that slept through hits and their Undo asks for the damage that stands when it wakes", () => {
  const cases: [string, number[]][] = [
    ["hu|", []],
    ["hHu|", [10]],
    ["hHuu|", []],
    ["h|Huu|", []],
    ["huh|", [10]],
    ["hHuur|", [10]],
    ["hHuurr|", [10, 12]],
    ["hH|uu|rr|", [10, 12]],
    ["hH|uu|rru|", [10]],
    ["hHuurru|", [10]],
    ["hHuurruu|", []],
    ["h|Hur|", [10, 12]],
    ["h+u|", [10]],
    ["h+uu|", []],
    ["huH|", [12]],
    ["hu|H|", [12]],
  ];
  for (const [steps, dcs] of cases) {
    const t = new UndoTable(start());
    const page = new Page(P1, t.state);
    for (const step of steps) {
      if (step === "|") page.look(t.state);
      else if (step === "u") assert.equal(t.undo(DM), "ok");
      else if (step === "r") assert.equal(t.redo(DM), "ok");
      else assert.equal(t.play(DM, step === "+" ? heal("thorn", 4) : hit("thorn", step === "h" ? 7 : 24)), "ok");
    }
    assert.deepEqual(page.dcs, dcs, steps);
  }
});

describe("a held check", () => {
  test("goes with its line, and one an Undo took back never asks again as its line leaves", () => {
    for (const undone of [false, true]) {
      const table = new Table();
      table.play(hit("thorn", 30));
      if (undone) table.undo();
      assert.deepEqual(table.pat.dcs, undone ? [] : [15]);
      const { log } = table.t.state;
      table.pat.look({ ...table.t.state, log: log.filter((line) => line.data?.type !== "concentration") });
      assert.deepEqual([table.pat.held, table.pat.dcs], [[], []]);
    }
  });

  for (const [who, give] of [
    ["thorn", (...ownerIds: string[]): ClientOp => ({ t: "character.update", characterId: "thorn", patch: { ownerIds } })],
    ["hag", (...ownerIds: string[]): ClientOp => ({ t: "token.update", tokenId: "hag", patch: { ownerIds } })],
  ] as const) test(`of ${who} follows whoever has the creature, taken from its player and given back`, () => {
    const table = new Table();
    table.play(give("p1"));
    table.play(hit(who, 30));
    const asked = () => [table.pat.dcs, table.dm.dcs, table.away.dcs];
    assert.deepEqual(asked(), [[15], [], []]);
    table.play(give());
    assert.deepEqual(asked(), [[], [15], [15]], "taken away");
    table.away.reload(table.t.state, "s2");
    table.dm.reload(table.t.state);
    assert.deepEqual(asked(), [[], [15], [15]], "after a reload too");
    table.play(give("p1"));
    assert.deepEqual(asked(), [[15], [], []], "given back");
    table.play(give());
    table.play(pass(table.dm.open[0]!.logId));
    table.play(give("p1"));
    assert.deepEqual(asked(), [[], [], []], "an answer stands for whoever has it next");
  });

  test("of a character hurt where the table can't see it stays with the DM as a player gets the character, whose Log has no line of it", () => {
    const state = start();
    state.characters.korvath = character("korvath", { ownerIds: [], actor: actor({ hp: hp(60), effects: holds() }) });
    state.tokens.korvath = token("korvath", { kind: "npc", visibility: "dm", actor: { ref: "korvath" }, x: 7, y: 7 });
    const table = new Table(state);
    table.play({ t: "actor.hp", target: { tokenId: "korvath" }, change: { kind: "damage", amount: 30 } });
    assert.deepEqual(table.dm.dcs, [15]);
    table.play({ t: "character.update", characterId: "korvath", patch: { ownerIds: ["p1"] } });
    assert.ok(!table.pat.view!.log.some((line) => line.data?.type === "concentration"));
    assert.deepEqual([table.pat.dcs, table.dm.dcs, table.away.dcs], [[], [15], [15]]);
  });

  test("of a hidden creature lent to somebody else through the Undo stays undone when it is lent back", () => {
    const table = new Table();
    const lend = (...ownerIds: string[]) => table.play({ t: "token.update", tokenId: "owl", patch: { ownerIds } });
    table.play({ t: "token.create", token: token("owl", { visibility: "dm", ownerIds: ["p1"], actor: { inline: actor({ hp: hp(60), effects: holds() }) }, x: 7, y: 7 }) } as unknown as ClientOp);
    table.play({ t: "actor.hp", target: { tokenId: "owl" }, change: { kind: "damage", amount: 30 } });
    assert.deepEqual(table.pat.dcs, [15]);
    assert.equal(lend("p2"), "ok");
    assert.deepEqual([table.pat.held, table.pat.dcs], [[], []]);
    assert.deepEqual([table.dm.dcs, table.away.dcs], [[15], [15]], "its new player never got the line, so the DM is asked");
    assert.equal(table.takeBack(table.lastHit()), "ok");
    assert.equal(lend("p1"), "ok");
    assert.ok(table.pat.view!.log.some((line) => line.data?.type === "concentration"), "her line is back");
    assert.deepEqual(table.pat.dcs, []);
  });

  test("of a hidden creature stays undone once the DM's own lines have left the Log", () => {
    const table = new Table();
    table.play({ t: "token.create", token: token("owl", { visibility: "dm", ownerIds: ["p1"], actor: { inline: actor({ hp: hp(60), effects: holds() }) }, x: 7, y: 7 }) } as unknown as ClientOp);
    table.play({ t: "token.create", token: token("bat", { visibility: "dm", actor: { inline: actor({ hp: hp(60) }) }, x: 8, y: 8 }) } as unknown as ClientOp);
    table.play({ t: "actor.hp", target: { tokenId: "owl" }, change: { kind: "damage", amount: 30 } });
    assert.equal(table.undo(), "ok");
    for (let i = 0; i < LIMITS.dmLogLines; i++) table.play({ t: "actor.hp", target: { tokenId: "bat" }, change: { kind: i % 2 === 0 ? "damage" : "heal", amount: 1 } });
    assert.ok(!table.dm.view!.log.some((line) => line.data?.type === "concentration"), "the DM's line is gone");
    assert.ok(table.pat.view!.log.some((line) => line.data?.type === "concentration"), "and the player's is not");
    assert.deepEqual(table.pat.dcs, []);
  });

  test("whose concentration ended before the page saw it comes back with the Undo of that end", () => {
    const t = new UndoTable(start());
    const page = new Page(P1, t.state);
    t.play(DM, hit("thorn", 30));
    t.play(DM, drop("thorn"));
    page.look(t.state);
    assert.deepEqual(page.dcs, []);
    t.undo(DM);
    page.look(t.state);
    assert.deepEqual(page.dcs, [15]);
  });
});

/*
 * Random play: hits, falls to 0 HP, heals, temporary HP, moves, a
 * concentration dropped and another begun, in every other run two at once,
 * Passed on any page that asks, a creature given to the player or taken from
 * them by the other DM, Undo, Redo and the HP Log's Undo, by the DM and the
 * player, with reloads. The owl is one the table can't see. The room itself
 * says which checks are due: those of a hit no Undo holds taken back, not
 * passed by an answer that stands, on a creature that still has a
 * concentration the hit found. After every step the player's page asks for
 * those of the creatures they have now, where their Log holds the line, and
 * both DMs' pages for the rest.
 */
test("through random play each page asks for the checks that stand and no other", () => {
  let most = 0;
  const seen = { undone: 0, redone: 0, back: 0, fell: 0, passed: 0, unpassed: 0, given: 0, taken: 0, kept: 0 };
  for (let seed = 1; seed <= 300; seed++) {
    const r = rng(seed);
    const several = seed % 2 === 0;
    const table = new Table();
    const { t } = table;
    table.play({ t: "token.create", token: token("owl", { visibility: "dm", actor: { inline: actor({ hp: hp(60), effects: holds() }) }, x: 7, y: 7 }) } as unknown as ClientOp, DM2);
    const actorOf = (who: Who): Actor => (who === "thorn" ? t.state.characters.thorn!.actor : (t.state.tokens[who]!.actor as { inline: Actor }).inline);
    const ownersOf = (who: Who) => (who === "thorn" ? t.state.characters.thorn! : t.state.tokens[who]!).ownerIds;
    /** The check of one hit on one creature, which has a line of its own for each reader where the table can't see it. */
    const checkOf = ({ id, data }: LogEntry): { key: string; who: Who } | null => {
      if (data?.type !== "concentration" || data.ended) return null;
      const about = data.characterId === "thorn" ? "thorn" : (data.tokenId as Who);
      return { key: `${lineNumber(id)} ${about}`, who: about };
    };
    /** The op that last passed each check. */
    const passes = new Map<string, number>();
    const on = (who: Who) => actorOf(who).effects.filter((e) => e.key === "concentrating").map((e) => e.id);
    /** The concentration each hit found, and the ops an Undo holds taken back. */
    const found = new Map<number, string[]>();
    const gone = new Set<number>();
    const undo: number[] = [];
    const redo: number[] = [];
    const steps: string[] = [];
    for (let i = 0; i < 40; i++) {
      const who = pick(r, ["thorn", "hag", "owl"] as const);
      const roll = r();
      const asking = [table.pat, table.dm, table.away].filter((page) => page.open.length > 0);
      if (asking.length > 0 && chance(r, 0.12)) {
        const page = pick(r, asking);
        const check = pick(r, page.open).logId;
        const answer = table.play(pass(check), page.who);
        steps.push(`${t.seq} ${page.who.memberId} passes ${check} ${answer}`);
        assert.equal(answer, "ok", steps.join("\n"));
        passes.set(checkOf(t.state.log.find((line) => line.id === check)!)!.key, t.seq);
        seen.passed++;
        if (page.who === DM) {
          undo.push(t.seq);
          redo.length = 0;
        }
      } else if (chance(r, 0.1)) {
        const ownerIds = ownersOf(who).includes("p1") ? [] : ["p1"];
        const answer = table.play(who === "thorn" ? { t: "character.update", characterId: who, patch: { ownerIds } } : { t: "token.update", tokenId: who, patch: { ownerIds } }, DM2);
        steps.push(`${t.seq} ${who} to ${ownerIds} ${answer}`);
        assert.equal(answer, "ok");
        seen[ownerIds.length > 0 ? "given" : "taken"]++;
      } else if (roll < 0.35) {
        const back = roll < 0.22;
        const [from, to] = back ? [undo, redo] : [redo, undo];
        const answer = back ? table.undo() : table.redo();
        steps.push(`${back ? "undo" : "redo"} ${answer}`);
        const op = from.pop();
        if (op !== undefined && answer === "ok") {
          to.push(op);
          if (back) gone.add(op);
          else gone.delete(op);
          if (found.has(op)) seen[back ? "undone" : "redone"]++;
          else if (back && [...passes.values()].includes(op)) seen.unpassed++;
        }
      } else if (roll < 0.45) {
        const lines = t.state.log.filter((line) => line.data?.type === "hp" && !line.data.back);
        if (lines.length === 0) continue;
        const line = chance(r, 0.7) ? lines.at(-1)! : pick(r, lines);
        const answer = table.takeBack(line.id);
        steps.push(`take back ${line.id} ${answer}`);
        if (answer !== "ok") continue;
        gone.add(lineNumber(line.id));
        seen.back++;
      } else {
        const by = ownersOf(who).includes("p1") && chance(r, 0.3) ? P1 : DM;
        const now = on(who);
        const op: ClientOp =
          roll < 0.75 ? hit(who, chance(r, 0.15) ? 80 : int(r, 1, 30))
          : roll < 0.83 ? heal(who, int(r, 1, 40))
          : roll < 0.88 ? { t: "actor.hp", target: target(who), change: { kind: "temp", amount: int(r, 1, 12) } }
          : roll < 0.94 ? (now.length > (several ? int(r, 0, 1) : 0) ? drop(who, pick(r, now)) : begin(who, `c${i}`))
          : { t: "token.move", tokenId: who, x: int(r, 0, 9), y: int(r, 0, 9) };
        const depth = t.stacks.depth(DM.memberId).undo;
        const answer = table.play(op, by);
        steps.push(`${t.seq} ${by.memberId} ${JSON.stringify(op)} ${answer}`);
        if (answer !== "ok") continue;
        if (op.t === "actor.hp" && op.change.kind === "damage") {
          found.set(t.seq, now);
          if (now.length > 0 && on(who).length === 0) seen.fell++;
        }
        if (by === DM && t.stacks.depth(DM.memberId).undo > depth) {
          undo.push(t.seq);
          redo.length = 0;
        }
      }
      if (chance(r, 0.1)) {
        table.pat.reload(t.state);
        table.dm.reload(t.state);
        table.away.reload(t.state, "s2");
      }
      const theirs: string[] = [];
      const rest: string[] = [];
      const read = new Set(table.pat.view!.log.map((line) => checkOf(line)?.key));
      for (const line of t.state.log) {
        const check = checkOf(line);
        if (!check || line.copyOf !== undefined) continue;
        const op = lineNumber(line.id);
        const answer = passes.get(check.key);
        if (gone.has(op) || (answer !== undefined && !gone.has(answer)) || !found.get(op)!.some((id) => on(check.who).includes(id))) continue;
        const hers = ownersOf(check.who).includes("p1");
        if (hers && !read.has(check.key)) seen.kept++;
        (hers && read.has(check.key) ? theirs : rest).push(check.key);
      }
      for (const who of ["thorn", "hag", "owl"] as const) most = Math.max(most, on(who).length);
      for (const [page, due] of [[table.pat, theirs], [table.dm, rest], [table.away, rest]] as const) {
        const asked = page.open.map(({ logId }) => checkOf(page.view!.log.find((line) => line.id === logId)!)!.key);
        assert.deepEqual(asked, due, `seed ${seed}, ${page.who.memberId}:\n${steps.join("\n")}`);
      }
    }
  }
  assert.ok(seen.undone > 200 && seen.redone > 100 && seen.back > 100 && seen.fell > 100 && seen.passed > 200 && seen.unpassed > 50 && seen.given > 100 && seen.taken > 100 && seen.kept > 50 && most === 2, JSON.stringify({ ...seen, most }));
});

/*
 * From change format 80 a check's line says whether it waits for its reader, so a page needs no memory of it
 * (docs/design/design-v1-two-at-once.md 4).
 */
describe("a page opened later", () => {
  const ids = (page: Page) => page.open.map((check) => check.logId);

  test("asks exactly the saves that a page open all along asks, whatever became of them and their creatures", () => {
    const players: Viewer[] = ["p1", "p2", "p3"].map((memberId) => ({ memberId, role: "player" }));
    let asked = 0;
    for (let seed = 1; seed <= Number(process.env.MODEL_SEEDS ?? 120); seed++) {
      const r = rng(seed);
      const t = new ChecksTable();
      // A player's page follows the players' scene, and each DM's stays on its own.
      const scene = (at: number) => (at < 2 ? ["s1", "s2"][at]! : (t.state.meta.playerSceneId ?? "s1"));
      const pages = [DM, DM2, ...players].map((who) => new Page(who, t.state));
      for (let i = 0; i < 24; i++) {
        if (!t.step(r)) continue;
        for (const [at, page] of pages.entries()) {
          // A player made a DM reads the room as one, and so does a page opened then.
          page.who = { ...page.who, role: t.state.members[page.who.memberId]?.kind === "player" ? "player" : "dm" };
          page.look(t.state, page.who.role === "dm" && at > 1 ? "s1" : scene(at));
          const later = new Page(page.who, t.state);
          later.held = [];
          later.view = page.view;
          assert.deepEqual(ids(page), ids(later), `seed ${seed}, page ${at}: ${t.ops.join(" ")}`);
          asked += ids(later).length;
        }
      }
    }
    assert.ok(asked > 1_000, `${asked}`);
  });

  test("asks the new owner of a creature hit before it was theirs, and nobody what was passed, undone or asked before the update", () => {
    const table = new Table();
    table.play(hit("hag", 30));
    table.play(hit("hag", 7));
    table.play({ t: "token.update", tokenId: "hag", patch: { ownerIds: ["p1"] } });
    const fresh = (who: Viewer, state = table.t.state) => {
      const page = new Page(who, state);
      page.held = [];
      return page;
    };
    assert.deepEqual([fresh(P1).dcs, fresh(DM).dcs], [[0, 0], []], "the DC tells half the damage, which they did not read");
    table.play({ t: "token.update", tokenId: "hag", patch: { ownerIds: [] } });
    assert.deepEqual([fresh(P1).dcs, fresh(DM).dcs], [[], [15, 10]]);
    table.play(pass(fresh(DM).open[0]!.logId));
    assert.deepEqual(fresh(DM).dcs, [10]);
    table.undo();
    assert.deepEqual(fresh(DM).dcs, [15, 10]);
    const old = structuredClone(table.t.state);
    for (const line of old.log) if (line.parts?.check) delete line.parts.check.marked;
    assert.deepEqual(fresh(DM, old).dcs, []);
  });

  test("asks nothing of a line that is only this page's own guess so far", () => {
    const table = new Table();
    table.play(hit("hag", 30));
    const { view } = table.dm;
    const line = lineNumber(table.dm.open[0]!.logId);
    assert.equal(openChecks([], view!, view!.log, DM, line - 1).length, 0);
    assert.equal(openChecks([], view!, view!.log, DM, line).length, 1);
  });
});
