import "./testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { ICON_NAMES, Icon } = await import("./Icon.tsx");

test("every icon draws and hides itself from screen readers", () => {
  for (const name of ICON_NAMES) {
    const markup = renderToStaticMarkup(createElement(Icon, { name }));
    assert.match(markup, /^<svg aria-hidden="true"/, name);
    assert.match(markup, /<(path|circle|rect)/, name);
  }
});
