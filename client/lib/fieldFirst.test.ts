import { PageEvent, place, press, settled, type as typeText, type PageElement, type PageInput } from "../components/testing/dom.ts";
import assert from "node:assert/strict";
import { after, afterEach, before, describe, test } from "node:test";
import type { RoomState, Trap } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { scene } from "#shared/testutil.ts";
import { Server, Window } from "../features/edits/testing.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { leaveFieldFirst } = await import("./fieldFirst.ts");
const { scenesFoldsSlot } = await import("./folds.ts");
const { isFilledIn, newSceneSlot } = await import("../features/scenes/newSceneDraft.ts");
const { RoomProvider, useRoomView } = await import("../state/view.ts");
const { RoomScopeProvider } = await import("../state/scope.ts");

/*
 * A number typed and then a button tapped in Safari on an iPhone, which
 * leaves the focus in the field. The button did its work with the number
 * from before, and the typed one was saved later, into the next draft.
 */

// The test page has no layout, and one window for all its tests.
Object.assign(globalThis, {
  getComputedStyle: () => ({ overflowY: "visible", width: "0px", getPropertyValue: () => "" }),
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
});
before(() => leaveFieldFirst(window));

let leave = () => {};
afterEach(() => {
  leave();
  leave = () => {};
});
after(() => leave());

async function drawn(change: Partial<RoomState>, what: () => ReturnType<typeof createElement> | null) {
  const server = new Server();
  server.state = { ...server.state, ...change };
  const w = new Window(server);
  const at = place();
  const root = createRoot(at.root as never);
  root.render(createElement(RoomProvider, { store: w.room as never, actions: w.actions as never, ui: w.ui as never, assets: { url: () => "/map.png" } as never, children: createElement(RoomScopeProvider, { scope: w.scope, children: createElement(what) }) }));
  await settled();
  leave = () => {
    root.unmount();
    at.remove();
    w.scope.dispose();
  };
  const button = (name: string): PageElement => {
    const buttons = at.root.querySelectorAll("button").filter((b) => b.getClientRects().length > 0);
    const found = buttons.find((b) => b.textContent === name) ?? buttons.find((b) => b.textContent.startsWith(name));
    assert.ok(found, name);
    return found;
  };
  let now = 10_000;
  return {
    w,
    /** A finger's tap in Safari on an iPhone: the field that has the focus keeps it. */
    touch: async (name: string) => {
      const radio = (at.root.querySelectorAll("input") as PageInput[]).find((i) => i.type === "radio" && i.closest("label")!.textContent === name);
      const on = radio ?? button(name);
      for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "click"]) {
        // It has changed by the time the page hears of the click.
        if (radio && type === "click") radio.checked = true;
        on.dispatchEvent(new PageEvent(type, { detail: 1, button: 0, isPrimary: true, clientX: 10, clientY: 10, timeStamp: (now += 1_000) }));
      }
      await settled();
    },
    click: async (name: string) => {
      button(name).dispatchEvent(new PageEvent("click"));
      await settled();
    },
    type: async (name: string, words: string) => {
      const field = at.root.querySelectorAll("input").find((i) => i.getAttribute("aria-label") === name) as PageInput | undefined;
      assert.ok(field, name);
      field.focus();
      field.setSelectionRange(0, field.value.length);
      await typeText(words);
      return field;
    },
  };
}

const sent = <T extends ClientOp["t"]>(w: Window, t: T) => w.sent.filter((op) => op.t === t) as Extract<ClientOp, { t: T }>[];

