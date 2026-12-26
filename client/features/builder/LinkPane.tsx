import { useEffect, useRef } from "react";
import type { FloorLink, RoomState } from "#shared/model.ts";
import { linkDir } from "#shared/rules/floorLinks.ts";
import { aboutOf, Act, ActionRow, ChooseOne, Foot, Go, Line, Remove, TurnOn } from "../../components/kinds/index.ts";
import { Help } from "../../components/Panel.tsx";
import { PaneHeader } from "../../components/SheetHeader.tsx";
import type { Camera, Insets, Size } from "../../lib/camera.ts";
import { openlyLinked } from "../../canvas/firstSight.ts";
import { isComposing } from "../../lib/composing.ts";
import { isCoarsePointer } from "../../lib/device.ts";
import { sceneGrid } from "#shared/rules/grid.ts";
import { theme } from "../../lib/theme.ts";
import { paneDockFits, useAlertsLane, usePublishPaneLane } from "../../pages/fold.ts";
import { PaneDockRow, usePaneDock } from "../../pages/RoomDock.tsx";
import { useSheetSwipe } from "../../lib/sheetSwipe.ts";
import { useRoomScope } from "../../state/scope.ts";
import type { RoomActions } from "../../state/types.ts";
import { useRoomActions, useRoomView } from "../../state/view.ts";
import { requestPan } from "../encounter/pan.ts";
import { LINK_PANE_ATTR } from "../floors/ids.ts";
import { goToFloor, HIDDEN_SWITCH, hiddenHelp, KIND_GROUP, KIND_NAMES, LOCKED_SWITCH, lockedHelp, notReachedLine, PANE_KINDS, paneName, paneTitle, REMOVE_BOTH } from "../floors/linkWords.ts";
import { playersAt } from "../scenes/floorWords.ts";
import { trapScreenBox } from "../traps/paneBox.ts";
import { boxCenter, zoneBox } from "../traps/rules.ts";
import { paneEscape, panePlacement, sheetPanAnchor, SHEET_BELOW_PX } from "./labelEdit.ts";
import { useReturnOnClose } from "../../lib/opener.ts";
import { heightAsSheet, PANE_HEIGHT_UNMEASURED } from "./labelPaneFrame.ts";
import { scrollingPaneFrame } from "./PaneFrames.tsx";
import { HANDLE_PX, judgeChange, lineUpWords, otherSquaresLine, sameRect } from "./linkTap.ts";
import { linkPaneSlot } from "./store.ts";
import { usePaneBack } from "./usePaneBack.ts";
import { usePaneHeight } from "./usePaneHeight.ts";

const KINDS = PANE_KINDS.map((value) => ({ value, label: KIND_NAMES[value] }));

/**
 * An end's pane in Between floors (docs/design/design-v1-floors.md phase 2,
 * 7.2), for the DM: its kind, whether it is locked, whether players see it
 * (phase 4, 8.1), where players stand with the floor it leads to, Go to
 * that floor, and Remove. An opening's pane has no Kind, Locked or Hidden
 * (phase 4, 3): the server turns no opening into stairs or the reverse, and
 * an opening is never locked or hidden. Where the far end of stairs or a
 * ladder lies on other squares (phase 4, 8.2), it says so and offers to line
 * this end up with it. It hangs beside the squares on a
 * wide screen and is a bottom sheet on a phone, as the label pane is
 * (labelEdit.ts panePlacement).
 *
 * Each choice is sent as it is made, to both ends, as one `floorLink.update`
 * and so one step to undo. The pane opens on Kind, and Escape closes it.
 */
