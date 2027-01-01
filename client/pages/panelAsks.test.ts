import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import type { RoomState } from "#shared/model.ts";
import { actor, character, P1, rng, room, token } from "#shared/testutil.ts";
import { panelsPage } from "./panelAsksTestutil.ts";

/*
 * A page with something typed or picked that only its own button sends, on
 * every way out of it (components/useLeaveAsk.tsx), over the real panels,
 * sheet, header and store.
 */

let r: Awaited<ReturnType<typeof panelsPage>>;
afterEach(() => r.leave());

const gob = token("gob", { name: "Goblin", actor: { inline: actor() } });
const orc = token("orc", { name: "Orc", x: 9, actor: { inline: actor() } });
const thorn = character("thorn", { name: "Thorn", ownerIds: ["p1"] });
const bree = character("bree", { name: "Bree", ownerIds: ["p1"] });
const table = (over: Partial<RoomState> = {}) => room({ tokens: { gob, orc }, characters: { thorn, bree }, ...over });

/** A form half filled in, in `panel`, and whether it still holds that. */
type Form = { panel: string; state?: RoomState; selected?: string; fill(): Promise<void>; holds(): boolean };

const poisoned = async () => {
  await r.tap("Add a condition");
  await r.tap("Poisoned");
  await r.choose("Duration", "rounds");
  await r.type("Rounds", "7");
};
const rounds = () => r.field("Rounds")?.value === "7";

const CONDITION: Form = {
  panel: "characters",
  fill: async () => {
    await r.tap(/Thorn/);
    await poisoned();
  },
  holds: rounds,
};

/** Every way out of a phone's sheet. `to` is the panel it leads to, null for the map. */
const WAYS: Readonly<Record<string, { go(): Promise<void>; to: string | null }>> = {
  "the sheet's close": { go: () => r.tap(/^Close [A-Z]\w+$/), to: null },
  Escape: { go: () => r.escape(), to: null },
  "the browser's Back": { go: () => r.browserBack(), to: null },
  "Panels in the toolbar": { go: () => r.act(() => r.ui.closeSheets()), to: null },
  "a link to another panel": { go: () => r.act(() => r.ui.openPanel("dice")), to: "dice" },
};

/** One press asks once, the same press again takes the question back, Keep editing keeps, and Discard goes where the press was going. */
async function asksOnce(go: () => Promise<void>, holds: () => boolean, gone: () => boolean): Promise<void> {
  for (const answer of [go, () => r.tap("Keep editing")]) {
    await go();
    assert.deepEqual([r.asks(), r.questions(), holds()], [true, 1, true], "asks once, over the form as it was");
    await answer();
    assert.deepEqual([r.asks(), holds(), gone()], [false, true, false], "the question goes, and nothing with it");
  }
  await go();
  await r.tap("Discard");
  assert.deepEqual([r.asks(), gone()], [false, true], "Discard goes on with the press");
  assert.deepEqual(r.sent, [], "and nothing was sent");
}

