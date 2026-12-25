import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createElement, Fragment, type FunctionComponent, type ReactNode } from "react";
import { boardPickFor, DrawnHeightsMemo } from "../../canvas/boardPick.ts";
import { TOP_DOWN } from "../../lib/view.ts";
import { RoomScope } from "../../state/scope.ts";
import { described, elements, markup, tower, words } from "../party/table.testutil.ts";
import { placersSlot } from "../placing/placers.ts";
import type { ToolContext } from "../tools.ts";
import { describePending, placementSlot, type Pending } from "./placement.ts";

/*
 * Add token says before the tap that a party character opens a floor to
 * players (docs/design/design-v1-prepared-party.md 3): in a second line of its
 * row, and in the description of its Place button and of the marker, which
 * place without a tap.
 */

const { placeTool } = await import("./placeTool.tsx");
const { PlaceMarkerHost } = await import("../placing/PlaceMarker.tsx");

type State = ReturnType<typeof tower>;
const THORN: Pending = { kind: "character", characterId: "thorn", name: "Thorn" };
const BREE: Pending = { kind: "character", characterId: "bree", name: "Bree" };
const marked = () => tower((s) => (s.characters.thorn!.party = true));

/** A page with Add token holding `pending`, its marker shown or not. */
function holding(pending: Pending, sceneId: string, marker = false): RoomScope {
  const scope = new RoomScope();
  const store = scope.get(placementSlot).store;
  store.setState({ pending, marker: marker ? { tool: placeTool.id, at: { x: 2.5, y: 2.5 }, steps: { x: 0, y: 0 }, edge: false, moved: true, sceneId } : null });
  // A static render reads a store's first state, so this one's is whatever it holds.
  Object.assign(store, { getInitialState: store.getState });
  return scope;
}

/** Add token's row, on a DM's device showing `sceneId`. */
function row(view: State, pending: Pending, sceneId: string, marker = false): { under: string | null; line: string; button: string } {
  const on = { sceneId, scope: holding(pending, sceneId, marker) };
  const Options = placeTool.Options as FunctionComponent;
  const html = markup(view, on, createElement(Options));
  // A static render measures nothing, so the strip draws no slot in the row, and the button is drawn by itself.
  const slots = elements(view, on, () => Options({}) as ReactNode)[0]!.props.slots as (false | undefined | { id: string; control: ReactNode })[];
  const place = markup(view, on, createElement(Fragment, null, slots.flatMap((s) => (s && s.id === "here" ? [s.control] : []))[0]));
  const under = /<span data-options-under="" style="([^"]*)">([^<]*)<\/span>/.exec(html);
  return {
    under: under ? words(under[2]!).trim() : null,
    line: words(/data-options-line="shown"[^>]*>(.*?)<\/div>/.exec(html)?.[1] ?? ""),
    button: described(place, /<button[^>]*>/),
  };
}

const ATTIC = "Players haven't reached Attic. Placing Thorn here opens it to them.";

