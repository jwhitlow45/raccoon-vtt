import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { chromium, type Browser, type Locator, type Page } from "playwright-core";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { sweepContrast, sweepRing } from "./helpers/contrast.ts";
import { startKit, type Kit } from "./helpers/kitServer.ts";
import { PAINTED_ARGS, readPainted } from "./helpers/paint.ts";
import { pressSettled } from "./helpers/pressAgain.ts";
import { ConsoleWatch, Shots } from "./harness.ts";

/**
 * The controls by kind (client/components/kinds), on the dev-only page that
 * shows each in every state (client/dev/Kinds.tsx, `/dev/kit?page=kinds`).
 *
 * What only a browser can say of them: 44 px to tap, one size in every
 * state, words on one line and in the middle, the edges a row of actions
 * keeps to, the keys, the ring, and that a tap never moves the next target.
 * The colors by themselves are client/components/kinds/look.test.ts's.
 *
 * It is served by Vite's dev server as kit.e2e.ts is, and needs no server
 * and no database.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 1;
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

/** A phone, the narrowest one and a desk, each at the interface sizes people pick. */
const SCREENS = [
  { width: 1280, scale: 1 },
  { width: 390, scale: 1 },
  { width: 320, scale: 1 },
  { width: 390, scale: 1.3 },
  { width: 320, scale: 1.3 },
  { width: 390, scale: 2 },
  { width: 320, scale: 2 },
] as const;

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

type Rect = { left: number; right: number; top: number; bottom: number; width: number; height: number };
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

