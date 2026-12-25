import { assertFocus, page, place, pointer, press, settled, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { RoomState } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { actor, character, DM } from "#shared/testutil.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";
import { tower } from "../party/table.testutil.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { openerNow } = await import("../../lib/opener.ts");
const { PartyLongRest } = await import("./CharactersPanel.tsx");

// The test page has no layout, so nothing scrolls.
Object.assign(globalThis, { getComputedStyle: () => ({ overflowY: "visible" }) });

const OPEN = "Long Rest for the party";
const FINISH = "Finish the Long Rest";

let leave = () => {};
afterEach(() => leave());

const later = (ms: number) => new Promise((done) => setTimeout(done, ms));

const DAY = 86_400;
const HOUR = 3_600;

/** Three of the party with these HP, in a room whose clock stands at `t`. Bree finished a Long Rest as it stood at a whole day, which the card notes for 16 hours. */
function party(hp: { bree: number; moss: number; thorn: number }, t = DAY): RoomState {
  return tower((s) => {
    s.characters = Object.fromEntries(
      Object.entries(hp).map(([id, cur]) => [id, character(id, { name: id, ownerIds: [], party: true, ...(id === "bree" ? { longRest: { at: DAY, clock: "k1" } } : {}), actor: actor({ hp: { cur, max: 10, temp: 0 }, life: cur > 0 ? "alive" : "dying" }) })]),
    );
    s.clock = { id: "k1", rev: 0, t, shown: true, calendar: { kind: "days" } };
  });
}

/** The party's Long Rest drawn for real, in a panel with a title and a field, that has stood for longer than a question waits. */
async function drawn(view: RoomState) {
  const at = place();
  const root = createRoot(at.root as never);
  const sent: ClientOp[] = [];
  const state = (v: RoomState) => ({ view: v, floorView: v, confirmed: v, you: DM, roomId: "r1", sceneId: "g", connection: "open", pending: [], online: [], local: { selectedIds: [], multi: false } });
  const store = createStore(() => state(view));
  // As the room does before anything opens in it (useOpenerRecord).
  openerNow();
  root.render(createElement(RoomProvider, { store: store as never, actions: { dispatch: (op: ClientOp) => sent.push(op), newId: () => "new" } as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement("section", { "data-focus-home": "", tabIndex: -1 }, createElement(PartyLongRest), createElement("input")) }) }));
  await settled();
  leave = () => {
    root.unmount();
    at.remove();
    leave = () => {};
  };
  await later(PRESS_AGAIN_MS + 50);
  const buttons = () => at.root.querySelectorAll("button");
  const button = (name: string): PageElement => {
    const found = buttons().find((b) => b.textContent === name);
    assert.ok(found, `${name} among ${buttons().map((b) => b.textContent).join(", ")}`);
    return found;
  };
  return {
    root: at.root,
    title: () => at.root.querySelector("[data-focus-home]")!,
    field: () => at.root.querySelectorAll("input").at(-1)!,
    button,
    names: () => buttons().map((b) => b.textContent),
    rested: () => sent.flatMap((op) => (op.t === "actor.rest" && "characterId" in op.target ? [op.target.characterId] : [])),
    sent,
    async room(next: RoomState) {
      store.setState(state(next));
      await settled();
    },
  };
}

