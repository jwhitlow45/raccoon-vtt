import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type Ref, type RefObject } from "react";
import { useStore } from "zustand";
import { clockNow } from "#shared/calendar.ts";
import { sightOf } from "#shared/keys.ts";
import { CHIP_CLASS, CHIP_TARGET, chipBox } from "../components/barChip.ts";
import { Go, Line, Part } from "../components/kinds/index.ts";
import { Icon, type IconName } from "../components/Icon.tsx";
import { Loading, useDelayed } from "../components/Loading.tsx";
import { Menu, type MenuItem, type MenuPickResult, type MenuSection } from "../components/Menu.tsx";
import { Popover, usePopover, type PopoverHandle, type Rect } from "../components/Popover.tsx";
import { addsWords, useTooltip } from "../components/Tooltip.tsx";
import { useAnswersAbout } from "../components/useAnswers.ts";
import { ClockSteps } from "../features/clock/StepButtons.tsx";
import { chipName, chipText } from "../features/clock/words.ts";
import { uiScale } from "../features/device/settings.ts";
import { bringEveryone, focusScene as sceneInFocus, subscribeFocus } from "../features/dm/camera.ts";
import { followAtOf } from "../features/dm/followReceipt.ts";
import { usePreview } from "../features/dm/previewContext.ts";
import { viewAsSlot } from "../features/dm/viewAs.tsx";
import { handoutDraftSlot, withPick } from "../features/handouts/draft.ts";
import { viewerPagesOf } from "../features/handouts/handouts.ts";
import { docViewed, ShowHandoutForm, useViewedGone } from "../features/handouts/HandoutsSection.tsx";
import { HandoutViewer } from "../features/handouts/HandoutViewer.tsx";
import { JobBlock } from "../features/handouts/pdf/JobBlock.tsx";
import { loadRecent, recentHandoutsSlot, rememberShow } from "../features/handouts/recent.ts";
import { useLibrary } from "../features/images/library.ts";
import { moveQuestion, movingPlayersTo } from "../features/scenes/movePlayers.ts";
import { stepOf } from "../features/nextStep/nextStep.ts";
import { useMovePlayers } from "../features/scenes/useMovePlayers.ts";
import { FloorsSheetDialog } from "../features/floors/FloorsMenu.tsx";
import { useShownFloor } from "../features/floors/useFloors.ts";
import { useVolumeNote, VolumeDialog } from "../features/sound/device/Speaker.tsx";
import { NowPlayerDialog } from "../features/sound/mini/NowChip.tsx";
import { characterPageSlot, openCharacterPage, openNewCharacter } from "../features/tokens/characterPage.ts";
import { SheetDialog } from "../features/tokens/SheetDialog.tsx";
import { VIEW_NAMES } from "../features/view/choice.ts";
import { useRoomViewChoice, ViewSheetDialog } from "../features/view/ViewMenu.tsx";
import { XCardCard } from "../features/xcard/XCardButton.tsx";
import type { AssetRow } from "../lib/api.ts";
import { ASKS } from "../lib/doubleTap.ts";
import { theme } from "../lib/theme.ts";
import { barDockSlot } from "../canvas/barDock.ts";
import { useUiScale } from "../features/device/settings.ts";
import { useRoomScope, useScoped } from "../state/scope.ts";
import { useAssets, useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../state/view.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { onPlayersScene, openFloor } from "#shared/rules/floors.ts";
import { placeName } from "../features/floors/words.ts";
import {
  anywayId,
  asDrawn,
  blackoutItems,
  cancelId,
  dmMenuSections,
  itemsOf,
  showSection,
  youMenuSections,
  type ChipAct,
  type BarRows,
  type ChipAnswer,
  type ChipAsk,
  type ChipEnv,
  type ChipItem,
  type ChipSection,
  type ChipShow,
  type DmMenuView,
} from "./chipMenus.ts";
import { chipDialogSlot } from "./chipDialog.ts";
import { partMark } from "../features/modules/gate.ts";
import { useHiddenHere } from "../features/modules/Gate.tsx";
import { useShowSaid } from "../features/modules/ShowFocus.tsx";
import { CHIP_WORDS, youChipName } from "./chipWords.ts";
import { memberDotStyle } from "./onBoard.ts";
import { usePlayHistory } from "./playHistory.ts";

/*
 * The top bar's chips that open something (docs/design/design-v1-qol.md 4,
 * C1, C2, C4, C5 and C7): the DM chip and its DM menu, Players see black and
 * its Blackout menu, the DM's clock chip and its steps, a player's chip and
 * its You menu, and the dialogs their items open. The menus' contents and
 * what each item does are chipMenus.ts's. This file draws them, keeps a
 * menu's asking and answers, and opens what an item opens.
 */

function viewportBound(): Rect {
  const scale = uiScale();
  return { left: 0, top: 0, right: window.innerWidth / scale, bottom: window.innerHeight / scale };
}

/**
 * A chip that opens a menu or a popover (design-v1-qol.md 4, The chips' look, D-261106-129): the
 * box (components/barChip.ts) in a 44 px tall target, its words, then a
 * caret that says it opens, up while it is open. The round forms, a member's dot or the crossed eye, stand where
 * the bar is shortest, so their caret is smaller and tighter: 32 px
 * against the plain dot's 28, as design-v1-qol.md 4, The chips' look, has it. Where its words are
 * cut, `tip` shows on hover and keyboard focus (useTooltip).
 */
export function ChipButton(props: {
  anchor: PopoverHandle["anchorProps"];
  label: string;
  tip?: string;
  alert?: boolean;
  round?: boolean;
  /** A round form without its caret, its mark centered at the dot's width: the crossed eye where the top bar slims it (topBarFit.ts eyeSlim). */
  slim?: boolean;
  /** A player's name gives way to the bar's buttons, cut with an ellipsis, down to its dot (features section 13). */
  shrink?: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
  data?: Readonly<Record<`data-${string}`, string>>;
  children: ReactNode;
}) {
  const { ref: anchorRef, ...anchor } = props.anchor;
  const tooltip = useTooltip(props.tip ?? props.label, { describes: addsWords(props.tip, props.label) });
  const { buttonRef } = props;
  const open = anchor["aria-expanded"];
  const ref = useCallback(
    (el: HTMLButtonElement | null) => {
      anchorRef(el);
      if (typeof buttonRef === "function") buttonRef(el);
      else if (buttonRef) buttonRef.current = el;
    },
    [anchorRef, buttonRef],
  );
  return (
    <>
      <button
        type="button"
        {...props.data}
        {...(props.tip ? tooltip.anchor() : null)}
        {...anchor}
        ref={ref}
        aria-label={props.label}
        className={CHIP_CLASS}
        style={{ ...CHIP_TARGET, ...(props.shrink ? { flex: "0 1 auto", minWidth: 32 } : null) }}
      >
        <span
          {...chipBox(
            "open",
            {
              paddingInline: props.slim ? SLIM_PAD : props.round ? `${theme.space(1.5)}px 1px` : `${theme.space(2.5)}px ${theme.space(1.5)}px`,
              ...(props.round ? { gap: 1 } : null),
            },
            { open, alert: props.alert },
          )}
        >
          {props.children}
          {props.slim ? null : <Icon name="caret" size={props.round ? 14 : "sm"} style={open ? { transform: "rotate(180deg)" } : undefined} />}
        </span>
      </button>
      {props.tip ? tooltip.tip : null}
    </>
  );
}

/** The slim eye's sides: what the dot's form gives its 8 px dot, 1 px and 14 px caret around a 16 px mark, half each side, so the two forms are one width. */
const SLIM_PAD = (theme.space(1.5) + 8 + 1 + 14 + 1 - theme.icon.sm) / 2;

/** The member's color, as the dot in a chip. */
function ChipDot(props: { color: string }) {
  return <span aria-hidden style={memberDotStyle(props.color, 8)} />;
}

// ---------------------------------------------------------------- what an item opens

/**
 * The room as a menu item's run reaches it (chipMenus.ts ChipEnv), for the
 * chips' menus and for the search, which runs the same items. What an
 * item opens hands focus back to `returnFocus` once it closes: the chip,
 * or the search's field.
 */
export function useChipEnv(returnFocus: () => HTMLElement | null): ChipEnv {
  const actions = useRoomActions();
  const store = useRoomStore();
  const ui = useRoomUi();
  const scope = useRoomScope();
  const mover = useMovePlayers();
  const roomId = useRoomView((s) => s.roomId);
  const recent = useScoped(recentHandoutsSlot);
  const dialogs = useScoped(chipDialogSlot);
  const viewAs = useScoped(viewAsSlot);
  const latest = useRef(returnFocus);
  latest.current = returnFocus;
  return useMemo<ChipEnv>(
    () => ({
      actions,
      notify: (text, tone) => ui.notify(text, tone),
      moveRoom: mover.room,
      open(what) {
        const back = latest.current();
        if (what.t === "viewAs") viewAs.open({ kind: "member", memberId: what.memberId, name: what.name, returnFocus: back });
        else if (what.t === "viewAsParty") viewAs.open({ kind: "party", returnFocus: back });
        else if (what.t === "viewAsTv") viewAs.open({ kind: "tv", returnFocus: back });
        else if (what.t === "sheet") {
          openCharacterPage(scope.get(characterPageSlot), what.characterId);
          ui.openPanel("characters");
        } else if (what.t === "newCharacter") openNewCharacter(scope, ui, store.getState().view?.characters);
        else dialogs.setState({ open: { what, returnFocus: back } });
      },
      bring: (sceneId) => bringEveryone(scope, sceneId, actions),
      followAt: () => followAtOf(store.getState()),
      remember(show) {
        loadRecent(recent, roomId);
        rememberShow(recent, show, Date.now());
      },
    }),
    [actions, store, ui, scope, mover.room, roomId, recent, dialogs, viewAs],
  );
}

/**
 * The dialogs a chip's item opens: Show a handout… (C4), the clock's steps
 * from the DM menu (C5), a player's X-card (C7), and the Now playing
 * chip's player as a card or a sheet, opened by the chip under 900 px and
 * by the DM menu's Now playing while the chip is off the bar
 * (docs/design/design-v1-sound-layout.md 5.3), and the speaker's Volume
 * the same way (docs/design/design-v1-volume.md 3). One at a time, in the
 * room's scope, so the search's twins open the same ones. View and Floors
 * are the sheets the bar's own buttons open.
 */
export function ChipDialogs(props: { openTime(): void }) {
  const store = useScoped(chipDialogSlot);
  const open = useStore(store, (s) => s.open);
  const opener = useRef<HTMLElement | null>(null);
  // Kept through the render that closes the dialog, whose close hands focus back to it.
  if (open) opener.current = open.returnFocus;
  const close = useCallback(() => store.setState({ open: null }), [store]);
  // A Room that ends while one is open leaves none behind for the next.
  useEffect(() => close, [close]);
  if (!open) return null;
  if (open.what.t === "handout") return <HandoutDialog opener={opener} onClose={close} />;
  if (open.what.t === "time") {
    return (
      <SheetDialog title={CHIP_WORDS.timeTitle} opener={opener} onClose={close} width={theme.layout.dialog.sm}>
        <TimeSteps
          onOpenTime={() => {
            close();
            props.openTime();
          }}
        />
      </SheetDialog>
    );
  }
  if (open.what.t === "xcard") return <XCardSheet opener={opener} onClose={close} />;
  if (open.what.t === "volume") return <VolumeDialog opener={opener} onClose={close} />;
  if (open.what.t === "view") return <ViewDialog opener={opener} onClose={close} />;
  if (open.what.t === "floor") return <FloorsSheetDialog opener={opener} onClose={close} />;
  return <NowPlayerDialog opener={opener} onClose={close} />;
}

function ViewDialog(props: { opener: RefObject<HTMLElement | null>; onClose(): void }) {
  return <ViewSheetDialog choice={useRoomViewChoice()} {...props} />;
}

/** A player's X-card from their You menu: the Menu panel's small card, in a sheet of its own (design-v1-qol.md 4, C7). */
function XCardSheet(props: { opener: RefObject<HTMLElement | null>; onClose(): void }) {
  const words = useRef<HTMLParagraphElement>(null);
  // The card's words take focus as it opens, never the X, as in the Menu panel, so a second Enter reads what the X does.
  useLayoutEffect(() => words.current?.focus(), []);
  return (
    <SheetDialog title="X-card" opener={props.opener} onClose={props.onClose} width={theme.layout.dialog.sm}>
      <XCardCard words={words} onCancel={props.onClose} onSent={() => {}} closeSheet={props.onClose} />
    </SheetDialog>
  );
}

/** What the handout dialog's viewer shows: a picked document, or a picked image. */
type DialogViewing = { kind: "doc"; id: string; opener: HTMLElement | null } | { kind: "image"; asset: AssetRow; title: string; opener: HTMLElement | null };

/**
 * Show a handout… from the DM panel, the DM menu and the search
 * (design-v1-qol.md 4, C4, D-261106-176): a card on a computer and a sheet on
 * a phone, with the library listed at once and a PDF's upload block above it.
 */
function HandoutDialog(props: { opener: RefObject<HTMLElement | null>; onClose(): void }) {
  const members = useRoomView((s) => s.view?.members);
  const docs = useRoomView((s) => s.view?.handoutDocs);
  const handouts = useRoomView((s) => s.view?.handouts);
  const assets = useAssets();
  const draft = useScoped(handoutDraftSlot);
  const formRef = useRef<HTMLDivElement>(null);
  const [viewing, setViewing] = useState<DialogViewing | null>(null);
  const viewOpener = useRef<HTMLElement | null>(null);
  viewOpener.current = viewing?.opener ?? null;
  const doc = viewing?.kind === "doc" ? docs?.[viewing.id] : undefined;
  const url = (id: string, variant: "full" | "thumb") => assets.url(id, variant);
  const viewer = doc
    ? docViewed(doc, handouts, url)
    : viewing?.kind === "image"
      ? {
          title: viewing.title,
          pages: viewerPagesOf(viewing.title, [{ assetId: viewing.asset.id, width: viewing.asset.width, height: viewing.asset.height }], url),
          showing: `image:${viewing.asset.id}`,
          details: `${viewing.asset.width} × ${viewing.asset.height} px.`,
        }
      : null;
  const formStart = () => formRef.current?.querySelector<HTMLElement>("button, input");
  useViewedGone(viewing !== null && viewer === null, () => setViewing(null), formStart);
  return (
    <ShowHandoutForm
      members={members ?? {}}
      docs={docs ?? {}}
      formRef={formRef}
      onViewDoc={(id, opener) => setViewing({ kind: "doc", id, opener })}
      onViewImage={(asset, title, opener) => setViewing({ kind: "image", asset, title, opener })}
      onClose={props.onClose}
      frame={({ body, buttons }) => (
        <SheetDialog title={CHIP_WORDS.handoutDialogTitle} opener={props.opener} onClose={props.onClose} width={theme.layout.dialog.sm} footer={buttons}>
          <Part>
            <JobBlock
              onLeave={() => formStart()?.focus()}
              onShow={(docId) => draft.setState(withPick(draft.getState(), { kind: "doc", docId }, docs?.[docId]?.title ?? ""))}
              onView={(id, opener) => setViewing({ kind: "doc", id, opener })}
            />
            {body}
          </Part>
          {viewer ? <HandoutViewer title={viewer.title} pages={viewer.pages} showing={viewer.showing} details={<span>{viewer.details}</span>} onClose={() => setViewing(null)} backClose opener={viewOpener} /> : null}
        </SheetDialog>
      )}
    />
  );
}

/** The DM clock's date line, "Day 4, 8:00 PM, Night": the chip's name less its "Time: ", which the popover's title says. */
function dateLine(t: number, clock: Parameters<typeof chipName>[1]): string {
  return chipName(t, clock).replace(/^Time: /, "");
}

/**
 * The clock's quick steps (design-v1-qol.md 4, C5): the date line, the four steps two
 * by two, and Open Time for the rest. In the DM clock chip's popover, and
 * in a sheet from the DM menu's Time while the chip gave way.
 */
export function TimeSteps(props: { onOpenTime(): void }) {
  const clock = useRoomView((s) => s.view?.clock);
  const encounter = useRoomView((s) => s.view?.encounter);
  if (!clock) return null;
  const now = clockNow(clock, encounter);
  return (
    <div data-chip-time="" style={{ display: "grid", gap: theme.space(2), minWidth: 0 }}>
      <div style={{ fontSize: theme.font.body14, fontWeight: theme.weight.strong }}>{dateLine(now, clock)}</div>
      <div role="group" aria-label="Move the clock on" style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(120px, 1fr))", gap: theme.space(2) }}>
        <ClockSteps now={now} clock={clock} />
      </div>
      <Line>
        <Go onClick={props.onOpenTime}>{CHIP_WORDS.openTime}</Go>
      </Line>
    </div>
  );
}

