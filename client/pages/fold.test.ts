import "../lib/testing/touchDevice.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { DEFAULT_CHROME } from "../canvas/barDock.ts";
import { alertsSummary, dockRegionName, dockFits, drawsPaneRow, foldsUnderSheet, paneDockFits, rollsLineSays, sideSheetRoom, summaryFor, type ColumnAlert } from "./fold.ts";

describe("foldsUnderSheet", () => {
  test("a phone in portrait folds while a sheet is open", () => {
    assert.equal(foldsUnderSheet({ width: 390, height: 844, sheetOpen: true }), true);
    assert.equal(foldsUnderSheet({ width: 320, height: 480, sheetOpen: true }), true);
  });

  test("nothing folds without a sheet", () => {
    assert.equal(foldsUnderSheet({ width: 390, height: 844, sheetOpen: false }), false);
  });

  test("landscape keeps everything: the sheet docks on the right beside the map", () => {
    assert.equal(foldsUnderSheet({ width: 844, height: 390, sheetOpen: true }), false);
    assert.equal(foldsUnderSheet({ width: 667, height: 375, sheetOpen: true }), false);
  });

  test("landscape folds too where the sheet opens over the whole screen, the very short mode", () => {
    assert.equal(foldsUnderSheet({ width: 369, height: 246, sheetOpen: true, full: true }), true);
    assert.equal(foldsUnderSheet({ width: 649, height: 300, sheetOpen: true, full: false }), false);
    assert.equal(foldsUnderSheet({ width: 369, height: 246, sheetOpen: false, full: true }), false, "a hidden sheet folds nothing");
    assert.equal(foldsUnderSheet({ width: 932, height: 430, sheetOpen: true, full: true }), false, "from 900 px there are no sheets");
  });

  test("a square layout counts as portrait, as the roll desk's rule does", () => {
    assert.equal(foldsUnderSheet({ width: 600, height: 600, sheetOpen: true }), true);
  });

  test("from 900 px wide there are no sheets to fold under", () => {
    assert.equal(foldsUnderSheet({ width: 1280, height: 800, sheetOpen: true }), false);
    assert.equal(foldsUnderSheet({ width: 900, height: 1200, sheetOpen: true }), false);
  });

  test("a docked window beside a sideways sheet folds under 182 px of room, one header row with the grip's dots, and not at 182 (docs/design/design-v1-token-window.md 7.1)", () => {
    assert.equal(foldsUnderSheet({ width: 480, height: 320, sheetOpen: true, sideRoom: 129 }), true);
    assert.equal(foldsUnderSheet({ width: 480, height: 320, sheetOpen: true, sideRoom: 181 }), true);
    assert.equal(foldsUnderSheet({ width: 480, height: 320, sheetOpen: true, sideRoom: 182 }), false);
    assert.equal(foldsUnderSheet({ width: 667, height: 375, sheetOpen: true, sideRoom: 189 }), false);
    assert.equal(foldsUnderSheet({ width: 844, height: 390, sheetOpen: true, sideRoom: 246 }), false);
    assert.equal(foldsUnderSheet({ width: 480, height: 320, sheetOpen: false, sideRoom: 129 }), false, "a closed sheet folds nothing");
  });

  test("the room a sideways sheet leaves: the free area's width beside it, none without one", () => {
    // 480 x 320 with 47 px insets: the sheet takes its 60%, 288 px, and covers the right inset.
    const chrome = { ...DEFAULT_CHROME, safe: { top: 0, right: 47, bottom: 21, left: 47 }, sheet: 288 };
    assert.equal(sideSheetRoom({ width: 480, height: 320 }, chrome), 480 - 288 - 47 - 16);
    assert.equal(sideSheetRoom({ width: 480, height: 320 }, { ...chrome, sheet: 0 }), undefined);
    assert.equal(sideSheetRoom({ width: 480, height: 320 }, null), undefined);
  });
});

const prompt = (id: string, who: string): ColumnAlert => ({ id, kind: "concentration", who, says: `Concentration save for ${who}.` });
const timeUp: ColumnAlert = { id: "t", kind: "timeUp", says: "Time is up for your turn." };
const notice = (id: string, text: string): ColumnAlert => ({ id, kind: "notice", text, says: text });

