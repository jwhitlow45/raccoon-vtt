import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { flushSync } from "react-dom";
import type { Character } from "#shared/model.ts";
import { isCoarsePointer } from "../../lib/device.ts";
import { opensKeyboard, type FocusTarget } from "../../lib/keyboardField.ts";
import { coveredTop } from "../../lib/reveal.ts";
import { theme } from "../../lib/theme.ts";
import { effectiveZoom } from "../device/layout.ts";
import { useRollHeaderHeight } from "../dice/BlockHeader.tsx";
import { useModule } from "../modules/Gate.tsx";
import { SlotsMenu } from "../slots/SlotsMenu.tsx";
import { bandCovers, bandMost, holdBand, leftToScroll, panelShape, scrollAlong, type BandHold } from "./bandSticks.ts";
import { HpBand, type HpSectionProps } from "./HpSection.tsx";

/** Over what scrolls under it, and under the roll header (theme.z.stickyHeader), whose thrown dice show over the band. */
const BAND_Z = theme.z.stickyHeader - 1;

/** The band's own foot under the entry, its line counted. */
const FOOT = theme.space(2);

/** The scrolling pane's padding, which its body publishes (components/Sheet.tsx paneBodyPadding). 0 outside a pane. */
const PAD_TOP = "var(--pane-pad-top, 0px)";

/** What the band's box and strip draw over the panel's side padding too. */
const SURFACE: CSSProperties = { background: theme.color.surface, boxShadow: theme.shadow.paneSides(theme.color.surface) };

/** Room beside the band's content where it scrolls inside itself, so its box cuts no focus ring: 2 px out and 2 px wide. */
const RING = theme.space(1);

/** What the band covers, on its parent. globals.css hands it to the band's later siblings as `--quick-band`. */
const COVERS = "--quick-band-covers";

/** The band's place as last measured. `top` is where it sticks, and `most` its greatest height, null where its content needs none. */
type Place = { sticks: boolean; top: number; most: number | null };

const RESTING: Place = { sticks: false, top: 0, most: null };

/**
 * A creature's HP and spell slots at the top of its panel, under the name
 * on the token panel and on a character's page: the HP line with the slots
 * left at its end, then the entry that changes HP. It reads and sends what
 * Hit Points and Uses under it do, and keeps nothing of its own but what is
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
  const { box, place, settle } = useBandPlace();
  const { sticks, top, most } = place;
  return (
    <>
      {sticks ? <div aria-hidden style={{ ...SURFACE, position: "sticky", top: `calc(-1 * ${PAD_TOP})`, height: PAD_TOP, marginBottom: `calc(-1 * ${PAD_TOP})`, zIndex: BAND_Z }} /> : null}
      <div
        ref={box}
        data-quick-band={sticks ? "sticks" : ""}
        style={{
          ...SURFACE,
          position: sticks ? "sticky" : "relative",
          top: sticks ? top : undefined,
          zIndex: sticks ? BAND_Z : undefined,
          borderBottom: `${theme.line.border}px solid ${theme.color.border}`,
          // On the next section's own line, so the two read as one.
          marginBottom: -theme.line.border,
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
          <HpBand {...hp} sticks={sticks} onDrawn={settle} slots={slots && character ? <SlotsMenu character={character} /> : null} />
        </div>
      </div>
    </>
  );
}

/**
 * Whether the band waits: HP has just come to a creature with none, and the
 * Max HP field that gave it is still being typed in or asks its question in
 * Combat (HpSection.tsx). A band drawn over it then would push the field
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

/** Whether an amount is half typed in the band, with focus on its field or on a button beside it. */
function halfTyped(band: HTMLElement): boolean {
  return band.contains(document.activeElement) && !!band.querySelector<HTMLInputElement>("[data-rest-field]")?.value;
}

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
 * the band's height.
 */
