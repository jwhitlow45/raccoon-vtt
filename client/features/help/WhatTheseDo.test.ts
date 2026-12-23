import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { barTerms, type TermId } from "./terms.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { Meanings, WhatTheseDo, WhatTheseDoChip } = await import("./WhatTheseDo.tsx");

function draw(what: typeof WhatTheseDo | typeof Meanings, terms: readonly TermId[], role: "dm" | "player" = "player"): string {
  const store = createStore(() => ({ you: { memberId: "m1", role } }));
  return renderToStaticMarkup(
    createElement(RoomScopeProvider, {
      scope: new RoomScope(),
      children: createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, assets: {} as never, children: createElement(what, { terms }) }),
    }),
  );
}
const named = (markup: string) => [...markup.matchAll(/<dt[^>]*>([^<]*)<\/dt><dd[^>]*>([^<]+)<\/dd>/g)].map((m) => m[1]);

/* The popover open and closed by a press is e2e/fe-sheet-terms.e2e.ts's. */

describe("What these do", () => {
  test("it lists the controls that show, in their order, and no others", () => {
    assert.deepEqual(named(draw(Meanings, barTerms(["conditions", "multiSelect"], { elevation: true, edits: true }))), ["Elevation", "Multi-select"]);
    assert.deepEqual(named(draw(Meanings, barTerms(["conditions", "multiSelect", "attach", "placeFreely"], { elevation: false, edits: true }))), ["Multi-select", "Attach", "Place freely"]);
  });

  test("nothing where none of the controls needs explaining", () => {
    assert.equal(draw(WhatTheseDo, []), "");
  });

  test("the token window's and the Ruler's have names of their own, each starting with the words it shows", () => {
    assert.match(draw(WhatTheseDo, ["elevation"]), /<button [^>]*aria-haspopup="dialog"[^>]*aria-label="What these do, token buttons"[^>]*>What these do<\/button>/);
    assert.doesNotMatch(draw(WhatTheseDoChip, ["keep"]), /token buttons/);
  });

  test("only a DM reads that with no way around their own ruler goes through the wall", () => {
    const own = "Where there is no way around, your own ruler goes through the wall until you share it.";
    assert.ok(draw(Meanings, ["straight", "walking", "keep"], "dm").includes(own));
    assert.ok(!draw(Meanings, ["straight", "walking", "keep"], "player").includes(own));
  });
});
