import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { lineNumber } from "#shared/logRings.ts";
import type { ActorTarget } from "#shared/protocol.ts";
import { scopeSlot, useScoped } from "../../state/scope.ts";
import type { CreatureGroup } from "./diceFolds.ts";

/*
 * What the roll options remember for the page, room by room
 * (docs/design/design-v1-roll-options.md 4.2 and 4.3): each row's newest roll by
 * its tag, an attack's critical that its next Damage tap doubles, the
 * riders toggled on, the DM's Ask switch per creature, the creature a
 * player picked, the tags already acted on, the request to scroll to the
 * options that a bar's Roll makes, and a player's open ask for saves.
 */
export type OptionState = {
  /** `${creature}|${row}` to the row's newest tag. */
  tags: Record<string, string>;
  /**
   * The room's seq when each row's newest tag was sent, so a surface that
   * stands for one moment, such as a turn's recharge card, reads only a
   * roll sent since then and not the row's roll of an earlier turn.
   */
  since: Record<string, number>;
  /**
   * `${creature}|${roll key}`: true for a Critical pressed by hand, or the tag of the last damage rolled with the row's
   * Critical on, which presses it again if that was refused. One that a natural 20 presses is not kept here (rowCritical.ts).
   */
  critical: Record<string, true | string>;
  /** What this page did with an attack's critical hit, by the attack's tag: the chip let it go, and the tag of the damage sent for it (rowCritical.ts). */
  criticalHits: Record<string, { letGo?: true; damage?: string }>;
  /** The attacks this page sent, oldest first, by row, and by name for one whose row it does not know (rowCritical.ts). */
  attacks: readonly SentAttack[];
  /** `${creature}|${roll key}`: the optional parts toggled on, by index. */
  riders: Record<string, number[]>;
  /** `${creature}`: Ask off for a creature a player plays. Absent is on (16). */
  askOff: Record<string, boolean>;
  /** The creature a player picked, by its key. */
  picked: string | null;
  /** Tags a row already acted on, so an initiative is set once. */
  acted: Record<string, true>;
  /** A slot level picked per spell. */
  slots: Record<string, number>;
  /** A bar's Roll asked the panel to show the options. */
  focus: number;
  /** The last ask the panel scrolled for, so a later opening of the panel does not scroll again. */
  focused: number;
  /** A sheet's Roll attacks or Roll spells asked for this creature's group (openDiceAt.ts), until its options have drawn and landed there. */
  land: { key: string; group: CreatureGroup } | null;
  /**
   * The one open block of a player's ask for saves (docs/design/design-v1-player-save-spell.md 3.1),
   * kept here so closing the sheet to select targets on the map keeps it. Opening it pins
   * `picked` to its creature.
   */
  cast: CastBlock | null;
  /** How many blocks this page has opened, each opening's stamp (cast.ts openedBlock). */
  openings: number;
  /**
   * The opening the block last took the focus for, so only a new opening
   * moves it: the block drawn again by a group reopened or a tab picked
   * back leaves the focus where the viewer put it (docs/design/design-v1-dice-pass.md 6.6).
   * 0 once the options go, so a panel shown again brings the block back as an opening would.
   */
  castFocused: number;
  /**
   * The bonus typed for each roll of a creature whose numbers this viewer
   * lacks, by the roll's row, so a Dexterity save's never rolls a Wisdom
   * save. It lives in this page's memory alone: it is no number of the
   * creature's, so it is neither stored on the device nor sent but in its roll.
   */
  bonus: Record<string, string>;
  /**
   * The slot offer of each sent ask for saves (docs/design/design-v1-slots.md 3.2,
   * D-261127-362), by `${creature key}|${spell}`: kept here, apart from the
   * block, which closes once its ask waits, so it stands through the waiting
   * line, the DM's acceptance and an immediate resolution, until a Use,
   * Dismiss, another ask from that spell, or leaving the room.
   */
  offers: Record<string, SlotOffer>;
};

/** One row's attack as it was sent (rowCritical.ts). */
export type SentAttack = {
  tag: string;
  key: string;
  /** The turn it was made in, or null out of a fight. */
  turn: string | null;
  /** When it was sent, by this page's clock in ms. */
  at: number;
  /** Its Critical is over for good: a later attack took it back, or the log has the damage that spent it. */
  over?: true;
};

/** What a sent ask offers to spend: the character that cast it and the casting level sent. */
export type SlotOffer = { key: string; spell: string; characterId: string; level: number };

