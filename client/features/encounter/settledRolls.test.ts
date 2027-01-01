import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { UndoTable } from "#server/rooms/undoTesting.ts";
import type { LogEntry, RoomState, Viewer } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { pendingSaves } from "#shared/rules/saveEnds.ts";
import { actor, chance, character, diceLine, DM, effect, int, P1, pick, rng, room, token } from "#shared/testutil.ts";
import { concentrationCheck, openChecks } from "./logic.ts";
import { checkAnswered, settledRows, writesTo, type CardUp } from "./saveCards.ts";

/*
 * Which save cards let go of their roll: each one whose save was answered,
 * wherever and however, also where an Undo took the answer back before this
 * page saw either (SVT-11).
 */

const { createElement } = await import("react");
const { live } = await import("../../components/testing/live.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { optionSlot, remembered } = await import("../dice/optionState.ts");
const { receiptsSlot } = await import("../dice/useReceipt.ts");
const { useActOnce } = await import("../dice/useRollOption.ts");
const { useCardRoll, useSettledCardRolls } = await import("./CardRoll.tsx");

const card = (row: string, over: Partial<CardUp> = {}): CardUp => ({ row, look: 1, ...over });

test("a save card's row settles as its card goes, and not by the DM's look at another scene", () => {
  const goblin = card("t:gob|saveEnds:5:0", { writes: 4 });
  const bree = card("c:bree|saveEnds:6:0", { writes: 9 });
  const check = card("concentration|7:0", { answered: 0 });
  const here = { gob: token("gob") };
  assert.deepEqual(settledRows([goblin, bree, check], [goblin, bree, check], here), { settled: [], up: [goblin, bree, check] });
  assert.deepEqual(settledRows([goblin, bree, check], [], here), { settled: [goblin.row, bree.row, check.row], up: [] }, "each was answered");
  assert.deepEqual(settledRows([goblin], [{ ...goblin, writes: 6 }], here).settled, [], "one op that this page saw can write a creature twice, as a group save's damage and condition do");
  const away = settledRows([goblin, bree, check], [bree, check], {});
  assert.deepEqual(away, { settled: [], up: [bree, check, goblin] }, "the goblin's scene is off screen, and its save waits");
  const later = { ...goblin, look: 3 };
  assert.deepEqual(settledRows(away.up, [later, bree, check], here).settled, [], "back on its scene the card has its roll");
  assert.deepEqual(settledRows(away.up, [bree, check], here).settled, [goblin.row], "answered elsewhere meanwhile, it is let go as the DM comes back");
  assert.deepEqual(settledRows(away.up, [{ ...later, writes: 6 }, bree, check], here).settled, [goblin.row], "answered and undone there, too");
});

const conc = () => effect("conc", { key: "concentrating", spell: "Bless" });
const fear = () => effect("fear", { key: "frightened", save: { ability: "wis", dc: 15 }, due: { id: "0:9", state: "pending" } });
const legendary = { actionsMax: 0, actionsUsed: 0, resistMax: 3, resistUsed: 0 };
const hag = { tokenId: "hag" };
const start = () =>
  room({
    characters: { thorn: character("thorn", { name: "Thorn", ownerIds: ["p1"], actor: actor({ hp: { cur: 60, max: 60, temp: 0 }, effects: [conc()] }) }) },
    tokens: { hag: token("hag", { kind: "monster", actor: { inline: actor({ hp: { cur: 60, max: 60, temp: 0 }, effects: [conc(), fear()], legendary }) } }), thorn: token("thorn", { kind: "pc", actor: { ref: "thorn" }, x: 9 }) },
  });
const hit = (tokenId: string): ClientOp => ({ t: "actor.hp", target: { tokenId }, change: { kind: "damage", amount: 2 } });
const SAVE_ROW = "t:hag|saveEnds:0:9";

/** One open page's cards and the rolls it sent from them. It looks at the room after each step while it is there, and once on its way back. */
class Page {
  rolls = new Map<string, number>();
  up: CardUp[] = [];
  held: string[] = [];
  view!: RoomState;
  look = 1;
  settled: string[] = [];
  who: Viewer;
  constructor(who: Viewer, state: RoomState) {
    this.who = who;
    this.see(state);
  }
  see(state: RoomState, back = false): void {
    if (back) this.look++;
    this.view = projectState(state, this.who, { sceneId: "s1" }) as unknown as RoomState;
    this.held = this.view.log.flatMap((line) => concentrationCheck(line)?.logId ?? []);
    const checks = openChecks(this.held, this.view, this.view.log, this.who).map((p) => ({ row: `concentration|${p.logId}`, look: this.look, answered: checkAnswered(this.view.log, p) }));
    const saves = this.who.role === "dm" ? pendingSaves(this.view).map((p) => ({ row: SAVE_ROW, look: this.look, writes: writesTo(this.view, p.target) })) : [];
    const next = settledRows(this.up, [...checks, ...saves], this.view.tokens);
    this.up = next.up;
    this.settled = next.settled;
    for (const row of next.settled) this.rolls.delete(row);
  }
}

test("whatever the room did while a page was away, no card keeps a roll from before an answer, and no card lets one go for nothing", () => {
  const seen = { kept: 0, again: 0, dropped: 0, often: 0 };
  for (let seed = 1; seed <= 1200; seed++) {
    const r = rng(seed);
    const t = new UndoTable(start());
    const page = new Page(DM, t.state);
    let away = false;
    /** The room seq of the last answer to each row's save, and the creature's writes as the page last saw them. */
    const answers = new Map<string, number>();
    for (let i = 0; i < 30; i++) {
      const check = page.held.findLast((id) => openChecks([id], t.state, t.state.log, DM).length > 0);
      const answer = (row: string, op: ClientOp) => {
        if (t.play({ memberId: "dm2", role: "dm" }, op) !== "ok") return;
        // A concentration that ended takes every check of it along.
        const rows = op.t === "actor.effect.remove" && op.check !== undefined ? page.held.map((id) => `concentration|${id}`) : [row];
        for (const settled of rows) answers.set(settled, t.seq);
      };
      // Away, the other device is the one at work.
      const step = away ? pick(r, ["hit", "move", "save", "check", "undo", "undo", "redo", "back"] as const) : pick(r, ["roll", "roll", "roll", "hit", "move", "save", "check", "undo", "undo", "redo", "away", "away"] as const);
      const was = new Map(page.rolls);
      const writes = writesTo(page.view, hag);
      if (step === "roll" && !away && page.up.length > 0) page.rolls.set(pick(r, page.up).row, t.seq);
      else if (step === "hit") t.play(DM, hit("hag"));
      else if (step === "move") t.play(DM, { t: "token.move", tokenId: "hag", x: int(r, 0, 9), y: int(r, 0, 9) } as ClientOp);
      else if (step === "save") {
        answer(SAVE_ROW, pick(r, [
          { t: "actor.saveDue", target: hag, effectId: "fear", due: "0:9", state: pick(r, ["resolved", "dismissed"] as const) },
          { t: "actor.effect.remove", target: hag, effectId: "fear" },
          { t: "actor.outcome", plan: `p${seed}-${i}`, targets: [{ target: hag, resist: true, remove: ["fear"] }] },
        ] satisfies ClientOp[]));
      } else if (step === "check" && check) {
        answer(`concentration|${check}`, pick(r, [
          { t: "actor.checkPass", check },
          { t: "actor.effect.remove", target: hag, effectId: "conc", check },
          { t: "actor.outcome", plan: `c${seed}-${i}`, check, targets: [{ target: hag, resist: true }] },
        ] satisfies ClientOp[]));
      } else if (step === "undo") t.undo({ memberId: pick(r, ["dm2", "dm2", DM.memberId]), role: "dm" });
      else if (step === "redo") t.redo({ memberId: pick(r, ["dm2", DM.memberId]), role: "dm" });
      else if (step === "away") away = true;
      else if (step === "back" && away) {
        away = false;
        page.see(t.state, true);
      }
      if (!away && step !== "back") page.see(t.state);
      if (away) continue;
      for (const { row } of page.up) {
        const sent = was.get(row);
        if (sent === undefined) continue;
        const answered = (answers.get(row) ?? 0) > sent;
        if (answered) {
          assert.ok(!page.rolls.has(row) || step === "roll", `seed ${seed}, step ${i}: ${row} keeps a roll from before its answer`);
          seen.again++;
        } else if (page.rolls.has(row)) seen.kept++;
        else {
          assert.ok(step === "back" && row === SAVE_ROW && writesTo(page.view, hag) - writes >= 2, `seed ${seed}, step ${i}: ${row} let its roll go for nothing`);
          seen.often++;
        }
      }
      seen.dropped += page.settled.length;
    }
  }
  assert.ok(seen.again > 50 && seen.kept > 1000 && seen.dropped > 500 && seen.often > 20, JSON.stringify(seen));
});

test("a player's card lets go of its roll where Failed and its Undo came while the page was away", () => {
  const t = new UndoTable(start());
  t.play(DM, hit("thorn"));
  const page = new Page(P1, t.state);
  const [{ row }] = page.up as [CardUp];
  page.rolls.set(row, t.seq);
  page.see(t.state, true);
  assert.ok(page.rolls.has(row), "a look with nothing done keeps it");
  const check = row.split("|")[1]!;
  assert.equal(t.play(DM, { t: "actor.effect.remove", target: { characterId: "thorn" }, effectId: "conc", check }), "ok");
  assert.equal(t.undo(DM), "ok");
  page.see(t.state, true);
  assert.deepEqual([page.up.map((up) => up.row), page.rolls.size], [[row], 0]);
});

describe("a card's own roll that lands with the look that settles the card", () => {
  const ROW = "t:hag|saveEnds:0:9";
  const LINE = diceLine("3:0", "roll", [{ formula: "1d20", faces: [17], total: 17, label: "Wisdom save" }]) as LogEntry;
  /** The page offline as its roll is on its way, then back: the creature written `writes` times meanwhile. */
  function back(writes: number) {
    const view = { ...start(), log: [] as LogEntry[] };
    const store = createStore(() => ({ view, snapshots: 1, you: DM, roomId: "r1", sceneId: "s1", connection: "open", local: { selectedIds: [], multi: false } }));
    const scope = new RoomScope();
    const options = scope.get(optionSlot);
    const tracker = scope.get(receiptsSlot);
    tracker.env = { lookup: async () => ({ parts: [] }), log: () => store.getState().view.log };
    const acted: number[] = [];
    function Card() {
      const own = useCardRoll(ROW);
      useActOnce(own.tag, own.rolls, ([roll]) => acted.push(roll!.total));
      return null;
    }
    function Cards(props: { writes: number }) {
      useSettledCardRolls([{ row: ROW, writes: props.writes }], view.tokens);
      return createElement(Card);
    }
    const page = (n: number) => createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, assets: {} as never, children: createElement(RoomScopeProvider, { scope, children: createElement(Cards, { writes: n }) }) });
    const drawn = live(page(4));
    drawn.settled(() => {
      tracker.sending("roll", 0);
      options.setState((s) => remembered(s, ROW, "roll", 2));
    });
    drawn.settled(() => {
      store.setState({ snapshots: 2, view: { ...view, log: [LINE] } });
      tracker.answer("roll", 0, "unknown", undefined, "snapshot");
      drawn.show(page(4 + writes));
    });
    const tag = options.getState().tags[ROW];
    drawn.unmount();
    return { acted, tag };
  }

  test("answers nothing where the save was answered and undone meanwhile, and the card asks anew", () => {
    assert.deepEqual(back(2), { acted: [], tag: undefined });
  });

  test("answers as ever where nothing happened to the creature, or one thing did", () => {
    assert.deepEqual(back(0), { acted: [17], tag: "roll" });
    assert.deepEqual(back(1), { acted: [17], tag: "roll" });
  });
});
