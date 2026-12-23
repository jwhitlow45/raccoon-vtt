import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { FanoutTable } from "#server/rooms/fanoutTesting.ts";
import type { RoomState, Viewer } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { character, chance, DM, int, P1, pick, rng, room, token } from "#shared/testutil.ts";
import { RoomScope } from "../../state/scope.ts";
import type { OnAnswer } from "../../state/types.ts";
import { fightOf, followJoins, joinAwaySlot, keepAway, sendJoin, staysAway, watchJoins, type JoinsAway } from "./joinAway.ts";
import { Page } from "./turnOver.testutil.ts";

/*
 * Which creature the page still offers for the fight, for P1, who plays
 * Thistle and was lent a mule. Every copy the page holds is the server's
 * own projection, sent by its snapshot and fan-out (turnOver.testutil.ts).
 * The goblins come into view and leave it by the DM's Hidden switch.
 */

const THISTLE = "character:thistle";
const MULE = "token:mule";
const GOBLINS = ["a", "b", "c"] as const;

/** Thistle and the mule on s1, three goblins on each scene, Thistle's second token on s2 and no fight. */
function table(change: (state: RoomState) => void = () => undefined): RoomState {
  const state = room();
  state.meta.settings.revealHiddenOnTurn = false;
  state.characters.thistle = character("thistle", { name: "Thistle", ownerIds: ["p1"] });
  state.tokens.thi = token("thi", { name: "Thistle", kind: "pc", disposition: "ally", actor: { ref: "thistle" }, x: 3, y: 3 });
  state.tokens.mule = token("mule", { name: "Mule", kind: "npc", disposition: "ally", ownerIds: ["p1"], x: 4, y: 3 });
  for (const [i, id] of GOBLINS.entries()) {
    state.tokens[id] = token(id, { name: `Goblin ${id}`, x: 5 + i, y: 3 });
    state.tokens[`${id}2`] = token(`${id}2`, { name: `Goblin ${id}`, sceneId: "s2", x: 5 + i, y: 3 });
  }
  state.tokens.thi2 = token("thi2", { name: "Thistle", kind: "pc", disposition: "ally", actor: { ref: "thistle" }, sceneId: "s2", x: 3, y: 3 });
  change(state);
  return state;
}

let ids = 0;
const add = (...tokenIds: string[]): ClientOp => ({ t: "encounter.add", entries: tokenIds.map((tokenId) => ({ id: `e${++ids}-${tokenId}`, tokenId })) });
const start = (...tokenIds: string[]): ClientOp => ({ t: "encounter.start", entries: tokenIds.map((tokenId) => ({ id: `e${++ids}-${tokenId}`, tokenId })) });
const END: ClientOp = { t: "encounter.end" };
const move = (sceneId: string): ClientOp => ({ t: "room.setPlayerScene", sceneId });
const dark = (blackout: boolean): ClientOp => ({ t: "view.blackout", blackout });

/** A table with P1's page, whose memory lives as long as the page does. */
class Seat {
  readonly table: FanoutTable;
  page: Page;
  scope = new RoomScope();
  #stop: () => void = () => undefined;

  constructor(state: RoomState, who: Viewer = P1) {
    this.page = new Page(who);
    this.table = new FanoutTable(state, [this.page]);
    this.#follow();
  }

