import { pointerWords } from "../lib/pointerWords.ts";
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode, type Ref, type RefObject } from "react";
import { flushSync } from "react-dom";
import { barDockSlot, EDGE } from "../canvas/barDock.ts";
import { LoadBoundary } from "../components/LoadBoundary.tsx";
import { addsWords, useTooltip } from "../components/Tooltip.tsx";
import { ScrollStrip } from "../components/ScrollStrip.tsx";
import { chromeZoom, smallUi } from "../features/device/layout.ts";
import { uiScale as uiScaleNow } from "../features/device/settings.ts";
import { TOOLS, type ToolDef } from "../features/tools.ts";
import { HIDDEN_TOOLS_BUTTON, SETUP_BUTTON, SETUP_TOOLS, toolbarButtons, type HiddenToolCounts } from "../features/toolbarOrder.ts";
import { Icon } from "../components/Icon.tsx";
import { Menu, type MenuItem, type MenuSection } from "../components/Menu.tsx";
import { Popover, usePopover, type PopoverHandle } from "../components/Popover.tsx";
import { type HiddenPart } from "../features/modules/Gate.tsx";
import { partMark } from "../features/modules/gate.ts";
import { moduleById, MODULES, type ModuleId } from "../features/modules/registry.ts";
import { useShowSaid } from "../features/modules/ShowFocus.tsx";
import { theme } from "../lib/theme.ts";
import { RoomLoadNotice } from "../panels/Panels.tsx";
import { useScoped } from "../state/scope.ts";
import { useKeyHint, useKeyHints, withKey, type KeyHint } from "../state/shortcuts.ts";
import {
  FLOAT_MAX,
  inToolbarRow,
  PAIR_SECOND,
  POPOVER_MIN,
  TOOL_BUTTON_ICON,
  TOOL_BUTTON_NAMED,
  TOOL_GAP,
  toolbarButtonFor,
  toolPopoverFrame,
  type Arrangement,
  type OptionsPlace,
} from "./optionsLayout.ts";
import { OptionsFrameContext, type OptionsFrame } from "../features/measure/controls.tsx";
import type { Rect } from "../components/popoverPlace.ts";
import { Badge, Stacked } from "./RoomChrome.tsx";
import { toolEdge, toolGround, toolOnBoard } from "./onBoard.ts";

const { toolbar: TOOLBAR } = theme.layout;

/** A tool's icon in the toolbar, a little larger than a button's 20 px, as the tools' own shapes are drawn. */
const TOOL_ICON_PX = 22;

function ToolIcon(props: { tool: ToolDef }) {
  const { icon } = props.tool;
  if ("glyph" in icon) return <span aria-hidden style={{ fontSize: theme.font.heading, fontWeight: theme.weight.bold, lineHeight: 1 }}>{icon.glyph}</span>;
  if ("icon" in icon) return <Icon name={icon.icon} size={TOOL_ICON_PX} />;
  return (
    <svg aria-hidden viewBox={`0 0 ${icon.box ?? 24} ${icon.box ?? 24}`} width={TOOL_ICON_PX} height={TOOL_ICON_PX} style={{ display: "block" }}>
      <path d={icon.path} fill="currentColor" />
    </svg>
  );
}

/** What the options' popovers read as they open and when the layout moves, kept current by RoomPage (7.3). */
type PopoverInputs = { mapWidth: number; height: number; safe: { top: number; right: number; bottom: number; left: number }; sideShown: boolean; top: number; lasting: number | null };

/**
 * The active tool's options (docs/design/design-v1-tool-options.md 4, 6 and
 * 10.1): one row of controls and the line above it, in one element,
 * `role="toolbar"` named "<tool> options", before the toolbar in the
 * page's order, so Tab meets the options before the tools, and never
 * remounted by a rotation or a change of arrangement, so a draft, a
 * half-typed field and focus survive turning the phone.
 *
 * Stacked, on a phone, it spans the map on the toolbar: 44 px controls,
 * 4 px padding and a 1 px top edge, 53 px in all. Floating, from 900 px
 * up, it stands 8 px right of the left safe area and 6 px above the
 * toolbar, as wide as its controls up to 640 px. It gives the strip inside
 * (features/measure/controls.tsx OptionsStrip) the room its row may use,
 * where its line floats, and where its popovers stand, and it rises to
 * `theme.z.popover` while one is open, and where it would stand above the
 * last lasting notice's foot, over that notice (7.6, 8).
 */
