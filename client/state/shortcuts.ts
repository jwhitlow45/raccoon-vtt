import { pointerWords } from "../lib/pointerWords.ts";
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { Token } from "#shared/model.ts";
import { drawsAllowed } from "#shared/permissions.ts";
import type { ClientOp } from "#shared/protocol.ts";
import type { HistoryScope } from "#shared/undoContract.ts";
import { placedOnHex, tokenRefHex, type PlacedToken } from "#shared/rules/footprint.ts";
import type { HexGrid } from "#shared/rules/hex.ts";
import { fitSlot } from "../canvas/fitSlot.ts";
import { popoverSlot } from "../components/popoverRules.ts";
import { keyChanges, useKeyChanges } from "../features/device/settings.ts";
import { usePreview } from "../features/dm/previewContext.ts";
import { ownsEntry, sortedEntries, turnStatus } from "../features/encounter/logic.ts";
import { pressTurn } from "../features/encounter/turnPress.ts";
import { tokenAccess } from "../features/tokens/access.ts";
import { shownRowOps } from "../features/tokens/groupEdit.ts";
import { placersSlot } from "../features/placing/placers.ts";
import type { Box } from "../features/placing/reveal.ts";
import { keysAside, PIN_TOOL_ID, PLACE_TOOL_ID, placementSlot, placingNow } from "../features/tokens/placement.ts";
import { cycleStep, type ToolCycle } from "../features/toolChoices.ts";
import { isoOffered, kindSaid, otherViewPress, sayView, topDownTool, turnRefused } from "../features/view/choice.ts";
import { floorBeside, heldHere } from "../features/floors/follow.ts";
import { noFloorAbove, noFloorBelow } from "../features/floors/words.ts";
import { climbKey, climbWaitSlot, sendClimb } from "../features/floors/climb.ts";
import { pickView, readView, shownView, turnView, viewKey } from "../features/view/store.ts";
import { toggleMute } from "../features/sound/engine/store.ts";
import type { Point } from "../lib/camera.ts";
import { hasKeyboard, isAppleDevice, noteKeyboard, subscribeKeyboard } from "../lib/device.ts";
import { fullscreenSupported, toggleFullscreen } from "../lib/fullscreen.ts";
import { numberRest } from "../lib/numberRest.ts";
import { displayName } from "../lib/scene.ts";
import { turned } from "../lib/view.ts";
import { digitHolders, digitRange, hpDigits, keyLabel, keysInEffect, pressKeys, sameKey, UNBOUND, type KeyChanges, type KeyMap } from "./keyBindings.ts";
import { scopeSlot, type RoomScope } from "./scope.ts";
import { sayTool, tuckEvent } from "./toolbar.ts";
import { fightAhead, type RoomUi } from "./store.ts";
import type { RoomActions, RoomView } from "./types.ts";
import { useRoomActions, useRoomRoleIfAny, useRoomStore, useRoomUi } from "./view.ts";
import { labelsOf } from "./labels.ts";
import { claimShown } from "../features/modules/gate.ts";
import type { FeatureChoices } from "../features/modules/store.ts";

/**
 * The room's keyboard shortcuts (features 13, docs/design/design-v1-dm-tools.md
 * 3.14): one table of key, roles, condition and action, and one window
 * listener the Room page mounts. Undo and redo are two rows of it.
 *
 * A shortcut never fires:
 * - while focus is in a field (isTextField), where the keys are typing,
 *   except the search's Ctrl+K or Cmd+K in a one-line field or a select
 *   box, which type nothing there (`inFields`),
 * - while a modal dialog is open (Escape stays the dialog's own),
 * - inside "view as a player", where every key but Escape is ignored. The
 *   preview mounts a second Room page, and Ctrl+Z there used to undo the
 *   DM's real last change through the DM's page behind it, whose listener
 *   now finds a modal dialog open and does nothing,
 * - with Ctrl, Cmd or Alt held, so the browser's own shortcuts stay, except
 *   for undo and redo, which are Ctrl or Cmd with Z, and the search's K,
 * - on a held key's repeats: undo waits for the server, and a held arrow
 *   would queue a dozen moves before the first answer showed.
 *
 * Letters match as undo always has: by `key` when it is a Latin letter, so a
 * French or German layout's letters work where they are printed, and by
 * `code` only otherwise, so a Cyrillic or Greek layout still reaches them.
 * Symbols match by `key` alone, with Shift allowed, since their keys differ
 * between layouts and `?` takes Shift on most of them.
 *
 * Every single key here can be moved on this device, from the shortcut
 * sheet (state/keyBindings.ts): such a row names its default `key`, and a
 * press finds the row by the key in effect. The rows with Ctrl or Cmd, and
 * the arrow, Page, Delete and Backspace keys, keep their own `match`.
 */

/** The parts of a keydown event the shortcut reads, so the rule can be tested without a DOM. */
export type KeyPress = {
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  repeat: boolean;
  defaultPrevented: boolean;
  target: unknown;
  /** When it went down, on the page's clock. */
  timeStamp: number;
};

/** Input types that take no typing, where Ctrl+Z has nothing of its own to undo. */
const NOT_TYPED = new Set(["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"]);

/**
 * A field of one line that a modifier with a letter types nothing in, so
 * the search's Ctrl+K may open from it (docs/design/design-v1-qol.md 5, Keys). A
 * text area and an editable block keep every key. A select box is no such
 * field, but takes the search's key too (takenInField).
 */
export function isOneLineField(target: unknown): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as { tagName?: unknown; isContentEditable?: unknown };
  return el.isContentEditable !== true && typeof el.tagName === "string" && el.tagName.toUpperCase() === "INPUT" && isTextField(target);
}

/** Whether focus is somewhere the keys belong to the field: a text field, or a select box, which picks by typed letters. */
export function isTextField(target: unknown): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as { tagName?: unknown; type?: unknown; isContentEditable?: unknown };
  if (el.isContentEditable === true) return true;
  const tag = typeof el.tagName === "string" ? el.tagName.toUpperCase() : "";
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag !== "INPUT") return false;
  return !NOT_TYPED.has(typeof el.type === "string" ? el.type.toLowerCase() : "text");
}

/**
 * Where an arrow key's step takes a token on a hex scene
 * (docs/design/design-v1-hex-grids.md HX-D15): its reference hex moves one along
 * the lattice's own numbering. On hex rows Left and Right go along the row,
 * and Up and Down take the same column's hex in the next row, which lies
 * right of straight from an even row and left of it from an odd one, so
 * presses zigzag and keep to one column. Hex columns mirror it. `step` is
 * the Top-down step the view gives (canvas/boardPick.ts nudgeStep).
 */
export function hexNudge(g: HexGrid, token: PlacedToken, step: readonly [number, number]): { x: number; y: number } {
  const ref = tokenRefHex(g, token);
  return placedOnHex(g, token, { col: ref.col + step[0], row: ref.row + step[1] });
}

/** The groups whose arrow and Page keys move their own choice, value, tab, item or tree line, and the split's bar, whose grip is a separator they move (docs/design/design-v1-split-panel.md 9.1). */
const NAVIGATES = '[role="radiogroup"], [role="slider"], [role="tablist"], [role="listbox"], [role="menu"], [role="separator"], [role="tree"]';

/**
 * Whether focus is on a control that answers the arrow and Page keys
 * itself: a native radio (ChooseOne, Swatches, design 2.3), a range
 * slider, or anything inside a radio group, slider, tab list, list box or
 * menu. There the keys choose, so the map's shortcuts on the same keys stand
 * aside: with a token selected, ArrowRight on the HP modes moved the token
 * and left the mode as it was. A tab list says the arrows switch its
 * tabs, so a screen reader user pressing one there must never move a
 * token every player sees. A menu (components/Menu.tsx) leaves Left and
 * Right alone in a list, and those must not move a token either.
 */
export function ownsNavigationKeys(target: unknown): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as { tagName?: unknown; type?: unknown; closest?: (selector: string) => unknown };
  const tag = typeof el.tagName === "string" ? el.tagName.toUpperCase() : "";
  const type = typeof el.type === "string" ? el.type.toLowerCase() : "";
  if (tag === "INPUT" && (type === "radio" || type === "range")) return true;
  return typeof el.closest === "function" && el.closest(NAVIGATES) != null;
}

/** The Latin letter a press means, lowercase, or null: by `key`, or by `code` when the key types another script. */
export function letterOf(e: Pick<KeyPress, "key" | "code">): string | null {
  if (/^[a-z]$/i.test(e.key)) return e.key.toLowerCase();
  if ([...e.key].length === 1 && /^Key[A-Z]$/.test(e.code)) return e.code.slice(3).toLowerCase();
  return null;
}

/**
 * Ctrl+Z or Cmd+Z undoes, and with Shift redoes (features 13). They do
 * nothing while typing in a text field, where the field's own undo is the
 * one meant.
 */
export function undoShortcut(e: KeyPress): "undo" | "redo" | null {
  if (e.defaultPrevented || e.repeat || e.altKey || !(e.ctrlKey || e.metaKey)) return null;
  if (letterOf(e) !== "z" || isTextField(e.target)) return null;
  return e.shiftKey ? "redo" : "undo";
}

/** Only the focused history sheet owns these keys. Its text fields keep native Undo. */
export function setupHistoryShortcut(e: KeyPress, gates: { focused: boolean; dm: boolean; preview: boolean; confirming: boolean; scope: HistoryScope }): "undo" | "redo" | null {
  return gates.scope === "setup" && gates.focused && gates.dm && !gates.preview && !gates.confirming ? undoShortcut(e) : null;
}

/** A tool as the table needs it: its id, and for the status the name and the main choice its key moves through. */
export type ShortcutTool = { id: string; label?: string; cycle?: ToolCycle };

/** What a shortcut works with: the Room page's state, actions and its own scope. */
export type ShortcutEnv = {
  role: "dm" | "player";
  /** The toolbar's tools for the role (features/tools.ts toolsFor), passed in so this table loads without them, with each one's main choice. */
  tools: readonly ShortcutTool[];
  getState(): RoomView;
  actions: RoomActions;
  ui: RoomUi;
  scope: RoomScope;
};

export type Shortcut = {
  id: string;
  /** How the shortcut sheet writes the default key, which FEATURES.md lists. */
  keys: string;
  /** What it does, for the sheet. */
  does: string;
  roles: readonly ("dm" | "player")[];
  /** Ctrl or Cmd with the key: undo, redo and the search. */
  modifier?: true;
  /**
   * It works while typing in a one-line field too (isOneLineField), and in
   * a select box, where the key types nothing: the search's alone. On a
   * Mac Ctrl+K stays a one-line field's own, deleting to the line's end,
   * and only Cmd+K opens the search there (design-v1-qol.md 5, Keys).
   */
  inFields?: true;
  /** Whether it applies now. Left out, whenever the role has it. */
  when?(env: ShortcutEnv): boolean;
  /** Arrow or Page keys, which a focused choice group or slider keeps for itself (ownsNavigationKeys). */
  navigation?: true;
  /** More words the room search finds the row by, such as what its tool's buttons say. The sheet writes none of them. */
  searchWords?: readonly string[];
  /**
   * The press keeps its default, so the character it types lands where
   * `run` moved focus: the HP field, for a digit (docs/design/design-v1-qol.md 3, Q3).
   * The only row that does. Every other press is the shortcut's alone.
   */
  typesThrough?: true;
  run(env: ShortcutEnv, e: KeyPress): void;
} & (
  | {
      /** The single key it has by default, a binding (state/keyBindings.ts) this device may change. */
      key: string;
      /** What the sheet calls it where another row asks for its key: "Already Fog". */
      name: string;
      match?: never;
      sheetKeys?: never;
    }
  | {
      key?: never;
      name?: never;
      /** Whether the press is this row's, with the keys in effect on this device. */
      match(e: KeyPress, keys: KeyMap): boolean;
      /** How the sheet writes its keys where the keys in effect change them, with a line on why. Left out, `keys`. */
      sheetKeys?(keys: KeyMap): { input: string; note?: string };
    }
);

