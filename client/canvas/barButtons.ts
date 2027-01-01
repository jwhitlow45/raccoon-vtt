import type { Size } from "../lib/camera.ts";
import { theme } from "../lib/theme.ts";
import { oneLineWidth } from "../components/kinds/choiceLine.ts";
import type { DeadCase } from "../features/tokens/groupHp.ts";
import { waysOf, type HpMode, type HpParse } from "../features/tokens/hpInput.ts";
import { compactHang, expandOffered, FRAME_SIDES, freeArea, heldOrOpenMode, placeBar, restOrder, spanRoomAtWorst, type BarMode, type Box } from "./barDock.ts";
import { measureWords } from "./measureText.ts";
import { capitalized } from "#shared/text.ts";

/*
 * The single-token bar's buttons and its short layout
 * (docs/design/design-v1-token-panel.md 3.3), as plain functions for node --test.
 */

export type BarButtonId =
  | "climb"
  | "undoMove"
  | "countLeg"
  | "door"
  | "conditions"
  | "hidden"
  | "light"
  | "attach"
  | "detach"
  | "placeFreely"
  | "snapToGrid"
  | "multiSelect"
  | "allOfKind"
  | "roll"
  | "uses"
  | "locked"
  | "duplicate"
  | "moveToFloor"
  | "delete"
  | "dismiss"
  | "endTurn";

/** Who the viewer is and what applies to this token now. */
export type BarButtonInput = {
  dm: boolean;
  /** An owner of the token, directly or through its character, who is not the DM. */
  owner: boolean;
  /** This device just moved the token, so Undo move answers a mis-drop. */
  undoMove: boolean;
  /** The acting creature moved this turn, so its last move may stop counting. */
  movedThisTurn: boolean;
  /** A door in reach of a player's own token. */
  door: boolean;
  /** The viewer may change the token's light, on a vision scene or while it is lit. */
  light: boolean;
  /** The token is a companion (docs/design/design-v1-combat-flow.md 3.6), whose owners dismiss it. */
  companion: boolean;
  /**
   * On a carried token, Get off, Put down or Let go for whoever may undo the
   * link, then Attach for whoever may attach the token to anything
   * (docs/design/design-v1-attach.md 4.1 and 4.3), in that order. Empty for neither.
   */
  attach: readonly ("detach" | "attach")[];
  /**
   * The creature's combat uses (docs/design/design-v1-combat-controls.md 6): "yes"
   * for an actor with legendary counts, spent uses or class resources, or a
   * block that lists a use, "loading" while its block loads, whose place is
   * held, and "no" for none. Left out, none.
   */
  uses?: "yes" | "loading" | "no";
  /** The viewer may drag the token now, on a square scene, so its next drag may drop between squares (docs/design/design-v1-snap-off.md 4). Left out, no. */
  placeFreely?: boolean;
  /** The token is drawn between squares, and the viewer is the DM or an owner who may move it. Left out, no. */
  snapToGrid?: boolean;
  /** More than one living token of this one's kind stands on its scene (state/selection.ts sameKind), for the DM's "All 4 Goblin Warriors". Left out, no. */
  allOfKind?: boolean;
  /** The DM's token stands on a scene with more than one floor, so Move to floor has somewhere to go (docs/design/design-v1-floors.md 7.4). Left out, no. */
  floors?: boolean;
  /** An upright phone's bar, on the viewer's own turn or while their End turn waits, for a player's own token (docs/design/design-v1-qol.md 3, Q6). Left out, no. */
  endTurn?: boolean;
  /**
   * The creature stands on stairs or a ladder its viewer may take it up or
   * down, on or off (docs/design/design-v1-floors.md phase 2, 6.1, features/floors/climb.ts
   * climbOffer, which reads the right to move it). Left out, no.
   */
  climb?: boolean;
};