export function ToolOptions(props: {
  ref?: Ref<HTMLDivElement>;
  id: string;
  tool: ToolDef;
  role: "dm" | "player";
  zoom: number;
  place: OptionsPlace;
  /** Where the element stands in the toolbar's row, in from the map's safe edges (pages/optionsLayout.ts mergedEdges). */
  edges: { left: number; right: number };
  wide: boolean;
  mapWidth: number;
  /** The most of the map the line may take as it wraps, in layout px. */
  lineRoom: number;
  safe: { top: number; right: number; bottom: number; left: number };
  overNotice: boolean;
  /** The options are tucked (5.4): the row hides, and the line too unless a task is under way. */
  tucked: boolean;
  /** Setup or Tools stands where the line floats, or the top bars do, where the map is shorter than the line, or a lasting notice. */
  covered: boolean;
  onShow(): void;
  popover: RefObject<PopoverInputs>;
  toolbar: RefObject<HTMLElement | null>;
  /** How much of the layout's foot the on-screen keyboard hides, in the options' own px, or null with none: each arrangement stands on it as it stands on the toolbar or the screen's foot. */
  keyboard: number | null;
}) {
  const Options = props.tool.Options;
  const own = useRef<HTMLDivElement | null>(null);
  const { ref: outer } = props;
  const ref = useCallback(
    (el: HTMLDivElement | null) => {
      own.current = el;
      if (typeof outer === "function") return outer(el);
      if (outer) outer.current = el;
      return undefined;
    },
    [outer],
  );
  const [raised, setRaised] = useState(false);
  // A roll card at a narrow screen's foot stands over these popovers (7.6), so it folds while one is open (features/rolls/PlayerRolls.tsx).
  const dockStore = useScoped(barDockSlot);
  useLayoutEffect(() => {
    if (dockStore.getState().toolPopover !== raised) dockStore.setState({ toolPopover: raised });
  }, [dockStore, raised]);
  useLayoutEffect(() => () => dockStore.setState({ toolPopover: false }), [dockStore]);
  const [description, setDescription] = useState<string | null>(null);
  // A state with no row (6.6) draws only its line, 6 px above the toolbar, in every arrangement. Stacked, the map keeps its 53 px inset, so nothing moves, but no empty band is drawn there (LP7-CHROME-4, docs/design/design-v1-dice-ui.md 3.1).
  const [rowless, setRowless] = useState(false);
  const descriptionId = useId();
  const { arrangement, room } = props.place;
  const inRow = inToolbarRow(arrangement);
  const boxless = props.tucked || rowless;
  // On a computer the toolbar has no fill, so a row in its row takes the floating row's box (4.2), 3 px in from the toolbar's edges.
  const boxed = inRow && props.wide;
  const lineMax = props.mapWidth - props.safe.left - props.safe.right - 2 * theme.space(2);
  const lift = boxed ? (TOOLBAR - theme.layout.options.row - theme.line.border) / 2 : 0;
  const line =
    arrangement === "floating" && !boxless
      ? { left: -theme.line.border, maxWidth: lineMax, maxHeight: props.lineRoom, lift: 0 }
      : inRow && !boxless
        ? // 6 px above the toolbar, from the left safe area plus 8 px (4.2).
          { left: theme.space(2) - props.edges.left - theme.line.border, maxWidth: lineMax, maxHeight: props.lineRoom, lift }
        : { left: props.safe.left + theme.space(2), maxWidth: lineMax, maxHeight: props.lineRoom, lift: 0 };
  const popoverInputs = props.popover;
  const { toolbar, onShow, tucked, covered } = props;
  const lifted = props.keyboard !== null;
  const frame = useMemo<OptionsFrame>(() => {
    const popover = () => {
      const p = popoverInputs.current;
      return toolPopoverFrame({ mapWidth: p.mapWidth, height: p.height, safe: { ...p.safe, right: p.sideShown ? 0 : p.safe.right }, top: p.top, lasting: p.lasting });
    };
    return {
      room,
      arrangement,
      popover: {
        bound: () => popover().bound,
        rise: () => popover().rise,
        // 6 px above the row's top, or the toolbar's in its row, whatever the control's place inside them (7.3).
        gap: (anchor: Rect) => {
          // Lifted onto the keyboard, the row in the toolbar's row has left the toolbar under it.
          const edge = inRow && !lifted ? toolbar.current : own.current;
          if (!edge) return theme.layout.popover.gap;
          return anchor.top - edge.getBoundingClientRect().top / uiScaleNow() + theme.layout.popover.gap;
        },
      },
      line,
      tucked,
      covered,
      show: onShow,
      raise: setRaised,
      task: () => {},
      rowless: setRowless,
      describe: setDescription,
      toolButton: () => toolbar.current?.querySelector<HTMLElement>('button[data-active="true"]') ?? null,
    };
    // `line` is rebuilt each render from these numbers.
  }, [room, arrangement, inRow, lifted, line.left, line.maxWidth, line.maxHeight, line.lift, popoverInputs, toolbar, tucked, covered, onShow]);
  if (!Options) return null;
  // With the keyboard up, each arrangement's foot stands on it as far up as it stands on the toolbar or the screen's foot now.
  const onKeys = (normal: string, above: number) => (props.keyboard === null ? normal : `max(${normal}, ${props.keyboard + above}px)`);
  const place: CSSProperties = boxless
    ? // Tucked, or with no row, the options take no height: only the line, or the "options hidden" pill, stands above the toolbar (5.4, 6.6).
      { left: 0, right: 0, bottom: onKeys(`calc(${theme.safe.bottom} + ${TOOLBAR}px)`, 0), height: 0, background: "transparent" }
    : arrangement === "floating"
      ? {
          left: `calc(${theme.safe.left} + ${theme.space(2)}px)`,
          right: "auto",
          bottom: onKeys(`calc(${theme.safe.bottom} + ${TOOLBAR + theme.layout.popover.gap}px)`, theme.layout.popover.gap),
          maxWidth: FLOAT_MAX,
          padding: `${theme.space(1)}px ${theme.space(2)}px`,
          border: `${theme.line.border}px solid ${theme.color.border}`,
          borderRadius: theme.radius.md,
        }
      : boxed
        ? {
            left: `calc(${theme.safe.left} + ${props.edges.left}px)`,
            // Its own padding and border at the right take the 8 px before Panels, so its controls keep the room.
            right: `calc(${theme.safe.mapRight} + ${props.edges.right - theme.space(2) - theme.line.border}px)`,
            bottom: onKeys(`calc(${theme.safe.bottom} + ${lift}px)`, lift),
            padding: `${theme.space(1)}px ${theme.space(2)}px`,
            border: `${theme.line.border}px solid ${theme.color.border}`,
            borderRadius: theme.radius.md,
          }
        : inRow
          ? {
              // In the toolbar's row, over its backdrop, from 6 px after the last tool, its 1 px divider and 8 px padding before its first control.
              left: `calc(${theme.safe.left} + ${props.edges.left}px)`,
              right: `calc(${theme.safe.mapRight} + ${props.edges.right}px)`,
              bottom: onKeys(theme.safe.bottom, 0),
              height: TOOLBAR,
              paddingLeft: theme.space(2),
              borderLeft: `${theme.line.border}px solid ${theme.color.border}`,
              // Over the keyboard the toolbar's fill stays under it, so the row takes that fill itself.
              background: lifted ? theme.color.overlay : "transparent",
            }
          : {
              left: 0,
              right: 0,
              bottom: onKeys(`calc(${theme.safe.bottom} + ${TOOLBAR}px)`, 0),
              minHeight: theme.layout.options.row,
              padding: `${theme.space(1)}px calc(${theme.safe.mapRight} + ${theme.space(2)}px) ${theme.space(1)}px calc(${theme.safe.left} + ${theme.space(2)}px)`,
              borderTop: `${theme.line.border}px solid ${theme.color.border}`,
            };
  return (
    <div
      ref={ref}
      id={props.id}
      role="toolbar"
      aria-label={`${props.tool.label} options`}
      aria-describedby={description ? descriptionId : undefined}
      data-rvtt-arrangement={arrangement}
      data-rvtt-tool={props.tool.id}
      data-rvtt-tucked={tucked ? "" : undefined}
      {...smallUi(props.zoom)}
      style={{
        ...chromeZoom(props.zoom),
        position: "absolute",
        zIndex: raised || props.overNotice ? theme.z.popover : theme.z.options,
        boxSizing: "border-box",
        display: "flex",
        alignItems: "center",
        background: theme.color.overlay,
        ...place,
      }}
    >
      <OptionsFrameContext.Provider value={frame}>
        <LoadBoundary key={props.tool.id} fallback={(f) => <RoomLoadNotice {...f} subject="These options" verb="load" compact reopen={{ tool: props.tool.id }} />}>
          <Options role={props.role} />
        </LoadBoundary>
      </OptionsFrameContext.Provider>
      {description ? (
        <span id={descriptionId} hidden>
          {description}
        </span>
      ) : null}
    </div>
  );
}

