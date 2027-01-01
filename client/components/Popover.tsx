import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { ScrollForMore } from "./ScrollForMore.tsx";
import { effectiveZoom } from "../features/device/layout.ts";
import { subscribeUiScale, uiScale } from "../features/device/settings.ts";
import { useBackClose } from "../lib/backClose.ts";
import { isComposing } from "../lib/composing.ts";
import { isEcho } from "../lib/doubleTap.ts";
import { backAnswersQuestion, escapeIsTaken } from "../lib/escapeFirst.ts";
import { followField, readKeyboardView, subscribeKeyboard, visibleSpan } from "../lib/keyboardInset.ts";
import { stopIndex, tabStops, type RadioMark } from "../lib/modalDialog.ts";
import { theme } from "../lib/theme.ts";
import { useScoped } from "../state/scope.ts";
import { isTextField } from "../state/shortcuts.ts";
import { fitRowsIn } from "./kinds/fitRows.ts";
import { StandContext } from "./kinds/stand.ts";
import { sectionLabelLook } from "./Panel.tsx";
import { KeyOpening } from "./popoverFocus.ts";
import { anchorInView, chromeRect, clipToVisible, needsPlace, popoverPlace, type Place, type PlaceFrame, type PopoverSide, type Rect } from "./popoverPlace.ts";
import {
  closesAfterTab,
  escapeCloses,
  focusAfterLeave,
  focusMoveCloses,
  focusOnClose,
  isMapTarget,
  keyIntoMenu,
  openFocus,
  openingStop,
  popoverSlot,
  tabOut,
  type CloseReason,
  type FocusAt,
  type OpenHow,
  type PopoverEntry,
  type PopoverRoom,
  type PressWhere,
} from "./popoverRules.ts";

export type { CloseReason, OpenHow } from "./popoverRules.ts";
export type { PopoverSide, Rect } from "./popoverPlace.ts";

/**
 * The shared popover base (docs/design/design-v1-tool-options.md 7.1): one
 * non-modal popover for the whole room, with the rules in
 * components/popoverRules.ts and the placement in popoverPlace.ts. A
 * consumer takes a handle from usePopover, spreads `anchorProps` on its
 * anchor, and renders <Popover> right after the anchor in the page, so the
 * popover is next in Tab order. "dialog" popovers hold a tool's choices
 * and settings (role="dialog", named by their title). "menu" popovers hold
 * a <Menu> (components/Menu.tsx): the side panel's More, Setup and Tools.
 *
 * Non-modal: no scrim, no inert room, no focus trap, so the map and every
 * control outside keep working. One popover is open in the room at a
 * time, whoever owns it. A press outside closes it as the press starts
 * and goes on to its target, and a touch outside as it lifts, unless the
 * browser took it for a scroll, while a press on the map only closes it,
 * once the press ends as one pointer, so a pinch keeps it open. Focus
 * goes in only when a key opened it. Escape, Tab, Shift+Tab, Android's
 * Back, focus moving away, its anchor leaving and a scroll that takes its
 * anchor out of view (scrolledAway) close it.
 *
 * The box is drawn in the browser's top layer, a manual popover
 * (showInTopLayer), so no scroller, transform or stacking context around
 * its anchor clips or covers it. In the page it stays right after its
 * anchor. The box also stands at `theme.z.popover` in its stacking
 * context, and while it is open the consumer raises the element that
 * holds it (the options row, the toolbar, the side panel) to
 * `theme.z.popover` too (7.6), which keeps it over notices and toasts in
 * a browser with no popovers.
 */

export type PopoverKind = "dialog" | "menu";

type FocusInside = (from: "first" | "last") => void;

/**
 * Lays the content out before the box measures it. Room is the available
 * width inside its padding and border, in the chrome's own px. A menu
 * measures complete list items or balances its tile rows there.
 */
type FitContent = (room: number) => void;

export type PopoverHandle = {
  readonly kind: PopoverKind;
  /** The id of what the anchor controls while open: the dialog's box, or the menu. */
  readonly contentId: string;
  readonly open: boolean;
  /** How the open popover was opened. */
  readonly how: OpenHow;
  readonly anchor: RefObject<HTMLElement | null>;
  readonly box: RefObject<HTMLDivElement | null>;
  /** Moves focus into the open popover, as a key open does: a menu's checked item, else its first (or with "last", its last), or a dialog's chosen option, else its first control. */
  readonly focusInside: RefObject<FocusInside | null>;
  show(how: OpenHow): void;
  close(reason: CloseReason): void;
  /** The anchor's click: opens it, by a key when the click came from no pointer (`detail` 0), or closes it. */
  onAnchorClick(e: { detail: number }): void;
  /** Down and Up on a menu's anchor open it with focus in it, or move focus into it while open. Whether it used the key. */
  onAnchorKeyDown(e: ReactKeyboardEvent): boolean;
  /** Spread on the anchor, or take the parts a consumer composes with its own (More's tab keys). */
  readonly anchorProps: {
    ref(el: HTMLElement | null): void;
    "aria-haspopup": PopoverKind;
    "aria-expanded": boolean;
    "aria-controls": string | undefined;
    onClick(e: { detail: number }): void;
    onKeyDown(e: ReactKeyboardEvent): void;
  };
};