export default function LinkPane(props: { link: FloorLink; camera: Camera; viewport: Size; insets: Insets; onClose(): void }) {
  const { link, camera } = props;
  const paneRef = useRef<HTMLDivElement>(null);
  // Closed with focus inside or fallen to the page, focus goes back to what opened the pane, else the map (lib/opener.ts).
  useReturnOnClose(paneRef);
  const closeRef = useRef(props.onClose);
  closeRef.current = props.onClose;
  usePaneBack(paneRef, () => closeRef.current());
  const scene = useRoomView((s) => s.view?.scenes[link.sceneId]);
  const chunks = useRoomView((s) => s.view?.buildChunks);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target instanceof HTMLElement ? e.target : null;
      const editing = target !== null && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
      const escape = paneEscape({
        key: e.key,
        handled: e.defaultPrevented,
        dialogOpen: document.querySelector('[aria-modal="true"]') !== null,
        editingElsewhere: editing && !paneRef.current?.contains(target),
        composing: isComposing(e),
      });
      if (!escape) return;
      e.preventDefault();
      // The board takes no focus of its own, so closing lets go of the pane's control and leaves the keys to the room.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /** The pane's height once laid out, which placing it and panning to its squares wait for. */
  const height = usePaneHeight(paneRef);

  const grid = sceneGrid({ gridShape: scene?.gridShape });
  const trapLike = { zone: { cells: [link.rect] }, sceneId: link.sceneId };
  // The pane keeps clear of the corner handle that hangs off the end's bottom right (linkTap.ts handleOf), so it never covers the handle.
  const squares = trapScreenBox(grid, trapLike, chunks ?? {}, camera);
  const box = { ...squares, x1: squares.x1 + HANDLE_PX, y1: squares.y1 + HANDLE_PX };
  const sheet = props.viewport.width < SHEET_BELOW_PX;
  const dock = usePaneDock(sheet, paneDockFits({ viewport: props.viewport, insets: props.insets }), paneRef);
  const insets = dock.reserve > 0 ? { ...props.insets, top: props.insets.top + dock.reserve } : props.insets;
  const lane = useAlertsLane(props.viewport);
  const place = panePlacement({ viewport: props.viewport, insets, box, height: height ?? PANE_HEIGHT_UNMEASURED, lane });
  usePublishPaneLane(place.kind === "card" ? (place.lane ?? null) : null, () => closeRef.current());

  // A bottom sheet brings the squares it opened for into view above it, once per end.
  const scope = useRoomScope();
  const pannedFor = useRef<string | null>(null);
  useEffect(() => {
    if (place.kind !== "sheet" || height === null || pannedFor.current === link.id) return;
    pannedFor.current = link.id;
    const anchor = sheetPanAnchor({ viewport: props.viewport, insets, sheetHeight: heightAsSheet(paneRef.current, height), box });
    const world = zoneBox(grid, trapLike, chunks ?? {});
    if (anchor && world) requestPan(scope, { sceneId: link.sceneId, how: "anchor", ...boxCenter(world), anchor });
  });

  const swipe = useSheetSwipe(paneRef, { enabled: sheet, onClose: () => closeRef.current(), item: link.id, clip: "foot", riders: dock.riders });

  return (
    <>
      <div
        ref={paneRef}
        role="dialog"
        aria-label={paneName(link.kind)}
        data-map-pane=""
        data-pane-body=""
        {...{ [LINK_PANE_ATTR]: link.id }}
        style={scrollingPaneFrame(place)}
      >
        {/* Keyed by end, so a Remove that asks never carries over to the next end tapped. */}
        <LinkEditor key={link.id} link={link} sheet={sheet} onClose={props.onClose} controls={swipe.controls} />
      </div>
      {dock.summary && place.kind === "sheet" ? <PaneDockRow ref={dock.row} pane={paneRef} bottom={place.bottom} summary={dock.summary} onClose={() => closeRef.current()} /> : null}
    </>
  );
}

/** Go to, pressed: shows the DM the floor at the other end, and the screens that follow them where every player has this one. */
export function goThrough(link: Pick<FloorLink, "id" | "to">, view: RoomState | null, actions: Pick<RoomActions, "showFloor">): void {
  actions.showFloor(link.to, openlyLinked(view, link.id) ? "floor" : undefined);
}