/**
 * The phone toolbar's fill and top edge, drawn under the tool's options
 * rather than by the toolbar itself (docs/design/design-v1-tool-options.md 10.1),
 * so a row standing in the toolbar's own row is never painted under it.
 * It takes the taps between the toolbar's buttons, as the toolbar did, so
 * none reaches the map.
 */
export function ToolbarBackdrop(props: { zoom: number }) {
  return (
    <div
      aria-hidden
      data-rvtt-backdrop=""
      style={{
        ...chromeZoom(props.zoom),
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: theme.z.options - 1,
        height: `calc(${theme.safe.bottom} + ${TOOLBAR}px)`,
        boxSizing: "border-box",
        background: theme.color.overlay,
        borderTop: `${theme.line.border}px solid ${theme.color.border}`,
      }}
    />
  );
}

/** The descriptions a toolbar button carries for tuck and its menus (docs/design/design-v1-tool-options.md 11). */
const TOOLBAR_LINES = {
  shown: "Press again to hide its options.",
  hidden: "Its options are hidden. Press again to show them.",
  menuTucked: "Its options are hidden. Pick it again in the menu to show them.",
  again: "In use. Tap again for all tools.",
  pairIdle: "Tap it, then again for all tools.",
  tileShown: "Pick again to hide its options.",
  tileHidden: "Its options are hidden. Pick again to show them.",
} as const;

/**
 * The toolbar (docs/design/design-v1-tool-options.md 5): the role's tools, and
 * Panels at its right end on a phone.
 *
 * - On a phone, the DM's setup tools stand behind Setup, a menu of tiles,
 *   so seven buttons and Panels fit a 390 px phone without scrolling. The
 *   buttons share the row, each from 44 px up with no cap, so any number
 *   of tools ends where Panels starts. They scroll where even 44 px each do
 *   not fit (components/ScrollStrip.tsx). From a 600 px layout width, a
 *   tablet upright, each stops at 68 px as before.
 * - From 900 px up every tool shows, with a divider before the setup tools.
 * - Where the options share the toolbar's row (the merged and pair
 *   arrangements), every button is 56 px with its name, or 44 px icons
 *   alone for a mouse, and the tools end at the last one. In the pair
 *   only Select and the last tool show, and the last tool's second tap
 *   opens Tools, every tool as tiles.
 * - A tap on the active tool's own button tucks its options, and the next
 *   brings them back, marked by an up chevron. Through Setup or Tools,
 *   picking the active tool's tile does the same.
 *
 * Keys pick every tool directly whatever the toolbar shows
 * (state/shortcuts.ts reads the role's tools, not these buttons). Its fill
 * is the backdrop's, under the options (ToolbarBackdrop), so only its
 * buttons take taps.
 */
