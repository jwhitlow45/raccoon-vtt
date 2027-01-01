import { pointerWords } from "../../lib/pointerWords.ts";
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { useStore } from "zustand";
import { clockNow } from "#shared/calendar.ts";
import type { Handout } from "#shared/model.ts";
import { MapStage } from "../../canvas/Stage.tsx";
import { SceneLoadingOverlay } from "../../canvas/SceneLoading.tsx";
import { ConnectionDot } from "../../components/ConnectionStatus.tsx";
import { CutName } from "../../components/CutName.tsx";
import { Said } from "../../components/kinds/Said.tsx";
import { Loading } from "../../components/Loading.tsx";
import { Notice } from "../../components/Notice.tsx";
import { useArmed } from "../../components/useArmed.ts";
import { VISUALLY_HIDDEN } from "../../lib/a11y.ts";
import { api, ApiError, displayAssetUrl, type AssetVariant } from "../../lib/api.ts";
import { fitRect, NO_INSETS, type Camera, type Rect, type Size } from "../../lib/camera.ts";
import { viewBox, type View } from "../../lib/view.ts";
import { BANNER_DELAY_MS, type ConnectionState } from "../../lib/connection.ts";
import { revealedMask } from "../../lib/fogTiles.ts";
import { browserBuildReload } from "../../lib/buildReload.ts";
import { liftIn } from "../../canvas/boardPick.ts";
import { coversSlot, leaveReader } from "../../canvas/covers.ts";
import { useBoardScale } from "../../canvas/useBoardText.ts";
import { enterFullscreen, exitFullscreen, fullscreenSupported, useFullscreen } from "../../lib/fullscreen.ts";
import { holdKey } from "../../lib/heldKey.ts";
import { navigate } from "../../lib/navigation.ts";
import { sceneGate } from "../../lib/scene.ts";
import { theme } from "../../lib/theme.ts";
import { useWakeLock } from "../../lib/wakeLock.ts";
import { createRoomActions } from "../../state/actions.ts";
import { RoomScope, RoomScopeProvider, useRoomScope } from "../../state/scope.ts";
import { browserEnv, createRoomSocket, roomSocketUrl } from "../../state/socket.ts";
import { createRoomStore, type RoomStore } from "../../state/store.ts";
import type { Ended, RoomActions, You } from "../../state/types.ts";
import { RoomProvider, useRoomView, type AssetSource } from "../../state/view.ts";
import { chipName } from "../clock/words.ts";
import { usePreview } from "../dm/previewContext.ts";
import { closedSlot, closedStorageKey, closeHandout, loadClosed } from "../handouts/closed.ts";
import { nextPopup, showingKey } from "../handouts/handouts.ts";
import { useXCard, XCardHost } from "../xcard/XCardHost.tsx";
import { UI_SCALES, uiScaleLabel, useAnimatedMaps, useUiScale, useWeatherMode, WEATHER_MODE_WORDS, WEATHER_MODES } from "../device/settings.ts";
import { useServerAnimatedMaps } from "../animmap/status.ts";
import { ANIMATED_MAPS_CHOICES, ANIMATED_MAPS_LABEL, ANIMATED_MAPS_WORDS } from "../animmap/words.ts";
import { choiceOf, choiceWords, isoOffered, pickOf, previewViewSlot, TURN_LEFT, TURN_LEFT_DESCRIPTION, TURN_RIGHT, TURN_RIGHT_DESCRIPTION, VIEW_CHOICES, VIEW_GROUP } from "../view/choice.ts";
import { displayViewKey } from "../view/store.ts";
import { SuggestionHelp, useViewChoice, useViewVoice, ViewVoice, type ViewChoiceState } from "../view/ViewMenu.tsx";
import { useWeatherVoice } from "../weather/WeatherVoice.ts";
import { useFloorVoice } from "../floors/useFloors.ts";
import { SoundHost } from "../sound/engine/SoundHost.tsx";
import { somethingToHear, useSoundHere } from "../sound/engine/store.ts";
import { NewDmLinkHold } from "../dm/newDmLink.ts";
import {
  BANNER_SHARE,
  bannerStacks,
  clearUnder,
  displayPress,
  endedText,
  displaySeen,
  fitMapTarget,
  followCamera,
  MENU_ASKS_MS,
  MENU_MS,
  previewKey,
  refitAt,
  showsWhole,
  turnBanner,
  VOLUME_CHOICES,
  volumeChosen,
  type DisplayMode,
  type VolumeChoice,
} from "./logic.ts";
import {
  chooseDisplayAnimatedMaps,
  chooseDisplaySound,
  chooseDisplayUiScale,
  chooseDisplayVolume,
  chooseDisplayWeather,
  forgetDisplayRoom,
  keepDisplayDate,
  keepDisplayMode,
  keepDisplayTurn,
  NEW_DISPLAY,
  readDisplayDate,
  readDisplayMode,
  readDisplayTurn,
  rememberedDisplayRoom,
  useDisplayAnimatedMaps,
  useDisplaySound,
  useDisplayTextSize,
  useDisplayVolume,
  useDisplayWeather,
} from "./remember.ts";
import { DisplayMain } from "./DisplayMain.tsx";
import { HandoutFrame, useHandoutBar } from "./HandoutFrame.tsx";
import { dialogAbove, keyPlace } from "./previewKeys.ts";
import { TvButton } from "./TvButton.tsx";
import { TV_RING, TvAct, TvChoose, TvLeaves, TvQuestion, TvRow, TvTurnOn } from "./TvMenu.tsx";
import { TV_TEXT } from "./tvType.ts";
import { useBoxSize } from "./useBoxSize.ts";
import { useLabels } from "../../state/labels.ts";

