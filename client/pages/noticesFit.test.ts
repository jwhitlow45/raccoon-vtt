import "../components/testing/register.ts";
import { page, PageElement, place } from "../components/testing/dom.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { EDGE } from "../canvas/barDock.ts";
import type { FittedNotice, NoticesRoom } from "./noticesFit.ts";

const { NOTICE_LINE, NOTICE_ROOM } = await import("../components/Notice.tsx");
const { ROSE_ATTR } = await import("../components/rowsInPlace.ts");
const { fitNotices, NOTICE_URGENT, NOTICE_WAITS, noticesRoom, settleNotices } = await import("./noticesFit.ts");

/** The map between a 53 px top bar and a 61 px toolbar on a phone held sideways, at an interface size. */
const mapAt = (height: number, scale: number) => height / scale - 53 - 61;
const ROW = 53;

test("the notices end above the tool's options, and above a reading in their line", () => {
  const at = (row: number, controls: number) => noticesRoom({ map: 400, above: 0, row, controls });
  assert.deepEqual(at(0, 0), { px: 400 - 2 * EDGE, row: 400 - 2 * EDGE, waits: "later" });
  assert.deepEqual(at(ROW, 48), { px: 400 - ROW - 2 * EDGE, row: 400 - ROW - 2 * EDGE, waits: "past" });
  assert.deepEqual(at(ROW, 97), { px: 400 - 97 - 2 * EDGE, row: 400 - ROW - 2 * EDGE, waits: "past" });
  assert.equal(noticesRoom({ map: 400, above: 62, row: ROW, controls: 48 }).px, 400 - 62 - ROW - 2 * EDGE, "Viewing as Pat takes its part");
  assert.equal(noticesRoom({ map: 40, above: 0, row: ROW, controls: 48 }).px, 0);
});

test("on the smallest phones held sideways they wait for the tool, on ordinary ones a line of them stands over half a map", () => {
  const waits = (height: number, scale: number, more: Partial<Parameters<typeof noticesRoom>[0]> = {}) => noticesRoom({ map: mapAt(height, scale), above: 0, row: ROW, controls: 48, ...more }).waits;
  assert.equal(waits(320, 1.3), "all");
  assert.equal(waits(412, 1.15), "past");
  assert.equal(waits(390, 1.3), "past");
  assert.equal(waits(360, 1), "past");
  assert.equal(waits(320, 1.3, { row: 0, controls: 0 }), "later", "with no options the first shows as ever");
  // Exactly half the map left is enough.
  const map = ROW + 2 * NOTICE_LINE;
  assert.equal(noticesRoom({ map, above: 0, row: ROW, controls: 48 }).waits, "past");
  assert.equal(noticesRoom({ map: map - 1, above: 0, row: ROW, controls: 48 }).waits, "all");
});

const cut = (px: number): FittedNotice => ({ height: () => px, opened: false, urgent: false });
/** Opened, a notice takes what its room gives, and never less than `least`. */
const opened = (px: number, least = NOTICE_LINE): FittedNotice => ({ height: (room) => Math.max(least, Math.min(px, room)), opened: true, urgent: false });
const urgent = (notice: FittedNotice): FittedNotice => ({ ...notice, urgent: true });

test("one too tall for what is left waits, and a lower one after it still shows", () => {
  const room: NoticesRoom = { px: 130, row: 130, waits: "past" };
  assert.deepEqual(fitNotices([cut(54), cut(106), cut(54)], room), [130, null, 130 - 54 - EDGE]);
  assert.deepEqual(fitNotices([cut(61), cut(61)], room), [130, 61]);
  assert.deepEqual(fitNotices([cut(61), cut(62)], room), [130, null]);
  assert.deepEqual(fitNotices([cut(0), cut(130)], room), [130, 130], "an empty one takes no gap");
  assert.deepEqual(fitNotices([cut(200), cut(54)], room), [null, 130]);
  assert.deepEqual(fitNotices([cut(10), opened(80)], { px: 130, row: 130, waits: "all" }), [null, null]);
});

