import { Fragment, useEffect, useId, useMemo, useRef, useState, type RefObject } from "react";
import { handoutPages } from "#shared/handouts.ts";
import type { Handout } from "#shared/model.ts";
import { useBoardFontEpoch } from "../../canvas/boardFont.ts";
import { measureWords } from "../../canvas/measureText.ts";
import { useBoardScale } from "../../canvas/useBoardText.ts";
import { Loading } from "../../components/Loading.tsx";
import { useAnswersOnceRead } from "../../components/useAnswers.ts";
import { VISUALLY_HIDDEN } from "../../lib/a11y.ts";
import { theme } from "../../lib/theme.ts";
import { useAssets } from "../../state/view.ts";
import type { UiScale } from "../device/fit.ts";
import { usePreview } from "../dm/previewContext.ts";
import { pageName, showingKey } from "../handouts/handouts.ts";
import { barGap, handoutFit, TITLE_GAP, UNDER_JOIN } from "./handoutFit.ts";
import { barFirstFocus, barFocusAfter, barMove, handoutLine, stepPage, type BarButton, type DisplayHandout } from "./logic.ts";
import { TV_RING, TvBarButton } from "./TvMenu.tsx";
import { TV_HANDOUT_SCRIM, TV_TEXT } from "./tvType.ts";
import { useBoxSize } from "./useBoxSize.ts";

/*
 * A handout shown to everyone, over the display's map: a picture or a page
 * at a time, whole and still, since a display has no pinch. Only its Close
 * closes it, so a chance tap or key never takes it from the table, and the
 * bar that Close stands in is always there.
 */

export type HandoutBar = ReturnType<typeof useHandoutBar>;

/**
 * The page a handout shows on this display, and where the focus is in its
 * bar (docs/design/design-v1-pdf-handouts.md 7). The page is kept per showing for
 * as long as the display shows the room, and never stored: a resync of the
 * same showing keeps it, a blackout lifting finds it again, a new showing
 * starts at page 1, and a reload starts again. The DM's device never moves
 * it.
 */
export function useHandoutBar(handout: Handout | null) {
  const key = handout ? showingKey(handout) : null;
  const pages = handout ? handoutPages(handout).length : 0;
  const [kept, setKept] = useState<ReadonlyMap<string, number>>(() => new Map());
  // A new object each time, so asking for the same button twice still moves focus there.
  const [focusTo, setFocusTo] = useState<{ button: BarButton } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const page = key === null ? 0 : Math.min(kept.get(key) ?? 0, Math.max(0, pages - 1));

  // After the render that changes the page, so the button is enabled.
  useEffect(() => {
    if (focusTo) ref.current?.querySelector<HTMLElement>(`[data-bar="${focusTo.button}"]`)?.focus();
  }, [focusTo]);

  return useMemo(() => {
    const focused = (): BarButton | null => {
      const at = document.activeElement;
      return ref.current?.contains(at) ? ((at!.getAttribute("data-bar") as BarButton | null) ?? null) : null;
    };
    return {
      ref,
      page,
      /** The handout as a key finds it, or null while none shows. */
      now: (): DisplayHandout | null => (key === null ? null : { pages, page, inBar: focused() !== null }),
      step(by: 1 | -1) {
        const next = stepPage(page, pages, by);
        if (key === null || next === page) return;
        const handOn = barFocusAfter(focused(), next, pages);
        setKept((m) => new Map(m).set(key, next));
        if (handOn) setFocusTo({ button: handOn });
      },
      /** Puts the focus on the button the next OK presses. */
      enter() {
        setFocusTo({ button: barFirstFocus(page, pages) });
      },
      /** A remote's arrows: focus to the bar's next or previous button. */
      move(by: 1 | -1) {
        setFocusTo({ button: barMove(page, pages, focused(), by) });
      },
      leave() {
        if (focused()) (document.activeElement as HTMLElement).blur();
      },
    };
  }, [key, pages, page]);
}

/**
 * The handout itself. The page showing and the next one load, so Next page
 * is usually instant. Close takes no press for half a second from the first
 * look at it, in case the handout came up under a finger, or under the
 * second half of a double tap on the Close of the one before.
 */