const POINTER_OPEN: OpenHow = { by: "pointer", from: "first" };

export function usePopover(options: {
  kind: PopoverKind;
  /** After it closed, with why. */
  onClose?(reason: CloseReason): void;
  /** Where focus goes on a close that would put it on the anchor, once the anchor has gone: ⋯ for a tool popover. */
  fallbackFocus?(): HTMLElement | null;
  /**
   * Whether this close takes the anchor away with it, read as it closes.
   * Focus then goes to `fallbackFocus` though the anchor is still drawn:
   * the Now playing chip stays while its player is open, and goes as it
   * closes once nothing plays (docs/design/design-v1-sound-layout.md 5.1).
   * Focus put on it would be lost a render later.
   */
  anchorGoes?(): boolean;
}): PopoverHandle {
  const room = useScoped(popoverSlot);
  const key = useId();
  const latest = useRef(options);
  latest.current = options;
  const anchor = useRef<HTMLElement | null>(null);
  const box = useRef<HTMLDivElement | null>(null);
  const how = useRef<OpenHow>(POINTER_OPEN);
  const focusInside = useRef<FocusInside | null>(null);
  /** The consumer is unmounting, and its anchor with it: focus goes to what the consumer names. */
  const leaving = useRef(false);
  const open = useSyncExternalStore(
    room.subscribe,
    () => room.current()?.key === key,
    () => false,
  );

  const entry = useMemo<PopoverEntry>(
    () => ({
      key,
      where: (target) => pressWhere(target, box.current, anchor.current),
      close(reason) {
        if (room.current()?.key !== key && reason !== "replaced") return;
        // Focus moves before the popover goes, so it never falls to the page on the way.
        if (focusOnClose(reason, focusAt(document.activeElement, box.current, anchor.current)) === "anchor") focusAnchor(anchorStays(leaving.current, latest.current.anchorGoes) ? anchor.current : null, latest.current.fallbackFocus);
        room.release(key);
        latest.current.onClose?.(reason);
      },
    }),
    [room, key],
  );

  const show = useCallback(
    (h: OpenHow) => {
      attachRoom(room);
      how.current = h;
      room.open(entry);
      if (openFocus(h) === "anchor") anchor.current?.focus({ preventScroll: true });
    },
    [room, entry],
  );

  const anchorRef = useCallback(
    (el: HTMLElement | null) => {
      anchor.current = el;
      if (el) return;
      // Checked once the commit is done: React's development double mount detaches a ref and attaches it again.
      queueMicrotask(() => {
        if (anchor.current === null) entry.close("gone");
      });
    },
    [entry],
  );

  // A layout effect, so focus inside moves on before the popover's nodes leave the page.
  useLayoutEffect(
    () => () => {
      leaving.current = true;
      entry.close("gone");
      leaving.current = false;
    },
    [entry],
  );

  const kind = options.kind;
  const onAnchorClick = (e: { detail: number }) => {
    if (room.current()?.key === key) entry.close("anchor");
    else show(e.detail === 0 ? { by: "key", from: "first" } : POINTER_OPEN);
  };
  const onAnchorKeyDown = (e: ReactKeyboardEvent): boolean => {
    if (kind !== "menu" || e.altKey || e.ctrlKey || e.metaKey || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return false;
    e.preventDefault();
    const from = e.key === "ArrowUp" ? "last" : "first";
    if (room.current()?.key === key) focusInside.current?.(from);
    else show({ by: "key", from });
    return true;
  };
  const contentId = `${key}-popover`;
  return {
    kind,
    contentId,
    open,
    how: how.current,
    anchor,
    box,
    focusInside,
    show,
    close: entry.close,
    onAnchorClick,
    onAnchorKeyDown,
    anchorProps: {
      ref: anchorRef,
      "aria-haspopup": kind,
      "aria-expanded": open,
      "aria-controls": open ? contentId : undefined,
      onClick: onAnchorClick,
      onKeyDown: onAnchorKeyDown,
    },
  };
}

type PopoverContextValue = {
  handle: PopoverHandle;
  /** `across`: Right and Left move in it too, as in a menu of tiles. */
  setInsideFocus(focus: FocusInside | null, across?: boolean): void;
  setFitContent(fit: FitContent | null): void;
  /** Where the box stands now, or null before it is placed: a menu reads whether it covers its anchor (Menu.tsx). */
  placed: { readonly current: Place | null };
};

const PopoverContext = createContext<PopoverContextValue | null>(null);

/** The box's padding, which its "Scroll for more" sticks past to lie on the foot. */
const POPOVER_PAD = theme.space(3);

/** The popover a component renders in, for a <Menu>. */
export function usePopoverContext(): PopoverContextValue {
  const value = useContext(PopoverContext);
  if (!value) throw new Error("This component renders inside a Popover");
  return value;
}

export type PopoverProps = {
  handle: PopoverHandle;
  /** The side of its anchor it opens on. */
  side: PopoverSide;
  /**
   * The rectangle it keeps inside, in the chrome's own px, or a function
   * that measures it, read as it opens, at each render of its consumer and
   * whenever its anchor moves or the window resizes. Without one it is
   * the whole window, as a roll's menu takes it (FL-17).
   */
  bound?: Rect | (() => Rect);
  /** A taller rectangle it may grow into where the bound leaves less than `minHeight`. */
  rise?: Rect | (() => Rect) | null;
  /**
   * From its anchor's edge, or worked out from the anchor's rectangle where
   * the popover opens from a line other than that edge: a tool popover
   * stands 6 px above its options row or the toolbar, whatever the chip's
   * place inside them (docs/design/design-v1-tool-options.md 7.3).
   */
  gap?: number | ((anchor: Rect) => number);
  margin?: number;
  /** Below this the popover rises into `rise`: a tool popover's title and one 44 px row. */
  minHeight?: number;
  /** Opens on the other side of its anchor where its content does not fit on `side` and the other side has more room (popoverPlace.ts). */
  flip?: boolean;
  /** Never stands over its anchor, though its content then scrolls (popoverPlace.ts). */
  keepClear?: boolean;
  /** Drawn in the section label's look, and a dialog's name unless `label` gives another. */
  title?: string;
  /** A dialog's name where it draws no title, or where its name says more than its title: ⋯'s "More" is "More Area options". */
  label?: string;
  /** The id of a dialog's words where it holds no control, so a screen reader hears them as a key opens it. */
  describedBy?: string;
  /**
   * Asked before Escape or Back closes it: true keeps it open, as a roll's
   * options inside an ability's list step back to the list
   * (docs/design/design-v1-stat-block-rolls.md 5.3). A Back it kept open
   * registers the popover anew, since that Back used up its history
   * entry. An Escape it kept open touches no history.
   */
  stepBack?(reason: "escape" | "back"): boolean;
  /**
   * Names what it shows. A change places the box again for its new
   * content, from its top, as an ability's rows in its loading line's
   * place (docs/design/design-v1-stat-block-rolls.md 4.6). Content that only
   * changes inside it scrolls instead, so nothing under a finger moves.
   */
  contentKey?: string;
  children: ReactNode;
};

/**
 * Whether an element stands inside an open popover. Focus there is the
 * popover's to keep: when its control goes, the popover moves focus to its
 * next control, else to its anchor. A consumer that keeps focus for its
 * own controls, such as the options row, leaves such focus alone, so it
 * never pulls it out to a control behind the popover.
 */
export function inPopoverBox(el: Element | null): boolean {
  return el?.closest("[data-rvtt-popover]") != null;
}

/** The whole window in the chrome's own px, which the interface size zooms. */
function wholeWindow(): Rect {
  const scale = uiScale();
  return { left: 0, top: 0, right: window.innerWidth / scale, bottom: window.innerHeight / scale };
}

/** Drawn while its handle is open. A row of actions in it stands over the page, also where its anchor stands in one (kinds/stand.ts). */
export function Popover(props: PopoverProps) {
  return props.handle.open ? (
    <StandContext.Provider value="over">
      <OpenPopover {...props} />
    </StandContext.Provider>
  ) : null;
}

function OpenPopover(props: PopoverProps) {
  const { handle } = props;
  const dialog = handle.kind === "dialog";
  const titleId = useId();
  const [more, setMore] = useState(false);
  /*
   * Over the on-screen keyboard with less room than its title and one row
   * (`minHeight`), as a tool's popover on a phone held sideways at 130%, it
   * draws neither its title nor "Scroll for more", so a whole row shows
   * and takes a tap. The title still names it.
   */
  const [tight, setTight] = useState(false);
  const tightNow = useRef(false);
  const latest = useRef(props);
  latest.current = props;
  const frame = useRef<PlaceFrame | null>(null);
  const menuFocus = useRef<FocusInside | null>(null);
  const menuAcross = useRef(false);
  const keyOpening = useRef<KeyOpening | null>(null);
  keyOpening.current ??= new KeyOpening({
    focusInside: (from) => {
      const box = latest.current.handle.box.current;
      if (menuFocus.current) menuFocus.current(from);
      else if (box) focusFirstStop(box);
    },
    waiting: () => {
      const box = latest.current.handle.box.current;
      return box !== null && document.activeElement === box;
    },
  });
  const fitContent = useRef<FitContent | null>(null);
  const placed = useRef<Place | null>(null);
  // The field inside it follows, until a scroll of the viewer's own (lib/keyboardInset.ts followField).
  const follower = useRef<ReturnType<typeof followField> | null>(null);
  const context = useMemo<PopoverContextValue>(
    () => ({
      handle,
      setInsideFocus: (focus, across = false) => {
        menuFocus.current = focus;
        menuAcross.current = across;
      },
      setFitContent: (fit) => void (fitContent.current = fit),
      placed,
    }),
    [handle],
  );

  const updateMore = useCallback(() => {
    const box = latest.current.handle.box.current;
    if (box) setMore(box.scrollTop + box.clientHeight < box.scrollHeight - 1);
  }, []);

  /*
   * Placed as it opens, and again only when the anchor, the bound or the
   * rise region changes, never when its own content does: past its box
   * the content scrolls, so nothing under a finger moves because a choice
   * inside it added a line.
   */
  const place = useCallback(
    (force: boolean) => {
      const p = latest.current;
      const box = p.handle.box.current;
      const anchor = p.handle.anchor.current;
      if (!box || !anchor) return;
      const a = anchor.getBoundingClientRect();
      if (a.width === 0 && a.height === 0) {
        // Its surface hid: the options under a sheet, the side panel hidden.
        p.handle.close("gone");
        return;
      }
      const scale = uiScale();
      // With the on-screen keyboard open it opens in what shows above it, placed again on the visual viewport's resize below.
      const visible = visibleSpan(readKeyboardView(), scale);
      const next: PlaceFrame = { anchor: chromeRect(a, scale), bound: clipToVisible(resolve(p.bound ?? wholeWindow), visible), rise: p.rise ? clipToVisible(resolve(p.rise), visible) : null };
      const gap = typeof p.gap === "function" ? p.gap(next.anchor) : (p.gap ?? theme.layout.popover.gap);
      if (!force && !needsPlace(frame.current, next)) return;
      frame.current = next;
      const margin = p.margin ?? theme.layout.popover.margin;
      const widest = Math.max(0, next.bound.right - next.bound.left - 2 * margin);
      const scrolled = box.scrollTop;
      // The content's natural size, wrapped at the widest the bound allows and at least the anchor's width.
      const natural = measurePopoverContent(box, widest, Math.min(a.width / scale, widest), () => {
        fitRowsIn(box);
        fitContent.current?.(Math.max(0, widest - 2 * (POPOVER_PAD + theme.line.border)));
      });
      const at = popoverPlace({
        ...next,
        side: p.side,
        gap,
        margin,
        minHeight: p.minHeight ?? 0,
        content: { width: natural.width / scale, height: natural.height / scale },
        flip: p.flip,
        keepClear: p.keepClear,
      });
      placed.current = at;
      Object.assign(box.style, { maxWidth: "", minWidth: "", left: `${at.left}px`, top: `${at.top}px`, width: `${at.width}px`, height: `${at.height}px` });
      box.scrollTop = scrolled;
      const short = visible !== null && at.height < (p.minHeight ?? 0);
      if (short !== tightNow.current) {
        tightNow.current = short;
        setTight(short);
      }
      // A field inside that the keyboard's coming made the box shorter under stays in view, unless the viewer scrolled it away (lib/keyboardInset.ts).
      if (visible) follower.current?.keep();
      updateMore();
    },
    [updateMore],
  );

  useLayoutEffect(() => {
    const h = latest.current.handle;
    showInTopLayer(h.box.current);
    const opening = keyOpening.current!;
    h.focusInside.current = (from) => opening.focus(from);
    place(true);
    if (openFocus(h.how) === "inside") opening.focus(h.how.from);
    return () => {
      h.focusInside.current = null;
    };
    // Once as it opens. Later placements follow the frame (below and the listeners).
  }, [place]);

  // A consumer's render may carry a new bound or rise region: placed again only if the frame changed.
  useLayoutEffect(() => place(false));
  const shownKey = useRef(props.contentKey);
  useLayoutEffect(() => {
    if (shownKey.current === props.contentKey) return;
    shownKey.current = props.contentKey;
    const box = latest.current.handle.box.current;
    if (box) box.scrollTop = 0;
    place(true);
  }, [props.contentKey, place]);
  // Its content's height changed with the title, so it is placed again.
  const tightOnce = useRef(tight);
  useLayoutEffect(() => {
    if (tightOnce.current === tight) return;
    tightOnce.current = tight;
    place(true);
  }, [tight, place]);

  useEffect(() => {
    const h = latest.current.handle;
    const box = h.box.current;
    if (!box) return;
    /** The focused control inside, and the controls as they stood then, for when it leaves. A key open has already put focus inside, before this runs. */
    const first = document.activeElement;
    let held: { control: HTMLElement; controls: HTMLElement[] } | null = first instanceof HTMLElement && first !== box && box.contains(first) ? { control: first, controls: controlsIn(box) } : null;

    const onKey = (e: KeyboardEvent) => {
      // An Escape that picks or cancels an input method's text is not a close.
      if (e.key !== "Escape" || e.defaultPrevented || isComposing(e)) return;
      if (!popoverTakesEscape(e.target, { box, anchor: h.anchor.current }) || escapeIsTaken(e.target, box)) return;
      // Used, so the room's Escape, the map panes and the shortcuts, which all skip a used key, leave it alone.
      e.preventDefault();
      if (backStep("escape", latest.current.stepBack) === "close") h.close("escape");
    };
    const onMenuKey = (e: KeyboardEvent) => {
      // A key on an item is the menu's own already (Menu.tsx).
      if (e.defaultPrevented || h.kind !== "menu" || focusAt(e.target, box, h.anchor.current) === "outside" || (e.target instanceof Element && e.target.closest('[role="menu"]'))) return;
      const into = keyIntoMenu(e, menuAcross.current);
      if (into === null) return;
      e.preventDefault();
      if (into !== "kept") keyOpening.current!.focus(into);
    };
    const onFocusIn = (e: FocusEvent) => {
      keyOpening.current!.moved(e.target === box);
      const at = focusAt(e.target, box, h.anchor.current);
      if (at === "inside" && e.target instanceof HTMLElement && e.target !== box) held = { control: e.target, controls: controlsIn(box) };
      if (focusMoveCloses(at)) h.close("focus");
    };
    const onMutate = () => {
      updateMore();
      // A key opening that found only a loading line completes once the content changes under it.
      keyOpening.current!.changed();
      if (!held || held.control.isConnected) return;
      const { control, controls } = held;
      held = null;
      if (focusAt(document.activeElement, box, h.anchor.current) !== "page") return;
      const next = focusAfterLeave(controls, control, (el) => el.isConnected && box.contains(el));
      if (next) next.focus({ preventScroll: true });
      else focusAnchor(h.anchor.current, null);
    };
    const onMoved = () => place(false);
    // The keyboard's view changes, on the visual viewport's resize and on a pan, once the store has it: placed a frame on, after the room has laid out for it.
    let keyboardFrame = 0;
    const onKeyboard = () => {
      cancelAnimationFrame(keyboardFrame);
      keyboardFrame = requestAnimationFrame(onMoved);
    };
    follower.current = followField(box, theme.space(2));
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && box.contains(e.target)) return;
      if (scrolledAway(e.target, h.anchor.current)) {
        h.close("gone");
        return;
      }
      place(false);
    };

    window.addEventListener("keydown", onKey, true);
    // On the way up, after the anchor's own keys, such as a tab's Left and Right, and before the room's shortcuts, which the window hears.
    document.addEventListener("keydown", onMenuKey);
    document.addEventListener("focusin", onFocusIn, true);
    window.addEventListener("resize", onMoved);
    const unsubscribeKeyboard = subscribeKeyboard(onKeyboard);
    document.addEventListener("scroll", onScroll, true);
    const unsubscribeScale = subscribeUiScale(onMoved);
    const resized = new ResizeObserver(onMoved);
    if (h.anchor.current) resized.observe(h.anchor.current);
    const mutated = new MutationObserver(onMutate);
    mutated.observe(box, { childList: true, subtree: true, characterData: true });
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("keydown", onMenuKey);
      document.removeEventListener("focusin", onFocusIn, true);
      window.removeEventListener("resize", onMoved);
      unsubscribeKeyboard();
      cancelAnimationFrame(keyboardFrame);
      follower.current?.stop();
      follower.current = null;
      document.removeEventListener("scroll", onScroll, true);
      unsubscribeScale();
      resized.disconnect();
      mutated.disconnect();
    };
  }, [place, updateMore]);

  useBackClose(true, () => {
    if (backAnswersQuestion(latest.current.handle.box.current)) return;
    if (backStep("back", latest.current.stepBack) === "close") latest.current.handle.close("back");
  });

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab" || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const box = e.currentTarget;
    const stops = handle.kind === "menu" ? [] : tabStopsIn(box);
    const out = tabOut({ kind: handle.kind, shift: e.shiftKey, index: stopIndex(stops, activeElement(), radioOf), count: stops.length });
    if (out === "anchor") {
      e.preventDefault();
      handle.close("shiftTab");
    } else if (out === "onward") {
      /*
       * The browser moves focus on, as Tab from the anchor would, and focus
       * arriving outside closes the popover. Past the page's last control
       * focus lands nowhere, so the popover closes here. This opening's box
       * leaves the page as it closes, and an opening after it draws a box
       * of its own, so the check tells the two apart (closesAfterTab).
       */
      setTimeout(() => {
        if (closesAfterTab({ sameOpening: box.isConnected, at: focusAt(document.activeElement, box, handle.anchor.current) })) handle.close("tab");
      }, 0);
    }
  };

  return (
    <PopoverContext.Provider value={context}>
      <div
        ref={handle.box}
        data-rvtt-popover=""
        popover="manual"
        id={dialog ? handle.contentId : undefined}
        role={dialog ? "dialog" : undefined}
        aria-labelledby={dialog && props.title && !props.label ? titleId : undefined}
        aria-label={dialog ? props.label : undefined}
        aria-describedby={dialog ? props.describedBy : undefined}
        // A press on a part that is no control focuses the box, so it never reads as focus leaving.
        tabIndex={-1}
        onKeyDown={onKeyDown}
        onScroll={updateMore}
        style={{
          // Drawn and measured from its first layout, before showInTopLayer, over the browser's own look for a popover (centered, closed until shown). place sets its left and top.
          display: "block",
          position: "fixed",
          right: "auto",
          bottom: "auto",
          margin: 0,
          zIndex: theme.z.popover,
          boxSizing: "border-box",
          overflowY: "auto",
          // No scrollbar: "Scroll for more" is the cue. While tight that line is not drawn either, so a box that scrolls there shows no cue at all. Accepted: the line would cover the one row the box has room for, and a phone's overlay scrollbar shows only while it scrolls anyway (FL5-1).
          scrollbarWidth: "none",
          overscrollBehavior: "contain",
          padding: POPOVER_PAD,
          background: theme.color.surface,
          border: `${theme.line.border}px solid ${theme.color.border}`,
          borderRadius: theme.radius.lg,
          boxShadow: theme.shadow.pane,
          color: theme.color.text,
          fontFamily: theme.font.body,
        }}
      >
        {props.title ? (
          // A menu is named by its own label, so its title is not read twice. Hidden while tight, it still names the dialog.
          <div id={titleId} aria-hidden={dialog ? undefined : true} style={{ ...sectionLabelLook(), marginBottom: theme.space(2), ...(tight ? { display: "none" } : null) }}>
            {props.title}
          </div>
        ) : null}
        {props.children}
        {more && !tight ? <ScrollForMore inset={POPOVER_PAD} /> : null}
      </div>
    </PopoverContext.Provider>
  );
}

