import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { useState } from "react";
import { hookPage } from "../../components/testing/hooks.ts";
import { useStood } from "./useStood.ts";

const MS = 3_000;
beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }));
afterEach(() => mock.timers.reset());

function page(first: string | null) {
  const hooks = hookPage();
  let set: (id: string | null) => void = () => {};
  const drawn: boolean[] = [];
  const it = hooks.mount(() => {
    const [id, setId] = useState(first);
    set = setId;
    const stands = useStood(id, MS);
    drawn.push(stands);
    return stands;
  });
  return {
    name: (id: string | null) => (set(id), hooks.settle()),
    pass: (ms: number) => (mock.timers.tick(ms), hooks.settle()),
    stands: () => it.now,
    /** What each render since the last call said. */
    drawn: () => drawn.splice(0),
    leave: () => it.unmount(),
  };
}

test("it holds once one name has stood the whole time, and a break or another name starts anew", () => {
  const p = page("crypt");
  p.pass(MS - 1);
  assert.equal(p.stands(), false);
  p.pass(1);
  assert.equal(p.stands(), true);
  p.drawn();
  p.name("cave");
  assert.ok(!p.drawn().includes(true), "another scene, from its first render");
  p.pass(MS - 1);
  p.name(null);
  p.name("cave");
  p.pass(MS - 1);
  assert.equal(p.stands(), false, "a spot showed in between");
  p.pass(1);
  assert.equal(p.stands(), true);
  p.leave();
});

test("over any run of names and waits it holds exactly while the last change is that long ago", () => {
  let state = 7;
  const random = (n: number) => (state = (state * 48_271) % 2_147_483_647) % n;
  for (let round = 0; round < 50; round++) {
    let now: string | null = null;
    let since = 0;
    const p = page(null);
    for (let i = 0; i < 40; i++) {
      if (random(2)) {
        const next = [null, "a", "b"][random(3)]!;
        if (next !== now) since = 0;
        p.name((now = next));
      } else {
        const ms = 1 + random(MS);
        since += ms;
        p.pass(ms);
      }
      assert.equal(p.stands(), now !== null && since >= MS, `round ${round}, step ${i}`);
    }
    p.leave();
  }
});
