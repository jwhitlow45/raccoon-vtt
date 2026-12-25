import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import { holds } from "#shared/propertyTestutil.ts";
import { joinList, joinText, type ListRule, type Prefer } from "./join.ts";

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
