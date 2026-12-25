import { assertFocus, place, pointer, settled, type, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import type { ReactNode } from "react";
import type { PartyGroup, SavedEncounterMonster } from "#shared/model.ts";
import { customMonster, DM, room } from "#shared/testutil.ts";
import { LocalServer } from "../../dev/localServer.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";
import { createRoomStore } from "../../state/store.ts";
import { FakeClock, FakeOutbox } from "../../state/testing.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useStore } = await import("zustand");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { Builder } = await import("./EncountersPanel.tsx");
const { openKept } = await import("./keep.ts");
const { keptEncounterSlot } = await import("./kept.ts");
const { PartyEditor } = await import("./PartyEditor.tsx");
const { followRows } = await import("./rows.ts");

/*
 * A party's levels and an encounter's monsters have no ids of their own, and
 * the same encounter may be changed from another device while they stand on
 * the page. What is asked, pressed or typed in a row belongs to that row
 * alone, wherever it stands by then, and to none once it has gone.
 */

type Letters = readonly ((value: string) => string)[];
const ALIKE: Letters = [(v) => v, (v) => v[0]!];
const rowsOf = (...values: string[]) => values.map((value, i) => ({ id: `${i}`, value }));
const names = (rows: ReturnType<typeof rowsOf>, next: string[]) => followRows(rows, next, ALIKE).map((row) => (row.id.startsWith("row-") ? "new" : row.id));

describe("the rows of a list changed from outside", () => {
  test("a value keeps its row wherever it stands, and one that joins gets a row of its own", () => {
    assert.deepEqual(names(rowsOf("a1", "b1", "c1"), ["c1", "a1"]), ["2", "0"]);
    assert.deepEqual(names(rowsOf("a1", "b1"), ["x1", "a1", "b1"]), ["new", "0", "1"]);
  });

  test("a value that changed keeps the row of the one it is like", () => {
    assert.deepEqual(names(rowsOf("a1", "b1"), ["b2", "a1"]), ["1", "0"]);
  });

  test("two the same are paired in their order, and where one of them went neither row stands for the other", () => {
    assert.deepEqual(names(rowsOf("a1", "a1", "b1"), ["b1", "a1", "a1"]), ["2", "0", "1"]);
    assert.deepEqual(names(rowsOf("a1", "a1", "b1"), ["a1", "b1"]), ["new", "2"]);
    assert.deepEqual(names(rowsOf("a1", "a2"), ["a3"]), ["new"]);
  });
});

// The test page has no layout, so nothing scrolls and no size changes.
Object.assign(globalThis, {
  getComputedStyle: () => ({ overflowY: "visible", width: "0px" }),
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
});

let leave = () => {};
afterEach(() => leave());

/** The editor over a party its caller holds. `sent` is every party it asked for, and `outside` another device's change. */
async function editor(party: PartyGroup[]) {
  const at = place();
  const root = createRoot(at.root as never);
  const sent: string[] = [];
  let now: PartyGroup[] | null = party;
  const text = (groups: PartyGroup[] | null) => groups?.map((g) => `${g.count} at ${g.level}`).join(", ") ?? "the room's";
  const draw = (): ReactNode =>
    createElement(PartyEditor, {
      party: now,
      roomParty: { groups: [], unleveled: [] },
      onChange(next) {
        now = next;
        sent.push(text(next));
        root.render(draw());
      },
    });
  root.render(draw());
  await settled();
  leave = () => {
    root.unmount();
    at.remove();
    leave = () => {};
  };
  const all = (selector: string) => at.root.querySelectorAll(selector);
  return {
    sent,
    field: (i: number) => all("input")[i]!,
    level: (i: number) => all("select")[i]!,
    removes: () => all('[data-kind="removeIcon"]'),
    button: (name: string): PageElement => all("button").find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name)!,
    async outside(next: PartyGroup[] | null) {
      now = next;
      root.render(draw());
      await settled();
    },
  };
}

const LATER = PRESS_AGAIN_MS + 50;
/** How far the presses of one test have run ahead of the page's time. A question lapses for one too far ahead. */
let clock = 0;
beforeEach(() => void (clock = 0));
/** A press later than every one before it in its test, by its own time, which no guard takes for the end of a double tap. */
const tap = (on: PageElement) => pointer(on, { at: performance.now() + (clock += 2 * LATER) });

