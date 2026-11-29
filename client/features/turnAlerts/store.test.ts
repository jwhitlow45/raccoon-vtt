import assert from "node:assert/strict";
import { test } from "node:test";
import { draw, emptyState, memoryStore, newEpoch, recordsOf, stateOf } from "./store.ts";

test("epochs compare as text in the order they were made, and one made above another's passes it whatever the clock reads", () => {
  const a = newEpoch(undefined, 1_764_360_000_000);
  const b = newEpoch(undefined, 1_764_360_000_001);
  assert.ok(a < b);
  assert.match(a, /^[0-9a-z]{9}[0-9a-z]{8}$/);
  // A clock stepped back a day: the epoch made above the server's still passes it.
  const mended = newEpoch(b, 1_764_273_600_000);
  assert.ok(mended > b);
  assert.notEqual(newEpoch(undefined, 5), newEpoch(undefined, 5), "two in one millisecond still differ");
});

test("a state survives its records, and records that do not parse are skipped", () => {
  const s = emptyState("e1");
  s.switch = { on: true, seq: draw(s), tap: "t1", done: true };
  s.rooms.set("ROOM0001", { open: true, seq: draw(s), row: "https://fcm.googleapis.com/fcm/send/x" });
  s.rooms.set("ROOM0002", { open: false, seq: draw(s), row: "" });
  s.endpoint = { stored: "https://fcm.googleapis.com/fcm/send/x", adopted: "https://fcm.googleapis.com/fcm/send/x", gen: draw(s) };
  s.dropped = ["https://fcm.googleapis.com/fcm/send/old"];
  const records = [...recordsOf(s)].map(([key, value]) => ({ key, value: JSON.parse(value) as unknown }));
  assert.deepEqual(stateOf(records, () => "never"), s);
  const broken = [...records, { key: "room:BAD", value: { open: "yes" } }, { key: "switch", value: null }];
  const read = stateOf(broken, () => "never");
  assert.equal(read.rooms.has("BAD"), false);
  assert.equal(read.switch, null);
  assert.equal(stateOf([], () => "fresh").epoch, "fresh", "a store with no records is a new one");
});

test("the memory store commits a change whole or not at all", async () => {
  const mem = memoryStore("e1");
  await mem.update((s) => void (s.switch = { on: true, seq: draw(s), tap: "t", done: false }));
  await assert.rejects(
    mem.update((s) => {
      s.counter = 99;
      throw new Error("no");
    }),
  );
  const s = await mem.read();
  assert.equal(s.counter, 1);
  assert.equal(s.switch?.on, true);
});
