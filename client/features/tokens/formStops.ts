import type { ActorTarget } from "#shared/protocol.ts";
import type { Stops } from "../../lib/drafts.ts";
import { heldHere } from "../floors/follow.ts";
import { ownsCharacter, ownsToken } from "./access.ts";
import type { PanelForm } from "./characterPage.ts";

/*
 * What takes the right to a form away while it is half filled in, as
 * sentences for the notice (components/heldForms.ts).
 */

export const NOT_DM = "You are no longer a DM here.";
export const FIGHT_OVER = "The fight is over.";
export const LEFT_FIGHT = "The creature is no longer in the fight.";

/** A form that is the DM's alone. */
export const seatStops: Stops = ({ you }) => (you?.role === "player" ? NOT_DM : null);

/** What is changed of a label or a pin in its pane on the map. A DM who goes to another scene holds neither of the one they left, which is no reason to say that it was deleted. */
export const mapThingStops =
  (kind: "label" | "pin", thing: { id: string; sceneId: string }): Stops =>
  (s) => {
    const scene = sceneStops(thing.sceneId)(s);
    if (scene !== null || !s.view || !heldHere(s.view, s.projectedSceneId).some((floor) => floor.id === thing.sceneId)) return scene;
    return s.view[kind === "label" ? "labels" : "pins"][thing.id] ? null : `The ${kind} was deleted.`;
  };

/** A value typed for creatures in the order, which stands while one of them is left. */
export const entryStops =
  (entryIds: readonly string[]): Stops =>
  ({ view }) =>
    view?.encounter && !view.encounter.entries.some((e) => entryIds.includes(e.id)) ? LEFT_FIGHT : null;

/** What is set up of a scene, in a window of its menu. */
export const sceneStops =
  (sceneId: string): Stops =>
  (s) =>
    seatStops(s) ?? (s.view && !s.view.scenes[sceneId] ? "The scene was deleted." : null);

/** A form on a creature, for the DM and its owners. A player is not told why it left their map: the DM may have hidden it. */
export const creatureStops =
  (target: ActorTarget): Stops =>
  ({ view, you }) => {
    if (!view || !you) return null;
    const dm = you.role === "dm";
    if ("characterId" in target) {
      const character = view.characters[target.characterId];
      if (character && (dm || ownsCharacter(you.memberId, character))) return null;
      return dm ? "The character was deleted." : "The character is no longer yours.";
    }
    const token = view.tokens[target.tokenId];
    if (!token) return "The creature is no longer on your map.";
    return dm || ownsToken(view, you.memberId, token) ? null : "The creature is no longer yours.";
  };

/**
 * New character and Add a companion, by what they hold. A player who was the
 * DM as New character opened is no owner in it, and the server would refuse
 * the character they made with it.
 */
export const characterFormStops =
  (form: PanelForm): Stops =>
  (s) => {
    if (form.kind !== "new") return creatureStops({ characterId: form.characterId })(s);
    if (!s.view || s.you?.role !== "player") return null;
    if (s.view.meta.settings.playersCreateCharacters !== true) return "Players can't make characters now.";
    const { owners } = (form.kept?.typed ?? {}) as { owners?: readonly string[] };
    return owners?.includes(s.you.memberId) === false ? NOT_DM : null;
  };
