import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { RoomState } from "#shared/model.ts";
import { room } from "#shared/testutil.ts";
import { RoomScope } from "../../state/scope.ts";

/*
 * The Time panel drawn to markup (docs/design/design-v1-calendar.md 4,
 * docs/design/design-v1-sound-layout.md 3 and 7): the DM's start form with no
 * clock, the date and the controls with one, the five step buttons of one
 * size, and a player's date or the line that says the DM isn't sharing it.
 * Then where focus and the scroller go after this device's own start
 * (LP31-A-TIME-1).
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScopeProvider } = await import("../../state/scope.ts");
const { default: TimePanel, NOT_SHARING, landOnOwnStart } = await import("./TimePanel.tsx");

(globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

const CLOCK: NonNullable<RoomState["clock"]> = { id: "c1", rev: 1, t: 3 * 86_400 + 20 * 3_600, shown: true, calendar: { kind: "days" } };

function draw(role: "dm" | "player", clock: RoomState["clock"] | null): string {
  const view = { ...room(), clock: clock ?? undefined } as RoomState;
  const store = createStore(() => ({
    view,
    you: { memberId: role === "dm" ? "dm1" : "p1", role },
    roomId: "r1",
    sceneId: "s1",
    connection: "open",
    pending: [],
    online: [],
    serverOffset: 0,
    local: { selectedIds: [], multi: false },
  }));
  return renderToStaticMarkup(
    createElement(RoomScopeProvider, {
      scope: new RoomScope(),
      children: createElement(RoomProvider, {
        store: store as never,
        actions: { dispatch: () => 1, newId: () => "x" } as never,
        ui: { notify: () => {}, openPanel: () => {} } as never,
        assets: { url: () => "" } as never,
        children: createElement(TimePanel, {} as never),
      }),
    }),
  );
}

/** Every button in the steps' grid, by its words, with the style it draws. */
function steps(html: string): { words: string; style: string; expanded: string | null }[] {
  const group = /<div data-clock-steps=""[^>]*>([\s\S]*?<\/div>)/.exec(html)?.[1] ?? "";
  return [...group.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].map((m) => ({
    words: m[2]!.replace(/<[^>]+>/g, ""),
    style: /style="([^"]*)"/.exec(m[1]!)?.[1] ?? "",
    expanded: /aria-expanded="(true|false)"/.exec(m[1]!)?.[1] ?? null,
  }));
}

