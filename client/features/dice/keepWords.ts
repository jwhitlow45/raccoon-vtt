import { DAMAGE_TYPES } from "#shared/rules/damage.ts";

/**
 * Dice that are dropped or kept, said in words after a typed formula: "4d6
 * drop lowest", "2d20 keep the higher", "4d6, best 3", "4d6 kh 3". The
 * words become the short form the formula reader knows, right after the
 * dice they go with.
 *
 * What is read is a closed grammar: a verb, "the", a number, a side, a
 * number and a word for dice, most of them optional, or a short form with
 * spaces in it. Every other text in which such a word could mean dice is
 * refused, since it would roll and add dice its writer meant to leave out.
 * `write` then holds the refusal's words.
 */
type Side = "h" | "l";
type Verb = "k" | "d";

const listed = (words: string) => words.split(" ");
const HIGH = listed("highest best high higher top largest biggest");
const LOW = listed("lowest worst low lower bottom smallest");
/** Sides that hardly start a name. The others do, "best friend", "worst case", "high ground". */
const PLAIN_SIDES = new Set(listed("highest largest biggest lowest smallest"));
const SIDES = new Map<string, Side>([...HIGH.map((word) => [word, "h"] as const), ...LOW.map((word) => [word, "l"] as const)]);
const KEEPS = listed("keep keeps keeping take takes taking use uses using pick picks picking choose chooses choosing select selects selecting");
const DROPS = listed("drop drops dropping remove removes removing lose loses losing ignore ignores ignoring discard discards discarding exclude excludes excluding without w/o");
const VERBS = new Map<string, Verb>([...KEEPS.map((word) => [word, "k"] as const), ...DROPS.map((word) => [word, "d"] as const)]);
/** Verbs that say nothing else beside dice and a number: "keep 3". "lose 2 turns" is a name. */
const PLAIN_VERBS = /^(?:keep|drop)/;
const NUMBERS = listed("one two three four five six seven eight nine ten");
export const NUMBER_WORD = `(?:${NUMBERS.join("|")})`;
const DICE_WORDS = new Set(listed("dice die roll rolls result results one ones"));
/** After a side these say what becomes of it: "lowest dropped". */
const DONE = new Set(listed("dropped kept removed discarded ignored excluded lost taken used counts count only"));
const TYPES = new Set<string>(DAMAGE_TYPES);
/** What comes after these is added or taken away. */
const SUMS = listed("plus minus add adds adding subtract subtracts subtracting less");
/** Words that no name goes on with, so what stands before them is a side: "best of three", "higher for the attack". */
const LINKS = new Set([...listed("of for and or to in on at with from is are was then but by as when if per"), ...SUMS, ...TYPES]);
/** After the words these change how many dice they mean: "keep the highest half". */
const AMOUNTS = new Set(listed("of half all both couple pair few each every other others rest"));
/** What may stand between the dice, or a comma, and a side that means them. */
const LIGHT = new Set([...listed("the a an my your only just very and or then but with of no not minus less except plus add"), ...VERBS.keys(), ...NUMBERS, ...DICE_WORDS, ...DONE, ...AMOUNTS]);
const SHORT = /^[kd][hl]?$/;
const OPENS = /^[([]$/;
const CLOSES = /^[)\]]$/;
const BREAKS = /^[,;]$/;
const SIGN = /^[+\-\u2212\u2013\u2014]$/;
const CLAUSE_STARTS = /^[,;()[\]]$/;

const TERM = "(?:\\d*d(?:\\d+|%)(?:[kd][hl]\\d*)?|\\d+)";
const JOINT = "[+\\-\\u2212]|(?<=\\s)(?:plus|minus)(?:\\s+an?)?(?=\\s)";
/** Dice, and numbers and more dice added to them with no name between. */
const CHAIN = new RegExp(`(?<![\\p{L}\\p{N}])${TERM}(?:\\s*(?:${JOINT}|(?:&|(?<=\\s)(?:and|with)(?:\\s+an?)?(?=\\s))(?:\\s*(?:${JOINT}))?)\\s*${TERM})*(?![\\p{L}\\p{N}])`, "giu");
const DICE = /(\d*)d(\d+|%)((?:[kd][hl]\d*)?)/gi;

