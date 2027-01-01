import { useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type CSSProperties, type RefObject } from "react";
import { flushSync } from "react-dom";
import { useBoardFontEpoch } from "../canvas/boardFont.ts";
import { measureWords } from "../canvas/measureText.ts";
import { cutName, firstLine, MIN_CUT_LETTERS, shownNumber, typedNumber } from "../lib/boardText.ts";
import { labelSuffix, labelText, type Label, type NameTag } from "../lib/labels.ts";

/** What stands right behind a name, as "'s turn", and what of it is left where the name needs the room: nothing, or each shorter form in turn. */
export type After = string | readonly [string, ...string[]];

/**
 * A creature's label with `after` behind it in `room` px: whole where it
 * fits, else with its name cut and its number kept ("Skeleton Wa… 12's
 * turn"), by the board's own rule (lib/boardText.ts cutName). `after` goes
 * before the name has less than four letters, then a disguise's bracket,
 * and then the name's last letters. With no room for one letter the dots
 * stand alone, where they fit: a number by itself beside "Round 6" would read
 * as part of it.
 */
export function cutLabel(label: Label, after: After, room: number, widthOf: (text: string) => number): string {
  const { name: full, ...tag } = label;
  const { base: name, typed } = typedNumber(full, tag);
  const number = tag.as === undefined ? `${typed}${labelSuffix(tag)}` : shownNumber(tag.as, tag).number;
  const afters = typeof after === "string" ? [after, ""] : after;
  const ways: { tag: NameTag; tail: string; least: number }[] = [
    ...afters.map((words) => ({ tag, tail: typed + words, least: MIN_CUT_LETTERS })),
    { tag: {}, tail: number + afters.at(-1)!, least: 1 },
  ];
  for (const way of ways) {
    const whole = `${labelText({ name, ...way.tag })}${way.tail}`;
    if (widthOf(whole) <= room) return whole;
    const cut = cutName(name, way.tag, room - widthOf(way.tail), 1, widthOf, way.least);
    if (cut !== null) return `${cut}${way.tail}`;
  }
  return widthOf("…") <= room ? "…" : "";
}

/**
 * The same label on two lines of `room` px that do not hold all of it. The
 * first is as full as its words allow, and the second is cut with the
 * number behind its dots: "Goblin Skirmisher of" over "the Broken To… 12".
 * A disguise's real name and its shown one run on here, as they do in the
 * lines they are cut from. A title breaks between words alone, so where not
 * even the first word fits that is cut, and the number has the second line
 * to itself: "Gobl…" over "12" says more than "G… 12". A number that no
 * line holds whole goes behind dots, since "123" of "1234" is another one.
 */
export function cutOnTwo(label: Label, room: number, widthOf: (text: string) => number): string[] {
  const { name, ...tag } = label;
  const { base, typed } = typedNumber(name, tag);
  const shown = tag.as === undefined ? null : shownNumber(tag.as, tag);
  const words = shown ? `${base} (as ${shown.base}` : base;
  const tail = shown ? `${shown.number})` : `${typed}${labelSuffix(tag)}`;
  const fits = (text: string) => widthOf(text) <= room;
  if (!fits(words.split(/\s/, 1)[0]!)) return shown || tail === "" ? [cutLabel(label, "", room, widthOf)] : [cutName(base, undefined, room, 1, widthOf, 1) ?? "…", fits(tail.trimStart()) ? tail.trimStart() : "…"];
  const first = firstLine(words, fits);
  const rest = words.slice(first.length).trimStart();
  if (fits(`${rest}${tail}`)) return [first, `${rest}${tail}`.trimStart()];
  const second = `${cutName(rest, undefined, room - widthOf(tail), 1, widthOf, 1) ?? "…"}${tail}`;
  return [first, [second, tail.trimStart(), "…"].find(fits) ?? "…"];
}

/** What a browser's own rounding may take of a line. */
const ROUNDING = 1;

/** Letters of a title's longest word that what stands beside it makes room for. A longer word may be cut behind them. */
const ROOM_LETTERS = 6;

/** The line that a title needs for its words to stand whole, or a word longer than six letters with six of them, in px. */
export function titleNeeds(label: Label, fontPx: number, weight: number): number {
  const widthOf = (text: string) => measureWords(text, fontPx, weight);
  const words = labelText(label).split(/\s+|(?<=-)/u);
  return ROUNDING + Math.ceil(Math.max(...words.map((word) => Math.min(widthOf(word), widthOf(`${[...word].slice(0, ROOM_LETTERS).join("")}…`)))));
}

const LINE: CSSProperties = { minWidth: 0, overflow: "hidden", whiteSpace: "nowrap" };
/** The cut name and the whole label lie in one cell, both from its start, so nothing is taken out of the line and nothing lies over what the line stands under. */
const CELL: CSSProperties = { gridArea: "1 / 1", justifySelf: "start" };
/** Out of sight and still read aloud, as `visibility` would not be. It would take a press meant for what lies over the line. */
const UNSEEN: CSSProperties = { ...CELL, opacity: 0, pointerEvents: "none" };

