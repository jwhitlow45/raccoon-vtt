import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { tokenPattern } from "../../components/testing/tokenPattern.ts";
import { ON_BOARD, ON_BOARD_STYLE, theme } from "../../lib/theme.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { trackerTargetLook, TURN_FACE_PX, YourTurn } = await import("./InitiativeStrip.tsx");
const { columnRows, unfoldAsk } = await import("./FightAlerts.tsx");
const { drawnRowsKey } = await import("../../components/sheetFocus.ts");
const { rowsMoved } = await import("../../lib/pressAgain.ts");
const { deskDrawnIds } = await import("../rolls/DmDesk.tsx");
const { EDGE } = await import("../../canvas/barDock.ts");

/* Escape leaves a field for the nearest home around it, so a card that names none sends the focus from its bonus or its total to the map (ALERT-HOME). */
test("every card of the alerts column is its own focus home", () => {
  const framed = ["./ConcentrationCard.tsx", "./RechargeCard.tsx", "./SaveEndsCard.tsx", "../combat/DeathSaveCard.tsx", "../combat/RegenerationCard.tsx"];
  for (const file of ["./alertCard.tsx", "../combat/TurnCard.tsx", ...framed]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    // `<section ` on one line counts as well, so a frame drawn by hand beside the shared one is not missed.
    const cards = [...source.matchAll(/<section\b(?:(?!>\n)[\s\S])*?data-alert=(?:(?!>\n)[\s\S])*/g)];
    if (framed.includes(file)) assert.match(source, /<AlertCard\b/, `${file} draws its card with the shared frame`);
    else assert.ok(cards.length > 0, `no card in ${file}`);
    for (const [card] of cards) assert.match(card, /tabIndex=\{-1\}\s+data-focus-home=""/, file);
  }
  assert.match(readFileSync(new URL("../rolls/DmDesk.tsx", import.meta.url), "utf8"), /Roll request: \$\{title\}`\} tabIndex=\{-1\} data-focus-home=""/);
});

/*
 * "Your turn" flares as a cream pill under ink, the fixed `highlightFill`
 * in both schemes, and settles into the strip's turn text, `accentSoft`,
 * which is amber on a light page (docs/design/design-v1-light-theme.md 6.1).
 */
test("your turn's flare fills with the fixed cream and settles into the turn's text color", () => {
  const flare = renderToStaticMarkup(createElement(YourTurn, { notice: true, fontSize: 14 }));
  assert.match(flare, new RegExp(`--rvtt-notice-fill:${tokenPattern(theme.color.highlightFill)};`));
  assert.match(flare, new RegExp(`--rvtt-notice-ink:${tokenPattern(theme.color.ink)};`));
  assert.match(flare, new RegExp(`--rvtt-notice-settled:${tokenPattern(theme.color.accentSoft)};`));
  assert.match(flare, new RegExp(`background:${tokenPattern(theme.color.highlightFill)};color:${tokenPattern(theme.color.ink)}`));
  const settled = renderToStaticMarkup(createElement(YourTurn, { notice: false, fontSize: 14 }));
  assert.match(settled, new RegExp(`color:${tokenPattern(theme.color.accentSoft)}`));
  assert.doesNotMatch(settled, /background/);
});

/*
 * In the top bar's turn chip "Your turn" sits in one row with the acting
 * face, both painted while it flares, so they share a height
 * (measureAlignment's row-height check, which the 20 px pill beside the
 * 26 px face failed by 6 px for its 4 s). Under the name in the band,
 * nothing painted shares its row.
 */
test("the bar's inline your turn is as tall as the acting face, in its flare and after, and the band's keeps its own line", () => {
  for (const notice of [true, false]) {
    const inline = renderToStaticMarkup(createElement(YourTurn, { notice, fontSize: 13, inline: true }));
    assert.match(inline, new RegExp(`line-height:${TURN_FACE_PX}px`), `inline, notice ${notice}`);
    assert.match(renderToStaticMarkup(createElement(YourTurn, { notice, fontSize: 13 })), /line-height:20px/, `the band's, notice ${notice}`);
  }
  const strip = readFileSync(new URL("./InitiativeStrip.tsx", import.meta.url), "utf8");
  assert.ok(strip.includes("<Portrait entry={current} size={TURN_FACE_PX}"), "the chip draws the acting face at that size");
});

/*
 * The strip's tracker target covers its band or pill, and its ring falls
 * past the band's foot onto the map: the board's two-tone ring, the accent
 * resolved for dark on a dark halo (docs/design/design-v1-light-theme.md 6.4).
 */