/**
 * A table display's room (docs/design/design-v1-dm-tools.md 3.1): the player scene
 * full screen, as a player who owns nothing gets it, with no bars, toolbar,
 * panels, chips, toasts, log, roll requests or initiative strip. It mounts
 * the room's own canvas, and reads everything through the display's session
 * alone: its socket asks for `as=display`, and its images come through the
 * display route, so what it draws is exactly what players get.
 *
 * The DM's "View as the TV" (features/dm/PlayerPreview.tsx TvPreview,
 * docs/design/design-v1-audience-previews.md 6) draws the same page inside
 * the DM's own, over a store of its own, in the browser that may hold a
 * real TV's session. Under its PreviewContext the page starts at a new TV's
 * choices and keeps them in memory, and draws and runs nothing that acts on
 * this device, on that session or on another TV: no stored choice, sound,
 * wake lock, voice, Full screen or Leave.
 */

/** Who this display is, asked again after a 4001 close. A display grant still on file means the socket reconnects. */
async function recheck(roomId: string): Promise<You | null> {
  try {
    const me = await api.getDisplayMe(roomId);
    return { memberId: me.memberId, role: "player" };
  } catch (err) {
    if (err instanceof ApiError && [401, 403, 404].includes(err.status)) return null;
    throw err;
  }
}

type Live = { room: RoomStore; actions: RoomActions };

export default function DisplayRoom(props: { roomId: string; memberId: string }) {
  const { roomId, memberId } = props;
  const [live, setLive] = useState<Live | null>(null);
  useDisplayTextSize();
  useDisplayWeather();
  useDisplayAnimatedMaps();
  useEffect(() => {
    // A display's projection is a player's who owns nothing, so its store holds the player role (state/store.ts).
    const room = createRoomStore({ roomId, you: { memberId, role: "player" } });
    const socket = createRoomSocket({ url: `${roomSocketUrl(roomId)}&as=display`, room, env: browserEnv(), recheck: () => recheck(roomId), buildReload: browserBuildReload() });
    socket.start();
    setLive({ room, actions: createRoomActions(room, socket) });
    return () => {
      socket.dispose();
      room.dispose();
      setLive(null);
    };
  }, [roomId, memberId]);
  const assets = useMemo<AssetSource>(() => ({ url: (assetId: string, variant: AssetVariant) => displayAssetUrl(roomId, assetId, variant) }), [roomId]);
  if (!live) return <div style={{ position: "fixed", inset: 0, background: theme.color.stage }} />;
  return (
    <RoomProvider store={live.room.store} actions={live.actions} ui={live.room.ui} assets={assets} display>
      <DisplayScreen roomId={roomId} followDm={live.room.followDm} />
    </RoomProvider>
  );
}

export type DisplayScreenProps = {
  roomId: string;
  followDm(on: boolean): void;
};

export function DisplayScreen(props: DisplayScreenProps) {
  const [scope] = useState(() => new RoomScope());
  useEffect(() => () => scope.dispose(), [scope]);
  const ended = useRoomView((s) => s.ended);
  const preview = usePreview() !== null;
  useNoGestureZoom();
  // An ended preview is its own dialog's to tell, never a TV signed out.
  if (ended && !preview) return <DisplayEnded ended={ended} roomId={props.roomId} />;
  return (
    <RoomScopeProvider scope={scope}>
      <DisplayTable {...props} />
      {preview ? null : <OnTheTv />}
    </RoomScopeProvider>
  );
}

/** What a TV's page does besides drawing, which the preview leaves out. */
function OnTheTv() {
  useWakeLock();
  // The room's sound, as a player who owns nothing hears it (docs/design/design-v1-music.md 4.5).
  return (
    <>
      <NewDmLinkHold />
      <SoundHost />
    </>
  );
}

const NOTHING_UNDER: ReadonlySet<Element> = new Set();

