import type { Page } from "playwright-core";
import sharp from "sharp";

/**
 * Where a control's words and signs stand up and down, as painted.
 *
 * The page can't tell. A range around letters gives their line's box, whose
 * height comes from the font's own numbers rounded to whole pixels, and a
 * picture's box holds air. So this reads pixels, at two for each CSS px.
 *
 * Every letter is an H first, so that words have a flat top and a flat foot
 * to read: the height of capitals is what the eye takes for the middle of
 * a word. And every control stands on a whole pixel first. The browser rounds
 * a box, its words and its sign each by itself, so on a fraction, which comes
 * from what stands above, the same control is a pixel off in one place and
 * not in the next, whatever its look.
 *
 * The browser must run at two pixels for each CSS px by itself, since one
 * told to by Playwright rounds to whole CSS px, twice as far as a phone does:
 * launch it with `PAINTED_ARGS` and open its page with no viewport.
 *
 * A spinner is read as it stands with reduced motion, so ask for that.
 *
 * It is the last thing to do with a page, whose words are gone.
 */

export type Painted = {
  /** The control, by the kit page's sample and state, and its words before they were letters H. */
  name: string;
  kind: string;
  /** The middle of its box, and of what is painted in it, in px on the screen. */
  box: number;
  words: number | null;
  /** The room over the words and under them, to the box. */
  over: number;
  under: number;
  signs: { name: string; middle: number }[];
  /** What it holds that no ink was found for, so it was not measured. */
  unread: string[];
};

export const PAINTED_ARGS = ["--force-device-scale-factor=2"];

type Rect = { x: number; y: number; width: number; height: number };
type Part = { control: number; what: "words" | "sign"; name: string; rect: Rect };
type Found = { controls: { name: string; kind: string; rect: Rect }[]; parts: Part[]; height: number; width: number; pixels: number };

type El = {
  textContent: string | null;
  style: { position: string; top: string };
  offsetHeight: number;
  value?: string;
  nodeValue: string | null;
  dataset: Record<string, string | undefined>;
  parentElement: El | null;
  closest(selector: string): El | null;
  matches(selector: string): boolean;
  getBoundingClientRect(): Rect;
  querySelectorAll(selector: string): Iterable<El>;
};
type Dom = {
  scrollY: number;
  innerWidth: number;
  devicePixelRatio: number;
  document: { documentElement: { scrollHeight: number }; querySelectorAll(selector: string): Iterable<El>; createTreeWalker(root: El, show: number): { nextNode(): El | null } };
  getComputedStyle(el: El): { visibility: string; display: string; position: string };
};

function find([root, EDGE]: [string, number]): Found {
  const dom = globalThis as unknown as Dom;
  const rectOf = (el: El): Rect => {
    const { x, y, width, height } = el.getBoundingClientRect();
    return { x, y: y + dom.scrollY, width, height };
  };
  // A Step's value is no control, and stands between the signs of two.
  const VALUE = '[data-kind-frame] > :not([data-kind], .rvtt-choice, [aria-hidden])';
  // What a control only says to a screen reader is a status too.
  const seen = (el: El) => dom.getComputedStyle(el).visibility !== "hidden" && (!el.closest('[role="status"], [hidden], [popover]') || el.closest('[role="status"]')?.matches(VALUE) === true);
  const all = [...dom.document.querySelectorAll(`${root} [data-kind], ${root} ${VALUE}`)].filter((el) => !el.matches('[data-kind="goLink"], textarea') && el.offsetHeight > 0);
  const names = all.map((el) => `${el.closest("[data-sample]")?.dataset.sample ?? "?"}, ${el.closest("figure")?.dataset.state ?? "?"} (${[...el.querySelectorAll("[data-words]")].filter(seen).map((w) => w.textContent).join(" ")})`);
  for (const el of all) {
    for (const words of el.querySelectorAll("[data-words]")) {
      const texts = dom.document.createTreeWalker(words, 4);
      for (let t = texts.nextNode(); t; t = texts.nextNode()) t.nodeValue = (t.nodeValue ?? "").replace(/\S/g, "H");
    }
  }
  // A field's words are the browser's, with no box of their own to ask for.
  const FIELD = 'input:not([type="radio"], [type="checkbox"], [type="range"], [type="file"])';
  for (const field of dom.document.querySelectorAll(FIELD)) field.value = "HHH";
  for (const el of all) {
    const { y, height } = rectOf(el);
    const zoom = height / el.offsetHeight;
    el.style.position = "relative";
    el.style.top = `${(Math.round(y) - y) / zoom}px`;
  }
  const parts: Part[] = [];
  all.forEach((el, control) => {
    for (const words of el.querySelectorAll("[data-words]")) if (seen(words)) parts.push({ control, what: "words", name: "words", rect: rectOf(words) });
    if (el.matches(FIELD)) {
      // Inside its edge, which is ink too.
      const { x, y, width, height } = rectOf(el);
      parts.push({ control, what: "words", name: "words", rect: { x: x + EDGE, y: y + EDGE, width: width - 2 * EDGE, height: height - 2 * EDGE } });
    }
    for (const sign of el.querySelectorAll("svg")) if (seen(sign)) parts.push({ control, what: "sign", name: sign.matches(".rvtt-spin") ? "spinner" : "sign", rect: rectOf(sign) });
    for (const knob of el.querySelectorAll("[data-knob]")) parts.push({ control, what: "sign", name: "switch", rect: rectOf(knob.parentElement!) });
  });
  return { controls: all.map((el, i) => ({ name: names[i]!, kind: el.dataset.kind ?? "value", rect: rectOf(el) })), parts, height: dom.document.documentElement.scrollHeight, width: dom.innerWidth, pixels: dom.devicePixelRatio };
}

