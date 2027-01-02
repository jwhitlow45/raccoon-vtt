import type { RoomState } from "#shared/model.ts";
import type { KeptTool } from "../lib/place.ts";
import type { LocalUi } from "../state/panels.ts";
import type { RoomScope } from "../state/scope.ts";

/*
 * The tool in hand over a reload (docs/design/design-v1-reload-keeps.md 3).
 * A tool comes back with its choices or not at all, since a brush that looks
 * the same and does another thing is worse than Select. What a choice shows
 * the players starts off again, and what it keeps from them stays on.
 */

/** The tool in hand with its choices, for the page's record, or null for one that comes back as Select. */
export function keepTool(_scope: RoomScope, _local: Pick<LocalUi, "tool" | "toolBorrowed">): KeptTool | null {
  return null;
}

/** A record's tool as this build reads it, or null where its choices cannot be read, which gives Select. */
export function readTool(_kept: KeptTool, _role: "dm" | "player"): KeptTool | null {
  return null;
}

/** Puts a tool's choices into the scope of a page that opens, before its first frame. */
export function putToolBack(_scope: RoomScope, _kept: KeptTool): void {}

/** The same once the room is there. `stands` is false where the tool's floor did not come back, and the tool in hand is Select by then. */
export function settleTool(_scope: RoomScope, _kept: KeptTool, _stands: boolean, _view: RoomState): void {}
