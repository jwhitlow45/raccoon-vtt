/**
 * The README's four pictures, of one fight in a cavern (docs/images/):
 *
 * - readme-map.webp: the DM's computer, with the Initiative panel open.
 * - readme-phone.webp: Ben's phone, with Bree's stat block over the map and
 *   an Arcana check just rolled from it.
 * - readme-stat-block.webp: Ana's computer, with Thorn's stat block and a
 *   Perception check just rolled from it.
 * - readme-dice.webp: the DM's Dice panel, with a goblin's attack and damage
 *   rolled in secret over the players' rolls.
 *
 * The README shows them at under half their size, so the windows are small
 * ones, drawn larger: a name on the map still reads there. Run as
 * scripts/guideRoom.ts says, except that the pictures go to docs/images/.
 * CREDITS.md names the art they show.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Locator } from "playwright-core";
import { ROOT, waitFor } from "../e2e/harness.ts";
import { foldLine, openGroup } from "../e2e/helpers/groups.ts";
import { loadMonsters, monsterActor } from "../shared/srd/monsters.ts";
import { SRD_TOKEN_ICONS } from "../shared/srd/tokenIcons.ts";
import { actor, blur, enter, guideRoom, newId, openPanel, openSheet, picture, reload, scrollToTop, type View } from "./guideRoom.ts";

/** The sizes the pictures have in docs/images/, and the windows that are drawn to fill them. */
const WIDE = { width: 1280, height: 800 };
const TALL = { width: 390, height: 844 };
const COMPUTER: View = { width: 1200, height: 750, scale: 1280 / 1200 };
const PHONE: View = { ...TALL, touch: true };

const CAVERN = { w: 40, h: 40 };
const CELL_PX = 50;
/** A portrait's face in a token's circle. */
const FACE = { cx: 0.5, cy: 0.35, zoom: 1.2 };
const ART = path.join(ROOT, "public", "starter");

/** How far down its list each picture's subject stands: under the rows that stay at the list's top, and where no line is cut at the list's foot. */
const UNDER = { thornsHitPoints: 234, breesRoll: 50, damageToApply: 200 };

/** Rolls a check from an ability's box in the stat block, whose result then stands at the top of the page. */
async function rollFrom(page: Locator, ability: string, skill: string): Promise<void> {
  await openGroup(page, "Stat block");
  await page.getByRole("group", { name: "Abilities" }).getByRole("button", { name: new RegExp(`^${ability} `) }).click();
  await page.page().getByRole("menu", { name: `${ability} rolls` }).getByRole("menuitem", { name: new RegExp(skill) }).click();
  await page.getByText(`${skill} check`).first().waitFor();
}

const srd = await loadMonsters();

