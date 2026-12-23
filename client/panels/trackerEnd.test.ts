import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { RoomState, Viewer } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { DM, entry, P1, room, token } from "#shared/testutil.ts";
import { INITIAL_LOCAL } from "../state/types.ts";

/*
 * The tracker's End the fight, its New fight words and what they say to
 * whom, drawn to markup.
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../state/scope.ts");
const { default: TrackerPanel, EndFight } = await import("./TrackerPanel.tsx");

type Node = import("react").ReactNode;

function around(state: RoomState, who: Viewer, child: Node, sent: ClientOp[] = []): string {
  const store = createStore(() => ({ view: state, floorView: state, roomId: "r1", connection: "open", sceneId: "s1", you: who, pending: [], online: [], toasts: [], local: { ...INITIAL_LOCAL } }));
  return renderToStaticMarkup(
    createElement(RoomProvider, {
      store: store as never,
      actions: { dispatch: (op: ClientOp) => sent.push(op), newId: () => "x" } as never,
      ui: { notify() {} } as never,
      assets: { url: () => "" } as never,
      children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: child }),
    }),
  );
}

const panel = (state: RoomState, who: Viewer, selectedTokenId: string | null = null) => around(state, who, createElement(TrackerPanel as never, { close() {}, selectedTokenId } as never));

function fight(): RoomState {
  const state = room({ tokens: { gob: token("gob"), orc: token("orc", { name: "Orc" }) } });
  state.encounter = { rev: 0, round: 1, activeEntryId: "e-gob", entries: [entry("e-gob", { tokenId: "gob", value: 12 }), entry("e-orc", { tokenId: "orc", value: 8 })] };
  return state;
}

test("End the fight stands right under the order, for the DM alone, and Turn timer keeps its own section", () => {
  const html = panel(fight(), DM);
  const lastRow = html.lastIndexOf("data-entry-row");
  const end = html.indexOf("End the fight");
  assert.ok(lastRow > 0 && end > lastRow, "after the last row");
  assert.ok(html.slice(lastRow, end).includes("</ol>") || html.slice(lastRow, end).includes("</ul>"), "outside the list");
  assert.ok(end < html.indexOf("Auto Initiative"), "before the first section of controls");
  assert.equal(html.indexOf("End the fight", end + 1), -1, "once");
  assert.doesNotMatch(html, />End</, "no heading of its own");
  assert.match(html, />Turn timer</);
  assert.doesNotMatch(panel(fight(), P1), /End the fight/);
});

/** End the fight drawn after `details`, the `detail` of each click on it in turn, what was sent, and the op numbers it told the panel of. */
function pressed(...details: number[]): { html: string; sent: ClientOp[]; told: (readonly number[] | null)[] } {
  const sent: ClientOp[] = [];
  const told: (readonly number[] | null)[] = [];
  let left = details;
  // A press inside a render draws the component again with the state it set, as a press on the page would.
  function Pressed() {
    const tree = EndFight({ onPress: (ops) => told.push(ops) }) as unknown as { props: { onClick(event: { detail: number }): void } };
    const [next, ...rest] = left;
    left = rest;
    if (next !== undefined) tree.props.onClick({ detail: next });
    return tree as never;
  }
  return { html: around(fight(), DM, createElement(Pressed), sent), sent, told };
}

test("End the fight takes a second press, worded for the key or the pointer that armed it", () => {
  assert.match(pressed().html, />End the fight</);
  const key = pressed(0);
  assert.match(key.html, />Press again to end the fight</);
  assert.deepEqual(key.sent, []);
  assert.deepEqual(key.told, [], "a press that only arms ends nothing");
  const pointer = pressed(1);
  assert.match(pointer.html, />(?:Tap|Click) again to end the fight</);
  assert.deepEqual(pointer.sent, []);
  for (const twice of [pressed(0, 0), pressed(1, 1), pressed(0, 1)]) {
    assert.deepEqual(twice.sent, [{ t: "encounter.end" }]);
    assert.deepEqual(twice.told, [[1]]);
    assert.match(twice.html, />End the fight</, "not armed any more");
  }
});

test("New fight names the selected token as one, and says who Visible to players leaves out", () => {
  const { encounter: _none, ...rest } = fight();
  const calm: RoomState = { ...rest, encounter: null };
  const help = "Visible to players leaves out hidden creatures and any the players cannot see now.";
  assert.ok(panel(calm, DM, "orc").includes(">Selected: Orc<"));
  assert.ok(panel(calm, DM).includes(">Selected token<"));
  assert.ok(panel(calm, DM).includes(help));
  const late = fight();
  late.encounter!.entries.pop();
  assert.ok(panel(late, DM, "orc").includes(">Selected: Orc<"), "More creatures too");
  assert.ok(!panel(late, DM, "orc").includes(help), "the line is New fight's");
});

test("a fight's end and its start each leave one control marked to take focus, the first way to start and the turn button", () => {
  const { encounter: _none, ...rest } = fight();
  const calm = panel({ ...rest, encounter: null }, DM, "orc");
  const starts = calm.slice(calm.indexOf('data-fight-starts=""'));
  assert.match(starts, /^[^>]*><button(?![^>]*disabled)[^>]*>Selected: Orc</);
  assert.equal(panel(fight(), DM).split('data-rvtt-action="turn"').length, 2, "one turn button");
  assert.doesNotMatch(panel({ ...rest, encounter: null }, P1), /data-fight-starts/, "a player starts none");
});
