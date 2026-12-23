import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent, type MouseEvent, type RefObject } from "react";
import { viewMapsOf } from "#shared/keys.ts";
import type { RoomState } from "#shared/model.ts";
import { gridOfScene } from "#shared/project.ts";
import { Chip, ChipRow } from "../../components/Chip.tsx";
import { Empty } from "../../components/Empty.tsx";
import { Input } from "../../components/Field.tsx";
import { Icon } from "../../components/Icon.tsx";
import { Tag } from "../../components/Tag.tsx";
import { frameWords } from "../../lib/cellWords.ts";
import { holdKey } from "../../lib/heldKey.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomScope } from "../../state/scope.ts";
import { outlinerSearchSlot, useKeyHint, withKey } from "../../state/shortcuts.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { useLayoutSize } from "../device/layout.ts";
import { uiScale } from "../device/settings.ts";
import type { PanelProps } from "../panels.ts";
import { focusOutlineRow } from "./focus.ts";
import { filterRows, GROUPS, listItems, outlineRows, playerRows, ROW_PX, windowRange, type ListItem, type OutlineGroup, type OutlineRow } from "./rows.ts";
import { useRoomViewChoice } from "../view/ViewMenu.tsx";
import { useLabels } from "../../state/labels.ts";
import { OTHER_FLOOR_ROW_ATTR } from "../floors/ids.ts";
import { hasOtherFloors } from "./otherFloors.ts";

/**
 * The scene outliner (docs/design/design-v1-dm-tools.md 3.2): a searchable list of
 * everything on the scene in view, for the DM, with what players get of
 * each, and a tap that frames the item and picks it. A player's holds the
 * creatures and objects their board shows, with their kind and cell, and no
 * marks: the cells are how a screen reader user learns where anything is.
 *
 * The list is a tree, so a screen reader hears each line's level, place and
 * group size, and the arrow keys are the tree's own and never move a token
 * (state/shortcuts.ts NAVIGATES).
 *
 * A scene at its limits holds about 5,000 rows, so the list is windowed at
 * a fixed height a line (rows.ts ROW_PX, a Row's 56 px with its detail line)
 * inside whatever scrolls the panel (a phone's sheet, the side panel), and
 * the search index is rebuilt only when the view's collections change.
 */
export default function OutlinerPanel(props: PanelProps) {
  const role = useRoomView((s) => s.you?.role);
  const sceneId = useRoomView((s) => s.sceneId);
  if (role !== "dm" && role !== "player") return <Empty>Only the DM and players have the outliner.</Empty>;
  if (!sceneId) return <Empty>{role === "dm" ? "There is no scene to list yet. Make one in Scenes." : "There is no scene to list yet."}</Empty>;
  return <Outliner sceneId={sceneId} role={role} close={props.close} shown={props.shown} />;
}

/**
 * The parts of the view the rows read: the cut of the floor shown, and the
 * whole copy for the Other floors group and a companion's character
 * (otherFloors.ts). Each keeps its identity until it changes, so the rows are
 * made again only then.
 */
function useScenePieces(): { view: RoomState; whole: RoomState } | null {
  const view = useRoomView((s) => s.floorView);
  const whole = useRoomView((s) => s.view);
  const pieces = [
    whole?.tokens,
    whole?.scenes,
    whole?.characters,
    view?.tokens,
    view?.stamps,
    view?.labels,
    view?.pins,
    view?.lights,
    view?.templates,
    view?.drawings,
    view?.buildChunks,
    view?.fogTiles,
    view?.exploredTiles,
    view?.journal,
    view?.members,
    view?.scenes,
    view?.meta,
    view?.characters,
    (view as { sight?: unknown } | null)?.sight,
    // Every holder's map joined, which the rows read on a per-player scene (vision/union.ts).
    view ? viewMapsOf(view).exploredAny : undefined,
  ];
  // The view itself changes with any op, a log line included, so only these pieces decide when the rows are made again.
  return useMemo(() => (view && whole ? { view, whole } : null), pieces);
}