function DisplayTable(props: DisplayScreenProps) {
  const previewing = usePreview();
  const preview = previewing !== null;
  const under = previewing?.under ?? NOTHING_UNDER;
  const view = useRoomView((s) => s.view);
  const sceneId = useRoomView((s) => s.sceneId);
  const connection = useRoomView((s) => s.connection);
  const memberId = useRoomView((s) => s.you?.memberId ?? null);
  const gate = useMemo(() => sceneGate({ view, sceneId, role: "player" }), [view, sceneId]);
  const [mode, setMode] = useDisplayChoice<DisplayMode>(NEW_DISPLAY.mode, readDisplayMode, keepDisplayMode);
  const [showTurn, setShowTurn] = useDisplayChoice<boolean>(NEW_DISPLAY.turn, readDisplayTurn, keepDisplayTurn);
  const [showDate, setShowDate] = useDisplayChoice<boolean>(NEW_DISPLAY.date, readDisplayDate, keepDisplayDate);
  // Following the DM, the display shows the DM's floor while it holds it, else the party's (docs/design/design-v1-floors.md 7.3, features/floors/displayFloor.ts).
  const { followDm } = props;
  useEffect(() => followDm(mode === "follow"), [followDm, mode]);

  const handout = useDisplayHandout(props.roomId, memberId, !preview);
  const bar = useHandoutBar(handout.current);
  // The X-card shows over a handout, so a tap or a key closes the card and leaves the handout as it was.
  const xcard = useXCard();
  const menu = useMenu(props.roomId);
  const cursorHidden = useIdleCursor(!preview);
  // The display's own pick, apart from a member's in the same browser (docs/design/design-v1-isometric-view.md ISO-D16).
  const suggested = useRoomView((s) => (s.sceneId ? s.view?.scenes[s.sceneId]?.suggestedView : undefined));
  const memory = useRoomScope().get(previewViewSlot);
  const viewChoice = useViewChoice({ key: displayViewKey(props.roomId), sceneId, suggested, memory: preview ? memory : null });

  // A handout takes the keys, and its bar takes the menu's place, so a menu open when one comes up goes.
  const showing = handout.current ? showingKey(handout.current) : null;
  useEffect(() => {
    if (showing !== null) menu.hide();
  }, [showing, menu]);

  /** Acts on a tap (`key` null) or a key, and says whether the key may go on to do its own work: Enter or Space on the bar's button with focus. */
  const press = useCallback(
    (key: string | null): boolean => {
      const what = displayPress({ xcard: xcard.showing, handout: bar.now(), menu: menu.open, key });
      switch (what) {
        case "dismissCard":
          xcard.dismiss();
          return false;
        case "openMenu":
          menu.show(key !== null);
          return false;
        case "closeMenu":
          menu.hide();
          return false;
        case "menuKey":
          menu.touch();
          return false;
        case "nextPage":
        case "previousPage":
          bar.step(what === "nextPage" ? 1 : -1);
          return false;
        case "enterBar":
          bar.enter();
          return false;
        case "barFocusNext":
        case "barFocusPrevious":
          bar.move(what === "barFocusNext" ? 1 : -1);
          return false;
        case "leaveBar":
          bar.leave();
          return false;
        case "pressBar":
          return true;
        case "none":
          return false;
      }
    },
    [menu, xcard, bar],
  );

  // Any key shows the menu, as a TV remote's OK button would. Inside the menu the keys move between its buttons.
  // A handout takes the keys for its pages and its bar instead (displayPress).
  const root = useRef<HTMLDivElement>(null);
  const covered = xcard.showing || showing !== null;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const menuOpen = menu.open && !covered;
      if (preview) {
        const dialog = root.current?.closest("dialog") ?? null;
        const whose = previewKey({ place: keyPlace(e.target, root.current, dialog), menu: menuOpen, above: dialogAbove(dialog, under), key: e.key });
        // Left to do its own work: Exit's Enter and Space, the X-card's keys, and Escape, which leaves the preview only while nothing prevents it.
        if (whose === null) return;
      }
      if (menuOpen) {
        if (e.key === "Escape") {
          e.preventDefault();
          // One Escape answers one question, wherever the focus is.
          if (menu.asks) menu.ask(false);
          else menu.hide();
          return;
        }
        if (/^Arrow/.test(e.key)) {
          e.preventDefault();
          menu.step(e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : -1);
        }
        menu.touch();
        return;
      }
      if (e.key === "Tab" || press(e.key)) return;
      e.preventDefault();
      // It may have sent the focus to a button, which the same key held down would press: a held Space clicks as it is let go.
      holdKey(e);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menu, covered, press, preview, under]);

  // The preview's own, and not the DM's interface size, which useUiScale gives there (PlayerPreview.tsx TvPreview).
  const size = useBoardScale();
  const page = useBoxSize(root);
  const stacked = page !== null && bannerStacks(page.width, TV_TEXT.turn * size);
  const [head, setHead] = useState(0);
  const { camera, ownFit } = useDisplayCamera(gate, mode, viewChoice.shown, head, size);

  return (
    <div ref={root} style={{ ...(preview ? { position: "absolute", inset: 0 } : { position: "fixed", inset: 0, height: "100dvh" }), overflow: "hidden", background: theme.color.stage, color: theme.color.text, fontFamily: theme.font.body }}>
      <DisplayMain>
        {gate.kind === "ready" ? (
          <>
            <MapStage
              scene={gate.scene}
              fog={gate.fog}
              role="player"
              actionBar={false}
              insets={NO_INSETS}
              onSelect={noop}
              onOpenDetails={noop}
              controlledCamera={camera}
              ownFit={ownFit}
              ignoreFocus={mode !== "follow"}
              view={viewChoice.shown}
            />
            <SceneLoadingOverlay insets={NO_INSETS} live={!preview} />
          </>
        ) : (
          <Centered>
            {gate.kind === "blackout" ? (
              "The DM has paused the game."
            ) : gate.kind === "noScene" ? (
              "Waiting for the DM to choose a scene."
            ) : (
              <Loading text="Loading the scene…" live={!preview} />
            )}
          </Centered>
        )}
        {/* Every tap lands here first: a display takes no input on the map. */}
        <div
          aria-hidden
          onPointerUp={(e) => {
            if (e.button === 0) press(null);
          }}
          style={{ position: "absolute", inset: 0, zIndex: 10, touchAction: "none", cursor: cursorHidden ? "none" : "default" }}
        />
        {gate.kind === "ready" ? (
          <TopPills hidden={showing !== null} onFoot={setHead}>
            {showTurn ? <TurnBanner size={size} stacked={stacked} /> : null}
            {showDate ? <DatePill size={size} /> : null}
          </TopPills>
        ) : null}
        <DisplayBanner state={connection} under={showing === null ? head : 0} />
        {preview ? null : (
          <>
            <DisplaySoundCard />
            <DisplayVoices view={viewChoice} />
          </>
        )}
        {/* By its showing, so the focus on one's Close never stands on the next one's. */}
        {handout.current ? <HandoutFrame key={showing} handout={handout.current} bar={bar} cursorHidden={cursorHidden} onClose={handout.close} /> : null}
        <XCardHost tapCloses card={xcard} />
        {isoOffered && !preview ? <ViewVoice /> : null}
        {menu.open ? (
          <DisplayMenu
            roomId={props.roomId}
            menuRef={menu.ref}
            asks={menu.asks}
            onAsk={menu.ask}
            mode={mode}
            view={viewChoice}
            showTurn={showTurn}
            showDate={showDate}
            onMode={(m) => {
              setMode(m);
              menu.touch();
            }}
            onTurn={(on) => {
              setShowTurn(on);
              menu.touch();
            }}
            onDate={(on) => {
              setShowDate(on);
              menu.touch();
            }}
            onTouch={menu.touch}
          />
        ) : null}
      </DisplayMain>
    </div>
  );
}

/** One choice of the menu. A pick is kept on this device, and the preview starts at a new TV's (`fresh`) and keeps its picks in memory alone. */
function useDisplayChoice<T extends string | boolean>(fresh: T, read: () => T, keep: (picked: T) => void): [T, (picked: T) => void] {
  const preview = usePreview() !== null;
  const [value, setValue] = useState<T>(preview ? fresh : read);
  const pick = (picked: T) => {
    setValue(picked);
    if (!preview) keep(picked);
  };
  return [value, pick];
}

