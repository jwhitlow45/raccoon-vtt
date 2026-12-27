import { assertFocus, page, PageEvent, place, pointer, press, settled, type, type PageInput } from "../testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { ReactNode } from "react";

/* What a press on a control that is off tells its list, what a question says whose deed is off, and what a Step's field tells the form around it. */

const { createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Act, ChooseOne, Pill, RemoveDialog, RemoveStep, Step } = await import("./index.ts");
const { PRESS_AGAIN_MS } = await import("../../lib/pressAgain.ts");
const { marks } = await import("./Type.tsx");
const { LOOKS } = await import("./look.ts");

const ended: (() => void)[] = [];
afterEach(() => {
  for (const end of ended.splice(0)) end();
});

async function drawn(node: ReactNode) {
  const at = place();
  const root = createRoot(at.root as never);
  ended.push(() => {
    root.unmount();
    at.remove();
  });
  root.render(node);
  await settled();
  return at.root;
}

test("a press on an Act that is off with a reason does nothing but tell its list to say why, by mouse and by key", async () => {
  for (const own of [{}, { icon: "edit", alone: "bare" }, { href: "/export" }] as const) {
    const told: string[] = [];
    const root = await drawn(h("form", { onSubmit: () => told.push("sent") }, h(Act, { ...own, why: "No uses left.", onWhy: () => told.push("why"), onClick: () => told.push("done"), children: "Use" })));
    const control = root.querySelector("href" in own ? "a" : "button")!;
    await pointer(control);
    assert.deepEqual(told, ["why"], JSON.stringify(own));
    if ("href" in own) continue;
    assertFocus(control, "it keeps the focus");
    await press("Enter");
    await press(" ");
    assert.deepEqual(told, ["why", "why", "why"], JSON.stringify(own));
  }
});

test("an Act that is on, busy or disabled has no reason to tell", async () => {
  for (const [own, expected] of [
    [{}, ["done"]],
    [{ busy: true, busyWords: "Saving" }, []],
    [{ why: "No uses left.", disabled: true }, []],
  ] as const) {
    const told: string[] = [];
    const root = await drawn(h(Act, { ...own, onWhy: () => told.push("why"), onClick: () => told.push("done"), children: "Use" }));
    await pointer(root.querySelector("button")!);
    assert.deepEqual(told, expected, JSON.stringify(own));
  }
});

test("a mouse's press on an icon that a menu opens on closes the name it showed, so none stands over the menu, and a finger's hold shows none", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const menu of [true, false]) {
    const heard: string[] = [];
    const root = await drawn(h(Act, { icon: "again", alone: "bare", onPointerDown: (e) => heard.push(e.pointerType), ...(menu ? { onContextMenu: () => heard.push("menu") } : null), children: "Roll again" }));
    const control = root.querySelector("button")!;
    control.getClientRects = () => [control.getBoundingClientRect()] as never;
    const send = async (type: string, init: object = {}) => {
      control.dispatchEvent(new PageEvent(type, { button: 0, isPrimary: true, pointerType: "mouse", relatedTarget: null, ...init }));
      await settled();
    };
    const shown = async (after: number) => {
      t.mock.timers.tick(after);
      await settled();
      return root.querySelector('[role="tooltip"]')!.style.display === "block";
    };
    await send("pointerover");
    assert.equal(await shown(500), true, "a mouse that rests on it shows its name");
    await send("pointerdown", { button: 2 });
    await send("contextmenu", { button: 2 });
    assert.equal(await shown(0), false, "its press closes the name");
    assert.equal(await shown(5000), false, "which stays closed over the menu");
    await send("pointerout");
    await send("pointerdown", { pointerType: "touch" });
    assert.equal(await shown(500), !menu, menu ? "a finger's hold is the menu's" : "a finger's hold shows the name where there is no menu");
    assert.deepEqual(heard, menu ? ["mouse", "menu", "touch"] : ["mouse", "touch"], "the control still hears each press");
  }
});

test("a press on a pill that is off with a reason, or disabled, does nothing", async () => {
  for (const [own, expected] of [[{}, ["done"]], [{ why: "Eight at most." }, []], [{ disabled: true }, []]] as const) {
    const told: string[] = [];
    const root = await drawn(h(Pill, { ...own, onClick: () => told.push("done"), children: "Goblin" }));
    await pointer(root.querySelector("button")!);
    assert.deepEqual(told, expected, JSON.stringify(own));
  }
});

