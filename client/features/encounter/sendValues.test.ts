import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { applyOp } from "#shared/reducer.ts";
import { MAX_OP_AGE_MS } from "#shared/pendingOps.ts";
import type { ClientOp, Op, ServerMessage } from "#shared/protocol.ts";
import { DM, entry, pick, rng, room, token } from "#shared/testutil.ts";
import { LocalServer } from "../../dev/localServer.ts";
import { labelsOf } from "../../state/labels.ts";
import { createRoomStore } from "../../state/store.ts";
import { applyTestHistory, FakeClock } from "../../state/testing.ts";
import { rowNames, valuesNotice, valuesOps, type SentValue } from "./logic.ts";
import { saveValues, sendValues } from "./sendValues.ts";

/*
 * Several initiative values typed on one DM's page, which another DM's
 * changes cross on the way (docs/design/design-v1-two-at-once.md 1). The
 * page's own store, over a room that answers when the test says so.
 */

const fight = { rev: 0, round: 1, startSeq: 1, activeEntryId: null, entries: [entry("b", { tokenId: "bree" }), entry("g1", { tokenId: "g1" }), entry("g2", { tokenId: "g2" })] };
const start = (over: object = {}) =>
  room({ tokens: { bree: token("bree", { name: "Bree" }), g1: token("g1", { name: "Goblin", number: 1 }), g2: token("g2", { name: "Goblin", number: 2 }) }, encounter: { ...fight, ...over } as never });

function table(state = start()) {
  const server = new LocalServer(state, DM, "s1");
  const clock = new FakeClock();
  const store = createRoomStore({ roomId: "R1", you: DM, clock, random: () => 0.5, clientId: "c1" });
  let wire: { n: number; op: unknown }[] = [];
  store.setOutbox({ send: (m) => (m.t === "op" ? (wire.push({ n: m.n, op: m.op }), true) : true) });
  const hello = () => {
    const { resumeFrom } = store.prepareHello();
    store.setConnection("open");
    return resumeFrom;
  };
  store.applySnapshot(server.hello({ resumeFrom: hello(), sceneId: "s1" }));
  applyTestHistory(store, 0);
  const say = (messages: readonly (ServerMessage | null)[]) => {
    for (const m of messages) if (m?.t === "ev") store.applyEv(m);
  };
  const t = {
    store,
    server,
    value: (id: string) => server.state.encounter?.entries.find((e) => e.id === id)?.value,
    told: () => store.store.getState().toasts.map((x) => x.text),
    buttons: () => store.store.getState().toasts.map((x) => x.action?.label),
    save: (values: Record<string, number | null>, names?: ReadonlyMap<string, string>) => {
      const entries = store.store.getState().view!.encounter!.entries;
      const sent: SentValue[] = Object.entries(values).map(([entryId, value]) => ({ entryId, value, was: entries.find((e) => e.id === entryId)!.value }));
      saveValues(store.store, store, store.ui, sent, names ?? rowNames(store.store.getState().view!, entries, labelsOf(store.store.getState())));
    },
    /** Another DM's change, which reaches this page too, unless `unheard`. */
    other: (op: ClientOp, unheard = false) => {
      const ev = server.external(op as Op, DM);
      if (!unheard) say([ev]);
    },
    /** The room takes the first `n` of what the page sent, or all of it. */
    answer: (n = wire.length) => say(server.batch(wire.splice(0, n))),
    waiting: () => wire.length,
    /** The page was away: what it sent reached the room, `then` another DM did this, and one snapshot tells it all. */
    back: (...then: ClientOp[]) => {
      server.batch(wire);
      wire = [];
      for (const op of then) server.external(op as Op, DM);
      store.applySnapshot(server.hello({ resumeFrom: store.prepareHello().resumeFrom, sceneId: "s1" }));
      applyTestHistory(store, store.store.getState().pending.at(-1)?.n ?? 0);
    },
    /** The page had no connection for longer than an op may wait, and what it had sent never reached the room. */
    expire: () => {
      wire = [];
      store.suspend();
      store.setConnection("reconnecting");
      clock.advance(MAX_OP_AGE_MS + 1);
      store.applySnapshot(server.hello({ resumeFrom: hello(), sceneId: "s1" }));
      applyTestHistory(store, 0);
    },
    press: () => store.store.getState().toasts.at(-1)!.action!.run(),
  };
  return t;
}
const set = (entryId: string, value: number | null): ClientOp => ({ t: "encounter.setValue", entryId, value });
const remove = (...entryIds: string[]): ClientOp => ({ t: "encounter.remove", entryIds });

