import type { RoomState } from "#shared/model.ts";
import type { TokenInput } from "#shared/protocol.ts";
import { monsterImage, refOf } from "../monsters/images.ts";
import { blankToken, characterToken, monsterToken, sizeFootprint, type Point } from "./factory.ts";
import { placesHidden, type Pending } from "./placement.ts";
import { spotsRound, type SpotsScene } from "./spots.ts";

/**
 * The tokens one tap of the "Add token" tool places for what is pending,
 * spread around the tap so a batch of goblins never stacks. Kept free of
 * React, so which link and image each token gets is tested under Node.
 */
export function pendingTokens(
  pending: Exclude<Pending, { kind: "batch" }>,
  input: { view: Pick<RoomState, "tokens" | "buildChunks" | "characters" | "members" | "monsters" | "srdImages">; scene: SpotsScene; world: Point; newId(): string },
): TokenInput[] {
  const { view, scene, world } = input;
  if (pending.kind === "blank") {
    const [at] = spotsRound(view, scene, { center: world, footprint: sizeFootprint("medium"), spill: pending.tokenKind !== "pc" });
    return at ? [blankToken({ id: input.newId(), sceneId: scene.id, kind: pending.tokenKind, at })] : [];
  }
  if (pending.kind === "character") {
    const character = view.characters[pending.characterId];
    if (!character) return [];
    const [at] = spotsRound(view, scene, { center: world, footprint: sizeFootprint(character.size) });
    if (!at) return [];
    const token = characterToken(view, character, { id: input.newId(), sceneId: scene.id, at });
    // What the options said is what happens, whatever another DM does before the op arrives. Where they say nothing of
    // hidden, the page may be behind, so the op leaves it to the server (shared/players.ts placedToken).
    if (placesHidden(pending, view)) token.visibility = "dm";
    else if (pending.hidden === false) token.visibility = "all";
    return [token];
  }
  const spots = spotsRound(view, scene, { center: world, footprint: sizeFootprint(pending.monster.size), count: pending.count, spill: true });
  // Read now rather than when the DM chose the monster, so an image set from another device in between is the one placed.
  const ref = refOf(pending.monster, pending.monsterId);
  const image = ref ? monsterImage(view, ref) : undefined;
  const link = pending.monsterId !== undefined ? { monsterId: pending.monsterId } : {};
  return spots.map((at) => monsterToken(pending.monster, pending, { id: input.newId(), sceneId: scene.id, at, ...(image ? { image } : {}), ...link }));
}
