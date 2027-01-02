import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import type { ClientOp } from "#shared/protocol.ts";
import { occupiedHexes, placedOnHex, tokenRefHex, type PlacedToken } from "#shared/rules/footprint.ts";
import { hexCenter, hexDistance, type Hex, type HexGrid } from "#shared/rules/hex.ts";
import { popoverSlot } from "../components/popoverRules.ts";
import { setKeyChanges } from "../features/device/settings.ts";
import { areaSlot } from "../features/areas/store.ts";
import { newDraft } from "../features/areas/placement.ts";
import { builderSlot } from "../features/builder/store.ts";
import { drawSlot } from "../features/drawings/store.ts";
import { areaCycle, builderCycle, drawCycle, fogCycle, placeCycle, rulerCycle, SPELL_HELD, trapCycle, type ToolCycle } from "../features/toolChoices.ts";
import { pinSlot } from "../features/pins/store.ts";
import type { Marker } from "../features/placing/marker.ts";
import { placersSlot, type Placer } from "../features/placing/placers.ts";
import { placementSlot } from "../features/tokens/placement.ts";
import { footprint, snapPosition } from "../lib/scene.ts";
import { viewerKey, viewerStart } from "../features/handouts/zoom.ts";
import { RoomScope } from "./scope.ts";
import { toolbarSlot, toolVoiceSlot } from "./toolbar.ts";
import { keyLabel, sameKey, type KeyMap } from "./keyBindings.ts";
import { DEFAULT_KEYS, deletedText, hexNudge, isOneLineField, isTextField, keyHint, searchSheetSlot, surfaceKeyHint, keySuffix, keyText, sheetSections, SHORTCUTS, shortcutFor, shortcutKeys, shortcutSheetSlot, shortcutsFor, sidePanelKeysSlot, splitKeysSlot, stageKeysSlot, undoShortcut, VIEW_SHORTCUTS, whoText, withKey, ZOOM_STEP, MOUSE_SECTION, POINTER_SECTION, type KeyPress, type SheetDevice, type ShortcutEnv, barKeysSlot, NO_KEY } from "./shortcuts.ts";
import { BEHAVIORS, SURFACES, type Behavior } from "./shortcutRows.ts";
import type { RoomUi } from "./store.ts";
import type { RoomActions, RoomView } from "./types.ts";

const body = { tagName: "BODY" };

function press(overrides: Partial<KeyPress>): KeyPress {
  return { key: "z", code: "KeyZ", ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, repeat: false, defaultPrevented: false, target: body, timeStamp: 0, ...overrides };
}

describe("undo shortcuts", () => {
  test("Ctrl+Z or Cmd+Z undoes, and with Shift redoes", () => {
    assert.equal(undoShortcut(press({ ctrlKey: true })), "undo");
    assert.equal(undoShortcut(press({ metaKey: true })), "undo");
    assert.equal(undoShortcut(press({ ctrlKey: true, shiftKey: true, key: "Z" })), "redo");
    assert.equal(undoShortcut(press({ metaKey: true, shiftKey: true })), "redo");
  });

  test("anything else is not a shortcut", () => {
    assert.equal(undoShortcut(press({})), null, "a plain z is typing");
    assert.equal(undoShortcut(press({ ctrlKey: true, altKey: true })), null);
    assert.equal(undoShortcut(press({ ctrlKey: true, key: "y", code: "KeyY" })), null);
    assert.equal(undoShortcut(press({ ctrlKey: true, repeat: true })), null, "a held key undoes once");
    assert.equal(undoShortcut(press({ ctrlKey: true, defaultPrevented: true })), null);
  });

  test("the letter follows the layout, and a non-Latin layout uses the key's place", () => {
    // AZERTY: Z sits where QWERTY has W.
    assert.equal(undoShortcut(press({ ctrlKey: true, key: "z", code: "KeyW" })), "undo");
    assert.equal(undoShortcut(press({ ctrlKey: true, key: "w", code: "KeyZ" })), null);
    // Russian: the Z key types я.
    assert.equal(undoShortcut(press({ ctrlKey: true, key: "я", code: "KeyZ" })), "undo");
  });

  test("they do nothing while typing in a text field", () => {
    for (const target of [{ tagName: "INPUT", type: "text" }, { tagName: "INPUT", type: "search" }, { tagName: "INPUT" }, { tagName: "TEXTAREA" }, { tagName: "SELECT" }, { tagName: "DIV", isContentEditable: true }]) {
      assert.equal(isTextField(target), true, JSON.stringify(target));
      assert.equal(undoShortcut(press({ ctrlKey: true, target })), null);
    }
    for (const target of [body, { tagName: "BUTTON" }, { tagName: "INPUT", type: "range" }, { tagName: "INPUT", type: "checkbox" }, null]) {
      assert.equal(isTextField(target), false, JSON.stringify(target));
    }
    assert.equal(undoShortcut(press({ ctrlKey: true, target: { tagName: "BUTTON" } })), "undo");
  });
});

