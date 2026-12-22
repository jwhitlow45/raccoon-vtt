import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { theme } from "../lib/theme.ts";
import { ACCENT_EDGE, ACCENT_FILL, buttonLook, choiceLook, EDGE_SHADOW, FOCUS_ON_ACCENT, PRESSED } from "./looks.ts";

/*
 * The focus ring of a control with an accent fill or an accent edge is the
 * text color, and a chosen option's edge is 2 px (a 1 px border and a 1 px
 * inset line). Every control that takes its look from looks.ts gets both.
 */

const ring = (look: object) => (look as Record<string, unknown>)["--rvtt-focus"];
const edge = (look: object) => (look as Record<string, unknown>)["--rvtt-edge"];

describe("the ring on an accent fill or edge", () => {
  test("is the text color unless a container picks its own", () => {
    assert.equal(FOCUS_ON_ACCENT, `var(--rvtt-focus-edge, ${theme.color.text})`);
    assert.equal(ring(ACCENT_FILL), FOCUS_ON_ACCENT);
    assert.equal(ring(ACCENT_EDGE), FOCUS_ON_ACCENT);
  });

  test("a primary button, whose fill is the accent, takes it", () => {
    assert.equal(ring(buttonLook("primary")), FOCUS_ON_ACCENT);
    assert.equal(edge(buttonLook("primary")), undefined, "its fill hides an edge, and its border is the fill's own");
  });

  test("every chosen look takes it, with the second pixel of edge", () => {
    for (const look of [PRESSED, choiceLook(true), buttonLook("secondary", { pressed: true }), buttonLook("quiet", { pressed: true })]) {
      assert.equal(ring(look), FOCUS_ON_ACCENT);
      assert.equal(edge(look), theme.color.accent);
      assert.equal(look.boxShadow, EDGE_SHADOW);
      assert.equal(look.border, `${theme.line.border}px solid ${theme.color.accent}`, "the border is 1 px, so the line is 2 px with the shadow");
    }
  });

  test("an unchosen, disabled or danger control keeps the accent ring", () => {
    for (const look of [
      buttonLook("secondary"),
      buttonLook("quiet"),
      buttonLook("danger"),
      buttonLook("danger", { armed: true }),
      buttonLook("primary", { disabled: true }),
      buttonLook("secondary", { disabled: true, pressed: true }),
      choiceLook(false),
      choiceLook(true, true),
    ]) {
      assert.equal(ring(look), undefined);
      assert.equal(edge(look), undefined);
      assert.equal(look.boxShadow, undefined);
    }
  });
});
