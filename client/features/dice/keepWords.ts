import { FORMULA_ERRORS, MODES } from "#shared/dice/formula.ts";
import { DAMAGE_TYPES } from "#shared/rules/damage.ts";

/**
 * Dice that are dropped or kept, said in words after a typed formula: "4d6
 * drop lowest", "2d20 keep the higher", "4d6, best 3", "4d6 kh 3". The
 * words become the short form the formula reader knows, right after the
 * dice they go with.
 *
 * What is read is a closed grammar: a verb, "the", a number, a side, a
 * number and a word for dice, most of them optional, or a short form with
 * spaces in it. The words take dice away only where they stand as a part of
 * their own, up to the next comma, parenthesis or operator, or where "keep"
 * or "drop" says it. Anywhere else they are a name, "Highest Bidder", or
 * the text is refused where they could be either: it would roll dice its
 * writer meant to leave out, or leave out dice under a name. A text that
 * says how often to roll, "6 times", is refused too, as the field rolls
 * once. `write` then holds the refusal's words.
 */
type Side = "h" | "l";
type Verb = "k" | "d";

const listed = (words: string) => words.split(" ");
const HIGH = listed("highest best high higher better top largest biggest greater larger bigger max maximum greatest");
const LOW = listed("lowest worst low lower worse bottom smallest smaller min minimum");
const SIDES = new Map<string, Side>([...HIGH.map((word) => [word, "h"] as const), ...LOW.map((word) => [word, "l"] as const)]);
/** Sides that hardly end a name, as "aim high" and "second best" do. */
const PLAIN_SIDES = new Set(listed("highest largest biggest lowest smallest"));
/** Sides only behind a verb, "take the greater". Elsewhere they are names: "potion of healing (greater)", "max damage". */
const VERB_SIDES = new Set(listed("greater larger bigger smaller max maximum min minimum"));
/** Sides that never mean dice for certain without a verb: "fireball, 2 higher". */
const COMPARED = /^(?:higher|better)$/;
const KEEPS = listed("keep keeps keeping take takes taking use uses using pick picks picking choose chooses choosing select selects selecting");
const DROPS = listed("drop drops dropping toss tosses tossing remove removes removing lose loses losing ignore ignores ignoring discard discards discarding exclude excludes excluding without w/o");
const VERBS = new Map<string, Verb>([...KEEPS.map((word) => [word, "k"] as const), ...DROPS.map((word) => [word, "d"] as const)]);
/** Verbs that mean dice also with a name around them, "Strength drop lowest", and with a number alone, "keep 3". "use highest slot" and "lose 2 turns" are names. */
const PLAIN_VERBS = /^(?:keep|drop)/;
/** Words before a verb that turn it around: "do not drop lowest". */
const NEGATIONS = new Set(listed("not don't dont never no without cannot can't"));
const NUMBERS = listed("one two three four five six seven eight nine ten");
export const NUMBER_WORD = `(?:${NUMBERS.join("|")})`;
/** A number before one of these counts rolls and no dice: "drop lowest 3 times a day". */
const REPEATS = /^(?:times?|sets?)$/;
const DICE_WORDS = new Set(listed("dice die roll rolls result results number numbers value values score scores one ones"));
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
const LIGHT = new Set([...listed("the a an my your do only just very and or then but with of x \u00d7 minus less except plus add"), ...NEGATIONS, ...VERBS.keys(), ...NUMBERS, ...DICE_WORDS, ...DONE, ...AMOUNTS, ...VERB_SIDES]);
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

type Dice = { end: number; count: number; sides: string; form: string };
type Chain = { at: number; end: number; dice: Dice[] };
type Token = { at: number; end: number; word: string; n?: number };

