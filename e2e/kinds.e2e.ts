import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium, type Locator } from "playwright-core";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { sweepContrast, sweepRing } from "./helpers/contrast.ts";
import { apart, PAINTED_ARGS, readPainted } from "./helpers/paint.ts";
import { box, consoleWatch, figure, hasFocus, kindsFile, letters, open, page, SCREENS, shots, vite, type Dom, type El, type Rect } from "./kindsPage.ts";

/**
 * How the controls by kind look and stand (client/components/kinds), on the
 * dev-only page that shows each in every state (kindsPage.ts). What they do
 * is kinds-taps.e2e.ts's.
 *
 * What only a browser can say of them: 44 px to tap, one size in every
 * state, words on one line and in the middle, the edges a row of actions
 * keeps to, the room between parts, the ring and the forced colors. The
 * colors by themselves are client/components/kinds/look.test.ts's.
 */

/**
 * The states of a kind that say the same words, so nothing about their box
 * may differ. The first one is what the others are held to.
 */
const SAME_BOX: Readonly<Record<string, readonly (readonly string[])[]>> = {
  Main: [["Live", "Hover", "Pressed", "Focus", "Off", "Off, and keeps the focus", "Its turn not yet"], ["Busy", "Rest, may be busy"]],
  Act: [["Live", "Hover", "Pressed", "Focus", "Off"], ["With an icon", "With an icon, busy"], ["Quiet", "Quiet, off", "Quiet, busy"]],
  Remove: [["Live", "Hover", "Pressed", "Focus", "Armed", "Off", "Busy"], ["Alone in a row", "Alone, busy", "Alone, armed"]],
  "Act, a line of a menu": [["Live", "Hover", "Pressed", "Focus", "Off", "Busy"]],
  "Remove, a line of a menu": [["Live", "Hover", "Pressed", "Focus", "Armed", "Off", "Busy"]],
  Leave: [["Live", "Hover", "Pressed", "Focus", "Off"]],
  Add: [["Live", "Hover", "Pressed", "Focus", "Off"]],
  Open: [["Live", "Hover", "Pressed", "Focus", "Open", "Off"], ["Dots of a row", "Dots, open"]],
  Go: [["Live", "Hover", "Pressed", "Focus", "You are here", "Off"]],
  "Choose one": [["Live", "Hover", "Pressed", "Focus", "Off"], ["May be empty, one picked", "May be empty, off"]],
  "Pick any": [["Off", "In, and off"], ["With a long name", "With a long name, in", "With a long name, goes out"]],
  "Turn on, in a bar": [
    ["Live", "Hover", "Pressed", "Focus", "On", "Off for now", "On, and off for now"],
    ["Who sees it", "Who sees it, only the DM"],
    ["Without two icons", "Without two icons, on", "Without two icons, off for now"],
    ["In a text's bar", "In a text's bar, on"],
  ],
  "Fill in": [["Live", "Hover", "Pressed", "Focus", "Off"]],
  Step: [["Live", "Hover", "Pressed", "Focus", "At its limit", "Off"]],
  "Open, a line": [["Live", "Hover", "Pressed", "Focus", "Open", "Off"]],
  "Go, a row": [["Live", "Hover", "Pressed", "Focus", "You are here", "Busy", "You are here, busy"]],
  "Turn on": [["Live", "Hover", "Pressed", "Focus"], ["On", "Busy"], ["Off for now", "On, and off for now"]],
  Type: [["Live", "Hover", "Pressed", "Focus"]],
};
/** How far a sign beside words may set the paint off the middle: its picture is centered with them, and holds up to 6 px of air on one side. */
const SIGN_AIR = 3;
/** Kinds that fill their column: their width is the column's, so only their height is theirs. */
const FILLS = new Set(["Open, a line", "Go, a row", "Turn on", "Type", "Act, a line of a menu", "Remove, a line of a menu"]);

/**
 * How far off the middle of its words a sign may be painted, in px on the
 * screen. The browser puts a sign and each line of letters on a whole row of
 * pixels, two to a px here, so each may stand 0.25 off where the layout has
 * it. The rest is for Linux, which also draws capitals a whole number of rows
 * high and so moves their middle: there the arrow beside a name with its
 * value under it stands 0.55 off at 200%, and 0.25 on a Mac.
 */
const ON_ONE_LINE = 0.625;

type Seen = {
  sample: string;
  state: string;
  kind: string;
  box: Rect;
  figure: Rect;
  /** All that is drawn in it: words and signs. */
  drawn: Rect | null;
  words: { text: string; lines: number; broken: string[] }[];
  /** Whether words of it lie over a sign of it. */
  covered: boolean;
  /** Whether it sets what it holds in its middle. */
  centered: boolean;
};

