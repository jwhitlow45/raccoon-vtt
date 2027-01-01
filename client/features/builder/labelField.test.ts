import { page, PageEvent, settled, type } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { DM, room } from "#shared/testutil.ts";
import { endPages, named, roomPage } from "../../components/testing/roomPage.ts";
import type { ToolContext, ToolPointer } from "../tools.ts";

/*
 * The builder's Label mode asks for the words first. A tap on the map before
 * any gives the field the focus, since the letters typed next would switch
 * tools from the map.
 */

const { createElement: h } = await import("react");
const { builderTool } = await import("./tool.tsx");
const { default: BuilderOptions } = await import("./Options.tsx");
const { builderSlot } = await import("./store.ts");

afterEach(endPages);

const WHERE = { screen: { x: 90, y: 90 }, world: { x: 3, y: 3 }, pointerId: 1, pointerType: "mouse", button: 0, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, tokenId: null } satisfies ToolPointer;

test("a tap on the map before a word is typed asks for the text and puts the focus in its field, and the next tap places the label", async () => {
  const at = roomPage(room(), DM);
  const { store: builder } = at.scope.get(builderSlot);
  builder.setState({ mode: "label" });
  await at.draw(h(BuilderOptions));
  const view = at.store.store.getState();
  const ctx = { actions: at.actions, ui: at.store.ui, getState: () => at.store.store.getState(), scene: view.view!.scenes.s1!, role: "dm", camera: () => ({ x: 0, y: 0, scale: 30 }), scope: at.scope } as unknown as ToolContext;
  const tap = async () => {
    builderTool.pointer!.down!(WHERE, ctx);
    builderTool.pointer!.up!(WHERE, ctx);
    await settled();
    // A finger's mouse events come after its pointer's, and take the focus off whatever has it by then. The click is the last of them.
    page.activeElement.blur();
    at.root.dispatchEvent(new PageEvent("click", { detail: 1 }));
    await new Promise((done) => setTimeout(done, 5));
    await settled();
  };
  await tap();
  assert.match(at.root.textContent, /Type the label's text first\./);
  assert.deepEqual(at.sent, []);
  const [field] = named(at.root, "input", /^Label text$/);
  assert.ok(field && page.activeElement === field, "the field has the focus");
  await type("door");
  assert.equal(builder.getState().labelText, "door");
  assert.doesNotMatch(at.root.textContent, /Type the label's text first\./, "nothing is asked for any more");
  await tap();
  assert.ok(page.activeElement !== field, "with words there the map keeps the focus");
  assert.deepEqual(at.sent, [{ t: "build.label", sceneId: "s1", labelId: "new", label: { x: 3, y: 3, text: "door", size: 0.7 } }]);
});
