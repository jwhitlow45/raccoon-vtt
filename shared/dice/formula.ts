import { LIMITS } from "../limits.ts";
import { ABILITY_NAMES, SKILLS } from "../rules/skills.ts";

/**
 * The dice grammar (docs/design/design-v1-dice.md 3), one module for the client and
 * the server, so a formula the Dice field reads as valid is one the server
 * rolls, and every refusal reads the same on both sides (FORMULA_ERRORS).
 *
 *   roll text = formula { word }
 *   formula   = [ sign ] term { sign term }
 *   term      = dice | number
 *   dice      = [ count ] "d" ( sides | "%" ) [ keep ]
 *   keep      = ( "kh" | "kl" | "dh" | "dl" ) [ n ]
 *   sign      = "+" | "-" | "−"
 *
 * Letters match in any case, `d%` is a d100, and U+2212, the SRD's minus,
 * reads as `-`. Spaces and tabs may stand between terms and signs, never
 * inside a term. The formula ends at the first token that is not a sign or,
 * after a sign, a term, and only at a space: "4d6k3" is refused rather than
 * read as 4d6 with a label "k3", which would roll something else than asked.
 */

export type AdvantageMode = "adv" | "dis";

/**
 * One reason a roll has advantage or disadvantage, by a key the surface
 * words: "restrained", "magic-resistance", "pressed", "typed". Sources are
 * gathered unresolved and resolved once, by whoever builds the op (3.3).
 */
export type AdvantageSource = { kind: "adv" | "dis"; from: string };

export type DiceTerm = { kind: "dice"; sign: 1 | -1; count: number; sides: number; keep?: { high: boolean; n: number } };
export type NumberTerm = { kind: "number"; sign: 1 | -1; value: number };
export type Term = DiceTerm | NumberTerm;
/** 1 to 20 terms. A formula from parseFormula or parseRollText holds at least one die. */
export type Formula = Term[];

/** Appendix A: every refusal of a formula, the same words on the client and the server. */
export const FORMULA_ERRORS = {
  dice: "Roll 1 to 100 dice, as 1d20+5.",
  sides: "Dice have 2 to 1,000 sides.",
  number: "Numbers go up to 1,000.",
  keep: "Keep 1 to all of the dice.",
  terms: "At most 20 parts in one roll.",
  sign: "End with dice or a number.",
  long: "That roll is too long.",
  tooMuch: "That is too much to roll at once. Roll fewer at a time.",
  label: "Label: 60 characters at most.",
  mode: "Adv or Dis needs one d20.",
  other: "Try 1d20+5 or 2d6+3 fire.",
} as const;

export type FormulaError = (typeof FORMULA_ERRORS)[keyof typeof FORMULA_ERRORS];

export type Parsed = { ok: true; formula: Formula } | { ok: false; error: FormulaError };
export type ParsedRollText = { ok: true; formula: Formula; sources: AdvantageSource[]; label?: string } | { ok: false; error: FormulaError };

const SPACE = /[ \t]/;
const SIGN = /[+\-\u2212]/;
const DICE_TERM = /^(\d*)d(\d+|%)(?:(kh|kl|dh|dl)(\d*))?/i;
const NUMBER_TERM = /^\d+/;
/** Control characters but the tab, which may stand between terms. */
const CONTROL = /[\x00-\x08\x0A-\x1F\x7F-\x9F\u2028\u2029]/;
/** The words of Advantage and Disadvantage, as part of a pattern that ignores case. */
export const MODES = "(?:adv(?:antage)?|dis(?:-?adv(?:antage)?)?)";
/**
 * Adv or dis among the words, with the word that leads to it, "with adv".
 * It is a part of another word or of the name in "dis-ease", "adv's" and
 * quotes.
 */
