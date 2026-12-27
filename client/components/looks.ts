import type { CSSProperties } from "react";
import { theme } from "../lib/theme.ts";

/*
 * The accent's ring and edge for what draws its own chosen look, such as a
 * card, a row or a tile. Every other control is a kind, whose look is
 * kinds/look.ts (docs/design/design-v1-visual.md 2.2 and 2.3). This file
 * holds no whole look of a control.
 *
 * Disabled swaps colors and keeps the shape. It never fades by opacity:
 * at half opacity a yellow fill turned olive and a green one murky, which
 * read as a broken color rather than "not yet".
 */

/*
 * The focus ring of a control whose own fill or edge is the accent. The
 * accent ring would lie on the accent (1.0:1 around a primary button) or
 * beside an edge of the same color (a chosen option in Light), so such a
 * control rings in the text color instead: 15:1 on either scheme's
 * ground. `--rvtt-focus-edge` lets a container pick the color its own
 * ground needs, as ink in the highlight notice and the board's cream on
 * the board (lib/theme.ts ON_BOARD_STYLE, BOARD_SCOPE).
 */
export const FOCUS_ON_ACCENT = `var(--rvtt-focus-edge, ${theme.color.text})`;

/**
 * The chosen edge's second pixel, inside the border, so a chosen option's
 * accent edge is 2 px in both schemes with nothing moving. It reads
 * `--rvtt-edge`, so globals.css can keep it under the board's halo and
 * after a pointer, where it replaces the element's own shadow.
 */
export const EDGE_SHADOW = "inset 0 0 0 1px var(--rvtt-edge, transparent)";

/** For an accent fill: the ring only. Custom properties are valid in a style object, but CSSProperties does not list them, so these are plain records that spread into one. */
export const ACCENT_FILL_STYLE: Readonly<Record<string, string>> = { "--rvtt-focus": FOCUS_ON_ACCENT };
export const ACCENT_FILL: CSSProperties = ACCENT_FILL_STYLE;

/** For a 1 px accent border that marks a choice: the ring, and the second pixel of edge. A control that draws its own 2 px border takes `ACCENT_FILL` alone. */
export const ACCENT_EDGE_STYLE: Readonly<Record<string, string>> = { ...ACCENT_FILL_STYLE, "--rvtt-edge": theme.color.accent, boxShadow: EDGE_SHADOW };
export const ACCENT_EDGE: CSSProperties = ACCENT_EDGE_STYLE;
