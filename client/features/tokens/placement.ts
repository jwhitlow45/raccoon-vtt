import { createStore } from "zustand/vanilla";
import { hasKeyboard } from "../../lib/device.ts";
import { INPUT_ATTR } from "../../lib/inputModality.ts";
import { canFocus, focusThere, returnTarget, type Opener } from "../../lib/opener.ts";
import { dockSlot } from "../../pages/fold.ts";
import { mapFocusSlot } from "../../pages/mapFocus.ts";
import { scopeSlot, type RoomScope } from "../../state/scope.ts";
import type { RoomUi } from "../../state/store.ts";
import { sayTool } from "../../state/toolbar.ts";
import type { Character, RoomState, TokenKind } from "#shared/model.ts";
import { partysCharacter } from "#shared/players.ts";
import type { TokenInput } from "#shared/protocol.ts";
import { ownEntry } from "#shared/records.ts";
import type { StatBlockMonster } from "#shared/srd/monsters.ts";
import type { Marker } from "../placing/marker.ts";
import type { Placed } from "../placing/placers.ts";
import { pinSlot } from "../pins/store.ts";
import type { ToolContext } from "../tools.ts";
import type { MonsterDrop, Point } from "./factory.ts";

/**
 * What the "Add token" tool places with the next tap on the map: a blank
 * token, a character's token, or a batch of monsters from the browser, SRD
 * or the room's own. The monster browser and the characters panel set it
 * and switch to the tool, so the DM picks a creature in a panel and then
 * taps where it goes.
 *
 * Kept outside the room store because it is a tool's own scratch state,
 * like a ruler's points, and never leaves this device.
 */
export type Pending =
  | { kind: "blank"; tokenKind: TokenKind }
  /**
   * `name` is the character's as the placing started, said only once it is
   * gone (describePending). `hidden` is what the DM chose under Hidden from
   * players, absent until they do (placesHidden).
   */
  | { kind: "character"; characterId: string; name: string; hidden?: boolean }
  /** `monsterId` names one of the room's own monsters. An SRD one is known by its view's `srdId`. */
  | ({ kind: "monster"; monster: StatBlockMonster; monsterId?: string; count: number } & MonsterDrop)
  /**
   * Tokens another feature places around the tap, such as a saved encounter
   * (client/features/encounters). `place` sends them and returns the token
   * to select, or why it placed none. `preview` gives the tokens the same
   * call would send, for the placement marker's ghosts, and sends nothing.
   * `party` gives the ids of the characters the call would place now, which
   * only the warning before a floor opens reads (features/party/markOpens.ts
   * placingOpens). A batch that places no characters leaves it out. `what`
   * reads the room for one whose creatures may be renamed while it waits.
   */
  | {
      kind: "batch";
      what: string | ((view: RoomState | null) => string);
      place(world: Point, ctx: ToolContext): Placed;
      preview(world: Point, ctx: ToolContext): readonly TokenInput[];
      party?(view: RoomState): readonly string[];
    };

export const DEFAULT_PENDING: Pending = { kind: "blank", tokenKind: "monster" };

/** The blank tokens the tool offers, in the row's order, which the tool's key steps through too. */
export const BLANK_KINDS: readonly { value: TokenKind; label: string }[] = [
  { value: "monster", label: "Blank monster" },
  { value: "npc", label: "Blank NPC" },
  { value: "object", label: "Blank object" },
  { value: "pc", label: "Blank player character" },
];

export const PLACE_TOOL_ID = "add-token";
export const PIN_TOOL_ID = "pin";

/** The placement marker's part on the map (features/placing/PlaceMarker.tsx), for the keys and the options row outside it. */
export type PlaceHost = {
  /** Shows the marker in the middle of the map in view, with focus on it. */
  show(): void;
  /** An arrow key: shows the marker at the first press, then moves it. `held` marks a held key's repeat. */
  step(arrow: readonly [number, number], by: 1 | 5, held?: boolean): void;
  /** Places at the marker, or with none showing in the middle of the map in view. `saidHidden` is what the options said as the button's press began. */
  commit(saidHidden?: boolean): void;
};

type PlacementState = {
  pending: Pending;
  /** Where the placement marker stands while it shows (features/placing/marker.ts), for Add token and the Pin tool alike. */
  marker: Marker | null;
  /** What had focus as the placing started, where Escape and Cancel send it back (lib/opener.ts). */
  opener: Opener | null;
};