type Dice = { end: number; typed: string; count: number; sides: string; form: string };
type Chain = { at: number; end: number; dice: Dice[] };
type Token = { at: number; end: number; word: string; n?: number };

function chainsOf(text: string): Chain[] {
  return [...text.matchAll(CHAIN)]
    .map((chain) => ({
      at: chain.index,
      end: chain.index + chain[0].length,
      dice: [...chain[0].matchAll(DICE)].map((dice) => ({ end: chain.index + dice.index + dice[0].length, typed: dice[0], count: Number(dice[1] || 1), sides: dice[2]!, form: dice[3]!.toLowerCase() })),
    }))
    .filter((chain) => chain.dice.length > 0);
}

/** Words, numbers and signs from `from` to `to`. A number tight to letters before it is one, "best3", and before them is none, "3rd". "K7QH" is one word. */
function tokensOf(text: string, from: number, to: number): Token[] {
  return [...text.slice(from, to).matchAll(/w\/o\b|\p{L}+\d+(?!(?:dice|die)\b)\p{L}[\p{L}\p{N}]*|\p{L}[\p{L}'\u2019]*|\d+\p{L}[\p{L}\p{N}]*|\d+|\S/giu)].map((token) => {
    const word = token[0].toLowerCase();
    const n = /^\d+$/.test(word) ? Number(word) : NUMBERS.includes(word) ? NUMBERS.indexOf(word) + 1 : undefined;
    return { at: from + token.index, end: from + token.index + token[0].length, word, ...(n !== undefined ? { n } : {}) };
  });
}

/** How many dice a short form keeps, and of which side: "dl1" and "kh3" of four are the same. */
function keptOf(count: number, form: string): string {
  const n = Number(form.slice(2) || 1);
  return `${/^(?:kh|dl)/.test(form) ? "highest" : "lowest"} ${form.startsWith("k") ? n : count - n}`;
}

type Said = { verb?: Verb; side: Side; n?: number; plain: boolean; sure: boolean; dice: boolean; short: boolean; next: number };

/** The words of the grammar from token `i` on, or null. `plain` words start no name, and `sure` ones mean the one die they name with no verb and no number. */
function saidAt(tokens: readonly Token[], i: number): Said | null {
  let at = i;
  const take = <T,>(read: (token: Token) => T | undefined): T | undefined => {
    const got = tokens[at] ? read(tokens[at]!) : undefined;
    if (got !== undefined) at++;
    return got;
  };
  const number = () => take((token) => token.n);
  const short = take((token) => (SHORT.test(token.word) ? token.word : undefined));
  if (short !== undefined) {
    const n = number();
    const [verb, side] = [short[0] as Verb, (short[1] ?? (short[0] === "k" ? "h" : "l")) as Side];
    return { verb, side, ...(n !== undefined ? { n } : {}), plain: short.length === 2 || n !== undefined, sure: true, dice: false, short: true, next: at };
  }
  const verb = take((token) => VERBS.get(token.word));
  // "drop-lowest"
  if (verb && tokens[at]?.word === "-" && tokens[at]!.at === tokens[at - 1]!.end) at++;
  take((token) => (token.word === "the" ? true : undefined));
  const before = number();
  const word = tokens[at]?.word;
  const side = take((token) => SIDES.get(token.word));
  if (side === undefined) return null;
  const n = before ?? number();
  const dice = take((token) => (DICE_WORDS.has(token.word) ? true : undefined)) ?? false;
  return { ...(verb ? { verb } : {}), side, ...(n !== undefined ? { n } : {}), plain: PLAIN_SIDES.has(word!), sure: /^(?:highest|best)$/.test(word!), dice, short: false, next: at };
}

/** A word a name goes on with: "best friend". */
const inName = (token: Token | undefined) => token !== undefined && token.n === undefined && /^\p{L}/u.test(token.word) && !SIDES.has(token.word) && !LINKS.has(token.word) && !LIGHT.has(token.word) && !SHORT.test(token.word);

const counts = (token: Token) => token.n !== undefined || AMOUNTS.has(token.word);
const adds = (token: Token | undefined) => token !== undefined && (SUMS.includes(token.word) || SIGN.test(token.word));
const about = (token: Token) => LINKS.has(token.word) || LIGHT.has(token.word) || CLAUSE_STARTS.test(token.word) || SIGN.test(token.word);

/** Whether a number or an amount with no name of its own follows from token `i` on, with only words about dice between: "highest, 3", "highest (3)", "highest with two dice". "drop lowest for each stat" has a name after it, and "highest, add 3" an amount. */
function countsOn(tokens: readonly Token[], i: number): boolean {
  let at = i;
  while (tokens[at] && !counts(tokens[at]!) && about(tokens[at]!)) at++;
  const token = tokens[at];
  if (!token || !counts(token) || inName(tokens[at + 1])) return false;
  const next = tokens[at + 1]?.word ?? "";
  const right = tokens.slice(i, at - 1).every((word) => BREAKS.test(word.word) || /^(?:and|with|then|but|&)$/.test(word.word) || TYPES.has(word.word));
  const added = token.n !== undefined && at > i && adds(tokens[at - 1]) && (right ? !LIGHT.has(next) || LINKS.has(next) : !/^\p{L}/u.test(next));
  return !added || countsOn(tokens, at + 1);
}

/** "Keep: 4d6kh3. Drop: 4d6dl1.": both short forms where the words do not say which. The line under the field holds about 32 letters. */
function eitherForm(dice: Dice, side?: Side, n?: number): string {
  const count = Math.max(2, dice.count);
  const many = n !== undefined && n > 0 && n < count ? n : undefined;
  // "lowest" with no verb may keep it or drop it.
  const [keep, drop] = side === "l" ? [`kl${many ?? 1}`, `dl${many ?? 1}`] : [`kh${count - 1}`, "dl1"];
  const typed = `${count}d${dice.sides}`;
  const words = `Keep: ${typed}${keep}. Drop: ${typed}${drop}.`;
  return words.length > 30 ? `Keep with ${keep}, drop with ${drop}.` : words;
}

/** A formula, what stands between it and the next one, and the dice there that words could mean. */
type Place = {
  text: string;
  chain: Chain;
  next: Chain | undefined;
  tokens: readonly Token[];
  /** Null where the words may mean one or another of its dice. */
  meant: Dice | null;
  several: boolean;
  /** The dice a refusal shows its forms for. */
  most: Dice;
  /** Whether dice of two or more stand further left. */
  others: boolean;
};
/** The text with the words read, or the words of a refusal. */
type Step = { text: string } | { write: string };

function placeOf(text: string, chain: Chain, next: Chain | undefined, many: Dice | undefined): Place {
  const open = chain.dice.filter((dice) => dice.form === "");
  const meant = chain.dice.length === 1 || open.length === 0 ? chain.dice.at(-1)! : open.length === 1 ? open[0]! : null;
  const more = chain.dice.filter((dice) => dice.count > 1);
  return { text, chain, next, tokens: tokensOf(text, chain.end, next?.at ?? text.length), meant, several: more.length > 0, most: more.find((dice) => dice.form === "") ?? more[0] ?? many ?? chain.dice[0]!, others: many !== undefined };
}

const refusal = (place: Place, said?: Said | null): Step => ({ write: eitherForm(place.most, said && !said.verb ? said.side : undefined, said?.n) });

/** The text with `form` right after its dice, in place of the words from `from` to `to`. */
function written(place: Place, dice: Dice, form: string, from: number, to: number): Step {
  const same = dice.form !== "" && keptOf(dice.count, dice.form) === keptOf(dice.count, form);
  if (dice.form !== "" && !same) return refusal(place);
  // The comma, the "and" or the dash that led to the words goes with them.
  const between = place.text.slice(dice.end, from).replace(/(?:\s*(?:[,;([]|(?<=\s)(?:[-\u2212\u2013\u2014]|and|then|but)))*\s*$/iu, "");
  // Right after dice a comma is a typo, so a space keeps the one after the words apart from them.
  return { text: `${place.text.slice(0, dice.end)}${same ? "" : form}${between}${place.text.slice(to).replace(/^(?=[^\s])/u, " ")}` };
}

/** "4d6 d1", whose short form reads as the next formula. It is no die, and the d2 of "4d6 d2" may be one. */
function shortDie(place: Place): Step | null {
  const { text, next, tokens, meant, most, several } = place;
  const die = next && /^d(\d+)/i.exec(text.slice(next.at, next.end));
  if (!die || !several || !tokens.every((token) => BREAKS.test(token.word) || OPENS.test(token.word))) return null;
  const end = next.at + die[0].length;
  const close = tokens.some((token) => OPENS.test(token.word)) ? /^\s*[)\]]/.exec(text.slice(end))?.[0].length : 0;
  if (die[1] === "1" && meant && meant.count > 1 && close !== undefined) return written(place, meant, "dl1", tokens[0]?.at ?? next.at, end + close);
  return Number(die[1]) < most.count ? refusal(place) : null;
}

/** The words before token `i` in its clause, which starts at a comma or a parenthesis. */
function leadOf(tokens: readonly Token[], i: number): Token[] {
  let from = i;
  while (from > 0 && !CLAUSE_STARTS.test(tokens[from - 1]!.word)) from--;
  return tokens.slice(from, i);
}
const startsClause = (lead: readonly Token[]) => lead.every((word) => /^(?:and|then|but)$/.test(word.word));
/** "high-backed chair", "top-down" */
const inCompound = (tokens: readonly Token[], i: number) => SIDES.has(tokens[i]!.word) && !PLAIN_SIDES.has(tokens[i]!.word) && tokens[i + 1]?.word === "-" && tokens[i + 1]!.at === tokens[i]!.end && tokens[i + 2]?.at === tokens[i + 1]!.end && inName(tokens[i + 2]);

/** Whether what stands around the words leaves open how many dice they mean, or whether they mean dice at all. `last` is the token after them. */
function leftOpen({ text, chain, next, tokens, most }: Place, said: Said, i: number, last: number, closed: boolean): boolean {
  const tail = tokens[last];
  const before = tokens.slice(0, i);
  // "drop lowest 2d6"
  if (!tail && next) return true;
  // "4d6 and 3 drop lowest", "half but discard 2 lowest", "3, drop the lowest"
  if (/(?:&|\b(?:and|with))\s*\d+$/i.test(text.slice(chain.at, chain.end))) return true;
  if (before.some(counts) && before.every((word) => counts(word) || about(word))) return true;
  if (countsOn(tokens, last)) return true;
  // "fog (K)"
  if (said.short && !said.plain && (tail || before.some(inName))) return true;
  if (!tail) return false;
  // "drop 2 lowest 1", "keep highest half", "keep highest 3 of 4", "lowest dropped"
  if (counts(tail) || /^\d+(?:dice|die)$|^[:x*/=)\]]$/.test(tail.word) || (DONE.has(tail.word) && tail.word !== "only")) return true;
  if (closed) return false;
  // "keep highest-3"
  if (tail.word === "-" && tail.at === tokens[last - 1]!.end && said.n === undefined && !said.dice && (tokens[last + 1]?.n ?? Infinity) <= most.count) return true;
  if (!inName(tail)) return false;
  // "the first one takes the lowest card", "highest bidder", "keep best man"
  if (leadOf(tokens, i).some(inName)) return true;
  return said.n === undefined && (said.verb === undefined || !(said.plain || said.dice));
}

