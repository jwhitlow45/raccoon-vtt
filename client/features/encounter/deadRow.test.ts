import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { HpVisibility, RoomState, Viewer } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { actor, character, DM, entry, P1, room, token } from "#shared/testutil.ts";

/*
 * A dead creature's tracker row draws its name struck through, and a screen
 * reader heard only "Goblin Warrior 1 HP 0/10" (fe-p5). The row's
 * description says "Dead" wherever the row draws dead, which tells nobody
 * more than the line through the name: every viewer's copy carries the
 * creature's life (the Names contract, N8).
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { EntryRow } = await import("./Row.tsx");

function fight(life: "alive" | "dead", hpVisibility: HpVisibility): RoomState {
  const cur = life === "dead" ? 0 : 7;
  return room({
    tokens: {
      gob: token("gob", { name: "Goblin Warrior", hpVisibility, actor: { inline: actor({ hp: { cur, max: 10, temp: 0 }, life }) } }),
      // A shared-turn companion of Thorn's, listed under Thorn's row.
      thorn: token("thorn", { kind: "pc", name: "Thorn", ownerIds: ["p1"], actor: { ref: "c1" }, disposition: "ally" }),
      wolf: token("wolf", { name: "Wolf", ownerIds: ["p1"], companion: { of: "c1", turn: "shared" }, hpVisibility, actor: { inline: actor({ hp: { cur, max: 11, temp: 0 }, life }) } }),
    },
    characters: { c1: character("c1", { name: "Thorn" }) },
    encounter: { rev: 0, round: 1, activeEntryId: null, entries: [entry("e-gob", { tokenId: "gob", value: 12 }), entry("e-thorn", { tokenId: "thorn", value: 15 })] },
  });
}

/** What a screen reader hears of a row: its text, the unseen words included, without the markup. */
function rowText(state: RoomState, viewer: Viewer, entryId: string): string {
  const view = projectState(state, viewer, { sceneId: "s1" }) as RoomState;
  const store = createStore(() => ({ view, floorView: view, sceneId: "s1", you: viewer, local: { selectedIds: [], multi: false } }));
  const row = createElement(EntryRow, {
    entry: view.encounter!.entries.find((e) => e.id === entryId)!,
    active: false,
    role: viewer.role,
    mine: false,
    expanded: false,
    picking: false,
    selected: false,
    onExpand() {},
    onShow() {},
    onShowToken() {},
    drag: null,
    rowRef: () => {},
  });
  const markup = renderToStaticMarkup(
    createElement(RoomProvider, {
      store: store as never,
      actions: {} as never,
      ui: {} as never,
      assets: { url: () => "" } as never,
      children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement("ol", null, row) }),
    }),
  );
  return markup.replace(/<[^>]*>/g, "");
}

describe("a dead creature's tracker row", () => {
  test("says Dead after the DM's exact HP", () => {
    assert.match(rowText(fight("dead", "label"), DM, "e-gob"), /HP 0\/10, Dead/);
  });

  test("says Dead once where a player's HP readout is already the Dead label", () => {
    const text = rowText(fight("dead", "label"), P1, "e-gob");
    assert.equal(text.match(/Dead/g)?.length, 1, text);
  });

  test("says Dead to a player who sees no HP at all, and no number", () => {
    const text = rowText(fight("dead", "hidden"), P1, "e-gob");
    assert.match(text, /Dead/);
    assert.doesNotMatch(text, /\/10|percent/);
  });

  test("says Dead after a player's health bar", () => {
    assert.match(rowText(fight("dead", "bar"), P1, "e-gob"), /Dead/);
  });

  test("says Dead for a companion listed under its character's row", () => {
    assert.match(rowText(fight("dead", "label"), DM, "e-thorn"), /HP 0\/11, Dead/);
  });

  test("says nothing of death while the creature lives", () => {
    assert.doesNotMatch(rowText(fight("alive", "label"), DM, "e-gob"), /Dead/);
    assert.doesNotMatch(rowText(fight("alive", "hidden"), P1, "e-gob"), /Dead|Healthy|Bloodied/);
    assert.doesNotMatch(rowText(fight("alive", "label"), DM, "e-thorn"), /Dead/);
  });
});