/** What the display says in its polite status. In the preview the DM would hear it as their own. */
function DisplayVoices(props: { view: ViewChoiceState }) {
  useViewVoice(props.view);
  // The display's polite status speaks the weather too, for a screen reader at the table (docs/design/design-v1-weather.md 4.2), and each switch of floors before it: "Showing Roof. Weather here: Heavy rain." (docs/design/design-v1-floors.md 7.3).
  useFloorVoice();
  useWeatherVoice();
  return null;
}

function noop(): void {}

function Centered(props: { children: ReactNode }) {
  return (
    <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", padding: theme.space(6), textAlign: "center", color: theme.color.textMuted, fontSize: TV_TEXT.message }}>
      {props.children}
    </div>
  );
}

/**
 * The display's camera mode, as a function of the canvas size for the map
 * (canvas/Stage.tsx controlledCamera):
 *
 * - Fit the map fits what players can see and the party, and fits again
 *   when that area changes, at most once every 2 s.
 * - Follow the DM fits the area a DM device sends (`view`). Until one
 *   arrives on this scene, and while the DM shows all of it (logic.ts
 *   showsWhole), it fits the map. When the DM leaves for another scene the
 *   display keeps its last view.
 *
 * `ownFit` is Fit the map whatever the mode, for Follow me and Bring
 * everyone here from a DM who shows all of the scene.
 *
 * Each fits under the turn and the date, which end `head` px down the page
 * at the display's text size `size`, and moves at once as they come, go or
 * grow.
 *
 * Each fits in the display's own view (`shown`), raised by the heights the
 * display has seen, through its shared fog (docs/design/design-v1-isometric-view.md
 * 4.2): never a height hidden from the players.
 */
function useDisplayCamera(gate: ReturnType<typeof sceneGate>, mode: DisplayMode, shown: View, head: number, size: number): Record<"camera" | "ownFit", ((viewport: Size) => Camera) | null> {
  const scene = gate.kind === "ready" ? gate.scene : null;
  const fog = gate.kind === "ready" && gate.fog;
  const tokens = useRoomView((s) => s.view?.tokens);
  const fogTiles = useRoomView((s) => s.view?.fogTiles);
  const dmView = useRoomView((s) => s.ephemeral.view ?? null);
  const sceneId = scene?.id ?? null;
  const bounds = scene?.bounds;

  const revealed = useMemo(() => (scene && fog && fogTiles ? revealedMask(scene.bounds, scene.id, fogTiles) : null), [scene, fog, fogTiles]);
  const target = useMemo(
    () => (sceneId && bounds ? fitMapTarget({ bounds, revealed, tokens: Object.values(tokens ?? {}), sceneId }) : null),
    [sceneId, bounds, revealed, tokens],
  );

  // The fit applied last and when, per scene: a new scene fits at once.
  const [applied, setApplied] = useState<{ sceneId: string; rect: Rect; at: number } | null>(null);
  const current = applied && applied.sceneId === sceneId ? applied : null;
  useEffect(() => {
    if (!target || !sceneId) return;
    const now = Date.now();
    const at = refitAt({ target, applied: current?.rect ?? null, appliedAt: current?.at ?? 0, now });
    if (at === null) return;
    const apply = () => setApplied({ sceneId, rect: target, at: Date.now() });
    if (at <= now) {
      apply();
      return;
    }
    const timer = setTimeout(apply, at - now);
    return () => clearTimeout(timer);
  }, [target, sceneId, current]);

  const fitRectNow = current?.rect ?? null;
  const room = useRoomView((s) => s.view);
  // Every height the display may see, whatever its zoom, read only where a view is Isometric: the display's own or the DM's it follows.
  const isoInPlay = shown.kind === "isometric" || (mode === "follow" && dmView?.iso !== undefined);
  // Made again only when the build, the fog or the feet a cell change, not on every change to the room.
  const chunks = room?.buildChunks;
  const feet = room?.meta.settings.feetPerCell;
  const seen = useMemo(() => (isoInPlay && scene && room ? displaySeen({ room, scene, fog }) : null), [isoInPlay, scene, chunks, fogTiles, feet, fog]);
  const ownFit = useMemo(
    () => (fitRectNow ? (viewport: Size) => fitRect(viewport, viewBox(shown, fitRectNow, seen ? liftIn(seen, fitRectNow) : 0), 24, clearUnder(viewport, head, size)) : null),
    [fitRectNow, shown, seen, head, size],
  );
  const follow = useMemo(() => {
    if (mode !== "follow" || !dmView) return null;
    const v = { x: dmView.x, y: dmView.y, w: dmView.w, h: dmView.h, ...(dmView.iso ? { iso: dmView.iso } : {}) };
    return bounds && showsWhole(v, bounds) ? null : (viewport: Size) => followCamera(viewport, v, shown, seen, bounds, clearUnder(viewport, head, size));
  }, [mode, dmView, shown, seen, bounds, head, size]);
  return { camera: follow ?? ownFit, ownFit };
}

/**
 * The menu a tap or a key shows for 5 s, and its timer. `asks` is whether it
 * asks before Leave, about this room and only while it shows. It then waits
 * longer, since there is more to read than a row's name.
 */