/**
 * What Escape or Back does to an open popover (docs/design/design-v1-stat-block-rolls.md
 * 5.3): it closes, unless its step back keeps it open. A Back kept open
 * used up a history entry, which useBackClose replaces. An Escape kept open
 * moves no history (D-261031-170).
 */
export function backStep(reason: "escape" | "back", stepBack: PopoverProps["stepBack"]): "close" | "stay" {
  return stepBack?.(reason) ? "stay" : "close";
}

/**
 * The room's window listeners for the map press rule and the outside
 * touch rule (popoverRules.ts pressStep and outsideTouchStep), added the
 * first time a popover opens in the room and kept until the room goes,
 * so a press that began with a popover open is followed to its end even
 * after the popover closed. Capture, so they run before the map's own
 * handlers: the map reads the press as suppressed
 * (PopoverRoom.suppressesTool) from its first event.
 */
function attachRoom(room: PopoverRoom): void {
  if (room.attached()) return;
  const down = (e: PointerEvent) => {
    // The second half of the double tap that opened it closes nothing.
    if (isEcho(e)) return;
    const entry = room.current();
    const where: PressWhere = entry ? entry.where(e.target) : isMapTarget(e.target) ? "map" : "elsewhere";
    const touch = e.pointerType === "touch";
    // The outside touch rule first: each rule reads whether the other already follows a finger of this gesture.
    room.outsideTouch({ type: "down", pointerId: e.pointerId, where, touch, key: entry?.key ?? null, primary: e.isPrimary });
    const step = room.press({ type: "down", pointerId: e.pointerId, where, open: entry !== null, pan: room.pans(e), touch, primary: e.isPrimary });
    if (step.close === "now") entry?.close("press");
  };
  const end = (e: PointerEvent) => {
    room.outsideTouch({ type: e.type === "pointerup" ? "up" : "cancel", pointerId: e.pointerId, taken: e.type === "pointercancel" && e.isTrusted });
    const step = room.press({ type: e.type === "pointerup" ? "up" : "cancel", pointerId: e.pointerId });
    if (step.close === "end") room.current()?.close("map");
    // The map's handlers for this last event run after this listener and still read the press as suppressed. The map settles it as its last pointer lifts (canvas/Stage.tsx), and this covers a press whose map went away meanwhile.
    if (step.state === null && step.suppress) setTimeout(() => room.settle(), 0);
  };
  window.addEventListener("pointerdown", down, true);
  window.addEventListener("pointerup", end, true);
  window.addEventListener("pointercancel", end, true);
  room.attach(() => {
    window.removeEventListener("pointerdown", down, true);
    window.removeEventListener("pointerup", end, true);
    window.removeEventListener("pointercancel", end, true);
  });
}

