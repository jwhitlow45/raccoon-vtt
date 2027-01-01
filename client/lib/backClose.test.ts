import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import fc from "fast-check";
import { holds } from "#shared/propertyTestutil.ts";
import { BackCloser, type BackLayer, isOverlayEntry, stepToSamePage, withoutMark } from "./backClose.ts";
import { FakeHistory, floating, type Floating } from "./backClose.testing.ts";
import { namesUnder } from "../../scripts/source-paths.ts";

// What an editor that asks reads the focus by.
Object.assign(globalThis, { document: { body: {}, activeElement: null, querySelectorAll: () => [] } });

/**
 * HandoutPopup as React runs it: closing a handout shows the next one on
 * the next render, and useBackClose registers each handout it shows, keyed
 * on the handout.
 */
function handoutPopup(closer: BackCloser, keys: string[]) {
  const queue = [...keys];
  const closed: string[] = [];
  let registered: { key: string; unregister(): void } | null = null;
  const render = () => {
    const key = queue[0] ?? null;
    if (registered?.key === key) return;
    registered?.unregister();
    registered = key === null ? null : { key, unregister: closer.open(() => closed.push(queue.shift()!)) };
  };
  render();
  return {
    closed,
    render,
    get showing() {
      return queue[0] ?? null;
    },
  };
}

function setup() {
  const history = new FakeHistory();
  const closer = new BackCloser(history);
  history.onPop = (state) => closer.popped(state);
  return { history, closer };
}

