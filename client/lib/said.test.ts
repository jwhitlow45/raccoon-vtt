import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, mock, test } from "node:test";
import { SAID_MS, saidMs, SaidWords, type Said } from "./said.ts";

/* A hidden region's words: spoken once, then gone from the page after ten seconds, in the node that held them. */

const page = globalThis as { rvttSaidMs?: unknown };

function region() {
  const shown: Said[] = [];
  return { shown, words: new SaidWords((said) => shown.push(said)) };
}

describe("a live region's words", () => {
  beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }));
  afterEach(() => {
    mock.timers.reset();
    delete page.rvttSaidMs;
  });

  test("they go ten seconds after they were said, from the same node", () => {
    const r = region();
    r.words.say("Goblin Warrior added.");
    mock.timers.tick(SAID_MS - 1);
    assert.deepEqual(r.shown, [{ key: 1, text: "Goblin Warrior added." }]);
    mock.timers.tick(1);
    assert.deepEqual(r.shown.slice(1), [{ key: 1, text: "" }]);
  });

  test("the same words again start a new node, and their ten seconds start over", () => {
    const r = region();
    r.words.say("Wolf added.");
    mock.timers.tick(SAID_MS - 1);
    r.words.say("Wolf added.");
    assert.deepEqual(r.shown.at(-1), { key: 2, text: "Wolf added." });
    mock.timers.tick(SAID_MS - 1);
    assert.equal(r.shown.length, 2, "the first words' timer empties nothing");
    mock.timers.tick(1);
    assert.deepEqual(r.shown.at(-1), { key: 2, text: "" });
  });

  test("a region that has gone hears no more", () => {
    const r = region();
    r.words.say("Wolf added.");
    r.words.stop();
    mock.timers.tick(SAID_MS * 2);
    assert.equal(r.shown.length, 1);
  });

  test("a run's rvttSaidMs replaces the ten seconds, and anything but a time does not", () => {
    page.rvttSaidMs = 50;
    const r = region();
    r.words.say("Wolf added.");
    mock.timers.tick(50);
    assert.equal(r.shown.at(-1)?.text, "");
    for (const bad of ["50", -1, null]) {
      page.rvttSaidMs = bad;
      assert.equal(saidMs(), SAID_MS);
    }
  });
});
