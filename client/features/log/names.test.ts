import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { LogEntry, LogEvent, RoomState, Viewer } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { actor, DM, entry, P1, room, token } from "#shared/testutil.ts";
import { labelsFor } from "../../lib/labels.ts";
import { dmAlerts } from "../traps/alerts.ts";

/*
 * fe-p5's fight: three Goblin Warriors the party has not met, whose badges
 * and tracker rows read (1), (2) and (3) on the DM's device, while the Log
 * read "Goblin Warrior" for each. Every screen that writes log text names a
 * creature from the device's label map (the Names contract, N1), so the DM
 * reads the bracketed previews and a player never does.
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { default: LogPanel } = await import("../../panels/LogPanel.tsx");
const { HpLog } = await import("../encounter/HpLog.tsx");

const AT = "2026-12-22T20:00:00.000Z";

function warriors(): RoomState {
  const warrior = (id: string, x: number) => token(id, { name: "Goblin Warrior", x, actor: { inline: actor({ hp: { cur: 3, max: 10, temp: 0 } }) } });
  const line = (id: string, data: LogEvent): LogEntry => ({ id, at: AT, kind: "event", data });
  return room({
    tokens: { w1: warrior("w1", 1), w2: warrior("w2", 2), w3: warrior("w3", 3) },
    encounter: { rev: 0, round: 1, activeEntryId: "e2", entries: [entry("e1", { tokenId: "w1", value: 14 }), entry("e2", { tokenId: "w2", value: 12 }), entry("e3", { tokenId: "w3", value: 9 })] },
    // Seen when written, so a player's projection reads them too.
    log: [line("1:0", { type: "turn", entryId: "e2", round: 1, seen: true }), line("2:0", { type: "hp", tokenId: "w1", change: "damage", amount: 7, left: { cur: 3, max: 10, temp: 0 }, seen: true })],
  });
}

/**
 * The panel's text as `viewer` reads it. `copy` is whose copy the store holds: the viewer's own projection, or
 * the DM's whole room under a player's role, as a DM's "view as" page and a table display may hold before their own arrives.
 */
function render(state: RoomState, viewer: Viewer, panel: "log" | "hp", copy: "own" | "dm" = "own"): string {
  const view = copy === "own" ? projectState(state, viewer, { sceneId: "s1" }) : state;
  const store = createStore(() => ({ roomId: "room", view, floorView: view, you: viewer, sceneId: "s1", local: { selectedIds: [], multi: false } }));
  const child = panel === "log" ? createElement(LogPanel, { selectedTokenId: null, shown: true, close() {} }) : createElement(HpLog, { all: false, onAll() {} });
  const markup = renderToStaticMarkup(
    createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: child }) }),
  );
  return markup.replace(/<[^>]*>/g, " ").replaceAll("&#x27;", "'");
}

describe("log text names a creature as its badge and tracker row do", () => {
  test("the DM's Log names unmet creatures with their bracketed previews", () => {
    const text = render(warriors(), DM, "log");
    assert.match(text, /Round 1: Goblin Warrior \(2\)'s turn\./);
    assert.match(text, /Goblin Warrior \(1\) takes 7 damage, 3\/10 left\./);
  });

  test("the DM's fight HP log does too", () => {
    assert.match(render(warriors(), DM, "hp"), /Goblin Warrior \(1\) takes 7 damage/);
  });

  test("once the party meets them, the same lines read the table's numbers", () => {
    const state = warriors();
    state.scenes.s1!.numbers = { names: { "Goblin Warrior": [1, 3] } };
    for (const [id, n] of [["w1", 1], ["w2", 2], ["w3", 3]] as const) Object.assign(state.tokens[id]!, { met: 1, number: n });
    const text = render(state, DM, "log");
    assert.match(text, /Round 1: Goblin Warrior 2's turn\./);
    assert.match(text, /Goblin Warrior 1 takes 7 damage/);
  });

  test("a player's Log names the same creatures with no bracket", () => {
    const text = render(warriors(), P1, "log");
    assert.match(text, /Round 1: Goblin Warrior's turn\./);
    assert.match(text, /Goblin Warrior takes damage/);
    assert.doesNotMatch(text, /\(\d\)/);
  });

  test("the role decides, not the copy: a player's role over the DM's whole room reads no bracket in the Log or the HP log", () => {
    const log = render(warriors(), P1, "log", "dm");
    assert.match(log, /Round 1: Goblin Warrior's turn\./);
    assert.doesNotMatch(log, /\(\d\)/);
    const hp = render(warriors(), P1, "hp", "dm");
    assert.match(hp, /Goblin Warrior takes 7 damage/);
    assert.doesNotMatch(hp, /\(\d\)/);
  });

  test("the DM's trap toast names a creature with its preview", () => {
    const state = warriors();
    const went: LogEntry = { id: "3:0", at: AT, kind: "event", data: { type: "trap", trapId: "t1", sceneId: "s1", name: "Ember Plate", how: "enter", by: ["w3"], hits: 1, did: [] } };
    assert.equal(dmAlerts([went], state, "s1", labelsFor(state, "dm"))[0]?.text, "Ember Plate went off: Goblin Warrior (3).");
  });
});