describe("the page of a condition half made, on a player's phone", () => {
  const open = async () => {
    r = await panelsPage(table({ characters: { thorn } }), "characters", { you: P1 });
    await poisoned();
  };

  for (const [name, way] of Object.entries(WAYS))
    test(`${name} asks`, async () => {
      await open();
      await asksOnce(way.go, rounds, () => r.local().panel === way.to);
    });

  test("its own Back asks, and then leads to the conditions", async () => {
    await open();
    await asksOnce(() => r.tap(/^Back$/), rounds, () => r.has("Close") && r.field("Rounds") === undefined);
    assert.equal(r.local().panel, "characters");
  });

  test("the header's Back to Characters asks, and then leads to the list", async () => {
    await open();
    await asksOnce(() => r.tap("Back to Characters"), rounds, () => r.has("All panels"));
    assert.equal(r.local().panel, "characters");
  });

  test("one press that came with another leaves no second question: each means no to the one that stands", async () => {
    await open();
    await r.tap(/^Back$/);
    await WAYS["the sheet's close"]!.go();
    assert.deepEqual([r.asks(), rounds(), r.local().panel], [false, true, "characters"]);
  });

  test("the second half of a double press leaves the question up", async () => {
    await open();
    await r.act(() => r.ui.closePanel());
    await r.again(() => r.ui.closePanel());
    assert.deepEqual([r.questions(), rounds(), r.local().panel], [1, true, "characters"]);
  });

  test("a form as it opened asks nothing, and neither does one its button has sent", async () => {
    r = await panelsPage(table({ characters: { thorn } }), "characters", { you: P1 });
    await r.tap("Add a condition");
    await r.tap("Poisoned");
    await r.tap("Close Characters");
    assert.equal(r.local().panel, null);
    await r.act(() => r.ui.openPanel("characters"));
    await poisoned();
    await r.tap(/^Add$/);
    assert.equal(r.sent.length, 1);
    await r.tap("Close Characters");
    assert.equal(r.local().panel, null);
  });

  test("a page opened from a chip or the search asks for another character, and for the list", async () => {
    const { characterPageSlot, leaveCharacterPage, openCharacterPage, openNewCharacter } = await import("../features/tokens/characterPage.ts");
    r = await panelsPage(table(), "characters");
    await CONDITION.fill();
    const store = r.scope.get(characterPageSlot);
    const turn = (to: string) => () => r.act(() => leaveCharacterPage(r.scope, to, () => openCharacterPage(store, to)));
    await turn("thorn")();
    assert.deepEqual([r.asks(), rounds()], [false, true], "the page that shows is no other page");
    await asksOnce(turn("bree"), rounds, () => store.getState().characterId === "bree" && !rounds());
    await poisoned();
    await asksOnce(() => r.act(() => openNewCharacter(r.scope, r.ui, { thorn, bree })), rounds, () => store.getState().form?.kind === "new");
  });

  test("what takes the page's place inside the panel asks too", async () => {
    r = await panelsPage(table(), "characters");
    await CONDITION.fill();
    await r.tap(/^Companions/);
    await asksOnce(() => r.tap(/^Add a companion/), rounds, () => r.text().includes("Add and place"));
  });
});

describe("a sheet over the whole screen", () => {
  test("asks on Escape, and is open again with the question where the browser closed it by itself", async () => {
    r = await panelsPage(table(), "token", { full: true, selected: "gob" });
    await poisoned();
    await r.escape();
    assert.deepEqual([r.questions(), rounds(), r.open()], [1, true, true]);
    await r.escape();
    assert.deepEqual([r.questions(), rounds(), r.open()], [0, true, true], "and Escape again takes it back");
    await r.closedByBrowser();
    assert.deepEqual([r.questions(), rounds(), r.open()], [1, true, true]);
    await r.tap("Discard");
    assert.equal(r.local().panel, null);
  });
});

test("what a press noted for the next render waits with it, and comes back only with Discard", async () => {
  r = await panelsPage(table(), "token", { selected: "gob" });
  await poisoned();
  const press = () =>
    r.act(() => {
      r.note.current = "focus the dice";
      r.ui.openPanel("dice");
    });
  await press();
  assert.equal(r.note.current, null);
  await r.tap("Keep editing");
  assert.equal(r.note.current, null);
  await press();
  await r.tap("Discard");
  assert.deepEqual([r.note.current, r.local().panel], ["focus the dice", "dice"]);
});