describe("the party's Long Rest, asked in a panel that has stood a while", () => {
  test("a press right after the card came up rests nobody and moves no clock, and one half a second later does", async () => {
    const r = await drawn(party({ bree: 4, moss: 0, thorn: 7 }));
    await pointer(r.button(OPEN));
    const asked = performance.now();
    assert.ok(page.activeElement === r.button(FINISH), "Finish has the focus, where a held or doubled Enter lands");
    await pointer(r.button(FINISH), { at: asked + 20 });
    assert.deepEqual(r.sent, []);
    assert.deepEqual(r.names(), ["Cancel", FINISH], "the card still waits for its answer");
    await pointer(r.button(FINISH), { at: asked + PRESS_AGAIN_MS + 50 });
    assert.deepEqual(r.rested().sort(), ["bree", "thorn"]);
  });

  test("a card opened again waits again", async () => {
    const r = await drawn(party({ bree: 4, moss: 0, thorn: 7 }));
    await pointer(r.button(OPEN));
    await pointer(r.button("Cancel"));
    await later(PRESS_AGAIN_MS + 50);
    await pointer(r.button(OPEN));
    await pointer(r.button(FINISH), { at: performance.now() + 20 });
    assert.deepEqual(r.sent, []);
  });

  test("a third who can rest is read before Finish counts", async () => {
    const r = await drawn(party({ bree: 4, moss: 0, thorn: 7 }));
    await pointer(r.button(OPEN));
    const asked = performance.now();
    await later(60);
    await r.room(party({ bree: 4, moss: 1, thorn: 7 }));
    assert.match(r.root.textContent, /^3 characters get all HP back/);
    await pointer(r.button(FINISH), { at: asked + PRESS_AGAIN_MS + 50 });
    assert.deepEqual(r.sent, []);
    await pointer(r.button(FINISH), { at: performance.now() + PRESS_AGAIN_MS + 50 });
    assert.deepEqual(r.rested().sort(), ["bree", "moss", "thorn"]);
  });

  test("the card closes as one goes down and another gets up, since it would read the same", async () => {
    const r = await drawn(party({ bree: 4, moss: 0, thorn: 7 }));
    await pointer(r.button(OPEN));
    const words = r.root.textContent;
    await r.room(party({ bree: 0, moss: 4, thorn: 7 }));
    assert.deepEqual(r.names(), [OPEN]);
    await pointer(r.button(OPEN), { at: performance.now() + 2 * PRESS_AGAIN_MS });
    assert.equal(r.root.textContent, words, "nobody could have told");
    assert.deepEqual(r.sent, []);
  });

  test("it closes too where a note about the clock runs out at that very moment", async () => {
    const r = await drawn(party({ bree: 4, moss: 0, thorn: 0 }));
    await pointer(r.button(OPEN));
    assert.match(r.root.textContent, /^1 character gets all HP back.*bree finished a Long Rest/);
    await r.room(party({ bree: 0, moss: 4, thorn: 0 }, DAY + 16 * HOUR));
    assert.deepEqual(r.names(), [OPEN]);
    await pointer(r.button(OPEN), { at: performance.now() + 2 * PRESS_AGAIN_MS });
    assert.match(r.root.textContent, /^1 character gets all HP back/, "it still counts one");
    assert.doesNotMatch(r.root.textContent, /finished a Long Rest/);
    assert.deepEqual(r.sent, []);
  });

  test("a note that runs out by itself leaves the card, which is read anew before Finish counts", async () => {
    const r = await drawn(party({ bree: 4, moss: 0, thorn: 7 }));
    await pointer(r.button(OPEN));
    const asked = performance.now();
    await later(60);
    await r.room(party({ bree: 4, moss: 0, thorn: 7 }, DAY + 16 * HOUR));
    assert.deepEqual(r.names(), ["Cancel", FINISH]);
    await pointer(r.button(FINISH), { at: asked + PRESS_AGAIN_MS + 50 });
    assert.deepEqual(r.sent, []);
    await pointer(r.button(FINISH), { at: performance.now() + PRESS_AGAIN_MS + 50 });
    assert.deepEqual(r.rested().sort(), ["bree", "thorn"]);
  });

  test("a wound that leaves the same ones to rest changes nothing", async () => {
    const r = await drawn(party({ bree: 4, moss: 0, thorn: 7 }));
    await pointer(r.button(OPEN));
    const asked = performance.now();
    await later(60);
    await r.room(party({ bree: 2, moss: 0, thorn: 7 }));
    await pointer(r.button(FINISH), { at: asked + PRESS_AGAIN_MS + 50 });
    assert.deepEqual(r.rested().sort(), ["bree", "thorn"]);
  });
});

describe("the focus, once the party's Long Rest card has closed", () => {
  const two = party({ bree: 4, moss: 0, thorn: 7 });
  /** The card, long enough up that Finish counts, with the focus on it. */
  async function up() {
    const r = await drawn(two);
    r.button(OPEN).focus();
    await press("Enter");
    assertFocus(r.button(FINISH));
    return r;
  }

  test("is on the button that opened it, by Finish and by Cancel", async () => {
    for (const by of [FINISH, "Cancel"]) {
      const r = await up();
      await pointer(r.button(by), { at: performance.now() + PRESS_AGAIN_MS + 50 });
      assertFocus(r.button(OPEN), by);
      leave();
    }
  });

  test("is there too where the card closed by itself, for others who would rest", async () => {
    const r = await up();
    await r.room(party({ bree: 0, moss: 4, thorn: 7 }));
    assertFocus(r.button(OPEN));
  });

  test("is on the panel's title where nobody is left to rest, since the button is off", async () => {
    const r = await up();
    await r.room(party({ bree: 0, moss: 0, thorn: 0 }));
    assert.ok(r.button(OPEN).disabled);
    assertFocus(r.title());
  });

  test("stays in a field somebody has gone on to", async () => {
    const r = await up();
    r.field().focus();
    await r.room(party({ bree: 0, moss: 4, thorn: 7 }));
    assert.deepEqual(r.names(), [OPEN]);
    assertFocus(r.field());
  });
});
