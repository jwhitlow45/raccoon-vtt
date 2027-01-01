import type { CSSProperties } from "react";
import { effectLooks, kindLooks, kindParts, type KindColors, type KindLook, type KindName, type KindState, type StateLook } from "../../lib/kindLooks.ts";
import { theme } from "../../lib/theme.ts";
import { EDGE_SHADOW, FOCUS_ON_ACCENT } from "../looks.ts";

/**
 * The kinds of lib/kindLooks.ts in this app's colors, as a component puts
 * them on an element. The colors are CSS variables, so a change of theme or
 * of a member's color restyles every control with no render.
 */
export const KIND_COLORS = {
  ground: theme.color.bg,
  fill: theme.color.surfaceRaised,
  patch: theme.color.softFill,
  edge: theme.color.controlBorder,
  words: theme.color.text,
  wordsQuiet: theme.color.textMuted,
  link: theme.color.accent,
  off: { words: theme.color.textDisabled, edge: theme.color.border },
  accent: { fill: theme.color.accent, words: theme.color.onAccent, tint: theme.color.accentTint },
  danger: { words: theme.color.dangerText, edge: theme.color.danger, tint: theme.color.dangerTint },
  effects: { harm: { edge: theme.color.danger, tint: theme.color.dangerTint }, heal: { edge: theme.color.success, tint: theme.color.successTint } },
} satisfies KindColors;

export const LOOKS = kindLooks(KIND_COLORS);
export const PARTS = kindParts(KIND_COLORS);
/** A choice whose pick hurts or heals. */
export const EFFECT_LOOKS = effectLooks(KIND_COLORS);

/** How far a bin stands from what is tapped often: another control on its line, or a row that goes somewhere. */
export const BIN_CLEAR = 16;

/** A 1 px line inside the edge: a chosen control's second pixel, and a frame's one line. */
const LINE_INSIDE = "inset 0 0 0 1px ";

/** The custom properties a rule in globals.css reads for a state the element itself cannot be asked for: a mouse over it, a finger on it. */
function under(name: "hover" | "press", look: StateLook): Record<string, string> {
  return {
    [`--kind-${name}-fill`]: look.backgroundColor,
    [`--kind-${name}-edge`]: look.borderColor,
    [`--kind-${name}-words`]: look.color,
    [`--kind-${name}-line`]: look.boxShadow ?? "none",
  };
}

/** Work under way changes nothing of what a control says: one that is chosen looks chosen, one that is armed looks armed, and only takes no tap. */
type Worn = KindState | "chosenBusy" | "armedBusy";

/** The state of one that can be both at work and chosen. */
export const atWork = (chosen: boolean, armed = false): Worn => (armed ? "armedBusy" : chosen ? "chosenBusy" : "busy");

/**
 * What an element of a kind wears in a state: spread it on the element.
 *
 * `rest` also carries what a mouse and a press change, for the rules in
 * globals.css that `data-taps` turns on. The ring is the page's own
 * (globals.css), so a container that needs another color still gives it,
 * and only its color on the accent and its place in a frame come from here.
 * `data-chosen`, `data-off` and `data-flat`, words or an icon without a box,
 * are for forced colors, which take fills and shadows away and draw every
 * edge.
 */
export function wear(name: KindName, state: Worn = "rest", look: KindLook = LOOKS[name]): { "data-kind": KindName; "data-taps"?: ""; "data-chosen"?: ""; "data-off"?: ""; "data-flat"?: ""; style: CSSProperties } {
  const { backgroundColor, borderColor, color, boxShadow, outlineColor } = look[state === "chosenBusy" ? "chosen" : state === "armedBusy" ? "armed" : state];
  const inside = look.focus.outlineOffset !== undefined && look.focus.outlineOffset < 0;
  // A ring's halo on the board takes the place of an element's shadow, and repeats this one line from --rvtt-edge (looks.ts EDGE_SHADOW).
  const line = boxShadow?.startsWith(LINE_INSIDE) ? { "--rvtt-edge": boxShadow.slice(LINE_INSIDE.length), boxShadow: EDGE_SHADOW } : boxShadow ? { boxShadow } : null;
  const vars: Record<string, string> = {
    ...(outlineColor === KIND_COLORS.words ? { "--rvtt-focus": FOCUS_ON_ACCENT } : null),
    ...(inside ? { "--rvtt-ring-offset": `${look.focus.outlineOffset}px` } : null),
    ...(state === "rest" ? { ...under("hover", look.hover), ...under("press", look.pressed) } : null),
  };
  return {
    "data-kind": name,
    ...(state === "rest" ? { "data-taps": "" } : null),
    ...(state === "chosen" || state === "chosenBusy" || state === "offChosen" ? { "data-chosen": "" } : null),
    ...(state === "off" || state === "offChosen" ? { "data-off": "" } : null),
    ...(borderColor === "transparent" && isFlat(look) ? { "data-flat": "" } : null),
    style: { ...look.box, backgroundColor, borderColor, color, ...line, fontFamily: theme.font.body, cursor: TAPS.some((s) => s === state) ? "pointer" : "default", ...vars },
  };
}