/**
 * A creature's name on one line that keeps its number where it is cut:
 * "Goblin Wa… 1", where a browser's own dots would leave "Goblin Warr…" for
 * each of three. `after` stands right behind it, as "'s turn" does.
 *
 * The whole label stays in the line, unseen while it is cut. So the line is
 * as wide as with the browser's dots, what measures it reads the same, and
 * a screen reader hears all of it. The tooltip holds it too. `inline`
 * stands it in a line of text, whose foot it takes, since a box that cuts
 * has no baseline of its own. `center` keeps a cut name in the middle of a
 * line that stands under another: the dots end it up to a letter early.
 * `lines={2}` lets a title run onto a second line before it is cut there
 * (`cutOnTwo`), and has nothing behind it. `short` stands instead of a cut
 * label where it fits, for words that say nothing once they are cut.
 */
export function CutName({ label, after = "", fontPx, weight, inline = false, center = false, lines = 1, short, style, title, ref, ...rest }: { label: Label; after?: After; short?: string | undefined; fontPx: number; weight: number; inline?: boolean; center?: boolean; lines?: 1 | 2; ref?: RefObject<HTMLSpanElement | null> } & Omit<ComponentPropsWithoutRef<"span">, "children">) {
  const own = useRef<HTMLSpanElement>(null);
  const line = ref ?? own;
  const words = useRef<HTMLSpanElement>(null);
  /** The line's width where the whole label does not fit it. */
  const [room, setRoom] = useState<number | null>(null);
  const fonts = useBoardFontEpoch();
  const whole = `${labelText(label)}${typeof after === "string" ? after : after[0]}`;
  useLayoutEffect(() => {
    const el = line.current;
    if (!el) return;
    const read = () => {
      // Both as drawn, so neither the interface size nor a canvas's own widths decide whether the whole label fits.
      const width = el.getBoundingClientRect().width + 0.5;
      const drawn = words.current!;
      // On two lines a word longer than its line runs past it and makes no third.
      const over = lines === 2 ? drawn.getClientRects().length > 2 || [...drawn.getClientRects()].some((line) => line.width > width) : drawn.getBoundingClientRect().width > width;
      setRoom(over ? el.clientWidth : null);
    };
    read();
    return onResize(el, read);
  }, [line, whole, fontPx, weight, lines, fonts]);
  const widthOf = (text: string) => measureWords(text, fontPx, weight);
  if (lines === 2) {
    const two = room === null ? null : cutOnTwo(label, room - ROUNDING, widthOf);
    return (
      <span {...rest} ref={line} title={title ?? (two === null ? undefined : whole)} style={{ ...LINE, display: two === null ? "block" : "grid", gridTemplateColumns: "minmax(0, 1fr)", whiteSpace: "normal", fontSize: fontPx, fontWeight: weight, ...style }}>
        {two === null ? null : (
          <span aria-hidden style={{ ...CELL, display: "grid", whiteSpace: "nowrap" }}>
            {two.map((text, i) => (
              <span key={i}>{text}</span>
            ))}
          </span>
        )}
        {/* Its lines are counted while it is cut too, in a box without a height, so they make no room for themselves. */}
        <span style={two === null ? undefined : { ...UNSEEN, display: "block", height: 0 }}>
          <span ref={words}>{whole}</span>
        </span>
      </span>
    );
  }
  const cut = room === null ? null : short !== undefined && widthOf(short) <= room - ROUNDING ? short : cutLabel(label, after, Math.min(room, widthOf(whole)) - ROUNDING, widthOf);
  return (
    <span
      {...rest}
      ref={line}
      title={title ?? (cut === null ? undefined : whole)}
      style={{ ...LINE, display: `${inline ? "inline-" : ""}${cut === null ? "block" : "grid"}`, ...(inline ? { verticalAlign: "bottom" } : null), fontSize: fontPx, fontWeight: weight, ...style }}
    >
      {cut === null ? null : (
        <span aria-hidden style={center ? { ...CELL, marginInlineStart: Math.max(0, (room! - widthOf(cut)) / 2) } : CELL}>
          {cut}
        </span>
      )}
      <span ref={words} style={cut === null ? undefined : UNSEEN}>
        {whole}
      </span>
    </span>
  );
}

const readers = new Map<Element, () => void>();
let sizes: ResizeObserver | null = null;

/**
 * One observer for every line, since the Outliner draws dozens that resize
 * together. It commits before the frame paints, so no frame shows a name cut
 * for the width before.
 */
function onResize(el: Element, read: () => void): () => void {
  sizes ??= new ResizeObserver((entries) => flushSync(() => entries.forEach((entry) => readers.get(entry.target)?.())));
  readers.set(el, read);
  sizes.observe(el);
  return () => {
    readers.delete(el);
    sizes?.unobserve(el);
  };
}
