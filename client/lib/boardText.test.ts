import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Trap } from "#shared/model.ts";
import { boardSizes, PIN_CELL_PX, TEXT_FLOOR_PX } from "./boardScale.ts";
import {
  cutCreature,
  cutName,
  focusLines,
  isCutOf,
  focusStyle,
  holds,
  labelStyle,
  lineHeight,
  MIN_CUT_LETTERS,
  overlaps,
  placeLabels,
  SHAPE_PX,
  showsNumberBadge,
  templates,
  wrapWhole,
  type Box,
  type LabelInput,
  type LabelStyle,
  type Measure,
  type Obstacle,
  type PlacedLabel,
  type Room,
  type Side,
} from "./boardText.ts";
import { SQUARES } from "#shared/rules/grid.ts";
import { chance, int, pick, rng } from "#shared/testutil.ts";
import type { NameTag } from "./labels.ts";

/** Every character is half an em wide, so 12 px text is 6 px a character. */
const measure = (text: string, px: number) => [...text].length * px * 0.5;

function style(cell: number): LabelStyle {
  const namePx = Math.max(11, Math.min(16, (12 * cell) / 40));
  return labelStyle({ namePx, hpPx: Math.max(11, Math.min(15, (11 * cell) / 40)), gapPx: 3, stepPx: 0.5, unrounded: { namePx, gapPx: 3 } }, cell, cell);
}

type Spec = { id: string; x: number; y: number; size?: number; name: string; number?: number; tag?: NameTag; hp?: string | null; alert?: boolean; rank?: number; label?: boolean };

/** Tokens on a grid of `cell` px, as useBoardText.ts hands them over: bodies for every token, a label input for those with `label` not false. */
function board(cell: number, specs: Spec[]): { inputs: LabelInput[]; obstacles: Obstacle[] } {
  const obstacles: Obstacle[] = [];
  const inputs: LabelInput[] = [];
  for (const s of specs) {
    const size = (s.size ?? 1) * cell;
    const box: Box = { x0: s.x * cell, y0: s.y * cell, x1: s.x * cell + size, y1: s.y * cell + size };
    obstacles.push({ box, owner: s.id, kind: "body" });
    if (s.label === false) continue;
    const st = style(cell);
    inputs.push({
      id: s.id,
      box,
      belowY: box.y1 + st.gapPx,
      aboveY: box.y0 - st.gapPx,
      name: s.name,
      ...(s.tag ? { tag: s.tag } : s.number === undefined ? {} : { tag: { number: s.number } }),
      hp: s.hp ?? null,
      alert: s.alert ?? false,
      rank: s.rank ?? 0,
      sides: (s.rank ?? 0) >= 2,
      nameOnly: false,
      style: st,
    });
  }
  return { inputs, obstacles };
}

function place(cell: number, specs: Spec[], previous?: ReadonlyMap<string, PlacedLabel>) {
  const { inputs, obstacles } = board(cell, specs);
  return { placed: placeLabels(inputs, obstacles, measure, previous), obstacles };
}

const texts = (p: PlacedLabel | undefined) => (p?.lines ?? []).map((l) => l.text);

/** No label covers a body but its own, and no two labels overlap. */
function assertClear(placed: Map<string, PlacedLabel>, obstacles: readonly Obstacle[]) {
  const shown = [...placed].filter(([, p]) => p.lines.length > 0);
  for (const [id, p] of shown) {
    for (const o of obstacles) {
      if (o.owner === id) continue;
      assert.ok(!overlaps(p.box, o.box), `${id}'s label covers ${o.owner}'s body`);
    }
    for (const [other, q] of shown) if (other !== id) assert.ok(!overlaps(p.box, q.box), `${id}'s label overlaps ${other}'s`);
  }
}

/** A shown name is whole, or cut keeping at least four letters and its number. */
function assertNoFragments(placed: Map<string, PlacedLabel>) {
  for (const [, p] of placed) {
    for (const line of p.lines) {
      if (line.kind !== "name" || !line.text.includes("…")) continue;
      const kept = line.text.split("…")[0]!.replace(/\s/g, "");
      assert.ok([...kept].length >= MIN_CUT_LETTERS, `"${line.text}" keeps fewer than four letters`);
    }
  }
}

describe("names", () => {
  test("wrap whole onto two balanced lines, the number glued to the last word", () => {
    assert.deepEqual(wrapWhole("Owlbear Matriarch of the Thornwood", undefined, 120, 2, 12, measure), ["Owlbear Matriarch", "of the Thornwood"]);
    assert.deepEqual(wrapWhole("Kobold Scale Sorcerer", { number: 4 }, 80, 2, 12, measure), ["Kobold Scale", "Sorcerer 4"]);
  });

  test("two lines only when the whole name fits them", () => {
    assert.equal(wrapWhole("Kobold Scale Sorcerer", { number: 4 }, 50, 2, 12, measure), null);
    assert.equal(wrapWhole("Grand Inquisitor Malachar the Unrelenting", undefined, 120, 2, 12, measure), null);
  });

  test("a word wider than a line breaks with a hyphen, only when the whole name then fits", () => {
    const lines = wrapWhole("Bartholomewsworth", undefined, 60, 2, 12, measure)!;
    assert.equal(lines.length, 2);
    assert.ok(lines[0]!.endsWith("-"));
    assert.equal(lines.join("").replace("-", ""), "Bartholomewsworth");
    assert.equal(wrapWhole("Bartholomewsworthingtonshire", undefined, 60, 2, 12, measure), null);
  });

  test("a duplicate's number stays whole, and no line strands a hyphen or starts with a space, at any width", () => {
    const sweep = (name: string, number: number, from: number, to: number) => {
      for (let width = from; width <= to; width++) {
        const lines = wrapWhole(name, { number }, width, 2, 12, measure);
        if (!lines) continue;
        for (const line of lines) {
          assert.doesNotMatch(line, / -$|^ |\d-$/, `"${line}" at ${width} px`);
          assert.ok(measure(line, 12) <= width, `"${line}" fits ${width} px`);
        }
        assert.ok(lines.some((line) => new RegExp(`(^| )${number}$`).test(line)), `${JSON.stringify(lines)} keeps ${number} whole at ${width} px`);
        assert.equal(lines.join(" ").replace(/- /g, ""), `${name} ${number}`, `${JSON.stringify(lines)} at ${width} px`);
      }
    };
    sweep("Bartholomewsworth", 12, 60, 140);
    sweep("Bartholomewsworth", 1, 60, 140);
    sweep("Kobold Scale Sorcerer", 14, 50, 75);
    sweep("Sorcerer", 14, 30, 75);
  });

  test("balancing never widens a wrap past a fractional width the lines fit", () => {
    // Each word fits 40.5 px, but neither fits the 40 px a floored width would give.
    const narrow = (text: string) => text.length * 8.05;
    assert.deepEqual(wrapWhole("Alpha Bravo", undefined, 40.5, 2, 12, narrow), ["Alpha", "Bravo"]);
    for (const width of [40.25, 40.5, 40.75, 48.3, 60.9]) {
      const lines = wrapWhole("Alpha Bravo Charlie", undefined, width, 3, 12, narrow);
      if (!lines) continue;
      for (const line of lines) assert.ok(narrow(line) <= width, `"${line}" fits ${width} px`);
    }
  });

  test("a cut keeps the number and at least four letters, or does not happen", () => {
    assert.equal(cutName("Kobold Scale Sorcerer", { number: 4 }, 60, 12, measure), "Kobold… 4");
    assert.equal(cutName("Bartholomewsworthingtonshire", undefined, 60, 12, measure), "Bartholom…");
    assert.equal(cutName("Kobold Scale Sorcerer", { number: 4 }, 40, 12, measure), null, "Kob… 4 would keep three letters");
  });
});

