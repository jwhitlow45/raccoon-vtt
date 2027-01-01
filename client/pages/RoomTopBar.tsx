import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type Ref } from "react";
import { flushSync } from "react-dom";
import { useStore } from "zustand";
import { barDockSlot } from "../canvas/barDock.ts";
import { ConnectionDot } from "../components/ConnectionStatus.tsx";
import { chipDialogSlot } from "./chipDialog.ts";
import { BlackoutChip, ChipDialogs, DmChip, DmClockChip, useBlackoutShown, useYouName, YouChip, type GaveWay } from "./ChipMenus.tsx";
import { useBandStep, useTurnPlaces, type TurnPlacement } from "../features/encounter/band.ts";
import { InitiativeStrip, useYourTurnNotice, type StripFit, type TurnFacts } from "../features/encounter/InitiativeStrip.tsx";
import { FightWatch } from "../features/encounter/FightAlerts.tsx";
import { NowChip } from "../features/sound/mini/NowChip.tsx";
import { Speaker } from "../features/sound/device/Speaker.tsx";
import { ClockChip, useClockChipText } from "../features/clock/ClockChip.tsx";
import { PhaseMenu } from "../features/phases/PhaseMenu.tsx";
import { chromeZoom, effectiveZoom, smallUi } from "../features/device/layout.ts";
import { SearchButton } from "../features/search/SearchSheet.tsx";
import { floorFoldSlot, isoOffered, viewFoldSlot } from "../features/view/choice.ts";
import { FloorButton } from "../features/floors/FloorButton.tsx";
import { useFloorVoice, useHeldFloors, useShownFloor } from "../features/floors/useFloors.ts";
import { barGaps, fitKey, fitStep, fullscreenOnBar, nameSteps, ROOM_NAME_PX, sameRecord, shapeOf, shownBar, stepsFor, type BarContent, type FitRecord } from "./topBarFit.ts";
import { fullscreenSupported } from "../lib/fullscreen.ts";
import { useFeatureChoicesHere, useModule } from "../features/modules/Gate.tsx";
import { theme } from "../lib/theme.ts";
import { useScoped } from "../state/scope.ts";
import { useRoomView } from "../state/view.ts";
import { ChatButton, type ChatButtonState, FindButton, FitButton, FullscreenButton, UndoButtons, ViewButton } from "./RoomChrome.tsx";

const { topBar: TOP_BAR } = theme.layout;

/**
 * The top bar: the room name beside the DM's or the player's chip, a DM's
 * Undo and Redo, Find my token, the View button once Isometric is offered
 * (features/view/choice.ts), Fit map, from 900 px up, and on a roomy
 * phone layout (topBarFit.ts roomyBar), Full screen where the browser can
 * go full screen, and last Chat's button. The initiative strip sits in
 * its row or in a band of its own under it (`placement`,
 * features/encounter/band.ts). `compact` keeps only the tight gaps, the
 * name's way of giving way first, and the phase menu's absence, which a
 * phone's bar has no room for.
 *
 * Where the row overflows (scrollWidth past clientWidth), the bar gives
 * way one step at a time in a fixed order (pages/topBarFit.ts,
 * docs/design/design-v1-qol.md 4, The give-way): from 900 px up the clock's
 * chip leaves, the Now playing chip goes to its icon, the blackout notice
 * folds into the DM chip's place, the chip keeps its dot, Now playing leaves,
 * Full screen leaves, then the Phase menu, the turn chip's next faces, the
 * gaps' room, the View button, the speaker, the turn chip's name and an
 * overrun timer's words. On a phone the DM chip's dot and Search's move to the
 * Panels field come before the strip's move to the band, and on a roomy
 * one the band comes first and Full screen's leaving next. Each step's
 * part stays in reach: the DM menu holds the clock, Now playing, the
 * phases, the speaker, View and Floor, and the Menu and a key Full screen. Undo,
 * Fit map and Chat never leave (docs/design/design-v1-layout-hierarchy.md
 * M2), and Redo only after every other step, into the DM menu. The room name
 * shrinks to a few letters before any step, but on a DM's phone a name cut
 * under ROOM_NAME_PX takes the steps up to View's.
 *
 * The steps start over, in the same layout pass and before paint, whenever
 * what the bar holds changes (a fight starts or ends, whose turn, a
 * blackout, the phases, a chip's words, the timer running over, a font
 * arriving) or its row widens, so the bar shows what a page opened now
 * would (design-v1-qol.md 4, C6). The row's own width is measured for that, never the
 * map's width passed down, which lagged a resize by a render and kept a
 * step for good.
 */
