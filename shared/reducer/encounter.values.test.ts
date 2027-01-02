import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { RoomState } from "../model.ts";
import { clientOpSchema, MAX_ENTRIES_PER_OP, type OpOf } from "../protocol.ts";
import { applyOp, type Applied } from "../reducer.ts";
import { apply, DM, entry, env, refused, room, token } from "../testutil.ts";

/** Several initiative values that name what each was typed over (docs/design/design-v1-two-at-once.md 1.2). */

type Values = OpOf<"encounter.setValues">["values"];

/** Bree, two goblins and a wolf, with no initiative yet but the wolf's 8. */
function fight(): RoomState {
  const ids = ["bree", "g1", "g2", "wolf"];
  return room({
    tokens: Object.fromEntries(ids.map((id) => [id, token(id)])),
    encounter: { rev: 1, round: 1, activeEntryId: null, startSeq: 3, entries: ids.map((id, tieOrder) => entry(`e-${id}`, { tokenId: id, value: id === "wolf" ? 8 : null, tieOrder })) },
  });
}
const save = (values: Values): OpOf<"encounter.setValues"> => ({ t: "encounter.setValues", values });
/** What a form that showed `was` for each row sends. */
const typed = (values: Record<string, [value: number | null, was: number | null]>) => save(Object.entries(values).map(([id, [value, was]]) => ({ entryId: `e-${id}`, value, was })));
const set = (state: RoomState, id: string, value: number | null) => apply(state, { t: "encounter.setValue", entryId: `e-${id}`, value });
const numbers = (state: RoomState) => Object.fromEntries(state.encounter!.entries.map((e) => [e.id.slice(2), e.value]));
function landed(state: RoomState, op: OpOf<"encounter.setValues">): Applied {
  const r = applyOp(state, op, DM, env(9));
  assert.ok(r.ok);
  return r;
}

describe("several initiative values typed at once", () => {
  const form = typed({ bree: [12, null], g1: [9, null], g2: [9, null] });

  test("a creature whose number was set meanwhile keeps it, and the others take theirs", () => {
    assert.deepEqual(numbers(apply(set(fight(), "bree", 17), form)), { bree: 17, g1: 9, g2: 9, wolf: 8 });
  });

  test("the other way round the later number stands", () => {
    assert.deepEqual(numbers(set(apply(fight(), form), "bree", 17)), { bree: 17, g1: 9, g2: 9, wolf: 8 });
  });

  test("a number cleared meanwhile, and one the form cleared, go by what the form showed", () => {
    const wolf = (value: number | null) => typed({ wolf: [value, 8] });
    assert.equal(numbers(apply(set(fight(), "wolf", null), wolf(12))).wolf, null);
    assert.equal(numbers(apply(set(fight(), "wolf", 17), wolf(null))).wolf, 17);
    assert.equal(numbers(apply(fight(), wolf(null))).wolf, null);
    assert.equal(numbers(apply(fight(), wolf(12))).wolf, 12);
    assert.equal(numbers(apply(set(fight(), "wolf", 0), typed({ wolf: [12, null] }))).wolf, 0, "0 is a number, not none");
  });

  test("a creature that left the fight is passed over", () => {
    const left = apply(fight(), { t: "encounter.remove", entryIds: ["e-g2"] });
    assert.deepEqual(numbers(apply(left, form)), { bree: 12, g1: 9, wolf: 8 });
  });

  test("a step that lands nothing writes nothing and leaves nothing to undo", () => {
    const state = set(fight(), "bree", 17);
    for (const op of [typed({ bree: [12, null] }), typed({ gone: [12, null] })]) {
      const r = landed(state, op);
      assert.deepEqual(r.touched, []);
      assert.equal(r.inverse, null);
      assert.equal(r.state.encounter, state.encounter);
    }
  });

  test("where the fight is over nothing lands, in none and in another one", () => {
    const over = apply(fight(), { t: "encounter.end" });
    assert.deepEqual(landed(over, form).touched, []);
    const other = apply(over, { t: "encounter.start", entries: [{ id: "x-bree", tokenId: "bree" }] });
    assert.deepEqual(landed(other, form).touched, []);
    assert.equal(other.encounter!.entries[0]!.value, null);
  });

  test("its Undo takes back what landed and leaves the number set meanwhile", () => {
    const state = set(fight(), "bree", 17);
    const r = landed(state, form);
    const back = apply(r.state, { t: "sys.restore", entries: r.inverse!, from: "undo", ops: [9] });
    assert.deepEqual(numbers(back), { bree: 17, g1: null, g2: null, wolf: 8 });
  });

  test("the same row twice lands once, since the second no longer meets what it names", () => {
    assert.equal(numbers(apply(fight(), save([{ entryId: "e-bree", value: 12, was: null }, { entryId: "e-bree", value: 14, was: null }]))).bree, 12);
  });

  test("a value that names nothing lands as it did, and a missing row then refuses the whole", () => {
    assert.equal(numbers(apply(set(fight(), "bree", 17), save([{ entryId: "e-bree", value: 12 }]))).bree, 12);
    const mixed = save([{ entryId: "e-g1", value: 9, was: null }, { entryId: "e-gone", value: 9 }]);
    assert.equal(refused(fight(), mixed).message, "entry is not here");
    assert.equal(refused(apply(fight(), { t: "encounter.end" }), save([{ entryId: "e-bree", value: 12 }])).code, "gone");
  });

  test("a full step of values with what they were typed over stays far below a frame", () => {
    const op = save(Array.from({ length: MAX_ENTRIES_PER_OP }, (_, i) => ({ entryId: `0199f0a0-0000-7000-8000-${String(i).padStart(12, "0")}`, value: -50, was: -50 })));
    assert.ok(clientOpSchema.safeParse(op).success);
    assert.ok(JSON.stringify(op).length < 8_000, `${JSON.stringify(op).length} bytes`);
  });
});