  #follow(): void {
    this.#stop();
    this.#stop = watchJoins(this.scope, this.page.room.store);
  }

  /** The DM's ops as one batch, which every page hears of in one event. */
  dm(...ops: ClientOp[]): void {
    assert.deepEqual(this.table.batch(...ops.map((op) => (t: FanoutTable["table"]) => t.play(DM, op))), ops.map(() => "ok"));
  }

  /** Goblins that come into view or leave it, in one batch, each with its row, which a fight hides by itself as it adds a hidden creature. */
  show(shown: Readonly<Record<string, boolean>>): void {
    const rows = this.table.state.encounter?.entries ?? [];
    this.dm(...Object.entries(shown).flatMap(([tokenId, on]): ClientOp[] => {
      const row = rows.find((e) => e.tokenId === tokenId);
      return [
        { t: "token.update", tokenId, patch: { visibility: on ? "all" : "dm" } },
        ...(row && row.hidden === on ? [{ t: "encounter.update", entryId: row.id, patch: { hidden: !on } } satisfies ClientOp] : []),
      ];
    }));
  }

  /** The tokens in the order as the page's copy holds it, null with no fight in it. */
  get order(): (string | undefined)[] | null {
    return this.page.room.store.getState().confirmed!.encounter?.entries.map((e) => e.tokenId) ?? null;
  }

  reload(): void {
    this.table.disconnect(this.page);
    this.page = new Page(P1);
    this.table.connect(this.page);
    this.scope = new RoomScope();
    this.#follow();
  }

  get away(): JoinsAway {
    return this.scope.get(joinAwaySlot).getState().away;
  }

  /** Whether a fight is on in the page's copy, the creature has no row in it and the page may offer it. */
  offers(creature: string = THISTLE): boolean {
    const fight = fightOf(this.page.room.store.getState().confirmed as unknown as RoomState, creature);
    return typeof fight !== "string" && !fight.own && !staysAway(this.away, creature);
  }

  dismiss(creature: string = THISTLE): void {
    keepAway(this.scope, this.page.room.store, creature);
  }

  /** The press of a join button: the op's number, or null where none went. */
  press(tokenId: string): number | null {
    const { store } = this.page.room;
    return sendJoin(this.scope, store, this.page.room, store.getState().view!.tokens[tokenId]!);
  }

  /** The server's answer to a press. */
  answer(n: number): string {
    const sent = this.page.room.store.getState().pending.find((p) => p.n === n)!;
    const said = this.table.play(P1, sent.op);
    const settled = said === "ok" ? { acks: [n] } : { rejects: [{ n, code: "forbidden" as const, message: said }] };
    this.page.room.applyEv({ t: "ev", seq: this.table.table.seq, changes: [], ...settled });
    return said;
  }

  join(tokenId: string): string {
    return this.answer(this.press(tokenId)!);
  }
}

/** Thistle fights on s1, and the DM moved the players to s2, where `goblins` are in the fight too, the first alone in sight. The page loads after. */
function moved(...goblins: string[]): Seat {
  const seat = new Seat(table((s) => goblins.slice(1).forEach((id) => (s.tokens[id]!.visibility = "dm"))));
  seat.dm(start("thi", ...goblins));
  seat.dm(move("s2"));
  seat.reload();
  return seat;
}

const REFUSED = "Thistle is already in the fight.";

describe("a creature with nothing remembered", () => {
  test("is offered in a running fight, with rows in view or none, and never without a fight", () => {
    const seat = new Seat(table((s) => (s.tokens.a!.visibility = "dm")));
    assert.equal(seat.offers(), false);
    seat.dm(start("a"));
    assert.deepEqual(seat.order, [], "a fight with no row in sight");
    assert.equal(seat.offers(), true);
    seat.show({ a: true });
    assert.deepEqual(seat.order, ["a"]);
    assert.equal(seat.offers(), true);
    seat.dm(END);
    assert.equal(seat.offers(), false);
  });
});

describe("a dismissed creature", () => {
  test("stays away through a blackout, a reconnect and an End that is undone", () => {
    const seat = new Seat(table());
    seat.dm(start("a"));
    seat.dismiss();
    assert.equal(seat.offers(), false);
    assert.equal(seat.offers(MULE), true, "the mule is its own creature");
    seat.dm(dark(true));
    seat.dm(dark(false));
    assert.equal(seat.offers(), false, "a blackout");
    seat.table.connect(seat.page);
    assert.equal(seat.offers(), false, "a reconnect");
    seat.dm(END);
    assert.equal(seat.table.undo(DM), "ok");
    assert.deepEqual(seat.order, ["a"]);
    assert.equal(seat.offers(), false, "an undone End");
  });

  test("is offered in the next fight once it shows a row, whether the page heard of the end alone, in one event or in none", () => {
    for (const how of ["two events", "one event", "asleep"] as const) {
      const seat = new Seat(table((s) => (s.tokens.b!.visibility = "dm")));
      seat.dm(start("a"));
      seat.dismiss();
      if (how === "two events") {
        seat.dm(END);
        seat.dm(start("b"));
      } else if (how === "one event") seat.dm(END, start("b"));
      else {
        seat.table.disconnect(seat.page);
        seat.dm(END);
        seat.dm(start("b"));
        seat.table.connect(seat.page);
      }
      assert.deepEqual(seat.order, [], how);
      assert.equal(seat.offers(), false, `${how}: no row in sight yet`);
      seat.show({ b: true });
      assert.deepEqual(seat.order, ["b"], how);
      assert.equal(seat.offers(), true, how);
    }
  });

  test("with no row in view is offered again at a goblin's first", () => {
    const seat = new Seat(table((s) => (s.tokens.a!.visibility = "dm")));
    seat.dm(start("a"));
    seat.dismiss();
    assert.equal(seat.offers(), false);
    seat.show({ a: true });
    assert.equal(seat.offers(), true);
  });

  test("stays away while the rows it was dismissed with leave one by one and others come", () => {
    const seat = new Seat(table((s) => (s.tokens.b!.visibility = s.tokens.c!.visibility = "dm")));
    seat.dm(start("a", "b", "c"));
    seat.dismiss();
    for (const [shown, order] of [[{ b: true }, ["a", "b"]], [{ a: false }, ["b"]], [{ c: true }, ["b", "c"]], [{ b: false }, ["c"]]] as const) {
      seat.show(shown);
      assert.deepEqual(seat.order?.toSorted(), order);
      assert.equal(seat.offers(), false, JSON.stringify(shown));
    }
  });
});

