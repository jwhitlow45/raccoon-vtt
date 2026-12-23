import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { fitUiScaleTo, setUiScale } from "../features/device/settings.ts";
import { createMenuPage, type KeptFocus } from "./menuPage.ts";

/*
 * The Menu's page and its record of focus on This device, in the Interface
 * size group or on a Tab row tick
 * (docs/design/design-v1-interface-sizes.md 4.1, D-261220-038, D-261222-127). The page
 * lives for the Room page, so it lasts through the swap between the side
 * panel and a sheet, and Room brings it back to the root when the Menu
 * closes. Focus is recorded only where a fit computes a crossing of 900 px.
 */

describe("the Menu's page", () => {
  test("lasts while the Menu is open, a crossing of 900 px included, and is back at the root once it closes", () => {
    const menu = createMenuPage();
    menu.follow(true);
    menu.setPage("device");
    // The crossing remounts the panel in the other tree, and Room's reader of the Menu stays open.
    menu.follow(true);
    assert.equal(menu.page(), "device");
    menu.follow(false);
    assert.equal(menu.page(), null, "closed, or another tab of the side panel");
    menu.follow(true);
    assert.equal(menu.page(), null, "opened again at the root");
  });

  test("tells its readers of each change of page, and of the reset, and of nothing else", () => {
    const menu = createMenuPage();
    let calls = 0;
    menu.subscribe(() => calls++);
    menu.follow(true);
    menu.setPage("device");
    menu.setPage((shown) => (shown === "device" ? "features" : shown));
    assert.equal(menu.page(), "features");
    menu.setPage("features");
    assert.equal(calls, 2);
    menu.follow(false);
    menu.follow(false);
    assert.equal(calls, 3);
    menu.follow(true);
    menu.follow(false);
    assert.equal(calls, 3, "a Menu closed at its root changes nothing");
  });
});

const SIZE: KeptFocus = { on: "size" };

