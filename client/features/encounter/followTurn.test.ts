import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { InitEntry } from "#shared/model.ts";
import { token as tok } from "#shared/testutil.ts";
import { turnToken } from "./followTurn.ts";

const entry = (id: string, over: Partial<InitEntry> = {}): InitEntry => ({ id, value: 10, tieOrder: 0, hidden: false, reactionUsed: false, inLair: false, ...over });

describe("the DM's camera follows the turn", () => {
  const tokens = {
    gob: tok("gob", { x: 4, y: 6 }),
    ogre: tok("ogre", { x: 10, y: 2, size: "large" }),
    far: tok("far", { sceneId: "s2", x: 4, y: 6 }),
    thorn: tok("thorn", { x: 1, y: 1, actor: { ref: "c-thorn" } }),
  };

  test("to the active token on this scene", () => {
    const encounter = { activeEntryId: "e2", entries: [entry("e1", { tokenId: "gob" }), entry("e2", { tokenId: "ogre" })] };
    assert.equal(turnToken(encounter, tokens, "s1"), "ogre");
  });

  test("a row for a character finds that character's token", () => {
    const encounter = { activeEntryId: "e1", entries: [entry("e1", { characterId: "c-thorn" })] };
    assert.equal(turnToken(encounter, tokens, "s1"), "thorn");
  });

  test("nowhere to go: no fight, nobody acting, or a token on another scene", () => {
    assert.equal(turnToken(null, tokens, "s1"), null);
    assert.equal(turnToken({ activeEntryId: null, entries: [entry("e1", { tokenId: "gob" })] }, tokens, "s1"), null);
    assert.equal(turnToken({ activeEntryId: "e1", entries: [entry("e1", { tokenId: "far" })] }, tokens, "s1"), null);
    assert.equal(turnToken({ activeEntryId: "e1", entries: [entry("e1", { tokenId: "gone" })] }, tokens, "s1"), null);
  });
});

test("the setting starts off, and another window's change of it waits for the next load, unlike the sounds", async (t) => {
  const kept = new Map<string, string>();
  const win = new EventTarget();
  const page = { window: win, localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) } };
  const before = Object.keys(page).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  for (const [name, value] of Object.entries(page)) Object.defineProperty(globalThis, name, { configurable: true, value });
  t.after(() => {
    for (const [name, was] of before) {
      if (was) Object.defineProperty(globalThis, name, was);
      else Reflect.deleteProperty(globalThis, name);
    }
  });
  const load = async (n: number) => (await import(`./followTurn.ts?page=${n}`)) as typeof import("./followTurn.ts");
  const here = await load(1);
  assert.equal(here.followsTurn(), false);
  here.setFollowTurn(true);
  assert.equal(kept.get("rvtt.followTurn"), "on");
  kept.set("rvtt.followTurn", "off");
  win.dispatchEvent(Object.assign(new Event("storage"), { key: "rvtt.followTurn", newValue: "off" }));
  assert.equal(here.followsTurn(), true);
  assert.equal((await load(2)).followsTurn(), false);
});