/**
 * What the card holds under its hit points, in the order it stands:
 *
 * - `passing`: the answers to the move just made or a door just reached.
 *   They come and go with it.
 * - `play`: what a turn needs. Roll stands on the line of Stat block, and
 *   the others share a row, whose first buttons never move, whatever comes
 *   and goes after them.
 * - `switches` and `deeds`: what is used a few times a night, behind More on
 *   a wide window.
 * - `away`: the one button that takes the creature off the map, on the last
 *   line, away from all the others.
 *
 * Each shows only where it always has. Roll opens the Dice panel's options,
 * whose Ask switch asks the player of a creature a player plays, so one
 * token's card has no Request a roll. Details and View as stand in the
 * header's menu.
 */
export type BarRows = { passing: BarButtonId[]; play: BarButtonId[]; switches: BarButtonId[]; deeds: BarButtonId[]; away: "delete" | "dismiss" | null };

export function barButtons(input: BarButtonInput): BarRows {
  const { dm, owner } = input;
  const plays = dm || owner;
  const passing: BarButtonId[] = [];
  // First, before Undo move: a creature that just stepped onto stairs most likely takes them (docs/design/design-v1-floors.md phase 2, 6.2, D-261109-019).
  if (input.climb) passing.push("climb");
  if (input.undoMove) passing.push("undoMove");
  if (!dm && owner && input.door) passing.push("door");
  // Last, so its coming moves no button of this row: a shove or a teleport is told from a walk right after the move.
  if (plays && input.movedThisTurn) passing.push("countLeg");
  const play: BarButtonId[] = [];
  if (plays) play.push("conditions");
  // Held while the block loads, so Hide does not jump when it shows (docs/design/design-v1-combat-controls.md 6).
  if (plays && input.uses !== undefined && input.uses !== "no") play.push("uses");
  if (plays) play.push("roll");
  if (dm) play.push("hidden");
  // At the right end, where the thumb just acted, and after everything else, since it comes and goes with the turn (docs/design/design-v1-qol.md 3, Q6).
  if (!dm && owner && input.endTurn) play.push("endTurn");
  const switches: BarButtonId[] = ["multiSelect"];
  if (dm) switches.push("locked");
  const deeds: BarButtonId[] = [];
  if (plays && input.light) deeds.push("light");
  deeds.push(...input.attach);
  // For one drag, so it is pressed like a deed and no switch.
  if (input.placeFreely) deeds.push("placeFreely");
  if (dm && input.floors) deeds.push("moveToFloor");
  if (dm) deeds.push("duplicate");
  // The group it selects then has its own Conditions, Roll and Save (docs/design/design-v1-qol.md 3, Q7).
  if (dm && input.allOfKind) deeds.push("allOfKind");
  if (input.snapToGrid) deeds.push("snapToGrid");
  // The DM keeps Delete and gets no second button.
  return { passing, play, switches, deeds, away: dm ? "delete" : owner && input.companion ? "dismiss" : null };
}

/** What the line of the folded More says it holds. Light comes first, since the notice to a player in the dark sends them to it. */
export function moreHolds(rows: Pick<BarRows, "deeds">, elevates: boolean): string {
  const words = [rows.deeds.includes("light") ? "light" : null, elevates ? "elevation" : null, "size", "placement"].filter((word) => word !== null).join(", ");
  return capitalized(words);
}

/** A token that belongs to a character as its companion (docs/design/design-v1-combat-flow.md 3.6), whose owners who are not the DM dismiss it. */
export function isCompanion(token: object): boolean {
  return "companion" in token && token.companion !== undefined && token.companion !== null;
}

/** Below this capacity a bar is short (3.3). */
export const SHORT_BAR_PX = 300;

/**
 * Below this capacity a spanning bar is short: the room its full layout
 * takes to show the HP entry's four ways with no scroll. That is the frame's 61 px above its
 * content, the vitals on two lines as a narrow phone wraps them (21 px
 * each, 4 apart) with the 12 px gap after them, and the Hit Points line and
 * the frame of the ways, 44 px each and 4 apart.
 */
export const SPAN_SHORT_BAR_PX = 211;

/** What decides where a bar hangs: placeBar's input without the bar's own content. */
export type BarRoom = Omit<Parameters<typeof placeBar>[0], "height">;

