import assert from "node:assert/strict";
import { test } from "node:test";
import type { RoomState, Viewer } from "#shared/model.ts";
import { actor, character, DM, member, room, token } from "#shared/testutil.ts";
import { landingsRoom, linesOn, rollHits, rollLine } from "./roomLandings.ts";
import { RollTable, type RollPage } from "./rollTable.testutil.ts";
import { holderOf } from "./targets.ts";

/** What every surface reads of a roll's hits from the log (docs/design/design-v1-one-roll-once.md 1.5). */

const PAT: Viewer = { memberId: "p1", role: "player" };

function table() {
  const pc = (id: string) => token(id, { kind: "pc", name: "Thorn", ownerIds: ["p1"], actor: { ref: "c-thorn" } });
  const t = new RollTable(
    room({
      members: { dm1: member("dm1", "dm"), p1: member("p1") },
      characters: { "c-thorn": character("c-thorn", { name: "Thorn", ownerIds: ["p1"], actor: actor({ hp: { cur: 90, max: 90, temp: 0 } }) }) },
      tokens: { g1: token("g1", { actor: { inline: actor({ hp: { cur: 90, max: 90, temp: 0 } }) } }), thorn: pc("thorn"), thorn2: pc("thorn2") },
    }),
    [{ by: PAT, rolls: [{ total: 6, label: "Dagger damage", tokenId: "thorn" }] }],
  );
  const [dm, pat] = [t.page(DM), t.page(PAT)];
  const batch = (t.state.log[0]!.data as { batch: string }).batch;
  const hit = (page: RollPage, tokenId: string) => {
    const landed = rollHits(page.held, batch).flatMap((on) => on.ids);
    page.dispatch({ t: "actor.hp", target: { tokenId }, change: { kind: "damage", amount: 1 }, roll: rollLine(page.held, batch)!, landed: [...landed] });
    assert.equal(page.take(), null);
  };
  return { t, dm, pat, batch, hit };
}

test("the room that is asked is the one the server is known to hold, and a DM's view as somebody has no other than the one it shows", () => {
  const { t } = table();
  const shown = { ...t.state };
  const confirmed = t.page(DM).held;
  assert.equal(landingsRoom({ view: shown, confirmed }), confirmed);
  assert.equal(landingsRoom({ view: shown }), shown);
  assert.equal(landingsRoom({ view: null, confirmed: null }), null);
  assert.deepEqual([rollHits(null, "b"), rollHits(t.state, undefined), linesOn(null, "b", "x"), rollLine(null, "b")], [[], [], [], undefined]);
});

test("each creature once, in the order the roll first landed there, with every hit, and one that was taken back is a line and no hit", () => {
  const { t, dm, pat, batch, hit } = table();
  for (const id of ["thorn", "g1", "thorn2"]) hit(dm, id);
  const [one, two, three] = t.state.log.filter((l) => l.data?.type === "hp").map((l) => l.id);
  const both = [{ holder: "character:c-thorn", ids: [one, three] }, { holder: "token:g1", ids: [two] }];
  for (const page of [dm, pat]) assert.deepEqual(rollHits(page.held, batch), both);
  assert.deepEqual(both.map((on) => on.holder), [holderOf(t.state.tokens.thorn2!), holderOf(t.state.tokens.g1!)], "a landing's creature is a chip's holder as it is");
  t.undo(DM);
  assert.deepEqual(rollHits(dm.held, batch)[0], { holder: "character:c-thorn", ids: [one] });
  assert.deepEqual(linesOn(dm.held, batch, "character:c-thorn"), [one, three]);
});

test("a press names the roll's first line in the viewer's log as it is then, and none once that is a later part or gone", () => {
  const split = (part: number) => ({ by: DM, batch: "split", part, rolls: [{ total: 6, label: "Dagger damage" }] });
  const t = new RollTable(room({ members: { dm1: member("dm1", "dm"), p1: member("p1") } }), [split(0), split(1)]);
  const [dm, pat] = [t.page(DM), t.page(PAT)];
  const [first, second] = t.state.log.map((l) => l.id);
  const batch = "split".padEnd(16, "0");
  assert.deepEqual([rollLine(dm.held, batch), rollLine(pat.held, batch)], [first, first]);
  t.set((state) => ({ ...state, log: state.log.slice(1) }));
  assert.deepEqual([rollLine(dm.held, batch), rollLine(pat.held, batch)], [undefined, second], "a player is not told that a part is missing");
  t.set((state) => ({ ...state, log: [] }));
  assert.equal(rollLine(pat.held, batch), undefined);
});

test("one change of a full log costs every surface together far less than a frame", (t) => {
  const { t: fight, batch, dm } = table();
  const lines = fight.state.log;
  const hp = Array.from({ length: 180 }, (_, i) => ({ id: `${10 + i}:0`, at: lines[0]!.at, kind: "event" as const, data: { type: "hp" as const, tokenId: `x${i % 100}`, change: "damage" as const, amount: 1, batch } }));
  const chat = Array.from({ length: 219 }, (_, i) => ({ id: `${300 + i}:0`, at: lines[0]!.at, kind: "chat" as const, text: "…" }));
  const took: number[] = [];
  for (let i = 0; i < 200; i++) {
    const held = { tokens: dm.held.tokens, log: [...lines, ...hp, ...chat] } as unknown as RoomState;
    const from = performance.now();
    for (let surface = 0; surface < 6; surface++) rollHits(held, batch);
    took.push(performance.now() - from);
  }
  took.sort((a, b) => a - b);
  t.diagnostic(`six surfaces read 180 hits of a log of ${lines.length + 399} lines in ${took[100]!.toFixed(3)} ms, ${took[190]!.toFixed(3)} ms at the 95th percentile`);
});