/** One Room page's pending choice (client/state/scope.ts), where the tap that places it started, and the placement marker that stands in for that tap under keys. */
export const placementSlot = scopeSlot(() => ({
  store: createStore<PlacementState>(() => ({ pending: DEFAULT_PENDING, marker: null, opener: null })),
  downAt: null as { x: number; y: number } | null,
  /** Whether the options said hidden as that tap started. */
  downHidden: false,
  /** The marker's part on the map, set while the DM's canvas shows. */
  host: null as PlaceHost | null,
  /** The placing tool in use on the map, whether or not something waits, or null (placingTool). The host keeps it. */
  tool: null as string | null,
  /** Whether the press that just started a placing shows the marker, until its tool is in use. Null when no such press waits. */
  asked: null as boolean | null,
  /** The last thing placed at the marker, by its id, whose pane takes focus whatever the pointer (features/pins/PinPane.tsx). */
  keyed: null as string | null,
}));

export function setPending(scope: RoomScope, pending: Pending): void {
  scope.get(placementSlot).store.setState({ pending });
}

export function resetPending(scope: RoomScope): void {
  scope.get(placementSlot).store.setState({ pending: DEFAULT_PENDING });
}

/** Whether the last input was a key, for the marker, which shows when placing starts by keys (lib/inputModality.ts). */
export function byKeys(): boolean {
  return typeof document !== "undefined" && document.documentElement?.getAttribute?.(INPUT_ATTR) === "keys";
}

/**
 * Starts placing `pending`: Add token comes on with it waiting for a tap on
 * the map. Started by keys, or by a screen reader's click (`keyless`, a
 * click whose `detail` is 0) on a device with a keyboard, the placement
 * marker shows with focus on it. `opener` is what had focus
 * (lib/opener.ts openerNow), read before a sheet that holds it closes.
 */
export function startPlacing(scope: RoomScope, ui: RoomUi, pending: Pending, how: { keyless: boolean; opener: Opener | null }): void {
  setPending(scope, pending);
  beginPlacing(scope, ui, PLACE_TOOL_ID, how);
}

/** The same for a tool whose own store holds what waits, as the Pin tool's does for a journal page's pin. Set that first. */
export function beginPlacing(scope: RoomScope, ui: RoomUi, tool: string, how: { keyless: boolean; opener: Opener | null }): void {
  const slot = scope.get(placementSlot);
  // On a touch screen with no keyboard a screen reader's click brings no marker, whose keys it has no way to press (D-261222-146).
  const shows = byKeys() || (how.keyless && hasKeyboard());
  slot.store.setState({ marker: null, opener: how.opener });
  slot.asked = shows;
  ui.setTool(tool);
  // A tool already in use never comes on again, so the marker shows here.
  if (slot.tool !== tool) return;
  slot.asked = null;
  if (shows) slot.host?.show();
}

/**
 * `tool` where it is one that places, else null. The Pin tool is one with a
 * pin's pane open too, while nothing waits: a journal page's pin may start
 * then, and the tool does not come on again for it.
 */
export function placingTool(tool: string): string | null {
  return tool === PLACE_TOOL_ID || tool === PIN_TOOL_ID ? tool : null;
}

/** Whether `tool` has something waiting for a tap on the map: Add token always, and the Pin tool while a journal page waits or no pin's pane is open. */
export function placingNow(scope: RoomScope, tool: string): boolean {
  if (tool === PLACE_TOOL_ID) return true;
  if (tool !== PIN_TOOL_ID) return false;
  const pin = scope.get(pinSlot).store.getState();
  return pin.placing !== null || pin.paneId === null;
}

/**
 * Whether the selection's own keys stand aside for `tool` (D-261222-149):
 * while Add token is in use or a journal pin waits, and with the plain Pin
 * tool only while its marker shows, so a DM who selects a goblin and picks
 * Pin still hides or deletes it by keys. Escape stops placing (stopPlacing)
 * exactly then too, and goes on outward else.
 */
export function keysAside(scope: RoomScope, tool: string): boolean {
  if (tool === PLACE_TOOL_ID) return true;
  if (tool !== PIN_TOOL_ID) return false;
  return scope.get(pinSlot).store.getState().placing !== null || scope.get(placementSlot).store.getState().marker !== null;
}