/* The few DOM shapes the page side reads: the e2e programs build without the DOM's types. */
type Style = { visibility: string; position: string; textOverflow: string; justifyContent: string; outlineStyle: string; outlineWidth: string; transitionDuration: string; animationName: string };
type El = {
  tagName: string;
  textContent: string | null;
  firstChild: El | null;
  dataset: Record<string, string | undefined>;
  scrollWidth: number;
  clientWidth: number;
  scrollTop: number;
  closest(selector: string): El | null;
  getAttribute(name: string): string | null;
  contains(other: unknown): boolean;
  getBoundingClientRect(): Rect;
  querySelectorAll(selector: string): ArrayLike<El> & Iterable<El>;
};
type Dom = {
  document: { documentElement: El; activeElement: El | null; querySelectorAll(selector: string): Iterable<El>; createRange(): { setStart(n: unknown, at: number): void; setEnd(n: unknown, at: number): void; getClientRects(): Iterable<Rect> } };
  getComputedStyle(el: El): Style;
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

describe("the controls by kind, on the kit page", { timeout: 600_000 }, () => {
  let vite: Kit;
  let browser: Browser;
  let page: Page;
  const consoleWatch = new ConsoleWatch("kinds");

  const open = async (width: number, scale = 1, query = "", on = page) => {
    page = on;
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${vite.origin}/dev/kit?page=kinds&scale=${scale}${query}`);
    await page.locator("[data-kinds]").waitFor();
    await page.evaluate(() => (globalThis as unknown as { document: { fonts: { ready: Promise<unknown> } } }).document.fonts.ready.then(() => undefined));
  };
  const figure = (sample: string, state: string): Locator => page.locator(`[data-sample="${sample}"] figure[data-state="${state}"]`);
  /** How far what a box holds reaches past its own height. */
  const past = (l: Locator) => l.evaluate((el) => (el as unknown as { scrollHeight: number }).scrollHeight - (el as unknown as { clientHeight: number }).clientHeight);
  /** Where a control stands on the page, wherever the page is scrolled to. */
  const box = async (l: Locator) => {
    const b = await l.boundingBox();
    assert.ok(b, "drawn");
    return { ...b, y: b.y + (await page.evaluate(() => (globalThis as unknown as { scrollY: number }).scrollY)) };
  };
  const hasFocus = (l: Locator) => l.evaluate((el) => (globalThis as unknown as Dom).document.activeElement === (el as unknown));
  /** Where the letters of some words start and end, without the tap area around them. */
  /** Where a control's words stand, on the page as `box` reads it. */
  const letters = (l: Locator): Promise<Rect> =>
    l.evaluate((el) => {
      const dom = globalThis as unknown as Dom & { scrollY: number };
      const words = [...(el as unknown as El).querySelectorAll("[data-words]")].find((w) => dom.getComputedStyle(w).visibility !== "hidden")!;
      const { left, right, top, bottom, width, height } = words.getBoundingClientRect();
      return { left, right, top: top + dom.scrollY, bottom: bottom + dom.scrollY, width, height };
    });
  /** Reads until it is so, for what follows a tap by a frame or two. */
  const comesTo = async (read: () => Promise<unknown>, want: unknown, what: string) => {
    let last: unknown;
    for (let i = 0; i < 40; i++) {
      last = await read();
      if (last === want) return;
      await page.waitForTimeout(50);
    }
    assert.equal(last, want, what);
  };

  before(async () => {
    vite = await startKit(PORT);
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, hasTouch: true })).newPage();
    consoleWatch.attach(page);
  });

  beforeEach(() => {
    consoleWatch.errors.length = 0;
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") console.error(consoleWatch.errors, vite?.output().split("\n").slice(-40).join("\n"));
    await browser?.close();
    await vite?.stop();
  });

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
      assert.ok(cut.equals(await pill.screenshot()), `at ${scale * 100}%`);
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

  test("4b. whether a foot stays hangs on the page's height alone, not on where it stands now", async () => {
    await open(1280);
    const panel = page.locator('[data-layout="420"]');
    const answers = await panel.evaluate(async (el) => {
      const dom = globalThis as unknown as Dom & { requestAnimationFrame(then: () => void): void };
      const box = el as unknown as El & { style: { height: string } };
      const foot = [...box.querySelectorAll("[data-foot]")][0]!;
      const at = async (height: number) => {
        box.style.height = `${height}px`;
        for (let i = 0; i < 3; i++) await new Promise<void>((next) => dom.requestAnimationFrame(next));
        return dom.getComputedStyle(foot).position === "sticky";
      };
      const heights = Array.from({ length: 40 }, (_, i) => 240 + i * 4);
      const [up, down]: [boolean[], boolean[]] = [[], []];
      for (const h of heights) up.push(await at(h));
      for (const h of [...heights].reverse()) down.unshift(await at(h));
      return { up, down };
    });
    assert.deepEqual(answers.up, answers.down, "the same going up and going down");
    assert.deepEqual([answers.up[0], answers.up.at(-1)], [false, true], "and the limit lies between");
    assert.equal(answers.up.indexOf(true), answers.up.lastIndexOf(false) + 1, "with one change");
  });

  test("4c. a foot that stays covers neither the page's own link at its end nor what takes the focus, and its buttons scroll nothing", async () => {
    await open(390);
    const page1 = page.locator('[data-layout="420"]');
    const link = page1.getByRole("link", { name: /^Guide/ });
    const scrolled = () => page1.evaluate((el) => (el as unknown as El).scrollTop);
    await page1.evaluate((el) => {
      const { scrollHeight } = el as unknown as { scrollHeight: number };
      (el as unknown as El).scrollTop = scrollHeight;
    });
    const over = await page1.locator("[data-foot]").boundingBox();
    const seen = await link.locator("..").boundingBox();
    assert.ok(over && seen && seen.y + seen.height <= over.y, `at the end the link stands over the foot: ${JSON.stringify(seen)} and ${JSON.stringify(over)}`);
    assert.ok(Math.abs(over.y - seen.y - seen.height - 24) < 0.5, `with the gap of a section: ${over.y - seen.y - seen.height}`);

    await page1.evaluate((el) => {
      (el as unknown as El).scrollTop = 0;
    });
    await page1.getByRole("textbox", { name: "Name" }).focus();
    const hidden: string[] = [];
    let at = "";
    for (let i = 0; i < 12 && at !== "Send"; i++) {
      await page.keyboard.press("Tab");
      const now = await page.evaluate(() => {
        const el = (globalThis as unknown as Dom).document.activeElement!;
        const { top, bottom } = (el.closest("label") ?? el).getBoundingClientRect();
        return { name: el.textContent ?? "", inFoot: el.closest("[data-foot]") !== null, top, bottom };
      });
      const foot = await page1.locator("[data-foot]").boundingBox();
      if (!now.inFoot && now.bottom > foot!.y + 1) hidden.push(`${now.name} ends at ${now.bottom}, the foot starts at ${foot!.y}`);
      if (now.name === "Cancel") {
        const before = await scrolled();
        await page.keyboard.press("Tab");
        assert.equal(await scrolled(), before, "from one of its buttons to the next");
        at = "Send";
      }
    }
    assert.equal(at, "Send", "the foot is the last thing");
    assert.deepEqual(hidden, []);
    assert.deepEqual(consoleWatch.errors, []);
  });

  test("4d. on a page shorter than its panel a foot stands at the panel's end, and stays there as the page and what is over it grow and shrink", async () => {
    const pane = page.locator("[data-short]");
    const send = pane.getByRole("button", { name: "Send" });
    const away = pane.getByRole("button", { name: "End fight" });
    for (const { width, scale } of SCREENS) {
      await open(width, scale);
      const where = `${width} px at ${scale * 100}%`;
      const at = async () => (await box(send)).y;
      const [foot, edge, link] = [await box(pane.locator("[data-foot]").first()), await box(pane), await box(pane.getByRole("link", { name: /^Guide/ }).locator(".."))];
      assert.ok(Math.abs(foot.y + foot.height - edge.y - edge.height) < 1, `${where}: at the end: ${foot.y + foot.height} of ${edge.y + edge.height}`);
      assert.ok(foot.y - link.y - link.height > 23, `${where}: the free room is over it`);
      assert.equal(await past(pane), 0, `${where}: nothing to scroll`);
      const [lone, row] = [await box(away), await box(pane.getByRole("button", { name: "Goblin 1", exact: true }))];
      assert.ok(Math.abs(lone.x + lone.width - row.x - row.width) < 1 && lone.width < row.width - 8, `${where}: a Remove by itself keeps the right end and its own width: ${lone.width} of ${row.width}`);
      assert.equal(await pane.locator("[data-away-view]").isVisible(), false, `${where}: a view that is away stays so, with a foot in it`);
      const first = await at();
      for (let i = 0; i < 14; i++) {
        await pane.getByRole("button", { name: "Goblin 1", exact: true }).click();
        assert.ok(Math.abs((await at()) - first) < 0.5, `${where}: with ${i + 2} lines: ${await at()} for ${first}`);
      }
      assert.ok((await past(pane)) > 0, `${where}: longer than its panel by now`);
    }
    assert.deepEqual(consoleWatch.errors, []);
  });

  test("4f. a foot in a part that is shut counts for nothing, and takes its place once the part opens", async () => {
    const [mine, twin] = [page.locator('[data-folded="foot"]'), page.locator('[data-folded="none"]')];
    const laid = async (pane: Locator) => {
      const edge = await box(pane);
      const lines: string[] = [];
      for (const thing of [...["Goblin", "End fight", "Results", "Copy", "Share"].map((name) => pane.getByRole("button", { name, exact: true })), pane.getByRole("link", { name: /^Guide/ })]) {
        const b = await box(thing);
        lines.push(`${await thing.textContent()}: ${[b.x - edge.x, b.y - edge.y, b.width, b.height].map((n) => n.toFixed(1)).join(" ")}`);
      }
      return lines;
    };
    const cleared = () => mine.evaluate((el) => (el as unknown as { style: { scrollPaddingBottom: string } }).style.scrollPaddingBottom);
    const fold = mine.getByRole("button", { name: "Results", exact: true });
    for (const { width, scale } of SCREENS) {
      await open(width, scale);
      const where = `${width} px at ${scale * 100}%`;
      const shut = await laid(twin);
      assert.deepEqual(await laid(mine), shut, `${where}: shut, all stands as it does with no foot`);
      assert.equal(await cleared(), "", `${where}: nothing has to stay clear of it`);
      await fold.click();
      await mine.getByRole("button", { name: "Send" }).waitFor();
      // The guide's link goes in front of the foot a frame after the part opens.
      const guide = mine.getByRole("link", { name: /^Guide/ });
      await comesTo(async () => (await box(guide)).y < (await box(mine.locator("[data-foot]"))).y, true, `${where}: open, the guide's link stands over the foot`);
      const [words, foot, edge] = [await box(mine.locator("[data-in-fold]")), await box(mine.locator("[data-foot]")), await box(mine)];
      const last = await box(mine.getByRole("button", { name: "Share", exact: true }));
      assert.ok(foot.y - words.y - words.height > 23, `${where}: open, the free room is over the foot`);
      assert.ok(Math.abs(edge.y + edge.height - last.y - last.height - 16 * scale) < 1, `${where}: and what is under it ends the panel: ${last.y + last.height} of ${edge.y + edge.height}`);
      assert.notEqual(await cleared(), "", `${where}: what takes the focus stays clear of it`);
      await fold.click();
      assert.deepEqual(await laid(mine), shut, `${where}: shut again, as before`);
      assert.equal(await cleared(), "", `${where}: and clear of nothing`);
    }
    assert.deepEqual(consoleWatch.errors, []);
  });

  test("4e. words only a screen reader gets make no sheet scroll from far down its page, and send no page to its head when they take the focus", async () => {
    const [frame, pane] = [page.locator("[data-frame]"), page.locator("[data-short]")];
    const scrolled = (l: Locator) => l.evaluate((el) => (el as unknown as { scrollTop: number }).scrollTop);
    await open(390, 1);
    for (let i = 0; i < 14; i++) await pane.getByRole("button", { name: "Goblin 1", exact: true }).click();
    assert.equal(await past(frame), 0, "nothing of the page reaches under the sheet");
    await pane.getByRole("button", { name: "Goblin 15" }).evaluate((el) => (el as unknown as { scrollIntoView(to: object): void }).scrollIntoView({ block: "center" }));
    assert.equal(await scrolled(frame), 0, "the sheet's header stays");
    const before = await scrolled(pane);
    assert.ok(before > 200, `the page went to the row: ${before}`);
    await pane.locator("[data-late]").evaluate((el) => (el as unknown as { focus(): void }).focus());
    assert.ok((await scrolled(pane)) >= before, `the page stays with the words: ${await scrolled(pane)} after ${before}`);
    assert.equal(await scrolled(frame), 0);
    assert.deepEqual(consoleWatch.errors, []);
  });

  test("5. a Remove asks on its own spot, takes no double tap for an answer, and lets go", async () => {
    await open(320);
    const live = figure("Remove", "Live");
    const remove = live.getByRole("button");
    const gone = () => live.locator("[data-gone]").getAttribute("data-gone");
    const said = () => live.getByRole("status").textContent();
    const rest = await box(remove);
    await remove.dblclick();
    assert.equal(await gone(), "0", "the end of a double tap is no answer");
    assert.equal(await remove.textContent().then((t) => t?.includes("Delete?")), true);
    assert.match((await said()) ?? "", /^Delete\? (Tap|Click) again to delete\.$/);
    assert.deepEqual(await box(remove), rest, "armed, it has the box it had");
    await page.keyboard.press("Escape");
    // A busy page hears the second half of a double tap late. It counts by when it was made.
    await page.evaluate(() => {
      const on = globalThis as unknown as Record<"addEventListener" | "removeEventListener", (type: string, listener: () => void, capture: boolean) => void>;
      let heard = 0;
      const late = () => {
        if (++heard < 2) return;
        for (const until = performance.now() + 700; performance.now() < until; );
        on.removeEventListener("click", late, true);
      };
      on.addEventListener("click", late, true);
    });
    await remove.dblclick();
    assert.equal(await gone(), "0", "however late it is heard");
    await page.keyboard.press("Escape");
    assert.equal(await said(), "", "Escape takes the question back");
    assert.equal(await hasFocus(remove), true, "and the focus stays");
    await remove.click();
    await page.getByRole("heading", { name: "Remove" }).first().click();
    assert.equal(await said(), "", "so does a tap elsewhere");
    await remove.click();
    await pressSettled();
    await remove.click();
    assert.equal(await gone(), "1", "a second tap, read first, removes");
    assert.equal(await said(), "");
    await page.keyboard.press("Enter");
    await pressSettled();
    await page.keyboard.press("Enter");
    assert.equal(await gone(), "2", "and so do two presses of Enter");
  });

  test("5a. a question put by a key stands as long as the button keeps the focus, one put by a tap 10 seconds, on a button and on a menu's line", async () => {
    // A page of its own, whose clock the test moves.
    const [usual, ticks] = [page, await page.context().newPage()];
    try {
      await ticks.clock.install();
      await open(390, 1, "", ticks);
      const remove = figure("Remove", "Live").getByRole("button");
      const dots = figure("Open", "Dots over a menu").getByRole("button", { name: "More of the Goblin ambush" });
      const line = page.getByRole("menu", { name: "The Goblin ambush" }).getByRole("menuitem", { name: /^Delete encounter\??$/ });
      const count = (sample: string, state: string) => () => figure(sample, state).locator("[data-gone]").getAttribute("data-gone");
      const removed = { button: count("Remove", "Live"), line: count("Open", "Dots over a menu") };
      const asks = async (l: Locator) => (await l.getAttribute("data-escape-first")) === "";
      const ENOUGH = 60_000;

      for (const [what, control, gone, reach] of [
        ["button", remove, removed.button, async () => {}],
        [
          "line",
          line,
          removed.line,
          async () => {
            if ((await line.count()) === 0) await dots.click();
          },
        ],
      ] as const) {
        const before = Number(await gone());
        await reach();
        await control.click();
        await page.clock.runFor(9_000);
        assert.equal(await asks(control), true, `${what}: a tap's question stands 9 s`);
        await page.clock.runFor(1_500);
        assert.equal(await asks(control), false, `${what}: and is gone after 10`);
        await control.click();
        assert.deepEqual([await gone(), await asks(control)], [String(before), true], `${what}: the next tap asks anew`);
        await page.keyboard.press("Escape");

        await control.focus();
        await page.keyboard.press("Enter");
        await page.clock.runFor(ENOUGH);
        assert.equal(await asks(control), true, `${what}: a key's question has no clock`);
        await page.keyboard.press("Escape");
        assert.deepEqual([await asks(control), await hasFocus(control)], [false, true], `${what}: Escape takes it back`);
        await page.keyboard.press("Enter");
        assert.equal(await asks(control), true);
        await control.evaluate((el) => (el as unknown as { blur(): void }).blur());
        assert.equal(await asks(control), false, `${what}: so does the focus as it leaves`);

        await control.focus();
        await page.keyboard.press("Enter");
        await page.clock.runFor(ENOUGH);
        await page.keyboard.press("Enter");
        assert.equal(await gone(), String(before + 1), `${what}: however long it took, the next press answers`);
      }
      assert.deepEqual(consoleWatch.errors, []);
    } finally {
      page = usual;
      await ticks.close();
    }
  });

  test("5b. in a popover the first Escape takes a question back and keeps the focus, and the next one closes it", async () => {
    await open(1280);
    const scene = figure("Open", "A popover with what asks");
    const popover = scene.getByRole("dialog");
    const anchor = scene.locator('[data-kind="open"]');
    await anchor.click();
    const remove = popover.getByRole("button", { name: /^Delete\??$/ });
    await remove.click();
    assert.equal(await remove.getAttribute("data-escape-first"), "");
    await page.keyboard.press("Escape");
    assert.equal(await popover.count(), 1, "the popover stays");
    assert.match((await remove.textContent()) ?? "", /^Delete/);
    assert.equal(await popover.getByRole("status").first().textContent(), "");
    assert.equal(await hasFocus(remove), true);

    const asks = popover.getByRole("button", { name: "Delete the scene\u2026" });
    await asks.click();
    await popover.getByRole("button", { name: "Cancel" }).focus();
    await page.keyboard.press("Escape");
    assert.equal(await popover.getByRole("button", { name: "Cancel" }).count(), 0, "so does a step's Escape take back the step alone");
    assert.equal(await popover.count(), 1);
    assert.equal(await hasFocus(asks), true);

    await page.keyboard.press("Escape");
    assert.equal(await popover.count(), 0);
    assert.equal(await hasFocus(anchor), true);
  });

  test("5c. a menu's Remove asks in its own line: the menu stays until the second tap, by finger and by key", async () => {
    await open(390);
    const live = figure("Open", "Dots over a menu");
    const dots = live.getByRole("button", { name: "More of the Goblin ambush" });
    const menu = page.getByRole("menu", { name: "The Goblin ambush" });
    const line = menu.getByRole("menuitem", { name: /^Delete encounter\??$/ });
    const gone = () => live.locator("[data-gone]").getAttribute("data-gone");
    const said = () => live.getByRole("status").textContent();
    const asks = async () => (await line.getAttribute("data-escape-first")) === "";

    await dots.click();
    assert.equal(await dots.getAttribute("aria-expanded"), "true");
    const rest = [await box(menu), await box(line)];
    const copy = await letters(menu.getByRole("menuitem", { name: "Duplicate" }));
    const remove = await letters(line);
    assert.ok(Math.abs(copy.left - remove.left) <= 0.5, "the words of an act and a remove start on one edge");
    assert.ok(Math.abs((remove.top + remove.bottom) / 2 - rest[1]!.y - rest[1]!.height / 2) <= 1, "in the middle of their line");
    await line.dblclick();
    assert.equal(await gone(), "0", "the end of a double tap is no answer");
    assert.equal(await asks(), true);
    assert.match((await said()) ?? "", /^Delete encounter\? (Tap|Click) again to delete encounter\.$/);
    assert.deepEqual([await box(menu), await box(line)], rest, "asking moves nothing");
    await pressSettled();
    await line.click();
    assert.equal(await gone(), "1");
    await comesTo(() => menu.count(), 0, "the second tap removes and closes");

    // A pick that closes hands the focus to the dots, with the key still down.
    for (const key of ["Space", "Enter"]) {
      await dots.focus();
      await page.keyboard.press("Enter");
      await menu.waitFor();
      for (let i = 0; i < 9; i++) {
        await page.keyboard.down(key);
        await page.waitForTimeout(i === 0 ? 300 : 40);
      }
      assert.deepEqual([await menu.count(), await hasFocus(dots)], [0, true], `${key}, held`);
      await page.keyboard.up(key);
      await page.waitForTimeout(100);
      assert.deepEqual([await menu.count(), await hasFocus(dots)], [0, true], `${key}, let go: one press, which the dots never hear`);
    }

    await dots.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    assert.deepEqual([await asks(), await hasFocus(line)], [true, true]);
    await page.keyboard.press("Escape");
    assert.deepEqual([await asks(), await hasFocus(line), await menu.count()], [false, true, 1], "the first Escape takes the question back");
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowUp");
    assert.equal(await asks(), false, "so does the focus as it leaves");
    await page.keyboard.press("End");
    // Held down, a key repeats.
    for (let i = 0; i < 9; i++) {
      await page.keyboard.down("Space");
      await page.waitForTimeout(100);
    }
    await page.keyboard.up("Space");
    assert.deepEqual([await gone(), await asks()], ["1", true], "a held Space is one press");
    await page.keyboard.press("Enter");
    assert.equal(await gone(), "2");
    await comesTo(() => menu.count(), 0, "closed");
    assert.equal(await hasFocus(dots), true);

    await page.keyboard.press("Enter");
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    assert.equal(await menu.count(), 0, "the next Escape closes");
    assert.equal(await gone(), "2");
    assert.equal(await hasFocus(dots), true);
    assert.deepEqual(consoleWatch.errors, []);
  });

  test("6. the words of an armed Remove fit where its own words stood, at 320 px and every interface size", async () => {
    for (const scale of [1, 1.3, 2]) {
      await open(320, scale);
      for (const state of ["The longest that asks here", "With a long name"]) {
        const remove = figure("Remove", state).getByRole("button");
        const rest = await box(remove);
        await remove.click();
        const armed = await figure("Remove", state).getByRole("status").textContent();
        assert.match(armed ?? "", /\?/);
        assert.deepEqual(await box(remove), rest, `${state} at ${scale * 100}%`);
        const words = await letters(remove);
        assert.ok(words.left >= rest.x && words.right <= rest.x + rest.width && words.top >= rest.y && words.bottom <= rest.y + rest.height, `${state} at ${scale * 100}% stays inside`);
        await page.keyboard.press("Escape");
      }
    }
  });

  test("7. a step that asks takes the focus, gives it back, and has the way out before the deed", async () => {
    await open(1280);
    const row = page.locator('[data-rows="over"][data-width="560"] [data-row="Asks in a step"]');
    await row.getByRole("button", { name: "Delete the scene\u2026" }).focus();
    await page.keyboard.press("Enter");
    const step = row.getByRole("group", { name: "The scene, its fog and its 3 notes are gone for good." });
    assert.equal(await hasFocus(step), true, "a reader starts at what is lost");
    await page.keyboard.press("Tab");
    assert.equal(await hasFocus(row.getByRole("button", { name: "Cancel" })), true);
    await page.keyboard.press("Escape");
    assert.equal(await step.count(), 0);
    assert.equal(await hasFocus(row.getByRole("button", { name: "Delete the scene\u2026" })), true, "back to what opened it");
    await row.getByRole("button", { name: "Delete the scene\u2026" }).dblclick();
    assert.equal(await step.count(), 1, "the end of a double tap does not remove");
  });

  test("7b. a question over the page wraps its title, has no cross and one way out, and takes no double tap for an answer", async () => {
    const opener = page.locator('[data-rows="in"][data-width="340"] [data-row="Asks over the page"]');
    const asks = opener.getByRole("button", { name: "Forget room\u2026" });
    const left = () => opener.locator("[data-left]").getAttribute("data-left");
    const dialog = page.getByRole("dialog", { name: "Forget The Drowned Abbey?" });
    const title = dialog.getByRole("heading", { name: "Forget The Drowned Abbey?" });
    // The page's own size leaves a dialog alone, which takes the device's, or less where 200% leaves a phone no room.
    const device = (scale: number) => page.evaluate((s) => (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void } }).localStorage.setItem("rvtt.uiScale", String(s)), scale);
    await open(1280);
    for (const { width, scale } of SCREENS) {
      const where = `${width} px at ${scale * 100}%`;
      await device(scale);
      await open(width, scale);
      await asks.focus();
      await page.keyboard.press("Enter");
      assert.equal(await hasFocus(dialog), true, `${where}: a reader starts at the question`);
      assert.match((await dialog.evaluate((el) => (globalThis as unknown as { document: { getElementById(id: string): El | null } }).document.getElementById((el as unknown as El).getAttribute("aria-describedby")!)?.textContent)) ?? "", /^It leaves this device's list\./);
      assert.equal(await dialog.getByRole("button", { name: /^Close/ }).count(), 0, `${where}: no cross`);
      const cut = await title.evaluate((el) => (el as unknown as El).scrollWidth - (el as unknown as El).clientWidth);
      assert.ok(cut <= 0, `${where}: the title is whole, ${cut} px too wide`);
      const [card, foot, words, cancel, deed] = [await box(dialog.locator("section").first()), await box(dialog.locator("footer")), await letters(dialog.getByRole("button", { name: "Cancel" })), await box(dialog.getByRole("button", { name: "Cancel" })), await box(dialog.getByRole("button", { name: "Forget room", exact: true }))];
      const zoom = await dialog.evaluate((el) => Number((el as unknown as { style: { zoom: string } }).style.zoom || 1));
      assert.ok(scale === 1 ? zoom === 1 : zoom > 1, where);
      const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) <= 1.5 * zoom, `${where}: ${what}, ${a} for ${b}`);
      near(card.x + card.width - (deed.x + deed.width), 17 * zoom, "the deed ends in line with the body");
      near(Math.min(deed.y, cancel.y) - foot.y, 13 * zoom, "12 px over the row and its line");
      near(foot.y + foot.height - Math.max(deed.y + deed.height, cancel.y + cancel.height), 12 * zoom, "12 px under it");
      assert.ok(words.left >= card.x, where);
      if (width === 320 && scale === 1.3) await shots.take(page, "kinds-question-dialog");
      await page.keyboard.press("Escape");
      assert.deepEqual([await dialog.count(), await left(), await hasFocus(asks)], [0, "cancel", true], `${where}: Escape is Cancel, and the focus is back`);
    }
    await device(1);
    await open(1280);
    await asks.dblclick();
    assert.deepEqual([await dialog.count(), await left()], [1, ""], "the end of a double tap neither removes nor cancels");
    await pressSettled();
    await page.mouse.click(5, 5);
    assert.deepEqual([await dialog.count(), await left()], [0, "cancel"], "a tap beside it is Cancel");
    await asks.click();
    await pressSettled();
    await dialog.getByRole("button", { name: "Forget room", exact: true }).click();
    assert.deepEqual([await dialog.count(), await left()], [0, "deed"]);
    assert.deepEqual(consoleWatch.errors, []);
  });

  test("7c. a question whose deed is under way stays, also when the browser closes it by itself, and can be left again once that failed", async () => {
    await open(1280);
    const row = page.locator('[data-rows="in"][data-width="340"] [data-row="Asks over the page, and fails"]');
    const dialog = page.getByRole("dialog", { name: "Forget The Drowned Abbey?" });
    // As Chrome does with an Escape that is held: it closes the dialog and asks nobody.
    const closedByBrowser = () => dialog.evaluate((el) => (el as unknown as { close(): void }).close());
    await row.getByRole("button", { name: "Forget room\u2026" }).click();
    await pressSettled();
    const deed = dialog.getByRole("button", { name: "Forget room", exact: true });
    await deed.click();
    assert.equal(await deed.getAttribute("aria-busy"), "true");
    await closedByBrowser();
    await comesTo(() => dialog.evaluate((el) => (el as unknown as El).contains((globalThis as unknown as Dom).document.activeElement)), true, "open again, with the focus on what is lost");
    await page.keyboard.press("Escape");
    assert.equal(await dialog.count(), 1, "its own Cancel is off too");
    await comesTo(() => deed.getAttribute("aria-busy"), null, "the deed failed");
    await closedByBrowser();
    await comesTo(() => dialog.count(), 0, "now it is a Cancel");
    assert.equal(await row.locator("[data-left]").getAttribute("data-left"), "cancel");
    assert.deepEqual(consoleWatch.errors, []);
  });

  test("8. a busy control keeps its words, its box and the focus, says what is happening once, and takes no second tap", async () => {
    await open(1280);
    const live = figure("Main", "Works for a moment");
    const save = live.getByRole("button", { name: "Save it", exact: true });
    const said = () => live.getByRole("status").textContent();
    const rest = await box(save);
    assert.equal(await said(), "");
    await save.focus();
    // How long the work had lasted as its words came, told by the page's own clock.
    await live.getByRole("status").evaluate((el) => {
      const dom = globalThis as unknown as { saidAfter?: number; MutationObserver: new (heard: () => void) => { observe(el: unknown, what: object): void }; document: { activeElement: unknown } };
      let began = 0;
      new dom.MutationObserver(() => (began ||= performance.now())).observe(dom.document.activeElement, { attributeFilter: ["aria-busy"] });
      new dom.MutationObserver(() => (dom.saidAfter ??= performance.now() - began)).observe(el, { childList: true, characterData: true, subtree: true });
    });
    await page.keyboard.press("Enter");
    assert.equal(await save.getAttribute("aria-busy"), "true");
    await comesTo(said, "Saving", "said, and not shown");
    const after = await page.evaluate(() => (globalThis as unknown as { saidAfter: number }).saidAfter);
    assert.ok(after >= 290 && after < 1000, `a quick save says nothing: this one spoke after ${after.toFixed(0)} ms`);
    assert.equal(await save.locator(".rvtt-spin").evaluateAll((els) => els.filter((el) => (globalThis as unknown as Dom).getComputedStyle(el as unknown as El).visibility !== "hidden").length), 1);
    assert.deepEqual(await box(save), rest);
    await page.keyboard.press("Enter");
    assert.equal(await hasFocus(save), true);
    await figure("Main", "Works for a moment").locator('button:not([aria-busy="true"])').waitFor();
    assert.equal(await hasFocus(save), true, "and has it once the work is done");
    assert.deepEqual(await box(save), rest);
  });

  test("8a. a switch that waits for the server keeps its state and the focus, says what it waits for, and then turns", async () => {
    await open(1280);
    const live = figure("Turn on", "Works for a moment");
    const sound = live.getByRole("switch", { name: "Turn sound", exact: true });
    const rest = await box(sound);
    await sound.focus();
    await page.keyboard.press("Space");
    assert.deepEqual([await sound.getAttribute("aria-busy"), await sound.getAttribute("aria-checked")], ["true", "false"]);
    await comesTo(() => live.getByRole("status").textContent(), "Turning it on", "said, and not shown");
    assert.deepEqual(await box(sound), rest);
    await live.locator('[aria-checked="true"]:not([aria-busy])').waitFor();
    assert.equal(await live.getByRole("status").textContent(), "");
    assert.equal(await hasFocus(sound), true);
    assert.deepEqual(await box(sound), rest);
  });

  test("8b. a busy link keeps the focus and leads nowhere, by a key, a click or the middle button", async () => {
    await open(1280);
    const link = figure("Act", "A link that works for a moment").getByRole("link");
    const rest = await box(link);
    const hash = () => page.evaluate(() => (globalThis as unknown as { location: { hash: string } }).location.hash);
    await link.focus();
    await page.keyboard.press("Enter");
    assert.equal(await link.getAttribute("aria-busy"), "true");
    assert.equal(await hash(), "#packed", "at rest it leads there");
    await page.evaluate(() => (globalThis as unknown as { history: { replaceState(state: null, title: string, url: string): void } }).history.replaceState(null, "", "#"));
    const pages = page.context().pages().length;
    await page.keyboard.press("Enter");
    // By force, or they would wait until it is free again.
    await link.click({ force: true });
    await link.click({ force: true, button: "middle" });
    assert.equal(await link.getAttribute("aria-busy"), "true", "all of it while it was busy");
    assert.equal(await hash(), "");
    assert.equal(page.context().pages().length, pages, "no new tab");
    assert.equal(await hasFocus(link), true);
    assert.deepEqual(await box(link), rest);
    await figure("Act", "A link that works for a moment").locator("a:not([aria-busy])").waitFor();
    assert.equal(await hasFocus(link), true, "and has it once the work is done");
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

  test("9. the keys: one Tab stop for a Switch view and a Choose one, arrows move, and an empty pick is allowed only where it says so", async () => {
    await open(1280);
    const views = figure("Switch view", "Live");
    await views.getByRole("tab", { name: "Party" }).focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(await views.getByRole("tab", { name: "Monsters" }).getAttribute("aria-selected"), "true");
    const active = () => page.evaluate(() => (globalThis as unknown as Dom).document.activeElement?.textContent ?? "");
    assert.equal(await active(), "Monsters");

    const theme = figure("Choose one", "Live");
    const picked = (group: Locator) => group.locator("input:checked").evaluateAll((els) => els.map((el) => (el as unknown as { value: string }).value));
    await theme.getByRole("radio", { name: "Dark" }).focus();
    await page.keyboard.press("ArrowRight");
    assert.deepEqual(await picked(theme), ["light"]);
    await theme.getByRole("radio", { name: "Light" }).click();
    assert.deepEqual(await picked(theme), ["light"], "a second tap on a pick that must hold changes nothing");

    const empty = figure("Choose one", "May be empty");
    assert.deepEqual(await picked(empty), []);
    await empty.getByRole("radio", { name: "Auto" }).click();
    assert.deepEqual(await picked(empty), ["auto"]);
    await empty.getByRole("radio", { name: "Auto" }).click();
    assert.deepEqual(await picked(empty), [], "a second tap takes the pick back");
    await empty.getByRole("radio", { name: "Dark" }).focus();
    await page.keyboard.press("Space");
    assert.deepEqual(await picked(empty), ["dark"]);
    await page.keyboard.press("Space");
    assert.deepEqual(await picked(empty), [], "and so does a second Space");
  });

  test("10. a switch, a pill and a step by keys, with a held key that stops at the limit and keeps the focus", async () => {
    await open(1280);
    const sound = figure("Turn on", "Live").getByRole("switch");
    await sound.focus();
    await page.keyboard.press("Space");
    assert.equal(await sound.getAttribute("aria-checked"), "true");
    const bo = figure("Pick any", "Live").getByRole("button", { name: "Bo" });
    const rest = await box(bo);
    await bo.focus();
    await page.keyboard.press("Enter");
    assert.equal(await bo.getAttribute("aria-pressed"), "true");
    assert.deepEqual(await box(bo), rest, "a check takes no room of its own");

    const step = figure("Step", "Live");
    const plus = step.getByRole("button", { name: "How many plus 1" });
    await plus.focus();
    for (let i = 0; i < 9; i++) await page.keyboard.press("Enter");
    await comesTo(() => step.getByRole("textbox").or(step.getByRole("spinbutton")).inputValue(), "8", "it stops at the limit");
    assert.equal(await plus.getAttribute("aria-disabled"), "true");
    assert.equal(await hasFocus(plus), true);
    const value = step.getByRole("textbox").or(step.getByRole("spinbutton"));
    await value.fill("5");
    await value.press("Enter");
    assert.equal(await value.inputValue(), "5", "a far number is typed");
  });

  test("10b. a step in words moves neither button as its value changes, and stops at its ends", async () => {
    for (const { width, scale } of SCREENS) {
      await open(width, scale);
      const step = figure("Step", "In words").getByRole("group", { name: "Size" });
      const [minus, plus] = [step.getByRole("button", { name: "Size minus" }), step.getByRole("button", { name: "Size plus" })];
      const was = [await box(minus), await box(plus)];
      const said: (string | null)[] = [];
      await plus.focus();
      for (let i = 0; i < 4; i++) {
        await page.keyboard.press("Enter");
        said.push(await step.getByRole("status").evaluate((el) => [...(el as unknown as El).querySelectorAll("[data-words]")].find((w) => !w.closest('[aria-hidden="true"]'))!.textContent));
        assert.deepEqual([await box(minus), await box(plus)], was, `${width} px at ${scale * 100}%: ${said.at(-1)}`);
      }
      assert.deepEqual(said, ["Large", "Huge", "Gargantuan", "Gargantuan"]);
      assert.equal(await hasFocus(plus), true, "at its end the button keeps the focus");
    }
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

  test("13. a mouse shows what it is over, and a finger leaves nothing behind", async () => {
    const touch = page;
    // A context that takes touches says that it has no mouse to hover with, as a phone does.
    await open(390);
    const tapped = figure("Act", "Live").getByRole("button");
    const line = (l: Locator) => l.evaluate((el) => (globalThis as unknown as { getComputedStyle(el: unknown): { borderTopColor: string } }).getComputedStyle(el).borderTopColor);
    const before = await line(tapped);
    await tapped.tap();
    await comesTo(() => line(tapped), before, "a finger that has let go leaves no look of a press or a mouse");
    await open(1280, 1, "", await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage());
    const act = figure("Act", "Live").getByRole("button");
    const edge = () => line(act);
    const held = (state: string) => line(figure("Act", state).getByRole("button"));
    const rest = await edge();
    await act.hover();
    assert.equal(await edge(), await held("Hover"), "the page's held picture is the real one");
    assert.notEqual(await edge(), rest);
    await page.mouse.down();
    assert.equal(await edge(), await held("Pressed"));
    await page.mouse.up();
    await page.mouse.move(0, 0);
    assert.equal(await edge(), rest);
    await page.close();
    await open(390, 1, "&gray=1", touch);
    await shots.take(page, "kinds-gray");
  });
});
