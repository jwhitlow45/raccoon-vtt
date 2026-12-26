import { assertFocus, PageElement, PageInput, place, pointer, press, settled, type } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { MAX_LIGHT_FT, type TokenLight } from "#shared/model.ts";
import { room } from "#shared/testutil.ts";
import type { LightShows } from "./LightChip.tsx";
import { clampFeet } from "./presets.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { LightChip, LightChoices, stepFeet, takesFeet } = await import("./LightChip.tsx");

describe("a light's feet fields", () => {
  test("take digits with one point at most, and nothing clampFeet would read as no light", () => {
    for (const text of ["", "0", "20", "7.5", "7.", ".5", "0005"]) assert.equal(takesFeet(text), true, text);
    for (const text of ["2x", "20ft", "-5", "+5", "1e2", "7.5.", "1 0", "٣", "Infinity"]) assert.equal(takesFeet(text), false, text);
    assert.equal(clampFeet(Number("20ft")), 0, "what a letter would do to the light");
  });

  test("Up and Down go to the next multiple of 5, as the browser stepped them", () => {
    assert.equal(stepFeet("20", 1), "25");
    assert.equal(stepFeet("20", -1), "15");
    assert.equal(stepFeet("22", 1), "25");
    assert.equal(stepFeet("22", -1), "20");
    assert.equal(stepFeet("7.5", 1), "10");
    assert.equal(stepFeet("7.5", -1), "5");
  });

  test("a step stays between 0 and the largest radius, and starts an empty box from 0", () => {
    assert.equal(stepFeet("0", -1), "0");
    assert.equal(stepFeet("3", -1), "0");
    assert.equal(stepFeet(String(MAX_LIGHT_FT), 1), String(MAX_LIGHT_FT));
    assert.equal(stepFeet("500", -1), String(MAX_LIGHT_FT));
    for (const text of ["", "."]) {
      assert.equal(stepFeet(text, 1), "5");
      assert.equal(stepFeet(text, -1), "0");
    }
  });
});

describe("Custom, chosen for a creature's light", () => {
  let leave = () => {};
  afterEach(() => leave());

  /** The choices of a creature that carries `light`, and what they send. */
  async function drawn(light: TokenLight | undefined) {
    const at = place();
    const root = createRoot(at.root as never);
    const sent: (TokenLight | null)[] = [];
    const view = room();
    const store = createStore(() => ({ view, floorView: view, local: { selectedIds: [], multi: false } }));
    root.render(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: { holdReload() {} } as never, assets: {} as never, children: createElement(LightChoices, { light, onChoose: (next: TokenLight | null) => void sent.push(next) }) }));
    await settled();
    leave = () => {
      root.unmount();
      at.remove();
      leave = () => {};
    };
    const inputs = () => at.root.querySelectorAll("input") as PageInput[];
    return {
      sent,
      radio: (name: string) => inputs().find((i) => i.type === "radio" && i.closest("label")!.textContent.includes(name))!,
      fields: () => inputs().filter((i) => i.type !== "radio"),
      button: (name: string): PageElement | undefined => at.root.querySelectorAll("button").find((b) => b.textContent.includes(name)),
    };
  }

  test("sends nothing, and Cancel goes back to the light that holds, with the focus on it", async () => {
    for (const [light, holds] of [[undefined, "None"], [{ bright: 15, dim: 30 }, "Lamp"]] as const) {
      const c = await drawn(light);
      await pointer(c.radio("Custom"));
      assert.equal(c.radio("Custom").checked, true);
      const [bright] = c.fields();
      assert.notEqual(c.button("Cancel")!.parentElement!.style.visibility, "hidden");
      bright!.focus();
      bright!.setSelectionRange(0, 9);
      await type("45");
      await pointer(c.button("Cancel")!);
      assert.deepEqual([c.fields().length, c.button("Cancel"), c.radio(holds).checked], [0, undefined, true], `${holds} again`);
      assertFocus(c.radio(holds));
      await pointer(c.radio("Custom"));
      assert.equal(c.fields()[0]!.value, String(light?.bright ?? 20), "what was typed is gone");
      assert.deepEqual(c.sent, []);
      leave();
    }
  });

  test("with such a light on, Cancel shows only while a typed distance is not the light's, puts both back and leaves Custom chosen", async () => {
    const c = await drawn({ bright: 7, dim: 3 });
    const shown = () => c.button("Cancel")!.parentElement!.style.visibility !== "hidden";
    assert.deepEqual([c.radio("Custom").checked, shown()], [true, false]);
    const [bright, dim] = c.fields();
    for (const [field, text] of [[bright!, "45"], [dim!, "9"]] as const) {
      field.focus();
      field.setSelectionRange(0, 9);
      await type(text);
      assert.equal(shown(), true, `${text} typed`);
      await pointer(c.button("Cancel")!);
      assert.deepEqual([bright!.value, dim!.value, shown(), c.radio("Custom").checked], ["7", "3", false, true]);
      assertFocus(c.radio("Custom"));
    }
    bright!.focus();
    bright!.setSelectionRange(1, 1);
    await type(".");
    assert.deepEqual([bright!.value, shown()], ["7.", false], "the same distance, typed another way");
    assert.deepEqual(c.sent, []);
    await press("Enter");
    assert.deepEqual(c.sent, [{ bright: 7, dim: 3 }]);
  });
});

describe("Light on a token's card", () => {
  // A page drawn without a layout has nothing to scroll.
  Object.assign(PageElement.prototype, { scrollIntoView() {} });

  test("says the same for every light, so the button beside it stays on its line, and the line under the choices says which", async () => {
    const at = place();
    const root = createRoot(at.root as never);
    const view = room();
    const store = createStore(() => ({ view, floorView: view, local: { selectedIds: [], multi: false } }));
    const told: LightShows[] = [];
    const onShows = (shows: LightShows) => void told.push(shows);
    const draw = async (light: TokenLight | undefined, shows: LightShows) => {
      const chip = createElement(LightChip, { token: { id: "t", sceneId: "s", light }, shows, onShows });
      root.render(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: { holdReload() {} } as never, assets: {} as never, children: chip }));
      await settled();
    };
    try {
      for (const [light, says] of [[undefined, "No light."], [{ bright: 5, dim: 5 }, "5 ft bright, dim to 10 ft."], [{ bright: 30, dim: 30 }, "30 ft bright, dim to 60 ft."]] as const) {
        await draw(light, "choices");
        const text = at.root.textContent;
        assert.equal(at.root.querySelectorAll("button")[0]!.textContent, "Light");
        assert.ok(text.endsWith(says), `${text} ends with ${says}`);
      }
      told.length = 0;
      await pointer((at.root.querySelectorAll("input") as PageInput[]).find((i) => i.closest("label")!.textContent.includes("Custom"))!);
      assert.deepEqual(told, ["fields"]);
      assert.match(at.root.textContent, /Each radius stops at 120 ft\.$/);
    } finally {
      root.unmount();
      await settled();
      at.remove();
    }
    assert.equal(told.at(-1), "button", "shut when it is drawn again");
  });
});
