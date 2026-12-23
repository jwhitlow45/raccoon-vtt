import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type FocusEventHandler, type MouseEvent, type MouseEventHandler, type PointerEvent, type PointerEventHandler, type ReactNode } from "react";
import { effectiveZoom } from "../features/device/layout.ts";
import { isComposing } from "../lib/composing.ts";
import { movedByKeys } from "../lib/inputModality.ts";
import { FOCUSABLE } from "../lib/modalDialog.ts";
import { theme } from "../lib/theme.ts";

/** Hover waits this long, so a pointer passing over a row of icons shows nothing (docs/design/design-v1-icons.md 3.2). */
export const HOVER_MS = 500;
/** Keyboard focus waits less: the person is already on the control. */
export const FOCUS_MS = 150;
/** A touch screen has no hover. A held finger shows the name as a bonus, never as the only way to learn it. */
export const PRESS_MS = 500;
/** A long press keeps the name up this long after the finger lifts, and a tap that shows it from the tap, so it can be read. */
export const KEEP_MS = 1500;
const GAP = 6;
const MARGIN = 8;
const MAX_WIDTH = 240;

export type TipEvent =
  | { t: "enter"; pointer: string }
  | { t: "leave"; pointer: string }
  | { t: "down"; pointer: string }
  | { t: "up" }
  | { t: "cancel" }
  | { t: "focus"; visible: boolean }
  | { t: "blur" }
  /** A finger's tap on a control that shows its name as it acts (useTooltip `tapName`). */
  | { t: "tap" }
  /** Any key but Escape, anywhere, while the tip is up. */
  | { t: "key" }
  /** Enter, Space or Escape, or a press anywhere: a name keyboard focus showed is in the way of what comes next. */
  | { t: "act" }
  | { t: "escape" }
  | { t: "scroll" };

/** What `takeClick` reads of a click: `detail` 0 for Enter or Space, and the pointer, which some browsers do not name. */
export type TipClick = { detail: number; pointerType?: string };

export type TipClock = { set(run: () => void, ms: number): unknown; clear(handle: unknown): void };

/**
 * The page's tips, of which one shows at a time: a tip that shows closes
 * the one up before it. Each control keeps its own timer, so two quick
 * long presses on neighbouring icons showed both names, one over the
 * other, while the first one's 1.5 s ran out, as did keyboard focus on one
 * tool and a hover on another.
 *
 * It also hears the page's keys and presses, before anything else does, for
 * the one name keyboard focus shows or is about to show.
 */
export class TipStage {
  #up: TipTimer | null = null;
  #focused: TipTimer | null = null;
  /** The last press of Escape closed a name. */
  #spent = false;

  shows(tip: TipTimer): void {
    const before = this.#up;
    this.#up = tip;
    if (before && before !== tip) before.close();
  }

