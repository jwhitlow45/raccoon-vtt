import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { fitTabs, headerNamesOpen, keptOrder, MORE_CAP, moreLook, moreReserve, rowWidth, TAB_MIN, tabLook, widthsFor, type TabWidths } from "./tabFit.ts";

/*
 * The side panel's one row of tabs (docs/design/design-v1-panel-tabs.md 3.2).
 * The fixtures are the widths measured in Chrome, 14 px at weight 600 in
 * the tab look with 6 px side padding, and in More's look with its caret,
 * for macOS's system font, Segoe UI (through Selawik, built to its
 * metrics) and DejaVu Sans, as section 3.2 quotes them. Inter, the font
 * the app draws in, was measured the same way in Chrome 153 from the
 * side panel's own measuring spans. The other three stay as the fonts
 * that draw until Inter loads.
 */

type Font = { tab: Record<string, number>; more: Record<string, number> };

const MACOS: Font = {
  tab: { Token: 54.2, Initiative: 71.9, Dice: 44, Chat: 45.9, Journal: 64.6, Areas: 53, DM: 44, Scenes: 63.3, Monsters: 77.3, Encounters: 90.6, Characters: 88.7, Outliner: 68.3, Library: 61.8, Menu: 51.4 },
  more: { Token: 72.2, Initiative: 89.9, Dice: 62, Chat: 63.9, Journal: 82.6, Areas: 71, DM: 54.6, Scenes: 81.3, Monsters: 95.3, Encounters: 108.6, Characters: 106.7, Outliner: 86.3, Library: 79.8, Menu: 69.4, More: 66.4 },
};
const SEGOE: Font = {
  tab: { Token: 53.7, Initiative: 70.4, Dice: 44, Chat: 44, Journal: 61.4, Areas: 49.9, DM: 44, Scenes: 57.7, Monsters: 74.1, Encounters: 85.4, Characters: 81.9, Outliner: 66.8, Library: 58.6, Menu: 51.2 },
  more: { Token: 71.7, Initiative: 88.4, Dice: 60.1, Chat: 61.6, Journal: 79.4, Areas: 67.9, DM: 55.3, Scenes: 75.7, Monsters: 92.1, Encounters: 103.4, Characters: 99.9, Outliner: 84.8, Library: 76.6, Menu: 69.2, More: 66.4 },
};
const DEJAVU: Font = {
  tab: { Token: 59.7, Initiative: 85, Dice: 48.2, Chat: 50.4, Journal: 69.9, Areas: 59, DM: 44, Scenes: 69.7, Monsters: 87.3, Encounters: 102.8, Characters: 99.8, Outliner: 78.5, Library: 70.1, Menu: 57.4 },
  more: { Token: 77.7, Initiative: 103, Dice: 66.2, Chat: 68.4, Journal: 87.9, Areas: 77, DM: 57.6, Scenes: 87.7, Monsters: 105.3, Encounters: 120.8, Characters: 117.8, Outliner: 96.5, Library: 88.1, Menu: 75.4, More: 72 },
};
const INTER: Font = {
  tab: { Token: 55.2, Initiative: 71.6, Dice: 44.2, Chat: 45.9, Journal: 65.2, Areas: 53.6, DM: 44, Scenes: 64.1, Monsters: 78, Encounters: 91.2, Characters: 88.9, Outliner: 68, Library: 61.8, Menu: 52.3 },
  more: { Token: 73.2, Initiative: 89.6, Dice: 62.2, Chat: 63.9, Journal: 83.2, Areas: 71.6, DM: 55, Scenes: 82.1, Monsters: 96, Encounters: 109.2, Characters: 106.9, Outliner: 86, Library: 79.8, Menu: 70.3, More: 67 },
};
/** DejaVu Sans with today's 8 px padding, which 3.4 replaces. */
const DEJAVU_8: Font = {
  tab: { Token: 63.7, Initiative: 89, Chat: 54.4, Journal: 73.9, Areas: 63, DM: 44, Scenes: 73.7, Monsters: 91.3, Encounters: 106.8, Characters: 103.8, Outliner: 82.5, Library: 74.1, Menu: 61.4 },
  more: { Token: 81.7, Initiative: 107, Chat: 72.4, Journal: 91.9, Areas: 81, DM: 61.6, Scenes: 91.7, Monsters: 109.3, Encounters: 124.8, Characters: 121.8, Outliner: 100.5, Library: 92.1, Menu: 79.4, More: 76 },
};

