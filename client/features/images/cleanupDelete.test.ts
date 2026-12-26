import { page, place, pointer, settled, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CleanupDelete } = await import("./LibraryGrid.tsx");

test("the Library's cleanup question goes as another delete starts, and does not come back by itself after it", async () => {
  const at = place();
  const root = createRoot(at.root as never);
  const deleted: string[][] = [];
  const draw = async (busy: boolean) => {
    root.render(createElement(CleanupDelete, { ids: ["a", "b"], size: "13 KB", busy, onDelete: (ids: string[]) => void deleted.push(ids) }));
    await settled();
  };
  const button = (words: string) => page.querySelectorAll("button").findLast((b) => b.textContent.startsWith(words)) as PageElement;
  const asks = () => at.root.textContent.includes("Delete 2 images?");
  await draw(false);
  await pointer(button("Delete 2 not in use"));
  assert.equal(asks(), true);
  await draw(true);
  assert.equal(asks(), false);
  await draw(false);
  assert.equal(asks(), false);
  await pointer(button("Delete 2 not in use"));
  assert.equal(asks(), true, "a press asks again");
  assert.deepEqual(deleted, []);
  root.unmount();
  at.remove();
});
