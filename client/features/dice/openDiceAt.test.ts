import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { actor, character, room, token } from "#shared/testutil.ts";
import { RoomScope } from "../../state/scope.ts";
import type { BlockRoller } from "./blockRolls.ts";
import { diceFoldsSlot } from "./diceFolds.ts";
import { groupSaveSlot } from "./groupSave/store.ts";
import { openDiceAt } from "./openDiceAt.ts";
import { optionSlot } from "./optionState.ts";

const COMPUTER = { width: 1440, height: 900 };

function table() {
  const state = room({ characters: { thorn: character("thorn", { name: "Thorn", ownerIds: ["p1"] }) } });
  state.tokens.tt = token("tt", { kind: "pc", name: "Thorn", ownerIds: ["p1"], actor: { ref: "thorn" } });
  state.tokens.gob = token("gob", { kind: "npc", name: "Goblin", actor: { inline: actor() } });
  return state;
}
const THORN: BlockRoller = { creature: { characterId: "thorn" }, tokenId: "tt", name: "Thorn", played: true };

function press(options: { dm: boolean; from?: string | null }, group: "actions" | "spells" = "actions", scope = new RoomScope()) {
  const calls: unknown[] = [];
  const ui = { select: (id: string | null) => calls.push(["select", id]), openPanel: (...args: unknown[]) => calls.push(["open", ...args]) };
  openDiceAt(scope, ui as never, table(), THORN, group, { ...options, layout: COMPUTER });
  return { scope, calls, folds: () => scope.get(diceFoldsSlot).get(COMPUTER) };
}

describe("a sheet's Roll attacks and Roll spells", () => {
  test("the DM's selects the creature's token, and a player's picks the creature and selects nothing", () => {
    const dm = press({ dm: true });
    assert.deepEqual(dm.calls, [["select", "tt"], ["open", "dice", undefined]]);
    assert.equal(dm.scope.get(optionSlot).getState().picked, null);
    const player = press({ dm: false });
    assert.deepEqual(player.calls, [["open", "dice", undefined]]);
    assert.equal(player.scope.get(optionSlot).getState().picked, player.scope.get(optionSlot).getState().land?.key);
  });

  test("it opens a folded group for this showing alone, and it folds again as the panel closes", () => {
    const scope = new RoomScope();
    scope.get(diceFoldsSlot).get(COMPUTER);
    scope.get(diceFoldsSlot).tap("pc.actions", false, true);
    const { folds } = press({ dm: false }, "actions", scope);
    assert.equal(folds()["pc.actions"], true, "opened");
    scope.get(diceFoldsSlot).endReveals();
    assert.equal(folds()["pc.actions"], false, "folded again, as the viewer had it");
    const spells = press({ dm: false }, "spells");
    assert.deepEqual(spells.scope.get(optionSlot).getState().land?.group, "spells");
  });

  test("with two panels Dice opens beside the sheet, and a group save shown in Dice steps back", () => {
    const scope = new RoomScope();
    scope.get(groupSaveSlot).setState({ shownIn: "dice" });
    const { calls } = press({ dm: true, from: "characters" }, "actions", scope);
    assert.deepEqual(calls.at(-1), ["open", "dice", { from: "characters" }]);
    assert.equal(scope.get(groupSaveSlot).getState().shownIn, null);
    scope.get(groupSaveSlot).setState({ shownIn: "areas" });
    press({ dm: true }, "actions", scope);
    assert.equal(scope.get(groupSaveSlot).getState().shownIn, "areas", "one shown in Areas stays there");
  });
});
