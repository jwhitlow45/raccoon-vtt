import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { headerRow, Pill, PILL_FOCUS, PILL_HOST } from "../components/HeaderRow.tsx";
import { Icon, type IconName } from "../components/Icon.tsx";
import { useTooltip } from "../components/Tooltip.tsx";
import { Menu, type MenuItem, type MenuSection } from "../components/Menu.tsx";
import { Popover, usePopover, type Rect } from "../components/Popover.tsx";
import { Act } from "../components/kinds/index.ts";
import { LOOKS, wear } from "../components/kinds/look.ts";
import { panelById, panelSections, tabGroup, tabOrder, type PanelDef } from "../features/panels.ts";
import { tabKeyIndex, VISUALLY_HIDDEN } from "../lib/a11y.ts";
import { isCoarsePointer } from "../lib/device.ts";
import { theme } from "../lib/theme.ts";
import { useKeyHint, withKey } from "../state/shortcuts.ts";
import { Badge, Stacked } from "./RoomChrome.tsx";
import { inTabRow, useTabRow } from "../features/device/settings.ts";
import { useRoomView } from "../state/view.ts";
import { useHiddenHere } from "../features/modules/Gate.tsx";
import { moduleById, type ModuleId } from "../features/modules/registry.ts";
import { useShowSaid } from "../features/modules/ShowFocus.tsx";
import { fitTabs, GROUP_GAP, headerNamesOpen, keptOrder, moreLook, TAB_GAP, TAB_MIN, tabLook as pickLook, widthsFor, type TabFit, type TabLook, type TabWidths } from "./tabFit.ts";

/**
 * The side panel's tabs in one row (docs/design/design-v1-panel-tabs.md): the
 * registry's order, as many as fit (pages/tabFit.ts), then More, a tab
 * whose menu lists the rest under the phone list's groups. This device's
 * Tab row may leave panels out, which More then always holds
 * (docs/design/design-v1-qol.md 3, Q10). Nothing moves a tab by use: the row
 * depends only on the widths this device draws, the room it has and those
 * ticks. A panel opened from More, by its menu or from anywhere else, shows
 * its name on More, which is then the chosen tab, so the tab list always has
 * one and every rule that sends focus to "the chosen tab" finds More.
 *
 * Badges sit on each tab's corner, so a count never widens a tab. More
 * shows the sum of the counts of the panels it holds, and its menu shows
 * each one's.
 */

/** Tabs and More: the 44 px tab, with 6 px side padding so Token, Initiative, Chat and More fit 295 px with a wide font (3.4). */
const TAB_BOX: CSSProperties = {
  ...LOOKS.view.box,
  borderColor: "transparent",
  boxSizing: "border-box",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: TAB_GAP,
  minWidth: TAB_MIN,
  paddingBlock: 0,
  paddingInline: theme.space(1.5),
  fontFamily: theme.font.body,
  whiteSpace: "nowrap",
};

/**
 * What a tab wears: the look of a SwitchView's views (lib/kindLooks.ts
 * `view`), so the open panel has the text's own color and the accent line
 * under it, at the row's lower edge, and choosing never changes a width. The
 * bar's name wears it for the panel below (docs/design/design-v1-side-headers.md).
 * Spread it before a box of its own.
 */
export function tabLook(chosen: boolean): ReturnType<typeof wear> {
  return wear("view", chosen ? "chosen" : "rest");
}

/**
 * A tab, or More, that draws its icon over its name. Its sides are 2 px
 * narrower than a named tab's, so four tabs from two groups and More with
 * its longest name still share the side panel's row at its default width.
 */
const STACKED_BOX: CSSProperties = { paddingInline: theme.space(1) };

/**
 * Its pill, whose edge its focus ring lies along (`--rvtt-ring-offset`):
 * from the tab's top to 2 px over the open panel's line, so the ring goes
 * around the icon and the name under it, 30 px together, and touches
 * neither them nor the line. It takes half the gap on either side, which
 * keeps a long name such as Initiative clear of the ring too and costs the
 * row no width. Its corners are small, or they would cut across the first
 * and the last letter of such a name.
 */
const STACKED_PILL: CSSProperties & Record<"--rvtt-ring-offset", string> = { top: 0, bottom: theme.space(1.25), left: -TAB_GAP / 2, right: -TAB_GAP / 2, borderRadius: theme.radius.sm, "--rvtt-ring-offset": "-2px" };

