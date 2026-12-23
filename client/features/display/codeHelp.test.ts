import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const { default: DisplayPages } = await import("./DisplayPages.tsx");
const { CodeCard } = await import("../dm/TableDisplay.tsx");
const { theme } = await import("../../lib/theme.ts");

/** A digit or the code itself as the markup writes it: in the code's font, with the slashed zero asked for. */
const face = `font-family:${theme.font.mono.replaceAll('"', "&quot;")};font-variant-numeric:slashed-zero`;
const digit = (d: string) => `<span style="${face}">${d}</span>`;

const text = (markup: string) => markup.replace(/<[^>]*>/g, "");

describe("the code page's help", () => {
  const markup = renderToStaticMarkup(createElement(DisplayPages, { roomId: null, hash: "" }));

  test("says what a code is made of, after the field and before Connect", () => {
    const help = /<p id="display-code-help"[^>]*>.*?<\/p>/.exec(markup);
    assert.ok(help, "the help line");
    assert.equal(text(help[0]), "A code has no letters O, I or L. Typed, they count as 0 and 1.");
    assert.ok(help.index > markup.indexOf("<input"), "under the field");
    assert.ok(help.index < markup.indexOf('type="submit"'), "before Connect");
  });

  test("describes the field", () => {
    assert.match(markup, /<input[^>]*aria-describedby="display-code-help"/);
  });

  test("names its digits in the code's font, and the field slashes its zero", () => {
    assert.ok(markup.includes(`${digit("0")} and ${digit("1")}`), "the digits");
    assert.ok(/<input[^>]*>/.exec(markup)![0].includes(face), "the field");
  });
});

describe("the DM's code card", () => {
  const card = (msFromNow: number) =>
    renderToStaticMarkup(
      createElement(CodeCard, {
        code: { code: "K0QH2MXA4F", link: "/display#code=K0QH2MXA4F", expiresAt: new Date(Date.now() + msFromNow).toISOString() },
        minting: false,
        onAnother() {},
        onDone() {},
      }),
    );
  const line = "0 is zero and 1 is one. A code has no letters O, I or L.";

  test("says what a code is made of, right under the code", () => {
    const markup = card(600_000);
    const after = markup.slice(markup.indexOf("</strong>") + "</strong>".length);
    const help = /^<p[^>]*>.*?<\/p>/.exec(after);
    assert.ok(help, "a line right under the code");
    assert.equal(text(help[0]), line);
    assert.ok(help[0].includes(`${digit("0")} is zero and ${digit("1")} is one`), "the digits in the code's font");
  });

  test("shows the code with a slashed zero", () => {
    assert.ok(/<strong[^>]*>/.exec(card(600_000))![0].includes(face));
  });

  test("drops the line with an expired code", () => {
    assert.equal(text(card(-1000)).includes(line), false);
  });
});
