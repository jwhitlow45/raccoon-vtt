import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { RoomState } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { apply, character, DM, P1, room, token } from "#shared/testutil.ts";
import { panelFocusSlot } from "../../pages/mapFocus.ts";
import { RoomScope } from "../../state/scope.ts";
import { characterPageSlot } from "../tokens/characterPage.ts";
import { takeStep } from "./take.ts";

/** P1's page over `state`, and all that a press there sends, opens, selects and focuses, in order. */
function page(state: RoomState) {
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
          dispatch: (op: ClientOp) => {
            did.push(op);
            return pending.push({ op });
          },
        },
        ui: { openPanel: (id: string) => void did.push(["open", id]), select: (id: string | null) => void did.push(["select", id]) } as never,
      },
      does,
    );
  return { did, scope, take };
}

const table = () => {
  const state = room();
  state.meta.settings.playersCreateCharacters = true;
  state.characters.thistle = character("thistle", { name: "Thistle", ownerIds: ["p1"] });
  return state;
};

describe("a press of the step's button", () => {
  test("opens Characters at New character, with focus in the panel", () => {
    const p = page(room());
    p.take({ t: "create" });
    assert.deepEqual(p.did, [["open", "characters"], ["focus", "characters"]]);
    assert.equal(p.scope.get(characterPageSlot).getState().form?.kind, "new");
  });

  test("places the character in the middle of the scene and selects its token", () => {
    const p = page(table());
    p.take({ t: "place", characterId: "thistle" });
    const [create, select] = p.did as [Extract<ClientOp, { t: "token.create" }>, unknown];
    assert.equal(create.t, "token.create");
    assert.deepEqual([create.token.actor, create.token.sceneId, create.token.x], [{ ref: "thistle" }, "s1", 20]);
    assert.deepEqual(select, ["select", create.token.id]);
  });

  test("places nothing twice, nor a character that is gone, as from a toast pressed late", () => {
    const state = table();
    state.tokens.thi = token("thi", { kind: "pc", actor: { ref: "thistle" } });
    const p = page(state);
    p.take({ t: "place", characterId: "thistle" });
    p.take({ t: "place", characterId: "gone" });
    assert.deepEqual(p.did, []);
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
