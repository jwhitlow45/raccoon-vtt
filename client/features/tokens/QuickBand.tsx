import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { flushSync } from "react-dom";
import type { Character } from "#shared/model.ts";
import { isCoarsePointer } from "../../lib/device.ts";
import { opensKeyboard, type FocusTarget } from "../../lib/keyboardField.ts";
import { coveredTop } from "../../lib/reveal.ts";
import { GAPS } from "../../lib/kindLooks.ts";
import { theme } from "../../lib/theme.ts";
import { effectiveZoom } from "../device/layout.ts";
import { useRollHeaderHeight } from "../dice/BlockHeader.tsx";
import { useModule } from "../modules/Gate.tsx";
import { slotChoices } from "../slots/logic.ts";
import { SlotsMenu } from "../slots/SlotsMenu.tsx";
import { bandCovers, bandMost, holdBand, panelShape, restToScroll, type BandHold } from "./bandSticks.ts";
import { HpBand, type HpSectionProps } from "./HpSection.tsx";

/** Over what scrolls under it, and under the roll header (theme.z.stickyHeader), whose thrown dice show over the band. */
const BAND_Z = theme.z.stickyHeader - 1;

/** The band's own foot under the entry, its line counted. */
const FOOT = theme.space(2);

/** The scrolling pane's padding, which its body publishes (components/Sheet.tsx paneBodyPadding). 0 outside a pane. */
const PAD_TOP = "var(--pane-pad-top, 0px)";

/** What the band's box and strip draw over the panel's side padding too. */
const SURFACE: CSSProperties = { background: theme.color.surface, boxShadow: theme.shadow.paneSides(theme.color.surface) };

/** Room beside the band's content where it scrolls inside itself: the pane's side padding, so its box cuts neither Mark dead, which hangs 12 px over the content's edge, nor a focus ring. */
const RING = theme.space(4);

/** What the band covers, on its parent. globals.css hands it to the band's later siblings as `--quick-band`. */
const COVERS = "--quick-band-covers";

/** The color of the line under the band while the sheet runs under it. */
const LINE = "--quick-band-line";

/** The band's place as last measured. `top` is where it sticks, and `most` its greatest height, null where its content needs none. */
type Place = { sticks: boolean; top: number; most: number | null };

const RESTING: Place = { sticks: false, top: 0, most: null };

/**
 * A creature's HP and spell slots at the top of its panel, under the name
 * on the token panel and on a character's page: the HP line, the slots left
 * under it, then the entry that changes HP. It reads and sends what Hit
 * Points and Uses under it do, and keeps nothing of its own but what is
 * typed in its field.
 *
 * It sticks to the top of the panel where it leaves enough of it
 * (bandSticks.ts), and says how much it covers to what stands below it:
 * `--quick-band-covers` on their common parent, which globals.css hands on
 * as `--quick-band` to its later siblings alone, so nothing in the band or
 * over it ever counts as covered. That is why the band is a plain sibling
 * of the sections and never their wrapper.
 *
 * Stuck, it rests under the roll header, or before the first roll under
 * the panel's top padding, where a strip of the panel's surface keeps the
 * sheet from showing through. The strip is a box of its own behind the band
 * and slides out over it only as the panel scrolls, so at rest it covers
 * nothing of the name.
 */
