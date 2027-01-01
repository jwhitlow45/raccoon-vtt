import assert from "node:assert/strict";
import { describe, mock, test } from "node:test";
import type { RoomState } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { apply, character, DM, P1, reveal, room, token } from "#shared/testutil.ts";
import { mapFocusSlot, panelFocusSlot } from "../../pages/mapFocus.ts";
import { RoomScope } from "../../state/scope.ts";
import { stageKeysSlot } from "../../state/shortcuts.ts";
import { watchPans } from "../encounter/pan.ts";
import { world } from "../movement/testing.ts";
import { characterPageSlot, openForm, patchForm } from "../tokens/characterPage.ts";
import { takeStep } from "./take.ts";

/** P1's page over `state`, and all that a press there sends, opens, selects and focuses, in order. `refuses` has every change refused on the page. */
function page(state: RoomState, refuses = false) {
  const did: unknown[] = [];
  const scope = new RoomScope();
  scope.get(panelFocusSlot).focus = (id) => void did.push(["focus", id]);
  const pending: { op: ClientOp }[] = [];
  const s = { view: state, confirmed: state, you: P1, sceneId: "s1", pending };
  const take = (does: Parameters<typeof takeStep>[1]) =>
    takeStep(
      {
        scope,
        room: { getState: () => s } as never,
        actions: {
          newId: () => `id${pending.length}`,
          showFloor: (id) => void did.push(["floor", id]),
          dispatch: (op: ClientOp) => {
            did.push(op);
            return refuses ? null : pending.push({ op });
          },
        },
        ui: {
          openPanel: (id: string) => void did.push(["open", id]),
          select: (id: string | null) => void did.push(["select", id]),
          notify: (text: string) => void did.push(["says", text]),
        } as never,
      },
      does,
    );
  return { did, scope, take };
}

const mayMake = () => {
  const state = room();
  state.meta.settings.playersCreateCharacters = true;
  return state;
};
const table = () => {
  const state = mayMake();
  state.characters.thistle = character("thistle", { name: "Thistle", ownerIds: ["p1"] });
  return state;
};