function Outliner(props: { sceneId: string; role: "dm" | "player"; close(): void; shown: boolean }) {
  const dm = props.role === "dm";
  const labels = useLabels();
  const pieces = useScenePieces();
  const scope = useRoomScope();
  const ui = useRoomUi();
  const actions = useRoomActions();
  const room = useRoomStore();
  const wide = useLayoutSize().width >= theme.layout.wideMinWidth;
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<OutlineGroup | null>(null);
  const [folded, setFolded] = useState<ReadonlySet<OutlineGroup>>(new Set());
  const searchRef = useRef<HTMLInputElement>(null);
  // `/` reaches the field from anywhere in the room, so the field names it.
  const searchKey = useKeyHint("outliner");

  /*
   * `/` opens the outliner with its search focused (state/shortcuts.ts),
   * whether it was open already or not. A hidden pane cannot take focus, and
   * the outliner may be in one as `/` is pressed: the side panel hidden, or
   * the bottom of two panels in a side panel too short for both. So the
   * shortcut's call only marks the request, and the search takes it in an
   * effect once the panel shows (docs/design/design-v1-split-panel.md 9.2).
   */
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    const slot = scope.get(outlinerSearchSlot);
    const mark = () => setAsked((n) => n + 1);
    slot.listeners.add(mark);
    return () => {
      slot.listeners.delete(mark);
    };
  }, [scope]);
  useEffect(() => {
    const slot = scope.get(outlinerSearchSlot);
    if (!props.shown || !slot.focusNext) return;
    slot.focusNext = false;
    searchRef.current?.focus();
    searchRef.current?.select();
  }, [scope, props.shown, asked]);

  const rows = useMemo(() => (pieces ? (dm ? outlineRows(pieces.view, props.sceneId, labels, pieces.whole) : playerRows(pieces.view, props.sceneId, labels)) : []), [pieces, props.sceneId, dm]);
  const floors = pieces && dm ? hasOtherFloors(pieces.whole, props.sceneId) : false;
  // The tree's description is the map's frame, so the cells in every row mean something: the keyboard route to what the map's focus target says.
  const scene = pieces?.view.scenes[props.sceneId];
  const iso = useRoomViewChoice().shown.kind === "isometric";
  const frame = scene && pieces ? frameWords(gridOfScene(pieces.view, props.sceneId), scene.bounds, iso) : undefined;
  const shown = useMemo(() => filterRows(rows, query, group), [rows, query, group]);
  // A search shows every match, folded groups included.
  const items = useMemo(() => listItems(shown, query.trim() ? new Set() : folded), [shown, query, folded]);
  const counts = useMemo(() => {
    const m = new Map<OutlineGroup, number>();
    for (const r of filterRows(rows, query, null)) m.set(r.group, (m.get(r.group) ?? 0) + 1);
    return m;
  }, [rows, query]);

  const pick = (row: OutlineRow, keyless: boolean) => {
    // On a phone the sheet closes first, so the item is not under it.
    if (!wide) props.close();
    // A creature on another floor: that floor shows first, as the tracker's row does. Floors line up square for square, so the framing stands.
    if (row.floor !== undefined) actions.showFloor(row.floor);
    focusOutlineRow(row, { scope, ui, actions, sceneId: row.floor ?? props.sceneId, tokens: pieces?.whole.tokens ?? {}, selected: room.getState().local.selectedId, keyless });
  };
  const toggle = (g: OutlineGroup) =>
    setFolded((prev) => {
      const next = new Set(prev);
      if (next.has(g)) next.delete(g);
      else next.add(g);
      return next;
    });

  return (
    <div style={{ display: "grid", gap: theme.space(2) }}>
      <Input
        ref={searchRef}
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={withKey("Search the scene", searchKey)}
        aria-label="Search the scene"
        aria-keyshortcuts={searchKey?.aria}
        autoComplete="off"
        spellCheck={false}
        style={{ width: "100%" }}
      />
      {dm ? (
      <ChipRow label="Show one group">
        <Chip count={rows.length === 0 ? null : filterRows(rows, query, null).length} pressed={group === null} onClick={() => setGroup(null)}>
          All
        </Chip>
        {GROUPS.filter((g) => g.id !== "other" || floors).map((g) => (
          <Chip key={g.id} count={counts.get(g.id) ?? 0} pressed={group === g.id} onClick={() => setGroup(group === g.id ? null : g.id)}>
            {g.chip}
          </Chip>
        ))}
      </ChipRow>
      ) : null}
      {rows.length === 0 ? (
        <Empty>{dm ? "Nothing on this scene yet. Tokens, labels, pins, lights, doors and drawings list here as you add them." : "Nothing in view yet. The creatures and objects you can see list here."}</Empty>
      ) : items.length === 0 ? (
        <Empty>Nothing matches “{query.trim()}”.</Empty>
      ) : (
        <WindowedList items={items} onPick={pick} onToggle={toggle} label={dm ? "Everything on the scene" : "Creatures and objects on the scene"} {...(frame ? { description: frame } : {})} onEmptied={() => searchRef.current?.focus()} />
      )}
    </div>
  );
}

