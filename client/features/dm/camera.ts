import type { EphEvent } from "#shared/protocol.ts";
import { scopeSlot, type RoomScope } from "../../state/scope.ts";
import { sameCamera, type Camera, type Insets } from "../../lib/camera.ts";
import { groundAtMiddle, type Live, type View } from "../../lib/view.ts";
import { fitSlot } from "../../canvas/fitSlot.ts";

/**
 * Where the DM is looking, for "Follow me" and "Bring everyone here"
 * (features section 13). The camera is the map canvas's own state, so the
 * canvas layer in CameraLayer.tsx publishes it here and the DM panel reads
 * it when the DM taps. Not room state: it changes on every pan frame,
 * belongs to this device alone, and nothing renders from it. It is kept per
 * Room page (client/state/scope.ts), so closing "view as a player" never
 * clears the DM's own.
 *
 * The point sent is the middle of the DM's clear map (canvas/clearMap.ts),
 * worked out as it is read: a sheet opened since the map last moved would
 * leave an older one under it.
 */

export type Focus = { sceneId: string; x: number; y: number; zoom: number };

const focusSlot = scopeSlot(() => ({ current: null as Shown | null, still: null as Camera | null, listeners: new Set<() => void>() }));

/** What the canvas shows: its camera, size and view, on a scene or floor. */
export type Shown = { sceneId: string; live: Live };

export function publishFocus(scope: RoomScope, next: Shown | null): void {
  const f = scope.get(focusSlot);
  f.current = next;
  for (const listener of f.listeners) listener();
}

export function currentFocus(scope: RoomScope): Focus | null {
  const { current } = scope.get(focusSlot);
  return current && { sceneId: current.sceneId, ...focusFromStage(current.live, scope.get(fitSlot).clear?.()) };
}

/** The scene or floor the canvas shows, or null without one: what a button that sends the view reads to know whether it can. */
export function focusScene(scope: RoomScope): string | null {
  return scope.get(focusSlot).current?.sceneId ?? null;
}

export function subscribeFocus(scope: RoomScope, listener: () => void): () => void {
  const listeners = scope.get(focusSlot).listeners;
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * The ground at the middle of the canvas, or of the part `clear` leaves of
 * it (lib/view.ts groundAtMiddle), and its zoom (screen pixels per cell), the form a focus event carries. A
 * receiving canvas centers that point at the same zoom, whatever its own
 * size and view.
 */
export function focusFromStage(live: Live, clear?: Insets): { x: number; y: number; zoom: number } {
  const scale = live.camera.scale > 0 ? live.camera.scale : 1;
  return { ...groundAtMiddle({ ...live, camera: { ...live.camera, scale } }, clear), zoom: scale };
}

/** The camera and view a focus event last went out for. */
export type Sent = { sceneId: string; camera: Camera; view: View };

/**
 * Whether Follow me sends now. Every event moves each player's map, even
 * one with the same numbers in it, and would pull back a player who has
 * panned away, so it takes a change on this screen: the camera, the view,
 * the scene or the floor. A panel that opens over the map is none, nor is a
 * render, nor anyone who arrives or leaves. `sent` is null while the next
 * event is owed whatever the camera, as Follow me goes on.
 *
 * `on` is Follow me in the confirmed state as well as the DM's own view: a
 * frame sent on the DM's guess can reach the room before the change it
 * follows. `open` is the socket's: what is sent without one is lost, so it
 * must not count as sent.
 */
export function followSends(a: { on: boolean; open: boolean; now: Sent; sent: Sent | null; still?: Camera | null }): boolean {
  if (!a.on || !a.open) return false;
  const { now, sent } = a;
  if (sent === null || sent.sceneId !== now.sceneId || !sameView(sent.view, now.view)) return true;
  return !sameCamera(sent.camera, now.camera) && !(a.still && sameCamera(a.still, now.camera));
}

const sameView = (a: View, b: View) => a.kind === b.kind && (a.kind === "topDown" || (b.kind === "isometric" && a.turn === b.turn));

/** The app moved this screen's map out from under its own panel (canvas/Stage.tsx), which is nothing for the players to follow. Their maps wait for the DM's next move. */
export function leaveFollowersBe(scope: RoomScope, camera: Camera): void {
  scope.get(focusSlot).still = camera;
}

/** The camera last left with leaveFollowersBe. */
export function stillCamera(scope: RoomScope): Camera | null {
  return scope.get(focusSlot).still;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * The event, inside the protocol's bounds (shared/protocol.ts): a camera can
 * zoom to 400 px per cell, but a focus event carries at most 100, and the
 * server drops a message that breaks its schema.
 */
export function focusEvent(f: Pick<Focus, "x" | "y" | "zoom">): Extract<EphEvent, { k: "focus" }> {
  return { k: "focus", x: clamp(f.x, -1_000, 1_000), y: clamp(f.y, -1_000, 1_000), zoom: clamp(f.zoom, 0.01, 100) };
}
