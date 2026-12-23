import { useId, useLayoutEffect, useRef, type ReactElement, type ReactNode } from "react";
import type { Token } from "#shared/model.ts";
import { Act, Go, Line, Open, OpenLine } from "../components/kinds/index.ts";
import type { OwnIcon } from "../components/kinds/signs.ts";
import { headerSections } from "../components/HeaderDots.tsx";
import { Menu } from "../components/Menu.tsx";
import { Popover, usePopover, type Rect } from "../components/Popover.tsx";
import { uiScale } from "../features/device/settings.ts";
import { usePreview } from "../features/dm/previewContext.ts";
import { useTokenPlayers, viewAsSlot } from "../features/dm/viewAs.tsx";
import { usePanelFolds } from "../features/tokens/panelFolds.ts";
import { theme } from "../lib/theme.ts";
import { useScoped } from "../state/scope.ts";

/*
 * What a card over the map draws around its rows: the menu in its header,
 * and the part that folds (docs/design/controls-layout.md).
 */

/** The gap between two groups of a card, which its sides have too. In a group it is 4 px. */
export const CARD_GAP = theme.space(3);

/** Hide and Show say what a tap does, in one width. The tag "Hidden from players" says how it is. */
export const HIDE_OR_SHOW = [
  { words: "Hide", players: "hide" },
  { words: "Show", players: "show" },
] as const;

/** What a token's card can go to beside its stat block, which is always one tap (TokenActionBar.tsx PlayRow): its panel, and for the DM the room as a player of it sees it. */
type Way = { id: string; title: string; icon: OwnIcon; action?: string; go(from: HTMLElement | null): void };

function useWays(props: WaysProps): Way[] {
  const players = useTokenPlayers(props.token);
  const viewAs = useScoped(viewAsSlot);
  return [
    ...(props.details ? [{ id: "details", title: "Details", icon: "token" as const, go: props.onDetails }] : []),
    ...players.map((p): Way => ({ id: `view-as:${p.id}`, title: `View as ${p.name}`, icon: "person", action: `view-as:${p.id}`, go: (from) => viewAs.open({ kind: "member", memberId: p.id, name: p.name, returnFocus: from }) })),
  ];
}

/** `details` is false where Details stands in the card itself. With no player to view as, nothing is left for the dots then, and none are drawn. */
type WaysProps = { token: Token; name: string; details: boolean; onDetails(): void };

/** The dots in a token's header. `onOpen` hears whether the menu is open, so the card can stand over the notices while it is. */
export function CardMenu(props: WaysProps & { onOpen(open: boolean): void }): ReactElement | null {
  const ways = useWays(props);
  const popover = usePopover({ kind: "menu" });
  const { open, box } = popover;
  const { onOpen } = props;
  // In a layout effect, so the card stands over the notices in the commit that shows the menu, not a task later.
  useLayoutEffect(() => {
    onOpen(open);
    // The menu stands in the header, by which the card is dragged. A press on the menu is the menu's own.
    if (open) box.current?.setAttribute("data-roll-mode-menu", "");
    return () => onOpen(false);
  }, [open, box, onOpen]);
  const dots = useRef<HTMLSpanElement>(null);
  const label = `More for ${props.name}`;
  if (ways.length === 0) return null;
  return (
    <>
      <span ref={dots} style={{ flex: "none", display: "flex" }}>
        <Open {...popover.anchorProps} open={open} sign="dots">
          {label}
        </Open>
      </span>
      <Popover handle={popover} side="below" flip bound={screenBound}>
        <div style={{ maxWidth: theme.layout.listCap }}>
          <Menu
            label={label}
            sections={headerSections(ways.map((w) => ({ kind: "act", id: w.id, title: w.title, icon: w.icon })))}
            onPick={(id) => ways.find((w) => w.id === id)?.go(dots.current?.querySelector("button") ?? null)}
          />
        </div>
      </Popover>
    </>
  );
}

/** The same ways as buttons in the card, where its header has no room for the menu. */
export function CardWays(props: WaysProps) {
  const ways = useWays(props);
  if (ways.length === 0) return null;
  return (
    <Line dense label="Read more">
      {ways.map((w) =>
        w.action === undefined ? (
          <Go key={w.id} onClick={(e) => w.go(e.currentTarget)}>
            {w.title}
          </Go>
        ) : (
          <Act key={w.id} icon="person" data-rvtt-action={w.action} onClick={(e) => w.go(e.currentTarget)}>
            {w.title}
          </Act>
        ),
      )}
    </Line>
  );
}

/**
 * What a night needs a few times, folded behind More on a wide window, as
 * this device left it. An upright phone's open card scrolls and has no More
 * (`folds` false), and then it all stands there.
 */
export function CardMore(props: { folds: boolean; holds: string; children: ReactNode }) {
  const { folds, slot } = usePanelFolds();
  const preview = usePreview() !== null;
  const bodyId = useId();
  const open = !props.folds || folds["card.more"];
  const body = open ? (
    <div id={bodyId} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: CARD_GAP }}>
      {props.children}
    </div>
  ) : null;
  if (!props.folds) return body;
  return (
    <>
      {/* The line over it parts what is used all the time from what is not. */}
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", borderTop: `${theme.line.border}px solid ${theme.color.border}` }}>
        <OpenLine level={2} open={open} controls={bodyId} value={props.holds} onClick={() => slot.tap("card.more", !open, !preview)}>
          More
        </OpenLine>
      </div>
      {body}
    </>
  );
}

function screenBound(): Rect {
  const scale = uiScale();
  return { left: 0, top: 0, right: window.innerWidth / scale, bottom: window.innerHeight / scale };
}