/**
 * The most a bar may draw where it stands: the `maxHeight` that placeBar
 * and shareLane give a bar of unbounded content at the same spot, or the
 * overlay's height when compact. It never reads the bar's own content,
 * which shareLane uses to place a moved bar hung by its bottom, so opening
 * "More stats", or the short layout itself, never changes it. It counts
 * what the lane gives the bar, so tall alert cards over a docked bar count.
 *
 * On an upright phone the bar rests as a strip and expands up from it
 * (docs/design/design-v1-bar-compact.md 5.1), so its capacity is the expanded
 * bar's room on that screen (barDock.ts spanRoomAtWorst), the screen's
 * alone: a phone keeps one layout, and the ways one place in view, whichever
 * token is tapped. That room leaves the full layout's ways out of view
 * only on the smallest phones at a larger interface size, such as
 * 320 x 568 at 130%. The mode is the one the frame draws in (roomMode),
 * so a held strip keeps its layout as its free area shrinks, and the
 * first render with a roll card standing at the foot gets the strip's.
 */
export function barCapacity(room: BarRoom): number | null {
  const free = freeArea(room.viewport, room.chrome, room.foot);
  // A held strip may have folded the roll card for itself (restFoot 0), and then it places by the room without the card, as the frame does.
  if (roomMode(room, free) === "span") return spanRoomAtWorst(freeArea(room.viewport, room.chrome, room.restFoot ?? room.foot), room.layout);
  const placed = placeBar({ ...room, height: Number.POSITIVE_INFINITY });
  if (!placed) return null;
  if (placed.mode === "compact") return compactHang(room.layout, room.viewport, room.chrome, room.width).room;
  return placed.hang.room;
}

/**
 * A short bar (3.3): a phone held sideways at any interface size, a large
 * phone held sideways in the wide layout, every screen too short to dock or
 * span, a docked bar under tall alert cards while they stand there, and an
 * upright phone's bar where the expanded bar's room would leave its full
 * layout's four ways out of view, which now holds only on the smallest phones
 * at a larger interface size (docs/design/design-v1-bar-compact.md 9.1). It keeps
 * AC, HP and the HP entry at the top, and "More stats" holds the rest.
 */
export function barShort(room: BarRoom): boolean {
  const capacity = barCapacity(room);
  if (capacity === null) return false;
  const spans = roomMode(room, freeArea(room.viewport, room.chrome, room.foot)) === "span";
  return capacity < (spans ? SPAN_SHORT_BAR_PX : SHORT_BAR_PX);
}

/**
 * The mode the bar draws in, by the rule placeBar uses (barDock.ts
 * heldOrOpenMode): the strip held since it showed, or else the opening
 * rule, which counts a roll card standing at the foot as map
 * (docs/design/design-v1-bar-compact.md 2).
 */
function roomMode(room: BarRoom, free: Box): BarMode {
  return heldOrOpenMode({ layout: room.layout, free, foot: room.foot, cardAt: room.cardAt ?? null, heldMode: room.heldMode ?? null });
}

// ------------------------------------------------------------ an upright phone's resting strip

/** The HP field's least width in the strip, where three digits and a sign still show (R14). */
export const REST_FIELD_MIN = 56;
/**
 * What the quick row leaves the field before anything after Apply takes a
 * place there: enough to read "10 fire + 5 cold". A 360 px phone has
 * Conditions beside it.
 */
export const REST_FIELD_ROOM = 120;

/**
 * How the bar shows which way a number goes: every way in the entry's
 * frame, on a row of its own over the field, or one box before the field
 * that shows the way and opens the others, with its word or with its sign
 * alone (components/kinds/ChooseFolded.tsx).
 */
export type WaysForm = "frame" | "word" | "sign";

/** The quick row's least width, in layout px, for the box's word: the longest one, the field's room, Apply and the gaps between them. */
const WORD_ROW = 300;

/**
 * The form the strip takes. The frame has every way one tap away, so it
 * stands wherever they all fit on one line, which leaves out a 320 px phone
 * with larger text, and wherever Expand is still offered with the taller
 * strip, which leaves out what a tall roll card at the foot takes. `free` is
 * the free area the strip stands in.
 */