export function QuickBand(props: HpSectionProps & { character?: Character | undefined }) {
  const { character, ...hp } = props;
  const slots = useModule("spellSlots");
  const { box, rest, place, settle, touch, answered } = useBandPlace();
  const { sticks, top, most } = place;
  return (
    <>
      {sticks ? <div aria-hidden style={{ ...SURFACE, position: "sticky", top: `calc(-1 * ${PAD_TOP})`, height: PAD_TOP, marginBottom: `calc(-1 * ${PAD_TOP})`, zIndex: BAND_Z }} /> : null}
      <div ref={rest} aria-hidden />
      <div
        ref={box}
        data-quick-band={sticks ? "sticks" : ""}
        // The click too, for a press held long. React's events, so the slots menu's count, which is drawn outside the band.
        onPointerDownCapture={touch}
        onClickCapture={touch}
        onKeyDownCapture={touch}
        style={{
          ...SURFACE,
          position: sticks ? "sticky" : "relative",
          top: sticks ? top : undefined,
          zIndex: sticks ? BAND_Z : undefined,
          // Open parts stand apart by space alone, so the line shows only while the sheet runs under the band (useBandPlace).
          borderBottom: `${theme.line.border}px solid var(${LINE}, transparent)`,
          marginBottom: GAPS.groups - FOOT - theme.line.border,
        }}
      >
        <div
          data-quick-band-body=""
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(0, 1fr)",
            gap: theme.space(1),
            paddingBottom: FOOT,
            ...(most === null ? null : { maxHeight: most, overflowY: "auto", overscrollBehavior: "contain", marginInline: -RING, paddingInline: RING, boxSizing: "border-box" }),
          }}
        >
          <HpBand {...hp} sticks={sticks} onDrawn={settle} onUsed={answered} slots={slots && character && slotChoices(character) ? <SlotsMenu character={character} /> : null} />
        </div>
      </div>
    </>
  );
}

/**
 * Whether the band waits: HP has just come to a creature with none, and the
 * Max HP field that gave it is still being typed in or asks its question
 * under it (HpSection.tsx). A band drawn over it then would push the field
 * down under the finger. `onLone` goes to HpSection, `waits` to
 * panelDraws.ts.
 */
export function useBandWaits(): { waits: boolean; onLone(stands: boolean): void } {
  const [waits, onLone] = useState(false);
  return { waits, onLone };
}

/** Where `el`'s foot stands in `box`, in layout px. */
function footIn(el: HTMLElement, box: HTMLElement): number {
  let foot = el.offsetHeight;
  for (let at: HTMLElement | null = el; at && at !== box; at = at.offsetParent as HTMLElement | null) foot += at.offsetTop;
  return foot;
}

const px = (value: string) => parseFloat(value) || 0;

/** Whether an amount waits in the band's field to be sent. */
const amountWaits = (band: HTMLElement) => !!band.querySelector<HTMLInputElement>("[data-rest-field]")?.value;

/** How long after a press or key in the band, or the answer to what it sent, a change of its height counts as that press's. */
const OWN_MS = 1000;

/** The room a control brought clear of the band keeps under it, as its own scroll margin does (globals.css). */
const CLEAR = theme.space(2);

/**
 * Measures the band and the panel's scroll area, before the frame paints:
 * as either changes size, as focus comes to a field in the panel or leaves
 * it, and as the roll header is drawn. What the band covers follows its
 * height as drawn now, so a preview under the field counts, while the
 * choice to stick reads the resting height alone.
 *
 * `settle` is for the layout effect of each part whose drawing may change
 * the band's height, `touch` for each press and key in the band, and
 * `answered` for the server's answer to an amount sent, which takes the used amount
 * from its line however long after the press.
 */