describe("a creature that had a row", () => {
  test("taken out of the fight is not offered again in it, and is in the next", () => {
    const seat = new Seat(table());
    seat.dm(start("a", "thi"));
    assert.equal(seat.offers(), false);
    const row = seat.table.state.encounter!.entries.find((e) => e.tokenId === "thi")!;
    seat.dm({ t: "encounter.remove", entryIds: [row.id] });
    assert.equal(seat.offers(), false);
    assert.equal(seat.offers(MULE), true, "the mule never had one");
    assert.deepEqual([...seat.away.keys()], [THISTLE], "nothing is kept of a creature that is not theirs");
    seat.dm(END, start("b"));
    assert.equal(seat.offers(), true);
  });

  test("is not offered after a move in mid-fight, with its second token on the new scene", () => {
    const seat = new Seat(table());
    seat.dm(start("thi", "a"));
    seat.dm(move("s2"));
    assert.deepEqual(seat.order, []);
    assert.equal(seat.offers(), false);
  });

  test("stays away for a row that came beside its own, once the first ones left", () => {
    const seat = new Seat(table());
    seat.dm(start("a", "thi"));
    seat.show({ a: false });
    seat.dm(add("b"));
    const row = seat.table.state.encounter!.entries.find((e) => e.tokenId === "thi")!;
    seat.dm({ t: "encounter.remove", entryIds: [row.id] });
    assert.deepEqual(seat.order, ["b"]);
    assert.equal(seat.offers(), false);
  });
});