describe("Back closes what floats over the room", () => {
  test("opening a sheet adds one entry for the same page, and Back closes the sheet instead of leaving", () => {
    const { history, closer } = setup();
    let closed = 0;
    let unregister: (() => void) | null = closer.open(() => {
      closed += 1;
      unregister?.();
      unregister = null;
    });
    assert.equal(history.entries.length, 2);
    assert.ok(isOverlayEntry(history.state));
    assert.equal((history.state as { page: string }).page, "room", "the page's own state is kept");
    history.userBack();
    history.flush();
    assert.equal(closed, 1);
    assert.equal(history.index, 0, "still on the room");
  });

  test("closing with the close button takes the entry off again, and its popstate closes nothing", () => {
    const { history, closer } = setup();
    let closed = 0;
    const unregister = closer.open(() => (closed += 1));
    unregister();
    history.flush();
    assert.equal(history.index, 0);
    assert.equal(closed, 0);
    // Back now leaves the room as usual: nothing is registered.
    assert.equal(isOverlayEntry(history.state), false);
  });

  test("two layers need two Backs, the newest first", () => {
    const { history, closer } = setup();
    const order: string[] = [];
    const regs: Record<string, () => void> = {};
    const open = (name: string) => {
      regs[name] = closer.open(() => {
        order.push(name);
        regs[name]!();
      });
    };
    open("sheet");
    open("handout");
    assert.equal(history.entries.length, 2, "one entry covers both");
    history.userBack();
    history.flush();
    assert.deepEqual(order, ["handout"]);
    assert.ok(isOverlayEntry(history.state), "the sheet still open gets a new entry");
    history.userBack();
    history.flush();
    assert.deepEqual(order, ["handout", "sheet"]);
    assert.equal(history.index, 0);
  });

  test("a preview closes before what comes up in the room it covers, and after the parts of its own page and any dialog over it", () => {
    const { history, closer } = setup();
    const [covered, own] = [{}, {}];
    const order: string[] = [];
    const open = (name: string, ...at: [BackLayer, object]) => {
      const gone: () => void = closer.open(() => {
        order.push(name);
        gone();
      }, ...at);
    };
    open("the DM's panel", "room", covered);
    open("the preview", "preview", covered);
    open("the preview's panel", "room", own);
    open("a turned tablet's panel", "room", covered);
    open("the X-card", "dialog", covered);
    for (let i = 0; i < 5; i++) {
      history.userBack();
      history.flush();
    }
    assert.deepEqual(order, ["the X-card", "the preview's panel", "the preview", "a turned tablet's panel", "the DM's panel"]);
    assert.equal(history.index, 0);
  });

  test("a sheet opened again before the old entry is gone waits for it, then gets its own", () => {
    const { history, closer } = setup();
    const first = closer.open(() => {});
    first();
    // history.back() is still in flight when the next sheet opens.
    closer.open(() => {});
    assert.equal(history.entries.length, 2);
    history.flush();
    assert.equal(history.index, 1);
    assert.ok(isOverlayEntry(history.state));
  });

  test("Back drops the overlay it closed at once, so two quick Backs close two overlays before either owner lets go", () => {
    const { history, closer } = setup();
    const closed: string[] = [];
    // Owners unregister only on their next render, as React components do.
    const sheet = closer.open(() => closed.push("sheet"));
    const handout = closer.open(() => closed.push("handout"));
    history.userBack();
    history.flush();
    assert.deepEqual(closed, ["handout"]);
    assert.ok(isOverlayEntry(history.state), "the sheet under it gets its entry now");
    history.userBack();
    history.flush();
    assert.deepEqual(closed, ["handout", "sheet"]);
    assert.equal(history.index, 0);
    // The renders that follow change nothing more.
    handout();
    sheet();
    history.flush();
    assert.equal(history.index, 0);
    assert.equal(history.entries.length, 2);
  });

  test("handouts shown one after another take one Back each, and the Back after them leaves the room", () => {
    const { history, closer } = setup();
    const popup = handoutPopup(closer, ["map", "letter"]);
    history.userBack();
    history.flush();
    popup.render();
    assert.deepEqual(popup.closed, ["map"]);
    assert.equal(popup.showing, "letter");
    assert.ok(isOverlayEntry(history.state), "the next handout has an entry of its own");
    history.userBack();
    history.flush();
    popup.render();
    assert.deepEqual(popup.closed, ["map", "letter"]);
    assert.equal(popup.showing, null);
    assert.equal(history.index, 0, "still on the room");
    assert.equal(isOverlayEntry(history.state), false, "so the next Back leaves it");
  });

  test("a reload with a sheet open steps off the entry the sheet left where the browser shows the room's own entry behind it, so the first Back leaves the room", () => {
    // Home, then the room, then the entry of a sheet that was open when the page reloaded.
    const history = new FakeHistory();
    history.entries = [{ page: "home" }, { page: "room" }, { page: "room", rvttOverlay: true }];
    history.index = 2;
    const closer = new BackCloser(history, () => history.stepBehind());
    history.onPop = (state) => closer.popped(state);
    history.flush();
    assert.equal(history.index, 1, "back on the room's own entry");
    let closed = 0;
    // A sheet opened now gets an entry of its own, and Back closes it as usual.
    const unregister = closer.open(() => (closed += 1));
    assert.equal(history.index, 2);
    history.userBack();
    history.flush();
    assert.equal(closed, 1);
    assert.equal(history.index, 1);
    unregister();
    history.flush();
    history.userBack();
    history.flush();
    assert.equal(history.index, 0, "the next Back left the room");
  });

  test("a sheet opened before the dropped entry's popstate arrives waits for it", () => {
    const history = new FakeHistory();
    history.entries = [{ page: "room" }, { page: "room", rvttOverlay: true }];
    history.index = 1;
    const closer = new BackCloser(history, () => history.stepBehind());
    history.onPop = (state) => closer.popped(state);
    closer.open(() => {});
    history.flush();
    assert.equal(history.index, 1);
    assert.equal(history.entries.length, 2);
    assert.ok(isOverlayEntry(history.state), "the sheet has an entry of its own");
  });

  test("a reload whose sheet mark sits on the room's own entry, with Home behind it, stays in the room: the mark comes off in place", () => {
    // A sheet's entry pushed as a reload began, written over the room's own entry (Chrome, after a phone's resize).
    const history = new FakeHistory();
    history.entries = [{ page: "home" }, { page: "room", rvttOverlay: true }];
    history.index = 1;
    const closer = new BackCloser(history, () => history.stepBehind());
    history.onPop = (state) => closer.popped(state);
    assert.equal(history.queued.length, 0, "no Back was asked for");
    history.flush();
    assert.equal(history.index, 1, "still on the room");
    assert.deepEqual(history.state, { page: "room" }, "the mark is off and the page's own state kept");
    // Sheets work as usual from here, and Back after them leaves for Home.
    let closed = 0;
    const unregister = closer.open(() => (closed += 1));
    history.userBack();
    history.flush();
    assert.equal(closed, 1);
    unregister();
    history.flush();
    history.userBack();
    history.flush();
    assert.equal((history.state as { page: string }).page, "home");
  });

  test("a reload whose browser stands on the room's own entry while the page believes a sheet's entry is over it stays in the room: the step is refused, the mark comes off, and the next Back leaves once", async () => {
    for (const opens of ["nothing", "before the answer", "after it"] as const) {
      const history = new FakeHistory();
      history.entries = [{ page: "home" }, { page: "room", rvttOverlay: true }];
      history.index = 1;
      history.astray = true;
      const closer = new BackCloser(history, () => history.stepBehind());
      history.onPop = (state) => closer.popped(state);
      let closed = 0;
      let unregister = opens === "before the answer" ? closer.open(() => (closed += 1)) : null;
      history.flush();
      await new Promise((r) => setImmediate(r));
      assert.equal((history.entries[1] as { page: string }).page, "room", opens);
      assert.equal(isOverlayEntry(history.entries[1]), false, `${opens}: the mark is off the room's own entry`);
      if (opens === "after it") unregister = closer.open(() => (closed += 1));
      if (unregister) {
        assert.equal(history.index, 2, `${opens}: the sheet has an entry of its own`);
        history.userBack();
        history.flush();
        assert.equal(closed, 1, `${opens}: Back closes the sheet`);
        unregister();
        history.flush();
      }
      assert.equal(history.index, 1, `${opens}: still in the room`);
      history.userBack();
      history.flush();
      assert.equal(history.index, 0, `${opens}: one Back left the room`);
    }
  });

  test("the viewer's own Back in the place of a refused step is not undone by the refusal", async () => {
    const history = new FakeHistory();
    history.entries = [{ page: "home" }, { page: "room" }, { page: "room", rvttOverlay: true }];
    history.index = 2;
    let refuse = () => {};
    const closer = new BackCloser(history, () => () => new Promise((_, refused) => (refuse = () => refused(new DOMException("Aborted", "AbortError")))));
    history.onPop = (state) => closer.popped(state);
    history.userBack();
    history.flush();
    let closed = 0;
    closer.open(() => (closed += 1));
    refuse();
    await new Promise((r) => setImmediate(r));
    assert.ok(isOverlayEntry(history.state), "the sheet opened meanwhile keeps its entry");
    history.userBack();
    history.flush();
    assert.equal(closed, 1);
    assert.equal(history.index, 1);
  });

  test("where the browser cannot show the entry behind, a reload with a sheet's entry also takes the mark off in place, so one more Back is needed", () => {
    const history = new FakeHistory();
    history.entries = [{ page: "home" }, { page: "room" }, { page: "room", rvttOverlay: true }];
    history.index = 2;
    const closer = new BackCloser(history);
    history.onPop = (state) => closer.popped(state);
    history.flush();
    assert.equal(history.index, 2, "the room stays where it loaded");
    assert.equal(isOverlayEntry(history.state), false);
    history.userBack();
    history.flush();
    assert.equal((history.state as { page: string }).page, "room", "the extra Back");
    history.userBack();
    history.flush();
    assert.equal((history.state as { page: string }).page, "home");
  });

  test("the mark comes off an entry with the page's own state kept, and an entry of the mark alone becomes null", () => {
    assert.deepEqual(withoutMark({ page: "room", rvttOverlay: true }), { page: "room" });
    assert.equal(withoutMark({ rvttOverlay: true }), null);
    assert.deepEqual(withoutMark({ page: "room" }), { page: "room" });
    assert.equal(withoutMark(null), null);
  });

  test("the entry behind is stepped to by its own key, and only when the Navigation API shows its URL is this page's", async () => {
    const went: string[] = [];
    const traverseTo = (key: string) => {
      went.push(key);
      return { committed: Promise.resolve(), finished: Promise.resolve() };
    };
    const at = (urls: (string | null)[], index: number) => ({ currentEntry: { index, url: urls[index]! }, entries: () => urls.map((url, i) => ({ url, key: `k${i}` })), traverseTo });
    await stepToSamePage(at(["/", "/r/A", "/r/A"], 2))!();
    assert.deepEqual(went, ["k1"]);
    assert.equal(stepToSamePage(at(["/", "/r/A"], 1)), null, "Home behind");
    assert.equal(stepToSamePage(at([null, "/r/A"], 1)), null, "another site behind");
    assert.equal(stepToSamePage(at(["/r/A"], 0)), null, "nothing behind");
    assert.equal(stepToSamePage(undefined), null, "no Navigation API");
    assert.equal(stepToSamePage({ currentEntry: null, entries: () => [], traverseTo }), null);
    assert.deepEqual(went, ["k1"]);
  });

  test("a step the browser refuses rejects once, with no promise left unheard", async () => {
    const unheard: unknown[] = [];
    const hear = (e: unknown) => void unheard.push(e);
    process.on("unhandledRejection", hear);
    try {
      const refused = () => Promise.reject(new DOMException("Invalid key", "InvalidStateError"));
      const step = stepToSamePage({ currentEntry: { index: 1, url: "/r/A" }, entries: () => [0, 1].map((i) => ({ url: "/r/A", key: `k${i}` })), traverseTo: () => ({ committed: refused(), finished: refused() }) })!;
      await assert.rejects(step(), { name: "InvalidStateError" });
      await new Promise((r) => setImmediate(r));
      assert.deepEqual(unheard, []);
    } finally {
      process.off("unhandledRejection", hear);
    }
  });

  test("leaving the room from a sheet does not bounce back to it", () => {
    const { history, closer } = setup();
    const unregister = closer.open(() => {});
    // "Leave room" replaces the sheet's entry with Home (navigation.ts), then the room unmounts.
    history.entries[history.index] = { page: "home" };
    unregister();
    history.flush();
    assert.equal((history.state as { page: string }).page, "home");
    assert.equal(history.queued.length, 0);
  });
});

