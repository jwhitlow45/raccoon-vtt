import "../../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { contrast } from "../../../lib/accent.ts";
import { PALETTES, SCHEMES } from "../../../lib/theme.ts";

const { tileBackground, tintOf, TINT_SHARE, TINTS } = await import("./tile.ts");

// OKLab, as CSS color-mix() does it, so the test measures the color the browser draws.

function toLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function fromLinear(v: number): number {
  const s = v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
  return Math.round(Math.min(1, Math.max(0, s)) * 255);
}

function oklab(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  const [r, g, b] = [toLinear((n >> 16) & 255), toLinear((n >> 8) & 255), toLinear(n & 255)];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

function hexOf(lab: [number, number, number]): string {
  const [L, A, B] = lab;
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return `#${rgb.map((v) => fromLinear(v).toString(16).padStart(2, "0")).join("")}`;
}

/** `share` of `a` mixed into `b` in OKLab, as `color-mix(in oklab, a share, b)`. */
function mixOklab(a: string, b: string, share: number): string {
  const x = oklab(a);
  const y = oklab(b);
  return hexOf([x[0] * share + y[0] * (1 - share), x[1] * share + y[1] * (1 - share), x[2] * share + y[2] * (1 - share)]);
}

/* The tiles (docs/design/design-v1-music-player.md 7, D-261102-967): a tint by the name, no art, and an icon that reads on every tint in both themes. */

describe("a tile's tint", () => {
  test("a name always gets the same tint, whatever its case, and names spread over the eight", () => {
    assert.equal(tintOf("Tavern night"), tintOf("Tavern night"));
    assert.equal(tintOf("TAVERN NIGHT"), tintOf("tavern night"), "two copies of one track look alike");
    const seen = new Set(["Battle", "Boss themes", "Tavern night", "Travel", "Harbor at dusk", "Castle chase", "Forest lament", "Crypt watch", "Market festival", "Swamp storm", "Road", "March"].map(tintOf));
    assert.ok(seen.size >= 5, `twelve names took only ${seen.size} tints`);
    for (const t of seen) assert.ok((TINTS as readonly string[]).includes(t));
  });

  test("the background is the tint mixed into the raised surface in OKLab, as the browser draws it", () => {
    assert.match(tileBackground("Road"), new RegExp(`^color-mix\\(in oklab, ${tintOf("Road")} 38%, var\\(--`));
    assert.equal(mixOklab("#ff0000", "#0000ff", 1), "#ff0000");
    assert.equal(mixOklab("#ff0000", "#0000ff", 0), "#0000ff");
    assert.equal(mixOklab("#808080", "#808080", 0.38), "#808080");
  });

  test("the icon, in the text color, reads at 3:1 at least on every tint in both themes", () => {
    for (const scheme of SCHEMES) {
      const palette = PALETTES[scheme];
      for (const tint of TINTS) {
        const ground = mixOklab(tint, palette.surfaceRaised, TINT_SHARE);
        const ratio = contrast(palette.text, ground);
        assert.ok(ratio >= 3, `${tint} in ${scheme}: ${ratio.toFixed(2)}:1 on ${ground}`);
      }
    }
  });
});
