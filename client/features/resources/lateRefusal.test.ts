import { page, PageElement, PageEvent, PageInput, place, pointer, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { ClientOp } from "#shared/protocol.ts";
import { character, room } from "#shared/testutil.ts";
import type { OnAnswer } from "../../state/types.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ClassResourceRows } = await import("./ResourceRows.tsx");
const { SlotRows } = await import("../slots/SlotRows.tsx");
const { SlotsMenu } = await import("../slots/SlotsMenu.tsx");
const { useAnsweredSend } = await import("../combat/send.ts");
const { Act } = await import("../../components/kinds/index.ts");
const { PanelHere } = await import("../panels.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");

/*
 * A spend's refusal is said in the line under its list, and the store leaves
 * it to that line. With the list gone by the time the answer came nobody
 * heard, and the spend looked taken.
 */

// The test page has no layout, so nothing scrolls, and a popover closes where its button has no box.
Object.assign(globalThis, { getComputedStyle: () => ({ overflowY: "visible" }), ResizeObserver: class { observe() {} unobserve() {} disconnect() {} }, CustomEvent: PageEvent, HTMLInputElement: PageInput, HTMLTextAreaElement: class {}, HTMLSelectElement: class {} });
PageElement.prototype.getBoundingClientRect = () => ({ left: 10, top: 10, right: 110, bottom: 54, width: 100, height: 44 });

const NONE = "None are left.";
const pat = character("pat", { name: "Pat", level: 5, classes: [{ id: "wizard", level: 5 }], resources: [{ id: "wind", name: "Second Wind", max: 3, used: 1, reset: "shortOne" }] });

let leave = () => {};
afterEach(() => leave());

async function drawn(what: ReturnType<typeof createElement>) {
  const at = place();
  const root = createRoot(at.root as never);
  const answers: OnAnswer[] = [];
  const said: string[] = [];
  const store = createStore(() => ({ view: room({ characters: { pat } }), you: { role: "player", memberId: "p1" }, pending: [] }));
  const actions = { newId: () => "new", dispatch: (_op: ClientOp, opts: { onAnswer: OnAnswer }) => answers.push(opts.onAnswer) };
  const draw = async (child: ReturnType<typeof createElement> | null) => {
    root.render(createElement(RoomProvider, { store: store as never, actions: actions as never, ui: { notify: (text: string) => said.push(text), holdReload() {} } as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: child }) }));
    await settled();
  };
  await draw(what);
  leave = () => {
    root.unmount();
    at.remove();
    leave = () => {};
  };
  let now = 10_000;
  const button = (name: string): PageElement => at.root.querySelectorAll("button").find((b) => (b.getAttribute("aria-label") ?? b.textContent).startsWith(name))!;
  return {
    said,
    draw,
    press: (name: string) => pointer(button(name), { at: (now += 1_000) }),
    pick: async (words: string) => {
      const items = page.querySelectorAll('[role="menuitem"]');
      await pointer(items.find((i) => i.textContent.includes(words))!, { at: (now += 1_000) });
    },
    refuse: async () => {
      answers.at(-1)!("refused", { code: "invalid", message: NONE, text: NONE });
      await settled();
    },
    line: () => at.root.querySelectorAll('[role="status"]').map((s) => s.textContent).filter((t) => t !== ""),
  };
}

const CardSend = () => {
  const send = useAnsweredSend<"heal">();
  return createElement("div", {}, createElement(Act, { onClick: () => void send.send("heal", { t: "actor.use" } as never), children: "Heal" }), createElement("p", { role: "status" }, send.refusal ?? ""));
};

describe("a refusal of", () => {
  for (const [what, shows, button] of [
    ["a class resource's use", () => createElement(ClassResourceRows, { characterId: "pat", target: { characterId: "pat" }, form: "list", label: "Uses" }), "Use Second Wind"],
    ["a spell slot", () => createElement(SlotRows, { characterId: "pat", form: "full", label: "Slots" }), "Use a level 1 spell slot"],
    ["a turn card's deed", () => createElement(CardSend), "Heal"],
  ] as const) {
    test(`${what} stands in its line, and over the page once that is gone`, async () => {
      const r = await drawn(shows());
      await r.press(button);
      await r.refuse();
      assert.deepEqual([r.line(), r.said], [[NONE], []]);
      await r.press(button);
      await r.draw(null);
      await r.refuse();
      assert.deepEqual(r.said, [NONE]);
    });

    test(`${what} is said over the page with its panel in a phone's hidden sheet`, async () => {
      const inSheet = (shown: boolean) => createElement(PanelHere, { id: "characters", shown }, shows());
      const r = await drawn(inSheet(true));
      await r.press(button);
      await r.draw(inSheet(false));
      await r.refuse();
      assert.deepEqual([r.line(), r.said], [[], [NONE]]);
    });
  }
});

test("a slot spent from the quick band's menu, refused with the menu shut by then, is said over the page", async () => {
  for (const shuts of ["the menu", "the band"]) {
    const r = await drawn(createElement(SlotsMenu, { character: pat }));
    await r.press("");
    await r.pick("Level 1");
    await (shuts === "the menu" ? r.press("") : r.draw(null));
    await r.refuse();
    assert.deepEqual(r.said, [NONE], shuts);
    leave();
  }
});

describe("the next press after a refusal", () => {
  test("leaves a list's line until its own answer", async () => {
    const r = await drawn(createElement(SlotRows, { characterId: "pat", form: "full", label: "Slots" }));
    await r.press("Use a level 1 spell slot");
    await r.refuse();
    await r.press("Use a level 1 spell slot");
    assert.deepEqual(r.line(), [NONE]);
  });

  test("clears a turn card's line at once", async () => {
    const r = await drawn(createElement(CardSend));
    await r.press("Heal");
    await r.refuse();
    await r.press("Heal");
    assert.deepEqual(r.line(), []);
  });
});