const { useRef, useState } = await import("react");
const { useBackClose } = await import("./backClose.ts");
const { useDiscard } = await import("../features/clock/useDiscard.ts");
const { backStep } = await import("../components/Popover.tsx");

/** A sheet as its owner holds it: open until it closes, then gone from the page. */
function sheet(room: Floating, use: (open: boolean, close: () => void) => void) {
  let close = () => {};
  const shown = room.mount(() => {
    const [open, setOpen] = useState(true);
    close = () => setOpen(false);
    use(open, close);
    return open;
  });
  return {
    get open() {
      return shown.now;
    },
    /** Its own button, such as Save or a panel's Close, which closes it at once. */
    press() {
      close();
      room.settle();
    },
    unmount: shown.unmount,
  };
}

const popover = (room: Floating) => sheet(room, (open, close) => useBackClose(open, close));
/** A panel's sheet, which is part of the room (pages/Room.tsx). */
const panel = (room: Floating) => sheet(room, (open, close) => useBackClose(open, close, "room"));

/** A dialog's form with something typed: it asks "Discard changes?" before it closes, as every editor does (useDiscard). */
function typedForm(room: Floating) {
  const state = { armed: false, press() {}, type() {} };
  const form = sheet(room, (open, close) => {
    const [text, setText] = useState("typed");
    const { armed, leave } = useDiscard(open, close, text);
    useBackClose(open, leave, "dialog");
    Object.assign(state, { armed, press: leave, type: () => setText((t) => `${t}!`) });
  });
  return Object.assign(form, { state });
}