/** Tells the top bar while a chip's popover is open, so the bar stands over the notices with it (docs/design/design-v1-tool-options.md 7.6). */
function useRaise(open: boolean, onOpen: ((open: boolean) => void) | undefined): void {
  useLayoutEffect(() => onOpen?.(open), [open, onOpen]);
  useLayoutEffect(() => () => onOpen?.(false), [onOpen]);
}

/**
 * Tells the page where an open popover's box ends (viewport px, null once closed or
 * gone), as it opens and whenever its size or place changes. The notices over the map
 * start below it, so a toast such as "Blessed ended on Thorn." never stands under the
 * clock's steps while a second step is taken (docs/design/design-v1-calendar-c2c3.md 9).
 */
function useClearance(open: boolean, box: RefObject<HTMLElement | null>, report: ((bottom: number | null) => void) | undefined): void {
  useEffect(() => {
    if (!open || !report) return;
    let last: number | null = null;
    let frame = 0;
    let stop = () => {};
    const measure = () => {
      const el = box.current;
      const r = el?.getBoundingClientRect();
      // Unplaced, the box has no size yet: the observers report it again once it has.
      const bottom = r && r.height > 0 ? r.bottom : null;
      if (bottom !== last) report((last = bottom));
    };
    // The box is drawn after the open state commits, so it is watched from the first frame that has it.
    const attach = () => {
      const el = box.current;
      if (!el) {
        frame = requestAnimationFrame(attach);
        return;
      }
      measure();
      const resize = new ResizeObserver(measure);
      resize.observe(el);
      // Placement moves the box with its style, which a resize observer does not hear.
      const style = new MutationObserver(measure);
      style.observe(el, { attributes: true, attributeFilter: ["style"] });
      stop = () => {
        resize.disconnect();
        style.disconnect();
      };
    };
    attach();
    return () => {
      cancelAnimationFrame(frame);
      stop();
      report(null);
    };
  }, [open, box, report]);
}