/**
 * The map canvas's part (canvas/Stage.tsx): moving the selection a square
 * and zooming about the middle, which need the camera and the drop rules
 * it holds. Per Room page, as the canvas is.
 */
export const stageKeysSlot = scopeSlot(() => ({
  nudge: null as ((dx: number, dy: number) => void) | null,
  zoom: null as ((factor: number) => void) | null,
  /** Whether the active tool follows a pointer on the map now, a drag or a press not yet lifted, which a tool's key leaves alone. */
  busy: null as (() => boolean) | null,
  /** The ground at the middle of the map in view: what the bars, the tool's options and everything over the map leave clear (canvas/covers.ts middleInView). Null before the canvas has a size. */
  middle: null as (() => Point | null) | null,
  /** That clear part of the canvas, in the canvas's own px. */
  clear: null as (() => Box | null) | null,
  /** Pans the map just enough to keep `box`, or where that cannot fit its `aim` cell, inside the clear part (features/placing/reveal.ts). Both in the canvas's px at the camera asked for last. */
  reveal: null as ((box: Box, aim: Box) => void) | null,
}));

/**
 * The side panel's S (docs/design/design-v1-layout-hierarchy.md 4.1): the Room
 * page sets `toggle` while its layout is 900 px or wider, where there is a
 * side panel, and clears it below, so S does nothing on a phone.
 */
export const sidePanelKeysSlot = scopeSlot(() => ({ toggle: null as (() => void) | null }));

/**
 * O between the side panel's two panels (docs/design/design-v1-split-panel.md
 * 9.4): the Room page sets `other` while two show and clears it otherwise,
 * so O does nothing with one panel or on a phone.
 */
export const splitKeysSlot = scopeSlot(() => ({ other: null as (() => void) | null }));

/**
 * The token action bar's part (canvas/TokenActionBar.tsx): its HP field,
 * which 1 to 9 start a change in (docs/design/design-v1-qol.md 3, Q3), and its
 * Conditions, which C opens (Q13). The bar sets each while it shows it,
 * unfolded, and clears it as it goes, so the keys do nothing without it.
 */
export const barKeysSlot = scopeSlot(() => ({
  hp: null as { ready(): boolean; start(digit: string): void } | null,
  conditions: null as (() => void) | null,
}));

/** The outliner's search takes focus when it next shows, after `/` (features/outliner). */
export const outlinerSearchSlot = scopeSlot(() => ({ focusNext: false, listeners: new Set<() => void>() }));

/** The shortcut sheet's open state, which `?` and Menu, This device both set (features/device). */
export const shortcutSheetSlot = scopeSlot(() => ({ open: false, listeners: new Set<() => void>() }));

export function setShortcutSheet(scope: RoomScope, open: boolean): void {
  const sheet = scope.get(shortcutSheetSlot);
  if (sheet.open === open) return;
  sheet.open = open;
  for (const listener of sheet.listeners) listener();
}

/**
 * The room search's open state (docs/design/design-v1-qol.md 5, Opening), which Ctrl+K
 * or Cmd+K, the top bar's Search and the Panels field set
 * (features/search/SearchSheet.tsx). Per Room page, so "view as a player"
 * has none of its own to open.
 */
export const searchSheetSlot = scopeSlot(() => ({ open: false, listeners: new Set<() => void>() }));

export function setSearchSheet(scope: RoomScope, open: boolean): void {
  const sheet = scope.get(searchSheetSlot);
  if (sheet.open === open) return;
  sheet.open = open;
  for (const listener of sheet.listeners) listener();
}

/** A row's default single key, and how the sheet writes it. */
const single = (key: string) => ({ key, keys: keyLabel(key) });

const keyIs =
  (...keys: string[]) =>
  (e: KeyPress) =>
    keys.includes(e.key);

function selectedTokens(env: ShortcutEnv): Token[] {
  const s = env.getState();
  return s.local.selectedIds.flatMap((id) => {
    const t = s.view?.tokens[id];
    return t && t.sceneId === s.sceneId ? [t] : [];
  });
}

function toolShortcut(id: string, key: string, does: string, roles: Shortcut["roles"]): Shortcut {
  return {
    id: `tool:${id}`,
    ...single(key),
    name: does,
    does,
    roles,
    when: (env) => {
      if (!env.tools.some((t) => t.id === id)) return false;
      if (id !== "draw" || env.role === "dm") return true;
      // The Draw tool's own rule (docs/design/design-v1-dm-tools.md 3.9).
      const s = env.getState();
      return drawsAllowed(s.view?.meta.settings ?? {}, s.you?.memberId ?? "");
    },
    run: (env, e) => {
      if (env.getState().local.tool !== id) {
        env.ui.setTool(id);
        return;
      }
      // The key of the tool in use shows its tucked options again, and never tucks them, so a held or repeated key never hides them (docs/design/design-v1-tool-options.md 5.5).
      tuckEvent(env.scope, id, { kind: "show", tool: id });
      if (id === PIN_TOOL_ID && placing(env) && env.scope.get(stageKeysSlot).busy?.() !== true) {
        // The Pin tool stays in use after its marker's Escape, so its key is the way back to it.
        const { store, host } = env.scope.get(placementSlot);
        if (store.getState().marker === null) host?.show();
        return;
      }
      cycleTool(env, id, e.shiftKey && hasCase(shortcutKeys()[`tool:${id}`] ?? key));
    },
  };
}

/**
 * Whether a binding is a letter with case, where Shift goes back. A digit
 * or a symbol may need Shift just to be typed on this layout (`?`, a French
 * keyboard's digits), so there every press goes forward
 * (docs/design/design-v1-tool-cycle.md 2.3).
 */
function hasCase(binding: string): boolean {
  return binding.toUpperCase() !== binding;
}

/**
 * A second press of the tool's key moves to the next option of its main
 * choice (docs/design/design-v1-tool-cycle.md 4.1). It moves nothing while the
 * tool's state shows no choice or a drag on the map is under way, and says
 * why instead where a move would lose work. A move closes any open
 * popover first, as a tool change does, and says where it landed.
 */
function cycleTool(env: ShortcutEnv, id: string, back: boolean): void {
  const tool = env.tools.find((t) => t.id === id);
  const choice = tool?.cycle?.now(env);
  if (!tool?.cycle || !choice) return;
  if (env.scope.get(stageKeysSlot).busy?.()) return;
  if (choice.held) {
    sayTool(env.scope, choice.held);
    return;
  }
  const next = cycleStep(choice.options, choice.value, back);
  if (next === null) return;
  env.scope.get(popoverSlot).closeOpen("state");
  tool.cycle.pick(env, next);
  sayTool(env.scope, `${tool.label ?? id}: ${choice.options.find((o) => o.value === next)?.label ?? next}`);
}

/** Sends ops for several tokens as one undo step. */
function dispatchAll(env: ShortcutEnv, ops: readonly ClientOp[]): void {
  const group = ops.length > 1 ? env.actions.newId() : undefined;
  for (const op of ops) env.actions.dispatch(op, group ? { group } : undefined);
}

/** A selection over the protocol's 100 tokens a many-op goes out in batches. */
function batches<T>(list: readonly T[], size = 100): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

const withSelection = (env: ShortcutEnv) => selectedTokens(env).length > 0;

/** The selection's own keys, which stand aside for what waits to be placed (features/tokens/placement.ts keysAside): the DM looks at a marker then, not at the token still selected behind it. */
const standAside = (env: ShortcutEnv) => env.role === "dm" && keysAside(env.scope, env.getState().local.tool);
const selectionKeys = (env: ShortcutEnv) => withSelection(env) && !standAside(env);

/** Whether the arrows are the placement marker's now: the tool in use shows in the toolbar and has something waiting. */
function placing(env: ShortcutEnv): boolean {
  const { tool } = env.getState().local;
  return env.role === "dm" && env.tools.some((t) => t.id === tool) && env.scope.get(placersSlot).has(tool) && placingNow(env.scope, tool);
}

/** One press of +, and of - the other way. */
export const ZOOM_STEP = 1.25;

function elevatable(env: ShortcutEnv): Token[] {
  const s = env.getState();
  return selectedTokens(env).filter((t) => tokenAccess({ role: env.role, memberId: s.you?.memberId, view: s.view, token: t }).canEditToken("elevation"));
}

/**
 * "Deleted Goblin 2. Ctrl+Z brings it back while the room has space." or the same for several tokens.
 * The client cannot see whether the room is past the line where an Undo is refused, so the toast says what it needs.
 */
export function deletedText(names: readonly string[]): string {
  return names.length === 1
    ? `Deleted ${names[0]}. Ctrl+Z brings it back while the room has space.`
    : `Deleted ${names.length} tokens. Ctrl+Z brings them back while the room has space.`;
}

/** The scene this page shows, with what the view keys read of it. */
function viewScene(env: ShortcutEnv) {
  const s = env.getState();
  const scene = s.sceneId ? s.view?.scenes[s.sceneId] : undefined;
  if (!scene) return null;
  const key = viewKey(s.roomId);
  return { key, sceneId: scene.id, suggested: scene.suggestedView, tool: s.local.tool, stored: readView(key) };
}

/**
 * Q and E turn the view, on this scene only and never as a pick
 * (docs/design/design-v1-isometric-view.md 6.5). Where the board shows Top-down
 * they say why they did nothing, which no change on the board would.
 */
function turnKey(env: ShortcutEnv, by: 1 | -1): void {
  const at = viewScene(env);
  if (!at) return;
  const shown = shownView({ stored: at.stored, sceneId: at.sceneId, suggested: at.suggested, forcedTopDown: topDownTool(at.tool) !== null, ready: isoOffered });
  if (shown.kind === "isometric") turnView(at.key, at.sceneId, turned(shown.turn, by));
  else env.ui.notify(turnRefused(at.stored, at.suggested, at.tool));
}

/**
 * I, Q and E (docs/design/design-v1-isometric-view.md 6.5), for everyone, in the
 * table only once Isometric is offered (features/view/choice.ts isoOffered),
 * so neither the sheet nor FEATURES.md lists a key that does nothing.
 */
export const VIEW_SHORTCUTS: readonly Shortcut[] = [
  {
    id: "view",
    ...single("i"),
    name: "Switch view",
    does: "Switch between top-down and isometric",
    roles: ["dm", "player"],
    when: (env) => viewScene(env) !== null,
    run: (env) => {
      const at = viewScene(env);
      if (!at) return;
      const press = otherViewPress(at.stored, at.suggested, at.tool);
      pickView(at.key, press.pick);
      // The status says a change the board shows. While a tool shows Top-down the board shows none, so the key says it.
      if (press.toast) env.ui.notify(press.toast);
      else if (topDownTool(at.tool) !== null) sayView(env.scope, kindSaid(press.pick));
    },
  },
  {
    id: "turnLeft",
    ...single("q"),
    name: "Turn left",
    does: "Turn the isometric view left",
    roles: ["dm", "player"],
    when: (env) => viewScene(env) !== null,
    run: (env) => turnKey(env, -1),
  },
  {
    id: "turnRight",
    ...single("e"),
    name: "Turn right",
    does: "Turn the isometric view right",
    roles: ["dm", "player"],
    when: (env) => viewScene(env) !== null,
    run: (env) => turnKey(env, 1),
  },
];