test("with no options out the first always shows, and a later one waits rather than stand over the toolbar", () => {
  const room: NoticesRoom = { px: 130, row: 130, waits: "later" };
  assert.deepEqual(fitNotices([cut(200), cut(54)], room), [130, null]);
  assert.deepEqual(fitNotices([cut(54), cut(106)], room), [130, null]);
  assert.deepEqual(fitNotices([cut(54), cut(54)], room), [130, 130 - 54 - EDGE]);
});

test("one opened with More grows into what is left, and where that is too little it has the room alone", () => {
  for (const waits of ["later", "past"] as const) {
    assert.deepEqual(fitNotices([cut(54), opened(300)], { px: 130, row: 130, waits }), [130, 130 - 54 - EDGE]);
    assert.deepEqual(fitNotices([cut(54), opened(300, 102)], { px: 130, row: 130, waits }), [null, 130]);
    assert.deepEqual(fitNotices([opened(300), cut(54)], { px: 130, row: 130, waits }), [130, null]);
  }
});

test("the first urgent one stands alone where the others wait for the tool, above a reading where it fits and else over it", () => {
  const line = urgent(cut(NOTICE_LINE));
  const room = (px: number, row = px): NoticesRoom => ({ px, row, waits: "all" });
  assert.deepEqual(fitNotices([cut(54), line, { ...line }, cut(54)], room(130)), [null, 130, null, null]);
  assert.deepEqual(fitNotices([line], room(NOTICE_LINE, 100)), [NOTICE_LINE]);
  assert.deepEqual(fitNotices([line], room(NOTICE_LINE - 1, 100)), [100]);
  assert.deepEqual(fitNotices([line], room(10, NOTICE_LINE - 1)), [null], "with no room between the bars and the row it waits");
  // Opened with More, it takes the reading's place rather than go under the finger.
  assert.deepEqual(fitNotices([urgent(opened(300, 104))], room(130)), [130]);
  assert.deepEqual(fitNotices([urgent(opened(300, 104))], room(63, 116)), [116]);
  assert.deepEqual(fitNotices([line, urgent(opened(300, 104))], room(130)), [null, 130], "nor does it go for another urgent one");

  const at = (height: number, scale: number, controls: number, row = ROW) => {
    const its = noticesRoom({ map: mapAt(height, scale), above: 0, row, controls });
    return { waits: its.waits, own: fitNotices([line], its)[0] ?? 0, px: its.px };
  };
  // The smallest phone held sideways: with a hint above the row, with a reading over it.
  assert.equal(at(320, 1.3, 48).waits, "all");
  assert.equal(at(320, 1.3, 48).own, at(320, 1.3, 48).px);
  assert.ok(at(320, 1.3, 97).own > at(320, 1.3, 97).px);
  // Ordinary ones, with the options in the toolbar's row and one line of a reading over it.
  for (const height of [360, 390]) {
    const its = at(height, 1.3, 41, 0);
    assert.equal(its.waits, "all");
    assert.equal(its.own, its.px);
  }
});

test("at every height the room goes to the urgent ones first, and to the others in their order", () => {
  const line = urgent(cut(NOTICE_LINE));
  for (const waits of ["later", "past"] as const) {
    const room: NoticesRoom = { px: 130, row: 130, waits };
    assert.deepEqual(fitNotices([cut(54), urgent(cut(106))], room), [null, 130]);
    assert.deepEqual(fitNotices([cut(54), cut(54), line], room), [130 - 54 - EDGE, null, 130]);
    assert.deepEqual(fitNotices([line, cut(54), { ...line }], room), [130, null, 130 - 54 - EDGE]);
    // One opened with More beside it does not go from under the finger, a tip or not.
    assert.deepEqual(fitNotices([opened(300), line], room), [130 - 54 - EDGE, 130]);
    assert.deepEqual(fitNotices([opened(300, 102), line], room), [130, null]);
    assert.deepEqual(fitNotices([line, cut(54), urgent(opened(300, 102))], room), [null, null, 130]);
  }
  assert.deepEqual(fitNotices([cut(54), urgent(cut(200))], { px: 130, row: 130, waits: "later" }), [null, 130], "with no options out the first to show is the urgent one");

  // Ash is stable and Wren is dying, with a stacked row of options at 130%, on ever taller screens.
  const steps = new Set<string>();
  for (let height = 320; height <= 600; height++) {
    const room = noticesRoom({ map: mapAt(height, 1.3), above: 0, row: ROW, controls: 48 });
    const [ash, wren] = fitNotices([cut(NOTICE_LINE), line], room);
    assert.notEqual(wren, null, `Wren's notice waits at ${height} px`);
    steps.add(`${room.waits}: ${ash === null ? "Wren" : "both"}`);
  }
  assert.deepEqual([...steps], ["all: Wren", "past: Wren", "past: both"]);
});