/**
 * The DM's clock chip from 900 px up (design-v1-qol.md 4, C5, D-261106-126): its
 * words and a caret, opening the quick steps under it, which stay open
 * for a second step, so moving the clock no longer swaps the side panel's
 * tab. Open Time opens the Time panel. A player's clock chip still opens
 * Time (features/clock/ClockChip.tsx).
 */
export function DmClockChip(props: { onOpenTime(): void; onOpen?(open: boolean): void }) {
  const pop = usePopover({ kind: "dialog" });
  useRaise(pop.open, props.onOpen);
  const dock = useScoped(barDockSlot);
  const zoom = useUiScale();
  const report = useCallback(
    (bottom: number | null) => {
      // The dock reads the map's own px: from the page's top and in the chrome's zoom, as the lasting notices are.
      const top = pop.anchor.current?.closest("[data-rvtt-topbar]")?.getBoundingClientRect().top ?? 0;
      dock.setState({ popoverFoot: bottom === null ? null : (bottom - top) / zoom });
    },
    [dock, pop.anchor, zoom],
  );
  useClearance(pop.open, pop.box, report);
  const clock = useRoomView((s) => s.view?.clock);
  const encounter = useRoomView((s) => s.view?.encounter);
  if (!clock) return null;
  const now = clockNow(clock, encounter);
  return (
    <>
      <ChipButton anchor={pop.anchorProps} label={chipName(now, clock)} data={{ "data-chip": "clock" }}>
        {chipText(now, clock.calendar)}
      </ChipButton>
      <Popover handle={pop} side="below" flip bound={viewportBound} title={CHIP_WORDS.timeTitle}>
        <TimeSteps
          onOpenTime={() => {
            pop.close("pick");
            props.onOpenTime();
          }}
        />
      </Popover>
    </>
  );
}

