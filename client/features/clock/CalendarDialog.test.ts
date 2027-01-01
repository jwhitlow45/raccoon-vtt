import { page, PageElement, PageInput, pointer, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import type { FunctionComponent } from "react";
import { clockNow } from "#shared/calendar.ts";
import type { Calendar, RoomState } from "#shared/model.ts";
import { clientOpSchema, type ClientOp, type OpOf } from "#shared/protocol.ts";
import { entry } from "#shared/testutil.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";
import { CHANGED_UNDER_DATE, CLOSED, GONE, LOST, unsavedText } from "../edits/kept.ts";
import { Server, Window } from "../edits/testing.ts";

/** The Calendar dialog over a room that another DM changes while it is open (docs/design/design-v1-one-roll-once.md 3, edits/testing.ts). */

const { createElement } = await import("react");
const { button, clear, draw, field, figures, words, write } = await import("../edits/drawing.testing.ts");
const { default: TimePanel } = await import("./TimePanel.tsx");

// The test page has no layout.
Object.assign(globalThis, { getComputedStyle: () => ({ overflowY: "visible", width: "0px", getPropertyValue: () => "" }), ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
Object.assign(PageElement.prototype, { scrollIntoView() {} });
afterEach(clear);

const DAY = 86_400;
const months = (...names: string[]): Calendar => ({ kind: "months", months: names.map((name) => ({ name, days: 30 })) });
const BOTH = "The calendar has changed where you changed it. Save shows both versions to choose from.";

function table(calendar: Calendar = months("Frost", "Thaw"), over: Partial<RoomState> = {}): Window {
  const server = new Server();
  server.state = { ...server.state, clock: { id: "c1", rev: 1, t: 8 * 3_600, shown: true, calendar }, ...over };
  return new Window(server);
}
const dialog = () => page.querySelectorAll("dialog").length > 0;
const says = () => page.querySelectorAll("p").map((p) => p.textContent);
const clock = (w: Window) => w.server.state.clock!;
const updates = (w: Window) => w.sent.filter((op): op is OpOf<"clock.update"> => op.t === "clock.update");

async function opens(w: Window): Promise<void> {
  await draw(w, () => createElement(TimePanel as FunctionComponent));
  await pointer(button("Calendar…")!);
  assert.ok(dialog(), "the set-up: it opens");
}
const press = (name: string) => pointer(button(name)!, { at: performance.now() + PRESS_AGAIN_MS + 100 });
const another = async (w: Window, ...ops: ClientOp[]) => {
  for (const op of ops) w.server.change(op);
  w.hear();
  await settled();
};
const answered = async (w: Window) => {
  w.answerAll();
  await settled();
};
/** Nothing of the dialog's went out in a shape the room cannot read. */
const readable = (w: Window) => assert.ok(w.sent.every((op) => clientOpSchema.safeParse(op).success));

describe("the calendar saved", () => {
  test("names its clock and what it was made from, waits for the answer with its fields held, and closes", async () => {
    const w = table();
    await opens(w);
    await write(field("Month 1 name"), "Rime");
    await press("Save");
    assert.deepEqual([updates(w).length, updates(w)[0]!.clock, updates(w)[0]!.calendar, updates(w)[0]!.at], [1, "c1", months("Rime", "Thaw"), undefined]);
    assert.match(updates(w)[0]!.expect!.calendar!, /^[0-9a-f]{12}$/);
    assert.deepEqual([dialog(), page.querySelectorAll("fieldset").some((f) => f.hasAttribute("disabled")), w.device.items.size], [true, true, 1]);
    await answered(w);
    assert.deepEqual([clock(w).calendar, dialog(), w.says(), w.device.items.size], [months("Rime", "Thaw"), false, [], 0]);
    readable(w);
  });

  test("with nothing changed sends nothing and closes", async () => {
    const w = table();
    await opens(w);
    await press("Save");
    assert.deepEqual([w.sent, dialog()], [[], false]);
  });

  test("that another DM saved first stays open with both, goes back to the fields, and replaces theirs only once its writer says so", async () => {
    const w = table();
    await opens(w);
    await write(field("Month 1 name"), "Rime");
    w.server.change({ t: "clock.update", calendar: months("Frost", "Bloom") });
    await press("Save");
    await answered(w);
    assert.deepEqual(clock(w).calendar, months("Frost", "Bloom"));
    assert.deepEqual(figures(), ["In the roomFrost, 30 daysBloom, 30 days", "YoursRime, 30 daysThaw, 30 days"]);
    assert.ok(says().includes("The room's version changed too. The one you use replaces the other."));
    assert.deepEqual([w.says(), w.device.items.size, button("Use the room's"), button("Keep both")], [[], 1, undefined, undefined]);
    await press("Back to editing");
    assert.equal(field("Month 1 name").value, "Rime");
    await press("Save");
    await press("Use yours");
    await answered(w);
    assert.deepEqual([clock(w).calendar, dialog(), w.device.items.size], [months("Rime", "Thaw"), false, 0]);
    readable(w);
  });

  test("says so while it is open, and one nobody typed in shows the calendar as it is by now", async () => {
    const w = table();
    await opens(w);
    await another(w, { t: "clock.update", calendar: months("Rime") });
    assert.deepEqual([field("Month 1 name").value, field("Month 2 name"), words().filter((t) => t.startsWith("The calendar"))], ["Rime", undefined, []]);
    await write(field("Month 1 name"), "Gale");
    await another(w, { t: "clock.update", calendar: months("Bloom") });
    assert.ok(words().includes(BOTH));
    assert.equal(field("Month 1 name").value, "Gale");
    await press("Save");
    assert.deepEqual([w.sent.length, figures().length], [0, 2], "known before it is sent");
    await press("Discard yours");
    await press("Discard yours");
    assert.deepEqual([w.sent, dialog(), w.device.items.size], [[], false, 0]);
  });

  test("closed as it is on its way lands, and says so", async () => {
    const w = table();
    await opens(w);
    await write(field("Month 1 name"), "Rime");
    await press("Save");
    await press("Cancel");
    assert.deepEqual([dialog(), w.says()], [false, ["The calendar is still saving."]]);
    await answered(w);
    assert.deepEqual(clock(w).calendar, months("Rime", "Thaw"));
  });
});

describe("a date of its own", () => {
  const typed = async (w: Window) => {
    await opens(w);
    await write(field("Day"), "20");
    await press("Save");
  };

  test("is saved whatever the time is by then, as in a running fight, with the line this device knows for its own", async () => {
    const w = table(undefined, { encounter: { rev: 1, round: 1, activeEntryId: null, entries: [], startSeq: 5 } });
    await opens(w);
    await write(field("Day"), "20");
    await another(w, { t: "clock.advance", by: 60 });
    await press("Save");
    w.server.change({ t: "clock.advance", by: 60 });
    await answered(w);
    const [op] = updates(w);
    assert.deepEqual([op!.calendar, op!.clock, typeof op!.claim, dialog(), w.says()], [undefined, "c1", "string", false, []]);
    assert.equal(Math.floor(clockNow(clock(w), w.server.state.encounter) / DAY), 19);
    assert.ok(w.server.state.log.some(({ data }) => data?.type === "clock" && data.claim === op!.claim));
    readable(w);
  });

  test("asks where the calendar under it changed, before it goes out or as it does, and goes as it was typed once its writer says so", async () => {
    for (const heard of [true, false]) {
      const w = table();
      await opens(w);
      await write(field("Day"), "20");
      w.server.change({ t: "clock.update", calendar: months("Rime") });
      if (heard) w.hear();
      await settled();
      assert.equal(words().includes(CHANGED_UNDER_DATE), heard);
      await press("Save");
      await answered(w);
      assert.deepEqual([clock(w).t, figures()], [8 * 3_600, ["YoursFrost 20, 0, 8:00 AM"]]);
      assert.ok(says().includes(CHANGED_UNDER_DATE));
      assert.equal(button("Use yours"), undefined);
      await press("Save yours");
      await answered(w);
      assert.deepEqual([clock(w).t, clock(w).calendar, dialog()], [19 * DAY + 8 * 3_600, months("Rime"), false]);
      const claims = updates(w).map((op) => op.claim);
      assert.equal(new Set(claims).size, 1, "sent again with the same claim");
      readable(w);
      await clear();
    }
  });

  test("goes the way of the calendar it was typed with", async () => {
    for (const choice of ["Use yours", "Discard yours"]) {
      const w = table();
      await opens(w);
      await write(field("Month 1 name"), "Rime");
      await write(field("Day"), "20");
      w.server.change({ t: "clock.update", calendar: months("Bloom") });
      await press("Save");
      await answered(w);
      assert.deepEqual(figures(), ["In the roomBloom, 30 days", "YoursRime, 30 daysThaw, 30 days", "YoursRime 20, 0, 8:00 AM"]);
      await press(choice);
      if (choice === "Discard yours") await press(choice);
      await answered(w);
      assert.deepEqual([clock(w).calendar, clock(w).t], choice === "Use yours" ? [months("Rime", "Thaw"), 19 * DAY + 8 * 3_600] : [months("Bloom"), 8 * 3_600]);
      assert.equal(dialog(), false);
      await clear();
    }
  });

  test("lands with a calendar another DM made the same meanwhile", async () => {
    const w = table();
    await opens(w);
    await write(field("Month 1 name"), "Rime");
    await write(field("Day"), "20");
    await another(w, { t: "clock.update", calendar: months("Rime", "Thaw") });
    await press("Save");
    await answered(w);
    assert.deepEqual([clock(w).t, dialog()], [19 * DAY + 8 * 3_600, false]);
  });

  test("whose answer is lost is done where its line is in the Log, though the clock moved on since, and asks where it is not", async () => {
    const w = table();
    await typed(w);
    w.lands();
    w.server.change({ t: "clock.advance", by: 3_600 });
    w.drop();
    w.connect();
    await settled();
    assert.deepEqual([dialog(), w.unsaved(), w.says()], [false, [], []]);
    await clear();

    const not = table();
    await typed(not);
    not.drop();
    not.expire();
    not.connect();
    await settled();
    assert.equal(dialog(), true);
    assert.deepEqual(not.unsaved().map((e) => e.why), [LOST]);
  });

  test("whose answer is lost is done where the room stands at that very date, as set by another DM first, in a running fight too, and asks where that date is one of another calendar", async () => {
    for (const calendar of [undefined, months("Rime")]) {
      const w = table(undefined, { encounter: { rev: 1, round: 11, activeEntryId: "e1", entries: [entry("e1")], startSeq: 5 } });
      await opens(w);
      await write(field("Day"), "20");
      await press("Save");
      w.server.change({ t: "clock.set", at: updates(w)[0]!.at! });
      assert.notEqual(clock(w).t, updates(w)[0]!.at, "the set-up: the fight's rounds are in the date");
      w.lands();
      assert.ok(!w.server.state.log.some(({ data }) => data?.type === "clock" && data.claim !== undefined), "the set-up: it moved nothing, so no line has its claim");
      if (calendar) w.server.change({ t: "clock.update", calendar });
      w.drop();
      w.connect();
      await settled();
      assert.deepEqual([dialog(), w.unsaved().length, w.says()], calendar ? [true, 1, []] : [false, 0, []]);
      await clear();
    }
  });

  test("kept through a reload, goes out again with its claim", async () => {
    const w = table();
    await typed(w);
    const claim = updates(w)[0]!.claim;
    w.drop();
    await clear();
    const again = w.reload();
    const [edit] = again.unsaved();
    assert.deepEqual([edit?.name, edit?.why], ["Calendar", CLOSED]);
    const { Versions } = await import("../edits/Versions.tsx");
    await draw(again, () => createElement(Versions, { edit: edit! }));
    assert.deepEqual(figures(), ["YoursFrost 20, 0, 8:00 AM"]);
    await press("Save yours");
    await answered(again);
    assert.deepEqual([updates(again).map((op) => op.claim), clock(again).t, again.unsaved()], [[claim], 19 * DAY + 8 * 3_600, []]);
  });
});

describe("with its clock stopped", () => {
  const restarts: ClientOp[] = [{ t: "clock.stop" }, { t: "clock.start", id: "c2", at: 0, shown: true, calendar: { kind: "days" } }];

  test("one nobody typed in goes with it", async () => {
    for (const ops of [restarts.slice(0, 1), restarts]) {
      const w = table();
      await opens(w);
      await another(w, ...ops);
      assert.deepEqual([dialog(), w.unsaved(), w.says()], [false, [], []]);
      await clear();
    }
  });

  test("what was typed is there to copy, whether it was stopped before the press or under it, and no other clock gets it", async () => {
    for (const [pressed, apart] of [[false, false], [false, true], [true, false], [true, true]]) {
      const w = table();
      await opens(w);
      await write(field("Month 1 name"), "Rime");
      if (pressed) await press("Save");
      // With `apart` the page shows that no clock runs, for a moment, before the next one.
      if (apart) for (const op of restarts) await another(w, op);
      else await another(w, ...restarts);
      await answered(w);
      assert.deepEqual(figures(), ["YoursRime, 30 daysThaw, 30 days"]);
      assert.ok(says().includes(GONE));
      assert.ok(button("Copy yours"));
      assert.deepEqual([button("Save"), button("Save yours"), clock(w).calendar], [undefined, undefined, { kind: "days" }]);
      // Its own button and the cross in its corner alike, with no question, since nothing is thrown away.
      const ways = page.querySelectorAll("button").filter((b) => b.textContent === "Close" || b.getAttribute("aria-label")?.startsWith("Close"));
      assert.equal(ways.length, 2);
      await pointer(ways[apart ? 0 : 1]!, { at: performance.now() + PRESS_AGAIN_MS + 100 });
      assert.deepEqual([dialog(), w.says(), w.unsaved().length], [false, [unsavedText(w.unsaved())], 1], "and still in Unsaved writing");
      readable(w);
      await clear();
    }
  });

  /** A save that met another DM's calendar, and its DM back in the fields. */
  const backToEditing = async () => {
    const w = table();
    await opens(w);
    await write(field("Month 1 name"), "Rime");
    await another(w, { t: "clock.update", calendar: months("Frost", "Bloom") });
    await press("Save");
    await press("Back to editing");
    return w;
  };

  test("what was typed since an earlier save takes its place, there and in Unsaved writing", async () => {
    for (const ops of [restarts.slice(0, 1), restarts]) {
      const w = await backToEditing();
      await write(field("Month 1 name"), "Gale");
      await write(field("Day"), "20");
      await another(w, ...ops);
      assert.deepEqual(figures(), ["YoursGale, 30 daysThaw, 30 days", "Yours: Date and timeGale 20, 0, 8:00 AM"]);
      await press("Close");
      assert.deepEqual([dialog(), w.says(), w.unsaved().map((e) => (e.parts.calendar?.mine as Calendar & { kind: "months" }).months[0]!.name)], [false, [unsavedText(w.unsaved())], ["Gale"]]);
      await clear();
    }
  });

  test("so does a date typed since, with the calendar as it was saved", async () => {
    const w = await backToEditing();
    await write(field("Day"), "20");
    await another(w, ...restarts);
    assert.deepEqual(figures(), ["YoursRime, 30 daysThaw, 30 days", "Yours: Date and timeRime 20, 0, 8:00 AM"]);
    assert.equal(w.unsaved().length, 1);
  });

  test("an earlier save that nothing was typed after is the one that is kept, and one whose writer put the calendar back goes with the dialog", async () => {
    const same = await backToEditing();
    await another(same, ...restarts);
    assert.deepEqual(figures(), ["YoursRime, 30 daysThaw, 30 days"]);
    assert.equal(same.unsaved().length, 1);
    await clear();

    const back = await backToEditing();
    await write(field("Month 1 name"), "Frost");
    await another(back, ...restarts);
    assert.deepEqual([dialog(), back.unsaved(), back.says()], [false, [], []]);
  });

  test("and no whole calendar typed yet, it says so and leaves the fields as they are", async () => {
    const w = table();
    await opens(w);
    await write(field("Month 1 name"), "");
    await write(field("Month 2 name"), "Rime");
    await another(w, ...restarts);
    assert.ok(page.querySelectorAll("dialog").some((d) => d.textContent.includes("This clock was stopped, so its calendar cannot be saved.")));
    assert.deepEqual([field("Month 2 name").value, button("Save")!.hasAttribute("disabled") || button("Save")!.getAttribute("aria-disabled") === "true"], ["Rime", true]);
  });
});