export function waysForm(input: { layout: Size; free: Box; access: "all" | "relative" }, measure = measureWords): WaysForm {
  const row = input.free.width - FRAME_SIDES;
  const line = oneLineWidth(waysOf(input.access).map((w) => w.label), measure("0", theme.font.body14, theme.weight.strong));
  if (row >= line && expandOffered({ ...input, ways: true })) return "frame";
  return row >= WORD_ROW ? "word" : "sign";
}

/**
 * The form an open card takes, by its width in layout px. A short card
 * (barShort) has no height for a row over the field: the frame there put
 * the field and Apply under its foot. The frame beside them takes more than
 * a phone's card is wide, so the box stands in their row, with its word
 * down to the field's least width, since nothing follows Apply there.
 */
export function cardWaysForm(card: { short: boolean; width: number }): WaysForm {
  if (!card.short) return "frame";
  return card.width - FRAME_SIDES >= WORD_ROW - REST_FIELD_ROOM + REST_FIELD_MIN ? "word" : "sign";
}

/** The passing actions, newest first, which take Roll's place in the strip while one applies (docs/design/design-v1-bar-compact.md 3.3). */
const PASSING: readonly string[] = ["climb", "undoMove", "door"];

/*
 * The order the quick row fills by, apart from the order it shows in
 * (barDock.ts restOrder), so a passing action that comes and goes can
 * never put Conditions out (3.3, D-261024-12). "place" is Roll's place:
 * the first passing action where it fits whole there, and else Roll.
 */
const REST_FIT: readonly string[] = ["mode", "endTurn", "crit", "conditions", "place", "useRoll", "multiSelect", "uses", "hidden", "details"];
/** The same where the header has room for Crit (restHeadButtons): then the row keeps Conditions, with its word, where a creature at 0 HP offers both. */
const REST_FIT_CRIT_LAST: readonly string[] = ["mode", "endTurn", "conditions", "crit", ...REST_FIT.slice(4)];

/**
 * Which of the quick row's candidates show, in the order they show
 * (3.3). `widths` holds each candidate's drawn width, so the font, the
 * interface size and the browser's least font size count. "mode", the
 * HP entry's lead, is given without its field, which counts `fieldRoom`
 * and takes what the others leave. Each other candidate shows where it
 * fits whole in the `room` left after those before it in the fitting
 * order, `gap` apart. One that does not fit is skipped, and a narrower
 * one after it may still fit. End turn, on a player's own turn, fits
 * right after the lead, since the strip is where their thumb is
 * (docs/design/design-v1-qol.md 3, Q6), and shows at the row's end. For it
 * alone the field gives way down to `fieldLeast`. The lead always shows: it
 * is the strip's reason to be, and its field gives up room before it goes. A candidate
 * whose width is 0 draws nothing and is left out. `critInHead` says that
 * the header has room for Crit where the row has none left, and
 * `conditionsInHead` that it has room for Conditions as its icon and none
 * for Roll: where the row can't hold both, Conditions then leaves Roll's
 * place free, so a phone 360 px wide has both in view as a narrower one has.
 * With Crit offered it keeps its word, since Roll gives way to Crit anyway.
 */
