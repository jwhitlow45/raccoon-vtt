import { WORDS } from "./words.ts";

/** Fills the array with cryptographically random values, like crypto.getRandomValues. */
export type RandomSource = (buffer: Uint32Array<ArrayBuffer>) => Uint32Array<ArrayBuffer>;

const webCrypto: RandomSource = (buffer) => crypto.getRandomValues(buffer);

/**
 * A uniformly random integer in [0, n).
 *
 * `x % n` alone favors small results whenever n does not divide 2^32, so draws
 * from the uneven tail above the largest multiple of n are thrown away and
 * redrawn. With n around 1,600 that tail is under one draw in a million.
 */
export function randomIndex(n: number, random: RandomSource = webCrypto): number {
  if (!Number.isInteger(n) || n < 1 || n > 2 ** 32) throw new RangeError(`randomIndex: bad range ${n}`);
  const limit = 2 ** 32 - (2 ** 32 % n);
  const buffer = new Uint32Array(1);
  for (;;) {
    const x = random(buffer)[0]!;
    if (x < limit) return x % n;
  }
}

/**
 * The suggested player password: three words joined by hyphens, such as
 * `owlbear-druid-wand` (design section 10.1). The shortest word has three
 * letters, so the result always meets the 8-character minimum.
 */
export function generatePassphrase(
  options: { words?: readonly string[]; count?: number; random?: RandomSource } = {},
): string {
  const words = options.words ?? WORDS;
  const count = options.count ?? 3;
  const picked: string[] = [];
  for (let i = 0; i < count; i++) {
    picked.push(words[randomIndex(words.length, options.random)]!);
  }
  return picked.join("-");
}

let listed: ReadonlySet<string> | undefined;

/** Whether `word` is one of the words the app makes passwords of. */
function isListed(word: string): boolean {
  listed ??= new Set(WORDS);
  return listed.has(word);
}

/**
 * What was typed, spelled as the app spells a password it made, or null
 * where it is not three words of the list. People say such a password out
 * loud, and it comes back with spaces for its hyphens, or a capital from a
 * phone's keyboard. The room keeps only a hash and no mark of who chose the
 * password, so the words themselves tell (D-261223-152).
 */
export function spokenPassphrase(typed: string): string | null {
  const words = typed.toLowerCase().split(/[\s\p{Pd}]+/u).filter((w) => w !== "");
  return words.length === 3 && words.every(isListed) ? words.join("-") : null;
}

/**
 * Whether a text reads as a password the app made with its end cut off:
 * one or two of its words and part of the next, or the last of three
 * broken off inside. A cut that leaves a whole other word, as "owl" of
 * "owlbear", cannot be told. Read from the text alone, so it says nothing
 * of any room's password.
 */
export function cutPassphrase(text: string): boolean {
  const words = text.split("-");
  const last = words.pop()!;
  if (words.length < 1 || words.length > 2 || !words.every(isListed)) return false;
  if (words.length === 2 && isListed(last)) return false;
  return WORDS.some((w) => w.startsWith(last));
}