/** Every control on the page that stands for a kind, as drawn. */
function readKinds(): Seen[] {
  const dom = globalThis as unknown as Dom;
  const plain = (r: Rect): Rect => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height });
  const seen: Seen[] = [];
  for (const el of dom.document.querySelectorAll("[data-sample] figure [data-kind]")) {
    const kind = el.dataset.kind!;
    // Nor what a shut part keeps, which is not drawn.
    if (kind === "goLink" || el.getBoundingClientRect().width === 0) continue;
    const figure = el.closest("figure")!;
    const visible = (x: El) => dom.getComputedStyle(x).visibility !== "hidden";
    const words: Seen["words"] = [];
    const rects: Rect[] = [];
    for (const w of el.querySelectorAll("[data-words]")) {
      if (!visible(w) || !w.firstChild) continue;
      const text = w.textContent ?? "";
      const range = dom.document.createRange();
      const linesOf = (from: number, to: number) => {
        range.setStart(w.firstChild, from);
        range.setEnd(w.firstChild, to);
        return [...range.getClientRects()].filter((r) => r.width > 0);
      };
      const all = linesOf(0, (w.firstChild.textContent ?? "").length);
      // Letters past the dots of a name that is cut short are not drawn.
      const cut = dom.getComputedStyle(w).textOverflow === "ellipsis" ? w.getBoundingClientRect() : null;
      rects.push(...all.map((r) => (cut ? { ...plain(r), right: Math.min(r.right, cut.right), width: Math.min(r.right, cut.right) - r.left } : plain(r))));
      const broken = [...text.matchAll(/\S+/g)].filter((m) => new Set(linesOf(m.index, m.index + m[0].length).map((r) => Math.round(r.top))).size > 1).map((m) => m[0]);
      words.push({ text, lines: new Set(all.map((r) => Math.round(r.top))).size, broken });
    }
    const letters = rects.length;
    // What a sign paints, since its picture's box is wider, and an arrow that ends a line stands past the edge by that.
    for (const sign of el.querySelectorAll("svg, [data-knob]")) {
      if (!visible(sign)) continue;
      if (sign.dataset.knob !== undefined) rects.push(plain(sign.closest("span[aria-hidden]")!.getBoundingClientRect()));
      else for (const line of sign.querySelectorAll("*")) if (line.getBoundingClientRect().width > 0) rects.push(plain(line.getBoundingClientRect()));
    }
    const covered = rects.slice(0, letters).some((w) => rects.slice(letters).some((s) => Math.min(w.right, s.right) - Math.max(w.left, s.left) > 1 && Math.min(w.bottom, s.bottom) - Math.max(w.top, s.top) > 1));
    const left = Math.min(...rects.map((r) => r.left));
    const right = Math.max(...rects.map((r) => r.right));
    const top = Math.min(...rects.map((r) => r.top));
    const bottom = Math.max(...rects.map((r) => r.bottom));
    seen.push({
      sample: el.closest("[data-sample]")!.dataset.sample!,
      state: figure.dataset.state!,
      kind,
      box: plain(el.getBoundingClientRect()),
      figure: plain(figure.getBoundingClientRect()),
      drawn: rects.length ? { left, right, top, bottom, width: right - left, height: bottom - top } : null,
      words,
      covered,
      centered: dom.getComputedStyle(el).justifyContent === "center",
    });
  }
  return seen;
}

/** The kinds whose words are a name or a line of the page, which may take a second line. */
const NAMED = new Set(["goRow", "goLine", "openLine", "turnOn"]);
const at = (s: Seen) => `${s.sample}, ${s.state} (${s.words.map((w) => w.text).join(" ") || s.kind})`;

