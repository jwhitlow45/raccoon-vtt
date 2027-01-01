import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { actor, character, DM, member, room, template, token } from "#shared/testutil.ts";
import type { Page } from "../dice/groupSave/chain.ts";

/*
 * A custom area with no spell preset names its caster only as the HP lines'
 * source (docs/design/design-v1-damage-source.md 3.5, D-261222-269): as
 * `caster` it would roll a player's creature's damage in the open, and a
 * DM-hidden area's label with it.
 */

const { createElement } = await import("react");
const { live } = await import("../../components/testing/live.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { areaSaveInput, AreaSaveStart } = await import("./AreaSaveStart.tsx");
const { newPage } = await import("../dice/groupSave/chain.ts");
const { draftOf } = await import("../dice/groupSave/reopen.ts");
const { groupSaveSlot } = await import("../dice/groupSave/store.ts");
const { damageTo } = await import("../dice/groupSave/plan.ts");

const view = room({
  members: { dm1: member("dm1", "dm"), p1: member("p1") },
  characters: { bree: character("bree", { name: "Bree", ownerIds: ["p1"] }) },
  tokens: { breeTok: token("breeTok", { kind: "pc", name: "Bree", ownerIds: ["p1"], actor: { ref: "bree" } }), g1: token("g1", { actor: { inline: actor() } }) },
});

describe("an area's group save, with no spell preset", () => {
  test("the fallback fill carries the caster as origin and never as caster", () => {
    const ritual = template("a1", { label: "Secret ritual", casterId: "breeTok", visibility: "dm" });
    const input = areaSaveInput(null, ritual);
    assert.deepEqual(input.fill, { name: "Secret ritual", from: "From Secret ritual: no spell preset, so set the save and the damage.", origin: "breeTok" });
    assert.deepEqual(input.source, { kind: "area", templateId: "a1" });
    assert.equal(areaSaveInput(null, template("a2")).fill?.origin, undefined, "no caster, no origin");
  });

  test("a DM-hidden \"Secret ritual\" cast by a player's creature keeps its damage line the DM's", () => {
    const input = areaSaveInput(null, template("a1", { label: "Secret ritual", casterId: "breeTok", visibility: "dm" }));
    const page = newPage({ id: "p", sceneId: "s1", source: input.source, test: input.test, dc: input.dc, secret: true, spell: false, switches: { dcShown: true, resultShown: true }, outcome: {}, fill: input.fill ?? null });
    assert.equal(damageTo(page, view), "dm");
  });

  test("a spell preset's fill passes through as it is", () => {
    const filled = { test: { kind: "save" as const, ability: "dex" as const }, dc: 15, spell: true, fill: { name: "Fireball", from: "From Fireball", caster: "breeTok" }, outcome: {} };
    assert.deepEqual(areaSaveInput(filled, template("a1", { spell: "Fireball", casterId: "breeTok" })), { source: { kind: "area", templateId: "a1" }, ...filled, panel: "areas" });
  });
});

describe("Save and damage after a reload, with a set-up save in the tab's draft (LP117-4)", () => {
  /** The area's Save and damage pressed as the first thing after a reload. */
  function pressed(kept: Page) {
    const browser = globalThis as { sessionStorage?: unknown };
    const draft = JSON.stringify(draftOf({ page: kept, reopen: null }));
    browser.sessionStorage = { getItem: (key: string) => (key.endsWith(`.${DM.memberId}`) ? draft : null), setItem() {}, removeItem() {} };
    const scope = new RoomScope();
    const saves = scope.get(groupSaveSlot);
    const table = room({ templates: { a1: template("a1"), a2: template("a2") } });
    const store = createStore(() => ({ view: table, confirmed: table, roomId: "r1", sceneId: "s1", you: DM, connection: "open", log: [] }));
    saves.setState({ asking: "a1" });
    const drawn = live(
      createElement(RoomProvider, {
        store: store as never,
        actions: { dispatch: () => 1 } as never,
        ui: { openPanel() {} } as never,
        assets: { url: () => "" } as never,
        children: createElement(RoomScopeProvider, { scope, children: createElement(AreaSaveStart, { template: table.templates.a1!}) }),
      }),
    );
    delete browser.sessionStorage;
    return {
      page: () => saves.getState().page!,
      shownIn: () => saves.getState().shownIn,
      asking: () => saves.getState().asking,
      asks: () => drawn.page.body.words,
      press: (words: string) => drawn.click(drawn.page.body.all().find((n) => n.type === "button" && n.words === words)!, 10_000),
    };
  }
  const setUp = (templateId: string, over: Partial<Page> = {}): Page => ({
    ...newPage({ id: "kept", sceneId: "s1", source: { kind: "area", templateId }, test: { kind: "save", ability: "dex" }, dc: null, secret: true, spell: false, switches: { dcShown: true, resultShown: true }, fill: { name: "Cinders", from: "From Cinders" } }),
    ...over,
  });
  const typed: Partial<Page> = { dc: 17, touched: true };

  test("it asks before it drops what was typed, and Keep it opens the area's own page as it was", () => {
    const area = pressed(setUp("a1", typed));
    assert.match(area.asks(), /^Discard Cinders's save\?/);
    assert.deepEqual([area.page().id, area.shownIn(), area.asking()], ["kept", null, "a1"]);
    area.press("Keep it");
    assert.deepEqual([area.page().id, area.page().dc, area.shownIn(), area.asking()], ["kept", 17, "areas", null]);
  });

  test("Discard starts the area's save anew, and Keep it for another area's page leaves the DM at the list", () => {
    const area = pressed(setUp("a1", typed));
    area.press("Discard");
    assert.notEqual(area.page().id, "kept");
    assert.deepEqual([area.page().dc, area.shownIn(), area.asking()], [null, "areas", null]);
    const other = pressed(setUp("a2", typed));
    other.press("Keep it");
    assert.deepEqual([other.page().id, other.shownIn(), other.asking()], ["kept", null, null]);
  });

  test("a page with nothing typed is replaced at once", () => {
    const area = pressed(setUp("a1"));
    assert.notEqual(area.page().id, "kept");
    assert.deepEqual([area.shownIn(), area.asking()], ["areas", null]);
  });
});
