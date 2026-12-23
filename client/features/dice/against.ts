import { useLayoutEffect, useMemo } from "react";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { hitOf, keptD20 } from "#shared/dice/roll.ts";
import type { DiceRoll, LogEntry, Token } from "#shared/model.ts";
import type { Labels } from "../../lib/labels.ts";
import { displayName } from "../../lib/scene.ts";
import { useLabels } from "../../state/labels.ts";
import { scopeSlot, useScoped } from "../../state/scope.ts";
import { useRoomView } from "../../state/view.ts";
import { rollsOf } from "./logic.ts";
import { critical } from "./options.ts";
import { applyTargets, rollOrigin, type ApplyView, type ApplyYou, type RollOrigin } from "./targets.ts";

/*
 * What an attack roll means (docs/design/design-v1-roll-clarity.md A2), as one
 * line under the result of an Attack button. A DM reads it against the AC of
 * the enemies near the attacker, worked out here from the DM's own view and
 * never stored, sent or logged, since the roll names no target and the DM
 * decides. A player reads that the DM decides, keyed on the button alone, so
 * an AC they may not see and none at all read alike.
 */

/** Where the line stands: the turn card already says a natural 1 and a critical hit in words, and the Dice panel's newest roll does not. */
export type AttackSurface = "card" | "newest";

export const DM_DECIDES = "The DM decides if it hits.";
const CRITICAL = "Critical Hit.";
const MISS = "A miss.";

const NO_TOKENS: readonly string[] = [];

/** A token's AC as this view holds it: its own actor's, or its character's. */
function acOf(view: ApplyView, token: Token): number | undefined {
  return "inline" in token.actor ? token.actor.inline.ac : view.characters[token.actor.ref]?.actor.ac;
}

/** The roll's creature on the scene this device shows: its token, else its character's first token there, as applyTargets ranks from. */
function attackerHere(view: ApplyView, sceneId: string, origin: RollOrigin): Token | undefined {
  const named = origin.tokenId !== undefined ? view.tokens[origin.tokenId] : undefined;
  if (named?.sceneId === sceneId) return named;
  const characterId = origin.characterId ?? (named && "ref" in named.actor ? named.actor.ref : undefined);
  if (characterId === undefined) return undefined;
  const here = Object.values(view.tokens).filter((t) => t.sceneId === sceneId && "ref" in t.actor && t.actor.ref === characterId);
  return here.sort((a, b) => (a.id < b.id ? -1 : 1))[0];
}

/**
 * The tokens an attack is read against, for a DM: of the creatures its
 * damage would be offered to (targets.ts applyTargets, the four nearest,
 * enemies first), the attacker's enemies that have an AC. Every one of the
 * four where the attacker is neutral. None for a player, whose device never
 * compares, and none while the attacker is not on the scene shown.
 */
export function againstTargets(view: ApplyView, you: ApplyYou, labels: Labels, sceneId: string | null, lines: readonly LogEntry[]): readonly string[] {
  if (you.role !== "dm" || sceneId === null) return NO_TOKENS;
  const origin = rollOrigin(lines);
  const attacker = attackerHere(view, sceneId, origin);
  if (!attacker) return NO_TOKENS;
  const enemy = (t: Token) => attacker.disposition === "neutral" || (t.disposition !== "neutral" && t.disposition !== attacker.disposition);
  return applyTargets({ labels, view, you, sceneId, origin, selected: [] }).flatMap(({ tokenId }) => {
    const token = view.tokens[tokenId];
    return token && enemy(token) && (acOf(view, token) ?? 0) > 0 ? [tokenId] : [];
  });
}

/**
 * The one line under an attack's result, or null for none: where the die
 * decides, its words on the surface that lacks them, "The DM decides if it
 * hits." for a player, and for a DM each listed creature's AC and what the
 * total does against it, by the names and ACs of now. A creature leaves it
 * only with its token, or while its AC is cleared.
 */
export function attackLine(input: { surface: AttackSurface; role: ApplyYou["role"]; roll: DiceRoll; targets: readonly string[]; view: ApplyView; labels: Labels }): string | null {
  const { roll, view } = input;
  const decided = critical(roll) ? CRITICAL : keptD20(roll)?.face === 1 ? MISS : null;
  if (decided !== null) return input.surface === "newest" ? decided : null;
  if (input.role !== "dm") return DM_DECIDES;
  const each = input.targets.flatMap((id) => {
    const token = view.tokens[id];
    const ac = token ? (acOf(view, token) ?? 0) : 0;
    // Its spaces do not break, so a verdict never stands on another line than its AC.
    return token && ac > 0 ? [`${displayName(token, input.labels)} (AC\u00a0${ac}):\u00a0${hitOf(roll, ac)}`] : [];
  });
  return each.length > 0 ? `Against ${each.join(", ")}.` : null;
}

/**
 * What one attack keeps from its first draw on this page: the tokens it is
 * read against, from the first draw that lists any, so the list does not
 * change as creatures move, and the words said with its result, so a later
 * change of an AC or a name is shown and never said.
 */
export type AttackDraw = { tokens: readonly string[]; said: string };

/** An attack's record after a draw that lists `tokens` and says `line`. The same object when the draw adds nothing. */
export function drawn(kept: AttackDraw | undefined, tokens: readonly string[], line: string | null): AttackDraw {
  if (!kept) return { tokens, said: spoken(line) };
  return kept.tokens.length === 0 && tokens.length > 0 ? { ...kept, tokens } : kept;
}

function spoken(line: string | null): string {
  return (line ?? "").replaceAll("\u00a0", " ");
}

/** Each attack's record by its line's id, one store a Room page, shared by the turn card and the Dice panel. */
export const attackSlot = scopeSlot(() => createStore<Readonly<Record<string, AttackDraw>>>(() => ({})));

const NOTHING = { line: null, said: "" } as const;

/**
 * The line of an attack whose result shows here, and the words its live
 * region adds to the result. `lines` is null where the roll is no attack
 * or has not landed.
 */
export function useAttackLine(surface: AttackSurface, lines: readonly LogEntry[] | null): { line: string | null; said: string } {
  const store = useScoped(attackSlot);
  const id = lines?.[0]?.id ?? null;
  const roll = lines ? rollsOf(lines)[0] : undefined;
  // Read only while an attack shows, so a row with none does not draw again with every change of the room.
  const you = useRoomView((s) => (roll ? s.you : null));
  const view = useRoomView((s) => (roll ? s.view : null));
  const sceneId = useRoomView((s) => (roll ? s.sceneId : null));
  const labels = useLabels();
  const kept = useStore(store, (s) => (id === null ? undefined : s[id]));
  const listed = kept !== undefined && kept.tokens.length > 0 ? kept.tokens : null;
  const targets = useMemo(() => listed ?? (lines && you && view ? againstTargets(view, you, labels, sceneId, lines) : NO_TOKENS), [listed, lines, you, view, labels, sceneId]);
  const line = roll && you && view ? attackLine({ surface, role: you.role, roll, targets, view, labels }) : null;
  // The card and the newest roll differ only in the words of a die that decides, which never change, so only a comparison is kept.
  const compared = roll !== undefined && you?.role === "dm" && !critical(roll) && keptD20(roll)?.face !== 1;
  useLayoutEffect(() => {
    if (id === null || !compared) return;
    const next = drawn(store.getState()[id], targets, line);
    if (next !== store.getState()[id]) store.setState({ [id]: next });
  }, [store, id, compared, targets, line]);
  if (!roll) return NOTHING;
  return { line, said: compared && kept ? kept.said : spoken(line) };
}