/** The words of the grammar at token `i`, read into the text, or null where there are none for certain. */
function readAt(place: Place, i: number): Step | null {
  const { text, chain, tokens, meant } = place;
  const said = saidAt(tokens, i);
  if (!said || !meant) return null;
  const starts = startsClause(leadOf(tokens, i));
  if (said.short && !starts) return null;
  if (!said.verb) {
    // "4d6 - 1 highest": the number may count dice and be no part of the sum.
    const counted = i === 0 && /(?<![\p{L}\p{N}])\d+$/u.test(text.slice(chain.at, chain.end));
    if (!starts || counted || said.side === "l" || (said.n === undefined && !said.sure)) return null;
  }
  const opened = i > 0 && OPENS.test(tokens[i - 1]!.word);
  const closed = opened && CLOSES.test(tokens[said.next]?.word ?? "");
  const last = said.next + (closed ? 1 : 0);
  if (opened !== closed || leftOpen(place, said, i, last, closed)) return null;
  const n = said.n ?? 1;
  if (meant.count < 2) {
    // One die has none to drop. Words with no verb are its name, and so are initials, "1d20 DH".
    if (!said.verb || (said.short && said.n === undefined)) return null;
    if (place.others) return refusal(place);
    if (!said.short && n === 1) return { write: `Write 2d${meant.sides}${said.verb}${said.side}1.` };
  }
  return written(place, meant, `${said.verb ?? "k"}${said.side}${n}`, tokens[i]!.at, tokens[last - 1]!.end);
}

