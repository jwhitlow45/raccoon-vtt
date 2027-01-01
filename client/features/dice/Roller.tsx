import { Fragment, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { useStore } from "zustand";
import { formatFormula } from "#shared/dice/formula.ts";
import { labelText } from "#shared/logText.ts";
import type { DiceRoll, LogEntry } from "#shared/model.ts";
import type { Proficiency } from "#shared/rules/proficiency.ts";
import { fieldRoom } from "../../components/Field.tsx";
import { Act, ChooseOne, FillIn, Main, TurnOnInBar, TypeAlone } from "../../components/kinds/index.ts";
import { Loading } from "../../components/Loading.tsx";
import { sectionLabelLook } from "../../components/Panel.tsx";
import { markedBy, ProficiencyLabel, proficiencyFrame, spokenProficiency } from "../../components/ProficiencyMark.tsx";
import { ScrollStrip } from "../../components/ScrollStrip.tsx";
import { useUnsavedInput } from "../../lib/sheetSwipe.ts";
import { nameShowing, VISUALLY_HIDDEN } from "../../lib/a11y.ts";
import { theme } from "../../lib/theme.ts";
import { ADV_OR_DIS } from "./modeNames.ts";
import { useScoped } from "../../state/scope.ts";
import { useRoomView } from "../../state/view.ts";
import { diceFillSlot, takeDiceFill } from "./fill.ts";
import { answerVerdict, askedRoll, headerRoll, modeRepeat, readHistory, readingOf, recentRolls, rollsOf, rollVerdict, stepHistory, TYPED_CHARS, typedRolls, withHistory, writeHistory, type HeaderRoll } from "./logic.ts";
import { addTypedDie } from "./modePlaces.ts";
import { acceptsRollMode, effectiveRollMode, type RollModeOverride } from "./rollMode.ts";
import { useRollModeMenu } from "./useRollModeMenu.tsx";
import { critical } from "./options.ts";
import { marksTest, rollTarget, rollTest } from "./proficiencyPresentation.ts";
import { FACE_CHIP, faceChips } from "./RecentRolls.tsx";
import { Tray } from "./throw/Tray.tsx";
import { useThrows, useThrowView } from "./throw/useThrows.ts";
import { againOf, useDicePanel, useLastRoll, useRollPresses } from "./useDicePanel.ts";
import { useAttackLine } from "./against.ts";
import { ApplyTo } from "./ApplyTo.tsx";
import { shownRollSlot, useChipsRoom, type ShownRoll } from "./chipsRoom.ts";
import { earlierRolls, ROLL_ABOVE, ROLL_LIST, useRollRoom, type EarlierRoll } from "./resultSpace.ts";
import { useRollBlocked } from "./useRollOption.ts";
import { useProficiency } from "./useProficiency.ts";
import { usePanelShown } from "../panels.ts";
import { useReceipt, useReceipts, useReceiptVoice, type ReceiptState } from "./useReceipt.ts";

/**
 * The top of the Dice panel (docs/design/design-v1-dice.md 8.2): the newest panel
 * roll, sticky at the scroller's top, then the formula field with Roll, its
 * reading, the quick dice and the one-roll choices.
 */

/** The scrolling pane's top padding, which its body publishes (components/Sheet.tsx paneBodyPadding). 0 outside a pane. */
const PAD_TOP = "var(--pane-pad-top, 0px)";
/** The sticky line's height (Appendix C), a touch target's, so Again at its full 44 px never makes the line taller than it is without it. */
export const LAST_LINE_PX = theme.touch;

/** The room under the newest roll's Apply to chips, so they never touch the box's border. globals.css gives the same above its line while they show. */
const CHIPS_ROOM = theme.space(1);

const ROLLING = "Rolling…";
/** What the newest roll's line says before the panel's first roll, which then moves nothing under it. */
const NO_ROLL = "Your rolls show here.";

/** The note's line height (NoteLine). */
const NOTE_LINE = 1.3;
/**
 * What the line says under an empty field, in as few words as a phone has
 * room for. A screen reader would say "greater than", so it hears the words
 * to type instead.
 */
export const SIGNS_HINT = { seen: "> Advantage, < Disadvantage", heard: "Type adv for Advantage, dis for Disadvantage" } as const;
// The d20 leads, as the die rolled most: at 130% on a phone the strip scrolls after d10, and at 100% after d12.
const QUICK_DICE = [20, 4, 6, 8, 10, 12, 100] as const;
/**
 * The quick dice strip's room at each end for its first and last focus
 * ring. The strip stands this much wider on each side, in the pane's
 * padding, so the d20 starts on the field's edge (docs/design/design-v1-dice-pass.md
 * 7.7). The second box allowed past the content box, after the sticky
 * line's top, for the same reason: it must be wider than what it shows.
 */
const QUICK_EDGE = 3;

/**
 * The field's hints, longest first. The words show that text after a formula
 * names its roll. The first that fits whole shows, as a longer one was cut
 * at 320 x 568 at 130% (docs/design/design-v1-dice-pass.md 7.9).
 */
export const HINTS = ["1d20+5 Stealth or 2d6+3 fire", "1d20+5 Stealth", "1d20+5"] as const;

/** The longest hint no wider than `room`, else the shortest. */
export function hintFor(room: number, widthOf: (text: string) => number): string {
  return HINTS.find((hint) => widthOf(hint) <= room) ?? HINTS.at(-1)!;
}

let measurer: CanvasRenderingContext2D | null = null;

/**
 * The hint that fits inside the field's padding, by its words' width in
 * the field's own font. The field's own px and the font's are both before
 * the interface size's zoom, so the answer holds at any size.
 */
function hintThatFits(field: HTMLInputElement): string {
  measurer ??= document.createElement("canvas").getContext("2d");
  const canvas = measurer;
  if (!canvas) return HINTS[0];
  canvas.font = getComputedStyle(field).font;
  return hintFor(fieldRoom(field), (text) => canvas.measureText(text).width);
}

/** The header line's verdict: an answer's pass or fail as its player reads it, else a dice line's against its DC or AC. */
export function shownVerdict(roll: DiceRoll, data: LogEntry["data"]): string | null {
  return data?.type === "roll" ? answerVerdict(roll, data.result) : rollVerdict(roll, data?.type === "dice" ? data : {});
}

/**
 * What the live region says of a verdict: the header line's, except that a
 * weapon's wider critical range says Critical Hit as its Critical chip
 * does (critical()). A panel Attack carries no AC, so the header line's
 * words alone never say it.
 */
export function spokenVerdict(roll: DiceRoll, data: LogEntry["data"]): string | null {
  if (data?.type === "dice" && data.ac === undefined && roll.critOn !== undefined && critical(roll)) return "Critical Hit";
  return shownVerdict(roll, data);
}

/** The live region says the returned mode and visibility with the total once. Proficiency follows its test's name (FL7-SOL-04). */
export function spokenResult(head: HeaderRoll, verdict: string | null, level?: Proficiency, secret = false): string {
  const label = head.label ? `: ${labelText(head.label)}${level ? spokenProficiency(level) : ""}` : "";
  return `Rolled ${head.total}${head.sums ? ` (${head.sums})` : ""}${verdict ? `, ${verdict}` : ""}${label}${head.dice[0] && effectiveRollMode(head.dice[0], secret) ? `, ${effectiveRollMode(head.dice[0], secret)}` : ""}.`;
}

/** A result's spoken words with those of its attack's line after them (against.ts), one text a live region says once. */
export function withLine(said: string, line: string): string {
  return said && line ? `${said} ${line}` : said;
}

/**
 * What a settled receipt holds for a result line: its first roll, the
 * header roll, the proficiency mark of its label and the words a live region
 * says. The sticky line and a stat block's header line (BlockHeader.tsx)
 * both read their roll through it, so the two show one roll alike. An
 * answer's roll has no label of its own, so `label` names it where the
 * surface knows what it rolled (LP27-A-BLOCK-3). A roll nobody named goes
 * by its dice as asked (`unnamed`), "1d20+5" and never the "2d20kh1+5"
 * Advantage stores, so its die's face is not read as a number of its own.
 */
export function useCommittedRoll(receipt: ReceiptState | null, label?: string) {
  const committed = receipt?.state === "committed" ? receipt : null;
  const rolls = useMemo(() => (committed ? rollsOf(committed.lines) : []), [committed]);
  const first = rolls[0];
  const head = useMemo(() => headerRoll(rolls), [rolls]);
  const firstLine = committed?.lines[0]?.id ?? null;
  const data = committed?.lines[0]?.data;
  const levelOf = useProficiency();
  // The label is the first roll's own unless several damage types share it, which is no test.
  const target = first ? rollTarget(first) : null;
  const test = first && head?.label !== undefined && head.label === first.label ? rollTest(first) : null;
  const level = target && marksTest(test) ? levelOf(target, test) : undefined;
  const secret = data?.type === "dice" && data.to === "dm";
  // A polite live region says each result once, from the render that first holds it, so it is said as it lands on the server even while the dice still fly.
  const given = head?.label ?? label;
  const asked = given === undefined && first ? askedRoll(first)?.formula : undefined;
  const shown = given !== undefined ? labelText(given) : asked;
  const said = first && head ? spokenResult(shown === undefined ? head : { ...head, label: shown }, spokenVerdict(first, data), level, secret) : "";
  return { rolls, first, head, data, firstLine, level, secret, said, label: shown, unnamed: asked !== undefined };
}

/** A result's total in heading type, as the sticky line and a stat block's line draw it. */
export function ResultTotal(props: { total: number }) {
  return <span style={{ flex: "none", fontSize: theme.font.heading, fontWeight: theme.weight.bold, fontVariantNumeric: "tabular-nums" }}>{props.total.toLocaleString("en-US")}</span>;
}

/**
 * The newest panel roll: "Rolling..." while it waits, then its total,
 * label, dice and Again, or the refusal's words. Before the first roll the
 * line says what comes there, where the panel is tall enough (`empty`). It
 * sticks to the scroller's top, as Initiative's round header does, so an
 * option rolled at the sheet's foot shows its result at the top too. A tap
 * on it opens the whole roll in Recent rolls.
 *
 * A roll the panel throws holds its result until the dice land
 * (docs/design/design-v1-roll-animation.md 3.4): the live region says it at once,
 * and the line shows it 1 s later, or at once on any tap or key. Again
 * stays as a busy button while the roll waits, so a keyboard press keeps
 * its focus, and is live from the answer on.
 *
 * A damage roll's "Apply to" chips show under the line once its result
 * shows (QOL audit Q2, ApplyTo.tsx), in the sticky box, so they stay in
 * reach as the options scroll under them, but for a panel so short that
 * they would cover it (chipsRoom.ts). In their place an Attack button's
 * roll has the line of what it means (against.ts). As all of these come and
 * go, what stands under the box holds still (resultSpace.ts).
 */
export function LastResult(props: { onOpen(lineId: string): void; /** Whether the line stands in the panel before its first roll (resultSpace.ts useEmptyLine). */ empty?: boolean }) {
  const last = useLastRoll();
  const panel = useDicePanel();
  const throws = useThrows();
  const thrown = useThrowView();
  // A hidden pane keeps this mounted. It then neither watches its roll nor holds its voice, so the toast says a roll nobody sees.
  const shown = usePanelShown();
  const tag = shown && last && "tag" in last ? last.tag : null;
  const holding = tag !== null && thrown.held === tag;
  const receipt = useReceipt(tag, holding);
  const waiting = receipt !== null && (receipt.state === "sending" || receipt.state === "checking");
  const { rolls, first, head, data, firstLine, level, label, unnamed, said: spoken } = useCommittedRoll(receipt, last && "once" in last ? last.label : undefined);
  const again = againOf(last, receipt);
  const shownRoll = useScoped(shownRollSlot);
  const against = useAttackLine("newest", again?.attack && receipt?.state === "committed" ? receipt.lines : null);
  // Only the surface that may say a roll puts it in a live region or gives its refusal an alert: a roll sent from a stat block is said there (docs/design/design-v1-stat-block-rolls.md 8).
  const speaks = useReceiptVoice(tag, false);
  // A wider critical range is said with the result already.
  const said = speaks ? withLine(spoken, first && spokenVerdict(first, data) === "Critical Hit" ? "" : against.said) : "";
  // Its room under the last line is given above the result too, as Apply to's is.
  const meaning = first && head && !holding ? against.line : null;
  const blocked = useRollBlocked();
  const dm = useRoomView((s) => s.you?.role === "dm");
  const asked = first ? askedRoll(first)?.formula : undefined;
  const repeat = useRollModeMenu({ source: JSON.stringify([tag, again, blocked]), name: "Again", title: asked ? `Again: ${asked}` : undefined, capability: { d20: !!again && modeRepeat(rolls, "normal", again.to) !== null, visibility: "repeat", repeat: true }, disabled: waiting, valid: () => blocked === null, dm,
    onTap: () => { if (again) panel.again(again.rolls, again.to, throws.origin(), again.attack, again.tag); },
    onRoll: (override) => { if (!again) return; const inputs = modeRepeat(rolls, override, again.to); if (inputs) panel.again(inputs, again.to, throws.origin(), again.attack, again.tag); },
  });
  const box = useRef<HTMLDivElement>(null);
  const drawn = last !== null || props.empty === true;
  const earlier = useEarlierRolls(receipt?.state === "committed" && !holding ? receipt.lines : null);
  const lines = useRollRoom(box, shown, drawn, earlier.length);
  if (!drawn) return null;
  let body;
  if (!last) body = <span style={{ color: theme.color.textMuted }}>{NO_ROLL}</span>;
  else if ("error" in last) body = <span role="alert" style={{ color: theme.color.dangerText }}>{last.error}</span>;
  // The shared delayed indicator: a quick answer never flashes "Rolling...". Not a live region: the result's own says it once it lands.
  else if (!receipt || waiting) body = <Loading text={ROLLING} active={waiting} live={false} />;
  // The dice are in the air: the line stays as it was, "Rolling…" only where the wait was long enough to say it, so at once.
  else if (receipt.state === "committed" && holding) body = <Loading text={ROLLING} active={thrown.rolling} delay={0} live={false} />;
  else if (receipt.state === "refused") body = <span {...(speaks ? { role: "alert" } : {})} style={{ color: theme.color.dangerText }}>{receipt.text || receipt.message}</span>;
  else if (receipt.state === "unknown") body = <span style={{ color: theme.color.textMuted }}>This may have happened. Check Chat.</span>;
  else if (!first || !head) body = <span style={{ color: theme.color.textMuted }}>Rolled. Its result is no longer in the log.</span>;
  else {
    const verdict = shownVerdict(first, data);
    body = (
      <button
        type="button"
        onClick={() => firstLine && props.onOpen(firstLine)}
        data-dice-open=""
        // Named by what it shows to a reader: the total, the label and the verdict. The dice and the "+N" are aria-hidden at every width, so the name never changes with the room the line has. What a tap does follows.
        aria-description={effectiveRollMode(first, data?.type === "dice" && data.to === "dm") || undefined}
        style={{ all: "unset", cursor: "pointer", display: "flex", alignItems: "center", gap: theme.space(2), minWidth: 0, flex: 1, minHeight: LAST_LINE_PX, overflow: "hidden", whiteSpace: "nowrap" }}
      >
        <ResultTotal total={head.total} />
        <ResultRest sum={head.sums} label={label} unnamed={unnamed} level={level} dice={head.dice} more={head.more} verdict={verdict} />
        <span style={VISUALLY_HIDDEN}>{OPEN_ROLL}</span>
      </button>
    );
  }
  return (
    <>
      <EarlierRolls rolls={earlier.slice(0, lines)} />
      <div
        ref={box}
        data-dice-last=""
        style={{
          position: "sticky",
          gridArea: ROOM_CELL,
          // As tall as what it shows, whatever room it has.
          alignSelf: "start",
          top: `calc(-1 * ${PAD_TOP})`,
          zIndex: theme.z.stickyHeader,
          // Only the top takes the pane's padding back, so nothing scrolls past above the line. Sideways it keeps to the column, as every row does (docs/design/design-v1-dice-ui.md 3.1).
          // The padding taken back is given half above the row and half below it, so the row sits in the middle of the painted box, resting or stuck (docs/design/design-v1-dice-pass.md 7.4).
          // What the results leave of their room stands over them (resultSpace.ts shareRoom).
          margin: `calc(var(${ROLL_ABOVE}, 0px) - ${PAD_TOP}) 0 0`,
          padding: `calc(${PAD_TOP} / 2) 0`,
          background: theme.color.surface,
          borderBottom: `${theme.line.border}px solid ${theme.color.border}`,
          // A grid item's floor is its content's width, and one line of a long label would widen the whole panel sideways. This lets it ellipsize instead.
          minWidth: 0,
        }}
      >
        {/* Apply to's room under its chips is given above the line too, while they show (globals.css --rvtt-chips-room), so the two stay in the box's middle. */}
        <div style={{ display: "flex", alignItems: "center", gap: theme.space(2), minHeight: LAST_LINE_PX, marginTop: meaning ? CHIPS_ROOM : "var(--rvtt-chips-room, 0px)", fontSize: theme.font.body14 }}>
          <div style={{ display: "flex", alignItems: "center", flex: 1, minWidth: 0 }}>{body}</div>
          {again ? (
            <Act quiet icon="again" busy={waiting} busyWords="Rolling" {...repeat.kindProps}>
              Again
            </Act>
          ) : null}
        </div>
        {receipt?.state === "committed" && !holding && first && head ? (
          <ApplyTo lines={receipt.lines} {...(meaning ? {} : { shown: shownRoll })} style={{ paddingBottom: CHIPS_ROOM }} />
        ) : null}
        {meaning ? (
          <AttackWords roll={firstLine} words={meaning} shown={shownRoll} />
        ) : null}
        {repeat.menu}
        <span role="status" aria-live="polite" style={VISUALLY_HIDDEN}>
          {said}
        </span>
        <Tray />
      </div>
    </>
  );
}

/**
 * What an Attack's roll means, under its result: the comparison with four
 * targets can run to many lines, so in a short panel it scrolls, or lets
 * the box go, as Apply to's chips do (chipsRoom.ts).
 */
function AttackWords(props: { roll: string | null; words: string; shown: ShownRoll }) {
  const words = useRef<HTMLParagraphElement>(null);
  const room = useChipsRoom(words, props.roll, props.words, props.shown);
  return (
    <p
      ref={words}
      data-attack-line=""
      data-loose={room === "loose" ? "" : undefined}
      style={{ margin: 0, paddingBottom: CHIPS_ROOM, fontSize: theme.font.small, lineHeight: theme.leading.body, color: theme.color.textMuted, overflowWrap: "anywhere", ...(typeof room === "number" ? { maxHeight: room, overflowY: "auto" } : null) }}
    >
      {props.words}
    </p>
  );
}

const NO_LOG: LogEntry[] = [];
/** More earlier rolls than the tallest newest roll leaves room for. */
const EARLIER = 8;

/** The viewer's rolls for the room the newest one leaves (resultSpace.ts shareRoom). `newest` is null while that one waits or its dice fly, and the roll before it then leads. */
function useEarlierRolls(newest: readonly LogEntry[] | null): EarlierRoll[] {
  const log = useRoomView((s) => s.view?.log ?? NO_LOG);
  const me = useRoomView((s) => s.you?.memberId ?? null);
  const { held } = useThrowView();
  const receipts = useReceipts();
  return useMemo(
    () => earlierRolls(recentRolls(log, held), newest?.map((line) => line.id) ?? [], me, (tag) => receipts.state(tag) !== null).slice(0, EARLIER),
    [log, held, newest, me, receipts],
  );
}

/**
 * The rolls before the newest one, a line each, in the room it leaves over
 * the field, so that room is no hole, and an attack and its damage stand
 * together. They show for the eye alone: the live region said each of them
 * once, and Recent rolls holds them for a reader.
 */
function EarlierRolls(props: { rolls: readonly EarlierRoll[] }) {
  return (
    <ol
      data-earlier-rolls=""
      aria-hidden="true"
      // A list that changes its lines is never what a browser holds the panel still by.
      style={{ gridArea: ROOM_CELL, alignSelf: "end", height: `var(${ROLL_LIST}, 0px)`, minWidth: 0, margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", overflow: "hidden", overflowAnchor: "none" }}
    >
      {props.rolls.map(({ key, rolls, label, verdict }) => {
        const head = headerRoll(rolls)!;
        const named = label ?? (head.label === undefined ? undefined : labelText(head.label));
        return (
          <li key={key} style={{ flex: "1 1 0", minHeight: 0, display: "flex", alignItems: "center", gap: theme.space(2), color: theme.color.textMuted, whiteSpace: "nowrap" }}>
            <span style={{ flex: "none", fontSize: theme.font.input, fontWeight: theme.weight.bold, fontVariantNumeric: "tabular-nums" }}>{head.total.toLocaleString("en-US")}</span>
            <ResultRest sum={head.sums} label={named ?? askedRoll(rolls[0]!)?.formula} dice={head.dice} more={head.more} verdict={verdict} />
          </li>
        );
      })}
    </ol>
  );
}

/** The panel's first grid cell, the newest roll's room, which it shares with the rolls before it. */
const ROOM_CELL = "1 / 1";

/** What a tap on the newest roll's line does, said after what it shows. */
const OPEN_ROLL = "Show this roll in Recent rolls";

/** The height of the header line's text and dice, a die's chip. */
const REST_PX = 24;

/**
 * A row one line tall whose items wrap, whole, onto a second line it never
 * shows. It keeps each item whole: one with no room goes, and every item
 * after it. The empty item it starts with (`LineStart`) lets even the first
 * real one go, since a line always keeps its first item. `reverse` lays it
 * out from the right, so the items listed first are kept longest.
 */
function dropsWhole(reverse = false): CSSProperties {
  return {
    flex: "1 1 0",
    minWidth: 0,
    height: REST_PX,
    overflow: "hidden",
    display: "flex",
    flexDirection: reverse ? "row-reverse" : "row",
    flexWrap: "wrap",
    alignItems: "center",
    // Laid out from the right, its items still sit at the left.
    justifyContent: reverse ? "flex-end" : "flex-start",
    columnGap: theme.space(2),
  };
}

/**
 * Whether a part of the dice's box is out of sight: its top at or past the
 * header line's foot (`lineBottom`, in page px). Not just below the line's
 * top, since the row centers its parts, so "and 2 more" in small words sits
 * a few pixels down on the first row (review FU44-OPUS-2). Read against the
 * line, not the dice's own box, since the "+2" can wrap out of sight and
 * take that whole box with it, whose parts then stand on its first row.
 */
export function wrappedOut(part: { getBoundingClientRect(): { top: number } }, lineBottom: number): boolean {
  return part.getBoundingClientRect().top >= lineBottom - 0.5;
}

/**
 * How many chips the "+2" says, given `hiddenWith(n)`: how many are out of
 * sight with it saying n (0 draws none). Showing it takes room, so it can
 * hide more, and it is tried again until the count holds. The count only
 * grows, so this ends within one try a chip, even where the "+2" changes
 * the line enough to bring a count back, which once looped the render it
 * set (ROLLER-185-LOOP).
 */
export function settleDropped(hiddenWith: (n: number) => number): number {
  let said = 0;
  for (let out = hiddenWith(0); out > said; out = hiddenWith(said)) said = out;
  return said;
}

/** `dropsWhole`'s empty first item. `dice` is for the dice's box, whose gap is the chips' 4 px. */
function LineStart(props: { reverse?: boolean; dice?: boolean }) {
  // Its negative margin takes back the gap after it, so the items after it start at the row's edge.
  const back = -theme.space(props.dice ? 1 : 2);
  return <span style={{ flex: "none", width: 0, height: REST_PX, ...(props.reverse ? { marginInlineStart: back } : { marginInlineEnd: back }) }} />;
}

/**
 * The header line after its total. Where the line is short, its parts give
 * way in turn, and none is ever cut through a glyph: "and 3 more", then the
 * dice, whole chips at a time, with "+2" for those it drops, then the label
 * to its "…". After those, each goes whole: "+2", the verdict, and last a
 * critical hit's sum. The total and Again stay. A `mode` ("with Advantage")
 * goes before all of them, whole, so it never costs a line. Each step is a box inside
 * the last, so a part gives up nothing while one before it in turn still
 * has room (docs/design/design-v1-dice-ui.md 4.1).
 *
 * The mode words go by measurement (LP27-A-BLOCK-2): flex wraps a part only
 * by its basis, and the label's box must keep a basis of 0 to shrink to its
 * "…" rather than wrap out of sight whole. So the words show only where,
 * shown, they cut no other part.
 *
 * `unnamed`: the label is a roll's own dice standing in for the name nobody
 * gave it, so it is muted, as a formula in Recent rolls is.
 */
export function ResultRest(props: { sum: string | null; label: string | undefined; unnamed?: boolean; level?: Proficiency | undefined; dice: readonly DiceRoll[]; more: number; verdict: string | null; mode?: string | undefined }) {
  // A damage of several types shows every part's dice, each part keyed apart since each restarts its chips' keys.
  const chips = useMemo(() => {
    const parts = props.dice.map((roll) => faceChips(roll));
    return parts.some((p) => p === null) ? null : parts.flatMap((p, i) => (p && p.length > 0 ? [<Fragment key={i}>{p}</Fragment>] : []));
  }, [props.dice]);
  const dice = useRef<HTMLSpanElement>(null);
  const plus = useRef<HTMLSpanElement>(null);
  const row = useRef<HTMLSpanElement>(null);
  const modeBox = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const line = row.current;
    if (!line) return;
    // Set on the nodes, not through state, so each trial and its answer land in one layout and no frame shows a part cutting the rest. The "+2" too: a count in state would run this again, and a count the "+2" moves back loops (ROLLER-185-LOOP).
    const fit = () => {
      const words = modeBox.current;
      const box = dice.current;
      const more = plus.current;
      if (words) words.style.display = "";
      if (box) box.style.display = "flex";
      if (more) more.style.display = "none";
      if (words && partCut(line, words)) words.style.display = "none";
      if (!box || !more) return;
      const faces = [...box.querySelectorAll<HTMLElement>("[data-face]")];
      const out = () => {
        const bottom = line.getBoundingClientRect().bottom;
        return (part: Element) => wrappedOut(part, bottom);
      };
      settleDropped((n) => {
        more.textContent = `+${n}`;
        more.style.display = n > 0 ? "inline-flex" : "none";
        return faces.filter(out()).length;
      });
      // With every part wrapped out of sight the box would still keep the room its shrink left it and its gap, which the label needs more (LP28-A-LINE-1).
      const parts = [...box.children].slice(1);
      if (parts.length > 0 && parts.every(out())) box.style.display = "none";
    };
    fit();
    // A web font that loads after the first fit changes the parts' widths, and no resize says so.
    void document.fonts?.ready.then(fit);
    if (typeof ResizeObserver === "undefined") return;
    // The row's own width is set from outside it, so showing or hiding a part never resizes it and calls this again.
    const observer = new ResizeObserver(fit);
    observer.observe(line);
    return () => observer.disconnect();
  }, [props.mode, props.label, props.level, props.verdict, props.sum, props.more, chips]);
  const muted = { fontSize: theme.font.small, color: theme.color.textMuted } as const;
  return (
    <span ref={row} style={dropsWhole()}>
      <LineStart />
      {props.sum ? <span style={{ flex: "none", ...muted, fontVariantNumeric: "tabular-nums" }}>{`(${props.sum})`}</span> : null}
      {/* With mode words after it, it grows only to its own width, so the words sit beside its last part rather than at the line's end. */}
      <span style={{ ...dropsWhole(true), ...(props.mode ? { maxWidth: "max-content" } : {}) }}>
        <LineStart reverse />
        {props.verdict ? (
          <span data-result-verdict="" style={{ flex: "none", ...muted }}>
            {props.verdict}
          </span>
        ) : null}
        {/* The chips the dice drop, as "+2": its words and whether it shows are set by the effect above. */}
        <span ref={plus} aria-hidden="true" style={{ ...FACE_CHIP, border: `${theme.line.border}px solid ${theme.color.border}`, color: theme.color.textMuted, display: "none" }} />
        {/* Grows only to its own width, so the parts after it sit beside it rather than at the line's end. */}
        <span style={{ flex: "1 1 0", minWidth: 0, maxWidth: "max-content", display: "flex", alignItems: "center", gap: theme.space(2), overflow: "hidden" }}>
          {/* A marked label is framed from inside, since every box around it cuts what reaches past its words (D-261030-527). */}
          {props.label ? (
            <span data-result-label="" {...markedBy(props.level, "frame")} style={{ flex: "0 10 auto", minWidth: 0, fontSize: theme.font.body14, ...(props.unnamed ? { color: theme.color.textMuted } : {}), overflow: "hidden", textOverflow: "ellipsis", ...proficiencyFrame(props.level) }}>
              {props.level ? <ProficiencyLabel level={props.level} bare>{props.label}</ProficiencyLabel> : props.label}
            </span>
          ) : null}
          {chips === null ? (
            // A stored formula that no longer parses shows as its text (rolledTerms).
            <span style={{ flex: "0 1000 auto", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", ...muted }}>{props.dice.map((roll) => roll.formula).join(" + ")}</span>
          ) : chips.length > 0 || props.more > 0 ? (
            // A shrink far above the label's takes the dice's room first, down to nothing, before the label's "…".
            <span ref={dice} aria-hidden="true" style={{ position: "relative", flex: "0 1000 auto", minWidth: 0, height: REST_PX, overflow: "hidden", display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: theme.space(1) }}>
              <LineStart dice />
              {chips}
              {props.more > 0 ? <span style={{ flex: "none", marginInlineStart: theme.space(1), ...muted }}>and {props.more} more</span> : null}
            </span>
          ) : null}
        </span>
      </span>
      {/* A stat block's mode words (BlockHeader.tsx) follow everything as one part. Where they would cut any other part they are hidden first, whole (the effect above). A description keeps them for a reader. */}
      {props.mode ? (
        <span ref={modeBox} aria-hidden="true" data-result-mode="" style={{ flex: "none", ...muted }}>
          {props.mode}
        </span>
      ) : null}
    </span>
  );
}

/**
 * Whether a part of a one-row line, other than `skip`, is cut: wrapped onto
 * the row it never shows, or clipped inside its box, as a label ended in
 * "…" or dice that dropped chips.
 */
function partCut(line: HTMLElement, skip: HTMLElement): boolean {
  const bottom = line.getBoundingClientRect().bottom;
  for (const el of line.querySelectorAll<HTMLElement>("*")) {
    if (skip.contains(el)) continue;
    const r = el.getBoundingClientRect();
    // LineStart and other empty boxes hold no part.
    if (r.width === 0) continue;
    if (r.top >= bottom - 0.5) return true;
    if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== "visible") return true;
  }
  return false;
}

/** The formula field, Roll, the reading, the quick dice and the one-roll choices. */
export function Roller() {
  const roomId = useRoomView((s) => s.roomId);
  const selectedIds = useRoomView((s) => s.local.selectedIds);
  const dm = useRoomView((s) => s.you?.role === "dm");
  // Offline, or a preview as a player, which refuses every op: Roll waits and says why, as every option does.
  const blocked = useRollBlocked();
  const panel = useDicePanel();
  const throws = useThrows();
  const [text, setText] = useState("");
  // A formula only Roll sends keeps the sheet from a swipe's close, and the field clears once it goes (docs/design/design-v1-sheet-swipe.md 4.6).
  useUnsavedInput(text.trim() !== "");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [history, setHistory] = useState<string[]>(() => readHistory(roomId));
  // -1 while the field holds what is being typed, else the history entry shown.
  const [at, setAt] = useState(-1);
  const draft = useRef("");
  const receipt = useReceipt(sent);
  const busy = receipt !== null && (receipt.state === "sending" || receipt.state === "checking");
  const typed = useMemo(() => typedRolls(text), [text]);
  const reading = useMemo(() => readingOf(text, [...(panel.adv ? [{ kind: "adv", from: "pressed" } as const] : []), ...(panel.dis ? [{ kind: "dis", from: "pressed" } as const] : [])]), [text, panel.adv, panel.dis]);
  const noteId = useId();
  const field = useRef<HTMLInputElement>(null);
  const [hint, setHint] = useState<string>(HINTS[0]);
  useLayoutEffect(() => {
    const el = field.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    // Only while the field is empty does the hint show, and a clear button's padding never narrows it.
    const measure = () => {
      if (el.value === "") setHint(hintThatFits(el));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    // A web font that loads after the first measure changes the words' width, and no resize says so.
    void document.fonts?.ready.then(measure);
    return () => observer.disconnect();
  }, []);
  // A formula the room search puts here unrolled (fill.ts), taken once, an ask made before the panel drew included.
  const fill = useScoped(diceFillSlot);
  const fillSeq = useStore(fill, (f) => f.seq);
  useLayoutEffect(() => {
    const asked = takeDiceFill(fill);
    if (asked === null) return;
    setText(asked);
    setAt(-1);
    setError(null);
  }, [fill, fillSeq]);

  const change = (next: string) => {
    setText(next);
    setError(null);
    setAt(-1);
  };

  const roll = (override?: RollModeOverride) => {
    if (busy || blocked !== null || text.trim() === "") return;
    if (!typed.ok) {
      setError(typed.error);
      return;
    }
    const tag = panel.roll(typed.rolls, { origin: throws.origin(), override });
    if (tag === null) return;
    setSent(tag);
    const next = withHistory(history, text);
    setHistory(next);
    writeHistory(roomId, next);
    setText("");
    setAt(-1);
    draft.current = "";
  };

  const presses = useRollPresses();
  // A typed "adv" or "dis" is a manual choice, which Roll normally drops as it does a pressed one.
  const manual = typed.ok && typed.rolls.some((r) => (r.sources ?? []).length > 0);
  const menu = useRollModeMenu({ source: JSON.stringify([text, selectedIds, panel.adv, panel.dis, panel.secret]), name: "Dice formula", title: text.trim() || undefined, capability: { d20: typed.ok && typed.rolls.some((r) => acceptsRollMode(r.formula)), visibility: typed.ok ? "selectable" : "creature", manual: { mode: presses.mode || manual, secret: presses.secret } }, disabled: busy || blocked !== null || text.trim() === "", dm, onTap: () => roll(), onRoll: roll });
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      roll();
      return;
    }
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    if (history.length === 0) return;
    e.preventDefault();
    if (at === -1) draft.current = text;
    const next = stepHistory(history, at, e.key === "ArrowUp" ? "up" : "down");
    setAt(next);
    setText(next === -1 ? draft.current : history[next]!);
    setError(null);
  };

  return (
    <div style={{ display: "grid", gap: theme.space(2) }}>
      <div style={{ display: "flex", gap: theme.space(2), alignItems: "center" }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <TypeAlone
            ref={field}
            search="dice.formula"
            value={text}
            aria-label="Dice formula"
            aria-describedby={noteId}
            aria-invalid={error ? true : undefined}
            placeholder={hint}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="go"
            maxLength={TYPED_CHARS}
            onChange={(e) => change(e.target.value)}
            onKeyDown={onKeyDown}
            clear={{
              name: "Clear the formula",
              onClear: () => {
                change("");
                field.current?.focus();
              },
            }}
          />
        </div>
        {/* The spinner in the word's place, or the smallest phone's field is too narrow for a hint that names its roll. */}
        <Main busy={busy} busyIn="words" busyWords="Rolling" disabled={blocked !== null || text.trim() === ""} {...menu.kindProps}>
          Roll
        </Main>
      </div>
      {menu.menu}
      {/* The blocked note wins: a blocked panel cannot roll, so its reading and refusals add nothing. */}
      {blocked !== null ? (
        <NoteLine id={noteId} text={blocked} />
      ) : error ? (
        <NoteLine id={noteId} text={error} refusal />
      ) : reading?.asks || reading?.ok ? (
        <NoteLine id={noteId} asks={reading.asks} text={reading.ok ? reading.text.slice(0, -reading.range.length) : ""} range={reading.ok ? reading.range : undefined} />
      ) : (
        <NoteLine id={noteId} text={SIGNS_HINT.seen} heard={SIGNS_HINT.heard} />
      )}
      <ScrollStrip aria-label="Quick dice" gap={theme.space(1)} edge={QUICK_EDGE} style={{ marginInline: -QUICK_EDGE }}>
        {QUICK_DICE.map((sides) => (
          // As wide as its words, or the strip would press "d20" onto two lines before it scrolls.
          <span key={sides} style={{ display: "flex", flex: "none" }}>
            <FillIn aria-label={`Add a d${sides}`} onClick={() => change(addTypedDie(text, sides))}>
              {`d${sides}`}
            </FillIn>
          </span>
        ))}
      </ScrollStrip>
      <RollModes adv={panel.adv} dis={panel.dis} secret={panel.secret} dm={dm} onPress={panel.press} />
    </div>
  );
}

/**
 * The line under the field: why nothing rolls (the blocked note or a
 * `refusal`), a question about a slip, "Did you mean fire?", and the
 * reading with its `range`, or under an empty field how to type a mode
 * (SIGNS_HINT). It takes a second line where its words need one and keeps
 * that height while the panel shows, so the quick dice under it move once
 * at most while someone types. Words past two lines end in "…", a
 * reading's before its range, which is what a reading is for. The field's
 * description holds all of them.
 */
function NoteLine(props: { id: string; text: string; refusal?: boolean; asks?: string | undefined; range?: string | undefined; /** What a screen reader hears in place of `text`. */ heard?: string }) {
  const line = useRef<HTMLDivElement>(null);
  const shown = usePanelShown();
  const words = `${props.asks ?? ""} ${props.text}${props.range ?? ""}`;
  const [two, setTwo] = useState(false);
  // The words found longer than two lines.
  const [cut, setCut] = useState<string | null>(null);
  const long = props.range !== undefined && cut === words;
  useLayoutEffect(() => {
    const el = line.current;
    if (!el) return;
    if (!two && el.clientHeight > 1.5 * NOTE_LINE * theme.font.small) setTwo(true);
    if (!long && el.scrollHeight > el.clientHeight + 1) setCut(words);
  });
  useLayoutEffect(() => {
    const el = line.current;
    if (!shown || !el || typeof ResizeObserver === "undefined") return;
    const anew = () => {
      setTwo(false);
      setCut(null);
    };
    // Another width breaks the words elsewhere.
    let width = el.offsetWidth;
    const observer = new ResizeObserver(() => {
      if (el.offsetWidth === width) return;
      width = el.offsetWidth;
      anew();
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      anew();
    };
  }, [shown]);
  const text = (
    <>
      {props.asks ? <span style={{ color: theme.color.text }}>{props.asks}</span> : null}
      {props.asks && props.text ? " " : null}
      {props.heard === undefined ? (
        <span>{props.text}</span>
      ) : (
        <>
          <span aria-hidden="true">{props.text}</span>
          <span style={VISUALLY_HIDDEN}>{props.heard}</span>
        </>
      )}
    </>
  );
  return (
    <div
      ref={line}
      data-dice-note=""
      style={{ minHeight: `${(two ? 2 : 1) * NOTE_LINE}em`, lineHeight: `${NOTE_LINE}em`, fontSize: theme.font.small, overflowWrap: "anywhere", ...(long ? null : TWO_LINES) }}
    >
      {/* A new node for a refusal, so its alert is heard. */}
      <span key={props.refusal ? "refusal" : "note"} id={props.id} {...(props.refusal ? { role: "alert" } : {})} style={{ color: props.refusal ? theme.color.dangerText : theme.color.textMuted, ...(long ? { display: "flex", alignItems: "flex-end" } : null) }}>
        {long ? <span style={{ ...TWO_LINES, flex: "1 1 0", minWidth: 0 }}>{text}</span> : text}
        {props.range ? <span style={{ flex: "none", whiteSpace: "nowrap" }}>{props.range}</span> : null}
      </span>
    </div>
  );
}

/** At most two lines, the second one ending in "…" where there is more. */
const TWO_LINES: CSSProperties = { display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: 2, overflow: "hidden" };

/**
 * Advantage and Disadvantage as one shape without a frame, since neither is
 * the usual state, and a frame would say that one always holds. A second
 * press clears one. `anchored` marks the Dice panel's own, which room
 * search lands on. The turn card draws the same pair (combat/TurnCard.tsx),
 * and one anchor names one place.
 */
export function ModePair(props: { adv: boolean; dis: boolean; anchored?: boolean; onPress(mode: "adv" | "dis"): void }) {
  const value = props.adv ? "adv" : props.dis ? "dis" : null;
  return (
    <ChooseOne
      label="Advantage or Disadvantage"
      choices={props.anchored ? ANCHORED : ADV_OR_DIS}
      value={value}
      onChange={props.onPress}
      onClear={() => {
        if (value) props.onPress(value);
      }}
    />
  );
}

const NEXT_ANCHORS = { adv: { search: "dice.next.adv" }, dis: { search: "dice.next.dis" } };
const ANCHORED = ADV_OR_DIS.map((choice) => ({ ...choice, ...NEXT_ANCHORS[choice.value] }));

/** "Next roll" beside the choices for it, in the section label's look. Their group's name says the words, so a reader hears them once. */
export function NextRollLabel() {
  return (
    <span aria-hidden="true" style={{ ...sectionLabelLook(), flex: "none" }}>
      Next roll
    </span>
  );
}

/** The name of the group of choices for the next roll, which holds its visible words. */
export const NEXT_ROLL_GROUP = "For the next roll";

/**
 * The one-roll choices (docs/design/design-v1-dice-pass.md 4): "Next roll" in the
 * section label's look, Adv and Dis, and Secret apart, since it answers who
 * sees the roll. Its eye is open while everyone will, and crossed while only
 * the DM will. The visible words sit inside the group's name, "For the next
 * roll", so the group is named once and a voice user who says what they see
 * still finds it.
 *
 * Where the row has no room for all three, Adv and Dis stay beside the
 * words, in the first view of a phone's sheet, and Secret goes under them
 * and fills its line, as a lone part may (docs/design/design-v1-polish.md 4).
 * It grows only once it is known to be alone, and its growing never moves
 * where the line breaks, which its own width decides. Exported for its
 * render test.
 */
export function RollModes(props: { adv: boolean; dis: boolean; secret: boolean; dm: boolean; onPress(mode: "adv" | "dis" | "secret"): void }) {
  const secret = useRef<HTMLSpanElement>(null);
  const [wrapped, setWrapped] = useState(false);
  useLayoutEffect(() => {
    const row = secret.current?.parentElement;
    if (!row || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const pair = secret.current?.previousElementSibling?.getBoundingClientRect();
      const own = secret.current?.getBoundingClientRect();
      if (pair && own) setWrapped(own.top >= pair.bottom);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, []);
  return (
    <div role="group" aria-label={NEXT_ROLL_GROUP} data-dice-modes="" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(2) }}>
      <NextRollLabel />
      <ModePair adv={props.adv} dis={props.dis} anchored onPress={props.onPress} />
      {/* A grid stretches the button to the span's width, so it fills the line once the span grows. */}
      <span ref={secret} data-dice-secret="" style={{ display: "grid", flex: wrapped ? "1 1 auto" : "none" }}>
        <TurnOnInBar icons={SECRET_EYE} patched on={props.secret} search="dice.next.secret" aria-label={nameShowing("Secret", props.dm ? "Hide from players" : "Only the DM sees it")} onChange={() => props.onPress("secret")}>
          Secret
        </TurnOnInBar>
      </span>
    </div>
  );
}

const SECRET_EYE = { on: "hidden", off: "shown" } as const;