export function Toolbar(props: {
  ref?: Ref<HTMLElement>;
  zoom: number;
  wide: boolean;
  /** A phone's width: the buttons on its own row share all of it, however few there are. */
  phone: boolean;
  tools: ToolDef[];
  tool: string;
  arrangement: Arrangement;
  /** The pair's second button (state/toolbar.ts). */
  last: string;
  /** The active tool's options are tucked. */
  tucked: boolean;
  /** The options element, which the active tool's button controls, while it is drawn. */
  optionsId: string | undefined;
  /** The id the active tool's button carries, the tool options row's home. */
  activeId: string;
  /** A press on a tool's own button: picks it, or on the active tool tucks or shows its options. */
  onPress(id: string): void;
  /** A pick of a tile in Setup or Tools. */
  onPick(id: string): void;
  /** Opens New scene for a map image, from Setup and Tools. Left out for a player, who makes no scenes. */
  onNewMap?: () => void;
  /** Setup or Tools opened or closed: the toolbar rises over the notices and the line hides under it (7.6, 8). */
  onMenu(open: boolean): void;
  popover: RefObject<PopoverInputs>;
  toolbar: RefObject<HTMLElement | null>;
  panelsOpen: boolean;
  onPanels(): void;
  /** What waits behind the Panels button on phones: unread journal pages, a PDF upload and join requests. Unread messages stand on Chat's own button (RoomChrome.tsx ChatButton). */
  unread: number;
  /** What the count says to a screen reader, such as "2 unread, 1 upload waiting". */
  unreadLabel: string;
  panelsRef: RefObject<HTMLButtonElement | null>;
  /** A phone's hidden sheet, which Panels shows again: its button says so. */
  hiddenSheet: string | null;
  /** The side panel is hidden from 900 px up: Panels shows at the toolbar's right end, which brings it back (docs/design/design-v1-layout-hierarchy.md 4.1). */
  sideHidden: boolean;
  sidePanelId: string;
  onShowSide(): void;
  /**
   * Each tool's short name under its icon: on a phone, and on any touch
   * screen from 900 px up (docs/design/design-v1-layout-hierarchy.md M10), which
   * has no hover to show a tool's name. A mouse from 900 px up gets the names
   * only where the floating toolbar has the room for all of them
   * (useToolNames), and the icons alone otherwise, named on hover and focus.
   */
  named: boolean;
  /** The tools of parts hidden on this device (features/modules/Gate.tsx useHiddenHere), whose ways back the toolbar holds. */
  hidden: readonly HiddenPart[];
}) {
  const { wide, tools, arrangement, tucked } = props;
  const ids = useId();
  const setup = usePopover({ kind: "menu" });
  const all = usePopover({ kind: "menu" });
  const back = usePopover({ kind: "menu" });
  const menuOpen = setup.open || all.open || back.open;
  const { onMenu } = props;
  useLayoutEffect(() => {
    onMenu(menuOpen);
  }, [onMenu, menuOpen]);
  // Any change of tool closes them, whatever made it: a key, a tile, a panel.
  const closeSetup = setup.close;
  const closeAll = all.close;
  const closeBack = back.close;
  useLayoutEffect(() => {
    closeSetup("state");
    closeAll("state");
    closeBack("state");
  }, [props.tool, closeSetup, closeAll, closeBack]);

  const inRow = inToolbarRow(arrangement);
  const setupTools = tools.filter((t) => SETUP_TOOLS.has(t.id));
  // The hidden tools' ways back (docs/design/design-v1-features.md 6, D-261127-312): Hidden tools from 900 px up, and below it for the play tools, with a setup tool's at the foot of Setup's menu, and every one at the foot of the pair's Tools.
  const hiddenPlay = props.hidden.filter((p) => !SETUP_TOOLS.has(partTool(p.id) ?? ""));
  const hiddenSetup = props.hidden.filter((p) => SETUP_TOOLS.has(partTool(p.id) ?? ""));
  const layout = toolbarButtons(tools, wide, hiddenToolCounts(props.hidden));
  const grouped = layout.ids.includes(SETUP_BUTTON);
  const backParts = wide ? props.hidden : hiddenPlay;
  const backShown = arrangement !== "pair" && layout.ids.includes(HIDDEN_TOOLS_BUTTON);
  const said = useShowSaid();
  // The tool that came back, focused once the toolbar draws it, as the line's Show does (features/modules/ShowFocus.tsx).
  const focusTool = useRef<string | null>(null);
  useLayoutEffect(() => {
    const id = focusTool.current;
    if (id === null) return;
    focusTool.current = null;
    props.toolbar.current?.querySelector<HTMLElement>(`[data-tool="${id}"]`)?.focus();
  });
  /*
   * A resize that swaps the row (into or out of the pair or the toolbar's
   * own row, or past 900 px) mounts its buttons anew, and focus on one
   * would fall to the page. What had it is read in the render that swaps
   * them, while the old button still stands, and once the new row is drawn
   * focus goes to the button that holds the same tool. A menu whose button
   * the swap takes away closes.
   */
  const pair = arrangement === "pair";
  const rowDrawn = useRef({ pair, inRow, wide });
  const swapped = useRef<{ from: HTMLElement | null; held: string | null } | null>(null);
  if (rowDrawn.current.pair !== pair || rowDrawn.current.inRow !== inRow || rowDrawn.current.wide !== wide) {
    const menuGoes = menuOpen && (rowDrawn.current.pair !== pair || rowDrawn.current.wide !== wide);
    rowDrawn.current = { pair, inRow, wide };
    const from = props.toolbar.current?.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
    const held = from === null ? undefined : from === setup.anchor.current ? SETUP_BUTTON : from === back.anchor.current ? HIDDEN_TOOLS_BUTTON : from.dataset.tool;
    swapped.current = menuGoes ? { from: null, held: null } : held !== undefined ? { from, held } : null;
  }
  useLayoutEffect(() => {
    const swap = swapped.current;
    if (swap === null) return;
    swapped.current = null;
    if (swap.from === null) for (const close of [closeSetup, closeAll, closeBack]) close("state");
    // A button the swap kept, as from a stacked row to a floating one, still has it.
    else if (swap.from.isConnected) return;
    const to = toolbarButtonFor(swap.held, { pair, ids: layout.ids, inUse: props.tool });
    const button = to === PAIR_SECOND ? all.anchor.current : to === SETUP_BUTTON ? setup.anchor.current : to === HIDDEN_TOOLS_BUTTON ? back.anchor.current : props.toolbar.current?.querySelector<HTMLElement>(`[data-tool="${to}"]`);
    button?.focus();
  });
  const showItems = (parts: readonly HiddenPart[]): MenuItem[] =>
    parts.map((p) => {
      const def = TOOLS.find((t) => t.id === partTool(p.id));
      return { id: `${SHOW_ITEM}${p.id}`, title: p.label, kind: "action", glyph: def ? <ToolIcon tool={def} /> : <Icon name="device" size={TOOL_ICON_PX} /> };
    });
  const showSection = (parts: readonly HiddenPart[]): MenuSection[] => (parts.length > 0 ? [{ key: "hidden", heading: HIDDEN_HEADING, separator: true, items: showItems(parts) }] : []);
  const newScene: MenuSection[] = props.onNewMap ? [{ key: "new", separator: true, items: [{ id: NEW_MAP, title: "New map image", kind: "action", glyph: <Icon name="image" size={TOOL_ICON_PX} /> }] }] : [];
  const pick = (id: string) => {
    if (id === NEW_MAP) return props.onNewMap?.();
    const part = id.startsWith(SHOW_ITEM) ? props.hidden.find((p) => `${SHOW_ITEM}${p.id}` === id) : undefined;
    if (!part) return props.onPick(id);
    focusTool.current = partTool(part.id) ?? null;
    part.show();
    said(part.name);
    return undefined;
  };
  const lastTool = tools.find((t) => t.id === props.last) ?? tools.find((t) => t.id !== "select");
  const shown = arrangement === "pair" ? tools.filter((t) => t.id === "select" || t.id === lastTool?.id) : tools.filter((t) => layout.ids.includes(t.id));
  const divider = arrangement === "pair" ? null : layout.divider;
  const activeSetup = setupTools.find((t) => t.id === props.tool) ?? null;
  // The width of a button: fixed where the options share the row, shared on a phone's own row without a cap, and capped at 68 px from a 600 px layout width, as before. From 900 px up the buttons float.
  const size: ButtonSize = inRow ? { fixed: props.named ? TOOL_BUTTON_NAMED : TOOL_BUTTON_ICON } : wide ? "floating" : props.phone ? "shared" : "capped";
  const line = (key: keyof typeof TOOLBAR_LINES) => `${ids}-${key}`;
  const frame = useMemo(() => toolbarPopoverFrame(props.popover, props.toolbar), [props.popover, props.toolbar]);
  // Each tool's key in its tooltip, as this device has it (the shortcut sheet may have changed it). None where the tool has no key: none in the table, or its default taken by another tool's change (keyBindings.ts UNBOUND).
  const hints = useKeyHints();
  const hint = (t: ToolDef) => hints(`tool:${t.id}`);
  const panelsKey = useKeyHint("sidePanel");

  const tileKeys = (t: ToolDef) => {
    const keys = hint(t);
    return keys ? { keys: { title: withKey(t.label, keys), aria: keys.aria } } : null;
  };
  const tile = (t: ToolDef): MenuItem => ({
    id: t.id,
    title: t.label,
    checked: t.id === props.tool,
    glyph: <ToolIcon tool={t} />,
    ...tileKeys(t),
    ...(t.id === props.tool && t.id !== "select" ? { description: tucked ? TOOLBAR_LINES.tileHidden : TOOLBAR_LINES.tileShown } : {}),
  });
  // A look alone: the arrangement above was decided without it, so a name that no longer fits moves no options row.
  const floating = arrangement === "floating";
  const canName = floating && !props.named;
  const [nameRow, namesFit] = useToolNames(canName, props.toolbar, props.zoom, [...layout.ids, props.sideHidden].join(" "));
  const stacked = props.named || namesFit;
  // A mouse's button shows the shared tooltip where that says more than the words under its icon, such as its key.
  const tip = (words: string, label: string, keys: KeyHint | null) => (props.named ? "native" : !stacked || withKey(label, keys) !== words ? "shared" : "none");
  const worded = (icon: ReactNode, words: string, names = stacked) => (names ? <Stacked icon={icon} text={words} /> : icon);
  const toolWords = (t: ToolDef) => t.shortLabel ?? t.label;
  const content = (t: ToolDef) => worded(<ToolIcon tool={t} />, toolWords(t));
  const hiddenIcon = <Icon name="hidden" size={TOOL_ICON_PX} />;

  const buttons = shown.map((t, i) => {
    const active = props.tool === t.id;
    const second = arrangement === "pair" && t.id !== "select";
    const opensMenu = second && active;
    const own = active && t.id !== "select" && !opensMenu;
    return (
      // The pair's second button keeps its element as its tool changes, so focus stays on it after a pick in Tools.
      <Fragment key={second ? PAIR_SECOND : t.id}>
        {/* The play tools, then the setup tools past a divider (docs/design/design-v1-layout-hierarchy.md M1): a line in a phone's strip, a 12 px gap between the floating buttons. */}
        {i === divider ? <ToolbarDivider wide={wide && !inRow} /> : null}
        <ToolButton
          label={t.label}
          keys={hint(t)}
          tool={t.id}
          part={partOfTool(t.id)}
          active={active}
          onClick={() => props.onPress(t.id)}
          id={active ? props.activeId : undefined}
          popup={opensMenu ? all : undefined}
          keysMenu={second && !active ? all : undefined}
          floating={wide}
          iconOnly
          tip={tip(toolWords(t), t.label, hint(t))}
          size={size}
          // The pair's second button carries its caret whether or not its tool is active, so the other tools behind it always show (5.1). While active, its menu takes the place of a pressed state, so its description says it is in use.
          mark={second ? (active && tucked ? "tucked" : "caret") : own && tucked ? "tucked" : null}
          controls={active ? props.optionsId : undefined}
          describedBy={own ? line(tucked ? "hidden" : "shown") : opensMenu ? [line("again"), tucked ? line("menuTucked") : ""].filter(Boolean).join(" ") : second ? line("pairIdle") : undefined}
        >
          {content(t)}
        </ToolButton>
      </Fragment>
    );
  });
  if (backShown) {
    const n = backParts.length;
    buttons.push(
      <ToolButton
        key="hidden-tools"
        label={`Hidden tools, ${n}`}
        active={false}
        onClick={() => {}}
        popup={back}
        floating={wide}
        iconOnly
        tip={tip("Hidden", `Hidden tools, ${n}`, null)}
        size={size}
        mark="caret"
      >
        {worded(hiddenIcon, "Hidden")}
        <Badge count={n} corner spoken={false} />
      </ToolButton>,
    );
  }
  if (grouped && arrangement !== "pair") {
    const shownTool = activeSetup;
    buttons.push(
      <ToolbarDivider key="divider" wide={wide && !inRow} />,
      <ToolButton
        key="setup"
        label={shownTool ? `Setup tools: ${shownTool.label}` : "Setup tools"}
        id={shownTool ? props.activeId : undefined}
        active={shownTool !== null}
        onClick={() => {}}
        popup={setup}
        floating={wide}
        iconOnly
        size={size}
        mark={shownTool && tucked ? "tucked" : "caret"}
        controls={shownTool ? props.optionsId : undefined}
        describedBy={shownTool && tucked ? line("menuTucked") : undefined}
      >
        {shownTool ? content(shownTool) : <Stacked icon={<Icon name="sliders" size="lg" />} text="Setup" />}
      </ToolButton>,
    );
  }

  const panelsIcon = <Icon name="panels" size={TOOL_ICON_PX} />;
  const menuPopover = (handle: PopoverHandle, label: string, sections: readonly MenuSection[]) => (
    // The nav takes no taps of its own, so its menus take theirs back. No box of its own, so it takes no gap in the row.
    <div style={{ display: "contents", pointerEvents: "auto" }}>
      <Popover handle={handle} side="above" bound={frame.bound} rise={frame.rise} gap={frame.gap} minHeight={POPOVER_MIN} title={label}>
        <Menu label={label} tiles sections={sections} onPick={pick} />
      </Popover>
    </div>
  );
  return (
    <nav
      ref={props.ref}
      aria-label="Tools"
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: menuOpen ? theme.z.popover : theme.z.bars,
        display: "flex",
        alignItems: "center",
        gap: theme.space(1),
        height: `calc(${theme.safe.bottom} + ${TOOLBAR}px)`,
        padding: `0 calc(${theme.safe.mapRight} + ${theme.space(1)}px) ${theme.safe.bottom} calc(${theme.safe.left} + ${theme.space(1)}px)`,
        // Its fill and top edge are the backdrop's, under the tool's options (ToolbarBackdrop). Only its buttons take taps.
        background: "transparent",
        borderTop: wide ? "none" : `${theme.line.border}px solid transparent`,
        pointerEvents: "none",
        ...chromeZoom(props.zoom),
      }}
    >
      {inRow ? (
        // Fixed widths, so the row beside them is known before paint (pages/optionsLayout.ts mergedEdges).
        <div data-rvtt-tools="" style={{ flex: "none", display: "flex", alignItems: "center", gap: TOOL_GAP, height: "100%" }}>
          {buttons}
        </div>
      ) : (
        <ScrollStrip active={props.tool} gap={wide ? theme.space(1) : theme.space(0.5)} style={{ flex: "1 1 auto", height: "100%", pointerEvents: wide ? "none" : "auto" }}>
          {buttons}
        </ScrollStrip>
      )}
      {grouped && arrangement !== "pair" ? menuPopover(setup, "Setup tools", [{ key: "setup", items: setupTools.map(tile) }, ...newScene, ...showSection(hiddenSetup)]) : null}
      {backShown ? menuPopover(back, "Hidden tools", [{ key: "hidden", items: showItems(backParts) }]) : null}
      {arrangement === "pair"
        ? menuPopover(all, "Tools", [
            { key: "play", items: tools.filter((t) => !SETUP_TOOLS.has(t.id)).map(tile) },
            ...(setupTools.length > 0 ? [{ key: "setup", separator: true, items: setupTools.map(tile) }] : []),
            ...newScene,
            ...showSection(props.hidden),
          ])
        : null}
      {inRow ? <div style={{ flex: "1 1 auto" }} /> : null}
      {wide ? (
        props.sideHidden ? (
          <div style={{ flex: "none", display: "flex", alignItems: "center", height: "100%" }}>
            <ToolButton ref={props.panelsRef} label="Panels" keys={panelsKey} active={false} expanded={false} controls={props.sidePanelId} onClick={props.onShowSide} floating iconOnly tip={tip("Panels", "Panels", panelsKey)} size={inRow ? size : "floating"}>
              {worded(panelsIcon, "Panels")}
              <Badge count={props.unread} corner label={props.unreadLabel} />
            </ToolButton>
          </div>
        ) : null
      ) : (
        <div style={{ flex: "none", display: "flex", alignItems: "center", height: "100%", paddingLeft: theme.space(1), borderLeft: `${theme.line.border}px solid ${theme.color.border}`, pointerEvents: "auto" }}>
          <ToolButton ref={props.panelsRef} label="Panels" active={props.panelsOpen} opensSheet onClick={props.onPanels} describedBy={props.hiddenSheet ? `${ids}-sheet` : undefined} size={inRow ? size : "panels"}>
            <Stacked icon={panelsIcon} text="Panels" />
            <Badge count={props.unread} corner label={props.unreadLabel} />
          </ToolButton>
        </div>
      )}
      {/* The whole row with every name, measured where it draws: hidden, with no role and taking no room. */}
      {canName ? (
        <div aria-hidden style={{ position: "absolute", left: 0, bottom: 0, width: 0, height: 0, overflow: "hidden", visibility: "hidden", pointerEvents: "none" }}>
          <div ref={nameRow} data-tool-names="" style={{ display: "flex", gap: theme.space(1), width: "max-content" }}>
            {shown.map((t, i) => (
              <Fragment key={t.id}>
                {i === divider ? <ToolbarDivider wide measured /> : null}
                <span style={{ ...TOOL_BOX, ...sizeStyle("floating") }}>{worded(<ToolIcon tool={t} />, toolWords(t), true)}</span>
              </Fragment>
            ))}
            {backShown ? <span style={{ ...TOOL_BOX, ...sizeStyle("floating") }}>{worded(hiddenIcon, "Hidden", true)}</span> : null}
            {props.sideHidden ? <span style={{ ...TOOL_BOX, ...sizeStyle("floating") }}>{worded(panelsIcon, "Panels", true)}</span> : null}
          </div>
        </div>
      ) : null}
      {/* What the buttons' descriptions say, hidden. */}
      <span hidden>
        <span id={line("shown")}>{TOOLBAR_LINES.shown}</span>
        <span id={line("hidden")}>{TOOLBAR_LINES.hidden}</span>
        <span id={line("menuTucked")}>{TOOLBAR_LINES.menuTucked}</span>
        <span id={line("again")}>{pointerWords(TOOLBAR_LINES.again)}</span>
        <span id={line("pairIdle")}>{pointerWords(TOOLBAR_LINES.pairIdle)}</span>
        {props.hiddenSheet ? <span id={`${ids}-sheet`}>{`Shows ${props.hiddenSheet} again.`}</span> : null}
      </span>
    </nav>
  );
}