describe("something that asks before it closes keeps its place in the Back order (useBackClose)", () => {
  test("alone: the first Back asks, the second closes it, and the viewer is still in the room", () => {
    const room = floating();
    const form = typedForm(room);
    room.back();
    assert.deepEqual([form.open, form.state.armed], [true, true], "it asks, and stays");
    assert.ok(room.held, "the next Back is the form's, not the room's");
    room.back();
    assert.equal(form.open, false);
    assert.ok(room.inRoom);
    assert.equal(room.held, false, "nothing is left behind, so the next Back leaves the room");
  });

  test("above a panel: ask, close the form, close the panel, one Back each", () => {
    const room = floating();
    const under = panel(room);
    const form = typedForm(room);
    room.back();
    assert.deepEqual([form.open, form.state.armed, under.open], [true, true, true]);
    room.back();
    assert.deepEqual([form.open, under.open], [false, true], "the second Back answers the question, and the panel stays");
    assert.ok(room.held);
    room.back();
    assert.deepEqual([under.open, room.held, room.inRoom], [false, false, true]);
  });

  test("above a panel that came up after it, as a narrower window turns the side panel into a sheet: the form still takes its two Backs first", () => {
    const room = floating();
    const form = typedForm(room);
    const under = panel(room);
    room.back();
    assert.deepEqual([form.open, form.state.armed, under.open], [true, true, true], "the form asks");
    room.back();
    assert.deepEqual([form.open, under.open], [false, true]);
    room.back();
    assert.deepEqual([under.open, room.held, room.inRoom], [false, false, true]);
  });

  test("a popover open in the form closes before it, with the panel that came up last still under both", () => {
    const room = floating();
    const form = typedForm(room);
    const over = popover(room);
    const under = panel(room);
    room.back();
    assert.deepEqual([over.open, form.state.armed, under.open], [false, false, true]);
    room.back(2);
    assert.deepEqual([form.open, under.open, room.inRoom], [false, true, true]);
    under.unmount();
    room.settle();
  });

  test("two Backs pressed before the browser reports either are the form's both, and close nothing under it", () => {
    const room = floating();
    const under = panel(room);
    const form = typedForm(room);
    room.back(2);
    assert.deepEqual([form.open, under.open, room.inRoom], [false, true, true]);
    under.unmount();
    room.settle();
  });

  test("an edit after the question takes it back, and the Back after that asks again, any number of times", () => {
    const room = floating();
    const under = panel(room);
    const form = typedForm(room);
    for (let i = 0; i < 4; i++) {
      room.back();
      assert.deepEqual([form.open, form.state.armed, under.open], [true, true, true], `Back ${i + 1}`);
      form.state.type();
      room.settle();
      assert.equal(form.state.armed, false);
    }
    form.unmount();
    under.unmount();
    room.settle();
    assert.equal(room.held, false);
  });

  test("a form left with its Discard button after a Back asked takes its entry with it", () => {
    const room = floating();
    const form = typedForm(room);
    room.back();
    form.state.press();
    room.settle();
    assert.deepEqual([form.open, room.held, room.inRoom], [false, false, true]);
  });

  test("a question drawn over what asked it stays above it: Back closes the question first, then the form under it asks again", () => {
    const room = floating();
    const asks = { question: false, asked: 0, close() {} };
    const form = sheet(room, (open, close) => {
      const [question, setQuestion] = useState(false);
      // The question first, as a child's effects run before its parent's.
      useBackClose(question, () => setQuestion(false));
      const count = useRef(0);
      useBackClose(open, () => {
        count.current += 1;
        setQuestion(true);
      });
      Object.assign(asks, { question, asked: count.current, close });
    });
    room.back();
    assert.deepEqual([form.open, asks.question, asks.asked], [true, true, 1]);
    room.back();
    assert.deepEqual([form.open, asks.question, asks.asked], [true, false, 1], "the question closed, and the form was not asked");
    room.back();
    assert.deepEqual([form.open, asks.question, asks.asked], [true, true, 2]);
    form.unmount();
    room.settle();
  });

  test("a sheet that refuses to close while its answer is on its way keeps every Back until it closes", () => {
    const room = floating();
    const under = panel(room);
    const busy = { on: true, done() {} };
    const form = sheet(room, (open, close) => {
      busy.done = close;
      useBackClose(open, () => {
        if (!busy.on) close();
      });
    });
    room.back();
    room.back();
    room.back();
    assert.deepEqual([form.open, under.open, room.held], [true, true, true]);
    busy.done();
    room.settle();
    assert.deepEqual([form.open, under.open, room.held], [false, true, true]);
    room.back();
    assert.deepEqual([under.open, room.inRoom], [false, true]);
  });

  test("one key after another in the same place, as handouts are shown, takes one Back each", () => {
    const room = floating();
    const shown: string[] = [];
    const popup = room.mount(() => {
      const [keys, setKeys] = useState(["map", "letter"]);
      useBackClose(keys[0] ?? null, () => {
        shown.push(keys[0]!);
        setKeys((k) => k.slice(1));
      });
      return keys;
    });
    room.back();
    assert.deepEqual([shown, popup.now, room.held], [["map"], ["letter"], true]);
    room.back();
    assert.deepEqual([shown, popup.now, room.held, room.inRoom], [["map", "letter"], [], false, true]);
  });
});