kindsFile("the controls by kind, how they look and stand", () => {
  test("1. every control has 44 px to tap, one size in every state, and its words whole, in the middle and inside it", async () => {
    const wrong: string[] = [];
    // A turning spinner's box grows and shrinks.
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const { width, scale } of SCREENS) {
      await open(width, scale);
      const screen = `${width} px at ${scale * 100}%`;
      const all = await page.evaluate(readKinds);
      assert.ok(all.length > 150, `the page shows its controls: ${all.length}`);
      for (const s of all) {
        if (s.box.height < 43.99 || s.box.width < 43.99) wrong.push(`${screen}: ${at(s)} has ${s.box.width.toFixed(1)} x ${s.box.height.toFixed(1)} px to tap`);
        if (s.box.right > s.figure.right + 1 || s.box.left < s.figure.left - 1) wrong.push(`${screen}: ${at(s)} runs past its column`);
        if (s.drawn && (s.drawn.right > s.box.right + 1 || s.drawn.left < s.box.left - 1 || s.drawn.bottom > s.box.bottom + 1 || s.drawn.top < s.box.top - 1)) wrong.push(`${screen}: ${at(s)} draws outside its box`);
        if (s.covered) wrong.push(`${screen}: ${at(s)} has words over a sign of its own`);
        // One line's letters. Two lines of two sizes are judged by what is painted, by measureAlignment below.
        if (s.drawn && s.words.length === 1 && s.words[0]!.lines === 1 && Math.abs((s.drawn.top + s.drawn.bottom - s.box.top - s.box.bottom) / 2) > 1 * scale) wrong.push(`${screen}: ${at(s)} stands ${((s.drawn.top + s.drawn.bottom - s.box.top - s.box.bottom) / 2).toFixed(1)} px off the middle, up and down`);
        // A sign holds air of its own.
        if (s.centered && s.drawn && s.words.length === 1 && s.words[0]!.lines === 1 && Math.abs((s.drawn.left + s.drawn.right - s.box.left - s.box.right) / 2) > SIGN_AIR * scale) wrong.push(`${screen}: ${at(s)} stands ${((s.drawn.left + s.drawn.right - s.box.left - s.box.right) / 2).toFixed(1)} px off the middle, side to side`);
        for (const w of s.words) {
          if (scale === 1 && w.lines > 1 && !NAMED.has(s.kind) && !["With a long name", "With a picture and a second line"].includes(s.state)) wrong.push(`${screen}: ${at(s)} takes ${w.lines} lines`);
          // A word longer than the line it has must break, and only that. At 200% a 320 px phone leaves a control with two signs room for 7 letters, and one with a 40 px picture as well next to none. One with a 26 px picture has 9 on the wider phone.
          const pictured = s.state === "A picture, a bin and dots" || s.state === "With a picture and a second line";
          const letters = scale !== 2 ? 10 : width === 320 ? (pictured ? 0 : 7) : pictured ? 9 : 10;
          for (const word of w.broken) if (word.length <= letters) wrong.push(`${screen}: ${at(s)} breaks "${word}"`);
        }
      }
      for (const [sample, groups] of Object.entries(SAME_BOX)) {
        for (const group of groups) {
          const boxes = group.map((state) => all.filter((s) => s.sample === sample && s.state === state).map((s) => s.box));
          boxes.forEach((mine, i) => {
            if (mine.length === 0 || mine.length !== boxes[0]!.length) wrong.push(`${screen}: ${sample}, ${group[i]} has ${mine.length} controls, not ${boxes[0]!.length}`);
            mine.forEach((b, k) => {
              const first = boxes[0]![k];
              if (!first) return;
              if (Math.abs(b.height - first.height) > 0.5 || (!FILLS.has(sample) && Math.abs(b.width - first.width) > 0.5)) wrong.push(`${screen}: ${sample}, ${group[i]} is ${b.width.toFixed(1)} x ${b.height.toFixed(1)}, and ${group[0]} ${first.width.toFixed(1)} x ${first.height.toFixed(1)}`);
            });
          });
        }
      }
      const { scroll, client } = await page.evaluate(() => {
        const root = (globalThis as unknown as Dom).document.documentElement;
        return { scroll: root.scrollWidth, client: root.clientWidth };
      });
      if (scroll > client) wrong.push(`${screen}: the page scrolls sideways by ${scroll - client} px`);
      const found = await measureAlignment(page.locator("[data-kinds] figure > div:first-child, [data-row], [data-layout]"));
      // Tabs that don't fit at a large interface size take a second line, whatever is left for it. How words and signs stand to each other test 1b judges more closely, so here a pixel of the control's own is enough.
      wrong.push(...alignmentLines(found.filter((f) => !(scale > 1 && f.check === "wrap-orphan" && f.role === "div[tablist]") && !((f.check === "row" || f.check === "center") && Math.abs(f.offset) <= scale)), screen));
      if (scale === 1) await shots.take(page, `kinds-${width}`);
    }
    await page.emulateMedia({ reducedMotion: null });
    assert.deepEqual(wrong, []);
    assert.deepEqual(consoleWatch.errors, []);
  });

  /**
   * What the eye sees, which test 1 can't: it knows a word by its line's box,
   * whose room over and under the letters is not even, and judges words and
   * signs only as one.
   */
  test("1b. words, icon, check, switch and spinner of every control stand on one line, by the middle of the capitals as painted, with as much room over them as under", async () => {
    const wrong: string[] = [];
    const sharp = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1", args: [...PAINTED_ARGS] });
    try {
      const context = await sharp.newContext({ viewport: null, reducedMotion: "reduce" });
      const mine = await context.newPage();
      const phone = await context.newCDPSession(mine);
      // A scale factor of 0 leaves the browser's own.
      await phone.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 900, deviceScaleFactor: 0, mobile: false });
      for (const theme of ["dark", "light"]) {
        for (const scale of [1, 1.3, 2]) {
          await mine.goto(`${vite.origin}/dev/kit?page=kinds&scale=${scale}&theme=${theme}`);
          await mine.locator("[data-kinds]").waitFor();
          await mine.evaluate(() => (globalThis as unknown as { document: { fonts: { ready: Promise<unknown> } } }).document.fonts.ready.then(() => undefined));
          const all = await readPainted(mine, "[data-sample] figure");
          for (const c of all) if (c.unread.length) wrong.push(`${theme} at ${scale * 100}%: ${c.name}: no ink found for its ${c.unread.join(" and ")}`);
          const read = all.filter((c) => c.words !== null);
          assert.ok(all.length > 240 && read.filter((c) => c.signs.length).length > 100, `the page shows its controls: ${all.length}, ${read.length} with words`);
          for (const c of read) {
            const where = `${theme} at ${scale * 100}%: ${c.name}`;
            // The one whose switch goes under its words, where the longest word leaves it no room.
            if (scale > 1 && c.name.startsWith("Turn on, With a long word")) {
              if (c.signs.some((sign) => sign.middle < c.words! + c.under / 2)) wrong.push(`${where}: its switch is not under its words`);
              continue;
            }
            if (Math.abs(c.over - c.under) > 1) wrong.push(`${where} has ${c.over.toFixed(2)} px over its words and ${c.under.toFixed(2)} under`);
            for (const sign of c.signs) if (Math.abs(sign.middle - c.words!) > ON_ONE_LINE) wrong.push(`${where}: its ${sign.name} stands ${(sign.middle - c.words!).toFixed(2)} px under the middle of its words`);
          }
        }
      }
    } finally {
      await sharp.close();
    }
    assert.deepEqual(wrong, []);
  });

  test("1c. a name's accents and tails are drawn whole, also in a pill, which cuts a long name short", async () => {
    const pill = figure("Pick any", "With accents and tails").getByRole("button");
    const words = pill.locator("[data-words]");
    for (const scale of [1, 1.3, 2]) {
      await open(390, scale);
      const cut = await pill.screenshot();
      await words.evaluate((el) => {
        (el as unknown as { style: { overflow: string } }).style.overflow = "visible";
      });
      // The edge of a letter is blended anew without the cut, and on some processors comes out a few levels off. A letter that loses a line of pixels is off by far more.
      const levels = await apart(cut, await pill.screenshot());
      assert.ok(levels <= 16, `at ${scale * 100}%: ${levels} of 255 levels apart`);
    }
  });

  test("2. a row of actions keeps to its edges, 16 px between letters and the box beside them", async () => {
    await open(1280);
    const wrong: string[] = [];
    const near = (what: string, is: number, want: number) => {
      if (Math.abs(is - want) > 1) wrong.push(`${what}: ${is.toFixed(1)}, not ${want.toFixed(1)}`);
    };
    for (const stand of ["over", "in"] as const) {
      for (const width of [340, 450, 560]) {
        const column = width <= 480;
        const row = (name: string) => page.locator(`[data-rows="${stand}"][data-width="${width}"] [data-row="${name}"]`);
        const where = `${stand}, ${width}`;
        // A page's own row leans right too in a column up to 480 px.
        const right = stand === "over" || column;
        const edges = await box(row("Two"));
        const end = edges.x + edges.width;
        const main = await box(row("Two").getByRole("button", { name: "Send" }));
        const cancel = await letters(row("Two").getByRole("button", { name: "Cancel" }));
        if (right) {
          near(`${where}: the main ends the row`, main.x + main.width, end);
          near(`${where}: letters to the main`, main.x - cancel.right, 16);
          if (column) near(`${where}: letters start the row`, cancel.left, edges.x);
        } else {
          near(`${where}: the main starts the row`, main.x, edges.x);
          near(`${where}: the main to letters`, cancel.left - main.x - main.width, 16);
        }
        if (!column) near(`${where}: the main is as wide as its words, and no sliver`, main.width, 96);
        const alone = await box(row("Alone").getByRole("button"));
        near(`${where}: alone`, alone.width, column ? width : 96);
        const done = await letters(row("Only a way out").getByRole("button"));
        near(`${where}: a way out alone`, right ? done.right : done.left, right ? end : edges.x);
        const quiet = await letters(row("A value and what helps it").getByRole("button", { name: "Mark dead" }));
        near(`${where}: words with no box end the line of their value`, quiet.right, end);
        const bin = row("A number and a bin").getByRole("button", { name: "Take out Goblin" });
        const step = await box(row("A number and a bin").getByRole("group", { name: "How many" }));
        near(`${where}: a bin stands clear of a number`, (await box(bin)).x - step.x - step.width, 16);
        near(`${where}: a bin's sign ends its line`, (await box(bin.locator("svg"))).x + (await box(bin.locator("svg"))).width, end);
        const quietly = async (name: string) => box(row("A bin beside words without a box").getByRole("button", { name }));
        const [add, after, before, go] = [await quietly("Note"), await quietly("Delete the list"), await quietly("Delete the entry"), await quietly("Journal")];
        near(`${where}: a bin stands clear of words before it`, after.x - add.x - add.width, 16);
        near(`${where}: and words after it of the bin`, go.x - before.x - before.width, 16);
        for (const name of ["A remove beside an act", "A remove alone in a line", "A remove alone in a part", "Asks in a step", "Asks over the page"]) {
          const alone = await box(row(name).getByRole("button").last());
          near(`${where}: ${name}: at the right end`, alone.x + alone.width, end);
          assert.ok(alone.width < 200, `${where}: ${name}: as wide as its words`);
        }
        near(`${where}: one that shares its row stays where the row has it`, (await box(row("Two removes in one row").getByRole("button").first())).x, edges.x);
        near(`${where}: what stays starts the row`, (await box(row("A remove beside an act").getByRole("button", { name: "Keep them" }))).x, edges.x);
        const deed = row("A question").getByRole("button", { name: "Delete the scene" });
        assert.ok((await box(deed)).width < 200, "a deed is as wide as its words");
        // Every control of a row is in the middle of it.
        for (const name of ["Two", "With an act", "A remove beside an act"]) {
          const middles = await row(name).getByRole("button").evaluateAll((els) => els.map((el) => { const r = (el as unknown as El).getBoundingClientRect(); return (r.top + r.bottom) / 2; }));
          assert.ok(Math.max(...middles) - Math.min(...middles) <= 1, `${where}: ${name} stands on one line`);
        }
      }
    }
    assert.deepEqual(wrong, []);
  });

  test("2b. boxes of one group stand in a row where they fit, else under each other at the widest one's width, but for a Remove", async () => {
    await open(1280);
    const wrong: string[] = [];
    const same = (what: string, is: number, want: number) => {
      if (Math.abs(is - want) > 0.5) wrong.push(`${what}: ${is.toFixed(1)}, not ${want.toFixed(1)}`);
    };
    const buttons = async (stand: string, width: number, name: string) => {
      const row = page.locator(`[data-rows="${stand}"][data-width="${width}"] [data-row="${name}"]`);
      const all: { name: string; x: number; y: number; width: number; height: number }[] = [];
      for (const b of await row.getByRole("button").all()) all.push({ name: (await b.textContent()) ?? "", ...(await box(b)) });
      return { row: await box(row), all, named: (n: string) => all.find((b) => b.name.startsWith(n))! };
    };
    for (const stand of ["over", "in"]) {
      const wide = await buttons(stand, 560, "A group");
      const narrow = await buttons(stand, 340, "A group");
      const widest = Math.max(...wide.all.map((b) => b.width));
      same(`${stand}: in a row`, wide.all[1]!.y, wide.all[0]!.y);
      assert.ok(wide.all[0]!.width < widest - 1, "each as wide as its words");
      same(`${stand}: 8 px apart, up and down`, narrow.all[1]!.y - narrow.all[0]!.y - narrow.all[0]!.height, 8);
      for (const b of narrow.all) {
        same(`${stand}: ${b.name} is as wide as the widest`, b.width, widest);
        same(`${stand}: ${b.name} starts the line`, b.x, narrow.row.x);
      }

      const room = await buttons(stand, 560, "A group beside a main");
      const none = await buttons(stand, 340, "A group beside a main");
      same(`${stand}: three in a row`, room.named("Copy link").y, room.named("Preview").y);
      same(`${stand}: Duplicate is as wide as Preview for everyone`, none.named("Duplicate").width, room.named("Preview").width);
      const red = await buttons(stand, 340, "A group with a remove");
      same(`${stand}: a Remove is as wide as its words`, red.named("Delete").width, (await buttons(stand, 560, "A group with a remove")).named("Delete").width);
      for (const b of [none.named("Preview"), none.named("Duplicate"), red.named("Delete")]) same(`${stand}: ${b.name} ends the line`, b.x + b.width, none.row.x + none.row.width);
    }
    // Room for the group's column and the main side by side is no reason to put them there. The way out then has the edge of its line.
    await open(390);
    for (const stand of ["over", "in"]) {
      const { row, named } = await buttons(stand, 560, "A group beside a main");
      const [last, first] = [named("Copy link"), named("Send")];
      same(`${stand} at 390 px: the group and the main have their own lines`, first.y - last.y - last.height, 8);
      const cancel = await letters(page.locator(`[data-rows="${stand}"][data-width="560"] [data-row="A group beside a main"]`).getByRole("button", { name: "Cancel" }));
      if (Math.abs(cancel.left - row.x) > 1) wrong.push(`${stand} at 390 px: Cancel's letters stand off the edge`);
    }
    // At 200% on the narrowest phone every control has a line of its own, where the main fills the column.
    await open(320, 2);
    const { all, named } = await buttons("over", 340, "A group beside a main");
    same("at 200%, Preview for everyone and the main", named("Preview").width, named("Send").width);
    same("at 200%, Duplicate and the main", named("Duplicate").width, named("Send").width);
    assert.ok((await buttons("over", 340, "A group with a remove")).named("Delete").width < named("Send").width - 1, "a Remove is never a broad one");
    for (const [i, b] of all.entries()) if (i > 0 && b.y < all[i - 1]!.y + all[i - 1]!.height) wrong.push(`${b.name} has no line of its own at 200%`);
    assert.deepEqual(wrong, []);
  });

  test("2c. a row of actions gives a popover the width all of it takes on one line, and no height it has no use for", async () => {
    const wrong: string[] = [];
    for (const { width, turnedTo, state, oneLine } of [
      { width: 1280, turnedTo: undefined, state: "A popover with a row of actions", oneLine: true },
      { width: 390, turnedTo: undefined, state: "A popover with a row of actions", oneLine: true },
      { width: 1280, turnedTo: undefined, state: "A popover with more than fits a phone", oneLine: true },
      // A phone turned on its side with the popover open, which is placed anew.
      { width: 390, turnedTo: 844, state: "A popover with more than fits a phone", oneLine: true },
      { width: 390, turnedTo: undefined, state: "A popover with more than fits a phone", oneLine: false },
    ]) {
      await open(width);
      const anchor = figure("Open", state).locator('[data-kind="open"]');
      await anchor.click();
      const popover = figure("Open", state).getByRole("dialog");
      if (turnedTo) {
        // The click brought its button into view, and that scroll is told a frame later. Told after the turn, it would close the popover, as one that takes the button out of view does.
        await page.waitForTimeout(100);
        await page.setViewportSize({ width: turnedTo, height: 390 });
        await page.waitForTimeout(200);
      }
      const [outer, ...buttons] = [await box(popover), ...(await Promise.all((await popover.getByRole("button").all()).map(box)))];
      const where = `${width} px${turnedTo ? ` turned to ${turnedTo}` : ""}, ${state}`;
      const lines = new Set(buttons.map((b) => Math.round(b.y + b.height / 2))).size;
      if (lines === 1 !== oneLine) wrong.push(`${where}: ${lines} lines`);
      for (const b of buttons) if (b.height > 45) wrong.push(`${where}: a button's words wrap, ${b.width.toFixed(0)} x ${b.height.toFixed(0)} px`);
      if (outer.x + outer.width > (turnedTo ?? width)) wrong.push(`${where}: runs past the screen`);
      const [left, right] = [Math.min(...buttons.map((b) => b.x)), Math.max(...buttons.map((b) => b.x + b.width))];
      if (left < outer.x || Math.abs(outer.x + outer.width - right - 13) > 1) wrong.push(`${where}: the row ends ${(outer.x + outer.width - right).toFixed(1)} px from the popover's edge, not 13`);
      const under = outer.y + outer.height - Math.max(...buttons.map((b) => b.y + b.height));
      if (Math.abs(under - 13) > 1) wrong.push(`${where}: ${under.toFixed(1)} px under the row, not 13`);
      await page.keyboard.press("Escape");
      await popover.waitFor({ state: "detached" });
      assert.equal(await anchor.getAttribute("aria-haspopup"), "dialog");
    }
    assert.deepEqual(wrong, []);
    assert.deepEqual(consoleWatch.errors, []);
  });

  test("2d. choices that fill a column share one line as long as their words fit it, and never break a word or leave one line short", async () => {
    const wrong: string[] = [];
    for (const { width, scale } of SCREENS) {
      await open(width, scale);
      // The layouts are as wide as the side panel.
      const groups = await page.locator('[data-sample="Choose one, a column"] [role="radiogroup"]:has(.rvtt-choice), [data-layout] [role="radiogroup"]:has(.rvtt-choice)').evaluateAll((els) =>
        (els as unknown as El[]).map((el) => {
          const range = (globalThis as unknown as Dom).document.createRange();
          const choices = [...el.querySelectorAll(".rvtt-choice")].map((choice) => {
            const words = [...choice.querySelectorAll("[data-words]")][0]!.firstChild!;
            range.setStart(words, 0);
            range.setEnd(words, (words.textContent ?? "").length);
            const lines = [...range.getClientRects()].filter((r) => r.width > 0);
            return { top: Math.round(choice.getBoundingClientRect().top), words: lines.reduce((sum, r) => sum + r.width, 0), lines: lines.length };
          });
          return { label: el.getAttribute("aria-label"), width: el.getBoundingClientRect().width, choices };
        }),
      );
      assert.ok(groups.length > 5, `${groups.length} groups`);
      for (const { label, width: room, choices } of groups) {
        const where = `${width} px at ${scale * 100}%: ${label} in ${room.toFixed(0)} px`;
        const perLine = [...new Set(choices.map((c) => c.top))].map((top) => choices.filter((c) => c.top === top).length);
        // Each choice has the width of the widest, 26 px of sides and edges with it.
        const needs = choices.length * Math.max(44 * scale, Math.max(...choices.map((c) => c.words)) + 26 * scale);
        if (choices.some((c) => c.lines > 1)) wrong.push(`${where}: words take a second line`);
        if (new Set(perLine).size > 1) wrong.push(`${where}: ${perLine.join(" over ")}`);
        // The widths of letters are kept as a list, on the safe side by up to a tenth.
        if (needs * 1.1 <= room && perLine.length > 1) wrong.push(`${where}: ${perLine.length} lines, though all need ${needs.toFixed(0)} px`);
      }
    }
    assert.deepEqual(wrong, []);
  });

  test("3. the solid look moves from Save to the step after it, Save turns to Saved and Place gets its eye, and neither button moves or changes size", async () => {
    for (const [width, inRow] of [[1280, 560], [1280, 340], [320, 340]] as const) {
      await open(width);
      const row = page.locator(`[data-rows="over"][data-width="${inRow}"] [data-row="Two steps"]`);
      const save = row.getByRole("button", { name: /^Saved?$/ });
      const place = row.getByRole("button", { name: "Place on the map" });
      const signs = () => place.locator("svg").evaluateAll((els) => els.filter((el) => (globalThis as unknown as Dom).getComputedStyle(el as unknown as El).visibility !== "hidden").length);
      const before = [await box(save), await box(place)];
      assert.equal(await signs(), 0);
      await save.click();
      assert.equal(await save.textContent().then((t) => t?.startsWith("Saved")), true);
      assert.equal(await signs(), 1);
      assert.equal(await save.getAttribute("aria-disabled"), "true");
      assert.equal(await hasFocus(save), true, "off, it keeps the focus it had");
      await page.keyboard.press("Enter");
      assert.equal(await signs(), 1, "and does nothing");
      assert.deepEqual([await box(save), await box(place)], before);
    }
  });

  test("4. sections stand 24 px apart, groups 16 and what belongs together 8, and a foot stays only while 200 px are left over it", async () => {
    await open(1280);
    const layout = page.locator('[data-layout="420"]');
    const rows = layout.locator('[aria-label="Notes of this scene"]');
    const [altar, bell, add] = [await box(rows.getByRole("button", { name: "The altar" })), await box(rows.getByRole("button", { name: "The bell" })), await box(rows.getByRole("button", { name: "Add a note" }))];
    assert.equal(bell.y - altar.y - altar.height, 8);
    const plus = await rows.getByRole("button", { name: "Add a note" }).locator("svg path").first().evaluate((el) => (el as unknown as El).getBoundingClientRect().left);
    assert.ok(Math.abs(plus - altar.x) <= 1.5, `the plus starts on the rows' edge: ${plus} and ${altar.x}`);
    assert.ok(add.y >= bell.y + bell.height, "the Add's tap area ends where the row over it starts");
    const tools = await box(layout.locator('[aria-label="Tools"]'));
    assert.equal(tools.y - add.y - add.height, 16);
    const [first, second] = [await box(layout.getByRole("radiogroup", { name: "Grid" })), await box(layout.getByRole("heading", { name: "Notes" }))];
    assert.equal(second.y - first.y - first.height, 24);
    for (const [height, stays] of [[420, true], [240, false]] as const) {
      const panel = page.locator(`[data-layout="${height}"]`);
      const inside = await box(panel);
      const send = await box(panel.getByRole("button", { name: "Send" }));
      assert.equal(send.y + send.height <= inside.y + inside.height, stays, `${height} px high`);
      await panel.getByRole("button", { name: "Send" }).scrollIntoViewIfNeeded();
    }
  });

  test("4a. parts that fold stand on each other with a line between, their groups 16 px apart, and one that keeps what it holds has it again", async () => {
    await open(390);
    const folds = figure("Open, a line", "Two parts that fold");
    const [first, second] = [folds.getByRole("button", { name: "Table display" }), folds.getByRole("button", { name: "Player link" })];
    const gap = async () => (await box(second)).y - (await box(first)).y - (await box(first)).height;
    assert.equal(await gap(), 1, "the line alone, while both are shut");
    assert.equal(await first.getAttribute("aria-controls"), null, "what is shut points at nothing");
    await first.tap();
    const [turn, field] = [await box(folds.getByRole("switch")), await box(folds.getByRole("textbox"))];
    const label = await box(folds.getByText("Name of the screen"));
    assert.equal(turn.y - (await box(first)).y - (await box(first)).height, 4, "the first control under the header, which taps too");
    assert.equal(label.y - turn.y - turn.height, 16);
    assert.equal((await box(second)).y - field.y - field.height, 17, "16 px and the line");
    assert.equal(await page.locator(`[id="${await first.getAttribute("aria-controls")}"]`).count(), 1);

    const empty = figure("Open, a line", "With an empty list");
    const [title, add] = [await box(empty.getByRole("button", { name: "Notes" })), await box(empty.getByRole("button", { name: "Note", exact: true }))];
    assert.equal(add.y - title.y - title.height, 4, "an Add alone in it too");

    await second.tap();
    const kept = folds.getByRole("textbox", { name: "Words with it" });
    await kept.fill("See you there");
    await second.tap();
    assert.equal(await kept.count(), 0, "a shut part is hidden from everybody");
    await second.tap();
    assert.equal(await kept.inputValue(), "See you there");
    await kept.focus();
    await first.evaluate((el) => (el as unknown as { click(): void }).click());
    assert.equal(await folds.getByRole("switch").count(), 0);
    assert.ok(await hasFocus(first), "a tap that moves no focus by itself still takes it from the field, which saves by that");
    assert.deepEqual(consoleWatch.errors, []);
  });

  test("8c. a row's bin stands 16 px clear of its neighbors, and its controls leave the name itself 120 px or go under it", async () => {
    const wrong: string[] = [];
    for (const { width, scale } of SCREENS) {
      await open(width, scale);
      for (const state of ["Two more beside it", "A picture, a bin and dots"]) {
        const row = figure("Go, a row", state);
        const [fill, bin, dots] = [await box(row.locator('[data-kind="goRow"]')), await box(row.getByRole("button", { name: /^Delete/ })), await box(row.getByRole("button", { name: /^More/ }))];
        const where = `${width} px at ${scale * 100}%, ${state}`;
        const near = (what: string, is: number, want: number) => {
          if (Math.abs(is - want) > 1) wrong.push(`${where}: ${what} ${is.toFixed(1)}, not ${want.toFixed(1)}`);
        };
        near("from the bin to the dots", dots.x - bin.x - bin.width, 16 * scale);
        const under = bin.y >= fill.y + fill.height;
        if (!under) near("from the row to the bin", bin.x - fill.x - fill.width, 16 * scale);
        const name = await row.locator('[data-kind="goRow"] span:has(> [data-words])').first().evaluate((el) => (el as unknown as El).getBoundingClientRect().width);
        if (!under && name < 120 * scale - 0.5) wrong.push(`${where}: the name has ${name.toFixed(1)} px`);
        const column = await box(row);
        if (under && fill.width + bin.width + dots.width + 32 * scale + (120 * scale - name) <= column.width - 1) wrong.push(`${where}: the controls had room beside the row`);
        if (fill.x + fill.width > column.x + column.width + 1) wrong.push(`${where}: the row runs past its column`);
      }
    }
    assert.deepEqual(wrong, []);
  });

  test("11. every kind shows its ring to the keyboard at 3:1, and all of it reads, in both themes", async () => {
    const wrong: string[] = [];
    for (const theme of ["dark", "light"] as const) {
      await open(1280, 1, `&theme=${theme}`);
      await page.keyboard.press("Tab");
      for (const { sample, control } of [
        { sample: "Main", control: "button" },
        { sample: "Act", control: "button" },
        { sample: "Remove", control: "button" },
        { sample: "Leave", control: "button" },
        { sample: "Add", control: "button" },
        { sample: "Open", control: "button" },
        { sample: "Open, a line", control: "button" },
        { sample: "Go", control: "button" },
        { sample: "Go, a row", control: "button" },
        { sample: "Switch view", control: '[role="tab"][tabindex="0"]' },
        { sample: "Pick any", control: "button" },
        { sample: "Turn on", control: "button" },
        { sample: "Turn on, in a bar", control: "button" },
        { sample: "Type", control: "input" },
        { sample: "Fill in", control: "button" },
        { sample: "Step", control: "button" },
      ]) {
        await figure(sample, "Live").locator(control).first().focus();
        const ring = await sweepRing(page, `${theme}, ${sample}`);
        if (!ring.measured.some((m) => m.kind === "ring")) wrong.push(`${theme}, ${sample}: draws no ring`);
        wrong.push(...ring.failures);
      }
      // The radio itself is unseen, so its choice draws the ring.
      await figure("Choose one", "Live").getByRole("radio", { name: "Dark" }).focus();
      const choice = await figure("Choose one", "Live").locator(".rvtt-choice").first().evaluate((el) => {
        const s = (globalThis as unknown as Dom).getComputedStyle(el as unknown as El);
        return `${s.outlineStyle} ${s.outlineWidth}`;
      });
      if (choice !== "solid 2px") wrong.push(`${theme}, Choose one: its ring is ${choice}`);
      wrong.push(...(await sweepContrast(page.locator("[data-kinds]"), theme)).failures);
      await shots.take(page, `kinds-${theme}`);
    }
    assert.deepEqual(wrong, []);
  });

  test("11a. the contrast sweep holds a switch to the edge its kind has: a box to its own, words to the small switch after them, a patch to none until it is on, and fails one whose edge is gone", async () => {
    const bare = (l: Locator) =>
      l.evaluate((el) => {
        (el as unknown as { style: { borderColor: string } }).style.borderColor = "transparent";
      });
    for (const theme of ["dark", "light"] as const) {
      await open(1280, 1, `&theme=${theme}`);
      for (const { state, edged } of [
        { state: "Live", edged: "itself" },
        { state: "Without two icons", edged: "its small switch" },
        { state: "Without two icons, on", edged: "its small switch" },
        { state: "Beside a pick that may be empty", edged: "nothing" },
        { state: "The same, on", edged: "itself" },
      ] as const) {
        const at = `${theme}, ${state}`;
        const control = figure("Turn on, in a bar", state).getByRole("switch");
        await control.scrollIntoViewIfNeeded();
        const outlines = async () => {
          const sweep = await sweepContrast(control, at);
          return { read: sweep.measured.filter((m) => m.kind === "outline").length, patches: sweep.excluded["a patch without an edge"] ?? 0, failures: sweep.failures };
        };
        assert.deepEqual(await outlines(), { read: edged === "nothing" ? 0 : 1, patches: edged === "nothing" ? 1 : 0, failures: [] }, at);
        if (edged === "nothing") continue;
        await bare(edged === "itself" ? control : control.locator("[data-knob]").locator("xpath=.."));
        const { failures } = await outlines();
        assert.equal(failures.length, 1, `${at}, its edge gone: ${failures.join(" | ")}`);
        assert.match(failures[0]!, /: outline <button>/, at);
      }
    }
  });

  test("11b. forced colors keep the line of the shown tab, the frame around parts, the edge of what is chosen, the solid Main and a switch's knob, and draw no box where there is none, on the same boxes", async () => {
    type Look = { color: string; backgroundColor: string; borderTopColor: string; boxShadow: string; outlineStyle: string; outlineOffset: string };
    const looks = (l: Locator) =>
      l.evaluateAll((els) =>
        els.map((el) => {
          const { color, backgroundColor, borderTopColor, boxShadow, outlineStyle, outlineOffset } = (globalThis as unknown as { getComputedStyle(el: unknown): Look }).getComputedStyle(el);
          return { color, backgroundColor, borderTopColor, boxShadow, outlineStyle, outlineOffset };
        }),
      );
    const boxes = async () => (await page.evaluate(readKinds)).map((s) => [at(s), s.box]);
    try {
      for (const colorScheme of ["dark", "light"] as const) {
        await page.emulateMedia({ forcedColors: "none", colorScheme });
        // The theme of the page is the other one, as the system's colors know nothing of it.
        await open(1280, 1, `&theme=${colorScheme === "dark" ? "light" : "dark"}`);
        const before = await boxes();
        await page.emulateMedia({ forcedColors: "active", colorScheme });
        assert.deepEqual(await boxes(), before, "nothing changes its box");

        const tabs = await looks(figure("Switch view", "Live").getByRole("tab"));
        assert.deepEqual(tabs.map((t) => t.boxShadow.includes("0px -3px")), [true, false, false], "the shown tab's line");
        for (const [sample, state] of [["Choose one", "Live"], ["Step", "Live"]] as const) {
          const [frame] = await looks(figure(sample, state).locator("[data-kind-frame]"));
          assert.deepEqual([frame!.outlineStyle, frame!.outlineOffset], ["solid", "-1px"], `${sample}'s frame`);
        }
        const choices = await looks(figure("Choose one", "Live").locator(".rvtt-choice"));
        assert.deepEqual(choices.map((c) => c.boxShadow !== "none"), [true, false, false], "the picked one's edge");
        for (const [sample, on, off] of [["Go", "You are here", "Live"], ["Go, a row", "You are here", "Live"], ["Turn on, in a bar", "On", "Live"], ["Turn on, in a bar", "In a text's bar, on", "In a text's bar"]] as const) {
          const [[a], [b]] = [await looks(figure(sample, on).locator("[data-kind]")), await looks(figure(sample, off).locator("[data-kind]"))];
          assert.ok(a!.boxShadow !== "none" && b!.boxShadow === "none", `${sample}, ${on}`);
        }
        const [[main], [act], [off], [offMain]] = [await looks(figure("Main", "Live").getByRole("button")), await looks(figure("Main", "Its turn not yet").getByRole("button")), await looks(figure("Main", "Off").getByRole("button")), await looks(figure("Main", "Off, and keeps the focus").getByRole("button"))];
        assert.deepEqual([main!.backgroundColor, main!.color], [act!.color, act!.backgroundColor], "Main is the solid one");
        assert.equal(offMain!.color, off!.color, "what keeps the focus while it is off is as dim as what doesn't");
        assert.notEqual(off!.color, act!.color);
        // A box around words that stand past their line would cross what is beside them.
        const [ground] = await looks(page.locator("body"));
        for (const [sample, state] of [["Leave", "Live"], ["Leave", "Off"], ["Add", "Live"], ["Go", "Live"], ["Open", "Dots of a row"], ["Remove", "Alone in a row"], ["Remove", "Quiet"], ["Act", "Quiet"], ["Turn on, in a bar", "Without two icons"], ["Remove, a line of a menu", "Live"]] as const) assert.equal((await looks(figure(sample, state).locator("[data-kind]")))[0]!.borderTopColor, ground!.backgroundColor, `${sample}, ${state} draws no box`);
        for (const [sample, state] of [["Fill in", "Live"], ["Act", "Live"], ["Go, a row", "Off"], ["Open", "Dots, open"]] as const) assert.notEqual((await looks(figure(sample, state).locator("[data-kind]")))[0]!.borderTopColor, ground!.backgroundColor, `${sample}, ${state} keeps its box`);
        const [arrow] = await looks(figure("Go, a row", "Live").locator("svg"));
        assert.equal(arrow!.color, act!.color, "an arrow is as bright as the words, whatever ground its own gray was made for");
        for (const [sample, state] of [["Turn on", "Live"], ["Turn on, in a bar", "Without two icons"]] as const) {
          const [knob] = await looks(figure(sample, state).locator("[data-knob]"));
          assert.equal(knob!.backgroundColor, act!.color, `${sample}'s knob`);
        }
        assert.equal((await looks(figure("Turn on, in a bar", "Without two icons, on").locator("[data-kind]")))[0]!.boxShadow, "none", "a switch says it is on by its knob, with no box around it");

        // The ring is a line of its own beside or inside all of these.
        await page.keyboard.press("Tab");
        for (const l of [figure("Switch view", "Live").getByRole("tab", { name: "Party" }), figure("Main", "Live").getByRole("button")]) {
          await l.focus();
          assert.equal((await looks(l))[0]!.outlineStyle, "solid");
        }
        await shots.take(page, `kinds-forced-${colorScheme}`);

        // The line Enter would pick in a menu has the focus, so its ring tells it.
        await figure("Open", "Dots over a menu").getByRole("button").focus();
        await page.keyboard.press("Enter");
        const lines = await looks(page.getByRole("menu", { name: "The Goblin ambush" }).getByRole("menuitem"));
        assert.deepEqual(lines.map((l) => l.outlineStyle), ["solid", "none", "none", "none"]);
        await page.keyboard.press("Escape");
      }
    } finally {
      await page.emulateMedia({ forcedColors: "none", colorScheme: null });
    }
  });

  test("12. nothing moves by itself, and with reduced motion a still circle of dots stands in the spinner's box, before words and alone", async () => {
    await open(1280);
    const moving = () =>
      page.evaluate(() => {
        const dom = globalThis as unknown as Dom;
        const kinds = [...dom.document.querySelectorAll("[data-kinds] [data-kind]")].filter((el) => dom.getComputedStyle(el).transitionDuration !== "0s").length;
        const spinners = [...dom.document.querySelectorAll("[data-kinds] .rvtt-spin")].map((el) => dom.getComputedStyle(el).animationName);
        return { kinds, spinners: [...new Set(spinners)] };
      });
    assert.deepEqual(await moving(), { kinds: 0, spinners: ["rvtt-spin"] });
    const drawn = (sample: string, state: string) =>
      figure(sample, state)
        .locator("svg")
        .evaluateAll((els) =>
          els.map((el) => {
            const { left, top, width, height } = (el as unknown as El).getBoundingClientRect();
            const seen = [...(el as unknown as El).querySelectorAll("circle, path")].filter((part) => part.getBoundingClientRect().width > 0);
            const heights = seen.map((part) => Math.round(part.getBoundingClientRect().top + part.getBoundingClientRect().height / 2 - top - height / 2));
            return { middle: [Math.round(left + width / 2), Math.round(top + height / 2)], parts: seen.map((part) => part.tagName), rows: new Set(heights).size };
          }),
        );
    const busy = [["Main", "Busy"], ["Remove", "Alone, busy"]] as const;
    const turning = await Promise.all(busy.map(([sample, state]) => drawn(sample, state)));
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.deepEqual((await moving()).spinners, ["none"]);
    for (const [i, [sample, state]] of busy.entries()) {
      const still = await drawn(sample, state);
      const where = `${sample}, ${state}`;
      assert.deepEqual([turning[i]![0]!.parts, still[0]!.parts], [["circle", "path"], Array(8).fill("circle")], where);
      assert.equal(still[0]!.rows, 5, `${where}: no dots in one row, which is the sign of a menu`);
      assert.deepEqual(still.map((s) => s.middle), turning[i]!.map((s) => s.middle), `${where}: in the same place`);
    }
    await page.emulateMedia({ reducedMotion: null });
  });
});