/**
 * `[` and `]` (docs/design/design-v1-floors.md 7.2, D-261102-488): the floor
 * below and the floor above among those this device holds, for everyone,
 * while it holds more than one. They send nothing (RoomActions.showFloor).
 * Page Up and Page Down stay the tokens' height. At the bottom or the top
 * they say so, since nothing on the map would.
 */
function floorKey(env: ShortcutEnv, by: 1 | -1): void {
  const s = env.getState();
  const held = heldHere(s.view, s.projectedSceneId);
  const next = floorBeside(held, s.sceneId, by);
  if (next !== null) env.actions.showFloor(next, "floor");
  else env.ui.notify(by === 1 ? noFloorAbove(floorNameOf(held, s.sceneId)) : noFloorBelow(floorNameOf(held, s.sceneId)));
}

function floorNameOf(held: ReturnType<typeof heldHere>, sceneId: string | null): string {
  return held.find((f) => f.id === sceneId)?.floor?.name ?? "";
}

const holdsFloors = (env: ShortcutEnv) => {
  const s = env.getState();
  return heldHere(s.view, s.projectedSceneId).length > 1;
};

export const FLOOR_SHORTCUTS: readonly Shortcut[] = [
  {
    id: "floorBelow",
    ...single("["),
    name: "Floor below",
    does: "Show the floor below",
    roles: ["dm", "player"],
    when: holdsFloors,
    run: (env) => floorKey(env, -1),
  },
  {
    id: "floorAbove",
    ...single("]"),
    name: "Floor above",
    does: "Show the floor above",
    roles: ["dm", "player"],
    when: holdsFloors,
    run: (env) => floorKey(env, 1),
  },
];

/**
 * `}` and `{` (docs/design/design-v1-floors.md phase 2, 6.2, D-261109-020):
 * Go up and Go down for the one selected creature, as its bar's button
 * does, and Fly up and Fly down through an opening (phase 4, 5), through
 * the same wait, so a key never sends a second climb while one is out.
 * Shift with the floor keys. Elsewhere a note says why: no stairs that
 * way, locked, too big, its holder takes them, or only a flier goes
 * through.
 */
function climbByKey(env: ShortcutEnv, dir: "up" | "down"): void {
  const s = env.getState();
  const [token] = selectedTokens(env);
  if (!token || !s.floorView || !s.you) return;
  const out = climbKey(s.floorView, { role: s.you.role, memberId: s.you.memberId }, token, dir, displayName(token, labelsOf(s)));
  if ("say" in out) env.ui.notify(out.say);
  else sendClimb({ wait: env.scope.get(climbWaitSlot), pending: s.pending, dispatch: env.actions.dispatch }, token.id, out.climb.link.id);
}

/** One creature selected on the floor shown: two or none, and the keys do nothing. */
const oneSelected = (env: ShortcutEnv) => !standAside(env) && env.getState().local.selectedIds.length === 1 && selectedTokens(env).length === 1;

export const CLIMB_SHORTCUTS: readonly Shortcut[] = [
  {
    id: "goUp",
    ...single("}"),
    name: "Go up",
    does: "Go up the stairs or ladder the selected creature stands on, or fly up through an opening it is under",
    roles: ["dm", "player"],
    when: oneSelected,
    run: (env) => climbByKey(env, "up"),
  },
  {
    id: "goDown",
    ...single("{"),
    name: "Go down",
    does: "Go down the stairs or ladder the selected creature stands on, or fly down through an opening it is over",
    roles: ["dm", "player"],
    when: oneSelected,
    run: (env) => climbByKey(env, "down"),
  },
];

/** Every shortcut, one per line, in the order the sheet lists them. */
export const SHORTCUTS: readonly Shortcut[] = [
  {
    id: "undo",
    keys: "Ctrl+Z",
    does: "Undo your last play or board change",
    roles: ["dm", "player"],
    modifier: true,
    match: (e) => letterOf(e) === "z" && !e.shiftKey,
    run: (env) => env.actions.undo(),
  },
  {
    id: "redo",
    keys: "Ctrl+Shift+Z",
    does: "Redo your last play or board change",
    roles: ["dm", "player"],
    modifier: true,
    match: (e) => letterOf(e) === "z" && e.shiftKey,
    run: (env) => env.actions.redo(),
  },
  {
    // Fixed, as Ctrl+Z is, so no key a device moves can take it (D-261106-141). A device that moved Fog to K still gets the search here, since a moved key never has Ctrl.
    id: "search",
    keys: "Ctrl+K",
    does: "Search the room: panels, settings, actions and what is on the map",
    roles: ["dm", "player"],
    modifier: true,
    inFields: true,
    match: (e) => letterOf(e) === "k" && !e.shiftKey,
    sheetKeys: () => ({ input: "Ctrl+K", note: "also while you type in a field" }),
    run: (env) => setSearchSheet(env.scope, true),
  },
  toolShortcut("select", "v", "Select", ["dm", "player"]),
  toolShortcut("ruler", "r", "Ruler", ["dm", "player"]),
  toolShortcut("area", "a", "Area", ["dm", "player"]),
  toolShortcut("draw", "d", "Draw", ["dm", "player"]),
  toolShortcut("ping", "p", "Ping", ["dm", "player"]),
  toolShortcut(PLACE_TOOL_ID, "t", "Add token", ["dm"]),
  toolShortcut(PIN_TOOL_ID, "m", "Pin", ["dm"]),
  toolShortcut("trap", "x", "Trap", ["dm"]),
  // "Clear fog" and "Reveal all" are what Remove fog and Remove all fog were called, and still find the tool.
  { ...toolShortcut("fog", "f", "Fog", ["dm"]), searchWords: ["remove fog", "add fog", "fog all", "remove all fog", "clear fog", "reveal all"] },
  toolShortcut("build", "b", "Builder", ["dm"]),
  toolShortcut("grid", "g", "Grid", ["dm"]),
  {
    id: "nudge",
    keys: "Arrow keys",
    does: "Move the selected tokens one square, or one hex on a hex scene",
    roles: ["dm", "player"],
    match: keyIs("ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"),
    navigation: true,
    when: (env) => placing(env) || withSelection(env),
    run: (env, e) => {
      const [dx, dy] = e.key === "ArrowUp" ? [0, -1] : e.key === "ArrowDown" ? [0, 1] : e.key === "ArrowLeft" ? [-1, 0] : [1, 0];
      if (placing(env)) env.scope.get(placementSlot).host?.step([dx, dy], e.shiftKey ? 5 : 1);
      else env.scope.get(stageKeysSlot).nudge?.(dx, dy);
    },
  },
  {
    id: "elevation",
    keys: "Page Up, Page Down",
    does: "Raise or lower the selected tokens 5 ft",
    roles: ["dm", "player"],
    match: keyIs("PageUp", "PageDown"),
    navigation: true,
    when: (env) => !standAside(env) && elevatable(env).length > 0,
    run: (env, e) => {
      const step = e.key === "PageUp" ? 5 : -5;
      dispatchAll(
        env,
        elevatable(env).map((t) => ({ t: "token.update", tokenId: t.id, patch: { elevation: (t.elevation ?? 0) + step } })),
      );
    },
  },
  {
    id: "hide",
    ...single("h"),
    name: "Hide or show",
    does: "Hide or show the selected tokens",
    roles: ["dm"],
    when: selectionKeys,
    run: (env) => {
      const tokens = selectedTokens(env);
      const visibility = tokens.every((t) => t.visibility === "dm") ? "all" : "dm";
      const ids = tokens.map((t) => t.id);
      const rows = visibility === "all" ? shownRowOps(fightAhead(env.getState()), ids) : [];
      dispatchAll(env, [...batches(ids).map((tokenIds): ClientOp => ({ t: "token.updateMany", tokenIds, patch: { visibility } })), ...rows]);
    },
  },
  {
    id: "lock",
    ...single("l"),
    name: "Lock or unlock",
    does: "Lock or unlock the selected tokens",
    roles: ["dm"],
    when: selectionKeys,
    run: (env) => {
      const tokens = selectedTokens(env);
      const locked = !tokens.every((t) => t.locked);
      dispatchAll(env, batches(tokens.map((t) => t.id)).map((tokenIds) => ({ t: "token.updateMany", tokenIds, patch: { locked } })));
    },
  },
  {
    id: "delete",
    keys: "Delete, Backspace",
    does: "Delete the selected tokens",
    roles: ["dm"],
    match: keyIs("Delete", "Backspace"),
    when: selectionKeys,
    run: (env) => {
      const tokens = selectedTokens(env);
      dispatchAll(env, batches(tokens.map((t) => t.id)).map((tokenIds) => ({ t: "token.deleteMany", tokenIds })));
      env.ui.select(null);
      env.ui.notify(deletedText(tokens.map((t) => displayName(t, labelsOf(env.getState())))));
    },
  },
  {
    id: "hpDigit",
    keys: "1 to 9",
    does: "Start an HP change of the selected tokens with that number. Enter applies it, as damage unless you pick another way",
    roles: ["dm", "player"],
    match: (e, keys) => hpDigits(keys).includes(e.key),
    sheetKeys: (keys) => {
      const taken = digitHolders(keys).map(({ digit, id }) => `${digit} is ${SHORTCUTS.find((s) => s.id === id)?.name ?? id}`);
      return { input: digitRange(hpDigits(keys)) || NO_KEY, ...(taken.length > 0 ? { note: `${listWords(taken)} on this device.` } : {}) };
    },
    typesThrough: true,
    // The field shows only to a viewer who may change the HP of every token the bar holds.
    when: (env) => selectionKeys(env) && env.scope.get(barKeysSlot).hp?.ready() === true,
    run: (env, e) => env.scope.get(barKeysSlot).hp?.start(e.key),
  },
  {
    id: "conditions",
    ...single("c"),
    name: "Conditions",
    does: "Open the Conditions of the selected tokens",
    roles: ["dm", "player"],
    // The bar offers them only where the viewer may change every selected creature's.
    when: (env) => selectionKeys(env) && env.scope.get(barKeysSlot).conditions !== null,
    run: (env) => env.scope.get(barKeysSlot).conditions?.(),
  },
  {
    id: "turn",
    ...single("n"),
    name: "Next turn",
    does: "Next turn, or End turn on your own turn",
    roles: ["dm", "player"],
    when: (env) => {
      const s = env.getState();
      const encounter = s.view?.encounter;
      if (!encounter || encounter.entries.length === 0) return false;
      if (env.role === "dm") return true;
      const you = s.you?.memberId ?? "";
      const view = { tokens: s.view?.tokens ?? {}, characters: s.view?.characters ?? {} };
      return turnStatus({ entries: sortedEntries(encounter.entries), activeEntryId: encounter.activeEntryId, mine: (row) => ownsEntry(view, you, row) }) === "yours";
    },
    run: (env, e) => void pressTurn(env, "encounter.next", e.timeStamp),
  },
  {
    id: "zoomIn",
    // `=` too, the same key without Shift on many layouts (keyBindings.ts sameKey).
    ...single("+"),
    name: "Zoom in",
    does: "Zoom in",
    roles: ["dm", "player"],
    run: (env) => env.scope.get(stageKeysSlot).zoom?.(ZOOM_STEP),
  },
  {
    id: "zoomOut",
    ...single("-"),
    name: "Zoom out",
    does: "Zoom out",
    roles: ["dm", "player"],
    run: (env) => env.scope.get(stageKeysSlot).zoom?.(1 / ZOOM_STEP),
  },
  {
    id: "fit",
    ...single("0"),
    name: "Fit the map",
    does: "Fit the map",
    roles: ["dm", "player"],
    run: (env) => env.scope.get(fitSlot).fit?.(),
  },
  ...(isoOffered ? VIEW_SHORTCUTS : []),
  ...FLOOR_SHORTCUTS,
  ...CLIMB_SHORTCUTS,
  {
    id: "outliner",
    ...single("/"),
    name: "Search the scene",
    does: "Search the scene in the outliner",
    roles: ["dm", "player"],
    run: (env) => {
      const search = env.scope.get(outlinerSearchSlot);
      search.focusNext = true;
      env.ui.openPanel("outliner");
      for (const listener of search.listeners) listener();
    },
  },
  {
    id: "sidePanel",
    ...single("s"),
    name: "Side panel",
    does: "Hide or show the side panel",
    roles: ["dm", "player"],
    when: (env) => env.scope.get(sidePanelKeysSlot).toggle !== null,
    run: (env) => env.scope.get(sidePanelKeysSlot).toggle?.(),
  },
  {
    id: "otherPanel",
    ...single("o"),
    name: "Other panel",
    does: "Go to the other panel, with two in the side panel",
    roles: ["dm", "player"],
    when: (env) => env.scope.get(splitKeysSlot).other !== null,
    run: (env) => env.scope.get(splitKeysSlot).other?.(),
  },
  {
    // F is the DM's Fog, and Shift+F too, since a letter matches with Shift, so the letter is one no role has. A keydown is a user gesture, which the browser asks of a request.
    id: "fullscreen",
    ...single("w"),
    name: "Full screen",
    does: "Enter or leave full screen, where the browser can",
    roles: ["dm", "player"],
    when: () => fullscreenSupported(),
    run: () => void toggleFullscreen(),
  },
  {
    // M, the usual mute key, is the DM's Pin, and Shift+M too, since a letter matches with Shift. A keydown is a gesture, so unmuting unlocks the audio in the same press (docs/design/design-v1-volume.md 8).
    id: "mute",
    ...single("u"),
    name: "Mute",
    does: "Mute or unmute this device's sound",
    roles: ["dm", "player"],
    run: (env) => toggleMute(env.role),
  },
  {
    id: "sheet",
    ...single("?"),
    name: "Shortcuts",
    does: "Show these shortcuts",
    roles: ["dm", "player"],
    run: (env) => setShortcutSheet(env.scope, true),
  },
];

