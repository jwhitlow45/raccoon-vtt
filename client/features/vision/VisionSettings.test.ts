import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { RoomState, Scene } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { member, room, scene } from "#shared/testutil.ts";

/*
 * Fog and vision and the scene's light as the DM's panel draws them
 * (docs/design/design-v1-scenes-reorg.md 3), and their per-player parts
 * (docs/design/design-v1-per-player-vision.md 7.1 and 11): the Sight row under
 * the switch, named and described, who sees for themselves, and both busy
 * while their change is on its way.
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../state/view.ts");
const { LIGHT_NEEDS_VISION, LightSettings, SightStatus, useWallless, VisionSettings } = await import("./VisionSettings.tsx");
const { Segmented } = await import("../../components/Segmented.tsx");
const { SIGHT_CHOICES } = await import("./settings.ts");

function table(vision: Scene["vision"], fogEnabled = true): RoomState {
  const s = room({ members: { dm1: member("dm1", "dm"), ana: { ...member("ana"), name: "Ana" }, gus: { ...member("gus"), name: "Gus" } } });
  s.scenes.s1 = scene("s1", { fogEnabled, vision });
  s.holders.s1 = { sceneId: "s1", rev: 1, entries: [{ memberId: "ana", on: true }, { memberId: "gus", on: false }] };
  return s;
}

/** Fog and vision as the settings page draws it, its no-walls warning worked out by the page's own hook. */
function FogAndVision(props: { scene: Scene }) {
  return createElement(VisionSettings, { scene: props.scene, wallless: useWallless(props.scene) });
}

function render(view: RoomState, pending: { op: ClientOp }[] = [], part: typeof FogAndVision | typeof LightSettings = FogAndVision): string {
  const store = createStore(() => ({ view, floorView: view, you: { memberId: "dm1", role: "dm" }, roomId: "r1", connection: "open", pending, local: { selectedIds: [], multi: false } }));
  return renderToStaticMarkup(
    createElement(RoomProvider, {
      store: store as never,
      actions: { dispatch: () => 1, newId: () => "x" } as never,
      ui: {} as never,
      assets: { url: () => "" } as never,
      children: createElement(part, { scene: view.scenes.s1! }),
    }),
  );
}

/** The text of the element whose id an attribute of the element matching `at` names. */
function named(html: string, at: RegExp, attr: "aria-labelledby" | "aria-describedby"): string {
  const tag = html.match(at)?.[0] ?? "";
  const id = new RegExp(`${attr}="([^"]+)"`).exec(tag)?.[1];
  assert.ok(id, `${at} has ${attr}`);
  const open = html.indexOf(`id="${id}"`);
  const start = html.indexOf(">", open) + 1;
  return html.slice(start, html.indexOf("</", start)).replace(/<[^>]+>/g, "");
}