/**
 * Whether a scroll took the anchor out of view: the scrolled element, or
 * the page, holds it, and it no longer meets that element's visible box
 * and the window (anchorInView). Its popover then closes, since in the
 * top layer nothing around the anchor clips it with it.
 */
export function scrolledAway(target: EventTarget | null, anchor: Element | null): boolean {
  if (!anchor || !(target === document || (target instanceof Element && target.contains(anchor)))) return false;
  const viewport = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
  return !anchorInView(anchor.getBoundingClientRect(), target instanceof Element ? target.getBoundingClientRect() : viewport, viewport);
}

/**
 * Moves the box into the browser's top layer as a manual popover, which
 * no ancestor's overflow, transform, containment or stacking context
 * clips or covers, such as a sheet around the page a back swipe moves
 * (FL-17). The browser leaves a manual popover's Escape and outside
 * presses to the page, so the rules here stay its own, and the box keeps
 * its place in the page, so Tab order, the accessibility tree and an
 * inert room behind a modal stay as they were. Its inherited interface
 * size (CSS zoom) stays too. A browser with no popovers keeps the box
 * fixed where the page draws it.
 */
export function showInTopLayer(box: HTMLElement | null): void {
  if (!box || typeof box.showPopover !== "function" || !box.isConnected || box.matches(":popover-open")) return;
  box.showPopover();
}