describe("a DM's brackets and a disguise", () => {
  test("a number typed into the name stays behind a cut as the table's does, on the label and on a plate", () => {
    assert.equal(cutCreature("Goblin Skirmisher 12", undefined, 66, 12, measure), "Goblin… 12");
    assert.equal(cutCreature("Goblin Skirmisher 01", {}, 66, 12, measure), "Goblin… 01");
    // The table's number counts, and a year is no number.
    assert.equal(cutCreature("Goblin Skirmisher 12", { number: 3 }, 60, 12, measure), "Goblin… 3");
    assert.equal(cutCreature("Edict of 12345", undefined, 60, 12, measure), "Edict of…");
    assert.equal(cutCreature("Goblin Skirmisher 12", undefined, 42, 12, measure), null, "Gob… 12 would keep three letters");
    assert.equal(cutCreature("Orc", { as: "Goblin Warrior 2" }, 90, 12, measure), "Orc (as Gob… 2)", "nor is one typed into a disguise's shown name");
    // Five of a kind in a column, with one line to each: a label that is cut says which it is.
    const name = (n: number) => `Goblin Skirmisher of the Broken Tooth ${n}`;
    let cut = 0;
    for (let cell = 40; cell <= 90; cell += 2) {
      const specs = [1, 2, 3, 4, 5].map((n) => ({ id: `g${n}`, x: 2, y: 1.5 * n, name: name(n), hp: "25/25" }));
      const { placed } = place(cell, specs);
      for (const n of [1, 2, 3, 4, 5]) {
        const line = placed.get(`g${n}`)!.lines.find((l) => l.text.includes("…"));
        if (!line) continue;
        cut++;
        assert.match(line.text, new RegExp(`… ${n}$`), `at ${cell} px`);
        assert.equal(line.text, place(cell, specs, placed).placed.get(`g${n}`)!.lines[0]!.text, "and stays so when laid out again");
      }
    }
    assert.ok(cut > 20, `${cut} labels were cut`);
    const plate = focusLines({ name: `${"Goblin Skirmisher of the Broken Tooth and the Long Marsh ".repeat(3)}7`, hp: null, style: focusStyle(boardSizes(70)) }, measure);
    assert.match(plate!.at(-1)!.text, /… 7$/);
  });

  test("a preview's brackets stay whole beside a cut name", () => {
    assert.equal(cutName("Goblin Warrior", { preview: 3 }, 60, 12, measure), "Gobli… (3)");
    assert.deepEqual(wrapWhole("Goblin Warrior", { preview: 3 }, 66, 2, 12, measure), ["Goblin", "Warrior (3)"]);
  });

  test("a disguise's bracket wraps between its words, never leaving \"(as\" or its number alone", () => {
    assert.deepEqual(wrapWhole("Orc", { as: "Goblin Warrior", number: 2 }, 90, 2, 12, measure), ["Orc (as Goblin", "Warrior 2)"]);
    assert.deepEqual(wrapWhole("Orc", { as: "Goblin", preview: 3 }, 200, 1, 12, measure), ["Orc (as Goblin (3))"]);
    assert.equal(wrapWhole("Orc", { as: "Goblin Warrior", number: 12 }, 60, 4, 12, measure), null, "\"12)\" never takes a line alone");
  });

  test("the name is cut first, then the shown name inside its bracket, keeping its number", () => {
    assert.equal(cutName("Goblin Warrior", { as: "Kobold Sorcerer", number: 2 }, 168, 12, measure), "Gobl… (as Kobold Sorcerer 2)");
    assert.equal(cutName("Goblin Warrior", { as: "Kobold Sorcerer", number: 2 }, 150, 12, measure), "Gobl… (as Kobold Sorc… 2)");
    assert.equal(cutName("Orc", { as: "Goblin", number: 2 }, 90, 12, measure), "Orc (as Gob… 2)");
    assert.equal(cutName("Orc", { as: "Goblin", preview: 3 }, 102, 12, measure), "Orc (as Gob… (3))");
    assert.equal(cutName("Orc", { as: "Goblin", number: 2 }, 84, 12, measure), null, "Orc (as Go… 2) would keep two letters");
  });

  test("a focus plate too narrow for a disguise whole keeps its number on the last line", () => {
    const style = focusStyle(boardSizes(40));
    const lines = focusLines({ name: "Orc", tag: { as: "Grand Inquisitor Malachar the Unrelenting of the Thornwood Deeps and the Ashen Wastes Beyond", number: 12 }, hp: null, style }, measure)!.map((l) => l.text);
    assert.ok(lines.at(-1)!.endsWith(" 12)"), JSON.stringify(lines));
    for (const line of lines) assert.ok(measure(line, SHAPE_PX) <= style.room.maxEm * SHAPE_PX, `"${line}" fits the plate`);
  });

  test("a layout knows its own cuts of a disguise, so it can keep them", () => {
    const tag = { as: "Goblin Warrior", number: 2 };
    assert.equal(isCutOf("Orc (as Gob… 2)", { name: "Orc", tag }), true);
    assert.equal(isCutOf("Gobl… (as Goblin Warrior 2)", { name: "Goblin King", tag }), true);
    assert.equal(isCutOf("Gobl… (as Gob… 2)", { name: "Goblin King", tag }), true);
    assert.equal(isCutOf("Orc (as Go… 2)", { name: "Orc", tag }), false, "two letters is no cut");
    assert.equal(isCutOf("Orc (as Gob… 3)", { name: "Orc", tag }), false, "another number");
    assert.equal(isCutOf("Gobli… (3)", { name: "Goblin Warrior", tag: { preview: 3 } }), true);
    assert.equal(isCutOf("Gobli… 3", { name: "Goblin Warrior 3" }), true, "a number typed into the name");
    assert.equal(isCutOf("Gobli…", { name: "Goblin Warrior 3" }), false, "without it");
    assert.equal(isCutOf("Orc (as Gob… 2)", { name: "Orc", tag: { as: "Goblin Warrior 2" } }), true, "or into the shown name");
  });

  test("a cut disguise keeps its shape when laid out again", () => {
    const specs: Spec[] = [
      { id: "orc", x: 0, y: 0, name: "Orc", tag: { as: "Bartholomewsworthingtonshire", number: 2 } },
      { id: "n1", x: -2, y: 1, name: "X", label: false },
      { id: "n2", x: 2, y: 1, name: "Y", label: false },
    ];
    const first = place(34, specs);
    assert.match(texts(first.placed.get("orc")).join(" "), /^Orc \(as Bart.*… 2\)$/);
    const again = place(34, specs, first.placed);
    assert.deepEqual(texts(again.placed.get("orc")), texts(first.placed.get("orc")));
    assertClear(again.placed, again.obstacles);
  });

  test("an outlined preview badge shows where a number badge would", () => {
    assert.equal(showsNumberBadge({ image: true, number: 3, widthPx: 34 }, { nameShown: false }), true);
  });
});

