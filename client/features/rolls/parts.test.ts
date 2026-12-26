import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { theme } from "../../lib/theme.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { Icon } = await import("../../components/Icon.tsx");
const { SIGNS } = await import("../../components/kinds/signs.ts");
const { CardFold } = await import("./parts.tsx");

/** The first line of a card in the alerts column: one button that folds the card. */
const line = (over: { open: boolean; last?: boolean }) => renderToStaticMarkup(createElement(CardFold, { buttonRef: null, onToggle() {}, children: "Falling", ...over }));

const drawing = (name: (typeof SIGNS)["opens" | "opened"]) => / d="([^"]*)"/.exec(renderToStaticMarkup(createElement(Icon, { name })))![1]!;

test("a card's first line is one 44 px button in an OpenLine's look, whose arrow points down while the card is shut", () => {
  const shut = line({ open: false });
  assert.match(shut, new RegExp(`^<button type="button" data-kind="openLine" data-taps="" [^>]*aria-expanded="false"[^>]*min-height:${theme.touch}px[^>]*>Falling<svg`));
  assert.ok(shut.includes(drawing(SIGNS.opens)));
  const open = line({ open: true });
  assert.match(open, /aria-expanded="true"/);
  assert.ok(open.includes(drawing(SIGNS.opened)));
});

test("its arrow ends on the card's edge only where nothing stands after it", () => {
  assert.match(line({ open: true, last: true }), /<svg[^>]*margin-inline-end:-/);
  assert.doesNotMatch(line({ open: true }), /margin-inline-end/);
});