export function TopBar(props: {
  ref?: Ref<HTMLElement>;
  zoom: number;
  canFit: boolean;
  undo: boolean;
  compact: boolean;
  /** A phone layout that can spare the turn band (topBarFit.ts roomyBar). */
  roomy: boolean;
  placement: TurnPlacement;
  chipDot: boolean;
  /** The search's Search, everywhere but in "view as a player". */
  search: boolean;
  /** This device's speaker, everywhere but in "view as a player". */
  speaker: boolean;
  openTime(): void;
  chat: ChatButtonState;
}) {
  const name = useRoomView((s) => s.view?.meta.name ?? "");
  const role = useRoomView((s) => s.you?.role);
  const connection = useRoomView((s) => s.connection);
  // Players see black stays while a reveal's lift is out, so its menu can say how the reveal went (docs/design/design-v1-qol.md 4, C2's move).
  const blackout = useBlackoutShown();
  // The alerts it holds may open over the screen (FightAlerts), and then the bar rises over the notices with them.
  const alertsOverlay = useStore(useScoped(barDockSlot), (s) => s.alertsOverlay);
  const fight = useRoomView((s) => !!s.view?.encounter);
  const notice = useYourTurnNotice();
  // While the View menu's popover is open, the bar holding it stands over the notices with it (docs/design/design-v1-tool-options.md 7.6). Floors' too.
  const [viewOpen, setViewOpen] = useState(false);
  const [floorOpen, setFloorOpen] = useState(false);
  // Floor shows while this device holds more than one floor of its scene (docs/design/design-v1-floors.md 7.2), and says each switch in the status.
  const heldFloors = useHeldFloors();
  const shownFloor = useShownFloor();
  useFloorVoice();
  // The same for the chips' menus and the clock's popover, each by its own key, so one closing as another opens never lowers the bar.
  const [chipsOpen, setChipsOpen] = useState<Readonly<Record<string, boolean>>>({});
  const raiseFor = useMemo(() => {
    const raise = (key: string) => (open: boolean) => setChipsOpen((now) => (now[key] === open ? now : { ...now, [key]: open }));
    return { dm: raise("dm"), blackout: raise("blackout"), you: raise("you"), clock: raise("clock"), nowPlaying: raise("nowPlaying"), volume: raise("volume") };
  }, []);
  const chipOpen = Object.values(chipsOpen).some(Boolean);
  // Focus goes here when Players see black leaves with the blackout while its menu was open (design-v1-qol.md 4, C2's move).
  const dmChipRef = useRef<HTMLButtonElement | null>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [strip, setStrip] = useState<HTMLDivElement | null>(null);
  const places = useTurnPlaces();
  const clockText = useClockChipText();
  // A native select is as wide as its longest option, so the phases' names are the Phase menu's width.
  const phaseNames = useRoomView((s) => {
    const phases = s.sceneId ? s.view?.scenes[s.sceneId]?.phases : undefined;
    return phases && phases.length > 1 ? phases.map((p) => p.name).join("\n") : null;
  });
  const youName = useYouName();
  const [turn, setTurn] = useState<TurnFacts | null>(null);
  const onTurn = useCallback((next: TurnFacts) => setTurn((now) => (now?.key === next.key ? now : next)), []);
  const fonts = useFontsLoaded();
  const dm = role === "dm";
  // What the Now playing chip shows as one key, kept while its player is open (features/sound/mini/NowChip.tsx showsKey), and whether its card or sheet, a chip dialog, is open.
  const [nowKey, setNowKey] = useState<string | null>(null);
  const dialogs = useScoped(chipDialogSlot);
  const nowDialogOpen = useStore(dialogs, (s) => s.open?.what.t === "nowPlaying");
  const openNowDialog = useCallback((from: HTMLElement | null) => dialogs.setState({ open: { what: { t: "nowPlaying" }, returnFocus: from } }), [dialogs]);
  // The speaker's card or sheet is a chip dialog too, so the DM menu's and the You menu's Volume open the very same (docs/design/design-v1-volume.md 3).
  const volumeDialogOpen = useStore(dialogs, (s) => s.open?.what.t === "volume");
  const openVolumeDialog = useCallback((from: HTMLElement | null) => dialogs.setState({ open: { what: { t: "volume" }, returnFocus: from } }), [dialogs]);
  const stripIn = !fight ? "none" : places === "bar" ? "bar" : places === "either" ? "movable" : "none";
  // A part hidden on this device takes its parts off the bar before the fit (topBarFit.ts shownBar): Sound's Now playing and speaker, Date and time's clock, Isometric view's View.
  const featureChoices = useFeatureChoicesHere();
  const isoShown = useModule("isometric");
  const soundShown = useModule("sound");
  const timeShown = useModule("time");
  const iso = isoOffered && isoShown;
  const content: BarContent = shownBar({
    phone: props.compact,
    roomy: props.roomy,
    role: role ?? null,
    // The role must be known: a search opened before then could only search as a player.
    search: props.search && (role === "dm" || role === "player"),
    nowPlaying: dm && nowKey !== null,
    clock: !props.compact && clockText !== null,
    blackout: dm && blackout,
    fullscreen: fullscreenOnBar({ phone: props.compact, roomy: props.roomy, supported: fullscreenSupported() }),
    phase: !props.compact && dm && phaseNames !== null,
    find: props.canFit && role === "player",
    view: iso && props.canFit,
    fit: props.canFit,
    volume: props.speaker && (role === "dm" || role === "player"),
    floor: props.canFit && heldFloors.length > 1,
    strip: stripIn,
    faces: stripIn !== "none" ? (turn?.faces ?? 0) : 0,
    timerOver: stripIn !== "none" && turn?.timerOver === true,
    yourTurn: stripIn !== "none" && turn?.yourTurn === true,
    words: [
      name,
      String(props.canFit),
      // A player's chip on a phone keeps its dot while the strip is in the row, which the band step decides: only the wide bar's dot is content.
      role === "player" ? `${youName}:${props.compact ? "" : props.chipDot}` : "",
      clockText ?? "",
      dm ? (nowKey ?? "") : "",
      phaseNames ?? "",
      stripIn !== "none" ? (turn?.key ?? "") : "",
      // A switch to a longer floor name, or a floor more or fewer, measures the bar again (D-261107-215).
      `${shownFloor?.floor?.name ?? ""}:${heldFloors.length}`,
      String(fonts),
    ],
  }, featureChoices);
  const key = fitKey(content);
  // The key holds the whole content, so the steps follow it.
  const steps = useMemo(() => stepsFor(content), [key]);
  const names = useMemo(() => nameSteps(content), [key]);
  const [record, setRecord] = useState<FitRecord | null>(null);
  const shape = shapeOf(content, key, record);
  const stripFit = useMemo<StripFit>(
    () => ({ faces: shape.faces, arrow: shape.turnArrow, nameCap: shape.nameCap, timerShort: shape.timerShort, yourTurn: shape.yourTurn }),
    [shape.faces, shape.turnArrow, shape.nameCap, shape.timerShort, shape.yourTurn],
  );
  const gaveWay: GaveWay = { volume: content.volume && !shape.volume, view: content.view && shape.viewFold, floor: shape.floor === "menu", redo: !shape.redo };
  const gaps = barGaps({ phone: props.compact, tight: shape.tight });
  const setBand = useBandStep();
  useLayoutEffect(() => setBand(shape.band), [setBand, shape.band]);
  const fold = useScoped(viewFoldSlot);
  useLayoutEffect(() => fold.setState({ folded: shape.viewFold }), [fold, shape.viewFold]);
  useEffect(() => () => fold.setState({ folded: false }), [fold]);
  const floorFold = useScoped(floorFoldSlot);
  useLayoutEffect(() => floorFold.setState({ folded: shape.floor === "menu" }), [floorFold, shape.floor]);
  useEffect(() => () => floorFold.setState({ folded: false }), [floorFold]);
  const check = useCallback(() => {
    const row = rowRef.current;
    if (!row) return;
    // The strip's place is the Room's (band.ts), which follows the band step a render later: measure only once it has.
    if (content.strip === "movable" && shape.band !== (props.placement === "band")) return;
    // The last button tucks into the bar's padding by a negative margin (RoomChrome.tsx ChatButton), which is room the row has, not overflow.
    const last = row.lastElementChild;
    const tuck = last ? Math.max(0, -parseFloat(getComputedStyle(last).marginRight) || 0) : 0;
    const overflow = row.scrollWidth - row.clientWidth - tuck;
    const nameEl = strip?.querySelector<HTMLElement>("[data-rvtt-strip-name]");
    const turnName = nameEl ? nameEl.getBoundingClientRect().width / effectiveZoom(nameEl) : null;
    // A player's chip shrinks before the row overflows, so what it cuts off the player's own name counts too (topBarFit.ts nameNeedsStep).
    const cutOff = (el: HTMLElement) => (props.compact ? el.scrollWidth - el.clientWidth : textCut(el));
    const chipName = row.querySelector<HTMLElement>("[data-chip-name]");
    const chipCut = chipName ? cutOff(chipName) : 0;
    // Less than a letter and its ellipsis (about 1.5 em) reads as a stray stroke, not a name, and with none of it left the caret stands outside the chip's box. So the chip draws its dot alone instead (LP33-B-CHIP-1).
    const chipSliver = chipName !== null && chipCut > 0 && chipName.clientWidth < 1.5 * (parseFloat(getComputedStyle(chipName).fontSize) || 0);
    // The room's name shrinks before anything else, so a part joining a roomy bar, or words beside a wide one's icons, would cut it with the row never overflowing.
    const nameCut = (props.roomy || !props.compact) && headingRef.current ? cutOff(headingRef.current) : 0;
    const nameShort = props.compact && role === "dm" && headingRef.current !== null && cutOff(headingRef.current) > 0 && headingRef.current.clientWidth < ROOM_NAME_PX;
    const next = fitStep(record, key, { width: row.clientWidth, overflow, name: turnName, chipCut, chipSliver, nameCut, nameShort }, steps, names);
    if (!sameRecord(next, record)) setRecord(next);
  }, [content.strip, shape.band, props.placement, props.compact, props.roomy, role, strip, record, key, steps, names]);
  const checkRef = useRef(check);
  useLayoutEffect(() => {
    checkRef.current = check;
    check();
  }, [check]);
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    // Before paint, so a narrowed row never draws a frame overflowing (as the split panes measure, below).
    const observer = new ResizeObserver(() => flushSync(() => checkRef.current()));
    observer.observe(row);
    if (strip) observer.observe(strip);
    return () => observer.disconnect();
  }, [strip]);
  return (
    <header
      ref={props.ref}
      data-rvtt-topbar=""
      {...smallUi(props.zoom)}
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        zIndex: alertsOverlay ? theme.z.alertsOverlay : viewOpen || floorOpen || chipOpen ? theme.z.popover : theme.z.bars,
        padding: `${theme.safe.top} calc(${theme.safe.mapRight} + ${theme.space(3)}px) 0 calc(${theme.safe.left} + ${theme.space(3)}px)`,
        background: theme.color.overlay,
        borderBottom: `${theme.line.border}px solid ${theme.color.border}`,
        ...chromeZoom(props.zoom),
      }}
    >
      <div
        ref={rowRef}
        style={{
          display: "flex",
          alignItems: "center",
          // A DM's phone fits the name, Undo, Redo, Fit and Chat only with tighter gaps, and the narrowest phones only with tighter still. From 900 px up a full row takes a phone's gaps before the View button folds.
          gap: gaps.gap,
          height: TOP_BAR,
        }}
      >
        <ConnectionDot state={connection} />
        {/* Takes focus from script after Continue to the room (lib/navigation.ts focusHeadingWhenDrawn). */}
        <h1
          ref={headingRef}
          tabIndex={-1}
          style={{
            margin: `0 ${gaps.afterName}px 0 ${gaps.beforeName}px`,
            fontSize: theme.font.input,
            fontWeight: theme.weight.bold,
            // A few letters and the ellipsis always show, so the bar still names the room (the owner's decision).
            minWidth: 40,
            // The room name gives way to the player's chip (features section 13): it shrinks
            // first, down to those few letters, and the chip only after it, so a long room name never cuts
            // the player's own name to a letter. Flex shares the shortfall by these factors, so the room
            // name's is large enough that the chip's share stays under a layout unit: a thousand left the
            // chip a fraction of a pixel short, which cut a name that fit with an ellipsis.
            flex: "0 100000 auto",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {name}
        </h1>
        {/* The chips open menus (docs/design/design-v1-qol.md 4, C1, C2 and C7). In its short form the blackout's crossed eye is the DM chip, whose menu leads with the blackout's items. */}
        {role === "dm" ? (
          <DmChip dot={shape.dmDot} eye={shape.eye} eyeSlim={shape.eyeSlim} timeGaveWay={timeShown && clockText !== null && !shape.clock} nowPlayingGaveWay={soundShown && shape.nowPlaying === "off"} gaveWay={gaveWay} chipRef={dmChipRef} onOpen={raiseFor.dm} />
        ) : role === "player" ? (
          <YouChip dot={props.chipDot || shape.chipDot} gaveWay={gaveWay} onOpen={raiseFor.you} />
        ) : null}
        {shape.blackout ? <BlackoutChip fallbackFocus={() => dmChipRef.current} onOpen={raiseFor.blackout} /> : null}
        {/* Below 900 px a step folds it into the Panels list's field, which is always there (topBarFit.ts searchPanels). */}
        {shape.search === "field" || shape.search === "icon" ? <SearchButton form={shape.search} /> : null}
        <div style={{ flex: 1 }} />
        {dm && soundShown ? <NowChip form={shape.nowPlaying} popover={!props.compact} dialogOpen={nowDialogOpen} onShows={setNowKey} onOpen={raiseFor.nowPlaying} openDialog={openNowDialog} /> : null}
        {/* This device's sound beside the room's, at the bar's own gap (docs/design/design-v1-volume.md 3). */}
        {shape.volume ? <Speaker popover={!props.compact} dialogOpen={volumeDialogOpen} onOpen={raiseFor.volume} openDialog={openVolumeDialog} /> : null}
        {shape.clock ? role === "dm" ? <DmClockChip onOpenTime={props.openTime} onOpen={raiseFor.clock} /> : <ClockChip onOpen={props.openTime} /> : null}
        {props.undo ? <UndoButtons redo={shape.redo} /> : null}
        {shape.phase ? <PhaseMenu /> : null}
        {props.placement === "bar" ? <InitiativeStrip placement="bar" notice={notice} stripRef={setStrip} fit={stripFit} onTurn={onTurn} /> : null}
        {props.canFit && role === "player" ? <FindButton words={shape.findWords} /> : null}
        {shape.floor === "name" || shape.floor === "icon" ? <FloorButton form={shape.floor} arrow={shape.floorArrow} onOpen={setFloorOpen} /> : null}
        {content.view ? <ViewButton onOpen={setViewOpen} folded={shape.viewFold} words={shape.viewWords} /> : null}
        {props.canFit ? <FitButton words={shape.fitWords} /> : null}
        {shape.fullscreen ? <FullscreenButton /> : null}
        {/* Once the role is known, as Search and the speaker. A preview's bar has it too, as that player's bar does. */}
        {role === "dm" || role === "player" ? <ChatButton {...props.chat} /> : null}
      </div>
      {props.placement === "band" ? <InitiativeStrip placement="band" notice={notice} onTurn={onTurn} /> : null}
      <FightWatch />
      {role === "dm" || role === "player" ? <ChipDialogs openTime={props.openTime} /> : null}
    </header>
  );
}

/**
 * What an element of one line cuts off its text, in its own px. Read from
 * the text's drawn width, since scrollWidth and clientWidth are whole pixels:
 * a name half a pixel short already ends in an ellipsis with the two alike.
 */
function textCut(el: HTMLElement): number {
  const text = document.createRange();
  text.selectNodeContents(el);
  const cut = (text.getBoundingClientRect().width - el.getBoundingClientRect().width) / effectiveZoom(el);
  return Math.max(el.scrollWidth - el.clientWidth, cut > 0.1 ? cut : 0);
}

/**
 * Counts the fonts this page has finished loading: one arriving after the
 * top bar measured its row changes every part's width, as new words would
 * (TopBar).
 */
function useFontsLoaded(): number {
  const [loaded, setLoaded] = useState(0);
  useEffect(() => {
    const fonts = document.fonts as FontFaceSet | undefined;
    if (!fonts) return;
    const count = () => setLoaded((n) => n + 1);
    fonts.addEventListener("loadingdone", count);
    return () => fonts.removeEventListener("loadingdone", count);
  }, []);
  return loaded;
}