describe("in the side panel of a computer", () => {
  const WIDE: Readonly<Record<string, { go(): Promise<void>; gone(): boolean }>> = {
    "another tab": { go: () => r.act(() => r.ui.openPanel("journal", { pane: "top" })), gone: () => r.local().tab === "journal" },
    "a link to another panel": { go: () => r.act(() => r.ui.openPanel("dice")), gone: () => r.local().tab === "dice" },
    // Chat's button puts the side panel back as it stood.
    "the side panel put back as it was": { go: () => r.act(() => r.ui.placeSide({ tab: "log", below: null, panel: "log", sidePanelHidden: false })), gone: () => r.local().tab === "log" },
    // Nothing floats over the map that Back would close, so it closes the form and not the room.
    "the browser's Back": { go: () => r.browserBack(), gone: () => r.local().tab === "token" && r.field("Rounds") === undefined },
  };
  for (const [name, way] of Object.entries(WIDE))
    test(`${name} asks`, async () => {
      r = await panelsPage(table(), "token", { wide: true, selected: "gob" });
      await poisoned();
      await asksOnce(way.go, rounds, way.gone);
    });

  test("the lower of two panels asks as it is closed or changed, and the other one's tab asks nothing", async () => {
    r = await panelsPage(table(), "journal", { wide: true, selected: "gob" });
    await r.act(() => {
      r.ui.fitSplit(true);
      r.ui.openPanel("token", { pane: "below" });
      r.ui.splitPanels(true, { top: "journal", below: "token" });
    });
    await r.loaded();
    await poisoned();
    await r.act(() => r.ui.openPanel("dice", { pane: "top" }));
    assert.deepEqual([r.asks(), rounds(), r.local().tab], [false, true, "dice"]);
    await r.act(() => r.ui.swapPanels());
    assert.deepEqual([r.asks(), rounds(), r.local().tab], [false, true, "token"], "a swap keeps both");
    await r.act(() => r.ui.swapPanels());
    await asksOnce(() => r.act(() => r.ui.splitPanels(false)), rounds, () => r.local().below === null);
  });

  test("a panel that waited for the side panel's measure waits for the answer too, and the measure stands", async () => {
    r = await panelsPage(table(), "token", { wide: true, selected: "gob" });
    await r.act(() => {
      r.ui.splitPanels(true, { top: "token", below: "journal" });
      r.ui.fitSplit(false);
    });
    await poisoned();
    await r.act(() => {
      r.ui.fitSplit(null);
      r.ui.openPanel("dice");
      r.ui.fitSplit(false);
    });
    assert.deepEqual([r.questions(), rounds(), r.local().tab, r.local().splitFits], [1, true, "token", false]);
    await r.tap("Discard");
    assert.deepEqual([r.local().tab, r.local().below, r.local().pendingOpen], ["dice", "journal", null]);
  });

  test("a panel hidden with the form in it comes back for the question", async () => {
    r = await panelsPage(table(), "token", { wide: true, selected: "gob" });
    await poisoned();
    await r.act(() => r.ui.hideSidePanel(true));
    assert.equal(r.asks(), false);
    await r.act(() => r.ui.openPanel("dice"));
    assert.deepEqual([r.asks(), r.local().sidePanelHidden, r.local().tab], [true, false, "token"]);
  });
});

test("a phone's hidden sheet comes back for the question", async () => {
  r = await panelsPage(table(), "token", { selected: "gob" });
  await poisoned();
  await r.act(() => r.ui.hideSheet(true));
  await r.act(() => r.ui.openPanel("dice"));
  assert.deepEqual([r.asks(), r.local().sheetHidden, r.local().panel], [true, false, "token"]);
  await r.act(() => r.ui.hideSheet(true));
  await r.browserBack();
  assert.deepEqual([r.local().panel, r.local().sheetHidden], ["token", false], "and Back does not leave the room over it");
});

