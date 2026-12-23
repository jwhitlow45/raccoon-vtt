import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useStore } from "zustand";
import type { BuildChunk, FogTile, Scene, Token } from "#shared/model.ts";
import { DOOR_TOO_FAR, reachesDoor } from "#shared/permissions.ts";
import { Button } from "../../components/Button.tsx";
import { PaneHeader } from "../../components/SheetHeader.tsx";
import { useBackClose } from "../../lib/backClose.ts";
import type { Insets, Size } from "../../lib/camera.ts";
import { focusTwice, useReturnOnClose } from "../../lib/opener.ts";
import { useChromeCamera, type ChromeCamera } from "../../state/liveCamera.ts";
import { groundAnchor } from "../../canvas/anchors.ts";
import { WALL_RISE } from "../../canvas/relief/pieces.ts";
import { doorGround, doorPieceStands } from "./tap.ts";
import { theme } from "../../lib/theme.ts";
import { localDragSlot } from "../../state/localDrags.ts";
import { useScoped } from "../../state/scope.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { cardPlace } from "../movement/anchor.ts";
import { paneEscape } from "../builder/labelEdit.ts";
import { ownsToken } from "../tokens/access.ts";
import { doorActions, doorName, pillOpener, seenDoor, type DoorOnMap } from "./doors.ts";
import { doorPillSlot } from "./store.ts";
import { sceneGrid } from "#shared/rules/grid.ts";

const EMPTY_CHUNKS: Readonly<Record<string, BuildChunk>> = {};
const EMPTY_FOG: Readonly<Record<string, FogTile>> = {};
/** The card's height, for where it fits: its 48 px name row, a 44 px row of buttons, the gap between them and its padding. */
const PILL_HEIGHT = 48 + 44 + theme.space(1) + 2 * theme.space(2);

/**
 * A door's pill (docs/design/design-v1-maps-vision.md 4.1), over the door a tap
 * reached with the Select tool: Open or Close, and for the DM Lock or
 * Unlock, and Mark found or Hide on a secret door. It reads the door from
 * this viewer's own view, so it follows the door as it changes and goes
 * when the door does or the fog covers it, when another tool is picked,
 * or when a token is tapped, whose bar takes its place. It is a map pane
 * (`data-map-pane`), which Escape and Back close. It steps aside
 * while a token is dragged, so it never covers where the token goes. In
 * Isometric it stands over the door's standing piece (`pick`,
 * docs/design/design-v1-isometric-view.md 5.3), an open door's frame too while
 * the detail shows, whose leaf a tap opens this pill from
 * (docs/design/design-v1-iso-depth.md 5.5).
 */
export function DoorPillHost(props: { scene: Scene; tool: string; chrome: ChromeCamera; viewport: Size; insets: Insets }) {
  const slot = useScoped(doorPillSlot);
  const pill = useStore(slot, (s) => s.pill);
  const chunks = useRoomView((s) => s.floorView?.buildChunks ?? EMPTY_CHUNKS);
  const role = useRoomView((s) => s.you?.role ?? "player");
  const tokenSelected = useRoomView((s) => s.local.selectedId !== null);
  const dragging = useStore(useScoped(localDragSlot), (s) => Object.keys(s.spots).length > 0);
  const fogTiles = useRoomView((s) => s.floorView?.fogTiles ?? EMPTY_FOG);
  // The fog a player's tap is held to (tap.ts), so a pill goes once the DM's fog covers its door again.
  const fog = role === "player" && props.scene.fogEnabled !== false ? fogTiles : null;
  const door = useMemo(() => (pill && pill.sceneId === props.scene.id ? seenDoor(chunks, pill.sceneId, pill.ref, fog, sceneGrid(props.scene)) : null), [pill, chunks, fog, props.scene]);
  const open = door !== null && props.tool === "select" && !tokenSelected;
  useEffect(() => {
    if (pill && !open) slot.setState({ pill: null });
  }, [pill, open, slot]);
  // Here and not in the card, which a drag takes off the map while the door stays picked.
  useBackClose(open, () => slot.setState({ pill: null }));
  if (!open || !door || dragging) return null;
  // Once taken, so the card that comes back after a drag leaves focus where it is.
  const focused = () => slot.setState((s) => (s.pill ? { pill: { ...s.pill, focus: false } } : s));
  // Keyed by door, so another door's card reads its own opener to give focus back to.
  return <Pill key={JSON.stringify(door.ref)} door={door} selected={pill?.selected} takeFocus={pill?.focus === true} onFocused={focused} onClose={() => slot.setState({ pill: null })} scene={props.scene} role={role} chrome={props.chrome} viewport={props.viewport} insets={props.insets} />;
}

