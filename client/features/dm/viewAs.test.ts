import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { RoomState, Token, Viewer } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { DM, P1, character, member, room, token } from "#shared/testutil.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { createViewAs, viewAsPlayers, ViewAsEye } = await import("./viewAs.tsx");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");

/*
 * View as a player from a token (D-261027-09): which players it offers, that
 * a player never sees it, and the one preview every entry shares.
 */

/** Ana (p1) and Ben (p2), named so the order by name shows. */
const table = (over: Partial<RoomState> = {}): RoomState => {
  const base = room(over);
  return { ...base, members: { ...base.members, p1: { ...member("p1"), name: "Ana" }, p2: { ...member("p2"), name: "Ben" } } };
};

const names = (state: RoomState, t: Token) => viewAsPlayers(state, t).map((m) => m.name);

describe("who a token offers View as", () => {
  test("a player who owns the token directly", () => {
    assert.deepEqual(names(table(), token("t", { kind: "pc", ownerIds: ["p1"] })), ["Ana"]);
  });

  test("a player who owns it only through its character", () => {
    const thorn = character("thorn", { ownerIds: ["p2"] });
    assert.deepEqual(names(table({ characters: { thorn } }), token("t", { kind: "pc", ownerIds: [], actor: { ref: "thorn" } })), ["Ben"]);
  });

  test("a companion's players, through its character, even before its own owners are in step", () => {
    const thorn = character("thorn", { ownerIds: ["p2", "p1"] });
    const wolf = token("w", { kind: "monster", ownerIds: [], companion: { of: "thorn", turn: "shared" } });
    assert.deepEqual(names(table({ characters: { thorn } }), wolf), ["Ana", "Ben"]);
  });

  test("none for a monster or NPC no player owns, and never the DM, even listed as an owner", () => {
    assert.deepEqual(names(table(), token("g")), []);
    assert.deepEqual(names(table(), token("n", { kind: "npc", ownerIds: ["dm1"] })), []);
  });

  test("several owners, each once, by name", () => {
    const thorn = character("thorn", { ownerIds: ["p1"] });
    assert.deepEqual(names(table({ characters: { thorn } }), token("t", { ownerIds: ["p2", "p1"], actor: { ref: "thorn" } })), ["Ana", "Ben"]);
  });

  test("an owner who left the room is not offered", () => {
    assert.deepEqual(names(table(), token("t", { ownerIds: ["gone", "p2"] })), ["Ben"]);
  });
});

function render(state: RoomState, viewer: Viewer, element: ReturnType<typeof createElement>): string {
  const view = projectState(state, viewer, { sceneId: "s1" });
  const store = createStore(() => ({ view, you: { memberId: viewer.memberId, role: viewer.role }, roomId: "r1", connection: "open", pending: [], local: { selectedIds: [], multi: false } }));
  return renderToStaticMarkup(
    createElement(RoomProvider, {
      store: store as never,
      actions: { dispatch: () => 1, newId: () => "x" } as never,
      ui: {} as never,
      assets: { url: () => "" } as never,
      children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: element }),
    }),
  );
}

describe("the person beside a player in a token's Owners group", () => {
  test("a player never sees it", () => {
    assert.equal(render(table(), P1, createElement(ViewAsEye, { player: { id: "p2", name: "Ben" } })), "");
  });

  test("is named for that player", () => {
    assert.match(render(table(), DM, createElement(ViewAsEye, { player: { id: "p2", name: "Ben" } })), /aria-label="View as Ben"/);
  });
});

describe("the one preview every entry opens", () => {
  const el = (name: string) => ({ name }) as unknown as HTMLElement;
  /** Whose view it is: a player's id, or the kind of the other two. */
  const whose = (viewAs: ReturnType<typeof createViewAs>) => {
    const target = viewAs.store.getState().target;
    return target?.kind === "member" ? target.memberId : target?.kind;
  };

  test("opens with the control focus returns to, and Exit clears it", () => {
    const viewAs = createViewAs();
    const bar = el("bar");
    viewAs.open({ kind: "member", memberId: "p1", name: "Ana", returnFocus: bar });
    assert.equal(whose(viewAs), "p1");
    assert.equal(viewAs.store.getState().target?.returnFocus, bar);
    viewAs.exit();
    assert.equal(viewAs.store.getState().target, null);
  });

  test("a second entry while one is open opens nothing, and the first keeps its player and its return", () => {
    const viewAs = createViewAs();
    const bar = el("bar");
    viewAs.open({ kind: "member", memberId: "p1", name: "Ana", returnFocus: bar });
    viewAs.open({ kind: "member", memberId: "p2", name: "Ben", returnFocus: el("panel") });
    assert.equal(whose(viewAs), "p1");
    assert.equal(viewAs.store.getState().target?.returnFocus, bar);
    viewAs.exit();
    viewAs.open({ kind: "member", memberId: "p2", name: "Ben", returnFocus: el("panel") });
    assert.equal(whose(viewAs), "p2", "after Exit the next entry opens");
  });

  test("the party's view and the TV's share it, so neither stacks on the other or on a player's", () => {
    for (const kind of ["party", "tv"] as const) {
      const viewAs = createViewAs();
      const button = el("button");
      viewAs.open({ kind, returnFocus: button });
      viewAs.open({ kind: "member", memberId: "p1", name: "Ana", returnFocus: el("panel") });
      viewAs.open({ kind: kind === "tv" ? "party" : "tv", returnFocus: el("chip") });
      assert.equal(whose(viewAs), kind);
      assert.equal(viewAs.store.getState().target?.returnFocus, button);
      viewAs.exit();
      assert.equal(viewAs.store.getState().target, null);
    }
  });
});
