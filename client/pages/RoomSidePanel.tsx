import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type Ref, type RefObject } from "react";
import { flushSync } from "react-dom";
import { pageDots } from "../components/HeaderDots.tsx";
import { SheetHeader } from "../components/SheetHeader.tsx";
import { paneBodyPadding } from "../components/Sheet.tsx";
import { subpageBack, subpageKey, usePanelScroll, useSubpageFocus, type PanelDef, type PanelHeader } from "../features/panels.ts";
import { PartyDock } from "../features/party/PartyDock.tsx";
import { chromeZoom, smallUi } from "../features/device/layout.ts";
import { VISUALLY_HIDDEN } from "../lib/a11y.ts";
import { theme } from "../lib/theme.ts";
import { useRoomScope } from "../state/scope.ts";
import { splitKeysSlot } from "../state/shortcuts.ts";
import { useRoomStore } from "../state/view.ts";
import { panelCap } from "./panelWidth.ts";
import { PanelEdge, resetPanelWidth } from "./PanelEdge.tsx";
import { SideTabs } from "./SideTabs.tsx";
import { SplitBar } from "./SplitBar.tsx";
import { roomForTwo, ScrollKeep, shareOf, splitPanes, swapFocus } from "./splitPanes.ts";

/**
 * The side panel from 900 px up: the party bar, the tabs, and the open
 * panel, or two of them one above the other with a bar between
 * (docs/design/design-v1-split-panel.md). While a panel shows a subpage
 * (features/panels.ts usePanelHeader), a header at the top of its pane
 * names the subpage with "Back to" its panel, and focus follows it in and
 * out (useSubpageFocus). With no subpage there is no header, since the
 * chosen tab or the bar already names the panel, unless More cuts the top
 * panel's name (pages/SideTabs.tsx).
 *
 * "Hide panels" at the end of the tab row hides it (`hidden`), its content
 * kept mounted, so a half-typed message, an open journal page and each
 * panel's scroll survive (docs/design/design-v1-layout-hierarchy.md 4.1). The
 * tabs stand in one row at every height, the rest behind More
 * (docs/design/design-v1-panel-tabs.md), so the open panel keeps a body to show:
 * at 932 x 430 a DM's wrapped tabs left it 45 px.
 *
 * Under the tab row, the room holds the top pane, and with a split the
 * bar and the bottom pane. Its height alone decides whether two show and
 * how tall each pane is (pages/splitPanes.ts), measured before paint and
 * on every resize, never from what the panes hold. Too short for two, the
 * top pane fills it and the bottom one stays mounted and hidden.
 */