describe("Add token's second line", () => {
  test("says which floor a character in the party opens, under what the tap does, and on the button that places without a tap", () => {
    const got = row(marked(), THORN, "a");
    assert.equal(got.under, ATTIC);
    assert.match(got.line, /the map to place Thorn\. Players haven't reached Attic\./, "in the polite line, after its words");
    assert.equal(got.button, ATTIC);
  });

  test("a character a player plays says it too, and one that counts for nobody does not", () => {
    assert.match(row(tower(), BREE, "a").under ?? "", /Placing Bree here opens it/);
    assert.deepEqual([row(tower(), THORN, "a").under, row(tower(), THORN, "a").button], [null, ""]);
  });

  test("a character the DM keeps is placed hidden until the DM turns that off, and then the row says what players will read of it, on every floor", () => {
    const kept = (image: boolean) => tower((s) => void (s.characters.thorn = { ...s.characters.thorn!, defaultImage: image ? { icon: "lorc/wolf-head", color: "#336699" } : undefined }));
    const SEEN = "Players will see this name and picture.";
    const slots = (view: State, pending: Pending) => {
      const on = { sceneId: "g", scope: holding(pending, "g") };
      const drawn = elements(view, on, () => (placeTool.Options as FunctionComponent)({}) as ReactNode)[0]!.props.slots as (false | undefined | { id: string; control: ReactNode })[];
      const hidden = drawn.flatMap((s) => (s && s.id === "hidden" ? [s] : []))[0];
      return { on, html: hidden ? markup(view, on, createElement(Fragment, null, hidden.control)) : null, press: () => (hidden!.control as { props: { on: boolean; onChange(on: boolean): void } }).props.onChange(false) };
    };
    const floors = ["g", "a", "camp"];
    for (const at of floors) {
      const hid = row(kept(true), THORN, at);
      assert.deepEqual([hid.under, hid.button], [null, ""], at);
      assert.match(hid.line, /the map to place Thorn, hidden\./);
    }
    const start = slots(kept(true), THORN);
    assert.match(start.html!, /aria-checked="true"/);
    assert.match(words(start.html!), /Hidden from players/);
    start.press();
    const open = { ...THORN, hidden: false } as Pending;
    assert.deepEqual(start.on.scope.get(placementSlot).store.getState().pending, open);
    assert.match(slots(kept(true), open).html!, /aria-checked="false"/);
    for (const at of floors) {
      const got = row(kept(true), open, at);
      assert.deepEqual([got.under, got.button], [SEEN, SEEN], at);
      assert.equal(row(kept(false), open, at).under, "Players will see this name.", at);
    }
    // One of the party has no such choice and is never hidden by it. One that joins the party meanwhile keeps the choice the DM made in sight.
    assert.equal(slots(marked(), THORN).html, null);
    assert.equal(slots(tower(), BREE).html, null);
    const on = { ...THORN, hidden: true } as Pending;
    assert.match(slots(marked(), on).html!, /aria-checked="true"/);
    assert.equal(row(marked(), on, "a").under, null, "placed hidden, it opens no floor");
  });

  test("one whose owner has left the room opens the floor and shows its name, and the row says both", () => {
    const left = tower((s) => void (s.characters.thorn = { ...s.characters.thorn!, ownerIds: ["gone"] }));
    assert.equal(row(left, { ...THORN, hidden: false } as Pending, "a").under, `${ATTIC} Players will see this name.`);
  });

  test("a character renamed while it waits for its tap goes by the new name in the row, on the button and at the marker, as its token will", () => {
    const view = marked();
    view.characters.thorn = { ...view.characters.thorn!, name: "Rowan" };
    const got = row(view, THORN, "a");
    assert.equal(got.under, "Players haven't reached Attic. Placing Rowan here opens it to them.");
    assert.match(got.line, /the map to place Rowan\./);
    assert.equal(got.button, got.under);
    assert.equal(describePending(THORN, view), "Rowan");
    delete view.characters.thorn;
    assert.equal(describePending(THORN, view), "Thorn", "gone, it keeps the name it had");
  });

  test("nothing on a floor the players reached, on another scene, or for a blank token", () => {
    assert.equal(row(marked(), THORN, "g").under, null);
    assert.equal(row(marked(), THORN, "camp").under, null);
    assert.equal(row(marked(), { kind: "blank", tokenKind: "pc" }, "a").under, null);
  });

  test("several placed at once are named as the row names them", () => {
    const batch: Pending = { kind: "batch", what: "Thorn and Bree", place: () => ({ placed: null, why: null }), preview: () => [], party: () => ["thorn", "bree"] };
    assert.equal(row(tower(), batch, "a").under, "Players haven't reached Attic. Placing Thorn and Bree here opens it to them.");
  });

  test("it stays under the line for the marker, and the marker's own description says it first", () => {
    const view = marked();
    const got = row(view, THORN, "a", true);
    assert.equal(got.under, ATTIC);
    assert.match(got.line, /^Arrow keys move the marker\./);
    const marker = (sceneId: string) => {
      const scope = holding(THORN, sceneId, true);
      const ctx = { scope, scene: view.scenes[sceneId]!, role: "dm", camera: () => ({ x: 0, y: 0, scale: 40 }), getState: () => ({ view, sceneId, local: { tool: placeTool.id } }), actions: { newId: () => "n" } } as unknown as ToolContext;
      placeTool.activate!(ctx);
      assert.ok(scope.get(placersSlot).has(placeTool.id));
      const camera = { x: 0, y: 0, scale: 40 };
      const pick = boardPickFor({ room: view, scene: ctx.scene, role: "dm", fog: true, view: TOP_DOWN, camera, lowPower: false }, new DrawnHeightsMemo());
      const chrome = { iso: false, rendered: camera, zoom: 1, pickOf: () => pick };
      const html = markup(view, { sceneId, scope }, createElement(PlaceMarkerHost, { ctx, tool: placeTool.id, scene: view.scenes[sceneId]!, view: TOP_DOWN, chrome, zoom: 1, viewportKey: "k" }));
      return described(html, /<div[^>]*data-place-marker[^>]*>/);
    };
    assert.ok(marker("a").startsWith(`${ATTIC} `), marker("a"));
    assert.ok(marker("g").length > 0);
    assert.doesNotMatch(marker("g"), /haven't reached/);
  });
});