describe("label placement", () => {
  test("a short neighbor leaves a long name whole", () => {
    // The owner's phone shot: "Goblin W…" two cells from "Thorn".
    const { placed } = place(34, [
      { id: "thorn", x: 0, y: 0, name: "Thorn", rank: 1 },
      { id: "goblin", x: 2, y: 0, name: "Goblin Warrior" },
    ]);
    assert.deepEqual(texts(placed.get("goblin")), ["Goblin Warrior"]);
  });

  test("a label never covers another creature's body, so the upper row of a pack hangs its labels above it", () => {
    const { placed, obstacles } = place(40, [
      { id: "a", x: 0, y: 0, name: "Ann" },
      { id: "b", x: 0, y: 1, name: "Bob" },
    ]);
    assert.equal(placed.get("a")!.side, "above");
    assert.equal(placed.get("b")!.side, "below");
    assertClear(placed, obstacles);
  });

  test("tokens too small for a label of their own still keep labels off their bodies", () => {
    const { placed } = place(40, [
      { id: "orc", x: 0, y: 0, name: "Orc" },
      { id: "rat", x: 0.25, y: 1.1, size: 0.3, name: "Rat", label: false },
    ]);
    assert.equal(placed.get("orc")!.side, "above");
  });

  test("a label written on the map keeps its place: a token's label moves off it, or gives way", () => {
    const { inputs, obstacles } = board(40, [{ id: "chest", x: 2, y: 2, name: "Treasure chest", hp: "10/10" }]);
    // The DM's "The Drowned Chapel…" runs across the row under the chest.
    const chapel: Obstacle = { box: { x0: 0, y0: 125, x1: 400, y1: 145 }, kind: "map" };
    const moved = placeLabels(inputs, [...obstacles, chapel], measure);
    assert.equal(moved.get("chest")!.side, "above");
    assert.ok(!overlaps(moved.get("chest")!.box, chapel.box));
    // With map text above too, the label has nowhere to go and shows nothing rather than cover it.
    const banner: Obstacle = { box: { x0: 0, y0: 40, x1: 400, y1: 77 }, kind: "map" };
    const dropped = placeLabels(inputs, [...obstacles, chapel, banner], measure);
    assert.deepEqual(texts(dropped.get("chest")), []);
  });

  test("a token's label keeps off a trap's name, which the trap layer publishes as drawn", async () => {
    const { trapNamePill } = await import("../features/traps/TrapLayer.tsx");
    const { pillObstacles } = await import("../canvas/useBoardText.ts");
    // A trap two rows under a creature: its name over its top edge stands where the creature's HP line would hang ("Pois30/30arts").
    const trap = { id: "darts", rev: 1, sceneId: "s", name: "Poison darts", zone: { cells: [{ x: 1, y: 4, w: 3, h: 2 }] }, state: "armed", found: false } as Trap;
    const spec = trapNamePill(SQUARES, trap, {}, 40, null, true);
    assert.ok(spec, "the name shows at 40 px a square");
    const pill = pillObstacles([spec], 40, null);
    const { inputs, obstacles } = board(40, [{ id: "goblin", x: 2, y: 2, name: "Goblin", hp: "30/30" }]);
    const alone = placeLabels(inputs, obstacles, measure).get("goblin")!;
    assert.ok(overlaps(alone.box, pill[0]!.box), "the scene puts the label on the name when the name is not in the pass");
    const placed = placeLabels(inputs, [...obstacles, ...pill], measure).get("goblin")!;
    assert.ok(placed.lines.length > 0, "the label still shows");
    assert.ok(!overlaps(placed.box, pill[0]!.box), "the label moved off the trap's name");
    // A wire or a door names its trap under its badge, the box published as drawn there.
    const wire = trapNamePill(SQUARES, { ...trap, zone: { wire: { a: [1, 4], b: [3, 4] } } } as Trap, {}, 40, null, true)!;
    assert.equal(wire.below, true);
    assert.ok(pillObstacles([wire], 40, null)[0]!.box.y0 > 4 * 40, "the wire's name hangs under its badge");
    assert.equal(trapNamePill(SQUARES, trap, {}, 10, null, true), null, "no name where a creature's name gives way");
  });

  test("the acting creature places first, and moves to its side rather than cover a body", () => {
    const { placed, obstacles } = place(40, [
      { id: "hero", x: 1, y: 1, name: "Thorn Ironfoot", rank: 2 },
      { id: "n", x: 1, y: 0, name: "Up", label: false },
      { id: "s", x: 1, y: 2, name: "Down", label: false },
    ]);
    assert.ok(["right", "left"].includes(placed.get("hero")!.side));
    assert.deepEqual(texts(placed.get("hero")), ["Thorn Ironfoot"]);
    assertClear(placed, obstacles);
  });

  test("the acting creature's side label drops below its own chips when they run past its edge", () => {
    const { inputs, obstacles } = board(22, [
      { id: "hero", x: 5, y: 5, name: "Thorn", rank: 2 },
      { id: "n", x: 5, y: 4, name: "Up", label: false },
      { id: "s", x: 5, y: 6, name: "Down", label: false },
      { id: "w", x: 3.5, y: 5, size: 1.4, name: "Marker", label: false },
    ]);
    // Two chips on a 22 px token reach 6 px past its right edge, down to 7 px under its top.
    const chips: Obstacle = { box: { x0: 110, y0: 103, x1: 138, y1: 117 }, owner: "hero", kind: "mark" };
    const hero = { ...inputs[0]!, sideTopY: 117 + 3 };
    const placed = placeLabels([hero], [...obstacles, chips], measure);
    assert.equal(placed.get("hero")!.side, "right");
    assert.deepEqual(texts(placed.get("hero")), ["Thorn"]);
    assertClear(placed, [...obstacles, chips]);
  });

  test("rank decides who keeps a contested spot", () => {
    const specs: Spec[] = [
      { id: "goblin", x: 0, y: 0, name: "Goblin Warrior Captain" },
      { id: "hero", x: 1, y: 0, name: "Thorn Ironfoot", rank: 2 },
    ];
    const { placed } = place(40, specs);
    assert.deepEqual(texts(placed.get("hero")), ["Thorn Ironfoot"]);
    assert.equal(placed.get("hero")!.side, "below");
  });

  test("a Bloodied or Dying creature places before a healthy one of its rank, the DM's numbers included", () => {
    const specs: Spec[] = [
      { id: "a", x: 0, y: 0, name: "Goblin Warrior", number: 1, hp: "7/7" },
      { id: "b", x: 1, y: 0, name: "Goblin Warrior", number: 2, hp: "3/9", alert: true },
    ];
    const { placed } = place(40, specs);
    assert.deepEqual(texts(placed.get("b")), ["Goblin Warrior 2", "3/9"]);
  });

  // A spot under the token with room for one short line only: bodies below and to each side, and one above.
  const tight = (hp: string, alert: boolean): Spec[] => [
    { id: "rat", x: 0, y: 0, name: "Rat", hp, alert },
    { id: "below", x: 0, y: 1.5, name: "x", label: false },
    { id: "left", x: -1.25, y: 1, name: "x", label: false },
    { id: "right", x: 1.25, y: 1, name: "x", label: false },
    { id: "above", x: 0, y: -1, name: "x", label: false },
  ];

  test("ordinary HP gives way before the name", () => {
    const { placed, obstacles } = place(40, tight("Healthy", false));
    assert.deepEqual(texts(placed.get("rat")), ["Rat"]);
    assertClear(placed, obstacles);
  });

  test("Bloodied alone outlasts the name alone, and never sits on a neighbor", () => {
    const { placed, obstacles } = place(40, tight("Bloodied", true));
    assert.deepEqual(texts(placed.get("rat")), ["Bloodied"]);
    assertClear(placed, obstacles);
    const order = templates(board(40, tight("Bloodied", true)).inputs[0]!, measure);
    const wordAlone = order.findIndex((level) => level.some((t) => t.kind === "lines" && t.content.hpShown && !t.content.nameShown));
    const nameAlone = order.findIndex((level) => level.some((t) => t.kind === "lines" && t.content.nameShown && !t.content.hpShown));
    assert.ok(wordAlone >= 0 && wordAlone < nameAlone);
  });

  test("the owner's 34 px pack: no label on another body, none overlapping, no fragments", () => {
    const kobold = (n: number, x: number, y: number, extra: Partial<Spec> = {}): Spec => ({ id: `k${n}`, x, y, name: "Kobold Scale Sorcerer", number: n, hp: "Healthy", ...extra });
    const { placed, obstacles } = place(34, [
      kobold(1, 2, 8),
      kobold(2, 3, 8, { hp: "Bloodied", alert: true }),
      kobold(3, 4, 8),
      kobold(4, 2, 9),
      kobold(5, 3, 9),
      kobold(6, 4, 9),
      { id: "thorn", x: 5, y: 5, name: "Thorn Ironfoot", hp: "18/24 +5", rank: 2 },
    ]);
    assertClear(placed, obstacles);
    assertNoFragments(placed);
    assert.ok([...placed.values()].some((p) => p.lines.length > 0 && p.side === "above"), "the upper row hangs its labels above the pack");
    assert.ok(texts(placed.get("thorn")).length > 0, "the acting creature keeps its label");
    assert.ok(texts(placed.get("k2")).includes("Bloodied"), "the Bloodied kobold keeps its word");
  });

  test("a packed party of four keeps its bodies clear, the upper pair labelled above and the lower below", () => {
    const pc = (id: string, x: number, y: number): Spec => ({ id, x, y, name: id, hp: "20/20", rank: 1 });
    const party = [pc("Thorn", 0, 0), pc("Vex", 1, 0), pc("Pip", 0, 1), pc("Lia", 1, 1)];
    const { placed, obstacles } = place(40, party);
    assertClear(placed, obstacles);
    for (const id of ["Thorn", "Vex", "Pip", "Lia"]) assert.ok(texts(placed.get(id)).includes(id), `${id} keeps its name`);
    assert.equal(placed.get("Thorn")!.side, "above");
    assert.equal(placed.get("Lia")!.side, "below");
    // Closer together, what gives way gives way whole: bodies stay clear and no name is cut to a fragment.
    const tight = place(30, party);
    assertClear(tight.placed, tight.obstacles);
    assertNoFragments(tight.placed);
  });

  test("a picture duplicate whose name gave way shows its number on the token", () => {
    const named: PlacedLabel = { lines: [{ text: "Goblin… 3", px: 12, kind: "name" }], box: { x0: 0, y0: 0, x1: 1, y1: 1 }, side: "below", nameShown: true, hpShown: false, cut: true, source: "Goblin 3" };
    const dropped: PlacedLabel = { ...named, lines: [], nameShown: false };
    assert.equal(showsNumberBadge({ image: true, number: 3, widthPx: 34 }, dropped), true);
    assert.equal(showsNumberBadge({ image: true, number: 3, widthPx: 34 }, named), false);
    assert.equal(showsNumberBadge({ image: false, number: 3, widthPx: 34 }, dropped), false, "a body without a picture shows its initials, number included");
    assert.equal(showsNumberBadge({ image: true, number: undefined, widthPx: 34 }, dropped), false);
  });

  test("a label holds its side across a zoom step while that side stays free", () => {
    const specs: Spec[] = [{ id: "orc", x: 0, y: 0, name: "Orc" }];
    assert.equal(place(40, specs).placed.get("orc")!.side, "below");
    // A body under the orc sends its label above, and the label stays there once the body has gone.
    const above = place(40, [...specs, { id: "s", x: 0, y: 1, name: "x", label: false }]).placed;
    assert.equal(above.get("orc")!.side, "above");
    assert.equal(place(41, specs, above).placed.get("orc")!.side, "above");
    const blocked: Spec[] = [...specs, { id: "n", x: 0, y: -1, name: "x", label: false }];
    assert.equal(place(41, blocked, above).placed.get("orc")!.side, "below");
  });

  test("a kept shape gives way when a neighbor leaves or the name changes", () => {
    const pair: Spec[] = [
      { id: "a", x: 0, y: 0, name: "Goblin Warrior", rank: 1 },
      { id: "b", x: 2, y: 0, name: "Goblin Warrior Captain" },
      { id: "n", x: 2, y: -1, name: "x", label: false },
    ];
    const crowded = place(40, pair).placed;
    assert.ok(crowded.get("b")!.cut, `b is cut beside a: ${texts(crowded.get("b"))}`);
    const alone = place(40, pair.slice(1), crowded).placed;
    assert.deepEqual(texts(alone.get("b")), texts(place(40, pair.slice(1)).placed.get("b")), "with a gone, b takes what a fresh layout gives it");
    assert.ok(alone.get("b")!.nameShown && !alone.get("b")!.cut);
    // Hidden beside a, b shows again only where a shape clearly fits, unless its text changed: "Rat" just fits, with less than that margin.
    const tight = (name: string): Spec[] => [pair[0]!, { id: "b", x: 1.475, y: 0, name }, { id: "n", x: 1.475, y: -1, name: "x", label: false }];
    const hidden = place(40, tight("Bartholomew")).placed;
    assert.deepEqual(texts(hidden.get("b")), []);
    assert.deepEqual(texts(place(40, tight("Bartholomew"), hidden).placed.get("b")), [], "the same layout again changes nothing");
    assert.deepEqual(texts(place(40, tight("Rat"), hidden).placed.get("b")), ["Rat"], "a renamed token lays out afresh");
  });

  test("placement does not depend on the order tokens arrive in", () => {
    const specs: Spec[] = [
      { id: "a", x: 0, y: 0, name: "Goblin Warrior", number: 1 },
      { id: "b", x: 1, y: 0, name: "Goblin Warrior", number: 2 },
      { id: "c", x: 2, y: 0, name: "Goblin Warrior", number: 3 },
    ];
    const forward = place(40, specs).placed;
    const backward = place(40, [...specs].reverse()).placed;
    for (const id of ["a", "b", "c"]) assert.deepEqual(texts(forward.get(id)), texts(backward.get(id)));
  });
});

