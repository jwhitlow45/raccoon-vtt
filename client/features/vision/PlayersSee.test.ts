import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { RoomState, Scene } from "#shared/model.ts";
import { room, scene } from "#shared/testutil.ts";

/*
 * Players see where a scene is made (docs/design/design-v1-map-discovery.md 8.1
 * and 8.2): the new scene form's and the Universal VTT dialog's group, and
 * the copy's button at the end of a scene's group.
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../state/view.ts");
const { theme } = await import("../../lib/theme.ts");
const { NewScenePlayersSee } = await import("./PlayersSee.tsx");
const { CopySettingsButton } = await import("./CopySettings.tsx");

const crypt: Scene = scene("s1", { name: "Crypt", fogEnabled: true, vision: { on: true, light: "dark", perPlayer: true }, blockMovement: true });

function form(props: Partial<Parameters<typeof NewScenePlayersSee>[0]>): string {
  return renderToStaticMarkup(createElement(NewScenePlayersSee, { value: "reveal", like: crypt, wallless: true, onChange: () => {}, ...props }));
}

const WARNING = "No walls yet, so players see the whole map.";

const plain = (html: string) => html.replaceAll("&#x27;", "'");

/** The help of a card, as a screen reader reads it with the card's radio. */
function helpOf(html: string, value: string): string {
  const input = new RegExp(`<input[^>]*value="${value}"[^>]*>`).exec(html)![0];
  const id = /aria-describedby="([^"]+)"/.exec(input)![1];
  const rest = html.slice(html.indexOf(`id="${id}"`));
  return plain(rest.slice(rest.indexOf(">") + 1, rest.indexOf("</label>")).replaceAll(/<[^>]*>/g, ""));
}

describe("Players see in the new scene form", () => {
  test("on a map with no walls Explore alone warns, in the warning color", () => {
    const html = form({});
    assert.match(html, /<input type="radio"[^>]*checked=""[^>]*value="reveal"/);
    assert.equal(helpOf(html, "reveal"), "Players see what you reveal with Fog.");
    assert.ok(helpOf(html, "explore").endsWith(`stays as they last saw it. ${WARNING}`));
    assert.equal(helpOf(html, "all"), "Players see the whole scene.");
    const warned = (h: string) => plain(h).includes(`<span style="color:${theme.color.warning}">${WARNING}</span>`);
    assert.ok(warned(html));
    assert.ok(!warned(form({ disabled: true })), "a card that is off dims whole");
  });

  test("Like names the scene on screen, says what it copies, and warns when that is Explore on a map image", () => {
    const html = form({});
    assert.match(html, /<span id="[^"]+"[^>]*>Like Crypt<\/span>/);
    assert.equal(helpOf(html, "like"), `Explore, Dark, Per player, players' moves blocked. ${WARNING}`);
    assert.equal(helpOf(form({ wallless: false }), "like"), "Explore, Dark, Per player, players' moves blocked");
    assert.equal(helpOf(form({ like: { ...crypt, vision: { on: false, light: "dark" } } }), "like"), "Reveal by hand, Dark, Whole party, players' moves blocked");
    assert.doesNotMatch(form({ like: undefined }), /Like /, "no scene on screen, no Like");
  });

  test("the words are the same whichever card is chosen, so a choice moves nothing under it", () => {
    for (const wallless of [false, true]) {
      const words = (["explore", "reveal", "all", "like"] as const).map((value) => plain(form({ wallless, value })).replaceAll(/<[^>]*>/g, "|"));
      assert.equal(new Set(words).size, 1, wallless ? "no walls" : "walls");
    }
  });
});

describe("the copy's button", () => {
  function render(view: RoomState): string {
    const store = createStore(() => ({ view, you: { memberId: "dm1", role: "dm" }, roomId: "r1", connection: "open", pending: [], local: { selectedIds: [], multi: false } }));
    return renderToStaticMarkup(
      createElement(RoomProvider, {
        store: store as never,
        actions: { dispatch: () => 1, newId: () => "x" } as never,
        ui: {} as never,
        assets: { url: () => "" } as never,
        children: createElement(CopySettingsButton, { scene: view.scenes.s1! }),
      }),
    );
  }

  test("shows in a room with another scene, and not in a room of one", () => {
    assert.match(render(room()), />Copy to other scenes…</);
    assert.match(render(room()), />Copies Players see, Light and Sight\.</);
    const alone = room();
    delete alone.scenes.s2;
    assert.equal(render(alone), "");
  });
});