/**
 * The shortcuts a role has, for the sheet and the search. A part hidden on
 * this device takes its rows off (docs/design/design-v1-features.md 7), and
 * its keys do nothing (shortcutFor) while staying reserved (keyBindings.ts).
 */
export function shortcutsFor(role: "dm" | "player", choices?: FeatureChoices): Shortcut[] {
  return SHORTCUTS.filter((s) => s.roles.includes(role) && claimShown("shortcut", s.id, role, choices));
}

/** Whether a part hidden on this device takes any of the role's rows off the sheet, which the Keys section then says. */
export function rowsLeftOut(role: "dm" | "player", choices?: FeatureChoices): boolean {
  return (
    SHORTCUTS.some((s) => s.roles.includes(role) && !claimShown("shortcut", s.id, role, choices)) ||
    BEHAVIORS.some((b) => b.roles.includes(role) && (!claimShown("behavior", b.id, role, choices) || (b.surface !== undefined && !claimShown("surface", b.surface, role, choices))))
  );
}

/**
 * The keys of the rows a role has. A key this device gave a DM's row, such
 * as Fog on 3, does nothing for a player, so it takes nothing from a
 * player's rows, such as the HP digits.
 */
function roleKeys(role: "dm" | "player", keys: KeyMap): KeyMap {
  return Object.fromEntries(Object.entries(keys).filter(([id]) => SHORTCUTS.some((s) => s.id === id && s.roles.includes(role))));
}

/** Each rebindable shortcut's default key, by id. */
export const DEFAULT_KEYS: KeyMap = Object.fromEntries(SHORTCUTS.flatMap((s) => (s.key === undefined ? [] : [[s.id, s.key]])));

let inEffect: { changes: KeyChanges; keys: KeyMap } | null = null;

/** The keys this device's shortcuts have now: its changes over the defaults (state/keyBindings.ts keysInEffect). */
export function shortcutKeys(changes: KeyChanges = keyChanges()): KeyMap {
  if (inEffect?.changes !== changes) inEffect = { changes, keys: keysInEffect(DEFAULT_KEYS, changes) };
  return inEffect.keys;
}

/** The keys in effect, followed as the sheet changes one, so every place that writes a key writes the new one at once. */
export function useShortcutKeys(): KeyMap {
  return shortcutKeys(useKeyChanges());
}

/** How the sheet, a tooltip or a line of help writes a shortcut's key on this device: "F", or a fixed row's own words. */
export function keyText(id: string, keys: KeyMap = shortcutKeys()): string {
  const key = keys[id];
  if (key !== undefined) return keyLabel(key);
  const s = SHORTCUTS.find((x) => x.id === id);
  // A row whose keys follow this device's moves, as the digits that start an HP change do, reads them as the sheet writes them.
  const shown = s?.sheetKeys?.(keys).input;
  if (shown === undefined) return s?.keys ?? "";
  return shown === NO_KEY ? "" : shown;
}

/**
 * A control's key (D-261028-09): `text` as the sheet writes it, for the
 * control's tooltip ("Fog (F)") or its words ("Turn left (Q)"), and `aria`
 * for its `aria-keyshortcuts`, in that attribute's own key names. Every
 * control that does what a shortcut does takes its key from here, so none
 * writes a key of its own that could drift from the sheet.
 */
export type KeyHint = { text: string; aria: string };

/** The fixed rows' keys in `aria-keyshortcuts` names, one entry per key the sheet lists, so `part` can pick one. */
const FIXED_ARIA: Readonly<Record<string, readonly string[]>> = {
  undo: ["Control+Z Meta+Z"],
  search: ["Control+K Meta+K"],
  redo: ["Control+Shift+Z Meta+Shift+Z"],
  elevation: ["PageUp", "PageDown"],
  delete: ["Delete", "Backspace"],
};

/** A single key's `aria-keyshortcuts` name. The attribute joins keys with `+` and lists shortcuts with spaces, so those two have names. */
function ariaKey(key: string): string {
  if (key === "+") return "Plus";
  if (key === " ") return "Space";
  return keyLabel(key);
}

/**
 * The key of shortcut `id` for a control, or null where pressing it would
 * do nothing for this role or no key is set: a shortcut the role lacks, a
 * row the table does not hold now (the view's keys while Isometric is not
 * offered), or a key this device moved away (keyBindings.ts UNBOUND).
 * `part` picks one key of a fixed row that lists two, as Elevation's
 * Page Up for its Up 5 feet.
 */
export function keyHint(id: string, role: "dm" | "player", keys: KeyMap = shortcutKeys(), part?: number): KeyHint | null {
  const row = SHORTCUTS.find((s) => s.id === id);
  if (!row || !row.roles.includes(role)) return null;
  if (row.key !== undefined) {
    const key = keys[id];
    return key ? { text: keyLabel(key), aria: ariaKey(key) } : null;
  }
  const aria = FIXED_ARIA[id];
  if (!aria) return null;
  if (part === undefined) return { text: row.keys, aria: aria.join(" ") };
  const text = row.keys.split(", ")[part];
  const one = aria[part];
  return text !== undefined && one !== undefined ? { text, aria: one } : null;
}

/** What follows a control's name for its key, " (F)", or nothing without one: drawn after words that already name the action, hidden from screen readers, which hear `aria-keyshortcuts`. */
export function keySuffix(hint: KeyHint | null): string {
  return hint ? ` (${hint.text})` : "";
}

/** A control's name with its key, "Fog (F)", or the name alone without one. */
export function withKey(name: string, hint: KeyHint | null): string {
  return name + keySuffix(hint);
}

/**
 * keyHint for the controls on this page, following the sheet's changes, for
 * a component that draws several, such as the toolbar. None where no key
 * can be pressed: on a touch screen that has shown no keyboard
 * (lib/device.ts hasKeyboard), in "view as a player", which answers no key
 * but Escape, on a table display, which has no shortcuts, and outside a
 * room.
 */
export function useKeyHints(): (id: string, part?: number) => KeyHint | null {
  const keys = useShortcutKeys();
  const room = useRoomRoleIfAny();
  const preview = usePreview() !== null;
  const keyboard = useHasKeyboard();
  const role = room && !room.display && !preview && keyboard ? room.role : null;
  return (id, part) => (role ? keyHint(id, role, keys, part) : null);
}

/** lib/device.ts hasKeyboard, followed: a touch screen's first key shows every control's key at once, with nothing mounted again. */
function useHasKeyboard(): boolean {
  return useSyncExternalStore(subscribeKeyboard, hasKeyboard, hasKeyboard);
}

/**
 * The keys of a surface's own buttons: fixed rows of BEHAVIORS, which no
 * device moves, kept apart from the room's rebindable keys. Each lists its
 * `aria-keyshortcuts` names, one entry per key the sheet's row lists, so
 * `part` picks one. The handout viewer's are features/handouts/zoom.ts
 * viewerKey's, where `=` zooms in as `+` does.
 */
const SURFACE_ARIA: Readonly<Record<string, readonly string[]>> = {
  viewerZoom: ["Plus =", "-"],
  viewerReset: ["0"],
  setupUndo: ["Control+Z Meta+Z"],
  setupRedo: ["Control+Shift+Z Meta+Shift+Z"],
};

/** The key of a surface's fixed row for one of its buttons, as the sheet writes it: the handout viewer's "+" for Zoom in. Null for a row this table does not hold. */
export function surfaceKeyHint(id: string, part = 0): KeyHint | null {
  const text = BEHAVIORS.find((b) => b.id === id)?.input.split(", ")[part];
  const aria = SURFACE_ARIA[id]?.[part];
  return text !== undefined && aria !== undefined ? { text, aria } : null;
}

/** surfaceKeyHint on this device: none on a touch screen that has shown no keyboard. A surface's keys work for every role and in "view as a player". */
export function useSurfaceKeyHint(id: string, part?: number): KeyHint | null {
  return useHasKeyboard() ? surfaceKeyHint(id, part) : null;
}

/** keyHint for one control on this page (useKeyHints). */
export function useKeyHint(id: string, part?: number): KeyHint | null {
  return useKeyHints()(id, part);
}

// ------------------------------------------------------------ the rest of the sheet

