import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import { holds } from "#shared/propertyTestutil.ts";
import { joinList, joinText, markedLines, type ListRule, type Prefer } from "./join.ts";

const PAGE = "The cellar is dark.\n\nA door leads north.\n\nThe duke sleeps here.";

describe("two changes of one text", () => {
  test("to different paragraphs are both kept", () => {
    assert.equal(joinText(PAGE, PAGE.replace("dark", "very dark"), PAGE.replace("sleeps", "hides")), "The cellar is very dark.\n\nA door leads north.\n\nThe duke hides here.");
    assert.equal(joinText("one\ntwo", "one!\ntwo", "one\ntwo!"), "one!\ntwo!", "lines that touch");
  });

  test("to the same paragraph are for a person to choose from", () => {
    assert.equal(joinText(PAGE, PAGE.replace("dark", "very dark"), PAGE.replace("dark", "cold")), null);
    assert.equal(joinText(PAGE, PAGE.replace("The cellar is dark.\n\n", ""), PAGE.replace("dark", "cold")), null, "one removed it and the other changed it");
    assert.equal(joinText("one", "", "one and two"), null);
  });

  test("to the same paragraph stand as the person chose, and the rest of both stays", () => {
    const [base, theirs, mine] = ["one\ntwo\nthree\nfour", "ONE\ntwo b\nthree\nfour", "one\ntwo a\nthree\nFOUR"];
    assert.equal(joinText(base, theirs, mine), null);
    assert.equal(joinText(base, theirs, mine, "mine"), "ONE\ntwo a\nthree\nFOUR");
    assert.equal(joinText(base, theirs, mine, "theirs"), "ONE\ntwo b\nthree\nFOUR");
    assert.equal(joinText(base, theirs, mine, "both"), "ONE\ntwo b\ntwo a\nthree\nFOUR");
    assert.equal(joinText("one\ntwo", "", "one!\ntwo", "both"), "one!\ntwo", "what one side took out stands in the other's version");
  });

  test("that add in the same place are both kept, theirs first", () => {
    assert.equal(joinText("a", "a\ntheirs", "a\nmine"), "a\ntheirs\nmine");
    assert.equal(joinText("", "theirs", "mine"), "theirs\nmine");
    assert.equal(joinText("", "same", "same"), "same");
    assert.equal(joinText("a\nb", "a\ntheirs\nb", "mine\nb"), "mine\ntheirs\nb", "a line they added after one I replaced");
  });

  test("that hold the same added lines have them once, as after an answer that was lost", () => {
    assert.equal(joinText("one", "one\nfour", "one\nfour\nfive"), "one\nfour\nfive", "my first save landed, and the second was made on it");
    assert.equal(joinText("one", "one\nmine\ntheirs", "one\nmine"), "one\nmine\ntheirs", "nothing is left to send");
    assert.equal(joinText("one", "one\nmine\ntheirs", "one\nmine\nmore"), "one\nmine\ntheirs\nmore");
    assert.equal(joinText("one\nend", "one\ntheirs\nmine\nend", "one\nmore\nmine\nend"), "one\ntheirs\nmore\nmine\nend");
    assert.equal(joinText("one\ntwo", "one\ntwo!\ntheirs", "one\ntwo!"), "one\ntwo!\ntheirs", "a changed line that landed, with a line under it");
    assert.equal(joinText("one\ntwo\nthree", "one!", "one!\ntwo\nthree"), null, "what they took out is no line I added");
  });

  test("that share an added line somewhere in the middle are for a person to choose from", () => {
    assert.equal(joinText("one", "one\ntheirs\nmine", "one\nmine\nmore"), null);
    assert.equal(joinText("one", "one\ntheirs\nmine", "one\nmine\nmore", "both"), "one\ntheirs\nmine\nmore", "never twice");
    assert.equal(joinText("one", "one\n\ntheirs", "one\n\nmine"), "one\n\ntheirs\n\nmine", "an empty line is no text of either");
  });

  test("to several lines in a row stand one after the other with both, never shuffled", () => {
    assert.equal(joinText("a\nb\nc", "t1\nt2\nt3", "m1\nm2\nm3", "both"), "t1\nt2\nt3\nm1\nm2\nm3");
    assert.equal(joinText("a\nb\nsame\nc", "t1\nt2\nsame\nt3", "m1\nm2\nsame\nm3", "both"), "t1\nt2\nm1\nm2\nsame\nt3\nm3");
    assert.equal(joinText("a\nb\nc", "t1\nt2\nt3", "m1\nm2\nm3", "mine"), "m1\nm2\nm3");
  });

  test("too long to compare are for a person to choose from, and stand without marks", () => {
    const lines = Array.from({ length: 15_204 }, (_, i) => String(i % 10));
    const changed = (a: string, b: string) => [a, ...lines.slice(1, -1), b].join("\n");
    assert.equal(markedLines(lines.join("\n"), changed("x", "y")), null);
    assert.equal(joinText(lines.join("\n"), changed("x", "y"), changed("v", "w")), null);
    assert.equal(joinText(lines.join("\n"), changed("x", "9"), changed("0", "y")), null);
    assert.equal(joinText(lines.join("\n"), changed("x", lines.at(-1)!), changed(lines[0]!, "y")), changed("x", "y"), "one line at each end is no long comparison");
  });

  test("line ends of either kind are the same line", () => {
    assert.equal(joinText("one\r\ntwo", "one\r\ntwo!", "zero\ntwo"), "zero\ntwo!");
  });

  const line = fc.constantFrom("", "a", "b", "c", "d");
  const text = fc.array(line, { maxLength: 7 }).map((l) => l.join("\n"));
  test("hold for any texts: one side's change alone is taken whole, and what either added is there", () => {
    holds(
      fc.property(text, text, text, (base, theirs, mine) => {
        assert.equal(joinText(base, theirs, base), theirs);
        assert.equal(joinText(base, base, mine), mine);
        assert.equal(joinText(base, mine, mine), mine);
        const joined = joinText(base, theirs, mine);
        assert.equal(joined === null, joinText(base, mine, theirs) === null, "either way round");
        assert.equal(joinText(base, theirs, mine, "both") !== null, true);
        if (joined !== null) for (const prefer of ["mine", "theirs", "both"] as const) assert.equal(joinText(base, theirs, mine, prefer), joined, "nothing to choose");
        if (joined === null) return;
        const count = (t: string, l: string) => (t === "" ? [] : t.split("\n")).filter((x) => x === l).length;
        for (const l of ["a", "b", "c", "d"]) {
          const added = Math.max(0, count(theirs, l) - count(base, l));
          assert.ok(count(joined, l) >= added, `theirs added ${l}: ${JSON.stringify({ base, theirs, mine, joined })}`);
          assert.ok(count(joined, l) >= Math.max(0, count(mine, l) - count(base, l)), `mine added ${l}: ${JSON.stringify({ base, theirs, mine, joined })}`);
        }
      }),
      500,
    );
  });

  test("hold for any two people who go on from a text, one of whose saves may have landed unheard: no line is there twice, and with both no line is lost", () => {
    // Each step writes lines that nobody wrote before, takes some out, or rewrites some.
    const steps = fc.array(fc.tuple(fc.constantFrom("add", "add", "change", "remove"), fc.nat(9)), { maxLength: 4 });
    const go = (from: readonly string[], how: readonly (readonly [string, number])[], who: string): string[] => {
      const out = [...from];
      how.forEach(([what, n], i) => {
        const at = out.length === 0 ? 0 : n % (out.length + 1);
        if (what === "add") out.splice(at, 0, `${who}${i}`);
        else if (at < out.length) out.splice(at, 1, ...(what === "change" ? [`${who}${i}`] : []));
      });
      return out;
    };
    holds(
      fc.property(fc.nat(5), steps, steps, steps, fc.boolean(), (size, first, later, other, landed) => {
        const base = Array.from({ length: size }, (_, i) => `b${i}`);
        const sent = go(base, first, "s");
        const [mine, theirs] = [go(sent, later, "m"), go(landed ? sent : base, other, "t")];
        const text = (lines: readonly string[]) => lines.join("\n");
        for (const prefer of [undefined, "mine", "theirs", "both"] as const) {
          const joined = joinText(text(base), text(theirs), text(mine), prefer);
          const shown = JSON.stringify({ base, theirs, mine, prefer, joined });
          if (joined === null) {
            assert.equal(prefer, undefined, shown);
            continue;
          }
          const lines = joined === "" ? [] : joined.split("\n");
          assert.equal(new Set(lines).size, lines.length, `twice: ${shown}`);
          if (prefer === undefined || prefer === "both") for (const line of [...theirs, ...mine]) if (!base.includes(line)) assert.ok(lines.includes(line) || (landed && sent.includes(line) && !(theirs.includes(line) && mine.includes(line))), `${line} is lost: ${shown}`);
        }
      }),
      500,
    );
  });

  test("a page of the longest text joins at once", () => {
    const base = Array.from({ length: 2_000 }, (_, i) => `${i % 7}`).join("\n");
    const started = performance.now();
    assert.equal(joinText(base, `x\n${base}`, `${base}\ny`), `x\n${base}\ny`);
    joinText(base, base.replaceAll("3", "4"), base.replaceAll("5", "6"));
    assert.ok(performance.now() - started < 2_000);
  });
});

