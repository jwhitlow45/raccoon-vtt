import { page, PageEvent } from "../../components/testing/dom.ts";
import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import type { InitEntry, RoomState } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { actor, DM, entry, room, token } from "#shared/testutil.ts";
import { panelsPage } from "../../pages/panelAsksTestutil.ts";
import { announcerSlot } from "../announce/service.ts";

/*
 * The Initiative panel of one DM while another changes the fight
 * (docs/design/design-v1-two-at-once.md 1).
 */

let r: Awaited<ReturnType<typeof panelsPage>>;
afterEach(() => r.leave());

const monster = (id: string, name: string, number?: number) => token(id, { kind: "monster", name, ...(number ? { number } : {}), actor: { inline: actor({ initBonus: 2, initScore: 12 }) } });
const bree = token("bree", { kind: "pc", name: "Bree", actor: { inline: actor() } });
const gob = monster("gob", "Goblin", 1);
const gob2 = monster("gob2", "Goblin", 2);
const orc = monster("orc", "Orc");
const goblin = (id: string, tokenId: string, value: number | null = null) => entry(id, { tokenId, groupKey: "Goblin", value });
const B = entry("b", { tokenId: "bree", value: null });
const O = entry("o", { tokenId: "orc", value: null });
const fight = (entries: InitEntry[], over: Partial<RoomState> = {}) => room({ tokens: { bree, gob, gob2, orc }, encounter: { rev: 0, round: 1, startSeq: 1, activeEntryId: null, entries } as never, ...over });
const set = (entryId: string, value: number | null): ClientOp => ({ t: "encounter.setValue", entryId, value });
const value = (id: string) => r.room().encounter?.entries.find((e) => e.id === id)?.value;
/** As the browser does for a press on Save values, a second after what came before it, or right behind that. */
const save = (soon = false) => r[soon ? "again" : "act"](() => void r.button("Save values").closest("form")!.dispatchEvent(new PageEvent("submit", { timeStamp: performance.now() })));

describe("type several values while another DM sets one", () => {
  test("the line under the name says so, in step with what is typed, is read out once for each number, and saving after it is a yes", async () => {
    r = await panelsPage(fight([B, goblin("g1", "gob"), goblin("g2", "gob2")]), "tracker");
    const said: string[] = [];
    r.scope.get(announcerSlot).listen("room", (s) => s.text && said.push(s.text));
    const heard = () => new Promise((done) => setTimeout(done, 80));
    await r.tap("Type several values");
    await r.other(set("b", 15));
    assert.doesNotMatch(r.text(), /Save values puts/, "nothing typed there yet");
    await r.type("Bree Initiative", "1");
    await r.other(set("b", 17));
    await r.type("Bree Initiative", "12");
    assert.match(r.text(), /Now 17\. Save values puts your 12 in its place\./);
    const field = r.field("Bree Initiative")!;
    assert.equal(page.querySelectorAll("p").find((el) => el.getAttribute("id") === field.getAttribute("aria-describedby"))?.textContent, "Now 17. Save values puts your 12 in its place.");
    assert.ok(page.focused === field, "the line takes no focus");
    await heard();
    await r.type("Bree Initiative", "13");
    await heard();
    assert.deepEqual(said, ["Bree: Now 17. Save values puts your 12 in its place."]);
    await r.type("Bree Initiative", "");
    assert.match(r.text(), /Now 17\. Save values clears it\./);
    await r.type("Goblin Initiative", "9");
    await r.other(set("g2", 4));
    assert.match(r.text(), /Goblin \(?2\)? is 4 now\. Save values puts your 9 in its place\./);
    await r.type("Bree Initiative", "12");
    await save();
    await r.answer();
    assert.deepEqual([value("b"), value("g1"), value("g2"), r.told()], [12, 9, 9, []]);
  });
});

describe("save values pressed as a line comes up", () => {
  test("is no yes to it: the other DM's number stays, the notice offers this one's, and the rows with no such line land", async () => {
    for (const lands of [false, true]) {
      r = await panelsPage(fight([B, goblin("g1", "gob"), O]), "tracker");
      await r.tap("Type several values");
      await r.type("Bree Initiative", "18");
      await r.type("Goblin (1) Initiative", "9");
      await r.other(set("b", 5));
      assert.match(r.text(), /Now 5\. Save values puts your 18 in its place\./);
      await save(!lands);
      await r.answer();
      assert.deepEqual([value("b"), value("g1"), r.told()], [lands ? 18 : 5, 9, lands ? [] : ["Bree is at 5 now. You typed 18."]]);
      await r.leave();
    }
  });

  test("goes by the line that could be read where two came in a row, and a number there before the typing needs none", async () => {
    r = await panelsPage(fight([B, O]), "tracker");
    await r.tap("Type several values");
    await r.type("Bree Initiative", "18");
    await r.other(set("b", 5));
    await r.other(set("b", 7));
    // Typed right after another DM's number came into the box: no line stands.
    await r.other(set("o", 3));
    await r.type("Orc Initiative", "11");
    await save(true);
    await r.answer();
    assert.deepEqual([value("b"), value("o"), r.told()], [7, 11, ["Bree is at 7 now. You typed 18."]]);
  });
});