describe("alertsSummary", () => {
  test("a death save comes after concentration, and the turn card last, after the notices (docs/design/design-v1-combat-controls.md 4.6)", () => {
    const s = alertsSummary(null, [
      { id: "turn", kind: "turn", who: "Adult Red Dragon", label: { name: "Adult Red Dragon" }, says: "Adult Red Dragon's turn." },
      notice("n1", "Fire Breath can recharge (5–6)."),
      { id: "ds", kind: "deathSave", who: "Thorn", says: "Death save for Thorn." },
      timeUp,
      prompt("p1", "Bree"),
    ]);
    assert.deepEqual(s, {
      text: "Concentration save",
      more: "+4",
      name: "Concentration save +4: Bree makes a Concentration save, Thorn makes a death save, time is up, Fire Breath can recharge (5–6), Adult Red Dragon's turn. Close the sheet to see them.",
      first: { kind: "concentration", id: "p1" },
    });
    const alone = alertsSummary(null, [{ id: "turn", kind: "turn", who: "Adult Red Dragon", label: { name: "Adult Red Dragon" }, says: "Adult Red Dragon's turn." }]);
    assert.deepEqual(alone, { text: "Adult Red Dragon's turn", whose: { name: "Adult Red Dragon" }, more: "", name: "Adult Red Dragon's turn: Adult Red Dragon's turn. Close the sheet to see it.", first: { kind: "turn", id: "turn" } });
  });

  test("nothing waits, no summary", () => {
    assert.equal(alertsSummary(null, []), null);
  });

  test("a roll waiting for this viewer comes first, and a tap answers it", () => {
    const s = alertsSummary({ text: "Roll asked", name: "the DM asks for a Wisdom check", waiting: true, requests: 2 }, [prompt("p1", "Thorn"), timeUp]);
    assert.deepEqual(s, {
      text: "Roll asked",
      more: "+2",
      name: "Roll asked +2: the DM asks for a Wisdom check, Thorn makes a Concentration save, time is up. Close the sheet to answer.",
      first: { kind: "rolls", id: "rolls" },
    });
  });

  test("concentration, then the time-up, then rolls that do not wait for this viewer, then notices newest first", () => {
    const s = alertsSummary({ text: "Rolls 1/3", name: "rolls 1 of 3 answered", waiting: false, requests: 2 }, [
      notice("n1", "Bless ended on Thorn."),
      timeUp,
      prompt("p1", "Thorn"),
      notice("n2", "Hex ended on Goblin."),
      prompt("p2", "Goblin"),
    ]);
    assert.equal(s?.text, "Concentration save");
    assert.equal(s?.more, "+5");
    assert.equal(
      s?.name,
      "Concentration save +5: Thorn makes a Concentration save, Goblin makes a Concentration save, time is up, rolls 1 of 3 answered, Hex ended on Goblin, Bless ended on Thorn. Close the sheet to see them.",
    );
    assert.deepEqual(s?.first, { kind: "concentration", id: "p1" });
  });

  test("the time-up outranks the rolls that do not wait", () => {
    const s = alertsSummary({ text: "Rolls 0/2", name: "rolls 0 of 2 answered", waiting: false, requests: 1 }, [timeUp]);
    assert.equal(s?.text, "Time is up");
    assert.equal(s?.name, "Time is up +1: time is up, rolls 0 of 2 answered. Close the sheet to see them.");
  });

  test("a lone notice names itself without its stop, and says it", () => {
    const s = alertsSummary(null, [notice("n1", "Bless ended on Thorn.")]);
    assert.deepEqual(s, { text: "Bless ended on Thorn", more: "", name: "Bless ended on Thorn: Bless ended on Thorn. Close the sheet to see it.", first: { kind: "notice", id: "n1" } });
  });

  test("the rolls alone say see them when they stand for several requests, and see it for one (LPD-DMPHONE-8)", () => {
    const desk = (requests: number) => alertsSummary({ text: "Rolls 1/4", name: "rolls 1 of 4 answered", waiting: false, requests }, []);
    assert.equal(desk(4)?.name, "Rolls 1/4: rolls 1 of 4 answered. Close the sheet to see them.");
    assert.equal(desk(1)?.name, "Rolls 1/4: rolls 1 of 4 answered. Close the sheet to see it.", "one request asking four creatures is one thing to see");
    const waiting = alertsSummary({ text: "Roll asked", name: "the DM asks for a Wisdom check and 1 more roll", waiting: true, requests: 2 }, []);
    assert.equal(waiting?.name, "Roll asked: the DM asks for a Wisdom check and 1 more roll. Close the sheet to answer.", "a roll to answer still says answer");
  });

  test("for the column's summary row beside the docked bar, each advice says to hide the window", () => {
    const answer = alertsSummary({ text: "Roll asked", name: "the DM asks for a Wisdom check", waiting: true, requests: 1 }, [], "bar");
    assert.equal(answer?.name, "Roll asked: the DM asks for a Wisdom check. Hide the window to answer.");
    const them = alertsSummary(null, [prompt("p1", "Thorn"), timeUp], "bar");
    assert.equal(them?.name, "Concentration save +1: Thorn makes a Concentration save, time is up. Hide the window to see them.");
    const it = alertsSummary(null, [notice("n1", "Bless ended on Thorn.")], "bar");
    assert.equal(it?.name, "Bless ended on Thorn: Bless ended on Thorn. Hide the window to see it.");
    // The sheet's three wordings stay as they were.
    assert.match(alertsSummary({ text: "Roll asked", name: "a roll", waiting: true, requests: 1 }, [])?.name ?? "", /Close the sheet to answer\.$/);
    assert.match(alertsSummary(null, [prompt("p1", "Thorn"), timeUp])?.name ?? "", /Close the sheet to see them\.$/);
    assert.match(alertsSummary(null, [timeUp])?.name ?? "", /Close the sheet to see it\.$/);
  });

  test("for the column's summary row on a screen whose tool options leave it under one card, each advice says to tap it", () => {
    const answer = alertsSummary({ text: "Roll asked", name: "the DM asks for a Wisdom check", waiting: true, requests: 1 }, [], "room");
    assert.equal(answer?.name, "Roll asked: the DM asks for a Wisdom check. Tap to answer.");
    const them = alertsSummary(null, [prompt("p1", "Thorn"), timeUp], "room");
    assert.equal(them?.name, "Concentration save +1: Thorn makes a Concentration save, time is up. Tap to see them.");
    const it = alertsSummary(null, [notice("n1", "Bless ended on Thorn.")], "room");
    assert.equal(it?.name, "Bless ended on Thorn: Bless ended on Thorn. Tap to see it.");
  });

  test("for the summary row on a map pane's bottom sheet, each advice says to close the pane", () => {
    const answer = alertsSummary({ text: "Roll asked", name: "Hidden Pit went off", waiting: true, requests: 1 }, [], "pane");
    assert.equal(answer?.name, "Roll asked: Hidden Pit went off. Close the pane to answer.");
    const them = alertsSummary(null, [prompt("p1", "Thorn"), timeUp], "pane");
    assert.equal(them?.name, "Concentration save +1: Thorn makes a Concentration save, time is up. Close the pane to see them.");
    const it = alertsSummary(null, [notice("n1", "Bless ended on Thorn.")], "pane");
    assert.equal(it?.name, "Bless ended on Thorn: Bless ended on Thorn. Close the pane to see it.");
  });

  test("the newest notice leads when nothing else waits", () => {
    const s = alertsSummary(null, [notice("n1", "Bless ended on Thorn."), notice("n2", "Hex ended on Goblin.")]);
    assert.equal(s?.text, "Hex ended on Goblin");
    assert.deepEqual(s?.first, { kind: "notice", id: "n2" });
  });

  test("every name starts with the visible text and its count", () => {
    const s = alertsSummary(null, [prompt("p1", "Thorn"), prompt("p2", "Vex"), prompt("p3", "Goblin")]);
    assert.ok(s?.name.startsWith(`${s.text} ${s.more}`));
    assert.equal(s?.more, "+2");
  });
});

