import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { HoldStill } from "./holdStill.ts";

/*
 * A pressed Add one row stands still while its press draws a card, "Name
 * it to save it." and a limit's line above it: the order of the steps, the
 * zoom, and the spacer where the content is too short to scroll.
 */

/** A pane with a row in it, over which a press that takes effect draws `adds` px. `grows` is a bottom sheet under its cap, which grows upward for them, so the row stays put on screen. */
function pane(opts: { zoom?: number; content?: number; client?: number; scrollTop?: number; rowAt?: number; grows?: boolean } = {}) {
  const { zoom = 1, client = 600, rowAt = 300, grows = false } = opts;
  const steps: string[] = [];
  const state = { above: 0, spacer: 0, top: opts.scrollTop ?? 0, content: opts.content ?? 2000 };
  const style = { overflowAnchor: "", scrollPaddingTop: "" };
  const scroller = {
    style,
    get clientHeight() {
      return grows ? client + state.above : client;
    },
    // As a browser's: never less than the client height, so content shorter than the pane reads as exactly the pane.
    get scrollHeight() {
      return Math.max(this.clientHeight, state.content + state.above + state.spacer);
    },
    get scrollTop() {
      return state.top;
    },
    set scrollTop(v: number) {
      state.top = Math.max(0, Math.min(v, this.scrollHeight - this.clientHeight));
      steps.push(`scroll(anchor ${style.overflowAnchor || "auto"})`);
    },
  };
  const top = () => (rowAt + (grows ? 0 : state.above) - state.top) * zoom;
  const row = { id: "goblin" };
  const hold = new HoldStill<typeof row>({
    top,
    scroller: () => scroller,
    zoom: () => zoom,
    spacer: (px) => {
      state.spacer = px;
      steps.push(`spacer ${px}`);
      // A browser stops the scroll where shorter content ends.
      state.top = Math.min(state.top, scroller.scrollHeight - scroller.clientHeight);
    },
  });
  return {
    hold,
    row,
    steps,
    style,
    state,
    top,
    /** A press that draws `adds` px above the row, then React's commit and the layout effect after it. */
    press(adds: number) {
      const took = hold.press(row, () => {
        steps.push(`edit(anchor ${style.overflowAnchor || "auto"})`);
        return true;
      });
      state.above += adds;
      hold.settle();
      return took;
    },
  };
}

describe("holding a pressed row still", () => {
  test("the browser's own anchoring is off from the press until the scroll is done, then back as it was", () => {
    const p = pane({ scrollTop: 100 });
    p.style.overflowAnchor = "auto";
    assert.equal(p.press(94), true);
    assert.deepEqual(p.steps, ["edit(anchor none)", "scroll(anchor none)"]);
    assert.equal(p.style.overflowAnchor, "auto", "its prior inline value back");
  });

  test("the row stands where it stood, to the px, with room, at every interface size, and on short content", () => {
    for (const opts of [{ scrollTop: 200 }, { zoom: 1.3, scrollTop: 40.5 }, { zoom: 2, scrollTop: 100 }, { content: 500 }, { content: 300 }, { zoom: 2, content: 200 }]) {
      const p = pane(opts);
      const before = p.top();
      p.press(94);
      assert.ok(Math.abs(p.top() - before) <= 1, `${JSON.stringify(opts)}: ${before} then ${p.top()}`);
    }
  });

  test("short content takes exactly the spacer the scroll needs, and later presses add to it only what they need", () => {
    // 300 of content in a 600 pane: after 94 more it is 394, and scrolling 94 needs 694.
    const p = pane({ content: 300 });
    p.press(94);
    assert.equal(p.state.spacer, 300);
    assert.equal(p.state.top, 94);
    p.steps.length = 0;
    p.press(0);
    assert.deepEqual(p.steps, ["edit(anchor none)"], "a second creature on the same card moves nothing");
    p.press(20);
    assert.deepEqual([p.state.top, p.state.spacer], [114, 300]);
  });

  test("a sheet that grew upward for the card scrolls nothing", () => {
    const p = pane({ grows: true });
    const before = p.top();
    p.press(94);
    assert.equal(p.top(), before);
    assert.deepEqual(p.steps, ["edit(anchor none)"]);
  });

  test("a press the draft refused puts the anchoring back at once, and a later commit scrolls nothing for it", () => {
    const p = pane({ scrollTop: 100 });
    p.style.overflowAnchor = "auto";
    assert.equal(p.hold.press(p.row, () => false), false);
    assert.equal(p.style.overflowAnchor, "auto");
    p.state.above = 50;
    p.hold.settle();
    assert.equal(p.state.top, 100);
  });

  test("a commit with no press behind it scrolls nothing, a card removed from the editor among them", () => {
    const p = pane({ scrollTop: 100 });
    p.press(94);
    p.steps.length = 0;
    p.state.above = 0;
    p.hold.settle();
    assert.deepEqual(p.steps, []);
  });

  test("another list takes the spacer back, once", () => {
    const p = pane({ content: 300 });
    p.press(94);
    p.steps.length = 0;
    p.hold.letGo();
    p.hold.letGo();
    assert.deepEqual(p.steps, ["spacer 0"]);
    assert.equal(p.state.spacer, 0);
  });

  test("a panel that goes before the commit gives the anchoring back", () => {
    const p = pane();
    p.style.overflowAnchor = "auto";
    p.hold.press(p.row, () => true);
    assert.equal(p.style.overflowAnchor, "none");
    p.hold.unmount();
    assert.equal(p.style.overflowAnchor, "auto");
  });

  test("a row in no pane still takes its press", () => {
    let edits = 0;
    const hold = new HoldStill<object>({ top: () => 0, scroller: () => null, zoom: () => 1, spacer: () => assert.fail("no spacer") });
    assert.equal(hold.press({}, () => ++edits > 0), true);
    hold.settle();
    assert.equal(edits, 1);
  });
});