test("every dialog that asks before it closes has a place in the Back order, as has what can stand over one", () => {
  const root = new URL("../", import.meta.url);
  const read = (file: string) => readFileSync(new URL(file, root), "utf8");
  const files = namesUnder(root).filter((f) => f.endsWith(".tsx") && !f.startsWith("dev/") && f !== "components/Dialog.tsx");
  const asking = files.filter((f) => read(f).includes("<DiscardQuestion"));
  assert.ok(asking.length >= 9, asking.join(", "));
  // A Back that passed one of these by would ask, and the next discard, out of sight under it.
  const over = ["features/images/ImagePicker.tsx", "features/images/CropEditor.tsx", "features/xcard/XCardHost.tsx", "features/builder/ForgetQuestion.tsx"];
  for (const file of [...asking, ...over]) {
    // Each Dialog's own: a SheetDialog passes it itself, and the maker's dialog calls useBackClose.
    const count = (pattern: RegExp) => read(file).match(pattern)?.length ?? 0;
    assert.ok(count(/\bbackClose\b/g) >= count(/<Dialog\s/g), file);
  }
});

describe("Forward, onto the entry of something that Back closed", () => {
  test("what opens there next closes on the first Back, and the one after that leaves the room", () => {
    const room = floating();
    panel(room);
    room.back();
    room.forward();
    assert.ok(room.inRoom);
    const next = panel(room);
    room.back();
    assert.deepEqual([next.open, room.inRoom, room.held], [false, true, false]);
    room.back();
    assert.equal(room.inRoom, false);
  });

  test("what opens there next takes the entry with it when its own button closes it", () => {
    const room = floating();
    panel(room);
    room.back();
    room.forward();
    panel(room).press();
    assert.deepEqual([room.inRoom, room.held], [true, false]);
  });

  type Step =
    | { do: "open"; what: "form" | "panel" | "popover"; pressed: "back" | "forward" | null }
    | { do: "press" | "type"; at: number }
    | { do: "back"; times: number }
    | { do: "forward" };
  const step: fc.Arbitrary<Step> = fc.oneof(
    { weight: 4, arbitrary: fc.record({ do: fc.constant("open" as const), what: fc.constantFrom("form" as const, "panel" as const, "popover" as const), pressed: fc.constantFrom("back", "forward", null, null) }) },
    { weight: 2, arbitrary: fc.record({ do: fc.constantFrom("press" as const, "type" as const), at: fc.nat(3) }) },
    { weight: 4, arbitrary: fc.record({ do: fc.constant("back" as const), times: fc.integer({ min: 1, max: 3 }) }) },
    { weight: 3, arbitrary: fc.record({ do: fc.constant("forward" as const) }) },
  );

  test("whatever opens, closes, asks, goes Back and goes Forward, each Back is taken by the top of what is open, or leaves the room when nothing is", () => {
    holds(
      fc.property(fc.array(step, { maxLength: 30, size: "max" }), (steps) => {
        const room = floating();
        type Layer = { sheet: { readonly open: boolean; press(): void; unmount(): void }; form: ReturnType<typeof typedForm> | null; armed: boolean };
        const all: Layer[] = [];
        // What should be open, the top last: the newest, but a panel under every form.
        let open: Layer[] = [];
        // Nothing is open, and Forward went back to the entry of what was.
        let revisited = false;
        /** Takes one Back, and says whether the viewer is still in the room after it. */
        const expectBack = () => {
          const top = open.at(-1);
          const stays = top !== undefined || revisited;
          revisited = false;
          if (top?.form && !top.armed) top.armed = true;
          else open.pop();
          return stays;
        };
        for (const s of steps) {
          if (s.do === "open") {
            if (s.pressed === "back") room.history.userBack();
            if (s.pressed === "forward") room.history.userForward();
            const form = s.what === "form" ? typedForm(room) : null;
            const layer: Layer = { sheet: form ?? (s.what === "panel" ? panel(room) : popover(room)), form, armed: false };
            all.push(layer);
            const over = s.what === "panel" ? open.findIndex((l) => l.form !== null) : -1;
            open.splice(over === -1 ? open.length : over, 0, layer);
            revisited = false;
            room.settle();
            if (s.pressed === "back") expectBack();
          } else if (s.do === "back") {
            let stays = true;
            for (let i = 0; i < s.times && stays; i++) stays = expectBack();
            room.back(s.times);
            assert.equal(room.inRoom, stays, "a Back leaves the room only with nothing open");
            if (!stays) room.forward();
          } else if (s.do === "forward") {
            room.forward();
            revisited = open.length === 0 && all.length > 0;
          } else {
            const layer = open[s.at];
            if (!layer) continue;
            if (s.do === "press") {
              layer.sheet.press();
              open = open.filter((l) => l !== layer);
            } else if (layer.form) {
              layer.form.state.type();
              room.settle();
              layer.armed = false;
            }
          }
          assert.deepEqual(all.map((l) => [l.sheet.open, l.form?.state.armed ?? false]), all.map((l) => [open.includes(l), l.armed]));
          assert.ok(room.inRoom);
          assert.equal(room.held, open.length > 0 || revisited, "what is open has an entry for the next Back, and leaves none as it closes");
          assert.ok(room.history.entries.filter(isOverlayEntry).length <= 1, "never one entry of ours on another");
        }
        for (const l of all) l.sheet.unmount();
        room.settle();
      }),
      400,
    );
  });
});