const DM = [
  ["Token", "play"],
  ["Initiative", "play"],
  ["Chat", "play"],
  ["Journal", "play"],
  ["Areas", "play"],
  ["DM", "play"],
  ["Scenes", "play"],
  ["Monsters", "prepare"],
  ["Encounters", "prepare"],
  ["Characters", "prepare"],
  ["Outliner", "prepare"],
  ["Library", "prepare"],
  ["Menu", "room"],
] as const;
const PLAYER = DM.filter(([t]) => !["DM", "Scenes", "Monsters", "Encounters", "Outliner"].includes(t));

/** The caret More draws after a name, with the 2 px gap before it. */
const CARET = 18;

/** An icon over its name, from the name's own width at 14 px: the words at 11 px, 4 px sides and a 1 px border on each. */
const stackedOf = (words: number) => (words * 11) / 14 + 10;

function widths(font: Font, panels: readonly (readonly [string, string])[], room: number): TabWidths {
  const tabs = panels.map(([t, group]) => {
    // More's width is the words with 6 px sides, a border and the caret, with no 44 px least to hide a short name's own width.
    const stacked = stackedOf(font.more[t]! - CARET - 14);
    return { rest: font.tab[t]!, stacked: Math.max(TAB_MIN, stacked), more: font.more[t]!, moreStacked: stacked + CARET, group };
  });
  return { tabs, moreRest: font.more.More!, room };
}

/** A panel of plain widths, for a case that sets its own. */
const plain = (rest: number, more: number, group = "a") => ({ rest, stacked: rest, more, moreStacked: more, group });

const round = (n: number) => Math.round(n * 10) / 10;

describe("which tabs stand in the row", () => {
  test("all of them when they and More fit with their gaps, and More stays, since it holds Two panels and the way back to a panel hidden on this device (docs/design/design-v1-features.md 6, D-261127-313)", () => {
    const w = widths(MACOS, PLAYER, 600);
    const row = rowWidth(w.tabs, PLAYER.length);
    assert.deepEqual(fitTabs(w), { count: PLAYER.length, moreRoom: 600 - row - 2 });
    // Room for every tab but not for More beside them: one goes into More as for any fit.
    assert.ok(fitTabs({ ...w, room: row + 10 })!.count < PLAYER.length);
  });

  test("otherwise a prefix with More after it", () => {
    assert.deepEqual(fitTabs(widths(MACOS, DM, 300))?.count, 3);
  });

  test("More's reserve is its widest name among the panels it would hold, up to the cap, so a name past the cap never costs a tab", () => {
    const short = { tabs: [plain(50, 60), plain(50, 70), plain(50, 75)], moreRest: 66, room: 0 };
    assert.equal(moreReserve(short, 1), 75);
    assert.equal(moreReserve(short, 2), 75);
    assert.equal(moreReserve({ ...short, tabs: [short.tabs[0]!, plain(50, 64)] }, 1), 66, "never under More's own label");
    const long = { ...short, tabs: [...short.tabs, plain(50, 300)] };
    assert.equal(moreReserve(long, 1), MORE_CAP);
    // 50 + 2 + 92 fits 144, while the long name's own width would have cost the tab.
    assert.deepEqual(fitTabs({ ...long, room: 144 }), { count: 1, moreRoom: 92 });
  });

  test("a group's 8 px gap counts only between tabs in the row, and More follows at the row's 2 px", () => {
    const tabs = [
      plain(50, 60, "a"),
      plain(50, 60, "b"),
      plain(50, 60, "b"),
    ];
    assert.equal(rowWidth(tabs, 2), 50 + 8 + 50);
    assert.equal(rowWidth(tabs, 3), 50 + 8 + 50 + 2 + 50);
    // One tab and More: 50 + 2 + 66, with no group gap though the next tab opens a group.
    assert.deepEqual(fitTabs({ tabs, moreRest: 66, room: 118 }), { count: 1, moreRoom: 66 });
  });

  test("More stands alone when no tab leaves it room, and a room of 0 gives no fit", () => {
    assert.deepEqual(fitTabs(widths(MACOS, DM, 100)), { count: 0, moreRoom: 100 });
    assert.equal(fitTabs(widths(MACOS, DM, 0)), null, "a hidden side panel");
  });

  test("More's room is never under its reserve, and a wider room never fits fewer tabs", () => {
    for (const font of [INTER, MACOS, SEGOE, DEJAVU]) {
      for (const panels of [DM, PLAYER]) {
        let last = 0;
        for (let room = 1; room <= 600; room++) {
          const w = widths(font, panels, room);
          const fit = fitTabs(w)!;
          assert.ok(fit.count >= last, `fewer tabs at ${room}`);
          last = fit.count;
          if (fit.count < panels.length) assert.ok(fit.moreRoom >= moreReserve(w, fit.count) - 1e-9, `More's room at ${room}`);
        }
      }
    }
  });
});

