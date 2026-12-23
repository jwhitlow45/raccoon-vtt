import "./testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { Page } = await import("./Field.tsx");
const { besideCheck, CHECK_WAIT, TurnstileWidget } = await import("./Turnstile.tsx");
const { setUiScale } = await import("../features/device/settings.ts");

const check = createElement(TurnstileWidget, { siteKey: "key", onToken() {} });

/** The style of the box Cloudflare draws into, which holds nothing of ours. */
function boxStyle(markup: string): string {
  const found = /<div style="position:relative"><div role="group" aria-label="Human check" tabindex="-1" style="([^"]*)"><\/div><\/div>/.exec(markup);
  assert.ok(found, markup);
  return found[1]!;
}

describe("the human check's box", () => {
  test("cancels the page's zoom, so Cloudflare's widget draws at its own size", () => {
    try {
      for (const [scale, cancel] of [[1.5, 1 / 1.5], [2, 0.5], [0.85, 1 / 0.85]] as const) {
        setUiScale(scale);
        const zoom = Number(/zoom:([\d.]+)/.exec(boxStyle(renderToStaticMarkup(createElement(Page, { children: check }))))?.[1]);
        assert.ok(Math.abs(zoom - cancel) < 1e-9, `at ${scale} the box draws at ${zoom * scale}`);
      }
      setUiScale(1);
      assert.doesNotMatch(renderToStaticMarkup(createElement(Page, { children: check })), /zoom/);
    } finally {
      setUiScale(1);
    }
  });

  test("cancels nothing where no page zooms, as on Admin, whatever size the device chose", () => {
    try {
      for (const scale of [0.85, 2] as const) {
        setUiScale(scale);
        assert.doesNotMatch(boxStyle(renderToStaticMarkup(check)), /zoom/);
      }
    } finally {
      setUiScale(1);
    }
  });

  test("reads its own width, not the widget's, and holds the widget's height", () => {
    const style = boxStyle(renderToStaticMarkup(check));
    assert.match(style, /contain:inline-size/);
    assert.match(style, /min-height:65px/);
  });
});

describe("a form's line beside the check", () => {
  test("asks to wait only for a check that may still finish, and every other error stays", () => {
    assert.equal(besideCheck(CHECK_WAIT, { failed: false }), CHECK_WAIT);
    assert.equal(besideCheck(CHECK_WAIT, { failed: true }), null, "the check says to reload the page, and waiting would bring nothing");
    assert.equal(besideCheck("Give the room a name, and enter yours.", { failed: true }), "Give the room a name, and enter yours.");
    assert.equal(besideCheck(null, { failed: true }), null);
  });
});
