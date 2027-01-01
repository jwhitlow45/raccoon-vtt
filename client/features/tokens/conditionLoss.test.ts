import { page, PageElement, place, pointer, press, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Effect } from "#shared/model.ts";
import { conditionLoss } from "./conditionLoss.ts";

/*
 * Taking a condition off: what goes with it, and a player's tap on its tile,
 * which asks first where that is more than the tap that puts it on brings
 * back. A player has no Undo for it.
 */

const effect = (over: Partial<Effect> = {}): Effect => ({ id: "e1", key: "poisoned", ...over }) as Effect;
const LASTS = { remaining: 3, boundary: "turnEnd", anchor: { tokenId: "t1" } } as unknown as Effect["duration"];

test("a plain condition loses nothing, and one with a length, a save, a spell, words or a number does", () => {
  assert.equal(conditionLoss([effect()]), null);
  assert.equal(conditionLoss([effect({ key: "exhaustion", level: 1 })]), null, "as its tile puts it on");
  assert.equal(conditionLoss([effect({ hiddenFromPlayers: true })]), null);
  assert.equal(conditionLoss([]), null);
  const lossy: Partial<Effect>[] = [{ duration: LASTS }, { ends: { at: 5, clock: "c" } as never }, { save: { ability: "con", dc: 13 } as never }, { key: "concentrating", spell: "Bless" }, { key: "readied", label: "if the door opens" }, { key: "exhaustion", level: 3 }, { level: 4 }, { key: "custom", glyph: "MV" }];
  for (const over of lossy) assert.notEqual(conditionLoss([effect(), effect({ id: "e2", ...over })]), null, JSON.stringify(over));
});

test("a group's conditions are the same ones in whatever order its creatures draw, and others with another among them", () => {
  const [one, two, three] = ["e1", "e2", "e3"].map((id) => effect({ id, duration: LASTS }));
  assert.equal(conditionLoss([two!, one!]), conditionLoss([one!, two!]));
  assert.notEqual(conditionLoss([one!, three!]), conditionLoss([one!, two!]));
});

describe("a tap on a lit tile of the action bar's Conditions", async () => {
  const { createElement } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { QuickConditions } = await import("../../canvas/TokenActionBar.tsx");
  const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
  const { noteConditionUsed } = await import("./recentConditions.ts");
  Object.assign(PageElement.prototype, { scrollIntoView() {} });

  async function drawer(first: Effect[], asks: boolean) {
    const at = place();
    const root = createRoot(at.root as never);
    const toggled: string[] = [];
    let escaped = 0;
    let effects = first;
    const draw = async () => {
      root.render(
        createElement(RoomScopeProvider, {
          scope: new RoomScope(),
          children: createElement(QuickConditions, {
            lit: (key) => (effects.some((e) => e.key === key) ? "all" : "none"),
            loses: asks ? (key) => conditionLoss(effects.filter((e) => e.key === key)) : undefined,
            onToggle: (key) => toggled.push(key),
            focusFirst: false,
            onFocused() {},
            onEscape: () => void escaped++,
          }),
        }),
      );
      await settled();
    };
    await draw();
    const tile = (name: string, group = "Conditions") => at.root.querySelector(`[aria-label="${group}"]`)!.querySelectorAll("button").find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").startsWith(name))!;
    return {
      tile,
      toggled,
      escaped: () => escaped,
      has: async (next: Effect[]) => {
        effects = next;
        await draw();
      },
      leave: async () => {
        root.unmount();
        await settled();
        at.remove();
      },
    };
  }

  test("a player's plain one comes off at once, and one with details asks: a double tap waits, and the next tap takes it off", async () => {
    const d = await drawer([effect(), effect({ id: "e2", key: "blinded", duration: LASTS })], true);
    await pointer(d.tile("Poisoned"));
    assert.deepEqual(d.toggled, ["poisoned"]);
    const asked = performance.now();
    await pointer(d.tile("Blinded"), { at: asked });
    assert.equal(d.tile("Blinded").getAttribute("aria-label"), "Blinded. Remove?");
    await pointer(d.tile("Blinded"), { at: asked + 200, detail: 2 });
    assert.deepEqual(d.toggled, ["poisoned"], "the second tap of a double tap");
    await pointer(d.tile("Blinded"), { at: asked + 1_000 });
    assert.deepEqual(d.toggled, ["poisoned", "blinded"]);
    await d.leave();
  });

  test("the question goes with Escape, a tap elsewhere, and a change to what it asked about", async () => {
    const lasting = effect({ id: "e2", key: "blinded", duration: LASTS });
    const d = await drawer([lasting], true);
    const asks = () => d.tile("Blinded").getAttribute("aria-label") !== null;
    const ask = async () => {
      await pointer(d.tile("Blinded"));
      assert.ok(asks());
    };
    await ask();
    await press("Escape");
    assert.deepEqual([asks(), d.escaped()], [false, 0], "Escape takes back the question alone");
    await ask();
    await pointer(d.tile("Charmed"));
    assert.deepEqual([asks(), d.toggled], [false, ["charmed"]]);
    await ask();
    await d.has([{ ...lasting, save: { ability: "con", dc: 13 } as never }]);
    assert.equal(asks(), false, "someone gave it a save meanwhile");
    await d.leave();
  });

  test("a double tap puts a condition on and leaves it there, a third quick tap counts from the first, and a key or a tap half a second later takes it off", async () => {
    const d = await drawer([], false);
    const first = performance.now();
    await pointer(d.tile("Prone"), { at: first });
    await d.has([effect({ key: "prone" })]);
    await pointer(d.tile("Prone"), { at: first + 200, detail: 2 });
    await pointer(d.tile("Prone"), { at: first + 490, detail: 3 });
    assert.deepEqual(d.toggled, ["prone"]);
    await pointer(d.tile("Charmed"), { at: first + 495 });
    assert.deepEqual(d.toggled, ["prone", "charmed"], "another tile's tap is a press of its own");
    await pointer(d.tile("Charmed"), { at: first + 1_000 });
    assert.deepEqual(d.toggled, ["prone", "charmed", "charmed"]);
    await press("Enter");
    await press("Enter");
    assert.deepEqual(d.toggled.slice(3), ["charmed", "charmed"], "each press of a key counts");
    await d.leave();
  });

  test("the DM's tap takes any of them off at once", async () => {
    const d = await drawer([effect({ duration: LASTS })], false);
    await pointer(d.tile("Poisoned"));
    assert.deepEqual(d.toggled, ["poisoned"]);
    await d.leave();
  });

  test("of a recent condition's two tiles, only the tapped one asks", async () => {
    noteConditionUsed("blinded");
    const d = await drawer([effect({ key: "blinded", duration: LASTS })], true);
    await pointer(d.tile("Blinded", "Recent"));
    assert.deepEqual([d.tile("Blinded", "Recent").getAttribute("aria-label"), d.tile("Blinded").getAttribute("aria-label")], ["Blinded. Remove?", null]);
    await d.leave();
  });
});