function useBandPlace(): { box: { current: HTMLDivElement | null }; place: Place; settle(): void } {
  const box = useRef<HTMLDivElement | null>(null);
  const [place, setPlace] = useState(RESTING);
  const hold = useRef<BandHold | null>(null);
  const told = useRef(false);
  /** The band's height as last drawn, 0 while it does not show, and what it has pushed down (bandSticks.ts scrollAlong). */
  const drawn = useRef({ height: 0, pushed: 0 });
  /** The panel's scroll place as last heard of, so the one before the frame's changes. */
  const seen = useRef(0);
  /** What this frame's drawings changed: the band's height by `by`, for which the panel scrolls `along` from the place `from`. */
  const change = useRef<{ from: number; along: number; by: number } | null>(null);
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

  /**
   * After a commit that may have changed the band's height: how far the
   * panel is to scroll along, so what shows below the band stays where it
   * is. `follow` scrolls, once the frame is laid out.
   */
  const settle = useCallback(() => {
    const el = box.current;
    const scroller = el?.closest<HTMLElement>("[data-pane-body]");
    if (!el || !scroller) return;
    cover();
    // A preview may ask for a band that scrolls inside itself, which counts at the height it gets.
    fit.current();
    const was = drawn.current;
    const height = el.offsetHeight;
    const by = height - was.height;
    if (by === 0) return;
    // Its first drawing, and each one as its panel is hidden or shows again, changes nothing the person was looking at.
    if (was.height === 0 || height === 0) {
      drawn.current = { height, pushed: 0 };
      seen.current = scroller.scrollTop;
      change.current = null;
      return;
    }
    const zoom = effectiveZoom(scroller);
    const head = scroller.getBoundingClientRect().top;
    const { top, bottom } = el.getBoundingClientRect();
    const held = hold.current?.sticks ? (top - head) / zoom <= px(el.style.top) + 1 : (bottom - head) / zoom <= by;
    const { along, pushed } = scrollAlong({ by, held, typing: halfTyped(el), pushed: was.pushed });
    drawn.current = { height, pushed };
    const so = change.current;
    const next = { from: so?.from ?? seen.current, along: (so?.along ?? 0) + along, by: (so?.by ?? 0) + by };
    // Back at the height the frame began with, so no resize is told.
    change.current = next.by === 0 ? null : next;
  }, [cover]);

  /**
   * Scrolls the panel along with the band as this frame drew it, and brings
   * a focused control that the taller band would cover clear of it. It runs
   * as the band's new size is told, before the frame paints. By then
   * whatever else scrolls has done so: Chrome's and Firefox's own scroll
   * anchoring, which acts only on a panel scrolled down past its name and
   * which adds its difference to any scroll made before it, the roll header
   * making up for its line (features/dice/headerAnchor.ts), or a panel cut
   * back at its foot. So only what they left is added, and Safari, which
   * has no anchoring, gets it all.
   */
  const follow = useCallback(() => {
    const el = box.current;
    const scroller = el?.closest<HTMLElement>("[data-pane-body]");
    const now = change.current;
    change.current = null;
    if (!el || !scroller || !now) return;
    const rest = leftToScroll(now.along, scroller.scrollTop - now.from);
    if (rest !== 0) scroller.scrollTop += rest;
    const focused = document.activeElement as HTMLElement | null;
    if (now.by > 0 && focused && scroller.contains(focused) && coveredTop(focused, scroller) > coveredTop(scroller, scroller)) {
      const zoom = effectiveZoom(scroller);
      const foot = el.getBoundingClientRect().bottom;
      const { top } = focused.getBoundingClientRect();
      // One the person scrolled under the band themselves stays there.
      if (top < foot && top >= foot - now.by * zoom - 1) scroller.scrollTop -= (foot - top) / zoom + CLEAR;
    }
  }, []);

  // Every commit may change the band's height or its place, and what comes after it in the same frame may scroll by what it covers.
  useLayoutEffect(settle);

  useLayoutEffect(() => {
    const el = box.current;
    const scroller = el?.closest<HTMLElement>("[data-pane-body]");
    if (!el || !scroller || typeof ResizeObserver === "undefined") return;
    const typesIn = (focused: Element | null) => focused !== null && scroller.contains(focused) && opensKeyboard(focused as unknown as FocusTarget);
    /*
     * A tap on Apply takes focus from the field between its press and its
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
      follow();
      // A height no commit changed comes of a new width or font, which lays the whole panel out afresh, so there is no place to keep.
      drawn.current.height = el.offsetHeight;
      seen.current = scroller.scrollTop;
      flushSync(now);
      cover();
    });
    observer.observe(scroller);
    observer.observe(el);
    const onFocusIn = (e: FocusEvent) => measure(e.target as Element | null);
    // As focus leaves a field no element has it yet, so the event says where it goes.
    const onFocusOut = (e: FocusEvent) => measure(e.relatedTarget as Element | null);
    const onScroll = () => {
      seen.current = scroller.scrollTop;
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    scroller.addEventListener("focusin", onFocusIn);
    scroller.addEventListener("focusout", onFocusOut);
    const onDown = (e: Event) => {
      pressing = el.contains(e.target as Element | null);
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
  }, [header, cover, follow]);

  return { box, place, settle };
}