// ---------------------------------------------------------------- a menu's asking and answers

/**
 * What an open chip menu keeps of its items (design-v1-qol.md 4, C2's move, D-261106-136):
 * an item that asked first, armed as its anyway item; the words of a
 * refusal said in place; and the item focus moves to. Kept by the chip,
 * not the menu, since an answer may come after the menu closed, and
 * cleared as it closes.
 */
export function useChipHost(handle: PopoverHandle) {
  const ui = useRoomUi();
  const [ask, setAsk] = useState<ChipAsk | null>(null);
  const [said, setSaid] = useState<ReadonlyMap<string, string>>(new Map());
  const [target, setTarget] = useState<string | null>(null);
  /*
   * The drawn items' ids and lines, as the popover's content key: the box
   * is placed once as it opens and lets its content scroll after, so an
   * item that arms or answers, growing a line and Cancel, places it again
   * to stand whole (Popover.tsx contentKey).
   */
  const [shape, setShape] = useState("");
  // What the open menu draws now, for an answer that comes later: in place while its item is there, else a toast.
  const drawn = useRef<{ open: boolean; ids: ReadonlySet<string> }>({ open: false, ids: new Set() });
  const open = handle.open;
  useEffect(() => {
    if (open) return;
    drawn.current = { open: false, ids: new Set() };
    setAsk(null);
    setSaid(new Map());
    setTarget(null);
  }, [open]);

  const settle = (id: string, answer: ChipAnswer) => {
    if (answer.t === "taken") {
      // Accepted: the menu closes, and focus goes back to its chip.
      if (drawn.current.open) handle.close("pick");
      return;
    }
    if (drawn.current.open && drawn.current.ids.has(id)) setSaid((m) => new Map(m).set(id, answer.words));
    else ui.notify(answer.words, "error");
  };

  const answers = useAnswersAbout();
  const pick = (env: ChipEnv, items: readonly ChipItem[], id: string, pressedAt: number): MenuPickResult => {
    const item = items.find((i) => i.id === id);
    if (!item) return undefined;
    if (ask && id === cancelId(ask.id)) {
      setAsk(null);
      setTarget(ask.id);
      return "stay";
    }
    const confirmed = ask !== null && id === anywayId(ask.id);
    const base = confirmed ? ask.id : id;
    if (!answers(base, confirmed, pressedAt)) return "stay";
    setAsk(null);
    if (said.has(base)) {
      const next = new Map(said);
      next.delete(base);
      setSaid(next);
    }
    const result = item.run(env);
    if (result.t === "ask") {
      setAsk({ id: base, about: result.about, warning: result.warning, anyway: result.anyway });
      setTarget(anywayId(base));
      return "stay";
    }
    if (result.t === "wait") {
      setTarget(base);
      void result.answer.then((answer) => settle(base, answer));
      return "stay";
    }
    return undefined;
  };

  /** The question no longer fits what its item does. Hidden alone, it would come back unasked, and take the next press for its answer, once what it was about does. */
  const letGo = (focusLost: boolean) => {
    setAsk(null);
    // Its item goes with it, and the focus where it stood there.
    setTarget(focusLost && ask ? ask.id : null);
  };

  return { ask, said, target, drawn, pick, letGo, shape, setShape };
}

