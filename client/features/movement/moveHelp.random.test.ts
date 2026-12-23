import assert from "node:assert/strict";
import { test } from "node:test";
import type { RoomState } from "#shared/model.ts";
import type { Op } from "#shared/protocol.ts";
import { apply, chance, DM, int, P1, pick, rng, token } from "#shared/testutil.ts";
import { NOTE_WAIT_MS } from "./moveHelp.ts";
import { Table } from "./moveHelpTesting.ts";
import { world } from "./testing.ts";

/*
 * Random sequences of presses, drops, answers (taken, stopped short, refused,
 * unknown, late), others' moves, creatures hidden and shown, turns, fights
 * and waits, on a fake clock. Named invariants:
 * - LANDING: a space note names a creature this copy shows where the token stands confirmed, with no move of it still on its way.
 * - SETTLED: the token has stood there for the whole wait, and the last answer it had was taken.
 * - NEWS: one creature's space is told again only once the token was elsewhere.
 * - ONE_A_FIGHT: a fight gives at most one off-turn note, on a turn that is not the token's, and a DM none.
 * - TWIN: a room with a creature the players can't see, moved about at will, brings the same notes at the same times as one without it.
 * - STILL_SPEAKS: after any sequence, a drop onto a creature seen is noted, so no answer leaves the token silent.
 */

/** A small floor, so tokens often meet. */
const CELLS = 2;
const NAMES: Record<string, string> = { wolf: "Wolf", elk: "Elk" };

function start(state: RoomState): RoomState {
  const order = ["wolf", "thistle", "elk"];
  let s = apply(state, { t: "encounter.start", entries: order.map((id, i) => ({ id: `row-${id}`, tokenId: id, value: 20 - i })) } as Op);
  s = apply(s, { t: "encounter.next" });
  return s;
}

type Counts = { space: number; off: number; both: number; short: number; refused: number };