export function restFit(widths: Readonly<Record<string, number>>, room: number, gap: number, fieldRoom: number, critInHead = false, conditionsInHead = false, fieldLeast = fieldRoom): string[] {
  // A candidate drawn 0 px wide draws nothing, such as a door button with no door in reach, and must not take Roll's place.
  const ids = Object.keys(widths).filter((id) => id === "mode" || (widths[id] ?? 0) > 0);
  const shown: string[] = [];
  let used = 0;
  const fits = (width: number) => used + (shown.length > 0 ? gap : 0) + width <= room + FIT_SLACK;
  const take = (id: string, width: number) => {
    used += (shown.length > 0 ? gap : 0) + width;
    shown.push(id);
  };
  const width = (id: string) => widths[id] ?? 0;
  const unknown = ids.filter((id) => !REST_FIT.includes(id) && !PASSING.includes(id) && id !== "roll" && id !== END_TURN_STACKED && id !== CLIMB_ICON);
  for (const slot of [...(critInHead ? REST_FIT_CRIT_LAST : REST_FIT), ...unknown]) {
    if (slot === "mode") {
      if (ids.includes("mode")) take("mode", width("mode") + fieldRoom);
      continue;
    }
    if (slot === "endTurn") {
      // Its words on one line where they fit, else on two, as the phone band's narrow End turn has them, else not at all.
      const form = ["endTurn", END_TURN_STACKED].find((id) => ids.includes(id) && fits(width(id)));
      if (form !== undefined) take(form, width(form));
      // Before it goes, the field gives it all but its least. Then nothing else has room.
      else if (ids.includes(END_TURN_STACKED) && fits(width(END_TURN_STACKED) - fieldRoom + fieldLeast)) {
        shown.push(END_TURN_STACKED);
        used = room;
      }
      continue;
    }
    if (slot === "place") {
      const passing = PASSING.find((id) => ids.includes(id));
      if (passing !== undefined && fits(width(passing))) take(passing, width(passing));
      // Go up's or Go down's icon alone where its words do not fit, tried before Roll as End turn's narrow form is (docs/design/design-v1-floors.md phase 2, 6.2).
      else if (passing === "climb" && ids.includes(CLIMB_ICON) && fits(width(CLIMB_ICON))) take(CLIMB_ICON, width(CLIMB_ICON));
      else if (ids.includes("roll") && fits(width("roll"))) take("roll", width("roll"));
      continue;
    }
    // Roll's own width decides, whatever stands in its place now, so what passes never moves Conditions.
    if (slot === "conditions" && conditionsInHead && !ids.includes("crit") && ids.includes("roll") && fits(width("roll")) && !fits(width(slot) + gap + width("roll"))) continue;
    if (ids.includes(slot) && fits(width(slot))) take(slot, width(slot));
  }
  return restOrder(shown);
}

/** Go up's or Go down's narrow form in the strip, its icon alone in 44 px, offered beside its words, at most one of them drawn. */
export const CLIMB_ICON = "climbIcon";

/** End turn's narrow form in the strip, its words on two lines (docs/design/design-v1-qol.md 3, Q6), offered beside its one-line form, at most one of them drawn. */
export const END_TURN_STACKED = "endTurnStacked";

/*
 * The strip's widths, in layout px, from which its header has room beside
 * Expand for what the quick row left out, each after what the title keeps.
 * Conditions as its icon leaves the title 96 px on a 360 px phone at 130%,
 * the least that shows a name such as Goblin Boss. Go up, Go down or Undo
 * move as an icon leaves it 176 on a 356 px phone, or 128 beside
 * Conditions. Roll's word and arrow take 16 more than an icon, and a 375 px
 * phone still has them.
 */
const HEAD_CONDITIONS_MIN = 260;
const HEAD_PASSING_MIN = 340;
const HEAD_ROLL_MIN = HEAD_PASSING_MIN + 16;

/*
 * What a creature at 0 HP leaves the header's buttons: the strip's width
 * less its own 26 px, Expand and Close with their gaps, and the 140 px of a
 * line such as "AC 13 · HP 0/24 Dying". Each button counts its gap.
 */
const HEAD_AT_ZERO = 26 + 2 * 48 + 140;
const HEAD_CRIT = 52 + 4;
const HEAD_ICON = 44 + 4;
const HEAD_ROLL = 60 + 4;

/** Whether the header of a strip this wide holds Crit beside the whole line of a dying creature. */
export function headHoldsCrit(width: number): boolean {
  return width >= HEAD_AT_ZERO + HEAD_CRIT;
}

/** Whether the header of a strip this wide holds Conditions as its icon and has no room for Roll's word. */
export function headHoldsConditionsAlone(width: number): boolean {
  return width >= HEAD_CONDITIONS_MIN && width < HEAD_ROLL_MIN;
}

/**
 * What the strip's header offers, beside Expand, of what the quick row had
 * no room for, in the order it shows, so on a phone it stays one tap away.
 * Conditions, as its icon, needs the least room, since it is put on more
 * often than a check is rolled. It stands last, next to Expand, so nothing
 * that comes or goes beside it moves it under a finger. Before it, Go up, Go
 * down or Undo move as its icon, only the first that applies, as in the row,
 * and else Roll. `width` is the strip's, in layout px. Nothing before the
 * row's first fit (`drawn` null).
 *
 * A creature at 0 HP offers Crit too ("crit" in `ids`), which counts toward
 * the next hit, so it comes before a passing action and Roll, and these two
 * show only where the line under the name stays whole beside them.
 */