describe("the party editor's levels", () => {
  test("a count half typed goes to its own level after another device took away the one over it", async () => {
    const party = await editor([{ count: 4, level: 3 }, { count: 1, level: 5 }]);
    party.field(1).focus();
    await type("2");
    await party.outside([{ count: 1, level: 5 }]);
    party.field(0).blur();
    await settled();
    assert.deepEqual(party.sent, ["12 at 5"]);
  });

  test("a count half typed in a level that another device took away reaches no other level", async () => {
    const party = await editor([{ count: 4, level: 3 }, { count: 1, level: 5 }]);
    party.field(0).focus();
    await type("2");
    await party.outside([{ count: 1, level: 5 }]);
    party.field(0).blur();
    await settled();
    assert.deepEqual(party.sent, []);
  });

  test("a yes to one level takes away that one, wherever it stands by then", async () => {
    const party = await editor([{ count: 4, level: 3 }, { count: 1, level: 5 }]);
    await tap(party.removes()[1]!);
    await party.outside([{ count: 2, level: 8 }, { count: 4, level: 3 }, { count: 1, level: 5 }]);
    assert.deepEqual(party.removes().map((b) => b.getAttribute("aria-label")), ["Remove this level", "Remove this level", "Remove this level?"]);
    await tap(party.removes()[2]!);
    assert.deepEqual(party.sent, ["2 at 8, 4 at 3"]);
  });

  test("the row over a removed one keeps what was typed in it, and the focus goes to the next level's Remove, then to the last one's, then to Add a level", async () => {
    const party = await editor([{ count: 4, level: 3 }, { count: 1, level: 5 }, { count: 2, level: 7 }]);
    const kept = party.field(2);
    for (const [i, left] of [[1, 1], [1, 0]] as const) {
      await tap(party.removes()[i]!);
      await tap(party.removes()[i]!);
      assertFocus(party.removes()[left]!, `after the one at ${i} went`);
      if (left === 1) assert.equal(party.field(1), kept, "the level under it is drawn anew");
    }
    await tap(party.removes()[0]!);
    await tap(party.removes()[0]!);
    assertFocus(party.button("Add a level"), "with none left");
    assert.deepEqual(party.sent, ["4 at 3, 2 at 7", "4 at 3", ""]);
  });

  test("a second level like the first is a row of its own under it, and a count half typed as the party goes back to the room's is dropped", async () => {
    const party = await editor([{ count: 1, level: 1 }]);
    const first = party.field(0);
    await tap(party.button("Add a level"));
    assert.equal(party.field(0), first, "the first level is drawn anew");
    party.field(1).focus();
    await type("6");
    await party.outside(null);
    assert.deepEqual(party.sent, ["1 at 1, 1 at 1"]);
  });
});

/** The builder open on a saved encounter of these monsters, over a room of its own. `outside` is another DM's save. */
async function builder(monsters: SavedEncounterMonster[]) {
  const library = Object.fromEntries(["goblin", "ogre", "wolf"].map((id) => [id, customMonster(id, { name: id })]));
  const server = new LocalServer(room({ monsters: library, savedEncounters: { crypt: { id: "crypt", rev: 0, name: "Crypt", monsters } } }), DM, "s1");
  const store = createRoomStore({ roomId: "R1", you: DM, clock: new FakeClock(), random: () => 0.5, clientId: "c1" });
  store.setOutbox(new FakeOutbox());
  const hello = store.prepareHello();
  store.setConnection("open");
  store.applySnapshot(server.hello({ resumeFrom: hello.resumeFrom, sceneId: "s1" }));
  const scope = new RoomScope();
  const kept = scope.get(keptEncounterSlot);
  openKept(kept, store.store, "crypt");
  const Open = () => {
    const open = useStore(kept.store, (s) => s.open);
    return open && createElement(Builder, { open, srd: { list: [], byId: new Map(), failed: false }, close() {} });
  };
  const at = place();
  const root = createRoot(at.root as never);
  root.render(createElement(RoomScopeProvider, { scope, children: createElement(RoomProvider, { store: store.store, actions: store, ui: store.ui, assets: { url: () => "" }, children: createElement(Open) } as never) }));
  await settled();
  leave = () => {
    root.unmount();
    at.remove();
    scope.dispose();
    leave = () => {};
  };
  const named = (tag: string, words: RegExp) => at.root.querySelectorAll(tag).filter((el) => words.test(el.getAttribute("aria-label") ?? ""));
  return {
    count: (name: string) => named("input", new RegExp(`^How many ${name}$`))[0]!,
    removes: () => named("button", /^Remove (goblin|ogre|wolf)/),
    holds: () => kept.store.getState().open!.editing.draft.monsters.map((m) => `${m.count} ${"monsterId" in m ? m.monsterId : m.srdId}`),
    async outside(next: SavedEncounterMonster[]) {
      const ev = server.external({ t: "savedEncounter.update", encounterId: "crypt", patch: { monsters: next } }, { memberId: "dm2", role: "dm" });
      assert.ok(ev?.t === "ev");
      store.applyEv(ev);
      await settled();
    },
  };
}

describe("an encounter's monsters", () => {
  const goblins = { monsterId: "goblin", count: 2 };
  const ogre = { monsterId: "ogre", count: 1 };
  const wolf = { monsterId: "wolf", count: 1 };

  test("a count half typed goes to its own monster after another device took away the one over it", async () => {
    const crypt = await builder([goblins, ogre, wolf]);
    crypt.count("ogre").focus();
    await type("2");
    await crypt.outside([ogre, wolf]);
    crypt.count("ogre").blur();
    await settled();
    assert.deepEqual(crypt.holds(), ["12 ogre", "1 wolf"]);
  });

  test("a yes to one monster takes away that one, wherever it stands by then, and the focus goes to the next one's Remove", async () => {
    const crypt = await builder([goblins, ogre, wolf]);
    await tap(crypt.removes()[1]!);
    await crypt.outside([ogre, wolf]);
    assert.deepEqual(crypt.removes().map((b) => b.getAttribute("aria-label")), ["Remove ogre?", "Remove wolf"]);
    await tap(crypt.removes()[0]!);
    assert.deepEqual(crypt.holds(), ["1 wolf"]);
    assertFocus(crypt.removes()[0]!, "after the ogre went");
  });
});