/**
 * Stops placing, as Escape and Cancel do, and places nothing. Add token and
 * a journal pin that waits go back to Select. The plain Pin tool stays in
 * use and only its marker goes. `restore` sends focus back to what started
 * the placing where focus was on the marker or on a control that went with
 * it. It is false when another action stops the placing, which then places
 * focus itself. With nothing being placed it does nothing.
 *
 * With no map, as while no scene is open, no tool is in use there and the
 * canvas lets go of nothing, so what waits is found and let go of here. It
 * comes before the canvas's word, which still names the tool that was in
 * use as the map went.
 */
export function stopPlacing(scope: RoomScope, ui: RoomUi, opts: { restore: boolean }): void {
  const slot = scope.get(placementSlot);
  const pin = scope.get(pinSlot).store;
  const waiting = slot.store.getState().pending.kind !== "blank" ? PLACE_TOOL_ID : pin.getState().placing !== null ? PIN_TOOL_ID : null;
  const tool = waiting ?? slot.tool;
  if (tool === null || !placingNow(scope, tool)) return;
  const { marker, opener } = slot.store.getState();
  const plainPin = tool === PIN_TOOL_ID && pin.getState().placing === null;
  if (plainPin && marker === null) return;
  slot.store.setState({ marker: null, opener: null });
  slot.asked = null;
  if (!plainPin) {
    resetPending(scope);
    pin.setState({ placing: null });
    ui.setTool("select");
  }
  if (!opts.restore) return;
  sayTool(scope, "Stopped placing.");
  focusOnceDrawn(() => returnTarget(opener));
}

/**
 * Focuses `target` once the change just made is drawn, where that change
 * took the focused element off the page. Focus that stands on something
 * else by then stays there.
 */
export function focusOnceDrawn(target: () => HTMLElement | null): void {
  if (typeof document === "undefined") return;
  setTimeout(() => {
    const active = document.activeElement;
    if (active === null || active === document.body) focusThere(target());
  }, 0);
}

/**
 * Focuses what a placement leaves the DM at, once it is drawn: the new
 * token's window where that shows, which a placement never opens itself,
 * else the map (D-261222-021 r1). It takes focus from the control the page
 * may have sent it to by then, such as Panels as the sheet the placement
 * started in closes.
 */
export function focusPlaced(scope: RoomScope): void {
  if (typeof document === "undefined") return;
  setTimeout(() => {
    const frame = scope.get(dockSlot).getState().bar?.frame.current;
    focusThere(canFocus(frame) ? frame : scope.get(mapFocusSlot).el);
  }, 0);
}

/** The character Add token holds, where the DM keeps it out of the party, or null. */
export function placesKept(view: Pick<RoomState, "characters" | "members">, pending: Pending): Character | null {
  const character = pending.kind === "character" ? ownEntry(view.characters, pending.characterId) : undefined;
  return character !== undefined && !partysCharacter(view, character) ? character : null;
}

/**
 * Whether the character Add token holds is placed hidden from players: as
 * the DM chose, or, with nothing chosen, while the DM keeps it out of the
 * party. A token hidden by mistake takes one tap to show, and a name shown
 * by mistake cannot be taken back.
 */
export function placesHidden(pending: Pending, view: Pick<RoomState, "characters" | "members"> | null): boolean {
  return pending.kind === "character" && (pending.hidden ?? (view !== null && placesKept(view, pending) !== null));
}

/**
 * What waits, in the words of the options row, the marker and the warnings.
 * A character goes by its name now, which its token takes, so another DM's
 * rename shows before the tap. A monster's name and stats were both read
 * as the DM chose it, and its tokens take those.
 */
export function describePending(p: Pending, view: RoomState | null): string {
  switch (p.kind) {
    case "blank":
      return `a blank ${p.tokenKind === "npc" ? "NPC" : p.tokenKind === "pc" ? "player character" : p.tokenKind}`;
    case "character": {
      const name = (view ? ownEntry(view.characters, p.characterId)?.name : undefined) ?? p.name;
      return placesHidden(p, view) ? `${name}, hidden` : name;
    }
    case "monster": {
      const what = p.count === 1 ? p.monster.name : `${p.count} × ${p.monster.name}`;
      return p.hidden ? `${what}, hidden` : what;
    }
    case "batch":
      return typeof p.what === "string" ? p.what : p.what(view);
  }
}
