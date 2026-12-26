import { scopeSlot, type RoomScope } from "../../state/scope.ts";

/**
 * Asks the map camera to bring something into view, for "tap a tracker row
 * to find its token".
 *
 * Why a channel and not store state: a pan is a one-time nudge, not
 * something the room remembers, and the camera lives in the canvas's own
 * React state (Stage.tsx). The canvas runs a request once the press that
 * asked is drawn, on the scene or floor it is for, and drops it on any
 * other (canvas/owedMove.ts). One with no canvas to hear it is dropped too.
 * The channel is per Room page (client/state/scope.ts), so a row in "view
 * as a player" moves only the preview's camera.
 *
 * - `showIfHidden` moves the map only while the token is covered or off the
 *   screen, and keeps the zoom. The canvas looks the token up itself, so a
 *   Gargantuan one half under a card counts as hidden. `by` says that the
 *   viewer's own press asks, on a row say, and not the turn. The screens
 *   that follow a DM come along to a creature every player sees.
 * - `anchor` lands a point of the map, in world cells, at a fraction of the
 *   canvas from its top left: a map pane standing as a bottom sheet knows
 *   where what it edits still shows over it.
 *
 * Everything else, a pane's among it, is a move the app makes by itself, and
 * stays on this screen (canvas/ownView.ts).
 */
export type PanRequest = { sceneId: string } & ({ how: "showIfHidden"; tokenId: string; by?: "hand" } | { how: "anchor"; x: number; y: number; anchor: { x: number; y: number } });

const panSlot = scopeSlot(() => new Set<(request: PanRequest) => void>());

export function requestPan(scope: RoomScope, request: PanRequest): void {
  for (const listener of scope.get(panSlot)) listener(request);
}

/** Runs `fn` for every request. Returns the unsubscribe. */
export function watchPans(scope: RoomScope, fn: (request: PanRequest) => void): () => void {
  const listeners = scope.get(panSlot);
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
