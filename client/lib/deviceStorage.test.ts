import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { deviceStorage, readKey, readRecord, writeKey, writeSwitch } from "./deviceStorage.ts";

/* The ways a browser refuses: no storage at all, one whose access throws (blocked site data), and one that reads and throws on a write (full). */

const was = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
const kept = new Map<string, string>();
const working = {
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, text: string) => void kept.set(key, text),
};
const refuse = (): never => {
  throw new DOMException("refused", "SecurityError");
};

const page = (localStorage: PropertyDescriptor) => Object.defineProperty(globalThis, "localStorage", { configurable: true, ...localStorage });

beforeEach(() => {
  kept.clear();
  page({ value: working });
});
afterEach(() => {
  if (was) Object.defineProperty(globalThis, "localStorage", was);
  else Reflect.deleteProperty(globalThis, "localStorage");
});

describe("what this device keeps", () => {
  test("a text is kept and read back, and a key never written reads as none", () => {
    assert.equal(writeKey("a", ""), true);
    assert.equal(readKey("a"), "", "an empty text is a text");
    assert.equal(readKey("b"), null);
  });

  test("with storage missing, blocked or full nothing throws, and a write says it was not kept", () => {
    for (const [refused, what] of [
      [{ value: undefined }, "missing"],
      [{ get: refuse }, "blocked"],
    ] as const) {
      page(refused);
      assert.equal(deviceStorage(), null, what);
      assert.equal(readKey("a"), null, what);
      assert.equal(writeKey("a", "1"), false, what);
    }
    page({ value: { getItem: refuse, setItem: refuse } });
    assert.equal(readKey("a"), null);
    assert.equal(writeKey("a", "1"), false);
  });

  test("a record that cannot be read is told from one never written", () => {
    assert.deepEqual(readRecord(working, "r"), {});
    assert.equal(readRecord(null, "r"), null);
    assert.equal(readRecord({ getItem: refuse }, "r"), null);
    for (const bad of ["{", "[]", "null", "3"]) {
      kept.set("r", bad);
      assert.equal(readRecord(working, "r"), null, bad);
    }
  });

  test("a switch is stored beside the others, and what is no switch or has no name is dropped", () => {
    kept.set("r", JSON.stringify({ a: true, b: "on", gone: true }));
    writeSwitch(working, "r", ["a", "b", "c"], "c", false);
    assert.deepEqual(JSON.parse(kept.get("r")!), { a: true, c: false });
    assert.doesNotThrow(() => writeSwitch(null, "r", ["a"], "a", true));
    assert.doesNotThrow(() => writeSwitch({ getItem: refuse, setItem: refuse }, "r", ["a"], "a", true));
  });
});
