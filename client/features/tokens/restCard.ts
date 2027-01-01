import type { Actor } from "#shared/model.ts";
import type { ProjectedState } from "#shared/project.ts";
import type { ActorTarget } from "#shared/protocol.ts";
import type { Stops } from "../../lib/drafts.ts";
import { displayName } from "../../lib/scene.ts";
import { labelsOf } from "../../state/labels.ts";
import type { RoomUi } from "../../state/store.ts";
import type { OpAnswer, OpRefusal, RoomActions, RoomView } from "../../state/types.ts";
import { reasonText } from "../resources/logic.ts";
import { creatureStops } from "./formStops.ts";

/**
 * The Rest section's card without React (D-261222-326, 327, 338): which
 * rest is chosen, the Finish that waits for its answer, and what is said
 * once it comes. The answer can come after the card is gone or after
 * another was opened, so each Finish has an id of its own and carries what
 * its words need.
 */
export type RestKind = "short" | "long";

export type RestCard = {
  /** The rest chosen, whose card shows, or null for none. */
  kind: RestKind | null;
  /** The confirmed HP as the card was opened, before any Hit Point Die of it, or null where this device reads no number. */
  fromHp: number | null;
  /** The Finish that waits for the server's answer, by its press's id. */
  waiting: number | null;
  /** The server's words for the last Finish it refused. */
  refused: string | null;
};

export const NO_REST: RestCard = { kind: null, fromHp: null, waiting: null, refused: null };

export type RestEvent =
  | { t: "choose"; kind: RestKind; hp: number | null }
  | { t: "cancel" }
  /** Nothing can be chosen any more: a fight, too few HP, another creature, or the section itself gone. */
  | { t: "block" }
  | { t: "sent"; press: number }
  /** The press sent no op, so the card is as it was before it. */
  | { t: "notSent"; press: number }
  | { t: "answer"; press: number; answer: OpAnswer; words: string };

/** The card after an event. An event it does not take leaves the same card. */
export function restStep(card: RestCard, event: RestEvent): RestCard {
  switch (event.t) {
    case "choose":
      if (card.waiting !== null) return card;
      // Going from one rest to the other keeps the HP the card was opened at, since dice may have healed in it.
      return { kind: event.kind, fromHp: card.kind === null ? event.hp : card.fromHp, waiting: null, refused: null };
    case "cancel":
      return card.waiting !== null ? card : NO_REST;
    case "block":
      return NO_REST;
    case "sent":
      return card.kind === null || card.waiting !== null ? card : { ...card, waiting: event.press };
    case "notSent":
      return card.waiting === event.press ? { ...card, waiting: null } : card;
    case "answer":
      if (card.waiting !== event.press) return card;
      return event.answer === "refused" ? { ...card, waiting: null, refused: event.words } : NO_REST;
  }
}

/** What a Finish holds for its words, since its card may be gone by the time the answer comes. */
export type SentRest = { press: number; name: string; kind: RestKind; fromHp: number | null };

type RestHp = { cur: number; max: number };

/**
 * A rest's result: "Morgan finished a Short Rest and is at 20/24 HP, up
 * from 15." It names no amount as the rest's own, since a hit may have
 * landed while the card was open. A lost answer never says the rest
 * failed: an op too old to send may have committed too (OpAnswer).
 */
export function restOutcomeText(rest: Pick<SentRest, "name" | "kind" | "fromHp">, outcome: "taken" | "unknown", hp: RestHp | null): string {
  const words = rest.kind === "short" ? "Short Rest" : "Long Rest";
  if (outcome === "unknown") return `The connection dropped before the server answered, so ${rest.name}'s ${words} may not have finished. Check ${rest.name}'s HP.`;
  if (hp === null) return `${rest.name} finished a ${words}.`;
  const up = rest.fromHp !== null && hp.cur > rest.fromHp ? `, up from ${rest.fromHp}` : "";
  return `${rest.name} finished a ${words} and is at ${hp.cur}/${hp.max} HP${up}.`;
}

/** The toast an answer brings, or null for a refusal that the card still showing that Finish says itself. */
export function restToast(card: RestCard, sent: SentRest, answer: OpAnswer, words: string, hp: RestHp | null): { text: string; tone: "info" | "error" } | null {
  if (answer === "refused") return card.waiting === sent.press ? null : { text: words, tone: "error" };
  return { text: restOutcomeText(sent, answer, hp), tone: "info" };
}

/** Whether a creature has the Hit Point a rest needs (SRD 5.2.1 "Short Rest", "Long Rest"). */
export function canRest(actor: Partial<Pick<Actor, "hp" | "life">> | undefined): boolean {
  return actor?.hp !== undefined && actor.hp.cur >= 1 && actor.life === "alive";
}

