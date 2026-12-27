import "./testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ReactElement } from "react";
import type { PanelHeader } from "../features/panels.ts";
import type { HeaderMenu, HeaderMenuItem } from "./HeaderDots.tsx";

const { createElement, useState } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { hookPage } = await import("./testing/hooks.ts");
const { PanelHeaderHost, usePanelHeader } = await import("../features/panels.ts");
const { RoomScope, RoomScopeProvider } = await import("../state/scope.ts");
const { headerSections, pageDots } = await import("./HeaderDots.tsx");
const { SheetHeader } = await import("./SheetHeader.tsx");

const REMOVE: HeaderMenuItem = { id: "delete", kind: "remove", title: "Delete encounter", about: "e1" };
/** The dots in the header, which a pick that opens a dialog hands on as where focus goes back to. */
const DOTS = { current: null };
const COPY: HeaderMenuItem = { id: "copy", kind: "act", title: "Duplicate", icon: "copy" };
const page = (over: Partial<Omit<PanelHeader, "armed" | "onStay">> = {}): PanelHeader => ({ title: "Goblin ambush", parent: "Encounters", id: "e1", onBack() {}, menu: { label: "More for this encounter", items: [REMOVE], onPick() {} }, ...over });

/** What the host hears of a page that is drawn anew with each `draw`. */
function hosted(first: PanelHeader) {
  const heard: (PanelHeader | null)[] = [];
  const host = hookPage().mount(() => PanelHeaderHost({ onHeader: (h) => heard.push(h) }));
  const panel = hookPage(host.now);
  let header = first;
  let redraw = () => {};
  panel.mount(() => {
    const [n, setN] = useState(0);
    redraw = () => setN(n + 1);
    usePanelHeader(header);
  });
  return {
    heard,
    draw(next: PanelHeader) {
      header = next;
      redraw();
      panel.settle();
    },
  };
}

describe("a page's menu in its header", () => {
  test("a menu made anew with every render publishes nothing new, and a pick reaches the latest one", () => {
    const picks: string[] = [];
    const menu = (say: string): HeaderMenu => ({ label: "More for this encounter", items: [{ ...REMOVE }], onPick: (id, _by, dots) => void picks.push(`${say} ${id}${dots === DOTS ? " from the dots" : ""}`) });
    const { heard, draw } = hosted(page({ menu: menu("first") }));
    assert.equal(heard.length, 1);
    draw(page({ menu: menu("second") }));
    assert.equal(heard.length, 1);
    heard[0]!.menu!.onPick("delete", "pointer", DOTS);
    assert.deepEqual(picks, ["second delete from the dots"]);
  });

  test("what an item shows publishes again, and what a pick answers comes back, so the menu can stay", () => {
    const { heard, draw } = hosted(page({ menu: { label: "More", items: [{ ...REMOVE, busy: false, busyWords: "Deleting" }], onPick: () => "stay" } }));
    assert.equal(heard[0]!.menu!.onPick("delete", "key", DOTS), "stay");
    draw(page({ menu: { label: "More", items: [{ ...REMOVE, busy: true, busyWords: "Deleting" }], onPick: () => "stay" } }));
    assert.deepEqual(heard.at(-1)!.menu!.items, [{ ...REMOVE, busy: true, busyWords: "Deleting" }]);
    draw(page({ menu: null }));
    assert.equal(heard.at(-1)!.menu, undefined);
  });

  test("a menu with nothing in it is none", () => {
    const { heard } = hosted(page({ menu: { label: "More", items: [], onPick() {} } }));
    assert.equal(heard[0]!.menu, undefined);
    assert.equal(pageDots(heard[0]), null);
    assert.equal(pageDots(null), null);
  });

  test("what takes something away stands last, under a line where acts stand over it", () => {
    assert.deepEqual(headerSections([REMOVE, COPY]).map((s) => [s.items.map((it) => it.id), s.separator ?? false]), [[["copy"], false], [["delete"], true]]);
    assert.deepEqual(headerSections([REMOVE]).map((s) => [s.items.map((it) => it.id), s.separator]), [[["delete"], false]]);
  });

  test("each page has dots of its own, also under one title, and a new title keeps them", () => {
    const key = (p: PanelHeader) => (pageDots(p) as ReactElement).key;
    assert.notEqual(key(page()), key(page({ id: "e2" })));
    assert.equal(key(page()), key(page({ title: "Goblin ambush at the ford" })));
  });

  test("the dots stand between the dock's buttons and Close, and step aside while Back asks", () => {
    const draw = (armed: string | null) =>
      renderToStaticMarkup(
        createElement(RoomScopeProvider, {
          scope: new RoomScope(),
          children: createElement(SheetHeader, { title: "Goblin ambush", back: { label: "Back to Encounters", onBack() {}, onStay() {}, armed }, actions: createElement("button", { "aria-label": "Alerts" }), dots: pageDots(page()), onClose() {} }),
        }),
      );
    const names = (html: string) => [...html.matchAll(/<button[^>]*aria-label="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(names(draw(null)), ["Back to Encounters", "Alerts", "More for this encounter", "Close Goblin ambush"]);
    assert.match(draw(null), /<button[^>]*aria-expanded="false"[^>]*aria-haspopup="menu"|<button[^>]*aria-haspopup="menu"[^>]*aria-expanded="false"/);
    assert.deepEqual(names(draw("Discard changes?")), ["Discard changes?", "Close Goblin ambush"]);
  });
});