test("a line that comes up with the last digit, long after the number it tells of, is read from then on, and one read before needs no second time", async () => {
  for (const first of [false, true]) {
    r = await panelsPage(fight([B]), "tracker");
    await r.tap("Type several values");
    await r.type("Bree Initiative", first ? "3" : "-");
    await r.other(set("b", 5));
    if (first) await r.act(() => {});
    // Half typed, the text says nothing that Save could do.
    if (first) await r.type("Bree Initiative", "-");
    else await r.act(() => {});
    assert.doesNotMatch(r.text(), /Now 5/);
    await r.type("Bree Initiative", "-1");
    assert.match(r.text(), /Now 5\. Save values puts your -1 in its place\./);
    await save(true);
    await r.answer();
    assert.deepEqual([value("b"), r.told()], first ? [-1, []] : [5, ["Bree is at 5 now. You typed -1."]]);
    await r.leave();
  }
});

test("a creature of a group that another DM gave the very number typed is in no line, so a new number typed for the group is no yes to replace it", async () => {
  for (const soon of [true, false]) {
    r = await panelsPage(fight([goblin("g1", "gob"), goblin("g2", "gob2")]), "tracker");
    await r.tap("Type several values");
    await r.type("Goblin Initiative", "18");
    await r.other(set("g1", 18));
    await r.other(set("g2", 5));
    await r.act(() => {});
    assert.match(r.text(), /Goblin \(2\) is 5 now\. Save values puts your 18 in its place\./);
    await r.type("Goblin Initiative", "19");
    assert.match(r.text(), /Goblin \(1\) is 18 and Goblin \(2\) is 5 now\./);
    await save(soon);
    await r.answer();
    assert.deepEqual([value("g1"), value("g2"), r.told()], soon ? [18, 19, ["Goblin (1) is at 18 now. You typed 19."]] : [19, 19, []]);
    await r.leave();
  }
});

describe("a number typed for a creature that another DM regroups", () => {
  const ungroup = (entryId: string): ClientOp => ({ t: "encounter.update", entryId, patch: { groupKey: null } });
  const box = (name: string) => r.field(`${name} Initiative`)?.value;

  test("goes along into its own box with the focus, and the group's box is empty for one that joins", async () => {
    r = await panelsPage(fight([goblin("g1", "gob"), B]), "tracker");
    await r.tap("Type several values");
    await r.type("Goblin (1) Initiative", "9");
    await r.other(ungroup("g1"));
    await r.other({ t: "encounter.add", entries: [{ id: "g2", tokenId: "gob2" }] });
    assert.deepEqual([box("Goblin (1)"), box("Goblin (2)")], ["9", ""]);
    assert.ok(page.focused === r.field("Goblin (1) Initiative"));
    await save();
    await r.answer();
    assert.deepEqual([value("g1"), value("g2")], [9, null]);
  });

  test("the box says how many of its group its number goes to", async () => {
    r = await panelsPage(fight([goblin("g1", "gob")]), "tracker");
    await r.tap("Type several values");
    await r.type("Goblin (1) Initiative", "9");
    await r.other({ t: "encounter.add", entries: [{ id: "g2", tokenId: "gob2" }] });
    assert.match(r.text(), /\(2 share one roll\)/);
    await r.other(set("g2", 4));
    assert.match(r.text(), /\(goes to 1 of 2\)/);
    await r.type("Goblin Initiative", "12");
    assert.match(r.text(), /\(goes to 1 of 2\)/, "with the next digit too");
    await save();
    await r.answer();
    assert.deepEqual([value("g1"), value("g2")], [12, 4]);
  });

  test("a mistake's words stay with the creature, and go as it leaves", async () => {
    r = await panelsPage(fight([goblin("g1", "gob"), B]), "tracker");
    await r.tap("Type several values");
    await r.type("Goblin (1) Initiative", "x");
    await save();
    assert.match(r.text(), /Type a whole number, like 14\./);
    await r.other(ungroup("g1"));
    assert.match(r.text(), /Type a whole number/);
    await r.other({ t: "encounter.remove", entryIds: ["g1"] });
    await r.other({ t: "encounter.add", entries: [{ id: "g2", tokenId: "gob2" }] });
    assert.doesNotMatch(r.text(), /Type a whole number/);
    await r.type("Goblin (2) Initiative", "x");
    assert.doesNotMatch(r.text(), /Type a whole number/);
  });
});

