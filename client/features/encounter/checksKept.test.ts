import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import type { LogEntry } from "#shared/model.ts";
import { checksAgain, checksKey, keepChecks, loadChecks } from "./checksKept.ts";

const check = (id: string, over: object = {}) => ({ id, at: "2026-01-01T00:00:00.000Z", kind: "event", by: null, data: { type: "concentration", tokenId: "hag", dc: 10, ...over } }) as unknown as LogEntry;
const LOG = [check("8:1"), check("9:0"), check("9:1", { ended: true, tokenId: "owl" }), check("10:0"), check("12:0"), check("13:0", { gone: true })];
const again = (kept: Parameters<typeof checksAgain>[1]) => checksAgain(LOG, kept).map((prompt) => prompt.logId);

test("a page holds the checks its tab had open and those that came while it loaded, one a Redo may bring back too, and no other in the Log", () => {
  assert.deepEqual(again({ read: "10:0", open: ["8:1", "9:1"] }), ["8:1", "12:0", "13:0"]);
  assert.deepEqual(again({ read: "13:0", open: [] }), []);
  assert.deepEqual(again(null), [], "a new tab, or a device that never had them");
});

const KEY = checksKey("room", "dm");
const real = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
const store = new Map<string, string>();
const storage = (over: object = {}) => Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), ...over } });
beforeEach(() => {
  store.clear();
  storage();
});
afterEach(() => {
  if (real) Object.defineProperty(globalThis, "sessionStorage", real);
});

test("what the tab keeps comes back, each room and member apart, and a preview keeps nothing", () => {
  const kept = { read: "10:0", open: ["8:1"] };
  keepChecks(KEY, kept);
  assert.deepEqual(loadChecks(KEY), kept);
  assert.equal(loadChecks(checksKey("room", "bree")), null);
  keepChecks(null, { read: "11:0", open: [] });
  assert.equal(loadChecks(null), null);
  assert.equal(store.size, 1);
});

test("a value the page can't read, or blocked storage, keeps nothing and breaks nothing", () => {
  for (const raw of ["{", "null", "[]", '{"read":1,"open":[]}', '{"read":"1:0"}']) {
    store.set(KEY, raw);
    assert.equal(loadChecks(KEY), null, raw);
  }
  const blocked = () => {
    throw new Error("blocked");
  };
  storage({ getItem: blocked, setItem: blocked });
  keepChecks(KEY, { read: "1:0", open: [] });
  assert.equal(loadChecks(KEY), null);
});