/** What a player's ask for saves is for, as its block opened. */
export type CastBlock = {
  /** The creature's key (creatureKey), which `picked` is pinned to. */
  key: string;
  creature: ActorTarget;
  /** The spell's or action's name, as the row or the area shows it. */
  spell: string;
  /** The row's named roll, absent for an area, whose row is found by its spell's name. */
  roll?: string;
  /** The area it asks for. Without one, its targets are the selection less the caster. */
  area?: string;
  /** The block's own casting level, where the row has no stepper of its own. */
  slot?: number;
  /** The ask this block sent last, whose answer it shows until it waits in the view. */
  sent?: string;
  /** The opening's stamp, new each time a block opens, even on the same spell (cast.ts openedBlock). */
  opened?: number;
};

export const optionSlot = scopeSlot(() =>
  createStore<OptionState>(() => ({ tags: {}, since: {}, critical: {}, criticalHits: {}, attacks: [], riders: {}, askOff: {}, picked: null, acted: {}, slots: {}, focus: 0, focused: 0, land: null, cast: null, openings: 0, castFocused: 0, bonus: {}, offers: {} })),
);

export function useOptionStore() {
  return useScoped(optionSlot);
}

export function useOption<T>(select: (s: OptionState) => T): T {
  return useStore(useScoped(optionSlot), select);
}

/** The store's change that keeps the bonus typed for one roll, or forgets it once the field is empty. */
export function withBonus(s: Pick<OptionState, "bonus">, row: string, text: string): Pick<OptionState, "bonus"> {
  const { [row]: _was, ...rest } = s.bonus;
  return { bonus: text.trim() === "" ? rest : { ...rest, [row]: text } };
}

/** Whether any roll of a creature keeps a typed bonus. Its rows start with its key (creatureKey). */
export function keepsBonus(s: Pick<OptionState, "bonus">, key: string): boolean {
  return Object.keys(s.bonus).some((row) => row.startsWith(`${key}|`));
}

/** The store's change that forgets every bonus typed for one creature. */
export function withoutBonuses(s: Pick<OptionState, "bonus">, key: string): Pick<OptionState, "bonus"> {
  return { bonus: Object.fromEntries(Object.entries(s.bonus).filter(([row]) => !row.startsWith(`${key}|`))) };
}

/** A row's newest tag, or with `after` only one sent at or after that room seq. */
export function rowTag(s: Pick<OptionState, "tags" | "since">, row: string, after?: number): string | null {
  const tag = s.tags[row] ?? null;
  return tag !== null && (after === undefined || (s.since[row] ?? -1) >= after) ? tag : null;
}

/**
 * The room's seq as this page's log has it: its newest line's. A card
 * drawn for a log line, such as a turn's start, is drawn once that line is
 * here, so a roll tapped from it reads at least the line's seq, and one
 * tapped before it less.
 */
export function logSeq(log: readonly { id: string }[] | undefined): number {
  const last = log?.at(-1);
  const seq = last ? Number(last.id.split(":")[0]) : 0;
  return Number.isFinite(seq) ? seq : 0;
}

/** A roll as a row shows it: its tag, and its lines once they are in the log. */
type ShownRoll = { tag: string; receipt: { state: string; lines?: readonly { id: string }[] } | null };

/**
 * Whether the roll `a` was made before the roll `b`. Once both stand in the
 * log their lines say it, also where another device of this person made one
 * of them. Until then their tags do, which carry the time each was sent.
 */
export function madeBefore(a: ShownRoll, b: ShownRoll): boolean {
  const landed = (roll: ShownRoll) => (roll.receipt?.lines?.[0] ? lineNumber(roll.receipt.lines[0].id) : null);
  const [x, y] = [landed(a), landed(b)];
  return x !== null && y !== null ? x < y : a.tag < b.tag;
}

/** The store's change that remembers a row's new tag with the room seq it went at. */
export function remembered(s: Pick<OptionState, "tags" | "since">, row: string, tag: string, seq: number): Pick<OptionState, "tags" | "since"> {
  return { tags: { ...s.tags, [row]: tag }, since: { ...s.since, [row]: seq } };
}

/** The store's change that forgets a row's newest roll, so the row reads as never rolled and the roll acts on nothing, one still on its way included. */
export function forgotten(s: Pick<OptionState, "tags" | "since" | "acted">, row: string): Pick<OptionState, "tags" | "since" | "acted"> {
  const { [row]: tag, ...tags } = s.tags;
  const { [row]: _seq, ...since } = s.since;
  return { tags, since, acted: tag === undefined ? s.acted : { ...s.acted, [tag]: true } };
}
