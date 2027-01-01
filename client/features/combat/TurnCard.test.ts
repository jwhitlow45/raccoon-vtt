import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { DM, room } from "#shared/testutil.ts";

/*
 * The folded turn card is one button, named "Show {title}", whose arrow ends
 * its line as every fold's does. That label hid the count the words carry,
 * so the count is the button's description (ICONS2-ASTRA-05).
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { TurnCard } = await import("./TurnCard.tsx");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { diceChoicesSlot } = await import("../dice/useDicePanel.ts");
const { RollModes } = await import("../dice/Roller.tsx");

function folded(count: number, attacks = 0): string {
  const model = { id: "t1", name: "Adult Red Dragon", label: { name: "Adult Red Dragon" }, blocks: [], left: [], checking: false, count, attacks, since: 0, loading: false, failed: false, usesLoad: { loading: false, failed: false }, rollsFailed: false };
  return renderToStaticMarkup(createElement(TurnCard, { model, folded: true, foldable: true, onShow: () => {}, onDismiss: () => {} }));
}

describe("a folded turn card", () => {
  for (const [count, words] of [[3, "3 uses"], [1, "1 use"]] as const) {
    test(`keeps its name and says "${words}" as its description`, () => {
      const markup = folded(count);
      const button = /<button[^>]*>/.exec(markup)?.[0] ?? "";
      assert.match(button, /aria-label="Show Adult Red Dragon&#x27;s turn"/);
      const id = /aria-describedby="([^"]+)"/.exec(button)?.[1];
      assert.ok(id, "described");
      assert.match(markup, new RegExp(`<span id="${id}"[^>]*>${words}</span>`));
      assert.match(markup, new RegExp(`<span>Adult Red Dragon&#x27;s turn:</span></span> <span id="${id}"`), "the words read as before");
      assert.match(markup, /<\/span><svg[^>]*>.*<\/svg><\/button>/, "the arrow is the line's last thing");
    });
  }
});

describe("a folded turn card of a creature with attacks (QOL audit Q1)", () => {
  for (const [count, attacks, words] of [[0, 2, "2 attacks"], [3, 1, "1 attack, 3 uses"], [0, 0, "0 uses"]] as const) {
    test(`says "${words}"`, () => {
      assert.match(folded(count, attacks), new RegExp(`<span id="[^"]+"[^>]*>${words}</span>`));
    });
  }
});

describe("the open card's Next roll (docs/design/design-v1-roll-clarity.md A2)", () => {
  /** The unfolded card of a creature with `attacks` attacks, beside the Dice panel's own choices, both drawn from one Room page. */
  function card(attacks: number, press?: "adv" | "dis"): string {
    const scope = new RoomScope();
    const choices = scope.get(diceChoicesSlot);
    if (press) choices.setState({ [press]: true });
    choices.getInitialState = choices.getState;
    const model = { id: "t1", name: "Skeleton 1", label: { name: "Skeleton 1" }, blocks: [], left: [], checking: false, count: 0, attacks, since: 0, loading: false, failed: false, usesLoad: { loading: false, failed: false }, rollsFailed: false };
    const store = createStore(() => ({ view: room(), roomId: "r1", connection: "open", you: DM, sceneId: "s1", local: { selectedIds: [], multi: false } }));
    return renderToStaticMarkup(
      createElement(RoomProvider, {
        store: store as never,
        actions: { dispatch: () => 1 } as never,
        ui: {} as never,
        assets: { url: () => "" } as never,
        children: createElement(RoomScopeProvider, { scope, children: createElement(TurnCard, { model, folded: false, foldable: true, onShow: () => {}, onDismiss: () => {} }) }),
      }),
    );
  }
  const pressed = (html: string) => [...html.matchAll(/<input[^>]*aria-label="(Adv|Dis), [A-Z][a-z]+"[^>]*>/g)].map((m) => `${m[1]} ${m[0].includes('checked=""')}`);

  test("stands under the title in the card's group, Adv and Dis as the Dice panel draws them, with no Secret", () => {
    const html = card(2);
    const group = /<div role="group" aria-label="For the next roll" data-card-modes=""[^>]*>/.exec(html);
    assert.ok(group);
    assert.ok(html.indexOf("Dismiss Skeleton 1") < group.index, "after the title's row");
    assert.match(html, />Next roll</);
    assert.deepEqual(pressed(html), ["Adv false", "Dis false"]);
    assert.doesNotMatch(html, /Secret/);
  });

  test("shows what the Dice panel's own choice is, pressed or not", () => {
    assert.deepEqual(pressed(card(1, "adv")), ["Adv true", "Dis false"]);
    assert.deepEqual(pressed(card(1, "dis")), ["Adv false", "Dis true"]);
  });

  test("is left out while the attacks load, or where there are none, and folded", () => {
    assert.doesNotMatch(card(0), /For the next roll/);
    assert.doesNotMatch(folded(0, 2), /For the next roll/);
  });

  test("holds no place of its own for room search, which lands on the Dice panel's", () => {
    assert.doesNotMatch(card(2), /data-search/);
    assert.match(renderToStaticMarkup(createElement(RollModes, { adv: false, dis: false, secret: false, dm: true, onPress() {} })), /data-search="dice\.next\.adv"[\s\S]*data-search="dice\.next\.dis"/);
  });
});
