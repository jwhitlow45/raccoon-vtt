import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { Act } from "../../components/kinds/index.ts";
import { LoadBoundary, LoadFailureNotice, type FallbackProps } from "../../components/LoadBoundary.tsx";
import { Notice } from "../../components/Notice.tsx";
import { popoverTakesEscape } from "../../components/Popover.tsx";
import { StatusBand } from "../../components/StatusBand.tsx";
import { useBackClose } from "../../lib/backClose.ts";
import { holdBoardScale, type BoardScaleHold } from "../../lib/boardScale.ts";
import { isComposing } from "../../lib/composing.ts";
import { escapeIsTaken } from "../../lib/escapeFirst.ts";
import { ROOM_PREVIEW } from "../../lib/handBack.ts";
import { useModalDialog } from "../../lib/modalDialog.ts";
import { retryableLazy } from "../../lib/retryableLazy.ts";
import { useUiScale } from "../device/settings.ts";
import { BOARD_SCOPE, theme } from "../../lib/theme.ts";
import { Room } from "../../pages/Room.tsx";
import { browserEnv, createRoomSocket, previewSocketUrl, type RoomSocket } from "../../state/socket.ts";
import { createRoomStore, type RoomStore } from "../../state/store.ts";
import { useRoomReload } from "../../state/roomReload.ts";
import { useScoped } from "../../state/scope.ts";
import type { RoomView } from "../../state/types.ts";
import { RoomProvider, useAssets, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import type { DisplayScreenProps } from "../display/DisplayRoom.tsx";
import { dialogAbove, openDialogs, sheetHoldsEscape } from "../display/previewKeys.ts";
import { newDisplayUiScale } from "../display/remember.ts";
import { SHORT_LANDSCAPE_MAX, useTopBars } from "../encounter/band.ts";
import { chromeZoom, useLayoutSize } from "../device/layout.ts";
import { audienceScene, createPreview, previewOfTarget, PREVIEW_REFUSED, previewRoom, PREVIEW_SAVED, previewWords, watchPreviewLoad, type Preview, type PreviewLoad, type PreviewWords } from "./preview.ts";
import { PreviewContext, type PreviewNotice, type PreviewOf } from "./previewContext.ts";
import { PreviewWait } from "./PreviewWait.tsx";
import { viewAsSlot } from "./viewAs.tsx";
import { coverRoomForPreview } from "../weather/store.ts";

/** The table display's page, in the display's own chunk. Preloaded for a DM, as their panels are, so a preview opens after a redeploy too. */
const DisplayScreen = retryableLazy<DisplayScreenProps>(() => import("../display/DisplayRoom.tsx").then((m) => ({ default: m.DisplayScreen })), { roles: ["dm"] });

const FLASH_MS = 2_000;

/** The preview's own store, and the read-only room drawn from it. */
type Live = { room: RoomStore; preview: Preview };

/**
 * The DM's one preview, wherever it was opened from (viewAs.tsx): the DM
 * panel's picker, a token's bar or its panel. The Room page mounts it for
 * the DM only. It reads the player's name from the room as it changes. It
 * tells the room for as long as it is open, loading and failed included,
 * so a reload that starts by itself waits until the DM leaves it
 * (state/socket.ts reloadWaits).
 */
export function ViewAsHost() {
  const viewAs = useScoped(viewAsSlot);
  const target = useStore(viewAs.store, (s) => s.target);
  const liveName = useRoomView((s) => (target?.kind === "member" ? s.view?.members[target.memberId]?.name : undefined));
  const returnFocus = useMemo(() => ({ current: target?.returnFocus ?? null }), [target]);
  const ui = useRoomUi();
  const open = target !== null;
  // A layout effect, so the room knows before the view is painted.
  useLayoutEffect(() => {
    if (!open) return;
    ui.setViewingAs(true);
    return () => ui.setViewingAs(false);
  }, [open, ui]);
  if (!target) return null;
  const of = previewOfTarget(target, liveName);
  const shared = { words: previewWords(of), onExit: viewAs.exit, returnFocus };
  return target.kind === "tv" ? <TvPreview {...shared} of={of} /> : <PlayerPreview {...shared} of={of} />;
}

type PreviewProps = {
  of: PreviewOf;
  words: PreviewWords;
  onExit(): void;
  /** Where focus goes on Exit: the control that opened it (viewAs.tsx), which may not be what held focus as it opened. */
  returnFocus?: RefObject<HTMLElement | null>;
};

/**
 * "View as a player": the whole Room page again, over the DM's, drawn from
 * that player's own projection, which a socket of its own asks the server
 * for (docs/design/design-v1-per-player-vision.md 7.4, preview.ts), with every
 * action refused. It is the real page, top bar, toolbar and panels
 * included, so the DM sees what that player can see on any scene, fog
 * and all, and nothing more. It keeps its own framing, so it is not a
 * mirror of the player's screen. The DM's own socket and tools stay as
 * they are. Until the player's snapshot lands it says it is loading,
 * after the shared delay, and after 10 s, or a socket that closed first,
 * that it could not load, with Try again, and Exit in the banner.
 *
 * The page always fills the viewport, so the banner floats over the map
 * just under the top bar, and a cream frame marks the whole screen as a
 * preview. A refused tap makes the banner say so, in place of a toast.
 * The banner is a Notice in the highlight tone, which keeps the cream
 * whatever the DM's color and puts the focus ring on Exit in ink.
 *
 * The banner stays here, outside the previewed page, so a blackout and the
 * ended screen keep its Exit. The page places it among its own notices
 * (pages/Room.tsx, docs/design/design-v1-bar-dock.md 1.3): it hears the banner's
 * height and answers with where it goes, left of the lane the token bar
 * and the alerts column share, so it never covers a card (LPD-DESK-6).
 * While the page answers nothing (a blackout, the ended screen, the first
 * frame) or wants it spanning, it sits centered under the top bars, and
 * the page's own notices and the column start below it.
 *
 * View as the party is the same page, drawn as a player with no character
 * of their own gets it (docs/design/design-v1-audience-previews.md 3).
 */
export function PlayerPreview(props: PreviewProps) {
  const { of, words, onExit } = props;
  const { kind, memberId, name } = of;
  // The bars the previewed page draws over the map, the top bar and a phone's turn band, as the DM's own view has them: a fight shows in both or neither, outside a blackout.
  const topBars = useTopBars();
  const noticeRef = useRef<HTMLDivElement>(null);
  const [noticeHeight, setNoticeHeight] = useState(0);
  const [placed, setPlaced] = useState<{ left: number; width: number } | null>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const el = noticeRef.current;
    if (!el) return;
    const measure = () => setNoticeHeight(el.getBoundingClientRect().height);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const notice = useMemo<PreviewNotice>(
    () => ({
      height: noticeHeight,
      place: (box) => setPlaced((prev) => (prev === box || (prev && box && prev.left === box.left && prev.width === box.width) ? prev : box)),
      slot: setSlot,
    }),
    [noticeHeight],
  );
  const dmRoom = useRoomStore();
  const context = useMemo(() => ({ kind, memberId, name, notice, dmRoom }), [kind, memberId, name, notice, dmRoom]);
  const { live, load, flash, retry } = usePreviewRoom(of);
  const assets = useAssets();
  const zoom = useUiScale();
  const banner = <Banner of={of} live={live} flash={flash} float onExit={onExit} />;

  return (
    <PreviewDialog label={words.dialog} onExit={onExit} returnFocus={props.returnFocus}>
      {live && load === "loaded" ? (
        <PreviewContext.Provider value={context}>
          <RoomProvider store={live.preview.store} actions={live.preview.actions} ui={live.preview.ui} assets={assets}>
            <Room />
          </RoomProvider>
        </PreviewContext.Provider>
      ) : (
        <PreviewWait words={words} failed={load === "failed"} zoom={zoom} onRetry={retry} />
      )}
      <Frame />
      <div
        ref={noticeRef}
        style={{
          position: "fixed",
          zIndex: 2,
          // Just under the Room page's top bar and its turn band, which take the interface size.
          top: `calc(${theme.safe.top} * ${zoom} + ${(topBars + 8) * zoom}px)`,
          ...(placed ? { left: placed.left, width: placed.width } : { left: "50%", transform: "translateX(-50%)", width: `min(${theme.layout.notice}px, calc(100% - ${theme.space(6)}px))` }),
          fontFamily: theme.font.body,
        }}
      >
        {slot ? null : banner}
      </div>
      {slot ? createPortal(<div style={{ width: "100%", maxWidth: theme.layout.notice, pointerEvents: "auto", fontFamily: theme.font.body }}>{banner}</div>, slot) : null}
    </PreviewDialog>
  );
}

/**
 * The colors of a TV's page. A TV draws dark whatever the device chose
 * (features/display/DisplayHold.tsx), and in the crest's accent, since a
 * display is no member with a color of its own. `initial` lets go of the
 * DM's accent, which the DM's page sets on the document.
 */
const TV_SCOPE: CSSProperties = {
  ...BOARD_SCOPE,
  ...Object.fromEntries(["--rvtt-board-accent", "--rvtt-board-on-accent", "--rvtt-board-accent-tint", "--rvtt-board-selection"].map((name) => [name, "initial"])),
};

/**
 * "View as the TV": the table display's own page over the DM's room, drawn
 * from what the server sends a TV (docs/design/design-v1-audience-previews.md
 * 3 and 6), with every control that would act on this device or on a real
 * TV left out (DisplayRoom.tsx `preview`). The banner is a strip above the
 * page, not over it, so the TV's turn and date stand whole at its top.
 *
 * The page takes the size a new TV would pick, and the DM's interface size
 * the banner alone. The map reads its text size from lib/boardScale.ts,
 * which this holds from its first render to its last, so nothing on the
 * page paints at another size and the DM's own board has its size back on
 * Exit, whatever changed meanwhile.
 */
export function TvPreview(props: PreviewProps) {
  const { of, words, onExit } = props;
  const { kind, memberId, name } = of;
  const dmRoom = useRoomStore();
  const context = useMemo(() => ({ kind, memberId, name, dmRoom }), [kind, memberId, name, dmRoom]);
  const { live, load, flash, retry } = usePreviewRoom(of);
  const assets = useAssets();
  const zoom = useUiScale();
  const size = newDisplayUiScale(useWindowHeight());
  const hold = useRef<BoardScaleHold | null>(null);
  const first = useRef(size);
  useLayoutEffect(() => {
    const held = holdBoardScale(first.current);
    hold.current = held;
    return () => held.release();
  }, []);
  useLayoutEffect(() => hold.current?.set(size), [size]);
  // Read before the preview's own dialog opens: a modal that comes later is over the preview, and takes the keys (display/previewKeys.ts).
  const [under] = useState(openDialogs);
  const wait = (failed: boolean, onRetry: () => void) => <PreviewWait words={words} failed={failed} zoom={zoom} onRetry={onRetry} />;

  return (
    <PreviewDialog label={words.dialog} onExit={onExit} returnFocus={props.returnFocus}>
      <div style={{ height: "100%", display: "flex", flexDirection: "column" }}>
        <div data-preview-strip="" style={{ flex: "none", position: "relative", zIndex: 2, padding: `${theme.safe.top} ${theme.safe.right} 0 ${theme.safe.left}`, fontFamily: theme.font.body }}>
          <div style={{ ...chromeZoom(zoom), padding: theme.space(2) }}>
            <Banner of={of} live={live} flash={flash} onExit={onExit} />
          </div>
        </div>
        {/* The strip keeps clear of a phone's notch, so the page under it has none to keep clear of. */}
        <div data-preview-tv="" style={{ flex: 1, minHeight: 0, position: "relative", isolation: "isolate", overflow: "hidden", ["--rvtt-safe-top" as string]: "0px" }}>
          {live && load === "loaded" ? (
            <PreviewContext.Provider value={context}>
              <LoadBoundary fallback={(f) => <PageFailed {...f} zoom={zoom} />}>
                <Suspense fallback={wait(false, retry)}>
                  <RoomProvider store={live.preview.store} actions={live.preview.actions} ui={live.preview.ui} assets={assets} display>
                    <div style={{ ...TV_SCOPE, position: "absolute", inset: 0 }}>
                      <DisplayScreen roomId={live.preview.store.getState().roomId} followDm={live.room.followDm} preview size={size} under={under} />
                    </div>
                  </RoomProvider>
                </Suspense>
              </LoadBoundary>
            </PreviewContext.Provider>
          ) : (
            wait(load === "failed", retry)
          )}
        </div>
      </div>
      <Frame />
    </PreviewDialog>
  );
}

/** The TV's page did not load. Its Reload takes the DM's own page too, so it waits for what that has not saved (state/roomReload.ts). */
function PageFailed(props: FallbackProps & { zoom: number }) {
  const { zoom, ...failure } = props;
  const reload = useRoomReload();
  return (
    <div style={{ ...BOARD_SCOPE, position: "absolute", inset: 0, display: "grid", placeItems: "center", padding: theme.space(4), fontFamily: theme.font.body, color: theme.color.text }}>
      <div style={{ ...chromeZoom(zoom), maxWidth: 420, minWidth: 0 }}>
        <LoadFailureNotice {...failure} {...reload} subject="The TV's page" />
      </div>
    </div>
  );
}

/** The window's height, as a TV picking its size for the first time reads it. */
function useWindowHeight(): number {
  return useSyncExternalStore(subscribeResize, windowHeight, windowHeight);
}
const windowHeight = () => window.innerHeight;
function subscribeResize(listener: () => void): () => void {
  window.addEventListener("resize", listener);
  return () => window.removeEventListener("resize", listener);
}

/**
 * The preview's socket and store, the read-only room over them, where its
 * wait stands, and whether a refused tap was just made. `retry` opens it
 * anew, with a fresh store and socket.
 */
function usePreviewRoom(of: PreviewOf): { live: Live | null; load: PreviewLoad; flash: boolean; retry(): void } {
  const roomId = useRoomView((s) => s.roomId);
  const [live, setLive] = useState<Live | null>(null);
  const [load, setLoad] = useState<PreviewLoad>("loading");
  const [flash, setFlash] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { kind, memberId, name } = of;
  // The DM's own board is covered while this shows, so its weather waits and the preview's board draws its own (docs/design/design-v1-weather.md 5.2).
  useEffect(() => coverRoomForPreview(), []);

  // Made in an effect, so a development double mount disposes the first one. Another player means a new socket, a new name does not.
  const nameRef = useRef(name);
  nameRef.current = name;
  useEffect(() => {
    // The server answers the TV's view as a player's, so the store is told it is a TV's.
    const room = createRoomStore({ roomId, you: { memberId, role: "player" }, ...(kind === "tv" ? { display: true as const } : null) });
    // Until the snapshot lands the socket retries nothing (state/socket.ts previewOf), so the wait ends in its close or here.
    setLoad("loading");
    let socket: RoomSocket | null = null;
    const wait = watchPreviewLoad(room.store, { stop: () => socket?.dispose(), onChange: setLoad });
    socket = createRoomSocket({ url: previewSocketUrl(roomId, kind === "member" ? memberId : { preview: kind }), room: previewRoom(room, wait), env: browserEnv(), previewOf: memberId });
    socket.start();
    const preview = createPreview(room.store, memberId, {
      name: nameRef.current,
      showFloor: (sceneId) => room.showFloor(sceneId),
      onRefuse: () => {
        setFlash(true);
        if (flashTimer.current) clearTimeout(flashTimer.current);
        flashTimer.current = setTimeout(() => setFlash(false), FLASH_MS);
      },
    });
    setLive({ room, preview });
    return () => {
      wait.dispose();
      preview.dispose();
      socket.dispose();
      room.dispose();
      if (flashTimer.current) clearTimeout(flashTimer.current);
      setLive(null);
    };
  }, [roomId, kind, memberId, attempt]);
  return { live, load, flash, retry: () => setAttempt((n) => n + 1) };
}

const NOT_OPEN = createStore<Pick<RoomView, "view">>(() => ({ view: null }));

/** What the preview is, by what the previewed audience itself was sent, and that nothing in it is saved, which a refused tap says louder for a moment, with Exit. */
function Banner(props: { of: PreviewOf; live: Live | null; flash: boolean; float?: boolean; onExit(): void }) {
  const { flash } = props;
  const view = useStore(props.live?.preview.store ?? NOT_OPEN, (s) => s.view);
  const words = useMemo(() => previewWords(props.of, audienceScene(view)), [props.of, view]);
  // Short on a short screen, as the room's own lasting notices. Its lead, whose view it is, takes two lines where a narrow phone at 130% needs them (components/Notice.tsx).
  const compact = useLayoutSize().height < SHORT_LANDSCAPE_MAX;
  return (
    <Notice
      tone="highlight"
      float={props.float}
      compact={compact}
      role="status"
      lead={words.title}
      action={
        // On the cream a Leave's plain words would be light on light. An Act brings a ground of its own.
        <Act onClick={props.onExit}>Exit</Act>
      }
    >
      {words.about ? `${words.about} ` : null}
      {flash ? <strong>{PREVIEW_REFUSED}</strong> : PREVIEW_SAVED}
      {words.after ? ` ${words.after}` : null}
    </Notice>
  );
}

/** The cream edge that marks the whole screen as a preview. */
function Frame() {
  return (
    <>
      <div aria-hidden style={{ position: "fixed", inset: 0, zIndex: 1, pointerEvents: "none", border: `4px solid ${theme.color.accentSoft}` }} />
      {/* The home-screen app's strip under its status bar on a light page: App's own cannot rise over the top layer, and the preview's room covers this dialog's ground. */}
      <StatusBand />
    </>
  );
}

/** A preview's dialog, over the whole screen. */
function PreviewDialog(props: { label: string; onExit(): void; returnFocus: RefObject<HTMLElement | null> | undefined; children: ReactNode }) {
  // A modal dialog (lib/modalDialog.ts), so the DM's own room behind it is inert and Escape leaves the preview.
  // It holds a whole Room page, whose chrome takes the interface size itself and whose map must not.
  const dialog = useRef<HTMLDialogElement>(null);
  // Android's Back leaves the preview, once the previewed page has none of its own sheets open, and never closes the DM's sheet under it, one that comes up meanwhile too.
  useBackClose(true, props.onExit, "preview");
  // A panel's sheet open in the page, or come up under this dialog, keeps the browser from asking it, so the key is heard here (display/previewKeys.ts sheetHoldsEscape).
  const [under] = useState(openDialogs);
  const exit = useRef(props.onExit);
  exit.current = props.onExit;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = dialog.current;
      if (!el || e.key !== "Escape" || e.defaultPrevented || isComposing(e) || !sheetHoldsEscape(el) || dialogAbove(el, under)) return;
      // A menu or a question in the page takes the key for itself.
      if (popoverTakesEscape(e.target) || escapeIsTaken(e.target)) return;
      // So does the TV's menu, in a listener of its page that hears the key after this one.
      if (el.querySelector("[data-preview-tv]")?.querySelector('[role="menu"]')) return;
      e.preventDefault();
      exit.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [under]);
  useModalDialog(dialog, { onClose: props.onExit, returnFocus: props.returnFocus, zoom: false, holdsRoom: true });
  return createPortal(
    <dialog
      ref={dialog}
      {...{ [ROOM_PREVIEW]: "" }}
      aria-modal="true"
      aria-label={props.label}
      tabIndex={-1}
      style={{
        position: "fixed",
        inset: 0,
        width: "100%",
        height: "100%",
        maxWidth: "none",
        maxHeight: "none",
        margin: 0,
        padding: 0,
        border: "none",
        background: theme.color.stage,
        color: theme.color.text,
        outline: "none",
        overflow: "hidden",
      }}
    >
      {props.children}
    </dialog>,
    document.body,
  );
}
