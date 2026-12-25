import "../../components/testing/register.ts";
import { withoutKept } from "../../components/testing/kept.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

const { renderToStaticMarkup } = await import("react-dom/server");
const { ForgetDialog } = await import("./ForgetQuestion.tsx");

function draw(sending: boolean, held: boolean) {
  const dialog = ForgetDialog({ sending, held, answer() {} });
  return { footer: renderToStaticMarkup(dialog.props.footer), body: renderToStaticMarkup(dialog.props.children) };
}

/** Each button's words, with what a tap on it finds. */
function buttons(html: string): string[] {
  return [...withoutKept(html).matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map(([, tag, inside]) => `${inside!.replace(/<[^>]*>/g, "")}${/ disabled=""/.test(tag!) ? " off" : ""}${/aria-busy="true"/.test(tag!) ? " busy" : ""}`);
}

test("FU39-B: Go ahead waits visibly for a builder hold, with Cancel still available", () => {
  const { footer, body } = draw(false, true);
  assert.deepEqual(buttons(footer), ["Cancel", "Go ahead off"]);
  assert.match(body, /role="status"[^>]*>Checking players&#x27; remembered map…<\/p>/);
});

test("FU39-B: the hold ending enables Go ahead, and sending keeps the existing busy state", () => {
  assert.deepEqual(buttons(draw(false, false).footer), ["Cancel", "Go ahead"]);
  assert.doesNotMatch(draw(false, false).body, /Checking players/);
  assert.deepEqual(buttons(draw(true, false).footer), ["Cancel off", "Go ahead busy"], "it keeps its words while it saves");
});

test("the memory warning covers both Play and Setup undo", () => {
  assert.match(draw(false, false).body, /neither Undo nor Undo setup in Setup history brings it back/);
});
