import { pointer } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { onPlayerUndoStack } from "#shared/protocol.ts";
import { DM, P1, room, template } from "#shared/testutil.ts";
import { endPages, named, roomPage } from "../../components/testing/roomPage.ts";

/*
 * Delete on a placed area, in the Area tool's row and in the Areas panel. The
 * DM's Undo brings an area back, so theirs acts at the first press. A player
 * has no Undo for one, so theirs asks first.
 */

const { createElement: h } = await import("react");
const { PRESS_AGAIN_MS } = await import("../../lib/pressAgain.ts");
const { AreaOptions } = await import("./AreaOptions.tsx");
const { default: AreasPanel } = await import("./AreasPanel.tsx");
const { areaSlot } = await import("./store.ts");

afterEach(endPages);

const PLACES = {
  row: (role: "dm" | "player") => h(AreaOptions, { role }),
  panel: () => h(AreasPanel, { close: () => {} } as never),
};

async function drawn(where: keyof typeof PLACES, role: "dm" | "player") {
  const you = role === "dm" ? DM : P1;
  const state = room();
  state.templates.a1 = template("a1", { ownerId: you.memberId });
  const page = roomPage(state, you);
  page.scope.get(areaSlot).store.setState({ selectedId: "a1" });
  await page.draw(PLACES[where](role));
  const bin = () => {
    const all = named(page.root, "button", /^Delete\b/);
    assert.equal(all.length, 1, `one Delete in the ${where}`);
    return all[0]!;
  };
  return { sent: page.sent, bin };
}

const GONE = [{ t: "template.delete", templateId: "a1" }];

for (const where of ["row", "panel"] as const) {
  test(`the DM's Delete in the ${where} takes the area at the first press, as their Undo brings it back`, async () => {
    const { sent, bin } = await drawn(where, "dm");
    await pointer(bin());
    assert.deepEqual(sent, GONE);
  });

  test(`a player's Delete in the ${where} asks, and only a second press that had time to read it takes their area`, async () => {
    assert.equal(onPlayerUndoStack(GONE[0] as never), false, "a player's Undo holds no area");
    const { sent, bin } = await drawn(where, "player");
    await pointer(bin(), { at: performance.now() });
    const asked = performance.now();
    assert.deepEqual(sent, [], "the first press asks");
    assert.match(bin().getAttribute("aria-label") ?? "", /^Delete.*\?$/);
    await pointer(bin(), { at: asked + PRESS_AGAIN_MS / 2 });
    assert.deepEqual(sent, [], "the end of a double tap is no answer");
    await pointer(bin(), { at: asked + PRESS_AGAIN_MS + 50 });
    assert.deepEqual(sent, GONE);
  });
}