const MODE = `(?<![\\p{L}\\p{N}'"\\u2018\\u201c])(?:(?:with|at|w)\\s+|w/\\s*)?${MODES}(?![\\p{L}\\p{N}'"\\u2019\\u201d]|(?<=\\bdis)-\\p{L})`;
const MODE_WORD = new RegExp(MODE, "giu");
/** Joins two modes, as marks do: "adv vs dis", "adv plus dis", "adv n dis". */
const JOINING = "(?:and|or|nor|n|plus|minus|vs|versus|against)(?![\\p{L}\\p{N}])";
/** Any mark but a bracket, a comma, a semicolon, a colon and the end of a sentence. The dot of "vs. " ends none. */
const MARK = "(?!(?<!vs)[.!?\\u2026]\\s)[^\\p{L}\\p{N},;:()[\\]{}]";
/** What may stand between two joined modes. Each text fits it in one way only, or a long one would take forever. */
const JOIN = `(?:${MARK})*(?:${JOINING}(?:${MARK})*)*`;
/** Nothing but spaces and markup. */
const BLANK = "[\\s*_]*";
/** A bracket that holds one mode alone. Only such a one joins, so "adv and (dis canceled)" and "(no dis) / adv" speak of one mode. */
const HELD = `[([{]${BLANK}${MODE}${BLANK}[)\\]}]`;
/** Side by side, one in brackets and one outside are two thoughts, "no dis (adv)". "(adv) (dis)" and "adv and (dis)" are one. */
const APART = `(?!${BLANK}(?:[([{]|[)\\]}]${BLANK}${MODE}))`;
/**
 * Modes that one word can refuse or cancel together, "no adv or dis", "adv
 * dis canceled". Neither may stay alone and tilt the roll, so any mark joins
 * them, "adv | dis". A comma and other words part them: "no adv, dis",
 * "adv but dis canceled".
 */
export const MODES_JOINED = new RegExp(`${MODE}(?:${APART}(?:${BLANK}[)\\]}](?<=${HELD}))?${JOIN}(?:(?=${HELD})[([{]${BLANK})?${MODE})*`, "giu");
/** Marks between a mode and the words about it. */
const OPENED = "[\\s([{*_~<>|#=]";
/** What stands before a mode that is refused: "no", "without any (", "no longer at a", "ignore the". In "no, adv" and "No Man's Land adv" nothing refuses it. */
const REFUSING = `(?<![\\p{L}\\p{N}])(?:non?|not|never|without|w/o|ignor(?:es?|ing)|(?:is|do|does|did|has|had|have|ca)n['\\u2019]?t)(?:${OPENED}+(?:any|longer|more|an?|the|my|had|has|have|with|at)){0,3}(?:${OPENED}|(?<=\\p{L})-)*`;
const REFUSED = new RegExp(`${REFUSING}$`, "iu");
/** "doesn't" and "doesnt", but no "giant" or "silent". */
const NT = "(?:\\p{L}+n['\\u2019]t|(?:do|does|did|is|are|was|were|has|have|had|ca|wo|would|could|should|ai)nt)";
/** Says of a mode for certain that it is not in force, whatever follows: "doesn't apply here", "no longer counts". */
const DENIED = `(?:${NT}|cannot|no\\s+longer|(?:(?:do|does|did|can|will|would)\\s+)?not)\\s+(?:appl(?:y|ies|ied|icable)|(?:count|work|help)(?:s|ed|ing)?)(?!\\p{L})`;
const SPENT = "cancel(?:s|l?ed)?|negated|ignored|expired|ended|used\\s+up|(?<=(?:is|are|was|were|now|already)\\s+)over";
/** In "dis from light gone" the light is, and the mode stands. */
const GONE = `${SPENT}|removed|lost|gone|dropped`;
/** What a mode comes from, up to what may end it: "from help" in "adv from help expired". In "from help hasn't ended" it goes on. */
const COMES_FROM = `(?:\\s+(?:from|due\\s+to|thanks\\s+to|by)(?:\\s+(?!(?:${MODES}|${NT}|not?|never|because|since|if|unless|when|while|where|as|until|once|before|after|so|and|or|but)(?!\\p{L}))[\\p{L}'\\u2019-]+){1,4}?)`;
/** When a mode ended: "last turn", "two rounds ago". */
const WHEN = "(?:last|this|an?|one|two|three|\\d+)\\s+(?:turn|round|minute)s?";
/**
 * What stands behind a mode that is gone: "canceled", ") is lost", "doesn't
 * apply". The words but DENIED have to end there or give their reason, since
 * "adv Lost Mine check" is a name. In "adv cancels dis" both count, which
 * gives none.
 */