describe("a refused join", () => {
  test("is not offered again as rows come and go one at a time", () => {
    const seat = moved("a2", "b2", "c2");
    assert.equal(seat.offers(), true, "a page loaded after the move holds nothing of Thistle's row");
    assert.equal(seat.join("thi2"), REFUSED);
    assert.equal(seat.offers(), false, "with A in view");
    assert.deepEqual(seat.page.standing, [REFUSED], "the server's own words, once");
    for (const [shown, order] of [[{ a2: false, b2: true }, ["b2"]], [{ b2: false, c2: true }, ["c2"]], [{ c2: false }, []], [{ a2: true }, ["a2"]]] as const) {
      seat.show(shown);
      assert.deepEqual(seat.order, order);
      assert.equal(seat.offers(), false, order.join());
    }
  });

  test("stays away through a blackout and a move to a scene with no row of it", () => {
    const seat = moved("a2");
    seat.join("thi2");
    seat.dm(dark(true));
    seat.dm(dark(false));
    assert.equal(seat.offers(), false, "a blackout");
    seat.dm({ t: "scene.create", scene: { id: "s3", name: "Camp", bounds: { w: 20, h: 20 } } });
    seat.dm(move("s3"));
    assert.equal(seat.offers(), false, "another scene");
  });

  test("is offered in the next fight once the page saw this one end, with a row in view or none, and never sooner", () => {
    for (const hidden of [false, true]) {
      const seat = moved("a2");
      seat.join("thi2");
      // An End and a Start in two events, with no render between them.
      seat.dm(END);
      if (hidden) seat.show({ b2: false });
      seat.dm(start("b2"));
      assert.deepEqual(seat.order, hidden ? [] : ["b2"]);
      assert.equal(seat.offers(), true, `hidden ${hidden}`);
    }
    for (const how of ["one event", "one blackout"] as const) {
      const seat = moved("a2");
      seat.join("thi2");
      if (how === "one event") seat.dm(END, start("b2"));
      else for (const op of [dark(true), END, start("b2"), dark(false)]) seat.dm(op);
      assert.equal(seat.offers(), false, how);
      seat.dm(END);
      seat.dm(start("b2"));
      assert.equal(seat.offers(), true, `${how}, then an end the page sees`);
    }
  });

  test("ends with the creature's own row, whose rows then decide, and with a reload", () => {
    const seat = moved("a2");
    seat.join("thi2");
    seat.dm(move("s1"));
    assert.equal(seat.away.get(THISTLE)!.refused, false, "its own row is in view");
    seat.dm(move("s2"));
    seat.dm(END, start("b2"));
    assert.equal(seat.offers(), true, "the rows it was seen with are gone");

    const other = moved("a2");
    other.join("thi2");
    other.reload();
    assert.equal(other.offers(), true, "once more on a page loaded again");
  });

  test("is offered once more after an End that is undone", () => {
    const seat = moved("a2");
    seat.join("thi2");
    seat.dm(END);
    seat.table.undo(DM);
    assert.equal(seat.offers(), true);
    assert.equal(seat.join("thi2"), REFUSED);
    assert.equal(seat.offers(), false);
  });

  test("that arrives once the fight is over, or behind a blackout, counts for this fight alone", () => {
    const seat = moved("a2");
    const late = seat.press("thi2")!;
    seat.dm(END);
    assert.notEqual(seat.answer(late), "ok");
    seat.dm(start("b2"));
    assert.equal(seat.offers(), true, "the next fight");

    const dim = moved("a2");
    const asked = dim.press("thi2")!;
    dim.dm(dark(true));
    assert.notEqual(dim.answer(asked), "ok");
    dim.dm(dark(false));
    assert.equal(dim.offers(), false, "any refusal counts");
  });

  test("that crosses the DM's own add of the creature is over with the row it met", () => {
    const seat = new Seat(table());
    seat.dm(start("a"));
    const n = seat.press("thi")!;
    seat.dm(add("thi"));
    assert.equal(seat.answer(n), REFUSED);
    seat.dm(END, start("b"));
    assert.equal(seat.offers(), true);
  });

  test("only a refusal counts, not a join taken or one whose answer was lost", () => {
    for (const said of ["taken", "unknown", "refused"] as const) {
      const seat = new Seat(table());
      seat.dm(start("a"));
      const { store } = seat.page.room;
      const actions = { newId: () => "e", dispatch: (_op: ClientOp, opts?: { onAnswer?: OnAnswer }) => (opts!.onAnswer!(said), 1) };
      sendJoin(seat.scope, store, actions as never, store.getState().view!.tokens.thi!);
      assert.equal(seat.offers(), said !== "refused", said);
    }
  });
});

describe("the press", () => {
  test("adds one plain row, and a second press for the creature sends nothing until the first is answered, offline too", () => {
    const seat = new Seat(table((s) => (s.tokens.thi3 = { ...s.tokens.thi!, id: "thi3", x: 3, y: 5 })));
    seat.dm(start("a"));
    seat.page.room.setConnection("reconnecting");
    const n = seat.press("thi")!;
    const { pending } = seat.page.room.store.getState();
    assert.deepEqual(pending.map((p) => p.op), [{ t: "encounter.add", entries: [{ id: (pending[0]!.op as { entries: { id: string }[] }).entries[0]!.id, tokenId: "thi" }] }]);
    assert.equal(seat.press("thi"), null);
    assert.equal(seat.press("thi3"), null, "another token of the same creature");
    assert.notEqual(seat.press("mule"), null, "another creature goes");
    assert.equal(seat.page.room.store.getState().pending.length, 2);
    assert.equal(seat.answer(n), "ok");
    assert.equal(seat.offers(), false, "Thistle has a row");
  });
});

describe("what the page follows", () => {
  test("nothing for a DM, or for a View as a player, which holds no copy", () => {
    const dm = new Seat(table((s) => (s.tokens.thi!.ownerIds = ["dm1"])), DM);
    dm.dm(start("thi", "a"));
    assert.equal(dm.away.size, 0);
    const scope = new RoomScope();
    const state = { confirmed: undefined, you: P1, view: table(), pending: [] };
    const stop = watchJoins(scope, { getState: () => state, subscribe: () => () => undefined } as never);
    keepAway(scope, { getState: () => state } as never, THISTLE);
    assert.equal(scope.get(joinAwaySlot).getState().away.size, 0);
    stop();
  });

  test("a copy that changes nothing it remembers leaves the map as it is, so nothing draws again", () => {
    const seat = new Seat(table());
    seat.dm(start("a", "thi"));
    seat.dismiss(MULE);
    const before = seat.away;
    seat.dm({ t: "encounter.next" });
    seat.dm(dark(true));
    seat.dm(dark(false));
    assert.equal(seat.away, before);
    assert.equal(followJoins(before, seat.table.state, "p1"), before);
  });
});