function Pill(props: { door: DoorOnMap; selected: string | undefined; takeFocus: boolean; onFocused(): void; onClose(): void; scene: Scene; role: "dm" | "player"; chrome: ChromeCamera; viewport: Size; insets: Insets }) {
  const { door, scene, role } = props;
  // At the camera the canvas last drew, subscribed only while the pill shows (docs/design/design-v1-relief-pan.md 6.3).
  const { camera, pick } = useChromeCamera(props.chrome, true)!;
  const actions = useRoomActions();
  const ui = useRoomUi();
  const store = useRoomStore();
  // Who opens it, whose door traps it sets off (docs/design/design-v1-traps.md 5.3).
  const opener = (): string | undefined => {
    const s = store.getState();
    const view = s.floorView;
    if (!view) return undefined;
    return pillOpener(view, s.you, door, scene.id, props.selected, (t) => ownsToken(view, s.you?.memberId, t));
  };
  const choices = doorActions(scene.id, door, role);
  const width = Math.min(role === "dm" ? 300 : 160, props.viewport.width - 16);
  // Over the top of a door's standing frame, closed or open, or its line where it lies flat.
  const rise = doorPieceStands(pick, door) ? WALL_RISE : 0;
  const anchor = groundAnchor(camera, pick, door.mid, pick.view.kind === "isometric" ? doorGround(pick, door) + rise : 0);
  const place = cardPlace({ anchor, viewport: props.viewport, insets: props.insets, width, height: PILL_HEIGHT, gap: 14, prefer: "above" });
  const name = doorName(door, role);

  const paneRef = useRef<HTMLDivElement>(null);
  const buttonsRef = useRef<HTMLDivElement>(null);
  const askedAgain = useReturnOnClose(paneRef);
  const { takeFocus } = props;
  const focusedRef = useRef(props.onFocused);
  focusedRef.current = props.onFocused;
  // After the hook above, which reads what had focus before the card takes it. The row of a door whose card is open asks again, and focus then goes back to that row.
  useLayoutEffect(() => {
    if (!takeFocus) return;
    askedAgain();
    focusTwice(buttonsRef.current?.querySelector("button") ?? null, () => focusedRef.current());
  }, [takeFocus, askedAgain]);
  const closeRef = useRef(props.onClose);
  closeRef.current = props.onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target instanceof HTMLElement ? e.target : null;
      const editing = target !== null && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
      const escape = paneEscape({
        key: e.key,
        handled: e.defaultPrevented,
        dialogOpen: document.querySelector('[aria-modal="true"]') !== null,
        editingElsewhere: editing && !paneRef.current?.contains(target),
        composing: e.isComposing,
      });
      if (!escape) return;
      e.preventDefault();
      closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /*
   * A player's door must be within reach of a token of theirs, which the
   * server checks. Asking the same rule here first says "Too far" at once,
   * instead of the door swinging open on this screen and back.
   */
  const reached = (): boolean => {
    const s = store.getState();
    const view = s.floorView;
    if (role === "dm" || !view) return true;
    return Object.values(view.tokens).some(
      (t): t is Token => !!t && t.sceneId === scene.id && ownsToken(view, s.you?.memberId, t) && reachesDoor(view, t, door.ref, door.chunk),
    );
  };

  return (
    <div
      ref={paneRef}
      role="group"
      aria-label={name}
      data-map-pane=""
      style={{
        position: "absolute",
        left: place.left,
        top: place.top,
        width,
        zIndex: theme.z.pane,
        display: "grid",
        gap: theme.space(1),
        padding: `0 ${theme.space(2)}px ${theme.space(2)}px`,
        background: theme.color.surface,
        border: `${theme.line.border}px solid ${theme.color.border}`,
        borderRadius: theme.radius.lg,
        boxShadow: theme.shadow.pane,
        color: theme.color.text,
      }}
    >
      <PaneHeader title={name} />
      <div ref={buttonsRef} style={{ display: "flex", gap: theme.space(1) }}>
        {choices.map((choice, slot) => (
          <Button
            // By slot, so a press that changes the label, Open to Close, keeps the same button and its focus.
            key={slot}
            size="sm"
            onClick={() => {
              if (!reached()) {
                ui.notify(DOOR_TOO_FAR);
                return;
              }
              const by = choice.op.state === "open" ? opener() : undefined;
              actions.dispatch(by !== undefined ? { ...choice.op, by } : choice.op);
            }}
            style={{ flex: 1, padding: `0 ${theme.space(2)}px`, whiteSpace: "nowrap" }}
          >
            {choice.label}
          </Button>
        ))}
      </div>
    </div>
  );
}