const undone = (from: string, gone: string) => `${from}[\\s()[\\]{}*_~<>|#=.,;:\\-\\u2013\\u2014]*(?:(?:is|are|was|were|has|been|now|already)\\s+){0,3}(?:${DENIED}|(?:${gone})(?!(?:${OPENED}+(?:by|the|my)){0,3}${OPENED}+${MODE})(?=\\s*(?:$|[()[\\]{}*_~.,;:!?+\\u2212\\u2013\\u2014\\ue000-\\uefff]|-(?!\\p{L})|(?:by|from|due|because|since|so|but|for|now|out|each|this|already|early)\\b|${WHEN}(?!\\p{L}))))`;
const UNDONE = new RegExp(`^(?:${undone("", GONE)}|${undone(COMES_FROM, SPENT)})`, "iu");
/** Words that refuse or end a mode in the same parentheses, wherever they stand there. */
const NEGATING = new RegExp(`(?<![\\p{L}\\p{N}])(?:no|not|none|nor|neither|never|cannot|without|w/o|${NT}|cancel\\p{L}*|lost|los(?:es?|ing)|gone|remov(?:e[sd]?|ing)|negat(?:e[sd]?|ing)|ignor(?:e[sd]?|ing)|drop\\p{L}*|expired|ended|over|used\\s+up)(?![\\p{L}\\p{N}])`, "iu");
/** Joins a mode to why it is given: "because not seen", "while they can't see me". What follows says nothing of the mode. */
const WHY = "because|since|if|unless|when|whenever|while|whilst|where|as|until|till|once|before|after|so";
/** Joins a mode to what it comes from, counts on or goes with: "from no cover", "against those who aren't awake", "and no dis". */
const GOES_WITH = "from|for|by|due\\s+to|thanks\\s+to|given|on|against|vs|versus|to|of|in|inside|outside|at|with|near|beside|behind|between|around|under|below|above|through|via|using|during|except|and|although|though|whereas|that|who|which|but\\s+not?|over(?=\\s+(?:the|an?|my|your|his|its|our|their|him|her|it|them|you|me|us|this|that|those|these)(?!\\p{L}))";
const REASON = new RegExp(`(?<![\\p{L}\\p{N}])(?:${WHY}|${GOES_WITH})(?![\\p{L}\\p{N}]).*$`, "iu");
const WHY_PART = new RegExp(`(?<![\\p{L}\\p{N}])(?:${WHY})(?![\\p{L}\\p{N}]).*$`, "iu");
/** Starts what is said against a mode, "but it expired". In "but no cover" and "but not dis" the mode stands. */
const BUT = new RegExp(`(?<![\\p{L}\\p{N}])but(?![\\p{L}\\p{N}])(?!\\s+no\\s+(?!(?:longer|more)(?!\\p{L}))\\p{L}|\\s+not\\s+${MODE})`, "iu");
const ANY_MODE = new RegExp(MODE, "iu");
/** Ends a mode even behind what it goes with: "from help canceled by dis", "on Stealth expired last turn". */
const ENDED = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${DENIED}|(?:cancel(?:s|l?ed)|used\\s+up|(?:${NT}|cannot|not|never)\\s+(?:used?|allowed|any\\s?more|this\\s+(?:time|turn|round)))(?!\\p{L})|(?:expired|ended|ignored?|dropped|removed|negated|lost|gone|over(?!\\s+(?:it|that)(?!\\p{L}))|no(?:\\s+(?:more|longer))?|not)(?:\\s+(?:it|that|now|already|here|early|(?:(?:last|this|an?|one|two|three|\\d+)\\s+)?(?:turn|round|minute)s?(?:\\s+ago)?))*[\\s.!?)\\]}*_]*$)`,
  "iu",
);

/** A mode with a word of its own that leads to it, "with adv". */
const LED = /^(?:(?:with|at)\s|w\/)/iu;
/** A refused mode with nothing but a space behind it. */
const ALONE_REFUSED = new RegExp(`${REFUSING}${MODE}${BLANK}$`, "iu");
/** The first of two modes side by side whose second one is led to, "dis" in "without dis with adv". */
const FIRST_APART = new RegExp(`^${MODE}${BLANK}(?=(?:with|at)\\s|w/)`, "iu");

/**
 * Whether the parentheses or brackets around a mode, from `at` to `end`,
 * refuse it: a negating word stands in the same part of them, between two
 * commas and before a reason. "(adv, no dis)" and "(adv because not seen)"
 * keep theirs.
 */
function refusedInside(text: string, at: number, end: number): boolean {
  let depth = 0;
  let open = 0;
  for (let i = 0; i < at; i++) {
    if (/[([{]/.test(text[i]!) && depth++ === 0) open = i + 1;
    else if (/[)\]}]/.test(text[i]!) && depth > 0) depth--;
  }
  // "(adv) plus dis" leaves its bracket, which then holds that mode alone.
  for (let i = at; i < end && depth > 0; i++) {
    if (/[([{]/.test(text[i]!)) depth++;
    else if (/[)\]}]/.test(text[i]!)) depth--;
  }
  if (depth === 0) return false;
  let close = end;
  for (; close < text.length; close++) {
    if (/[([{]/.test(text[close]!)) depth++;
    else if (/[)\]}]/.test(text[close]!) && --depth === 0) break;
  }
  const part = text.slice(open, at).split(/[,;]/).at(-1)!;
  const before = LED.test(text.slice(at, end)) && ALONE_REFUSED.test(part) ? "" : part;
  const [after] = text.slice(end, close).split(/[,;](?!\s*but(?!\p{L}))/iu);
  const [given, against = ""] = after!.split(BUT);
  const other = [...before.matchAll(MODE_WORD)].at(-1);
  const otherEnd = other ? other.index + other[0].length : 0;
  const gone = (said: string) => NEGATING.test(said.replace(REASON, "")) || ENDED.test(said.replace(WHY_PART, ""));
  // Each of two modes keeps its reason: "with adv because unseen but dis because I can't see" is both.
  return NEGATING.test(before.slice(0, otherEnd))
    || (other ? gone(before.slice(otherEnd)) : NEGATING.test(before))
    || NEGATING.test(against.replace(ANY_MODE.test(against) ? REASON : WHY_PART, ""))
    || gone(given!);
}

const ABILITY_OR_SENSE = `(?:${[...Object.values(SKILLS).map(({ name }) => name), ...Object.entries(ABILITY_NAMES).flat(), "hearing", "sight", "smell", "taste", "touch", "scent", "sound", "vision"].join("|")})(?:\\s+(?:checks?|saves?))?`;
const ON_WHAT = `(?:on\\s+)?${ABILITY_OR_SENSE}(?:(?:\\s*[,/]\\s*|\\s+(?:and|or)\\s+)${ABILITY_OR_SENSE})*`;
/** What somebody cannot do or sense, which says nothing of a mode. */
const CANNOT = "(?:(?:I|he|she|they|we)\\s+)?can(?:['\\u2019]?t|\\s?not)\\s+(?:sneak\\s+attack|see|hear|hit|attack|crit|move|hide|dash|fly|speak)";
const WHOM = "(?:\\s+(?:me|him|her|them|it|the\\s+\\p{L}+))?";
/** Nothing to see by, which is why a mode is given. "no cover" or "no help" may be why it is not. */
const DARK = "no\\s+(?:lights?|sight|line\\s+of\\s+sight|vision|darkvision|view)";
/**
 * The four asides that a mode stands beside: "(can't see him but adv)",
 * "(adv from Help, but can't Sneak Attack)", right behind it why it is
 * given, "(dis no light)" and "(dis can't see)", and what it does not go
 * with, "(adv on hearing, but not sight)". There are only four, and all of
 * their words are listed, since a mode may be taken back in any words: "adv
 * vs a sleeping foe but he isn't asleep", "not entirely sure but adv". A
 * missing Advantage does less harm than a wrong one.
 */
const ASIDE_AHEAD = new RegExp(`(?<=[([{,;]\\s*)${CANNOT}${WHOM}\\s+but\\s*$`, "iu");
const ASIDE_BEHIND = new RegExp(`(?<=^(?:\\s+from\\s+help)?,?\\s+)but\\s+${CANNOT}(?=\\s*(?:$|[)\\]}]))|(?<=^\\s+${ON_WHAT})\\s*,?\\s+but\\s+not\\s+${ON_WHAT}(?=\\s*(?:$|[)\\]},;]))|(?<=^\\s+)(?:${CANNOT}${WHOM}|${DARK})(?=\\s*(?:$|[)\\]},;]))`, "iu");

/**
 * Whether nothing in the parentheses refuses the mode once such an aside is
 * left out. Beside another mode an aside gives neither back, as it would
 * tilt the roll: "(can't see but adv from help and dis from fog)".
 */
function onlyAside(text: string, at: number, end: number): boolean {
  if (ANY_MODE.test(`${text.slice(0, at).split(/[([{,;]/).at(-1)}|${text.slice(end).split(/[)\]},;]/)[0]}`)) return false;
  const before = text.slice(0, at).replace(ASIDE_AHEAD, "");
  const mode = text.slice(at, end);
  return !refusedInside(before + mode + text.slice(end).replace(ASIDE_BEHIND, ""), before.length, before.length + mode.length);
}

type Scan = {
  terms: Term[];
  /** What follows the formula, untrimmed: the words of a roll text. */
  rest: string;
  error?: FormulaError;
};

/**
 * Reads the formula at the start of `text` and stops where its words begin.
 * A refusal of a bound comes with the terms read so far, so a quick die can
 * still be added to a formula that is past one (addDie). The Dice field
 * reads on with it where more dice stand among the words.
 */
export function scan(text: string): Scan {
  const terms: Term[] = [];
  let i = 0;
  const skip = () => {
    const from = i;
    while (i < text.length && SPACE.test(text[i]!)) i++;
    return i > from;
  };
  const fail = (error: FormulaError, end = i): Scan => ({ terms, rest: text.slice(end), error });
  skip();
  let sign: 1 | -1 = 1;
  let signed = false;
  if (i < text.length && SIGN.test(text[i]!)) {
    sign = text[i] === "+" ? 1 : -1;
    signed = true;
    i++;
    skip();
  }
  for (;;) {
    const at = text.slice(i);
    const dice = DICE_TERM.exec(at);
    const number = dice ? null : NUMBER_TERM.exec(at);
    if (!dice && !number) return fail(signed ? FORMULA_ERRORS.sign : FORMULA_ERRORS.other);
    if (dice) {
      const count = dice[1] === "" ? 1 : Number(dice[1]);
      const sides = dice[2] === "%" ? 100 : Number(dice[2]);
      if (count < 1 || count > LIMITS.dicePerOp) return fail(FORMULA_ERRORS.dice);
      if (sides < 2 || sides > LIMITS.diceSidesMax) return fail(FORMULA_ERRORS.sides);
      const term: DiceTerm = { kind: "dice", sign, count, sides };
      if (dice[3] !== undefined) {
        const how = dice[3].toLowerCase();
        const n = dice[4] === "" ? 1 : Number(dice[4]);
        const drop = how === "dh" || how === "dl";
        if (n < 1 || n > (drop ? count - 1 : count)) return fail(FORMULA_ERRORS.keep);
        // A drop reads as the matching keep: 4d6dl1 keeps the three highest.
        term.keep = drop ? { high: how === "dl", n: count - n } : { high: how === "kh", n };
      }
      terms.push(term);
      i += dice[0].length;
    } else {
      const value = Number(number![0]);
      if (value > LIMITS.diceNumberMax) return fail(FORMULA_ERRORS.number);
      terms.push({ kind: "number", sign, value });
      i += number![0].length;
    }
    if (terms.length > LIMITS.diceTermsPerFormula) return fail(FORMULA_ERRORS.terms);
    const end = i;
    const spaced = skip();
    if (i >= text.length) return { terms, rest: "" };
    if (SIGN.test(text[i]!)) {
      sign = text[i] === "+" ? 1 : -1;
      signed = true;
      i++;
      skip();
      continue;
    }
    // Words begin only after a space. Anything glued to a term is a typo, not a label.
    if (!spaced) return fail(FORMULA_ERRORS.other, end);
    return { terms, rest: text.slice(end) };
  }
}

/**
 * The checks every whole formula passes: its dice, and its canonical text
 * within an op's 100 characters. The canonical text is what an op carries,
 * so the spaces a person typed never count.
 */
function checkWhole(terms: Formula, needsDie: boolean): Parsed {
  const dice = diceCount(terms);
  if ((needsDie && dice === 0) || dice > LIMITS.dicePerOp) return { ok: false, error: FORMULA_ERRORS.dice };
  if (formatFormula(terms).length > LIMITS.diceFormulaChars) return { ok: false, error: FORMULA_ERRORS.long };
  return { ok: true, formula: terms };
}

/** Dice and numbers alone, at least one die, words refused: a formula as an op carries it. */
export function parseFormula(text: string): Parsed {
  if (CONTROL.test(text)) return { ok: false, error: FORMULA_ERRORS.other };
  const s = scan(text);
  if (s.error) return { ok: false, error: s.error };
  if (s.rest.trim() !== "") return { ok: false, error: FORMULA_ERRORS.other };
  return checkWhole(s.terms, true);
}

/** Two modes with nothing but a space between. */
const SIDE_BY_SIDE = new RegExp(`^${MODE}${BLANK}${MODE}$`, "iu");
/** Which modes joined words say, in their order. */
const kindsOf = (said: string) => said.match(MODE_WORD)!.map((mode): AdvantageMode => (/dis/i.test(mode) ? "dis" : "adv"));

/** Words with each mode left blank, and with it what refuses or ends it. Every other word keeps its place. */
export function withoutModes(words: string): string {
  let said = words;
  for (const { 0: mode, index } of words.matchAll(MODES_JOINED)) {
    const from = index - (REFUSED.exec(words.slice(0, index))?.[0].length ?? 0);
    const end = index + mode.length;
    const to = end + (UNDONE.exec(words.slice(end))?.[0].length ?? 0);
    said = said.slice(0, from) + " ".repeat(to - from) + said.slice(to);
  }
  return said;
}

/**
 * The words that refuse one of two modes side by side and may refuse both,
 * or undefined: "no dis adv" is "no dis, adv" or "no dis or adv", and only
 * its writer knows.
 */
export function unclearModes(words: string): string | undefined {
  for (const { 0: said, index } of words.matchAll(MODES_JOINED)) {
    const refused = REFUSED.exec(words.slice(0, index))?.[0];
    if (refused && SIDE_BY_SIDE.test(said) && !FIRST_APART.test(said) && new Set(kindsOf(said)).size > 1 && !UNDONE.test(words.slice(index + said.length))) return refused + said;
  }
  return undefined;
}

/** Stands for a mode word until the marks around it are gone. No text holds one (CONTROL). */
const GAP = "\0";

/** The gap that a mode leaves. A "w" leads to it, "w adv", and the "W" of "Goblin W adv" is part of the name. */
const inTheGap = (mode: string) => (mode.startsWith("W ") ? `W ${GAP}` : GAP);

/** What stands between two of them goes with them, but for a bracket, whose other half may stay: "adv (dis from fog)". */
const BETWEEN_GAPS = "[^\\p{L}\\p{N}\\0()[\\]{}]*";
/** Marks around one or more of them: "*adv*.", "adv/dis" and "(adv)". */
const AROUND_GAPS = [/[-*_~<>|#=]*\0[*_~<>|#=.!?]*/g, new RegExp(`\\0(?:${BETWEEN_GAPS}(?:${JOINING}${BETWEEN_GAPS})*\\0)+`, "giu"), /[([{]\s*[+\u2212]?\s*\0\s*[,;:]?\s*[)\]}]/g];

/** Words with the marks that only stood around a mode taken away: "Stealth (adv)", "Stealth, adv", "Stealth - adv, hurried". The slash of "adv / 2" divides, so it stays. */
function closeGaps(words: string): string {
  let text = words;
  for (let before = ""; before !== text; ) {
    before = text;
    for (const marks of AROUND_GAPS) text = text.replace(marks, GAP);
  }
  return text
    .replace(/(^\s*|[([{]\s*)\0\s*(?:[,;:]|\/(?!\s*(?:(?:[+\-\u2212.]|plus|minus)?\s*\d+(?![\p{L}\d])|(?:two|three|four)\b))|and\b|[-\u2013\u2014](?=\s*\p{L})(?!\s*d\d))?\s*/giu, "$1")
    .replace(/(?:\s*(?:[,;:&/+\-\u2212\u2013\u2014]|\band\b))*\s*\0(?:[\s,;:]*(?=$|[)\]}])|(?=\s*[,;:]))/gi, "")
    .replaceAll(GAP, " ");
}

/**
 * The Dice field's text: a formula, then words. `adv`, `advantage`, `dis`
 * and `disadvantage`, in any case, wherever they stand among the words and
 * whatever marks stand around them, are advantage sources ("typed"). Typing
 * both gives both, which the cancel rule resolves with every other source
 * (3.3). One that the words refuse or cancel, "no adv", "adv lost", is none.
 * The other words, joined by single spaces, are the label.
 */
export function parseRollText(text: string): ParsedRollText {
  const read = splitRollText(text);
  if (!read.ok) return read;
  const { formula, sources, words } = read;
  if (words.length > LIMITS.diceLabelChars) return { ok: false, error: FORMULA_ERRORS.label };
  return words === "" ? { ok: true, formula, sources } : { ok: true, formula, sources, label: words };
}

/** parseRollText before its words are a label, so of any length: the words can hold more dice, each with its damage type. */
export function splitRollText(text: string): { ok: true; formula: Formula; sources: AdvantageSource[]; words: string } | { ok: false; error: FormulaError } {
  if (CONTROL.test(text)) return { ok: false, error: FORMULA_ERRORS.other };
  const s = scan(text);
  if (s.error) return { ok: false, error: s.error };
  const whole = checkWhole(s.terms, true);
  if (!whole.ok) return whole;
  const sources: AdvantageSource[] = [];
  const read = (said: string, at: number, all: string): string => {
    const refused = REFUSED.test(all.slice(0, at));
    // "without dis with adv" speaks of each on its own.
    const first = refused ? FIRST_APART.exec(said)?.[0] : undefined;
    if (first) return first + read(said.slice(first.length), at + first.length, all);
    const kinds = kindsOf(said);
    if (refused || (refusedInside(all, at, at + said.length) && !onlyAside(all, at, at + said.length))) return said;
    const undone = UNDONE.exec(all.slice(at + said.length))?.[0];
    // "adv and dis canceled", "adv and Restrained's dis cancel": the two together give none.
    const together = new Set(kinds).size > 1 || (/cancels?$/i.test(undone ?? "") && sources.some((source) => source.kind !== kinds[0]));
    if (undone && !together) return said;
    for (const kind of kinds) sources.push({ kind, from: "typed" });
    return said.replace(MODE_WORD, inTheGap);
  };
  const rest = s.rest.replace(MODES_JOINED, read);
  const words = closeGaps(rest).split(/[ \t]+/).filter(Boolean).join(" ");
  return { ok: true, formula: whole.formula, sources, words };
}

/**
 * `roll.dice`'s extra (4.1): dice and numbers added after the d20 and the
 * bonus, "+1d4" or "-4". No die is needed, and a bare first term adds.
 */
export function parseExtra(text: string): Parsed {
  if (CONTROL.test(text) || text.trim() === "") return { ok: false, error: FORMULA_ERRORS.other };
  if (text.trim().length > LIMITS.diceExtraChars) return { ok: false, error: FORMULA_ERRORS.long };
  const s = scan(text);
  if (s.error) return { ok: false, error: s.error };
  if (s.rest.trim() !== "") return { ok: false, error: FORMULA_ERRORS.other };
  return checkWhole(s.terms, false);
}

/**
 * One resolved mode on the formula's one d20 (3.4): exactly one term that is
 * `1d20`, positive, with no keep, becomes `2d20kh1` or `2d20kl1`. A roll
 * without one d20 is refused, so a source on damage never adds a die.
 */
export function applyMode(formula: Formula, mode: AdvantageMode): Parsed {
  const at: number[] = [];
  formula.forEach((t, i) => {
    if (t.kind === "dice" && t.sign === 1 && t.count === 1 && t.sides === 20 && !t.keep) at.push(i);
  });
  if (at.length !== 1) return { ok: false, error: FORMULA_ERRORS.mode };
  const out = formula.map((t, i): Term => (i === at[0] ? { kind: "dice", sign: 1, count: 2, sides: 20, keep: { high: mode === "adv", n: 1 } } : t));
  if (diceCount(out) > LIMITS.dicePerOp) return { ok: false, error: FORMULA_ERRORS.dice };
  // `2d20kh1` is three characters longer than `1d20`, and a result stores the text as rolled, which must still parse (roll.ts rolledTerms).
  if (formatFormula(out).length > LIMITS.diceFormulaChars) return { ok: false, error: FORMULA_ERRORS.long };
  return { ok: true, formula: out };
}

function termText(t: Term): string {
  if (t.kind === "number") return String(t.value);
  return `${t.count}d${t.sides}${t.keep ? `${t.keep.high ? "kh" : "kl"}${t.keep.n}` : ""}`;
}

/**
 * The canonical text, "1d20+5": lowercase, no spaces, every count and n
 * written. With a mode it writes the mode's d20 back as `1d20` and says the
 * mode in the SRD's capitals, so the text says what was asked: "1d20+5 with
 * Advantage".
 */
export function formatFormula(formula: Formula, mode?: AdvantageMode): string {
  let modeAt = -1;
  if (mode) modeAt = formula.findIndex((t) => t.kind === "dice" && t.sign === 1 && t.count === 2 && t.sides === 20 && t.keep?.n === 1 && t.keep.high === (mode === "adv"));
  const text = formula
    .map((t, i) => {
      const body = i === modeAt ? "1d20" : termText(t);
      if (i === 0) return t.sign === -1 ? `-${body}` : body;
      return `${t.sign === -1 ? "-" : "+"}${body}`;
    })
    .join("");
  return mode ? `${text} with ${mode === "adv" ? "Advantage" : "Disadvantage"}` : text;
}

/** The dice a formula rolls, every die of a term counted, kept or not. */
export function diceCount(formula: Formula): number {
  let n = 0;
  for (const t of formula) if (t.kind === "dice") n += t.count;
  return n;
}

/** The lowest and highest totals a formula can roll. */
export function formulaRange(formula: Formula): { min: number; max: number } {
  let min = 0;
  let max = 0;
  for (const t of formula) {
    const lo = t.kind === "number" ? t.value : t.keep ? t.keep.n : t.count;
    const hi = t.kind === "number" ? t.value : lo * t.sides;
    if (t.sign === 1) {
      min += lo;
      max += hi;
    } else {
      min -= hi;
      max -= lo;
    }
  }
  return { min, max };
}

/** A critical hit's damage (doc 3): every dice term's count doubled, a keep's n with it. */
export function doubleDice(formula: Formula): Formula {
  return formula.map((t): Term => (t.kind === "dice" ? { ...t, count: t.count * 2, ...(t.keep ? { keep: { high: t.keep.high, n: t.keep.n * 2 } } : {}) } : t));
}

/**
 * A quick die added to the Dice field's text (8.2): "d6" becomes "2d6" and
 * "2d6" gains "+1d8", the words after the formula kept. A text with no
 * formula gets the die in front of its words, and a formula with something
 * glued to it gets the die at its end, so a tap never rewrites a typo.
 */
export function addDie(text: string, sides: number): string {
  const trimmed = text.trim();
  if (trimmed === "") return `1d${sides}`;
  const s = scan(trimmed);
  if (s.terms.length === 0) return `1d${sides} ${trimmed}`;
  if (s.error === FORMULA_ERRORS.other) return `${trimmed}+1d${sides}`;
  const terms = [...s.terms];
  let at = -1;
  terms.forEach((t, i) => {
    if (t.kind === "dice" && t.sign === 1 && t.sides === sides && !t.keep) at = i;
  });
  const found = terms[at];
  if (found && found.kind === "dice") terms[at] = { ...found, count: found.count + 1 };
  else terms.push({ kind: "dice", sign: 1, count: 1, sides });
  const rest = s.error ? "" : s.rest.trim();
  return rest === "" ? formatFormula(terms) : `${formatFormula(terms)} ${rest}`;
}

/**
 * A d20 roll with a bonus, as rolled: "1d20+5", "1d20-1", "1d20" for 0, and
 * with a mode its d20 already doubled ("2d20kh1+5"), so its text and range
 * match the result's. An op sends d20Formula(bonus) and the mode beside it.
 */
export function d20Formula(bonus: number, mode?: AdvantageMode): string {
  const terms: Formula = [{ kind: "dice", sign: 1, count: 1, sides: 20 }];
  if (bonus !== 0) terms.push({ kind: "number", sign: bonus < 0 ? -1 : 1, value: Math.abs(bonus) });
  if (!mode) return formatFormula(terms);
  const applied = applyMode(terms, mode);
  return formatFormula(applied.ok ? applied.formula : terms);
}

/**
 * The cancel rule (3.3, SRD 5.2.1): advantage when the sources hold only
 * advantage, disadvantage when only disadvantage, and none when they hold
 * none or both, however many of each. Only the builder of an op calls it,
 * once, so no cancellation is lost to an early resolve.
 */
export function resolveAdvantage(sources: readonly AdvantageSource[]): AdvantageMode | undefined {
  const adv = sources.some((s) => s.kind === "adv");
  const dis = sources.some((s) => s.kind === "dis");
  if (adv && !dis) return "adv";
  if (dis && !adv) return "dis";
  return undefined;
}

/** What an op carries of its sources: the resolved mode, and `cancelled` when both kinds were there, which a later Lucky must know (5.4). */
export function advantageFields(sources: readonly AdvantageSource[]): { mode?: AdvantageMode; cancelled?: true } {
  const mode = resolveAdvantage(sources);
  if (mode) return { mode };
  return sources.some((s) => s.kind === "adv") && sources.some((s) => s.kind === "dis") ? { cancelled: true } : {};
}