export function SidePanel(props: {
  ref?: Ref<HTMLElement>;
  id: string;
  hidden: boolean;
  /** The width it draws, in layout px (pages/panelWidth.ts drawnWidth), what this device stores, and the layout's width, which bounds it. */
  width: number;
  storedWidth: number | null;
  layoutWidth: number;
  short: boolean;
  onHide(): void;
  zoom: number;
  tabs: PanelDef[];
  tab: string;
  /** The panel below the top one while a split is kept, one of `tabs` and never `tab`, else null. */
  below: string | null;
  /** Whether the room holds two, as the room's state has it (state/panels.ts splitFits). */
  fits: boolean | null;
  /** The bar's stored place, in thousandths, or null for the default (pages/splitPanes.ts). */
  share: number | null;
  badges: Record<string, number>;
  /** What a tab's count says to a screen reader where it is not "N unread". */
  badgeLabels: Record<string, string>;
  grouped: boolean;
  onTab(id: string): void;
  /** A pick in the bar's "Panel below". */
  onBelow(id: string): void;
  /** "Two panels" in More's menu. */
  onSplit(on: boolean): void;
  onSwap(): void;
  onCloseBelow(): void;
  onFits(fits: boolean | null): void;
  onShare(share: number): void;
  subpages: Readonly<Record<string, PanelHeader | null>>;
  /** A panel's body, mounted in its pane. */
  panel(id: string, shown: boolean): ReactNode;
  /** What a panel is about, so it opens at its top when that changed (features/panels.ts panelSubject). */
  scrollSubject(id: string): string | null;
  /**
   * The chosen tab, which takes focus from script when Details opens the
   * token's panel: "Token, tab, selected". The tab panel itself takes no
   * focus, so a click on its blank space leaves Space free to pan the map.
   * More, while the open panel is in it.
   */
  tabRef: RefObject<HTMLButtonElement | null>;
  /** The bottom panel's name in the bar, which takes focus for it as the chosen tab does for the top one. */
  nameRef: RefObject<HTMLButtonElement | null>;
  /** The tabs have just been drawn for a new fit, in a commit of the side panel's own. */
  onTabsDrawn(): void;
}) {
  const { tabRef, nameRef } = props;
  const scope = useRoomScope();
  const store = useRoomStore();
  const latest = useRef(props);
  latest.current = props;
  // The panel is named by its chosen tab, so a screen reader entering it hears "Initiative" rather than a bare "tab panel".
  const ids = useId();
  const tabId = (id: string) => `${ids}-tab-${id}`;
  const panelId = `${ids}-panel`;
  const topPaneId = `${ids}-top`;
  const nameId = `${ids}-below`;
  const asideRef = useRef<HTMLElement | null>(null);
  const asideRefs = useCallback(
    (el: HTMLElement | null) => {
      asideRef.current = el;
      const outer = latest.current.ref;
      if (typeof outer === "function") outer(el);
      else if (outer) outer.current = el;
    },
    [],
  );
  const roomRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const edgeRef = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<number | null>(null);
  const [dragTop, setDragTop] = useState<number | null>(null);
  const [cutTitle, setCutTitle] = useState<string | null>(null);
  const [status, setStatus] = useState("");

  const top = props.tabs.find((p) => p.id === props.tab);
  const below = props.below !== null ? props.tabs.find((p) => p.id === props.below) : undefined;
  const two = !props.hidden && below !== undefined && props.fits === true;

  /*
   * The room's measure (3.2): before the first paint, as the side panel
   * shows and at a new interface size, then on every resize, committed at
   * once as the tabs' fit is, so no frame paints one pane and the next
   * two. A hidden side panel measures nothing, so its room is unknown.
   */
  const measure = useCallback(() => {
    const el = roomRef.current;
    if (!el) return;
    const p = latest.current;
    if (p.hidden) {
      p.onFits(null);
      return;
    }
    const height = el.getBoundingClientRect().height / p.zoom;
    setRoom((was) => (was !== null && Math.abs(was - height) < 0.5 ? was : height));
    p.onFits(roomForTwo(height));
  }, []);
  useLayoutEffect(measure, [measure, props.hidden, props.zoom]);
  useEffect(() => {
    const el = roomRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => flushSync(measure));
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure]);

  const sizes = splitPanes({ room: room ?? 0, share: props.share, initiative: props.tab === "tracker" ? "top" : props.below === "tracker" ? "below" : null });
  const topPx = dragTop ?? sizes.top;
  const drawn = { ...sizes, top: topPx, below: sizes.top + sizes.below - topPx };

  /*
   * A swap moves the panes and the bar with `insertBefore` (react-dom has
   * no `moveBefore` here), which drops every scroll offset in what moved
   * and, by the browser's focus fixup, the focus inside it (4.3). So the
   * room keeps every offset as it happens, weakly, so no pane it no
   * longer holds stays in memory (pages/splitPanes.ts ScrollKeep), and
   * focus is read as the swap is asked for: zustand calls a subscriber
   * inside the state change, before React commits the move, whichever
   * path asked.
   */
  const [offsets] = useState(() => new ScrollKeep());
  useEffect(() => {
    const el = roomRef.current;
    if (!el) return;
    const keep = (e: Event) => {
      if (e.target instanceof Element) offsets.record(e.target);
    };
    el.addEventListener("scroll", keep, true);
    return () => el.removeEventListener("scroll", keep, true);
  }, [offsets]);
  const swapAsked = useRef<{ before: Element | null } | null>(null);
  useEffect(
    () =>
      store.subscribe((s, prev) => {
        const a = s.local;
        const b = prev.local;
        if (b.below !== null && a.tab === b.below && a.below === b.tab) swapAsked.current = { before: document.activeElement };
      }),
    [store],
  );
  // The last element focused in the room, for a pane that hides after the browser already let its focus go. Held weakly, as the offsets are, since its pane may leave.
  const lastIn = useRef<WeakRef<Element> | null>(null);
  useEffect(() => {
    const onIn = (e: FocusEvent) => {
      lastIn.current = e.target instanceof Element && roomRef.current?.contains(e.target) ? new WeakRef(e.target) : null;
    };
    document.addEventListener("focusin", onIn);
    return () => document.removeEventListener("focusin", onIn);
  }, []);

  /*
   * After each commit, before paint: the offsets and the focus a swap
   * took, and a pane that hid with focus inside it, whose focus goes to
   * the chosen tab (9.2). A request that focuses something itself, as
   * Stat block does at its block, runs after this and wins.
   */
  const wasTwo = useRef(two);
  useLayoutEffect(() => {
    const roomEl = roomRef.current;
    const hadTwo = wasTwo.current;
    wasTwo.current = two;
    if (!roomEl) return;
    const hiddenHere = (el: Element | null) => {
      const hidden = el?.closest("[hidden]");
      return hidden != null && hidden !== roomEl && roomEl.contains(hidden);
    };
    let lost = false;
    const ask = swapAsked.current;
    if (ask) {
      swapAsked.current = null;
      offsets.restore(roomEl.querySelectorAll("*"));
      const back = swapFocus(ask.before, document.activeElement, roomEl, document.body);
      if (back instanceof HTMLElement) {
        if (hiddenHere(back)) lost = true;
        else back.focus({ preventScroll: true });
      }
    }
    if (props.hidden) return;
    const active = document.activeElement;
    if (hiddenHere(active)) lost = true;
    if (hadTwo && !two && (active === null || active === document.body) && hiddenHere(lastIn.current?.deref() ?? null)) lost = true;
    if (lost) tabRef.current?.focus({ preventScroll: true });
  });

  // The status says what moved while focus stays put (9.3): the split opening, and any swap. A close and a new bottom panel say nothing, since focus moves to what names them.
  const pairWas = useRef({ tab: props.tab, below: props.below });
  useLayoutEffect(() => {
    const was = pairWas.current;
    if (was.tab === props.tab && was.below === props.below) return;
    pairWas.current = { tab: props.tab, below: props.below };
    const title = (id: string | null) => props.tabs.find((p) => p.id === id)?.title ?? "";
    if (props.below !== null && was.below === null) setStatus(`Two panels, ${title(props.below)} below`);
    else if (props.below !== null && was.tab === props.below && was.below === props.tab) setStatus(`${title(props.tab)} on top, ${title(props.below)} below`);
    else setStatus("");
  });

  // O goes between the two (9.4): from the side panel above the bar to the bottom panel's name, and from anywhere else to the chosen tab.
  const splitKeys = scope.get(splitKeysSlot);
  useEffect(() => {
    if (!two) return;
    splitKeys.other = () => {
      const active = document.activeElement;
      const bar = barRef.current;
      const above = active !== null && bar !== null && !bar.contains(active) && asideRef.current?.contains(active) === true && (bar.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_PRECEDING) !== 0;
      (above ? nameRef.current : tabRef.current)?.focus({ preventScroll: true });
    };
    return () => {
      splitKeys.other = null;
    };
  }, [two, splitKeys, nameRef, tabRef]);

  const topPane = top ? (
    <SidePane
      key={top.id}
      panelId={top.id}
      title={top.title}
      subject={props.scrollSubject(top.id)}
      rootId={topPaneId}
      style={two ? { flex: "none", height: drawn.top } : { flex: "1 1 0" }}
      subpage={props.subpages[top.id] ?? null}
      cutTitle={cutTitle}
      fallback={tabRef}
      home={tabId(top.id)}
      body={{ id: panelId, role: "tabpanel", "aria-labelledby": tabId(top.id) }}
    >
      {props.panel(top.id, !props.hidden)}
    </SidePane>
  ) : null;
  const panes = below
    ? [
        topPane,
        <SplitBar
          key={"\u0000bar"}
          hidden={!two}
          zoom={props.zoom}
          panels={props.tabs}
          grouped={props.grouped}
          top={top ?? below}
          below={below}
          badges={props.badges}
          badgeLabels={props.badgeLabels}
          sizes={drawn}
          topPaneId={topPaneId}
          nameId={nameId}
          nameRef={nameRef}
          barRef={barRef}
          onPick={props.onBelow}
          onSwap={props.onSwap}
          onClose={props.onCloseBelow}
          onDrag={setDragTop}
          onPlace={(px) => {
            if (room !== null) props.onShare(shareOf(px, room));
          }}
        />,
        <SidePane
          key={below.id}
          panelId={below.id}
          title={below.title}
          subject={props.scrollSubject(below.id)}
          hidden={!two}
          style={{ flex: "1 1 0" }}
          subpage={props.subpages[below.id] ?? null}
          cutTitle={null}
          fallback={nameRef}
          home={nameId}
          root={{ role: "group", "aria-labelledby": nameId }}
          body={{}}
        >
          {props.panel(below.id, two)}
        </SidePane>,
      ]
    : [topPane];

  return (
    <aside
      ref={asideRefs}
      id={props.id}
      hidden={props.hidden}
      {...smallUi(props.zoom)}
      style={{
        ...chromeZoom(props.zoom),
        // Holds the edge, which stands over its left border.
        position: "relative",
        width: props.width,
        flex: "none",
        display: "flex",
        flexDirection: "column",
        background: theme.color.surface,
        borderLeft: `${theme.line.border}px solid ${theme.color.border}`,
        paddingTop: theme.safe.top,
        paddingRight: theme.safe.right,
        paddingBottom: theme.safe.bottom,
      }}
    >
      {/* The aside's first Tab stop. */}
      <PanelEdge ref={edgeRef} width={props.width} cap={panelCap(props.layoutWidth)} stored={props.storedWidth} layoutWidth={props.layoutWidth} zoom={props.zoom} hidden={props.hidden} controls={props.id} />
      <PartyDock short={props.short} />
      <SideTabs
        hidden={props.hidden}
        zoom={props.zoom}
        tabs={props.tabs}
        tab={props.tab}
        badges={props.badges}
        badgeLabels={props.badgeLabels}
        grouped={props.grouped}
        onTab={props.onTab}
        onHide={props.onHide}
        // Reset width shows while the panel is wider than its default, and as it leaves, focus goes to the edge, which the panel then still has.
        onResetWidth={
          props.width > theme.layout.sidePanelWidth
            ? () => {
                edgeRef.current?.focus({ preventScroll: true });
                resetPanelWidth(props.storedWidth);
              }
            : undefined
        }
        split={{ on: below !== undefined, fits: props.fits, below: two ? (below?.id ?? null) : null, onToggle: () => props.onSplit(below === undefined) }}
        onCutTitle={setCutTitle}
        tabRef={tabRef}
        onTabsDrawn={props.onTabsDrawn}
        tabId={tabId}
        panelId={panelId}
      />
      {/* The room: its height alone sets the panes', so nothing a panel shows ever moves the bar. */}
      <div ref={roomRef} data-split-room={two ? (dragTop !== null ? `drag ${dragTop}` : String(props.share ?? "even")) : ""} style={{ flex: "1 1 0", minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}>
        {panes}
      </div>
      <div role="status" style={VISUALLY_HIDDEN}>
        {status}
      </div>
    </aside>
  );
}

