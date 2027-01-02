import "./testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";

/*
 * Hide puts a panel away and keeps it mounted, on the side panel and on a
 * sideways sheet. Drawn as a right chevron it looked like the scrolling tab
 * row's own arrow beside it, and like forward next to Back's left chevron
 * (docs/design/design-v1-layout-hierarchy.md 4.1, 4.2).
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { actionsSqueezed, HideButton, PaneHeader, SheetHeader, titleRoom } = await import("./SheetHeader.tsx");
const { Icon } = await import("./Icon.tsx");
const { stickyPaneFoot } = await import("./Sheet.tsx");
const { theme } = await import("../lib/theme.ts");

const svg = (markup: string) => /<svg[\s\S]*?<\/svg>/.exec(markup)?.[0] ?? "";
const icon = (name: "collapsePanel" | "chevronRight" | "chevronUp" | "chevronDown" | "back") => renderToStaticMarkup(createElement(Icon, { name }));

describe("Hide's icon", () => {
  test("is the framed panel, neither a scroll arrow nor Back's mirror", () => {
    const hide = svg(renderToStaticMarkup(createElement(HideButton, { label: "Hide panels", onClick() {} })));
    assert.equal(hide, icon("collapsePanel"));
    assert.notEqual(hide, icon("chevronRight"));
    assert.notEqual(hide, icon("back"));
  });

  test("a sheet header's Hide draws the same one", () => {
    const markup = renderToStaticMarkup(createElement(SheetHeader, { title: "Initiative", onClose() {}, onHide() {}, hideLabel: "Hide Initiative" }));
    const button = /<button[^>]*aria-label="Hide Initiative"[^>]*>[\s\S]*?<\/button>/.exec(markup)?.[0] ?? "";
    assert.equal(svg(button), icon("collapsePanel"));
  });
});

/*
 * Expand sheet stands before Close on a touch screen, where no arrow beside
 * the grabber stands for it (docs/design/design-v1-sheet-swipe.md 4.7).
 */