/**
 * Whether a computer's floating toolbar has the room to show every tool's
 * name under its icon, and the hidden row it measures to know. The room is
 * the toolbar's own width less its safe areas and the map's edge on each
 * side, so it never depends on what the row draws, and the names stand
 * before the first paint. `row` changes with the buttons in the row.
 */
function useToolNames(on: boolean, toolbar: RefObject<HTMLElement | null>, zoom: number, row: string): [RefObject<HTMLDivElement | null>, boolean] {
  const names = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(false);
  const read = useCallback(() => {
    const nav = toolbar.current;
    if (!names.current || !nav) return setFits(false);
    // Its padding holds the safe areas and 4 px on each side.
    const own = getComputedStyle(nav);
    const aside = Number.parseFloat(own.paddingLeft) + Number.parseFloat(own.paddingRight) + 2 * (EDGE - theme.space(1));
    return setFits(names.current.getBoundingClientRect().width / zoom <= nav.getBoundingClientRect().width / zoom - aside);
  }, [toolbar, zoom]);
  useLayoutEffect(read, [read, on, row]);
  // The side panel's edge dragged, the window made narrower, or a font that arrives. Committed at once, so no frame paints a row too wide.
  useEffect(() => {
    const observer = new ResizeObserver(() => flushSync(read));
    if (toolbar.current) observer.observe(toolbar.current);
    if (names.current) observer.observe(names.current);
    return () => observer.disconnect();
  }, [read, toolbar, on]);
  return [names, on && fits];
}