function LinkEditor(props: { link: FloorLink; sheet: boolean; onClose(): void; controls: Parameters<typeof PaneHeader>[0]["controls"] }) {
  const { link } = props;
  const actions = useRoomActions();
  const scope = useRoomScope();
  const kindRef = useRef<HTMLDivElement>(null);
  const goRef = useRef<HTMLButtonElement>(null);
  const far = useRoomView((s) => s.view?.scenes[link.to]);
  const dir = useRoomView((s) => (s.view ? linkDir(s.view, link) : null)) ?? "up";
  const at = useRoomView((s) => (s.view && far ? playersAt(s.view, far) : null));
  const farName = far?.floor?.name ?? far?.name ?? "the other floor";
  const view = useRoomView((s) => s.view);
  const pair = view?.floorLinks?.[link.pair];
  const apart = pair !== undefined && !sameRect(pair.rect, link.rect);

  // The pane opens on Kind, and an opening's, which has none, on Go to. A phone would throw its keyboard up over the map for a text field, but a choice takes none, so only a mouse's focus is moved, to keep a touch from a ring.
  useEffect(() => {
    if (isCoarsePointer()) return;
    (kindRef.current?.querySelector<HTMLInputElement>("input:checked, input") ?? goRef.current)?.focus();
  }, []);

  const update = (patch: { kind?: FloorLink["kind"]; locked?: boolean; hidden?: boolean }) => actions.dispatch({ t: "floorLink.update", linkId: link.id, patch });
  const opening = link.kind === "opening";
  const goTo = () => {
    goThrough(link, view, actions);
    // The other end, on the floor now shown, is the one whose pane stays open.
    scope.get(linkPaneSlot).setState({ linkId: link.pair });
  };
  const lineUp = () => {
    if (pair) actions.dispatch({ t: "floorLink.update", linkId: link.id, patch: { rect: { ...pair.rect } } });
  };
  // The rules may refuse the far end's squares for this floor, as a drag onto them is refused: the reason shows and the button waits.
  const lineUpWhy = apart && view && pair ? judgeChange(view, link, { rect: pair.rect }) : null;
  const remove = () => {
    actions.dispatch({ t: "floorLink.delete", linkId: link.id });
    props.onClose();
  };

  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}>
      {/* Two lines, so a long title such as "Opening down to Ground floor" reads whole in the card's width. */}
      <PaneHeader title={<span role="heading" aria-level={2}>{paneTitle(dir, link.kind, farName)}</span>} lines={2} closeLabel="Close" onClose={props.onClose} grab={props.sheet} controls={props.controls} />
      <Line>
        <Go ref={goRef} onClick={goTo}>
          {goToFloor(farName)}
        </Go>
      </Line>
      {opening ? null : (
        <>
          <div ref={kindRef} style={{ display: "flex", alignItems: "center", gap: theme.space(2) }}>
            <span style={{ flex: 1, color: theme.color.textMuted }}>{KIND_GROUP}</span>
            <ChooseOne<FloorLink["kind"]> label={KIND_GROUP} value={link.kind} choices={KINDS} onChange={(kind) => update({ kind })} />
          </div>
          <TurnOn help={lockedHelp(link.kind)} on={link.locked === true} onChange={(locked) => update({ locked })}>
            {LOCKED_SWITCH}
          </TurnOn>
          <TurnOn help={hiddenHelp(link.kind)} on={link.hidden === true} onChange={(hidden) => update({ hidden })}>
            {HIDDEN_SWITCH}
          </TurnOn>
        </>
      )}
      {apart ? (
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(1) }}>
          <Help>{otherSquaresLine(farName)}</Help>
          <Line>
            <Act why={lineUpWhy ?? undefined} onClick={lineUp}>
              {lineUpWords(farName)}
            </Act>
          </Line>
          {lineUpWhy !== null ? <Help>{lineUpWhy}</Help> : null}
        </div>
      ) : null}
      {at === "not" ? <Help>{notReachedLine(farName, dir, link.kind)}</Help> : null}
      <Foot card>
        <ActionRow
          away={
            <Remove about={aboutOf(link.id, link.pair)} onRemove={remove}>
              {REMOVE_BOTH}
            </Remove>
          }
        />
      </Foot>
    </div>
  );
}