export type ChipHost = ReturnType<typeof useChipHost>;

/** An item's line under its words: the warning in the warning color, a refusal in red, the shared wait, or why an item is off, dim with it as a note is (Menu.tsx). */
function underLine(item: ChipItem): ReactNode {
  const under = item.under;
  if (!under) return null;
  if (under.tone === "busy") return <Loading small delay={0} live={false} text={under.text} />;
  const color = under.tone === "warning" ? theme.color.warning : under.tone === "danger" ? theme.color.dangerText : item.disabled ? theme.color.textDisabled : theme.color.textMuted;
  // Focus goes to the item that answers a warning, so that is marked as a question for Enter pressed twice.
  return <span {...(under.tone === "warning" ? ASKS : null)} style={{ fontSize: theme.font.small, fontWeight: theme.weight.regular, lineHeight: theme.leading.body, color }}>{under.text}</span>;
}

/**
 * What each act wears before its words. The DM menu holds switches and a
 * choice too, and words alone would not say which of its lines do something
 * at a tap. The eye is for what shows players something, or takes it back.
 */
const ACT_SIGNS: Readonly<Record<ChipAct, IconName>> = {
  hideHandout: "hidden",
  showRecent: "shown",
  showHandout: "shown",
  endBlackout: "shown",
  showPlayers: "shown",
  movePlayers: "group",
  bringEveryone: "focus",
  viewAs: "person",
  viewAsParty: "person",
  viewAsTv: "person",
  time: "time",
  nowPlaying: "music",
  volume: "volume",
  view: "viewTopDown",
  floor: "floors",
  redo: "redo",
  newCharacter: "characters",
  sheet: "characters",
  xcard: "about",
  cancel: "close",
  show: "device",
};

/** The shared Menu's items for chipMenus.ts's: a line under the words goes in the item's content, named by its title, its words heard as its description. */
export function menuItemOf(item: ChipItem): MenuItem {
  const base: MenuItem = {
    id: item.id,
    title: item.title,
    ...(item.role === "action" ? { kind: item.role, glyph: <Icon name={ACT_SIGNS[item.kind]} size="sm" /> } : { kind: item.role, checked: item.checked === true }),
    ...(item.note !== undefined ? { note: item.note } : {}),
    ...(item.description !== undefined ? { description: item.description } : {}),
    ...(item.disabled ? { disabled: true } : {}),
    ...(item.busy ? { busy: true } : {}),
    data: { "data-chip-item": item.id, ...(item.part ? partMark(item.part) : {}) },
  };
  if (!item.under) return base;
  return {
    ...base,
    // A busy item says it waits in its name. Otherwise the line is the item's description, and its name stays its title.
    ...(item.under.tone !== "busy" ? { label: item.title } : {}),
    content: (
      <span style={{ flex: "1 1 auto", minWidth: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(0.5), padding: `${theme.space(1.5)}px 0`, whiteSpace: "normal", overflowWrap: "break-word", wordBreak: "normal" }}>
        <span>{item.title}</span>
        {underLine(item)}
      </span>
    ),
  };
}

/** The sections as the host has them now, for as long as the open menu draws them: a question that fits its item no more is let go. */
export function useDrawnBy(host: ChipHost, sections: readonly ChipSection[]): ChipSection[] {
  const { ask } = host;
  const drawn = asDrawn(sections, { ask, said: host.said });
  const items = itemsOf(drawn);
  useLayoutEffect(() => {
    host.drawn.current = { open: true, ids: new Set(items.map((i) => i.id)) };
  });
  const stands = ask === null || items.some((i) => i.id === anywayId(ask.id));
  useLayoutEffect(() => {
    if (!stands) host.letGo(document.activeElement === null || document.activeElement === document.body);
  }, [stands]);
  return drawn;
}