/** Where Setup and Tools stand (7.3): above the toolbar by 6 px, over a stacked row, within the map less the safe areas and under the top bars. */
function toolbarPopoverFrame(inputs: RefObject<PopoverInputs>, toolbar: RefObject<HTMLElement | null>) {
  const frame = () => {
    const p = inputs.current;
    return toolPopoverFrame({ mapWidth: p.mapWidth, height: p.height, safe: { ...p.safe, right: p.sideShown ? 0 : p.safe.right }, top: p.top, lasting: p.lasting });
  };
  return {
    bound: () => frame().bound,
    rise: () => frame().rise,
    gap: (anchor: Rect) => {
      const nav = toolbar.current;
      return nav ? anchor.top - nav.getBoundingClientRect().top / uiScaleNow() + theme.layout.popover.gap : theme.layout.popover.gap;
    },
  };
}

/** New map image's id in the toolbar's menus, which is no tool's. */
const NEW_MAP = "new:map";

/** A Show item's id in the toolbar's menus, before the part's id: no tool's id begins so. */
const SHOW_ITEM = "show:";

/** The heading over a menu's Show items, the Hidden on this device line's own words. */
const HIDDEN_HEADING = "Hidden on this device";

/** A tool part's tool, from its claims (features/modules/registry.ts). */
function partTool(id: ModuleId): string | undefined {
  return moduleById(id).claims.find((c) => c.kind === "tool")?.id;
}