export function restHeadButtons(ids: readonly string[], drawn: readonly string[] | null, width: number): string[] {
  if (drawn === null) return [];
  const left = (id: string) => ids.includes(id) && !drawn.includes(id);
  const passing = PASSING.find((at) => ids.includes(at));
  const head: string[] = [];
  if (ids.includes("crit")) {
    const conditions = left("conditions") && width >= HEAD_CONDITIONS_MIN;
    const crit = left("crit") && headHoldsCrit(width);
    const free = width - HEAD_AT_ZERO - (conditions ? HEAD_ICON : 0) - (crit ? HEAD_CRIT : 0);
    const climbDrawn = passing === "climb" && drawn.includes(CLIMB_ICON);
    if (passing !== undefined && passing !== "door" && left(passing) && !climbDrawn) {
      if (free >= HEAD_ICON) head.push(passing === "climb" ? CLIMB_ICON : passing);
    } else if (left("roll") && free >= HEAD_ROLL) head.push("roll");
    if (crit) head.push("crit");
    if (conditions) head.push("conditions");
    return head;
  }
  if (passing !== undefined && passing !== "door" && left(passing) && !(passing === "climb" && drawn.includes(CLIMB_ICON))) {
    if (width >= HEAD_PASSING_MIN) head.push(passing === "climb" ? CLIMB_ICON : passing);
  } else if (left("roll") && width >= HEAD_ROLL_MIN) head.push("roll");
  if (left("conditions") && width >= HEAD_CONDITIONS_MIN) head.push("conditions");
  return head;
}

/** Drawn widths are fractions of a pixel, so a sum may land a hair over the room it fills exactly. */
const FIT_SLACK = 0.01;

/** What the strip offers of the card's buttons besides the passing ones (3.3). The rest is rarer, one tap away behind Expand (3.4). */
const REST_PLAY: readonly BarButtonId[] = ["conditions", "roll", "multiSelect", "uses", "hidden", "endTurn"];

/**
 * The quick row's candidates on one token's strip, by who the viewer is
 * and what applies (3.3), in the order they show. "mode" is the HP
 * entry's lead, for a viewer who may change the token's HP (`lead`), and
 * the entry offers its own Crit and "Use 9" beside it. The passing
 * actions vie for Roll's place (restFit). Details shows only with no
 * lead, since the lead's viewer reaches it behind Expand.
 */
export function restButtons(input: BarButtonInput & { lead: boolean }): string[] {
  const rows = barButtons(input);
  // The switch of the last move needs a line of its own for its words, so it waits behind Expand.
  const ids: string[] = [...rows.passing.filter((id) => id !== "countLeg"), ...[...rows.play, ...rows.switches].filter((id) => REST_PLAY.includes(id))];
  if (rows.passing.includes("climb")) ids.push(CLIMB_ICON);
  if (rows.play.includes("endTurn")) ids.push(END_TURN_STACKED);
  if (input.lead) ids.push("mode");
  else ids.push("details");
  return restOrder(ids);
}

/**
 * The group's strip (9.4): its HP entry as the lead, then Conditions,
 * Roll (the DM), Multi-select and Hidden (the DM). Undo move after a
 * group's drag takes Roll's place as it does on one token's strip
 * (D-261024-12). Request a roll, Locked, Start a fight, More and Delete
 * stay behind Expand.
 */
export function groupRestButtons(input: { dm: boolean; lead: boolean; conditions: boolean; undoMove: boolean }): string[] {
  const ids: string[] = [];
  if (input.lead) ids.push("mode");
  if (input.conditions) ids.push("conditions");
  if (input.undoMove) ids.push("undoMove");
  if (input.dm) ids.push("roll");
  ids.push("multiSelect");
  if (input.dm) ids.push("hidden");
  return restOrder(ids);
}

// ------------------------------------------------------------ the strip's status line