describe("a smooth zoom", () => {
  // A name's size scales with the map between these zooms, held at its floor below and its 16 px ceiling above (boardScale.ts).
  const floorCell = (TEXT_FLOOR_PX / 12) * PIN_CELL_PX;
  const ceilingCell = (16 / 12) * PIN_CELL_PX;
  const step = (ceilingCell - floorCell) / 200;
  // 200 steps between them, and 60 more past each, where the room keeps growing with the token while the text holds still.
  const cells = Array.from({ length: 321 }, (_, i) => floorCell + (i - 60) * step);

  /** A font `em` wide a character, and one whose advances snap to quarter pixels, as hinting does, so its widths do not scale exactly with the size. */
  const fonts = (em: number): Measure[] => [(t, px) => [...t].length * px * em, (t, px) => [...t].length * (Math.ceil(px * em * 4) / 4)];

  type Case = { what: string; cells: number; name: string; hp: string | null; edge: { text: string; room: (r: Room) => number } };

  /** Font widths that put `edge.text` from 6% inside the room it is measured against at the pin to 6% past it. */
  function emsAround(c: Case): number[] {
    const room = c.edge.room(labelStyle(boardSizes(PIN_CELL_PX, 1), c.cells * PIN_CELL_PX, PIN_CELL_PX).room);
    return Array.from({ length: 13 }, (_, i) => (room / [...c.edge.text].length) * (0.94 + i * 0.01));
  }

  function labelAt(cell: number, ui: number, c: Case, measure: Measure, previous: Map<string, PlacedLabel>): string[] {
    const sizes = boardSizes(cell, ui);
    const w = c.cells * cell;
    const box: Box = { x0: 0, y0: 0, x1: w, y1: w };
    const input: LabelInput = { id: "t", box, belowY: w + sizes.gapPx, aboveY: -sizes.gapPx, name: c.name, hp: c.hp, alert: false, rank: 0, sides: false, nameOnly: false, style: labelStyle(sizes, w, cell) };
    const p = placeLabels([input], [{ box, owner: "t", kind: "body" }], measure, previous).get("t")!;
    previous.set("t", p);
    return texts(p);
  }

  /**
   * The shapes a sweep showed, zoom by zoom. Its line count changes once at
   * most, and a shape it left never comes back: a label that flips back
   * and forth fails both.
   */
  function assertSettles(shapes: readonly string[][], what: string) {
    const changes = shapes.filter((s, i) => i > 0 && s.length !== shapes[i - 1]!.length).length;
    const order = shapes.map((s) => s.join(" / ")).filter((s, i, all) => i === 0 || s !== all[i - 1]);
    assert.ok(changes <= 1, `${what}: the line count changes ${changes} times: ${order.join(" | ")}`);
    assert.equal(new Set(order).size, order.length, `${what}: a shape comes back: ${order.join(" | ")}`);
  }

  const cases: Case[] = [
    { what: "a two-cell token's name at its wrap", cells: 2, name: "Kobold Scale Sorcerer", hp: null, edge: { text: "Kobold Scale Sorcerer", room: (r) => r.wrapEm } },
    { what: "a one-cell token's name at its wrap", cells: 1, name: "Owlbear Matriarch", hp: null, edge: { text: "Owlbear Matriarch", room: (r) => r.wrapEm } },
    { what: "a three-cell token's name and HP at the edge of one line", cells: 3, name: "Goblin Warrior", hp: "18/24", edge: { text: "Goblin Warrior · 18/24", room: (r) => r.ownEm } },
  ];

  for (const c of cases) {
    test(`${c.what} wraps once at most, zooming in or out, and not at all while its size scales`, () => {
      for (const ui of [1, 1.3]) {
        for (const em of emsAround(c)) {
          for (const [f, measure] of fonts(em).entries()) {
            const what = `${c.what}, ${em.toFixed(4)} em a letter${f ? " snapped" : ""}, at ${ui * 100}%`;
            const previous = new Map<string, PlacedLabel>();
            const zoomIn = cells.map((cell) => labelAt(cell, ui, c, measure, previous));
            const zoomOut = [...cells].reverse().map((cell) => labelAt(cell, ui, c, measure, previous));
            assertSettles(zoomIn, `${what}, zooming in`);
            assertSettles(zoomOut, `${what}, zooming out`);
            const scaling = zoomIn.filter((_, i) => cells[i]! >= floorCell && cells[i]! <= ceilingCell).map((s) => s.join(" / "));
            assert.equal(new Set(scaling).size, 1, `${what}: the shape changes while the size scales: ${[...new Set(scaling)].join(" | ")}`);
          }
        }
      }
    });
  }

  test("a pack alike in size and name places in one order at every zoom, so the same goblin keeps its whole name", () => {
    // Boxes of one size differ by float error with where they stand, which once reordered the pack at every frame of a zoom.
    const pack = [7, 8, 9].map((x, i) => ({ id: `g${i + 1}`, x, y: 3 }));
    let previous = new Map<string, PlacedLabel>();
    const whole = new Map<string, boolean[]>(pack.map((g) => [g.id, []]));
    for (const cell of cells) {
      const sizes = boardSizes(cell, 1);
      const obstacles: Obstacle[] = [];
      const inputs: LabelInput[] = [];
      for (const g of pack) {
        const box: Box = { x0: g.x * cell, y0: g.y * cell, x1: g.x * cell + cell, y1: g.y * cell + cell };
        obstacles.push({ box, owner: g.id, kind: "body" });
        inputs.push({ id: g.id, box, belowY: box.y1 + sizes.gapPx, aboveY: box.y0 - sizes.gapPx, name: "Goblin Warrior", hp: "7/7", alert: false, rank: 0, sides: false, nameOnly: false, style: labelStyle(sizes, cell, cell) });
      }
      previous = placeLabels(inputs, obstacles, measure, previous);
      for (const [id, p] of previous) whole.get(id)!.push(p.nameShown && !p.cut);
    }
    for (const [id, seen] of whole) {
      const changes = seen.filter((w, i) => i > 0 && w !== seen[i - 1]).length;
      assert.ok(changes <= 1, `${id}'s name turns whole and cut ${changes} times`);
    }
    assert.ok(whole.get("g1")!.every(Boolean), "the first of the pack by id keeps its name whole");
  });

  test("random packs swept in and out never overlap, hold still once the zoom stops, and never flip at the text's steps", () => {
    // A pinch lays labels out frame by frame, each layout kept for the next. On every frame of every pack: no label covers another
    // token's body or another label. When the zoom stops, the same inputs again change nothing. And no label goes back to a shape it
    // left within two and a half text steps of zoom, across a step, unless another label changed in between and moved it.
    const names = ["Goblin Warrior", "Kobold Scale Sorcerer", "Thorn", "Owlbear Matriarch", "Bandit Captain", "Cultist", "Owlbear Matriarch of the Thornwood"];
    let seed = 7;
    const random = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
    const sweep = Array.from({ length: 301 }, (_, i) => 26 + (50 * i) / 300);
    const shapeOf = (p: PlacedLabel) => `${p.side}: ${texts(p).join(" / ")}`;
    for (let pack = 0; pack < 60; pack++) {
      const spots = new Map<string, { id: string; x: number; y: number; size: number; name: string; hp: string | null }>();
      for (let i = 0; i < 5; i++) {
        const t = { id: `t${i}`, x: Math.floor(random() * 5), y: Math.floor(random() * 5), size: random() < 0.15 ? 2 : 1, name: names[Math.floor(random() * names.length)]!, hp: random() < 0.5 ? (random() < 0.5 ? "7/7" : "Bloodied") : null };
        spots.set(`${t.x},${t.y}`, t);
      }
      const tokens = [...spots.values()];
      const ui = random() < 0.3 ? 1.3 : 1;
      const font = fonts(0.5 + random() * 0.1)[random() < 0.5 ? 0 : 1]!;
      const layout = (cell: number, previous?: ReadonlyMap<string, PlacedLabel>) => {
        const sizes = boardSizes(cell, ui);
        const obstacles: Obstacle[] = [];
        const inputs: LabelInput[] = [];
        for (const t of tokens) {
          const w = t.size * cell;
          const box: Box = { x0: t.x * cell, y0: t.y * cell, x1: t.x * cell + w, y1: t.y * cell + w };
          obstacles.push({ box, owner: t.id, kind: "body" });
          inputs.push({ id: t.id, box, belowY: box.y1 + sizes.gapPx, aboveY: box.y0 - sizes.gapPx, name: t.name, hp: t.hp, alert: t.hp === "Bloodied", rank: 0, sides: false, nameOnly: false, style: labelStyle(sizes, w, cell) });
        }
        return { placed: placeLabels(inputs, obstacles, font, previous), obstacles, textPx: `${sizes.namePx} ${sizes.hpPx}` };
      };
      let previous: Map<string, PlacedLabel> | undefined;
      for (const cells of [sweep, [...sweep].reverse()]) {
        const frames: { cell: number; namePx: number; textPx: string; shapes: Map<string, string> }[] = [];
        for (const cell of cells) {
          const { placed, obstacles, textPx } = layout(cell, previous);
          assertClear(placed, obstacles);
          frames.push({ cell, namePx: boardSizes(cell, ui).namePx, textPx, shapes: new Map([...placed].map(([id, p]) => [id, shapeOf(p)])) });
          previous = placed;
        }
        const stopped = layout(cells.at(-1)!, previous).placed;
        for (const [id, p] of stopped) assert.equal(shapeOf(p), shapeOf(previous!.get(id)!), `pack ${pack}: ${id} moves after the zoom stops`);
        const ids = tokens.map((t) => t.id);
        const changes = new Map(ids.map((id) => [id, frames.flatMap((f, i) => (i > 0 && f.shapes.get(id) !== frames[i - 1]!.shapes.get(id) ? [i] : []))]));
        for (const id of ids) {
          const at = changes.get(id)!;
          for (let c = 1; c < at.length; c++) {
            const i = at[c - 1]!;
            const j = at[c]!;
            if (frames[j]!.shapes.get(id) !== frames[i - 1]!.shapes.get(id)) continue;
            const near = Math.abs(frames[j]!.cell - frames[i]!.cell) / frames[i]!.cell <= (2.5 * 0.5 * Math.ceil(ui)) / frames[i]!.namePx;
            const stepped = frames.slice(i - 1, j + 1).some((f, k, all) => k > 0 && f.textPx !== all[k - 1]!.textPx);
            const moved = ids.some((other) => other !== id && changes.get(other)!.some((k) => k >= i && k <= j));
            assert.ok(!near || !stepped || moved, `pack ${pack}: ${id} flips back to ${frames[j]!.shapes.get(id)} between ${frames[i]!.cell.toFixed(2)} and ${frames[j]!.cell.toFixed(2)} px a cell`);
          }
        }
      }
    }
  });

  test("the focus plate's name wraps once at most, zooming in or out", () => {
    const name = "Owlbear Matriarch of the Thornwood";
    const c: Case = { what: "the plate", cells: 1, name, hp: "18/24", edge: { text: name, room: () => focusStyle(boardSizes(PIN_CELL_PX, 1)).room.maxEm } };
    for (const ui of [1, 1.3]) {
      for (const em of emsAround(c)) {
        for (const [f, measure] of fonts(em).entries()) {
          const plate = (cell: number) => focusLines({ name, hp: "18/24", style: focusStyle(boardSizes(cell, ui)) }, measure)!.map((l) => l.text);
          const what = `the plate, ${em.toFixed(4)} em a letter${f ? " snapped" : ""}, at ${ui * 100}%`;
          assertSettles(cells.map(plate), `${what}, zooming in`);
          assertSettles([...cells].reverse().map(plate), `${what}, zooming out`);
        }
      }
    }
  });
});

