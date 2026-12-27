import { Fragment, useId, useLayoutEffect, useRef, useState, type CSSProperties, type DOMAttributes, type KeyboardEvent, type ReactElement, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { effectiveZoom } from "../features/device/layout.ts";
import { ESCAPE_FIRST } from "../lib/escapeFirst.ts";
import { holdKey } from "../lib/heldKey.ts";
import { theme } from "../lib/theme.ts";
import { letterOf } from "../state/shortcuts.ts";
import { useHeld } from "./Held.tsx";
import { aboutOf, asked, asQuestion } from "./kinds/asking.ts";
import { atWork, LOOKS, wear } from "./kinds/look.ts";
import { menuLine, type MenuDeed } from "./kinds/menuLine.tsx";
import { Said } from "./kinds/Said.tsx";
import type { ActSign } from "./kinds/signs.ts";
import { useAsking } from "./kinds/useAsking.ts";
import { menuAction, openingIndex, typeahead, type Typed } from "./menuKeys.ts";
import { laidGap, menuWidth, tileRows } from "./menuTiles.ts";
import { sectionLabelLook } from "./Panel.tsx";
import { focusInView, usePopoverContext } from "./Popover.tsx";
import { SwitchTrack } from "./SwitchTrack.tsx";

/**
 * A pick list on the shared popover base (docs/design/design-v1-panel-tabs.md
 * 4.4, 5.1 and 5.2): the side panel's More, and Setup and Tools in the
 * toolbar, drawn as tiles (docs/design/design-v1-tool-options.md 5.1 and 5.2),
 * so all three take the same keys. Render it inside a "menu" Popover.
 *
 * `role="menu"` named by `label`, its items `menuitemradio`, the one in
 * use checked, since choosing among them is one choice. An item may be a
 * `menuitemcheckbox` instead, a switch of its own beside that choice, such
 * as More's "Two panels" (docs/design/design-v1-split-panel.md 6), or a plain
 * `menuitem` in a menu of actions with no choice to hold, such as a roll
 * card's asks of the DM. An action may wear the look of its kind of control
 * ("act", "remove"), and a remove asks in its own place first: the menu stays
 * open until the second pick. Any item may be disabled: it takes focus, so its
 * description is heard, and picks nothing. A section's
 * heading is hidden text that names its `role="group"`, and a section may
 * start after a `role="separator"` line. Keys (components/menuKeys.ts):
 * Down and Up, or in tiles also Right and Left, move and wrap, Home and
 * End go to the ends, a letter types ahead, Enter or Space picks. Every
 * key it handles is marked used, so no room shortcut runs while focus is
 * in it. Escape, Tab and Shift+Tab are the base's.
 *
 * Its items are divs, which a disabled fieldset never stops, so a menu
 * opened inside a held group (Held.tsx) holds every item itself: each
 * draws disabled and says so, picks nothing by pointer or key, and drops
 * its press binding. The keys still move through them, and the menu stays
 * open, so it reads as off rather than vanishing under the pointer
 * (D-261101-314).
 */

/**
 * "radio" (the default): one of the menu's one choice. "checkbox": one thing to turn on or off, with a switch at the end of its line, so it never looks like the choice in use.
 * "action": a plain menuitem that does something and holds no state, so it has no checked state to announce.
 * "act" and "remove": an action in the look of its kind of control (kinds/menuLine.tsx), which the menu draws whole, so `glyph`, `content` and `style` are not for them. A remove asks first, by the menu too.
 *
 * One that asks in the menu says what it takes away in `about` (kinds/asking.ts aboutOf), and its line stands at rest again once that changes.
 */
export type MenuAsks = { kind: "remove"; asks?: "again"; about: string } | { kind: "remove"; asks: "step" | "undo"; about?: undefined } | { kind?: "radio" | "checkbox" | "action" | "act"; asks?: undefined; about?: undefined };

type NoAsks = { asks?: undefined; about?: undefined };

/** An act in a menu that holds a choice or a setting too. Its sign says that a tap does something, where words alone would read as one more of those. */
type Signed = NoAsks & ({ kind: "action"; glyph: ReactElement } | ({ kind: "act" } & ActSign));

/** An item of any menu. */
export type MenuItem = MenuFace & (Exclude<MenuAsks, NoAsks> | (NoAsks & { kind?: "radio" | "checkbox" }) | Signed);

/** An item of a menu that holds nothing but acts, where words alone say enough. */
export type MenuAct = MenuFace & (Exclude<MenuAsks, NoAsks> | (NoAsks & { kind: "action" | "act" }));

type AnyItem = MenuFace & MenuAsks;

type MenuFace = {
  id: string;
  /** Its visible name, which typeahead reads. */
  title: string;
  checked?: boolean;
  /** At its end, such as an unread count whose hidden words then join the item's name. */
  badge?: ReactNode;
  /** Its description (`aria-describedby`), such as "Pick again to hide its options." */
  description?: string;
  /** A tile's glyph, above its words, or a row's, before them. */
  glyph?: ReactNode;
  /** An "act" line's sign, or for one that shows something to players or takes it back, the eye. */
  icon?: MenuDeed["icon"];
  players?: MenuDeed["players"];
  /** A "remove" line's sign, a bin unless given. How it asks is its `asks`: "again", in place, unless given. */
  sign?: MenuDeed["sign"];
  /** `aria-disabled`: it stays focusable and picks nothing. */
  disabled?: boolean;
  /** Muted words at a row's end, such as "on top". Hidden from screen readers, since its description says it. */
  note?: string;
  /** The shortcut it does, from state/shortcuts.ts useKeyHint: `title` its hover title with the key, "Fog (F)", and `aria` its `aria-keyshortcuts`. A roll's options keys have no hover title. */
  keys?: { title?: string; aria: string };
  /** Drawn in place of `title`, which still names it for typeahead, such as a roll's name, tags and bonus (docs/design/design-v1-stat-block-rolls.md 4.2). */
  content?: ReactNode;
  /** Merged over the row's own look, such as a proficiency border. */
  style?: CSSProperties;
  /** Data attributes for the item, such as its proficiency mark. */
  data?: Readonly<Record<`data-${string}`, string>>;
  /** Its accessible name (`aria-label`) where its drawn words say less. */
  label?: string;
  /** `aria-busy`: its action waits, and it picks nothing meanwhile. An "act" or a "remove" that may wait gives `false` from the start, and keeps the spinner's room. */
  busy?: boolean;
  /** Said once to a screen reader while an "act" or a "remove" waits: "Deleting". */
  busyWords?: string;
  /** A press binding's handlers (useRollPressBinding). Never an `onClick`: Menu's own click is the one pick (4.7). */
  events?: MenuItemEvents;
};

/** The handlers an item's press binding adds. A click stays Menu's pick, which the binding's window capture listener gates. */
export type MenuItemEvents = Partial<Pick<DOMAttributes<HTMLDivElement>, "onPointerDown" | "onTouchStart" | "onTouchEnd" | "onTouchCancel" | "onLostPointerCapture" | "onContextMenu" | "onKeyDown">>;

export type MenuSection<Item extends AnyItem = MenuItem> = {
  key: string;
  /** A label over the section's items, which names their group. */
  heading?: string;
  /** A plain line before the section, as before Menu in the side panel's More. */
  separator?: boolean;
  items: readonly Item[];
};

/** How an item was picked. */
export type MenuPickBy = "pointer" | "key";

/**
 * What a pick answers: "stay" keeps the menu open for a pick whose result
 * shows in the menu itself, such as a move of the players that asks first
 * or waits on the server (docs/design/design-v1-qol.md 4, C2's move, D-261106-136). Any
 * other answer closes it as ever, so a pick written to return whatever
 * its last call returned still closes.
 */
export type MenuPickResult = unknown;

/**
 * The item focus moves to after a render, or null. Only a change moves
 * it, so the menu's own keys keep their place while the target stands.
 */
export function focusMove(before: string | null, now: string | null): string | null {
  return now !== before ? now : null;
}

/**
 * The item a key opening focuses: by default the checked choice, else the
 * first (openingIndex). `atEdge`: the first item, or the last for Up,
 * for a menu of actions that holds a choice partway down, such as the DM
 * menu's Map phase (docs/design/design-v1-qol.md 7).
 */
export function openingAt(items: readonly AnyItem[], from: "first" | "last", opts: { atEdge?: boolean; skipDisabled?: boolean } = {}): number {
  if (!opts.atEdge) return openingIndex(items, from, opts.skipDisabled);
  return from === "last" ? items.length - 1 : items.length > 0 ? 0 : -1;
}

/** A double tap's span: a menu that covers its anchor ignores a press that starts this soon after it opens (D-261101-313). */
export const COVER_GUARD_MS = 350;

export function Menu(props: {
  /** The menu's name: "More panels", "Setup tools", "Tools". */
  label: string;
  sections: readonly MenuSection[] | readonly MenuSection<MenuAct>[];
  /**
   * The pick. It runs before focus goes back to the anchor, so the anchor
   * names what was picked by then. `by` is "key" for Enter or Space, and for
   * a click with `detail` 0, a reader's activation with no finger down
   * (D-261101-098), else "pointer". "stay" keeps the menu open. `pressedAt`
   * is the press's own time, for a pick that asks first (useAnswers.ts).
   */
  onPick(id: string, by: MenuPickBy, pressedAt: number): MenuPickResult;
  /**
   * The item focus moves to once drawn, whenever this changes: a pick that
   * kept the menu open names the item that took the picked one's place,
   * such as "Show players anyway" (docs/design/design-v1-qol.md 4, C2's move).
   */
  focus?: string | null;
  /** Tiles in rows, for Setup and Tools, where Right and Left move as Down and Up do. */
  tiles?: boolean;
  /** Roll options open at an enabled action. Other menus retain their existing opening rule. */
  skipDisabledOnOpen?: boolean;
  /** A key opening focuses the first item, or the last for Up, never a checked choice inside (openingAt). */
  openAtEdge?: boolean;
  /** Data attributes for the menu element, such as the side panel's `data-tabs-menu`. */
  data?: Readonly<Record<`data-${string}`, string>>;
}) {
  const { handle, setInsideFocus, setFitContent, placed } = usePopoverContext();
  const held = useHeld();
  const tiles = props.tiles === true;
  const ids = useId();
  const items: readonly AnyItem[] = props.sections.flatMap((s): readonly AnyItem[] => s.items);
  const nodes = useRef(new Map<string, HTMLDivElement>());
  const root = useRef<HTMLDivElement | null>(null);
  const typed = useRef<Typed | null>(null);
  const [openedAt] = useState(() => performance.now());
  const guarded = useRef(false);

  const canPick = (it: AnyItem | undefined) => !held && it?.disabled !== true && it?.busy !== true;
  const asking = useAsking<string>(
    (id) => {
      const it = items.find((item) => item.id === id);
      return it && asksAgain(it) && canPick(it) ? aboutOf(it.about, it.label ?? it.title) : null;
    },
    (id, target) => nodes.current.get(id)?.contains(target) === true,
  );

  const focusItem = (index: number) => {
    const item = items[index];
    const node = item ? nodes.current.get(item.id) : undefined;
    if (node) focusInView(node);
  };

  useLayoutEffect(() => {
    setInsideFocus((from) => focusItem(openingAt(items, from, { atEdge: props.openAtEdge, skipDisabled: props.skipDisabledOnOpen })), tiles);
    return () => setInsideFocus(null);
  });

  // In the commit that drew the target, so focus never falls to the page from an item that left with the pick.
  const focusTarget = props.focus ?? null;
  const lastTarget = useRef(focusTarget);
  useLayoutEffect(() => {
    const id = focusMove(lastTarget.current, focusTarget);
    lastTarget.current = focusTarget;
    const node = id === null ? undefined : nodes.current.get(id);
    if (!node) return;
    focusInView(node);
    // The item's own lines may place the box again, from its top (Popover.tsx contentKey), so it is brought into view once that is done.
    const frame = requestAnimationFrame(() => {
      if (document.activeElement === node) focusInView(node);
    });
    return () => cancelAnimationFrame(frame);
  }, [focusTarget]);

  /*
   * The popover calls this as it places its box (Popover.tsx
   * setFitContent), with `room`: the widest content the box may hold, its
   * widest box less its padding and border.
   *
   * Rows: a row's label has a zero flex basis, so left to itself the box
   * would hug the shortest words. So the menu and each row are measured at
   * their own max-content widths, with ROWS_WIDTH cleared first, and the
   * menu takes the widest of them, capped at `room` (menuWidth), in
   * ROWS_WIDTH.
   *
   * Tiles: a wrapping row of tiles cannot balance itself in CSS: its last
   * row may hold one tile alone, and the box keeps the width of the full
   * row above. So each section's tiles are measured at their own widths
   * against the room the box gives them (the menu's own width, which the
   * box caps), and take the width cap tileRows picks, in TILES_WIDTH. The
   * box then measures the rows they settle into.
   *
   * Either width is a custom property React never writes, so a render
   * while the menu is open keeps it. It refreshes only when the popover
   * places the box, so an item whose width changes while the menu is open
   * keeps the width it had.
   */
  useLayoutEffect(() => {
    setFitContent((room) => {
      const menu = root.current;
      if (!menu) return;
      if (!tiles) {
        // Measure whole rows before constraining them. A flex label's zero basis can otherwise make the popover hug its shortest words.
        menu.style.removeProperty(ROWS_WIDTH);
        const zoom = effectiveZoom(menu);
        const widths = [menu.getBoundingClientRect().width / zoom];
        for (const node of nodes.current.values()) {
          node.style.width = "max-content";
          widths.push(node.getBoundingClientRect().width / zoom);
          node.style.width = "";
        }
        menu.style.setProperty(ROWS_WIDTH, `${menuWidth(widths, room)}px`);
        return;
      }
      for (const row of menu.querySelectorAll<HTMLElement>("[data-rvtt-tiles]")) {
        row.style.removeProperty(TILES_WIDTH);
        const zoom = effectiveZoom(row);
        const rects = [...row.children].map((tile) => tile.getBoundingClientRect());
        // The gap as laid out between two tiles of one row: the browser snaps a zoomed gap to its layout unit, so the computed one runs over under zoom.
        const gap = laidGap(rects, (parseFloat(getComputedStyle(row).columnGap) || 0) * zoom);
        const { width } = tileRows(rects.map((r) => r.width), gap, menu.getBoundingClientRect().width);
        // Half a pixel over the widest row, so rounding never sends its last tile down. The next tile is a whole tile wider.
        if (width !== null) row.style.setProperty(TILES_WIDTH, `${width / zoom + 0.5}px`);
      }
    });
    return () => setFitContent(null);
  });

  /*
   * The pick runs first and its render commits at once, then focus goes to
   * the anchor and the menu closes. So the anchor already names the pick
   * when focus reaches it ("Monsters, tab, selected"), and focus never
   * falls to the page between the item going and the anchor taking it. A
   * pick that answers "stay" leaves the menu open, focus where its render
   * put it.
   */
  const pick = (id: string, by: MenuPickBy, pressedAt: number) => {
    const it = items.find((item) => item.id === id);
    if (!canPick(it)) return;
    if (asksAgain(it)) {
      // The question goes as the focus leaves its line, and iOS Safari may not have put it there. Focus first: what another line has asked goes with it.
      const node = nodes.current.get(id);
      if (node) focusInView(node);
      if (asking.tap(id, pressedAt, by) !== "remove") return;
    }
    const result = flushSync(() => props.onPick(id, by, pressedAt));
    if (result !== "stay") handle.close("pick");
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented) return;
    if (e.key === "Escape" && asking.asks !== null) {
      // The popover leaves this one to the line that has asked (lib/escapeFirst.ts), and the next closes it.
      e.preventDefault();
      e.stopPropagation();
      asking.letGo();
      return;
    }
    const focused = items.findIndex((item) => nodes.current.get(item.id) === document.activeElement);
    const action = menuAction({ key: e.key, letter: letterOf(e), ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey }, focused, items.length, tiles, (i) => held || items[i]?.disabled === true);
    if (action.type === "none") return;
    e.preventDefault();
    if (action.type === "focus") focusItem(action.index);
    else if (action.type === "pick") {
      // A key held down is one press. Its repeats never answer what it has asked, and as it is let go it presses nothing that the pick gave the focus to, such as the button the menu closes back to.
      if (!e.repeat) {
        holdKey(e);
        pick(items[action.index]!.id, "key", e.timeStamp);
      }
    } else {
      const next = typeahead(
        typed.current,
        action.letter,
        e.timeStamp,
        items.map((item) => item.title),
        focused,
      );
      typed.current = next.typed;
      if (next.index !== null) focusItem(next.index);
    }
  };

  /*
   * A menu slid back over its anchor to stand whole (popoverPlace's
   * `covers`) puts a row where the anchor was, so a fast second tap aimed
   * at the anchor would pick that row. A press that starts that soon after
   * the menu opens neither picks nor starts the row's press binding. A key,
   * and any later press, acts as ever. `covers` is read only where the
   * placement gives it.
   */
  const coverGuards = () => {
    const at = placed.current;
    const covers = at !== null && "covers" in at && at.covers === true;
    return covers && performance.now() - openedAt < COVER_GUARD_MS;
  };

  const item = (it: AnyItem) => {
    const checked = it.checked === true;
    const checkbox = it.kind === "checkbox";
    const disabled = held || it.disabled === true;
    // AbilityMenu's rows roll from their press binding (a long press, ContextMenu, Shift+F10) without a pick, and their owner's own disabled never learned the held group.
    const events = held ? undefined : it.events;
    const described = it.description ? `${ids}-${it.id}` : undefined;
    const armed = asking.asks === it.id;
    const line = isDeed(it) ? menuLine(it, { off: disabled, armed }) : null;
    const plain = it.kind === "action" || line !== null;
    // A switch says that it is on by its track, not by its row.
    const chosen = checked && !checkbox;
    const state = disabled ? (chosen ? "offChosen" : "off") : it.busy ? atWork(chosen) : chosen ? "chosen" : "rest";
    // A tile is no line: an actLine's words stand on one edge with those around it, and a tile's stand in its middle.
    const { style: look, ...marks } = wear(plain ? (tiles ? "actQuiet" : "actLine") : checkbox ? "turnOn" : "choose", state, LOOKS.choose);
    return (
      // A binding's handlers go first, so Menu's own click below stays the one pick (docs/design/design-v1-stat-block-rolls.md 4.7).
      <div
        key={it.id}
        {...it.data}
        {...events}
        // An item with an edge of its own, such as a proficiency's, keeps it under a mouse.
        {...(line?.marks ?? (it.style ? null : marks))}
        {...{ [ESCAPE_FIRST]: armed ? "" : undefined }}
        onBlur={() => {
          if (armed) asking.letGo();
        }}
        onPointerDown={(e) => {
          guarded.current = coverGuards();
          if (!guarded.current) events?.onPointerDown?.(e);
        }}
        ref={(node) => {
          if (node) nodes.current.set(it.id, node);
          else nodes.current.delete(it.id);
        }}
        role={checkbox ? "menuitemcheckbox" : plain ? "menuitem" : "menuitemradio"}
        aria-checked={plain ? undefined : checked}
        aria-disabled={disabled || undefined}
        aria-busy={it.busy || undefined}
        aria-label={it.label !== undefined && armed ? asQuestion(it.label) : it.label}
        aria-describedby={described}
        aria-keyshortcuts={it.keys?.aria}
        title={it.keys?.title}
        tabIndex={-1}
        onClick={(e) => {
          const by = e.detail === 0 ? "key" : "pointer";
          const ignored = guarded.current && by === "pointer";
          guarded.current = false;
          if (!ignored) pick(it.id, by, e.timeStamp);
        }}
        style={line ? line.style : { ...look, ...(tiles ? TILE : ROW), ...it.style }}
      >
        {tiles && !line ? (
          <>
            {it.glyph ? <span aria-hidden style={{ display: "grid", placeItems: "center" }}>{it.glyph}</span> : null}
            {it.content ?? <span>{it.title}</span>}
          </>
        ) : (
          <>
            {it.glyph && !line ? <span aria-hidden style={{ display: "grid", placeItems: "center", flex: "none" }}>{it.glyph}</span> : null}
            {/* Unlike anywhere, break-word preserves the intrinsic word width while keeping a name longer than the cap inside the menu. */}
            {line?.words ?? it.content ?? <span style={{ flex: "1 1 auto", minWidth: 0, whiteSpace: "normal", overflowWrap: "break-word", wordBreak: "normal" }}>{it.title}</span>}
            {it.note ? (
              // An item that is off draws every word dim, its note too, which says why it is off (docs/design/design-v1-look-pass-1.md 1).
              // In a menu too narrow for both, the note wraps down to its longest word before the title gives anything: beside a switch, "Follow me" was cut inside its words.
              <span aria-hidden style={{ flex: "0 100000 auto", whiteSpace: "normal", textAlign: "end", color: disabled ? theme.color.textDisabled : theme.color.textMuted, fontSize: theme.font.small, fontWeight: theme.weight.regular }}>
                {it.note}
              </span>
            ) : null}
            {it.badge}
            {checkbox ? <SwitchTrack on={checked} disabled={disabled} /> : null}
          </>
        )}
        {/* Hidden, so it is no part of the item's name, and still its description. */}
        {described ? (
          <span id={described} hidden>
            {it.description}
          </span>
        ) : null}
      </div>
    );
  };

  const group = (section: MenuSection<AnyItem>) => {
    const content = tiles ? (
      // Capped by the popover's placing where the tiles do not fit one row (TILES_WIDTH).
      <div data-rvtt-tiles="" style={{ display: "flex", flexWrap: "wrap", gap: theme.space(1), maxWidth: `var(${TILES_WIDTH}, none)` }}>
        {section.items.map(item)}
      </div>
    ) : (
      section.items.map(item)
    );
    if (!section.heading) return content;
    const headingId = `${ids}-${section.key}`;
    return (
      <div role="group" aria-labelledby={headingId} style={{ display: "grid", gridTemplateColumns: tiles ? undefined : "minmax(0, 1fr)" }}>
        <div id={headingId} aria-hidden style={{ ...sectionLabelLook(), padding: `${theme.space(2)}px ${theme.space(3)}px ${theme.space(1)}px`, borderInline: HEADING_SIDES }}>
          {section.heading}
        </div>
        {content}
      </div>
    );
  };

  const menu = (
    // The columns here and in each group must shrink below a word's intrinsic width so break-word can keep a long name within the cap.
    <div {...props.data} ref={root} role="menu" id={handle.contentId} aria-label={props.label} onKeyDown={onKeyDown} style={{ display: "grid", gridTemplateColumns: tiles ? undefined : "minmax(0, 1fr)", gap: tiles ? theme.space(2) : 0, width: tiles ? undefined : `var(${ROWS_WIDTH}, auto)`, maxWidth: tiles ? undefined : "100%" }}>
      {props.sections.map((section) => (
        <Fragment key={section.key}>
          {section.separator ? <div role="separator" style={{ height: theme.line.border, margin: `${theme.space(1)}px 0`, background: theme.color.border }} /> : null}
          {group(section)}
        </Fragment>
      ))}
    </div>
  );
  const speaks = items.some((it) => asksAgain(it) || (isDeed(it) && it.busyWords !== undefined));
  const asks = items.find((it) => it.id === asking.asks);
  const waits = items.find((it) => isDeed(it) && it.busy === true);
  return (
    <>
      {menu}
      {/* Beside the menu, whose own children may only be its items. */}
      {speaks ? <Said asks={asks ? asked(asks.label ?? asks.title) : ""} busy={waits !== undefined} busyWords={waits?.busyWords} /> : null}
    </>
  );
}