/** The nearest ancestor that scrolls, whose view the window follows. */
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const overflow = getComputedStyle(p).overflowY;
    if (overflow === "auto" || overflow === "scroll") return p;
  }
  return null;
}

/** The lines in view of the panel's own scrolling, kept up to date as it scrolls or resizes. */
function useWindow(listRef: RefObject<HTMLElement | null>, count: number): { start: number; end: number } {
  const [range, setRange] = useState(() => ({ start: 0, end: Math.min(count, 40) }));
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const scroller = scrollParent(list);
    const update = () => {
      // Rectangles are drawn pixels, which the interface size multiplies (features/device/layout.ts). Lines are the panel's own.
      const zoom = uiScale();
      const top = scroller ? scroller.getBoundingClientRect().top : 0;
      const listTop = (list.getBoundingClientRect().top - top) / zoom;
      const viewHeight = scroller ? scroller.clientHeight : window.innerHeight / zoom;
      const next = windowRange({ listTop, viewHeight, count });
      setRange((prev) => (prev.start === next.start && prev.end === next.end ? prev : next));
    };
    update();
    const target = scroller ?? window;
    target.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    if (scroller) observer.observe(scroller);
    return () => {
      target.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [listRef, count]);
  return range;
}

/** A line's place in the tree, as a screen reader says it: its level, its number in its group and the group's size. */
export type TreePlace = { level: 1 | 2; pos: number; size: number };

/** Each line's place: groups are level 1 among the groups, rows level 2 among their group's rows. */
export function treePlaces(items: readonly ListItem[]): TreePlace[] {
  const groups = items.filter((i) => i.kind === "header").length;
  const out: TreePlace[] = [];
  let group = 0;
  let inGroup = 0;
  let size = 0;
  for (const item of items) {
    if (item.kind === "header") {
      group++;
      inGroup = 0;
      size = item.count;
      out.push({ level: 1, pos: group, size: groups });
    } else {
      inGroup++;
      out.push({ level: 2, pos: inGroup, size });
    }
  }
  return out;
}

const itemKey = (item: ListItem) => (item.kind === "header" ? `h:${item.group}` : `r:${item.row.key}`);

/**
 * Where a key moves the tree's focus, as an index into its lines, or null
 * for a key the tree leaves alone. Right opens a folded group, or goes into
 * an open one. Left goes from a row to its group, or folds an open group.
 * Enter and Space are the line's own press, so they are not a move.
 */
export function treeTarget(items: readonly ListItem[], at: number, key: string): { go: number } | { toggle: number } | null {
  const item = items[at];
  if (!item || items.length === 0) return null;
  switch (key) {
    case "ArrowDown":
      return { go: Math.min(items.length - 1, at + 1) };
    case "ArrowUp":
      return { go: Math.max(0, at - 1) };
    case "Home":
      return { go: 0 };
    case "End":
      return { go: items.length - 1 };
    case "ArrowRight":
      if (item.kind !== "header") return null;
      return item.folded ? { toggle: at } : items[at + 1]?.kind === "row" ? { go: at + 1 } : null;
    case "ArrowLeft": {
      if (item.kind === "header") return item.folded ? null : { toggle: at };
      for (let i = at - 1; i >= 0; i--) if (items[i]?.kind === "header") return { go: i };
      return null;
    }
    default:
      return null;
  }
}

/**
 * The indexes of the lines drawn: the window, plus the Tab stop's line when
 * the window has scrolled past it, so focus is never lost, in order. The
 * window comes from the last scroll or layout, so a list that has just
 * shrunk (a search, a folded group) may still hold an end past its last line.
 */