describe("the measured fonts (3.2)", () => {
  /** The panels whose name does not fit beside its icon on More. */
  const cutAt = (font: Font, panels: readonly (readonly [string, string])[], room: number) => {
    const w = widths(font, panels, room);
    const fit = fitTabs(w)!;
    return panels.flatMap(([t], i) => (moreLook(fit, w, i) === "beside" || i < fit.count ? [] : [t]));
  };

  test("at 295 every font holds Token, Initiative and Chat, for the DM and for players", () => {
    for (const [font, room] of [
      [INTER, 116.3],
      [MACOS, 117],
      [SEGOE, 120.9],
      [DEJAVU, 93.9],
    ] as const) {
      for (const panels of [DM, PLAYER]) {
        const fit = fitTabs(widths(font, panels, 295))!;
        assert.equal(fit.count, 3);
        assert.equal(round(fit.moreRoom), room);
      }
    }
  });

  test("DejaVu Sans has no room beside the icon for exactly Monsters, Encounters, Characters and Outliner, and the other three have it for every name", () => {
    assert.deepEqual(cutAt(DEJAVU, DM, 295), ["Monsters", "Encounters", "Characters", "Outliner"]);
    assert.deepEqual(cutAt(DEJAVU, PLAYER, 295), ["Characters"], "a player's More holds only Characters of these");
    assert.deepEqual(cutAt(MACOS, DM, 295), []);
    assert.deepEqual(cutAt(SEGOE, DM, 295), []);
    assert.deepEqual(cutAt(INTER, DM, 295), []);
  });

  test("with macOS's widths, 248 and 236 give two tabs, and at 236 exactly Encounters and Characters have no room beside their icon", () => {
    assert.equal(fitTabs(widths(MACOS, DM, 248))!.count, 2);
    assert.equal(fitTabs(widths(MACOS, DM, 236))!.count, 2);
    assert.deepEqual(cutAt(MACOS, DM, 248), []);
    assert.deepEqual(cutAt(MACOS, DM, 236), ["Encounters", "Characters"]);
  });

  test("with 8 px padding, DejaVu Sans gives two tabs at 295: why the tabs take 6 (3.4)", () => {
    assert.equal(fitTabs(widths(DEJAVU_8, DM, 295))!.count, 2);
  });

  // docs/design/design-v1-split-panel.md 6: "Two panels" heads More's menu, so More must always be there.
  test("More has its room for both roles at every room, also where every panel stands in the row, so Two panels always has its place", () => {
    for (const [name, font] of [["Inter", INTER], ["macOS", MACOS], ["Segoe UI", SEGOE], ["DejaVu Sans", DEJAVU]] as const) {
      for (const [role, panels] of [["DM", DM], ["player", PLAYER]] as const) {
        for (let room = 1; room <= 1200; room++) {
          const w = widths(font, panels, room);
          assert.ok(fitTabs(w)!.moreRoom >= w.moreRest - 1e-9, `${name}, ${role}, ${room} px: no room for More`);
        }
        assert.equal(fitTabs(widths(font, panels, 1200))!.count, panels.length);
      }
    }
  });

  test("More has a look only for a panel it holds", () => {
    const w = widths(DEJAVU, DM, 295);
    const fit = fitTabs(w)!;
    assert.equal(moreLook(fit, w, 1), null, "Initiative, in the row, wider than More's room");
    assert.equal(moreLook(fit, w, 7), "stacked", "Monsters");
    assert.equal(moreLook(fit, w, 11), "beside", "Library");
    assert.equal(moreLook(fit, w, 99), null);
  });
});