/*
 * A player who presses every offer and at times dismisses one, through
 * random fights, moves, blackouts, ends, starts, undone ends, reloads,
 * reconnects and goblins that come and go. After every step:
 *
 * - a creature kept for its rows is never offered while the order is empty
 *   or holds a row it was kept with, and with no refusal is offered the
 *   first time the order holds rows and none of those.
 * - the server refuses at most one join of a creature between two resets:
 *   a copy with no fight, the creature's own row, or a reload.
 */
test("random fights: kept rows hold and let go as they should, and a refusal is met once between two resets", () => {
  const covered = new Map<string, number>();
  const count = (what: string) => covered.set(what, (covered.get(what) ?? 0) + 1);
  const seeds = Number(process.env.JOIN_AWAY_SEEDS ?? 60);
  for (let seed = 1; seed <= seeds; seed++) {
    const r = rng(seed);
    const seat = new Seat(table());
    // Kept apart from the page's own memory: every row id seen with the kept ones, and the refusals since a reset.
    let kept: Set<string> | null = null;
    let refusals = 0;
    const see = () => {
      const fight = fightOf(seat.page.room.store.getState().confirmed as unknown as RoomState, THISTLE);
      if (fight === "none") refusals = 0;
      if (typeof fight === "string") return;
      if (fight.own) refusals = 0;
      const rows = [...fight.rows];
      const held = rows.some((id) => kept?.has(id));
      if (kept && rows.length > 0 && !held) {
        kept = null;
        if (refusals === 0 && !fight.own) {
          assert.equal(seat.offers(), true, `seed ${seed}: free at the first rows it was not kept with`);
          count("freed");
        }
      }
      if (fight.own || held) kept = new Set([...(kept ?? []), ...rows]);
      if (kept) assert.equal(seat.offers(), false, `seed ${seed}: kept away`);
    };
    for (let i = 0; i < 80; i++) {
      const { state } = seat.table;
      const scene = state.meta.playerSceneId;
      const goblins = Object.values(state.tokens).filter((t) => t && t.sceneId === scene && t.name.startsWith("Goblin"));
      const x = r();
      if (x < 0.3) seat.show({ [pick(r, goblins)!.id]: chance(r, 0.5) });
      else if (x < 0.4) seat.dm(move(scene === "s1" ? "s2" : "s1"));
      else if (x < 0.48) seat.dm(dark(!state.meta.view.blackout));
      else if (!state.encounter) {
        const undone = chance(r, 0.4) && seat.table.undo(DM) === "ok";
        if (undone) count("undone");
        else if (!seat.table.state.encounter) seat.dm(start(...goblins.filter(() => chance(r, 0.6)).map((t) => t.id), ...(chance(r, 0.3) ? [scene === "s1" ? "thi" : "thi2"] : [])));
      } else if (x < 0.55) seat.dm(END);
      else if (x < 0.6) seat.dm(END, start(pick(r, goblins)!.id));
      else if (x < 0.72) {
        const row = state.encounter.entries[int(r, 0, Math.max(0, state.encounter.entries.length - 1))];
        if (row) seat.dm({ t: "encounter.remove", entryIds: [row.id] });
      } else if (x < 0.76) {
        seat.reload();
        kept = null;
        refusals = 0;
        count("reload");
      } else if (x < 0.8) seat.table.connect(seat.page);
      see();
      if (!seat.offers()) continue;
      if (chance(r, 0.4)) {
        seat.dismiss();
        const { encounter } = seat.page.room.store.getState().confirmed!;
        kept = new Set(encounter!.entries.map((e) => e.id));
        assert.equal(seat.offers(), false);
        count("dismissed");
        continue;
      }
      const said = seat.join(seat.table.state.meta.playerSceneId === "s1" ? "thi" : "thi2");
      if (said !== "ok") {
        refusals++;
        count("refused");
      } else count("joined");
      assert.ok(refusals <= 1, `seed ${seed}, step ${i}: refused again with no reset between, ${said}`);
      see();
    }
  }
  for (const what of ["freed", "undone", "reload", "dismissed", "refused", "joined"]) assert.ok((covered.get(what) ?? 0) > 5, `too few ${what} in ${JSON.stringify([...covered])}`);
});

