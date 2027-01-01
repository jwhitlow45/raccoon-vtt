import { assertFocus, pointer, settled, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { RoomState } from "#shared/model.ts";
import { DM, room, scene, template } from "#shared/testutil.ts";
import { applyTestHistory } from "../../state/testing.ts";
import { endPages, named, roomPage } from "../../components/testing/roomPage.ts";

/* ⋯ and its popover in the tools' options, on a live page: what it says, and how it goes as what it held is gone. */

const { createElement: h } = await import("react");
const { default: FogOptions } = await import("../fog/Options.tsx");
const { AreaOptions } = await import("../areas/AreaOptions.tsx");
const { areaSlot } = await import("../areas/store.ts");
const { default: BuilderOptions } = await import("../builder/Options.tsx");

afterEach(endPages);

const dots = (root: PageElement) => named(root, "button", /^More options$/)[0];
const popover = (root: PageElement) => root.querySelectorAll('[role="dialog"]').find((d) => /^More /.test(d.getAttribute("aria-label") ?? ""));

const crypt = (fogEnabled: boolean): RoomState => room({ scenes: { s1: scene("s1", { name: "Crypt", fogEnabled }) } });

test("with Fog's ⋯ open, the fog turned off on another device shuts it, and Turn fog on stands in the row", async () => {
  for (const inside of [true, false]) {
    const at = roomPage(crypt(true), DM);
    await at.draw(h(FogOptions));
    await pointer(dots(at.root)!);
    assert.ok(popover(at.root), "the set-up: it opens");
    const all = named(at.root, "button", /^Fog all/)[0]!;
    if (inside) all.focus();
    await at.changes(crypt(false));
    assert.ok(popover(at.root) === undefined, "its popover");
    assert.ok(dots(at.root) === undefined, "and ⋯ with it");
    assert.equal(named(at.root, "button", /^Turn fog on$/).length, 1);
    assertFocus(named(at.root, "button", /^Turn fog on$/)[0]!, "no focus falls to the page");
    endPages();
  }
});

test("another DM's change that leaves ⋯ what it held leaves it open", async () => {
  const at = roomPage(crypt(true), DM);
  await at.draw(h(FogOptions));
  await pointer(dots(at.root)!);
  const next = crypt(true);
  next.fogDrafts.s1 = { sceneId: "s1", rev: 1, ops: [] } as never;
  await at.changes(next);
  assert.ok(popover(at.root));
});

test("More stands over the area's settings once, and the reminders say who is told and of what", async () => {
  const state = room();
  state.templates.a1 = template("a1", { ownerId: DM.memberId });
  const at = roomPage(state, DM);
  at.scope.get(areaSlot).store.setState({ selectedId: "a1" });
  await at.draw(h(AreaOptions, { role: "dm" }));
  await pointer(dots(at.root)!);
  await settled();
  const box = popover(at.root)!;
  const group = box.querySelectorAll('[role="group"]')[0]!;
  const heading = box.querySelectorAll("div").find((d) => d.id !== "" && d.id === group.getAttribute("aria-labelledby"))!;
  assert.equal(heading.textContent, "More area options");
  assert.equal(heading.style.position, "absolute", "for a screen reader alone");
  const reminders = box.querySelectorAll('[role="group"]').find((g) => g.getAttribute("aria-label") === "Reminders")!;
  const help = box.querySelectorAll("div").find((d) => d.id !== "" && d.id === reminders.getAttribute("aria-describedby"));
  assert.equal(help?.textContent, "The DM and the creature's player are told when it:");
  const words = reminders.querySelectorAll('[role="switch"]').map((s) => s.parentElement!.textContent + s.textContent);
  assert.match(words.join("|"), /Enters.*Starts its turn in it.*Ends its turn in it/);
});

test("the builder's Undo and Redo are off with nothing to take back or bring back, as the top bar's are", async () => {
  for (const [undo, redo] of [[0, 0], [2, 0], [0, 1]] as const) {
    const at = roomPage(crypt(true), DM);
    applyTestHistory(at.store, 1);
    at.store.store.setState((s) => ({ connection: "open", history: { ...s.history!, ready: true, pending: 0, summary: { ...s.history!.summary!, play: { undo: { count: undo, ...(undo ? { head: { label: "painting" } } : {}) }, redo: { count: redo, ...(redo ? { head: { label: "painting" } } : {}) } } } } }) as never);
    await at.draw(h(BuilderOptions));
    const off = (name: RegExp) => named(at.root, "button", name)[0]!.disabled;
    assert.deepEqual([off(/^Undo/), off(/^Redo/)], [undo === 0, redo === 0]);
    endPages();
  }
});