describe("Expand sheet", () => {
  const back = { label: "All panels", onBack() {} };
  const header = (more: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(SheetHeader, { title: "Log", onClose() {}, back, grab: true, expand: { pressed: false, onPress() {} }, ...more }));
  /** The header's buttons in order, each by its name, with its own tag and icon. */
  const buttons = (markup: string) => [...markup.matchAll(/<button[^>]*>[\s\S]*?<\/button>/g)].map((m) => ({ name: /aria-label="([^"]*)"/.exec(m[0])?.[1] ?? "", tag: /^<button[^>]*>/.exec(m[0])![0], svg: svg(m[0]) }));

  test("is a 44 px button before Close, a chevron up at rest, and a chevron down and pressed while the sheet fills the screen", () => {
    const rest = buttons(header());
    assert.deepEqual(rest.map((b) => b.name), ["All panels", "Expand sheet", "Close Log"]);
    assert.equal(rest[1]!.svg, icon("chevronUp"));
    assert.match(rest[1]!.tag, /aria-pressed="false"/);
    assert.match(rest[1]!.tag, /min-height:44px;min-width:44px/);
    const full = buttons(header({ expand: { pressed: true, onPress() {} } }));
    assert.equal(full[1]!.svg, icon("chevronDown"));
    assert.match(full[1]!.tag, /aria-pressed="true"/);
    assert.equal(full[1]!.name, "Expand sheet", "its name stays, since aria-pressed says the rest");
  });

  test("wears one plain look in both states, since a sheet that is open is not on: its arrow says which way it goes", () => {
    const [rest, full] = [false, true].map((pressed) => buttons(header({ expand: { pressed, onPress() {} } }))[1]!.tag.replace(/ aria-pressed="[^"]*"/, ""));
    assert.equal(full, rest);
    assert.doesNotMatch(full!, /accent|data-chosen/);
  });

  test("while Back asks its question it and Close stay together at the right: the room goes before the first of the two", () => {
    const asking = { ...back, armed: "Discard changes?", onStay() {} };
    /** The buttons' names, and "room" where the free room goes. */
    const order = (more: Record<string, unknown> = {}) => [...header(more).matchAll(/<span style="flex:1"><\/span>|<button[^>]*aria-label="([^"]*)"/g)].map((m) => m[1] ?? "room");
    assert.deepEqual(order({ back: asking }), ["Discard changes?", "room", "Expand sheet", "Close Log"]);
    assert.deepEqual(order({ back: asking, expand: undefined }), ["Discard changes?", "room", "Close Log"]);
    assert.deepEqual(order({ back: asking, expand: undefined, onHide() {}, hideLabel: "Hide Log" }), ["Discard changes?", "room", "Hide Log", "Close Log"]);
    assert.deepEqual(order(), ["All panels", "Expand sheet", "Close Log"], "with a title between them it takes the room");
    assert.deepEqual(order({ back: asking, stacked: true }), ["Discard changes?", "room", "Expand sheet", "Close Log"], "the stacked row always has it");
  });
});

/*
 * A bare icon's paint stands 12 px and more inside its 44 px, so beside a
 * header's own padding Back and Close stood 8 to 10 px inside the edges of
 * the text under them. They reach over that padding, up to the sheet's own
 * edge and no further.
 */
describe("Back and Close on the edges of the text under them", () => {
  const back = { label: "Back to Menu", onBack() {} };
  const header = (more: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(SheetHeader, { title: "Members", onClose() {}, back, ...more }));
  const padding = (markup: string) => Number(/^<header style="[^"]*padding:\d+(?:px)? (\d+)px/.exec(markup)?.[1]);
  const start = (markup: string) => Number(/<button[^>]*margin-inline-start:-?(\d+)/.exec(markup)?.[1]);
  const end = (markup: string) => /<span style="[^"]*margin-inline-end:-(\d+)px[^"]*--rvtt-ring-offset:-2px"><button[^>]*aria-label="Close/.exec(markup)?.[1];

  test("both reach the sheet's edge, whatever the header pads, with the ring inside it", () => {
    for (const [more, pad] of [[{}, 8], [{ actions: "Thorn" }, 4], [{ actions: "Thorn", actionsBelow: true }, 8]] as const) {
      const markup = header(more);
      assert.deepEqual([padding(markup), start(markup), Number(end(markup))], [pad, pad, pad]);
    }
    assert.match(/<button[^>]*aria-label="Back to Menu"[^>]*>/.exec(header())![0], /--rvtt-ring-offset:-2px/);
  });

  test("the question has a box, which stays clear of the sheet's edge", () => {
    assert.equal(start(header({ back: { ...back, armed: "Discard changes?", onStay() {} } })), 4);
  });

  test("in the side panel, whose edge takes a drag, Back stays inside the padding", () => {
    assert.equal(start(header({ compact: true, onClose: undefined })), 0);
  });

  test("a pane standing as a sheet pads 16 px, and its Close reaches over that, while a card's stays", () => {
    const pane = (grab: boolean) => renderToStaticMarkup(createElement(PaneHeader, { title: "Statue", onClose() {}, grab }));
    assert.equal(end(pane(true)), "16");
    assert.equal(end(pane(false)), undefined);
  });
});

/*
 * Beside Expand sheet on a narrow phone, the dock's two buttons were cut to
 * "G.." and "C..", so a sheet that fills the screen gives them a row of
 * their own (FE15-SOL-01).
 */
describe("a sheet header's actions", () => {
  const actions = createElement("button", { type: "button", "aria-label": "Show Goblin 1 actions" }, "Goblin 1");
  const header = (more: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(SheetHeader, { title: "Log", onClose() {}, back: { label: "All panels", onBack() {} }, grab: true, expand: { pressed: true, onPress() {} }, actions, ...more }));
  const names = (markup: string) => [...markup.matchAll(/<button[^>]*aria-label="([^"]*)"/g)].map((m) => m[1]);
  const box = (markup: string) => /<div style="([^"]*)"><button[^>]*aria-label="Show Goblin 1 actions"/.exec(markup)?.[1] ?? "";
  const order = ["All panels", "Show Goblin 1 actions", "Expand sheet", "Close Log"];

  test("stand in the title's row, or below it on a row as wide as the header, in the same Tab order", () => {
    assert.deepEqual(names(header()), order);
    assert.equal(box(header()), "display:contents");
    assert.match(header(), /^<header[^>]*min-height:60px;padding:4px 4px 0/);
    const below = header({ actionsBelow: true });
    assert.deepEqual(names(below), order);
    assert.match(box(below), /order:1;flex:1 0 100%/);
    assert.match(box(below), /flex-wrap:wrap;gap:4px/);
    assert.match(below, /^<header[^>]*padding:10px 8px 6px;flex-wrap:wrap/);
  });

  test("step aside in the title's row while Back asks its question, and stay on their own", () => {
    const back = { label: "All panels", armed: "Discard changes?", onBack() {}, onStay() {} };
    assert.deepEqual(names(header({ back })), ["Discard changes?", "Expand sheet", "Close Log"]);
    assert.deepEqual(names(header({ back, actionsBelow: true })), ["Discard changes?", ...order.slice(1)]);
  });

  test("are squeezed where their names would be cut: two of them in a header under 480 px, one alone under 314 px, and never with none", () => {
    const wide = (screen: number, scale: number) => Math.min(screen / scale, 560);
    for (const [screen, scale] of [[320, 1], [360, 1], [375, 1], [390, 1], [402, 1], [430, 1], [440, 1], [320, 1.3], [360, 1.3], [375, 1.3], [390, 1.3], [412, 1.3], [430, 1.3], [440, 1.3], [375, 1.5], [390, 1.5]] as const) assert.equal(actionsSqueezed(wide(screen, scale), 2), true, `${screen} px at ${scale}`);
    for (const [screen, scale] of [[480, 1], [768, 1], [768, 1.5]] as const) assert.equal(actionsSqueezed(wide(screen, scale), 2), false, `${screen} px at ${scale}`);
    // One button alone has the room of two, and a short name.
    for (const [screen, scale, squeezed] of [[320, 1.3, true], [360, 1.3, true], [375, 1.5, true], [390, 1.5, true], [375, 1.3, true], [390, 1.3, true], [412, 1.3, false], [390, 1, false], [320, 1, false]] as const) assert.equal(actionsSqueezed(wide(screen, scale), 1), squeezed, `one, ${screen} px at ${scale}`);
    assert.equal(actionsSqueezed(200, 0), false);
    assert.deepEqual([actionsSqueezed(480, 2), actionsSqueezed(479, 2)], [false, true]);
    assert.deepEqual([actionsSqueezed(314, 1), actionsSqueezed(313, 1)], [false, true]);
  });

  test("leave a panel's title whole while the dock's button keeps 110 px, and a creature's long name shares the row with it", () => {
    const least = (title: string, room?: number, more: Record<string, unknown> = {}) => Number(/<h2[^>]*min-width:(\d+)px/.exec(header({ title, titleRoom: room, ...more }))?.[1]);
    // Back, Expand sheet and Close beside one button, on phones 390 and 320 px wide.
    assert.deepEqual([titleRoom(390, 3, 1), titleRoom(320, 3, 1)], [124, 54]);
    // With no page to measure on, a letter counts as 0.58 of its height.
    assert.equal(least("Token", 124), 54);
    assert.equal(least("Token", 124, { back: null }), 62, "with its indent");
    assert.equal(least("Token", 30), 40, "a few letters at least");
    assert.equal(least("Bramble Thistledown", 124), 120);
    assert.equal(least("Bramble Thistledown", 300), 120);
    assert.equal(least("Token"), 40, "without the dock's buttons in its row");
  });
});

