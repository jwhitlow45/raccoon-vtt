import { page, place, pointer, settled, type, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { ClientOp } from "#shared/protocol.ts";
import { character, room, token } from "#shared/testutil.ts";
import type { OnAnswer } from "../../state/types.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { CompanionForm } = await import("./CompanionsSection.tsx");

// The test page has no layout, so nothing scrolls.
Object.assign(globalThis, { getComputedStyle: () => ({ overflowY: "visible" }) });

let leave = () => {};
afterEach(() => leave());

/** Ana's form to add a companion for Bree, who stands on the map, and what it sent. */
async function drawn() {
  const at = place();
  const root = createRoot(at.root as never);
  const bree = character("bree", { name: "Bree", ownerIds: ["p1"] });
  const view = room({ characters: { bree } });
  view.tokens.bt = token("bt", { kind: "pc", actor: { ref: "bree" }, x: 5, y: 5 });
  const sent: ClientOp[] = [];
  let answer: OnAnswer = () => {};
  const store = createStore(() => ({ view, floorView: view, confirmed: view, you: { role: "player", memberId: "p1" }, sceneId: "s1", connection: "open", pending: [], online: [], local: { selectedIds: [], multi: false } }));
  const actions = {
    dispatch: (op: ClientOp, opts?: { onAnswer?: OnAnswer }) => {
      if (opts?.onAnswer) answer = opts.onAnswer;
      return sent.push(op);
    },
    newId: () => "new",
  };
  const form = createElement(CompanionForm, { formId: "f", since: 0, character: bree, shown: true, close: () => {}, onDone: () => {}, opened: 0 });
  root.render(createElement(RoomProvider, { store: store as never, actions: actions as never, ui: { tap: () => {}, notify: () => {}, holdReload: () => () => {} } as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: form }) }));
  await settled();
  leave = () => {
    root.unmount();
    at.remove();
    leave = () => {};
  };
  const labeled = (name: string): PageElement => {
    const found = at.root.querySelectorAll("input").find((el) => el.getAttribute("aria-label") === name);
    assert.ok(found, `a field ${name}`);
    return found;
  };
  return {
    sent,
    labeled,
    add: () => at.root.querySelectorAll("button").find((b) => b.textContent.startsWith("Add and place"))!,
    says: (line: string) => at.root.textContent.includes(line),
    async refuse(message: string) {
      answer("refused", { message } as never);
      await settled();
    },
  };
}

describe("the form that adds a companion", () => {
  const NO_HP = "A creature needs at least 1 HP.";

  test("the line over Add and place stays as a typed number is saved, so the press that saves it adds the companion", async () => {
    const r = await drawn();
    r.labeled("Name").focus();
    await type("Wolf");
    await pointer(r.add());
    assert.equal(r.says(NO_HP), true);
    r.labeled("HP").focus();
    await type("11");
    // Leaving the field is what the press on the button does first, before its click.
    page.activeElement.blur();
    await settled();
    assert.equal(r.says(NO_HP), true, "the line went as the field was left, and the button moved from under the press");
    await pointer(r.add());
    assert.deepEqual(r.sent.map((op) => op.t), ["token.create"]);
    assert.equal(r.says(NO_HP), false, "and the line goes once the companion is sent");
  });

  test("a refusal stands there in its place", async () => {
    const r = await drawn();
    r.labeled("Name").focus();
    await type("Wolf");
    r.labeled("HP").focus();
    await type("11");
    await pointer(r.add());
    await r.refuse("this scene is full");
    assert.equal(r.says("This scene is full"), true);
  });
});