describe("the DM's Time", () => {
  test("no clock: the start form, and no date", () => {
    const html = draw("dm", null);
    assert.match(html, />Start the clock</);
    assert.doesNotMatch(html, /data-clock-date/);
  });

  test("a clock: the date and time, Move the clock on, Sharing, Calendar and Stop the clock, each heading a level under the panel's", () => {
    const html = draw("dm", CLOCK);
    assert.match(html, /data-clock-date=""[^>]*>Day 4</);
    const headings = [...html.matchAll(/<h(\d)[^>]*>([^<]*)<\/h\1>/g)].map((m) => `h${m[1]} ${m[2]}`);
    assert.deepEqual(headings, ["h3 Move the clock on", "h3 Sharing", "h3 Dawn and dusk"], "no h4 left from Ambiance's Time group");
  });

  test("Dawn and dusk reads the room's times with a Change button, and the part of the day follows them", () => {
    const plain = draw("dm", CLOCK);
    assert.match(plain, /data-clock-daylight=""[^>]*>6:00 AM and 6:00 PM</);
    assert.match(plain, />Change</);
    assert.match(plain, /Each lasts an hour\. They set the part of the day, To dawn, and the light of scenes that follow the time of day\./);
    const early = draw("dm", { ...CLOCK, t: 3 * 86_400 + 5 * 3_600 + 40 * 60, daylight: { dawn: 5 * 3_600 + 30 * 60, dusk: 19 * 3_600 } });
    assert.match(early, /data-clock-daylight=""[^>]*>5:30 AM and 7:00 PM</);
    assert.match(early, /data-clock-time=""[^>]*>5:40 AM, Dawn</);
  });

  test("the calendar and the two times wrap in the room beside their button, which never goes under them", () => {
    const html = draw("dm", CLOCK);
    for (const words of ["data-clock-calendar", "data-clock-daylight"]) assert.match(html, new RegExp(`<div style="flex:1 1 0;min-width:min-content;text-wrap:balance"><div ${words}=""`), words);
  });

  test("the five step buttons are one size in one grid, two by two in a side panel at its usual width, Other amount across its own row (D-261106-095)", () => {
    const html = draw("dm", CLOCK);
    const buttons = steps(html);
    assert.deepEqual(
      buttons.map((b) => b.words),
      ["10 minutes", "1 hour", "8 hours", "To dawn", "Other amount"],
    );
    // One look and no size of its own, so the grid alone says how wide each is.
    assert.equal(new Set(buttons.slice(0, 4).map((b) => b.style)).size, 1);
    const box = (style: string) => /min-height:[^;]+/.exec(style)?.[0];
    assert.deepEqual([box(buttons[4]!.style), buttons[4]!.expanded], [box(buttons[0]!.style), "false"]);
    assert.ok(box(buttons[0]!.style), "a step's height is read");
    assert.match(html, /<div style="grid-column:1 \/ -1;display:grid"><button[^>]*aria-expanded="false"/);
    const least = Number(/repeat\(auto-fill, minmax\(max\((\d+)px/.exec(html)![1]);
    assert.ok(2 * least + 8 <= 296, "two fit beside each other in a panel 328 px wide, 16 px in at each side");
  });
});

describe("a player's Time", () => {
  test("with the clock shared: the date and time, and no controls", () => {
    const html = draw("player", CLOCK);
    assert.match(html, /data-clock-date=""[^>]*>Day 4</);
    assert.doesNotMatch(html, /Move the clock on|Start the clock|Stop the clock|Dawn and dusk/);
  });

  test("left open after the DM stops sharing: it says so", () => {
    const html = draw("player", null);
    assert.equal(NOT_SHARING, "The DM isn't sharing the date and time now.");
    assert.match(html, /The DM isn&#x27;t sharing the date and time now\./);
  });
});

describe("after this device's own Start the clock (LP31-A-TIME-1)", () => {
  /** A date block and a page that record what is done to them, in order, with the later step held until `settle`. */
  function page(connected = true) {
    const done: string[] = [];
    const waiting: (() => void)[] = [];
    const el = {
      isConnected: connected,
      focus: (options?: FocusOptions) => done.push(`focus ${JSON.stringify(options ?? null)}`),
    };
    const env = {
      later: (run: () => void) => void waiting.push(run),
      bring: (target: unknown) => void done.push(target === el ? "bring" : "bring elsewhere"),
      takeOver: (target: unknown) => void done.push(target === el ? "take over" : "take over elsewhere"),
    };
    const settle = () => {
      for (const run of waiting.splice(0)) run();
    };
    return { el, env, done, settle };
  }

  test("once its clock shows, the date comes into view, the scroller counts as taken, then the date takes focus without a scroll of its own", () => {
    const p = page();
    const startedHere = { current: "c1" as string | null };
    landOnOwnStart(startedHere, "c1", p.el, p.env);
    assert.deepEqual(p.done, [], "nothing before the commit's own layout effects end");
    p.settle();
    assert.deepEqual(p.done, ["bring", "take over", 'focus {"preventScroll":true}']);
    assert.equal(startedHere.current, null, "acted on once");
  });

  test("a clock started on another device, or none asked for here, moves nothing", () => {
    for (const asked of [null, "c2"]) {
      const p = page();
      const startedHere = { current: asked };
      landOnOwnStart(startedHere, "c1", p.el, p.env);
      p.settle();
      assert.deepEqual(p.done, [], `asked for ${asked}`);
      assert.equal(startedHere.current, asked, "a start still on its way keeps waiting for its own clock");
    }
  });

  test("a later commit with the same clock does nothing more", () => {
    const p = page();
    const startedHere = { current: "c1" as string | null };
    landOnOwnStart(startedHere, "c1", p.el, p.env);
    p.settle();
    landOnOwnStart(startedHere, "c1", p.el, p.env);
    p.settle();
    assert.equal(p.done.length, 3);
  });

  test("a date block gone before the commit settles, or never drawn, is left alone", () => {
    const gone = page(false);
    landOnOwnStart({ current: "c1" }, "c1", gone.el, gone.env);
    gone.settle();
    assert.deepEqual(gone.done, []);
    const none = page();
    const startedHere = { current: "c1" as string | null };
    landOnOwnStart(startedHere, "c1", null, none.env);
    none.settle();
    assert.deepEqual(none.done, []);
    assert.equal(startedHere.current, null);
  });

  test("the date block is a place to land, out of the tab order, and the panel wires the start to it", () => {
    assert.match(draw("dm", CLOCK), /<div tabindex="-1" role="status" aria-live="polite"/);
    const source = readFileSync(new URL("./TimePanel.tsx", import.meta.url), "utf8");
    assert.ok(source.includes("<StartClock onStart={(id) => void (startedHere.current = id)} />"), "the start form names its clock to the panel");
    assert.ok(source.includes("if (clockId !== null) landOnOwnStart(startedHere, clockId, dateBlock.current);"), "the panel lands as its clock changes");
    assert.ok(source.includes("<div ref={dateBlock} tabIndex={-1} role=\"status\""), "on the date block");
    const start = readFileSync(new URL("./StartClock.tsx", import.meta.url), "utf8");
    assert.match(start, /const id = actions\.newId\(\);\s*props\.onStart\(id\);\s*actions\.dispatch\(withClaim\(\{ t: "clock\.start", id,/, "told before the op is sent, so the predicted clock already finds it");
  });
});
