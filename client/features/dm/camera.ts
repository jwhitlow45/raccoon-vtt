import type { RoomState } from "#shared/model.ts";
import type { EphEvent } from "#shared/protocol.ts";
import { playersSee } from "#shared/rules/floors.ts";
import { FOLLOW_STEP } from "#shared/undoContract.ts";
import { scopeSlot, type RoomScope } from "../../state/scope.ts";
import { sameCamera, WHOLE_FLOOR, type Camera, type Insets, type Point } from "../../lib/camera.ts";
import { groundAtMiddle, type Live, type View } from "../../lib/view.ts";
import { fitSlot } from "../../canvas/fitSlot.ts";
import type { HistoryView } from "../../state/history.ts";
import type { RoomActions, RoomView } from "../../state/types.ts";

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

const focusSlot = scopeSlot(() => ({ current: null as Shown | null, last: null as string | null, still: null as Still | null, shows: null as (() => void) | null, listeners: new Set<() => void>() }));

/** What the canvas shows: its camera, size and view, on a scene or floor. */
export type Shown = { sceneId: string; live: Live };

export function publishFocus(scope: RoomScope, next: Shown | null): void {
  const f = scope.get(focusSlot);
  f.current = next;
  if (next) f.last = next.sceneId;
  for (const listener of f.listeners) listener();
}

/** How this device shows the table displays its own view once more, or null while it does not (features/dm/CameraLayer.tsx). */
export function publishShows(scope: RoomScope, shows: (() => void) | null): void {
  scope.get(focusSlot).shows = shows;
}

/**
 * Bring everyone here, pressed on a scene or floor. False, and nothing sent,
 * while the canvas shows another. The map shown is the DM's own view for the
 * others from then on (canvas/ownView.ts brings).
 */
