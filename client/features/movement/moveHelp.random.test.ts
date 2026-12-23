import assert from "node:assert/strict";
import { test } from "node:test";
import type { RoomState } from "#shared/model.ts";
import type { Op } from "#shared/protocol.ts";
import { apply, chance, DM, int, P1, pick, rng, token } from "#shared/testutil.ts";
import { SETTLE_MS, TOGETHER_MS } from "../announce/service.ts";
import { NOTE_WAIT_MS } from "./moveHelp.ts";
import { Table } from "./moveHelpTesting.ts";
import { world } from "./testing.ts";

/*
 * Random sequences of presses, drops, answers (taken, stopped short, refused,
 * unknown, late), others' moves, creatures hidden and shown, turns, fights,
 * waits, stalls in which time passes and no timer runs, and Say token moves,
 * on a fake clock. Named invariants:
 * - LANDING: a space note names a creature this copy shows where the token stands confirmed, with no move of it still on its way.
 * - SETTLED: nobody has moved the token since the server took the move, not even away and back, for the whole wait.
 * - NEWS: one creature's space is told again only once the two have parted.
 * - SPEAKS: a move that settles in a seen creature's space is always noted, but for a DM's drag, however an earlier note there came to an end.
 * - ONE_MESSAGE: a note is heard once, and in the same message as its move, after it, wherever that move is said.
 * - ONE_A_FIGHT: a fight gives at most one off-turn note, on a turn that is not the token's, and a DM none.
 * - TWIN: a room with a creature the players can't see, moved about at will, brings the same notes at the same times as one without it.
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

type Counts = { space: number; off: number; both: number; short: number; refused: number; speaks: number; joined: number; alone: number };

function play(seed: number, dm: boolean, lurks: boolean, counts?: Counts): { shown: [number, string][]; messages: [number, string][] } {
  const r = rng(seed);
  const shown: [number, string][] = [];
  const messages: [number, string][] = [];
  const tokens = [
    token("thistle", { name: "Thistle", kind: "pc", ownerIds: ["p1"], x: 0, y: 0 }),
    token("wolf", { name: "Wolf", x: 2, y: 2 }),
    token("elk", { name: "Elk", x: 3, y: 1 }),
    // First by id, so it would be the one named wherever it is read.
    ...(lurks ? [token("a-lurker", { name: "Zorvath", x: 1, y: 1, visibility: "dm" })] : []),
  ];
  const t = new Table(world({ blockMovement: false, tokens }), dm ? DM : P1);
  t.drawMs = pick(r, [0, 10, 60, 200]);
  t.device.announcer.listen("room", (said) => {
    if (said.text !== "") messages.push([t.clock.now(), said.text]);
  });
  let fights = 0;
  let toldIn = 0;
  let toldOf: string | null = null;
  /** This device's own newest move, once the server took it and until anyone moves the token again. */
  let landing: { at: number; how: "press" | "drag"; moved: boolean } | null = null;
  /** The moves waiting for an answer, each with where the token stood on this screen as it was sent. */
  const sends: { how: "press" | "drag"; from: string }[] = [];
  const place = () => `${t.copy().tokens.thistle?.x},${t.copy().tokens.thistle?.y}`;
  let was = place();
  /** How many messages had been heard as the token came to each place it stood on, so its move there is said among those after. */
  const arrived = [0];
  /** Which of those places each note shown is of. */
  const noted: number[] = [];
  const seen = () => {
    if (place() !== was) {
      landing = null;
      arrived.push(messages.length);
    }
    was = place();
    const me = t.copy().tokens.thistle!;
    const of = toldOf === null ? undefined : t.copy().tokens[toldOf];
    if (!(of && of.x === me.x && of.y === me.y)) toldOf = null;
  };
  /** The server's answer to the oldest move, which is the token's landing if no newer one is out. */
  const answered = (taken: boolean) => {
    const { how, from } = sends.shift()!;
    const moved = place() !== from;
    seen();
    landing = taken && t.pending.length === 0 ? { at: t.clock.now(), how, moved } : null;
  };
  const send = (how: "press" | "drag", go: () => void) => {
    const last = t.pending.at(-1)?.op as { x: number; y: number } | undefined;
    const from = last ? `${last.x},${last.y}` : place();
    const n = t.pending.length;
    go();
    if (t.pending.length === n) return;
    sends.push({ how, from });
    landing = null;
  };
  const where = `seed ${seed}${dm ? " (DM)" : ""}`;
  t.onNote = (text) => {
    const at = `${where} at ${t.clock.now()}: ${text}`;
    shown.push([t.clock.now(), text]);
    noted.push(arrived.length - 1);
    const copy = t.copy();
    const me = copy.tokens.thistle!;
    const space = / is in (.+)'s space/.exec(text)?.[1];
    assert.equal(t.pending.length, 0, `LANDING, a move is on its way: ${at}`);
    assert.ok(landing && t.clock.now() - landing.at >= SETTLE_MS, `SETTLED: ${at}`);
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
  const cell = () => ({ x: int(r, 0, CELLS), y: int(r, 0, CELLS) });
  for (let step = 0; step < 90; step++) {
    const what = pick(r, ["press", "press", "drag", "drag", "take", "take", "take", "take", "short", "refuse", "moved", "wolf", "hide", "bounce", "voice", "next", "fight", "wait", "wait", "stall", "stall", "rest", "rest", "rest", "lurk"] as const);
    // Drawn whether or not they are used, so both twins draw alike.
    const [to, dx, coin] = [cell(), int(r, -1, 1), chance(r, 0.5)];
    if (what === "press") send("press", () => t.press("thistle", dx, dx === 0 ? 1 : 0));
    else if (what === "drag") send("drag", () => t.drag("thistle", to));
    else if (what === "take" && t.pending.length > 0) {
      t.take();
      answered(true);
    } else if (what === "short" && t.pending.length > 0) {
      t.take(to);
      answered(true);
      if (counts) counts.short++;
    } else if (what === "refuse" && t.pending.length > 0) {
      t.refuse(coin ? "refused" : "unknown");
      answered(false);
      if (counts) counts.refused++;
    } else if (what === "bounce") {
      const { x, y } = t.state.tokens.thistle!;
      for (const spot of [{ x: x + 9, y }, { x, y }]) {
        t.others({ t: "token.move", tokenId: "thistle", ...spot });
        seen();
      }
    } else if (what === "voice") {
      t.device.sayMoves = coin;
      t.device.poke();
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
    else if (what === "stall") t.stall(int(r, 0, 1_200));
    else if (what === "rest") {
      // Everything answered, and a wait that often runs just short of the note.
      let fresh = false;
      while (t.pending.length > 0) {
        t.take();
        answered(true);
        fresh = true;
      }
      const notes = shown.length;
      const told: string | null = toldOf;
      t.clock.advance(coin ? NOTE_WAIT_MS : SETTLE_MS + TOGETHER_MS - 1);
      const own = landing as { how: "press" | "drag"; moved: boolean } | null;
      if (fresh && coin && own) {
        const { thistle, ...others } = t.copy().tokens;
        const met = Object.keys(others).sort().find((id) => others[id]!.x === thistle!.x && others[id]!.y === thistle!.y);
        const due: boolean = own.moved && met !== undefined && met !== told && !(dm && own.how === "drag");
        const words = shown.slice(notes).map(([, text]) => text).join(" ");
        assert.equal(words.includes("'s space"), due, `SPEAKS: ${where} at ${t.clock.now()}: ${words || "nothing"}, on ${met}`);
        if (due && counts) counts.speaks++;
      }
    }
    else if (what === "lurk" && lurks) t.others({ t: "token.move", tokenId: "a-lurker", ...(coin ? to : { x: t.state.tokens.thistle!.x, y: t.state.tokens.thistle!.y }) });
    seen();
  }
  while (t.pending.length > 0) {
    t.take();
    answered(true);
  }
  t.clock.advance(2_000);
  const all = () => `${where}: ${JSON.stringify({ shown, messages, arrived })}`;
  for (const text of new Set(shown.map(([, note]) => note))) {
    const times = messages.reduce((n, [, said]) => n + said.split(text).length - 1, 0);
    assert.equal(times, shown.filter(([, note]) => note === text).length, `ONE_MESSAGE, "${text}" was heard ${times} times: ${all()}`);
  }
  for (const [i, [at, text]] of shown.entries()) {
    const here = messages.slice(arrived[noted[i]!], arrived[noted[i]! + 1]).map(([, said]) => said);
    const moves = here.filter((said) => said.includes("Thistle moved to "));
    for (const said of moves) assert.ok(said.endsWith(text), `ONE_MESSAGE, the move of the note at ${at} was said without it: ${all()}`);
    if (counts) counts[moves.length > 0 ? "joined" : "alone"]++;
  }
  return { shown, messages };
}

test("the notes' invariants hold over random play, and an unseen creature changes none of them", () => {
  const counts: Counts = { space: 0, off: 0, both: 0, short: 0, refused: 0, speaks: 0, joined: 0, alone: 0 };
  for (let seed = 1; seed <= 150; seed++) {
    const heard = play(seed, false, false, counts);
    assert.deepEqual(play(seed, false, true), heard, `seed ${seed}: TWIN`);
    if (seed % 3 === 0) play(seed, true, false);
  }
  // Each kind came up often enough to have been tried.
  for (const [kind, least] of [["space", 70], ["off", 70], ["both", 10], ["short", 150], ["refused", 130], ["speaks", 25], ["joined", 60], ["alone", 60]] as const) assert.ok(counts[kind] >= least, `${kind}: ${counts[kind]}`);
});