describe("a popover that steps back on Back (docs/design/design-v1-stat-block-rolls.md 5.3)", () => {
  /** Popover's Back registration. `steps` is how many Backs or Escapes it keeps open: one, from a roll's options to the ability's list. */
  function steppingPopover(room: Floating, steps: number) {
    let left = steps;
    const stepBack = () => (left > 0 ? (left--, true) : false);
    const popover = sheet(room, (open, close) =>
      useBackClose(open, () => {
        if (backStep("back", stepBack) === "close") close();
      }),
    );
    return Object.assign(popover, {
      /** Escape as the popover's listener takes it. */
      escape: () => backStep("escape", stepBack),
    });
  }

  test("alone: Back goes from the options to the list, the next Back closes it, and no entry of ours is left behind", () => {
    const room = floating();
    const popover = steppingPopover(room, 1);
    assert.ok(room.held);
    room.back();
    assert.equal(popover.open, true, "back on the list");
    assert.ok(room.held, "so the next Back closes the list and not the room");
    room.back();
    assert.equal(popover.open, false);
    assert.ok(room.inRoom);
    assert.equal(room.held, false, "the next Back leaves as it did before the list opened");
  });

  test("above a sheet: options, list, closed, then the third Back closes the sheet and the room is still the page", () => {
    const room = floating();
    const under = panel(room);
    const popover = steppingPopover(room, 1);
    room.back();
    assert.deepEqual([popover.open, under.open], [true, true]);
    room.back();
    assert.deepEqual([popover.open, under.open], [false, true], "the list closed, its sheet still open");
    assert.ok(room.held, "the sheet keeps an entry");
    room.back();
    assert.deepEqual([popover.open, under.open], [false, false]);
    assert.deepEqual(room.history.state, { page: "room" }, "still the room");
  });

  test("an Escape kept open touches no history: no push, no step back, the same entry on top (D-261031-170)", () => {
    const room = floating();
    const popover = steppingPopover(room, 1);
    const before = { entries: [...room.history.entries], index: room.history.index, state: room.history.state };
    assert.equal(popover.escape(), "stay");
    room.settle();
    assert.deepEqual({ entries: [...room.history.entries], index: room.history.index, state: room.history.state }, before);
    popover.unmount();
    room.settle();
  });
});
