import { PageElement, PageInput, place, pointer, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { RoomSettings } from "#shared/model.ts";
import { member, room } from "#shared/testutil.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { ROOM_SETTINGS_SECTIONS, roomSettingsFoldsSlot } = await import("../../lib/folds.ts");
const { focusTarget, openAt, routeSlot } = await import("../search/route.ts");
const { ROOM_SETTINGS_ENTRIES } = await import("./search.ts");
const { allFields, foldsAway, settingAnchor } = await import("./form.ts");
const { default: SettingsPanel } = await import("../../panels/SettingsPanel.tsx");

// The test page has no layout.
Object.assign(globalThis, {
  getComputedStyle: () => ({ overflowY: "visible", width: "0px", getPropertyValue: () => "" }),
  HTMLInputElement: PageInput,
  HTMLTextAreaElement: class {},
  HTMLSelectElement: class {},
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
});

const FOLDED = allFields().filter(foldsAway);
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const undo of cleanups.splice(0)) undo();
});

/** Room settings on the page, on a device that has never opened it. */
async function open(settings: Partial<RoomSettings> = {}) {
  const view = room({ members: { dm1: member("dm1", "dm"), p1: { ...member("p1", "player"), name: "Pat" } } });
  Object.assign(view.meta.settings, settings);
  const store = createStore<object>(() => ({ view, floorView: view, you: { memberId: "dm1", role: "dm" }, roomId: "r1", sceneId: null, connection: "open", pending: [], online: [], local: { selectedIds: [], multi: false } }));
  const scope = new RoomScope();
  const folds = scope.get(roomSettingsFoldsSlot);
  for (const section of ROOM_SETTINGS_SECTIONS) folds.tap(section, false, false);
  scope.get(routeSlot).room = { offers: () => true, ask() {} };
  const at = place();
  const root = createRoot(at.root as never);
  const dispatch = (op: { settings?: Partial<RoomSettings> }) => {
    const next = { ...view, meta: { ...view.meta, settings: { ...view.meta.settings, ...op.settings } } };
    store.setState({ view: next, floorView: next });
    return 1;
  };
  root.render(
    createElement(RoomProvider, {
      store: store as never,
      actions: { dispatch, newId: () => "x" } as never,
      ui: { notify() {}, holdReload() {} } as never,
      assets: {} as never,
      children: createElement(RoomScopeProvider, { scope, children: createElement(SettingsPanel as never, { close() {} }) }),
    }),
  );
  await settled();
  cleanups.push(() => {
    root.unmount();
    at.remove();
  });
  const part = (key: string) => at.root.querySelector(`[data-search="${settingAnchor(key as never)}"]`)!;
  return { scope, part, line: (key: string) => part(key).querySelector("button[aria-expanded]")! };
}

describe("Room settings' choices fold to a line with their value", () => {
  test("each is a shut line that says its value, and every one has its fold", async () => {
    const { line, part } = await open({ turnTimerSec: 60, playersDraw: [], newScenePlayers: "explore", critRule: "maxPlusRoll", playersSeeOrder: "allies" });
    assert.deepEqual(FOLDED.map((f) => f.key).sort(), [...ROOM_SETTINGS_SECTIONS].sort());
    for (const { key } of FOLDED) assert.deepEqual([line(key).getAttribute("aria-expanded"), part(key).querySelectorAll("input").length], ["false", 0], key);
    assert.deepEqual(
      FOLDED.map((f) => line(f.key).textContent),
      [
        "Who can move any tokenNo one",
        "Who can drawNo players chosen",
        "Initiative order players seePlayer characters and allies, the rest on their turn",
        "Critical Hit damageMax plus a roll",
        "Turn timer1 minute",
        "Diagonal movesEvery square is 5 ft",
        "Which squares an area coversAt least half the square",
        "Which creatures an area catchesAny square the creature is in",
        "Players see on new scenesExplore",
      ],
    );
  });

  test("a press opens the line's cards and keeps the focus on it, and its value follows a pick", async () => {
    const { line, part } = await open();
    await pointer(line("turnTimerSec"));
    assert.equal(line("turnTimerSec").getAttribute("aria-expanded"), "true");
    assert.equal(document.activeElement, line("turnTimerSec") as never);
    const minute = part("turnTimerSec").querySelectorAll("label").find((l) => l.textContent === "1 minute")!;
    await pointer(minute.querySelector("input")!);
    await pointer(line("turnTimerSec"));
    assert.equal(line("turnTimerSec").textContent, "Turn timer1 minute");
  });

  test("the search opens a setting's line and focuses the picked card, and the players' ticks under it", async () => {
    for (const field of FOLDED) {
      const { scope, part, line } = await open({ playersMoveAny: ["p1"] });
      const entry = ROOM_SETTINGS_ENTRIES.find((e) => e.act.t === "open" && e.act.route.anchor === settingAnchor(field.key));
      assert.ok(entry?.act.t === "open", field.key);
      openAt(scope, { openPanel() {} }, entry.act.route);
      await settled();
      assert.equal(line(field.key).getAttribute("aria-expanded"), "true", field.key);
      const target = focusTarget(part(field.key) as never) as unknown as PageInput;
      assert.deepEqual([target.type, target.checked], ["radio", true], field.key);
      const others = FOLDED.filter((f) => f.key !== field.key && line(f.key).getAttribute("aria-expanded") === "true");
      assert.deepEqual(others, [], "only what was looked for");
    }
    const { scope, part } = await open({ playersMoveAny: ["p1"] });
    const chosen = `${settingAnchor("playersMoveAny")}.chosen`;
    const ticks = ROOM_SETTINGS_ENTRIES.find((e) => e.act.t === "open" && e.act.route.anchor === chosen);
    assert.ok(ticks?.act.t === "open");
    openAt(scope, { openPanel() {} }, ticks.act.route);
    await settled();
    const group = part("playersMoveAny").querySelector(`[data-search="${chosen}"]`) as PageElement | null;
    assert.equal(group?.textContent, "Pat");
  });
});