describe("rolls and scores for the monsters while another DM types for one", () => {
  test("auto initiative leaves the one typed for, and its card names it", async () => {
    r = await panelsPage(fight([goblin("g1", "gob"), O]), "tracker");
    await r.tap("Auto Initiative (2)");
    await r.answer();
    await r.other(set("g1", 40));
    await r.answer();
    assert.deepEqual([value("g1"), typeof value("o")], [40, "number"]);
    assert.match(r.text(), /Goblin \(1\) is at 40 now: it changed after you pressed\./);
    await r.other(set("g1", 41));
    assert.match(r.text(), /Goblin \(1\) is at 41 now/);
    const total = Number(r.text().match(/Goblin \(1\)d20 \(\d+\) \+2 = (\d\d?)\1/)?.[1]);
    assert.ok(total > 0, r.text());
    await r.other(set("g1", total));
    assert.doesNotMatch(r.text(), /changed after you pressed/, `at ${total}, the total it rolled`);
    await r.other(set("g1", 41));
    await r.other({ t: "encounter.remove", entryIds: ["g1"] });
    assert.doesNotMatch(r.text(), /changed after you pressed/, "it left the fight");
  });

  test("where that one was the only one the card stays with its line, until it is dismissed or the fight ends", async () => {
    for (const end of ["dismiss", "fight"] as const) {
      r = await panelsPage(fight([goblin("g1", "gob"), B]), "tracker");
      await r.tap("Auto Initiative (1)");
      await r.answer();
      await r.other(set("g1", 40));
      await r.answer();
      assert.equal(value("g1"), 40);
      assert.match(r.text(), /Goblin \(1\) is at 40 now: it changed after you pressed\./);
      if (end === "dismiss") await r.tap("Dismiss");
      else await r.other({ t: "encounter.end" });
      assert.doesNotMatch(r.text(), /changed after you pressed/);
      await r.leave();
    }
  });

  test("where the other monster left the fight the card still names the one typed for, and a card that set a total goes with its row", async () => {
    for (const when of ["before the dice land", "as the totals go"] as const) {
      r = await panelsPage(fight([goblin("g1", "gob"), O]), "tracker");
      await r.tap("Auto Initiative (2)");
      if (when === "before the dice land") await r.other({ t: "encounter.remove", entryIds: ["o"] });
      await r.answer();
      if (when === "as the totals go") await r.other({ t: "encounter.remove", entryIds: ["o"] });
      await r.other(set("g1", 40));
      await r.answer();
      assert.match(r.text(), /Goblin \(1\) is at 40 now: it changed after you pressed\./, when);
      await r.leave();
    }
    r = await panelsPage(fight([goblin("g1", "gob"), O]), "tracker");
    await r.tap("Auto Initiative (2)");
    await r.answer();
    await r.other(set("g1", 40));
    await r.answer();
    await r.other({ t: "encounter.remove", entryIds: ["o"] });
    assert.doesNotMatch(r.text(), /Rolled 2 monsters/);
  });

  test("a card whose totals were taken back goes, one that left a row out too", async () => {
    r = await panelsPage(fight([goblin("g1", "gob"), O]), "tracker");
    await r.tap("Auto Initiative (2)");
    await r.answer();
    await r.other(set("g1", 40));
    await r.answer();
    await r.other(set("o", null));
    assert.doesNotMatch(r.text(), /Rolled 2 monsters/);
  });

  test("fill monster scores leaves it and says nothing", async () => {
    const state = fight([goblin("g1", "gob"), O]);
    r = await panelsPage({ ...state, meta: { ...state.meta, settings: { ...state.meta.settings, monsterInitScore: true } } }, "tracker");
    await r.tap("Fill monster scores (2)");
    await r.other(set("g1", 40));
    await r.answer();
    assert.deepEqual([value("g1"), value("o"), r.told()], [40, 12, []]);
  });
});

test("a notice's Use 12 after Save values, over the panel's own store", async () => {
  r = await panelsPage(fight([B]), "tracker", { you: DM });
  await r.tap("Type several values");
  await r.type("Bree Initiative", "12");
  await save();
  await r.other(set("b", 17));
  await r.answer();
  assert.deepEqual([value("b"), r.told()], [17, ["Bree is at 17 now. You typed 12."]]);
});
