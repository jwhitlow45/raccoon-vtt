import type { RoomState, Token } from "#shared/model.ts";
import { displayName } from "../../lib/scene.ts";
import { labelsOf } from "../../state/labels.ts";
import { scopeSlot } from "../../state/scope.ts";
import { realClock, type Clock } from "../../state/timing.ts";
import type { OpAnswer, RoomView } from "../../state/types.ts";
import { SETTLE_MS, TOGETHER_MS, type Announcer } from "../announce/service.ts";
import { turnMoverId } from "../attach/turns.ts";
import { hasStarted } from "../encounter/logic.ts";
import type { Role } from "./drop.ts";
import { endsIn, keptSeat, spaceOf } from "./preview.ts";

/**
 * The short notes after a move: whose space it ended in, and that it was
 * made off the creature's turn. Moves are free, so a note explains what the
 * rules would say and leaves the ruling to the DM. It never stops a move.
 *
 * Everything here reads this device's own confirmed copy, so a note names
 * only what this screen already shows. A player who lands on a creature
 * their copy leaves out (hidden, or under fog) gets no note, exactly as on
 * empty ground. While a row they can't see acts, their copy says only that
 * a turn is under way, so the note says whose turn it isn't and never whose
 * it is.
 */

/** What moved the token. A DM's drag names the space on its label as they let go, an arrow key shows no label. */
export type MoveHow = "drag" | "keys";

/**
 * How long a token stands still before its note shows where the announcer
 * says no move, as with Say token moves off. Otherwise the note comes with
 * the move's own line, "Goblin Boss moved to D7.", which is due before this
 * wait is over.
 */
export const NOTE_WAIT_MS = SETTLE_MS + TOGETHER_MS + 50;
/** How much longer the note waits each time that line turns out to be late, as on a page that stalled. */
const LATE_MS = NOTE_WAIT_MS - SETTLE_MS;

export type NoteInput = {
  role: Role;
  /** The moved creature's name on this device. */
  name: string;
  /** The creature whose space it ended in, where that is news. */
  space: string | null;
  /** It moved off its own turn, where that is news. */
  offTurn: boolean;
};

/** The note's words, or null with nothing to say. */
export function moveNote({ role, name, space, offTurn }: NoteInput): string | null {
  if (role === "dm") return space === null ? null : `${name} is in ${space}'s space.`;
  if (offTurn && space !== null) return `It isn't ${name}'s turn, and ${name} is in ${space}'s space. The DM decides if the move stands.`;
  if (offTurn) return `It isn't ${name}'s turn. Moves aren't locked to turns, so the DM decides if this one stands.`;
  return space === null ? null : `${name} is in ${space}'s space. A move can't end there unless the DM allows it.`;
}

/**
 * Whether a fight runs in this copy, the token has its own row in it, and
 * the turn is neither its own nor its rider's, whose turn a controlled
 * mount shares.
 */
export function offItsTurn(view: RoomState, token: Token): boolean {
  const encounter = view.encounter;
  if (!encounter || !hasStarted(encounter)) return false;
  const characterId = "ref" in token.actor ? token.actor.ref : undefined;
  const own = encounter.entries.filter((e) => e.tokenId === token.id || (e.tokenId === undefined && characterId !== undefined && e.characterId === characterId));
  return own.length > 0 && !own.some((e) => e.id === encounter.activeEntryId) && turnMoverId(view) !== token.id;
}

/** The room a move is made in, as its notes read it and speak to it. */
export type NoteRoom = {
  store: { getState(): Pick<RoomView, "view" | "confirmed" | "you" | "sceneId">; subscribe(fn: () => void): () => void };
  announcer: Pick<Announcer, "follow" | "awaits">;
  /** Shows the note. `spoken` marks one the announcer is saying with its move, which must not be said again as a toast. */
  notify(text: string, spoken: boolean): void;
  role: Role;
};

type Move = {
  room: NoteRoom;
  tokenId: string;
  how: MoveHow;
  /** The floor this device showed as the move was sent. */
  shown: string | null;
  /** Where the token stood as the move was sent. */
  from: Token;
  /** Read at the send, so a player who moves and then ends their turn moved on it. */
  offTurn: boolean;
  /** Where the server landed it, once it has, and what ends the wait for its note. */
  landing: { at: Token; end: () => void } | null;
};

function samePlace(a: Token | undefined, b: Token): boolean {
  return a !== undefined && a.sceneId === b.sceneId && a.x === b.x && a.y === b.y && a.elevation === b.elevation && (a.squeeze === true) === (b.squeeze === true);
}

/** What this Room's moves have been told, in memory alone, and the notes still waiting for their token to settle. */
export class MoveNotes {
  readonly #clock: Pick<Clock, "setTimeout" | "clearTimeout">;
  /** Each token's newest move sent from here, until its note is said or falls away. */
  readonly #moves = new Map<string, Move>();
  /** The creature each token was last told it shares a space with, for as long as it does. */
  readonly #spaces = new Map<string, string>();
  /** The newest round of the fight whose off-turn note was said, or null while there is none to say it for again. */
  #toldRound: number | null = null;
  /** Ends the reading of the room's changes, which starts with the first move the server takes. */
  #off: (() => void) | null = null;

