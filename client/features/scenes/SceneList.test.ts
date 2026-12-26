import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { RoomState, Scene } from "#shared/model.ts";
import { member, room, scene } from "#shared/testutil.ts";
import { RoomScope } from "../../state/scope.ts";
import { writeCollapsed } from "./folders.ts";

/* The scene list as it draws its rows and folders. What a tap does is fe-scenelist.e2e.ts's. */

const kept = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) } });

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScopeProvider } = await import("../../state/scope.ts");
const { SceneList } = await import("./SceneList.tsx");

function list(scenes: Scene[], at: { viewing?: string; players?: string } = {}): string {
  const state: RoomState = room({ members: { dm1: member("dm1", "dm") }, scenes: Object.fromEntries(scenes.map((s) => [s.id, s])) });
  state.meta.playerSceneId = at.players ?? null;
  const store = createStore(() => ({ view: state, floorView: state, you: { memberId: "dm1", role: "dm" }, roomId: "r1", sceneId: at.viewing ?? null, connection: "open", pending: [], local: { selectedIds: [], multi: false } }));
  return renderToStaticMarkup(
    createElement(RoomScopeProvider, {
      scope: new RoomScope(),
      children: createElement(RoomProvider, {
        store: store as never,
        actions: { dispatch: () => 1, newId: () => "x" } as never,
        ui: {} as never,
        assets: { url: () => "" } as never,
        children: createElement(SceneList, { scenes, viewingId: at.viewing ?? null, playerSceneId: at.players ?? null }),
      }),
    }),
  );
}

const TWO = [scene("a", { name: "Crypt" }), scene("b", { name: "A very long name of a scene that runs over two lines" })];

describe("the scene list", () => {
  test("the players' own scene says so in the row itself, in plain words, and every row is itself and its three dots", () => {
    const html = list(TWO, { players: "a" });
    const [crypt, long] = html.split("<li").slice(1) as [string, string];
    assert.match(crypt, /<button[^>]*>(?:(?!<\/button>).)*>Players here</, "in the row, so it is clear whose it is");
    assert.doesNotMatch(long, /Players here/);
    for (const [row, name] of [[crypt, "Crypt"], [long, "A very long name of a scene that runs over two lines"]] as const) {
      const buttons = [...row.matchAll(/<button[^>]*>/g)].map(([tag]) => /aria-label="([^"]*)"/.exec(tag)?.[1]);
      assert.deepEqual(buttons, [undefined, `More for ${name}`]);
    }
  });

  test("the scene on screen is the chosen row, for the eye and for a screen reader", () => {
    const [crypt, long] = list(TWO, { viewing: "a" }).split("<li").slice(1) as [string, string];
    assert.match(crypt, /aria-current="true"/);
    assert.match(crypt, /you are here/);
    assert.doesNotMatch(long, /aria-current|you are here/);
  });

  test("a shut folder says what it holds, and an open one ends in its rename", () => {
    const filed = [scene("a", { name: "Crypt", folder: "Act one" }), scene("b", { name: "Keep", folder: "Act one" }), scene("c", { name: "Road" })];
    const open = list(filed, { viewing: "a", players: "b" });
    assert.match(open, /aria-label="Rename folder Act one"/);
    writeCollapsed(globalThis.localStorage, "r1", new Set(["Act one"]));
    const shut = list(filed, { viewing: "a", players: "b" });
    kept.clear();
    assert.match(shut, /2 scenes · players here · you are here/);
    assert.doesNotMatch(shut, /Rename folder|Crypt/);
  });

  test("one scene has no order to change", () => {
    assert.doesNotMatch(list([TWO[0]!]), /Reorder/);
    assert.match(list(TWO), /Reorder/);
  });
});