/*
 * A subpage in a side panel pane sits under the tab row or the bar, which
 * name its panel, so its header takes a header row's 44 px and a pane
 * title's 16 px rather than a sheet's 56 and 18
 * (docs/design/design-v1-side-headers.md 3.3).
 */
describe("a compact header", () => {
  const header = (compact: boolean) => renderToStaticMarkup(createElement(SheetHeader, { title: "Members", compact, back: { label: "Back to Menu", onBack() {} } }));

  test("is one 44 px row with the title at 16 px", () => {
    const markup = header(true);
    assert.match(markup, /^<header style="[^"]*min-height:44px/);
    assert.match(markup, /<h2[^>]*font-size:16px/);
  });

  test("a sheet's header keeps 56 px and 18 px", () => {
    const markup = header(false);
    assert.match(markup, /^<header style="[^"]*min-height:56px/);
    assert.match(markup, /<h2[^>]*font-size:18px/);
  });
});

/* The title of a question names what goes, so it is read whole where any other title ends in an ellipsis. */
describe("a header whose title wraps", () => {
  const title = (wrapTitle: boolean) => /<h2[^>]*style="([^"]*)"/.exec(renderToStaticMarkup(createElement(SheetHeader, { title: "Forget The Drowned Abbey?", wrapTitle })))?.[1] ?? "";

  test("cuts nothing off", () => {
    assert.match(title(false), /overflow:hidden;text-overflow:ellipsis;white-space:nowrap/);
    assert.match(title(true), /overflow:visible;text-overflow:ellipsis;white-space:normal/);
  });
});

