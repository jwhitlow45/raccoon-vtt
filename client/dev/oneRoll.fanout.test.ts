import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { hpHolder, landings } from "#shared/landings.ts";
import type { LogEntry, Token, Viewer } from "#shared/model.ts";
import { diceOf, joined, LATE, oneRollTable, play, randomScript, say } from "#shared/oneRollTestutil.ts";
import { PREVIEW_IDS, type Op } from "#shared/protocol.ts";
import { hpLinesOf, SourceTable } from "#shared/sourceTestutil.ts";
import { DM, P1, P2, rng } from "#shared/testutil.ts";
import { fresh, LocalPage, LocalView, publish, same, ServerPage } from "./fanoutPages.testutil.ts";

/**
 * An open page holds what a page opened now would, after every batch, for
 * the roll an HP line names too (docs/design/design-v1-one-roll-once.md 1.2):
 * in the server's fan-out, batch by batch, and in the development server's,
 * op by op.
 */

/** A DM's views as Morgan's player, the party and the TV. The last two are nobody on the roster, who reads no line. */
const PREVIEWS: Viewer[] = [P1.memberId, ...Object.values(PREVIEW_IDS)].map((memberId) => ({ memberId, role: "player" }));

test("a landing names its creature as the page's chips, HP entries and save rows name theirs, in a disguise too", () => {
  const t = new SourceTable(oneRollTable());
  t.apply({ t: "token.update", tokenId: "thistle", patch: { nameHidden: true } } as Op);
  const roll = t.roll(DM, "all", diceOf("sk1"));
  const ids = ["g1", "morgan", "thistle", "thistle2"];
  for (const tokenId of ids) t.hp(DM, { tokenId }, { kind: "damage", amount: 1 }, roll);
  for (const who of [DM, P1, P2]) {
    const view = fresh(t.state, who);
    const line = view.log.find((l) => l.id === roll)!.data;
    assert.ok(line?.type === "dice" && line.batch);
    assert.deepEqual(landings(view, line.batch).map((l) => l.creature), ids.map((id) => hpHolder(view.tokens[id] as Token)), who.memberId);
  }
});