function useMenu(roomId: string) {
  const [open, setOpen] = useState(false);
  const [stamp, setStamp] = useState(0);
  const [asked, setAsked] = useArmed(roomId);
  const asks = open && asked;
  const ref = useRef<HTMLDivElement>(null);
  const focusFirst = useRef(false);
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => setOpen(false), asks ? MENU_ASKS_MS : MENU_MS);
    return () => clearTimeout(timer);
  }, [open, asks, stamp]);
  useEffect(() => {
    if (!open || !focusFirst.current) return;
    focusFirst.current = false;
    ref.current?.querySelector<HTMLElement>("button")?.focus();
  }, [open]);
  return useMemo(
    () => ({
      open,
      ref,
      asks,
      ask(on: boolean) {
        setAsked(on);
        setStamp((n) => n + 1);
      },
      show(withKeys: boolean) {
        focusFirst.current = withKeys;
        setAsked(false);
        setOpen(true);
        setStamp((n) => n + 1);
      },
      hide() {
        setOpen(false);
      },
      touch() {
        setStamp((n) => n + 1);
      },
      /** Moves focus among the menu's buttons, for a remote's arrow keys. With the focus in none, as after a tap opened it, they start at the end they come from. */
      step(by: number) {
        const buttons = [...(ref.current?.querySelectorAll<HTMLElement>("button:not([disabled])") ?? [])];
        if (buttons.length === 0) return;
        const at = buttons.indexOf(document.activeElement as HTMLElement);
        buttons[at < 0 && by < 0 ? buttons.length - 1 : (at + by + buttons.length) % buttons.length]?.focus();
      },
    }),
    [open, asks, roomId],
  );
}

/** A mouse pointer left on a TV hides after a few seconds, and comes back when it moves. `on` is false in the preview, where the pointer is the DM's. */
function useIdleCursor(on: boolean): boolean {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    if (!on) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const wake = () => {
      setHidden(false);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setHidden(true), 3_000);
    };
    wake();
    window.addEventListener("pointermove", wake);
    return () => {
      window.removeEventListener("pointermove", wake);
      if (timer) clearTimeout(timer);
    };
  }, [on]);
  return hidden;
}

/** A phone used as a display never zooms the page: the map has no gestures here, and iOS ignores touch-action for its pinch. */
function useNoGestureZoom(): void {
  useEffect(() => {
    const prevent = (e: Event) => e.preventDefault();
    document.addEventListener("gesturestart", prevent, { passive: false });
    return () => document.removeEventListener("gesturestart", prevent);
  }, []);
}

/**
 * Handouts shown to everyone, the newest first, as players get them. Its
 * Close closes the one showing, on this device only, and the DM
 * closing it takes it away (the projection drops it). The closed ones are
 * kept per room and display, as a player's are (handouts/closed.ts), and
 * with `stored` false, as in the preview, in memory alone.
 */
function useDisplayHandout(roomId: string, memberId: string | null, stored: boolean): { current: Handout | null; close(): void } {
  const handouts = useRoomView((s) => s.view?.handouts);
  const store = useRoomScope().get(closedSlot);
  const { storageKey, closed, preferId } = useStore(store);
  const wantKey = memberId ? closedStorageKey(roomId, memberId) : null;
  useEffect(() => {
    if (wantKey) loadClosed(store, wantKey, stored);
  }, [store, wantKey, stored]);
  const current = handouts && wantKey && storageKey === wantKey ? nextPopup(handouts, closed, preferId) : null;
  const close = useCallback(() => {
    if (current && handouts) closeHandout(store, showingKey(current), handouts);
  }, [current, handouts, store]);
  return { current, close };
}

/**
 * The top of the map, which the turn and the date and time share, one under
 * the other where both are on. The map is framed under them: `onFoot` hears
 * how far down the page they end, 0 with neither, and a move of the map's
 * own reads the box as it is drawn (canvas/covers.ts). `hidden`, under a
 * handout, they keep their box, so the map behind it stays framed and
 * nothing moves as the handout closes.
 */
function TopPills(props: { hidden: boolean; onFoot(px: number): void; children: ReactNode }) {
  const { onFoot } = props;
  const ref = useRef<HTMLDivElement>(null);
  const covers = useRoomScope().get(coversSlot);
  useLayoutEffect(() => {
    const el = ref.current!;
    // From the page's top and not the window's, where View as the TV has its banner.
    const read = () => onFoot(el.offsetHeight > 0 ? el.offsetTop + el.offsetHeight : 0);
    read();
    const takeOut = leaveReader(covers, "head", () => el.getBoundingClientRect());
    const observer = new ResizeObserver(read);
    observer.observe(el);
    // A phone that turns can move them without a change of their size, as its notch leaves the top.
    window.addEventListener("resize", read);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", read);
      takeOut();
      onFoot(0);
    };
  }, [onFoot, covers]);
  return (
    <div
      ref={ref}
      style={{
        position: "absolute",
        top: `calc(${theme.safe.top} + ${theme.space(3)}px)`,
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 12,
        width: "max-content",
        maxWidth: `${BANNER_SHARE * 100}%`,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: theme.space(2),
        pointerEvents: "none",
        visibility: props.hidden ? "hidden" : undefined,
      }}
    >
      {props.children}
    </div>
  );
}

/** "Round 2" and "Goblin Warrior 1's turn" while the display's view holds a fight that has started. The name has the color of the ring that marks the turn on the map. */
function TurnBanner(props: { size: number; stacked: boolean }) {
  const view = useRoomView((s) => s.view);
  const labels = useLabels();
  const turn = useMemo(() => (view ? turnBanner(view, labels) : null), [view, labels]);
  if (!turn) return null;
  return (
    <Pill size={props.size} stacked={props.stacked}>
      <span style={{ flex: "none", color: theme.color.textMuted, fontVariantNumeric: "tabular-nums" }}>Round {turn.round}</span>
      <span style={VISUALLY_HIDDEN}>, </span>
      <CutName label={turn.who} after="'s turn" fontPx={TV_TEXT.turn * props.size} weight={theme.weight.bold} center={props.stacked} style={{ maxWidth: "100%" }} />
    </Pill>
  );
}