test("a notice that waits is marked until it fits, each fallen character for itself, and its focus goes to the map", () => {
  const heights = new Map<unknown, number>();
  const rects = PageElement.prototype.getBoundingClientRect;
  PageElement.prototype.getBoundingClientRect = function (this: PageElement) {
    return { ...rects.call(this), height: heights.get(this) ?? 0 };
  } as typeof rects;
  const { root, remove } = place();
  const add = (el: PageElement, to: PageElement) => (to.appendChild(el), el);
  const map = add(page.createElement("div"), root);
  map.setAttribute("data-focus-page", "");
  map.setAttribute("tabindex", "-1");
  const stack = add(page.createElement("div"), root);
  const notice = (px: number, into = stack) => {
    const el = add(page.createElement("div"), into);
    heights.set(el, px);
    return el;
  };
  const banner = notice(108);
  const lives = notice(224);
  lives.setAttribute("data-rvtt-life-notices", "");
  const [moss, thorn] = [notice(108, lives), notice(108, lives)];
  const ok = add(page.createElement("button"), thorn);
  const settle = (room: Omit<NoticesRoom, "row">) => settleNotices(stack as never, { ...room, row: room.px }, 2) as unknown[];
  try {
    ok.focus();
    assert.deepEqual(settle({ px: 300, waits: "past" }), [banner, moss, thorn]);
    assert.equal(page.activeElement, ok);
    assert.deepEqual(settle({ px: 120, waits: "past" }), [banner, moss]);
    assert.deepEqual([banner, moss, thorn].map((el) => el.hasAttribute(NOTICE_WAITS)), [false, false, true]);
    assert.equal(page.activeElement, map);
    assert.deepEqual(settle({ px: 120, waits: "all" }), []);
    moss.setAttribute(NOTICE_URGENT, "");
    assert.deepEqual(settle({ px: 120, waits: "all" }), [moss], "the one who is dying shows alone");
    assert.deepEqual(settle({ px: 60, waits: "past" }), [moss], "and keeps the place where one may show");
    moss.removeAttribute(NOTICE_URGENT);
    assert.deepEqual(settle({ px: 300, waits: "later" }), [banner, moss, thorn]);
    assert.deepEqual([banner, moss, thorn].map((el) => el.hasAttribute(NOTICE_WAITS)), [false, false, false]);
    assert.deepEqual([banner, moss].map((el) => el.style[NOTICE_ROOM]), ["300px", `${300 - 54 - EDGE}px`]);
    // One with its buttons in rows is drawn no taller than its room, so what is scrolled away counts too.
    const rows = Object.assign(moss, { scrollHeight: 106, clientHeight: 54 });
    rows.setAttribute("data-notice-rows", "");
    assert.deepEqual(settle({ px: 130, waits: "past" }), [banner, thorn]);
    assert.equal(rows.style[NOTICE_ROOM], "100vh", "it is measured at its own height while it waits");
    // Back after a wait, it takes no press for a moment, like one that has just come.
    for (const el of [banner, rows]) {
      el.setAttribute(ROSE_ATTR, "5");
      Object.assign(el, { getClientRects: () => [{}] });
    }
    const back = performance.now();
    settle({ px: 300, waits: "past" });
    assert.ok(Number(rows.getAttribute(ROSE_ATTR)) >= back);
    assert.equal(banner.getAttribute(ROSE_ATTR), "5", "one that stood all along takes a press");
  } finally {
    PageElement.prototype.getBoundingClientRect = rects;
    remove();
  }
});
