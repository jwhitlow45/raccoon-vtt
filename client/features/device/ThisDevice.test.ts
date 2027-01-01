import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";

/*
 * This device's help names the key for Full screen as the device has it. A
 * shortcut can have no key (state/keyBindings.ts keysInEffect), and its help
 * must then leave no gap where the key would be (ISO5P2-OPUS-1).
 */

const { fullscreenHelp } = await import("./ThisDevice.tsx");
const { DEFAULT_KEYS, keyHint } = await import("../../state/shortcuts.ts");
const { UNBOUND } = await import("../../state/keyBindings.ts");

test("Full screen's help names its key, and only itself where it has none or there is no keyboard", () => {
  assert.equal(fullscreenHelp(keyHint("fullscreen", "dm", DEFAULT_KEYS)), "Hides the browser's bars (W)");
  assert.equal(fullscreenHelp(keyHint("fullscreen", "player", { ...DEFAULT_KEYS, fullscreen: "Y" })), "Hides the browser's bars (Y)");
  assert.equal(fullscreenHelp(keyHint("fullscreen", "dm", { ...DEFAULT_KEYS, fullscreen: UNBOUND })), "Hides the browser's bars");
  assert.equal(fullscreenHelp(null), "Hides the browser's bars");
});

test("Low power's help says that what moves on the map stands still, in no more than one line of the side panel", async () => {
  const { LOW_POWER_HELP } = await import("./ThisDevice.tsx");
  assert.match(LOW_POWER_HELP, /no animations/);
  // 43 characters hold one line at 1440 and 390 px, 52 do not.
  assert.ok(LOW_POWER_HELP.length <= 43, LOW_POWER_HELP);
});

/*
 * Theme (docs/design/design-v1-light-theme.md 4.1): Dark, Light and Auto
 * in that order, Dark the device's first choice, in one radio group named
 * "Theme" whose description is the section's help.
 */
describe("This device's Theme section", async () => {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { ThemeSection, THEME_HELP } = await import("./ThisDevice.tsx");
  const { themeChoice } = await import("./settings.ts");

  const draw = (value: "dark" | "light" | "auto") => renderToStaticMarkup(createElement(ThemeSection, { value, helpId: "theme-help", fold: { open: true, onToggle: () => {} } }));

  test("is one radio group named Theme, described by its help", () => {
    const markup = draw("dark");
    assert.match(markup, /<div role="radiogroup" aria-label="Theme" aria-describedby="theme-help"/);
    assert.match(markup, /<p id="theme-help"[^>]*>Auto follows this device&#x27;s own light or dark setting\. The map, the fog, the dice tray and the table display stay dark in Light too\.<\/p>/);
    assert.equal(THEME_HELP, "Auto follows this device's own light or dark setting. The map, the fog, the dice tray and the table display stay dark in Light too.");
  });

  test("offers Dark, Light and Auto in that order, with the given one chosen", () => {
    for (const value of ["dark", "light", "auto"] as const) {
      const markup = draw(value);
      const options = [...markup.matchAll(/<input type="radio"[^>]*?(checked="" )?value="([a-z]+)"\/>(.*?)<\/label>/g)].map((m) => ({ value: m[2], word: m[3]!.replace(/<[^>]*>/g, ""), checked: m[1] !== undefined }));
      assert.deepEqual(options.map((o) => [o.value, o.word]), [["dark", "Dark"], ["light", "Light"], ["auto", "Auto"]], markup);
      assert.deepEqual(options.filter((o) => o.checked).map((o) => o.value), [value]);
    }
  });

  test("a new device shows Dark", () => {
    assert.equal(themeChoice(), "dark");
  });
});

test("Tab row says why its pills change nothing yet while the panels open from Panels, and keeps them usable", async () => {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { TabRowSection, TAB_ROW_HELP, TAB_ROW_NARROW } = await import("./ThisDevice.tsx");
  const { panelsFor } = await import("../panels.ts");
  const { TAB_ROW_NONE } = await import("./settings.ts");
  const draw = (wide: boolean) => renderToStaticMarkup(createElement(TabRowSection, { role: "player", panels: panelsFor("player", true, { clock: true, sound: true }), row: TAB_ROW_NONE, wide, fold: { open: true, onToggle: () => {} } as never }));
  const narrow = draw(false);
  assert.equal(TAB_ROW_NARROW, "At this interface size the panels open from Panels. The tab row shows beside the map at a smaller size.");
  assert.ok(narrow.indexOf(TAB_ROW_HELP) < narrow.indexOf(TAB_ROW_NARROW), "under the help");
  const pressed = (title: string) => narrow.match(new RegExp(`<button[^>]*aria-pressed="(true|false)"[^>]*>(?:<[^>]*>)*${title}<`))?.[1];
  assert.deepEqual([pressed("Initiative"), pressed("Menu"), pressed("Chat")], ["true", "true", "false"], "every panel picked but Chat, whose button is in the top bar");
  assert.doesNotMatch(narrow, /<button[^>]*disabled/);
  assert.ok(!draw(true).includes(TAB_ROW_NARROW), "beside the side panel there is nothing to explain");
});

/*
 * Sounds (docs/design/design-v1-volume.md 4): this device's volume
 * controls as This device draws them, with its search anchors and their
 * status line, no Room sound switch, and a player's line while Only DM
 * devices play, which the DM's device never shows. The whole page needs a
 * browser, so this renders the controls with This device's props, and
 * the e2e sweep (search-sweep) opens each anchor on the page.
 */
describe("This device's Sounds", async () => {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { createStore } = await import("zustand/vanilla");
  const { room } = await import("#shared/testutil.ts");
  const { RoomProvider } = await import("../../state/view.ts");
  const { DeviceSound } = await import("../sound/device/DeviceSound.tsx");
  const noop = () => {};

  const sounds = (role: "dm" | "player", dmOnly: boolean) => {
    const view = room();
    if (dmOnly) view.meta.settings = { ...view.meta.settings, soundDmOnly: true };
    const store = createStore(() => ({ view, you: { memberId: role === "dm" ? "dm1" : "p1", role }, roomId: "r1", sceneId: "s1", serverOffset: 0, connection: "open", pending: [], online: [], displays: 0, local: { selectedIds: [], multi: false } }));
    return renderToStaticMarkup(createElement(RoomProvider, { store: store as never, actions: { dispatch: () => 1, newId: () => "x", sendEph: noop } as never, ui: { notify: noop, openPanel: noop } as never, display: false, children: createElement(DeviceSound, { line: true, anchored: true, turnSound: false }) }));
  };

  test("the volume controls with their anchors, and no Room sound", () => {
    const html = sounds("player", false);
    for (const id of ["volume", "music", "loops", "effects", "ping"]) assert.ok(html.includes(`data-search="menu.this-device.sounds.${id}"`), id);
    assert.ok(!html.includes("Room sound") && !html.includes("menu.this-device.sounds.room"));
    // This device has Turn sound in its own list, and one anchor stands once on a page.
    assert.ok(!html.includes("menu.this-device.sounds.turn") && !html.includes("Turn sound"));
  });

  test("a player's device says the DM plays it while Only DM devices play, once, and a DM's never", () => {
    const line = "The DM plays the sound on their own device.";
    assert.equal(sounds("player", true).split(line).length, 2, "once");
    assert.ok(!sounds("player", false).includes(line));
    assert.ok(!sounds("dm", true).includes(line), "a DM's device plays it");
    assert.ok(sounds("player", true).includes("At one table, the DM can turn on Only DM devices play in Sound."), "the player's help keeps its pointer");
  });
});
