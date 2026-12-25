import "../testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

/* A button in a line with no room to spare, such as Next beside the name of who acts, takes no more of it for the wait's spinner. */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { Act, Main } = await import("./index.ts");

/** What is laid out in the button, whichever of it shows: a sign and a word side by side, or one of them. */
const laid = (markup: string) => new Set([...markup.matchAll(/((?:<svg[\s\S]*?<\/svg>)?)<span data-words=""[^>]*>([^<]*)</g)].map((m) => (m[1] && m[2] ? `sign ${m[2]}` : m[2] || "sign")));
const tag = (markup: string) => /<button[^>]*>/.exec(markup)![0];

test("a spinner in the words' place keeps no room beside them, and the button keeps its name", () => {
  for (const kind of [Main, Act]) {
    const draw = (busy: boolean, busyIn?: "words") => renderToStaticMarkup(createElement(kind, { faces: [{ words: "Start" }, { words: "Next" }], busy, busyWords: "Moving", busyIn, onClick() {}, children: "Next" }));
    assert.ok(laid(draw(false)).has("sign Next"), "a button with room to spare keeps the spinner's");
    for (const busy of [false, true]) {
      const markup = draw(busy, "words");
      assert.ok(![...laid(markup)].some((face) => face.startsWith("sign ")), `busy ${busy}: ${[...laid(markup)].join(", ")}`);
      assert.ok(laid(markup).has("Start") && laid(markup).has("Next"), "its words hold the width, unseen ones too");
      assert.ok(tag(markup).includes('aria-label="Next"'), tag(markup));
    }
    assert.ok(draw(true, "words").split("data-kept")[0]!.includes("<svg"), "the spinner shows");
  }
});
