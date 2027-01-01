import { assertFocus, PageEvent, place, pointer, settled, type as typeText, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { Effect } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { actor, room, token } from "#shared/testutil.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { EffectsSection } = await import("./EffectsSection.tsx");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { leaveFieldFirst } = await import("../../lib/fieldFirst.ts");

/* A condition's page sends nothing before its Add or Save, so its Back asks once something in it was chosen. */

// The test page has no layout, so nothing scrolls.
Object.assign(globalThis, { getComputedStyle: () => ({ overflowY: "visible" }), CSS: { escape: (id: string) => id } });
// As the page itself does as it starts (main.tsx).
leaveFieldFirst(window);

const ASKS = "Throw away your changes?";

let leave = () => {};
afterEach(() => leave());

/** A goblin's Conditions, as the DM has them. */
async function drawn(effects: Effect[] = []) {
  const at = place();
  const root = createRoot(at.root as never);
  const sent: ClientOp[] = [];
  const said: string[] = [];
  const scope = new RoomScope();
  const draw = async (now: Effect[]) => {
    const view = room({ tokens: { gob: token("gob", { actor: { inline: actor({ effects: now }) } }) } });
    const store = createStore(() => ({ view, confirmed: view, floorView: view, sceneId: "s1", you: { role: "dm", memberId: "dm1" }, pending: [], local: { selectedIds: [], multi: false } }));
    const actions = { newId: () => "new", dispatch: (op: ClientOp) => sent.push(op) };
    const section = createElement(EffectsSection, { effects: now, target: { tokenId: "gob" }, self: { tokenId: "gob" }, selfLabel: "Goblin", canEdit: true });
    root.render(createElement(RoomProvider, { store: store as never, actions: actions as never, ui: { notify: (text: string) => said.push(text), holdReload() {} } as never, children: createElement(RoomScopeProvider, { scope, children: section }) }));
    await settled();
  };
  await draw(effects);
  leave = () => {
    root.unmount();
    at.remove();
    leave = () => {};
  };
  const names = () => at.root.querySelectorAll("button").map((b) => b.getAttribute("aria-label") ?? b.textContent);
  const button = (name: string): PageElement => {
    const found = at.root.querySelectorAll("button").find((b) => (b.getAttribute("aria-label") ?? b.textContent).startsWith(name));
    assert.ok(found, `${name} among ${names().join(", ")}`);
    return found;
  };
  let now = 10_000;
  const r = {
    sent,
    said,
    draw,
    names,
    button,
    tap: (name: string) => pointer(button(name), { at: (now += 1_000) }),
    /** A finger's tap in Safari on an iPhone: the field that has the focus keeps it. */
    touch: async (name: string) => {
      button(name).dispatchEvent(new PageEvent("click", { detail: 1, button: 0, pointerType: "touch", timeStamp: (now += 1_000) }));
      await settled();
    },
    field: (name: string) => at.root.querySelectorAll("input").find((i) => i.getAttribute("aria-label") === name) as (PageElement & { value: string }) | undefined,
    choose: async (label: string, value: string) => {
      const select = at.root.querySelectorAll("select").find((s) => s.getAttribute("aria-label") === label)! as PageElement & { value: string };
      select.value = value;
      select.dispatchEvent(new PageEvent("change"));
      await settled();
    },
    asks: () => at.root.textContent.includes(ASKS),
    words: () => at.root.textContent,
  };
  return r;
}

const poisoned: Effect = { id: "e1", key: "poisoned" } as Effect;

describe("Back on a condition's page", () => {
  test("leaves at once with nothing chosen", async () => {
    const r = await drawn();
    await r.tap("Add a condition");
    await r.tap("Poisoned");
    await r.tap("Back");
    assert.ok(!r.asks() && r.button("Poisoned"));
  });

  test("asks once a Duration is chosen, keeps the form on Keep editing, and only Discard leaves it", async () => {
    const r = await drawn();
    await r.tap("Add a condition");
    await r.tap("Poisoned");
    await r.choose("Duration", "rounds");
    await r.tap("Back");
    assert.ok(r.asks());
    await new Promise((done) => setTimeout(done, 600));
    await r.tap("Keep editing");
    assert.ok(!r.asks() && r.field("Rounds"), "the form stands as it was");
    await r.tap("Back");
    await new Promise((done) => setTimeout(done, 600));
    await r.tap("Discard");
    assert.ok(!r.field("Rounds") && r.button("Close"));
    assert.equal(r.sent.length, 0);
  });

  test("and of a condition the creature has, whose Save it is", async () => {
    const r = await drawn([poisoned]);
    await r.tap("Poisoned");
    await r.choose("Duration", "rounds");
    await r.tap("Back");
    assert.ok(r.asks());
  });

  test("hears of a number that still stands in its field, where the press takes no focus from it", async () => {
    const r = await drawn();
    await r.tap("Add a condition");
    await r.tap("Poisoned");
    r.field("Counter")!.focus();
    await typeText("3");
    assertFocus(r.field("Counter")!);
    await r.touch("Back");
    assert.ok(r.asks());
  });

  test("and so does Add, which sends it", async () => {
    const r = await drawn();
    await r.tap("Add a condition");
    await r.tap("Poisoned");
    r.field("Counter")!.focus();
    await typeText("3");
    await r.touch("Add");
    assert.deepEqual(r.sent, [{ t: "actor.effect.add", target: { tokenId: "gob" }, effect: { id: "new", key: "poisoned", level: 3 } }]);
  });

  test("the condition taken off by someone else meanwhile is told of where its page held a change, and the boxes are back", async () => {
    for (const changes of [true, false]) {
      const r = await drawn([poisoned]);
      await r.tap("Poisoned");
      if (changes) await r.choose("Duration", "rounds");
      await r.draw([]);
      assert.deepEqual(r.said, changes ? ["Poisoned was taken off meanwhile. What you changed on its page is not saved."] : []);
      await r.draw([poisoned]);
      assert.ok(r.button("Poisoned") && !r.field("Counter"), "an Undo brings the box back and no empty form");
      leave();
    }
  });

  test("and where that change was a number still being typed", async () => {
    const exhausted: Effect = { id: "e2", key: "exhaustion", level: 1 } as Effect;
    const saved: Effect = { ...poisoned, save: { ability: "con", dc: 12 } } as Effect;
    for (const [effect, open, label, number] of [
      [poisoned, "Poisoned", "Counter", "3"],
      [exhausted, "Exhaustion", "Exhaustion level", "4"],
      [saved, "Poisoned", "DC of the save that ends it", "15"],
    ] as const) {
      const r = await drawn([effect]);
      await r.tap(open);
      const field = r.field(label)!;
      field.focus();
      await typeText(number);
      await r.draw([]);
      assert.equal(r.said.length, 1, label);
      leave();
    }
    const r = await drawn([poisoned]);
    await r.tap("Poisoned");
    r.field("Counter")!.focus();
    await r.draw([]);
    assert.deepEqual(r.said, [], "a field that was only tapped holds nothing");
  });

  test("a change made while it asks takes the question back", async () => {
    const r = await drawn();
    await r.tap("Add a condition");
    await r.tap("Poisoned");
    await r.choose("Duration", "rounds");
    await r.tap("Back");
    assert.ok(r.asks());
    await r.choose("Duration", "turnStart");
    assert.ok(!r.asks());
  });
});