describe("a press of the step's button", () => {
  test("opens Characters at New character, with focus in the panel", () => {
    const p = page(mayMake());
    p.take({ t: "create" });
    assert.deepEqual(p.did, [["open", "characters"], ["focus", "characters"]]);
    assert.equal(p.scope.get(characterPageSlot).getState().form?.kind, "new");
  });

  test("opens nothing once making a character is no longer their step, as from a toast pressed late", () => {
    const late: Record<string, (s: RoomState) => void> = {
      "the DM gave them one": (s) => (s.characters.thistle = character("thistle", { name: "Thistle", ownerIds: ["p1"] })),
      "the DM makes them all now": (s) => (s.meta.settings.playersCreateCharacters = false),
      "a blackout": (s) => (s.meta.view = { ...s.meta.view, blackout: true }),
    };
    for (const [why, change] of Object.entries(late)) {
      const state = mayMake();
      change(state);
      const p = page(state);
      // The companion they started since.
      const store = p.scope.get(characterPageSlot);
      openForm(store, { kind: "companion", characterId: "thistle" });
      const { form } = store.getState();
      p.take({ t: "create" });
      assert.deepEqual(p.did, [], why);
      assert.equal(store.getState().form, form, why);
    }
  });

  test("never takes the place of a companion they typed in, for a character the DM took back", () => {
    const state = mayMake();
    state.characters.thistle = character("thistle", { name: "Thistle", ownerIds: [] });
    const p = page(state);
    const store = p.scope.get(characterPageSlot);
    openForm(store, { kind: "companion", characterId: "thistle" });
    patchForm(store, store.getState().form!.id, (f) => ({ ...f, kept: { typed: { name: "Fang" }, start: "{}" } }));
    const { form } = store.getState();
    p.take({ t: "create" });
    assert.equal(store.getState().form, form);
    assert.deepEqual(p.did, [["open", "characters"], ["focus", "characters"]]);
  });

  test("places the character in the middle of the scene and selects its token", () => {
    const p = page(table());
    p.take({ t: "place", characterId: "thistle" });
    const [create, select] = p.did as [Extract<ClientOp, { t: "token.create" }>, unknown];
    assert.equal(create.t, "token.create");
    assert.deepEqual([create.token.actor, create.token.sceneId, create.token.x], [{ ref: "thistle" }, "s1", 20]);
    assert.deepEqual(select, ["select", create.token.id]);
  });

  test("says so where the character has no room on that side of the walls, and places nothing", () => {
    const state = table();
    const s1 = state.scenes.s1!;
    s1.bounds = { w: 30, h: 20 };
    // A passage one square wide along the map's left edge, where nothing Huge fits.
    state.buildChunks = world({ edges: Object.fromEntries(Array.from({ length: 20 }, (_, y) => [`1,${y},w`, { kind: "wall" as const }])) }).buildChunks;
    state.characters.thistle = character("thistle", { name: "Thistle", ownerIds: ["p1"], size: "huge" });
    const p = page(state);
    p.scope.get(stageKeysSlot).middle = () => ({ x: 0.5, y: 6.5 });
    p.take({ t: "place", characterId: "thistle" });
    assert.deepEqual(p.did, [["says", "No room here for Thistle."]]);
  });

  test("on a black map says so without a word on what is under it, and places nothing", () => {
    const state = table();
    state.scenes.s1 = { ...state.scenes.s1!, fogEnabled: true, vision: { on: true, light: "bright" } };
    const p = page(state);
    p.take({ t: "place", characterId: "thistle" });
    assert.deepEqual(p.did, [["says", "You can't see any of this map yet. The DM puts Thistle on it."]]);
  });

  test("with the middle of the view black, places on ground that shows and takes the map there", () => {
    const state = table();
    state.scenes.s1 = { ...state.scenes.s1!, fogEnabled: true };
    reveal(state, "s1", { x: 2, y: 2, w: 1, h: 1 });
    const pans: unknown[] = [];
    for (const middle of [{ x: 20.5, y: 9.5 }, { x: 2.5, y: 2.5 }]) {
      const p = page(state);
      watchPans(p.scope, (request) => void pans.push(request));
      p.scope.get(stageKeysSlot).middle = () => middle;
      p.take({ t: "place", characterId: "thistle" });
      const [create] = p.did as [Extract<ClientOp, { t: "token.create" }>];
      assert.deepEqual([create.token.x, create.token.y], [2, 2]);
    }
    assert.deepEqual(pans, [{ sceneId: "s1", how: "showIfHidden", tokenId: "id0", by: "hand" }], "a token put down in the middle moves no map");
  });

  test("places nothing twice, nor a character that is gone, as from a toast pressed late", () => {
    const state = table();
    state.tokens.thi = token("thi", { kind: "pc", actor: { ref: "thistle" } });
    const p = page(state);
    p.take({ t: "place", characterId: "thistle" });
    p.take({ t: "place", characterId: "gone" });
    assert.deepEqual(p.did, []);
  });

  test("focuses the map or the token's window once it is placed, since the button is gone, and selects nothing when it was not placed", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const was = { document: globalThis.document, HTMLElement: globalThis.HTMLElement };
    Object.assign(globalThis, { document: { activeElement: null }, HTMLElement: class {} });
    try {
      for (const refuses of [false, true]) {
        const p = page(table(), refuses);
        const map = { focus: () => void p.did.push("map") };
        p.scope.get(mapFocusSlot).el = map as never;
        p.take({ t: "place", characterId: "thistle" });
        mock.timers.tick(1);
        assert.deepEqual(p.did.slice(1), refuses ? [] : [["select", "id0"], "map"]);
      }
    } finally {
      Object.assign(globalThis, was);
      mock.timers.reset();
    }
  });

  test("adds the one creature and opens Initiative, and a second press on the same add sends nothing", () => {
    const state = table();
    state.tokens.thi = token("thi", { kind: "pc", actor: { ref: "thistle" } });
    state.tokens.gob = token("gob", { x: 9 });
    const p = page(apply(state, { t: "encounter.start", entries: [{ id: "e1", tokenId: "gob" }] }, DM));
    p.take({ t: "join", tokenId: "thi" });
    p.take({ t: "join", tokenId: "thi" });
    p.take({ t: "join", tokenId: "gone" });
    const went = [["open", "tracker"], ["focus", "tracker"]];
    assert.deepEqual(p.did, [{ t: "encounter.add", entries: [{ id: "id0", tokenId: "thi" }] }, ...went, ...went]);
  });
});
