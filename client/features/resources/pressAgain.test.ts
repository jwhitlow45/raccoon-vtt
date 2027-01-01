import { place, pointer, press, settled, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { Character } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { character, room } from "#shared/testutil.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";
import type { OnAnswer } from "../../state/types.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ClassResourceRows, RowButton } = await import("./ResourceRows.tsx");
const { SlotRows } = await import("../slots/SlotRows.tsx");
const { HitDiceRows } = await import("../slots/HitDiceRows.tsx");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");

/*
 * A double tap on Use spends one: the server may answer before its second
 * half comes, so the button is not busy by then, and the half would spend
 * another.
 */

// The test page has no layout, so nothing scrolls.
Object.assign(globalThis, { getComputedStyle: () => ({ overflowY: "visible" }) });

let leave = () => {};
afterEach(() => leave());

/** What `shows` draws, in a room whose server has answered each op by the next press. */
async function drawn(shows: ReturnType<typeof createElement>, pat?: Character) {
  const at = place();
  const root = createRoot(at.root as never);
  const sent: ClientOp[] = [];
  const store = createStore(() => ({ view: room({ characters: pat ? { pat } : {} }), you: { role: "player", memberId: "p1" }, pending: [] }));
  const dispatch = (op: ClientOp, opts?: { onAnswer?: OnAnswer }) => {
    const n = sent.push(op);
    opts?.onAnswer?.("taken");
    return n;
  };
  const actions = { dispatch, newId: () => "new" };
  root.render(createElement(RoomProvider, { store: store as never, actions: actions as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: shows }) }));
  await settled();
  leave = () => {
    root.unmount();
    at.remove();
    leave = () => {};
  };
  const named = (name: string): PageElement => {
    const all = at.root.querySelectorAll("button");
    const found = all.find((b) => (b.getAttribute("aria-label") ?? b.textContent).startsWith(name));
    assert.ok(found, `${name} among ${all.map((b) => b.getAttribute("aria-label") ?? b.textContent).join(", ")}`);
    return found;
  };
  return { named, sent };
}

/** One button that counts its presses and what it puts in the status line. */
async function one() {
  const did = { pressed: 0, said: [] as string[] };
  const status = (s: { text: string } | null) => void (s && did.said.push(s.text));
  let off: string | null = null;
  const button = () => createElement(RowButton, { off, onStatus: status, onClick: () => void did.pressed++, children: "Use" });
  const at = place();
  const root = createRoot(at.root as never);
  const draw = async () => {
    root.render(button());
    await settled();
  };
  await draw();
  leave = () => {
    root.unmount();
    at.remove();
    leave = () => {};
  };
  return {
    did,
    use: at.root.querySelectorAll("button")[0]!,
    async turnOff(why: string) {
      off = why;
      await draw();
    },
  };
}

describe("a button that spends or restores", () => {
  test("the second half of a double tap does nothing, and a press half a second after the first counts", async () => {
    const { did, use } = await one();
    await pointer(use, { at: 10_000 });
    await pointer(use, { at: 10_110 });
    assert.equal(did.pressed, 1);
    await pointer(use, { at: 10_000 + PRESS_AGAIN_MS });
    assert.equal(did.pressed, 2);
  });

  test("the half second runs from the last press that counted, so quick steady taps still count one by one", async () => {
    const { did, use } = await one();
    for (const at of [10_000, 10_300, 10_600, 10_900, 11_200]) await pointer(use, { at });
    assert.equal(did.pressed, 3);
  });

  test("a second Enter is a double tap too, and a key held down counts once however long it stays down", async () => {
    const { did, use } = await one();
    use.focus();
    await press("Enter");
    await press("Enter");
    assert.equal(did.pressed, 1);
    await new Promise((done) => setTimeout(done, PRESS_AGAIN_MS + 50));
    await press("Enter", { repeat: true });
    assert.equal(did.pressed, 1);
    await press("Enter");
    assert.equal(did.pressed, 2);
  });

  test("the half after the last use says nothing of none being left, and a later press does", async () => {
    const r = await one();
    await pointer(r.use, { at: 10_000 });
    await r.turnOff("None left.");
    await pointer(r.use, { at: 10_110 });
    assert.deepEqual(r.did, { pressed: 1, said: [] });
    await pointer(r.use, { at: 10_700 });
    assert.deepEqual(r.did, { pressed: 1, said: ["None left."] });
  });
});

describe("a double tap in a character's rows", () => {
  const pat = character("pat", {
    name: "Pat",
    classes: [{ id: "wizard", level: 5 }],
    level: 5,
    resources: [{ id: "wind", name: "Second Wind", max: 3, used: 1, reset: "shortOne" }],
    spent: { slots: [1, 0, 0, 0, 0, 0, 0, 0, 0], dice: { d6: 2 } },
  });
  const uses = () => createElement(ClassResourceRows, { characterId: "pat", target: { characterId: "pat" }, form: "list", label: "Uses" });
  const slots = () => createElement(SlotRows, { characterId: "pat", form: "full", label: "Slots" });
  const dice = () => createElement(HitDiceRows, { character: pat, actor: undefined, typed: {}, onTyped: () => {} });

  for (const [what, shows, button] of [
    ["one use of Second Wind", uses, "Use Second Wind"],
    ["one use of Second Wind back", uses, "Restore one use of Second Wind"],
    ["one spell slot", slots, "Use a level 1 spell slot"],
    ["one spell slot back", slots, "Restore a level 1 spell slot"],
    ["one Hit Point Die back", dice, "Restore a d6 Hit Point Die"],
  ] as const) {
    test(`takes ${what}, and a second press after it another`, async () => {
      const r = await drawn(shows(), pat);
      await pointer(r.named(button), { at: 10_000 });
      await pointer(r.named(button), { at: 10_110 });
      assert.equal(r.sent.length, 1);
      await pointer(r.named(button), { at: 10_600 });
      assert.equal(r.sent.length, 2);
    });
  }

  test("a press on another button counts at once", async () => {
    const r = await drawn(slots(), pat);
    await pointer(r.named("Use a level 1 spell slot"), { at: 10_000 });
    await pointer(r.named("Use a level 2 spell slot"), { at: 10_200 });
    await pointer(r.named("Restore a level 1 spell slot"), { at: 10_400 });
    assert.equal(r.sent.length, 3);
  });
});
