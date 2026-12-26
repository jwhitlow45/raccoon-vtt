import { useEffect, useLayoutEffect, useRef } from "react";
import { liveCameraSlot, onCameraMove } from "../../state/liveCamera.ts";
import { partyElsewhere } from "../../canvas/firstSight.ts";
import { fitSlot } from "../../canvas/fitSlot.ts";
import { wholeView, type Point } from "../../lib/camera.ts";
import type { ControllerProps } from "../layers.ts";
import { useRoomScope, useScoped } from "../../state/scope.ts";
import { useRoomActions, useRoomStore, useRoomView } from "../../state/view.ts";
import { focusEvent, focusScene, focusSent, followReach, followSends, publishFocus, publishShows, sentAfterLayout, sentAsOpened, takeStill, turnedOnHere, type Sent } from "./camera.ts";
import { sendsView, useShowView, viewEvent } from "./tableDisplay.ts";
import { playersSee } from "#shared/rules/floors.ts";

/** At most this often while the DM pans with "Follow me" on: smooth enough to follow, light on the players' phones. */
const FOLLOW_MS = 120;

/**
 * Draws nothing: a controller, mounted once outside both of the board's
 * drawing trees (features/layers.ts CONTROLLERS), so one device sends one
 * camera stream whichever view shows. The board renders it with the canvas
 * and view it shows (`live`), and it hears each camera move from the room's
 * live camera (state/liveCamera.ts) without rendering, since in Isometric a
 * pan inside the board's cull step renders nothing
 * (docs/design/design-v1-relief-pan.md 6.3). On a DM's device it publishes the
 * camera for "Bring everyone here", and while "Follow me" is on it sends
 * the middle of the DM's clear map to the players as the camera or the view
 * moves, throttled (camera.ts followSends). It sends once more as Follow me
 * goes on and as players come to see the floor on this screen, both read
 * from the confirmed state, and only where this page asked for it (camera.ts
 * turnedOnHere). A player who arrives gets the last one from the room
 * (server/rooms/actor.ts), so nothing goes out for them here, where it would
 * move everyone else's map too, nor for this page's own arrival.
 *
 * With "Show my view on the table display" on, it also sends the area it
 * shows to table displays (docs/design/design-v1-dm-tools.md 3.1), or that it
 * shows all of the floor (lib/camera.ts wholeView), as often as Follow me
 * does, once more when another display connects, and never at rest. Only
 * while this device shows a floor players see, so a TV never moves to a
 * scene or a floor they cannot see. Each event goes out on the floor shown,
 * which the server sends only to displays that hold it. What the players'
 * maps get of the same move then goes to no display, which would take
 * whichever came last (camera.ts focusEvent `players`).
 *
 * The DM's own view says when either sends: this screen's camera, or where
 * the DM left it while the app has the map elsewhere by itself
 * (canvas/ownView.ts). `goesOut` (canvas/firstSight.ts) says what: never a
 * view nobody has moved, which can stand where it does for something the
 * players do not know. "Bring
 * everyone here" is the DM's own press, and sends the map as it stands.
 */