describe("the focus plate's lines in a small board", () => {
  const s = focusStyle(boardSizes(40));
  const row = lineHeight(s.namePx, s.leading);
  const hpRow = lineHeight(s.hpPx, s.leading);
  const name = "Owlbear Matriarch of the Thornwood Deeps";
  const lines = (width: number, height: number, more: { name?: string; hp?: string | null } = {}) =>
    focusLines({ name, tag: { number: 12 }, hp: "18/24", style: s, ...more }, measure, { width, height })?.map((l) => l.text) ?? null;

  test("a board as wide as the plate's own cap changes nothing", () => {
    const free = focusLines({ name, tag: { number: 12 }, hp: "18/24", style: s }, measure)!.map((l) => l.text);
    assert.deepEqual(lines(16 * s.namePx, 600), free);
    assert.deepEqual(free, ["Owlbear Matriarch of", "the Thornwood Deeps 12", "18/24"]);
  });

  test("a narrower one wraps the name to what is drawn, never past it, even in a font its rounding draws wider", () => {
    // 6% wider at the drawn size than at the size shapes are decided at.
    const hinted: Measure = (text, px) => measure(text, px) * (px === SHAPE_PX ? 1 : 1.06);
    for (let width = 60; width <= 230; width++) {
      const got = focusLines({ name, tag: { number: 12 }, hp: "18/24", style: s }, hinted, { width, height: 600 });
      for (const l of got ?? []) assert.ok(hinted(l.text, l.px) <= width - 2 * s.padX, `"${l.text}" on a board ${width} px wide`);
      if (width > 100) assert.ok(got!.some((l) => l.text.endsWith("12")), `the number at ${width} px`);
    }
  });

  test("a low one loses the HP first, then name lines, the number kept, and has no plate for no line", () => {
    const three = "Bartholomew the Extraordinarily Patient Keeper of the Lower Gatehouse";
    const at = (height: number) => lines(400, height, { name: three });
    assert.equal(at(3 * row + hpRow)!.length, 4);
    assert.deepEqual(at(3 * row + hpRow - 1), at(3 * row + hpRow)!.slice(0, 3), "the HP goes");
    const two = at(3 * row - 1)!;
    assert.equal(two.length, 2);
    assert.ok(two[1]!.endsWith("… 12"), two[1]);
    const one = at(2 * row - 1)!;
    assert.equal(one.length, 1);
    assert.ok(one[0]!.startsWith("Bartholomew") && one[0]!.endsWith("… 12"), one[0]);
    assert.equal(at(row - 1), null);
    assert.equal(lines(50, 600), null, "nor for a line not even a cut fits");
    assert.deepEqual(lines(70, 600, { name: "Orc", hp: "Nonlethal 118/124" }), ["Orc 12"], "an HP line wider than the board");
  });
});

