import { page, PageEvent, press } from "../components/testing/dom.ts";
import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import type { InitEntry, RoomState, Viewer } from "#shared/model.ts";
import type { Op } from "#shared/protocol.ts";
import { applyOp } from "#shared/reducer.ts";
import { actor, character, customMonster, DM, entry, P1, rng, room, scene, token } from "#shared/testutil.ts";
import type { SearchRoute } from "../features/search/entry.ts";
import { panelsPage } from "./panelAsksTestutil.ts";

const { openAt, routeSlot } = await import("../features/search/route.ts");
const { panelDraftsSlot } = await import("../lib/drafts.ts");
const { characterPageSlot } = await import("../features/tokens/characterPage.ts");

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
const fight = { id: "e1", round: 1, turnId: "a", entries: [entry("a", { tokenId: "gob" }), entry("b", { tokenId: "orc", value: 5 })] } as never;
const withPlayers = (playersCreateCharacters: boolean) => {
  const { meta } = room({});
  return { ...meta, settings: { ...meta.settings, playersCreateCharacters } };
};
const clock = { id: "c1", at: 600, shown: true, calendar: { kind: "days" } } as never;

/** A form half filled in, in `panel`, and whether it still holds that. */
type Form = { panel: string; state?: RoomState; selected?: string; fill(): Promise<void>; holds(): boolean };

const poisoned = async () => {
  await r.tap("Add a condition");
  await r.tap("Poisoned");
  await r.choose("Duration", "rounds");
  await r.type("Rounds", "7");
};
const rounds = () => r.field("Rounds")?.value === "7";
const unfold = async (title: string, field: string) => {
  await r.loaded();
  if (!r.field(field)) await r.tap(title);
};

const CONDITION: Form = {
  panel: "characters",
  fill: async () => {
    await r.tap(/Thorn/);
    await poisoned();
  },
  holds: rounds,
};