/** Whether the word at token `i`, which was not read, could still mean dice. Then they must not all be rolled under it. */
function couldMeanDice({ tokens, most }: Place, i: number): boolean {
  const { word, end } = tokens[i]!;
  const [lead, after] = [leadOf(tokens, i), tokens[i + 1]];
  const few = (token: Token | undefined) => token?.n !== undefined && token.n <= most.count;
  const light = lead.every((token) => LIGHT.has(token.word) || token.n !== undefined || SIGN.test(token.word) || /^[&:]$/.test(token.word));
  if (SIDES.has(word)) {
    const verbAt = lead.findLastIndex((token) => VERBS.has(token.word));
    if (PLAIN_SIDES.has(word)) return light || verbAt >= 0 || !inName(after);
    if (inName(after)) return lead.some(few) ? light || verbAt >= 0 : verbAt >= 0 && lead.slice(verbAt).every((token) => LIGHT.has(token.word) || token.n !== undefined || token.word === "-");
    // "toss the worst", "sum of best 2". "aim high" is a name.
    const before = lead.at(-1);
    return light || verbAt >= 0 || few(before) || /^(?:the|of)$/.test(before?.word ?? "") || (after !== undefined && (DONE.has(after.word) || DICE_WORDS.has(after.word) || few(after)));
  }
  const tight = after !== undefined && after.at === end;
  if (SHORT.test(word) || /^[hl]$/.test(word)) {
    // A "d" that lost its number, "fire; d + 2 cold", stands before an operator, and in "D. Smith" and "D&D" a sign is tight to it.
    if ((i > 0 && word.length === 1 && adds(after)) || (tight && /^[.&\-\u2019']$/.test(after.word))) return false;
    return light && (/^[hl]$/.test(word) ? tight && few(after) : word.length === 2 || startsClause(lead) || few(after));
  }
  if (!VERBS.has(word)) return false;
  const at = after?.word === "the" ? i + 2 : i + 1;
  if (tokens[at]?.n === undefined) return false;
  const plain = PLAIN_VERBS.test(word);
  return inName(tokens[at + 1]) ? startsClause(lead) && plain && few(tokens[at]) : plain || few(tokens[at]);
}

/** One set of such words after a formula, read or refused, or null where only names stand there. */
function stepAfter(place: Place): Step | null {
  const { tokens, several } = place;
  const die = shortDie(place);
  if (die) return die;
  for (let i = 0; i < tokens.length; i++) {
    if (inCompound(tokens, i)) continue;
    const read = readAt(place, i);
    if (read) return read;
    if (several && couldMeanDice(place, i)) return refusal(place, leadOf(tokens, i).some((token) => VERBS.has(token.word)) ? null : saidAt(tokens, i));
  }
  return null;
}

const TIGHT = /(?<![\p{L}\p{N}])(\d*d(?:\d+|%))([kd])([hl]?)(\d*)(?![\p{L}\p{N}])/giu;
/** A number a space away from its short form: "4d6kh 3". */
const NUMBER_APART = new RegExp(`(?<![\\p{L}\\p{N}])(\\d*d(?:\\d+|%)[kd][hl])\\s+(\\d+|${NUMBER_WORD})(?![\\p{L}\\p{N}])`, "giu");

/** The text with every set of such words as a short form, or the words of its refusal. */
export function keepWords(typed: string): { text: string; write?: string } {
  let text = typed
    .replace(TIGHT, (_, dice: string, verb: string, side: string, n: string) => `${dice}${verb}${side || (verb.toLowerCase() === "k" ? "h" : "l")}${n}`)
    .replace(NUMBER_APART, (_, dice: string, n: string) => `${dice}${NUMBERS.indexOf(n.toLowerCase()) + 1 || n}`);
  read: for (;;) {
    const chains = chainsOf(text);
    let many: Dice | undefined;
    for (const [i, chain] of chains.entries()) {
      const step = stepAfter(placeOf(text, chain, chains[i + 1], many));
      if (step && "write" in step) return { text, write: step.write };
      if (step) {
        text = step.text;
        continue read;
      }
      many ??= chain.dice.find((dice) => dice.count > 1);
    }
    return { text };
  }
}
