import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { cutText, storable, unstorableAt, wellFormed, wellFormedDeep, whole } from "./storable.ts";

describe("text jsonb can store", () => {
  test("half a surrogate pair is not whole, a whole pair is, and U+0000 is whole but not storable", () => {
    for (const s of ["\ud800", "a\udbffb", "\udc00", "x\udfff", "\udc00\ud800"]) assert.equal(whole(s), false, JSON.stringify(s));
    for (const s of ["", "plain", "😀", "a😀b�"]) assert.equal(whole(s), true, JSON.stringify(s));
    assert.equal(whole("a\u0000b"), true);
    assert.equal(storable("a\u0000b"), false);
    assert.equal(storable("a\ud800"), false);
    assert.equal(storable("tab\tand\u0001"), true, "other control characters are jsonb's to store");
  });

  test("wellFormed replaces each half character with U+FFFD and keeps the rest", () => {
    assert.equal(wellFormed("a\ud800b\udc00c😀"), "a�b�c😀");
    assert.equal(wellFormed("\udc00\ud800"), "��");
    const plain = "nothing to change";
    assert.equal(wellFormed(plain), plain);
  });

  test("cutText never ends inside a pair", () => {
    const smile = "😀";
    assert.equal(cutText(`ab${smile}`, 3), "ab");
    assert.equal(cutText(`ab${smile}`, 4), `ab${smile}`);
    assert.equal(cutText(`abc${smile}`, 3), "abc");
    assert.equal(cutText("abc", 10), "abc");
    assert.equal(cutText("abc", 0), "");
    for (let max = 0; max < 12; max++) assert.equal(whole(cutText(smile.repeat(5), max)), true, `cut at ${max}`);
  });

  test("wellFormedDeep makes every string and key well formed, and hands back the same value when nothing changes", () => {
    const clean = { t: "log.chat", text: "hi", list: ["a", { b: 1 }] };
    assert.equal(wellFormedDeep(clean), clean);
    assert.deepEqual(wellFormedDeep({ t: "x", text: "a\ud800", list: ["\udc00", { ["k\ud800"]: "v" }] }), { t: "x", text: "a�", list: ["�", { ["k�"]: "v" }] });
  });

  test("unstorableAt names the first string or key jsonb refuses, by its path", () => {
    assert.equal(unstorableAt({ t: "op", op: { t: "log.chat", text: "fine" }, list: [1, null, true] }), null);
    assert.equal(unstorableAt({ op: { patch: { notes: "a\ud800" } } }), "op.patch.notes");
    assert.equal(unstorableAt({ ids: ["ok", "a\u0000"] }), "ids.1");
    assert.equal(unstorableAt({ cells: { ["1,\udfff"]: true } }), "cells.1,�");
    assert.equal(unstorableAt("\ud800"), "");
    assert.equal(unstorableAt("😀"), null);
    // The first in written order, siblings and keys alike.
    assert.equal(unstorableAt({ a: "\ud800", b: "\u0000" }), "a");
    assert.equal(unstorableAt({ a: ["ok", { c: "\udc00" }], ["b\u0000"]: 1 }), "a.1.c");
    assert.equal(unstorableAt({ ok: 1, ["k\ud800"]: "\u0000", z: "\u0000" }), "k\ufffd");
  });

  test("unstorableAt walks a deep value without recursion", () => {
    let deep: unknown = "a\u0000";
    for (let i = 0; i < 100_000; i++) deep = [deep];
    assert.equal(unstorableAt(deep)?.split(".").length, 100_000);
  });
});