/** "Day 4, 6:00 AM, Dawn" while the display's view holds a clock, which it holds only while the DM shares it (docs/design/design-v1-calendar-c2c3.md 3.5). */
function DatePill(props: { size: number }) {
  const text = useRoomView((s) => {
    const clock = s.view?.clock;
    return clock ? chipName(clockNow(clock, s.view?.encounter), clock).replace(/^Time: /, "") : null;
  });
  if (!text) return null;
  return (
    <Pill size={props.size} label={`Time: ${text}`}>
      <span style={{ minWidth: 0, overflowWrap: "anywhere", textAlign: "center", textWrap: "balance" }}>
        {/* A second line starts with the time or the part of the day, and never between 6:00 and AM. */}
        {text.split(/(?<=,) /).map((part, i) => (
          <Fragment key={i}>
            {i > 0 ? " " : null}
            <span style={{ display: "inline-block" }}>{part}</span>
          </Fragment>
        ))}
      </span>
    </Pill>
  );
}

/** A TV reads its turn, its date and a lost connection aloud. In "View as the TV" that would be said over the DM's own page. */
const useAloud = () => (usePreview() === null ? undefined : "off");

/** What the table reads over the map, at the display's text size. The preview's says nothing aloud: the DM would hear it beside their own. */
function Pill(props: { size: number; label?: string; stacked?: boolean; children: ReactNode }) {
  const { size, stacked } = props;
  return (
    <div
      role="status"
      aria-live={useAloud()}
      aria-label={props.label}
      style={{
        maxWidth: "100%",
        display: "flex",
        flexDirection: stacked ? "column" : "row",
        alignItems: "center",
        columnGap: theme.space(3) * size,
        padding: `${theme.space(2) * size}px ${theme.space(4) * size}px`,
        // Half the height of one line with its room, so one line makes a pill, and two have the same corners.
        borderRadius: TV_TEXT.turn * size,
        background: theme.color.overlay,
        border: `${theme.line.border}px solid ${theme.color.accentSoft}`,
        color: theme.color.accentSoft,
        fontSize: TV_TEXT.turn * size,
        fontWeight: theme.weight.bold,
        lineHeight: theme.leading.tight,
        pointerEvents: "none",
      }}
    >
      {props.children}
    </div>
  );
}

/**
 * The connection banner, after 3 s without one, worded for a screen that
 * changes nothing. It shows over a handout, which would hide it, and clear
 * of the turn and the date, which end `under` px down the page. It lies on
 * the map, which holds still as the connection goes and comes back. Where a
 * page is too low for all three it stands at the foot, over the date rather
 * than the turn.
 */
function DisplayBanner(props: { state: ConnectionState; under: number }) {
  const connected = props.state === "open";
  const aloud = useAloud();
  const [due, setDue] = useState(false);
  useEffect(() => {
    setDue(false);
    if (connected) return;
    const timer = setTimeout(() => setDue(true), BANNER_DELAY_MS);
    return () => clearTimeout(timer);
  }, [connected]);
  if (connected || !due) return null;
  const top = `${theme.safe.top} + ${theme.space(3)}px`;
  return (
    <div style={{ position: "absolute", inset: `calc(${top}) ${theme.space(3)}px calc(${theme.safe.bottom} + ${theme.space(3)}px)`, zIndex: 25, display: "flex", flexDirection: "column", pointerEvents: "none" }}>
      {/* The room of the turn and the date, which gives way where the page ends before the banner would. */}
      <div style={{ flex: `0 1 ${props.under > 0 ? `calc(${props.under + theme.space(2)}px - (${top}))` : "0px"}` }} />
      <div role="status" aria-live={aloud} style={{ flex: "none", display: "flex", justifyContent: "center" }}>
        <Notice
          tone={props.state === "offline" ? "danger" : "warning"}
          leading={<ConnectionDot state={props.state} />}
          style={{ padding: `${theme.space(2)}px ${theme.space(4)}px`, fontSize: TV_TEXT.body }}
        >
          {props.state === "offline" ? "This display is offline. It reconnects on its own." : "Reconnecting to the room…"}
        </Notice>
      </div>
    </div>
  );
}

/** What Leave costs, said before it happens. */
const LEAVE_LOST = "Leave signs this display out for good. To show the room here again, the DM makes a new code.";

/**
 * What the display shows and how, each control in the look of what a tap on
 * it does (TvMenu.tsx): Follow the DM or Fit the map, the view once Isometric
 * is offered, whose turn it is, the date and Full screen, the text size, the
 * weather, animated maps and the volume, and Leave. Big targets, readable
 * from the couch, and reachable with a remote's arrow keys. Leave signs the
 * display out for good, so it asks first.
 *
 * The text size is this device's interface size (features/device), which
 * the display has no This device page to set: a 1280 x 720 TV across a room
 * draws names and chips at about 10 px. It is kept on the device, as every
 * display choice is.
 *
 * In "View as the TV" it holds only what frames and labels the page. The
 * map is always fitted there, since the DM's camera goes only to real TVs.
 * Each row that acts on the device or on a real TV is left out: a real
 * TV's Leave pressed there would sign that TV out of every room it shows.
 */
