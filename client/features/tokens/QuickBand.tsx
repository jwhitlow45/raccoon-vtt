import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { flushSync } from "react-dom";
import type { Character } from "#shared/model.ts";
import { isCoarsePointer } from "../../lib/device.ts";
import { opensKeyboard, type FocusTarget } from "../../lib/keyboardField.ts";
import { theme } from "../../lib/theme.ts";
import { useRollHeaderHeight } from "../dice/BlockHeader.tsx";
import { useModule } from "../modules/Gate.tsx";
import { SlotsMenu } from "../slots/SlotsMenu.tsx";
import { bandCovers, bandMost, holdBand, panelShape, type BandHold } from "./bandSticks.ts";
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
  const { box, place } = useBandPlace();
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
          <HpBand {...hp} sticks={sticks} slots={slots && character ? <SlotsMenu character={character} /> : null} />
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

/**
 * Measures the band and the panel's scroll area, before the frame paints:
 * as either changes size, as focus comes to a field in the panel or leaves
 * it, and as the roll header is drawn. What the band covers follows its
 * height as drawn now, so a preview under the field counts, while the
 * choice to stick reads the resting height alone.
 */
function useBandPlace(): { box: { current: HTMLDivElement | null }; place: Place } {
  const box = useRef<HTMLDivElement | null>(null);
  const [place, setPlace] = useState(RESTING);
  const hold = useRef<BandHold | null>(null);
  const told = useRef(false);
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

  // Every commit may change the band's height or its place, and what comes after it in the same frame may scroll by what it covers.
  useLayoutEffect(cover);

  useLayoutEffect(() => {
    const el = box.current;
    const scroller = el?.closest<HTMLElement>("[data-pane-body]");
    if (!el || !scroller || typeof ResizeObserver === "undefined") return;
    const measure = (focused: Element | null) => {
      const rows = el.querySelector<HTMLElement>("[data-hp-rows]");
      const body = el.querySelector<HTMLElement>("[data-quick-band-body]");
      const room = scroller.clientHeight;
      // Not on screen, as behind another tab: it is measured as it shows.
      if (!rows || !body || room === 0) return;
      const typing = focused !== null && scroller.contains(focused) && opensKeyboard(focused as unknown as FocusTarget);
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
      cover();
    });
    observer.observe(scroller);
    observer.observe(el);
    const onFocusIn = (e: FocusEvent) => measure(e.target as Element | null);
    // As focus leaves a field no element has it yet, so the event says where it goes.
    const onFocusOut = (e: FocusEvent) => measure(e.relatedTarget as Element | null);
    scroller.addEventListener("focusin", onFocusIn);
    scroller.addEventListener("focusout", onFocusOut);
    const offHeader = header?.subscribe(() => {
      // Told inside the header's own layout effect, just before it scrolls by what the band covers. So the place is written at once, and drawn again by the state a render later.
      const top = Math.max(0, header.now() - px(getComputedStyle(scroller).paddingTop));
      if (hold.current?.sticks) el.style.top = `${top}px`;
      now();
      cover();
    });
    now();
    const parent = el.parentElement;
    return () => {
      observer.disconnect();
      scroller.removeEventListener("focusin", onFocusIn);
      scroller.removeEventListener("focusout", onFocusOut);
      offHeader?.();
      parent?.style.removeProperty(COVERS);
      told.current = false;
    };
  }, [header, cover]);

  return { box, place };
}