  gone(tip: TipTimer): void {
    if (this.#up === tip) this.#up = null;
  }

  /** Keyboard focus is on this control, whose name shows or waits to, until `left`. */
  focused(tip: TipTimer): void {
    this.#focused = tip;
  }

  left(tip: TipTimer): void {
    if (this.#focused === tip) this.#focused = null;
  }

  /**
   * A key press on the page. True where it was the Escape that closed a name
   * keyboard focus showed, which is then used up: the person sees one thing
   * close, and the dialog, the sheet or the selection under it waits for the
   * next. Only a name on the screen uses it up: one whose control has just
   * gone from sight or stopped showing it would take the press for nothing.
   * A name a pointer showed closes on Escape without using it up,
   * since a pointer may rest anywhere while the keys work elsewhere. Every
   * other key leaves the name up, as zooming the page to read it must.
   * An Escape held down repeats, and its repeats are used up with it, so
   * one long press never goes on to close the dialog.
   */
  key(e: { key: string; repeat?: boolean; isComposing?: boolean; keyCode?: number }): boolean {
    if (e.key === "Escape") {
      if (this.#spent && e.repeat) return true;
      this.#spent = false;
    }
    const tip = this.#focused;
    if (tip === null || isComposing(e) || !(e.key === "Escape" || e.key === "Enter" || e.key === " ")) return false;
    const closes = e.key === "Escape" && tip.shown && tip.onScreen();
    tip.send({ t: "act" });
    this.#spent = closes;
    return closes;
  }

  press(): void {
    this.#focused?.send({ t: "act" });
  }
}

/**
 * When a tip shows, without React or a DOM, so its rules are tested on a
 * fake clock (Tooltip.test.ts). One timer at most is pending: a new event
 * that arms or closes replaces it.
 */
export class TipTimer {
  shown = false;
  #pending: unknown = null;
  /** A finger is on the control. */
  #pressing = false;
  /**
   * A held finger showed the name, so the click its lift makes is not a tap
   * (`takeClick`). Only while the name is up: a hold whose click never came
   * (Android's context menu) must not take a later one.
   */
  #pressShown = false;
  /** Keyboard focus is what shows the name, or will. */
  #byFocus = false;
  /** The control's last press was a finger's or a pen's, for a click whose browser names no pointer. */
  #finger = false;
  readonly #clock: TipClock;
  readonly #onChange: (shown: boolean) => void;
  readonly #stage: TipStage | undefined;
  readonly #here: () => boolean;
  /** Whether the name is drawn while `shown`, which only the hook can see. */
  readonly onScreen: () => boolean;

  /** `here` says whether the control is still on the page, asked as a wait ends. */
  constructor(clock: TipClock, onChange: (shown: boolean) => void, stage?: TipStage, here: () => boolean = () => true, onScreen: () => boolean = () => true) {
    this.#clock = clock;
    this.#onChange = onChange;
    this.#stage = stage;
    this.#here = here;
    this.onScreen = onScreen;
  }

  send(e: TipEvent): void {
    switch (e.t) {
      case "enter":
        // A name keyboard focus shows is up already, and stays the keyboard's to close.
        if (e.pointer === "mouse" && !(this.shown && this.#byFocus)) this.#after(HOVER_MS, true);
        return;
      case "leave":
        // A lifted finger or pen leaves the control at once (Pointer Events), which must not end the 1.5 s a long press keeps its name up.
        if (e.pointer === "mouse") this.#set(false);
        return;
      case "down":
        this.#pressing = e.pointer === "touch";
        this.#finger = e.pointer === "touch" || e.pointer === "pen";
        this.#pressShown = false;
        // A mouse press is a click on the control: its name is not in the way of it.
        if (e.pointer === "touch") this.#after(PRESS_MS, true);
        else this.#set(false);
        return;
      case "up":
        this.#pressing = false;
        if (this.shown) this.#after(KEEP_MS, false);
        else this.#cancel();
        return;
      case "cancel":
        this.#pressing = false;
        this.#pressShown = false;
        this.#set(false);
        return;
      case "focus":
        // Only keyboard focus: a mouse or a finger that focuses the control by pressing it is handled by its pointer.
        if (e.visible) {
          this.#pressShown = false;
          this.#after(FOCUS_MS, true, true);
        }
        return;
      case "tap":
        this.#set(true);
        this.#after(KEEP_MS, false);
        return;
      case "key":
        // A key means the next click may be the keyboard's or a reader's, which is never the hold's.
        this.#pressShown = false;
        this.#finger = false;
        return;
      case "act":
        if (this.#byFocus) this.#set(false);
        return;
      default:
        this.#set(false);
    }
  }

  /**
   * True once after a held finger showed the name: the click its lift
   * makes then belongs to learning the name, not to the control, so a long
   * press on Delete never deletes. A tap, or a press that ended first, is
   * a click as usual. So is a keyboard's click, and one whose pointer the
   * browser names as anything but a finger or a pen, such as a screen
   * reader's, which names none (""). Where the browser names no pointer at
   * all, the hold's flag alone decides, and it lasts only while the name
   * is up.
   */
  takeClick(click: TipClick): boolean {
    const held = this.#pressShown;
    this.#pressShown = false;
    if (!held || click.detail === 0) return false;
    return click.pointerType === undefined || click.pointerType === "touch" || click.pointerType === "pen";
  }

  /** Whether a click is a finger's or a pen's tap, for a control that shows its name as it acts. */
  isTap(click: TipClick): boolean {
    if (click.detail === 0) return false;
    return click.pointerType === undefined ? this.#finger : click.pointerType === "touch" || click.pointerType === "pen";
  }

  /** Whether the name shows for keyboard focus. */
  get byFocus(): boolean {
    return this.#byFocus;
  }

  /**
   * The control stopped drawing its tip, as one does once its icon has its
   * words beside it, and let go of the handlers with it, so no blur would
   * end the name. One that still counts as up keeps the next hover from
   * showing it, and one still waiting would come up unseen and close the
   * name another control shows.
   */
  undrawn(): void {
    this.send({ t: "cancel" });
  }

  /** Another tip showed (TipStage), or the control went. */
  close(): void {
    this.#set(false);
  }

  dispose(): void {
    this.#cancel();
    this.#focusShows(false);
    this.#stage?.gone(this);
  }

  #focusShows(byFocus: boolean): void {
    this.#byFocus = byFocus;
    if (byFocus) this.#stage?.focused(this);
    else this.#stage?.left(this);
  }

  #after(ms: number, shown: boolean, byFocus = false): void {
    this.#cancel();
    this.#focusShows(byFocus);
    this.#pending = this.#clock.set(() => {
      this.#pending = null;
      this.#set(shown && this.#here());
    }, ms);
  }

  #cancel(): void {
    if (this.#pending !== null) this.#clock.clear(this.#pending);
    this.#pending = null;
  }

  #set(shown: boolean): void {
    this.#cancel();
    if (shown && this.#pressing) this.#pressShown = true;
    if (!shown) {
      this.#pressShown = false;
      this.#focusShows(false);
    }
    if (this.shown === shown) return;
    this.shown = shown;
    if (shown) this.#stage?.shows(this);
    else this.#stage?.gone(this);
    this.#onChange(shown);
  }
}

type Box = { top: number; left: number; width: number; height: number };

const overlap = (a: Box, b: Box) => a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;

/**
 * Where a tip goes: centered above its control with a 6 px gap, or below it
 * where the screen's top leaves no room, and 8 px inside the window's sides.
 * It never covers the control, so a click aimed at the control never lands
 * on its tip.
 *
 * `next` is what the person goes to from there, which a name shown for
 * keyboard focus leaves in sight: the tip goes to the first side that covers
 * none of it, above, below, then right and left of the control. Where every
 * side covers some or leaves the window, it goes where it would with none.
 */
export function placeTip(anchor: Box, tip: { width: number; height: number }, view: { width: number; height?: number }, next: readonly Box[] = []): { top: number; left: number } {
  const above = anchor.top - GAP - tip.height;
  const below = anchor.top + anchor.height + GAP;
  const across = Math.max(MARGIN, Math.min(anchor.left + anchor.width / 2 - tip.width / 2, view.width - MARGIN - tip.width));
  const usual = { top: above >= MARGIN ? above : below, left: across };
  if (next.length === 0) return usual;
  const foot = (view.height ?? Infinity) - MARGIN;
  const beside = anchor.top + anchor.height / 2 - tip.height / 2;
  const sides = [
    { top: above, left: across },
    { top: below, left: across },
    { top: beside, left: anchor.left + anchor.width + GAP },
    { top: beside, left: anchor.left - GAP - tip.width },
  ];
  const clear = sides.find((s) => {
    const inside = s.top >= MARGIN && s.top + tip.height <= foot && s.left >= MARGIN && s.left + tip.width <= view.width - MARGIN;
    return inside && !next.some((n) => overlap({ ...s, ...tip }, n));
  });
  return clear ?? usual;
}

/**
 * `placeTip` for a tip inside CSS `zoom` (the interface size, Sheet.tsx and
 * the room's layers): the boxes a browser measures already carry the zoom,
 * and the tip's `top` and `left` get it again, so each is divided by the
 * zoom first. At 130% a tip placed in measured pixels landed 30% further
 * down and right, and off the screen by its edges.
 */
export function placeTipZoomed(anchor: Box, tip: { width: number; height: number }, view: { width: number; height?: number }, zoom: number, next: readonly Box[] = []): { top: number; left: number } {
  const z = zoom > 0 ? zoom : 1;
  const own = (b: Box): Box => ({ top: b.top / z, left: b.left / z, width: b.width / z, height: b.height / z });
  return placeTip(own(anchor), { width: tip.width / z, height: tip.height / z }, { width: view.width / z, ...(view.height === undefined ? null : { height: view.height / z }) }, next.map(own));
}

/**
 * The controls the person goes to from `el`: the one Tab goes to next, and
 * the next along its row, which the arrow keys reach where the row is one
 * Tab stop. Inside a dialog, only the dialog's.
 */
function nextStops(el: HTMLElement): Box[] {
  const all = [...(el.closest("dialog") ?? document).querySelectorAll<HTMLElement>(FOCUSABLE)];
  const seen = (it: HTMLElement) => it.getClientRects().length > 0 && it.closest("[inert]") === null;
  const after = all.slice(all.indexOf(el) + 1);
  const along = after.find(seen);
  const tab = after.find((it) => it.tabIndex >= 0 && seen(it));
  return [...new Set([along, tab])].flatMap((it) => (it ? [it.getBoundingClientRect()] : []));
}

/**
 * A tip's widest, in its own unzoomed pixels: 240 px, or the window less
 * both margins where that is narrower. At 320 px wide and 130%, 240 px
 * draws as 312 px and could not sit 8 px inside both sides.
 */
export function tipMaxWidth(view: { width: number }, zoom: number): number {
  const z = zoom > 0 ? zoom : 1;
  return Math.min(MAX_WIDTH, view.width / z - 2 * MARGIN);
}

/**
 * Whether a tooltip's words add any to a control's name, so a reader would
 * hear something new in its description. "Roll again" on a button named
 * "Roll again: 1d20+5 Stealth" adds nothing and is not read twice.
 */
export function addsWords(title: string | undefined, name: string | undefined): boolean {
  if (title === undefined || title.trim() === "") return false;
  const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const known = new Set(words(name ?? ""));
  return words(title).some((w) => !known.has(w));
}

export type TipAnchor = {
  onPointerEnter: PointerEventHandler<HTMLElement>;
  onPointerLeave: PointerEventHandler<HTMLElement>;
  onPointerDown: PointerEventHandler<HTMLElement>;
  onPointerUp: PointerEventHandler<HTMLElement>;
  onPointerCancel: PointerEventHandler<HTMLElement>;
  onClickCapture: MouseEventHandler<HTMLElement>;
  onFocus: FocusEventHandler<HTMLElement>;
  onBlur: FocusEventHandler<HTMLElement>;
  "aria-describedby"?: string;
};

const BROWSER_CLOCK: TipClock = { set: (run, ms) => setTimeout(run, ms), clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>) };

const PAGE_TIPS = new TipStage();

let listening = false;

/**
 * Hears the page's keys and presses for its tips, once and for good. The
 * first control with a tip starts it, before any pop-up or dialog adds a
 * listener of its own, so an Escape that closes a name reaches none of them.
 */
function listenForTips(): void {
  if (listening) return;
  listening = true;
  const onKey = (e: KeyboardEvent) => {
    if (!PAGE_TIPS.key(e)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("pointerdown", () => PAGE_TIPS.press(), true);
}

/**
 * The name of an icon-only control, shown beside it on hover, on keyboard
 * focus and on a long press (docs/design/design-v1-icons.md 3.2). It replaces the
 * native `title`, which a keyboard never shows and which waits a second.
 * Keyboard focus is focus the person moved with a key (`movedByKeys`), and
 * pressing the control closes the name it showed, as a click does.
 *
 * `anchor(own)` gives the control's handlers, each calling the control's
 * own first, so a caller's `onPointerDown` or `onFocus` still runs.
 *
 * The tip opens in the browser's top layer (the popover attribute), so no
 * scrolling pane, sheet or dialog clips it. One shows at a time
 * (TipStage). Escape closes a name, and is used up where keyboard focus
 * showed it, else the room's own Escape still runs. The control keeps its own `aria-label`, and `describes` is
 * set only when the tip says more than the name (`addsWords`), its id
 * joined to any description the control has.
 * A long press that showed the name keeps the click its lift makes from
 * reaching the control (`TipTimer.takeClick`).
 *
 * `tapName` shows that name for 1.5 s as a finger's tap runs the control,
 * for one that opens nothing to name itself, so a touch screen learns what
 * its icon did. It stays as it was tapped while the control's own name
 * turns, as Full screen's does.
 */
export function useTooltip(text: string, opts: { describes?: boolean; tapName?: string } = {}): { anchor(own?: Partial<TipAnchor>): TipAnchor; tip: ReactNode } {
  const id = useId();
  const [at, setAt] = useState<{ box: DOMRect; name: string | null } | null>(null);
  const anchorEl = useRef<HTMLElement | null>(null);
  /** The name a tap showed, while that is why the tip is up. */
  const tapped = useRef<string | null>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const { timer, place } = useMemo(() => {
    // Where the control stands now, or null once it is off the screen.
    const place = () => {
      const el = anchorEl.current;
      setAt(el && el.getClientRects().length > 0 ? { box: el.getBoundingClientRect(), name: tapped.current } : null);
    };
    const onChange = (shown: boolean) => {
      if (shown) return place();
      tapped.current = null;
      setAt(null);
    };
    const here = () => anchorEl.current?.isConnected === true;
    const onScreen = () => tipRef.current?.style.visibility === "visible";
    return { timer: new TipTimer(BROWSER_CLOCK, onChange, PAGE_TIPS, here, onScreen), place };
  }, []);
  useEffect(() => {
    listenForTips();
    return () => timer.dispose();
  }, [timer]);
  useLayoutEffect(() => {
    if (tipRef.current === null) timer.undrawn();
  });
  // Before paint, so a tip shown again never draws a frame where it last stood.
  useLayoutEffect(() => {
    if (!at) return;
    const tip = tipRef.current;
    if (!tip) return;
    tip.showPopover?.();
    const view = { width: window.innerWidth, height: window.innerHeight };
    const zoom = effectiveZoom(tip);
    // Capped before it is measured, so the width placed is the width drawn.
    tip.style.maxWidth = `${tipMaxWidth(view, zoom)}px`;
    const next = timer.byFocus && anchorEl.current ? nextStops(anchorEl.current) : [];
    const spot = placeTipZoomed(at.box, tip.getBoundingClientRect(), view, zoom, next);
    tip.style.top = `${spot.top}px`;
    tip.style.left = `${spot.left}px`;
    tip.style.visibility = "visible";
    // A key may move the control itself, as the arrow keys move the token window by its grip, and its name goes with it.
    let frame = 0;
    const follow = () => {
      const now = anchorEl.current?.getBoundingClientRect();
      if (now && (Math.abs(now.left - at.box.left) >= 1 || Math.abs(now.top - at.box.top) >= 1)) place();
    };
    // Heard only while the tip is up, the only time a hold can have armed takeClick, so every key before a keyboard's click reaches the timer.
    const close = (e: Event) => {
      if (!(e instanceof KeyboardEvent)) return timer.send({ t: "scroll" });
      timer.send({ t: e.key === "Escape" ? "escape" : "key" });
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(follow);
    };
    window.addEventListener("keydown", close, true);
    window.addEventListener("scroll", close, true);
    // A control that goes while this component stays, such as a name that turns into its field, sends no blur or leave, and its name would stay over the page.
    const removed = new MutationObserver(() => {
      if (!anchorEl.current?.isConnected) timer.close();
    });
    removed.observe(document, { childList: true, subtree: true });
    // The page going full screen, by the control's own tap, moves the control, and a tip shown before it would stand under the page.
    window.addEventListener("resize", place);
    return () => {
      removed.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", close, true);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", place);
      tip.style.visibility = "hidden";
      if (tip.isConnected) tip.hidePopover?.();
    };
  }, [at, timer, place]);
  const arm = (el: HTMLElement, e: TipEvent) => {
    anchorEl.current = el;
    timer.send(e);
  };
  const describedBy = (own: Partial<TipAnchor>) => [own["aria-describedby"], opts.describes ? id : undefined].filter(Boolean).join(" ") || undefined;
  return {
    anchor: (own = {}) => ({
      onPointerEnter: (e: PointerEvent<HTMLElement>) => {
        own.onPointerEnter?.(e);
        arm(e.currentTarget, { t: "enter", pointer: e.pointerType });
      },
      onPointerLeave: (e: PointerEvent<HTMLElement>) => {
        own.onPointerLeave?.(e);
        timer.send({ t: "leave", pointer: e.pointerType });
      },
      onPointerDown: (e: PointerEvent<HTMLElement>) => {
        own.onPointerDown?.(e);
        arm(e.currentTarget, { t: "down", pointer: e.pointerType });
      },
      onPointerUp: (e: PointerEvent<HTMLElement>) => {
        own.onPointerUp?.(e);
        timer.send({ t: "up" });
      },
      onPointerCancel: (e: PointerEvent<HTMLElement>) => {
        own.onPointerCancel?.(e);
        timer.send({ t: "cancel" });
      },
      // Capture, so the control's own onClick never hears it.
      onClickCapture: (e: MouseEvent<HTMLElement>) => {
        if (timer.takeClick(e.nativeEvent as TipClick)) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (opts.tapName !== undefined && timer.isTap(e.nativeEvent as TipClick)) {
          tapped.current = opts.tapName;
          arm(e.currentTarget, { t: "tap" });
          // Up already for an earlier tap, it takes this one's name.
          place();
        }
        own.onClickCapture?.(e);
      },
      onFocus: (e: FocusEvent<HTMLElement>) => {
        own.onFocus?.(e);
        arm(e.currentTarget, { t: "focus", visible: movedByKeys(e.currentTarget) });
      },
      onBlur: (e: FocusEvent<HTMLElement>) => {
        own.onBlur?.(e);
        timer.send({ t: "blur" });
      },
      ...(describedBy(own) !== undefined ? { "aria-describedby": describedBy(own) } : {}),
    }),
    tip: (
      <div
        ref={tipRef}
        id={id}
        role="tooltip"
        popover="manual"
        style={{
          display: at ? "block" : "none",
          visibility: "hidden",
          position: "fixed",
          inset: "auto",
          margin: 0,
          // A popover scrolls by the browser's own rule, and a few words never need to: a script looking for a panel's scrolling body would find the tip first.
          overflow: "visible",
          padding: `${theme.space(1)}px ${theme.space(2)}px`,
          border: `${theme.line.border}px solid ${theme.color.border}`,
          borderRadius: theme.radius.sm,
          background: theme.color.surfaceRaised,
          color: theme.color.text,
          fontFamily: theme.font.body,
          fontSize: theme.font.small,
          lineHeight: theme.leading.tight,
          boxShadow: theme.shadow.float,
          pointerEvents: "none",
        }}
      >
        {at?.name ?? text}
      </div>
    ),
  };
}