describe("the shortcut table", () => {
  type Calls = { tool: string[]; ops: { op: ClientOp; group?: string }[]; notes: string[]; panels: string[]; undo: number; selected: (string | null)[] };

  function env(input: { role?: "dm" | "player"; selected?: string[]; playersDraw?: "none" | "all" | string[]; turn?: "mine" | "theirs" | null; tool?: string; rows?: { id: string; tokenId: string; hidden: boolean }[]; pending?: { op: ClientOp }[] } = {}) {
    const role = input.role ?? "dm";
    const calls: Calls = { tool: [], ops: [], notes: [], panels: [], undo: 0, selected: [] };
    const tokens: Record<string, unknown> = {
      t1: { id: "t1", sceneId: "s1", name: "Goblin", number: 2, visibility: "all", locked: false, ownerIds: [], actor: {}, kind: "monster", elevation: 0 },
      t2: { id: "t2", sceneId: "s1", name: "Thorn", visibility: "dm", locked: true, ownerIds: ["p1"], actor: {}, kind: "pc", elevation: 5 },
    };
    const encounter = input.turn
      ? { round: 1, activeEntryId: "e1", entries: [{ id: "e1", tokenId: input.turn === "mine" ? "t2" : "t1", init: 10 }] }
      : input.rows
        ? { round: 1, activeEntryId: null, entries: input.rows }
        : null;
    const state = {
      you: { memberId: role === "dm" ? "dm1" : "p1", role },
      sceneId: "s1",
      pending: input.pending ?? [],
      local: { selectedIds: input.selected ?? [], selectedId: input.selected?.at(-1) ?? null, tool: input.tool ?? "" },
      view: { tokens, characters: {}, encounter, meta: { settings: input.playersDraw === undefined ? {} : { playersDraw: input.playersDraw } } },
    };
    const scope = new RoomScope();
    const e: ShortcutEnv = {
      role,
      tools: (role === "dm" ? ["select", "ruler", "area", "draw", "ping", "add-token", "trap", "fog", "build", "grid"] : ["select", "ruler", "area", "draw", "ping"]).map((id) => ({ id })),
      getState: () => state as unknown as RoomView,
      actions: {
        dispatch: (op, opts) => {
          calls.ops.push(opts?.group ? { op, group: opts.group } : { op });
          return 1;
        },
        newId: () => "g1",
        undo: () => void calls.undo++,
        redo: () => {},
      } as RoomActions,
      ui: {
        setTool: (id: string) => void calls.tool.push(id),
        notify: (text: string) => void calls.notes.push(text),
        openPanel: (id: string) => void calls.panels.push(id),
        select: (id: string | null) => void calls.selected.push(id),
      } as unknown as RoomUi,
      scope,
    };
    return { env: e, calls, scope };
  }

  const open = { dialogOpen: false, preview: false };
  const run = (e: ShortcutEnv, p: KeyPress, gates = open) => {
    const s = shortcutFor(p, e, gates);
    s?.run(e, p);
    return s?.id ?? null;
  };
  /** The shortcut a press finds with some keys moved, as the sheet moves them on a device. */
  const moved = (changes: Record<string, string>) => {
    const keys: KeyMap = { ...DEFAULT_KEYS, ...changes };
    return (e: ShortcutEnv, p: KeyPress) => shortcutFor(p, e, open, keys)?.id ?? null;
  };

  describe("keys this device moved", () => {
    test("a moved letter matches as the room's letters do, and its old key picks nothing", () => {
      const { env: e } = env();
      const find = moved({ "tool:fog": "k" });
      assert.equal(find(e, press({ key: "k", code: "KeyK" })), "tool:fog");
      assert.equal(find(e, press({ key: "K", code: "KeyK", shiftKey: true })), "tool:fog", "with Shift");
      // Russian: the key at K types к.
      assert.equal(find(e, press({ key: "к", code: "KeyK" })), "tool:fog", "by its place on a Cyrillic layout");
      assert.equal(find(e, press({ key: "f", code: "KeyF" })), null, "F is free now");
      assert.equal(find(e, press({ key: "а", code: "KeyF" })), null, "and so is its place");
      assert.equal(find(e, press({ key: "k", code: "KeyK", target: { tagName: "INPUT", type: "text" } })), null, "typing in a field");
      assert.equal(find(e, press({ key: "k", code: "KeyK", ctrlKey: true })), "search", "Ctrl+K opens the search, never the moved Fog");
      assert.equal(find(env({ role: "player" }).env, press({ key: "k", code: "KeyK" })), null, "Fog is still the DM's");
    });

    test("a moved symbol and a moved digit match by key, with Shift allowed", () => {
      const { env: e } = env();
      const find = moved({ "tool:fog": ",", "tool:ruler": "1" });
      assert.equal(find(e, press({ key: ",", code: "Comma" })), "tool:fog");
      // AZERTY: the key where QWERTY has M types a comma, which is Fog's now, ahead of the M of its place.
      assert.equal(find(e, press({ key: ",", code: "KeyM" })), "tool:fog", "the character typed wins over the letter of its place");
      // Greek: the key at G types γ.
      assert.equal(find(e, press({ key: "γ", code: "KeyG" })), "tool:grid", "a letter of another script still finds its place");
      assert.equal(find(e, press({ key: "1", code: "Digit1" })), "tool:ruler");
      // AZERTY: 1 takes Shift.
      assert.equal(find(e, press({ key: "1", code: "Digit1", shiftKey: true })), "tool:ruler");
      assert.equal(find(e, press({ key: "&", code: "Digit1" })), null, "the key's other character is not 1");
      assert.equal(find(e, press({ key: "r", code: "KeyR" })), null);
    });

    test("Zoom in's + takes = until it moves, and then neither picks it", () => {
      const { env: e, scope } = env();
      scope.get(stageKeysSlot).zoom = () => {};
      assert.equal(moved({})(e, press({ key: "=", code: "Equal" })), "zoomIn");
      const find = moved({ zoomIn: "z" });
      assert.equal(find(e, press({ key: "z", code: "KeyZ" })), "zoomIn");
      assert.equal(find(e, press({ key: "+", code: "Equal", shiftKey: true })), null);
      assert.equal(find(e, press({ key: "=", code: "Equal" })), null);
      assert.equal(find(e, press({ key: "z", code: "KeyZ", ctrlKey: true })), "undo", "Ctrl+Z is undo's whatever Z picks");
    });

    test("a press finds the device's own keys, and a change on another row's default wins over it", () => {
      assert.equal(shortcutKeys({ "tool:fog": "k" })["tool:fog"], "k");
      assert.equal(shortcutKeys({ "tool:fog": "v" })["tool:fog"], "v", "V was Select's");
      assert.equal(shortcutKeys({ "tool:fog": "v" })["tool:select"], "", "and Select has no key");
      assert.equal(shortcutKeys({ "tool:fog": "v", "tool:select": "f" })["tool:fog"], "v", "a swap holds");
      assert.equal(shortcutKeys({})["tool:fog"], "f");
      const clash = shortcutKeys({ "tool:fog": "x", "tool:ruler": "x" });
      assert.equal(clash["tool:fog"], "f", "two changes on X: neither holds");
      assert.equal(clash["tool:ruler"], "r");
      assert.equal(clash["tool:trap"], "x");
    });
  });

  test("a key picks a setup tool and a tool the pair hides, and the key of the tool in use shows its tucked options and never tucks (docs/design/design-v1-tool-options.md 5.5)", () => {
    const dm = env({ tool: "ruler" });
    assert.equal(run(dm.env, press({ key: "b", code: "KeyB" })), "tool:build", "behind Setup on a phone");
    assert.equal(run(dm.env, press({ key: "f", code: "KeyF" })), "tool:fog", "hidden by the pair");
    assert.deepEqual(dm.calls.tool, ["build", "fog"]);
    const toolbar = dm.scope.get(toolbarSlot);
    toolbar.setState({ tucked: "ruler" });
    assert.equal(run(dm.env, press({ key: "r", code: "KeyR" })), "tool:ruler");
    assert.equal(toolbar.getState().tucked, null, "shown again");
    assert.deepEqual(dm.calls.tool, ["build", "fog"], "the tool stays as it was");
    run(dm.env, press({ key: "r", code: "KeyR" }));
    assert.equal(toolbar.getState().tucked, null, "a second press never hides them");
  });

  test("X picks the Trap tool for the DM and does nothing for a player (D-261025-2)", () => {
    const dm = env();
    assert.equal(run(dm.env, press({ key: "x", code: "KeyX" })), "tool:trap");
    assert.deepEqual(dm.calls.tool, ["trap"]);
    assert.equal(shortcutKeys({})["tool:trap"], "x");
    const player = env({ role: "player" });
    assert.equal(run(player.env, press({ key: "x", code: "KeyX" })), null);
    assert.deepEqual(player.calls.tool, []);
  });

  test("letters pick tools by role, where they are printed or by their place on a non-Latin layout", () => {
    const dm = env();
    assert.equal(run(dm.env, press({ key: "v", code: "KeyV" })), "tool:select");
    assert.equal(run(dm.env, press({ key: "F", code: "KeyF", shiftKey: true })), "tool:fog");
    // AZERTY: the A key sits where QWERTY has Q.
    assert.equal(run(dm.env, press({ key: "a", code: "KeyQ" })), "tool:area");
    // Russian: the key at V types м.
    assert.equal(run(dm.env, press({ key: "м", code: "KeyV" })), "tool:select");
    assert.deepEqual(dm.calls.tool, ["select", "fog", "area", "select"]);
    const player = env({ role: "player" });
    assert.equal(run(player.env, press({ key: "f", code: "KeyF" })), null, "Fog is the DM's");
    assert.equal(run(player.env, press({ key: "b", code: "KeyB" })), null);
    assert.equal(run(player.env, press({ key: "p", code: "KeyP" })), "tool:ping");
  });

  test("Draw only for a player the DM lets draw, and a tool the toolbar lacks does nothing", () => {
    assert.equal(run(env({ role: "player" }).env, press({ key: "d", code: "KeyD" })), "tool:draw");
    assert.equal(run(env({ role: "player", playersDraw: "none" }).env, press({ key: "d", code: "KeyD" })), null);
    assert.equal(run(env({ role: "player", playersDraw: ["p2"] }).env, press({ key: "d", code: "KeyD" })), null);
    assert.equal(run(env({ role: "player", playersDraw: ["p1"] }).env, press({ key: "d", code: "KeyD" })), "tool:draw");
    assert.equal(run(env({ playersDraw: "none" }).env, press({ key: "d", code: "KeyD" })), "tool:draw", "the DM always draws");
    assert.equal(run(env().env, press({ key: "m", code: "KeyM" })), null, "no Pin tool registered yet");
  });

  test("nothing fires in a field, a select box, a dialog or the preview, on a repeat, or with Ctrl, Cmd or Alt", () => {
    const { env: e, calls } = env();
    for (const target of [{ tagName: "INPUT", type: "text" }, { tagName: "TEXTAREA" }, { tagName: "SELECT" }, { tagName: "DIV", isContentEditable: true }]) {
      assert.equal(run(e, press({ key: "v", code: "KeyV", target })), null, JSON.stringify(target));
    }
    assert.equal(run(e, press({ key: "v", code: "KeyV" }), { dialogOpen: true, preview: false }), null);
    assert.equal(run(e, press({ key: "v", code: "KeyV" }), { dialogOpen: false, preview: true }), null);
    assert.equal(run(e, press({ key: "z", code: "KeyZ", ctrlKey: true }), { dialogOpen: false, preview: true }), null, "Ctrl+Z inside the preview never reaches the DM's room");
    assert.equal(run(e, press({ key: "z", code: "KeyZ", ctrlKey: true }), { dialogOpen: true, preview: false }), null, "nor through the DM's page behind it");
    assert.equal(run(e, press({ key: "v", code: "KeyV", repeat: true })), null);
    for (const mod of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) assert.equal(run(e, press({ key: "v", code: "KeyV", ...mod })), null);
    assert.equal(run(e, press({ key: "v", code: "KeyV", target: { tagName: "BUTTON" } })), "tool:select", "a focused button is no field");
    assert.equal(calls.tool.length, 1);
  });

  test("undo and redo are rows of the same table", () => {
    const { env: e, calls } = env({ role: "player" });
    assert.equal(run(e, press({ key: "z", code: "KeyZ", metaKey: true })), "undo");
    assert.equal(run(e, press({ key: "Z", code: "KeyZ", ctrlKey: true, shiftKey: true })), "redo");
    assert.equal(run(e, press({ key: "z", code: "KeyZ" })), null, "a plain z is no undo");
    assert.equal(calls.undo, 1);
  });

  test("symbols match by key, with Shift allowed", () => {
    const { env: e, scope } = env();
    let zoomed = 0;
    scope.get(stageKeysSlot).zoom = (f) => void (zoomed = f);
    assert.equal(run(e, press({ key: "+", code: "Equal", shiftKey: true })), "zoomIn");
    assert.equal(zoomed, ZOOM_STEP);
    assert.equal(run(e, press({ key: "-", code: "Minus" })), "zoomOut");
    assert.equal(zoomed, 1 / ZOOM_STEP);
    assert.equal(run(e, press({ key: "?", code: "Slash", shiftKey: true })), "sheet");
    assert.equal(scope.get(shortcutSheetSlot).open, true);
    // A German layout's ? is Shift and the ß key: the key decides, not its place.
    assert.equal(run(env().env, press({ key: "?", code: "Minus", shiftKey: true })), "sheet");
    assert.equal(run(e, press({ key: "/", code: "Slash" })), "outliner");
    assert.equal(run(env({ role: "player" }).env, press({ key: "/", code: "Slash" })), "outliner", "a player has the outliner too");
  });

  test("selection shortcuts need a selection, and the DM's need the DM", () => {
    assert.equal(run(env().env, press({ key: "h", code: "KeyH" })), null);
    const { env: e, calls } = env({ selected: ["t1", "t2"] });
    assert.equal(run(e, press({ key: "h", code: "KeyH" })), "hide");
    assert.deepEqual(calls.ops.at(-1)?.op, { t: "token.updateMany", tokenIds: ["t1", "t2"], patch: { visibility: "dm" } });
    assert.equal(run(e, press({ key: "l", code: "KeyL" })), "lock");
    assert.deepEqual(calls.ops.at(-1)?.op, { t: "token.updateMany", tokenIds: ["t1", "t2"], patch: { locked: true } });
    assert.equal(run(e, press({ key: "Delete", code: "Delete" })), "delete");
    assert.deepEqual(calls.ops.at(-1)?.op, { t: "token.deleteMany", tokenIds: ["t1", "t2"] });
    assert.deepEqual(calls.notes, ["Deleted 2 tokens. Ctrl+Z brings them back while the room has space."]);
    assert.equal(deletedText(["Goblin 2"]), "Deleted Goblin 2. Ctrl+Z brings it back while the room has space.");
    const player = env({ role: "player", selected: ["t2"] });
    assert.equal(run(player.env, press({ key: "Backspace", code: "Backspace" })), null);
    assert.equal(run(player.env, press({ key: "h", code: "KeyH" })), null);
  });

  describe("1 to 9 start the bar's HP change (docs/design/design-v1-qol.md 3, Q3)", () => {
    /** The bar's HP field as the bar hands it to the keys, which records each digit it is asked to start with. */
    const withField = (scope: RoomScope, ready = true) => {
      const started: string[] = [];
      scope.get(barKeysSlot).hp = { ready: () => ready, start: (digit) => void started.push(digit) };
      return started;
    };

    test("a digit with a token selected and the bar's field showing starts the change with it, and keeps the press's default", () => {
      const { env: e, scope, calls } = env({ selected: ["t1"] });
      const started = withField(scope);
      for (const digit of ["1", "5", "9"]) {
        const found = shortcutFor(press({ key: digit, code: `Digit${digit}` }), e, open);
        assert.equal(found?.id, "hpDigit", digit);
        assert.equal(found?.typesThrough, true, "the browser types the digit into the field the row focuses");
        found?.run(e, press({ key: digit, code: `Digit${digit}` }));
      }
      assert.deepEqual(started, ["1", "5", "9"]);
      assert.deepEqual(calls.ops, [], "a digit sends nothing: Enter in the field applies");
      // The number pad's digits are the same keys.
      assert.equal(run(e, press({ key: "7", code: "Numpad7" })), "hpDigit");
      // A layout whose digits take Shift, as AZERTY's do.
      assert.equal(run(e, press({ key: "3", code: "Digit3", shiftKey: true })), "hpDigit");
      assert.equal(run(e, press({ key: "\"", code: "Digit3" })), null, "the key's other character is no digit");
      // Every other row's press is its own alone.
      assert.deepEqual(SHORTCUTS.filter((s) => s.typesThrough).map((s) => s.id), ["hpDigit"]);
    });

    test("nothing without a selection, without the bar's field, in a field, a dialog or the preview, or on a repeat", () => {
      const none = env();
      withField(none.scope);
      assert.equal(run(none.env, press({ key: "4", code: "Digit4" })), null, "nothing selected");
      const hidden = env({ selected: ["t1"] });
      const started = withField(hidden.scope, false);
      assert.equal(run(hidden.env, press({ key: "4", code: "Digit4" })), null, "no field showing, as for a viewer with no HP access or a folded bar");
      assert.equal(run(env({ selected: ["t1"] }).env, press({ key: "4", code: "Digit4" })), null, "no bar at all");
      assert.deepEqual(started, []);
      const { env: e, scope } = env({ selected: ["t1"] });
      withField(scope);
      assert.equal(run(e, press({ key: "4", code: "Digit4", target: { tagName: "INPUT", type: "text" } })), null, "a field keeps its digits");
      assert.equal(run(e, press({ key: "4", code: "Digit4" }), { dialogOpen: true, preview: false }), null);
      assert.equal(run(e, press({ key: "4", code: "Digit4" }), { dialogOpen: false, preview: true }), null);
      assert.equal(run(e, press({ key: "4", code: "Digit4", repeat: true })), null);
      assert.equal(run(e, press({ key: "4", code: "Digit4", ctrlKey: true })), null, "Ctrl with a digit stays the browser's");
      assert.equal(run(env({ role: "player", selected: ["t2"] }).env, press({ key: "4", code: "Digit4" })), null, "a player's bar without its field");
    });

    test("0, + and - stay Fit the map and zoom", () => {
      const { env: e, scope } = env({ selected: ["t1"] });
      withField(scope);
      scope.get(stageKeysSlot).zoom = () => {};
      assert.equal(run(e, press({ key: "0", code: "Digit0" })), "fit");
      assert.equal(run(e, press({ key: "+", code: "Equal", shiftKey: true })), "zoomIn");
      assert.equal(run(e, press({ key: "-", code: "Minus" })), "zoomOut");
    });

    test("a digit this device moved a shortcut to is that shortcut's, and leaves the range, the sheet's row saying so (D-261106-179)", () => {
      const { env: e, scope } = env({ selected: ["t1"] });
      const started = withField(scope);
      const keys = shortcutKeys({ "tool:ruler": "1" });
      assert.equal(shortcutFor(press({ key: "1", code: "Digit1" }), e, open, keys)?.id, "tool:ruler");
      assert.equal(shortcutFor(press({ key: "2", code: "Digit2" }), e, open, keys)?.id, "hpDigit");
      const hp = (k: KeyMap) => sheetSections("dm", { mouse: true, android: false }, k)[0]!.rows.find((r) => r.id === "hpDigit");
      assert.deepEqual(hp(DEFAULT_KEYS), { id: "hpDigit", input: "1 to 9", does: "Start an HP change of the selected tokens with that number. Enter applies it, as damage unless you pick another way", keys: true });
      assert.equal(hp(keys)?.input, "2 to 9");
      assert.equal(hp(keys)?.when, "1 is Ruler on this device.");
      // A later binding to another digit takes it out at once.
      const two = shortcutKeys({ "tool:ruler": "1", "tool:fog": "3" });
      assert.equal(shortcutFor(press({ key: "3", code: "Digit3" }), e, open, two)?.id, "tool:fog");
      assert.equal(hp(two)?.input, "2, 4 to 9");
      assert.equal(hp(two)?.when, "1 is Ruler and 3 is Fog on this device.");
      assert.deepEqual(started, []);
      // Every digit taken leaves the row with no key.
      const all = { ...DEFAULT_KEYS, ...Object.fromEntries(["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d, i) => [Object.keys(DEFAULT_KEYS)[i]!, d])) };
      assert.equal(hp(all)?.input, NO_KEY);
      assert.equal(hp(all)?.keys, false);
    });

    test("a digit a DM's row has on this device stays a player's HP digit, since it does nothing for them", () => {
      const keys = shortcutKeys({ "tool:fog": "3" });
      const player = env({ role: "player", selected: ["t2"] });
      const started = withField(player.scope);
      assert.equal(shortcutFor(press({ key: "3", code: "Digit3" }), player.env, open, keys)?.id, "hpDigit");
      shortcutFor(press({ key: "3", code: "Digit3" }), player.env, open, keys)?.run(player.env, press({ key: "3", code: "Digit3" }));
      assert.deepEqual(started, ["3"]);
      const row = (role: "dm" | "player") => sheetSections(role, { mouse: true, android: false }, keys)[0]!.rows.find((r) => r.id === "hpDigit");
      assert.deepEqual([row("player")?.input, row("player")?.when], ["1 to 9", undefined]);
      assert.deepEqual([row("dm")?.input, row("dm")?.when], ["1, 2, 4 to 9", "3 is Fog on this device."]);
    });
  });

  test("C opens the bar's Conditions for the DM and players, only while the bar offers them (docs/design/design-v1-qol.md 3, Q13)", () => {
    for (const role of ["dm", "player"] as const) {
      const { env: e, scope } = env({ role, selected: [role === "dm" ? "t1" : "t2"] });
      assert.equal(run(e, press({ key: "c", code: "KeyC" })), null, `${role}: no bar, or none with Conditions`);
      let opened = 0;
      scope.get(barKeysSlot).conditions = () => void opened++;
      assert.equal(run(e, press({ key: "c", code: "KeyC" })), "conditions", role);
      assert.equal(run(e, press({ key: "C", code: "KeyC", shiftKey: true })), "conditions", `${role}: with Shift`);
      assert.equal(run(e, press({ key: "с", code: "KeyC" })), "conditions", `${role}: by its place on a Cyrillic layout`);
      assert.equal(run(e, press({ key: "c", code: "KeyC", target: { tagName: "INPUT", type: "text" } })), null, `${role}: typing`);
      assert.equal(opened, 3, role);
    }
    const none = env();
    none.scope.get(barKeysSlot).conditions = () => assert.fail("nothing selected");
    assert.equal(run(none.env, press({ key: "c", code: "KeyC" })), null);
    assert.equal(keyHint("conditions", "player")?.text, "C");
  });

  test("H showing hidden tokens shows their hidden rows in the fight too, as one undo step, and hiding leaves rows alone", () => {
    const rows = [
      { id: "r2", tokenId: "t2", hidden: true },
      { id: "r1", tokenId: "t1", hidden: true },
    ];
    const showing = env({ selected: ["t2"], rows });
    assert.equal(run(showing.env, press({ key: "h", code: "KeyH" })), "hide");
    assert.deepEqual(showing.calls.ops, [
      { op: { t: "token.updateMany", tokenIds: ["t2"], patch: { visibility: "all" } }, group: "g1" },
      { op: { t: "encounter.update", entryId: "r2", patch: { hidden: false } }, group: "g1" },
    ]);
    const hiding = env({ selected: ["t1", "t2"], rows });
    run(hiding.env, press({ key: "h", code: "KeyH" }));
    assert.deepEqual(hiding.calls.ops, [{ op: { t: "token.updateMany", tokenIds: ["t1", "t2"], patch: { visibility: "dm" } } }]);
  });

  test("H while the fight's start waits for its answer shows the token's row from that start, as one undo step", () => {
    const start: ClientOp = { t: "encounter.start", entries: [{ id: "r1", tokenId: "t1" }, { id: "r2", tokenId: "t2" }] };
    const showing = env({ selected: ["t2"], pending: [{ op: start }] });
    assert.equal(run(showing.env, press({ key: "h", code: "KeyH" })), "hide");
    assert.deepEqual(showing.calls.ops, [
      { op: { t: "token.updateMany", tokenIds: ["t2"], patch: { visibility: "all" } }, group: "g1" },
      { op: { t: "encounter.update", entryId: "r2", patch: { hidden: false } }, group: "g1" },
    ]);
  });

  test("Page Up and Page Down raise only what the viewer may, as one undo step", () => {
    const dm = env({ selected: ["t1", "t2"] });
    assert.equal(run(dm.env, press({ key: "PageUp", code: "PageUp" })), "elevation");
    assert.deepEqual(dm.calls.ops, [
      { op: { t: "token.update", tokenId: "t1", patch: { elevation: 5 } }, group: "g1" },
      { op: { t: "token.update", tokenId: "t2", patch: { elevation: 10 } }, group: "g1" },
    ]);
    const player = env({ role: "player", selected: ["t1", "t2"] });
    assert.equal(run(player.env, press({ key: "PageDown", code: "PageDown" })), "elevation");
    assert.deepEqual(player.calls.ops, [{ op: { t: "token.update", tokenId: "t2", patch: { elevation: 0 } } }], "only their own token");
    assert.equal(run(env({ role: "player", selected: ["t1"] }).env, press({ key: "PageUp", code: "PageUp" })), null);
  });

  test("an arrow moves the selection through the map's own drop", () => {
    const { env: e, scope } = env({ selected: ["t1"] });
    const moves: [number, number][] = [];
    scope.get(stageKeysSlot).nudge = (dx, dy) => void moves.push([dx, dy]);
    for (const key of ["ArrowUp", "ArrowRight", "ArrowDown", "ArrowLeft"]) assert.equal(run(e, press({ key, code: key })), "nudge");
    assert.deepEqual(moves, [[0, -1], [1, 0], [0, 1], [-1, 0]]);
    assert.equal(run(env().env, press({ key: "ArrowUp", code: "ArrowUp" })), null, "nothing selected");
    assert.equal(run(e, press({ key: "ArrowUp", code: "ArrowUp", repeat: true })), null, "a held arrow moves once");
    // The token window's grip and handle take their arrows and prevent the default (docs/design/design-v1-token-window.md 4.3).
    assert.equal(run(e, press({ key: "ArrowLeft", code: "ArrowLeft", defaultPrevented: true, target: { tagName: "BUTTON" } })), null, "a key the window took moves no token");
    assert.equal(moves.length, 4);
  });

  describe("while something waits to be placed (features/tokens/placement.ts)", () => {
    const ARROW = press({ key: "ArrowRight", code: "ArrowRight" });
    /** A DM with t1 selected and a placing tool in use, whose marker's part on the map records what it is asked. */
    function placingEnv(tool: "add-token" | "pin") {
      const made = env({ selected: ["t1"], tool });
      const e: ShortcutEnv = { ...made.env, tools: [...made.env.tools, { id: "pin" }] };
      const asked: unknown[] = [];
      const nudged: unknown[] = [];
      made.scope.get(placersSlot).set(tool, {} as Placer);
      made.scope.get(stageKeysSlot).nudge = (dx, dy) => void nudged.push([dx, dy]);
      const slot = made.scope.get(placementSlot);
      slot.host = { show: () => void asked.push("show"), step: (arrow, by) => void asked.push([...arrow, by]), commit: () => void asked.push("commit") };
      /** A shown marker, which only its being there matters for here. */
      const mark = () => slot.store.setState({ marker: {} as Marker });
      return { ...made, env: e, asked, nudged, mark };
    }
    const SELECTION_KEYS: readonly KeyPress[] = [
      press({ key: "h", code: "KeyH" }),
      press({ key: "l", code: "KeyL" }),
      press({ key: "Delete", code: "Delete" }),
      press({ key: "PageUp", code: "PageUp" }),
      press({ key: "7", code: "Digit7" }),
      press({ key: "c", code: "KeyC" }),
      press({ key: "}", code: "BracketRight", shiftKey: true }),
    ];
    const withBar = (scope: RoomScope) => {
      scope.get(barKeysSlot).hp = { ready: () => true, start: () => {} };
      scope.get(barKeysSlot).conditions = () => {};
    };

    test("the arrows move the marker, five with Shift, and never the token selected behind it", () => {
      for (const tool of ["add-token", "pin"] as const) {
        const { env: e, asked, nudged } = placingEnv(tool);
        assert.equal(run(e, ARROW), "nudge");
        assert.equal(run(e, press({ key: "ArrowUp", code: "ArrowUp", shiftKey: true })), "nudge");
        assert.deepEqual([asked, nudged], [[[1, 0, 1], [0, -1, 5]], []], tool);
        assert.equal(run(e, { ...ARROW, target: { tagName: "INPUT", type: "radio" } }), null, "a choice keeps its arrows");
      }
    });

    test("with a pin's pane open, or a tool the toolbar hides, the arrows move the selection as before", () => {
      const pane = placingEnv("pin");
      pane.scope.get(pinSlot).store.setState({ paneId: "p1" });
      run(pane.env, ARROW);
      assert.deepEqual([pane.asked, pane.nudged], [[], [[1, 0]]]);
      const hidden = placingEnv("pin");
      run({ ...hidden.env, tools: hidden.env.tools.filter((t) => t.id !== "pin") }, ARROW);
      assert.deepEqual([hidden.asked, hidden.nudged], [[], [[1, 0]]]);
    });

    test("Add token puts every key of the selection aside, so none changes a token behind the marker (D-261222-149)", () => {
      const { env: e, calls, scope } = placingEnv("add-token");
      withBar(scope);
      for (const p of SELECTION_KEYS) assert.equal(run(e, p), null, p.key);
      assert.deepEqual([calls.ops, calls.selected], [[], []]);
      const select = env({ selected: ["t1"], tool: "select" });
      withBar(select.scope);
      for (const p of SELECTION_KEYS) assert.notEqual(shortcutFor(p, select.env, open), null, `${p.key} works with the Select tool`);
    });

    test("the plain Pin tool keeps them until its marker shows, and a journal pin that waits puts them aside at once", () => {
      const plain = placingEnv("pin");
      withBar(plain.scope);
      for (const p of SELECTION_KEYS) assert.notEqual(shortcutFor(p, plain.env, open), null, p.key);
      plain.mark();
      for (const p of SELECTION_KEYS) assert.equal(shortcutFor(p, plain.env, open), null, p.key);
      const journal = placingEnv("pin");
      withBar(journal.scope);
      journal.scope.get(pinSlot).store.setState({ placing: { pageId: "g1", title: "Shrine" } });
      for (const p of SELECTION_KEYS) assert.equal(shortcutFor(p, journal.env, open), null, p.key);
    });

    test("M with the Pin tool in use brings its marker back, once, and not under a drag or an open pane", () => {
      const m = press({ key: "m", code: "KeyM" });
      const back = placingEnv("pin");
      assert.equal(run(back.env, m), "tool:pin");
      assert.deepEqual([back.asked, back.calls.tool], [["show"], []]);
      back.mark();
      run(back.env, m);
      assert.deepEqual(back.asked, ["show"]);
      const busy = placingEnv("pin");
      busy.scope.get(stageKeysSlot).busy = () => true;
      run(busy.env, m);
      const pane = placingEnv("pin");
      pane.scope.get(pinSlot).store.setState({ paneId: "p1" });
      run(pane.env, m);
      assert.deepEqual([busy.asked, pane.asked], [[], []]);
    });
  });

  test("a focused choice group or slider keeps the arrow and Page keys, and the selection stays put", () => {
    const { env: e, scope } = env({ selected: ["t1"] });
    const moves: [number, number][] = [];
    scope.get(stageKeysSlot).nudge = (dx, dy) => void moves.push([dx, dy]);
    const inside = (role: string) => ({ tagName: "LABEL", closest: (selector: string) => (selector.includes(`[role="${role}"]`) ? {} : null) });
    const targets = [
      { tagName: "INPUT", type: "radio" },
      { tagName: "input", type: "Range" },
      inside("radiogroup"),
      inside("slider"),
      inside("tablist"),
      inside("listbox"),
      inside("menu"),
      // The outliner's tree: its arrows move focus along its lines, never a token (a screen reader's own arrows included).
      inside("tree"),
    ];
    for (const target of targets) {
      for (const key of ["ArrowRight", "ArrowDown", "PageUp", "PageDown"]) assert.equal(run(e, press({ key, code: key, target })), null, `${key} on ${JSON.stringify(target)}`);
    }
    assert.deepEqual(moves, [], "no token moved");
    assert.equal(run(e, press({ key: "v", code: "KeyV", target: targets[0] })), "tool:select", "letters still pick tools from a radio");
    assert.equal(run(e, press({ key: "ArrowRight", code: "ArrowRight", target: { tagName: "BUTTON", closest: () => null } })), "nudge", "a plain button leaves the arrows to the map");
  });

  test("a letter a menu used for typeahead picks no tool, and S leaves the side panel alone", () => {
    const { env: e, scope } = env({ selected: ["t1"] });
    let toggled = 0;
    scope.get(sidePanelKeysSlot).toggle = () => void toggled++;
    const item = { tagName: "DIV", closest: (selector: string) => (selector.includes('[role="menu"]') ? {} : null) };
    assert.equal(run(e, press({ key: "r", code: "KeyR", target: item, defaultPrevented: true })), null, "R is typeahead there");
    assert.equal(run(e, press({ key: "s", code: "KeyS", target: item, defaultPrevented: true })), null, "S is typeahead there");
    assert.equal(toggled, 0);
    assert.equal(run(e, press({ key: "r", code: "KeyR", target: item })), "tool:ruler", "a letter the menu left alone still picks its tool");
  });

  test("N is Next for the DM and End turn for a player only on their own turn", () => {
    const dm = env({ turn: "theirs" });
    assert.equal(run(dm.env, press({ key: "n", code: "KeyN" })), "turn");
    assert.equal(dm.calls.ops[0]?.op.t, "encounter.next");
    assert.equal(run(env().env, press({ key: "n", code: "KeyN" })), null, "no fight");
    assert.equal(run(env({ role: "player", turn: "theirs" }).env, press({ key: "n", code: "KeyN" })), null);
    const mine = env({ role: "player", turn: "mine" });
    assert.equal(run(mine.env, press({ key: "n", code: "KeyN" })), "turn");
    assert.deepEqual(mine.calls.ops[0]?.op, { t: "encounter.next", from: { entry: "e1", round: 1 } });
  });

  test("N pressed twice within half a second moves one turn, and a later press moves the next", () => {
    const dm = env({ turn: "theirs" });
    for (const timeStamp of [1000, 1180, 1500]) run(dm.env, press({ key: "n", code: "KeyN", timeStamp }));
    assert.equal(dm.calls.ops.length, 2);
  });

  test("S hides or shows the side panel from 900 px up, for the DM and players, by its key or its place", () => {
    for (const role of ["dm", "player"] as const) {
      const { env: e, scope } = env({ role });
      let toggled = 0;
      assert.equal(run(e, press({ key: "s", code: "KeyS" })), null, "below 900 px Room sets no toggle: there is no side panel");
      scope.get(sidePanelKeysSlot).toggle = () => void toggled++;
      assert.equal(run(e, press({ key: "s", code: "KeyS" })), "sidePanel");
      assert.equal(run(e, press({ key: "S", code: "KeyS", shiftKey: true })), "sidePanel");
      // Russian: the S key types ы.
      assert.equal(run(e, press({ key: "ы", code: "KeyS" })), "sidePanel");
      assert.equal(toggled, 3);
      assert.equal(run(e, press({ key: "s", code: "KeyS", target: { tagName: "INPUT", type: "text" } })), null, "typing in a field");
      assert.equal(run(e, press({ key: "s", code: "KeyS" }), { dialogOpen: true, preview: false }), null, "under a dialog");
      assert.equal(run(e, press({ key: "s", code: "KeyS" }), { dialogOpen: false, preview: true }), null, "in a preview");
      assert.equal(toggled, 3);
    }
  });

  // docs/design/design-v1-split-panel.md 9.4.
  test("O goes to the other of two panels, for the DM and players, only while two show", () => {
    for (const role of ["dm", "player"] as const) {
      const { env: e, scope } = env({ role });
      let went = 0;
      assert.equal(run(e, press({ key: "o", code: "KeyO" })), null, "with one panel Room sets no slot");
      scope.get(splitKeysSlot).other = () => void went++;
      assert.equal(run(e, press({ key: "o", code: "KeyO" })), "otherPanel");
      assert.equal(run(e, press({ key: "щ", code: "KeyO" })), "otherPanel", "by its place on a Russian layout");
      assert.equal(run(e, press({ key: "o", code: "KeyO", target: { tagName: "TEXTAREA" } })), null, "O in a text field types");
      assert.equal(went, 2);
    }
  });

  // lib/fullscreen.ts. F stays the DM's Fog, and a letter matches with Shift too, so Shift+F is Fog as well.
  test("W enters and leaves full screen for the DM and players, only where the browser can, and never while typing", async () => {
    for (const role of ["dm", "player"] as const) {
      assert.equal(run(env({ role }).env, press({ key: "w", code: "KeyW" })), null, "where nothing can go full screen, as on iPhone Safari");
    }
    const asked: string[] = [];
    const doc = {
      fullscreenEnabled: true,
      fullscreenElement: null as unknown,
      documentElement: {
        requestFullscreen: async () => {
          asked.push("enter");
          doc.fullscreenElement = doc.documentElement;
        },
      },
      exitFullscreen: async () => {
        asked.push("leave");
        doc.fullscreenElement = null;
      },
      addEventListener() {},
      removeEventListener() {},
    };
    const global = globalThis as unknown as { document?: unknown };
    global.document = doc;
    const settle = () => new Promise((resolve) => setImmediate(resolve));
    try {
      for (const role of ["dm", "player"] as const) {
        const { env: e, calls } = env({ role });
        assert.equal(run(e, press({ key: "w", code: "KeyW" })), "fullscreen");
        await settle();
        assert.equal(run(e, press({ key: "W", code: "KeyW", shiftKey: true })), "fullscreen", "with Shift, as every letter");
        await settle();
        assert.equal(run(e, press({ key: "ц", code: "KeyW" })), "fullscreen", "by its place on a Russian layout");
        await settle();
        assert.equal(run(e, press({ key: "w", code: "KeyW", target: { tagName: "INPUT", type: "text" } })), null, "W in a text field types");
        assert.equal(run(e, press({ key: "w", code: "KeyW" }), { dialogOpen: true, preview: false }), null, "under a dialog");
        assert.equal(run(e, press({ key: "w", code: "KeyW", metaKey: true })), null, "Cmd+W stays the browser's");
        assert.equal(run(e, press({ key: "f", code: "KeyF" })), role === "dm" ? "tool:fog" : null, "F is still the DM's Fog");
        assert.deepEqual(calls.tool, role === "dm" ? ["fog"] : []);
      }
      assert.deepEqual(asked, ["enter", "leave", "enter", "leave", "enter", "leave"]);
    } finally {
      delete global.document;
    }
  });

  test("U mutes and unmutes this device for the DM and players, never while typing or under a dialog (docs/design/design-v1-volume.md 8)", async () => {
    const { roomSoundChoice, setRoomSoundChoice } = await import("../features/device/settings.ts");
    const { soundUnlock } = await import("../features/sound/engine/context.ts");
    // Node has no audio elements to bless: unlock.test holds that unmuting blesses them in the press.
    const unlock = soundUnlock();
    const bless = unlock.blessPool;
    unlock.blessPool = () => Promise.resolve(true);
    try {
      for (const role of ["dm", "player"] as const) {
        setRoomSoundChoice("on");
        const { env: e } = env({ role });
        assert.equal(run(e, press({ key: "u", code: "KeyU" })), "mute");
        assert.equal(roomSoundChoice(), "off");
        assert.equal(run(e, press({ key: "U", code: "KeyU", shiftKey: true })), "mute", "with Shift, as every letter");
        assert.equal(roomSoundChoice(), "on");
        assert.equal(run(e, press({ key: "u", code: "KeyU", target: { tagName: "INPUT", type: "text" } })), null, "U in a text field types");
        assert.equal(run(e, press({ key: "u", code: "KeyU" }), { dialogOpen: true, preview: false }), null, "under a dialog");
        assert.equal(roomSoundChoice(), "on");
      }
      setRoomSoundChoice(null);
      assert.equal(run(env({ role: "player" }).env, press({ key: "u", code: "KeyU" })), "mute");
      assert.equal(roomSoundChoice(), "on", "a player's device not yet asked is muted, so U unmutes it");
    } finally {
      unlock.blessPool = bless;
      setRoomSoundChoice(null);
    }
  });

  test("the split's grip, a separator, keeps the arrow and Page keys, so no token moves", () => {
    const { env: e } = env({ selected: ["t1"] });
    const grip = { tagName: "DIV", closest: (selector: string) => (selector.includes('[role="separator"]') ? {} : null) };
    for (const key of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown"]) assert.equal(run(e, press({ key, code: key, target: grip })), null, key);
  });

  test("every single key can move, and the defaults are written as the sheet writes them, one shortcut to a key", () => {
    assert.deepEqual(Object.keys(DEFAULT_KEYS).sort(), [
      "conditions",
      "fit",
      "floorAbove",
      "floorBelow",
      "fullscreen",
      "goDown",
      "goUp",
      "hide",
      "lock",
      "mute",
      "otherPanel",
      "outliner",
      "sheet",
      "sidePanel",
      "tool:add-token",
      "tool:area",
      "tool:build",
      "tool:draw",
      "tool:fog",
      "tool:grid",
      "tool:pin",
      "tool:ping",
      "tool:ruler",
      "tool:select",
      "tool:trap",
      "turn",
      "turnLeft",
      "turnRight",
      "view",
      "zoomIn",
      "zoomOut",
    ]);
    for (const s of SHORTCUTS) {
      if (s.key === undefined) {
        assert.equal(typeof s.match, "function", `${s.id} matches by its own rule`);
        continue;
      }
      assert.equal(s.match, undefined, `${s.id} matches by its key`);
      assert.equal(s.keys, keyLabel(s.key), `${s.id}'s keys`);
      assert.ok(s.name.trim(), `${s.id} has a name`);
      assert.ok(!s.modifier, `${s.id} is one key`);
    }
    // The rows that stay: Ctrl or Cmd, the arrow and Page keys, Delete and Backspace.
    assert.deepEqual(SHORTCUTS.filter((s) => s.key === undefined).map((s) => s.id), ["undo", "redo", "search", "nudge", "elevation", "delete", "hpDigit"]);
    const defaults = Object.entries(DEFAULT_KEYS);
    for (const [id, key] of defaults) {
      const others = defaults.filter(([other, k]) => other !== id && sameKey(k, key)).map(([other]) => other);
      assert.deepEqual(others, [], `${id}'s ${key}, for the DM and players alike`);
    }
  });

  test("the sheet writes the key in effect, marks a moved one, and keyText says the same", () => {
    const keys: KeyMap = { ...DEFAULT_KEYS, "tool:fog": "x" };
    const rows = sheetSections("dm", { mouse: true, android: false }, keys)[0]!.rows;
    const row = (id: string) => rows.find((r) => r.id === id);
    assert.equal(row("tool:fog")?.input, "X");
    assert.deepEqual(row("tool:fog")?.rebind, { name: "Fog", changed: true });
    assert.deepEqual(row("tool:select")?.rebind, { name: "Select", changed: false });
    assert.equal(row("undo")?.rebind, undefined, "undo stays Ctrl+Z");
    assert.equal(row("escape")?.rebind, undefined);
    assert.equal(keyText("tool:fog", keys), "X");
    assert.equal(keyText("tool:fog", DEFAULT_KEYS), "F");
    assert.equal(keyText("undo", keys), "Ctrl+Z");
    assert.equal(sheetSections("dm", { mouse: true, android: false }, DEFAULT_KEYS)[0]!.rows.find((r) => r.id === "tool:fog")?.input, "F");
  });

  test("the sheet lists each role's keys from the table itself", () => {
    const dm = shortcutsFor("dm").map((s) => s.keys);
    const player = shortcutsFor("player").map((s) => s.keys);
    for (const k of ["V", "T", "M", "F", "B", "G", "H", "L", "Delete, Backspace", "/", "?", "Ctrl+Z"]) assert.ok(dm.includes(k), k);
    for (const k of ["T", "F", "H", "L"]) assert.ok(!player.includes(k), k);
    for (const k of ["V", "D", "Arrow keys", "N", "+", "?", "S", "O", "/"]) assert.ok(player.includes(k), k);
    assert.ok(dm.includes("S"));
    assert.ok(dm.includes("O"));
  });
});

describe("the sheet's rows beside the keys", () => {
  const DESKTOP: SheetDevice = { mouse: true, android: false };
  const IPHONE: SheetDevice = { mouse: false, android: false };
  const ANDROID: SheetDevice = { mouse: false, android: true };
  const ROLES = ["dm", "player"] as const;

  const titles = (role: "dm" | "player", device: SheetDevice) => sheetSections(role, device).map((s) => s.title);
  const section = (role: "dm" | "player", device: SheetDevice, title: string) => sheetSections(role, device).find((s) => s.title === title);
  const inputs = (role: "dm" | "player", device: SheetDevice, title: string) => section(role, device, title)?.rows.map((r) => r.input) ?? [];

  test("every row has a role, a device, words for what you do and what it does, and a known surface", () => {
    const ids = new Set(SHORTCUTS.map((s) => s.id));
    for (const b of BEHAVIORS) {
      assert.ok(b.roles.length > 0 && b.roles.every((r) => r === "dm" || r === "player"), `${b.id} has a role`);
      assert.equal(new Set(b.roles).size, b.roles.length, `${b.id} names each role once`);
      assert.ok(["keys", "mouse", "android", "pointer"].includes(b.device), `${b.id} has a device`);
      assert.ok(b.input.trim() && b.does.trim(), `${b.id} has words`);
      assert.ok(b.surface === undefined || (SURFACES as readonly string[]).includes(b.surface), `${b.id} names a known surface`);
      assert.ok(b.when === undefined || /^[a-z]/.test(b.when), `${b.id}: a condition starts in lowercase, as it follows the role`);
      assert.ok(!ids.has(b.id), `${b.id} is used once across both tables`);
      ids.add(b.id);
    }
  });

  test("it holds keys and key-plus-pointer combinations, never a plain click or pinch, a plain tap only where it does what a tap elsewhere does not, and a plain drag only where it does more than move one token", () => {
    for (const b of BEHAVIORS) {
      if (b.surface !== undefined) assert.equal(b.device, "keys", `${b.id}: a surface lists only its keys`);
      // The drags of attached tokens (docs/design/design-v1-attach.md 4.6), which move a group or a mount, and the tap again on a standee, which picks one no plain tap reaches (docs/design/design-v1-isometric-view.md 6.2).
      // A roll button's hold, which opens its one-roll options where a tap rolls (docs/design/design-v1-roll-mode-menu.md 7).
      // An ability box's tap and a roll's hold in its list, which open rolls and options a tap on a roll would not (docs/design/design-v1-stat-block-rolls.md 3.3 and 5.1).
      // The swipe back in a panel, a gesture with no mark of its own on screen (lib/backSwipe.ts).
      // The token bar's Place freely once, the touch twin of Alt+drag, which drops one drag between squares (docs/design/design-v1-snap-off.md 4).
      // A room's tap in a dungeon's preview or a wing's ghost, and Add a wing's drag and tap, which a map tap never does elsewhere (dungeon generator phase 3, 7).
      // Between floors' drag of an end and of its corner handle, which a map drag never does elsewhere (docs/design/design-v1-floors.md phase 4, 16).
      // The tap in a number box, which selects the number where a browser places the caret (lib/numberEntry.ts).
      if (b.device === "pointer") assert.match(b.input, /^(Drag .*(carries|carried|mount)|Drag an end of stairs, a ladder or an opening$|Drag the handle at an open end's corner$|Place freely once, then drag the token$|Tap a standee again$|Double-tap Undo or Redo$|Touch and hold a roll button$|Double-tap and hold a roll button with a screen reader$|Tap, hold or right-click an ability box in a stat block$|Touch and hold or right-click a roll in an ability's rolls$|Swipe right in a panel$|Tap a room in the preview or the wing's ghost$|Drag in Add a wing$|Tap a wall in Add a wing$|Tap a number box$)/, b.id);
      if (b.device !== "mouse") continue;
      // A mouse row names a key, or a button other than the left one, or the trackpad's pinch, which arrives as Ctrl and the wheel.
      // And the side panel edge's double-click, which nothing on screen marks, as nothing marks the swipe back (docs/design/design-v1-panel-size.md 6).
      assert.match(b.input, /^(Shift|Ctrl|Alt|Space|Right-click|Drag with the right or middle button|Double-click the side panel's edge$)/, b.id);
    }
  });

  test("its words keep the house style: no em dash, no semicolon, no full stop at the end", () => {
    for (const b of BEHAVIORS) {
      for (const text of [b.input, b.does, b.when ?? ""]) {
        assert.ok(!/[\u2014;]/.test(text), `${b.id}: ${text}`);
        assert.ok(!text.endsWith("."), `${b.id}: ${text}`);
      }
    }
  });

  test("the mouse's rows show where there is a mouse or trackpad, the drags' everywhere, and the Back button's on Android", () => {
    for (const role of ROLES) {
      assert.deepEqual(titles(role, DESKTOP).slice(0, 3), ["Keys", MOUSE_SECTION, POINTER_SECTION], role);
      assert.ok(!titles(role, DESKTOP).includes("Android"), role);
      assert.ok(!titles(role, IPHONE).includes(MOUSE_SECTION), role);
      assert.deepEqual(titles(role, IPHONE).slice(0, 2), ["Keys", POINTER_SECTION], `${role}: a phone drags with a finger`);
      assert.ok(!titles(role, IPHONE).includes("Android"), `${role}: an iPhone has no Back button of its own`);
      assert.deepEqual(titles(role, ANDROID).slice(0, 3), ["Keys", POINTER_SECTION, "Android"], role);
      assert.deepEqual(titles(role, { mouse: true, android: true }).slice(0, 4), ["Keys", MOUSE_SECTION, POINTER_SECTION, "Android"], role);
    }
    assert.deepEqual(inputs("player", IPHONE, POINTER_SECTION), [
      "Drag a token that carries others",
      "Drag the rider of a controlled mount",
      "Drag any other carried token",
      "Place freely once, then drag the token",
      "Click a standee again",
      "Touch and hold a roll button",
      "Double-tap and hold a roll button with a screen reader",
      "Click, hold or right-click an ability box in a stat block",
      "Touch and hold or right-click a roll in an ability's rolls",
      "Double-click Undo or Redo",
      "Swipe right in a panel",
      "Click a number box",
    ]);
    assert.deepEqual(inputs("player", DESKTOP, MOUSE_SECTION), [
      "Shift or Ctrl+click a token (Cmd on a Mac)",
      "Shift or Ctrl+drag on empty map (Cmd on a Mac)",
      "Right-click a token",
      "Alt+drag a token (Option on a Mac)",
      "Drag with the right or middle button",
      "Space+drag",
      "Ctrl+wheel, or a pinch on a trackpad",
      "Ctrl+wheel, or a pinch on a trackpad",
      "Right-click a roll button",
      "Double-click the side panel's edge",
    ]);
    assert.deepEqual(inputs("player", ANDROID, "Android"), ["Back button"]);
  });

  test("a roll button's one-roll options: right-click with a mouse, a hold and a reader's double-tap and hold anywhere, and the keys in Dice, the same for the DM and players (docs/design/design-v1-roll-mode-menu.md 7)", () => {
    for (const role of ROLES) {
      assert.ok(inputs(role, DESKTOP, MOUSE_SECTION).includes("Right-click a roll button"), role);
      assert.ok(!inputs(role, IPHONE, MOUSE_SECTION).includes("Right-click a roll button"), `${role}: no mouse row on a phone`);
      for (const device of [DESKTOP, IPHONE, ANDROID]) {
        const pointer = inputs(role, device, POINTER_SECTION);
        assert.ok(pointer.includes("Touch and hold a roll button") && pointer.includes("Double-tap and hold a roll button with a screen reader"), `${role} ${JSON.stringify(device)}`);
        for (const surface of ["Dice", "Initiative", "Roll requests", "Token and character fields"]) {
          assert.deepEqual(inputs(role, device, surface).slice(-2), ["ContextMenu, Shift+F10", "Up, Down, Home, End"], `${role} ${JSON.stringify(device)}: ${surface}'s keys after its others`);
        }
        const keys = section(role, device, "Keys")!.rows;
        assert.deepEqual(keys.slice(-2).map((r) => [r.input, r.when]), [["ContextMenu, Shift+F10", "on a fight card's focused Roll"], ["Up, Down, Home, End", "in a fight card's roll options"]], `${role}: the fight cards have no surface, so their keys close Keys`);
      }
    }
    // One wording for every place, so the sheet says the same thing wherever a roll offers them.
    // An ability's rolls have their own wording and their own test below.
    const rows = BEHAVIORS.filter((b) => !b.id.startsWith("ability") && (b.input === "ContextMenu, Shift+F10" || (b.input === "Up, Down, Home, End" && !!b.when?.endsWith("roll options"))));
    assert.equal(rows.length, 10);
    assert.equal(new Set(rows.filter((b) => b.input === "ContextMenu, Shift+F10").map((b) => b.does)).size, 1);
    assert.equal(new Set(rows.filter((b) => b.input !== "ContextMenu, Shift+F10").map((b) => b.does)).size, 1);
    const row = (id: string) => BEHAVIORS.find((b) => b.id === id)!;
    // The keys the roll button names in aria-keyshortcuts (useRollModeMenu.tsx), in the sheet's words.
    assert.equal(row("diceRollOptions").input.split(", ").join(" "), "ContextMenu Shift+F10");
    assert.equal(row("diceRollOptions").when, "on a focused roll button");
    assert.match(row("rollOptionsHold").does, /half a second, without rolling/);
    assert.match(row("rollOptionsReader").does, /A plain double-tap still rolls$/);
    assert.match(row("rollOptionsRight").does, /Right-click it again to close them$/);
  });

  test("a phone reads Tap for the standee's second tap, where a mouse reads Click (FW-7)", () => {
    const g = globalThis as { matchMedia?: unknown };
    const before = g.matchMedia;
    g.matchMedia = (query: string) => ({ matches: query === "(pointer: coarse)" });
    try {
      for (const role of ROLES) assert.ok(inputs(role, IPHONE, POINTER_SECTION).includes("Tap a standee again"), `${role}: a touch screen`);
    } finally {
      g.matchMedia = before;
    }
    for (const role of ROLES) assert.ok(inputs(role, DESKTOP, POINTER_SECTION).includes("Click a standee again"), `${role}: a mouse`);
  });

  test("a stat block's ability boxes and their rolls: the pointer rows on every device, the keys under Token and character fields before HP's roll keys, the same for the DM and players (docs/design/design-v1-stat-block-rolls.md 13)", () => {
    const row = (id: string) => BEHAVIORS.find((b) => b.id === id)!;
    for (const role of ROLES) {
      for (const device of [DESKTOP, IPHONE, ANDROID]) {
        const pointer = inputs(role, device, POINTER_SECTION);
        assert.ok(pointer.includes("Click, hold or right-click an ability box in a stat block") && pointer.includes("Touch and hold or right-click a roll in an ability's rolls"), `${role} ${JSON.stringify(device)}: pointer rows`);
        assert.ok(!inputs(role, device, MOUSE_SECTION).some((i) => /ability/.test(i)), "the right-click is part of the pointer rows, not a mouse row");
        assert.deepEqual(
          section(role, device, "Token and character fields")!.rows.filter((r) => r.id.startsWith("ability")).map((r) => [r.input, r.when]),
          [
            ["Enter, Space, Down, ContextMenu, Shift+F10", "on a focused ability box"],
            ["Up", "on a focused ability box"],
            ["ContextMenu, Shift+F10", "on a roll in an ability's rolls"],
            ["Escape", "in an ability's rolls"],
            ["Up, Down, Home, End", "in an ability's rolls"],
          ],
          `${role} ${JSON.stringify(device)}: keys`,
        );
      }
    }
    assert.equal(row("abilityBoxOpen").does, "Open its rolls: the check, the save, its skills, and Initiative under Dexterity. Tap one to roll it");
    assert.equal(row("abilityRollHold").does, "Show its one-roll options in their place, without rolling");
    assert.equal(row("abilityBoxKeys").does, "Open its rolls, the first one focused");
    assert.equal(row("abilityBoxKeyUp").does, "Open its rolls, the last one focused");
    assert.equal(row("abilityRollOptions").does, "Show its one-roll options, the first choice focused. Enter and Space still roll as before");
    assert.equal(row("abilityRollsEscape").does, "From a roll's options, go back to the ability's rolls. From the rolls, close them back on the box");
    assert.equal(row("abilityRollsKeys").does, "Move through the rolls or the choices");
    // No new surface (D-261031-125): they sit in an existing section.
    for (const id of ["abilityBoxKeys", "abilityBoxKeyUp", "abilityRollOptions", "abilityRollsEscape", "abilityRollsKeys"]) assert.equal(row(id).surface, "Token and character fields", id);
    // The keys the box names in aria-keyshortcuts-style words match the registry's: ContextMenu and Shift+F10 open it, as they open a roll's options.
    assert.deepEqual(row("abilityRollOptions").input.split(", "), ["ContextMenu", "Shift+F10"]);
  });

  test("the sections come in order, Keys, the mouse, the drags, Android, then each surface, and an empty one is left out", () => {
    const order = ["Keys", MOUSE_SECTION, POINTER_SECTION, "Android", ...SURFACES];
    for (const role of ROLES) {
      for (const device of [DESKTOP, IPHONE, ANDROID]) {
        const got = titles(role, device);
        assert.deepEqual(got, [...got].sort((a, b) => order.indexOf(a) - order.indexOf(b)), `${role} ${JSON.stringify(device)}`);
        for (const s of sheetSections(role, device)) assert.ok(s.rows.length > 0, s.title);
      }
    }
    assert.ok(titles("dm", IPHONE).includes("Label, pin and light panes"));
    assert.ok(!titles("player", IPHONE).includes("Label, pin and light panes"), "the panes are the DM's");
  });

  test("Keys holds the key table, then Escape, alone and in a drag of a token, and the fight cards' roll keys, written as keys, and a surface's keys show on every device", () => {
    const keys = section("player", IPHONE, "Keys")!;
    assert.deepEqual(
      keys.rows.map((r) => r.id),
      [...shortcutsFor("player").map((s) => s.id), "escape", "tokenDragEscape", "toolDragEscape", "cardRollOptions", "cardRollOptionsKeys"],
    );
    assert.ok(keys.rows.every((r) => r.keys));
    assert.ok(keys.intro?.startsWith("On any device with a keyboard."));
    for (const device of [DESKTOP, IPHONE, ANDROID]) {
      assert.deepEqual(inputs("player", device, "Handout viewer"), ["+, -", "0", "Arrow keys", "Page Down, Page Up", "Space, Shift+Space", "Home, End"]);
      assert.deepEqual(inputs("player", device, "Side panel tabs"), [
        "Left, Right",
        "Home, End",
        "Enter, Space, Down, Up on More",
        "Up, Down, Home, End in the list",
        "Letters in the list",
        "Enter, Space in the list",
        "Tab, Shift+Tab in the list",
        "Escape in the list",
      ]);
    }
    assert.ok(section("dm", DESKTOP, MOUSE_SECTION)!.rows.every((r) => !r.keys), "a mouse row is a phrase, not a key");
  });

  test("the token window's section holds its keys, and the dialogs' section its own (docs/design/design-v1-token-window.md 11)", () => {
    assert.ok(SURFACES.includes("Token window"));
    assert.ok(!(SURFACES as readonly string[]).includes("Token action bar"), "the sheet never says window for two things");
    for (const role of ROLES) {
      const tokenWindow = section(role, IPHONE, "Token window")!;
      assert.deepEqual(tokenWindow.rows.map((r) => r.id), ["barEscape", "windowMoveKeys", "windowResizeKeys"]);
      assert.ok(tokenWindow.intro?.includes("never move a token"));
      assert.deepEqual(inputs(role, IPHONE, "Dialogs"), role === "dm" ? ["Escape", "Tab, Shift+Tab", "Page Up, Page Down"] : ["Escape", "Tab, Shift+Tab"]);
    }
    const keys = section("player", IPHONE, "Keys")!;
    assert.match(keys.intro ?? "", /a dialog is open/);
  });

  test("every row that names the mode says Multi-select", () => {
    for (const b of BEHAVIORS) assert.doesNotMatch(`${b.does} ${b.when ?? ""}`, /select several/i, b.id);
    assert.match(BEHAVIORS.find((b) => b.id === "selectAdd")!.does, /as Multi-select does$/);
    assert.match(BEHAVIORS.find((b) => b.id === "escape")!.does, /end Multi-select/);
    assert.equal(BEHAVIORS.find((b) => b.id === "selectMenu")!.when, "with Multi-select off");
  });

  test("the side panel's tabs and More's list are keys only, the same for the DM and players (docs/design/design-v1-panel-tabs.md 5.4)", () => {
    const rows = BEHAVIORS.filter((b) => b.surface === "Side panel tabs");
    assert.deepEqual(
      rows.map((b) => b.id),
      ["tabsSide", "tabsEnds", "tabsMoreKeys", "tabsListMove", "tabsListType", "tabsListPick", "tabsListLeave", "tabsListEscape"],
    );
    assert.ok(rows.every((b) => b.device === "keys" && b.roles.includes("dm") && b.roles.includes("player")));
    assert.ok(!BEHAVIORS.some((b) => b.id === "tabsWheel"), "the row no longer scrolls");
    assert.deepEqual(inputs("dm", DESKTOP, "Side panel tabs"), inputs("player", DESKTOP, "Side panel tabs"));
  });

  test("the side panel's width: its own surface after the tabs, keys only, the same for the DM and players, and its double-click with a mouse (docs/design/design-v1-panel-size.md 6)", () => {
    assert.equal(SURFACES.indexOf("Side panel width"), SURFACES.indexOf("Side panel tabs") + 1);
    const rows = BEHAVIORS.filter((b) => b.surface === "Side panel width");
    assert.deepEqual(
      rows.map((b) => b.id),
      ["panelEdgeKeys", "panelEdgeEnds", "panelEdgeEscape"],
    );
    assert.ok(rows.every((b) => b.device === "keys" && b.roles.includes("dm") && b.roles.includes("player")));
    assert.deepEqual(inputs("dm", DESKTOP, "Side panel width"), inputs("player", DESKTOP, "Side panel width"));
    assert.equal(section("player", DESKTOP, "Side panel width")?.intro, "On a screen 900 px or wider. With the edge focused, the arrow keys resize the panel and never move a token.");
    for (const role of ROLES) {
      assert.equal(inputs(role, DESKTOP, MOUSE_SECTION).at(-1), "Double-click the side panel's edge", role);
      assert.ok(!inputs(role, IPHONE, MOUSE_SECTION).includes("Double-click the side panel's edge"), `${role}: no mouse row on a phone`);
    }
  });

  test("two panels: its own surface after the tabs, keys only, the same for the DM and players (docs/design/design-v1-split-panel.md 9.4)", () => {
    assert.equal(SURFACES.indexOf("Two panels"), SURFACES.indexOf("Side panel width") + 1);
    const rows = BEHAVIORS.filter((b) => b.surface === "Two panels");
    assert.deepEqual(
      rows.map((b) => b.id),
      ["splitGripKeys", "splitDragEscape", "splitNameKeys"],
    );
    assert.ok(rows.every((b) => b.device === "keys" && b.roles.includes("dm") && b.roles.includes("player")));
    assert.deepEqual(inputs("dm", DESKTOP, "Two panels"), inputs("player", DESKTOP, "Two panels"));
    assert.match(section("player", DESKTOP, "Two panels")?.intro ?? "", /never move a token/);
    const does = (id: string) => BEHAVIORS.find((b) => b.id === id)?.does ?? "";
    assert.match(does("tabsSide"), /on the panel open below, stop there and switch nothing/);
    assert.match(does("tabsEnds"), /switching as Left and Right do/);
    assert.match(does("tabsListPick"), /turn Two panels on or off/);
  });

  test("a tool's options keep their keys in their own section, on every device", () => {
    for (const role of ROLES) {
      for (const device of [DESKTOP, IPHONE, ANDROID]) assert.deepEqual(inputs(role, device, "Tool options"), ["Enter, Space", "Arrow keys"], `${role} ${JSON.stringify(device)}`);
    }
    assert.ok(section("player", IPHONE, "Tool options")?.intro?.startsWith("A tool's options row"));
  });

  test("each role sees its own rows", () => {
    const rollKeys = ["ContextMenu, Shift+F10", "Up, Down, Home, End"];
    assert.deepEqual(inputs("dm", IPHONE, "Initiative"), ["Enter", "Escape", "Enter", ...rollKeys]);
    assert.deepEqual(inputs("player", IPHONE, "Initiative"), ["Enter", "Escape", ...rollKeys], "only the DM types several values");
    assert.deepEqual(inputs("player", IPHONE, "Dialogs"), ["Escape", "Tab, Shift+Tab"]);
    assert.deepEqual(inputs("player", IPHONE, "Images"), ["Ctrl+V (Cmd+V on a Mac)"]);
    assert.deepEqual(inputs("dm", IPHONE, "Images"), ["Ctrl+V (Cmd+V on a Mac)"]);
    // A paste over the map is the DM's alone, in Keys after Escape, and before the fight cards' roll keys.
    assert.deepEqual(section("dm", IPHONE, "Keys")!.rows.slice(-6).map((r) => r.id), ["escape", "tokenDragEscape", "toolDragEscape", "roomPaste", "cardRollOptions", "cardRollOptionsKeys"]);
    assert.ok(!section("player", IPHONE, "Keys")!.rows.some((r) => r.id === "roomPaste"));
  });

  test("no section lists the same thing twice", () => {
    for (const role of ROLES) {
      for (const s of sheetSections(role, { mouse: true, android: true })) {
        const ids = s.rows.map((r) => r.id);
        assert.equal(new Set(ids).size, ids.length, `${role} ${s.title} ids`);
        const rows = s.rows.map((r) => `${r.input} | ${r.when ?? ""}`);
        assert.equal(new Set(rows).size, rows.length, `${role} ${s.title}: ${rows.join(", ")}`);
      }
    }
  });

  test("FEATURES.md's Shortcuts tables match the registries word for word", () => {
    const tables = shortcutTables(readFileSync(new URL("../../FEATURES.md", import.meta.url), "utf8"));
    const row = (b: Behavior) => [b.input, b.does, whoText(b)];
    const room = BEHAVIORS.filter((b) => b.surface === undefined);

    // The keys table words its rows as it always has, so every key in it is the registry's, and every registry key is in it.
    const split = (keys: string) => keys.split(", ");
    const tableKeys = (tables.get("Keys") ?? []).flatMap((r) => split(r[0] ?? ""));
    const registryKeys = [...SHORTCUTS.map((s) => s.keys), ...room.filter((b) => b.device === "keys").map((b) => b.input)].flatMap(split);
    assert.deepEqual([...tableKeys].sort(), [...registryKeys].sort(), "the Keys table");
    const escape = (tables.get("Keys") ?? []).find((r) => r[0] === "Escape");
    assert.deepEqual(escape, row(room.find((b) => b.id === "escape")!));

    assert.deepEqual(tables.get(MOUSE_SECTION), room.filter((b) => b.device === "mouse").map(row), "the mouse table");
    assert.deepEqual(tables.get(POINTER_SECTION), room.filter((b) => b.device === "pointer").map(row), "the drags' table");
    assert.deepEqual(tables.get("Android"), room.filter((b) => b.device === "android").map(row), "the Android table");
    for (const surface of SURFACES) {
      assert.deepEqual(tables.get(surface), BEHAVIORS.filter((b) => b.surface === surface).map(row), `the ${surface} table`);
    }
    assert.deepEqual([...tables.keys()], ["Keys", MOUSE_SECTION, POINTER_SECTION, "Android", ...SURFACES], "one table under each heading, in the sheet's order");
  });

  test("a tap or key during a throw names both surfaces that throw: the Dice panel and a stat block's panel (docs/design/design-v1-token-roll-header.md 6)", () => {
    const row = BEHAVIORS.find((b) => b.id === "diceThrowEnd");
    assert.equal(row?.when, "in the Dice panel or a stat block's panel while your dice are in the air");
  });

  test("FEATURES.md repeats the sheet's intros word for word", () => {
    const intros = shortcutIntros(readFileSync(new URL("../../FEATURES.md", import.meta.url), "utf8"));
    for (const role of ROLES) {
      for (const s of sheetSections(role, { mouse: true, android: true })) assert.equal(intros.get(s.title) ?? null, s.intro ?? null, `${s.title}'s intro`);
    }
  });
});

/** The paragraph between each heading under FEATURES.md's Shortcuts and its table, where it has one. */
function shortcutIntros(markdown: string): Map<string, string> {
  const start = markdown.indexOf("\n## Shortcuts\n");
  const rest = markdown.slice(start + 1);
  const next = rest.indexOf("\n## ", 1);
  const intros = new Map<string, string>();
  for (const part of (next === -1 ? rest : rest.slice(0, next)).split("\n### ").slice(1)) {
    const [heading = "", ...lines] = part.split("\n");
    const text = lines.filter((l) => l.trim() !== "" && !l.startsWith("|"));
    if (text.length > 0) intros.set(heading.trim(), text.join(" ").trim());
  }
  return intros;
}

/** The rows of each table under FEATURES.md's Shortcuts, by the heading above it, as cells. */
function shortcutTables(markdown: string): Map<string, string[][]> {
  const start = markdown.indexOf("\n## Shortcuts\n");
  assert.ok(start >= 0, "FEATURES.md has a Shortcuts section");
  const rest = markdown.slice(start + 1);
  const next = rest.indexOf("\n## ", 1);
  const lines = (next === -1 ? rest : rest.slice(0, next)).split("\n");
  const tables = new Map<string, string[][]>();
  let heading: string | null = null;
  let header = false;
  for (const line of lines) {
    if (line.startsWith("### ")) {
      heading = line.slice(4).trim();
      header = true;
      continue;
    }
    if (!heading || !line.startsWith("|")) continue;
    const cells = line.slice(1, -1).split("|").map((c) => c.trim());
    if (header) {
      // The table's heading row, then the line under it, where its rows start.
      if (cells[0] === "---") {
        header = false;
        tables.set(heading, []);
      }
      continue;
    }
    tables.get(heading)?.push(cells);
  }
  return tables;
}

describe("a second press of the tool's key moves through its main choice (docs/design/design-v1-tool-cycle.md)", () => {
  const CYCLES: Record<string, ToolCycle> = { ruler: rulerCycle, area: areaCycle, draw: drawCycle, fog: fogCycle, build: builderCycle, "add-token": placeCycle, trap: trapCycle };
  const LABELS: Record<string, string> = { select: "Select", ruler: "Ruler", area: "Area", draw: "Draw", ping: "Ping", "add-token": "Add token", pin: "Pin", trap: "Trap", fog: "Fog", build: "Map builder", grid: "Line up grid" };

  function room(input: { role?: "dm" | "player"; tool: string; playersDraw?: "none" | "all"; drawings?: Record<string, unknown> }) {
    const role = input.role ?? "dm";
    const calls = { tool: [] as string[] };
    const state = {
      you: { memberId: role === "dm" ? "dm1" : "p1", role },
      sceneId: "s1",
      local: { selectedIds: [], selectedId: null, tool: input.tool },
      view: {
        scenes: { s1: { id: "s1", fogEnabled: true, bounds: { w: 30, h: 20 } } },
        templates: {},
        tokens: {},
        drawings: input.drawings ?? {},
        members: {},
        encounter: null,
        meta: { settings: { feetPerCell: 5, ...(input.playersDraw ? { playersDraw: input.playersDraw } : {}) } },
      },
    };
    const scope = new RoomScope();
    const ids = role === "dm" ? Object.keys(LABELS) : ["select", "ruler", "area", "draw", "ping"];
    const e: ShortcutEnv = {
      role,
      tools: ids.map((id) => ({ id, label: LABELS[id]!, ...(CYCLES[id] ? { cycle: CYCLES[id] } : {}) })),
      getState: () => state as unknown as RoomView,
      actions: { sendEph: () => {}, newId: () => "n1", dispatch: () => 1 } as unknown as RoomActions,
      ui: { setTool: (id: string) => void calls.tool.push(id) } as unknown as RoomUi,
      scope,
    };
    const said = () => scope.get(toolVoiceSlot).getState();
    return { env: e, scope, calls, state, said };
  }

  const open = { dialogOpen: false, preview: false };
  const hit = (e: ShortcutEnv, p: KeyPress) => {
    const s = shortcutFor(p, e, open);
    s?.run(e, p);
    return s?.id ?? null;
  };
  const a = press({ key: "a", code: "KeyA" });
  const shiftA = press({ key: "A", code: "KeyA", shiftKey: true });
  const shape = (scope: RoomScope) => scope.get(areaSlot).store.getState().shape;

  test("A with another tool in use picks Area, its shape as it was, and says nothing", () => {
    const r = room({ tool: "ruler" });
    r.scope.get(areaSlot).store.setState({ shape: "cube" });
    assert.equal(hit(r.env, a), "tool:area");
    assert.deepEqual(r.calls.tool, ["area"]);
    assert.equal(shape(r.scope), "cube");
    assert.deepEqual(r.said(), { key: 0, text: "" });
  });

  test("A, then A: the next shape, said once each time, and Shift+A goes back, past the start to Emanation", () => {
    const r = room({ tool: "area" });
    hit(r.env, a);
    assert.equal(shape(r.scope), "sphere");
    assert.deepEqual(r.said(), { key: 1, text: "Area: Sphere" });
    hit(r.env, shiftA);
    assert.equal(shape(r.scope), "cone");
    hit(r.env, shiftA);
    assert.equal(shape(r.scope), "emanation");
    assert.deepEqual(r.said(), { key: 3, text: "Area: Emanation" });
    for (let i = 0; i < 6; i++) hit(r.env, a);
    assert.equal(shape(r.scope), "emanation", "six presses go round the six shapes");
    assert.equal(r.calls.tool.length, 0, "the tool stays");
  });

  test("a held key moves once, and Caps Lock never reverses", () => {
    const r = room({ tool: "area" });
    hit(r.env, a);
    for (let i = 0; i < 5; i++) assert.equal(hit(r.env, press({ key: "a", code: "KeyA", repeat: true })), null);
    assert.equal(shape(r.scope), "sphere");
    hit(r.env, press({ key: "A", code: "KeyA" }));
    assert.equal(shape(r.scope), "cylinder", "an A typed with Caps Lock goes forward");
  });

  test("tucked by a tap, A shows the options and moves in the same press", () => {
    const r = room({ tool: "area" });
    r.scope.get(toolbarSlot).setState({ tucked: "area" });
    hit(r.env, a);
    assert.equal(r.scope.get(toolbarSlot).getState().tucked, null);
    assert.equal(shape(r.scope), "sphere");
  });

  test("tucked while placing Fireball, A shows the options, keeps the spell and says why", () => {
    const r = room({ tool: "area" });
    const area = r.scope.get(areaSlot).store;
    area.setState({ draft: { ...newDraft("d1", "sphere", "#fff"), spell: "Fireball" } });
    r.scope.get(toolbarSlot).setState({ tucked: "area" });
    hit(r.env, a);
    assert.equal(r.scope.get(toolbarSlot).getState().tucked, null, "shown");
    assert.equal(area.getState().draft?.spell, "Fireball");
    assert.equal(area.getState().draft?.shape, "sphere");
    assert.deepEqual(r.said(), { key: 1, text: SPELL_HELD });
  });

  test("a press during a drag on the map moves nothing and says nothing, and moves again once it lifts", () => {
    const r = room({ tool: "draw" });
    let dragging = true;
    r.scope.get(stageKeysSlot).busy = () => dragging;
    hit(r.env, press({ key: "d", code: "KeyD" }));
    assert.equal(r.scope.get(drawSlot).store.getState().mode, "free", "the stroke goes on as Pen");
    assert.equal(r.said().key, 0);
    dragging = false;
    hit(r.env, press({ key: "d", code: "KeyD" }));
    assert.equal(r.scope.get(drawSlot).store.getState().mode, "line");
  });

  test("D eight times from Pen goes through Eraser and back to Pen, saying each", () => {
    const r = room({ tool: "draw" });
    const seen: string[] = [];
    for (let i = 0; i < 8; i++) {
      hit(r.env, press({ key: "d", code: "KeyD" }));
      seen.push(r.said().text);
    }
    assert.deepEqual(seen, ["Draw: Line", "Draw: Arrow", "Draw: Box", "Draw: Circle", "Draw: Shape", "Draw: Text", "Draw: Eraser", "Draw: Pen"]);
  });

  test("a held press, and the drag's, leave an open pop-up as it is, and a moving press closes it first", () => {
    const r = room({ tool: "draw" });
    const closed: string[] = [];
    const room_ = r.scope.get(popoverSlot);
    room_.open({ key: "stroke", where: () => "elsewhere", close: (why) => void (closed.push(why), room_.release("stroke")) });
    r.scope.get(drawSlot).store.setState({ mode: "polygon", draft: { kind: "polygon", points: [1, 1, 2, 2] } });
    hit(r.env, press({ key: "d", code: "KeyD" }));
    assert.deepEqual(closed, [], "held");
    r.scope.get(drawSlot).store.setState({ mode: "free", draft: null });
    r.scope.get(stageKeysSlot).busy = () => true;
    hit(r.env, press({ key: "d", code: "KeyD" }));
    assert.deepEqual(closed, [], "a drag");
    r.scope.get(stageKeysSlot).busy = null;
    hit(r.env, press({ key: "d", code: "KeyD" }));
    assert.deepEqual(closed, ["state"]);
    assert.equal(r.scope.get(drawSlot).store.getState().mode, "line");
  });

  test("D for a player whose drawing rights are off, with the eraser-only Draw in use, does nothing, as today", () => {
    const drawings = { d1: { id: "d1", sceneId: "s1", kind: "free", ownerId: "p1" } };
    const r = room({ role: "player", tool: "draw", playersDraw: "none", drawings });
    r.scope.get(drawSlot).store.setState({ mode: "erase" });
    assert.equal(hit(r.env, press({ key: "d", code: "KeyD" })), null);
    assert.equal(r.scope.get(drawSlot).store.getState().mode, "erase");
    assert.equal(r.said().key, 0);
  });

  test("V, P, M and G pressed again only show tucked options, and say nothing", () => {
    for (const [tool, key] of [["select", "v"], ["ping", "p"], ["pin", "m"], ["grid", "g"]] as const) {
      const r = room({ tool });
      r.scope.get(toolbarSlot).setState({ tucked: tool });
      assert.equal(hit(r.env, press({ key, code: `Key${key.toUpperCase()}` })), `tool:${tool}`);
      assert.equal(r.scope.get(toolbarSlot).getState().tucked, null, tool);
      assert.equal(r.said().key, 0, tool);
    }
  });

  test("B on a shape room with corners holds, and the status says why", () => {
    const r = room({ tool: "build" });
    r.scope.get(builderSlot).store.setState({ mode: "poly", poly: [{ x: 1, y: 1 }, { x: 2, y: 1 }] });
    hit(r.env, press({ key: "b", code: "KeyB" }));
    assert.equal(r.scope.get(builderSlot).store.getState().poly.length, 2);
    assert.deepEqual(r.said(), { key: 1, text: "Close or cancel the room first." });
    hit(r.env, press({ key: "b", code: "KeyB" }));
    assert.deepEqual(r.said(), { key: 2, text: "Close or cancel the room first." }, "a repeat is said again");
  });

  test("B eleven times from Brush, then once more, and Shift+B from Brush: Add a wing", () => {
    const r = room({ tool: "build" });
    const seen: string[] = [];
    for (let i = 0; i < 12; i++) {
      hit(r.env, press({ key: "b", code: "KeyB" }));
      seen.push(r.said().text.replace("Map builder: ", ""));
    }
    assert.deepEqual(seen, ["Rectangle room", "Shape room", "Erase", "Erase area", "Walls and doors", "Heights and stairs", "Difficult ground", "Label", "Lights", "Stamp", "Add a wing", "Brush"]);
    hit(r.env, press({ key: "B", code: "KeyB", shiftKey: true }));
    assert.equal(r.scope.get(builderSlot).store.getState().mode, "wing");
  });

  test("a moved key moves the choice: Area on K, Shift goes back on a moved letter with case, and a moved symbol always goes forward", () => {
    try {
      setKeyChanges({ "tool:area": "k" });
      const r = room({ tool: "area" });
      assert.equal(hit(r.env, a), null, "A does nothing");
      hit(r.env, press({ key: "k", code: "KeyK" }));
      assert.equal(shape(r.scope), "sphere");
      hit(r.env, press({ key: "K", code: "KeyK", shiftKey: true }));
      assert.equal(shape(r.scope), "cone");

      setKeyChanges({ "tool:area": "ñ" });
      // A Spanish layout's Ñ, with Shift, at the key QWERTY has the semicolon on.
      hit(r.env, press({ key: "Ñ", code: "Semicolon", shiftKey: true }));
      assert.equal(shape(r.scope), "emanation", "back one shape");

      setKeyChanges({ "tool:area": "!" });
      hit(r.env, press({ key: "!", code: "Digit1", shiftKey: true }));
      assert.equal(shape(r.scope), "cone", "Shift+1 goes forward");
      hit(r.env, press({ key: "!", code: "Digit1", shiftKey: true }));
      assert.equal(shape(r.scope), "sphere");

      setKeyChanges({ "tool:area": "1" });
      // AZERTY: 1 takes Shift.
      hit(r.env, press({ key: "1", code: "Digit1", shiftKey: true }));
      assert.equal(shape(r.scope), "cylinder", "a digit always goes forward");

      setKeyChanges({ "tool:area": "q" });
      // The binding decides, not what the key types: a layout whose Q key types a quote reaches Q by its place, and Shift still goes back.
      hit(r.env, press({ key: '"', code: "KeyQ", shiftKey: true }));
      assert.equal(shape(r.scope), "sphere", "back one shape");
    } finally {
      setKeyChanges({});
    }
  });

  test("500 random presses with and without Shift on each tool's list: the choice sits at the forward presses less the back ones, round the list", () => {
    // A fixed seed, so a failure repeats.
    let seed = 20261025;
    const random = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const keyed = SHORTCUTS.filter((s) => s.id.startsWith("tool:") && CYCLES[s.id.slice(5)]);
    assert.equal(keyed.length, Object.keys(CYCLES).length, "every cycling tool has a key, and each is run");
    for (const s of keyed) {
      const id = s.id.slice(5);
      const r = room({ tool: id });
      const cycle = CYCLES[id]!;
      const first = cycle.now(r.env)!;
      const n = first.options.length;
      const start = first.options.findIndex((o) => o.value === first.value);
      let net = 0;
      for (let i = 0; i < 500; i++) {
        const back = random() < 0.4;
        const letter = s.key!;
        hit(r.env, press({ key: back ? letter.toUpperCase() : letter, code: `Key${letter.toUpperCase()}`, shiftKey: back }));
        net += back ? -1 : 1;
        const at = cycle.now(r.env)!.options.findIndex((o) => o.value === cycle.now(r.env)!.value);
        assert.equal(at, (((start + net) % n) + n) % n, `${id} after press ${i + 1}`);
      }
    }
  });
});

describe("arrow keys on a hex scene (docs/design/design-v1-hex-grids.md HX-D15)", () => {
  const press = (g: HexGrid, token: PlacedToken, step: readonly [number, number], times: number) => {
    const seen: Hex[] = [tokenRefHex(g, token)];
    let at = token;
    for (let i = 0; i < times; i++) {
      at = { ...at, ...hexNudge(g, at, step) };
      assert.deepEqual(snapPosition(g, at.x, at.y, footprint(at)), { x: at.x, y: at.y }, "on its anchor, as a drop lands");
      seen.push(tokenRefHex(g, at));
      assert.equal(hexDistance(g, seen[i]!, seen[i + 1]!), 1, "one hex a press");
    }
    return seen;
  };
  const medium = (g: HexGrid, hex: Hex): PlacedToken => ({ size: "medium", ...placedOnHex(g, { size: "medium", x: 0, y: 0 }, hex) });

  test("Arrow Up five times on hex rows keeps to one column, right of straight from an even row and left from an odd one", () => {
    const g: HexGrid = { shape: "hex", orient: "rows" };
    const seen = press(g, medium(g, { col: 4, row: 6 }), [0, -1], 5);
    assert.deepEqual(seen.map((h) => h.col), [4, 4, 4, 4, 4, 4]);
    assert.deepEqual(seen.map((h) => h.row), [6, 5, 4, 3, 2, 1]);
    const xs = seen.map((h) => hexCenter(g, h).x);
    assert.deepEqual(xs.slice(1).map((x, i) => Math.sign(x - xs[i]!)), [1, -1, 1, -1, 1], "a zigzag up one column");
    assert.deepEqual(press(g, medium(g, { col: 4, row: 6 }), [1, 0], 2).map((h) => [h.col, h.row]), [[4, 6], [5, 6], [6, 6]], "Right goes along the row");
  });

  test("hex columns mirror it: Left five times keeps to one row, and Up goes straight up its column", () => {
    const g: HexGrid = { shape: "hex", orient: "columns" };
    const seen = press(g, medium(g, { col: 6, row: 4 }), [-1, 0], 5);
    assert.deepEqual(seen.map((h) => h.row), [4, 4, 4, 4, 4, 4]);
    assert.deepEqual(seen.map((h) => h.col), [6, 5, 4, 3, 2, 1]);
    const ys = seen.map((h) => hexCenter(g, h).y);
    assert.deepEqual(ys.slice(1).map((y, i) => Math.sign(y - ys[i]!)), [1, -1, 1, -1, 1], "the mirror of the rows' zigzag");
    const up = press(g, medium(g, { col: 6, row: 4 }), [0, -1], 3).map((h) => hexCenter(g, h).x);
    assert.ok(up.every((x) => x === up[0]), "straight up");
  });

  test("a Large creature moves its top hex one hex, and keeps its three", () => {
    for (const orient of ["rows", "columns"] as const) {
      const g: HexGrid = { shape: "hex", orient };
      const ogre: PlacedToken = { size: "large", ...placedOnHex(g, { size: "large", x: 0, y: 0 }, { col: 5, row: 5 }) };
      const seen = press(g, ogre, [0, 1], 4);
      assert.deepEqual(seen.map((h) => h.row), [5, 6, 7, 8, 9]);
      assert.equal(occupiedHexes(g, { ...ogre, ...hexNudge(g, ogre, [0, 1]) }).length, 3);
    }
  });
});

describe("a control shows the key of the shortcut it does (D-261028-09)", () => {
  /**
   * Every control that does what a shortcut does, by its shortcut and the
   * file that draws it. Each takes its key from keyHint: useKeyHint("id"),
   * a component's hints("id"), or a `shortcut` prop that does. The toolbar
   * stands for every tool's row, "tool:*", by one call for all of them.
   */
  const CONTROLS: readonly (readonly [id: string, file: string, control: string])[] = [
    ["undo", "client/pages/RoomChrome.tsx", "the top bar's Undo"],
    ["undo", "client/features/drawings/DrawTool.tsx", "Draw's Undo in its row"],
    ["undo", "client/features/drawings/DrawTool.tsx", "Draw's Undo beside a text or shape"],
    ["undo", "client/features/builder/Options.tsx", "the builder's Undo"],
    ["redo", "client/pages/RoomChrome.tsx", "the top bar's Redo"],
    ["redo", "client/features/drawings/DrawTool.tsx", "Draw's Redo"],
    ["redo", "client/features/builder/Options.tsx", "the builder's Redo"],
    ["search", "client/features/search/SearchSheet.tsx", "the top bar's Search, as its words or its icon"],
    ["tool:*", "client/pages/RoomToolbar.tsx", "each tool's button, and its tile in Setup and the tool menu"],
    // One call names both keys, for the two buttons of a Step.
    ["elevation", "client/canvas/TokenActionBar.tsx", "a token's Down 5 feet and Up 5 feet"],
    ["elevation", "client/canvas/TokenActionBar.tsx", "a group's All down 5 feet and All up 5 feet"],
    ["hide", "client/canvas/TokenActionBar.tsx", "Hide and Show, a token's and a group's"],
    ["lock", "client/canvas/TokenActionBar.tsx", "a token's Locked"],
    ["lock", "client/canvas/TokenActionBar.tsx", "a group's Locked"],
    ["delete", "client/canvas/TokenActionBar.tsx", "Delete, a token's and a group's"],
    ["conditions", "client/canvas/TokenActionBar.tsx", "a token's Conditions"],
    ["conditions", "client/canvas/TokenActionBar.tsx", "a group's Conditions"],
    ["conditions", "client/canvas/TokenActionBar.tsx", "a strip's Conditions, a token's or a group's"],
    ["turn", "client/panels/TrackerPanel.tsx", "the DM's Start and Next"],
    ["turn", "client/features/encounter/parts.tsx", "a player's End turn, in the tracker and the phone's band"],
    ["fit", "client/pages/RoomChrome.tsx", "the top bar's Fit"],
    ["view", "client/pages/RoomChrome.tsx", "the top bar's View"],
    ["view", "client/panels/MenuPanel.tsx", "the room menu's View row, where the bar folds the button away"],
    ["turnLeft", "client/features/view/ViewMenu.tsx", "the View menu's Turn left"],
    ["turnRight", "client/features/view/ViewMenu.tsx", "the View menu's Turn right"],
    ["outliner", "client/features/outliner/OutlinerPanel.tsx", "the outliner's search field"],
    ["sidePanel", "client/pages/SideTabs.tsx", "Hide panels"],
    ["sidePanel", "client/pages/RoomToolbar.tsx", "Panels, while the side panel is hidden"],
    ["fullscreen", "client/pages/RoomChrome.tsx", "the top bar's Full screen"],
    ["mute", "client/features/sound/device/DeviceSound.tsx", "this device's volume controls' mute toggle"],
    ["mute", "client/features/sound/device/Speaker.tsx", "the top bar's speaker, whose tooltip names it"],
    ["sheet", "client/features/device/ThisDevice.tsx", "Menu, This device's Show the shortcuts"],
    // One hook names both keys for the top bar's Floor and the room menu's Floor row (useFloorKeys).
    ["floorBelow", "client/features/floors/FloorButton.tsx", "the top bar's Floor, and the room menu's Floor row where the bar folds it with View"],
    ["floorAbove", "client/features/floors/FloorButton.tsx", "the top bar's Floor, and the room menu's Floor row where the bar folds it with View"],
    // One button takes either way's key, by the way its end leads (docs/design/design-v1-floors.md phase 2, 6.2).
    ["goUp", "client/features/floors/ClimbButton.tsx", "a creature's Go up or Fly up, in the bar's passing row and as the strip's icon"],
    ["goDown", "client/features/floors/ClimbButton.tsx", "a creature's Go down or Fly down, in the bar's passing row and as the strip's icon"],
  ];
  /** The shortcuts no control does, and why. */
  const NO_CONTROL: Readonly<Record<string, string>> = {
    nudge: "a token moves by a drag, never by a button",
    zoomIn: "the map zooms by a pinch or the wheel. The handout viewer's own + and - are its own keys",
    zoomOut: "the map zooms by a pinch or the wheel",
    otherPanel: "the other panel is reached by a tap on it",
    hpDigit: "the digit is typed into the bar's HP field, which needs no button",
  };
  const ids = [...new Set([...SHORTCUTS, ...VIEW_SHORTCUTS].map((s) => (s.id.startsWith("tool:") ? "tool:*" : s.id)))];
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const calls = (source: string, id: string) =>
    id === "tool:*"
      ? source.split("hints(`tool:${").length - 1
      : (source.match(new RegExp(`(?:useKeyHint|hints|(?:keyed|useKeyed\\(\\))\\.(?:on|of|step))\\("${escape(id)}"|shortcut=(?:"${escape(id)}"|\\{[^}]*"${escape(id)}"\\})`, "g")) ?? []).length;

  test("every shortcut lists the controls that do it, or why none does", () => {
    const listed = new Set(CONTROLS.map(([id]) => id));
    for (const id of ids) assert.ok(listed.has(id) !== (id in NO_CONTROL), `${id}: listed with controls, or with a reason for none, and not both`);
    for (const id of [...listed, ...Object.keys(NO_CONTROL)]) assert.ok(ids.includes(id), `${id} is no shortcut`);
  });

  test("each control takes its key from the shortcut table", () => {
    const wanted = new Map<string, number>();
    for (const [id, file] of CONTROLS) wanted.set(`${file} ${id}`, (wanted.get(`${file} ${id}`) ?? 0) + 1);
    for (const [at, count] of wanted) {
      const [file, id] = at.split(" ") as [string, string];
      const found = calls(readFileSync(new URL(`../../${file}`, import.meta.url), "utf8"), id);
      assert.ok(found >= count, `${file}: ${count} control(s) for ${id}, ${found} taking its key`);
    }
  });

  test("the key is the sheet's: each single key as the sheet writes it, moved or not, and a fixed row's own words", () => {
    for (const s of [...SHORTCUTS, ...VIEW_SHORTCUTS]) {
      for (const role of s.roles) {
        const hint = keyHint(s.id, role, DEFAULT_KEYS);
        if (s.key !== undefined) assert.equal(hint?.text, keyText(s.id, DEFAULT_KEYS), `${s.id} for the ${role}`);
        else if (hint) assert.equal(hint.text, s.keys, `${s.id}'s own words`);
      }
    }
    assert.deepEqual(keyHint("turnLeft", "player", DEFAULT_KEYS), { text: "Q", aria: "Q" });
    assert.deepEqual(keyHint("view", "dm", DEFAULT_KEYS), { text: "I", aria: "I" });
    assert.deepEqual(keyHint("sheet", "player", DEFAULT_KEYS), { text: "?", aria: "?" });
    assert.deepEqual(keyHint("tool:fog", "dm", { ...DEFAULT_KEYS, "tool:fog": "k" }), { text: "K", aria: "K" }, "a moved key");
    assert.equal(keyHint("tool:fog", "dm", { ...DEFAULT_KEYS, "tool:fog": "" }), null, "a key this device took away");
    assert.deepEqual(keyHint("zoomIn", "dm", DEFAULT_KEYS), { text: "+", aria: "Plus" }, "+ joins keys in aria-keyshortcuts, so it has a name there");
  });

  test("the fixed rows: Ctrl or Cmd with Z, each key of Page Up and Page Down, and Delete with Backspace", () => {
    assert.deepEqual(keyHint("undo", "player", DEFAULT_KEYS), { text: "Ctrl+Z", aria: "Control+Z Meta+Z" });
    assert.deepEqual(keyHint("redo", "dm", DEFAULT_KEYS), { text: "Ctrl+Shift+Z", aria: "Control+Shift+Z Meta+Shift+Z" });
    assert.deepEqual(keyHint("elevation", "dm", DEFAULT_KEYS, 0), { text: "Page Up", aria: "PageUp" });
    assert.deepEqual(keyHint("elevation", "player", DEFAULT_KEYS, 1), { text: "Page Down", aria: "PageDown" });
    assert.deepEqual(keyHint("elevation", "dm", DEFAULT_KEYS), { text: "Page Up, Page Down", aria: "PageUp PageDown" });
    assert.equal(keyHint("elevation", "dm", DEFAULT_KEYS, 2), null);
    assert.deepEqual(keyHint("delete", "dm", DEFAULT_KEYS), { text: "Delete, Backspace", aria: "Delete Backspace" });
    assert.equal(keyHint("nudge", "dm", DEFAULT_KEYS), null, "no control does it, so it has no attribute's names");
  });

  test("none for a role whose key does nothing, or a shortcut the table does not hold", () => {
    for (const id of ["hide", "lock", "delete", "tool:fog", "tool:build"]) {
      assert.equal(keyHint(id, "player", DEFAULT_KEYS), null, `${id} is the DM's`);
      assert.notEqual(keyHint(id, "dm", DEFAULT_KEYS), null, `${id} for the DM`);
    }
    assert.equal(keyHint("nothing", "dm", DEFAULT_KEYS), null);
  });

  test("a name with its key, and the words after a name", () => {
    const hint = keyHint("turnRight", "dm", DEFAULT_KEYS);
    assert.equal(withKey("Turn right", hint), "Turn right (E)");
    assert.equal(keySuffix(hint), " (E)");
    assert.equal(withKey("Turn right", null), "Turn right");
    assert.equal(keySuffix(null), "");
  });
});

describe("a surface's own buttons show its fixed keys, apart from the room's (D-261028-09)", () => {
  /** The buttons that do what a surface's fixed key does, by its sheet row and the file that draws them, each taking its key from useSurfaceKeyHint. */
  const SURFACE_CONTROLS: readonly (readonly [id: string, file: string, control: string])[] = [
    ["viewerZoom", "client/features/handouts/HandoutViewer.tsx", "the handout viewer's Zoom in"],
    ["viewerZoom", "client/features/handouts/HandoutViewer.tsx", "the handout viewer's Zoom out"],
    ["viewerReset", "client/features/handouts/HandoutViewer.tsx", "the handout viewer's Reset zoom"],
    ["setupUndo", "client/panels/SetupHistory.tsx", "Setup history's Undo setup"],
    ["setupRedo", "client/panels/SetupHistory.tsx", "Setup history's Redo setup"],
  ];

  test("each surface button takes its key from the sheet's row", () => {
    const wanted = new Map<string, number>();
    for (const [id, file] of SURFACE_CONTROLS) wanted.set(`${file} ${id}`, (wanted.get(`${file} ${id}`) ?? 0) + 1);
    for (const [at, count] of wanted) {
      const [file, id] = at.split(" ") as [string, string];
      const found = (readFileSync(new URL(`../../${file}`, import.meta.url), "utf8").match(new RegExp(`useSurfaceKeyHint\\("${id}"`, "g")) ?? []).length;
      assert.ok(found >= count, `${file}: ${count} control(s) for ${id}, ${found} taking its key`);
    }
  });

  test("the handout viewer's keys are the sheet's and the viewer's own: + or = zooms in, - zooms out, 0 resets", () => {
    assert.deepEqual(surfaceKeyHint("viewerZoom", 0), { text: "+", aria: "Plus =" });
    assert.deepEqual(surfaceKeyHint("viewerZoom", 1), { text: "-", aria: "-" });
    assert.deepEqual(surfaceKeyHint("viewerReset"), { text: "0", aria: "0" });
    assert.equal(surfaceKeyHint("viewerZoom", 2), null);
    assert.equal(surfaceKeyHint("viewerArrows"), null, "the arrows move the picture, which no button does");
    // Each name the attribute gives is a key the viewer answers with that button's action.
    const s = viewerStart(true);
    const pressed = (aria: string) => aria.split(" ").map((name) => viewerKey(name === "Plus" ? "+" : name, s));
    assert.deepEqual(pressed(surfaceKeyHint("viewerZoom", 0)!.aria), [{ t: "in" }, { t: "in" }]);
    assert.deepEqual(pressed(surfaceKeyHint("viewerZoom", 1)!.aria), [{ t: "out" }]);
    assert.deepEqual(pressed(surfaceKeyHint("viewerReset")!.aria), [{ t: "reset" }]);
  });

  test("kept apart from the room's keys: no device moves them, and the room's table does not hold them", () => {
    for (const id of ["viewerZoom", "viewerReset", "setupUndo", "setupRedo"]) {
      assert.equal(keyHint(id, "dm", DEFAULT_KEYS), null, id);
      assert.ok(!(id in DEFAULT_KEYS), `${id} is no binding`);
      assert.ok(!SHORTCUTS.some((s) => s.id === id), `${id} is no room shortcut`);
    }
  });

  test("Setup history's buttons expose the keys its focused shortcuts handle", () => {
    assert.deepEqual(surfaceKeyHint("setupUndo"), { text: "Ctrl+Z (Cmd+Z on a Mac)", aria: "Control+Z Meta+Z" });
    assert.deepEqual(surfaceKeyHint("setupRedo"), { text: "Ctrl+Shift+Z (Cmd+Shift+Z on a Mac)", aria: "Control+Shift+Z Meta+Shift+Z" });
  });
});

test("focused setup keys preserve native editing, repeated keys, and other dialogs", async () => {
  const { setupHistoryShortcut } = await import("./shortcuts.ts");
  const yes = { focused: true, dm: true, preview: false, confirming: false, scope: "setup" as const };
  const key = press({ key: "z", code: "KeyZ", ctrlKey: true });
  assert.equal(setupHistoryShortcut(key, yes), "undo");
  assert.equal(setupHistoryShortcut({ ...key, shiftKey: true }, yes), "redo");
  for (const target of [{ tagName: "INPUT", type: "text" }, { tagName: "TEXTAREA" }, { isContentEditable: true }]) assert.equal(setupHistoryShortcut({ ...key, target }, yes), null);
  assert.equal(setupHistoryShortcut({ ...key, repeat: true }, yes), null);
  assert.equal(setupHistoryShortcut(key, { ...yes, scope: "play" }), null, "the retained Play sheet keeps the usual dialog key boundary");
  for (const no of [{ focused: false }, { dm: false }, { preview: true }, { confirming: true }]) assert.equal(setupHistoryShortcut(key, { ...yes, ...no }), null);
});

describe("the room search's key (docs/design/design-v1-qol.md 5, Keys, D-261106-141)", () => {
  const scope = new RoomScope();
  const env = (role: "dm" | "player" = "dm"): ShortcutEnv => ({
    role,
    tools: [],
    getState: () => ({ you: { memberId: "m1", role }, sceneId: "s1", local: { selectedIds: [], selectedId: null, tool: "" }, view: { tokens: {}, characters: {}, encounter: null, meta: { settings: {} } } }) as unknown as RoomView,
    actions: {} as RoomActions,
    ui: {} as RoomUi,
    scope,
  });
  const open = { dialogOpen: false, preview: false };
  const k = (overrides: Partial<KeyPress> = {}) => press({ key: "k", code: "KeyK", ...overrides });
  const find = (p: KeyPress, gates: { dialogOpen: boolean; preview: boolean; apple?: boolean } = open, role: "dm" | "player" = "dm") => shortcutFor(p, env(role), gates)?.id ?? null;
  const field = { tagName: "INPUT", type: "text" };

  test("Ctrl+K and Cmd+K open the search, for the DM and players, and the press opens it", () => {
    for (const role of ["dm", "player"] as const) {
      assert.equal(find(k({ ctrlKey: true }), open, role), "search", `${role}, Ctrl`);
      assert.equal(find(k({ metaKey: true }), open, role), "search", `${role}, Cmd`);
    }
    assert.equal(find(k({ ctrlKey: true, key: "K" })), "search", "with Caps Lock");
    // Russian: the K key types л.
    assert.equal(find(k({ ctrlKey: true, key: "л" })), "search", "by the key's place on a Cyrillic layout");
    const sheet = scope.get(searchSheetSlot);
    let heard = 0;
    sheet.listeners.add(() => void heard++);
    shortcutFor(k({ ctrlKey: true }), env(), open)!.run(env(), k({ ctrlKey: true }));
    assert.equal(sheet.open, true);
    assert.equal(heard, 1, "the sheet hears it open");
  });

  test("it works in a one-line field such as the Dice formula, where it types nothing, but a Mac's field keeps Ctrl+K", () => {
    for (const target of [field, { tagName: "INPUT", type: "search" }, { tagName: "INPUT", type: "number" }, { tagName: "INPUT" }]) {
      assert.equal(isOneLineField(target), true, JSON.stringify(target));
      assert.equal(find(k({ ctrlKey: true, target })), "search", `Ctrl+K in ${JSON.stringify(target)}`);
      assert.equal(find(k({ metaKey: true, target }), { ...open, apple: true }), "search", `Cmd+K on a Mac in ${JSON.stringify(target)}`);
      // macOS's own Ctrl+K in a field deletes to the line's end.
      assert.equal(find(k({ ctrlKey: true, target }), { ...open, apple: true }), null, "a Mac's Ctrl+K in a field stays the field's");
    }
    assert.equal(find(k({ ctrlKey: true }), { ...open, apple: true }), "search", "a Mac's Ctrl+K outside a field opens it");
  });

  test("a select box takes it too, a Mac's Ctrl+K as well, and keeps every other key", () => {
    // Right after the search lands on a choice such as Automatic walls, focus is on its select box (se-3).
    const select = { tagName: "SELECT" };
    assert.equal(isOneLineField(select), false, "no field of one line");
    for (const role of ["dm", "player"] as const) {
      assert.equal(find(k({ ctrlKey: true, target: select }), open, role), "search", `${role}, Ctrl+K`);
      assert.equal(find(k({ metaKey: true, target: select }), open, role), "search", `${role}, Cmd+K`);
    }
    assert.equal(find(k({ metaKey: true, target: select }), { ...open, apple: true }), "search", "Cmd+K on a Mac");
    // A Mac's Ctrl+K deletes to a field's line end, but a select box has no line, so it opens the search there as outside a field.
    assert.equal(find(k({ ctrlKey: true, target: select }), { ...open, apple: true }), "search", "Ctrl+K on a Mac");
    assert.equal(find(k({ ctrlKey: true, target: select }), { dialogOpen: true, preview: false }), null, "not with a dialog open");
    assert.equal(find(k({ ctrlKey: true, target: select }), { dialogOpen: false, preview: true }), null, "not in View as a player");
    assert.equal(find(k({ ctrlKey: true, shiftKey: true, target: select })), null, "not with Shift");
    // Every other press stays the select box's: its letters pick an option, its arrows move through them.
    const keys = [..."abcdefghijklmnopqrstuvwxyz0123456789?/[]", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Delete", "Backspace", "Escape", "Enter", " "];
    for (const key of keys) {
      const code = /^[a-z]$/.test(key) ? `Key${key.toUpperCase()}` : /^\d$/.test(key) ? `Digit${key}` : key;
      for (const mods of [{}, { shiftKey: true }, { ctrlKey: true }, { metaKey: true }, { ctrlKey: true, shiftKey: true }]) {
        const p = press({ key, code, ...mods, target: select });
        const want = key === "k" && (p.ctrlKey || p.metaKey) && !p.shiftKey ? "search" : null;
        for (const apple of [false, true]) assert.equal(find(p, { ...open, apple }), want, `${JSON.stringify(mods)} ${key}${apple ? " on a Mac" : ""}`);
      }
    }
  });

  test("a text area and an editable block keep every key, as do the room's other keys in any field", () => {
    for (const target of [{ tagName: "TEXTAREA" }, { tagName: "DIV", isContentEditable: true }, { tagName: "INPUT", type: "text", isContentEditable: true }]) {
      assert.equal(isOneLineField(target), false, JSON.stringify(target));
      assert.equal(find(k({ ctrlKey: true, target })), null, JSON.stringify(target));
      assert.equal(find(k({ metaKey: true, target })), null, JSON.stringify(target));
    }
    for (const target of [body, { tagName: "BUTTON" }, { tagName: "INPUT", type: "checkbox" }, null]) assert.equal(isOneLineField(target), false, JSON.stringify(target));
    assert.equal(find(press({ ctrlKey: true, target: field })), null, "Ctrl+Z in a field is the field's undo");
    assert.equal(find(press({ key: "f", code: "KeyF", target: field })), null, "F in a field is typing");
    assert.equal(find(press({ key: "k", code: "KeyK", target: field })), null, "K in a field is typing");
  });

  test("it does nothing with another dialog open, in View as a player, with Shift or Alt, or held", () => {
    assert.equal(find(k({ ctrlKey: true }), { dialogOpen: true, preview: false }), null, "the search's own dialog closes itself on the key (SearchSheet.tsx)");
    assert.equal(find(k({ ctrlKey: true }), { dialogOpen: false, preview: true }), null);
    assert.equal(find(k({ ctrlKey: true, shiftKey: true })), null);
    assert.equal(find(k({ ctrlKey: true, altKey: true })), null);
    assert.equal(find(k({ ctrlKey: true, repeat: true })), null);
    assert.equal(find(k({ ctrlKey: true, defaultPrevented: true })), null);
    assert.equal(find(k()), null, "K alone is no key by default");
  });

  test("the top bar's Search names it, and the sheet lists it and the search's own keys for everyone", () => {
    for (const role of ["dm", "player"] as const) {
      assert.deepEqual(keyHint("search", role, DEFAULT_KEYS), { text: "Ctrl+K", aria: "Control+K Meta+K" });
      const keys = sheetSections(role, { mouse: true, android: false }).find((x) => x.title === "Keys")!.rows;
      assert.deepEqual(keys.find((r) => r.id === "search"), { id: "search", input: "Ctrl+K", does: "Search the room: panels, settings, actions and what is on the map", when: "also while you type in a field", keys: true });
      const search = sheetSections(role, { mouse: false, android: false }).find((x) => x.title === "Search");
      assert.deepEqual(search?.rows.map((r) => [r.input, r.does]), [
        ["Up, Down", "Move through the results"],
        ["Enter", "Go there, or do it"],
        ["Shift+Enter", "Only go there"],
        ["Escape, Ctrl+K", "Close it, back where you were"],
      ]);
    }
    assert.equal(withKey("Search", keyHint("search", "dm", DEFAULT_KEYS)), "Search (Ctrl+K)", "its tooltip");
  });
});