/** One chip's menu, drawn while open: the sections as the host draws them, the pick through the host, and focus where the host moves it. */
export function ChipMenuBody(props: { host: ChipHost; env: ChipEnv; label: string; sections: readonly ChipSection[]; mark: string }) {
  const { host } = props;
  const drawn = useDrawnBy(host, props.sections);
  const items = itemsOf(drawn);
  const shape = items.map((i) => (i.under ? `${i.id}:${i.under.tone}` : i.id)).join(" ");
  const { setShape } = host;
  useLayoutEffect(() => setShape(shape), [shape, setShape]);
  const sections: MenuSection[] = drawn.map((s) => ({ key: s.key, ...(s.heading ? { heading: s.heading } : {}), ...(s.separator ? { separator: true } : {}), items: s.items.map(menuItemOf) }));
  return (
    // Held to a side panel's width, as the other menus are, so a long title or a move's warning wraps there.
    <div style={{ maxWidth: theme.layout.listCap }}>
      <Menu label={props.label} sections={sections} onPick={(id, _by, pressedAt) => host.pick(props.env, items, id, pressedAt)} focus={host.target} openAtEdge data={{ "data-chip-menu": props.mark }} />
    </div>
  );
}

// ---------------------------------------------------------------- the DM's chips

/** A guarded lift this page sent and the server has not answered: the reveal's (movePlayers.ts), which leaves the blackout on until it lands. */
function revealingTo(pending: readonly { op: ClientOp }[]): string | null {
  for (const p of pending) if (p.op.t === "view.blackout" && p.op.whilePlayersOn !== undefined) return p.op.whilePlayersOn;
  return null;
}

/** Whether the players still see black: the blackout, or a reveal's lift that is still out. The top bar keeps Players see black that long. */
export function useBlackoutShown(): boolean {
  return useRoomView((s) => s.view?.meta.view.blackout === true || revealingTo(s.pending) !== null);
}

/**
 * The DM's view as the DM menu reads it (chipMenus.ts DmMenuView), for the
 * menu while it is open and the search's twins. `timeGaveWay`: the clock
 * chip is off the bar. `nowPlayingGaveWay`: Now playing's is. `images`:
 * the library's handout images once listed (LibraryProbe), else null. The
 * rows for what else gave way are the menu's to add (useBarRows), since the
 * search reaches each of those elsewhere.
 */
export function useDmMenuView(timeGaveWay: boolean, nowPlayingGaveWay: boolean, images: ReadonlySet<string> | null): DmMenuView {
  const roomId = useRoomView((s) => s.roomId);
  const blackout = useRoomView((s) => s.view?.meta.view.blackout === true);
  const follow = useRoomView((s) => s.view?.meta.view.follow === true);
  const viewing = useRoomView((s) => (s.sceneId ? s.view?.scenes[s.sceneId] : undefined)) ?? null;
  const playerId = useRoomView((s) => s.view?.meta.playerSceneId ?? null);
  // The players' place ("Tower · Ground floor" with floors), a string so an unchanged one rerenders nothing.
  const playerName = useRoomView((s) => (playerId && s.view?.scenes[playerId] ? placeName(s.view, playerId) : undefined));
  const playersHoldHere = useRoomView((s) => (s.view && s.sceneId ? openFloor(s.view, s.sceneId) : false));
  const playersSceneHere = useRoomView((s) => (s.view && s.sceneId ? onPlayersScene(s.view, s.sceneId) : false));
  const handouts = useRoomView((s) => s.view?.handouts);
  const handoutDocs = useRoomView((s) => s.view?.handoutDocs);
  const members = useRoomView((s) => s.view?.members);
  const clock = useRoomView((s) => s.view?.clock);
  const encounter = useRoomView((s) => s.view?.encounter);
  // A string too: the party's sight changes at every step of a token, and what a move warns of rarely.
  const moveAsks = useRoomView((s) => (s.view && viewing ? moveQuestion(viewing, { viewingId: s.sceneId, sight: sightOf(s.view) }) : null));
  const movingTo = useRoomView((s) => movingPlayersTo(s.pending));
  const revealing = useRoomView((s) => revealingTo(s.pending));
  const outShown = useDelayed(movingTo !== null || revealing !== null);
  const recentStore = useScoped(recentHandoutsSlot);
  // This device's list for the room, read once, as the Handouts panel reads it.
  useEffect(() => loadRecent(recentStore, roomId), [recentStore, roomId]);
  const recent = useStore(recentStore, (s) => s.entries);
  const scope = useRoomScope();
  const subscribe = useCallback((listener: () => void) => subscribeFocus(scope, listener), [scope]);
  const readFocus = () => sceneInFocus(scope);
  // The same read serves a render to markup, so the room search's test can draw the menu's view (features/search/SearchSheet.test.ts).
  const focusScene = useSyncExternalStore(subscribe, readFocus, readFocus);
  const now = clock ? clockNow(clock, encounter) : null;
  return {
    ...ON_THE_BAR,
    blackout,
    follow,
    viewing,
    playerScene: playerId && playerName !== undefined ? { id: playerId, name: playerName } : null,
    playersHoldHere,
    playersSceneHere,
    focusHere: viewing !== null && focusScene === viewing.id,
    handouts: handouts ?? {},
    handoutDocs: handoutDocs ?? {},
    members: members ?? {},
    recent,
    images,
    time: timeGaveWay && clock && now !== null ? { text: chipText(now, clock.calendar), name: chipName(now, clock) } : null,
    nowPlaying: nowPlayingGaveWay,
    redo: null,
    moveAsks,
    movingTo,
    revealing,
    outShown,
  };
}