describe("what an open page was sent is what a page opened now holds", () => {
  test("random shows, hides, disguises and hits, batch by batch and op by op", () => {
    const r = rng(4079);
    let resent = 0;
    for (let i = 0; i < 250; i++) {
      const played = play(randomScript(r));
      const start = joined(played.start);
      const views = PREVIEWS.map((who) => new ServerPage(start, who, DM.memberId));
      const pages = [...[DM, P1, P2, LATE].map((who) => new ServerPage(start, who)), ...views];
      for (const batch of played.batches) {
        const withLate = { ...batch, before: joined(batch.before), after: joined(batch.after) };
        publish(pages, withLate);
        for (const page of pages) same(page.held, withLate.after, page.who, `after a batch of ${say(played.script)}`);
      }
      const hitIds = new Set(played.state.log.filter((l) => played.hits.some((h) => l.id === h.id || l.copyOf === h.id)).map((l) => `log:${l.id}`));
      if (pages[1]!.sent.filter((keys) => keys.some((k) => hitIds.has(k))).length > 1) resent++;
      for (const view of views.slice(1)) assert.deepEqual([view.held.log, view.sent.flat().filter((key) => key.startsWith("log:"))], [[], []], `${view.who.memberId} is sent no line`);
      for (const who of [DM, P1, P2]) {
        const page = new LocalPage(played.start, who);
        const locals = who === DM ? PREVIEWS.map((as) => new LocalView(page.server, as)) : [];
        for (const step of played.ops) {
          page.hear(step);
          same(page.held, page.server.state, who, `after ${step.op.t} of ${say(played.script)}`);
          for (const view of locals) same(view.held, page.server.state, view.who, `previewed, after ${step.op.t} of ${say(played.script)}`);
        }
      }
    }
    assert.ok(resent > 10, `${resent} rooms sent a hit again`);
  });

  /** One op on a table and the same op on the pages of both servers, each page then compared with a fresh one. */
  class Both {
    readonly t = new SourceTable(oneRollTable());
    pages: ServerPage[] = [];
    locals: [Viewer, LocalPage][] = [];
    open(): void {
      this.pages = [DM, P1, P2].map((who) => new ServerPage(this.t.state, who));
      this.locals = [DM, P1, P2].map((who) => [who, new LocalPage(this.t.state, who)]);
    }
    do(op: Op, who: Viewer = DM): LogEntry[] {
      const before = this.t.state;
      const applied = this.t.apply(op, who);
      publish(this.pages, { before, after: this.t.state, touched: applied.touched, global: applied.global });
      for (const page of this.pages) same(page.held, this.t.state, page.who, op.t);
      for (const [viewer, page] of this.locals) {
        page.hear({ op, who });
        same(page.held, page.server.state, viewer, `${op.t}, on the development server`);
      }
      return applied.log;
    }
    roll(hit: LogEntry, who: number): string | undefined {
      const data = this.pages[who]!.held.log.find((l) => l.id === hit.id)?.data;
      return data?.type === "hp" ? data.batch : undefined;
    }
  }

  test("whispers move one player's live log past the roll and not past its hit: the hit is sent again without it, to them alone", () => {
    const b = new Both();
    const roll = b.t.roll(DM, "all", [{ formula: "1d8", creature: { tokenId: "sk1" } }]);
    b.open();
    b.do({ t: "log.whisper", to: ["p1"], text: "w" } as Op);
    const hit = hpLinesOf(b.do({ t: "actor.hp", target: { tokenId: "g1" }, change: { kind: "damage", amount: 1 }, roll } as Op))[0]!;
    assert.deepEqual([b.roll(hit, 1), b.roll(hit, 2)].map((x) => x !== undefined), [true, true]);
    // Each whisper after the first 50 drops the oldest, and the live log starts at the oldest they hold.
    for (let i = 0; i < 49 && b.roll(hit, 1) !== undefined; i++) b.do({ t: "log.whisper", to: ["p1"], text: `w${i}` } as Op);
    for (let i = 0; i < 2 && b.roll(hit, 1) !== undefined; i++) b.do({ t: "log.whisper", to: ["p1"], text: `x${i}` } as Op);
    assert.equal(b.pages[1]!.held.log.some((l) => l.id === roll), false, "the roll left p1's live log");
    assert.ok(b.pages[1]!.held.log.some((l) => l.id === hit.id), "and the hit did not");
    assert.equal(b.roll(hit, 1), undefined);
    assert.notEqual(b.roll(hit, 2), undefined);
    assert.ok(b.pages[1]!.sent.at(-1)!.includes(`log:${hit.id}`));
    assert.deepEqual(b.pages[2]!.sent.at(-1), [], "nobody else hears of it");
  });

  test("two tokens of one character, the die naming one and the save the other: the first one's disguise goes on and off", () => {
    const b = new Both();
    const roll = b.t.roll(P2, "all", [{ formula: "1d8", creature: { tokenId: "thistle2" } }]);
    const hit = hpLinesOf(b.t.apply({ t: "actor.outcome", plan: "p", origin: { tokenId: "thistle" }, roll, targets: [{ target: { tokenId: "morgan" }, amount: 1 }] } as Op).log)[0]!;
    b.open();
    const told = [b.roll(hit, 1) !== undefined];
    for (const nameHidden of [true, false]) {
      b.do({ t: "token.update", tokenId: "thistle2", patch: { nameHidden } } as Op);
      told.push(b.roll(hit, 1) !== undefined);
    }
    assert.deepEqual(told, [true, false, true]);
  });

  test("a later part of a split roll brings the first die by someone the hit names", () => {
    const b = new Both();
    const batch = "B0000000000split";
    const roll = b.t.roll(P2, "all", [{ formula: "1d8" }], { batch });
    const hit = hpLinesOf(b.t.apply({ t: "actor.outcome", plan: "p", origin: { tokenId: "thistle" }, roll, targets: [{ target: { tokenId: "morgan" }, amount: 1 }] } as Op).log)[0]!;
    b.open();
    assert.equal(b.roll(hit, 1), undefined);
    b.do({ t: "sys.dice", asked: { t: "dice.roll", tag: "t", to: "all", rolls: [{ formula: "1d8", creature: { characterId: "thistle-c" } }], part: 1 }, batch, results: [{ formula: "1d8", faces: [4], total: 4 }] } as Op, P2);
    assert.equal(b.roll(hit, 1), batch);
  });

  test("a full log drops the roll and keeps its hit", () => {
    const b = new Both();
    const roll = b.t.roll(DM, "all", [{ formula: "1d8", creature: { tokenId: "sk1" } }]);
    const hit = hpLinesOf(b.t.apply({ t: "actor.hp", target: { tokenId: "g1" }, change: { kind: "damage", amount: 1 }, roll } as Op).log)[0]!;
    for (let i = 0; i < 197; i++) b.t.apply({ t: "log.chat", text: `c${i}` } as Op);
    b.open();
    assert.notEqual(b.roll(hit, 1), undefined);
    for (let i = 0; i < 2; i++) b.do({ t: "log.chat", text: `d${i}` } as Op);
    assert.equal(b.pages[1]!.held.log.some((l) => l.id === roll), false);
    assert.ok(b.pages[1]!.held.log.some((l) => l.id === hit.id));
    assert.equal(b.roll(hit, 1), undefined);
    assert.notEqual(b.roll(hit, 0), undefined, "the DM's line keeps it");
  });
});