export function bringEveryone(scope: RoomScope, sceneId: string, { sendEph }: Pick<RoomActions, "sendEph">): boolean {
  const { current, shows } = scope.get(focusSlot);
  if (current?.sceneId !== sceneId) return false;
  const { brings, clear } = scope.get(fitSlot);
  const { live, whole } = brings?.() ?? { live: current.live, whole: false };
  sendEph(focusEvent(focusSent({ live, at: groundAtMiddle(live, clear?.()), whole }), shows !== null));
  shows?.();
  return true;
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

/** What a focus event carries of a map. All of a floor has a zoom that no map has, and each device does its own Fit the map for it. */
export function focusSent({ live, at, whole }: { live: Live; at: Point; whole: boolean }): { x: number; y: number; zoom: number } {
  return { x: at.x, y: at.y, zoom: whole ? WHOLE_FLOOR : live.camera.scale };
}

/** The camera and view a focus event last went out for, on which floor (null for none of the scene shown), whether a hand had moved the map by then, whether it was all of the floor, and how often the map had been shared again after Look here (canvas/ownView.ts). */
export type Sent = { sceneId: string | null; camera: Camera; view: View; unmoved: boolean; whole: boolean; again: number };

/**
 * Whether Follow me sends now. Every event moves each player's map, even
 * one with the same numbers in it, and would pull back a player who has
 * panned away, so it takes a change on this screen: the camera, the view,
 * the scene or the floor. A panel that opens over the map is none, nor is a
 * render, nor anyone who arrives or leaves. `sent` is null while the next
 * event is owed whatever the camera (turnedOnHere). A move the layout alone
 * made is taken into `sent` first (sentAfterLayout), and so is what a page
 * opens on (sentAsOpened).
 *
 * `on` is Follow me in the confirmed state as well as the DM's own view: a
 * frame sent on the DM's guess can reach the room before the change it
 * follows. `open` is the socket's: what is sent without one is lost, so it
 * must not count as sent.
 */
export function followSends(a: { on: boolean; open: boolean; now: Sent; sent: Sent | null }): boolean {
  if (!a.on || !a.open) return false;
  const { now, sent } = a;
  if (sent === null || sent.sceneId !== now.sceneId || sent.unmoved !== now.unmoved || sent.whole !== now.whole || sent.again !== now.again || !sameView(sent.view, now.view)) return true;
  return !sameCamera(sent.camera, now.camera);
}

/**
 * What counts as sent as a canvas opens, which is before it publishes. A
 * page's first is a view the players were sent before or never chose to
 * follow: a second device's, or where the page before a reload had it. So is
 * that of one that opens again on the scene or floor it was on. The players
 * stay where they are. One that opens on another is the DM going there, and
 * owes the players its view (null).
 */
export function sentAsOpened(scope: RoomScope, now: Sent): Sent | null {
  const { last } = scope.get(focusSlot);
  return last === null || last === now.sceneId ? now : null;
}

/** How far Follow me reaches from a floor in one copy of the room: 0 while it is off, 1 while players do not see that floor, and 2 once they do. */
export function followReach(room: RoomView["confirmed"] | RoomView["view"], sceneId: string): 0 | 1 | 2 {
  if (room?.meta.view.follow !== true) return 0;
  return playersSee(room as RoomState, sceneId) ? 2 : 1;
}

type Held = Pick<RoomView, "view" | "confirmed"> & { pending?: readonly { op: { t: string; head?: string; scope?: string } }[]; history?: Pick<HistoryView, "summary"> | undefined };

/**
 * Whether the room has just taken a change this page asked for that turned
 * Follow me on, or brought the players to the floor it shows. Its view is
 * owed then, though its map never moved. One another page asked for owes
 * nothing here: each DM's page would send a view of its own, and the
 * players would land on whichever came last.
 *
 * A page's own change stands in its view before the room takes it. An undo
 * does not, since only the server knows what it brings back, so the one
 * that was waiting for its answer counts. Its answer may come in one frame
 * with another page's change. Follow me itself is brought back by nothing but
 * a step about it, which this page's history names, so an undo of anything
 * else has not turned it on.
 */
export function turnedOnHere(was: Held, now: Held, sceneId: string): boolean {
  const reach = followReach(now.confirmed ?? now.view, sceneId);
  if (reach <= followReach(was.confirmed ?? was.view, sceneId)) return false;
  if (followReach(was.view, sceneId) >= reach) return true;
  const wasOff = followReach(was.confirmed ?? was.view, sceneId) === 0;
  return was.pending?.some((p) => (p.op.t === "undo" || p.op.t === "redo") && !now.pending?.includes(p) && !(wasOff && undoesOther(p.op, was.history))) === true;
}

/** Whether a waiting undo or redo is of a step that this page's history says is not about Follow me. One it does not know may be. */
function undoesOther(op: { t: string; head?: string; scope?: string }, history: Held["history"]): boolean {
  const scope = history?.summary?.[op.scope === "setup" ? "setup" : "play"];
  const head = op.t === "redo" ? scope?.redo.head : scope?.undo.head;
  return head != null && head.id === op.head && head.label !== FOLLOW_STEP.on && head.label !== FOLLOW_STEP.off;
}

const sameView = (a: View, b: View) => a.kind === b.kind && (a.kind === "topDown" || (b.kind === "isometric" && a.turn === b.turn));

/** A move the layout made, from one camera to another. */
export type Still = { from: Camera; to: Camera };

/**
 * The layout is about to move this screen's map, for the bars over it or
 * the canvas's new size (canvas/Stage.tsx), which is nothing for the
 * players to follow. `from` and `to` are as the map goes out
 * (canvas/ownView.ts goes). Called before the camera is written: the write
 * asks Follow me whether to send, at once.
 */
export function leaveFollowersBe(scope: RoomScope, from: Camera, to: Camera): void {
  scope.get(focusSlot).still = { from, to };
}

/** The layout's move last left with leaveFollowersBe, once. */
export function takeStill(scope: RoomScope): Still | null {
  const slot = scope.get(focusSlot);
  const { still } = slot;
  slot.still = null;
  return still;
}

/**
 * What counts as sent once the layout has moved the map: its new place,
 * where the players had the old one. A pan of the DM's own that was still
 * to go out stays owed, and goes out from where the map stands now.
 */
export function sentAfterLayout(sent: Sent | null, still: Still | null): Sent | null {
  return sent && still && sameCamera(sent.camera, still.from) ? { ...sent, camera: still.to } : sent;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * The event, inside the protocol's bounds (shared/protocol.ts): a camera can
 * zoom to 400 px per cell, but a focus event carries at most 100, and the
 * server drops a message that breaks its schema. `players` keeps it from the
 * table displays, for a device that shows them its own view.
 */
export function focusEvent(f: Pick<Focus, "x" | "y" | "zoom">, players = false): Extract<EphEvent, { k: "focus" }> {
  return { k: "focus", x: clamp(f.x, -1_000, 1_000), y: clamp(f.y, -1_000, 1_000), zoom: clamp(f.zoom, 0.01, 100), ...(players ? { players } : {}) };
}
