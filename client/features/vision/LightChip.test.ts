import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { MAX_LIGHT_FT } from "#shared/model.ts";
import { clampFeet } from "./presets.ts";

const { stepFeet, takesFeet } = await import("./LightChip.tsx");

describe("a light's feet fields", () => {
  test("take digits with one point at most, and nothing clampFeet would read as no light", () => {
    for (const text of ["", "0", "20", "7.5", "7.", ".5", "0005"]) assert.equal(takesFeet(text), true, text);
    for (const text of ["2x", "20ft", "-5", "+5", "1e2", "7.5.", "1 0", "٣", "Infinity"]) assert.equal(takesFeet(text), false, text);
    assert.equal(clampFeet(Number("20ft")), 0, "what a letter would do to the light");
  });

  test("Up and Down go to the next multiple of 5, as the browser stepped them", () => {
    assert.equal(stepFeet("20", 1), "25");
    assert.equal(stepFeet("20", -1), "15");
    assert.equal(stepFeet("22", 1), "25");
    assert.equal(stepFeet("22", -1), "20");
    assert.equal(stepFeet("7.5", 1), "10");
    assert.equal(stepFeet("7.5", -1), "5");
  });

  test("a step stays between 0 and the largest radius, and starts an empty box from 0", () => {
    assert.equal(stepFeet("0", -1), "0");
    assert.equal(stepFeet("3", -1), "0");
    assert.equal(stepFeet(String(MAX_LIGHT_FT), 1), String(MAX_LIGHT_FT));
    assert.equal(stepFeet("500", -1), String(MAX_LIGHT_FT));
    for (const text of ["", "."]) {
      assert.equal(stepFeet(text, 1), "5");
      assert.equal(stepFeet(text, -1), "0");
    }
  });
});