  constructor(clock: Pick<Clock, "setTimeout" | "clearTimeout"> = realClock) {
    this.#clock = clock;
  }

  /**
   * A lone token's move about to be sent from this device. Returns what
   * hears the server's answer. The note waits for that answer, since the
   * server may refuse the move or stop it short, and a newer move of the
   * token takes its place. An object's moves get none.
   */
  sent(room: NoteRoom, tokenId: string, how: MoveHow): (answer: OpAnswer) => void {
    this.#stop(tokenId);
    const { view, confirmed, sceneId } = room.store.getState();
    const from = view?.tokens[tokenId];
    if (!from || from.kind === "object") return () => {};
    const stood = confirmed?.tokens[tokenId] as Token | undefined;
    const move: Move = { room, tokenId, how, shown: sceneId, from, offTurn: stood !== undefined && offItsTurn(confirmed as RoomState, stood), landing: null };
    this.#moves.set(tokenId, move);
    return (answer) => {
      if (this.#moves.get(tokenId) !== move) return;
      const at = room.store.getState().confirmed?.tokens[tokenId] as Token | undefined;
      // A fall takes the creature to another floor, where no one chose its square.
      if (answer !== "taken" || !at || at.sceneId !== from.sceneId) {
        this.#moves.delete(tokenId);
        return;
      }
      this.#off ??= room.store.subscribe(() => this.#changed(room));
      const show = (spoken: boolean): string | null => {
        this.#stop(tokenId);
        const text = this.#settled(move);
        if (text !== null) room.notify(text, spoken);
        return text;
      };
      const unfollow = room.announcer.follow(tokenId, () => show(true));
      let timer: unknown;
      // Timers of a page that stalled can run out of turn, so the announcer says whether the move's line is still to come.
      const wait = (ms: number) => {
        timer = this.#clock.setTimeout(() => (room.announcer.awaits(tokenId) ? wait(LATE_MS) : show(false)), ms);
      };
      wait(NOTE_WAIT_MS);
      move.landing = {
        at,
        end: () => {
          unfollow();
          this.#clock.clearTimeout(timer);
        },
      };
    };
  }

  dispose(): void {
    for (const tokenId of [...this.#moves.keys()]) this.#stop(tokenId);
    this.#spaces.clear();
    this.#toldRound = null;
    this.#off?.();
    this.#off = null;
  }

  #stop(tokenId: string): void {
    this.#moves.get(tokenId)?.landing?.end();
    this.#moves.delete(tokenId);
  }

  /** Lets go of what a change of the room made old, whoever made it. */
  #changed(room: NoteRoom): void {
    const view = room.store.getState().confirmed as RoomState | null | undefined;
    // Anyone moved it since it landed, if only away and back: that landing is over.
    for (const { tokenId, landing } of [...this.#moves.values()]) if (landing && !samePlace(view?.tokens[tokenId], landing.at)) this.#stop(tokenId);
    // They parted, so the next move that ends there is news again.
    for (const [tokenId, otherId] of this.#spaces) {
      const token = view?.tokens[tokenId];
      const other = view?.tokens[otherId];
      if (!view || !token || !other || !spaceOf(view, token)(other)) this.#spaces.delete(tokenId);
    }
    if (this.#toldRound === null) return;
    // A round that goes down is a new fight's, where this device heard nothing between the two.
    const fight = view?.encounter;
    this.#toldRound = fight && hasStarted(fight) && fight.round >= this.#toldRound ? fight.round : null;
  }

  /** The token has stood still since the server took the move: the words for what is news of where it stands, or null. */
  #settled(move: Move): string | null {
    const { room, tokenId, how } = move;
    const { view: shown, confirmed, you, sceneId } = room.store.getState();
    const view = confirmed as RoomState | null | undefined;
    const token = view?.tokens[tokenId];
    if (!view || !token || sceneId !== move.shown) return null;
    // The DM made it an object while the note waited.
    if (token.kind === "object") return null;
    // A change of this device's own is still on its way, such as a group's move.
    if (!samePlace(shown?.tokens[tokenId], token)) return null;
    // The server held it where it stood, so no move was made.
    if (samePlace(move.from, token)) return null;
    // A rider that changes its seat rides on.
    if (keptSeat(view, token)) return null;
    const into = endsIn(view, token);
    const news = into !== null && into.id !== this.#spaces.get(tokenId) && !(room.role === "dm" && how === "drag");
    if (into) this.#spaces.set(tokenId, into.id);
    // Read again, since the note says whose turn it is not as it shows: a turn that began meanwhile would make it false.
    const offTurn = room.role === "player" && this.#toldRound === null && move.offTurn && offItsTurn(view, token);
    if (offTurn) this.#toldRound = view.encounter?.round ?? 0;
    const labels = labelsOf({ view: confirmed as RoomView["view"], you });
    return moveNote({ role: room.role, name: displayName(token, labels), space: news ? displayName(into, labels) : null, offTurn });
  }
}

/** The Room's one record of its moves' notes (state/scope.ts), so "view as a player" never shares the DM's. */
export const moveNotesSlot = scopeSlot(
  () => new MoveNotes(),
  (notes) => notes.dispose(),
);