/*
 * The sheet holds keys, and keys or a mouse button other than the left
 * one with a click, a drag or the wheel (the project owner, 2026-10-16). A
 * plain click, tap, drag or pinch is described with its feature in
 * FEATURES.md instead. Every change to a key or a key-plus-pointer
 * combination updates SHORTCUTS or BEHAVIORS here, and FEATURES.md's
 * Shortcuts tables, in the same change. A key that works only inside one
 * surface, such as a dialog or the handout viewer, goes in that surface's
 * section. shortcuts.test.ts fails when FEATURES.md and these tables
 * disagree.
 */

/**
 * Where a row applies: keys on a keyboard that SHORTCUTS does not hold
 * (Escape, or the keys inside one surface), a key or a button with the
 * mouse, or Android's Back button.
 */
export type BehaviorDevice = "keys" | "mouse" | "android" | "pointer";

/** The surfaces whose own keys get a section of the sheet, in the sheet's order. */
export const SURFACES = [
  "Search",
  "Toolbar",
  "Tool options",
  "Placing",
  "Side panel tabs",
  "Side panel width",
  "Two panels",
  "Outliner",
  "Handout viewer",
  "Token window",
  "Initiative",
  "Music",
  "Dice",
  "Roll requests",
  "Token and character fields",
  "Label, pin and light panes",
  "Doors",
  "Dialogs",
  "Images",
  "3D model preview",
  "Setup history",
] as const;

export type Surface = (typeof SURFACES)[number];

/**
 * One row the sheet lists beside SHORTCUTS. Only the words live here. The
 * behavior itself lives in the code each row cites, which is what to read
 * again when either changes.
 */
export type Behavior = {
  id: string;
  /** What you do, as the sheet and FEATURES.md write it: "Shift or Ctrl+click a token (Cmd on a Mac)". */
  input: string;
  /** What it does. */
  does: string;
  roles: readonly ("dm" | "player")[];
  /** Any condition beyond the role, in lowercase, as FEATURES.md writes it after the role: "with the Select tool". */
  when?: string;
  device: BehaviorDevice;
  /** A screen reader gesture: its words say tap whatever the pointer, so the sheet keeps them. */
  touch?: true;
  /** The surface it works in, which names its section. Left out, the map or the whole room. */
  surface?: Surface;
};

const EVERYONE = ["dm", "player"] as const;
const DM = ["dm"] as const;
const PLAYER = ["player"] as const;

/**
 * The isometric view's row beside its keys (docs/design/design-v1-isometric-view.md
 * 6.2: the standees' tap, in canvas/Stage.tsx and state/selection.ts), in
 * the table only once Isometric is offered, as VIEW_SHORTCUTS are.
 */
export const VIEW_BEHAVIORS: readonly Behavior[] = [{ id: "tapAgain", input: "Tap a standee again", does: "Pick the one behind it, in isometric", roles: EVERYONE, device: "pointer" }];