function chainsOf(text: string): Chain[] {
  return [...text.matchAll(CHAIN)]
    .map((chain) => ({
      at: chain.index,
      end: chain.index + chain[0].length,
      dice: [...chain[0].matchAll(DICE)].map((dice) => ({ end: chain.index + dice.index + dice[0].length, count: Number(dice[1] || 1), sides: dice[2]!, form: dice[3]!.toLowerCase() })),
    }))
    .filter((chain) => chain.dice.length > 0);
}

/** Words, numbers and signs from `from` to `to`. A number tight to letters before it is one, "best3", and before them is none, "3rd". "K7QH" is one word, and so is "10 min". */
function tokensOf(text: string, from: number, to: number): Token[] {
  return [...text.slice(from, to).matchAll(/w\/o\b|(?<![\p{L}\d]|[+\-\u2212]\s*)(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s*min\b|\p{L}+\d+(?!(?:dice|die)\b)\p{L}[\p{L}\p{N}]*|\p{L}[\p{L}'\u2019]*|\d+(?!(?:dice|die)\b)\p{L}[\p{L}\p{N}]*|\d+|\S/giu)].map((token) => {
    const word = token[0].toLowerCase().replace(/\u2019/g, "'");
    const n = /^\d+$/.test(word) ? Number(word) : NUMBERS.includes(word) ? NUMBERS.indexOf(word) + 1 : undefined;
    return { at: from + token.index, end: from + token.index + token[0].length, word, ...(n !== undefined ? { n } : {}) };
  });
}

/** How many dice a short form keeps, and of which side: "dl1" and "kh3" of four are the same. */
function keptOf(count: number, form: string): string {
  const n = Number(form.slice(2) || 1);
  return `${/^(?:kh|dl)/.test(form) ? "highest" : "lowest"} ${form.startsWith("k") ? n : count - n}`;
}

type Said = { verb?: Verb; side: Side; n?: number; firm: boolean; whole: boolean; sure: boolean; short: boolean; next: number };

const repeats = (tokens: readonly Token[], i: number) => tokens[i]?.n !== undefined && REPEATS.test(tokens[i + 1]?.word ?? "");

/**
 * The words of the grammar from token `i` on, or null. `firm` ones mean dice
 * whatever stands around them (a letter only where a clause starts), `whole`
 * ones say more than a side a name could start with, "high", and `sure` ones
 * mean one die with no verb and no number.
 */
function saidAt(tokens: readonly Token[], i: number): Said | null {
  let at = i;
  const take = <T,>(read: (token: Token) => T | undefined): T | undefined => {
    const got = tokens[at] ? read(tokens[at]!) : undefined;
    if (got !== undefined) at++;
    return got;
  };
  const number = () => (repeats(tokens, at) ? undefined : take((token) => token.n));
  const short = take((token) => (SHORT.test(token.word) ? token.word : undefined));
  if (short !== undefined) {
    const tight = tokens[at]?.at === tokens[at - 1]!.end;
    const n = number();
    // A letter alone is a name: goblin D.
    if (n === 0 || (n === undefined && short.length === 1)) return null;
    const [verb, side] = [short[0] as Verb, (short[1] ?? (short[0] === "k" ? "h" : "l")) as Side];
    return { verb, side, ...(n !== undefined ? { n } : {}), firm: tight && n !== undefined, whole: true, sure: true, short: true, next: at };
  }
  const verb = take((token) => VERBS.get(token.word));
  // "drop-lowest"
  if (verb && tokens[at]?.word === "-" && tokens[at]!.at === tokens[at - 1]!.end) at++;
  take((token) => (token.word === "the" ? true : undefined));
  const before = number();
  const word = tokens[at]?.word ?? "";
  const side = take((token) => SIDES.get(token.word));
  if (side === undefined) return null;
  const sure = /^(?:highest|best)$/.test(word);
  // "top one" may be a goblin.
  if (!verb && (VERB_SIDES.has(word) || COMPARED.test(word) || (!sure && (tokens[at - 2]?.word === "one" || /^ones?$/.test(tokens[at]?.word ?? ""))))) return null;
  // "choose max 3" may be targets.
  if (/^(?:max|min)(?:imum)?$/.test(word) && (before ?? tokens[at]?.n) !== undefined) return null;
  const n = before ?? number();
  const dice = take((token) => (DICE_WORDS.has(token.word) ? true : undefined)) ?? false;
  return { ...(verb ? { verb } : {}), side, ...(n !== undefined ? { n } : {}), firm: PLAIN_VERBS.test(tokens[i]!.word), whole: PLAIN_SIDES.has(word) || n !== undefined || dice, sure, short: false, next: at };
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

/** The words before token `i` in its clause, which starts at a comma or a parenthesis. */
function leadOf(tokens: readonly Token[], i: number): Token[] {
  let from = i;
  while (from > 0 && !CLAUSE_STARTS.test(tokens[from - 1]!.word)) from--;
  return tokens.slice(from, i);
}
const startsClause = (lead: readonly Token[]) => lead.every((word) => /^(?:and|then|but)$/.test(word.word));

/** A formula, what stands between it and the next one, and the dice there that words could mean. */
type Place = {
  text: string;
  chain: Chain;
  next: Chain | undefined;
  tokens: readonly Token[];
  /** Whether more dice follow the tokens with no operator between, "drop lowest 2d6", "best 3 and 1d6". */
  goesOn: boolean;
  /** Null where the words may mean one or another of its dice. */
  meant: Dice | null;
  several: boolean;
  /** The dice a refusal shows its forms for. */
  most: Dice;
  /** Whether dice of two or more stand further left. */
  others: boolean;
  /** The amount right after the dice. It may count them and be no part of the sum: "4d6 - 1 highest". */
  amount: number | undefined;
};
/** The text with the words read, or the words of a refusal. */
type Step = { text: string } | { write: string };

function placeOf(text: string, chain: Chain, next: Chain | undefined, many: Dice | undefined): Place {
  const open = chain.dice.filter((dice) => dice.form === "");
  const meant = chain.dice.length === 1 || open.length === 0 ? chain.dice.at(-1)! : open.length === 1 ? open[0]! : null;
  const more = chain.dice.filter((dice) => dice.count > 1);
  const sum = text.slice(chain.at, chain.end);
  const amount = /(?<![\p{L}\p{N}])\d+$/u.exec(sum)?.[0];
  // Nor does the die of "8d6 + 1 d 4" drop any (shortDie). "4d6 and 2 d 4" is asked about.
  const loose = /(?:[+\-\u2212]|plus|minus)\s*\d+$/i.test(sum) ? /^\s+d\s+\d+(?![\p{L}\p{N}])/iu.exec(text.slice(chain.end)) : null;
  let tokens = tokensOf(text, chain.end + (loose?.[0].length ?? 0), next?.at ?? text.length);
  // "highest 3 + 1d4", "keep 3 and 1d6": the 3 counts dice and is no part of the next sum.
  const word = tokens.findLast((token) => token.word !== "the")?.word ?? "";
  const led = next && (SIDES.has(word) || SHORT.test(word) || VERBS.has(word)) ? /^\d+(?=\s*([+\-\u2212]|plus|minus|&|and|with))/i.exec(text.slice(next.at, next.end)) : null;
  if (led) tokens = tokensOf(text, chain.end, next!.at + led[0].length);
  return {
    text, chain, next, meant, tokens,
    goesOn: next !== undefined && (led === null || /^(?:&|and|with)$/i.test(led[1]!)),
    several: more.length > 0,
    most: more.find((dice) => dice.form === "") ?? more[0] ?? many ?? chain.dice[0]!,
    others: many !== undefined,
    amount: amount === undefined ? undefined : Number(amount),
  };
}

/** A refusal of words that are a name more likely than not. */
const NAME: Step = { write: "For a name, use quotes." };

/**
 * A refusal that shows the short forms, "Keep: 5d6kh3. Drop: 5d6dl2.". Both
 * leave the dice the words name: "keep 3" of five is kh3 and dl2. Only
 * "lowest 2" with no verb may be kept or dropped, so there the two differ.
 * Where no number is known, `n` undefined, they drop the lowest die. The
 * line under the field holds about 32 letters.
 */
function bothForms(dice: Dice, verb: Verb | undefined, side: Side, n: number | undefined): { write: string; keep: string } {
  const count = Math.max(2, dice.count);
  const other = side === "h" ? "l" : "h";
  const [keep, drop] =
    n === undefined || n < 1 || n >= count ? [`kh${count - 1}`, "dl1"]
    : verb === undefined && side === "l" ? [`kl${n}`, `dl${n}`]
    : verb === "d" ? [`k${other}${count - n}`, `d${side}${n}`]
    : [`k${side}${n}`, `d${other}${count - n}`];
  const typed = `${count}d${dice.sides}`;
  const words = `Keep: ${typed}${keep}. Drop: ${typed}${drop}.`;
  return { write: words.length > 30 ? `Keep with ${keep}, drop with ${drop}.` : words, keep: `${typed}${keep}` };
}

/** The last verb among words. "except the lowest" drops it. */
const verbIn = (words: readonly Token[]) => words.flatMap(({ word }) => VERBS.get(word) ?? (/^(?:minus|less|except|not)$/.test(word) ? "d" : [])).at(-1);

/** The refusal for the words at token `i`, whose forms say as much as they do. */
function refusal({ tokens, most, amount }: Place, i: number): Step {
  const token = tokens[i]!;
  const said = saidAt(tokens, i);
  const verb = said?.verb ?? verbIn([...leadOf(tokens, i), token]);
  const side = said?.side ?? SIDES.get(token.word) ?? (verb === "d" ? "l" : "h");
  const numbers = tokens.flatMap((word, at) => (word.n === undefined || word.n > most.count || repeats(tokens, at) || adds(tokens[at - 1]) ? [] : [word.n]));
  // "2 highest one": the first number counts, and "one" stands for a die. "DC 15 best" counts none.
  const beside = SIDES.has(token.word) ? leadOf(tokens, i).at(-1)?.n : undefined;
  const own = (beside !== undefined && beside <= most.count ? beside : undefined) ?? (verb || i > 0 ? undefined : amount) ?? said?.n ?? (VERBS.has(token.word) ? tokens.slice(i + 1).find((word) => word.word !== "the")?.n : undefined);
  // "the lowest and the highest", "keep the highest half"
  const unclear = most.form !== "" || tokens.filter((word) => SIDES.has(word.word)).length > 1 || tokens.some((word) => word.word !== "of" && AMOUNTS.has(word.word));
  return bothForms(most, verb, side, unclear ? undefined : (own ?? (numbers.length === 0 ? 1 : numbers.length === 1 ? numbers[0] : undefined)));
}

/** The text with `form` right after its dice, in place of the words from `from` to `to`, or null where the dice have another form. */
function written({ text }: Place, dice: Dice, form: string, from: number, to: number): Step | null {
  const same = dice.form !== "" && keptOf(dice.count, dice.form) === keptOf(dice.count, form);
  if (dice.form !== "" && !same) return null;
  // The comma, the "and" or the dash that led to the words goes with them.
  const between = text.slice(dice.end, from).replace(/(?:\s*(?:[,;([]|(?<=\s)(?:[-\u2212\u2013\u2014]|and|then|but)))*\s*$/iu, "");
  // Right after dice a comma is a typo, so a space keeps the one after the words apart from them.
  return { text: `${text.slice(0, dice.end)}${same ? "" : form}${between}${text.slice(to).replace(/^(?=[^\s])/u, " ")}` };
}

/** Whether a letter with a number is a short form for certain: "4d6 k3". After an amount, "2d6+3 D1", or as a capital after a small d, "2d6 D1", it may be a goblin's name. */
const plainLetter = ({ text, chain, amount }: Place, letter: string) => amount === undefined && (letter === letter.toLowerCase() || !text.slice(chain.at, chain.end).includes("d"));

/** "4d6 d1", whose short form reads as the next formula. It is no die, and the d2 of "4d6 d2" may be one. */
function shortDie(place: Place): Step | null {
  const { text, next, tokens, meant, most, several } = place;
  const die = next && /^(d)(\d+)/i.exec(text.slice(next.at, next.end));
  // "8d6 + 1 d4": the number is right before the die and counts or adds, so nothing is dropped.
  if (die && place.amount !== undefined && tokens.length === 0 && Number(die[2]) > 1) return null;
  if (!die || !several || !tokens.every((token) => BREAKS.test(token.word) || OPENS.test(token.word))) return null;
  const [end, n] = [next.at + die[0].length, Number(die[2])];
  const close = tokens.some((token) => OPENS.test(token.word)) ? /^\s*[)\]]/.exec(text.slice(end))?.[0].length : 0;
  const read = n === 1 && meant && meant.count > 1 && close !== undefined && plainLetter(place, die[1]!) ? written(place, meant, "dl1", tokens[0]?.at ?? next.at, end + close) : null;
  return read ?? (n < most.count ? bothForms(most, "d", "l", n) : null);
}

/** What takes the side after it away, "4d6 minus lowest Strength", and a dash that may. */
const TAKEN_OUT = /(?:^| )(?:minus|less|except|all but)(?: the)?$/;
const DASHED = /^[-\u2212\u2013\u2014](?: the)?$/;

/** "high-backed chair", "top-down" */
const inCompound = (tokens: readonly Token[], i: number) => SIDES.has(tokens[i]!.word) && !PLAIN_SIDES.has(tokens[i]!.word) && tokens[i + 1]?.word === "-" && tokens[i + 1]!.at === tokens[i]!.end && tokens[i + 2]?.at === tokens[i + 1]!.end && inName(tokens[i + 2]);

/** Whether what stands around the words leaves open how many dice they mean, or whether they mean dice at all. `last` is the token after them. */
function leftOpen({ text, chain, goesOn, tokens, most }: Place, said: Said, i: number, last: number, closed: boolean): boolean {
  const tail = tokens[last];
  const [before, lead] = [tokens.slice(0, i), leadOf(tokens, i)];
  if (!tail && goesOn) return true;
  if (lead.some((word) => NEGATIONS.has(word.word))) return true;
  // "4d6 and 3 drop lowest", "half but discard 2 lowest", "3, drop the lowest"
  if (/(?:&|\b(?:and|with))\s*\d+$/i.test(text.slice(chain.at, chain.end))) return true;
  if (before.some(counts) && before.every((word) => counts(word) || about(word))) return true;
  if (countsOn(tokens, last)) return true;
  // "Strength take highest", "use highest slot"
  const dashed = said.verb !== undefined && lead.length === 1 && /^[-\u2212\u2013\u2014]$/.test(lead[0]!.word);
  const firm = said.firm && (tokens[i]!.word.length > 1 || startsClause(lead));
  if (!firm && !((startsClause(lead) || dashed) && (!tail || closed || BREAKS.test(tail.word) || OPENS.test(tail.word) || adds(tail)))) return true;
  if (!tail) return false;
  // "drop 2 lowest 1", "keep highest half", "keep highest 3 of 4", "drop 1 lowest kept"
  if (counts(tail) || /^[:*/=)\]]$/.test(tail.word) || (DONE.has(tail.word) && tail.word !== "only")) return true;
  if (closed) return false;
  // "keep highest-3", "keeps top-down"
  const tied = tail.word === "-" && tail.at === tokens[last - 1]!.end && said.n === undefined && !DICE_WORDS.has(tokens[last - 1]!.word);
  if (tied && (inName(tokens[last + 1]) || (tokens[last + 1]?.n ?? Infinity) <= most.count)) return true;
  // "the rogue drops the lowest card", "keep best man"
  return inName(tail) && (lead.some(inName) || !said.whole);
}

/** The words of the grammar at token `i`, read into the text, or null where there are none for certain. */
function readAt(place: Place, i: number): Step | null {
  const { tokens, meant, amount } = place;
  const said = saidAt(tokens, i);
  if (!said || !meant) return null;
  if (!said.verb && ((i === 0 && amount !== undefined) || said.side === "l" || (said.n === undefined && !said.sure))) return null;
  if (said.short && tokens[i]!.word.length === 1 && !plainLetter(place, place.text[tokens[i]!.at]!)) return null;
  const opened = i > 0 && OPENS.test(tokens[i - 1]!.word);
  const closed = opened && CLOSES.test(tokens[said.next]?.word ?? "");
  const last = said.next + (closed ? 1 : 0);
  if (opened !== closed || leftOpen(place, said, i, last, closed)) return null;
  const n = said.n ?? 1;
  if (meant.count < 2) {
    // One die has none to drop. Words with no verb are its name, and so are initials, "1d20 DH".
    if (!said.verb || (said.short && said.n === undefined)) return null;
    if (place.others) return refusal(place, i);
    // One d20 kept is Advantage, so of two. In "4 x d20" and with other dice the number is the writer's to say.
    if (!said.short && n === 1) return { write: meant.sides === "20" && !/\d\s*[x\u00d7]?\s*$/i.test(place.text.slice(0, place.chain.at)) ? `Write 2d20${said.verb}${said.side}1.` : FORMULA_ERRORS.keep };
  }
  return written(place, meant, `${said.verb ?? "k"}${said.side}${n}`, tokens[i]!.at, tokens[last - 1]!.end);
}

/** The refusal where the word at token `i`, which was not read, could still mean dice, or null where it is a name. */
function doubtAt(place: Place, i: number): Step | null {
  const { tokens, most } = place;
  const { word, end } = tokens[i]!;
  const [lead, after] = [leadOf(tokens, i), tokens[i + 1]];
  const few = (token: Token | undefined) => token?.n !== undefined && token.n > 0 && token.n <= most.count;
  const light = lead.every((token) => LIGHT.has(token.word) || token.n !== undefined || SIGN.test(token.word) || /^[&:]$/.test(token.word));
  if (SIDES.has(word)) {
    const verbAt = lead.findLastIndex((token) => VERBS.has(token.word));
    const counted = few(lead.at(-1)) || few(after);
    const spoken = lead.map((token) => token.word).join(" ");
    const takenOut = TAKEN_OUT.test(spoken);
    // "choose max 3 targets"
    if (/^(?:max|min)(?:imum)?$/.test(word) && after?.n !== undefined && inName(tokens[i + 2]) && /^(?:choose|pick|select)/.test(lead.at(-1)?.word ?? "")) return null;
    if (VERB_SIDES.has(word) && !takenOut && !tokens.slice(i + 1, i + 3).some((token) => DICE_WORDS.has(token.word)) && !(verbAt >= 0 && lead.slice(verbAt).every((token) => LIGHT.has(token.word) || token.n !== undefined || SIGN.test(token.word)))) return null;
    if (takenOut || (SIDES.get(word) === "l" && DASHED.test(spoken))) return light || !inName(after) ? refusal(place, i) : NAME;
    if (inName(after)) {
      if (counted && light) return refusal(place, i);
      // "use highest slot", "keep high ground". With no verb it is a name, "Highest Bidder".
      return verbAt >= 0 && lead.slice(verbAt).every((token) => LIGHT.has(token.word) || token.n !== undefined || token.word === "-") ? NAME : null;
    }
    const meansDice = light || verbAt >= 0 || counted || lead.at(-1)?.word === "of" || (after !== undefined && (DONE.has(after.word) || DICE_WORDS.has(after.word)));
    if (meansDice) return refusal(place, i);
    // "fall to the bottom" may be a name, and "aim high" is one.
    return PLAIN_SIDES.has(word) || lead.at(-1)?.word === "the" ? NAME : null;
  }
  if (SHORT.test(word) || /^[hl]$/.test(word)) {
    const tight = after !== undefined && after.at === end;
    const means = word.length === 2 ? light || few(after) : few(after) && (/^[hl]$/.test(word) ? light && tight : startsClause(lead) || (tight && (light || plainLetter(place, place.text[tokens[i]!.at]!))));
    return means ? refusal(place, i) : null;
  }
  if (!VERBS.has(word)) return null;
  if (/^(?:(?:a|any|another) (?:die|dice)|the die)$/.test(`${after?.word} ${tokens[i + 2]?.word}`)) return refusal(place, i);
  const at = after?.word === "the" ? i + 2 : i + 1;
  if (tokens[at]?.n === undefined || SIDES.has(tokens[at + 1]?.word ?? "")) return null;
  const plain = PLAIN_VERBS.test(word);
  // "keep 3 Strength" is about dice, and "drop 5 ft" is not.
  if (inName(tokens[at + 1])) return startsClause(lead) && plain && few(tokens[at]) ? (VERBS.get(word) === "k" ? refusal(place, i) : NAME) : null;
  return plain || few(tokens[at]) ? refusal(place, i) : null;
}

/** One set of such words after a formula, read or refused, or null where only names stand there. */
function stepAfter(place: Place): Step | null {
  const { tokens, several } = place;
  const die = shortDie(place);
  if (die) return die;
  for (let i = 0; i < tokens.length; i++) {
    if (inCompound(tokens, i)) continue;
    const step = readAt(place, i) ?? (several ? doubtAt(place, i) : null);
    if (step) return step;
  }
  return null;
}

const MODE = new RegExp(`^${MODES}$`);

/**
 * The refusal for two or more d20 that keep none, with a side anywhere in
 * the text, or null. Two d20 in one roll are advantage almost every time,
 * so there a side is never passed over as part of a name: asking costs a
 * tap, and the sum of both costs the check. Advantage in words they cannot
 * take, wherever it stands.
 */
function askD20(text: string): string | null {
  const loose = chainsOf(text).flatMap((chain) => chain.dice.filter((dice) => dice.sides === "20" && dice.form === ""));
  const count = loose.reduce((sum, dice) => sum + dice.count, 0);
  if (count < 2) return null;
  const tokens = tokensOf(text, 0, text.length);
  const i = tokens.findIndex((token) => SIDES.has(token.word));
  if (i < 0) return tokens.some((token) => MODE.test(token.word)) ? FORMULA_ERRORS.mode : null;
  const most = loose.find((dice) => dice.count > 1) ?? { ...loose[0]!, count };
  const lead = leadOf(tokens, i);
  // Advantage keeps one, "best of two", but where the number is right beside the side.
  const n = [lead.at(-1)?.n, tokens[i + 1]?.n].find((beside) => beside !== undefined && beside <= most.count) ?? 1;
  const { keep, write } = bothForms(most, verbIn(lead), SIDES.get(tokens[i]!.word)!, n);
  const either = `${keep}. For a name, use quotes.`;
  // "100d20kh99" leaves no room for both in the line.
  return tokens.some(inName) && either.length <= 33 ? either : write;
}

const TIGHT = /(?<![\p{L}\p{N}])(\d*d(?:\d+|%))([kd])([hl]?)(\d*)(?![\p{L}\p{N}])/giu;
/** A number a space away from its short form: "4d6kh 3". */
const NUMBER_APART = new RegExp(`(?<![\\p{L}\\p{N}])(\\d*d(?:\\d+|%)[kd][hl])\\s+(\\d+|${NUMBER_WORD})(?![\\p{L}\\p{N}]|\\s+(?:times?|sets?)\\b)`, "giu");

const MANY = `(?:[2-9]|[1-9]\\d{1,2}|${NUMBERS.slice(1).join("|")})`;
/** What may follow how often to roll. "3 times a day" and "2x4 plank" are names. */
const OFTEN_ENDS = `(?=\\s*(?:$|[,;.)\\]]|(?:for|of|each|keep|drop|stats|scores|ability|rolls|[([]?(?:(?:with|at|w)\\s+|w/\\s*)?${MODES})\\b))`;
/** How often to roll: "6 times", "x6", "6x", "two sets", "6 sets of", "repeat 6", "for 6 stats", "3 times with adv". "10 x 10" is a room. */
const REPEATED = new RegExp(`(?<![\\p{L}\\p{N}.])(?:${MANY}\\s*(?:times|sets|[x\\u00d7])|(?:[x\\u00d7]|(?<![\\p{L}\\p{N}][\\s,(]+\\d+\\s)[x\\u00d7]\\s+)${MANY}|(?<=\\brepeat(?:ed)?\\s+)${MANY}|(?<![+\\-\\u2212]\\s*)${MANY}(?=\\s+(?:ability\\s+)?(?:stats|scores)\\b)|twice)${OFTEN_ENDS}`, "iu");

/** "6 rolls", "for 6 rolls". "the highest 3 rolls" are dice, and "the next 3 rolls" a time. */
const ROLLS = new RegExp(`(?<![\\p{L}\\p{N}.]|[+\\-\\u2212]\\s*)(?:(\\p{L}+)\\s+)?(${MANY})\\s+rolls${OFTEN_ENDS}(\\s*(?:keep|drop)\\b)?`, "giu");

/** "6" or "six" as a number, 0 for any other word. */
const numberOf = (word: string) => NUMBERS.indexOf(word.toLowerCase()) + 1 || Number(word) || 0;

/** How often a text says to roll, or null. */
function oftenIn(text: string): string | null {
  const dice = chainsOf(text).flatMap((chain) => chain.dice);
  if (dice.length === 0) return null;
  const said = REPEATED.exec(text)?.[0];
  if (said) return said;
  const rolled = dice.reduce((n, die) => n + die.count, 0);
  for (const [, before = "", many = "", kept] of text.matchAll(ROLLS)) {
    const word = before.toLowerCase();
    if (/^(?:next|last|first|other)$/.test(word)) continue;
    const ofDice = SIDES.has(word) || VERBS.has(word) || SHORT.test(word) || /^(?:of|the)$/.test(word) || kept;
    if (!ofDice || numberOf(many) > rolled) return many;
  }
  return null;
}

/** The text with every set of such words as a short form, or the words of its refusal. */
export function keepWords(typed: string): { text: string; write?: string } {
  let text = typed
    .replace(TIGHT, (_, dice: string, verb: string, side: string, n: string) => `${dice}${verb}${side || (verb.toLowerCase() === "k" ? "h" : "l")}${n}`)
    .replace(NUMBER_APART, (_, dice: string, n: string) => `${dice}${numberOf(n)}`);
  const often = oftenIn(text);
  // A number in words could be cut off on a phone.
  if (often) return { text, write: `One roll at a time, not ${often.replace(/^\p{L}+/u, (word) => String(numberOf(word) || word))}.` };
  read: for (;;) {
    const chains = chainsOf(text);
    let many: Dice | undefined;
    for (const [i, chain] of chains.entries()) {
      const step = stepAfter(placeOf(text, chain, chains[i + 1], many));
      if (step && "write" in step) return { text, write: askD20(text) ?? step.write };
      if (step) {
        text = step.text;
        continue read;
      }
      many ??= chain.dice.find((dice) => dice.count > 1);
    }
    const ask = askD20(text);
    return ask ? { text, write: ask } : { text };
  }
}