/** Where its count stands: on the corner of the icon and the name, not on the ring's. */
const STACKED_CORNER: CSSProperties = { position: "absolute", top: theme.space(0.75), right: 0 };

/** A count on the corner of a tab, or of More. */
function CornerBadge(props: { stacked: boolean; count: number; label?: string; spoken?: boolean }) {
  const { stacked, ...count } = props;
  return stacked ? (
    <span style={STACKED_CORNER}>
      <Badge corner {...count} />
    </span>
  ) : (
    <Badge corner {...count} />
  );
}

/** A panel's icon before its name, 2 px more than the row's gap apart, as every tab and More draw it and the measuring row measures it. */
const NAMED_ICON: CSSProperties = { marginRight: theme.space(0.5) };

/** More's place among the row's stops for the tab keys. */
const MORE = "\u0000more";

/** A Show item's id in More's menu, before the part's id: no panel's id begins so. */
const SHOW_ITEM = "show:";

/** A hidden part's sign: its panel's icon, as its tab wears it once the part is back. */
function partIcon(id: ModuleId): IconName {
  return panelById(moduleById(id).claims.find((c) => c.kind === "panel")?.id ?? null)?.icon ?? "device";
}

/** "Two panels" in More's menu, an id no panel has. */
const SPLIT_ITEM = "\u0000split";

/**
 * The bottom panel's mark on its tab (docs/design/design-v1-split-panel.md 6): a
 * 2 px line where the open panel's stands, inside the tab's fixed box, so
 * the fit reads nothing new. It is in the quiet color of the tab's words,
 * since the accent one says which panel this row shows. A border, unlike a
 * shadow, stays in forced colors.
 */
const BELOW_MARK: CSSProperties = {
  position: "absolute",
  left: 0,
  right: 0,
  bottom: 0,
  height: 0,
  borderBottom: `${theme.line.strong}px solid ${theme.color.textMuted}`,
  pointerEvents: "none",
};

type Layout = { fit: TabFit; widths: TabWidths; look: TabLook };

function sameLayout(a: Layout | null, b: Layout | null): boolean {
  if (a === null || b === null) return a === b;
  const near = (x: number, y: number) => Math.abs(x - y) < 0.5;
  return (
    a.look === b.look &&
    a.fit.count === b.fit.count &&
    a.widths.kept === b.widths.kept &&
    near(a.fit.moreRoom, b.fit.moreRoom) &&
    near(a.widths.room, b.widths.room) &&
    a.widths.tabs.length === b.widths.tabs.length &&
    a.widths.tabs.every((t, i) => near(t.more, b.widths.tabs[i]!.more) && near(t.moreStacked, b.widths.tabs[i]!.moreStacked))
  );
}

/** The side panel's box inside its border and padding, which hold the safe areas, in its own px. More's menu and the split's "Panel below" keep inside it. */
export function innerBox(el: HTMLElement, zoom: number): Rect {
  const r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  const px = (v: string) => Number.parseFloat(v) || 0;
  return {
    left: r.left / zoom + px(cs.borderLeftWidth) + px(cs.paddingLeft),
    top: r.top / zoom + px(cs.borderTopWidth) + px(cs.paddingTop),
    right: r.right / zoom - px(cs.borderRightWidth) - px(cs.paddingRight),
    bottom: r.bottom / zoom - px(cs.borderBottomWidth) - px(cs.paddingBottom),
  };
}