export function drawnLines(window: { start: number; end: number }, stop: number, count: number): number[] {
  const last = Math.min(window.end, count);
  const out: number[] = [];
  for (let i = window.start; i < last; i++) out.push(i);
  if (count > 0 && (stop < window.start || stop >= last)) out.push(stop);
  return out.sort((a, b) => a - b);
}

/**
 * Where focus goes once the line that held it left the list: the line now
 * at its place, else the last one, as an index, or -1 for an empty list.
 * Its place counts only the lines before it that are still listed, so a
 * group that went with it does not push focus further down.
 */
export function heirOf(before: readonly ListItem[], gone: string, items: readonly ListItem[]): number {
  const kept = new Set(items.map(itemKey));
  const at = before.findIndex((i) => itemKey(i) === gone);
  const place = before.slice(0, Math.max(0, at)).filter((i) => kept.has(itemKey(i))).length;
  return Math.min(place, items.length - 1);
}

/**
 * The windowed lines as a tree: a group's header, which folds its group,
 * and rows, which show their item on the map. Each line is a `treeitem`
 * with its level, place and group size, since the lines out of the window
 * are not in the page. One line is a Tab stop, the one last focused, else
 * the first. The arrow, Home and End keys move focus along the lines and
 * keep the focused line drawn, scrolled out of the window and back.
 *
 * Another device can take the focused line away: a creature steps into fog
 * or is deleted. Focus would fall to the page, where the next arrow is the
 * map's key and moves the selected token, so it goes to another line
 * (heirOf), or `onEmptied` finds it a place when none is left
 * (D-261222-748).
 *
 * `onPick` hears whether no pointer made the pick, as by a key or a screen
 * reader's click, whose `detail` is 0.
 */