/** A field's border, its ring's inner line at 200% and a pixel to spare. */
const FIELD_EDGE = 6;
const PER_PX = 2;
/** As much of the page as one picture takes: Chrome draws no more than 16384 px at once. */
const SLICE = 4000;
/** Less of the ink's own color than this is the shade of an edge or a fill, not a stroke. */
const FAINT = 0.12;

/** The first and the last painted row of a part, in CSS px, to the share of a pixel its edge covers. A sign may fill most of its area, so its ground is the color in a corner. */
function inkOf(raw: Buffer, width: number, height: number, sign: boolean, from: { left: number; top: number; right: number; bottom: number }): { top: number; bottom: number } | null {
  const at = (x: number, y: number) => {
    const i = (y * width + x) * 3;
    return [raw[i]!, raw[i + 1]!, raw[i + 2]!] as const;
  };
  const left = Math.max(0, from.left);
  const right = Math.min(width, from.right);
  const top = Math.max(0, from.top);
  const bottom = Math.min(height, from.bottom);
  const counts = new Map<string, number>();
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) counts.set(at(x, y).join(), (counts.get(at(x, y).join()) ?? 0) + 1);
  const ground = sign ? at(left, top) : [...counts].sort((a, b) => b[1] - a[1])[0]?.[0].split(",").map(Number);
  if (!ground) return null;
  const rows = Array.from({ length: bottom - top }, (_, r) => {
    let most = 0;
    for (let x = left; x < right; x++) most = Math.max(most, Math.hypot(...at(x, top + r).map((c, i) => c - ground[i]!)));
    return most;
  });
  const full = Math.max(...rows);
  if (full < 20) return null;
  const share = rows.map((r) => r / full);
  const first = share.findIndex((s) => s > FAINT);
  const last = share.findLastIndex((s) => s > FAINT);
  return { top: top + first + 1 - share[first]!, bottom: top + last + share[last]! };
}

/** Every control under `root`, as painted. */
export async function readPainted(page: Page, root: string): Promise<Painted[]> {
  const { controls, parts, height, width, pixels } = await page.evaluate(find, [root, FIELD_EDGE] as [string, number]);
  if (pixels !== PER_PX) throw new Error(`the browser draws ${pixels} pixels for each CSS px, not ${PER_PX}`);
  const ink = new Map<Part, { top: number; bottom: number }>();
  // Slices overlap by more than the highest control, so each part is whole in one of them.
  for (let y = 0; y < height; y += SLICE - 400) {
    const { data, info } = await sharp(await page.screenshot({ fullPage: true, clip: { x: 0, y, width, height: Math.min(SLICE, height - y) } })).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    for (const part of parts) {
      const { rect } = part;
      if (ink.has(part) || rect.y - 2 < y || rect.y + rect.height + 2 > y + info.height / PER_PX) continue;
      const found = inkOf(data, info.width, info.height, part.what === "sign", {
        left: Math.floor(rect.x * PER_PX),
        right: Math.ceil((rect.x + rect.width) * PER_PX),
        // To the nearest row on both sides: a remainder of 0.01 px would else give one side a row more.
        top: Math.round((rect.y - 1 - y) * PER_PX),
        bottom: Math.round((rect.y + rect.height + 1 - y) * PER_PX),
      });
      if (found) ink.set(part, { top: found.top / PER_PX + y, bottom: found.bottom / PER_PX + y });
    }
  }
  return controls.map(({ name, kind, rect }, i) => {
    const mine = parts.filter((p) => p.control === i && ink.has(p));
    const words = mine.filter((p) => p.what === "words").map((p) => ink.get(p)!);
    const top = Math.min(...words.map((w) => w.top));
    const bottom = Math.max(...words.map((w) => w.bottom));
    return {
      name,
      kind,
      box: rect.y + rect.height / 2,
      words: words.length ? (top + bottom) / 2 : null,
      over: top - rect.y,
      under: rect.y + rect.height - bottom,
      signs: mine.filter((p) => p.what === "sign").map((p) => ({ name: p.name, middle: (ink.get(p)!.top + ink.get(p)!.bottom) / 2 })),
      unread: parts.filter((p) => p.control === i && !ink.has(p)).map((p) => p.name),
    };
  });
}

/** How far apart two pictures of one size are at the pixel where they differ most, in levels of 255. */
export async function apart(a: Buffer, b: Buffer): Promise<number> {
  const [one, other] = await Promise.all([a, b].map((png) => sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true })));
  if (one!.info.width !== other!.info.width || one!.info.height !== other!.info.height) return 255;
  return one!.data.reduce((most, level, i) => Math.max(most, Math.abs(level - other!.data[i]!)), 0);
}