export function SideTabs(props: {
  hidden: boolean;
  zoom: number;
  tabs: PanelDef[];
  tab: string;
  badges: Record<string, number>;
  /** What a panel's count says to a screen reader where it is not "N unread", such as the DM panel's "1 upload waiting". */
  badgeLabels: Record<string, string>;
  /** A DM's menu groups its panels under In play, Run the table and Prepare, as the phone's list does. */
  grouped: boolean;
  onTab(id: string): void;
  onHide(): void;
  /** Reset width, just before Hide panels, while the side panel is wider than its default (pages/PanelEdge.tsx), else left out. */
  onResetWidth?: () => void;
  /**
   * Two panels (docs/design/design-v1-split-panel.md 6): whether the split is on,
   * whether the side panel holds two, and the bottom panel while it shows,
   * whose tab or More item carries its mark and swaps the two when pressed.
   */
  split: { on: boolean; fits: boolean | null; below: string | null; onToggle(): void };
  /**
   * The chosen panel's full name while More holds it and cuts its name, on
   * a touch pointer (3.8), else null, for the side panel to name above the top panel, where it takes
   * room from that panel alone and never from the split.
   */
  onCutTitle(title: string | null): void;
  /** The chosen tab, More while the open panel is in it. */
  tabRef: RefObject<HTMLButtonElement | null>;
  /**
   * Called before paint once a new fit's tabs are drawn. The fit commits in
   * this component alone, so Room's request to focus the chosen tab, made
   * while there were no tabs to focus, is answered here.
   */
  onTabsDrawn(): void;
  tabId(id: string): string;
  panelId: string;
}) {
  const { tab, tabRef } = props;
  // The panels this device lets stand in the row come first, in the registry's order, and the fit holds only those (tabFit.ts kept).
  const role = useRoomView((s) => s.you?.role ?? "player");
  const asRow = useTabRow();
  const { ordered: tabs, kept } = keptOrder(tabOrder(props.tabs, role), new Set(props.tabs.flatMap((p) => (inTabRow(asRow, role, p) ? [] : [p.id]))));
  // The panels of parts hidden on this device, whose way back More holds (docs/design/design-v1-features.md 6, D-261127-313).
  const hiddenPanels = useHiddenHere("panels");
  const said = useShowSaid();
  const listRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement | null>(null);
  const describedId = useId();
  const belowDescribedId = useId();
  const below = props.split.below;
  const [layout, setLayout] = useState<Layout | null>(null);
  const latest = useRef({ tabs, kept, zoom: props.zoom, grouped: props.grouped });
  latest.current = { tabs, kept, zoom: props.zoom, grouped: props.grouped };
  /** A focused tab went into More with the last fit, so focus moves to More once it is drawn. */
  const focusMore = useRef(false);

  const menu = usePopover({ kind: "menu", fallbackFocus: () => tabRef.current });
  const hideKey = useKeyHint("sidePanel");

  /*
   * Measures and fits. Widths come from bounding boxes in the same zoomed
   * side panel, divided by its zoom, so the gaps and the cap, in its own
   * px, apply at any interface size. The tab list's width never depends on
   * what it holds (flex: 1 1 auto, min-width: 0), so the fit never reads
   * anything it changes.
   */
  const refit = useCallback(() => {
    const list = listRef.current;
    const row = measureRef.current;
    const { tabs: panels, kept: keptNow, zoom, grouped } = latest.current;
    let next: Layout | null = null;
    if (list && row) {
      const width = (el: Element | null) => (el ? el.getBoundingClientRect().width / zoom : 0);
      const all = (mark: string) => [...row.querySelectorAll(`[${mark}]`)].map(width);
      const rest = all("data-rest");
      const named = all("data-named");
      const stacked = all("data-stacked");
      const more = all("data-more");
      const moreStacked = all("data-more-stacked");
      const moreRest = width(row.querySelector("[data-more-rest]"));
      const room = width(list);
      const tabsOf = (at: number[]) => panels.map((p, i) => ({ rest: at[i] ?? 0, stacked: stacked[i] ?? 0, more: more[i] ?? 0, moreStacked: moreStacked[i] ?? 0, group: tabGroup(p, grouped) }));
      // Each panel's icon before its name where the row then holds as many tabs as the names alone, else over it (docs/design/design-v1-icons-2.md 3.1).
      const withNames: TabWidths = { tabs: tabsOf(named), moreRest, room, kept: keptNow };
      const look = pickLook({ tabs: tabsOf(rest), moreRest, room, kept: keptNow }, withNames);
      const widths = look ? widthsFor(look, withNames) : withNames;
      const fit = look ? fitTabs(widths) : null;
      next = fit && look ? { fit, widths, look } : null;
    }
    setLayout((was) => {
      if (sameLayout(was, next)) return was;
      const active = document.activeElement;
      const at = active instanceof HTMLElement && list?.contains(active) ? Number(active.dataset.index ?? "-1") : -1;
      if (next && at >= next.fit.count) focusMore.current = true;
      return next;
    });
  }, []);

  // Before the first paint, as the side panel shows and when the role's panels change: until then it draws no tabs.
  const panelsKey = `${tabs.map((p) => p.id).join(" ")}|${kept}`;
  useLayoutEffect(refit, [refit, props.hidden, panelsKey, props.zoom]);

  // A resize, a rotation that changes the safe area, a new interface size, or a font that changes size. Committed at once, so no frame paints the old fit.
  useEffect(() => {
    const observer = new ResizeObserver(() => flushSync(refit));
    if (listRef.current) observer.observe(listRef.current);
    const inner = measureRef.current?.firstElementChild;
    if (inner) observer.observe(inner);
    return () => observer.disconnect();
  }, [refit]);

  const fit = layout?.fit ?? null;
  // Never past the kept panels, also for the one render between a tick and the fit it starts.
  const count = fit ? Math.min(fit.count, kept) : 0;
  const row = fit ? tabs.slice(0, count) : [];
  // More's menu lists its panels in the registry's order under its groups, the ones left out among them.
  const held = fit ? props.tabs.filter((p) => !row.includes(p)) : [];
  const chosenHeld = held.find((p) => p.id === tab);
  const stops = [...row.map((p) => p.id), ...(fit ? [MORE] : [])];
  const stop = chosenHeld ? MORE : row.some((p) => p.id === tab) ? tab : stops[0];

  // The menu closes when the row has no fit, as the side panel hides. A new fit leaves it open: a badge landing or a late font refits the row under a viewer who has just opened More, and closing then took the item they were about to press. The popover follows More as it moves.
  const lastFit = useRef<TabFit | null>(null);
  useLayoutEffect(() => {
    const was = lastFit.current;
    lastFit.current = fit;
    if (was && !fit) menu.close("state");
    if (focusMore.current) {
      focusMore.current = false;
      moreRef.current?.focus({ preventScroll: true });
    }
  });

  // The chosen tab is More while the open panel is in it, for Room's focus after Details, Panels and the turn strip, and Back's fallback.
  useLayoutEffect(() => {
    if (chosenHeld && moreRef.current) tabRef.current = moreRef.current;
  });
  const onTabsDrawn = useRef(props.onTabsDrawn);
  onTabsDrawn.current = props.onTabsDrawn;
  useLayoutEffect(() => {
    if (layout) onTabsDrawn.current();
  }, [layout]);

  const anchorRef = menu.anchorProps.ref;
  const moreRefs = useCallback(
    (el: HTMLButtonElement | null) => {
      // More leaves the row as the side panel hides: a chosen tab it stood for is gone with it, so Room waits for the next.
      if (el === null && tabRef.current !== null && tabRef.current === moreRef.current) tabRef.current = null;
      moreRef.current = el;
      anchorRef(el);
    },
    [anchorRef, tabRef],
  );

  /*
   * The ARIA tab pattern over the row and More: one Tab stop, the chosen
   * tab. Left, Right, Home and End move along the row and choose as focus
   * reaches a tab. More takes focus and chooses nothing, so the keys never
   * open a menu or a panel that was only passed over. Its own keys are a
   * menu button's (components/Popover.tsx), and they mark what they use.
   * The map's arrow shortcuts stand aside on a tab list and in a menu
   * (state/shortcuts.ts ownsNavigationKeys).
   */
  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const at = stops.indexOf((e.target as HTMLElement).dataset.stop ?? "");
    const index = at === -1 ? null : tabKeyIndex(e.key, at, stops.length);
    const next = index === null ? undefined : stops[index];
    if (next === undefined) return;
    e.preventDefault();
    if (next === MORE) {
      moreRef.current?.focus();
      return;
    }
    // The bottom panel's tab takes focus and chooses nothing, as More does, so passing over it never changes the panes.
    if (next !== below) props.onTab(next);
    document.getElementById(props.tabId(next))?.focus();
  };

  const heldCount = held.reduce((sum, p) => sum + (props.badges[p.id] ?? 0), 0);
  // A count with a label of its own is said by it, as the phone's Panels button says "2 unread, 1 upload waiting".
  const heldUnread = held.reduce((sum, p) => sum + (props.badgeLabels[p.id] ? 0 : (props.badges[p.id] ?? 0)), 0);
  const heldLabels = held.flatMap((p) => {
    const label = props.badgeLabels[p.id];
    return label && (props.badges[p.id] ?? 0) > 0 ? [label] : [];
  });
  const description = [chosenHeld ? "More panels" : null, heldUnread > 0 ? `${heldUnread} unread` : null, ...heldLabels].filter((s) => s !== null).join(", ");
  // "Two panels" heads the menu, then a line, then the panels (docs/design/design-v1-split-panel.md 4.1, 6).
  const split = props.split;
  const tooShort = split.fits === false;
  const splitItem: MenuItem = {
    id: SPLIT_ITEM,
    title: "Two panels",
    kind: "checkbox",
    checked: split.on,
    glyph: <Icon name="splitPanel" size="sm" />,
    ...(split.on
      ? tooShort
        ? { description: "Too short for two now. They come back when the side panel is taller." }
        : null
      : tooShort
        ? { disabled: true, note: "too short", description: "The side panel is too short for two panels." }
        : null),
  };
  const sections: MenuSection[] = [
    { key: "split", items: [splitItem] },
    ...panelSections(held, props.grouped).map((s, i) => ({
      key: s.key,
      ...(s.label ? { heading: s.label } : null),
      separator: s.line || i === 0,
      items: s.panels.map((p) => {
        const n = props.badges[p.id] ?? 0;
        return {
          id: p.id,
          title: p.title,
          glyph: <Icon name={p.icon} size="sm" />,
          checked: p.id === tab,
          ...(p.id === below ? { note: "below", description: "Shown below" } : null),
          ...(n > 0 ? { badge: <Badge count={n} label={props.badgeLabels[p.id]} /> } : null),
        };
      }),
    })),
    // The ways back last, under the line's own words, each turning its part on with what it needs.
    ...(hiddenPanels.length > 0 ? [{ key: "hidden", heading: "Hidden on this device", separator: true, items: hiddenPanels.map((p): MenuItem => ({ id: `${SHOW_ITEM}${p.id}`, title: p.label, kind: "action", glyph: <Icon name={partIcon(p.id)} size="sm" /> })) }] : []),
  ];
  const pick = (id: string) => {
    const part = hiddenPanels.find((p) => `${SHOW_ITEM}${p.id}` === id);
    if (part) {
      part.show();
      said(part.name);
      return;
    }
    if (id === SPLIT_ITEM) split.onToggle();
    else props.onTab(id);
  };
  const chosenIndex = tabs.findIndex((p) => p.id === tab);
  // How More draws the open panel it holds: its name beside its icon, under it where that would be cut, or cut there.
  const heldLook = layout !== null && chosenHeld !== undefined ? moreLook(layout.fit, layout.widths, chosenIndex) : null;
  const moreStacks = heldLook === "stacked" || heldLook === "cut";
  const moreCut = heldLook === "cut";
  // Beside tabs that stack, More's count and ring stand as high as theirs.
  const morePilled = moreStacks || layout?.look === "stacked";
  const { style: moreWorn, ...moreMarks } = tabLook(chosenHeld !== undefined);
  // On a touch pointer the side panel names a panel whose name More cuts above the panel (docs/design/design-v1-panel-tabs.md 3.8 as docs/design/design-v1-icons-2.md 3.1 amends it). A computer shows the name on hover and focus instead and keeps the panel's height.
  const cutTitle = chosenHeld !== undefined && headerNamesOpen(heldLook, isCoarsePointer()) ? chosenHeld.title : null;
  // More with a cut name shows the whole one on hover, keyboard focus and a long press (docs/design/design-v1-icons-2.md 6).
  const moreTip = useTooltip(chosenHeld?.title ?? "More panels");
  // Before paint, so the name and the panel under it draw in one frame.
  const onCutTitle = useRef(props.onCutTitle);
  onCutTitle.current = props.onCutTitle;
  useLayoutEffect(() => onCutTitle.current(cutTitle), [cutTitle]);

  return (
    <>
      {/* The tab list, More's menu right after it in the page, so Tab from the menu goes on to Hide panels, and Hide panels outside the list. */}
      <div style={{ position: "relative", ...headerRow(true) }}>
        <div ref={listRef} role="tablist" aria-label="Panels" onKeyDown={onTabKey} style={{ flex: "1 1 auto", minWidth: 0, display: "flex", alignItems: "center", gap: TAB_GAP }}>
          {row.map((p, i) => {
            const chosen = p.id === tab;
            const marked = p.id === below;
            const before = row[i - 1];
            const opensGroup = before !== undefined && tabGroup(before, props.grouped) !== tabGroup(p, props.grouped);
            return (
              <PanelTab
                key={p.id}
                panel={p}
                stacked={layout?.look === "stacked"}
                tabRef={chosen ? tabRef : undefined}
                id={props.tabId(p.id)}
                chosen={chosen}
                controls={chosen ? props.panelId : undefined}
                describedBy={marked ? belowDescribedId : undefined}
                stop={p.id === stop}
                index={i}
                onClick={() => props.onTab(p.id)}
                groupStart={opensGroup}
                style={{ marginLeft: opensGroup ? GROUP_GAP - TAB_GAP : 0 }}
              >
                <Pill look={layout?.look === "stacked" ? STACKED_PILL : null}>
                  <CornerBadge stacked={layout?.look === "stacked"} count={props.badges[p.id] ?? 0} label={props.badgeLabels[p.id]} />
                </Pill>
                {marked ? <span aria-hidden data-below-mark="" style={BELOW_MARK} /> : null}
              </PanelTab>
            );
          })}
          {fit ? (
            <button
              ref={moreRefs}
              // While it names the open panel it labels the tab panel, as that panel's tab would.
              id={chosenHeld ? props.tabId(chosenHeld.id) : props.tabId("more")}
              type="button"
              role="tab"
              aria-selected={chosenHeld !== undefined}
              aria-haspopup="menu"
              aria-expanded={menu.open}
              aria-controls={menu.open ? menu.contentId : chosenHeld ? props.panelId : undefined}
              tabIndex={stop === MORE ? 0 : -1}
              data-active={chosenHeld !== undefined}
              data-stop={MORE}
              {...PILL_FOCUS}
              {...moreMarks}
              {...(moreCut ? moreTip.anchor({ "aria-describedby": description ? describedId : undefined }) : { "aria-describedby": description ? describedId : undefined })}
              onClick={menu.onAnchorClick}
              onKeyDown={menu.onAnchorKeyDown}
              style={{ ...moreWorn, ...TAB_BOX, ...PILL_HOST, flex: "0 1 auto", maxWidth: fit.moreRoom, ...(moreStacks ? STACKED_BOX : null) }}
            >
              {/* The held panel's icon before its name, or over it where that would be cut. Past that the name ends in an ellipsis, its tooltip holds it, and the side panel names the panel above it on touch (3.8). */}
              {chosenHeld && moreStacks ? (
                <Stacked icon={<Icon name={chosenHeld.icon} size="sm" />} text={chosenHeld.title} cut />
              ) : (
                <>
                  {chosenHeld ? <Icon name={chosenHeld.icon} size="sm" style={NAMED_ICON} /> : null}
                  <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>
                    {chosenHeld ? (
                      chosenHeld.title
                    ) : (
                      <>
                        More<span style={VISUALLY_HIDDEN}> panels</span>
                      </>
                    )}
                  </span>
                </>
              )}
              {/* The icon set has one chevron for down and up, turned while the menu is open. */}
              <Icon name="chevronDown" size="sm" style={menu.open ? { transform: "rotate(180deg)" } : undefined} />
              <Pill look={morePilled ? STACKED_PILL : null}>
                <CornerBadge stacked={morePilled} count={heldCount} spoken={false} />
              </Pill>
            </button>
          ) : null}
        </div>
        {moreCut ? moreTip.tip : null}
        <Popover handle={menu} side="below" bound={() => innerBox(listRef.current?.closest("aside") ?? document.body, latest.current.zoom)}>
          <Menu label="More panels" sections={sections} onPick={pick} data={{ "data-tabs-menu": "" }} />
        </Popover>
        {/* Puts the side panel back to its default width. The row's fit measures the list's room, so a tab goes into More for it where it must. */}
        {props.onResetWidth ? (
          <Act icon="foldWidth" alone="bare" onClick={props.onResetWidth}>
            Reset width
          </Act>
        ) : null}
        {/* SheetHeader.tsx HideButton's look, with S in its tooltip. */}
        <Act icon="collapsePanel" alone="bare" title={hideKey ? withKey("Hide panels", hideKey) : undefined} aria-keyshortcuts={hideKey?.aria} onClick={props.onHide}>
          Hide panels
        </Act>
        {/* More's description, outside it so it is no part of its name or its text, and hidden, as only a screen reader reads it. */}
        {description ? (
          <span id={describedId} hidden>
            {description}
          </span>
        ) : null}
        <span id={belowDescribedId} hidden>
          Shown below
        </span>
        {/* Every title in the tab look and in More's, measured where they draw: hidden spans with no role, taking no room. */}
        <div ref={measureRef} aria-hidden style={{ position: "absolute", left: 0, top: 0, width: 0, height: 0, overflow: "hidden", visibility: "hidden", pointerEvents: "none" }}>
          <div style={{ display: "flex", width: "max-content" }}>
            {tabs.map((p) => (
              <span key={`rest-${p.id}`} data-rest="" style={{ ...TAB_BOX, flex: "none" }}>
                {p.title}
              </span>
            ))}
            {tabs.map((p) => (
              <span key={`named-${p.id}`} data-named="" style={{ ...TAB_BOX, flex: "none" }}>
                <Icon name={p.icon} size="sm" style={NAMED_ICON} />
                {p.title}
              </span>
            ))}
            {tabs.map((p) => (
              <span key={`stacked-${p.id}`} data-stacked="" style={{ ...TAB_BOX, ...STACKED_BOX, flex: "none" }}>
                <Stacked icon={<Icon name={p.icon} size="sm" />} text={p.title} />
              </span>
            ))}
            {tabs.map((p) => (
              <span key={`more-${p.id}`} data-more="" style={{ ...TAB_BOX, flex: "none" }}>
                <Icon name={p.icon} size="sm" style={NAMED_ICON} />
                <span>{p.title}</span>
                <Icon name="chevronDown" size="sm" />
              </span>
            ))}
            {tabs.map((p) => (
              <span key={`more-stacked-${p.id}`} data-more-stacked="" style={{ ...TAB_BOX, ...STACKED_BOX, flex: "none" }}>
                <Stacked icon={<Icon name={p.icon} size="sm" />} text={p.title} />
                <Icon name="chevronDown" size="sm" />
              </span>
            ))}
            <span data-more-rest="" style={{ ...TAB_BOX, flex: "none" }}>
              <span>More</span>
              <Icon name="chevronDown" size="sm" />
            </span>
          </div>
        </div>
      </div>
    </>
  );
}