/** Every form in a panel that sends what it holds only by its own button and would lose it with its panel. */
const FORMS: Readonly<Record<string, Form>> = {
  "a condition on a character's page": CONDITION,
  "a condition on a token": { panel: "token", selected: "gob", fill: poisoned, holds: rounds },
  "a folder's new name": {
    panel: "scenes",
    state: table({ scenes: { s1: scene("s1", { name: "Hall", folder: "Act one" }), s2: scene("s2", { order: 1, folder: "Act one" }) } }),
    fill: async () => {
      await r.tap("Rename folder");
      await r.type("Folder name", "Act two");
    },
    holds: () => r.field("Folder name")?.value === "Act two",
  },
  "several Initiative values": {
    panel: "tracker",
    state: table({ encounter: fight }),
    fill: async () => {
      await r.tap("Type several values");
      await r.type("Goblin Initiative", "17");
    },
    holds: () => r.field("Goblin Initiative")?.value === "17",
  },
  "a Ready action's trigger": {
    panel: "tracker",
    state: table({ encounter: fight }),
    fill: async () => {
      await r.tap("Goblin options");
      await r.type("Trigger for the Ready action", "the door opens");
    },
    holds: () => r.field("Trigger for the Ready action")?.value === "the door opens",
  },
  "the HP of a Short Rest": {
    panel: "token",
    selected: "gob",
    fill: async () => {
      await r.tap("Uses and rest");
      await r.tap("Short Rest");
      await r.type("HP regained from Hit Point Dice", "6");
    },
    holds: () => r.field("HP regained from Hit Point Dice")?.value === "6",
  },
  "a companion being made of a token": {
    panel: "token",
    selected: "gob",
    fill: async () => {
      await r.tap("Token settings");
      await r.tap("Make a companion");
      await r.choose("Belongs to", "thorn");
    },
    holds: () => r.text().includes("Belongs to"),
  },
  "Dawn and dusk": {
    panel: "time",
    state: table({ clock }),
    fill: async () => {
      await r.tap("Change");
      await r.type("Dawn", "05:00");
    },
    holds: () => r.field("Dawn")?.value === "05:00",
  },
  "a clock not started yet": {
    panel: "time",
    fill: async () => {
      await r.type("Time", "09:15");
    },
    holds: () => r.field("Time")?.value === "09:15",
  },
  "a new player password": {
    panel: "menu",
    fill: async () => {
      await r.tap("Members");
      await unfold("Player password", "New player password");
      await r.type("New player password", "three words here");
    },
    holds: () => r.field("New player password")?.value === "three words here",
  },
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

test("two forms half made in one panel each have their say", async () => {
  r = await panelsPage(table(), "token", { selected: "gob" });
  await poisoned();
  await FORMS["the HP of a Short Rest"]!.fill();
  const both = () => [rounds(), FORMS["the HP of a Short Rest"]!.holds()];
  await r.tap("Close Token");
  assert.deepEqual([r.questions(), ...both()], [1, true, true]);
  await r.tap("Discard");
  assert.deepEqual([r.questions(), both().filter(Boolean).length, r.local().panel], [1, 1, "token"], "the other one asks next");
  await r.tap("Discard");
  assert.equal(r.local().panel, null);
});

test("and the question of the older one, where that stands, is the one a press takes back", async () => {
  r = await panelsPage(table(), "token", { selected: "gob" });
  await poisoned();
  await FORMS["the HP of a Short Rest"]!.fill();
  await r.tap(/^Back$/);
  await r.tap("Close Token");
  assert.deepEqual([r.questions(), rounds(), r.local().panel], [0, true, "token"]);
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

  test("leaves the forms of two creatures to ask in turn, and the creature selected is the one selected at the end", async () => {
    const imp = token("imp", { name: "Imp", x: 15, actor: { inline: actor() } });
    r = await panelsPage(table({ tokens: { gob, orc, imp } }), "token", { selected: "gob" });
    await poisoned();
    await r.act(() => r.ui.tap("orc"));
    await poisoned();
    await r.act(() => r.ui.tap("imp"));
    await r.tap("Close Token");
    await r.tap("Discard");
    assert.deepEqual([r.questions(), rounds(), r.local().panel], [1, true, "token"], "the other one asks next");
    await r.tap("Discard");
    assert.deepEqual([r.local().selectedId, r.local().panel], ["imp", null]);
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

describe("a page turned inside its panel", () => {
  /** A result picked in the room search (features/search/route.ts), as the room lends the route its part. */
  const pick = (route: SearchRoute) => async () => {
    r.scope.get(routeSlot).room = { offers: () => true, ask() {} };
    await r.act(() => void openAt(r.scope, r.ui, route));
    await r.loaded();
  };
  const heading = () => r.has("Back to");

  test("another monster picked in the search asks over a card's choices, and the same one does not", async () => {
    r = await panelsPage(table({ monsters: { m1: customMonster("m1", { name: "Bog thing" }), m2: customMonster("m2", { name: "Cave thing" }) } }), "monsters");
    await r.tap(/Bog thing/);
    await r.tick("Average HP");
    await r.type("HP for each", "31");
    const holds = () => r.field("HP for each")?.value === "31";
    await pick({ panel: "monsters", page: "monster:m1" })();
    assert.deepEqual([r.asks(), holds()], [false, true]);
    await asksOnce(pick({ panel: "monsters", page: "monster:m2" }), holds, () => r.page().includes("Cave thing") && !holds());
  });

  test("another page of the Menu asks over a typed player password", async () => {
    const form = FORMS["a new player password"]!;
    r = await panelsPage(table(), "menu");
    await form.fill();
    await pick({ panel: "menu", page: "members", anchor: "menu.members.password.new" })();
    assert.deepEqual([r.asks(), form.holds()], [false, true], "the page that shows");
    await asksOnce(pick({ panel: "menu", page: "about" }), form.holds, () => r.page().includes("About"));
  });

  test("another character's page asks over a condition, and so does the list", async () => {
    r = await panelsPage(table(), "characters");
    await CONDITION.fill();
    await asksOnce(pick({ panel: "characters", page: "character:bree" }), rounds, () => r.page().includes("Bree"));
    await poisoned();
    await asksOnce(pick({ panel: "characters", anchor: "characters.party-long-rest" }), rounds, () => !heading() || r.has("All panels"));
  });

  test("a result in another panel waits whole for the answer, so a panel opened later is not turned to it", async () => {
    r = await panelsPage(table({ monsters: { m1: customMonster("m1", { name: "Bog thing" }) } }), "token", { selected: "gob" });
    await poisoned();
    await pick({ panel: "monsters", page: "monster:m1" })();
    assert.deepEqual([r.questions(), r.local().panel, r.scope.get(routeSlot).store.getState().request], [1, "token", null]);
    await r.tap("Discard");
    await r.loaded();
    assert.deepEqual([r.local().panel, r.page().includes("Bog thing")], ["monsters", true]);
  });

  test("Rename folder on another folder asks, and so does Reorder", async () => {
    r = await panelsPage(table({ scenes: { s1: scene("s1", { folder: "Act one" }), s2: scene("s2", { order: 1, folder: "Act two" }) } }), "scenes");
    const holds = () => r.field("Folder name")?.value === "Act nine";
    const rename = async () => {
      await r.tap("Rename folder Act two");
      await r.type("Folder name", "Act nine");
    };
    await rename();
    await asksOnce(() => r.tap("Rename folder Act one"), holds, () => r.field("Folder name")?.value === "Act one");
    assert.ok((page.activeElement as unknown) === r.field("Folder name"), "the focus is in the new field");
    await r.tap("Cancel");
    await rename();
    await asksOnce(() => r.tap("Reorder"), holds, () => r.has("Done"));
  });

  test("a trigger typed in a row's options stays as they shut or another row's open, and Type several values asks", async () => {
    const form = FORMS["a Ready action's trigger"]!;
    r = await panelsPage(table({ encounter: fight }), "tracker");
    await form.fill();
    for (const name of ["Goblin options", "Orc options"]) {
      await r.tap(name);
      assert.deepEqual([r.asks(), r.held(["the door opens"])], [false, ["the door opens"]], "out of sight, and not lost");
      await r.tap("Goblin options");
      assert.ok(form.holds());
    }
    await r.tap("Orc options");
    await asksOnce(() => r.tap("Type several values"), form.holds, () => r.field("Goblin Initiative") !== undefined);
  });

  test("a folder's new name kept under New scene's page comes back into sight by Back, and to ask", async () => {
    const form = FORMS["a folder's new name"]!;
    r = await panelsPage(form.state!, "scenes");
    await form.fill();
    await r.tap("New scene");
    assert.deepEqual([r.asks(), form.holds()], [false, false], "out of sight, and not lost");
    await r.tap("Back to Scenes");
    assert.deepEqual([r.standing(), form.holds()], [0, true], "Back only brings it into sight");
    await r.tap("New scene");
    await r.tap("Close Scenes");
    assert.deepEqual([r.questions(), form.holds(), r.local().panel], [1, true, "scenes"]);
    await r.tap("Discard");
    assert.equal(r.local().panel, null);
  });
});

describe("every form that sends only by its own button", () => {
  for (const [name, form] of Object.entries(FORMS)) {
    const open = async (wide: boolean) => {
      r = await panelsPage(form.state ?? table(), form.panel, { wide, selected: form.selected });
      await form.fill();
      assert.ok(form.holds(), "the form is filled in");
      assert.deepEqual([r.asks(), r.sent], [false, []]);
    };
    test(`${name}: every way out of a phone's sheet`, async () => {
      await open(false);
      for (const way of Object.values(WAYS)) {
        await way.go();
        assert.deepEqual([r.questions(), form.holds(), r.local().panel], [1, true, form.panel]);
        await way.go();
        assert.deepEqual([r.asks(), form.holds(), r.local().panel], [false, true, form.panel], "the same press again means no");
      }
      await asksOnce(WAYS["the sheet's close"]!.go, form.holds, () => r.local().panel === null);
    });
    test(`${name}: another tab of the side panel`, async () => {
      await open(true);
      await asksOnce(() => r.act(() => r.ui.openPanel("journal", { pane: "top" })), form.holds, () => r.local().tab === "journal");
    });
  }

  test("a monster's card, and its Place, which closes the sheet, asks nothing", async () => {
    r = await panelsPage(table({ monsters: { m1: customMonster("m1", { name: "Bog thing" }) } }), "monsters");
    const fill = async () => {
      await r.tap(/Bog thing/);
      await r.tick("Average HP");
      await r.type("HP for each", "31");
    };
    const holds = () => r.field("HP for each")?.value === "31";
    await fill();
    await asksOnce(() => r.tap("Back to Monsters"), holds, () => r.has("New monster"));
    await fill();
    await asksOnce(WAYS["the sheet's close"]!.go, holds, () => r.local().panel === null);
    await r.act(() => r.ui.openPanel("monsters"));
    await r.loaded();
    await fill();
    await r.tap("Place on the map");
    assert.deepEqual([r.asks(), r.local().panel], [false, null]);
  });

  test("the focus goes to the question and, with Keep editing, back to the form", async () => {
    const focused = () => (page.activeElement.getAttribute("aria-label") ?? page.activeElement.textContent).slice(0, 24);
    r = await panelsPage(table(), "token", { selected: "gob" });
    await poisoned();
    await r.tap("Close Token");
    assert.equal(page.activeElement.getAttribute("role"), "group", "a question of its own takes it, so a screen reader reads it");
    await r.tap("Keep editing");
    assert.equal(focused(), "Close Token");
    await r.leave();
    const folder = FORMS["a folder's new name"]!;
    r = await panelsPage(folder.state!, "scenes");
    await folder.fill();
    await r.tap("Close Scenes");
    assert.equal(focused(), "Keep editing", "one in the form's last row puts it on the way out");
    await r.tap("Keep editing");
    assert.equal(focused(), "Cancel");
  });

  test("one in a fold stays as the fold is shut, and the fold opens for the question", async () => {
    const form = FORMS["the HP of a Short Rest"]!;
    r = await panelsPage(table(), "token", { selected: "gob" });
    await form.fill();
    await r.tap("Uses and rest");
    assert.equal(form.holds(), false, "out of sight");
    await r.tap("Close Token");
    assert.deepEqual([r.questions(), form.holds()], [1, true]);
  });

  test("and so does the fold that a form draws itself", async () => {
    const form = FORMS["a new player password"]!;
    r = await panelsPage(table(), "menu");
    await form.fill();
    await r.tap("Player password");
    assert.equal(form.holds(), false, "out of sight");
    await r.tap("Close Menu");
    assert.deepEqual([r.questions(), form.holds()], [1, true]);
  });

  test("a rest only chosen asks nothing: one tap chooses it again", async () => {
    r = await panelsPage(table(), "token", { selected: "gob" });
    await r.tap("Uses and rest");
    await r.tap("Long Rest");
    await r.tap("Close Token");
    assert.equal(r.local().panel, null);
  });
});

/** One op of somebody else's, as the room has it from then on. */
const op =
  (by: Viewer, ...ops: Op[]) =>
  (state: RoomState): RoomState =>
    ops.reduce((now, one) => {
      const done = applyOp(now, one, by, { seq: 50, at: "2027-01-01T00:00:00.000Z" });
      assert.ok(done.ok);
      return done.state;
    }, state);
const given = (characterId: string): Op => ({ t: "character.update", characterId, patch: { ownerIds: ["p2"] } });

/**
 * The right to a form goes while something is typed in it. Nobody could save
 * it then, or find its question, so nothing holds the panel any more, and the
 * person is told what was lost and why.
 */
describe("the right to a form is taken away", () => {
  const lost = async (said: readonly string[]) => {
    assert.deepEqual(r.told(), said, "told once, in words");
    assert.deepEqual([r.standing(), r.scope.get(panelDraftsSlot).waits(), r.ui.reloadHolds()], [0, false, []], "nothing asks, and nothing holds the page");
    await r.browserBack();
    assert.deepEqual([r.standing(), r.local().panel], [0, null], "and every way out is free");
  };
  const wolf = token("wolf", { name: "Sparky", ownerIds: ["p1"], disposition: "ally", companion: { of: "thorn", turn: "shared" }, actor: { inline: actor() } });
  const thornsFight = { id: "e1", round: 1, turnId: "a", entries: [entry("a", { characterId: "thorn" }), entry("b", { tokenId: "orc", value: 5 })] } as never;

  for (const shut of [false, true])
    test(`a companion given away under a Ready trigger, its options ${shut ? "shut" : "open"}`, async () => {
      r = await panelsPage(table({ tokens: { orc, wolf }, encounter: thornsFight }), "tracker", { you: P1 });
      await r.tap("Sparky options");
      await r.type("Trigger for the Ready action", "the door opens");
      if (shut) await r.tap("Sparky options");
      await r.elsewhere(op(DM, given("thorn")));
      assert.deepEqual([r.held(["the door opens"]), r.has("Sparky options"), r.text().includes("Sparky")], [[], false, true], "listed still, with no options to open");
      await lost(["Not saved: the Ready trigger for Sparky. The creature is no longer yours."]);
    });

  for (const turn of ["none", "own"] as const)
    test(`a companion listed under its character until its turn becomes "${turn}"`, async () => {
      r = await panelsPage(table({ tokens: { orc, wolf }, encounter: thornsFight }), "tracker", { you: P1 });
      await r.tap("Sparky options");
      await r.type("Trigger for the Ready action", "the door opens");
      await r.elsewhere((state) => ({ ...state, tokens: { ...state.tokens, wolf: { ...wolf, companion: { ...wolf.companion!, turn } } } }));
      assert.deepEqual(r.held(["the door opens"]), []);
      await lost(["Not saved: the Ready trigger for Sparky. The creature is no longer listed under its character."]);
    });

  test("a character given away under its own row's trigger takes the row's options along", async () => {
    r = await panelsPage(table({ encounter: thornsFight }), "tracker", { you: P1 });
    await r.tap("Thorn options");
    await r.type("Trigger for the Ready action", "the door opens");
    await r.elsewhere(op(DM, given("thorn")));
    assert.equal(r.has("Ready"), false);
    await lost(["Not saved: the Ready trigger for Thorn. The character is no longer yours."]);
  });

  test("a character given away under two forms on its page is told of in one notice", async () => {
    r = await panelsPage(table({ characters: { thorn } }), "characters", { you: P1 });
    await poisoned();
    await r.tap("Uses and rest");
    await r.tap("Short Rest");
    await r.type("HP regained from Hit Point Dice", "6");
    await r.elsewhere(op(DM, given("thorn")));
    await lost(["Not saved: Poisoned on Thorn and the Short Rest of Thorn. The character is no longer yours."]);
  });

  test("a condition half made on a token that another one is selected over", async () => {
    r = await panelsPage(table({ tokens: { gob: { ...gob, ownerIds: ["p1"] }, orc } }), "token", { you: P1, selected: "gob" });
    await poisoned();
    await r.act(() => r.ui.tap("orc"));
    await r.elsewhere(op(DM, { t: "token.update", tokenId: "gob", patch: { ownerIds: [] } }));
    assert.equal(r.local().selectedId, "orc");
    await lost(["Not saved: Poisoned on Goblin. The creature is no longer yours."]);
    await r.act(() => r.ui.tap("gob"));
    assert.deepEqual([r.has("Add a condition"), r.has("Blinded")], [false, false]);
  });

  test("and the panel closed in the same moment goes without a question, and leaves the selection as it was", async () => {
    r = await panelsPage(table({ tokens: { gob: { ...gob, ownerIds: ["p1"] }, orc } }), "token", { you: P1, selected: "gob" });
    await poisoned();
    await r.act(() => r.ui.tap("orc"));
    await r.elsewhere(op(DM, { t: "token.update", tokenId: "gob", patch: { ownerIds: [] } }), P1, () => r.scope.get(panelDraftsSlot).leaveFirst("token", () => r.ui.closePanel()));
    assert.deepEqual([r.standing(), r.local().panel, r.local().selectedId], [0, null, "orc"]);
  });

  test("the picker goes with the form, and what was typed does not come back with the creature", async () => {
    const mine = (ownerIds: string[]) => op(DM, { t: "token.update", tokenId: "gob", patch: { ownerIds } });
    r = await panelsPage(table({ tokens: { gob: { ...gob, ownerIds: ["p1"] }, orc }, encounter: fight }), "token", { you: P1, selected: "gob" });
    await poisoned();
    await r.elsewhere(mine([]));
    assert.deepEqual([r.has("Blinded"), r.has("Add a condition"), rounds()], [false, false, false]);
    await r.elsewhere(mine(["p1"]));
    assert.equal(r.held(["7"]).length, 0);
    await r.act(() => r.ui.openPanel("tracker"));
    await r.loaded();
    await r.tap("Goblin options");
    await r.type("Trigger for the Ready action", "the door opens");
    await r.elsewhere(mine([]));
    await r.elsewhere(mine(["p1"]));
    assert.equal(r.field("Trigger for the Ready action")?.value, "");
  });

  test("a creature taken out of the fight under its trigger", async () => {
    const form = FORMS["a Ready action's trigger"]!;
    r = await panelsPage(form.state!, "tracker");
    await form.fill();
    await r.elsewhere((state) => ({ ...state, encounter: { ...state.encounter!, entries: state.encounter!.entries.filter((e) => e.id !== "a") } }));
    await lost(["Not saved: the Ready trigger for Goblin. The creature is no longer in the fight."]);
  });

  test("a creature taken out of the fight under the value typed for it, and the others stay typed", async () => {
    const form = FORMS["several Initiative values"]!;
    const out = (id: string) => r.elsewhere((state) => ({ ...state, encounter: { ...state.encounter!, entries: state.encounter!.entries.filter((e) => e.id !== id) } }));
    r = await panelsPage(form.state!, "tracker");
    await form.fill();
    await r.type("Orc Initiative", "9");
    await out("a");
    assert.deepEqual(r.told(), ["Not saved: the initiative you typed for Goblin. The creature is no longer in the fight."]);
    assert.equal(r.field("Orc Initiative")?.value, "9");
    await r.leave();

    r = await panelsPage(form.state!, "tracker");
    await r.tap("Type several values");
    await out("a");
    assert.deepEqual(r.told(), [], "nothing was typed for it");
  });

  test("a value typed in its row's own box is told of as its creature leaves the fight or the fight ends, and not where it was saved or is as it was", async () => {
    const out = (state: RoomState) => ({ ...state, encounter: { ...state.encounter!, entries: state.encounter!.entries.filter((e) => e.id !== "a") } });
    const end = (state: RoomState) => ({ ...state, encounter: null });
    for (const [text, change, told] of [
      ["17", out, ["Not saved: the initiative you typed for Goblin. The creature is no longer in the fight."]],
      ["17", end, ["Not saved: the initiative you typed for Goblin. The fight is over."]],
      ["", out, []],
    ] as const) {
      r = await panelsPage(table({ encounter: fight }), "tracker");
      await r.tap(/^Goblin Initiative 10/);
      if (text) await r.type("Goblin Initiative", text);
      await r.elsewhere(change as never);
      assert.deepEqual(r.told(), told, `"${text}"`);
      await r.leave();
    }
    r = await panelsPage(table({ encounter: fight }), "tracker");
    await r.tap(/^Goblin Initiative 10/);
    await r.type("Goblin Initiative", "17");
    r.field("Goblin Initiative")!.focus();
    await press("Enter");
    await r.elsewhere(out as never);
    assert.deepEqual(r.told(), [], "saved");
  });

  test("a box of several says how many its number goes to, and a mistake's words go as another text is typed", async () => {
    const entries = (...rest: InitEntry[]) => ({ id: "e1", round: 1, turnId: "b", entries: [entry("a", { tokenId: "gob", groupKey: "goblin", value: null }), ...rest, entry("b", { tokenId: "orc", value: 5 })] }) as never;
    r = await panelsPage(table({ tokens: { gob, orc }, encounter: entries() }), "tracker");
    await r.tap("Type several values");
    await r.type("Goblin Initiative", "1x");
    await r.act(() => void r.button("Save values").closest("form")!.dispatchEvent(new PageEvent("submit")));
    assert.equal(r.field("Goblin Initiative")?.getAttribute("aria-invalid"), "true");
    await r.type("Goblin Initiative", "1");
    assert.notEqual(r.field("Goblin Initiative")?.getAttribute("aria-invalid"), "true");
    await r.elsewhere((state) => ({ ...state, encounter: entries(entry("d", { tokenId: "gob", groupKey: "goblin", value: 12 })) }));
    assert.doesNotMatch(r.text(), /\(\d+ share one roll\)/, "the other has a value of its own");
    await r.elsewhere((state) => ({ ...state, encounter: entries(entry("d", { tokenId: "gob", groupKey: "goblin", value: null })) }));
    assert.match(r.text(), /\(2 share one roll\)/);
  });

  test("a value typed for two alike stays with the one left as the other leaves the fight, and is told of once both have", async () => {
    const pair = { id: "e1", round: 1, turnId: "b", entries: [entry("a", { tokenId: "gob", groupKey: "goblin" }), entry("c", { tokenId: "gob2", groupKey: "goblin" }), entry("b", { tokenId: "orc", value: 5 })] } as never;
    const out = (id: string) => r.elsewhere((state) => ({ ...state, encounter: { ...state.encounter!, entries: state.encounter!.entries.filter((e) => e.id !== id) } }));
    for (const first of ["a", "c"]) {
      r = await panelsPage(table({ tokens: { gob, gob2: { ...gob, id: "gob2" }, orc }, encounter: pair }), "tracker");
      await r.tap("Type several values");
      await r.type("Goblin Initiative", "17");
      await out(first);
      assert.deepEqual([r.held(["17"]), r.told()], [["17"], []], `${first} left`);
      await out(first === "a" ? "c" : "a");
      assert.match(r.told().join("|"), /^Not saved: the initiative you typed for Goblin[^|]*\. The creature is no longer in the fight\.$/);
      await r.leave();
    }
  });

  test("a value typed goes to those it was typed for, and never over the value of another of their kind that joins", async () => {
    const LOST = ["Not saved: the initiative you typed for Goblin. The creature is no longer in the fight."];
    const goblin = (id: string, value: number | null = null) => entry(id, { tokenId: "gob", groupKey: "goblin", value });
    const orc5 = entry("b", { tokenId: "orc", value: 5 });
    const cases: [what: string, before: InitEntry[], after: InitEntry[][], saved: Record<string, number>, told: string[]][] = [
      ["it leaves, then another joins", [goblin("a")], [[], [goblin("d")]], {}, LOST],
      ["another takes its place in one step", [goblin("a")], [[goblin("d")]], {}, LOST],
      ["both leave as another joins", [goblin("a"), goblin("c")], [[goblin("d", 12)]], {}, LOST],
      ["one of two leaves", [goblin("a"), goblin("c")], [[goblin("c")]], { c: 17 }, []],
      ["another joins with a value of its own", [goblin("a")], [[goblin("a"), goblin("d", 12)]], { a: 17 }, []],
      ["another joins two with a value of its own", [goblin("a"), goblin("c")], [[goblin("a"), goblin("c"), goblin("d", 12)]], { a: 17, c: 17 }, []],
      ["another joins with none yet", [goblin("a")], [[goblin("a"), goblin("d")]], { a: 17, d: 17 }, []],
      ["another joins, then the first leaves", [goblin("a")], [[goblin("a"), goblin("d")], [goblin("d")]], {}, LOST],
    ];
    for (const [what, before, after, saved, told] of cases) {
      r = await panelsPage(table({ tokens: { gob, orc }, encounter: { id: "e1", round: 1, turnId: "b", entries: [...before, orc5] } as never }), "tracker");
      await r.tap("Type several values");
      await r.type("Goblin Initiative", "17");
      for (const entries of after) await r.elsewhere((state) => ({ ...state, encounter: { ...state.encounter!, entries: [...entries, orc5] } }));
      // As the browser does for a press on Save values.
      await r.act(() => void r.button("Save values").closest("form")!.dispatchEvent(new PageEvent("submit")));
      assert.deepEqual(r.told(), told, what);
      const sent = r.sent.flatMap((op) => ((op as { t: string }).t === "encounter.setValues" ? (op as unknown as { values: { entryId: string; value: number }[] }).values : []));
      assert.deepEqual(Object.fromEntries(sent.map((v) => [v.entryId, v.value])), saved, what);
      await r.leave();
    }
  });

  test("the DM seat takes what a dialog holds too, and a chat message stays", async () => {
    const player: Viewer = { memberId: "dm1", role: "player" };
    for (const [hold, said] of [
      ["typed", ["Not saved: anything typed on a DM's page. You are no longer a DM here."]],
      [{ until: "send your message", chat: true }, []],
    ] as const) {
      r = await panelsPage(table(), "characters");
      r.ui.holdReload(Symbol("a dialog"), hold);
      await r.elsewhere((state) => state, player);
      assert.deepEqual(r.told(), said);
      await r.leave();
    }
  });

  const over = (change: Partial<RoomState>) => (state: RoomState) => ({ ...state, ...change });
  /** What takes each form away, beside the DM seat, and what is said of it. */
  const ENDS: Readonly<Record<string, readonly [change: (state: RoomState) => RoomState, said: string]>> = {
    "a condition on a character's page": [over({ characters: { bree } }), "Poisoned on Thorn. The character was deleted."],
    "a condition on a token": [over({ tokens: { orc } }), "Poisoned on Goblin. The creature is no longer on your map."],
    "a folder's new name": [over({ scenes: { s1: scene("s1", { name: "Hall", folder: "Act two" }), s2: scene("s2", { order: 1 }) } }), "the new name of the folder Act one. The folder is gone."],
    "several Initiative values": [over({ encounter: null }), "the initiative values you typed. The fight is over."],
    "a Ready action's trigger": [over({ encounter: null }), "the Ready trigger for Goblin. The fight is over."],
    "the HP of a Short Rest": [over({ tokens: { orc, gob: { ...gob, actor: { inline: actor({ hp: { cur: 0, max: 10, temp: 0 } }) } } } }), "the Short Rest of Goblin. A rest needs at least 1 Hit Point."],
    "a companion being made of a token": [over({ tokens: { orc, gob: { ...gob, companion: { of: "bree", turn: "own" } } } }), "Goblin as a companion. It was changed meanwhile and can't become one."],
    "Dawn and dusk": [over({ clock: null }), "the new dawn and dusk. The clock was stopped."],
    "a clock not started yet": [over({ clock }), "the clock you were setting up. A clock was started meanwhile."],
  };
  for (const [name, form] of Object.entries(FORMS)) {
    const end = ENDS[name];
    if (end)
      test(`${name}, changed by another DM`, async () => {
        r = await panelsPage(form.state ?? table(), form.panel, form);
        await form.fill();
        await r.elsewhere(end[0]);
        assert.equal(form.holds(), false);
        await lost([`Not saved: ${end[1]}`]);
      });
    test(`${name}, and the DM seat`, async () => {
      r = await panelsPage(form.state ?? table(), form.panel, form);
      await form.fill();
      await r.elsewhere((state) => state, { memberId: "dm1", role: "player" });
      assert.match(r.told().join("|"), /^Not saved: [^|]*\. You are no longer a DM here\.$/);
      assert.deepEqual([form.holds(), r.standing(), r.scope.get(panelDraftsSlot).waits(), r.ui.reloadHolds()], [false, 0, false, []]);
    });
  }

  test("a monster's card, its monster deleted by another DM", async () => {
    r = await panelsPage(table({ monsters: { m1: customMonster("m1", { name: "Bog thing" }) } }), "monsters");
    await r.tap("Bog thing");
    await r.tick("Hidden from players");
    await r.elsewhere(over({ monsters: {} }));
    await lost(["Not saved: your choices for placing Bog thing. The monster was deleted."]);
  });

  test("a press that takes the form's right and closes its panel asks nothing", async () => {
    r = await panelsPage(table({ monsters: { m1: customMonster("m1", { name: "Bog thing" }) } }), "monsters");
    await r.tap("Bog thing");
    await r.tick("Hidden from players");
    await r.act(() => {
      r.store.dispatch({ t: "monster.delete", monsterId: "m1" });
      r.ui.closePanel();
    });
    assert.deepEqual([r.standing(), r.local().panel, r.told()], [0, null, ["Not saved: your choices for placing Bog thing. The monster was deleted."]]);
  });

  test("New character, with its panel open or shut, as the DM turns players' own characters off", async () => {
    for (const shut of [false, true]) {
      r = await panelsPage(table({ characters: {}, meta: withPlayers(true) }), "characters", { you: P1 });
      await r.tap("New character");
      await r.type("Name", "Mara");
      if (shut) await r.act(() => r.ui.closePanel());
      await r.elsewhere((state) => ({ ...state, meta: withPlayers(false) }));
      if (shut) await r.act(() => r.ui.openPanel("characters"));
      assert.deepEqual([r.field("Name") === undefined, r.scope.get(characterPageSlot).getState().form], [true, null]);
      await lost(["Not saved: the new character Mara. Players can't make characters now."]);
      await r.leave();
    }
  });

  test("New character of a DM who is a player from now on, whose character it would not be", async () => {
    r = await panelsPage(table({ meta: withPlayers(true) }), "characters");
    await r.tap("New character");
    await r.type("Name", "Mara");
    await r.elsewhere((state) => state, { memberId: "dm1", role: "player" });
    assert.equal(r.scope.get(characterPageSlot).getState().form, null);
    assert.match(r.told().join("|"), /^Not saved: the new character Mara\b[^|]* You are no longer a DM here\.$/);
  });

  test("Add a companion for a character given away", async () => {
    r = await panelsPage(table({ characters: { thorn } }), "characters", { you: P1 });
    await r.tap("Companions");
    await r.tap("Add a companion");
    await r.type("Name", "Sparky");
    await r.elsewhere(op(DM, given("thorn")));
    assert.equal(r.field("Name"), undefined);
    await lost(["Not saved: Sparky for Thorn. The character is no longer yours."]);
  });

  test("and one whose Add is on its way stays for the answer", async () => {
    r = await panelsPage(table({ characters: { thorn: { ...thorn, party: true } } }), "characters", { you: P1 });
    await r.tap("Companions");
    await r.tap("Add a companion");
    await r.type("Name", "Sparky");
    const store = r.scope.get(characterPageSlot);
    const sending = (on: boolean) => r.act(() => store.setState((s) => ({ form: s.form?.kind === "companion" ? { ...s.form, ...(on ? { sending: true } : { sending: undefined }) } : s.form }) as never));
    await sending(true);
    await r.elsewhere(op(DM, given("thorn")));
    await sending(false);
    assert.deepEqual([store.getState().form?.kind, r.field("Name")?.value, r.told()], ["companion", "Sparky", []]);
  });

  test("nothing is told of a form that held nothing, that its own button sent, or that Discard emptied", async () => {
    const folder = FORMS["a folder's new name"]!;
    r = await panelsPage(folder.state!, "scenes");
    await folder.fill();
    await r.tap("Save");
    assert.equal(r.has("Rename folder Act two"), true);
    await r.tap("Rename folder");
    await r.elsewhere(over({ scenes: { s1: scene("s1") } }));
    assert.deepEqual(r.told(), []);
    await r.leave();

    const start = FORMS["a clock not started yet"]!;
    r = await panelsPage(table(), "time");
    await start.fill();
    await r.tap("Start the clock");
    assert.deepEqual([start.holds(), r.told()], [false, []]);
    await r.leave();

    r = await panelsPage(table(), "token", { selected: "gob" });
    await poisoned();
    await r.tap(/^Back$/);
    await r.tap("Discard");
    await r.tap(/^Close$/);
    await poisoned();
    await r.tap(/^Add$/);
    await r.elsewhere(over({ tokens: { orc } }));
    assert.deepEqual(r.told(), []);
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

describe("whoever takes a page away asks all its forms, one after the other, in sight", () => {
  const REST = FORMS["the HP of a Short Rest"]!;
  const typeRest = async (hp: string) => {
    if (!r.has("Short Rest")) await r.tap("Uses and rest");
    await r.tap("Short Rest");
    await r.type("HP regained from Hit Point Dice", hp);
  };

  test("the header's Back over two forms on a character's page", async () => {
    r = await panelsPage(table(), "characters");
    await CONDITION.fill();
    await typeRest("6");
    await r.tap("Back to Characters");
    await r.tap("Discard");
    assert.deepEqual([r.questions(), [rounds(), REST.holds()].filter(Boolean).length], [1, 1], "the other one asks, and the page stands");
    await r.tap("Discard");
    assert.ok(r.has("All panels"));
  });

  test("a creature deleted as its question stands leaves another's form its turn", async () => {
    r = await panelsPage(table(), "token", { selected: "gob" });
    await poisoned();
    await r.act(() => r.ui.tap("orc"));
    await poisoned();
    await r.tap(/^Back$/);
    await r.act(() => {
      r.store.dispatch({ t: "token.delete", tokenId: "orc" });
      r.ui.closePanel();
    });
    assert.deepEqual([r.questions(), rounds(), r.local().selectedId, r.local().panel], [1, true, "gob", "token"]);
  });

  test("a form's own button while another's question stands moves the question to its own", async () => {
    r = await panelsPage(table(), "token", { selected: "gob" });
    await poisoned();
    await typeRest("6");
    await r.tap(/^Back$/);
    assert.deepEqual([r.standing(), r.asked(["7", "6"])], [1, ["7"]]);
    await r.tap("Cancel");
    assert.deepEqual([r.standing(), r.asked(["7", "6"])], [1, ["6"]]);
    await r.tap("Keep editing");
    assert.deepEqual([r.standing(), rounds(), REST.holds()], [0, true, true]);
  });

  test("and so does a form that is kept, such as New character, beside another panel's", async () => {
    r = await panelsPage(table(), "characters", { wide: true, selected: "gob" });
    await r.act(() => {
      r.ui.splitPanels(true, { top: "characters", below: "token" });
      r.ui.fitSplit(true);
    });
    await r.loaded();
    r.within("token");
    await poisoned();
    await r.tap(/^Back$/);
    r.within("characters");
    await r.tap("New character");
    await r.type("Name", "Mara");
    await r.tap("Cancel");
    r.within(null);
    assert.deepEqual([r.standing(), r.asked(["7", "Mara"])], [1, ["Mara"]]);
  });

  for (const [name, go, to] of [
    ["the browser's Back", () => r.browserBack(), ["journal", "token"]],
    ["Two panels turned off", () => r.act(() => r.ui.splitPanels(false)), ["journal", null]],
  ] as const)
    test(`${name} brings up a lower panel that a short window hides, and Discard puts the panels back`, async () => {
      r = await panelsPage(table(), "journal", { wide: true, selected: "gob" });
      await r.act(() => {
        r.ui.splitPanels(true, { top: "journal", below: "token" });
        r.ui.fitSplit(true);
      });
      await r.loaded();
      await poisoned();
      await r.act(() => r.ui.fitSplit(false));
      assert.equal(rounds(), false, "out of sight");
      await go();
      assert.deepEqual([r.questions(), rounds(), r.local().tab], [1, true, "token"]);
      await r.tap("Discard");
      assert.deepEqual([r.questions(), r.local().tab, r.local().below], [0, ...to]);
    });

  test("a question that a fold hides is put again, and not taken back unseen", async () => {
    r = await panelsPage(table(), "token", { selected: "gob" });
    await REST.fill();
    await r.tap("Close Token");
    await r.tap("Uses and rest");
    assert.deepEqual([r.questions(), r.standing()], [0, 1]);
    await r.tap("Close Token");
    assert.deepEqual([r.questions(), r.standing(), REST.holds()], [1, 1, true]);
  });
});

/*
 * The class of it: random forms on a page, in two panels and of two
 * creatures, and random presses, while others delete the creatures, give
 * them and the character to another player, end the fight or take the DM seat.
 */
describe("random forms and random ways out", () => {
  const state = (fights: boolean, ownerIds: string[]) => table({ tokens: { gob: { ...gob, ownerIds }, orc: { ...orc, ownerIds } }, ...(fights ? { encounter: fight } : null), monsters: { m1: customMonster("m1", { name: "Bog thing" }) }, scenes: { s1: scene("s1", { folder: "Act one" }), s2: scene("s2", { order: 1, folder: "Act one" }) } });
  const rest = async (hp: string) => {
    if (!r.has("Short Rest")) await r.tap("Uses and rest");
    await r.tap("Short Rest");
    await r.type("HP regained from Hit Point Dice", hp);
  };
  const condition = async (of: string) => {
    await r.tap("Add a condition");
    await r.tap("Poisoned");
    await r.choose("Duration", "rounds");
    await r.type("Rounds", of);
  };
  const ofToken = (id: string, fill: () => Promise<void>) => async () => {
    await r.act(() => r.ui.tap(id));
    await fill();
  };
  const onPage = (fill: () => Promise<void>) => async () => {
    if (!r.has("Add a condition")) await r.tap(/Thorn/);
    await fill();
  };
  /** Each form by what it holds, which no other field does. */
  const SITES: Readonly<Record<string, Readonly<Record<string, () => Promise<void>>>>> = {
    token: { "71": ofToken("gob", () => condition("71")), "61": ofToken("gob", () => rest("61")), "72": ofToken("orc", () => condition("72")), "62": ofToken("orc", () => rest("62")) },
    characters: { "73": onPage(() => condition("73")), "63": onPage(() => rest("63")) },
    tracker: {
      "18": async () => (await r.tap("Type several values"), await r.type("Goblin Initiative", "18")),
      "the door opens": async () => (await r.tap("Goblin options"), await r.type("Trigger for the Ready action", "the door opens")),
    },
    scenes: { "Act nine": async () => (await r.tap("Rename folder"), await r.type("Folder name", "Act nine")) },
  };
  const OF_TOKEN: Readonly<Record<string, readonly string[]>> = { gob: ["71", "61", "the door opens"], orc: ["72", "62"] };
  const SAID: Readonly<Record<string, string>> = {
    "71": "Poisoned on Goblin",
    "61": "the Short Rest of Goblin",
    "72": "Poisoned on Orc",
    "62": "the Short Rest of Orc",
    "73": "Poisoned on Thorn",
    "63": "the Short Rest of Thorn",
    "18": "the initiative values you typed",
    "the door opens": "the Ready trigger for Goblin",
    "Act nine": "the new name of the folder Act one",
  };
  /** A player has no Scenes, types no values for others, and rests only outside a fight. */
  const playersToo = (value: string, fights: boolean) => value !== "18" && value !== "Act nine" && !(fights && value.startsWith("6"));

  type Way = { name: string; go(): Promise<void>; ends(): boolean };

  const run = async (seed: number): Promise<void> => {
    const random = rng(seed);
    const pick = <T,>(from: readonly T[]): T => from[Math.floor(random() * from.length)]!;
    const wide = random() < 0.5;
    const player = random() < 0.4;
    const panels = Object.keys(SITES).filter((id) => !player || id !== "scenes");
    const top = pick(panels);
    const below = wide && random() < 0.7 ? pick(panels.filter((id) => id !== top)) : null;
    const done: string[] = [`${player ? "player" : "DM"} ${wide ? "computer" : "phone"} ${top}${below === null ? "" : ` over ${below}`}`];
    const told = () => `seed ${seed}: ${done.join(", ")}`;
    const fights = top === "tracker" || below === "tracker";
    r = await panelsPage(state(fights, player ? ["p1"] : []), top, { wide, selected: "gob", you: player ? P1 : DM });
    r.scope.get(routeSlot).room = { offers: () => true, ask() {} };
    if (below !== null) {
      await r.act(() => {
        r.ui.splitPanels(true, { top, below });
        r.ui.fitSplit(true);
      });
      await r.loaded();
    }
    /** What was typed and is not gone by a Discard or with its creature. */
    let live: string[] = [];
    for (const panel of [top, ...(below === null ? [] : [below])]) {
      r.within(wide ? panel : null);
      // The values take the place of the rows, so Initiative holds one or the other.
      const mine = Object.entries(SITES[panel]!).filter(([value]) => !player || playersToo(value, fights));
      const sites = panel === "tracker" ? [pick(mine)] : mine.filter(() => random() < 0.75);
      for (const [value, fill] of sites.length > 0 ? sites : mine.slice(0, 1)) {
        await fill();
        live.push(value);
        done.push(`typed ${value}`);
      }
    }
    r.within(null);
    const all = [...live];
    const check = (why: string) => {
      assert.deepEqual(r.held(all), all.filter((value) => live.includes(value)), `${told()}: ${why}`);
      assert.ok(r.standing() <= 1, `${told()}: one question at a time`);
    };
    check("all of it is there");

    const open = (id: string) => (wide ? [r.local().tab, r.local().below].includes(id) : r.local().panel === id);
    const WAYS_OUT: Way[] = wide
      ? [
          { name: "a tab", go: () => r.act(() => r.ui.openPanel("journal", { pane: "top" })), ends: () => r.local().tab === "journal" },
          { name: "the lower tab", go: () => r.act(() => r.ui.openPanel("dice", { pane: "below" })), ends: () => open("dice") },
          { name: "two panels off", go: () => r.act(() => r.ui.splitPanels(false)), ends: () => r.local().below === null },
          { name: "the panels put back", go: () => r.act(() => r.ui.placeSide({ tab: "log", below: null, panel: "log", sidePanelHidden: false })), ends: () => r.local().tab === "log" && r.local().below === null },
          { name: "browser Back", go: () => r.browserBack(), ends: () => live.length === 0 },
        ]
      : [
          ...Object.entries(WAYS)
            // A sheet put away has no close, and Escape is the map's. With nothing in it, Back leaves the room.
            .filter(([name]) => name !== "the sheet's close" && name !== "Escape")
            .map(([name, way]) => ({ name, go: way.go, ends: () => r.local().panel === way.to || (way === WAYS["the browser's Back"] && r.local().sheetHidden && live.length === 0) })),
          { name: "close", go: async () => (r.local().sheetHidden ? r.act(() => r.ui.closeSheets()) : WAYS["the sheet's close"]!.go()), ends: () => r.local().panel === null },
        ];
    const search = (panel: string, page: string): Way => ({ name: `search ${panel}`, go: () => r.act(() => void openAt(r.scope, r.ui, { panel, page })), ends: () => open(panel) && !Object.keys(SITES[panel] ?? {}).some((value) => live.includes(value)) });
    WAYS_OUT.push(search("characters", "character:bree"), ...(player ? [] : [search("monsters", "monster:m1")]));

    /** One way out: with no question up before, it has gone, or asks where that can be seen. */
    const leave = async (way: Way) => {
      const stood = r.questions();
      await way.go();
      done.push(way.name);
      check("no way out drops anything by itself");
      if (stood === 0 && !way.ends()) assert.equal(r.questions(), 1, `${told()}: a press that does not leave shows why`);
    };
    const discard = async () => {
      const over = r.asked(live);
      assert.equal(over.length, 1, `${told()}: the question stands in one form, and holds ${over.join()}`);
      await r.tap("Discard");
      live = live.filter((value) => value !== over[0]);
      done.push(`discard ${over[0]}`);
      check("Discard drops the form it was asked about, and no other");
    };
    const tokens = new Set(["gob", "orc"]);
    /** What somebody else does to the room, which takes `taken` along, and says so. */
    const loses = async (name: string, taken: readonly string[], happens: () => Promise<void>) => {
      const lost = live.filter((value) => taken.includes(value));
      live = live.filter((value) => !lost.includes(value));
      for (const toast of r.store.store.getState().toasts) r.ui.dismissToast(toast.id);
      await happens();
      done.push(name);
      check("only what the change took is gone");
      const said = r.told().join("|");
      // A value is told of by its creature's name where that alone leaves the order.
      const words = (value: string) => (value === "18" && name.startsWith("without") ? "the initiative you typed for Goblin. The creature is no longer in the fight." : SAID[value]!);
      assert.ok(lost.length === 0 ? said === "" : lost.every((value) => said.includes(words(value))), `${told()}: told of ${lost.join()}: ${said}`);
    };
    const ofToken = (id: string) => [...OF_TOKEN[id]!, ...(id === "gob" ? ["18"] : [])];
    const everything = Object.keys(SAID);
    /** A Delete in the Token panel, which closes the sheet in the same press. */
    const deleteAndClose = async () => {
      const id = r.local().selectedId;
      // A player deletes no token, and in a fight a delete waits for the server.
      if (player || wide || fights || r.local().panel !== "token" || id === null || !tokens.delete(id)) return;
      await loses(`without ${id}`, ofToken(id), () =>
        r.act(() => {
          r.store.dispatch({ t: "token.delete", tokenId: id });
          r.ui.closePanel();
        }),
      );
      if (live.length === 0) assert.equal(r.local().panel, null, `${told()}: the sheet went with its creature`);
      else assert.equal(r.questions(), 1, `${told()}: the other creature's form asks`);
    };
    const other: [string, () => Promise<unknown>][] = [
      ["a creature deleted with the sheet", deleteAndClose],
      ["tap the goblin", () => r.act(() => r.ui.tap(tokens.has("gob") ? "gob" : null))],
      ["tap the orc", () => r.act(() => r.ui.tap(tokens.has("orc") ? "orc" : null))],
      ["tap nothing", () => r.act(() => r.ui.tap(null))],
      ["hide", () => r.act(() => (wide ? r.ui.hideSidePanel(true) : r.ui.hideSheet(true)))],
      ["show", () => r.act(() => (wide ? r.ui.hideSidePanel(false) : r.ui.hideSheet(false)))],
      ["a short window", () => r.act(() => r.ui.fitSplit(wide ? false : false))],
      ["a tall window", () => r.act(() => r.ui.fitSplit(wide))],
      ["swap", () => r.act(() => r.ui.swapPanels())],
      ["fold", async () => r.has("Uses and rest") && r.tap("Uses and rest")],
      ["keep", async () => r.has("Keep editing") && r.tap("Keep editing")],
      ["its own Back", async () => r.has("Rules text") && r.tap(/^Back$/)],
      [
        "a row's options",
        async () => {
          const row = pick(["Goblin options", "Orc options"]);
          if (r.has(row)) await r.tap(row);
        },
      ],
      ["several values", async () => r.has("Type several values") && r.tap("Type several values")],
      ["Reorder", async () => r.has("Reorder") && r.tap("Reorder")],
      ["New scene", async () => r.has("New scene") && r.tap("New scene")],
      [
        "Back from New scene",
        async () => {
          if (!r.has("Back to Scenes")) return;
          const stood = r.standing();
          await r.tap("Back to Scenes");
          assert.equal(r.standing(), stood, `${told()}: Back from New scene asks nothing`);
        },
      ],
      ["its own Cancel", async () => r.has("Cancel") && r.tap("Cancel")],
      [
        "a creature deleted",
        async () => {
          const id = pick([...tokens, "none"]);
          if (tokens.delete(id)) await loses(`without ${id}`, ofToken(id), () => r.elsewhere(op(DM, { t: "token.delete", tokenId: id })));
        },
      ],
      [
        "a creature given away",
        async () => {
          const id = pick([...tokens, "none"]);
          if (player && id !== "none") await loses(`${id} given away`, OF_TOKEN[id]!, () => r.elsewhere(op(DM, { t: "token.update", tokenId: id, patch: { ownerIds: ["p2"] } })));
        },
      ],
      ["a character given away", async () => player && loses("Thorn given away", ["73", "63"], () => r.elsewhere(op(DM, given("thorn"))))],
      ["the fight ends", async () => random() < 0.3 && loses("no fight", ["18", "the door opens"], () => r.elsewhere((now) => ({ ...now, encounter: null })))],
      ["the folder goes", async () => random() < 0.3 && loses("no folder", ["Act nine"], () => r.elsewhere((now) => ({ ...now, scenes: { s1: scene("s1"), s2: scene("s2", { order: 1 }) } })))],
      ["the DM seat goes", async () => !player && random() < 0.3 && loses("no seat", everything, () => r.elsewhere((now) => now, { memberId: "dm1", role: "player" }))],
    ];
    for (let i = 0; i < 30 && live.length > 0; i++) {
      const at = random();
      if (at < 0.35) await leave(pick(WAYS_OUT));
      else if (at < 0.45 && r.questions() === 1) await discard();
      else {
        const [name, press] = pick(other);
        await press();
        done.push(name);
        check("and neither does anything else");
      }
    }
    // Every way out comes to its end, with one Discard a form at most.
    const last = pick(WAYS_OUT);
    done.push("at last");
    let asked = 0;
    for (let i = 0; i < 2 && !(last.ends() && r.questions() === 0); i++) {
      if (r.questions() === 1) await r.tap("Keep editing");
      await leave(last);
      for (; r.questions() === 1; asked++) {
        assert.ok(asked <= all.length, `${told()}: one Discard a form`);
        await discard();
      }
    }
    if (last.name !== "browser Back") assert.ok(last.ends(), `${told()}: ${last.name} comes to its end`);
    await r.leave();
  };

  for (let block = 0; block < 4; block++)
    test(`runs ${block * 10 + 1} to ${block * 10 + 10}`, async () => {
      for (let seed = block * 10 + 1; seed <= block * 10 + 10; seed++) await run(seed);
    });
});
