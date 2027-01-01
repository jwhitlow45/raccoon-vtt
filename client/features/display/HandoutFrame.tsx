import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { handoutPages } from "#shared/handouts.ts";
import type { Handout } from "#shared/model.ts";
import { Loading } from "../../components/Loading.tsx";
import { useAnswersOnceRead } from "../../components/useAnswers.ts";
import { theme } from "../../lib/theme.ts";
import { useAssets } from "../../state/view.ts";
import { usePreview } from "../dm/previewContext.ts";
import { pageName, showingKey } from "../handouts/handouts.ts";
import { barFirstFocus, barFocusAfter, barMove, pageLine, stepPage, type BarButton, type DisplayHandout } from "./logic.ts";
import { TV_RING, TvBarButton } from "./TvMenu.tsx";
import { TV_HANDOUT_SCRIM, TV_TEXT } from "./tvType.ts";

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
  return (
    <div
      role="dialog"
      aria-label={title}
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 20,
        display: "grid",
        gridTemplateRows: "minmax(0, auto) minmax(0, 1fr) auto",
        gap: theme.space(3),
        padding: `calc(${theme.safe.top} + ${theme.space(4)}px) calc(${theme.safe.right} + ${theme.space(4)}px) calc(${theme.safe.bottom} + ${theme.space(4)}px) calc(${theme.safe.left} + ${theme.space(4)}px)`,
        background: TV_HANDOUT_SCRIM,
        cursor: props.cursorHidden ? "none" : "default",
      }}
    >
      <div style={{ display: "grid", gap: theme.space(1), textAlign: "center" }}>
        <h2 style={{ margin: 0, fontSize: TV_TEXT.title, fontWeight: theme.weight.bold, overflowWrap: "anywhere" }}>{title}</h2>
        {pages.length > 1 ? <p style={{ margin: 0, color: theme.color.textMuted, fontSize: TV_TEXT.body }}>{pageLine(page, pages.length)}</p> : null}
      </div>
      <div style={{ position: "relative", minHeight: 0, display: "grid", placeItems: "center" }}>
        {[page, page + 1].flatMap((i) => {
          const p = pages[i];
          return p ? [<Picture key={i} src={assets.url(p.assetId, "full")} alt={pageName(title, i, pages.length)} current={i === page} />] : [];
        })}
      </div>
      <Bar barRef={bar.ref} page={page} pages={pages.length} onStep={bar.step} onClose={(at) => (closes(at) ? props.onClose() : undefined)} />
    </div>
  );
}

/**
 * One page in its place: "Loading the handout…" until it loads, and a line
 * in its place if it fails. The next page loads here too, unseen and hidden
 * from screen readers.
 */
function Picture(props: { src: string; alt: string; current: boolean }) {
  const [state, setState] = useState<"loading" | "loaded" | "failed">("loading");
  const live = usePreview() === null;
  if (state === "failed") {
    return props.current ? <p style={{ margin: 0, color: theme.color.textMuted, fontSize: TV_TEXT.message }}>The picture could not be loaded.</p> : null;
  }
  return (
    <>
      {props.current && state === "loading" ? <Loading text="Loading the handout…" live={live} style={{ position: "absolute", fontSize: TV_TEXT.body }} /> : null}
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
function Bar(props: { barRef: RefObject<HTMLDivElement | null>; page: number; pages: number; onStep(by: 1 | -1): void; onClose(at: number): void }) {
  const { page, pages } = props;
  return (
    <div ref={props.barRef} role="toolbar" aria-label="Handout" {...TV_RING} style={{ ...TV_RING.style, display: "flex", flexWrap: "wrap", justifyContent: "center", gap: theme.space(2) }}>
      {pages > 1 ? (
        <>
          <TvBarButton is="previous" disabled={page <= 0} onClick={() => props.onStep(-1)}>
            Previous page
          </TvBarButton>
          <TvBarButton is="next" disabled={page >= pages - 1} onClick={() => props.onStep(1)}>
            Next page
          </TvBarButton>
        </>
      ) : null}
      <TvBarButton is="close" onClick={props.onClose}>
        Close
      </TvBarButton>
    </div>
  );
}
