import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { RoomState, Viewer } from "#shared/model.ts";
import { pressValue } from "#shared/presses.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { DM, entry, P1, room, token } from "#shared/testutil.ts";
import { INITIAL_LOCAL } from "../state/panels.ts";

/*
 * The tracker's End the fight, its New fight words and what they say to
 * whom, drawn to markup.
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../state/scope.ts");
const { askCardSlot } = await import("../features/rolls/askCard.ts");
const { default: TrackerPanel, EndFight } = await import("./TrackerPanel.tsx");

type Node = import("react").ReactNode;

function around(state: RoomState, who: Viewer, child: Node, sent: ClientOp[] = [], scope = new RoomScope(), selectedIds: string[] = []): string {
  const store = createStore(() => ({ view: state, floorView: state, roomId: "r1", connection: "open", sceneId: "s1", you: who, pending: [], online: [], toasts: [], local: { ...INITIAL_LOCAL, selectedIds } }));
  return renderToStaticMarkup(
    createElement(RoomProvider, {
      store: store as never,
      actions: { dispatch: (op: ClientOp) => sent.push(op), newId: () => "x" } as never,
      ui: { notify() {} } as never,
      assets: { url: () => "" } as never,
      children: createElement(RoomScopeProvider, { scope, children: child }),
    }),
  );
}

const panel = (state: RoomState, who: Viewer, selectedTokenId: string | null = null) => around(state, who, createElement(TrackerPanel as never, { close() {}, selectedTokenId } as never));

function fight(): RoomState {
  const state = room({ tokens: { gob: token("gob"), orc: token("orc", { name: "Orc" }) } });
  state.encounter = { rev: 0, round: 1, activeEntryId: "e-gob", entries: [entry("e-gob", { tokenId: "gob", value: 12 }), entry("e-orc", { tokenId: "orc", value: 8 })] };
  return state;
}

test("End the fight stands right under the order, for the DM alone, and the turn timer in the folded settings", () => {
  const html = panel(fight(), DM);
  const lastRow = html.lastIndexOf("data-entry-row");
  const end = html.indexOf("End the fight");
  assert.ok(lastRow > 0 && end > lastRow, "after the last row");
  assert.ok(html.slice(lastRow, end).includes("</ol>") || html.slice(lastRow, end).includes("</ul>"), "outside the list");
  assert.ok(end < html.indexOf("Add creatures"), "before the first part that folds");
  assert.equal(html.split('data-search="tracker.end"').length, 2, "once");
  assert.doesNotMatch(html, />End</, "no heading of its own");
  assert.match(html, />Fight settings</);
  assert.match(html, />No timer, sound off</);
  assert.doesNotMatch(panel(fight(), P1), /End the fight/);
});

test("End the fight is a Remove with a flag that asks again, and tells the panel of the op it sent", () => {
  const sent: ClientOp[] = [];
  const told: (readonly number[] | null)[] = [];
  let remove: { asks?: string; sign?: string; onRemove(): void } | null = null;
  // Its onRemove is what the second press runs (components/kinds/Remove.tsx).
  function Drawn() {
    const tree = EndFight({ onPress: (ops) => told.push(ops) }) as unknown as { props: { away: { props: NonNullable<typeof remove> } } };
    remove = tree.props.away.props;
    return tree as never;
  }
  const html = around(fight(), DM, createElement(Drawn), sent);
  assert.match(html, />End the fight</);
  assert.match(html, />End the fight\?</, "the question's room is there from the start");
  const { asks, sign, onRemove } = remove!;
  assert.deepEqual([asks, sign], [undefined, "flag"], "it asks again, the kind's own way");
  onRemove();
  assert.deepEqual(sent, [{ t: "encounter.end", expect: pressValue(fight(), { t: "encounter.end" }) }], "with the fight it was pressed on");
  assert.deepEqual(told, [[1]]);
});

test("End the fight ends Multi-select's own line, over what a pick brings, and a player's line holds the switch alone", () => {
  const picked = (who: Viewer) => around(fight(), who, createElement(TrackerPanel as never, { close() {}, selectedTokenId: null } as never), [], new RoomScope(), ["gob", "orc"]);
  const html = picked(DM);
  const [mode, end, count] = [html.indexOf(">Multi-select<"), html.indexOf("End the fight"), html.indexOf("2 selected:")];
  assert.ok(mode > 0 && mode < end && end < count, `the switch, the end and the picks stand at ${[mode, end, count].join(", ")}`);
  const mine = picked(P1);
  assert.ok(mine.indexOf(">Multi-select<") > 0 && !mine.includes("End the fight"));
});

test("New fight names the selected token as one, and says who Visible to players leaves out", () => {
  const { encounter: _none, ...rest } = fight();
  const calm: RoomState = { ...rest, encounter: null };
  const help = "Visible to players leaves out hidden creatures and any the players cannot see now.";
  assert.match(panel(calm, DM, "orc"), /aria-label="Selected: Orc"[^>]*>(?:<[^>]*>)*Orc</);
  assert.ok(panel(calm, DM).includes(">Selected token<"));
  assert.ok(panel(calm, DM).includes(`Selected token needs one picked on the map. ${help}`));
  assert.ok(!panel(calm, DM, "orc").includes("needs one picked"), "with one picked nothing is missing");
  const late = fight();
  late.encounter!.entries.pop();
  assert.match(panel(late, DM, "orc"), />1 not in the fight</, "Add creatures says who may join");
  assert.ok(!panel(late, DM, "orc").includes(help), "the line is New fight's");
});

test("the room's search lands on New fight's title, not on the button that puts everyone here in a fight", () => {
  const { encounter: _none, ...rest } = fight();
  const calm = panel({ ...rest, encounter: null }, DM);
  assert.match(calm, /<h\d [^>]*data-search="tracker\.new-fight"[^>]*tabindex="-1"[^>]*>New fight</);
  assert.equal(calm.split('data-search="tracker.new-fight"').length, 2, "on the title alone");
});

test("New fight's two counted buttons share a column as wide as their words, so a count of any length keeps to one line", () => {
  const { encounter: _none, ...rest } = fight();
  const calm = panel({ ...rest, encounter: null }, DM);
  const starts = calm.slice(calm.indexOf('data-fight-starts=""'));
  const [first, second] = [starts.indexOf("flex:1 1 auto"), starts.indexOf("flex:999 1 92px")];
  assert.ok(first > 0 && second > first, "two columns, the second with what the first leaves");
  const at = (words: string) => starts.indexOf(words);
  assert.ok(first < at(">Everyone here (") && at(">Everyone here (") < at(">Visible to players (") && at(">Visible to players (") < second);
  assert.ok(second < at(">Selected token<") && at(">Selected token<") < at(">Nobody yet<"));
  // A spinner beside the words would keep its room in the column's width.
  assert.doesNotMatch(starts.slice(0, at(">Nobody yet<")), /data-kept/);
});

test("a fight's end and its start each leave one control marked to take focus, the first way to start and the turn button", () => {
  const { encounter: _none, ...rest } = fight();
  const calm = panel({ ...rest, encounter: null }, DM, "orc");
  const starts = calm.slice(calm.indexOf('data-fight-starts=""'));
  assert.match(starts, /^[^>]*>(?:<div [^>]*>)*<button(?![^>]*disabled)[^>]*>(?:<[^>]*>)*Everyone here /);
  assert.equal(panel(fight(), DM).split('data-rvtt-action="turn"').length, 2, "one turn button");
  assert.doesNotMatch(panel({ ...rest, encounter: null }, P1), /data-fight-starts/, "a player starts none");
});

test("a player's End turn is the solid button, and outlined while the card that asks them for a roll stands open", () => {
  const state = fight();
  state.tokens.gob = token("gob", { ownerIds: ["p1"] });
  const endTurn = (open: boolean) => {
    const scope = new RoomScope();
    const store = scope.get(askCardSlot);
    store.setState({ open });
    store.getInitialState = store.getState;
    const html = around(state, P1, createElement(TrackerPanel as never, { close() {}, selectedTokenId: null } as never), [], scope);
    const button = /<button[^>]*data-rvtt-action="end-turn"[^>]*>/.exec(html);
    assert.ok(button, "End turn shows");
    return /data-kind="(\w+)"/.exec(button[0])?.[1];
  };
  assert.deepEqual([endTurn(false), endTurn(true)], ["main", "act"]);
});
