import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { ClientOp } from "#shared/protocol.ts";
import { character, P1, room, token } from "#shared/testutil.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../state/view.ts");
const { useAddsOut } = await import("./hooks.ts");

/** The creatures on their way into the fight, as a component in P1's room reads them with these ops unanswered. */
function out(...ops: ClientOp[]): string[] {
  const view = room({
    characters: { thistle: character("thistle", { name: "Thistle", ownerIds: ["p1"] }) },
    tokens: {
      thi: token("thi", { kind: "pc", actor: { ref: "thistle" } }),
      twin: token("twin", { kind: "pc", actor: { ref: "thistle" } }),
      mule: token("mule", { ownerIds: ["p1"] }),
    },
  });
  const store = createStore(() => ({ view, you: P1, pending: ops.map((op, i) => ({ n: i + 1, op, at: 0 })) }));
  let read: ReadonlySet<string> = new Set();
  function Probe() {
    read = useAddsOut();
    return null;
  }
  renderToStaticMarkup(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(Probe) }));
  return [...read];
}

const add = (...tokenIds: string[]): ClientOp => ({ t: "encounter.add", entries: tokenIds.map((tokenId) => ({ id: `e-${tokenId}`, tokenId })) });

test("the creatures an unanswered add names, a character's by any of its tokens, and none from another op", () => {
  assert.deepEqual(out(), []);
  assert.deepEqual(out(add("thi")), ["character:thistle"]);
  assert.deepEqual(out(add("twin")), ["character:thistle"], "the button of its other token waits too");
  assert.deepEqual(out({ t: "encounter.next" }, add("mule"), add("thi")), ["token:mule", "character:thistle"]);
  assert.deepEqual(out({ t: "encounter.start", entries: [{ id: "e", tokenId: "mule" }] }, { t: "token.move", tokenId: "thi", x: 1, y: 1 }), []);
});
