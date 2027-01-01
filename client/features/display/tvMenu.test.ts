import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";
import { TV_BUTTON_HEIGHT, TV_ICON, TV_SIGN, TV_TEXT } from "./tvType.ts";

const { createElement } = await import("react");
const { live } = await import("../../components/testing/live.ts");
const { TvAct, TvBarButton, TvChoose, TvLeaves, TvQuestion, TvTurnOn } = await import("./TvMenu.tsx");

type Page = ReturnType<typeof live>;
const buttons = (page: Page) => page.page.body.all().filter((n) => n.type === "button");
const styleOf = (n: { props: Record<string, unknown> }) => n.props.style as Record<string, unknown>;

describe("the controls of the TV's menu", () => {
  test("each wears the look of what a tap does, at the TV's size, and is the item a menu has for it", () => {
    const drawn = [
      { of: createElement(TvAct, { icon: "turnLeft", onClick() {}, children: "Turn left" }), kind: "act", role: "menuitem" },
      { of: createElement(TvLeaves, { ref: null, onClick() {}, children: "Leave" }), kind: "remove", role: "menuitem" },
      { of: createElement(TvTurnOn, { on: false, onChange() {}, children: "Full screen" }), kind: "turnOn", role: "menuitemcheckbox" },
      { of: createElement(TvChoose, { value: "a", choices: [{ value: "a", label: "A" }], onChange() {} }), kind: "choose", role: "menuitemradio" },
      { of: createElement(TvBarButton, { is: "previous", size: 1, onClick() {} }), kind: "act", role: undefined },
      { of: createElement(TvBarButton, { is: "close", size: 1, onClick() {} }), kind: "leave", role: undefined },
    ];
    for (const { of, kind, role } of drawn) {
      const page = live(of);
      const [button] = buttons(page);
      assert.ok(button, kind);
      assert.deepEqual([button.props["data-kind"], button.props.role], [kind, role]);
      assert.equal(styleOf(button).minHeight, TV_BUTTON_HEIGHT, kind);
      assert.equal(styleOf(button).fontSize, TV_TEXT.body, kind);
      page.unmount();
    }
  });

  test("a handout's button grows with the Text size, its sign before its words, and as an icon alone keeps them as its name", () => {
    const drawn = (alone: boolean) => live(createElement(TvBarButton, { is: "next", size: 1.5, alone, onClick() {} }));
    for (const alone of [false, true]) {
      const page = drawn(alone);
      const [button] = buttons(page);
      assert.deepEqual([styleOf(button!).minHeight, styleOf(button!).fontSize], [84, 27]);
      assert.deepEqual([button!.shown, button!.props["aria-label"]], alone ? ["", "Next page"] : ["Next page", undefined]);
      assert.equal(page.page.body.all().find((n) => n.type === "svg")?.props["width"], (alone ? TV_ICON : TV_SIGN) * 1.5, "beside words as large as any sign of the menu's");
      page.unmount();
    }
  });

  test("a switch keeps its words, on and off, and a tap asks for the other", () => {
    const asked: boolean[] = [];
    const drawn = (on: boolean) => createElement(TvTurnOn, { on, onChange: (next) => asked.push(next), children: "Show whose turn it is" });
    const page = live(drawn(false));
    for (const on of [false, true]) {
      page.show(drawn(on));
      const [button] = buttons(page);
      assert.deepEqual([button!.shown, button!.props["aria-checked"]], ["Show whose turn it is", on]);
      page.click(button!, performance.now());
    }
    assert.deepEqual(asked, [true, false]);
    page.unmount();
  });

  test("one choice is picked, and a tap on another asks for that one", () => {
    const asked: string[] = [];
    const page = live(createElement(TvChoose<"follow" | "fit">, { value: "fit", choices: [{ value: "follow", label: "Follow the DM" }, { value: "fit", label: "Fit the map" }], onChange: (v) => asked.push(v) }));
    assert.deepEqual(buttons(page).map((b) => [b.shown, b.props["aria-checked"], "data-chosen" in b.props]), [["Follow the DM", false, false], ["Fit the map", true, true]]);
    page.click(buttons(page)[0]!, performance.now());
    assert.deepEqual(asked, ["follow"]);
    page.unmount();
  });
});

describe("what asks before the display leaves", () => {
  test("says what is lost, and only its red one leaves, once the words could be read", () => {
    const did: string[] = [];
    const page = live(createElement(TvQuestion, { about: "r1", lost: "It signs out for good.", cancel: null, busy: false, onLeave: () => did.push("stay"), onRemove: () => did.push("leave"), children: "Leave" }));
    const shown = performance.now();
    const [cancel, leave] = buttons(page);
    assert.deepEqual([cancel!.shown, leave!.shown], ["Cancel", "Leave"]);
    const group = page.page.body.all().find((n) => n.props.role === "group")!;
    assert.equal(page.page.body.all().find((n) => n.props.id === group.props["aria-labelledby"])?.words, "It signs out for good.");
    page.click(leave!, shown + 100);
    assert.deepEqual(did, [], "the second half of the double tap that opened it");
    page.click(leave!, shown + PRESS_AGAIN_MS + 50);
    page.click(cancel!, shown + PRESS_AGAIN_MS + 60);
    assert.deepEqual(did, ["leave", "stay"]);
    page.unmount();
  });

  test("while it leaves, neither answer is taken", () => {
    const page = live(createElement(TvQuestion, { about: "r1", lost: "It signs out for good.", cancel: null, busy: true, onLeave() {}, onRemove() {}, children: "Leave" }));
    const [cancel, leave] = buttons(page);
    assert.deepEqual([cancel!.props.disabled, leave!.props["aria-busy"], leave!.props.onClick], [true, true, undefined]);
    page.unmount();
  });
});
