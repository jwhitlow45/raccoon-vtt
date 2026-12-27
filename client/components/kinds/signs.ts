import type { CSSProperties } from "react";
import { theme } from "../../lib/theme.ts";
import type { IconName } from "../Icon.tsx";

/**
 * The signs a kind wears, which tell what a tap does before the words do.
 * No other control may wear one, so a caller's own icon can be any but
 * these.
 */
export const SIGNS = {
  /** What deletes. */
  bin: "delete",
  /** A person or a device leaves: sign out, remove a member. */
  door: "leave",
  /** A password changes, and whoever came in with the old one is out. */
  key: "key",
  /** A link is replaced, and the old one stops working. */
  link: "link",
  /** What is under way ends: a fight. */
  flag: "flag",
  /** A creature is marked dead, as the map crosses out its token. */
  dead: "dead",
  /** It shows something to players. */
  seen: "shown",
  /** It takes that back. */
  unseen: "hidden",
  add: "plus",
  opens: "chevronDown",
  opened: "chevronUp",
  goes: "chevronRight",
  out: "external",
  back: "back",
  close: "close",
  /** Three dots, which stand for the arrow of an Open on a row. */
  dots: "more",
  /** Three lines, the same for a page's menu. */
  lines: "panels",
  check: "check",
} as const satisfies Record<string, IconName>;

type SignName = (typeof SIGNS)[keyof typeof SIGNS];

/** What a sign's 24 unit square leaves empty before and after its paint. What stands on an edge is the paint, not the square. */
const AIR: Partial<Record<IconName, readonly [number, number]>> = {
  plus: [4, 4],
  chevronDown: [4, 4],
  chevronUp: [4, 4],
  chevronRight: [8, 7],
  back: [7, 8],
  close: [5, 5],
  check: [4, 4],
  external: [2, 2],
  more: [3, 3],
  panels: [3, 3],
};

/** How far a sign drawn at `size` stands past an edge, in px, so that its paint ends on it. */
export function signHang(name: IconName, side: "start" | "end", size: number): number {
  return ((AIR[name]?.[side === "start" ? 0 : 1] ?? 0) * size) / 24;
}

/** For the arrow that ends a line: its paint stands on the edge the switches and boxes of the lines around it end on. */
export function atTheEnd(name: IconName): CSSProperties {
  return { flex: "none", marginInlineEnd: -signHang(name, "end", theme.icon.sm) };
}

/**
 * An icon that says what a control is about. Never a kind's own sign, and
 * not `viewAs`, an eye in a frame: "View as Mara" wears `person`.
 */
export type OwnIcon = Exclude<IconName, SignName | "viewAs">;

/**
 * One icon in its two forms, for what a TurnOnInBar turns on or off. The eye
 * is a sign of who sees a thing, so it comes only as the pair and keeps its
 * meaning: open for everyone, crossed for the DM alone. So a control named
 * "Secret" is crossed while it is on.
 */
export type IconPair = { on: OwnIcon; off: OwnIcon } | { on: typeof SIGNS.seen; off: typeof SIGNS.unseen } | { on: typeof SIGNS.unseen; off: typeof SIGNS.seen };

/**
 * What stands before red words, since red alone is no sign for who can't
 * tell it from white: `bin` for what is deleted, `door` where a person or a
 * device leaves, `key` for a password and `link` for a link that stop
 * working, `flag` for ending what is under way, `dead` for marking a
 * creature dead. The skull stays the sign of Monsters. `seen` and `unseen`
 * are for what wipes a scene's fog: the eye says what players see after it.
 */
export type RemoveSign = "bin" | "door" | "key" | "link" | "flag" | "dead" | "seen" | "unseen";

/**
 * What else stands before the red answer to a question that costs something
 * and deletes nothing by its name: `lower` for a level that goes down,
 * `earlier` for what goes back to how it was, `over` for what begins again
 * from nothing, and `starts` for what starts without what would have kept it
 * safe. None is a sign of a kind's own, so a
 * control that is about the same thing may wear it too.
 */
const LOSSES = { lower: "arrowDown", earlier: "undo", over: "retry", starts: "play" } as const satisfies Record<string, OwnIcon>;

/** What the red answer to a question may wear, and the control that asks it. */
export type LossSign = RemoveSign | keyof typeof LOSSES;

export function lossSign(sign: LossSign): IconName {
  return sign in LOSSES ? LOSSES[sign as keyof typeof LOSSES] : SIGNS[sign as RemoveSign];
}

/**
 * A control that shows something to players, or takes it back, wears the
 * eye or the crossed eye before its words. Nothing else does: seeing the
 * room as a player does shows a person.
 */
export type Players = "show" | "hide";

export function playersSign(players: Players): IconName {
  return players === "show" ? SIGNS.seen : SIGNS.unseen;
}

/**
 * What an act wears where it has no box and stands among settings or texts:
 * a line of ⋯ or of a menu that holds a choice too. Words alone would read
 * as one more of those, and not say that a tap does something.
 */
export type ActSign = { icon: OwnIcon; players?: undefined } | { icon?: undefined; players: Players };