describe("a button tapped with a number still in its field", () => {
  const newScene = async () => {
    const { NewScene } = await import("../features/scenes/NewScene.tsx");
    return drawn({}, () => createElement(NewScene, { sceneCount: 1, shown: true, close() {}, onShow() {}, onLeave() {} }));
  };

  test("makes the new scene that wide", async () => {
    const r = await newScene();
    await r.type("Squares across", "40");
    await r.touch("Create");
    assert.deepEqual(sent(r.w, "scene.create").map((op) => op.scene.bounds.w), [40]);
    assert.equal(isFilledIn(r.w.scope.get(newSceneSlot).getState()), false, "and leaves nothing for the next one");
  });

  test("leaves nothing of it in New scene after Cancel, and nothing in the next kind of scene", async () => {
    for (const name of ["Cancel", "Builder"]) {
      const r = await newScene();
      await r.type("Squares across", "44");
      await r.touch(name);
      leave();
      leave = () => {};
      await settled();
      const draft = r.w.scope.get(newSceneSlot).getState();
      assert.deepEqual([draft.way, isFilledIn(draft)], [name === "Cancel" ? "mat" : "builder", false]);
    }
  });

  test("arms a spent trap with that many uses", async () => {
    const { default: TrapPane } = await import("../features/traps/TrapPane.tsx");
    const frame = { hidden: false, camera: { x: 0, y: 0, scale: 1 }, viewport: { width: 1280, height: 800 }, insets: { top: 0, right: 0, bottom: 0, left: 0 }, onClose() {} };
    const base = new Server().state.traps.pit!;
    const spent: Trap = { ...base, state: "sprung", rig: { ...base.rig!, usesLeft: 0 } };
    const r = await drawn({ traps: { pit: spent } }, () => {
      const trap = useRoomView((s) => s.view?.traps.pit);
      return trap ? createElement(TrapPane, { ...frame, trap }) : null;
    });
    await r.touch("Armed");
    await r.type("Uses", "3");
    await r.touch("Arm");
    assert.deepEqual(sent(r.w, "trap.update").map((op) => op.patch.rig?.usesLeft), [3]);
  });

  test("lines a map's grid up by the count as it stands", async () => {
    const { SceneSettings } = await import("../features/scenes/SceneSettings.tsx");
    const map = { assetId: "a", widthPx: 700, heightPx: 700, cellPx: 70, originPx: { x: 0, y: 0 } };
    const r = await drawn({ scenes: { s1: scene("s1", { map, bounds: { w: 10, h: 10 } }) } }, () => {
      const s1 = useRoomView((s) => s.view?.scenes.s1);
      return s1 ? createElement(SceneSettings, { scene: s1, close() {} }) : null;
    });
    r.w.scope.get(scenesFoldsSlot).tap("grid", true, false);
    await settled();
    await r.type("Squares across the image", "20");
    await r.type("Squares down the image", "20");
    await r.touch("Apply");
    assert.deepEqual(sent(r.w, "scene.setGrid").map((op) => op.cellPx), [35]);
  });
});

