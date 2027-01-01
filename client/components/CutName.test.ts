import "./testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { labelParts } from "#shared/numbering.ts";
import { labelsFor, labelText, type Label } from "../lib/labels.ts";
import { room, token } from "#shared/testutil.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { CutName, cutLabel, cutOnTwo } = await import("./CutName.tsx");
type After = import("./CutName.tsx").After;

/** Ten px a letter, so a room of 100 holds ten. */
const tens = (text: string) => [...text].length * 10;
const cut = (label: Label, letters: number, after: After = "") => cutLabel(label, after, letters * 10, tens);

describe("a cut creature's name", () => {
  test("stays whole where it fits, with what follows it", () => {
    assert.equal(cut({ name: "Skeleton Warrior", number: 12 }, 19), "Skeleton Warrior 12");
    assert.equal(cut({ name: "Skeleton Warrior", number: 12 }, 26, "'s turn"), "Skeleton Warrior 12's turn");
  });

  test("gives way before its number, with the dots right after a letter", () => {
    assert.equal(cut({ name: "Skeleton Warrior", number: 12 }, 18), "Skeleton Warri… 12");
    // Ten letters would end on the space.
    assert.equal(cut({ name: "Skeleton Warrior", number: 12 }, 13), "Skeleton… 12");
    for (const n of [1, 2, 3]) assert.equal(cut({ name: "Goblin Warrior", number: n }, 12), `Goblin Wa… ${n}`);
    assert.equal(cut({ name: "Skeleton", number: 2 }, 15, "'s turn"), "Skele… 2's turn");
  });

  test("keeps a DM's preview in its brackets", () => {
    assert.equal(cut({ name: "Goblin Boss", preview: 1 }, 14), "Goblin Bo… (1)");
    assert.equal(cut({ name: "Goblin Boss", preview: 2 }, 14), "Goblin Bo… (2)");
  });

  test("keeps a number typed into the name, which tells two creatures apart as the table's does", () => {
    assert.equal(cut({ name: "Goblin Warlock 3" }, 12), "Goblin Wa… 3");
    assert.equal(cut({ name: "Goblin Warlock 4" }, 18, "'s turn"), "Goblin W… 4's turn");
    // The table's own number is the one that counts, and a year is no number.
    assert.equal(cut({ name: "Goblin Warlock 3", number: 1 }, 12), "Goblin Wa… 1");
    assert.equal(cut({ name: "Edict of 12345" }, 9), "Edict of…");
  });

  test("cuts a disguise's real name first, then the shown name, which keeps the number", () => {
    const champion: Label = { name: "Orcish Champion", as: "Goblin", number: 2 };
    assert.equal(cut(champion, 24), "Orcish Ch… (as Goblin 2)");
    assert.equal(cut({ name: "Orc", as: "Goblin Warrior", number: 2 }, 15), "Orc (as Gob… 2)");
  });

  test("with less room lets go of what follows it, then of the bracket, then of its letters, and keeps its number with the last", () => {
    const goblin: Label = { name: "Goblin Warrior", number: 12 };
    assert.equal(cut(goblin, 15, "'s turn"), "Gobl… 12's turn");
    assert.equal(cut(goblin, 14, "'s turn"), "Goblin War… 12");
    assert.equal(cut(goblin, 6, "'s turn"), "Go… 12");
    assert.equal(cut(goblin, 5, "'s turn"), "G… 12");
    // A bare 12 beside "Round 6" would read as part of it.
    assert.equal(cut(goblin, 4, "'s turn"), "…");
    assert.equal(cut({ name: "Orc", number: 2 }, 11, "'s turn"), "Orc 2");
    const champion: Label = { name: "Orcish Champion", as: "Goblin", number: 2 };
    assert.equal(cut(champion, 24, "'s turn"), "Orci… (as Gob… 2)'s turn");
    assert.equal(cut(champion, 23, "'s turn"), "Orcish C… (as Goblin 2)");
    assert.equal(cut(champion, 17), "Orci… (as Gob… 2)");
    assert.equal(cut(champion, 16), "Orcish Champi… 2");
    assert.equal(cut({ name: "Bartholomew" }, 1), "…");
    assert.equal(cut({ name: "Bartholomew" }, 0), "");
    const dragon: Label = { name: "Young Dragon", number: 3 };
    assert.equal(cut(dragon, 18, ["'s turn:", ":"]), "Young D… 3's turn:");
    assert.equal(cut(dragon, 12, ["'s turn:", ":"]), "Young Dr… 3:");
  });

  test("at every width is a cut of the label and nothing else, no wider than the room, with its number", () => {
    const labels: Label[] = [
      { name: "Skeleton Warrior", number: 12 },
      { name: "Goblin Boss", preview: 3 },
      { name: "Orcish Champion", as: "Goblin Warrior", number: 2 },
      { name: "Orc", as: "Goblin", preview: 4 },
      { name: "Goblin Warlock 3" },
      { name: "Orc", as: "Goblin Warrior 2" },
      { name: "Bartholomew of the Long Marsh" },
      { name: "Ox" },
    ];
    for (const label of labels) {
      for (const after of ["", "'s turn"]) {
        const whole = `${labelText(label)}${after}`;
        const number = /\(\d+\)|\d+/.exec(whole)?.[0] ?? "";
        for (let letters = 1; letters <= whole.length + 2; letters++) {
          const drawn = cut(label, letters, after);
          const at = `"${drawn}" of "${whole}" in ${letters}`;
          assert.ok(drawn.length <= letters, at);
          const least = `${label.name[0]}…${number ? ` ${number}` : ""}`.length;
          assert.ok(drawn.includes(number) || letters < least, `${at}: its number is gone`);
          if (letters >= whole.length) assert.equal(drawn, whole, at);
          // Every piece between the dots, and the number, stands in the label, in its order.
          let from = 0;
          for (const piece of drawn.split(/…| (?=\(?\d)/)) {
            const found = whole.indexOf(piece.trim(), from);
            assert.ok(found >= 0, `${at}: "${piece}" is not the label's`);
            from = found + piece.trim().length;
          }
        }
      }
    }
  });
});

describe("a creature's name on two lines", () => {
  const two = (label: Label, letters: number) => cutOnTwo(label, letters * 10, tens);

  test("fills the first line by its words, and keeps its number behind the dots of the second", () => {
    const name = "Goblin Skirmisher of the Broken Tooth";
    assert.deepEqual(two({ name, number: 12 }, 18), ["Goblin Skirmisher", "of the Broken… 12"]);
    assert.deepEqual(two({ name: `${name} 12` }, 18), ["Goblin Skirmisher", "of the Broken… 12"], "one typed into the name");
    assert.deepEqual(two({ name, preview: 3 }, 18), ["Goblin Skirmisher", "of the Broken… (3)"]);
    assert.deepEqual(two({ name }, 18), ["Goblin Skirmisher", "of the Broken Too…"]);
    assert.deepEqual(two({ name: "Orc", as: name, number: 2 }, 18), ["Orc (as Goblin", "Skirmisher of… 2)"]);
    assert.deepEqual(two({ name: "Bartholomewsworthingtonshire the Third", number: 4 }, 10), ["Bartholom…", "4"], "no line breaks inside a word, and the number has one of its own");
    assert.deepEqual(two({ name: "Goblin 12" }, 5), ["Gobl…", "12"], "one typed into the name too");
    assert.deepEqual(two({ name: "Goblin" }, 5), ["Gobl…"]);
    assert.deepEqual(two({ name: "Goblin", preview: 3 }, 6), ["Goblin", "(3)"]);
  });

  test("a number that its line does not hold whole is dots, never a part of it", () => {
    assert.deepEqual(two({ name: "Goblin", number: 1234 }, 3), ["Go…", "…"]);
    assert.deepEqual(two({ name: "Goblin 1234" }, 3), ["Go…", "…"]);
    assert.deepEqual(two({ name: "Orc Warrior", number: 1234 }, 5), ["Orc", "1234"]);
    assert.deepEqual(two({ name: "Orc Warrior", number: 1234 }, 3), ["Orc", "…"]);
  });

  test("at every width no line is wider than the room, and the number stands at the end", () => {
    for (const label of [{ name: "Goblin Skirmisher of the Broken Tooth", number: 12 }, { name: "Goblin Skirmisher of the Broken Tooth 12" }, { name: "Orcish Champion", as: "Goblin Skirmisher of the Tooth", number: 12 }] as Label[]) {
      for (let letters = 6; letters <= 30; letters++) {
        const lines = two(label, letters);
        for (const line of lines) assert.ok(line.length <= letters, `"${line}" in ${letters}`);
        assert.match(lines.at(-1)!, /\b12\)?$/, `"${lines.join(" / ")}" in ${letters}`);
      }
    }
  });
});