/** Every row beside the keys, in the order the sheet lists them. */
export const BEHAVIORS: readonly Behavior[] = [
  // The whole room: components/Tooltip.tsx, which takes the key first for a name focus shows, then components/Popover.tsx, then lib/escape.ts, pages/RoomChrome.tsx useEscape, state/selection.ts dismissal and barDismiss. The bar's open Conditions take it before the room does (canvas/TokenActionBar.tsx QuickConditions).
  {
    id: "escape",
    input: "Escape",
    does: "Put away the name that keyboard focus shows beside a button first. Then close a field's open step, such as an amount. The question under a raised Max HP is such a step wherever focus is, except in a text field. Then close an open pop-up, dialog or a sheet over the whole screen, then a panel's sheet unless you are typing in it, then a map pane, then stop placing (Add token and a waiting pin go back to Select). In a field, leave it: a change that saves on leaving is thrown away, and an amount not yet applied, such as HP change, stays typed. Then close the token's action bar, else let go of the selection and end Multi-select. With focus in the bar's Conditions, close them first, back on their button. While the token's panel shows one token, the bar closes and keeps it. While the panel is open, a group whose bar is hidden stays until Done. A stopped walk's note closes with the first Escape no other layer used, or with the one that lets go of the selection. In View as the party, the TV or a player, Escape leaves the preview, after it closes the TV's open menu",
    roles: EVERYONE,
    device: "keys",
  },
  // lib/backClose.ts. Only Android has the button.
  { id: "back", input: "Back button", does: "Put away a question that waits for an answer first, such as whether to delete a token. Then close what opened last, such as a pop-up, a sheet, a dialog, a handout or the action bar", roles: EVERYONE, device: "android" },
  // A paste no image entry took: features/images/pasteRouter.ts, and the offer in features/images/RoomPaste.tsx. The app hears the paste, never the key, so it is not rebound.
  {
    id: "roomPaste",
    input: "Ctrl+V (Cmd+V on a Mac)",
    does: "Use a copied image as a new scene, the selected token's picture, a stamp or a handout",
    roles: DM,
    when: "with nothing open that takes it",
    device: "keys",
  },

  // The map with a key or another button: canvas/Stage.tsx, canvas/TokenNode.tsx, state/selection.ts addsToSelection.
  {
    id: "selectAdd",
    input: "Shift or Ctrl+click a token (Cmd on a Mac)",
    does: "Add it to the selection, or take it out, as Multi-select does",
    roles: EVERYONE,
    when: "with the Select tool",
    device: "mouse",
  },
  {
    id: "box",
    input: "Shift or Ctrl+drag on empty map (Cmd on a Mac)",
    does: "Draw a box that adds the tokens in it to the selection",
    roles: EVERYONE,
    when: "with the Select tool",
    device: "mouse",
  },
  // Stage.tsx interaction.menu, which no tool takes over.
  {
    id: "selectMenu",
    input: "Right-click a token",
    does: "Select it alone, whatever the tool. With the Select tool its action bar opens too",
    roles: EVERYONE,
    when: "with Multi-select off",
    device: "mouse",
  },
  // Snap off for a drag (docs/design/design-v1-snap-off.md 4): canvas/Stage.tsx reads Alt on every pointer move and at the drop, features/movement/free.ts.
  {
    id: "altDrag",
    input: "Alt+drag a token (Option on a Mac)",
    does: "Place it between squares, where you drop it",
    roles: EVERYONE,
    when: "on a square scene, on a token you may move",
    device: "mouse",
  },
  { id: "buttonPan", input: "Drag with the right or middle button", does: "Move the map", roles: EVERYONE, when: "with any tool", device: "mouse" },
  // pages/mapFocus.ts spaceMovesMap.
  { id: "spacePan", input: "Space+drag", does: "Move the map", roles: EVERYONE, when: "with any tool, while nothing has focus, or the map, the room's name or an alert card does", device: "mouse" },
  // lib/camera.ts wheelZoomFactor: a trackpad's pinch arrives as the wheel with Ctrl.
  {
    id: "ctrlWheel",
    input: "Ctrl+wheel, or a pinch on a trackpad",
    does: "Zoom in or out at the pointer, faster than the wheel alone",
    roles: EVERYONE,
    when: "with any tool",
    device: "mouse",
  },
  // features/handouts/HandoutViewer.tsx's own wheel listener, which also keeps the browser from zooming the page. A surface lists only keys, so this row is the room's.
  {
    id: "viewerCtrlWheel",
    input: "Ctrl+wheel, or a pinch on a trackpad",
    does: "Zoom the picture or the pages in or out at the pointer, down to a whole page",
    roles: EVERYONE,
    when: "in the handout viewer",
    device: "mouse",
  },

  // Dragging attached tokens, with a mouse or a finger alike (docs/design/design-v1-attach.md 4.2 and 4.6): canvas/Stage.tsx and features/attach/groups.ts dragLead, dragNamed.
  {
    id: "dragHolder",
    input: "Drag a token that carries others",
    does: "Move it with what it carries, and what those carry. A press in its middle takes it, even on a small token it carries or one that token carries",
    roles: EVERYONE,
    when: "with the Select tool",
    device: "pointer",
  },
  {
    id: "dragRider",
    input: "Drag the rider of a controlled mount",
    does: "Move the mount, the rider riding. So does a drag of a rider that covers its whole mount",
    roles: EVERYONE,
    when: "with the Select tool",
    device: "pointer",
  },
  {
    id: "dragCarried",
    input: "Drag any other carried token",
    does: "Move it alone, from nearer its holder's edge than its middle. Dropped on its holder, or within 5 ft of the creature dragging it, it stays attached, and anywhere else it comes loose",
    roles: EVERYONE,
    when: "with the Select tool",
    device: "pointer",
  },
  // The token bar's one-drag toggle (docs/design/design-v1-snap-off.md 4): canvas/TokenActionBar.tsx and the placeFreelySlot in state/store.ts.
  { id: "placeFreely", input: "Place freely once, then drag the token", does: "The same, for one drag", roles: EVERYONE, when: "from the token's bar, on a square scene", device: "pointer" },
  ...(isoOffered ? VIEW_BEHAVIORS : []),

  // A roll button's one-roll options (docs/design/design-v1-roll-mode-menu.md 3): features/dice/useRollModeMenu.tsx and rollPress.ts. The keys are each surface's own, below.
  {
    id: "rollOptionsRight",
    input: "Right-click a roll button",
    does: "Open its one-roll options, such as Advantage or Secret, without rolling. Right-click it again to close them",
    roles: EVERYONE,
    device: "mouse",
  },
  // The side panel's edge (docs/design/design-v1-panel-size.md 4.1): pages/PanelEdge.tsx and pages/panelWidth.ts resetWrite.
  { id: "panelEdgeDouble", input: "Double-click the side panel's edge", does: "Put it back to its default width", roles: EVERYONE, device: "mouse" },
  { id: "rollOptionsHold", input: "Touch and hold a roll button", does: "Open its one-roll options after half a second, without rolling. Tap a choice to roll once that way", roles: EVERYONE, device: "pointer" },
  { id: "rollOptionsReader", input: "Double-tap and hold a roll button with a screen reader", does: "Open its one-roll options. A plain double-tap still rolls", roles: EVERYONE, device: "pointer", touch: true },
  // A stat block's ability boxes and the rolls they open (docs/design/design-v1-stat-block-rolls.md 3.3 and 5.1): features/dice/useAbilityMenu.tsx. Their keys are under Token and character fields.
  {
    id: "abilityBoxOpen",
    input: "Tap, hold or right-click an ability box in a stat block",
    does: "Open its rolls: the check, the save, its skills, and Initiative under Dexterity. Tap one to roll it",
    roles: EVERYONE,
    when: "where you may roll for the creature",
    device: "pointer",
  },
  {
    id: "abilityRollHold",
    input: "Touch and hold or right-click a roll in an ability's rolls",
    does: "Show its one-roll options in their place, without rolling",
    roles: EVERYONE,
    when: "in an ability's rolls",
    device: "pointer",
  },
  // Generated dungeons' room edits and Add a wing (docs/design: dungeon generator phase 3, 4.1 and 3.1): dungeon/Preview.tsx and builder/wingGhost.ts ghostRoomAt for a room, builder/wingPick.ts withWingMode for the area and the join.
  { id: "roomEdits", input: "Tap a room in the preview or the wing's ghost", does: "Open its edits", roles: DM, when: "in Generate a dungeon, or in Add a wing with Edit rooms on", device: "pointer" },
  { id: "wingArea", input: "Drag in Add a wing", does: "Set the wing's area", roles: DM, when: "in the Map builder", device: "pointer" },
  { id: "wingJoin", input: "Tap a wall in Add a wing", does: "Set where the wing joins", roles: DM, when: "in the Map builder", device: "pointer" },
  { id: "linkMove", input: "Drag an end of stairs, a ladder or an opening", does: "Move that floor's end, or both ends of an opening", roles: DM, when: "in Between floors, in the Map builder", device: "pointer" },
  { id: "linkResize", input: "Drag the handle at an open end's corner", does: "Resize the pair", roles: DM, when: "in Between floors, in the Map builder", device: "pointer" },
  // The fight's cards have no surface of their own: features/encounter/CardRoll.tsx for concentration, save-ends and death-save cards.
  {
    id: "cardRollOptions",
    input: "ContextMenu, Shift+F10",
    does: "Open the roll's one-roll options, the first choice focused. Enter and Space still roll as before",
    roles: EVERYONE,
    when: "on a fight card's focused Roll",
    device: "keys",
  },
  { id: "cardRollOptionsKeys", input: "Up, Down, Home, End", does: "Move through the choices. Enter or Space rolls once that way, Escape closes them back on the roll button, and Tab closes them and moves on", roles: EVERYONE, when: "in a fight card's roll options", device: "keys" },

  // The toolbar: state/shortcuts.ts toolShortcut, components/Menu.tsx in Setup and the tool menu (pages/Room.tsx Toolbar).
  // Keys are drawn whole on one line in the sheet, so a row's key stays short and its condition goes in `when`.
  {
    id: "toolKeyShow",
    input: "The tool's key",
    does: "Show its hidden options and go to its next main choice, such as Area's next shape. With Shift on a letter key, the one before. It never hides them",
    roles: EVERYONE,
    when: "for the tool in use",
    device: "keys",
    surface: "Toolbar",
  },
  {
    id: "toolMenuKeys",
    input: "Arrow keys, Home, End",
    does: "Move to a tool, as a letter does to one whose name starts with it. Enter or Space picks it, or on the tool in use hides or shows its options. Escape closes the menu, and Tab closes it and moves on",
    roles: EVERYONE,
    when: "in Setup or the tool menu",
    device: "keys",
    surface: "Toolbar",
  },
  {
    id: "toolPairMenuKeys",
    input: "Down or Up",
    does: "Open every tool, with focus on the tool in use",
    roles: EVERYONE,
    when: "on the tool beside Select, where only two tools show",
    device: "keys",
    surface: "Toolbar",
  },

  // A tool's options row and its pop-ups: components/Popover.tsx, features/measure/controls.tsx ValueChip and PickCloses.
  {
    id: "optionsOpenKey",
    input: "Enter, Space",
    does: "Open its pop-up with the keyboard in it",
    roles: EVERYONE,
    when: "on a button that shows a value, or on More options",
    device: "keys",
    surface: "Tool options",
  },
  {
    id: "optionsChoiceKeys",
    input: "Arrow keys",
    does: "Change the choice and keep the pop-up open. Enter or Space picks it and closes the pop-up",
    roles: EVERYONE,
    when: "in a pop-up's choice",
    device: "keys",
    surface: "Tool options",
  },

  // The placement marker: features/placing/PlaceMarker.tsx, and the nudge row above while its focus is elsewhere.
  {
    id: "placingArrows",
    input: "Arrow keys",
    does: "Move the marker one square, or one hex on a hex scene, 5 with Shift. Hold to keep moving. The first press shows it in the middle of the map in view",
    roles: DM,
    when: "while Add token or the Pin tool places something",
    device: "keys",
    surface: "Placing",
  },
  { id: "placingEnter", input: "Enter", does: "Place what the marker shows, there", roles: DM, when: "with the marker focused", device: "keys", surface: "Placing" },

  // The side panel's tabs and More's list: pages/SideTabs.tsx, pages/tabFit.ts, components/Menu.tsx and menuKeys.ts, components/Popover.tsx, lib/a11y.ts tabKeyIndex.
  {
    id: "tabsSide",
    input: "Left, Right",
    does: "Switch to the tab beside it, wrapping around at the ends. On More, or on the panel open below, stop there and switch nothing",
    roles: EVERYONE,
    device: "keys",
    surface: "Side panel tabs",
  },
  { id: "tabsEnds", input: "Home, End", does: "Go to the first tab, or to More, the last, switching as Left and Right do", roles: EVERYONE, device: "keys", surface: "Side panel tabs" },
  { id: "tabsMoreKeys", input: "Enter, Space, Down, Up on More", does: "Open the list, at the open panel or the first, or with Up the last", roles: EVERYONE, device: "keys", surface: "Side panel tabs" },
  { id: "tabsListMove", input: "Up, Down, Home, End in the list", does: "Move through it, wrapping around at the ends", roles: EVERYONE, device: "keys", surface: "Side panel tabs" },
  { id: "tabsListType", input: "Letters in the list", does: "Go to the next panel whose name starts with them", roles: EVERYONE, device: "keys", surface: "Side panel tabs" },
  {
    id: "tabsListPick",
    input: "Enter, Space in the list",
    does: "Open the panel, or turn Two panels on or off, and close the list. More then shows the panel's name",
    roles: EVERYONE,
    device: "keys",
    surface: "Side panel tabs",
  },
  {
    id: "tabsListLeave",
    input: "Tab, Shift+Tab in the list",
    does: "Close it. Tab goes on to the next control, Shift+Tab back to More",
    roles: EVERYONE,
    device: "keys",
    surface: "Side panel tabs",
  },
  { id: "tabsListEscape", input: "Escape in the list", does: "Close it, back to More", roles: EVERYONE, device: "keys", surface: "Side panel tabs" },

  // The side panel's width from its edge: pages/PanelEdge.tsx, pages/panelWidth.ts edgeKey, keyWrite and resetWrite.
  { id: "panelEdgeKeys", input: "Left, Right", does: "Widen or narrow the side panel 8 px, or 64 px with Shift", roles: EVERYONE, when: "with its edge focused", device: "keys", surface: "Side panel width" },
  { id: "panelEdgeEnds", input: "Home, End", does: "Make it its default width, or its widest", roles: EVERYONE, when: "with its edge focused", device: "keys", surface: "Side panel width" },
  { id: "panelEdgeEscape", input: "Escape", does: "Put the edge back where it was", roles: EVERYONE, when: "while you drag it", device: "keys", surface: "Side panel width" },

  // Two panels in the side panel: pages/SplitBar.tsx, pages/splitPanes.ts gripStep, components/Menu.tsx and menuKeys.ts for its list.
  { id: "splitGripKeys", input: "Up, Down", does: "Move the bar 8 px, or 64 px with Shift", roles: EVERYONE, when: "with its grip focused", device: "keys", surface: "Two panels" },
  { id: "splitDragEscape", input: "Escape", does: "Put the bar back where it was", roles: EVERYONE, when: "while you drag it", device: "keys", surface: "Two panels" },
  {
    id: "splitNameKeys",
    input: "Enter, Space, Down, Up on the bottom panel's name",
    does: "Open its list of panels, at the one open or the first, or with Up the last. The list takes More's list keys",
    roles: EVERYONE,
    device: "keys",
    surface: "Two panels",
  },

  // The outliner's tree: features/outliner/OutlinerPanel.tsx WindowedList and treeTarget. The arrows are the tree's own, so no token moves (NAVIGATES).
  { id: "outlinerMove", input: "Up, Down, Home, End", does: "Move to the line above or below, or to the first or last line", roles: EVERYONE, device: "keys", surface: "Outliner" },
  { id: "outlinerRight", input: "Right", does: "Open a folded group, or from an open group go to its first line", roles: EVERYONE, device: "keys", surface: "Outliner" },
  { id: "outlinerLeft", input: "Left", does: "Go from a line to its group, or fold an open group", roles: EVERYONE, device: "keys", surface: "Outliner" },
  { id: "outlinerPick", input: "Enter, Space", does: "Fold or open a group, or show a line's item on the map and pick it", roles: EVERYONE, device: "keys", surface: "Outliner" },

  // The handout viewer: features/handouts/HandoutViewer.tsx, zoom.ts viewerKey.
  { id: "viewerZoom", input: "+, -", does: "Zoom in, zoom out", roles: EVERYONE, device: "keys", surface: "Handout viewer" },
  { id: "viewerReset", input: "0", does: "Reset the zoom", roles: EVERYONE, device: "keys", surface: "Handout viewer" },
  {
    id: "viewerArrows",
    input: "Arrow keys",
    does: "Move the zoomed picture, or a handout's pages",
    roles: EVERYONE,
    when: "while it is larger than the viewer",
    device: "keys",
    surface: "Handout viewer",
  },
  {
    id: "viewerScreen",
    input: "Page Down, Page Up",
    does: "Scroll down or up about a screen",
    roles: EVERYONE,
    when: "on a handout of pages taller than the viewer",
    device: "keys",
    surface: "Handout viewer",
  },
  {
    id: "viewerSpace",
    input: "Space, Shift+Space",
    does: "Scroll down or up about a screen, as Page Down and Page Up do",
    roles: EVERYONE,
    when: "on a handout of pages taller than the viewer, with focus on the viewer rather than a button",
    device: "keys",
    surface: "Handout viewer",
  },
  {
    id: "viewerEnds",
    input: "Home, End",
    does: "Go to the top of the first page or the end of the last",
    roles: EVERYONE,
    when: "on a handout of pages taller than the viewer",
    device: "keys",
    surface: "Handout viewer",
  },

  // The token window, the action bar where it docks: canvas/TokenActionBar.tsx BarFrame.
  { id: "barEscape", input: "Escape", does: "Put it back where it was", roles: EVERYONE, when: "while you drag its header or resize it", device: "keys", surface: "Token window" },
  { id: "windowMoveKeys", input: "Arrow keys", does: "Move it 8 px, or 64 px with Shift", roles: EVERYONE, when: "with its grip focused", device: "keys", surface: "Token window" },
  { id: "windowResizeKeys", input: "Arrow keys", does: "Resize it 8 px, or 64 px with Shift", roles: EVERYONE, when: "with its corner handle focused, on a computer", device: "keys", surface: "Token window" },

  // The initiative tracker: features/encounter/Row.tsx, ValueEntry.tsx.
  { id: "initEnter", input: "Enter", does: "Save the Initiative you typed", roles: EVERYONE, when: "in a row's Initiative box", device: "keys", surface: "Initiative" },
  { id: "initEscape", input: "Escape", does: "Drop the Initiative you typed and go back to its box", roles: EVERYONE, when: "in a row's Initiative box", device: "keys", surface: "Initiative" },
  {
    id: "initSeveral",
    input: "Enter",
    does: "Go to the next box, and save after the last",
    roles: DM,
    when: "while typing several values",
    device: "keys",
    surface: "Initiative",
  },
  // A roll's one-roll options in the tracker: features/encounter/Row.tsx and AutoInitiative.tsx.
  {
    id: "initRollOptions",
    input: "ContextMenu, Shift+F10",
    does: "Open the roll's one-roll options, the first choice focused. Enter and Space still roll as before",
    roles: EVERYONE,
    when: "on a focused Roll or Auto Initiative",
    device: "keys",
    surface: "Initiative",
  },
  {
    id: "initRollOptionsKeys",
    input: "Up, Down, Home, End",
    does: "Move through the choices. Enter or Space rolls once that way, Escape closes them back on the roll button, and Tab closes them and moves on",
    roles: EVERYONE,
    when: "in roll options",
    device: "keys",
    surface: "Initiative",
  },

  // The track handles in Up next (the Sound panel) and the playlist maker's pop-up: features/sound/music/UpNext.tsx, Maker.tsx and parts.tsx (docs/design/design-v1-music-player.md 4.3, 5).
  { id: "musicMove", input: "Up, Down", does: "Move the track one place", roles: DM, when: "on a track's handle in Up next or the playlist maker", device: "keys", surface: "Music" },
  { id: "musicEnds", input: "Home, End", does: "Move the track to the first or the last place", roles: DM, when: "on a track's handle in Up next or the playlist maker", device: "keys", surface: "Music" },
  { id: "musicDragEscape", input: "Escape", does: "Put the track back", roles: DM, when: "while dragging a track", device: "keys", surface: "Music" },

  // The Dice panel's formula field: features/dice/Roller.tsx. The field's own keys, so the room's shortcuts stand aside there.
  { id: "diceEnter", input: "Enter", does: "Roll what the field holds", roles: EVERYONE, when: "in the Dice panel's formula field", device: "keys", surface: "Dice" },
  {
    id: "diceHistory",
    input: "Up, Down",
    does: "Go back through the formulas this device rolled, newest first, or forward again to what was being typed",
    roles: EVERYONE,
    when: "in the formula field",
    device: "keys",
    surface: "Dice",
  },
  // A throw of your own dice: features/dice/throw/store.ts, through the capture-phase listeners of each rolling surface, DicePanel.tsx and a stat block's panel (BlockHeader.tsx, docs/design/design-v1-roll-animation.md 3.5, docs/design/design-v1-token-roll-header.md 4.3). A tap is listed with the key, as the two do the same.
  {
    id: "diceThrowEnd",
    input: "Any tap or key",
    does: "Show the result at once, then do its own job",
    roles: EVERYONE,
    when: "in the Dice panel or a stat block's panel while your dice are in the air",
    device: "keys",
    surface: "Dice",
  },
  // The group save's damage field: features/dice/groupSave/GroupSave.tsx (docs/design/design-v1-roll-options.md 14).
  { id: "groupDamageEnter", input: "Enter", does: "Roll the parts, or take the typed numbers", roles: DM, when: "in the group save's damage field", device: "keys", surface: "Dice" },
  // A player's creature tabs: features/dice/RollOptions.tsx CreatureTabs, lib/a11y.ts tabKeyIndex (docs/design/design-v1-dice-pass.md 6.6).
  { id: "diceTabs", input: "Left, Right, Home, End", does: "Pick another creature to roll for", roles: EVERYONE, when: "in the Dice panel's creature tabs", device: "keys", surface: "Dice" },
  // A roll button's one-roll options: features/dice/useRollModeMenu.tsx, components/Menu.tsx and menuKeys.ts for its list (docs/design/design-v1-roll-mode-menu.md 3.3).
  {
    id: "diceRollOptions",
    input: "ContextMenu, Shift+F10",
    does: "Open the roll's one-roll options, the first choice focused. Enter and Space still roll as before",
    roles: EVERYONE,
    when: "on a focused roll button",
    device: "keys",
    surface: "Dice",
  },
  {
    id: "diceRollOptionsKeys",
    input: "Up, Down, Home, End",
    does: "Move through the choices. Enter or Space rolls once that way, Escape closes them back on the roll button, and Tab closes them and moves on",
    roles: EVERYONE,
    when: "in roll options",
    device: "keys",
    surface: "Dice",
  },

  // Request a roll's fields: features/rolls/RequestSheet.tsx, one form whose submit is Send (docs/design/design-v1-roll-request.md 8).
  { id: "rollAskEnter", input: "Enter", does: "Send the request", roles: DM, when: "in Request a roll's DC or note field", device: "keys", surface: "Roll requests" },
  // The player's roll card: features/rolls/PlayerRolls.tsx. Send always took Enter in the field for the player's own dice, and the sheet now lists it.
  { id: "rollCardSend", input: "Enter", does: "Send the total you typed", roles: PLAYER, when: "in a roll card's Own dice field", device: "keys", surface: "Roll requests" },
  { id: "rollCardRoll", input: "Enter", does: "Roll, with the bonus and extra dice you typed", roles: PLAYER, when: "in a roll card's Your bonus or Extra bonus field", device: "keys", surface: "Roll requests" },
  // A request's Roll, the player's card and the DM's waiting row: features/rolls/PlayerRolls.tsx and DmDesk.tsx.
  {
    id: "rollCardRollOptions",
    input: "ContextMenu, Shift+F10",
    does: "Open the roll's one-roll options, the first choice focused. Enter and Space still roll as before",
    roles: EVERYONE,
    when: "on a request's focused Roll",
    device: "keys",
    surface: "Roll requests",
  },
  {
    id: "rollCardRollOptionsKeys",
    input: "Up, Down, Home, End",
    does: "Move through the choices. Enter or Space rolls once that way, Escape closes them back on the roll button, and Tab closes them and moves on",
    roles: EVERYONE,
    when: "in roll options",
    device: "keys",
    surface: "Roll requests",
  },

  // The token's and characters' one-line fields: features/tokens/ui.tsx TextField and NumberField.
  { id: "fieldEnter", input: "Enter", does: "Save the field and leave it", roles: EVERYONE, when: "in a one-line field", device: "keys", surface: "Token and character fields" },
  { id: "fieldEscape", input: "Escape", does: "Drop what you typed and leave the field", roles: EVERYONE, when: "in a text field that saves when you leave it, such as a note, a name or a number", device: "keys", surface: "Token and character fields" },
  // A stat block's ability boxes and their rolls: features/dice/useAbilityMenu.tsx, with the shared Menu's keys (components/Menu.tsx).
  {
    id: "abilityBoxKeys",
    input: "Enter, Space, Down, ContextMenu, Shift+F10",
    does: "Open its rolls, the first one focused",
    roles: EVERYONE,
    when: "on a focused ability box",
    device: "keys",
    surface: "Token and character fields",
  },
  { id: "abilityBoxKeyUp", input: "Up", does: "Open its rolls, the last one focused", roles: EVERYONE, when: "on a focused ability box", device: "keys", surface: "Token and character fields" },
  {
    id: "abilityRollOptions",
    input: "ContextMenu, Shift+F10",
    does: "Show its one-roll options, the first choice focused. Enter and Space still roll as before",
    roles: EVERYONE,
    when: "on a roll in an ability's rolls",
    device: "keys",
    surface: "Token and character fields",
  },
  {
    id: "abilityRollsEscape",
    input: "Escape",
    does: "From a roll's options, go back to the ability's rolls. From the rolls, close them back on the box",
    roles: EVERYONE,
    when: "in an ability's rolls",
    device: "keys",
    surface: "Token and character fields",
  },
  {
    id: "abilityRollsKeys",
    input: "Up, Down, Home, End",
    does: "Move through the rolls or the choices",
    roles: EVERYONE,
    when: "in an ability's rolls",
    device: "keys",
    surface: "Token and character fields",
  },
  // HP's Death Save Roll, in the token's bar and panel and the character sheet: features/tokens/HpSection.tsx.
  {
    id: "fieldRollOptions",
    input: "ContextMenu, Shift+F10",
    does: "Open the roll's one-roll options, the first choice focused. Enter and Space still roll as before",
    roles: EVERYONE,
    when: "on a focused Death Save Roll in HP",
    device: "keys",
    surface: "Token and character fields",
  },
  {
    id: "fieldRollOptionsKeys",
    input: "Up, Down, Home, End",
    does: "Move through the choices. Enter or Space rolls once that way, Escape closes them back on the roll button, and Tab closes them and moves on",
    roles: EVERYONE,
    when: "in roll options",
    device: "keys",
    surface: "Token and character fields",
  },

  // The map panes: features/builder/LabelPane.tsx, features/pins/PinPane.tsx, features/lights/LightPane.tsx.
  { id: "paneEnter", input: "Enter", does: "Finish the text, as Done does, or save a light's name", roles: DM, device: "keys", surface: "Label, pin and light panes" },
  { id: "paneEscape", input: "Escape", does: "Close the pane", roles: DM, device: "keys", surface: "Label, pin and light panes" },

  // features/doors/DoorPill.tsx.
  { id: "doorEscape", input: "Escape", does: "Close the door's pop-up", roles: EVERYONE, device: "keys", surface: "Doors" },

  // Every dialog: components/Dialog.tsx, lib/modalDialog.ts, features/journal/JournalEditor.tsx, features/monsters/MonsterEditor.tsx.
  { id: "dialogEscape", input: "Escape", does: "Close it. A journal page or a monster with unsaved changes asks first", roles: EVERYONE, device: "keys", surface: "Dialogs" },
  { id: "dialogTab", input: "Tab, Shift+Tab", does: "Move through its controls without leaving it", roles: EVERYONE, device: "keys", surface: "Dialogs" },
  // features/dungeon/PresetSlider.tsx (D-261102-839).
  { id: "dungeonMarks", input: "Page Up, Page Down", does: "In Generate a dungeon, move Heights, Traps, Secret doors or Lit rooms to its next or previous mark", roles: DM, device: "keys", surface: "Dialogs" },

  { id: "setupUndo", input: "Ctrl+Z (Cmd+Z on a Mac)", does: "Undo the next setup step", roles: DM, device: "keys", surface: "Setup history" },
  { id: "setupRedo", input: "Ctrl+Shift+Z (Cmd+Shift+Z on a Mac)", does: "Redo the next setup step", roles: DM, device: "keys", surface: "Setup history" },
  { id: "setupEscape", input: "Escape", does: "Close the sheet and return focus to its opener", roles: DM, device: "keys", surface: "Setup history" },
  { id: "historyDoubleClick", input: "Double-tap Undo or Redo", does: "Take back or restore one step. A second tap in the same double-click sequence never takes the following step", roles: EVERYONE, device: "pointer" },
  // A panel shown as a sheet: lib/backSwipe.ts, from components/Sheet.tsx.
  {
    id: "panelSwipeBack",
    input: "Swipe right in a panel",
    does: "Go back, as the panel's Back does: to the list of panels, or from a page inside a panel, such as Members, to the panel. Not from something that can still scroll left or drags sideways itself, or from the screen's left edge",
    roles: EVERYONE,
    when: "where panels open as sheets, as on a phone",
    device: "pointer",
  },
  // Every box that holds a number, by its markup: lib/numberEntry.ts. HP change is the one that keeps its caret (features/tokens/HpSection.tsx).
  {
    id: "numberBox",
    input: "Tap a number box",
    does: "Select its number, so typing replaces it. A second tap places the caret. HP change keeps an amount left half typed",
    roles: EVERYONE,
    device: "pointer",
  },

  // Every image entry: features/images/pasteRouter.ts, which picks the one a paste lands in (docs/design/design-v1-paste.md 1.3).
  {
    id: "pickerPaste",
    input: "Ctrl+V (Cmd+V on a Mac)",
    does: "Paste a copied image there. Choose an image also takes an https link",
    roles: EVERYONE,
    device: "keys",
    surface: "Images",
  },

  // The 3D model sheet's preview: features/models/ModelPreview.tsx onKey (docs/design/design-v1-token-models.md 7, D-261127-386).
  { id: "modelPreviewTurn", input: "Left, Right", does: "Turn the model a view left or right, 45 degrees", roles: EVERYONE, when: "with the preview focused", device: "keys", surface: "3D model preview" },

  // The room search: features/search/SearchSheet.tsx, its field's own keys (docs/design/design-v1-qol.md 5, Keys). Its field keeps Home, End, Left and Right.
  { id: "searchMove", input: "Up, Down", does: "Move through the results", roles: EVERYONE, device: "keys", surface: "Search" },
  { id: "searchGo", input: "Enter", does: "Go there, or do it", roles: EVERYONE, device: "keys", surface: "Search" },
  { id: "searchGoOnly", input: "Shift+Enter", does: "Only go there", roles: EVERYONE, device: "keys", surface: "Search" },
  { id: "searchClose", input: "Escape, Ctrl+K", does: "Close it, back where you were", roles: EVERYONE, device: "keys", surface: "Search" },
];

