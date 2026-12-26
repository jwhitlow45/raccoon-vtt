import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";

const { createElement: h } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { Held } = await import("../../components/Held.tsx");
const { PresetSlider } = await import("./PresetSlider.tsx");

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

  test("none is picked while the value lies between two", () => {
    assert.deepEqual(picked(draw(3)), []);
  });

  test("a held group turns the slider and every mark off", () => {
    const inputs = [...draw(2, true).matchAll(/<input [^>]*>/g)].map((m) => m[0]);
    assert.equal(inputs.length, 1 + PRESETS.length);
    for (const input of inputs) assert.match(input, /disabled=""/);
  });
});