describe("each panel's icon in the row (docs/design/design-v1-icons-2.md 3.1)", () => {
  // The registry with Dice after Initiative, and Chat where a device that asks for its tab has it. Its widths in the four fonts were measured as the others were, in Chrome on 2026-10-24. The panel-tabs cases above keep the registry they were written for.
  const DM_NOW = [DM[0]!, DM[1]!, ["Dice", "play"] as const, ...DM.slice(2)];
  const PLAYER_NOW = [PLAYER[0]!, PLAYER[1]!, ["Dice", "play"] as const, ...PLAYER.slice(2)];
  // A named tab is its words' tab with the 16 px icon and its 2 px margin before them, and More draws the icon too.
  const named = (w: TabWidths): TabWidths => ({ ...w, tabs: w.tabs.map((t) => ({ ...t, rest: t.rest + 18, more: t.more + 18 })) });

  test("icon before name where the row still holds as many tabs, else icon over name", () => {
    const wide = widths(INTER, DM_NOW, 1300);
    assert.equal(tabLook(wide, named(wide)), "named", "a room for every named tab keeps the names");
    for (const room of [236, 248, 295]) {
      const w = widths(INTER, DM_NOW, room);
      assert.equal(tabLook(w, named(w)), "stacked", `at ${room} a named row would lose a tab`);
    }
  });

  test("icon over name never holds fewer tabs than the names, at every room up to the side panel's", () => {
    for (let room = 0; room <= 360; room++) {
      for (const font of [INTER, MACOS, SEGOE, DEJAVU]) {
        for (const panels of [DM_NOW, PLAYER_NOW]) {
          const w = widths(font, panels, room);
          const look = tabLook(w, named(w));
          if (look === null) continue;
          const drawn = fitTabs(widthsFor(look, named(w)))!.count;
          assert.ok(drawn >= fitTabs(w)!.count, `${room}: ${drawn} tabs drawn, the names alone held ${fitTabs(w)!.count}`);
        }
      }
    }
  });

  test("a tab with its icon over its name is as wide as drawn and never under its 44 px target, and a 295 px row then holds Token, Initiative, Dice and Chat where names beside held three, but for DejaVu Sans, whose Chat joins at 300", () => {
    for (const font of [INTER, MACOS, SEGOE, DEJAVU]) {
      for (const panels of [DM_NOW, PLAYER_NOW]) {
        const w = widths(font, panels, 295);
        const drawn = widthsFor("stacked", named(w));
        assert.deepEqual(drawn.tabs.map((t) => t.rest), w.tabs.map((t) => Math.max(TAB_MIN, t.stacked)));
        assert.ok(drawn.tabs[1]!.rest > TAB_MIN, "Initiative is wider than the least");
        assert.deepEqual(panels.slice(0, fitTabs({ ...drawn, room: font === DEJAVU ? 300 : 295 })!.count).map(([t]) => t), ["Token", "Initiative", "Dice", "Chat"]);
        assert.equal(fitTabs(w)!.count, 3, "the names alone");
        assert.ok(fitTabs(drawn)!.count >= 3, "never fewer than the names");
      }
    }
    assert.deepEqual(widthsFor("stacked", { ...widths(INTER, DM_NOW, 295), tabs: [{ ...plain(60, 80), stacked: 20 }] }).tabs.map((t) => t.rest), [TAB_MIN], "a narrower measure keeps the target");
  });

  test("without Chat, whose button is in the top bar, a DM's 295 px row has Journal as its fourth tab, but for DejaVu Sans, and a player's holds three, since Characters is wider and waits for a wider side panel", () => {
    const dm = DM_NOW.filter(([t]) => t !== "Chat");
    const pat = [PLAYER_NOW[0]!, PLAYER_NOW[1]!, PLAYER_NOW[2]!, ["Characters", "play"] as const, ...PLAYER_NOW.slice(3).filter(([t]) => t !== "Chat" && t !== "Characters")];
    const least = (font: Font, panels: typeof pat, title: string) => {
      const drawn = widthsFor("stacked", named(widths(font, panels, 0)));
      for (let room = 0; room <= 400; room++) if (panels.slice(0, fitTabs({ ...drawn, room })?.count ?? 0).some(([t]) => t === title)) return room;
      return null;
    };
assert.deepEqual([INTER, MACOS, SEGOE, DEJAVU].map((font) => least(font, dm, "Journal")), [294, 294, 290, 310]);
    assert.deepEqual([INTER, MACOS, SEGOE, DEJAVU].map((font) => least(font, pat, "Characters")), [313, 313, 306, 334]);
  });

  test("More names every panel it holds whole at every room the four fonts leave it, under its icon where beside it is too wide, but for the two longest in DejaVu Sans", () => {
    const seen = new Map<Font, Map<string, Set<string>>>();
    for (const font of [INTER, MACOS, SEGOE, DEJAVU]) {
      const looks = new Map<string, Set<string>>();
      for (let room = 295; room <= 640; room++) {
        const w = widthsFor("stacked", named(widths(font, DM_NOW, room)));
        const fit = fitTabs(w)!;
        DM_NOW.forEach(([t], i) => {
          const look = moreLook(fit, w, i);
          if (look) looks.set(look, (looks.get(look) ?? new Set()).add(t));
        });
      }
      seen.set(font, looks);
    }
    for (const font of [INTER, MACOS, SEGOE]) {
      assert.equal(seen.get(font)!.get("cut"), undefined);
      assert.ok(seen.get(font)!.get("stacked")!.has("Encounters"));
      assert.ok(seen.get(font)!.get("beside")!.has("Areas"));
    }
    assert.deepEqual([...seen.get(DEJAVU)!.get("cut")!].sort(), ["Characters", "Encounters"]);
  });

  test("a look per width: beside while it fits, then under, then cut", () => {
    const w: TabWidths = { tabs: [plain(200, 200), { ...plain(200, 100), moreStacked: 80 }], moreRest: 66, room: 0 };
    const at = (moreRoom: number) => moreLook({ count: 0, moreRoom }, w, 1);
    assert.deepEqual([at(100), at(99), at(80), at(79)], ["beside", "stacked", "stacked", "cut"]);
    assert.equal(moreLook({ count: 2, moreRoom: 0 }, w, 1), null, "a panel in the row");
  });

  // The header line cost a computer's panel 45 px, where hover and focus already name a cut tab (D-261024-36 amended), and a tab that draws its name needs none.
  test("the header names the open panel only where More cuts its name, on a touch pointer", () => {
    assert.equal(headerNamesOpen("cut", true), true);
    assert.equal(headerNamesOpen("cut", false), false, "a computer");
    for (const more of ["beside", "stacked", null] as const) assert.equal(headerNamesOpen(more, true), false, `${more}`);
  });
});