/**
 * One row of the sheet, from either table. `keys` writes the input as keys
 * on a keyboard. `rebind` marks a key this device may change, and says
 * whether it differs from its default.
 */
export type SheetRow = { id: string; input: string; does: string; when?: string; keys: boolean; rebind?: { name: string; changed: boolean } };

export type SheetSection = { title: string; intro?: string; rows: SheetRow[] };

/** What the device has that decides which rows show: a mouse or trackpad, and Android's Back button. */
export type SheetDevice = { mouse: boolean; android: boolean };

/** The heading of the mouse rows' section. */
export const MOUSE_SECTION = "Mouse with keys";

/** The heading of the rows a plain drag gives on every device, a mouse's or a finger's. */
export const POINTER_SECTION = "Mouse and touch";

/** The sheet's Keys intro, which FEATURES.md repeats. */
export const KEYS_INTRO = "On any device with a keyboard. They do nothing while you type in a field or a dialog is open. On a Mac, Cmd works where Ctrl is written.";

/** A line under a surface's heading, where its rows do not say where it is. */
const POINTER_INTRO = "On any device. A token that carries others, such as a rider's mount or a holder of a torch, drags as a group.";

const SURFACE_INTRO: Partial<Record<Surface, string>> = {
  "Setup history": "While this sheet has focus, outside text fields. Separate key presses wait for the next step. Held keys do not repeat.",
  Toolbar: "Each tool key picks its tool, also one behind Setup or the tool menu.",
  "Tool options": "A tool's options row, its More options and the pop-ups its buttons open.",
  "Side panel tabs":
    "On a screen 900 px or wider, with a tab or More's list focused. There, and on a focused choice or slider, the arrow and Page keys never move a token, and in the list a letter goes to a panel instead of running a shortcut.",
  "Side panel width": "On a screen 900 px or wider. With the edge focused, the arrow keys resize the panel and never move a token.",
  "Two panels": "On a screen 900 px or wider, with two panels in the side panel. With the bar's grip focused, the arrow keys move the bar and never move a token.",
  Outliner: "With focus on a line of the Outliner's tree. The arrow keys move along the lines and never move a token.",
  "Handout viewer": "A handout the DM shows, a picture or a PDF opened from the Library, or the dungeon Look closer shows.",
  "Token window": "Where the action bar opens as a window: on a screen 600 px or wider, or a phone on its side. With its grip or corner handle focused, the arrow keys move or resize it and never move a token.",
  "Images":
    "Choose an image, the stamp picker, New scene's Map image, Show a handout, and a scene's Map image or Add a phase with focus there. In a text field, only a copied image with no text.",
  "3D model preview": "The preview in a picture's 3D model sheet, which the 3D model button beside the picture opens.",
};