function resolve(rect: Rect | (() => Rect)): Rect {
  return typeof rect === "function" ? rect() : rect;
}

function within(container: Element | null, target: unknown): boolean {
  return container !== null && target instanceof Node && container.contains(target);
}

function pressWhere(target: unknown, box: Element | null, anchor: Element | null): PressWhere {
  if (within(box, target)) return "inside";
  if (within(anchor, target)) return "anchor";
  return isMapTarget(target) ? "map" : "elsewhere";
}

function focusAt(target: unknown, box: Element | null, anchor: Element | null): FocusAt {
  if (!(target instanceof Node) || target === document.body || target === document) return "page";
  if (within(box, target)) return "inside";
  return within(anchor, target) ? "anchor" : "outside";
}

function activeElement(): HTMLElement | null {
  return document.activeElement instanceof HTMLElement ? document.activeElement : null;
}

function drawn(el: HTMLElement): boolean {
  return el.isConnected && el.getClientRects().length > 0;
}

/** Whether a close may hand focus back to the anchor: not as its consumer unmounts, nor when the consumer says the close takes the anchor away (usePopover `anchorGoes`). */
export function anchorStays(leaving: boolean, anchorGoes: (() => boolean) | undefined): boolean {
  return !leaving && anchorGoes?.() !== true;
}

