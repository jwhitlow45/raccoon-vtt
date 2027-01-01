import { assertFocus, page, PageEvent, place, pointer, settled, type as typeText, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { Character } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { actor, character, room } from "#shared/testutil.ts";
import type { OnAnswer } from "../../state/types.ts";
import { NOT_SPENT } from "../slots/logic.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RestSection } = await import("./RestSection.tsx");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");

/*
 * What is typed under a die's "Type a roll…" is no part of the rest until
 * Spend sends it. Finish used to close the card over it without a word.
 */

// The test page has no layout, so nothing scrolls.
Object.assign(globalThis, { getComputedStyle: () => ({ overflowY: "visible" }) });

let leave = () => {};
afterEach(() => leave());

const pat = (): Character =>
  character("pat", { name: "Pat", ownerIds: ["p1"], level: 5, classes: [{ id: "fighter", level: 3 }, { id: "wizard", level: 2 }], spent: { dice: { d6: 1 } }, actor: actor({ hp: { cur: 9, max: 30, temp: 0 } }) });

/** Pat's Rest section, in a room that answers only as `answers` says. */
async function drawn() {
  const at = place();
  const root = createRoot(at.root as never);
  const sent: { op: ClientOp; answer: OnAnswer }[] = [];
  const view = room({ characters: { pat: pat() } });
  const store = createStore(() => ({ view, confirmed: view, floorView: view, sceneId: "s1", you: { role: "player", memberId: "p1" }, pending: [] as { n: number }[], local: { selectedIds: [], multi: false } }));
  const said: string[] = [];
  const actions = {
    newId: () => "new",
    dispatch(op: ClientOp, opts: { onAnswer: OnAnswer }) {
      const n = sent.push({
        op,
        answer: (...answer) => {
          store.setState((s) => ({ pending: s.pending.filter((p) => p.n !== n) }));
          opts.onAnswer(...answer);
        },
      });
      store.setState((s) => ({ pending: [...s.pending, { n }] }));
      return n;
    },
  };
  const section = createElement(RestSection, { actor: view.characters.pat!.actor as never, target: { characterId: "pat" }, character: view.characters.pat });
  const draw = (child: typeof section | null) => root.render(createElement(RoomProvider, { store: store as never, actions: actions as never, ui: { notify: (text: string) => said.push(text), holdReload() {} } as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: child }) }));
  draw(section);
  await settled();
  leave = () => {
    root.unmount();
    at.remove();
    leave = () => {};
  };
  const button = (name: string): PageElement => {
    const all = at.root.querySelectorAll("button");
    const found = all.find((b) => (b.getAttribute("aria-label") ?? b.textContent).startsWith(name));
    assert.ok(found, `${name} among ${all.map((b) => b.getAttribute("aria-label") ?? b.textContent).join(", ")}`);
    return found;
  };
  let now = 10_000;
  const r = {
    sent,
    said,
    root: at.root,
    button,
    tap: (name: string) => pointer(button(name), { at: (now += 1_000) }),
    field: (die: number) => (at.root.querySelector(`[data-hit-die="${die}"]`)?.querySelector("input") ?? null) as (PageElement & { value: string }) | null,
    /** The press of Spend, which the form of the field hears. */
    spend: async (die: number) => {
      r.field(die)!.closest("form")!.dispatchEvent(new PageEvent("submit"));
      await settled();
    },
    shut: async () => {
      draw(null);
      await settled();
    },
    answer: async (i: number, ...answer: Parameters<OnAnswer>) => {
      sent[i]!.answer(...answer);
      await settled();
    },
  };
  await r.tap("Short Rest");
  return r;
}

describe("a roll typed in the Short Rest card", () => {
  test("holds Finish while nobody has spent it, and the field says so with the focus in it", async () => {
    const r = await drawn();
    await r.tap("Type a roll for a d6");
    await typeText("6");
    await r.tap("Finish the Short Rest");
    assert.equal(r.sent.length, 0, "no rest goes without the roll");
    assert.ok(r.root.textContent.includes(NOT_SPENT));
    assertFocus(r.field(6));
    assert.equal(r.field(6)!.value, "6");
    // Spent, the rest goes.
    await r.spend(6);
    assert.deepEqual(r.sent.map((s) => s.op), [{ t: "actor.use", target: { characterId: "pat" }, use: { kind: "hitDie", die: 6, heal: 6 } }]);
    await r.answer(0, "taken");
    assert.ok(r.field(6) === null);
    assertFocus(r.button("Type a roll for a d6"));
    await r.tap("Finish the Short Rest");
    assert.deepEqual(r.sent[1]!.op, { t: "actor.rest", target: { characterId: "pat" }, kind: "short" });
  });

  test("lets Finish go once the field is empty, or its Cancel took it away", async () => {
    for (const drop of ["Type a roll for a d6", "empty"]) {
      const r = await drawn();
      await r.tap("Type a roll for a d6");
      if (drop !== "empty") {
        await typeText("6");
        await r.tap(drop);
      }
      await r.tap("Finish the Short Rest");
      assert.deepEqual(r.sent.map((s) => s.op.t), ["actor.rest"], drop);
      leave();
    }
  });

  test("on its way is part of the rest, which goes after it", async () => {
    const r = await drawn();
    await r.tap("Type a roll for a d6");
    await typeText("4");
    await r.spend(6);
    await r.tap("Finish the Short Rest");
    assert.deepEqual(r.sent.map((s) => s.op.t), ["actor.use", "actor.rest"]);
  });

  test("refused, it is there again and holds Finish", async () => {
    const r = await drawn();
    await r.tap("Type a roll for a d6");
    await typeText("4");
    await r.spend(6);
    await r.answer(0, "refused", { code: "invalid", message: "no dice left", text: "No dice left." });
    assert.equal(r.field(6)!.value, "4");
    await r.tap("Finish the Short Rest");
    assert.deepEqual(r.sent.map((s) => s.op.t), ["actor.use"]);
    assert.ok(r.root.textContent.includes(NOT_SPENT));
  });

  test("refused with its card gone by then, is said over the page", async () => {
    const r = await drawn();
    await r.tap("Type a roll for a d6");
    await typeText("4");
    await r.spend(6);
    await r.shut();
    await r.answer(0, "refused", { code: "invalid", message: "no dice left", text: "No dice left." });
    assert.deepEqual(r.said, ["No dice left."]);
  });

  test("while another is on its way, it stays", async () => {
    const r = await drawn();
    await r.tap("Type a roll for a d6");
    await typeText("4");
    await r.spend(6);
    r.field(6)!.focus();
    await typeText("2");
    await r.answer(0, "taken");
    assert.equal(r.field(6)!.value, "42", "it is not what was spent");
    assertFocus(r.field(6));
  });

  test("is kept through a look at the Long Rest, which takes no dice, and a card opened anew starts empty", async () => {
    const r = await drawn();
    await r.tap("Type a roll for a d10");
    await typeText("7");
    await r.tap("Long Rest");
    assert.ok(r.field(10) === null);
    await r.tap("Short Rest");
    assert.equal(r.field(10)!.value, "7");
    assert.ok(page.activeElement !== r.field(10), "nobody pressed Type a roll");
    await r.tap("Long Rest");
    await r.tap("Finish the Long Rest");
    assert.deepEqual(r.sent.map((s) => s.op.t), ["actor.rest"]);
    await r.answer(0, "taken");
    await r.tap("Short Rest");
    assert.ok(r.field(10) === null);
  });
});