function useBandPlace(): { box: { current: HTMLDivElement | null }; rest: { current: HTMLDivElement | null }; place: Place; settle(): void; touch(): void; answered(): void } {
  const box = useRef<HTMLDivElement | null>(null);
  /** Where the band stands while nothing runs under it. */
  const rest = useRef<HTMLDivElement | null>(null);
  const [place, setPlace] = useState(RESTING);
  const hold = useRef<BandHold | null>(null);
  const told = useRef(false);
  /** The band as last painted, null before its first frame and while it does not show: its whole height, that without the field and its buttons, and the panel's size. */
  const painted = useRef<{ whole: number; height: number; width: number; room: number } | null>(null);
  /** The panel's scroll place as last heard of, so the one before the frame's changes. */
  const seen = useRef(0);
  /** When the person last pressed something in the band or typed in it, null once they press anything else or go to another control of the panel. */
  const claimed = useRef<number | null>(null);
  const fit = useRef(() => {});
  const header = useRollHeaderHeight();

  /** Writes what the band covers now, or takes it back where it does not stick. */
  const cover = useCallback(() => {
    const el = box.current;
    const parent = el?.parentElement;
    const scroller = el?.closest<HTMLElement>("[data-pane-body]");
    if (!el || !parent || !scroller) return;
    if (!hold.current?.sticks) {
      if (told.current) parent.style.removeProperty(COVERS);
      told.current = false;
      return;
    }
    const style = getComputedStyle(scroller);
    parent.style.setProperty(COVERS, `${bandCovers({ band: el.offsetHeight, header: header?.now() ?? 0, padTop: px(style.paddingTop), scrollPadding: px(style.scrollPaddingTop) })}px`);
    told.current = true;
  }, [header]);

  /** After a commit that may have changed the band's height. A preview may ask for a band that scrolls inside itself, which is fitted before the browser lays the frame out. */
  const settle = useCallback(() => {
    cover();
    fit.current();
  }, [cover]);

  /** Draws the line under the band while it stands lower than its own place, as the sheet then runs under it. */
  const underline = useCallback(() => {
    const el = box.current;
    if (!el || !rest.current) return;
    const stuck = el.getBoundingClientRect().top > rest.current.getBoundingClientRect().top + 0.5;
    if (stuck) el.style.setProperty(LINE, theme.color.border);
    else el.style.removeProperty(LINE);
  }, []);

  /**
   * Keeps the panel still as the band's height changes (bandSticks.ts
   * restToScroll), and brings a focused control that the taller band would
   * cover clear of it. It runs as the band's new size is told, before the
   * frame paints. By then whatever else scrolls has done so: Chrome's and
   * Firefox's own scroll anchoring, which acts only on a panel scrolled
   * down past its name and which adds its difference to any scroll made
   * before it, the roll header making up for its line
   * (features/dice/headerAnchor.ts), or a panel cut back at its foot.
   * Safari has no anchoring.
   *
   * The band's first size is nothing the person was looking at, and a new
   * size of the panel lays all of it out afresh, so neither has a place to
   * keep. The field and its buttons change their height with the width, their
   * words and the font alone, some of it a frame later, so they are left
   * out.
   */
  const follow = useCallback((el: HTMLElement, scroller: HTMLElement) => {
    const was = painted.current;
    const from = seen.current;
    const rows = el.querySelector<HTMLElement>("[data-hp-rows]");
    const whole = el.offsetHeight;
    const now = rows && whole > 0 ? { whole, height: whole - rows.offsetHeight, width: scroller.offsetWidth, room: scroller.clientHeight } : null;
    painted.current = now;
    seen.current = scroller.scrollTop;
    if (!was || !now || was.width !== now.width || was.room !== now.room || was.height === now.height) return;
    const by = now.height - was.height;
    const zoom = effectiveZoom(scroller);
    const done = scroller.scrollTop - from;
    // Out of sight above the panel's top before the change, the band has no place under a finger to keep.
    const inSight = (el.getBoundingClientRect().bottom - scroller.getBoundingClientRect().top) / zoom + done > by;
    const own = inSight && claimed.current !== null && (amountWaits(el) || Date.now() - claimed.current < OWN_MS);
    const left = restToScroll({ by, done, own });
    if (left !== 0) scroller.scrollTop += left;
    const focused = document.activeElement as HTMLElement | null;
    if (by > 0 && focused && scroller.contains(focused) && coveredTop(focused, scroller) > coveredTop(scroller, scroller)) {
      const foot = el.getBoundingClientRect().bottom;
      const { top } = focused.getBoundingClientRect();
      // One the person scrolled under the band themselves stays there.
      if (top < foot && top >= foot - by * zoom - 1) scroller.scrollTop -= (foot - top) / zoom + CLEAR;
    }
    seen.current = scroller.scrollTop;
  }, []);

  // Every commit may change the band's height or its place, and what comes after it in the same frame may scroll by what it covers.
  useLayoutEffect(settle);

  useLayoutEffect(() => {
    const el = box.current;
    const scroller = el?.closest<HTMLElement>("[data-pane-body]");
    if (!el || !scroller || typeof ResizeObserver === "undefined") return;
    const typesIn = (focused: Element | null) => focused !== null && scroller.contains(focused) && opensKeyboard(focused as unknown as FocusTarget);
    /*
     * A tap on Damage takes focus from the field between its press and its
     * click. A band let go there would jump off the screen from under the
     * finger, and the click would miss. So the typing lasts while focus
     * stays in the band, or while a press that began in it goes on, and
     * ends with that press's click.
     */
    let typing = false;
    let pressing = false;
    const measure = (focused: Element | null) => {
      typing = typesIn(focused) || (typing && (pressing || (focused !== null && el.contains(focused))));
      const rows = el.querySelector<HTMLElement>("[data-hp-rows]");
      const body = el.querySelector<HTMLElement>("[data-quick-band-body]");
      const room = scroller.clientHeight;
      // Not on screen, as behind another tab: it is measured as it shows.
      if (!rows || !body || room === 0) return;
      hold.current = holdBand(hold.current, {
        size: { width: scroller.offsetWidth, height: room },
        band: footIn(rows, el) + FOOT + theme.line.border,
        typing,
        touch: isCoarsePointer(),
        shape: panelShape(scroller),
      });
      const { sticks } = hold.current;
      const top = Math.max(0, (header?.now() ?? 0) - px(getComputedStyle(scroller).paddingTop));
      const most = Math.max(0, bandMost(room) - top);
      const next: Place = sticks ? { sticks, top, most: body.scrollHeight + theme.line.border > most ? most - theme.line.border : null } : RESTING;
      setPlace((was) => (was.sticks === next.sticks && was.top === next.top && was.most === next.most ? was : next));
    };
    const now = () => measure(document.activeElement);
    // Drawn in the observer's callback, before the frame paints, so no frame shows a band at the place the old size gave it. The height it covers may have changed with no render of the band's own.
    const observer = new ResizeObserver(() => {
      flushSync(now);
      follow(el, scroller);
      cover();
      underline();
    });
    observer.observe(scroller);
    observer.observe(el);
    const onFocusIn = (e: FocusEvent) => {
      if (!el.contains(e.target as Element | null)) claimed.current = null;
      measure(e.target as Element | null);
    };
    // As focus leaves a field no element has it yet, so the event says where it goes.
    const onFocusOut = (e: FocusEvent) => measure(e.relatedTarget as Element | null);
    // A scroll heard while the band's new height waits to be told may be made for it, so it counts as part of the change.
    const onScroll = () => {
      if (el.offsetHeight === painted.current?.whole) seen.current = scroller.scrollTop;
      underline();
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    scroller.addEventListener("focusin", onFocusIn);
    scroller.addEventListener("focusout", onFocusOut);
    const onDown = (e: Event) => {
      pressing = el.contains(e.target as Element | null);
      // A press in the slots menu, drawn outside the band, claims it again by `touch`, which React runs after this.
      if (!pressing) claimed.current = null;
    };
    const onPressed = () => {
      pressing = false;
      if (!typing || typesIn(document.activeElement)) return;
      typing = false;
      now();
    };
    const doc = el.ownerDocument;
    doc.addEventListener("pointerdown", onDown, true);
    doc.addEventListener("click", onPressed);
    doc.addEventListener("pointercancel", onPressed);
    const offHeader = header?.subscribe(() => {
      // Told inside the header's own layout effect, just before it scrolls by what the band covers. So the place is written at once, and drawn again by the state a render later.
      const top = Math.max(0, header.now() - px(getComputedStyle(scroller).paddingTop));
      if (hold.current?.sticks) el.style.top = `${top}px`;
      now();
      cover();
    });
    now();
    fit.current = now;
    const parent = el.parentElement;
    return () => {
      observer.disconnect();
      fit.current = () => {};
      scroller.removeEventListener("scroll", onScroll);
      scroller.removeEventListener("focusin", onFocusIn);
      scroller.removeEventListener("focusout", onFocusOut);
      doc.removeEventListener("pointerdown", onDown, true);
      doc.removeEventListener("click", onPressed);
      doc.removeEventListener("pointercancel", onPressed);
      offHeader?.();
      parent?.style.removeProperty(COVERS);
      told.current = false;
    };
  }, [header, cover, follow, underline]);

  const touch = useCallback(() => {
    claimed.current = Date.now();
  }, []);
  const answered = useCallback(() => {
    if (claimed.current !== null) claimed.current = Date.now();
  }, []);
  return { box, rest, place, settle, touch, answered };
}