/**
 * Whether Apply sends a Critical Hit (design section 9.6): the kept tick, on
 * a creature at 0 HP, for what will be sent as damage, the typed text once it
 * parses and the way that is picked otherwise. So a tick kept as a heal goes
 * out, or past the creature's rise above 0 HP, sends none.
 */
export function critSent(input: { crit: boolean; atZero: boolean; mode: HpMode; preview: HpParse | null }): boolean {
  return input.crit && input.atZero && (input.preview?.ok ? input.preview.change.kind === "damage" : input.mode === "damage");
}

/** What the HP entry has to say (3.3), as the entry hands it to the status line. */
export type EntryStatus = {
  /** The entry's error, or the refusal of what was typed. */
  error: string | null;
  dead: DeadCase | null;
  /** The typed change's summary while the field's text parses, such as "7 damage". */
  preview: string | null;
  /** Defense results follow the summary's target count and exclusions. */
  defenseWords?: readonly string[];
  /** The field holds text. */
  typed: boolean;
  /** A Critical Hit that Apply sends (critSent). */
  crit: boolean;
  /** The entry offers Crit, on a creature at 0 HP. */
  critOffered?: boolean;
  /** How many creatures the entry reaches, and the names of those it leaves out. */
  reach: number;
  left: readonly string[];
  /** A group's standing note while its field is empty. */
  standing: string | null;
};

/** Whether a text fits: on the status line's one line, the title's two lines, or the note's two lines. */
export type RestFit = { line(text: string): boolean; title(text: string): boolean; note(text: string): boolean };

export type RestStatusInput = EntryStatus & {
  /** The Crit toggle stands in the strip, in its quick row (RestRow's fit) or its header. */
  critInRow: boolean;
  /** What the line says with nothing else to say, in parts that give way from the front: AC, then HP for a token. */
  idle: readonly string[];
  fit: RestFit;
};

/**
 * The strip's status line (3.3, R12, R21): the line under the name, and
 * a sentence that needs more room, over the title's two lines in the
 * name's place, or in the note on the strip's top edge, where it is cut
 * by width to two lines. `full` is the sentence uncut, null with none.
 */
export type RestStatus = {
  line: { text: string; error: boolean };
  sentence: { text: string; error: boolean; place: "title" | "note" } | null;
  full: string | null;
};

/**
 * How a sentence gives way in the note: its creature's name cut to so
 * many letters, and the names left out as their count. The name is the
 * dead creature's, else the one creature a group leaves out while they
 * are named.
 */
type Cut = { letters?: number; count?: boolean };
type Sentence = { error: boolean; words(cut: Cut): string; name(cut: Cut): string | null };

/**
 * The first of 3.3's six that applies: an error or refusal, a line on the
 * dead (with a group's left-out creatures after it), the preview, a kept
 * Critical Hit, a group's standing note, then the idle line. A sentence
 * (the first three) takes the line where it fits there, else the title's
 * two lines, else the note, and the line keeps the idle words meanwhile.
 * In the note the creature's name is cut before its number, by `fit.note`,
 * never by a count of characters, then left-out names become a count.
 * The warning and the recovery always stay whole.
 */
export function restStatus(input: RestStatusInput): RestStatus {
  const idle = idleLine(input.idle, input.fit);
  const sentence = sentenceOf(input);
  if (sentence === null) {
    if (input.crit && !input.critInRow && !input.typed) return { line: { text: "Critical Hit", error: false }, sentence: null, full: null };
    if (input.standing !== null && !input.typed) return { line: { text: input.standing, error: false }, sentence: null, full: null };
    return { line: { text: idle, error: false }, sentence: null, full: null };
  }
  const full = sentence.words({});
  if (input.fit.line(full)) return { line: { text: full, error: sentence.error }, sentence: null, full };
  const place = input.fit.title(full) ? "title" : "note";
  const text = place === "title" ? full : noteWords(sentence, input.left.length > 0, input.fit.note);
  return { line: { text: idle, error: false }, sentence: { text, error: sentence.error, place }, full };
}

/** The idle line, dropping its first parts while it does not fit one line. The last part stays, and ends in an ellipsis where it must. */
function idleLine(parts: readonly string[], fit: RestFit): string {
  for (let from = 0; from < parts.length - 1; from++) {
    const text = parts.slice(from).join(" · ");
    if (fit.line(text)) return text;
  }
  return parts[parts.length - 1] ?? "";
}