export function WindowedList(props: { items: ListItem[]; onPick(row: OutlineRow, keyless: boolean): void; onToggle(group: OutlineGroup): void; label?: string; description?: string; onEmptied?(): void }) {
  const listRef = useRef<HTMLDivElement>(null);
  const { start, end } = useWindow(listRef, props.items.length);
  const descriptionId = useId();
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const moveTo = useRef<string | null>(null);
  const places = useMemo(() => treePlaces(props.items), [props.items]);
  const found = focusKey === null ? -1 : props.items.findIndex((i) => itemKey(i) === focusKey);
  // The Tab stop: the line last focused while it is still listed, else the first.
  const stop = found >= 0 ? found : 0;

  useLayoutEffect(() => {
    const key = moveTo.current;
    if (key === null) return;
    moveTo.current = null;
    const el = [...(listRef.current?.children ?? [])].find((c) => (c as HTMLElement).dataset.treeKey === key) as HTMLElement | undefined;
    el?.focus();
  });

  /** The line that has focus and the list as it was then, kept while the window itself is in the background. */
  const held = useRef<{ key: string; items: ListItem[] } | null>(null);
  const lost = () => document.activeElement === null || document.activeElement === document.body;
  useLayoutEffect(() => {
    const now = held.current;
    if (now === null || props.items === now.items) return;
    if (props.items.some((i) => itemKey(i) === now.key)) {
      now.items = props.items;
      return;
    }
    held.current = null;
    const next = props.items[heirOf(now.items, now.key, props.items)];
    if (!next || !lost()) return;
    // Drawn as the Tab stop by the render this asks for, and focused after it, by the effect above.
    moveTo.current = itemKey(next);
    setFocusKey(itemKey(next));
  });
  const emptied = useRef(props.onEmptied);
  emptied.current = props.onEmptied;
  useLayoutEffect(
    () => () => {
      if (held.current === null) return;
      held.current = null;
      // After the commit, once the list is off the page.
      queueMicrotask(() => {
        if (lost()) emptied.current?.();
      });
    },
    [],
  );

  const press = (item: ListItem, keyless: boolean) => (item.kind === "header" ? props.onToggle(item.group) : props.onPick(item.row, keyless));
  const keyDown = (e: KeyboardEvent<HTMLElement>, at: number) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const item = props.items[at];
    if (!item) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      // A key held since before focus came here is no press on this line.
      if (e.repeat) return;
      holdKey(e);
      press(item, true);
      return;
    }
    const target = treeTarget(props.items, at, e.key);
    if (!target) return;
    e.preventDefault();
    if ("toggle" in target) {
      if (item.kind === "header") props.onToggle(item.group);
      return;
    }
    const next = props.items[target.go];
    if (!next || target.go === at) return;
    const key = itemKey(next);
    moveTo.current = key;
    setFocusKey(key);
  };

  const drawn = drawnLines({ start, end }, stop, props.items.length);

  return (
    <>
      {props.description ? (
        <span id={descriptionId} style={HIDDEN}>
          {props.description}
        </span>
      ) : null}
      <div ref={listRef} role="tree" aria-label={props.label ?? "Everything on the scene"} {...(props.description ? { "aria-describedby": descriptionId } : {})} style={{ position: "relative", height: props.items.length * ROW_PX }}>
        {drawn.map((i) => {
          const item = props.items[i]!;
          const place = places[i]!;
          const key = itemKey(item);
          const common = {
            role: "treeitem" as const,
            "data-tree-key": key,
            "aria-level": place.level,
            "aria-posinset": place.pos,
            "aria-setsize": place.size,
            tabIndex: i === stop ? 0 : -1,
            onFocus: () => {
              held.current = { key, items: props.items };
              setFocusKey(key);
            },
            onBlur: (e: FocusEvent<HTMLElement>) => {
              if (document.activeElement !== e.currentTarget) held.current = null;
            },
            onKeyDown: (e: KeyboardEvent<HTMLElement>) => keyDown(e, i),
            onClick: (e: MouseEvent<HTMLElement>) => press(item, e.detail === 0),
          };
          return item.kind === "header" ? (
            <div
              key={key}
              {...common}
              aria-expanded={!item.folded}
              style={{ ...LINE, ...slot(i * ROW_PX), justifyContent: "flex-start", gap: theme.space(2), borderBottom: `${theme.line.border}px solid ${theme.color.border}`, color: theme.color.text }}
            >
              <span aria-hidden style={{ flex: "none", color: theme.color.textMuted, display: "inline-flex" }}>
                <Icon name={item.folded ? "chevronRight" : "chevronDown"} />
              </span>
              <span style={{ fontSize: theme.font.input, fontWeight: theme.weight.bold }}>{item.title}</span>
              <span style={{ fontSize: theme.font.body14, color: theme.color.textMuted }}>{item.count}</span>
            </div>
          ) : (
            <div
              key={key}
              {...common}
              {...(item.row.floor !== undefined ? { [OTHER_FLOOR_ROW_ATTR]: item.row.id } : {})}
              title={`Show ${item.row.name} on the map`}
              style={{ ...LINE, ...slot(i * ROW_PX), gap: theme.space(3), color: theme.color.text, paddingLeft: theme.space(8) }}
            >
              <span style={{ flex: 1, minWidth: 0, display: "grid", gap: theme.space(0.5), textAlign: "left", lineHeight: theme.leading.tight }}>
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: theme.font.input, fontWeight: theme.weight.strong }}>{item.row.name}</span>
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: theme.font.small, color: theme.color.textMuted }}>{item.row.detail}</span>
              </span>
              {item.row.mark ? <Mark text={item.row.mark} /> : null}
            </div>
          );
        })}
      </div>
    </>
  );
}

const HIDDEN: CSSProperties = { position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" };

/** Where a line sits in the windowed list. */
function slot(top: number) {
  return { position: "absolute" as const, top, left: 0, right: 0, height: ROW_PX };
}

/** A line, filling its slot. A line is not a button, whose role a tree item must not take, so it draws like one. */
const LINE = {
  width: "100%",
  height: "100%",
  boxSizing: "border-box" as const,
  display: "flex",
  alignItems: "center",
  padding: `0 ${theme.space(3)}px 0 ${theme.space(1)}px`,
  fontFamily: theme.font.body,
  fontSize: theme.font.body14,
  cursor: "pointer",
  textAlign: "left" as const,
};

/**
 * What players get, as a muted Tag: nothing here is an error, only a fact
 * about the table. A mark can hold a member's name ("Only Pat"), up to 80
 * characters, so its text is cut with an ellipsis before it can crowd out
 * the row's own name. The whole text stays in the row's name and tooltip.
 */
function Mark(props: { text: string }) {
  return (
    <Tag title={props.text}>
      <span style={{ display: "block", maxWidth: 160, overflow: "hidden", textOverflow: "ellipsis" }}>{props.text}</span>
    </Tag>
  );
}