describe("several values that cross another DM's change", () => {
  test("a creature set meanwhile keeps its number, the others take theirs, and the notice puts this DM's in its place", () => {
    const t = table();
    t.save({ b: 12, g1: 9, g2: 9 });
    t.other(set("b", 17));
    t.answer();
    assert.deepEqual([t.value("b"), t.value("g1"), t.value("g2")], [17, 9, 9]);
    assert.deepEqual([t.told(), t.buttons()], [["Bree is at 17 now. You typed 12."], ["Use 12"]]);
    t.press();
    t.answer();
    assert.deepEqual([t.value("b"), t.told()], [12, []]);
  });

  test("a later save of the same rows takes the place of the notice before it, whose other rows it offers on", () => {
    const entries = ["a", "b", "c", "d"].map((id) => entry(id, { label: id.toUpperCase() }));
    const names = new Map(entries.map((e) => [e.id, e.label!]));
    const t = table(start({ entries }));
    const crossed = (values: Record<string, number>, by: number) => {
      t.save(values, names);
      for (const id of Object.keys(values)) t.other(set(id, by));
      t.answer();
    };
    crossed({ a: 12, b: 12, c: 12, d: 12 }, 17);
    const words = ["A, B, C and 1 more are not at what you typed."];
    assert.deepEqual(t.told(), words);
    crossed({ a: 5, b: 5, c: 5, d: 5 }, 20);
    assert.deepEqual(t.told(), words, "one notice, of the same words");
    t.press();
    t.answer();
    assert.deepEqual(["a", "b", "c", "d"].map(t.value), [5, 5, 5, 5], "the numbers typed last");

    const two = table(start({ entries }));
    two.save({ a: 12, b: 12 }, names);
    two.other(set("a", 17));
    two.other(set("b", 18));
    two.answer();
    two.save({ a: 5 }, names);
    two.answer();
    assert.deepEqual(two.told(), ["B is at 18 now. You typed 12."], "A has the number typed last");
  });

  test("what a later save takes over from the notice before it is no number the row has left since, and a save the room refused takes over nothing", () => {
    const entries = ["a", "b"].map((id) => entry(id, { label: id.toUpperCase() }));
    const names = new Map(entries.map((e) => [e.id, e.label!]));
    const crossed = () => {
      const t = table(start({ entries }));
      t.save({ a: 12, b: 12 }, names);
      t.other(set("a", 17));
      t.other(set("b", 18));
      t.answer();
      return t;
    };
    const own = crossed();
    own.store.dispatch(set("b", 14));
    own.answer();
    own.save({ a: 5 }, names);
    own.other(set("a", 20));
    own.answer();
    assert.deepEqual(own.told(), ["A is at 20 now. You typed 5."], "B's 14 is this page's own");
    own.press();
    own.answer();
    assert.deepEqual([own.value("a"), own.value("b")], [5, 14]);

    const refused = crossed();
    refused.server.refuses = "no";
    refused.save({ a: 5 }, names);
    refused.answer();
    refused.server.refuses = null;
    assert.equal(refused.told()[0], "A is at 17 and B at 18 now, not at what you typed.");
    refused.store.store.getState().toasts[0]!.action!.run();
    refused.answer();
    assert.deepEqual([refused.value("a"), refused.value("b")], [12, 12]);
  });

  test("a notice goes by what the room has: a row this page sets or takes out leaves it once that landed, and another DM's number for one stands in it", () => {
    const entries = ["a", "b"].map((id) => entry(id, { label: id.toUpperCase() }));
    const names = new Map(entries.map((e) => [e.id, e.label!]));
    const t = table(start({ entries }));
    t.save({ a: 12, b: 12 }, names);
    t.other(set("a", 17));
    t.other(set("b", 18));
    t.answer();
    const typed = () => t.told().filter((text) => /typed/.test(text));
    assert.deepEqual(typed(), ["A is at 17 and B at 18 now, not at what you typed."]);
    t.other(set("a", 20));
    assert.deepEqual(typed(), ["A is at 20 and B at 18 now, not at what you typed."], "another DM's newer number");
    t.store.dispatch(set("b", 14));
    t.other(set("b", 19));
    t.server.refuses = "no";
    t.answer();
    t.server.refuses = null;
    const both = ["A is at 20 and B at 19 now, not at what you typed."];
    assert.deepEqual(typed(), both, "refused, as another DM set B");
    t.store.dispatch(set("b", 14));
    assert.deepEqual(typed(), both);
    t.answer();
    assert.deepEqual(typed(), ["A is at 20 now. You typed 12."]);
    t.store.dispatch(remove("a"));
    t.answer();
    assert.deepEqual(typed(), []);

    // Auto Initiative and a roll's own total go as several values too, and no Save stands behind them.
    for (const [now, left] of [[18, []], [17, ["A is at 17 now. You typed 12."]]] as const) {
      const rolled = table(start({ entries }));
      rolled.save({ a: 12 }, names);
      rolled.other(set("a", 18));
      rolled.answer();
      rolled.store.dispatch({ t: "encounter.setValues", values: [{ entryId: "a", value: 9, was: 18 }] });
      if (now === 17) rolled.other(set("a", 17));
      rolled.answer();
      assert.deepEqual([rolled.value("a"), rolled.told()], [now === 17 ? 17 : 9, left]);
    }
    // An op too old to send never reached the room, so the row stands as the notice says.
    for (const op of [set("a", 9), remove("a"), { t: "encounter.end" }] as ClientOp[]) {
      const late = table(start({ entries }));
      late.save({ a: 12 }, names);
      late.other(set("a", 18));
      late.answer();
      late.store.dispatch(op);
      late.expire();
      assert.deepEqual([late.value("a"), late.told().filter((text) => /typed/.test(text))], [18, ["A is at 18 now. You typed 12."]], op.t);
    }
    const gone = table(start({ entries }));
    gone.save({ a: 12 }, names);
    gone.other(set("a", 18));
    gone.answer();
    gone.other(remove("a"));
    assert.deepEqual(gone.told(), [], "taken out by another DM");

    const over = table();
    over.save({ b: 12 });
    over.other(set("b", 17));
    over.answer();
    over.store.dispatch({ t: "encounter.end" });
    over.answer();
    assert.deepEqual(over.told(), []);
  });

  test("two rows of one name each have their own notice and button", () => {
    const entries = ["x", "y"].map((id) => entry(id, { label: "Lair action" }));
    const t = table(start({ entries }));
    for (const names of [rowNames({ tokens: {}, characters: {} }, entries, new Map()), new Map([["x", "Lair action"], ["y", "Lair action"]])]) {
      for (const id of ["x", "y"]) {
        t.save({ [id]: 12 }, names);
        t.other(set(id, 17));
        t.answer();
      }
      const standing = t.store.store.getState().toasts;
      assert.deepEqual(standing.map((x) => x.text), [...names.values()].map((name) => `${name} is at 17 now. You typed 12.`));
      for (const toast of standing) {
        toast.action!.run();
        t.store.ui.dismissToast(toast.id);
      }
      t.answer();
      assert.deepEqual([t.value("x"), t.value("y")], [12, 12]);
      for (const id of ["x", "y"]) t.other(set(id, 3));
    }
  });

  test("a third DM's number is safe from the notice's button, which says so again", () => {
    const t = table();
    t.save({ b: 12 });
    t.other(set("b", 17));
    t.answer();
    t.press();
    t.other(set("b", 20));
    t.answer();
    assert.equal(t.value("b"), 20);
    assert.equal(t.told().at(-1), "Bree is at 20 now. You typed 12.");
  });

  test("a change after the values landed is no news, and one settled by the same snapshot says how it stands", () => {
    const after = table();
    after.save({ b: 12 });
    after.answer();
    after.other(set("b", 17));
    assert.deepEqual(after.told(), []);
    const one = table();
    one.save({ b: 12, g1: 9 });
    one.back(set("b", 17));
    assert.deepEqual([one.value("g1"), one.told()], [9, ["Bree is at 17 now. You typed 12."]]);
  });

  test("a number cleared on either side", () => {
    const t = table(start({ entries: [entry("b", { tokenId: "bree", value: 14 }), entry("g1", { tokenId: "g1", value: 14 })] }));
    t.save({ b: null });
    t.other(set("b", 17));
    t.answer();
    assert.deepEqual([t.told(), t.buttons()], [["Bree is at 17 now. You cleared the box."], ["Clear value"]]);
    t.press();
    t.answer();
    assert.equal(t.value("b"), null);
    t.save({ g1: 12 });
    t.other(set("g1", null));
    t.answer();
    assert.equal(t.told().at(-1), "Goblin (1) has no initiative now. You typed 12.");
  });

  test("a creature that left the fight is passed over and named as it was, and one this page took out itself is not", () => {
    const t = table();
    t.save({ g1: 9, g2: 9 });
    t.other(remove("g2"));
    t.answer();
    assert.deepEqual([t.value("g1"), t.told(), t.buttons()], [9, ["Goblin (2) is no longer in the fight."], [undefined]]);
    const own = table();
    own.save({ g1: 9, g2: 9 });
    own.store.dispatch(remove("g2"));
    own.back();
    assert.deepEqual([own.value("g1"), own.told()], [9, []]);
  });

  test("the fight ended or another began: nothing is set in the new one", () => {
    for (const again of [false, true]) {
      const t = table();
      t.save({ b: 12 });
      t.other({ t: "encounter.end" });
      if (again) t.other({ t: "encounter.start", entries: [{ id: "b", tokenId: "bree" }] });
      t.answer();
      assert.deepEqual([t.value("b"), t.told()], [again ? null : undefined, ["The fight is over."]]);
    }
    const own = table();
    own.save({ b: 12 });
    own.store.dispatch({ t: "encounter.end" });
    own.back();
    assert.deepEqual(own.told(), [], "this page ended it");
  });

  test("with no connection: 12, then 14, says nothing of the 12, and two of five set meanwhile are both named", () => {
    const t = table();
    t.save({ b: 12 });
    t.save({ b: 14 });
    t.back();
    assert.deepEqual([t.value("b"), t.told()], [14, []]);
    const crossed = table();
    crossed.save({ b: 12 });
    crossed.save({ b: 14 });
    crossed.other(set("b", 17), true);
    crossed.back();
    assert.deepEqual([crossed.value("b"), crossed.told()], [17, ["Bree is at 17 now. You typed 14."]], "the 14 was typed over the 12");
    const row = table();
    row.save({ b: 12 });
    row.store.dispatch(set("b", 3));
    row.back();
    assert.deepEqual(row.told(), [], "typed in its own row since");
    const entries = ["b", "g1", "g2", "d", "e"].map((id) => entry(id, { label: id }));
    const five = table(start({ entries }));
    five.save({ b: 1, g1: 2, g2: 3, d: 4, e: 5 });
    five.other(set("b", 17), true);
    five.other(set("g1", 15), true);
    five.back();
    assert.deepEqual(["b", "g1", "g2", "d", "e"].map(five.value), [17, 15, 3, 4, 5]);
    assert.deepEqual(five.told(), ["b is at 17 and g1 at 15 now, not at what you typed."]);
  });

  test("150 values go as two steps, and the one changed between them is told of once, after both", () => {
    const entries = Array.from({ length: 150 }, (_, i) => entry(`e${i}`, { label: `E${i}` }));
    const t = table(start({ entries }));
    t.save(Object.fromEntries(entries.map((e) => [e.id, 7])));
    const { pending } = t.store.store.getState();
    assert.deepEqual(pending.map((p) => [p.op.t === "encounter.setValues" && p.op.values.length, p.group]), [[100, undefined], [50, undefined]], "an undo step each");
    t.other(set("e20", 16));
    t.other(set("e120", 17));
    t.answer();
    assert.equal(entries.filter((e) => t.value(e.id) === 7).length, 148);
    assert.deepEqual(t.told(), ["E20 is at 16 and E120 at 17 now, not at what you typed."]);
    const one = table(start({ entries }));
    sendValues(one.store.store, one.store, valuesOps(entries.map((e) => ({ entryId: e.id, value: 7, was: null }))), { oneStep: true, told() {} });
    const groups = one.store.store.getState().pending.map((p) => p.group);
    assert.ok(groups.length === 2 && groups[0] !== undefined && groups[0] === groups[1], "a roll's totals are one undo step");
  });

  test("values the room refuses, and a seat taken meanwhile, have the room's own words alone", () => {
    const t = table();
    t.server.refuses = "no";
    t.save({ b: 12 });
    t.answer();
    assert.equal(t.told().length, 1);
    assert.doesNotMatch(t.told()[0]!, /Bree/);
    const seat = table();
    seat.save({ b: 12 });
    seat.server.state = { ...(applyOp(seat.server.state, set("b", 17) as Op, DM, { seq: 99, at: "2026-01-01T00:00:00.000Z" }) as { state: typeof seat.server.state }).state };
    seat.server.viewer = { memberId: "dm1", role: "player" };
    seat.back();
    assert.deepEqual(seat.told().filter((text) => /You typed|The fight is over/.test(text)), []);
  });
});