/** The anchor while it is drawn, else what the consumer names. */
function focusAnchor(anchor: HTMLElement | null, fallback: (() => HTMLElement | null) | null | undefined): void {
  const target = anchor && drawn(anchor) ? anchor : (fallback?.() ?? null);
  target?.focus({ preventScroll: true });
}

/** Whether a modal dialog is open that the popover is not in. "View as a player" is one, with the preview's own popovers inside. */
function modalOver(box: Element): boolean {
  return [...document.querySelectorAll('[aria-modal="true"]')].some((dialog) => !dialog.contains(box));
}

/** Shared with earlier capture listeners so Escape reaches the popover that will consume it. */
export function popoverTakesEscape(target: unknown, current?: { box: Element; anchor: Element | null }): boolean {
  const takes = ({ box, anchor }: { box: Element; anchor: Element | null }) => escapeCloses({
    textField: isTextField(target), inside: within(box, target) || within(anchor, target), modalOver: modalOver(box),
  });
  if (current) return takes(current);
  return [...document.querySelectorAll("[data-rvtt-popover]")].some((box) => {
    // A menu's controlled id belongs to its child menu, while a dialog's id belongs to the box itself.
    const anchor = [...document.querySelectorAll("[aria-controls]")].find((el) =>
      within(el, target) && (el.getAttribute("aria-controls") ?? "").split(/\s+/).some((id) => within(box, document.getElementById(id))),
    ) ?? null;
    return takes({ box, anchor });
  });
}