function isDeed(it: AnyItem): it is AnyItem & MenuDeed {
  return it.kind === "act" || it.kind === "remove";
}

/** Whether a first pick turns the line into its question. */
function asksAgain(it: AnyItem | undefined): boolean {
  return it?.kind === "remove" && (it.asks ?? "again") === "again";
}

/** The custom property that caps a section's row of tiles where they wrap, set as the popover places its box. */
const TILES_WIDTH = "--rvtt-tiles-width";

/** The measured row width survives renders until the popover places the menu again. */
const ROWS_WIDTH = "--rvtt-menu-width";

/**
 * A heading's sides: the border every row draws, clear until it is pressed,
 * so the heading's words start where the rows' words do. A zoomed border
 * is rounded down to a whole pixel and padding is not, so a pixel of
 * padding in its place stood the words 2 px apart at 200%.
 */
const HEADING_SIDES = `${theme.line.border}px solid transparent`;

/** A list item: 44 px tall, the menu's full width, its badge at the end, as the phone's list of panels has it. */
const ROW = {
  display: "flex",
  alignItems: "center",
  gap: theme.space(2),
  minHeight: theme.touch,
  padding: `0 ${theme.space(3)}px`,
  borderRadius: theme.radius.md,
  whiteSpace: "nowrap",
  fontSize: theme.font.body14,
  fontWeight: theme.weight.strong,
} as const;

/**
 * A tile (docs/design/design-v1-tool-options.md 7.2): words with a glyph above
 * where one exists, as the toolbar's buttons have them. Its side padding
 * is 4 px, as above and below, so the DM's five setup tools stand in one
 * row from a 430 px phone up: at 8 px they needed 4 px more than a 440 px
 * phone gives. The 60 px minimum and the gap still keep two tiles' words
 * apart.
 */
const TILE = {
  display: "grid",
  justifyItems: "center",
  alignContent: "center",
  gap: theme.space(1),
  minWidth: theme.layout.popover.tile,
  minHeight: theme.layout.popover.tile,
  padding: theme.space(1),
  borderRadius: theme.radius.md,
  textAlign: "center",
  fontSize: theme.font.small,
  fontWeight: theme.weight.strong,
} as const;