/**
 * One panel's tab: its icon before its name, or over it where the row is
 * too narrow for that (docs/design/design-v1-icons-2.md 3.1). Its name is its
 * title as drawn, never an `aria-label`, so the badge's hidden words stay in
 * it ("Chat 2 unread", docs/design/design-v1-panel-tabs.md 3.5), and it needs no
 * tooltip. Either way the box is the measured one, so the fit holds what it
 * drew.
 */
export function PanelTab(props: {
  panel: PanelDef;
  stacked: boolean;
  tabRef: RefObject<HTMLButtonElement | null> | undefined;
  id: string;
  chosen: boolean;
  controls: string | undefined;
  describedBy: string | undefined;
  stop: boolean;
  index: number;
  onClick(): void;
  /** The tab opens a new group in the row, after the group gap, which the alignment sweep's gap check reads (e2e/helpers/alignment.ts). */
  groupStart?: boolean;
  style: CSSProperties;
  children: ReactNode;
}) {
  const { panel, stacked } = props;
  const icon = <Icon name={panel.icon} size="sm" style={stacked ? undefined : NAMED_ICON} />;
  const { style: worn, ...marks } = tabLook(props.chosen);
  return (
    <button
      ref={props.tabRef}
      id={props.id}
      type="button"
      role="tab"
      aria-selected={props.chosen}
      aria-controls={props.controls}
      aria-describedby={props.describedBy}
      tabIndex={props.stop ? 0 : -1}
      data-active={props.chosen}
      data-stop={panel.id}
      data-index={props.index}
      {...(props.groupStart ? { "data-group-start": "" } : null)}
      {...PILL_FOCUS}
      {...marks}
      onClick={props.onClick}
      style={{ ...worn, ...TAB_BOX, ...PILL_HOST, flex: "none", ...(stacked ? STACKED_BOX : null), ...props.style }}
    >
      {stacked ? (
        <Stacked icon={icon} text={panel.title} />
      ) : (
        <>
          {icon}
          {panel.title}
        </>
      )}
      {props.children}
    </button>
  );
}