/** The part a tool is, or null for a core tool (Select, Fog, Add token, Line up grid). */
function partOfTool(toolId: string): ModuleId | null {
  return MODULE_TOOLS.get(toolId) ?? null;
}

const MODULE_TOOLS: ReadonlyMap<string, ModuleId> = new Map(MODULES.flatMap((m) => m.claims.filter((c) => c.kind === "tool").map((c) => [c.id, m.id] as const)));

/** How many hidden tools are play tools and how many setup tools (features/toolbarOrder.ts), which places their ways back. */
export function hiddenToolCounts(parts: readonly HiddenPart[]): HiddenToolCounts {
  const setup = parts.filter((p) => SETUP_TOOLS.has(partTool(p.id) ?? "")).length;
  return { play: parts.length - setup, setup };
}

/** Marked for the tests that read the toolbar's order, but not in the hidden row of names (`measured`, useToolNames), which is no part of it. */
function ToolbarDivider(props: { wide: boolean; measured?: boolean }) {
  return <span aria-hidden data-rvtt-divider={props.measured ? undefined : ""} style={props.wide ? { flex: "none", width: theme.space(1) } : { flex: "none", width: theme.line.border, height: 32, background: theme.color.border }} />;
}

/**
 * How wide a toolbar button is. On a phone's own row the buttons share all
 * of it, from 44 px up with 4 px of padding inside, so seven buttons and
 * Panels fit a 390 px phone (5.1), with Panels at 44 px there. A player
 * with four tools has no more to fill the row with, so each grows, and the
 * row ends where the Panels section starts, as the DM's does. A tablet
 * short of the wide layout shares its row the same way but stops each at
 * SHARED_MAX, as it always has ("capped"). Where the options share the
 * toolbar's row they take a fixed width (5.3). A computer's floating
 * buttons stay as before.
 */
type ButtonSize = "shared" | "capped" | "panels" | "floating" | { fixed: number };

/** The most a tablet's shared toolbar button grows to. */
const SHARED_MAX = 68;