/**
 * Lists the library while a recent image might be offered, as the
 * Handouts panel's Recent list does, and hands up its handout images'
 * ids, so a deleted image leaves the menu, and the room search, which
 * reads the menu's view (features/search/SearchSheet.tsx). Until they
 * come, an image is offered and the server's own check decides
 * (D-261106-208).
 */
export function LibraryProbe(props: { onImages(ids: string | null): void }) {
  const roomId = useRoomView((s) => s.roomId);
  const library = useLibrary(roomId);
  const ids = library.rows ? library.rows.filter((a) => a.kind === "handout").map((a) => a.id).join(" ") : null;
  const { onImages } = props;
  useEffect(() => onImages(ids), [ids, onImages]);
  return null;
}

/** The library's handout image ids as LibraryProbe hands them up, a string so an unchanged list is the same value. */
export function useImages(): [ReadonlySet<string> | null, (ids: string | null) => void] {
  const [ids, setIds] = useState<string | null>(null);
  const images = useMemo(() => (ids === null ? null : new Set(ids.split(" ").filter((id) => id !== ""))), [ids]);
  return [images, setIds];
}

/** The menu home's hidden parts as chip menu items, each saying it shows again as it is picked (features/modules/ShowFocus.tsx). */
function useMenuShows(): ChipShow[] {
  const parts = useHiddenHere("menu");
  const said = useShowSaid();
  return parts.map((p) => ({
    id: p.id,
    label: p.label,
    show: () => {
      p.show();
      said(p.name);
    },
  }));
}

/** Which of the bar's other buttons are off it, and so rows in its chip's menu. Redo is a DM's alone. */
export type GaveWay = { volume?: boolean; view?: boolean; floor?: boolean; redo?: boolean };

const ON_THE_BAR: BarRows = { volume: null, view: null, floor: null };

/** Those rows' words. Read by the open menu alone. */
function useBarRows(gaveWay: GaveWay): BarRows {
  const volume = useVolumeNote();
  const { shown } = useRoomViewChoice();
  const floor = useShownFloor();
  return {
    volume: gaveWay.volume ? volume : null,
    view: gaveWay.view ? VIEW_NAMES[shown.kind] : null,
    floor: gaveWay.floor && floor ? (floor.floor?.name ?? floor.name) : null,
  };
}

function DmMenuBody(props: { host: ChipHost; anchor: () => HTMLElement | null; timeGaveWay: boolean; nowPlayingGaveWay: boolean; gaveWay: GaveWay; blackoutOnly: boolean }) {
  const [images, setImages] = useImages();
  const history = usePlayHistory();
  const view: DmMenuView = { ...useDmMenuView(props.timeGaveWay, props.nowPlayingGaveWay, images), ...useBarRows(props.gaveWay), redo: props.gaveWay.redo ? history.redo : null };
  const env = useChipEnv(props.anchor);
  // The menu home's ways back end the DM menu (docs/design/design-v1-features.md 6), never the blackout's own menu.
  const hidden = useMenuShows();
  const sections: ChipSection[] = props.blackoutOnly ? [{ key: "blackout", items: blackoutItems(view) }] : [...dmMenuSections(view), ...showSection(hidden)];
  return (
    <>
      {!props.blackoutOnly && view.recent.some((e) => e.kind === "image") ? <LibraryProbe onImages={setImages} /> : null}
      <ChipMenuBody host={props.host} env={env} label={props.blackoutOnly ? CHIP_WORDS.blackoutMenuName : CHIP_WORDS.dmMenuName} sections={sections} mark={props.blackoutOnly ? "blackout" : "dm"} />
    </>
  );
}

/**
 * The DM chip (design-v1-qol.md 4, C1, The chips' look and Words): the member dot, "DM" and a caret,
 * opening the DM menu under it, on a computer and a phone alike
 * (D-261106-120, D-261106-176). Where the bar is short it is its dot, and
 * during a blackout there the crossed eye, whose menu leads with the
 * blackout's items (D-261106-123). `gaveWay`: the bar's buttons that are
 * off it, which the menu holds as rows.
 */
export function DmChip(props: { dot: boolean; eye: boolean; eyeSlim?: boolean; timeGaveWay: boolean; nowPlayingGaveWay?: boolean; gaveWay?: GaveWay; chipRef?: Ref<HTMLButtonElement>; onOpen?(open: boolean): void }) {
  const menu = usePopover({ kind: "menu" });
  useRaise(menu.open, props.onOpen);
  const host = useChipHost(menu);
  const color = useRoomView((s) => (s.you ? s.view?.members[s.you.memberId]?.color : undefined)) ?? theme.color.accent;
  const anchor = useCallback(() => menu.anchor.current, [menu.anchor]);
  const chip = props.eye ? (
    <ChipButton anchor={menu.anchorProps} label={CHIP_WORDS.eyeName} tip={CHIP_WORDS.eyeName} alert round slim={props.eyeSlim} buttonRef={props.chipRef} data={{ "data-chip": "dm", "data-chip-form": "eye" }}>
      <Icon name="hidden" size="sm" />
    </ChipButton>
  ) : props.dot ? (
    <ChipButton anchor={menu.anchorProps} label={CHIP_WORDS.dmChipName} tip={CHIP_WORDS.dmDotDescription} round buttonRef={props.chipRef} data={{ "data-chip": "dm", "data-chip-form": "dot" }}>
      <ChipDot color={color} />
    </ChipButton>
  ) : (
    <ChipButton anchor={menu.anchorProps} label={CHIP_WORDS.dmChipName} buttonRef={props.chipRef} data={{ "data-chip": "dm" }}>
      <ChipDot color={color} />
      {CHIP_WORDS.dmChip}
    </ChipButton>
  );
  return (
    <>
      {chip}
      <Popover handle={menu} side="below" bound={viewportBound} contentKey={host.shape}>
        <DmMenuBody host={host} anchor={anchor} timeGaveWay={props.timeGaveWay} nowPlayingGaveWay={props.nowPlayingGaveWay === true} gaveWay={props.gaveWay ?? {}} blackoutOnly={false} />
      </Popover>
    </>
  );
}

