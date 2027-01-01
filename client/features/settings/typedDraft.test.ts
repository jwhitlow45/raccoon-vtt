import { PageEvent, place, settled, type as typeText, type PageElement, type PageInput } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { ClientOp } from "#shared/protocol.ts";
import { room } from "#shared/testutil.ts";
import { TYPED_SETTINGS_UNTIL } from "./typedDraft.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { default: SettingsPanel } = await import("../../panels/SettingsPanel.tsx");
const { TypedSettingsHold } = await import("./typedDraft.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");

/* A room name typed in Room settings used to go with the page, by Back, another tab or a closed sheet. */

// The test page has no layout, so nothing scrolls.
Object.assign(globalThis, { getComputedStyle: () => ({ overflowY: "visible" }) });

let leave = () => {};
afterEach(() => leave());

async function drawn() {
  const at = place();
  const root = createRoot(at.root as never);
  const sent: ClientOp[] = [];
  const holds = new Map<symbol, unknown>();
  const base = room();
  const store = createStore(() => ({ view: base, confirmed: base, floorView: base, sceneId: "s1", you: { role: "dm", memberId: "dm1" }, pending: [], local: { selectedIds: [], multi: false } }));
  let takes = true;
  const rename = (name: string) => store.setState((s) => ({ view: { ...s.view, meta: { ...s.view.meta, name } } }));
  const dispatch = (op: ClientOp) => {
    if (!takes) return null;
    sent.push(op);
    if (op.t === "room.update" && op.name !== undefined) rename(op.name);
    return sent.length;
  };
  const ui = { notify() {}, holdReload: (key: symbol, what: unknown) => void (what === null ? holds.delete(key) : holds.set(key, what)) };
  const scope = new RoomScope();
  const draw = async (open: boolean) => {
    const children = [createElement(TypedSettingsHold, { key: "hold" }), open ? createElement(SettingsPanel, { key: "panel", shown: true, close() {} } as never) : null];
    root.render(createElement(RoomProvider, { store: store as never, actions: { dispatch } as never, ui: ui as never, children: createElement(RoomScopeProvider, { scope, children }) }));
    await settled();
  };
  await draw(true);
  leave = () => {
    root.unmount();
    at.remove();
    leave = () => {};
  };
  const field = (words: string) => {
    const label = at.root.querySelectorAll("form").find((f) => f.textContent.includes(words))!;
    return { form: label, input: label.querySelector("input") as PageInput, save: label.querySelector("button")! };
  };
  return {
    sent,
    draw,
    store,
    rename: async (name: string) => (rename(name), await settled()),
    held: () => [...holds.values()],
    refuse: () => (takes = false),
    name: () => field("Room name"),
    feet: () => field("Feet per"),
    async typeIn(at: { input: PageInput }, text: string) {
      at.input.focus();
      at.input.setSelectionRange(0, at.input.value.length);
      if (text === "") at.input.typed("");
      else await typeText(text);
      await settled();
    },
    async save(at: { form: PageElement }) {
      at.form.dispatchEvent(new PageEvent("submit"));
      await settled();
    },
  };
}

describe("what is typed in Room settings", () => {
  test("is there again with the page opened anew, its Save on, and holds the page's own reload meanwhile", async () => {
    const r = await drawn();
    const was = r.name().input.value;
    assert.ok(was !== "" && r.name().save.disabled);
    assert.deepEqual(r.held(), []);
    await r.typeIn(r.name(), "Friday");
    await r.typeIn(r.feet(), "10");
    await r.draw(false);
    assert.deepEqual(r.held(), [{ until: TYPED_SETTINGS_UNTIL }]);
    await r.draw(true);
    assert.deepEqual([r.name().input.value, r.feet().input.value, r.name().save.disabled], ["Friday", "10", false]);
    assert.equal(r.sent.length, 0);
    await r.save(r.name());
    await r.save(r.feet());
    assert.deepEqual(r.sent, [{ t: "room.update", name: "Friday" }, { t: "room.update", settings: { feetPerCell: 10 } }]);
    assert.equal(r.name().save.disabled, true);
  });

  test("stays over a change another DM saves, and a field nobody typed in follows it", async () => {
    const r = await drawn();
    await r.rename("Tuesday");
    assert.equal(r.name().input.value, "Tuesday");
    await r.typeIn(r.name(), "Friday");
    await r.draw(false);
    await r.rename("Monday");
    await r.draw(true);
    assert.equal(r.name().input.value, "Friday");
  });

  test("goes once it reads as the room has it, and an emptied field shows the room's own again", async () => {
    const r = await drawn();
    const was = r.name().input.value;
    await r.typeIn(r.name(), "Friday");
    await r.typeIn(r.name(), was);
    assert.deepEqual(r.held(), []);
    await r.rename("Monday");
    assert.equal(r.name().input.value, "Monday");
    await r.typeIn(r.name(), "");
    assert.deepEqual([r.name().input.value, r.held().length], ["", 0]);
    await r.draw(false);
    await r.draw(true);
    assert.equal(r.name().input.value, "Monday");
  });

  test("stays where its Save could not be sent", async () => {
    const r = await drawn();
    await r.typeIn(r.name(), "Friday");
    r.refuse();
    await r.save(r.name());
    assert.equal(r.name().input.value, "Friday");
  });

  test("goes with the DM's rights, and holds nothing then", async () => {
    const r = await drawn();
    await r.typeIn(r.name(), "Friday");
    r.store.setState({ you: { role: "player", memberId: "dm1" } });
    await settled();
    assert.deepEqual(r.held(), []);
    r.store.setState({ you: { role: "dm", memberId: "dm1" } });
    await settled();
    assert.ok(r.name().input.value !== "Friday");
  });
});