function sentenceOf(input: RestStatusInput): Sentence | null {
  if (input.error !== null) {
    const error = input.error;
    return { error: true, words: () => error, name: () => null };
  }
  const dead = input.dead;
  const named = dead !== null && (dead.kind === "heal" || dead.kind === "set") ? dead.name : null;
  // The one name the note may cut: the dead creature's, else the one creature left out while it is named.
  const name = (cut: Cut) => named ?? (!cut.count && input.left.length === 1 ? input.left[0]! : null);
  const cut = (whose: string, by: Cut) => (by.letters !== undefined ? cutName(whose, by.letters) : whose);
  const leftOut = (by: Cut) => {
    if (by.count) return String(input.left.length);
    return named === null && input.left.length === 1 ? cut(input.left[0]!, by) : input.left.join(", ");
  };
  if (dead !== null) {
    return {
      error: false,
      name,
      words: (by) => [deadWords(dead, named === null ? "" : cut(named, by)), ...(input.left.length > 0 ? [`Leaves out ${leftOut(by)}.`] : [])].join(" "),
    };
  }
  if (input.preview !== null) {
    const preview = input.preview;
    const crit = input.crit && !input.critInRow ? ", Critical Hit" : "";
    const each = input.reach > 1 ? `, to each of ${input.reach}` : "";
    return {
      error: false,
      name,
      words: (cut) => [`${preview}${crit}${each}${input.left.length > 0 ? `, not ${leftOut(cut)}${cut.count ? " of them" : ""}` : ""}`, ...(input.defenseWords ?? [])].join(". "),
    };
  }
  return null;
}

/**
 * A line on the dead in the strip's wording (3.3): the header names the
 * creature, so a line names it once, and a group's drops the words it
 * can spare, so each fits the note's two lines. The cases are groupHp.ts
 * deadCase's, whose full sentences (deadLines) stay the field's
 * description (review BB-OPUS-12).
 */
function deadWords(dead: DeadCase, name: string): string {
  switch (dead.kind) {
    case "heal":
      return `Healing does nothing while ${name} is dead.${dead.dm ? " Revive first." : ""}`;
    case "set":
      return `${name} stays dead at the new HP. Only Revive brings them back.`;
    case "healMany":
      return `Healing does nothing to the ${dead.count} dead.`;
    case "setMany":
      return `${dead.count} dead ${dead.count === 1 ? "stays" : "stay"} dead. Only Revive brings them back.`;
    case "back":
      return dead.words;
  }
}

/**
 * The sentence as the note's two lines hold it: whole, else with its
 * name's most letters that fit, at least one, and only then with the
 * names left out as their count, cutting the name again there if it must.
 * Where nothing fits, the shortest form shows.
 */
function noteWords(sentence: Sentence, hasLeft: boolean, fits: (text: string) => boolean): string {
  for (const count of hasLeft ? [false, true] : [false]) {
    const whole = sentence.words({ count });
    if (fits(whole)) return whole;
    const name = sentence.name({ count });
    if (name === null) continue;
    let lo = 1;
    let hi = [...inNote(name).base].length - 1;
    let best = 0;
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (fits(sentence.words({ letters: mid, count }))) {
        best = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    if (best > 0) return sentence.words({ letters: best, count });
  }
  return sentence.words({ letters: 1, count: hasLeft });
}

/** A name as the entry has it, in one text, apart from the number at its end, which tells two creatures apart: "Goblin 12", "Goblin (12)", "Orc (as Goblin 12)". */
function inNote(name: string): { base: string; number: string } {
  const [, base = name, number = ""] = /^(.*\S)(\s+(?:\d{1,4}\)?|\(\d+\)))$/.exec(name) ?? [];
  return { base, number };
}

/** A name cut to its first `letters` letters, by code point, with an ellipsis and its number. */
function cutName(name: string, letters: number): string {
  const { base, number } = inNote(name);
  return `${[...base].slice(0, letters).join("").trimEnd()}…${number}`;
}