/** What the sheet writes for a row whose default key another row's change took (keyBindings.ts UNBOUND). */
export const NO_KEY = "No key";

/** "a", "a and b", "a, b and c". */
function listWords(parts: readonly string[]): string {
  return parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

function keyRow(s: Shortcut, keys: KeyMap): SheetRow {
  if (s.key === undefined) {
    if (!s.sheetKeys) return { id: s.id, input: s.keys, does: s.does, keys: true };
    const shown = s.sheetKeys(keys);
    return { id: s.id, input: shown.input, does: s.does, ...(shown.note ? { when: shown.note } : {}), keys: shown.input !== NO_KEY };
  }
  const key = keys[s.id] ?? s.key;
  const rebind = { name: s.name, changed: key !== s.key };
  return key === UNBOUND ? { id: s.id, input: NO_KEY, does: s.does, keys: false, rebind } : { id: s.id, input: keyLabel(key), does: s.does, keys: true, rebind };
}

/** The sheet reads Click for a mouse where its rows say Tap: they hold fixed words and no names. */
function sheetRow(b: Behavior): SheetRow {
  const words = (text: string) => (b.touch ? text : pointerWords(text));
  return { id: b.id, input: words(b.input), does: words(b.does), ...(b.when ? { when: b.when } : {}), keys: b.device === "keys" };
}

/**
 * The sheet's sections for a role on a device, in order: Keys, the mouse
 * with keys where there is a mouse or trackpad, the drags every device
 * has, Android's Back button on Android, then each surface's keys. A section with no row for the role
 * and the device is left out. Each key is the one in effect on this device.
 */
export function sheetSections(role: "dm" | "player", device: SheetDevice, keys: KeyMap = shortcutKeys(), choices?: FeatureChoices): SheetSection[] {
  // A part hidden on this device takes its rows and its surfaces' sections off (docs/design/design-v1-features.md 7).
  const mine = BEHAVIORS.filter((b) => b.roles.includes(role) && claimShown("behavior", b.id, role, choices) && (b.surface === undefined || claimShown("surface", b.surface, role, choices)));
  const room = mine.filter((b) => b.surface === undefined);
  const sections: SheetSection[] = [
    {
      title: "Keys",
      intro: KEYS_INTRO,
      rows: [...shortcutsFor(role, choices).map((s) => keyRow(s, roleKeys(role, keys))), ...room.filter((b) => b.device === "keys").map(sheetRow)],
    },
    { title: MOUSE_SECTION, rows: device.mouse ? room.filter((b) => b.device === "mouse").map(sheetRow) : [] },
    { title: POINTER_SECTION, intro: POINTER_INTRO, rows: room.filter((b) => b.device === "pointer").map(sheetRow) },
    { title: "Android", rows: device.android ? room.filter((b) => b.device === "android").map(sheetRow) : [] },
    ...SURFACES.map((surface) => ({
      title: surface,
      ...(SURFACE_INTRO[surface] ? { intro: SURFACE_INTRO[surface] } : {}),
      rows: mine.filter((b) => b.surface === surface).map(sheetRow),
    })),
  ];
  return sections.filter((s) => s.rows.length > 0);
}

/** Who has a row, as FEATURES.md's tables write it: "everyone, with the Select tool". */
export function whoText(b: Pick<Behavior, "roles" | "when">): string {
  const who = b.roles.length === 2 ? "everyone" : b.roles[0] === "dm" ? "DM" : "players";
  return b.when ? `${who}, ${b.when}` : who;
}

/**
 * Where a press lands: whether a modal dialog is open, whether this Room
 * page is a "view as a player" preview, and whether this device takes
 * Cmd where others take Ctrl (lib/device.ts isAppleDevice), as a Mac.
 */
export type ShortcutGates = { dialogOpen: boolean; preview: boolean; apple?: boolean };

/** Whether a press in a field is still the shortcut's: one that works in fields, in a one-line field but for a Mac's Ctrl, which the field keeps, or in a select box. */
function takenInField(shortcut: Shortcut, e: KeyPress, apple: boolean): boolean {
  if (shortcut.inFields !== true) return false;
  // A select box picks by letters alone and has no line for a Mac's Ctrl+K to delete to, so either key opens the search from it, as outside a field.
  if (isSelectBox(e.target)) return true;
  return isOneLineField(e.target) && !(apple && e.ctrlKey && !e.metaKey);
}

function isSelectBox(target: unknown): boolean {
  if (!target || typeof target !== "object") return false;
  const tag = (target as { tagName?: unknown }).tagName;
  return typeof tag === "string" && tag.toUpperCase() === "SELECT";
}

/**
 * The shortcut a press runs, or null. Pure but for the conditions, which
 * read `env`, and the keys in effect, which are this device's unless given.
 * A single key is found by the character it types first, and only then by
 * the Latin letter of its place (keyBindings.ts pressKeys).
 */
export function shortcutFor(e: KeyPress, env: ShortcutEnv, gates: ShortcutGates, keys: KeyMap = shortcutKeys(), choices?: FeatureChoices): Shortcut | null {
  if (e.defaultPrevented || e.repeat || gates.preview || gates.dialogOpen || e.altKey) return null;
  const typing = isTextField(e.target);
  const modifier = e.ctrlKey || e.metaKey;
  const mine = SHORTCUTS.filter((s) => s.roles.includes(env.role) && (s.modifier === true) === modifier);
  const bound = (k: string) => mine.find((s) => s.key !== undefined && sameKey(keys[s.id] ?? s.key, k));
  const shortcut = (modifier ? undefined : pressKeys(e).map(bound).find((s) => s !== undefined)) ?? mine.find((s) => s.match?.(e, roleKeys(env.role, keys)) === true);
  if (!shortcut) return null;
  // A hidden part's key keeps its row, so the press is that row's and does nothing, never another row's.
  if (!claimShown("shortcut", shortcut.id, env.role, choices)) return null;
  if (typing && !takenInField(shortcut, e, gates.apple === true)) return null;
  if (shortcut.navigation && ownsNavigationKeys(e.target)) return null;
  return !shortcut.when || shortcut.when(env) ? shortcut : null;
}

/**
 * The one window listener, mounted by the Room page. A "view as a player"
 * preview's page passes `preview`, so it answers no key at all.
 */
export function useShortcuts(input: { role: "dm" | "player"; tools: readonly ShortcutTool[]; scope: RoomScope; preview: boolean }): void {
  const store = useRoomStore();
  const actions = useRoomActions();
  const ui = useRoomUi();
  const latest = useRef(input);
  latest.current = input;
  useEffect(() => {
    const apple = isAppleDevice();
    const rest = numberRest();
    let typedOn = false;
    // Heard on the way down, since a field may keep its own keys from the window.
    const onKeyFirst = (e: KeyboardEvent) => {
      typedOn = rest.key(e);
    };
    const onPointer = (e: PointerEvent) => rest.pointer(e.target);
    const onFocus = (e: FocusEvent) => rest.focus(e.target);
    const onAway = () => rest.away();
    const onKey = (e: KeyboardEvent) => {
      if (!isTextField(e.target)) noteKeyboard(e.key);
      if (typedOn) return;
      const { role, tools, scope, preview } = latest.current;
      const env: ShortcutEnv = { role, tools, getState: () => store.getState(), actions, ui, scope };
      const dialogOpen = document.querySelector('[aria-modal="true"]') !== null;
      const shortcut = shortcutFor(e, env, { dialogOpen, preview, apple });
      if (!shortcut) return;
      if (!shortcut.typesThrough) e.preventDefault();
      shortcut.run(env, e);
    };
    window.addEventListener("keydown", onKeyFirst, true);
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("focusin", onFocus, true);
    // Not on the way down, where each element's own blur passes too.
    window.addEventListener("blur", onAway);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKeyFirst, true);
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("focusin", onFocus, true);
      window.removeEventListener("blur", onAway);
      window.removeEventListener("keydown", onKey);
    };
  }, [store, actions, ui]);
}
