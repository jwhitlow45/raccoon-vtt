import { createElement, type CSSProperties, type ReactNode } from "react";
import { Icon } from "../../../components/Icon.tsx";
import { MEMBER_COLOR_NAMES, MEMBER_COLORS, theme } from "../../../lib/theme.ts";

/**
 * A track's or a playlist's tile (docs/design/design-v1-music-player.md 7,
 * D-261102-967): no art. A rounded square in one of eight fixed tints,
 * picked by a hash of the name, mixed into the raised surface, with the
 * app's music icon or the playlist icon in the text color. Nothing is drawn
 * or generated but the color. A name always gets the same tint, so two
 * copies of one track look alike, and a renamed one may change.
 */

/**
 * The eight tints, before the mix: the member colors' hues less the crest
 * yellow, which is the accent and marks what is chosen, and white. At full
 * strength they mark players, so a tile only ever mixes them in.
 */
const TINT_NAMES = ["Blue", "Green", "Purple", "Pink", "Teal", "Brown", "Coral", "Orange"] as const;
export const TINTS: readonly string[] = TINT_NAMES.map((name) => MEMBER_COLORS.find((c) => MEMBER_COLOR_NAMES[c] === name)!);

/** How much of the tint goes into the raised surface, so the icon keeps 3:1 on every tint in both themes (tile.test.ts). */
export const TINT_SHARE = 0.38;

/** The icon's share of the tile's side. */
export const ICON_SHARE = 0.42;

/** The tint a name gets: a small string hash, case folded, so the same name always has the same one. */
export function tintOf(name: string): string {
  let h = 0;
  for (const ch of name.toLocaleLowerCase()) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return TINTS[h % TINTS.length]!;
}

/** The tile's background, as CSS draws it: the tint mixed into the raised surface in OKLab. */
export function tileBackground(name: string): string {
  return `color-mix(in oklab, ${tintOf(name)} ${Math.round(TINT_SHARE * 100)}%, ${theme.color.surfaceRaised})`;
}

/** Tile sizes (7): 64 in the window's Now playing (48 under 300 px of width), 44 in the Sound group, 40 in Library's rows. */
export const TILE = { now: 64, nowNarrow: 48, group: 44, row: 40 } as const;

export function Tile(props: { name: string; size: number; icon?: "music" | "queue" }): ReactNode {
  const style: CSSProperties = {
    flex: "none",
    width: props.size,
    height: props.size,
    borderRadius: theme.radius.md,
    display: "grid",
    placeItems: "center",
    background: tileBackground(props.name),
    color: theme.color.text,
  };
  return createElement("span", { "aria-hidden": true, "data-music-tile": "", style }, createElement(Icon, { name: props.icon ?? "music", size: Math.round(props.size * ICON_SHARE) }));
}
