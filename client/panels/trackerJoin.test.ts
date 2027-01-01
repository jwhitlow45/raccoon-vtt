import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { OrderReveal, RoomState, Token, Viewer } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { character, DM, entry, P1, room, token } from "#shared/testutil.ts";
import { type OnAnswer } from "../state/types.ts";
import { INITIAL_LOCAL } from "../state/panels.ts";

/*
 * What Initiative tells a player whose fight is on: the line under the
 * order and the way in under Your creatures, drawn to markup from the
 * player's own projection.
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../state/scope.ts");
const { drawn } = await import("../components/testing/drawn.ts");
const { joinAwaySlot, staysAway } = await import("../features/encounter/joinAway.ts");
const { default: TrackerPanel, JoinButton } = await import("./TrackerPanel.tsx");

/** The panel as `who` sees this room, with `pending` on its way. */
function panel(state: RoomState, who: Viewer = P1, pending: ClientOp[] = []): string {
  const view = projectState(state, who, { sceneId: "s1" });
  const store = createStore(() => ({ view, floorView: view, roomId: "r1", connection: "open", sceneId: "s1", you: who, pending: pending.map((op, i) => ({ n: i + 1, op, at: 0 })), online: [], toasts: [], local: { ...INITIAL_LOCAL } }));
  return renderToStaticMarkup(
    createElement(RoomProvider, {
      store: store as never,
      actions: { dispatch: () => 1, newId: () => "x" } as never,
      ui: { notify() {} } as never,
      assets: { url: () => "" } as never,
      children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(TrackerPanel as never, { close() {}, selectedTokenId: null } as never) }),
    }),
  );
}

/** Thistle, P1's character, and a mule lent to them, both out of a fight that holds Wren. */
function fight(reveal: OrderReveal, change: (state: RoomState) => void = () => undefined): RoomState {
  const state = room();
  state.meta.settings.playersSeeOrder = reveal;
  state.characters.thistle = character("thistle", { name: "Thistle", ownerIds: ["p1"] });
  state.characters.wren = character("wren", { name: "Wren", ownerIds: ["p2"] });
  state.tokens.thi = token("thi", { name: "Thistle", kind: "pc", disposition: "ally", actor: { ref: "thistle" }, x: 3, y: 3 });
  state.tokens.mule = token("mule", { name: "Mule", kind: "npc", disposition: "ally", ownerIds: ["p1"], x: 4, y: 3 });
  state.tokens.wre = token("wre", { name: "Wren", kind: "pc", disposition: "ally", actor: { ref: "wren" }, x: 5, y: 3 });
  state.encounter = { rev: 0, round: 1, activeEntryId: "e-wre", entries: [entry("e-wre", { tokenId: "wre", value: 15, hadTurn: true })] };
  change(state);
  return state;
}

const LINES: Record<OrderReveal, string> = {
  party: "The party shows from the start. Other creatures join the list on their first turn, if you can see them.",
  allies: "The party and its allies show from the start. Other creatures join the list on their first turn, if you can see them.",
  all: "Creatures you can&#x27;t see stay off the list.",
};
const REVEALS = Object.keys(LINES) as OrderReveal[];

