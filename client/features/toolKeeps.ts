import type { RoomState } from "#shared/model.ts";
import { ownEntry } from "#shared/records.ts";
import type { KeptTool } from "../lib/place.ts";
import type { LocalUi } from "../state/panels.ts";
import type { RoomScope } from "../state/scope.ts";
import { areaKeeps } from "./areas/store.ts";
import { heightKeeps } from "./builder/heights/store.ts";
import { stampKeeps } from "./builder/stamps/store.ts";
import { builderKeeps } from "./builder/store.ts";
import { drawKeeps } from "./drawings/store.ts";
import { fogKeeps } from "./fog/store.ts";
import { together, type Keeps } from "./keeps.ts";
import { lightKeeps } from "./lights/store.ts";

/*
 * The tool in hand over a reload (docs/design/design-v1-reload-keeps.md 3).
 * A tool comes back with its choices or not at all, since a brush that looks
 * the same and does another thing is worse than Select. What a choice shows
 * the players starts off again, and what it keeps from them stays on.
 */

/** A tool whose every choice starts over or is the device's own. */
const NO_CHOICES: Keeps = { now: () => null, read: () => ({ choices: null, put: () => {} }), startOver: () => {} };

/** The tools that come back. Add token, Line up grid, Pin and Trap are for one thing under way, and come back as Select. */
const TOOLS: Readonly<Record<string, { keeps: Keeps; dm?: true }>> = {
  fog: { keeps: fogKeeps, dm: true },
  build: { keeps: together({ build: builderKeeps, heights: heightKeeps, lights: lightKeeps, stamps: stampKeeps }), dm: true },
  draw: { keeps: drawKeeps },
  area: { keeps: areaKeeps },
  ruler: { keeps: NO_CHOICES },
  ping: { keeps: NO_CHOICES },
};

/** The tool in hand with its choices, for the page's record, or null for one that comes back as Select. A borrowed tool is another one's, whose work is gone by then. */
export function keepTool(scope: RoomScope, local: Pick<LocalUi, "tool" | "toolBorrowed">): KeptTool | null {
  const tool = local.toolBorrowed ? null : ownEntry(TOOLS, local.tool);
  return tool ? { id: local.tool, choices: tool.keeps.now(scope) } : null;
}

/** A record's tool as this build reads it, or null where its choices cannot be read, which gives Select. */
export function readTool(kept: KeptTool, role: "dm" | "player"): KeptTool | null {
  const tool = ownEntry(TOOLS, kept.id);
  const read = tool && (role === "dm" || !tool.dm) ? tool.keeps.read(kept.choices) : null;
  return read ? { id: kept.id, choices: read.choices } : null;
}

/** Puts a tool's choices into the scope of a page that opens, before its first frame. */
export function putToolBack(scope: RoomScope, kept: KeptTool): void {
  ownEntry(TOOLS, kept.id)?.keeps.read(kept.choices)?.put(scope);
}

/** The same once the room is there. `stands` is false where the tool's floor did not come back, and the tool in hand is Select by then. */
export function settleTool(scope: RoomScope, kept: KeptTool, stands: boolean, view: RoomState): void {
  const keeps = ownEntry(TOOLS, kept.id)?.keeps;
  if (stands) keeps?.settle?.(scope, view);
  else keeps?.startOver(scope);
}