describe("dockFits", () => {
  // The bars and the turn band take 100 layout px in a fight, the toolbar 60 (3.2.1).
  const fight = { insetTop: 100, insetBottom: 60 };

  test("320 x 480 at 130% in a fight, no safe areas: the dock fits over a 153 px sheet", () => {
    assert.equal(dockFits({ height: 480 / 1.3, safeTop: 0, safeBottom: 0, ...fight }), true);
  });

  test("the same with 44 and 34 px safe areas leaves 131 px, short of the dock and the sheet's 120", () => {
    assert.equal(dockFits({ height: 480 / 1.3, safeTop: 44, safeBottom: 34, ...fight }), false);
  });

  test("real phones fit it at every interface size", () => {
    for (const scale of [0.85, 1, 1.15, 1.3]) {
      assert.equal(dockFits({ height: 667 / scale, safeTop: 0, safeBottom: 0, ...fight }), true, `375 x 667 at ${scale}`);
      assert.equal(dockFits({ height: 812 / scale, safeTop: 47, safeBottom: 34, ...fight }), true, `375 x 812 at ${scale}`);
    }
  });
});

describe("paneDockFits", () => {
  // The bars over a phone's map in the panes' layout px, which the interface size scales with the screen's: the top bar, and the toolbar with a tool's options.
  const insets = { top: 52, right: 0, bottom: 120, left: 0 };
  const at = (width: number, height: number, scale = 1) => paneDockFits({ viewport: { width: width / scale, height: height / scale }, insets });

  test("an upright phone keeps the row on the pane's edge, at 100% and 130%", () => {
    assert.equal(at(390, 844), true);
    assert.equal(at(390, 844, 1.3), true);
    assert.equal(at(375, 667, 1.3), true);
  });

  test("a short screen held sideways keeps none, as the row and the pane's least height would reach under the top bar", () => {
    assert.equal(at(480, 320), false);
    assert.equal(at(568, 320), false);
    assert.equal(at(480, 320, 1.3), false);
  });

  test("the row fits while the pane keeps its 120 px under it, and not a pixel less", () => {
    // 52 + 8 + 48 + 120 + 8 + 120
    assert.equal(paneDockFits({ viewport: { width: 390, height: 356 }, insets }), true);
    assert.equal(paneDockFits({ viewport: { width: 390, height: 355 }, insets }), false);
  });
});