function play(seed: number, dm: boolean, lurks: boolean, counts?: Counts): [number, string][] {
  const r = rng(seed);
  const heard: [number, string][] = [];
  const tokens = [
    token("thistle", { name: "Thistle", kind: "pc", ownerIds: ["p1"], x: 0, y: 0 }),
    token("wolf", { name: "Wolf", x: 2, y: 2 }),
    token("elk", { name: "Elk", x: 3, y: 1 }),
    // First by id, so it would be the one named wherever it is read.
    ...(lurks ? [token("a-lurker", { name: "Zorvath", x: 1, y: 1, visibility: "dm" })] : []),
  ];
  const t = new Table(world({ blockMovement: false, tokens }), dm ? DM : P1);
  let fights = 0;
  let toldIn = 0;
  let toldOf: string | null = null;
  /** When the confirmed place of the token last changed, and whether its last answer was taken. */
  let since = 0;
  let taken = false;
  const place = () => `${t.copy().tokens.thistle?.x},${t.copy().tokens.thistle?.y}`;
  let was = place();
  const where = `seed ${seed}${dm ? " (DM)" : ""}`;
  t.onNote = (text) => {
    const at = `${where} at ${t.clock.now()}: ${text}`;
    heard.push([t.clock.now(), text]);
    const copy = t.copy();
    const me = copy.tokens.thistle!;
    const space = / is in (.+)'s space/.exec(text)?.[1];
    assert.equal(t.pending.length, 0, `LANDING, a move is on its way: ${at}`);
    assert.ok(taken && t.clock.now() - since >= NOTE_WAIT_MS, `SETTLED: ${at}`);
    if (space !== undefined) {
      const id = Object.keys(NAMES).find((k) => NAMES[k] === space);
      const other = id === undefined ? undefined : copy.tokens[id];
      assert.ok(other && other.x === me.x && other.y === me.y, `LANDING: ${at}`);
      assert.notEqual(id, toldOf, `NEWS: ${at}`);
      toldOf = id!;
      if (counts) counts.space++;
    }
    if (/isn't Thistle's turn/.test(text)) {
      assert.ok(!dm, `ONE_A_FIGHT, a DM: ${at}`);
      assert.ok(copy.encounter && copy.encounter.activeEntryId !== "row-thistle", `ONE_A_FIGHT, its own turn: ${at}`);
      assert.notEqual(toldIn, fights, `ONE_A_FIGHT, twice: ${at}`);
      toldIn = fights;
      if (counts) counts[space === undefined ? "off" : "both"]++;
    }
  };
  const seen = () => {
    if (place() === was) return;
    was = place();
    since = t.clock.now();
  };
  const cell = () => ({ x: int(r, 0, CELLS), y: int(r, 0, CELLS) });
  for (let step = 0; step < 90; step++) {
    const what = pick(r, ["press", "press", "drag", "drag", "take", "take", "take", "take", "short", "refuse", "moved", "wolf", "hide", "next", "fight", "wait", "wait", "rest", "rest", "rest", "lurk"] as const);
    // Drawn whether or not they are used, so both twins draw alike.
    const [to, dx, coin] = [cell(), int(r, -1, 1), chance(r, 0.5)];
    if (what === "press") t.press("thistle", dx, dx === 0 ? 1 : 0);
    else if (what === "drag") t.drag("thistle", to);
    else if (what === "take" && t.pending.length > 0) {
      t.take();
      taken = true;
    } else if (what === "short" && t.pending.length > 0) {
      t.take(to);
      taken = true;
      if (counts) counts.short++;
    } else if (what === "refuse" && t.pending.length > 0) {
      t.refuse(coin ? "refused" : "unknown");
      taken = false;
      if (counts) counts.refused++;
    } else if (what === "moved") t.others({ t: "token.move", tokenId: "thistle", ...to });
    else if (what === "wolf") t.others({ t: "token.move", tokenId: coin ? "wolf" : "elk", ...to });
    else if (what === "hide") t.others({ t: "token.update", tokenId: "wolf", patch: { visibility: coin ? "dm" : "all" } } as Op);
    else if (what === "next" && t.state.encounter) t.others({ t: "encounter.next" });
    else if (what === "fight") {
      if (t.state.encounter) t.others({ t: "encounter.end" });
      else {
        fights++;
        t.changed(start);
      }
    } else if (what === "wait") t.clock.advance(int(r, 0, 900));
    else if (what === "rest") {
      // Everything answered, and a wait that often runs just short of the note.
      while (t.pending.length > 0) {
        t.take();
        taken = true;
        seen();
      }
      t.clock.advance(NOTE_WAIT_MS - (coin ? 0 : 1));
    }
    else if (what === "lurk" && lurks) t.others({ t: "token.move", tokenId: "a-lurker", ...(coin ? to : { x: t.state.tokens.thistle!.x, y: t.state.tokens.thistle!.y }) });
    seen();
    const me = t.copy().tokens.thistle!;
    // Off the creature it was told of, where it could have settled: a later note of it is news again.
    const of = toldOf === null ? undefined : t.copy().tokens[toldOf];
    if (toldOf !== null && !(of && of.x === me.x && of.y === me.y)) toldOf = null;
  }
  while (t.pending.length > 0) {
    t.take();
    taken = true;
    seen();
  }
  t.clock.advance(NOTE_WAIT_MS);
  if (!dm) {
    t.others({ t: "token.update", tokenId: "wolf", patch: { visibility: "all" } } as Op);
    t.others({ t: "token.move", tokenId: "wolf", x: 20, y: 20 });
    t.others({ t: "token.move", tokenId: "elk", x: 22, y: 22 });
    for (const to of [{ x: 10, y: 10 }, { x: 20, y: 20 }]) {
      t.drag("thistle", to);
      t.take();
      taken = true;
      seen();
      toldOf = null;
      t.clock.advance(NOTE_WAIT_MS);
    }
    assert.match(heard.at(-1)?.[1] ?? "", /is in Wolf's space/, `STILL_SPEAKS: ${where}`);
  }
  return heard;
}

test("the notes' invariants hold over random play, and an unseen creature changes none of them", () => {
  const counts: Counts = { space: 0, off: 0, both: 0, short: 0, refused: 0 };
  for (let seed = 1; seed <= 150; seed++) {
    const heard = play(seed, false, false, counts);
    assert.deepEqual(play(seed, false, true), heard, `seed ${seed}: TWIN`);
    if (seed % 3 === 0) play(seed, true, false);
  }
  // Far more than the closing drops alone bring, so the play itself reaches each kind.
  for (const [kind, least] of [["space", 220], ["off", 100], ["both", 10], ["short", 150], ["refused", 150]] as const) assert.ok(counts[kind] >= least, `${kind}: ${counts[kind]}`);
});