type Copy = Pick<RoomView, "view" | "you" | "confirmed">;

/** Whether a fight stops this viewer's rests: a player's, while their copy holds one, as the server reads it (shared/permissions.ts REST_IN_FIGHT). */
export function fightStopsRest(s: Pick<Copy, "view" | "you">): boolean {
  return s.you?.role === "player" && !!s.view?.encounter;
}

type Holding = Pick<ProjectedState, "tokens" | "characters">;

/** The creature's numbers as a copy holds them. */
function actorIn(copy: Holding | null | undefined, target: ActorTarget): Partial<Pick<Actor, "hp" | "life">> | undefined {
  if ("characterId" in target) return copy?.characters[target.characterId]?.actor;
  const token = copy?.tokens[target.tokenId];
  if (!token) return undefined;
  return "ref" in token.actor ? copy?.characters[token.actor.ref]?.actor : token.actor.inline;
}

/** What stops a rest half typed on the creature. */
export const restStops =
  (target: ActorTarget): Stops =>
  (s) =>
    creatureStops(target)(s) ?? (fightStopsRest(s) ? "A fight has started." : s.view && !canRest(actorIn(s.view, target)) ? "A rest needs at least 1 Hit Point." : null);

/** The creature's name as this device writes it: its character's, else its token's label. */
export function restName(s: Copy, target: ActorTarget): string {
  const token = "tokenId" in target ? s.view?.tokens[target.tokenId] : undefined;
  const characterId = "characterId" in target ? target.characterId : token && "ref" in token.actor ? token.actor.ref : undefined;
  const character = characterId === undefined ? undefined : s.view?.characters[characterId];
  if (character) return character.name;
  return token ? displayName(token, labelsOf(s)) : "The creature";
}

/** What the controller needs of its room. The state is read when it is asked for, never kept. */
export type RestRoom = {
  read(): Copy;
  dispatch: RoomActions["dispatch"];
  notify: (text: string, tone: "info" | "error") => void;
};

/**
 * One Rest section's card, and the presses it sent. Every press that was
 * sent is told exactly once, by a toast or by the line under the card that
 * still shows it. `show` draws the card.
 */
export class RestController {
  #card: RestCard = NO_REST;
  #presses = 0;
  readonly #room: RestRoom;
  readonly #show: (card: RestCard) => void;

  constructor(room: RestRoom, show: (card: RestCard) => void) {
    this.#room = room;
    this.#show = show;
  }

  get card(): RestCard {
    return this.#card;
  }

  choose(target: ActorTarget, kind: RestKind): void {
    this.#step({ t: "choose", kind, hp: actorIn(this.#room.read().confirmed, target)?.hp?.cur ?? null });
  }

  cancel(): void {
    this.#step({ t: "cancel" });
  }

  block(): void {
    this.#step({ t: "block" });
  }

  /** Sends the chosen rest, once. `heal` is the HP a Short Rest's dice gave, where the creature's own dice are not counted here. */
  finish(target: ActorTarget, heal: number | null): void {
    const { kind, fromHp, waiting } = this.#card;
    if (kind === null || waiting !== null) return;
    const sent: SentRest = { press: ++this.#presses, name: restName(this.#room.read(), target), kind, fromHp };
    // Before the dispatch, so an answer that came inside it would still find the card waiting.
    this.#step({ t: "sent", press: sent.press });
    const op = { t: "actor.rest" as const, target, kind, ...(kind === "short" && heal !== null && heal > 0 ? { heal } : {}) };
    const n = this.#room.dispatch(op, { quiet: true, onAnswer: (answer, refusal) => this.#answered(target, sent, answer, refusal) });
    // Whoever refused it has spoken: the preview's banner, or the store's toast.
    if (n === null) this.#step({ t: "notSent", press: sent.press });
  }

  #answered(target: ActorTarget, sent: SentRest, answer: OpAnswer, refusal: OpRefusal | undefined): void {
    const s = this.#room.read();
    // The store tells an answer before React draws the change it came with, such as the fight a refusal is about. A line under a card that goes with that change would never be read. A card opened since, maybe another creature's, is not this answer's to close.
    if (this.#card.waiting === sent.press && (fightStopsRest(s) || !canRest(actorIn(s.view, target)))) this.block();
    const words = reasonText(refusal);
    const toast = restToast(this.#card, sent, answer, words, actorIn(s.confirmed, target)?.hp ?? null);
    this.#step({ t: "answer", press: sent.press, answer, words });
    if (toast) this.#room.notify(toast.text, toast.tone);
  }

  #step(event: RestEvent): void {
    const next = restStep(this.#card, event);
    if (next === this.#card) return;
    this.#card = next;
    this.#show(next);
  }
}