test("a title whose word is longer than its line is cut with its dots and its number, though it makes no third line", async () => {
  const { place, settled } = await import("./testing/dom.ts");
  const { createRoot } = await import("react-dom/client");
  const label: Label = { name: "Bartholomewsworthingtonshire", number: 12 };
  // The window gives the title 100 px, and its one long word runs 300 px on the first of two lines. A letter is 10 px wide.
  const lines = (word: number) => [{ width: word }, { width: 20 }];
  let word = 300;
  Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} } });
  Object.assign(HTMLElement.prototype, { getContext: () => ({ measureText: (text: string) => ({ width: text.length * 10 }) }), getClientRects: () => lines(word), getBoundingClientRect: () => ({ width: 100 }), clientWidth: 100 });
  for (const [width, shown] of [[300, /…\s?12$/], [90, null]] as const) {
    word = width;
    const at = place();
    const root = createRoot(at.root as never);
    root.render(createElement(CutName, { label, fontPx: 16, weight: 700, lines: 2 }));
    await settled();
    const cut = at.root.querySelector("[aria-hidden]");
    if (shown === null) assert.equal(cut, null, "one that fits stays whole");
    else assert.match(cut?.textContent ?? "", shown);
    root.unmount();
    at.remove();
  }
});

test("a title's needs are its longest word, or six letters of a longer one", async () => {
  const { titleNeeds } = await import("./CutName.tsx");
  // Ten px a letter here (the canvas above), and one for rounding.
  const needs = (label: Label) => titleNeeds(label, 16, 700);
  assert.equal(needs({ name: "Goblin", number: 1 }), 61);
  assert.equal(needs({ name: "Ox of the Marsh" }), 51);
  assert.equal(needs({ name: "Skeleton" }), 71, "six letters and the dots");
  assert.equal(needs({ name: "Bartholomewsworthingtonshire" }), 71);
  assert.equal(needs({ name: "Half-Orc", number: 2 }), 51, "a line may end at a hyphen");
  assert.equal(needs({ name: "Orc", as: "Goblin", number: 2 }), 61, "the shown name counts");
});