/** A token's focus plate as useBoardText.ts hands it over, each px of padding and outline counted. */
const bounds = (b: Box): Box => ({ x0: b.x0 - 0.5, y0: b.y0 - 3.5, x1: b.x1 + 0.5, y1: b.y1 + 3.5 });
function plated(input: LabelInput, hp: string | null = null): LabelInput {
  const s = focusStyle(boardSizes(40));
  return { ...input, rank: 3, style: s, plate: { lines: focusLines({ name: input.name, ...(input.tag ? { tag: input.tag } : {}), hp, style: s }, measure)!, bounds } };
}

describe("the focus plate", () => {
  /** A selected token in the middle, and what stands round it. */
  function select(around: Obstacle[], previous?: ReadonlyMap<string, PlacedLabel>, within?: Box, others: LabelInput[] = []) {
    const { inputs, obstacles } = board(40, [{ id: "sel", x: 10, y: 10, name: "Goblin Warrior", number: 2 }]);
    const placed = placeLabels([...others, plated(inputs[0]!, "7/7")], [...obstacles, ...around], measure, previous, within);
    return { placed, plate: placed.get("sel")!, box: bounds(placed.get("sel")!.box) };
  }
  const block = (x0: number, y0: number, x1: number, y1: number, kind: Obstacle["kind"] = "body", owner = "other"): Obstacle => ({ box: { x0, y0, x1, y1 }, owner, kind });
  const under = block(400, 450, 440, 490);
  const over = block(400, 350, 440, 390);
  const right = block(450, 400, 490, 440);
  const left = block(350, 400, 390, 440);

  test("goes below, above, right or left of its token, the first that covers nothing", () => {
    for (const [around, side] of [[[], "below"], [[under], "above"], [[under, over], "right"], [[under, over, right], "left"]] as const) {
      const { plate, box } = select([...around]);
      assert.equal(plate.side, side);
      assert.equal(plate.covers, undefined);
      for (const o of around) assert.ok(!overlaps(box, o.box), `${side} clears ${JSON.stringify(o.box)}`);
    }
  });

  test("takes a side with a label's gap before one that only misses what stands there, and that one before covering", () => {
    const near = { ...under, box: { ...under.box, y0: select([]).box.y1 + 1 } };
    assert.equal(select([near]).plate.side, "above");
    const { plate, box } = select([near, over, right, left]);
    assert.deepEqual([plate.side, plate.covers], ["below", undefined]);
    assert.ok(!overlaps(box, near.box));
  });

  test("keeps off a mark, a pill and a label on the map as it does a body, and its own token's marks", () => {
    for (const kind of ["mark", "pill", "map"] as const) assert.equal(select([{ ...under, kind }]).plate.side, "above", kind);
    // Its own HP bar hangs under the token, which a plate below stands clear of by a hair.
    const bar = block(400, 434, 440, 441.4, "mark", "sel");
    assert.equal(select([bar]).plate.side, "below");
    assert.equal(select([{ ...bar, box: { ...bar.box, y1: 443 } }]).plate.side, "above");
  });

  test("with no clear side lies below over what is there, inside the clear board, and later labels still keep off it", () => {
    const crowd = [under, over, right, left];
    const { plate } = select(crowd);
    assert.equal(plate.covers, true);
    assert.equal(plate.side, "below");
    const within = { x0: 300, y0: 200, x1: 445, y1: 460 };
    const { inputs } = board(40, [{ id: "pal", x: 9.5, y: 8, name: "Thorn", rank: 1 }]);
    const slid = select(crowd, undefined, within, inputs);
    assert.ok(holds(within, slid.box), JSON.stringify(slid.box));
    assert.ok(slid.box.x1 === within.x1 && slid.box.y1 === within.y1, "moved no further than it must");
    const pal = slid.placed.get("pal")!;
    assert.ok(pal.lines.length === 0 || !overlaps(pal.box, slid.box));
  });

  test("a side past the clear board is no side", () => {
    assert.equal(select([], undefined, { x0: 0, y0: 0, x1: 1000, y1: 460 }).plate.side, "above");
    assert.equal(select([], undefined, { x0: 0, y0: 380, x1: 1000, y1: 460 }).plate.side, "right");
  });

  test("holds its side through a zoom and a change of its HP, and leaves it once something stands there", () => {
    const first = select([under]);
    const again = select([], first.placed);
    assert.equal(again.plate.side, "above", "room below again does not flip it");
    assert.equal(select([over], first.placed).plate.side, "below");
    const covering = select([under, over, right, left]);
    assert.equal(select([], covering.placed).plate.covers, undefined, "nor does a plate go on covering");
    // One hair more than the gap is not yet clear room, or a pinch would throw a covering plate from side to side.
    const w = bounds(first.plate.box).x1 - bounds(first.plate.box).x0;
    const beside = (gap: number) => block(440 + 3 + w + gap, 400, 440 + 3 + w + gap + 40, 440);
    assert.equal(select([under, over, left, beside(3.5)], covering.placed).plate.covers, true);
    assert.equal(select([under, over, left, beside(3.5)]).plate.side, "right", "a plate just shown takes it");
    assert.equal(select([under, over, left, beside(40)], covering.placed).plate.side, "right");
  });

  test("a label placed after the plate has gone is laid out afresh", () => {
    const { inputs, obstacles } = board(40, [{ id: "sel", x: 10, y: 10, name: "Goblin Warrior", number: 2 }]);
    const { placed } = select([under]);
    assert.deepEqual(placeLabels(inputs, obstacles, measure, placed), placeLabels(inputs, obstacles, measure));
  });

  test("in random crowds covers something only where every side does, lies in the clear board, and no label covers it", () => {
    let covered = 0;
    for (let seed = 1; seed <= 1500; seed++) {
      const r = rng(seed);
      const cell = int(r, 12, 60);
      const specs: Spec[] = Array.from({ length: int(r, 1, 14) }, (_, i) => ({ id: `t${i}`, x: int(r, 0, 9), y: int(r, 0, 9), size: pick(r, [1, 1, 1, 2, 3]), name: pick(r, ["Goblin", "Kobold Scale Sorcerer", "Thorn", "Owlbear Matriarch of the Thornwood"]), rank: i % 3 }));
      const { inputs, obstacles } = board(cell, specs);
      for (let i = int(r, 0, 4); i > 0; i--) {
        const x0 = int(r, 0, 9 * cell);
        const y0 = int(r, 0, 9 * cell);
        obstacles.push({ box: { x0, y0, x1: x0 + int(r, 10, 160), y1: y0 + int(r, 10, 24) }, kind: pick(r, ["pill", "map", "mark"] as const) });
      }
      const sel = plated(inputs[0]!, chance(r, 0.5) ? "7/7" : null);
      const within = chance(r, 0.7) ? { x0: int(r, -60, 60), y0: int(r, -60, 60), x1: int(r, 6 * cell + 200, 10 * cell + 300), y1: int(r, 6 * cell + 100, 10 * cell + 200) } : undefined;
      const label = `seed ${seed}`;
      const placed = placeLabels([sel, ...inputs.slice(1)], obstacles, measure, undefined, within);
      const at = placed.get("t0")!;
      const box = bounds(at.box);
      const hits = obstacles.filter((o) => !(o.owner === "t0" && o.kind === "body") && overlaps(box, o.box));
      if (at.covers) covered++;
      else assert.deepEqual(hits, [], `${label}: covers without saying so`);
      if (within) assert.ok(box.x0 >= within.x0 - 1e-6 && box.x1 <= within.x1 + 1e-6 && box.y0 >= within.y0 - 1e-6 && box.y1 <= within.y1 + 1e-6, `${label}: leaves the clear board`);
      if (at.covers) {
        // The plate at each side, told from where it lies over its own token's.
        const w = at.box.x1 - at.box.x0;
        const h = at.box.y1 - at.box.y0;
        const b = sel.box;
        const cx = (b.x0 + b.x1) / 2;
        const cy = (b.y0 + b.y1) / 2;
        const g = sel.style.gapPx;
        const sides: Box[] = [
          { x0: cx - w / 2, y0: sel.belowY + 2, x1: cx + w / 2, y1: sel.belowY + 2 + h },
          { x0: cx - w / 2, y0: sel.aboveY - 2 - h, x1: cx + w / 2, y1: sel.aboveY - 2 },
          { x0: b.x1 + g, y0: cy - h / 2, x1: b.x1 + g + w, y1: cy + h / 2 },
          { x0: b.x0 - g - w, y0: cy - h / 2, x1: b.x0 - g, y1: cy + h / 2 },
        ].map(bounds);
        for (const side of sides) {
          const near = { x0: side.x0 - g, y0: side.y0 - g, x1: side.x1 + g, y1: side.y1 + g };
          const clear = (!within || holds(within, side)) && !obstacles.some((o) => o.owner !== "t0" && overlaps(near, o.box));
          assert.equal(clear, false, `${label}: a side was clear`);
        }
      }
      for (const [id, p] of placed) if (id !== "t0" && p.lines.length > 0) assert.ok(!overlaps(p.box, box), `${label}: ${id}'s label covers the plate`);
      // Laid out again on its own result, it stands still.
      assert.deepEqual(placeLabels([sel, ...inputs.slice(1)], obstacles, measure, placed, within).get("t0")!.box, at.box, `${label}: holds still`);
    }
    assert.ok(covered > 50 && covered < 1200, `${covered} crowds left no side clear`);
  });
});