type Item = { id: string; text: string };
const items: ListRule<Item> = {
  key: (i) => i.id,
  same: (a, b) => a.text === b.text,
  join: (b, t, m) => {
    const joined = joinText(b.text, t.text, m.text);
    return joined === null ? null : { ...t, text: joined };
  },
};
const list = (spec: string): Item[] => (spec === "" ? [] : spec.split(" ").map((s) => ({ id: s[0]!, text: s.slice(1).replaceAll("/", "\n") })));
const join = (base: string, theirs: string, mine: string, prefer?: Prefer) =>
  joinList(list(base), list(theirs), list(mine), items, prefer)
    ?.map((i) => i.id + i.text.replaceAll("\n", "/"))
    .join(" ") ?? null;

describe("two changes of one list", () => {
  test("to different items are both kept", () => {
    assert.equal(join("a b c", "a1 b c", "a b c1"), "a1 b c1");
    assert.equal(join("a b c", "a c", "a b c1"), "a c1");
    assert.equal(join("a b c", "a b c", "c a"), "c a");
  });

  test("to one item join where its text does", () => {
    assert.equal(join("a1/2", "a0/2", "a1/3"), "a0/3");
    assert.equal(join("a1 b", "a2 b", "a3 b"), null);
    assert.equal(join("a1 b", "b", "a3 b"), null, "removed by one and changed by the other");
    assert.equal(join("b", "b a1", "b a2"), null, "both added it, with two texts");
  });

  test("to one item stand as the person chose", () => {
    assert.equal(join("a1 b c", "a2 b x", "a3 c", "mine"), "a3 x");
    assert.equal(join("a1 b c", "a2 b x", "a3 c", "theirs"), "a2 x");
    assert.equal(join("a1 b", "a2 b", "a3 b", "both"), null, "an item is one thing");
    assert.equal(join("a1 b", "b", "a3 b", "mine"), "a3 b");
    assert.equal(join("a1 b", "b", "a3 b", "theirs"), "b");
    assert.equal(join("a1 b", "b", "a3 b", "both"), "a3 b");
    assert.equal(join("a1 b", "a3 b", "b", "mine"), "b");
    assert.equal(join("a1 b", "a3 b", "b", "both"), "a3 b");
  });

  test("that add keep both, each where it was added", () => {
    assert.equal(join("a b", "a x b", "a b y"), "a x b y");
    assert.equal(join("a b", "a x b", "a y b"), "a x y b");
    assert.equal(join("", "x", "y z"), "x y z");
    assert.equal(join("a b", "a b x", "y a b"), "y a b x");
  });

  test("keep my order where I moved items, with what they added", () => {
    assert.equal(join("a b c", "a x b c", "c b a"), "c b a x");
  });

  test("that both moved items are for a person to choose the order from, and all else of both stays", () => {
    assert.equal(join("a b c d", "b a c d", "a b d c"), null);
    assert.equal(join("a b c d", "b a c d", "a b d c", "both"), null, "there is one order");
    assert.equal(join("a b c d", "b a1 x c d", "a b d2 c", "mine"), "a1 x b d2 c");
    assert.equal(join("a b c d", "b a1 x c d", "a b d2 c", "theirs"), "b a1 x c d2");
    assert.equal(join("a b c d", "b a c d1", "b a2 c d"), "b a2 c d1", "to the same order");
  });

  test("that both added one item in two places are for a person to choose its place from, and all else of both stays", () => {
    assert.equal(join("a b", "x a b", "a b x"), null);
    assert.equal(join("a b", "x a b", "a b x", "both"), null, "it has one place");
    assert.equal(join("a b", "x a b y", "z a b x", "mine"), "z a b y x");
    assert.equal(join("a b", "x a b y", "z a b x", "theirs"), "z x a b y");
    assert.equal(join("a b", "b x a", "x a b", "mine"), "x b a", "with their move of the others");
    assert.equal(join("a b", "x a b y", "a z x b", "mine"), "a z x b y");
    assert.equal(join("a b", "a b x y", "a b y x"), null, "two such in two orders");
    assert.equal(join("a b", "b a x", "a b x"), "b a x", "after the same ones");
    assert.equal(join("a b", "a y x b", "a x b z"), "a y x b z", "after the same ones of those both have");
  });

  test("a list that names one item twice is never joined by guess", () => {
    assert.equal(join("a a", "a a b", "a"), null);
  });

  const ids = fc.uniqueArray(fc.constantFrom("a", "b", "c", "d", "e"), { maxLength: 5 });
  const spec = fc.tuple(ids, fc.array(fc.constantFrom("", "1", "2"), { minLength: 5, maxLength: 5 })).map(([l, t]) => l.map((id, i) => id + t[i]).join(" "));
  test("hold for any lists: one side's change alone is taken whole, and no item is lost or doubled", () => {
    holds(
      fc.property(spec, spec, spec, (base, theirs, mine) => {
        assert.equal(join(base, theirs, base), theirs);
        assert.equal(join(base, base, mine), mine);
        assert.equal(join(base, mine, mine), mine);
        const joined = join(base, theirs, mine);
        if (joined === null) return;
        const has = (s: string) => new Set(list(s).map((i) => i.id));
        const [b, t, m, j] = [has(base), has(theirs), has(mine), has(joined)];
        assert.equal(list(joined).length, j.size);
        for (const id of [...t, ...m]) if (!b.has(id) || (t.has(id) && m.has(id))) assert.ok(j.has(id), `${id} is lost: ${JSON.stringify({ base, theirs, mine, joined })}`);
      }),
      500,
    );
  });
});
