import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

const { createElement } = await import("react");
const { live } = await import("../components/testing/live.ts");
const { useStandsOver } = await import("./TokenActionBar.tsx");

type Coming = { over: boolean; measured: boolean };

/** Says which side of the stepper a row stands on, as TokenBarBody asks for each of its coming rows. */
function Row(props: { stands: boolean; coming: Coming }) {
  return createElement("p", null, useStandsOver(props.stands, props.coming) ? "over" : "under");
}

test("a row that comes with a step takes its side as it comes, holds it while it stands, and takes one anew the next time", () => {
  const at = (stands: boolean, over: boolean, measured = true) => createElement(Row, { stands, coming: { over, measured } });
  const page = live(at(false, true));
  const side = () => page.page.body.all().find((n) => n.type === "p")!.words;
  page.show(at(true, true));
  assert.equal(side(), "over");
  page.show(at(true, false));
  assert.equal(side(), "over", "the room it took itself, or a drawer opened after it, moves it nowhere");
  page.show(at(false, false));
  page.show(at(true, false));
  assert.equal(side(), "under");
  page.show(at(true, true));
  assert.equal(side(), "under");
});

test("a row there as the bar opens waits for the bar's own height, since the first one drawn is the last bar's", () => {
  const at = (over: boolean, measured: boolean) => createElement(Row, { stands: true, coming: { over, measured } });
  const page = live(at(true, false));
  const side = () => page.page.body.all().find((n) => n.type === "p")!.words;
  page.show(at(false, true));
  assert.equal(side(), "under", "settled by the measured height");
  page.show(at(true, true));
  assert.equal(side(), "under", "and held");
});