describe("who reads what of a disguise", () => {
  const orc = { ...token("orc", { name: "Orcish Champion", number: 2 }), nameHidden: true as const, publicName: "Goblin Warrior" };

  test("a player's label, cut or whole, holds the shown name alone, and the DM's both", () => {
    const shown = labelParts(null, orc, "public");
    for (let letters = 1; letters <= 20; letters++) assert.doesNotMatch(cut(shown, letters, "'s turn"), /Orc|\(as/);
    assert.equal(cut(shown, 12), "Goblin Wa… 2");
    assert.match(cut(labelParts(null, orc, "own"), 30), /^Orcish… \(as Goblin Warrior 2\)$/);
  });

  test("a player's copy, where the creature is a Goblin Warrior, gives a label with no other name", () => {
    const copy = room();
    copy.tokens.orc = token("orc", { name: "Goblin Warrior", number: 2 });
    assert.deepEqual(labelsFor(copy, "player").get("orc"), { name: "Goblin Warrior", number: 2 });
  });
});

describe("the line that draws it", () => {
  test("holds the whole label, in the size and weight it is measured in, with the caller's own marks", () => {
    const html = renderToStaticMarkup(createElement(CutName, { label: { name: "Goblin Warrior", number: 1 }, after: "'s turn", fontPx: 14, weight: 700, "data-whose-turn": "", style: { color: "red" } } as never));
    assert.match(html, /^<span data-whose-turn="" style="[^"]*white-space:nowrap[^"]*font-size:14px;font-weight:700;color:red"><span>Goblin Warrior 1&#x27;s turn<\/span><\/span>$/);
  });
});