const TAB_STOPS = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const CONTROLS = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]';

function radioOf(el: HTMLElement): RadioMark | null {
  return el instanceof HTMLInputElement && el.type === "radio" && el.name ? { name: el.name, checked: el.checked } : null;
}

/** Where Tab stops in the popover, a group of native radios being one stop (lib/modalDialog.ts tabStops). */
function tabStopsIn(root: HTMLElement): HTMLElement[] {
  return tabStops([...root.querySelectorAll<HTMLElement>(TAB_STOPS)].filter(drawn), radioOf);
}

/** Every control that can hold focus, a menu's items included, a group of radios as its one stop, for where focus goes when the focused one leaves. */
function controlsIn(root: HTMLElement): HTMLElement[] {
  return tabStops([...root.querySelectorAll<HTMLElement>(CONTROLS)].filter(drawn), radioOf);
}

/** A dialog popover's key open: its chosen option, else its first control, else the box itself. */
function focusFirstStop(box: HTMLElement): void {
  const stops = tabStopsIn(box);
  focusInView(stops[openingStop(stops.map((el) => radioOf(el)?.checked === true))] ?? box);
}

/** Natural size does not depend on position. Moving a focused box to the viewport origin can move its enclosing scroller. */
export function measurePopoverContent(box: HTMLElement, widest: number, minimum: number, fit: () => void): DOMRect {
  Object.assign(box.style, { height: "auto", width: "max-content", maxWidth: `${widest}px`, minWidth: `${minimum}px` });
  fit();
  return box.getBoundingClientRect();
}

