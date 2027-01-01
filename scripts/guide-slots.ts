/**
 * The DM guide's pictures of spell slots and Hit Point Dice (docs/dm-guide.md,
 * "Classes, spell slots and Hit Point Dice" and "Rests",
 * docs/design/design-v1-slots.md), on a phone held upright:
 * - spell-slots-turn.webp: Bree's turn card with the folded Spell slots row
 *   and Use a slot… open.
 * - short-rest-dice.webp: her Short Rest card after one d6 rolled.
 *
 * Run as scripts/guideRoom.ts says.
 */
import type { Locator } from "playwright-core";
import { uuidv7 } from "../shared/ids.ts";
import { waitFor } from "../e2e/harness.ts";
import { openGroup } from "../e2e/helpers/groups.ts";
import { actor, enter, guideRoom, openSheet, picture, scrollToTop } from "./guideRoom.ts";

function section(scope: Locator, title: string): Locator {
  return scope.locator(`xpath=.//section[*[self::h3 or self::h4][normalize-space()="${title}"]]`);
}

await guideRoom("slots", {}, async (room) => {
  const { dmSocket, ops, sceneId } = room;
  const seat = await room.join("Kim", "#30a46c");
  await ops.send({ t: "scene.update", sceneId, patch: { name: "The Gilded Boar", bounds: { w: 12, h: 16 }, fogEnabled: false } });
  await ops.send({ t: "build.rect", sceneId, terrain: "wood", x: 1, y: 1, w: 10, h: 14 });
  const bree = uuidv7();
  const breeToken = uuidv7();
  const goblin = uuidv7();
  await ops.send({ t: "character.create", character: { id: bree, name: "Bree", size: "medium", ownerIds: [seat.id], actor: actor(20, { ac: 12 }), level: 4 } });
  await ops.send({ t: "character.update", characterId: bree, patch: { classes: [{ id: "wizard", level: 3 }, { id: "cleric", level: 1 }] } });
  await ops.send({ t: "token.create", token: { id: breeToken, sceneId, kind: "pc", name: "Bree", size: "medium", x: 4, y: 6, visibility: "all", disposition: "ally", actor: { ref: bree } } });
  await ops.send({ t: "token.create", token: { id: goblin, sceneId, kind: "monster", name: "Goblin", size: "medium", x: 7, y: 6, visibility: "all", disposition: "hostile", actor: { inline: actor(7, { ac: 12 }) } } });
  const kim = await enter(room, seat);

  // Her turn: the turn card's folded Spell slots row, with Use a slot… open.
  const breeEntry = uuidv7();
  await ops.send({ t: "encounter.start", entries: [{ id: breeEntry, tokenId: breeToken, value: 15 }, { id: uuidv7(), tokenId: goblin, value: 5 }] });
  await ops.send({ t: "encounter.next" });
  await waitFor("Bree's turn", () => (dmSocket.state?.encounter?.activeEntryId === breeEntry ? true : null));
  const turn = kim.locator('[data-alert="turn"]');
  await turn.getByRole("button", { name: "Show Bree's turn" }).tap();
  await turn.getByText("Left by level: 4, 3", { exact: true }).waitFor();
  await turn.getByRole("button", { name: "Use a slot…" }).tap();
  await turn.getByRole("group", { name: "Use a slot" }).waitFor();
  await picture(kim, "spell-slots-turn");
  await turn.getByRole("button", { name: "Dismiss Bree's turn" }).tap();
  await ops.send({ t: "encounter.end" });
  await waitFor("the fight over", () => (dmSocket.state && !dmSocket.state.encounter ? true : null));

  // A Short Rest after a fight: the die rows, one d6 rolled.
  await ops.send({ t: "actor.hp", target: { characterId: bree }, change: { kind: "damage", amount: 12 } });
  await waitFor("Bree hurt", () => (seat.socket.state?.characters[bree]?.actor.hp.cur === 8 ? true : null));
  const sheet = await openSheet(kim, "Characters");
  const heading = sheet.locator("[data-creature-heading]").filter({ hasText: "Bree" });
  const opener = sheet.locator(`[data-opener="character:${bree}"]`);
  await heading.or(opener).first().waitFor();
  if ((await heading.count()) === 0) await opener.click();
  await heading.waitFor();
  await openGroup(sheet, "Uses and rest");
  const rest = section(sheet, "Rest");
  await rest.getByRole("button", { name: "Short Rest…", exact: true }).tap();
  await rest.getByRole("textbox", { name: "Constitution modifier" }).fill("1");
  await rest.getByRole("button", { name: "Roll a d6 Hit Point Die plus 1, 3 of 3 left" }).tap();
  await rest.locator('[data-hit-die="6"]').getByText(/^Rolled \d+ \+ 1: \d+ HP back\.$/).first().waitFor();
  await scrollToTop(rest.getByText("Spend Hit Point Dice one at a time. Each one heals at once.", { exact: true }), 0);
  await picture(kim, "short-rest-dice");
});