export function HandoutFrame(props: { handout: Handout; bar: HandoutBar; cursorHidden: boolean; onClose(): void }) {
  const { handout, bar } = props;
  const { title } = handout;
  const { page } = bar;
  const assets = useAssets();
  const pages = handoutPages(handout);
  const closes = useAnswersOnceRead(showingKey(handout));
  const under = handoutLine(page, pages.length);
  const underId = useId();
  const picked = useBoardScale() as UiScale;
  useBoardFontEpoch();
  const frame = useRef<HTMLDivElement>(null);
  const fit = handoutFit({ page: useBoxSize(frame), picked, title, under, pages: pages.length, measure: measureWords });
  const { size, side, gap } = fit;
  return (
    <div
      role="dialog"
      aria-label={title}
      aria-describedby={underId}
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 20,
        padding: `${theme.safe.top} ${theme.safe.right} ${theme.safe.bottom} ${theme.safe.left}`,
        background: TV_HANDOUT_SCRIM,
        cursor: props.cursorHidden ? "none" : "default",
        lineHeight: theme.leading.tight,
      }}
    >
      {/* The bar's row alone never gives up any of its height, so Close stays whole whatever the two over it hold. */}
      <div ref={frame} style={{ height: "100%", display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gridTemplateRows: "minmax(0, auto) minmax(0, 1fr) auto", gap, padding: side }}>
        <div style={{ display: "grid", gap: TITLE_GAP, minHeight: 0, overflow: "hidden", textAlign: "center" }}>
          {fit.title.length > 0 ? (
            <h2 aria-label={title} style={{ margin: 0, fontSize: TV_TEXT.title * size, fontWeight: theme.weight.bold, whiteSpace: "nowrap" }}>
              {fit.title.map((line, i) => (
                <span key={i} style={{ display: "block" }}>
                  {line}
                </span>
              ))}
            </h2>
          ) : null}
          <p id={underId} style={{ margin: 0, color: theme.color.textMuted, fontSize: TV_TEXT.body * size }}>
            {under.map((part, i) => (
              <Fragment key={i}>
                {i > 0 ? <span style={fit.twoUnder ? VISUALLY_HIDDEN : undefined}>{UNDER_JOIN}</span> : null}
                <span style={{ display: fit.twoUnder ? "block" : undefined }}>{part}</span>
              </Fragment>
            ))}
          </p>
        </div>
        <div style={{ position: "relative", minHeight: 0, display: "grid", placeItems: "center" }}>
          {[page, page + 1].flatMap((i) => {
            const p = pages[i];
            return p ? [<Picture key={i} src={assets.url(p.assetId, "full")} alt={pageName(title, i, pages.length)} current={i === page} size={size} />] : [];
          })}
        </div>
        <Bar barRef={bar.ref} page={page} pages={pages.length} size={size} iconsAlone={fit.iconsAlone} onStep={bar.step} onClose={(at) => (closes(at) ? props.onClose() : undefined)} />
      </div>
    </div>
  );
}

/**
 * One page in its place: "Loading the handout…" until it loads, and a line
 * in its place if it fails. The next page loads here too, unseen and hidden
 * from screen readers.
 */
function Picture(props: { src: string; alt: string; current: boolean; size: number }) {
  const [state, setState] = useState<"loading" | "loaded" | "failed">("loading");
  const live = usePreview() === null;
  if (state === "failed") {
    return props.current ? <p style={{ margin: 0, color: theme.color.textMuted, fontSize: TV_TEXT.message * props.size, textAlign: "center" }}>The picture could not be loaded.</p> : null;
  }
  return (
    <>
      {props.current && state === "loading" ? <Loading text="Loading the handout…" live={live} style={{ position: "absolute", fontSize: TV_TEXT.body * props.size }} /> : null}
      <img
        src={props.src}
        alt={props.alt}
        aria-hidden={props.current ? undefined : true}
        onLoad={() => setState("loaded")}
        onError={() => setState("failed")}
        // A TV shows a small picture large: it fills the screen's room either way, its shape kept. It is placed
        // over the area rather than in its flow, since a percentage height in an area sized by its content
        // resolves to nothing, and the picture then took its height from its width and ran off the bottom of a
        // wide screen.
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain", opacity: props.current && state === "loaded" ? 1 : 0 }}
      />
    </>
  );
}

/** What takes the handout from page to page and away, in a row of its own under the picture. `onClose` is told when the press was made. */
function Bar(props: { barRef: RefObject<HTMLDivElement | null>; page: number; pages: number; size: number; iconsAlone: boolean; onStep(by: 1 | -1): void; onClose(at: number): void }) {
  const { page, pages, size, iconsAlone } = props;
  return (
    <div ref={props.barRef} role="toolbar" aria-label="Handout" {...TV_RING} style={{ ...TV_RING.style, display: "flex", justifyContent: "center", gap: barGap(size) }}>
      {pages > 1 ? (
        <>
          <TvBarButton is="previous" size={size} alone={iconsAlone} disabled={page <= 0} onClick={() => props.onStep(-1)} />
          <TvBarButton is="next" size={size} alone={iconsAlone} disabled={page >= pages - 1} onClick={() => props.onStep(1)} />
        </>
      ) : null}
      <TvBarButton is="close" size={size} onClick={props.onClose} />
    </div>
  );
}