await guideRoom("readme", { name: "Delve", view: COMPUTER }, async (room) => {
  const { dm, dmContext, dmSocket, ops, origin, roomId, sceneId } = room;

  /** Puts a shipped picture in the room, as the starter packs do. */
  const upload = async (kind: "map" | "token", file: string) => {
    const res = await dmContext.request.put(`${origin}/api/rooms/${roomId}/assets?kind=${kind}`, { headers: { Origin: origin, "content-type": "image/webp" }, data: readFileSync(path.join(ART, file)) });
    assert.ok(res.ok(), `${file} answered ${res.status()}`);
    return (await res.json()) as { id: string; width: number; height: number };
  };

  const map = await upload("map", "cavern-battlemap/fe-01.webp");
  await ops.send({ t: "scene.update", sceneId, patch: { name: "The drowned hall", bounds: CAVERN, fogEnabled: true, defaultView: { x: 19.5, y: 21.5, zoom: 52 } } });
  await ops.send({ t: "scene.setMap", sceneId, map: { assetId: map.id, widthPx: map.width, heightPx: map.height, cellPx: CELL_PX, originPx: { x: 0.5, y: 0.52 } } });
  // The party sees the hall, and not the bank of the river, where the bugbear waits.
  await ops.send({ t: "fog.live", sceneId, ops: [{ id: newId(), mode: "reveal", shape: { kind: "rect", x: 12, y: 14, w: 10, h: 16 } }] });

  const heroes = [
    {
      name: "Thorn", player: "Ana", color: "#e5484d", art: "jh-04", at: [16, 21], hp: 44, hurt: 6, value: 17,
      body: { ac: 18, initBonus: 1, passivePerception: 16 },
      stats: {
        abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 16, cha: 10 }, saves: ["wis", "cha"], skills: { athletics: "prof", perception: "prof" }, spellAbility: "wis",
        rolls: [{ id: "longsword", name: "Longsword", kind: "weapon", ability: "str", attack: { prof: true, bonus: 0 }, dice: [{ formula: "1d8", type: "slashing", mod: true }] }],
      },
    },
    {
      name: "Bree", player: "Ben", color: "#0090ff", art: "jh-21", at: [15, 23], hp: 27, hurt: 0, value: 12,
      body: { ac: 13, initBonus: 3, passivePerception: 11 },
      stats: {
        abilities: { str: 8, dex: 16, con: 12, int: 16, wis: 12, cha: 10 }, saves: ["int", "wis"], skills: { arcana: "prof", investigation: "prof" }, spellAbility: "int",
        rolls: [{ id: "firebolt", name: "Fire Bolt", kind: "spell", ability: "spell", level: 0, attack: { prof: true, bonus: 0 }, dice: [{ formula: "2d10", type: "fire" }] }],
      },
    },
    { name: "Ivo", player: "Kim", color: "#30a46c", art: "jh-18", at: [18, 23], hp: 49, hurt: 21, value: 9, body: { ac: 16, passivePerception: 12 }, stats: undefined },
  ] as const;
  const seats: Record<string, Awaited<ReturnType<typeof room.join>>> = {};
  const entries: { id: string; tokenId: string; value: number }[] = [];
  const place = async (name: string, at: readonly [number, number], value: number, more: Record<string, unknown>) => {
    const tokenId = newId();
    await ops.send({ t: "token.create", token: { id: tokenId, sceneId, name, size: "medium", x: at[0], y: at[1], visibility: "all", ...more } });
    entries.push({ id: newId(), tokenId, value });
    return tokenId;
  };
  for (const h of heroes) {
    const seat = (seats[h.name] = await room.join(h.player, h.color, h.name === "Bree" ? PHONE : COMPUTER));
    const face = await upload("token", `hewitt-portraits/${h.art}.webp`);
    const id = newId();
    await ops.send({
      t: "character.create",
      character: { id, name: h.name, size: "medium", ownerIds: [seat.id], defaultImage: { assetId: face.id, crop: FACE }, actor: actor(h.hp, h.body), level: 5, ...(h.stats ? { stats: { adjust: {}, defenses: {}, ...h.stats } } : {}) },
    });
    await place(h.name, h.at, h.value, { kind: "pc", disposition: "ally", image: { assetId: face.id, crop: FACE }, actor: { ref: id } });
    if (h.hurt) await ops.send({ t: "actor.hp", target: { characterId: id }, change: { kind: "damage", amount: h.hurt } });
  }
  const monster = async (srdId: string, at: readonly [number, number], value: number, hurt = 0) => {
    const m = srd.find((x) => x.srdId === srdId)!;
    const tokenId = await place(m.name, at, value, { kind: "monster", disposition: "hostile", size: m.size, image: SRD_TOKEN_ICONS[srdId], actor: { inline: monsterActor(m) } });
    if (hurt) await ops.send({ t: "actor.hp", target: { tokenId }, change: { kind: "damage", amount: hurt } });
  };
  await monster("goblin-warrior", [20, 19], 15);
  await monster("goblin-warrior", [20, 22], 11, 6);
  await monster("bugbear-warrior", [23, 21], 8);
  await ops.send({ t: "encounter.start", entries });
  await ops.send({ t: "encounter.next" });
  await waitFor("Thorn's turn", () => (dmSocket.state?.encounter?.activeEntryId === entries[0]!.id ? true : null));

  await reload(dm);
  await openPanel(dm, "Initiative");
  await blur(dm);
  await picture(dm, "readme-map", { folder: "images", size: WIDE });

  const ana = await enter(room, seats.Thorn!);
  await ana.getByRole("button", { name: "Dismiss Thorn's turn" }).click();
  const thorn = await openPanel(ana, "Characters");
  await rollFrom(thorn, "Wisdom", "Perception");
  await scrollToTop(foldLine(thorn, "Stat block"), UNDER.thornsHitPoints);
  await picture(ana, "readme-stat-block", { folder: "images", size: WIDE });

  // The phone's map starts on the fight in the part that Bree's sheet leaves free.
  await ops.send({ t: "scene.update", sceneId, patch: { defaultView: { x: 18, y: 26.6, zoom: 41 } } });
  const ben = await enter(room, seats.Bree!);
  const bree = await openSheet(ben, "Characters");
  await rollFrom(bree, "Intelligence", "Arcana");
  await scrollToTop(foldLine(bree, "Stat block"), UNDER.breesRoll);
  await picture(ben, "readme-phone", { folder: "images", size: TALL });

  // The first goblin's turn, which it spends on a shot in secret.
  await ops.send({ t: "encounter.next" });
  const turn = dm.locator('[data-alert="turn"]');
  await turn.getByRole("button", { name: "Attack, Shortbow" }).click();
  await turn.getByText(/to hit, Secret/).waitFor();
  await turn.getByRole("button", { name: "Damage, Shortbow" }).click();
  await turn.getByText(/Piercing damage, Secret/).waitFor();
  await turn.getByRole("button", { name: "Dismiss Goblin Warrior 1's turn" }).click();
  // The party folded to a line, so the rolls have the panel.
  await dm.getByRole("button", { name: /^Party/ }).first().click();
  const dice = await openPanel(dm, "Dice");
  await scrollToTop(foldLine(dice, "Recent rolls"), UNDER.damageToApply);
  await blur(dm);
  await picture(dm, "readme-dice", { folder: "images", size: WIDE });
});
