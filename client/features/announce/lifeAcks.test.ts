import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { acknowledged, fnv1a, LIFE_ACKS_KEY, lifeCardId, lifeMark, readLifeAcks, STATE_MARK, withAcknowledged, writeLifeAcks } from "./lifeAcks.ts";

function memoryStorage(): Pick<Storage, "getItem" | "setItem"> & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

describe("life acknowledgments (D-159)", () => {
  const card = lifeCardId("c1", "dying");

  test("a card id holds the character and a hash of the life word, never a name", () => {
    assert.equal(card, `life|c1|${fnv1a("dying")}`);
    assert.match(fnv1a("anything"), /^[0-9a-f]{8}$/);
  });

  test("OK on a line's mark covers that mark, and `state` once the line leaves the live ring", () => {
    const keys = withAcknowledged([], card, lifeMark("5:0"));
    assert.ok(acknowledged(keys, card, lifeMark("5:0")));
    assert.ok(acknowledged(keys, card, STATE_MARK), "250 lines later the notice came back");
    assert.ok(!acknowledged(keys, card, lifeMark("9:0")), "a new fall's line was covered by the old one");
    assert.ok(!acknowledged(keys, lifeCardId("c1", "dead"), STATE_MARK), "another life word was covered");
  });

  test("a new line's mark replaces the kept one, and `state` never does", () => {
    let keys = withAcknowledged([], card, lifeMark("5:0"));
    keys = withAcknowledged(keys, card, STATE_MARK);
    assert.deepEqual(keys, [`${card}#${lifeMark("5:0")}`]);
    keys = withAcknowledged(keys, card, lifeMark("9:0"));
    assert.deepEqual(keys, [`${card}#${lifeMark("9:0")}`]);
    assert.deepEqual(withAcknowledged([], card, STATE_MARK), [`${card}#${STATE_MARK}`]);
  });

  test("storage keeps each room and member apart, newest room first, at most 8, and a broken entry reads as none", () => {
    const store = memoryStorage();
    for (let i = 0; i < 10; i++) writeLifeAcks(`r${i}`, "p1", [`k${i}`], store);
    assert.deepEqual(readLifeAcks("r9", "p1", store), ["k9"]);
    assert.deepEqual(readLifeAcks("r9", "p2", store), []);
    assert.deepEqual(readLifeAcks("r1", "p1", store), [], "a ninth room was kept");
    store.data.set(LIFE_ACKS_KEY, "{not json");
    assert.deepEqual(readLifeAcks("r9", "p1", store), []);
    const failing = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("full"); } };
    assert.deepEqual(readLifeAcks("r1", "p1", failing), []);
    assert.doesNotThrow(() => writeLifeAcks("r1", "p1", ["k"], failing));
  });
});