/**
 * One pane of the side panel: a header slot, for a subpage's header or
 * the name More cut, above its own scrolling body, so a sticky header or
 * footer inside a panel meets its own pane's edges (`data-pane-body`).
 * Each runs its own subpage focus, its fallback the name of the pane: the
 * chosen tab for the top one, the bar's name for the bottom one.
 */
function SidePane(props: {
  /** The panel it shows, whose scroll it keeps as the panel leaves and puts back as it shows again. */
  panelId: string;
  /** The panel's name, a heading no one sees where no header shows, so the panel's own h3 sections never follow the room's h1 directly. */
  title: string;
  /** What the panel is about: a place about another subject is not put back. */
  subject: string | null;
  rootId?: string;
  hidden?: boolean;
  style: CSSProperties;
  subpage: PanelHeader | null;
  cutTitle: string | null;
  fallback: RefObject<HTMLElement | null>;
  /** The id of the pane's name, its home (lib/opener.ts homeOf): the chosen tab for the top pane, the split bar's name for the bottom one. A subpage's header title is the home while it shows. */
  home: string;
  root?: { role?: string; "aria-labelledby"?: string };
  body: { id?: string; role?: string; "aria-labelledby"?: string };
  children: ReactNode;
}) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const bodyRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // Where Back lands when the row that opened the subpage is gone (a page deleted from inside it): the header goes with the subpage, and the pane's name stays.
  useSubpageFocus(props.subpage, { title: titleRef, body: bodyRef, root: rootRef, fallback: props.fallback });
  usePanelScroll(props.panelId, props.subpage, bodyRef, props.subject);
  const header = props.subpage ? (
    <SheetHeader compact title={props.subpage.title} back={subpageBack(props.subpage)} dots={pageDots(props.subpage, true)} titleRef={titleRef} titleId={titleId} />
  ) : props.cutTitle ? (
    // On a touch pointer, a name More cuts is named in full above the panel (docs/design/design-v1-panel-tabs.md 3.8, docs/design/design-v1-icons-2.md 3.1). A subpage's header names it in its Back instead.
    <SheetHeader compact title={props.cutTitle} />
  ) : null;
  return (
    <div ref={rootRef} id={props.rootId} hidden={props.hidden} {...props.root} data-pane-panel={props.panelId} data-shows={props.subpage ? subpageKey(props.subpage) : ""} data-focus-home={props.subpage ? titleId : props.home} style={{ display: "flex", flexDirection: "column", minHeight: 0, ...props.style }}>
      {header ? <div style={{ flex: "none", borderBottom: `${theme.line.border}px solid ${theme.color.border}` }}>{header}</div> : <h2 data-pane-title="" style={VISUALLY_HIDDEN}>{props.title}</h2>}
      <div
        ref={bodyRef}
        {...props.body}
        data-pane=""
        data-pane-body=""
        style={{ ...paneBodyPadding(theme.space(4), theme.space(4), theme.space(4)), flex: "1 1 0", minHeight: 0, overflowY: "auto", padding: theme.space(4) }}
      >
        {props.children}
      </div>
    </div>
  );
}
