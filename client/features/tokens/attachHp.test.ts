import { page, PageInput, place, pointer, press, settled, type } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { projectState } from "#shared/project.ts";
import { actor, DM, room, token } from "#shared/testutil.ts";

/* Attach a stat block with Type one chosen for its Max HP: Attach follows the number as it stands in the field. */

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { AttachBlockDialog } = await import("./CompanionBlocks.tsx");

Object.assign(globalThis, { HTMLInputElement: PageInput, HTMLTextAreaElement: class {}, HTMLSelectElement: class {} });

let gone = () => {};
afterEach(() => gone());

test("Attach says that it waits for the Max HP, comes on as the number is typed, and one press sends that number", async () => {
  const owl = actor({ hp: { cur: 5, max: 5, temp: 0 } });
  const state = room({ tokens: { owl: token("owl", { name: "Hoot", actor: { inline: owl } }) } });
  const view = projectState(state, DM, { sceneId: "s1" });
  const store = createStore<object>(() => ({ roomId: "room", view, confirmed: view, floorView: view, you: DM, sceneId: "s1", pending: [], connection: "open", local: { selectedIds: [], multi: false } }));
  const sent: { t: string; patch?: { hp?: unknown } }[] = [];
  const at = place();
  const root = createRoot(at.root as never);
  gone = () => {
    root.unmount();
    at.remove();
    gone = () => {};
  };
  root.render(
    createElement(RoomProvider, {
      store: store as never,
      actions: { dispatch: (op: never) => sent.push(op), newId: () => "x" } as never,
      ui: { notify() {}, holdReload() {}, setTool() {}, openPanel() {}, closePanel() {} } as never,
      assets: { url: () => "/a.png" } as never,
      children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(AttachBlockDialog, { token: state.tokens.owl!, actor: owl, character: { id: "c1", name: "Bree" }, access: { dm: true, owner: true }, onClose() {} }) }),
    }),
  );
  await settled();
  // A dialog draws outside the place it was opened from.
  const all = (tag: string) => page.querySelectorAll(tag);
  const button = (words: string) => all("button").find((b) => b.textContent.startsWith(words))!;
  await pointer(button("Aboleth"));
  await pointer(all("label").find((l) => l.textContent === "Type one")!.querySelector("input")!);
  const attach = () => button("Attach");
  const field = all("input").find((i) => i.getAttribute("aria-label") === "Max HP")!;
  assert.equal(attach().getAttribute("aria-disabled"), "true");
  assert.equal(attach().getAttribute("title"), "Type the Max HP first.");
  field.focus();
  await type("14");
  assert.equal(attach().getAttribute("aria-disabled"), null, "on with the field not left");
  await press("Backspace");
  await press("Backspace");
  assert.equal(attach().getAttribute("aria-disabled"), "true", "emptied, off again");
  await type("15");
  await pointer(attach());
  assert.equal(sent.length, 1);
  assert.match(JSON.stringify(sent[0]), /"max":15\b/);
});
