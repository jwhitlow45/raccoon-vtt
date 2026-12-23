import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { cutPassphrase, generatePassphrase, randomIndex, spokenPassphrase, type RandomSource } from "./passphrase.ts";
import { WORDS } from "./words.ts";

/** A random source that returns the given values in order. */
function scripted(values: number[]): RandomSource {
  let i = 0;
  return (buffer) => {
    buffer[0] = values[i++] ?? 0;
    return buffer;
  };
}

describe("word list", () => {
  test("has about 1,500 unique short lowercase words", () => {
    assert.ok(WORDS.length >= 1400 && WORDS.length <= 1700, `got ${WORDS.length}`);
    assert.equal(new Set(WORDS).size, WORDS.length, "duplicates in the list");
    for (const w of WORDS) assert.match(w, /^[a-z]{3,8}$/);
  });

  test("includes the SRD names the design uses as its example", () => {
    for (const w of ["owlbear", "druid", "wand"]) assert.ok(WORDS.includes(w), w);
  });
});

describe("randomIndex", () => {
  test("maps a draw into the range", () => {
    assert.equal(randomIndex(10, scripted([23])), 3);
  });

  test("redraws values from the uneven tail so every index is equally likely", () => {
    // 2^32 % 10 = 6, so the last 6 values of the 32-bit range are rejected.
    const tail = 2 ** 32 - 1;
    assert.equal(randomIndex(10, scripted([tail, tail - 5, 7])), 7);
  });

  test("rejects an empty range", () => {
    assert.throws(() => randomIndex(0));
  });
});

describe("generatePassphrase", () => {
  test("joins three listed words with hyphens and meets the 8 character minimum", () => {
    for (let i = 0; i < 200; i++) {
      const p = generatePassphrase();
      const parts = p.split("-");
      assert.equal(parts.length, 3);
      for (const part of parts) assert.ok(WORDS.includes(part), part);
      assert.ok(p.length >= 8);
    }
  });

  test("uses the random source for each word", () => {
    const p = generatePassphrase({ words: ["owlbear", "druid", "wand"], random: scripted([0, 1, 2]) });
    assert.equal(p, "owlbear-druid-wand");
  });

  test("varies between calls", () => {
    const seen = new Set(Array.from({ length: 50 }, () => generatePassphrase()));
    assert.ok(seen.size > 45);
  });
});

describe("spokenPassphrase", () => {
  test("gives back every password the app makes, said with spaces, other dashes, capitals or a stray space", () => {
    for (let i = 0; i < 200; i++) {
      const made = generatePassphrase();
      const said = [made, made.replaceAll("-", " "), made.toUpperCase(), made.replace("-", "\u2013"), ` ${made[0]!.toUpperCase()}${made.slice(1).replaceAll("-", "  ")} `];
      for (const typed of said) assert.equal(spokenPassphrase(typed), made, typed);
    }
  });

  test("is null for anything that is not three listed words", () => {
    for (const typed of ["", "owlbear", "owlbear druid", "owlbear druid wand wand", "owlbear druid wandd", "owlbear_druid_wand", "owlbeardruidwand", "Our Tuesday Game", "owlbear druid w4nd"]) assert.equal(spokenPassphrase(typed), null, typed);
  });
});

describe("cutPassphrase", () => {
  test("knows every cut of a password the app made past its first word, but one that ends on a whole word", () => {
    for (let i = 0; i < 200; i++) {
      const made = generatePassphrase();
      const [first, second] = made.split("-") as [string, string, string];
      assert.equal(cutPassphrase(made), false, made);
      for (let end = first.length + 1; end < made.length; end++) {
        const cut = made.slice(0, end);
        const whole = end > first.length + second.length + 2 && WORDS.includes(cut.split("-")[2]!);
        assert.equal(cutPassphrase(cut), !whole, cut);
      }
    }
  });

  test("says nothing of a password a person wrote", () => {
    for (const text of ["", "owlbear", "Our Tuesday Game", "our-tuesday-game", "owlbear-druid-w4", "owlbear-druid-wand-", "OWLBEAR-DRU"]) assert.equal(cutPassphrase(text), false, text);
  });
});