function DisplayMenu(props: {
  roomId: string;
  menuRef: RefObject<HTMLDivElement | null>;
  asks: boolean;
  onAsk(on: boolean): void;
  mode: DisplayMode;
  view: ViewChoiceState;
  showTurn: boolean;
  showDate: boolean;
  onMode(mode: DisplayMode): void;
  onTurn(on: boolean): void;
  onDate(on: boolean): void;
  onTouch(): void;
}) {
  const { menuRef, asks, onAsk, onTouch } = props;
  const preview = usePreview() !== null;
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fullscreen = useFullscreen();
  const opener = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!asks) return;
    // The question came up over Leave, so on a screen too low for the whole menu its end stays in view, and Leave under the finger.
    if (menuRef.current) menuRef.current.scrollTop = menuRef.current.scrollHeight;
    cancel.current?.focus({ preventScroll: true });
    return () => {
      setError(null);
      opener.current?.focus({ preventScroll: true });
    };
  }, [asks, menuRef]);
  const leave = async () => {
    if (leaving) return;
    setLeaving(true);
    setError(null);
    try {
      await api.leaveDisplay();
      forgetDisplayRoom(props.roomId);
      void exitFullscreen();
      navigate("/", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not sign this display out. Try again.");
      setLeaving(false);
    }
  };
  return (
    <>
      <div
        ref={menuRef}
        role="menu"
        aria-label="Table display"
        {...TV_RING}
        onPointerDown={onTouch}
        style={{
          ...TV_RING.style,
          position: "absolute",
          left: "50%",
          bottom: `calc(${theme.safe.bottom} + ${theme.space(6)}px)`,
          transform: "translateX(-50%)",
          zIndex: 30,
          width: "min(560px, calc(100% - 32px))",
          // Taller than a phone held upright and, with the turns of Isometric, than a TV of 720 lines, so past the screen it scrolls, as far from the top as from the foot. Every box is border-box (globals.css), so its padding and border are inside the height.
          maxHeight: `calc(100% - ${theme.safe.top} - ${theme.safe.bottom} - ${2 * theme.space(6)}px)`,
          overflowY: "auto",
          overscrollBehavior: "contain",
          containerType: "inline-size",
          containerName: "rvtt-tv-menu",
          display: "grid",
          gridTemplateColumns: "minmax(0, 1fr)",
          gap: theme.space(2),
          padding: theme.space(3),
          borderRadius: theme.radius.lg,
          background: theme.color.surface,
          border: `${theme.line.border}px solid ${theme.color.border}`,
          boxShadow: theme.shadow.dialog,
        }}
      >
        {preview ? null : (
          <TvRow name="Map" unnamed>
            <TvChoose<DisplayMode> value={props.mode} choices={MODES} onChange={props.onMode} />
          </TvRow>
        )}
        {isoOffered ? <DisplayView choice={props.view} onTouch={onTouch} /> : null}
        {/* Lines without a box, which stand on each other. */}
        <div>
          <TvTurnOn on={props.showTurn} onChange={props.onTurn}>
            Show whose turn it is
          </TvTurnOn>
          <TvTurnOn on={props.showDate} onChange={props.onDate}>
            Show the date and time
          </TvTurnOn>
          {!preview && fullscreenSupported() ? (
            <TvTurnOn
              on={fullscreen}
              onChange={(on) => {
                void (on ? enterFullscreen() : exitFullscreen());
                onTouch();
              }}
            >
              Full screen
            </TvTurnOn>
          ) : null}
        </div>
        {preview ? null : (
          <>
            <TextSize onTouch={onTouch} />
            <WeatherRow onTouch={onTouch} />
            <AnimatedMapsRow onTouch={onTouch} />
            <SoundRow onTouch={onTouch} />
            {asks ? (
              <TvQuestion about={props.roomId} lost={LEAVE_LOST} cancel={cancel} busy={leaving} onLeave={() => onAsk(false)} onRemove={() => void leave()}>
                Leave
              </TvQuestion>
            ) : null}
            {error ? (
              <p role="alert" style={{ margin: 0, color: theme.color.dangerText, fontSize: TV_TEXT.small }}>
                {error}
              </p>
            ) : null}
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              {/* Once it asks, only the question's own Leave leaves: another press here may be the end of a double tap. */}
              <TvLeaves ref={opener} onClick={() => (asks ? cancel.current?.focus({ preventScroll: true }) : onAsk(true))}>
                Leave
              </TvLeaves>
            </div>
          </>
        )}
      </div>
      <Said busy={leaving} busyWords="Signing out" />
    </>
  );
}

const MODES = [
  { value: "follow", label: "Follow the DM" },
  { value: "fit", label: "Fit the map" },
] as const satisfies readonly { value: DisplayMode; label: string }[];

/**
 * The View menu's rows at the TV's size (docs/design/design-v1-isometric-view.md
 * 7): Follow the scene with the scene's suggestion under it, Top-down and
 * Isometric, kept for this display apart from any member's pick in the
 * same browser, then Turn left and Turn right while it shows Isometric.
 */
function DisplayView(props: { choice: ViewChoiceState; onTouch(): void }) {
  const { choice } = props;
  const helpId = useId();
  const leftId = useId();
  const rightId = useId();
  const turn = (by: 1 | -1) => {
    choice.turn(by);
    props.onTouch();
  };
  return (
    <TvRow name={VIEW_GROUP}>
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(1) }}>
        <TvChoose
          close
          value={choiceOf(choice.stored.pick)}
          choices={VIEW_CHOICES.map((c) => ({ value: c, label: choiceWords(c), describedBy: c === "follow" ? helpId : undefined }))}
          onChange={(c) => {
            choice.pick(pickOf(c));
            props.onTouch();
          }}
        />
        <p id={helpId} style={{ margin: 0, color: theme.color.textMuted, fontSize: TV_TEXT.small, lineHeight: theme.leading.body }}>
          <SuggestionHelp suggested={choice.suggested} />
        </p>
        {choice.shown.kind === "isometric" ? (
          <div style={{ display: "flex", flexWrap: "wrap", gap: theme.space(2), paddingTop: theme.space(1) }}>
            <TvAct icon="turnLeft" describedBy={leftId} onClick={() => turn(-1)}>
              {TURN_LEFT}
            </TvAct>
            <TvAct icon="turnRight" describedBy={rightId} onClick={() => turn(1)}>
              {TURN_RIGHT}
            </TvAct>
            <span id={leftId} style={VISUALLY_HIDDEN}>
              {TURN_LEFT_DESCRIPTION}
            </span>
            <span id={rightId} style={VISUALLY_HIDDEN}>
              {TURN_RIGHT_DESCRIPTION}
            </span>
          </div>
        ) : null}
      </div>
    </TvRow>
  );
}

