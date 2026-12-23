import type { Scene } from "#shared/model.ts";
import type { Point } from "../../lib/camera.ts";
import { openerNow, type Opener } from "../../lib/opener.ts";
import type { RoomScope } from "../../state/scope.ts";
import { stageKeysSlot } from "../../state/shortcuts.ts";

/**
 * What a panel's Place button needs around the placing itself
 * (tokens/placement.ts startPlacing and beginPlacing): how its press began
 * it, and the middle of the map for a button that places at once.
 */

/**
 * How a click started a placing: whether no pointer made it, as Enter,
 * Space and a screen reader's click do, and the button itself, where Escape
 * and Cancel send focus back. Read it before the button's sheet closes.
 */
export function howStarted(click: { detail: number }): { keyless: boolean; opener: Opener | null } {
  return { keyless: click.detail === 0, opener: openerNow() };
}

/**
 * The ground in the middle of the map in view, clear of the bars, the
 * tool's options and an open sheet, so nothing goes down under a panel that
 * covers it (D-261222-142). The scene's own middle stands in while no map
 * is drawn.
 */
export function clearMiddle(scope: RoomScope, bounds: Scene["bounds"] | undefined): Point {
  return scope.get(stageKeysSlot).middle?.() ?? { x: (bounds?.w ?? 0) / 2, y: (bounds?.h ?? 0) / 2 };
}