/** Focus after placement and reveal only within the popover. Native scrollIntoView may also move the sheet behind it. */
export function focusInView(el: HTMLElement): void {
  el.focus({ preventScroll: true });
  const box = el.closest<HTMLElement>("[data-rvtt-popover]");
  if (!box || box === el || box.clientHeight <= 0 || box.clientWidth <= 0) return;
  const bounds = box.getBoundingClientRect();
  const zoom = effectiveZoom(box, bounds.width);
  const item = el.getBoundingClientRect();
  const margin = getComputedStyle(el);
  const padding = getComputedStyle(box);
  const px = (value: string) => (Number.parseFloat(value) || 0) * zoom;
  const top = bounds.top + box.clientTop * zoom;
  const left = bounds.left + box.clientLeft * zoom;
  const viewTop = top + px(padding.scrollPaddingTop);
  const viewBottom = top + box.clientHeight * zoom - px(padding.scrollPaddingBottom);
  const viewLeft = left + px(padding.scrollPaddingLeft);
  const viewRight = left + box.clientWidth * zoom - px(padding.scrollPaddingRight);
  const dy = nearestScroll(item.top - px(margin.scrollMarginTop), item.bottom + px(margin.scrollMarginBottom), viewTop, viewBottom);
  const dx = nearestScroll(item.left - px(margin.scrollMarginLeft), item.right + px(margin.scrollMarginRight), viewLeft, viewRight);
  if (dy !== 0) box.scrollTop += dy / zoom;
  if (dx !== 0) box.scrollLeft += dx / zoom;
}

/** Match nearest-edge scrolling, including an oversized item that already covers the view. */
function nearestScroll(start: number, end: number, viewStart: number, viewEnd: number): number {
  const before = start < viewStart;
  const after = end > viewEnd;
  if (before === after) return 0;
  const fits = end - start <= viewEnd - viewStart;
  return before === fits ? start - viewStart : end - viewEnd;
}
