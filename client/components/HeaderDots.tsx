import { useLayoutEffect, type CSSProperties, type ReactElement, type RefObject } from "react";
import { uiScale } from "../features/device/settings.ts";
import { subpageKey, type PanelHeader } from "../features/panels.ts";
import { KIND_SIZES } from "../lib/kindLooks.ts";
import { theme } from "../lib/theme.ts";
import { Open } from "./kinds/Open.tsx";
import { SIGNS, signHang, type ActSign } from "./kinds/signs.ts";
import { Menu, type MenuAsks, type MenuItem, type MenuPickBy, type MenuPickResult, type MenuSection } from "./Menu.tsx";
import { Popover, usePopover } from "./Popover.tsx";

/**
 * What a panel's page can have done to it that is no part of the page:
 * Delete encounter, Duplicate. A panel names it through usePanelHeader
 * (features/panels.ts), and the header holds it behind three dots.
 *
 * `label` names the dots and their menu, and says of what they hold more:
 * "More for this encounter". An item is an Act or a Remove, as components/
 * Menu.tsx takes them. The menu draws them and asks before a remove, so
 * `onPick` hears only what is to be done. The pick has focus at that moment
 * and is gone right after, so a pick that opens a dialog hands `dots` on as
 * where focus goes back to.
 */
export type HeaderMenu = {
  label: string;
  items: readonly HeaderMenuItem[];
  onPick(id: string, by: MenuPickBy, dots: RefObject<HTMLElement | null>): MenuPickResult;
};

export type HeaderMenuItem = Pick<MenuItem, "id" | "title" | "label" | "description" | "note" | "disabled" | "busy" | "busyWords" | "sign"> & (({ kind: "act"; asks?: undefined; about?: undefined } & ActSign) | Extract<MenuAsks, { kind: "remove" }>);

/** The acts first, and what takes something away under a line, last. */
export function headerSections(items: readonly HeaderMenuItem[]): MenuSection[] {
  const acts = items.filter((it) => it.kind === "act");
  const removes = items.filter((it) => it.kind === "remove");
  return [...(acts.length > 0 ? [{ key: "acts", items: acts }] : []), ...(removes.length > 0 ? [{ key: "removes", separator: acts.length > 0, items: removes }] : [])];
}

/** The whole screen, in the chrome's own px. */
function screenBound() {
  const scale = uiScale();
  return { left: 0, top: 0, right: window.innerWidth / scale, bottom: window.innerHeight / scale };
}

/**
 * The dots of a panel's page, for the header around it (SheetHeader
 * `dots`), or null for a page with no menu. Each page has its own: one that
 * takes another's place never takes over its open menu, or what a Remove in
 * it has asked. `last` says that nothing stands after them in the header.
 */
export function pageDots(page: PanelHeader | null | undefined, last = false): ReactElement | null {
  return page?.menu ? <HeaderDots key={subpageKey(page)} menu={page.menu} last={last} /> : null;
}

/** The dots themselves. What shows one thing after another gives each its own by a key. */
function HeaderDots(props: { menu: HeaderMenu; last?: boolean }) {
  const { menu } = props;
  const popover = usePopover({ kind: "menu" });
  const { open, box } = popover;
  useLayoutEffect(() => {
    // The box stands in the header, by which a sheet is dragged. A drag on the menu is the menu's own (lib/sheetSwipe.ts startsOn), as on a roll's.
    if (open) box.current?.setAttribute("data-roll-mode-menu", "");
  }, [open, box]);
  return (
    <>
      <span style={{ flex: "none", display: "flex", ...(props.last ? ON_THE_EDGE : null) }}>
        <Open {...popover.anchorProps} open={open} sign="dots">
          {menu.label}
        </Open>
      </span>
      <Popover handle={popover} side="below" flip bound={screenBound}>
        <Menu label={menu.label} sections={headerSections(menu.items)} onPick={(id, by) => menu.onPick(id, by, popover.anchor)} />
      </Popover>
    </>
  );
}

/** Past the header's side padding, so that their paint ends where the rows under the header end. The ring goes inside there, since the panel's own edge would cut it. */
const ON_THE_EDGE: CSSProperties = {
  marginInlineEnd: theme.space(4) - theme.space(2) - KIND_SIZES.hang - signHang(SIGNS.dots, "end", theme.icon.md),
  ["--rvtt-ring-offset" as string]: "-2px",
};