function sizeStyle(size: ButtonSize | undefined): CSSProperties {
  if (size === "shared") return { flex: "1 1 0", minWidth: theme.touch, padding: `0 ${theme.space(1)}px` };
  if (size === "capped") return { flex: "1 1 0", minWidth: theme.touch, maxWidth: SHARED_MAX, padding: `0 ${theme.space(1)}px` };
  // Panels' word fills its 44 px with no padding of its own, so seven tools and Panels fit a 390 px phone to the pixel.
  if (size === "panels") return { flex: "none", minWidth: theme.touch, padding: 0 };
  if (typeof size === "object") return { flex: "none", width: size.fixed, minWidth: size.fixed, padding: 0 };
  return { flex: "none", minWidth: theme.touch, padding: `0 ${theme.space(2)}px` };
}

/** A toolbar button's box, as the row of names measures it too. */
const TOOL_BOX: CSSProperties = {
  position: "relative",
  display: "grid",
  placeItems: "center",
  boxSizing: "border-box",
  minHeight: theme.touch,
  border: `${theme.line.border}px solid transparent`,
  fontSize: theme.font.small,
  fontWeight: theme.weight.strong,
};

function ToolButton(props: {
  ref?: Ref<HTMLButtonElement>;
  label: string;
  /** Its key (state/shortcuts.ts useKeyHint), which the tooltip adds to its name, "Fog (F)", and `aria-keyshortcuts` holds. */
  keys?: KeyHint | null;
  /**
   * How its name and key show beside it. "shared", a mouse's toolbar: the
   * shared tooltip on hover, keyboard focus and a long press, as every
   * icon-only control's does (docs/design/design-v1-icons.md 3.2), which adds
   * the key to a name under its icon. "native", a phone's or a touch
   * screen's: the native title. "none": the name under its icon says it all.
   */
  tip?: "shared" | "native" | "none";
  active: boolean;
  /** It opens a sheet in place of picking a tool, so while `active` it looks open and never like the tool in use. */
  opensSheet?: boolean;
  onClick(e: ReactMouseEvent<HTMLButtonElement>): void;
  floating?: boolean;
  iconOnly?: boolean;
  /** A button that shows or hides something it names (`controls`), which says so in place of a pressed state. */
  expanded?: boolean;
  controls?: string;
  describedBy?: string;
  /** A menu it opens (Setup, Tools), whose base gives it `aria-haspopup`, `aria-expanded` and its keys, in place of a pressed state. */
  popup?: PopoverHandle;
  /**
   * A menu only Down and Up open, while a press picks the button's own
   * tool: the pair's second button while its tool is not in use, which
   * draws the menu's caret and so says it has one (D-261222-076).
   */
  keysMenu?: PopoverHandle;
  id?: string;
  size?: ButtonSize;
  /** In its top right corner: a caret for a menu it opens, turned up while the menu is open, an up chevron while the options are tucked (5.1, 5.4). */
  mark?: "caret" | "tucked" | null;
  /** The tool it picks, as `data-tool`, by which a Show in a menu finds it again. */
  tool?: string;
  /** The part of the app the tool is, as `data-part` (features/modules/gate.ts partMark), for the parts' e2e probes. */
  part?: ModuleId | null;
  children: ReactNode;
}) {
  const popup = props.popup ?? props.keysMenu;
  const { ref: outer } = props;
  const anchorRef = popup?.anchorProps.ref;
  // A press opens the menu only where it is the button's own action. Open by a key, a press closes it as the anchor's does.
  const onClick = props.popup || props.keysMenu?.open ? popup?.anchorProps.onClick : props.onClick;
  const ref = useCallback(
    (el: HTMLButtonElement | null) => {
      anchorRef?.(el);
      if (typeof outer === "function") return outer(el);
      if (outer) outer.current = el;
      return undefined;
    },
    [outer, anchorRef],
  );
  const expanded = popup ? undefined : props.expanded;
  const name = withKey(props.label, props.keys ?? null);
  const tip = props.tip ?? "native";
  const tooltip = useTooltip(name, { describes: addsWords(name, props.label) });
  const chosen = props.active && !props.opensSheet;
  const open = popup?.open === true || (props.active && props.opensSheet === true);
  const onBoard = toolOnBoard(props.floating === true, chosen);
  return (
    <>
      <button
        ref={ref}
        id={props.id}
        type="button"
        {...onBoard.attrs}
        data-tool={props.tool}
        {...(props.part ? partMark(props.part) : null)}
        data-active={props.active}
        aria-pressed={expanded === undefined && !popup ? props.active : undefined}
        aria-expanded={expanded}
        aria-haspopup={popup?.anchorProps["aria-haspopup"]}
        {...(popup ? { "aria-expanded": popup.anchorProps["aria-expanded"] } : null)}
        aria-controls={popup?.open ? popup.anchorProps["aria-controls"] : props.controls}
        aria-label={props.iconOnly ? props.label : undefined}
        aria-keyshortcuts={props.keys?.aria}
        title={tip === "native" ? name : undefined}
        {...(tip === "shared" ? tooltip.anchor({ "aria-describedby": props.describedBy }) : { "aria-describedby": props.describedBy })}
        onClick={onClick}
        onKeyDown={popup?.anchorProps.onKeyDown}
        style={{
          ...TOOL_BOX,
          borderRadius: theme.radius.md,
          border: `${theme.line.border}px solid ${toolEdge(chosen, props.floating === true, open)}`,
          background: toolGround(chosen, props.floating === true, open),
          color: chosen ? theme.color.accent : theme.color.text,
          cursor: "pointer",
          pointerEvents: "auto",
          ...sizeStyle(props.size),
          ...onBoard.style,
        }}
      >
        {props.children}
        {props.mark ? (
          <span aria-hidden style={{ position: "absolute", top: theme.space(0.5), right: theme.space(0.5), display: "grid" }}>
            <Icon name={props.mark === "tucked" ? "chevronUp" : "caret"} size={theme.icon.sm - 4} style={props.mark === "caret" && popup?.open ? { transform: "rotate(180deg)" } : undefined} />
          </span>
        ) : null}
      </button>
      {tip === "shared" ? tooltip.tip : null}
    </>
  );
}
