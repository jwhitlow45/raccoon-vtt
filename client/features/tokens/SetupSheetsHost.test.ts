import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import type { ReactElement } from "react";
import { createStore } from "zustand/vanilla";
import type { Character } from "#shared/model.ts";
import { P1, character, room } from "#shared/testutil.ts";
import { CHARACTER_GONE, openSetupSheet } from "./characterPage.ts";

// A render to markup reads a store as it was first made, and has no page body for a dialog to draw into. Stores read as they are now instead, and a dialog draws in place (modules/parts.markup.test.ts does the same).
const require = createRequire(import.meta.url);
const react = require("react") as { useSyncExternalStore(subscribe: unknown, get: unknown, server?: unknown): unknown };
const sync = react.useSyncExternalStore;
react.useSyncExternalStore = (subscribe, get) => sync(subscribe, get, get);
(require("react-dom") as { createPortal(children: unknown): unknown }).createPortal = (children) => children;
Object.assign(globalThis, { document: { body: {}, activeElement: null, querySelectorAll: () => [] } });

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { ResourceSheet } = await import("../resources/ResourceSheet.tsx");
const { ClassesSheet } = await import("../slots/ClassesSheet.tsx");
const { SetupSheetsHost } = await import("./SetupSheetsHost.tsx");

const RAGE = { id: "rage", name: "Rage", max: 3, used: 1, reset: "long" as const };
const bree = (over: Partial<Character> = {}) => character("bree", { name: "Bree", ...over });
const props = { opener: { current: null }, onClose() {} };

function markup(child: ReactElement, scope = new RoomScope(), mine = bree()): string {
  const store = createStore(() => ({ view: room({ characters: { bree: mine } }), roomId: "r1", connection: "open", you: P1, sceneId: "s1", local: { selectedIds: [], multi: false } }));
  return renderToStaticMarkup(
    createElement(RoomProvider, {
      store: store as never,
      actions: { dispatch: () => 1, newId: () => "id" } as never,
      ui: { notify() {} } as never,
      assets: { url: () => "" } as never,
      children: createElement(RoomScopeProvider, { scope, children: child }),
    }),
  );
}

/** The form's button and whether it is off. */
function submit(html: string): { words: string; off: boolean } {
  const [, tag, words] = /(<button\b[^>]*type="submit"[^>]*>)(.*?)<\/button>/.exec(html) ?? [];
  assert.ok(tag, "the sheet has its button");
  // The words that show, before the unseen copies that keep the room for its spinner.
  return { words: words!.split("data-kept")[0]!.replace(/<[^>]*>?/g, ""), off: /\sdisabled=""|aria-disabled="true"/.test(tag) };
}

describe("the Classes sheet with no class picked", () => {
  const html = markup(createElement(ClassesSheet, { character: bree({ level: 5 }), ...props }));

  test("a character with no classes gets one row on Pick a class at its level, named New class, and its Class takes focus", () => {
    assert.equal(html.match(/data-class-row=/g)?.length, 1);
    assert.match(html, /role="group" aria-label="New class"/);
    assert.match(html, /<select\b[^>]*autofocus=""[^>]*><option value="" selected="">Pick a class<\/option>/i);
    assert.match(html, /aria-label="New class level"/);
    assert.match(html, /aria-label="Remove new class"/);
    assert.match(html, /value="5"/);
  });

  test("it says what to do, and Save is off", () => {
    assert.match(html, /Pick a class, then its level\. Add a class for each one you multiclass into\./);
    assert.deepEqual(submit(html), { words: "Save", off: true });
  });

  test("a character with classes gets its own rows, none on Pick a class, focus left to the sheet, and Save on", () => {
    const kept = markup(createElement(ClassesSheet, { character: bree({ level: 3, classes: [{ id: "fighter", level: 3 }] }), ...props }));
    assert.match(kept, /role="group" aria-label="Fighter"/);
    assert.doesNotMatch(kept, /Pick a class/);
    assert.doesNotMatch(kept, /<select\b[^>]*autofocus/i);
    assert.equal(submit(kept).off, false);
  });
});

describe("the Room's host of the setup sheets", () => {
  const host = (sheet: Parameters<typeof openSetupSheet>[2] | null, mine = bree()) => {
    const scope = new RoomScope();
    if (sheet) openSetupSheet(scope, "bree", sheet);
    return markup(createElement(SetupSheetsHost), scope, mine);
  };

  test("draws the sheet open on the page, for the character it was opened for, and nothing with none open", () => {
    assert.equal(host(null), "");
    assert.match(host({ kind: "classes" }, bree({ classes: [{ id: "fighter", level: 3 }] })), /data-class-row=.*aria-label="Fighter"/);
    assert.match(host({ kind: "resource", mode: { kind: "edit", id: "rage" } }, bree({ resources: [RAGE] })), /value="Rage"/);
  });

  test("draws nothing of a character the viewer never edited", () => {
    assert.equal(host({ kind: "classes" }, bree({ ownerIds: ["p2"], classes: [{ id: "fighter", level: 3 }] })), "");
  });
});

describe("a setup sheet whose character is the viewer's no longer", () => {
  const cases = [
    { name: "the Classes sheet", draw: (gone: boolean) => createElement(ClassesSheet, { character: bree({ level: 3, classes: [{ id: "fighter", level: 3 }] }), gone, ...props }), keeps: /aria-label="Fighter"/ },
    { name: "Edit Rage", draw: (gone: boolean) => createElement(ResourceSheet, { character: bree({ resources: [RAGE] }), mode: { kind: "edit" as const, id: "rage" }, gone, ...props }), keeps: /value="Rage"/ },
    { name: "Add a class resource", draw: (gone: boolean) => createElement(ResourceSheet, { character: bree({ classes: [{ id: "barbarian", level: 5 }], level: 5 }), mode: { kind: "add" as const }, gone, ...props }), keeps: /Rage/ },
  ];
  for (const { name, draw, keeps } of cases) {
    test(`${name} keeps what it holds, says why it cannot be saved, and turns its button off`, () => {
      const gone = markup(draw(true));
      assert.match(gone, keeps);
      assert.ok(gone.includes(CHARACTER_GONE));
      assert.match(gone, /role="alert"/);
      assert.equal(submit(gone).off, true);
      const still = markup(draw(false));
      assert.match(still, keeps);
      assert.ok(!still.includes(CHARACTER_GONE));
      assert.equal(submit(still).off, false);
    });
  }

  test("Remove is no longer offered, as it saves too", () => {
    assert.match(markup(cases[1]!.draw(false)), /Remove Rage/);
    assert.doesNotMatch(markup(cases[1]!.draw(true)), /Remove Rage/);
  });
});