describe("summaryFor (docs/design/design-v1-look-pass-2.md 2.8)", () => {
  test("no row with nothing that wants it", () => {
    assert.equal(summaryFor({ paneLane: null, barLane: null }), null);
    assert.equal(summaryFor({ paneLane: "beside", barLane: "stacked" }), null);
    assert.equal(summaryFor({ paneLane: null, barLane: "beside" }), null);
  });

  test("the token window's row, and a pane beside the lane leaves it so", () => {
    assert.equal(summaryFor({ paneLane: null, barLane: "summary" }), "bar");
    assert.equal(summaryFor({ paneLane: "beside", barLane: "summary" }), "bar");
  });

  test("a pane with no room beside the lane, whose words win when the window wants the row too", () => {
    assert.equal(summaryFor({ paneLane: "summary", barLane: null }), "pane");
    assert.equal(summaryFor({ paneLane: "summary", barLane: "summary" }), "pane");
  });
});

describe("a rolls' line whose words name only its lead (LP16-PT-3)", () => {
  const desk = { text: "Dart plate went off", name: "Dart plate went off, 2 asks for saves", waiting: true, requests: 3, unnamed: 2 };

  test("counts what its words leave out in +N, as for the other kinds", () => {
    const s = alertsSummary(desk, []);
    assert.equal(s?.text, "Dart plate went off");
    assert.equal(s?.more, "+2");
    assert.equal(s?.name, "Dart plate went off +2: Dart plate went off, 2 asks for saves. Close the sheet to answer.");
  });

  test("and adds them to the column's own alerts, wherever the line stands", () => {
    assert.equal(alertsSummary(desk, [prompt("p1", "Thorn")])?.more, "+3");
    const notWaiting = alertsSummary({ ...desk, waiting: false }, [prompt("p1", "Thorn")]);
    assert.equal(notWaiting?.text, "Concentration save");
    assert.equal(notWaiting?.more, "+3");
  });

  test("a line that names everything it stands for adds nothing", () => {
    assert.equal(alertsSummary({ ...desk, text: "Rolls 1/3", unnamed: 0 }, [])?.more, "");
    assert.equal(alertsSummary({ text: "Rolls 1/3", name: "rolls 1 of 3 answered", waiting: false, requests: 3 }, [])?.more, "");
  });

  test("the folded alerts' status names a trap once (LP18-TO-2)", () => {
    assert.equal(rollsLineSays({ text: "Dart plate went off", name: "Dart plate went off" }), "Dart plate went off.");
    assert.equal(rollsLineSays(desk), "Dart plate went off, 2 asks for saves.");
    assert.equal(rollsLineSays({ text: "Thorn asks for saves", name: "Thorn asks for saves" }), "Thorn asks for saves.");
  });

  test("and leads with the line's words when the name does not start with them", () => {
    assert.equal(rollsLineSays({ text: "Rolls 1/3", name: "rolls 1 of 3 answered" }), "Rolls 1/3: rolls 1 of 3 answered.");
    assert.equal(rollsLineSays({ text: "Roll asked", name: "the DM asks for a Wisdom check" }), "Roll asked: the DM asks for a Wisdom check.");
  });
});

describe("drawsPaneRow, the flag Room reads (docs/design/design-v1-look-pass-2.md 2.8)", () => {
  const base = { paneLane: "summary" as const, barLane: null, folded: false, asked: false, waiting: true };

  test("the pane's row while a pane card has no room beside the lane and something waits", () => {
    assert.equal(drawsPaneRow(base), true);
    assert.equal(drawsPaneRow({ ...base, barLane: "summary" }), true, "over the window's");
  });

  test("none while the DM asked for the cards, folded under a sheet, with nothing waiting, or with the pane beside", () => {
    assert.equal(drawsPaneRow({ ...base, asked: true }), false);
    assert.equal(drawsPaneRow({ ...base, folded: true }), false);
    assert.equal(drawsPaneRow({ ...base, waiting: false }), false);
    assert.equal(drawsPaneRow({ ...base, paneLane: "beside" }), false);
    assert.equal(drawsPaneRow({ ...base, paneLane: null, barLane: "summary" }), false, "the window's row is not the pane's");
  });
});

describe("dockRegionName", () => {
  test("names what the dock row holds, and nothing for an empty row", () => {
    assert.equal(dockRegionName(true, true), "Token bar and alerts");
    assert.equal(dockRegionName(true, false), "Token bar");
    assert.equal(dockRegionName(false, true), "Alerts");
    assert.equal(dockRegionName(false, false), null);
  });
});