describe("the line under a player's order", () => {
  test("reads by the room's setting alone, right under the order, and the DM's tracker has none", () => {
    for (const reveal of REVEALS) {
      const html = panel(fight(reveal));
      const line = html.indexOf(LINES[reveal]);
      assert.ok(line > html.lastIndexOf("data-entry-row") && html.lastIndexOf("data-entry-row") > 0, `${reveal}: under the last row`);
      assert.ok(line < html.indexOf("Your creatures"), `${reveal}: above Your creatures`);
      for (const other of REVEALS) assert.equal(html.split(LINES[other]).length - 1, other === reveal ? 1 : 0, `${reveal}: ${other}`);
      const dm = panel(fight(reveal), DM);
      for (const other of REVEALS) assert.ok(!dm.includes(LINES[other]), `the DM's, ${reveal}`);
    }
  });

  test("stands with no row in view, and not without a fight", () => {
    const empty = panel(fight("party", (s) => (s.encounter!.entries = [])));
    assert.ok(empty.includes(LINES.party));
    assert.ok(!panel(fight("party", (s) => (s.encounter = null))).includes(LINES.party));
  });

  test("the whole panel is the same with a creature in the fight that the player cannot see as with none", () => {
    const hidden = (change: (s: RoomState) => void) => (s: RoomState) => {
      s.tokens.gob = token("gob", { name: "Goblin", x: 8, y: 3 });
      s.encounter!.entries.push(entry("e-gob", { tokenId: "gob", value: 12, tieOrder: 1 }));
      change(s);
    };
    for (const reveal of REVEALS) {
      const none = panel(fight(reveal));
      assert.equal(panel(fight(reveal, hidden((s) => (s.tokens.gob!.visibility = "dm")))), none, `${reveal}: a hidden token`);
      assert.equal(panel(fight(reveal, hidden((s) => (s.encounter!.entries[1]!.hidden = true)))), none, `${reveal}: a hidden row`);
      if (reveal !== "all") assert.equal(panel(fight(reveal, hidden(() => undefined))), none, `${reveal}: one whose turn has not come`);
      assert.ok(panel(fight(reveal, hidden((s) => { s.tokens.gob!.visibility = "dm"; s.encounter!.activeEntryId = "e-gob"; }))).includes(LINES[reveal]), `${reveal}: the same line on its turn`);
    }
  });
});

describe("Your creatures", () => {
  const HELP = "To join the fight, add a creature, then roll its Initiative.";

  test("says how to join above its buttons, and goes with its last creature", () => {
    const html = panel(fight("party"));
    assert.ok(html.indexOf("Your creatures") < html.indexOf(HELP) && html.indexOf(HELP) < html.indexOf("Add Thistle"));
    assert.ok(html.includes("Add Mule"));
    const inside = panel(fight("party", (s) => s.encounter!.entries.push(entry("e-thi", { tokenId: "thi" }), entry("e-mule", { tokenId: "mule" }))));
    assert.ok(!inside.includes(HELP) && !inside.includes("Your creatures"));
    assert.ok(!panel(fight("party"), DM).includes(HELP));
  });

  test("leaves out a creature the DM hid, which the server would refuse", () => {
    const html = panel(fight("party", (s) => (s.tokens.thi!.visibility = "dm")));
    assert.ok(!html.includes("Add Thistle") && html.includes("Add Mule"));
  });

  test("a creature's button is busy while any add of it is on its way, not another's", () => {
    const busy = (pending: ClientOp[]) =>
      panel(fight("party"), P1, pending).split("<button").flatMap((button) => {
        const name = /Add (\w+)/.exec(button.slice(0, button.indexOf("</button>")))?.[1];
        return name !== undefined && button.slice(0, button.indexOf(">")).includes('aria-busy="true"') ? [name] : [];
      });
    assert.deepEqual(busy([]), []);
    assert.deepEqual(busy([{ t: "encounter.add", entries: [{ id: "e1", tokenId: "thi" }] }]), ["Thistle"]);
    assert.deepEqual(busy([{ t: "encounter.add", entries: [{ id: "e1", tokenId: "mule" }] }]), ["Mule"]);
    assert.deepEqual(busy([{ t: "token.move", tokenId: "thi", x: 1, y: 1 }]), []);
  });

  test("a press adds that creature, and a refusal is remembered as one from any other button is", () => {
    const state = fight("party");
    const view = projectState(state, P1, { sceneId: "s1" });
    const scope = new RoomScope();
    const store = createStore(() => ({ view, confirmed: view, you: P1, pending: [] }));
    const sent: { op: ClientOp; onAnswer?: OnAnswer }[] = [];
    const actions = { newId: () => "e1", dispatch: (op: ClientOp, opts?: { onAnswer?: OnAnswer }) => sent.push({ op, ...opts }) };
    const button = drawn(JoinButton, { token: view.tokens.thi! as Token }, (child) =>
      createElement(RoomProvider, { store: store as never, actions: actions as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope, children: child }) }),
    ) as unknown as { props: { onClick(): void } };
    button.props.onClick();
    assert.deepEqual(sent.map((s) => s.op), [{ t: "encounter.add", entries: [{ id: "e1", tokenId: "thi" }] }]);
    assert.equal(staysAway(scope.get(joinAwaySlot).getState().away, "character:thistle"), false);
    sent[0]!.onAnswer!("refused");
    assert.equal(staysAway(scope.get(joinAwaySlot).getState().away, "character:thistle"), true);
  });
});
