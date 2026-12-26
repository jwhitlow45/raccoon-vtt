import { page, place, pointer, settled, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { AdminRoom } from "./api.ts";

/* A room's Pin and its delete question, which share one row and one server call at a time. */

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomsCard } = await import("./RoomsCard.tsx");

let leave = () => {};
afterEach(() => leave());

const ROOM: AdminRoom = { id: "abcd1234", name: "Friday game", createdAt: "2026-12-01T10:00:00.000Z", lastActiveAt: "2026-12-20T10:00:00.000Z", bytes: 1000, images: 1, loaded: false, sockets: 0, pinned: false, readOnly: false } as AdminRoom;

test("Pin is off while its room's delete question stands, so a pin under way never leaves the red button deaf, and on again after it", async () => {
  const at = place();
  const root = createRoot(at.root as never);
  root.render(createElement(RoomsCard, { rooms: [ROOM], now: Date.parse("2026-12-25T10:00:00.000Z"), onChanged() {}, onSignedOut() {} }));
  await settled();
  leave = () => {
    root.unmount();
    at.remove();
    leave = () => {};
  };
  const button = (words: RegExp) => page.querySelectorAll("button").findLast((b) => words.test(b.textContent)) as PageElement;
  assert.equal(button(/^Pin/).disabled, false);
  await pointer(button(/^Delete/));
  assert.ok(button(/^Cancel/), "the question stands");
  assert.equal(button(/^Pin/).disabled, true);
  await pointer(button(/^Cancel/));
  assert.equal(button(/^Pin/).disabled, false);
});