/*
 * Random saves, row edits and removals on this page, another DM's changes among them, and answers that come one by one, all
 * at once or with a snapshot after the page was away. What holds: as a Save is answered, each row that is not at the number
 * it sent is told of once, by how it stands in the room then, unless this page changed the row again since, and nothing else is.
 */
test("every value of a save is in the room, was replaced by this page, or is told of, in any order of answers", () => {
  const seen = { told: 0, quiet: 0, over: 0 };
  for (let seed = 1; seed <= Number(process.env.MODEL_SEEDS ?? 300); seed++) {
    const r = rng(seed);
    const ids = ["a", "b", "c", "d", "e"];
    const names = new Map(ids.map((id) => [id, id.toUpperCase()]));
    const t = table(start({ entries: ids.map((id) => entry(id, { label: names.get(id)!, value: pick(r, [null, 5]) })) }));
    const started = t.server.state.encounter!.startSeq;
    /** This page's ops in order: what a Save sent, or the rows another op touches, null for the whole fight. */
    let own: { save?: Record<string, number | null>; rows: string[] | null }[] = [];
    const number = () => pick(r, [null, 1, 2, 3, 4]);
    const inView = () => t.store.store.getState().view?.encounter?.entries.map((e) => e.id) ?? [];
    /** The page hears the answers to its first `n` ops, and the notices it shows are those the room calls for. */
    const settle = (n: number, hear: () => void) => {
      const before = t.told().length;
      hear();
      const { encounter } = t.server.state;
      const now = new Map(encounter?.entries.map((e) => [e.id, e.value]));
      const due = own.slice(0, n).flatMap(({ save }, i) => {
        if (!save) return [];
        const later = own.slice(i + 1);
        if (encounter?.startSeq !== started || !encounter) {
          const ended = later.some((o) => o.rows === null);
          seen.over += ended ? 0 : 1;
          return ended ? [] : ["The fight is over."];
        }
        const ours = Object.entries(save).filter(([id]) => !later.some((o) => o.rows?.includes(id)));
        const off = ours.flatMap(([entryId, value]) => (now.has(entryId) && now.get(entryId) !== value ? [{ entryId, value, was: null, now: now.get(entryId)! }] : []));
        return valuesNotice({ off, left: ours.flatMap(([id]) => (now.has(id) ? [] : [id])) }, (id) => names.get(id)!)?.text ?? [];
      });
      const told = t.told().slice(before);
      // The same words twice show once.
      assert.deepEqual(new Set(told), new Set(due), `seed ${seed}: ${JSON.stringify(own)} in ${JSON.stringify([...now])}`);
      seen[due.length > 0 ? "told" : "quiet"]++;
      own = own.slice(n);
      for (const toast of t.store.store.getState().toasts) t.store.ui.dismissToast(toast.id);
    };
    for (let i = 0; i < 30; i++) {
      const rows = inView();
      const act = pick(r, ["save", "save", "save", "row", "out", "other", "other", "other", "theirs", "one", "all", "away", ...(i > 20 ? ["end", "over"] : [])]);
      const id = pick(r, ids);
      if (act === "save" && rows.length > 0) {
        const save = Object.fromEntries(rows.filter(() => r() < 0.5).map((row) => [row, number()]));
        if (Object.keys(save).length === 0) continue;
        t.save(save, names);
        own.push({ save, rows: Object.keys(save) });
      } else if (act === "row" && rows.includes(id)) {
        if (t.server.state.encounter?.entries.some((e) => e.id === id) !== true) continue;
        t.store.dispatch(set(id, number()));
        own.push({ rows: [id] });
      } else if (act === "end" && rows.length > 0) {
        t.store.dispatch({ t: "encounter.end" });
        own.push({ rows: null });
      } else if (act === "other") t.other(set(id, number()));
      else if (act === "theirs") t.other(remove(id));
      else if (act === "over" && r() < 0.3) t.other({ t: "encounter.end" });
      else if (act === "one" && own.length > 0) settle(1, () => t.answer(1));
      else if (act === "all") settle(own.length, () => t.answer());
      else if (act === "away") settle(own.length, () => t.back(...(r() < 0.5 ? [set(id, number())] : [])));
    }
    settle(own.length, () => t.answer());
    assert.equal(t.waiting(), 0);
  }
  assert.ok(seen.told > 200 && seen.quiet > 200 && seen.over > 10, JSON.stringify(seen));
});