/** Fill in has no edge either, but its patch is a box. */
function isFlat({ rest }: KindLook): boolean {
  return rest.borderColor === "transparent" && rest.backgroundColor === "transparent";
}

/**
 * The one frame around a ChooseOne or a Step. Its line lies inside, so the
 * frame is as high as the boxes beside it, and the ring of a picked part
 * covers it.
 */
export function framed(off: boolean): CSSProperties {
  const { backgroundColor, borderColor } = off ? PARTS.frameOff : PARTS.frame;
  return { minWidth: 0, maxWidth: "100%", borderRadius: LOOKS.choose.box.borderRadius, backgroundColor, boxShadow: LINE_INSIDE + borderColor };
}

/**
 * A choice of a ChooseOne that a screen draws itself, since it has a
 * picture, a second line or a layout a ChooseOne has no form for. The box
 * around all of them is `framed`, for one always holds, and each has a
 * native radio under RADIO_COVER.
 */
export function optionLook(chosen: boolean, off: boolean, layout: CSSProperties, kind: "choose" | "chooseApart" = "choose") {
  const { style, ...marks } = wear(kind, off ? (chosen ? "offChosen" : "off") : chosen ? "chosen" : "rest");
  return { ...marks, style: { ...style, backgroundClip: "padding-box", ...layout } };
}

/**
 * The room over and under the words of a framed choice's row. A row of one
 * line is 44 px tall around it and so keeps nearly the same, so a row with a
 * second line stands no closer to the frame, nor to its neighbors.
 */
export const ROW_AIR = theme.space(3);

/**
 * A view of a SwitchView that a screen draws itself, since it has a picture.
 * No fill comes up behind it, which would hug the letters.
 */
export function viewLook(shown: boolean, layout: CSSProperties) {
  const { style, ...marks } = wear("view", shown ? "chosen" : "rest");
  return { ...marks, style: { ...style, ...VIEW_HOVER, ...layout } };
}

const VIEW_HOVER: CSSProperties & Record<`--${string}`, string> = {
  "--kind-hover-fill": "transparent",
  "--kind-hover-edge": "transparent",
  "--kind-hover-words": theme.color.text,
  "--kind-press-fill": "transparent",
  "--kind-press-edge": "transparent",
  "--kind-press-words": theme.color.text,
};

/**
 * A tile with a picture over its name, which a screen draws itself: an Act's
 * box at rest, and lit as a Pill that is in while it is the one in hand or
 * already there.
 */
export function pictureTile(lit: boolean, off: boolean, layout: CSSProperties) {
  const { style, ...marks } = wear("pick", off ? (lit ? "offChosen" : "off") : lit ? "chosen" : "rest", TILE);
  return { ...marks, style: { ...style, display: "flex", flexDirection: "column" as const, alignItems: "center", gap: theme.space(1), paddingBlock: theme.space(1), paddingInline: theme.space(1), ...layout } };
}

const TILE: KindLook = { ...LOOKS.act, chosen: LOOKS.pick.chosen, offChosen: LOOKS.pick.offChosen };

/** The radio lies unseen over the whole of its choice, so a tap anywhere on it hits the radio. */
export const RADIO_COVER: CSSProperties = { position: "absolute", inset: 0, width: "100%", height: "100%", margin: 0, opacity: 0, cursor: "inherit" };

/** A control's props without a look of the caller's own. The types refuse one that is written out, and a spread can still carry it. */
export function lookless<P extends object>(props: P): P {
  const { className: _class, style: _style, ...rest } = props as P & { className?: unknown; style?: unknown };
  return rest as P;
}

/** The states in which a tap does something. */
const TAPS: readonly KindState[] = ["rest", "hover", "pressed", "focus", "chosen", "armed"];