/** One row: the names, chips and badges on the map at 85% to 200%, shown as chosen on any screen, since the display's chrome never zooms. */
function TextSize(props: { onTouch(): void }) {
  const scale = useUiScale();
  return (
    <TvRow name="Text size">
      <TvChoose
        close
        value={scale}
        choices={UI_SCALES.map((s) => ({ value: s, label: uiScaleLabel(s) }))}
        onChange={(s) => {
          chooseDisplayUiScale(s);
          props.onTouch();
        }}
      />
    </TvRow>
  );
}

/** One row: weather on the map moving, still or off, for this display only (docs/design/design-v1-weather.md 4.3). */
function WeatherRow(props: { onTouch(): void }) {
  const mode = useWeatherMode();
  return (
    <TvRow name="Weather">
      <TvChoose
        close
        value={mode}
        choices={WEATHER_MODES.map((m) => ({ value: m, label: WEATHER_MODE_WORDS[m] }))}
        onChange={(m) => {
          chooseDisplayWeather(m);
          props.onTouch();
        }}
      />
    </TvRow>
  );
}

/** One row: animated maps moving or still, for this display only (docs/design/design-v1-animated-maps.md 4.4). Hidden while the server's switch is off. */
function AnimatedMapsRow(props: { onTouch(): void }) {
  const choice = useAnimatedMaps();
  if (!useServerAnimatedMaps()) return null;
  return (
    <TvRow name={ANIMATED_MAPS_LABEL}>
      <TvChoose
        close
        value={choice}
        choices={ANIMATED_MAPS_CHOICES.map((c) => ({ value: c, label: ANIMATED_MAPS_WORDS[c] }))}
        onChange={(c) => {
          chooseDisplayAnimatedMaps(c);
          props.onTouch();
        }}
      />
    </TvRow>
  );
}

/** One row: the room's volume on this display, Off or a level, kept for this display alone (docs/design/design-v1-volume.md 7). */
function SoundRow(props: { onTouch(): void }) {
  const on = useDisplaySound();
  const volume = useDisplayVolume();
  return (
    <TvRow name="Volume">
      <TvChoose<VolumeChoice>
        close
        value={volumeChosen(on, volume)}
        choices={VOLUME_CHOICES.map((value) => ({ value, label: value === "off" ? "Off" : `${value}%` }))}
        onChange={(value) => {
          // Off keeps the level for the next choice. A level is set before sound turns on, so the engine never plays the old one.
          if (value !== "off") chooseDisplayVolume(value);
          chooseDisplaySound(value !== "off");
          props.onTouch();
        }}
      />
    </TvRow>
  );
}

/** The words of the display's sound cards. */
export const DISPLAY_SOUND_TAP = "Tap or press a key for sound.";
export const DISPLAY_SOUND_CANNOT = "This TV's browser can't play the room's sound. Play it from another device.";

/**
 * The card at the bottom left while the room's sound waits on this display
 * (docs/design/design-v1-music.md 4.5): for a tap or a key, which the
 * browser asks before any sound, or where the browser lacks what the mixer
 * needs. Only while the room plays something, so a quiet table shows none.
 */
function DisplaySoundCard() {
  const { here } = useSoundHere();
  const on = useDisplaySound();
  const hear = useRoomView((s) => (s.confirmed ? somethingToHear(s.confirmed.playing, s.confirmed.sounds, Date.now()) : false));
  const text = !on || !hear ? null : here === "tap" ? pointerWords(DISPLAY_SOUND_TAP) : here === "cannot" ? DISPLAY_SOUND_CANNOT : null;
  if (text === null) return null;
  return (
    <div
      role="status"
      data-display-sound-card=""
      style={{
        position: "absolute",
        left: `calc(${theme.safe.left} + ${theme.space(4)}px)`,
        bottom: `calc(${theme.safe.bottom} + ${theme.space(4)}px)`,
        zIndex: 12,
        maxWidth: "min(480px, calc(100% - 32px))",
        pointerEvents: "none",
      }}
    >
      <Notice style={{ padding: `${theme.space(2)}px ${theme.space(4)}px`, fontSize: TV_TEXT.body }}>{text}</Notice>
    </div>
  );
}

/** A terminal close: signed out (Leave elsewhere, the DM's Sign out, a new player password, or pairing with another room), refused, or the room deleted. */
function DisplayEnded(props: { ended: Ended; roomId: string }) {
  const movedTo = useMovedTo(props.roomId);
  const { title, body } = endedText(props.ended.kind, movedTo);
  useEffect(() => {
    forgetDisplayRoom(props.roomId);
  }, [props.roomId]);
  return (
    <div style={{ position: "fixed", inset: 0, display: "grid", placeItems: "center", padding: theme.space(6), background: theme.color.stage, color: theme.color.text, fontFamily: theme.font.body, textAlign: "center" }}>
      <div style={{ display: "grid", gap: theme.space(4), maxWidth: 520 }}>
        <h1 style={{ margin: 0, fontSize: TV_TEXT.title }}>{title}</h1>
        <p style={{ margin: 0, color: theme.color.textMuted, fontSize: TV_TEXT.body, lineHeight: 1.5 }}>{body}</p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: theme.space(2), justifyContent: "center" }}>
          <TvButton kind="main" onClick={() => navigate("/display", { replace: true })}>
            Set up again
          </TvButton>
          <TvButton kind="go" onClick={() => navigate("/", { replace: true })}>
            Home
          </TvButton>
        </div>
      </div>
    </div>
  );
}

/**
 * The room another tab or window of this browser paired this device with,
 * if it did: the room it remembers (remember.ts) is then another one. That
 * tab may write it only after this one was closed, so a later change counts
 * too.
 */
function useMovedTo(roomId: string): string | null {
  const other = (remembered: string | null) => (remembered !== null && remembered !== roomId ? remembered : null);
  const [movedTo, setMovedTo] = useState(() => other(rememberedDisplayRoom()));
  useEffect(() => {
    const onStorage = () => {
      const moved = other(rememberedDisplayRoom());
      if (moved !== null) setMovedTo(moved);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [roomId]);
  return movedTo;
}