test("a press on the picked choice tells its list only where the list asks to hear it, by mouse and by Space, and once", async () => {
  const choices = [{ value: "a", label: "Server" }, { value: "b", label: "Type" }] as const;
  for (const [hears, expected] of [[false, 0], [true, 2]] as const) {
    const told: string[] = [];
    const root = await drawn(h(ChooseOne<"a" | "b">, { label: "Monsters roll", value: "a", choices, onChange: (v) => told.push(`change ${v}`), ...(hears ? { onAgain: (v: "a" | "b") => void told.push(`again ${v}`) } : {}) }));
    const [picked, other] = root.querySelectorAll("input");
    await pointer(picked!);
    await press(" ");
    // This page says a change of any radio it presses. A browser says none of the picked one, which e2e/groupsave.e2e.ts holds.
    assert.equal(told.filter((words) => words === "again a").length, expected);
    await pointer(other!);
    assert.equal(told.at(-1), "change b", "the other one is a change alone");
    assert.ok(root.querySelector("[data-kind-frame]"), "one always holds, so it keeps the frame");
  }
});

test("a question whose deed is off shows the reason and stands, its red button keeps the focus and does nothing, and once the reason is gone that waits to be read again", async () => {
  // The clock a press is judged by.
  const now = performance.now.bind(performance);
  let ahead = 0;
  performance.now = () => now() + ahead;
  ended.push(() => void (performance.now = now));
  const later = () => void (ahead += PRESS_AGAIN_MS + 1);
  const WHY = "Connect to use history.";
  for (const [name, question] of [
    ["step", (own: object) => h(RemoveStep, { about: "step 7", lost: "The game stays as it is.", onLeave() {}, onRemove() {}, children: "Discard step", ...own })],
    ["dialog", (own: object) => h(RemoveDialog, { about: "step 7", title: "Discard this step?", lost: "The game stays as it is.", onLeave() {}, onRemove() {}, children: "Discard step", ...own })],
  ] as const) {
    const did: string[] = [];
    const at = place();
    const root = createRoot(at.root as never);
    ended.push(() => {
      root.unmount();
      at.remove();
    });
    const draw = async (why?: string) => {
      root.render(question({ why, onLeave: () => did.push("left"), onRemove: () => did.push("done") }));
      await settled();
    };
    const button = (words: string) => page.querySelectorAll("button").findLast((b) => b.textContent.startsWith(words))!;
    const shown = () => page.querySelectorAll("p").filter((p) => p.textContent === WHY).length;
    const tap = () => pointer(button("Discard step"), { at: performance.now() });

    await draw();
    assert.equal(shown(), 0, name);
    const red = button("Discard step");
    later();
    await draw(WHY);
    assert.equal(shown(), 1, `${name}: the reason can be seen`);
    assert.ok(button("Discard step") === red, `${name}: the same button, now off`);
    assert.equal(red.getAttribute("aria-disabled"), "true", name);
    later();
    await tap();
    assertFocus(red, name);
    await press("Enter");
    assert.deepEqual(did, [], `${name}: off, it does nothing and the question stands`);
    await pointer(button("Cancel"), { at: performance.now() });
    assert.deepEqual(did.splice(0), ["left"], `${name}: the way out stays`);

    await draw();
    assert.equal(shown(), 0, name);
    await tap();
    assert.deepEqual(did, [], `${name}: the button has moved as the reason went`);
    later();
    await tap();
    assert.deepEqual(did, ["done"], name);
  }
});

test("a Step tells its form what is typed and not yet committed, and lets go of it with nothing pending", async () => {
  const pending: unknown[] = [];
  const saved: number[] = [];
  const root = await drawn(h(Step, { label: "Level", value: 5, min: 1, max: 20, onChange: (n: number) => saved.push(n), onPending: (n) => pending.push(n) }));
  const field = root.querySelector("input") as PageInput;
  await pointer(field);
  field.setSelectionRange(0, 1);
  await type("7");
  assert.equal(pending.at(-1), 7, JSON.stringify(pending));
  assert.deepEqual(saved, []);
  await press("Backspace");
  await type("5");
  assert.equal(pending.at(-1), undefined, "the number it has already is nothing to save");
});

test("Enter in a Step saves the number, and the focus stays in the field where the caller asks for that", async () => {
  for (const enterStays of [true, undefined]) {
    const saved: number[] = [];
    const root = await drawn(h(Step, { label: "Level", value: 5, min: 1, max: 20, onChange: (n: number) => saved.push(n), enterStays }));
    const field = root.querySelector("input") as PageInput;
    await pointer(field);
    field.setSelectionRange(0, 1);
    await type("7");
    await press("Enter");
    assert.deepEqual(saved, [7]);
    if (enterStays) assertFocus(field);
    else assert.ok(page.activeElement !== field, "it lets go");
  }
});

test("a field's edge under a mouse is the kind's, and one that is wrong or off keeps its own", () => {
  const hover = Object.values(LOOKS.type.hover ?? {});
  assert.ok(hover.length > 0);
  assert.ok(Object.values(marks(false, false).style).some((value) => hover.includes(value as never)), JSON.stringify(marks(false, false)));
  assert.ok("data-taps" in marks(false, false));
  for (const own of [marks(true, false), marks(false, true)]) assert.ok(!("data-taps" in own) || own["data-taps"] === undefined, JSON.stringify(own));
});