describe("focus on This device across a crossing", () => {
  /** A Menu open on This device, watching as a mounted group does, with focus in the group while `inGroup` says so. */
  function open(inGroup: { now: boolean }) {
    const menu = createMenuPage();
    menu.follow(true);
    menu.setPage("device");
    const mountedAfter = menu.focusMarks();
    const stop = menu.watchFocus(() => (inGroup.now ? SIZE : null));
    return { menu, stop, mountedAfter };
  }

  test("two crossings out and back before the room is laid out again remount nothing, and the group still standing drops the flag at its next render (A11YF4-OPUS-04)", () => {
    fitUiScaleTo({ width: 1440, height: 900 });
    setUiScale(1.5);
    const { menu, stop, mountedAfter } = open({ now: true });
    fitUiScaleTo({ width: 1348, height: 900 });
    fitUiScaleTo({ width: 1440, height: 900 });
    assert.equal(menu.focusWanted(), true, "set by each crossing");
    // React lays the room out once, back where it was: the same group renders again, wide.
    menu.settleFocus(mountedAfter, true);
    assert.equal(menu.focusWanted(), false, "no remount is coming to take it");
    // Back from Features later mounts This device again: it finds no flag to take.
    assert.equal(menu.takeFocus(), null);
    stop();
  });

  test("a crossing keeps its flag through the old group's render on its old side and the new group's renders, until the new group takes it", () => {
    fitUiScaleTo({ width: 1440, height: 900 });
    setUiScale(1.5);
    const { menu, stop, mountedAfter } = open({ now: true });
    fitUiScaleTo({ width: 1348, height: 900 });
    // A render of the side panel's group before the swap, as the size shown changes ahead of the layout, still on the wide side.
    menu.settleFocus(mountedAfter, true);
    assert.equal(menu.focusWanted(), true);
    stop();
    // The sheet's group mounts, narrow, and renders again before its frame.
    const sheetMountedAfter = menu.focusMarks();
    menu.settleFocus(sheetMountedAfter, false);
    menu.settleFocus(sheetMountedAfter, false);
    assert.deepEqual(menu.takeFocus(), SIZE, "the new group took focus back");
    assert.equal(menu.focusWanted(), false);
  });

  test("a choice on a 390 x 844 phone crosses nothing and leaves no flag, so This device closed and opened again keeps focus where it is (F4-R18)", () => {
    fitUiScaleTo({ width: 390, height: 844 });
    setUiScale(1);
    const { menu, stop } = open({ now: true });
    setUiScale(2);
    assert.equal(menu.focusWanted(), false, "260 px wide at 150%, under 900 as at 100%");
    // Back to the Menu's root, then This device again: its group mounts and finds nothing to take.
    menu.setPage(null);
    menu.setPage("device");
    assert.equal(menu.takeFocus(), null);
    stop();
  });

  test("on a 1440 x 900 laptop, 200% chosen from the group crosses to a sheet and back to the side panel, each once", () => {
    fitUiScaleTo({ width: 1440, height: 900 });
    setUiScale(1);
    const { menu, stop } = open({ now: true });
    setUiScale(2);
    assert.deepEqual(menu.takeFocus(), SIZE, "1440 to 720 px");
    assert.equal(menu.takeFocus(), null, "taken once");
    setUiScale(1);
    assert.deepEqual(menu.takeFocus(), SIZE, "720 back to 1440 px");
    setUiScale(1.15);
    assert.equal(menu.focusWanted(), false, "1252 px stays on its side");
    stop();
  });

  test("a resize across 900 px at the same size records it too (SOL-F4-006), and one that stays on its side does not", () => {
    fitUiScaleTo({ width: 1440, height: 900 });
    setUiScale(1.5);
    const { menu, stop } = open({ now: true });
    fitUiScaleTo({ width: 1348, height: 900 });
    assert.deepEqual(menu.takeFocus(), SIZE, "960 to 898.7 px");
    fitUiScaleTo({ width: 1400, height: 900 });
    assert.deepEqual(menu.takeFocus(), SIZE, "898.7 to 933.3 px");
    fitUiScaleTo({ width: 1440, height: 900 });
    assert.equal(menu.focusWanted(), false);
    stop();
  });

  test("only while focus is in the group, only while a group watches, and a Menu that closes drops it", () => {
    fitUiScaleTo({ width: 1440, height: 900 });
    setUiScale(1);
    const inGroup = { now: false };
    const { menu, stop } = open(inGroup);
    setUiScale(2);
    assert.equal(menu.focusWanted(), false, "focus was elsewhere");
    inGroup.now = true;
    setUiScale(1);
    assert.equal(menu.focusWanted(), true);
    // The crossing left another panel in the sheet, so no group mounted, and the Menu closed.
    menu.follow(false);
    assert.equal(menu.focusWanted(), false);
    stop();
    setUiScale(2);
    assert.equal(menu.focusWanted(), false, "no group watching");
    setUiScale(1);
  });

  test("a Tab row tick is kept by its panel, each crossing its own control, and taken once", () => {
    fitUiScaleTo({ width: 1000, height: 820 });
    setUiScale(1);
    const menu = createMenuPage();
    menu.follow(true);
    menu.setPage("device");
    let focus: KeptFocus | null = { on: "tabRow", panel: "journal" };
    const stop = menu.watchFocus(() => focus);
    fitUiScaleTo({ width: 820, height: 1000 });
    assert.deepEqual(menu.takeFocus(), { on: "tabRow", panel: "journal" });
    assert.equal(menu.takeFocus(), null, "taken once");
    focus = { on: "tabRow", panel: "dice" };
    fitUiScaleTo({ width: 1000, height: 820 });
    focus = SIZE;
    setUiScale(1.3);
    assert.deepEqual(menu.takeFocus(), SIZE, "the newest crossing's control");
    stop();
    setUiScale(1);
  });
});
