import { assertFocus, page, place, press, settled, type, type PageInput } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { ogre, type Ogre } from "./maxHpTestutil.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { NumberField } = await import("../../components/DraftField.tsx");

/*
 * Where a keyboard's focus is after Enter in one of the two numbers of Hit
 * Points: in the field, and never on the page itself, where a keyboard or
 * screen reader user loses their place. After Apply by keys is
 * quickBand.test.ts's to say.
 */

let m: Ogre;
const open = async (cur: number, max: number) => (m = await ogre({ cur, max }));
afterEach(async () => {
  Reflect.deleteProperty(globalThis, "matchMedia");
  await m.leave();
});

const named = (name: string) => page.querySelector(`input[aria-label="${name}"]`) as PageInput;
/** Focus is in `field` with all of it selected, so the next number typed takes its place. */
const inField = (field: PageInput, value: string) => {
  assertFocus(field);
  assert.deepEqual([field.value, field.selectionStart, field.selectionEnd], [value, 0, value.length]);
};
const typeOver = async (field: PageInput, text: string) => {
  field.focus();
  await settled();
  await type(text);
  await press("Enter");
};

describe("Enter in Max HP and Temporary HP", () => {
  test("a lower maximum is sent once and focus stays on it", async () => {
    await open(20, 24);
    await typeOver(m.field(), "18");
    assert.deepEqual(m.sent, [{ kind: "set", max: 18 }]);
    inField(m.field(), "18");
    await m.deliver();
    inField(m.field(), "18");
    await press("Enter");
    assert.equal(m.sent.length, 1, "nothing typed since, nothing sent");
    inField(m.field(), "18");
    await type("9");
    await press("Tab");
    assert.deepEqual(m.sent.at(-1), { kind: "set", max: 9 }, "and the next number replaces it");
    assertFocus(named("Temporary HP"));
  });

  test("a number past the bounds is selected as it was saved", async () => {
    await open(10, 10);
    await typeOver(named("Temporary HP"), "99999999");
    const change = m.sent[0]!;
    assert.ok(change.kind === "temp");
    inField(named("Temporary HP"), String(change.amount));
  });

  test("a maximum of 0, which draws another field, hands focus to that one", async () => {
    await open(5, 10);
    const was = m.field();
    await typeOver(was, "0");
    assert.equal(was.isConnected, false);
    inField(m.field(), "0");
  });

  test("a raise still takes focus to its words", async () => {
    await open(10, 10);
    await typeOver(m.field(), "24");
    assertFocus(m.words());
  });

  test("where touch is all there is, Enter lets go, which closes the on-screen keyboard", async () => {
    await open(20, 24);
    Object.assign(globalThis, { matchMedia: (query: string) => ({ matches: query === "(pointer: coarse)", addEventListener() {}, removeEventListener() {} }) });
    await typeOver(m.field(), "18");
    assert.deepEqual(m.sent, [{ kind: "set", max: 18 }]);
    assertFocus(page.body);
  });

  test("a field that does not ask for it lets go as before", async () => {
    await open(20, 24);
    const at = place();
    const root = createRoot(at.root as never);
    root.render(createElement(NumberField, { label: "Height", value: 5, min: 0, max: 100, onCommit() {} }));
    await settled();
    await typeOver(named("Height"), "9");
    assertFocus(page.body);
    root.unmount();
    await settled();
    at.remove();
  });
});