test("the tracker target wears the board's two-tone ring, at either reach", () => {
  for (const reach of [0, 6]) {
    const look = trackerTargetLook(reach);
    for (const [name, value] of Object.entries(ON_BOARD)) assert.equal(look.attrs[name], value, name);
    for (const [name, value] of Object.entries(ON_BOARD_STYLE)) assert.equal((look.style as Record<string, unknown>)[name], value, name);
    assert.equal(look.attrs["data-rvtt-backdrop"], "");
    assert.equal(look.style.top, -reach);
  }
});

/*
 * A card the DM unfolds in the alerts column asks for the cards as the
 * summary row's tap would wherever the row would stand for them: the first
 * card, open, no longer fits whole above the tool's options. At 844 x 390
 * at 130% the opened Trip Wire card is 148 px in 139 px of room, and the
 * column folded into its row a frame after the tap (D-261106-391).
 */
test("an unfolded first card too tall for the room above the tool's options asks where the row's tap would, and one that fits asks nothing", () => {
  const asks: number[] = [];
  const base = { first: 148, toOptions: 139, waiting: true, folded: false, asked: false, forFootCard: false, forPane: false, where: (first: number) => (asks.push(first), "overlay" as const) };
  assert.equal(unfoldAsk(base), "overlay", "the 844 x 390 at 130% trip wire card");
  assert.deepEqual(asks, [148], "where the cards go is read from the open card's height");
  assert.equal(unfoldAsk({ ...base, where: () => "column" }), "column", "where the toolbar leaves room, the cards stand over the tool's options");
  assert.equal(unfoldAsk({ ...base, first: 139 - EDGE }), null, "a card that fits whole with the column's 8 px keeps the column as it is");
  assert.equal(unfoldAsk({ ...base, first: 139 - EDGE + 0.5 }), "overlay", "half a pixel short is short");
  assert.equal(unfoldAsk({ ...base, waiting: false }), null, "no row stands for cards with nothing waiting");
  for (const held of ["folded", "asked", "forFootCard", "forPane"] as const) assert.equal(unfoldAsk({ ...base, [held]: true }), null, `${held} already hides or shows the cards`);
  assert.equal(unfoldAsk({ ...base, first: 0, toOptions: 4 }), null, "a column with no drawn card asks nothing, however short its room");
  assert.equal(asks.length, 2, "only the asks that go ahead read where");
});

/*
 * The column's guard against a double tap reads from its rows which cards
 * moved, so they stand in the order drawn. A request's id sorts anywhere.
 */
test("of three roll cards in any order, closing one moves those under it, and closing the last moves none", () => {
  const drawn = (ids: string[]) => {
    const rolls = { drawnRows: JSON.parse(drawnRowsKey(deskDrawnIds({ traps: [], asks: [], cards: ids.map((id) => ({ id })), button: false }))) as string[] };
    return columnRows({ prompts: [], saves: [], regenerations: [], deathSaves: [], recharges: [], rolls, timeUp: null, notices: [], turn: false });
  };
  for (const order of ["abc", "acb", "bac", "bca", "cab", "cba"]) {
    const ids = [...order];
    for (const [i, closed] of ids.entries()) {
      const left = ids.filter((id) => id !== closed);
      assert.equal(rowsMoved(drawn(ids), drawn(left), true), i < 2, `${order} without ${closed}`);
    }
  }
});

test("whatever stands under a card that leaves the column has moved, the turn's card included", () => {
  const all = {
    prompts: [{ logId: "p" }],
    saves: [{ effect: { due: { id: "s" } } }],
    regenerations: [{ id: "g" }],
    deathSaves: [{ id: "d" }],
    recharges: [{ id: "c" }],
    rolls: { drawnRows: ["rolls:closeAll", "roll:r"] },
    timeUp: "timeUp:t",
    notices: [{ id: "n" }],
    turn: true,
  };
  const none = { prompts: [], saves: [], regenerations: [], deathSaves: [], recharges: [], rolls: null, timeUp: null, notices: [] };
  for (const [part, gone] of Object.entries(none)) {
    assert.equal(rowsMoved(columnRows(all), columnRows({ ...all, [part]: gone }), true), true, part);
    assert.equal(rowsMoved(columnRows({ ...all, [part]: gone }), columnRows(all), true), true, `${part} came`);
  }
  assert.equal(rowsMoved(columnRows(all), columnRows({ ...all, turn: false }), true), false, "the turn's card is the last");
  // The rolls stand over the notices, whose Dismiss comes up under a finger on Close.
  assert.equal(rowsMoved(columnRows({ ...none, notices: all.notices, rolls: all.rolls, turn: false }), columnRows({ ...none, notices: all.notices, turn: false }), true), true);
});