export function CameraController(props: ControllerProps) {
  // The latest camera, for the timers that send it later.
  const camera = useScoped(liveCameraSlot);
  const liveRef = useRef(props.live);
  liveRef.current = { ...props.live, camera: camera.camera ?? props.live.camera };
  const actions = useRoomActions();
  const store = useRoomStore();
  const scope = useRoomScope();
  const dm = props.role === "dm";
  const sceneId = props.scene.id;
  const follow = useRoomView((s) => s.view?.meta.view.follow === true);
  // What the room holds, not what this page expects of it: a frame can pass the change it follows on the way.
  const heard = useRoomView((s) => followReach(s.confirmed ?? s.view, sceneId));
  const open = useRoomView((s) => s.connection === "open");
  const lastSentRef = useRef(Number.NEGATIVE_INFINITY);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const roomId = useRoomView((s) => s.roomId);
  const showView = useShowView(roomId);
  const displays = useRoomView((s) => s.displays ?? 0);
  // A floor players see now: the players' scene of one floor, an open floor of it, and none behind a blackout (docs/design/design-v1-floors.md 8.3).
  const seen = useRoomView((s) => (s.view ? playersSee(s.view, sceneId) : false));
  const elsewhere = useRoomView((s) => dm && s.view !== null && partyElsewhere(s.view, sceneId));
  // With no display connected there is no one to send to.
  const toDisplays = sendsView({ dm, on: showView, seen }) && displays > 0;
  const viewSentRef = useRef(Number.NEGATIVE_INFINITY);
  const viewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The floor and the view this screen showed at the last send, so a render that moved nothing sends nothing. */
  const lastViewRef = useRef("");

  /** The middle an unmoved map is sent with, kept until this floor comes to go out anew. */
  const spotRef = useRef<Point | null>(null);
  // Before the publish of the same render.
  useLayoutEffect(() => {
    spotRef.current = null;
  }, [sceneId, seen, follow || showView]);
  const goesOut = (all: boolean) => {
    const out = scope.get(fitSlot).goesOut?.(liveRef.current, { seen, elsewhere, spot: spotRef.current, all }) ?? null;
    spotRef.current = out?.spot ?? null;
    return out;
  };

  /** Whether the players' maps follow this page's now, as the room holds it. */
  const on = dm && follow && heard > 0;
  /** The DM's own view, which a move the app made by itself leaves as it was. */
  const own = () => scope.get(fitSlot).own?.(liveRef.current) ?? { floor: sceneId, live: liveRef.current, stood: liveRef.current.camera, unmoved: true, whole: false, again: 0 };

  // The floor too: a switch keeps the map's squares, and a display changes floors only by an event sent on the new one. A press can make a map the DM's own, or all of the floor, that stays where it was, and one after Look here brings the display back to it.
  const shows = () => {
    const { floor, live, stood, unmoved, whole, again } = own();
    return JSON.stringify([floor, unmoved, whole, again, viewEvent({ ...live, camera: stood })]);
  };
  const sendView = (again = false) => {
    if (!again && shows() === lastViewRef.current) return;
    viewSentRef.current = performance.now();
    // A display that connects or a page that reloads sends the players nothing, and they stay on what they had.
    const out = goesOut(!on);
    if (out) actions.sendEph(out.whole ? { k: "view", ...wholeView(props.scene.bounds) } : viewEvent(out.live));
    // Read once it has gone, since a zoom of the DM's from before can become their own move with it (canvas/ownView.ts shares). With nothing to show yet it stays owed, for the render in which there is.
    lastViewRef.current = out ? shows() : "";
  };

  /** The camera and view this screen had as the players were last sent to or left be, null while the next send is owed, and undefined until this canvas first publishes. */
  const lastFocusRef = useRef<Sent | null | undefined>(undefined);
  const shot = (): Sent => {
    const { floor, live, stood, unmoved, whole, again } = own();
    return { sceneId: floor, camera: stood, view: live.view, unmoved, whole, again };
  };
  // An event goes out on the floor shown, so none does while the app shows another than the DM's own.
  const due = () => own().floor === sceneId && followSends({ on, open, now: shot(), sent: lastFocusRef.current ?? null });
  const send = () => {
    if (focusScene(scope) !== sceneId || !due()) return;
    lastSentRef.current = performance.now();
    const out = goesOut(true);
    if (out) actions.sendEph(focusEvent(focusSent(out), toDisplays));
    // With nothing to show yet it stays owed. A floor players do not see owes them nothing (turnedOnHere).
    if (out || !seen) lastFocusRef.current = shot();
  };

  // Each render and each camera move, read the camera then.
  const publish = () => {
    if (!dm) return;
    const still = takeStill(scope);
    const sent = lastFocusRef.current === undefined ? sentAsOpened(scope, shot()) : sentAfterLayout(lastFocusRef.current, still);
    // Where this map went while Follow me was off is nothing to send as another page turns it on.
    lastFocusRef.current = on ? sent : shot();
    publishFocus(scope, { sceneId, live: liveRef.current });
    if (toDisplays) {
      const viewWait = FOLLOW_MS - (performance.now() - viewSentRef.current);
      if (viewWait <= 0) sendView();
      else viewTimerRef.current ??= setTimeout(() => {
        viewTimerRef.current = null;
        sendView();
      }, viewWait);
    }
    if (!due()) return;
    const wait = FOLLOW_MS - (performance.now() - lastSentRef.current);
    if (wait <= 0) send();
    else timerRef.current ??= setTimeout(() => {
      timerRef.current = null;
      sendRef.current();
    }, wait);
  };
  // The timer sends what the page knows as it fires, not as it was set.
  const sendRef = useRef(send);
  sendRef.current = send;
  const publishRef = useRef(publish);
  publishRef.current = publish;
  // This page has turned Follow me on, or brought players to this floor: the publish below then sends whatever the camera, as the change renders.
  useEffect(
    () =>
      store.subscribe((now, was) => {
        if (turnedOnHere(was, now, sceneId)) lastFocusRef.current = null;
      }),
    [store, sceneId],
  );
  useEffect(() => publishRef.current());
  useEffect(
    () =>
      onCameraMove(camera, (c) => {
        liveRef.current = { ...liveRef.current, camera: c };
        publishRef.current();
      }),
    [camera],
  );

  // Once when the switch goes on, this device comes to the players' scene or a pause ends, and once more when another display connects.
  useEffect(() => {
    if (toDisplays) sendView(true);
    else if (viewTimerRef.current) {
      clearTimeout(viewTimerRef.current);
      viewTimerRef.current = null;
    }
    // `sendView` reads the camera when it runs, so it is not a dependency.
  }, [toDisplays, displays]);
  const showRef = useRef(sendView);
  showRef.current = sendView;
  useLayoutEffect(() => {
    if (!toDisplays) return;
    publishShows(scope, () => showRef.current(true));
    return () => publishShows(scope, null);
  }, [scope, toDisplays]);

  useEffect(
    () => () => {
      if (viewTimerRef.current) clearTimeout(viewTimerRef.current);
      viewTimerRef.current = null;
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = null;
      if (focusScene(scope) === sceneId) publishFocus(scope, null);
    },
    [scope, sceneId],
  );

  return null;
}