describe("a tap on the map", () => {
  for (const wide of [false, true])
    test(`asks nothing and drops nothing, ${wide ? "beside the side panel" : "over a phone's sheet"}`, async () => {
      r = await panelsPage(table(), "token", { wide, selected: "gob" });
      await poisoned();
      for (const to of ["orc", null]) {
        await r.act(() => r.ui.tap(to));
        assert.deepEqual([r.asks(), r.field("Rounds")], [false, undefined], "the panel shows what was tapped");
        await r.act(() => r.ui.tap("gob"));
        assert.deepEqual([r.asks(), rounds()], [false, true], "and the form is there again as it was left");
      }
    });

  test("leaves the form for the panel's close to ask about, on the token it is of, and Discard gives the selection back", async () => {
    r = await panelsPage(table(), "token", { selected: "gob" });
    await poisoned();
    await r.act(() => r.ui.tap("orc"));
    await r.tap("Close Token");
    assert.deepEqual([r.questions(), rounds(), r.local().selectedIds, r.local().panel], [1, true, ["gob"], "token"]);
    await r.tap("Keep editing");
    await r.act(() => r.ui.tap("orc"));
    await r.tap("Close Token");
    await r.tap("Discard");
    assert.deepEqual([r.local().selectedIds, r.local().panel], [["orc"], null]);
  });

  test("puts a question that stands out of sight with its form, and the next way out brings both back", async () => {
    r = await panelsPage(table(), "token", { selected: "gob" });
    await poisoned();
    await r.tap("Close Token");
    await r.act(() => r.ui.tap("orc"));
    assert.equal(r.asks(), false);
    await r.tap("Close Token");
    assert.deepEqual([r.questions(), rounds(), r.local().panel], [1, true, "token"]);
    await r.tap("Close Token");
    assert.deepEqual([r.asks(), rounds(), r.local().panel], [false, true, "token"]);
  });

  test("and a token deleted takes its form with it, with no question about nothing", async () => {
    r = await panelsPage(table(), "token", { selected: "gob" });
    await poisoned();
    await r.act(() => {
      r.store.dispatch({ t: "token.delete", tokenId: "gob" });
      r.ui.closePanel();
    });
    assert.deepEqual([r.asks(), r.local().panel], [false, null]);
  });
});

test("a form that keeps its words asks nothing on its way out, and has them as its panel opens again", async () => {
  r = await panelsPage(table(), "characters");
  await r.tap("New character");
  await r.type("Name", "Mara");
  for (const way of Object.values(WAYS)) {
    await way.go();
    assert.deepEqual([r.asks(), r.local().panel], [false, way.to]);
    await r.act(() => r.ui.openPanel("characters"));
    await r.loaded();
    assert.equal(r.field("Name")?.value, "Mara");
  }
});

test("random presses never lose what was typed but by Discard, and never bring up two questions", async () => {
  for (const seed of [1, 2, 3, 4]) {
    const random = rng(seed);
    const wide = seed % 2 === 0;
    r = await panelsPage(table(), "token", { wide, selected: "gob" });
    await poisoned();
    const ways = wide ? [() => r.act(() => r.ui.openPanel("journal", { pane: "top" })), () => r.browserBack()] : Object.values(WAYS).map((way) => way.go);
    const presses: [string, () => Promise<void>][] = [
      ...ways.map((go, i): [string, () => Promise<void>] => [`way ${i}`, go]),
      ["orc", () => r.act(() => r.ui.tap("orc"))],
      ["goblin", () => r.act(() => r.ui.tap("gob"))],
      ["no token", () => r.act(() => r.ui.tap(null))],
      ["hide", () => r.act(() => (wide ? r.ui.hideSidePanel(true) : r.ui.hideSheet(true)))],
      ["show", () => r.act(() => (wide ? r.ui.hideSidePanel(false) : r.ui.hideSheet(false)))],
      ["keep", async () => void (r.questions() > 0 && (await r.tap("Keep editing")))],
    ];
    const done: string[] = [];
    for (let i = 0; i < 40; i++) {
      const [name, press] = presses[Math.floor(random() * presses.length)]!;
      await press();
      done.push(name);
      const told = `seed ${seed}: ${done.join(", ")}`;
      assert.ok(r.questions() <= 1, told);
      assert.equal(wide ? r.local().tab : r.local().panel, "token", told);
      assert.deepEqual(r.sent, [], told);
      if (r.questions() === 1) assert.ok(rounds(), `${told}: the question stands over what it is about`);
    }
    await r.act(() => (wide ? r.ui.hideSidePanel(false) : r.ui.hideSheet(false)));
    await r.act(() => r.ui.tap("gob"));
    assert.ok(rounds(), `seed ${seed}: ${done.join(", ")}: still there`);
    if (seed < 4) await r.leave();
  }
});