/**
 * Players see black (design-v1-qol.md 4, C2, D-261106-122): its words and a caret,
 * opening the Blackout menu: End the blackout, and while the DM looks at
 * another scene, Show players <scene>. It stays while a reveal is out
 * (useBlackoutShown). When it goes with the blackout, focus goes to the
 * DM chip (`fallbackFocus`).
 */
export function BlackoutChip(props: { fallbackFocus(): HTMLElement | null; onOpen?(open: boolean): void }) {
  const menu = usePopover({ kind: "menu", fallbackFocus: props.fallbackFocus });
  useRaise(menu.open, props.onOpen);
  const host = useChipHost(menu);
  const anchor = useCallback(() => menu.anchor.current ?? props.fallbackFocus(), [menu.anchor, props]);
  return (
    <>
      <ChipButton anchor={menu.anchorProps} label={CHIP_WORDS.playersSeeBlack} alert data={{ "data-chip": "blackout" }}>
        {CHIP_WORDS.playersSeeBlack}
      </ChipButton>
      <Popover handle={menu} side="below" bound={viewportBound} contentKey={host.shape}>
        <DmMenuBody host={host} anchor={anchor} timeGaveWay={false} nowPlayingGaveWay={false} gaveWay={{}} blackoutOnly />
      </Popover>
    </>
  );
}

// ---------------------------------------------------------------- a player's chip

/** What the party's view is called where a player's chip has their name. */
const PARTY_CHIP = { name: "The party", tip: "Viewing as the party" } as const;

/**
 * Who a player's chip is for: their own member, or the party in View as
 * the party, which is on no roster and takes the preview's cream for its
 * dot (docs/design/design-v1-audience-previews.md 3). Null for a player
 * whose member is not read yet.
 */
function useYou(): { name: string; color: string; tip: string } | null {
  const member = useRoomView((s) => (s.you ? s.view?.members[s.you.memberId] : undefined));
  const party = usePreview()?.kind === "party";
  if (member) return { name: member.name, color: member.color, tip: `You are ${member.name}` };
  return party ? { ...PARTY_CHIP, color: theme.color.highlightFill } : null;
}

/** The name on a player's chip, which the bar measures its parts by (Room.tsx). "" with none. */
export const useYouName = (): string => useYou()?.name ?? "";

function YouMenuBody(props: { host: ChipHost; anchor: () => HTMLElement | null; gaveWay: GaveWay }) {
  const rows = useBarRows(props.gaveWay);
  const memberId = useRoomView((s) => s.you?.memberId ?? "");
  const member = useYou() ?? undefined;
  const characters = useRoomView((s) => s.view?.characters);
  const preview = usePreview() !== null;
  const makes = useRoomView((s) => stepOf(s, preview)?.kind === "make");
  const env = useChipEnv(props.anchor);
  const hidden = useMenuShows();
  const sections = [...youMenuSections({ memberId, member, characters: characters ?? {}, makes, preview, ...rows }), ...showSection(hidden)];
  return <ChipMenuBody host={props.host} env={env} label={CHIP_WORDS.youMenuName} sections={sections} mark="you" />;
}

/**
 * A player's chip (design-v1-qol.md 4, C7, D-261106-130): their dot, their name and a
 * caret, or only the dot where the bar is short, opening the You menu:
 * Make your character while that is their next step, each of their
 * characters' sheets, the bar's buttons that are off it (`gaveWay`), and
 * the X-card. In View as a player it is that
 * player's, from the preview's projection, its X-card off (D-261106-134).
 */
export function YouChip(props: { dot: boolean; gaveWay?: GaveWay; onOpen?(open: boolean): void }) {
  const menu = usePopover({ kind: "menu" });
  useRaise(menu.open, props.onOpen);
  const host = useChipHost(menu);
  const member = useYou();
  const anchor = useCallback(() => menu.anchor.current, [menu.anchor]);
  if (!member) return null;
  const you = member.tip;
  return (
    <>
      {props.dot ? (
        <ChipButton anchor={menu.anchorProps} label={youChipName(member.name)} tip={you} round data={{ "data-chip": "you", "data-chip-form": "dot" }}>
          <ChipDot color={member.color} />
        </ChipButton>
      ) : (
        <ChipButton anchor={menu.anchorProps} label={youChipName(member.name)} tip={you} shrink data={{ "data-chip": "you" }}>
          <ChipDot color={member.color} />
          <span data-chip-name="" style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{member.name}</span>
        </ChipButton>
      )}
      <Popover handle={menu} side="below" bound={viewportBound} contentKey={host.shape}>
        <YouMenuBody host={host} anchor={anchor} gaveWay={props.gaveWay ?? {}} />
      </Popover>
    </>
  );
}
