import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { serverSwitch, Value } from "./value.ts";

test("a value tells its readers of a change alone, and a reader that leaves hears no more", () => {
  const value = new Value(1);
  const heard: number[] = [];
  const stop = value.subscribe(() => heard.push(value.get()));
  value.set(1);
  value.set(2);
  stop();
  value.set(3);
  assert.deepEqual([heard, value.get()], [[2], 3]);
});

describe("a switch of the server's owner", () => {
  test("is unknown until the first reader's question is answered, and asked once", async () => {
    let asks = 0;
    const s = serverSwitch(async () => ++asks === 1);
    assert.deepEqual([s.now(), asks], [null, 0], "nobody reads it, so nobody asked");
    const heard: (boolean | null)[] = [];
    s.subscribe(() => heard.push(s.now()));
    s.subscribe(() => undefined);
    assert.equal(await s.ask(), true);
    assert.deepEqual([heard, asks], [[true], 1]);
  });

  test("that could not be read counts as off, and the next reader asks again", async () => {
    const answers = [null, true];
    const s = serverSwitch(async () => answers.shift()!);
    assert.deepEqual([await s.ask(), s.now()], [false, false]);
    assert.deepEqual([await s.ask(), s.now()], [true, true]);
  });
});