describe("the panels a device keeps out of the row (docs/design/design-v1-qol.md 3, Q10)", () => {
  // DM and Scenes stand under Run the table in the app, so DM beside Dice takes a group's gap.
  const DM_NOW = [DM[0]!, DM[1]!, ["Dice", "play"] as const, ...DM.slice(2).map(([t, group]) => [t, t === "DM" || t === "Scenes" ? "table" : group] as const)];
  const PLAYER_NOW = [PLAYER[0]!, PLAYER[1]!, ["Dice", "play"] as const, ...PLAYER.slice(2)];
  const named = (w: TabWidths): TabWidths => ({ ...w, tabs: w.tabs.map((t) => ({ ...t, rest: t.rest + 18, more: t.more + 18 })) });
  /** The panels in the fit's order with `left` out of the row, and the widths for them. */
  const leaving = (font: Font, panels: readonly (readonly [string, string])[], left: readonly string[], room: number) => {
    const { ordered, kept } = keptOrder(panels.map(([id, group]) => ({ id, group })), new Set(left));
    const w = widths(font, ordered.map((p) => [p.id, p.group] as const), room);
    return { ordered: ordered.map((p) => p.id), w: { ...w, kept } };
  };
  /** The row as drawn: the look the side panel picks, then its fit, as SideTabs does. */
  const drawnRow = (ordered: readonly string[], w: TabWidths) => {
    const look = tabLook(w, named(w))!;
    return ordered.slice(0, fitTabs(widthsFor(look, named(w)))!.count);
  };

  test("untouched, every panel is kept and the row is exactly today's at every room up to 700 px", () => {
    for (const font of [INTER, MACOS, SEGOE, DEJAVU]) {
      for (const panels of [DM_NOW, PLAYER_NOW]) {
        for (let room = 0; room <= 700; room++) {
          const today = widths(font, panels, room);
          const { ordered, w } = leaving(font, panels, [], room);
          assert.deepEqual(ordered, panels.map(([t]) => t));
          assert.deepEqual(fitTabs(w), fitTabs(today), `${room}`);
          assert.equal(tabLook(w, named(w)), tabLook(today, named(today)), `${room}`);
        }
      }
    }
  });

  test("with Chat, Journal and Areas left out, DM is the fourth tab of the 360 px side panel's row, and More holds them", () => {
    for (const font of [INTER, MACOS, SEGOE, DEJAVU]) {
      // DejaVu Sans, the widest font, needs 11 px more for a fourth tab.
      const { ordered, w } = leaving(font, DM_NOW, ["Chat", "Journal", "Areas"], font === DEJAVU ? 306 : 295);
      assert.deepEqual(drawnRow(ordered, w), ["Token", "Initiative", "Dice", "DM"]);
    }
    // The same ticks at 640 px keep the registry's order among the kept panels, and nothing left out joins the row.
    const { ordered, w } = leaving(INTER, DM_NOW, ["Chat", "Journal", "Areas"], 640);
    const row = drawnRow(ordered, w);
    assert.deepEqual(row.slice(0, 5), ["Token", "Initiative", "Dice", "DM", "Scenes"]);
    assert.ok(!row.some((t) => ["Chat", "Journal", "Areas"].includes(t)));
  });

  test("a panel left out keeps More in the row even where every kept panel fits, and More's room counts its name", () => {
    const { w } = leaving(INTER, PLAYER_NOW, ["Characters"], 2000);
    const fit = fitTabs(w)!;
    assert.equal(fit.count, PLAYER_NOW.length - 1, "every kept panel in the row");
    assert.ok(fit.moreRoom >= INTER.more.Characters!, "and More after them, wide enough for Characters");
    const index = w.tabs.length - 1;
    assert.equal(moreLook(fit, w, index), "beside");
  });

  test("never more tabs than the kept ones, never a left-out one in the row, and a wider room never fits fewer", () => {
    const names: string[] = DM_NOW.map(([t]) => t);
    // Every way to leave out the first few panels, the last few, or every other one.
    const choices = [...names.map((_, i) => names.slice(0, i)), ...names.map((_, i) => names.slice(i)), names.filter((_, i) => i % 2 === 0)];
    for (const left of choices) {
      let last = 0;
      for (let room = 1; room <= 700; room += 3) {
        const { ordered, w } = leaving(INTER, DM_NOW, left, room);
        const fit = fitTabs(w)!;
        assert.ok(fit.count <= names.length - left.length, `${left.join(",")} at ${room}`);
        assert.ok(ordered.slice(0, fit.count).every((t) => !left.includes(t)));
        assert.ok(fit.count >= last, `fewer tabs at ${room} with ${left.join(",")} left out`);
        last = fit.count;
        if (left.length > 0) assert.ok(fit.moreRoom >= moreReserve(w, fit.count) - 1e-9, "More always has its room");
      }
    }
  });

  test("every panel left out: More alone, and the order is the registry's in each part", () => {
    const { w } = leaving(INTER, DM_NOW, DM_NOW.map(([t]) => t), 640);
    assert.deepEqual(fitTabs(w), { count: 0, moreRoom: 640 });
    const { ordered } = keptOrder([{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }], new Set(["b", "zzz", "a"]));
    assert.deepEqual(ordered.map((p) => p.id), ["c", "d", "a", "b"], "an id with no panel is ignored");
  });
});