/*
 * A docked window's header sticks to the top of its scrolling frame, so it
 * takes back the frame's 4 px top padding to cover what scrolls under it.
 * It gives that back with a 48 px row's 2 px above and below its buttons,
 * so its Close and title stand where a map pane's header puts them, 6 px
 * under the frame's top edge inside its border, not 4
 * (docs/design/design-v1-polish.md R7).
 */
describe("a sticky pane header", () => {
  const row = (markup: string) => /^<div[^>]*style="([^"]*)"/.exec(markup)?.[1] ?? "";

  test("pads 6 px above its buttons and 2 below, 52 px in all, over the frame's 4 px it takes back", () => {
    const style = row(renderToStaticMarkup(createElement(PaneHeader, { title: "Goblin", onClose() {}, sticky: true })));
    assert.match(style, /margin:-4px -12px 0/);
    assert.match(style, /padding:6px 12px 2px/);
    assert.match(style, /min-height:52px/);
  });

  test("in a map pane keeps its edges where the foot's are, its fill over the sides by shadows alone, and stops at the pane's top", () => {
    for (const grab of [false, true]) {
      const style = row(renderToStaticMarkup(createElement(PaneHeader, { title: "Pin", onClose() {}, sticky: "pane", grab })));
      const foot = stickyPaneFoot(8, theme.color.surface);
      assert.match(style, /margin:-4px 0 0/);
      assert.match(style, grab ? /padding:10px 0 2px/ : /padding:6px 0 2px/);
      assert.ok(style.includes(`box-shadow:${foot.boxShadow}`), style);
      assert.ok(style.includes("top:calc(-1 * var(--pane-pad-top, 0px))"));
    }
  });

  test("stands its buttons where a pane's own header does: 2 px under the frame's padding, as a 48 px row centers 44 px buttons", () => {
    const own = row(renderToStaticMarkup(createElement(PaneHeader, { title: "Label", onClose() {} })));
    assert.match(own, /min-height:48px/);
    assert.match(own, /align-items:center/);
    const sticky = row(renderToStaticMarkup(createElement(PaneHeader, { title: "Goblin", onClose() {}, sticky: true })));
    const [top, , bottom] = (/padding:(\d+)px (\d+)px (\d+)px/.exec(sticky) ?? []).slice(1).map(Number);
    const reach = Number(/margin:-(\d+)px/.exec(sticky)?.[1]);
    assert.equal(top! - reach, (48 - 44) / 2, "the sticky header's buttons stand higher or lower than a pane's");
    assert.equal(bottom, (48 - 44) / 2);
  });
});
