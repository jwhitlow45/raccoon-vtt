import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";

const { createElement: h } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { Held } = await import("../../components/Held.tsx");
const { markWidths, PresetSlider } = await import("./PresetSlider.tsx");

const PRESETS = [
  { label: "None", value: 0 },
  { label: "Few", value: 2 },
  { label: "Many", value: 6 },
];
const draw = (value: number, held = false) => renderToStaticMarkup(h(Held, { held, children: h(PresetSlider, { name: "Traps", value, min: 0, max: 6, step: 1, presets: PRESETS, words: "About 2 traps", onChange: () => {} }) }));
const picked = (markup: string) => [...markup.matchAll(/<input type="radio"[^>]*>/g)].map((m) => m[0]).filter((radio) => radio.includes("checked")).map((radio) => /value="([^"]*)"/.exec(radio)?.[1]);

describe("a slider's named marks", () => {
  test("are one choice on one line under the slider, with the mark picked that the value stands on", () => {
    const markup = draw(2);
    const frame = /<div role="radiogroup" aria-label="Traps marks"[^>]*>/.exec(markup)?.[0];
    assert.ok(frame, "one group, named after the slider");
    assert.match(frame, /data-kind-frame=""/);
    assert.match(frame, /flex-wrap:nowrap/);
    assert.deepEqual(picked(markup), ["2"]);
  });

  test("the names between the ends stand in the middle under their marks", () => {
    // On a slider 416 px long, whose thumb has 400 px to go.
    const middles = (values: readonly number[], max: number) => {
      let left = 0;
      return markWidths(values.map((value) => ({ label: `${value}`, value })), 0, max).map(({ is }) => {
        const [, share, ends] = /^calc\((\S+) \* \(100% - 16px\) \+ (\S+)px\)$/.exec(is)!;
        const wide = Number(share) * 400 + Number(ends);
        left += wide;
        return Math.round(left - wide / 2);
      });
    };
    const marks = (values: readonly number[], max: number) => values.map((v) => Math.round(8 + (v / max) * 400));
    for (const [values, max] of [[[0, 25, 50, 100], 100], [[0, 2, 4, 6], 6], [[0, 1, 2, 4], 6], [[0, 10, 25, 50, 75], 75]] as const) {
      assert.deepEqual(middles(values, max).slice(1, -1), marks(values, max).slice(1, -1), `marks ${values.join(", ")}`);
    }
    for (const style of [/flex:0 \d+ max\(44px, calc\(/g, /min-width:min-content/g]) assert.equal(draw(2).match(style)?.length, PRESETS.length, String(style));
  });

  test("a name never reaches the next mark, however far apart the marks before it are", () => {
    const share = ({ is }: { is: string }) => Number(/^calc\((\S+) /.exec(is)![1]);
    const widths = markWidths([{ label: "None", value: 0 }, { label: "Half", value: 50 }, { label: "Most", value: 60 }, { label: "All", value: 100 }], 0, 100).map(share);
    assert.ok(widths.every((w) => w > 0), widths.join(", "));
    assert.ok(widths[0]! + widths[1]! < 0.6, "Half ends before Most's mark");
  });

  test("none is picked while the value lies between two", () => {
    assert.deepEqual(picked(draw(3)), []);
  });

  test("a held group turns the slider and every mark off", () => {
    const inputs = [...draw(2, true).matchAll(/<input [^>]*>/g)].map((m) => m[0]);
    assert.equal(inputs.length, 1 + PRESETS.length);
    for (const input of inputs) assert.match(input, /disabled=""/);
  });
});