describe("Fog and vision on a per-player scene (7.1, 11)", () => {
  test("the Sight row shows with vision off, a radio group named Sight and described by Per player's help, then who sees for themselves", () => {
    const html = render(table({ on: false, light: "dark", perPlayer: true }));
    const sight = /<div data-vision-sight[\s\S]*?(<div role="radiogroup"[^>]*>)/;
    const sightGroup = new RegExp(sight.exec(html)![1]!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    assert.equal(named(html, sightGroup, "aria-labelledby"), "Sight");
    assert.match(named(html, sightGroup, "aria-describedby"), /^Each player sees only through their own creatures, and through creatures that share sight/);
    assert.equal(named(html, /<div role="group"[^>]*aria-describedby[^>]*>/, "aria-labelledby"), "Who sees for themselves");
    assert.equal(named(html, /<div role="group"[^>]*aria-describedby[^>]*>/, "aria-describedby"), "Players not ticked, and the table display, see only through creatures that share sight and characters in the party that nobody plays yet.");
    assert.match(html, /Gus sees here only through creatures that share sight and characters in the party that nobody plays yet\./);
    assert.doesNotMatch(html, /Ana sees here only/, "Ana's entry is on");
    assert.match(html, /<input type="radio"[^>]*checked=""[^>]*value="player"/);
    assert.ok(html.indexOf("data-vision-sight") > html.indexOf("Players see"), "after Players see");
    assert.ok(html.indexOf("data-vision-sight") < html.indexOf(">Switches<"), "before the fold");
    assert.doesNotMatch(html, /aria-busy/);
    // Each row's question speaks through a status mounted before it has words (PV4-OP-5), so a screen reader hears them come.
    const list = html.slice(html.indexOf("Who sees for themselves"), html.indexOf(">Switches<"));
    assert.equal((list.match(/<p role="status"[^>]*><\/p>/g) ?? []).length, 2, "Ana's row and Gus's");
  });

  test("the switch's help on a per-player scene, and no row on a whole-party scene with vision off", () => {
    // The switch is in the fold, which Custom opens.
    assert.match(render(table({ on: true, light: "dark", perPlayer: true }, false)), /On: each player sees only what their own creatures see, by their senses and the light around them\./);
    const whole = render(table({ on: false, light: "dark" }));
    assert.doesNotMatch(whole, /data-vision-sight|Who sees for themselves/);
    assert.match(render(table({ on: true, light: "dark" })), /data-vision-sight/, "with vision on the row shows, Whole party chosen");
  });

  test("a change of the list on its way makes the row and the list busy, and leaves the switch alone", () => {
    const html = render(table({ on: true, light: "dark", perPlayer: true }), [{ op: { t: "vision.holders", sceneId: "s1", on: [] } }]);
    assert.equal((html.match(/aria-busy="true"/g) ?? []).length, 2, "the row and the list");
    assert.doesNotMatch(html, /role="switch"[^>]*aria-busy/);
  });
});

describe("Fog and vision (docs/design/design-v1-map-discovery.md 8.1, docs/design/design-v1-scenes-reorg.md 3)", () => {
  const MAP = { assetId: "a", widthPx: 700, heightPx: 700, cellPx: 70, originPx: { x: 0, y: 0 } };
  const group = /<div role="radiogroup" aria-labelledby="[^"]+" aria-describedby="[^"]+"[^>]*>/;

  test("Players see heads the group, a radio group named by it and described by the chosen option's help", () => {
    const html = render(table({ on: true, light: "dark" }));
    assert.doesNotMatch(html, /Fog and vision/, "the settings page draws the group around it (features/scenes/SceneSettings.tsx)");
    assert.equal(named(html, group, "aria-labelledby"), "Players see");
    assert.match(named(html, group, "aria-describedby"), /^Players see what their characters see\./);
    assert.match(html, /<input type="radio"[^>]*checked=""[^>]*value="explore"/);
    assert.doesNotMatch(html, /Light level|aria-label="Weather"/, "the light and the weather are Light and weather's (LightSettings, SceneWeather)");
    // Each option is named by its name alone.
    assert.match(html, /aria-labelledby="[^"]+"[^>]*>[^]*?>Reveal by hand</);
    assert.doesNotMatch(html, /Turn fog on/, "Explore turns fog on now");
    assert.doesNotMatch(html, /role="switch"/, "the fold of the two switches starts closed");
    assert.match(html, /<button[^>]*aria-expanded="false"[^>]*>.*?Switches/);
    assert.doesNotMatch(html, /Use these settings on other scenes/);
  });

  test("fog off with party vision on is Custom: nothing chosen, its line describing the group, and the fold open on both switches", () => {
    const html = render(table({ on: true, light: "dark" }, false));
    assert.doesNotMatch(html, /<input type="radio"[^>]*checked=""[^>]*value="(explore|reveal|all)"/);
    assert.equal(named(html, group, "aria-describedby"), "Custom: party vision is on and fog is off, so players see the whole map, dimmed outside what their characters see.");
    assert.match(html, /aria-expanded="true"/);
    assert.match(html, /<button(?=[^>]*role="switch")(?=[^>]*aria-checked="false")[^>]*>(?:(?!<\/button>)[^])*?>Fog</);
    assert.match(html, /<button(?=[^>]*role="switch")(?=[^>]*aria-checked="true")[^>]*>(?:(?!<\/button>)[^])*?>Party vision</);
    assert.ok(html.indexOf(">Fog<") > html.indexOf(">Switches<"), "the Fog switch sits in the fold, moved from This scene");
  });

  test("Switches folds: its name in a heading a level under the group's, and folded, both switches' state on its line, so it says what it holds without echoing the group's name (D-261102-931)", () => {
    const line = (html: string) => /<h4[^>]*>(<button type="button"[^>]*>(?:(?!<\/button>)[\s\S])*?Switches[\s\S]*?<\/button>)<\/h4>/.exec(html)?.[1] ?? "";
    const shut = line(render(table({ on: true, light: "dark" })));
    assert.match(shut, /^<button[^>]*aria-expanded="false"/);
    assert.equal(shut.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|"), "|Switches|Fog on · Party vision on|");
    const open = line(render(table({ on: true, light: "dark" }, false)));
    assert.match(open, /^<button[^>]*aria-expanded="true"/);
    assert.match(open, /<span aria-hidden="true"[^>]*visibility:hidden[^>]*>[\s\S]*Party vision on/, "open, the room of what it holds is kept and nothing of it is said");
  });

  test("Explore on a map image with nothing that blocks sight warns, and a wall on it ends the warning", () => {
    const view = table({ on: true, light: "dark" });
    view.scenes.s1 = { ...view.scenes.s1!, map: MAP };
    const warning = /This map has no walls yet, so party vision shows players all of it at once\. Add walls first, or choose Reveal by hand\./;
    assert.match(render(view), warning);
    // Collections are replaced, never changed in place, as the store does, since the walls are cached by them.
    view.buildChunks = { "s1:0,0": { sceneId: "s1", cx: 0, cy: 0, rev: 1, cells: {}, edges: { "3,4,w": { kind: "wall" } } } };
    assert.doesNotMatch(render(view), warning);
    // A window blocks no sight, and Reveal by hand is never warned.
    view.buildChunks = { "s1:0,0": { sceneId: "s1", cx: 0, cy: 0, rev: 1, cells: {}, edges: { "3,4,w": { kind: "window" } } } };
    assert.match(render(view), warning);
    view.scenes.s1 = { ...view.scenes.s1!, vision: { on: false, light: "dark" } };
    assert.doesNotMatch(render(view), warning);
  });

  test("a Players see change on its way makes the group busy", () => {
    const html = render(table({ on: true, light: "dark" }), [{ op: { t: "scene.update", sceneId: "s1", patch: { fogEnabled: true, vision: { on: false, light: "dark" } } } }]);
    assert.match(html, /<div role="radiogroup"[^>]*aria-busy="true"/);
  });
});

describe("Copy to other scenes… (docs/design/design-v1-scenes-reorg.md 6)", () => {
  test("in a room with another scene, the button ends the group, described by what it copies", () => {
    const view = table({ on: true, light: "dark" });
    view.scenes.s2 = scene("s2", { name: "Hall" });
    const html = render(view);
    const button = /<button[^>]*aria-describedby="[^"]+"[^>]*>(?:<[^>]+>)*Copy to other scenes…/;
    assert.match(html, button);
    assert.equal(named(html, button, "aria-describedby"), "Copies Players see, Light and Sight.");
    assert.ok(html.indexOf("Copy to other scenes…") > html.indexOf(">Switches<"), "after the Switches fold");
    const alone = table({ on: true, light: "dark" });
    alone.scenes = { s1: alone.scenes.s1! };
    assert.doesNotMatch(render(alone), /Copy to other scenes/, "alone in the room, nothing to copy to");
  });
});

describe("Sight sources (docs/design/design-v1-polish-pass.md 4.2)", () => {
  test("with party vision on, the party creatures' row is Sight sources on a party scene and a per-player one alike", () => {
    for (const perPlayer of [false, true]) {
      const html = render(table({ on: true, light: "dark", ...(perPlayer ? { perPlayer: true } : {}) }));
      assert.equal((html.match(/>Sight sources</g) ?? []).length, 1, `per player ${perPlayer}`);
      assert.doesNotMatch(html, /Who lends/);
    }
    assert.doesNotMatch(render(table({ on: false, light: "dark" })), /Sight sources/, "with party vision off nothing lends sight");
  });
});

describe("the scene's light, first in Light and weather (D-261102-933)", () => {
  test("with party vision on: Light and its level's note, then Light per phase", () => {
    const view = table({ on: true, light: "dim" });
    const phase = { assetId: "a", widthPx: 700, heightPx: 700 };
    view.scenes.s1 = { ...view.scenes.s1!, phases: [{ id: "p1", name: "Day", ...phase }, { id: "p2", name: "Night", ...phase }] };
    const html = render(view, [], LightSettings);
    assert.match(html, /aria-label="Light level"/);
    assert.match(html, /Dim everywhere: shadows the party sees darker\./);
    assert.match(html, /A phase&#x27;s light becomes the scene&#x27;s light/);
    assert.ok(html.indexOf(">Light per phase<") > html.indexOf(">Light<"), "the row named Light per phase, after Light");
    assert.doesNotMatch(html, /Light with each map phase/);
    assert.match(html, /<label[^>]*>Light with Night<\/label>/, "each phase's pick still names its phase");
    assert.doesNotMatch(html, /Light works only with party vision/);
    assert.doesNotMatch(html, /Players see|Sight|Switches/, "Fog and vision's rows stay in their group");
  });

  test("with party vision off, each help says the light works only with it and where to turn it on, in place of the level's note", () => {
    for (const fogEnabled of [true, false]) {
      const view = table({ on: false, light: "dim" }, fogEnabled);
      const phase = { assetId: "a", widthPx: 700, heightPx: 700 };
      view.scenes.s1 = { ...view.scenes.s1!, phases: [{ id: "p1", name: "Day", ...phase }, { id: "p2", name: "Night", ...phase }] };
      const html = render(view, [], LightSettings);
      assert.equal(LIGHT_NEEDS_VISION, "Light works only with party vision, which is off here. Choose Explore in Fog and vision to use it.");
      assert.equal((html.match(/Light works only with party vision, which is off here\. Choose Explore in Fog and vision to use it\./g) ?? []).length, 2, "Light's and each phase's");
      assert.doesNotMatch(html, /Dim everywhere|A phase&#x27;s light becomes/);
      assert.match(html, /<input type="radio"[^>]*checked=""[^>]*value="dim"/, "the level still shows and picks");
    }
  });
});

describe("Sight's working line (docs/design/design-v1-design-pass.md 4.4)", () => {
  function sight(working: string | null): string {
    return renderToStaticMarkup(
      createElement(Segmented, { label: "Sight", value: "party", options: SIGHT_CHOICES, onChange: () => {}, description: createElement(SightStatus, { help: "The party shares one map.", working }) }),
    );
  }

  test("the description's p holds the mounted status span, with the small loading line inside it, and no div", () => {
    const html = sight("Working out what each player sees…");
    const help = /<p id="[^"]+"[^>]*>([\s\S]*?)<\/p>/.exec(html)?.[1] ?? "";
    assert.match(help, /^<span role="status"><span style="display:inline-flex[^"]*font-size:13px[^"]*"><svg[^>]*width="16"[^>]*>[\s\S]*?<\/svg><span[^>]*>Working out what each player sees…<\/span><\/span><\/span>$/);
    assert.equal((help.match(/role=/g) ?? []).length, 1, "one live region, the mounted status: the line inside says nothing of its own");
    assert.doesNotMatch(help, /<div/);
  });

  test("with nothing on its way the same status holds the chosen option's help", () => {
    const help = /<p id="[^"]+"[^>]*>([\s\S]*?)<\/p>/.exec(sight(null))?.[1];
    assert.equal(help, '<span role="status">The party shares one map.</span>');
  });
});