describe("the field being typed in", () => {
  const form = async (saves: boolean) => {
    const { NumberInput } = await import("../features/scenes/controls.tsx");
    const got: number[] = [];
    const r = await drawn({}, () =>
      createElement(
        "form",
        { onSubmit: (e: Event) => e.preventDefault() },
        saves ? createElement(NumberInput, { label: "Uses", value: 1, min: 1, max: 99, onChange: (n: number) => void got.push(n) }) : createElement("input", { "aria-label": "Uses" }),
        createElement("button", { type: "submit" }, "Arm"),
      ),
    );
    return { ...r, got };
  };

  test("keeps the focus as Enter sends its form", async () => {
    const r = await form(true);
    const field = await r.type("Uses", "3");
    let clicked = false;
    // The browser's own click on the form's button, from within the key.
    field.addEventListener("keydown", () => {
      const was = document.activeElement;
      void r.click("Arm");
      clicked = document.activeElement === was;
    });
    await press("Enter");
    assert.equal(clicked, true);
  });

  test("keeps it with a tap in it, and one that only its button sends keeps it with any", async () => {
    const r = await form(true);
    const field = await r.type("Uses", "3");
    field.dispatchEvent(new PageEvent("click", { detail: 1 }));
    assert.ok(document.activeElement === (field as unknown));
    assert.deepEqual(r.got, []);
    leave();
    const own = await form(false);
    const plain = await own.type("Uses", "3");
    await own.touch("Arm");
    assert.ok(document.activeElement === (plain as unknown), "a phone's keyboard stays up over Chat's Send");
  });

  test("keeps it as its words are selected by a drag that ends beside it", async () => {
    const r = await form(true);
    const field = await r.type("Uses", "3");
    field.dispatchEvent(new PageEvent("pointerdown", { button: 0, isPrimary: true, clientX: 10, clientY: 10 }));
    const box = field.closest("form")!;
    for (const type of ["mouseup", "click"]) box.dispatchEvent(new PageEvent(type, { detail: 1, button: 0 }));
    assert.ok(document.activeElement === (field as unknown));
    await r.touch("Arm");
    assert.deepEqual(r.got, [3], "and the next press leaves it again");
  });

  test("keeps it through a press that is no tap, and through a tap on no control", async () => {
    const finger = { button: 0, isPrimary: true, clientX: 10, clientY: 10 };
    for (const [what, on, ...events] of [
      ["the middle button, which moves the map", "Arm", ["pointerdown", { ...finger, button: 1 }]],
      ["a drag", "Arm", ["pointerdown", finger], ["pointermove", { ...finger, clientX: 30 }]],
      ["a press held for its menu", "Arm", ["pointerdown", finger], ["contextmenu", finger]],
      ["a second finger", "Arm", ["pointerdown", finger], ["pointerdown", { ...finger, isPrimary: false }]],
      ["a press that was cancelled", "Arm", ["pointerdown", finger], ["pointercancel", finger]],
      ["the map", null, ["pointerdown", finger]],
    ] as [string, string | null, ...[string, Record<string, unknown>][]][]) {
      const r = await form(true);
      const field = await r.type("Uses", "3");
      const target = on ? field.closest("form")!.querySelectorAll("button").find((b) => b.textContent === on)! : field.closest("form")!;
      for (const [type, init] of events) target.dispatchEvent(new PageEvent(type, init));
      target.dispatchEvent(new PageEvent("mouseup", { button: 0 }));
      if (!on) target.dispatchEvent(new PageEvent("click", { detail: 1 }));
      assert.ok(document.activeElement === (field as unknown), what);
      assert.deepEqual(r.got, [], what);
      await r.touch("Arm");
      assert.deepEqual(r.got, [3], `${what}, and the next tap leaves it`);
      leave();
    }
  });

  test("keeps it where the press itself opened it, as a pin put on the map does", async () => {
    const r = await form(true);
    const field = await r.type("Uses", "3");
    field.blur();
    const button = field.closest("form")!.querySelectorAll("button")[0]!;
    button.addEventListener("pointerup", () => field.focus());
    await r.touch("Arm");
    assert.ok(document.activeElement === (field as unknown));
  });

  test("keeps it as the app saves a file it waited for, by its own click on a hidden link", async () => {
    const r = await form(true);
    const field = await r.type("Uses", "3");
    // As lib/download.ts makes one, out of sight here by the attribute this page's elements know.
    const link = field.ownerDocument.createElement("a");
    link.setAttribute("href", "/backup.zip");
    link.setAttribute("hidden", "");
    field.closest("form")!.appendChild(link);
    link.dispatchEvent(new PageEvent("click"));
    assert.ok(document.activeElement === (field as unknown));
    assert.deepEqual(r.got, []);
    await r.touch("Arm");
    assert.deepEqual(r.got, [3], "and the next tap leaves it");
  });

  test("saves for a screen reader's press too, which is a click alone", async () => {
    const r = await form(true);
    await r.type("Uses", "3");
    await r.click("Arm");
    assert.deepEqual(r.got, [3]);
  });

  test("hands the focus to the button that was pressed, and to nothing where the button can't have it", async () => {
    for (const how of ["touch", "click"] as const) {
      const r = await form(true);
      const field = await r.type("Uses", "3");
      const button = field.closest("form")!.querySelectorAll("button")[0]!;
      await r[how]("Arm");
      assert.ok(document.activeElement === (button as unknown), how);
      leave();
    }
    const r = await form(true);
    const field = await r.type("Uses", "3");
    const button = field.closest("form")!.querySelectorAll("button")[0]!;
    button.focus = () => {};
    await r.touch("Arm");
    assert.deepEqual([r.got, document.activeElement === (field as unknown)], [[3], false]);
  });
});
